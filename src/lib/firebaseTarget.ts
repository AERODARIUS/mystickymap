/** Local previews and Vite development must explicitly opt in to live data. */
export function shouldUseFirebaseEmulators(
  dev: boolean,
  hostname: string,
  productionOptIn: unknown
): boolean {
  const local = ['localhost', '127.0.0.1', '[::1]', '::1', '0.0.0.0'].includes(hostname);
  return (dev || local) && productionOptIn !== 'true';
}
