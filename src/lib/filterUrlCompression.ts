/**
 * Stateless GZIP + Base64URL compression helpers for shareable filter URLs.
 *
 * Uses native Web Streams CompressionStream / DecompressionStream APIs with strict
 * encoded and decompressed byte budgets to protect against malformed payloads and memory bombs.
 */

export const MAX_COMPRESSED_PAYLOAD_CHARS = 4096;
export const MAX_DECOMPRESSED_BYTES = 16 * 1024; // 16 KiB

export type CompressionErrorCode =
  | 'compression_unsupported'
  | 'malformed_compressed_payload'
  | 'decompressed_too_large';

export class FilterCompressionError extends Error {
  public readonly code: CompressionErrorCode;

  constructor(code: CompressionErrorCode, message?: string) {
    super(message ?? code);
    this.name = 'FilterCompressionError';
    this.code = code;
  }
}

export function isGzipStreamSupported(): boolean {
  return (
    typeof CompressionStream === 'function' &&
    typeof DecompressionStream === 'function' &&
    typeof TextEncoder === 'function' &&
    typeof TextDecoder === 'function'
  );
}

export function uint8ArrayToBase64Url(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    parts.push(String.fromCharCode(...slice));
  }
  return btoa(parts.join(''))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;

export function base64UrlToUint8Array(encoded: string): Uint8Array {
  if (!encoded || !BASE64URL_PATTERN.test(encoded)) {
    throw new FilterCompressionError('malformed_compressed_payload', 'Invalid Base64URL format.');
  }
  const base64 = encoded.replace(/-/g, '+').replace(/_/g, '/');
  const padLength = (4 - (base64.length % 4)) % 4;
  const padded = base64 + '='.repeat(padLength);
  let binary: string;
  try {
    binary = atob(padded);
  } catch {
    throw new FilterCompressionError('malformed_compressed_payload', 'Invalid Base64 payload.');
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function concatUint8Arrays(chunks: ReadonlyArray<Uint8Array>, totalLength: number): Uint8Array {
  const merged = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

/**
 * Compresses a UTF-8 string using GZIP and encodes it as Base64URL.
 */
export async function compressPayloadGzipBase64Url(payloadText: string): Promise<string> {
  if (!isGzipStreamSupported()) {
    throw new FilterCompressionError(
      'compression_unsupported',
      'CompressionStream is not supported in this browser.'
    );
  }

  const encoder = new TextEncoder();
  const inputBytes = encoder.encode(payloadText);

  const cs = new CompressionStream('gzip');
  const writer = cs.writable.getWriter();
  const reader = cs.readable.getReader();

  const writePromise = writer
    .write(inputBytes)
    .then(() => writer.close());

  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        const chunk = value instanceof Uint8Array ? value : new Uint8Array(value);
        chunks.push(chunk);
        totalBytes += chunk.byteLength;
      }
    }
    await writePromise;
  } finally {
    reader.releaseLock();
  }

  return uint8ArrayToBase64Url(concatUint8Arrays(chunks, totalBytes));
}

export interface DecompressOptions {
  maxEncodedLength?: number;
  maxDecompressedBytes?: number;
}

/**
 * Decodes Base64URL and decompresses GZIP into UTF-8 text while enforcing strict size limits
 * to protect against malformed streams and decompression bombs.
 */
export async function decompressPayloadGzipBase64Url(
  encoded: string,
  options: DecompressOptions = {}
): Promise<string> {
  const maxEncodedLength = options.maxEncodedLength ?? MAX_COMPRESSED_PAYLOAD_CHARS;
  const maxDecompressedBytes = options.maxDecompressedBytes ?? MAX_DECOMPRESSED_BYTES;

  if (!encoded || encoded.length > maxEncodedLength) {
    throw new FilterCompressionError(
      'malformed_compressed_payload',
      'Compressed payload missing or exceeds allowed encoded length.'
    );
  }

  if (!isGzipStreamSupported()) {
    throw new FilterCompressionError(
      'compression_unsupported',
      'DecompressionStream is not supported in this browser.'
    );
  }

  const compressedBytes = base64UrlToUint8Array(encoded);
  const ds = new DecompressionStream('gzip');
  const writer = ds.writable.getWriter();
  const reader = ds.readable.getReader();

  // Attach error handler to writePromise to avoid unhandled rejection when aborting early
  let writeFailed: unknown = null;
  const writePromise = writer
    .write(compressedBytes)
    .then(() => writer.close())
    .catch((err) => {
      writeFailed = err;
    });

  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        const chunk = value instanceof Uint8Array ? value : new Uint8Array(value);
        totalBytes += chunk.byteLength;
        if (totalBytes > maxDecompressedBytes) {
          await reader.cancel().catch(() => {});
          await writer.abort().catch(() => {});
          throw new FilterCompressionError(
            'decompressed_too_large',
            'Decompressed filter payload exceeds safety limit.'
          );
        }
        chunks.push(chunk);
      }
    }
    await writePromise;
    if (writeFailed) {
      throw new FilterCompressionError('malformed_compressed_payload', 'Corrupted GZIP stream.');
    }
  } catch (err) {
    if (err instanceof FilterCompressionError) {
      throw err;
    }
    throw new FilterCompressionError('malformed_compressed_payload', 'Failed to decompress GZIP payload.');
  } finally {
    reader.releaseLock();
  }

  try {
    const decoder = new TextDecoder('utf-8', { fatal: true });
    return decoder.decode(concatUint8Arrays(chunks, totalBytes));
  } catch {
    throw new FilterCompressionError('malformed_compressed_payload', 'Invalid UTF-8 in decompressed payload.');
  }
}
