import React, { useMemo, useRef, useState } from 'react';
import { User } from 'firebase/auth';
import { useTranslation } from 'react-i18next';
import {
  collection,
  deleteField,
  doc,
  serverTimestamp,
  writeBatch,
  type DocumentData,
  type UpdateData,
} from 'firebase/firestore';
import {
  Upload,
  FileSpreadsheet,
  Download,
  AlertCircle,
  CheckCircle2,
  Play,
  RotateCcw,
} from 'lucide-react';
import { db, logAnalyticsEvent } from '../firebase';
import { startTrace } from '../services/performance';
import {
  ContentFormat,
  MAX_NOTE_LENGTH,
  MAX_NOTE_STORAGE_LENGTH,
  Note,
  NotePrivacy,
  SUPPORTED_LANGUAGES,
} from '../types';
import {
  SPOTHEON_FIELD_DEFS,
  CsvFieldMapping,
  ImportDefaults,
  ImportManifestItem,
  SpotheonImportField,
  autoMapHeaders,
  buildCsvTemplate,
  buildManifestCsv,
  parseCsv,
  validateAndPrepareNotes,
} from '../lib/csv';
import {
  isQuotaExhaustedError,
  isTransientAvailabilityError,
  notifyFirestoreQuotaExhausted,
} from '../lib/firestoreResilience';
import { extractAvailableGroups } from '../lib/groups';
import { resolveDefaultNoteLanguage, resolveNoteLanguageDisplay } from '../lib/language';
import { GroupCombobox } from './GroupCombobox';
import { RichTextViewer } from './RichTextViewer';

interface AdminCsvImporterProps {
  user: User | null;
  existingNotes: Note[];
  notesLoading: boolean;
  interBatchDelayMs?: number;
  batchRetryBaseDelayMs?: number;
}

const DEFAULT_INTER_BATCH_DELAY_MS = 150;
const DEFAULT_BATCH_RETRY_BASE_MS = 400;
const MAX_BATCH_RETRY_ATTEMPTS = 2;

function sleepMs(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

type DelimiterOption = 'auto' | ',' | ';' | '\t';
type PreviewFilter = 'all' | 'valid' | 'error' | 'duplicate';

export const AdminCsvImporter = ({
  user,
  existingNotes,
  notesLoading,
  interBatchDelayMs = DEFAULT_INTER_BATCH_DELAY_MS,
  batchRetryBaseDelayMs = DEFAULT_BATCH_RETRY_BASE_MS,
}: AdminCsvImporterProps) => {
  const { t } = useTranslation();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [fileName, setFileName] = useState<string>('');
  const [rawCsvText, setRawCsvText] = useState<string>('');
  const [showPasteInput, setShowPasteInput] = useState(false);
  const [delimiterOption, setDelimiterOption] = useState<DelimiterOption>('auto');
  const [mapping, setMapping] = useState<CsvFieldMapping>({
    id: '',
    content: '',
    contentFormat: '',
    lat: '',
    lng: '',
    location: '',
    type: '',
    audioUrl: '',
    privacy: '',
    color: '',
    emoji: '',
    language: '',
    authorName: '',
    updatedAt: '',
    expiresAt: '',
    group: '',
  });

  const [defaults, setDefaults] = useState<ImportDefaults>({
    contentFormat: 'plain',
    type: 'text',
    privacy: 'public',
    color: '#0d9488',
    emoji: '📍',
    language: resolveDefaultNoteLanguage(),
    authorName: (user?.displayName || t('admin.admin_fallback', 'Admin')).slice(0, 100),
    group: '',
    maxContentLength: 2000,
    skipDuplicates: true,
    batchSize: 20,
  });

  const availableGroupSuggestions = useMemo(
    () => extractAvailableGroups(existingNotes),
    [existingNotes]
  );

  const [previewFilter, setPreviewFilter] = useState<PreviewFilter>('all');
  const [previewMode, setPreviewMode] = useState<'rendered' | 'raw'>('rendered');
  const [isImporting, setIsImporting] = useState(false);
  const [batchProgress, setBatchProgress] = useState<{
    currentBatch: number;
    totalBatches: number;
    createdCount: number;
    failedCount: number;
  } | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [manifest, setManifest] = useState<ImportManifestItem[]>([]);
  const [resumeState, setResumeState] = useState<{
    signature: string;
    committedRowIndices: number[];
    committedManifest: ImportManifestItem[];
  } | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const parsedCsv = useMemo(() => {
    if (!rawCsvText.trim()) {
      return { headers: [] as string[], rows: [] as string[][], delimiter: ',' as const };
    }
    return parseCsv(rawCsvText, delimiterOption === 'auto' ? undefined : delimiterOption);
  }, [rawCsvText, delimiterOption]);

  const loadCsvContent = (text: string, name: string) => {
    setRawCsvText(text);
    setFileName(name);
    setManifest([]);
    setImportError(null);
    setBatchProgress(null);

    const parsed = parseCsv(text, delimiterOption === 'auto' ? undefined : delimiterOption);
    if (parsed.headers.length > 0) {
      setMapping(autoMapHeaders(parsed.headers));
    }
  };

  const handleFileSelected = async (file: File | undefined) => {
    if (!file) return;
    try {
      const buffer = await file.arrayBuffer();
      let text = new TextDecoder('utf-8', { fatal: false }).decode(buffer);
      // Fallback if UTF-8 decoding produced replacement characters from Latin-1 CSVs
      if (text.includes('\uFFFD')) {
        try {
          text = new TextDecoder('iso-8859-1').decode(buffer);
        } catch {
          // Keep UTF-8 text if iso-8859-1 is unavailable
        }
      }
      loadCsvContent(text, file.name);
      setShowPasteInput(false);
    } catch (err) {
      setImportError(
        err instanceof Error
          ? err.message
          : t('admin.csvImporter.file_read_error', 'Could not read the CSV file.')
      );
    }
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    await handleFileSelected(file);
  };

  const prepared = useMemo(() => {
    if (parsedCsv.headers.length === 0 || parsedCsv.rows.length === 0) {
      return null;
    }
    return validateAndPrepareNotes(
      parsedCsv.rows,
      parsedCsv.headers,
      mapping,
      defaults,
      existingNotes,
      user?.uid || ''
    );
  }, [parsedCsv, mapping, defaults, existingNotes, user?.uid]);

  const importSignature = useMemo(
    () =>
      `${rawCsvText.length}:${rawCsvText.slice(0, 64)}:${JSON.stringify(mapping)}:${JSON.stringify(defaults)}`,
    [rawCsvText, mapping, defaults]
  );

  const activeCommittedRowIndices = useMemo(() => {
    if (!resumeState || resumeState.signature !== importSignature) {
      return new Set<number>();
    }
    return new Set(resumeState.committedRowIndices);
  }, [resumeState, importSignature]);

  const priorCommittedManifest = useMemo(
    () => (resumeState && resumeState.signature === importSignature ? resumeState.committedManifest : []),
    [resumeState, importSignature]
  );

  const remainingValidRows = useMemo(() => {
    if (!prepared) return [];
    const allValid = prepared.rows.filter((r) => r.status === 'valid' && r.payload);
    if (activeCommittedRowIndices.size === 0) return allValid;
    return allValid.filter((r) => !activeCommittedRowIndices.has(r.rowIndex));
  }, [prepared, activeCommittedRowIndices]);

  const filteredPreviewRows = useMemo(() => {
    if (!prepared) return [];
    if (previewFilter === 'all') return prepared.rows;
    return prepared.rows.filter((r) => r.status === previewFilter);
  }, [prepared, previewFilter]);

  const handleMappingChange = (field: SpotheonImportField, column: string) => {
    setMapping((prev) => ({ ...prev, [field]: column }));
  };

  const handleDownloadTemplate = () => {
    const csv = buildCsvTemplate();
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'spotheon_notes_template.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadManifest = (format: 'json' | 'csv') => {
    if (manifest.length === 0) return;
    const content =
      format === 'json' ? JSON.stringify(manifest, null, 2) : buildManifestCsv(manifest);
    const mime = format === 'json' ? 'application/json' : 'text/csv;charset=utf-8;';
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `spotheon_import_manifest.${format}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleReset = () => {
    setFileName('');
    setRawCsvText('');
    setManifest([]);
    setResumeState(null);
    setBatchProgress(null);
    setImportError(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleExecuteBatchImport = async () => {
    if (!user) {
      setImportError(t('admin.csvImporter.sign_in_required', 'You must sign in to import notes.'));
      return;
    }
    if (!user.emailVerified) {
      setImportError(
        t(
          'admin.csvImporter.email_verify_required',
          'Firestore security rules require a verified email account (email_verified == true).'
        )
      );
      return;
    }
    if (!prepared || remainingValidRows.length === 0) {
      setImportError(t('admin.csvImporter.no_valid_rows', 'No valid rows to import.'));
      return;
    }

    const validRows = remainingValidRows;
    const chunkSize = Math.max(1, Math.min(500, defaults.batchSize || 20));
    const totalBatches = Math.ceil(validRows.length / chunkSize);

    setIsImporting(true);
    setImportError(null);
    setManifest(priorCommittedManifest);
    setBatchProgress({
      currentBatch: 0,
      totalBatches,
      createdCount: priorCommittedManifest.length,
      failedCount: 0,
    });

    const notesCollection = collection(db, 'notes');
    const collectedManifest: ImportManifestItem[] = [...priorCommittedManifest];
    const newlyCommittedIndices = new Set<number>(activeCommittedRowIndices);
    const newlyCommittedItems: ImportManifestItem[] = [...priorCommittedManifest];
    let createdCount = priorCommittedManifest.length;
    let failedCount = 0;
    const importTrace = startTrace('admin_csv_import', {
      batch_size: String(chunkSize),
    });

    const buildAndCommitBatch = async (
      slice: typeof validRows,
      batchNumber: number
    ): Promise<ImportManifestItem[]> => {
      const batch = writeBatch(db);
      const batchEntries: Array<{
        rowIndex: number;
        sourceId: string;
        firestoreNoteId: string;
        contentFormat: ContentFormat;
        lat: number;
        lng: number;
        privacy: NotePrivacy;
        updatedAtIso: string;
        group?: string;
      }> = [];

      for (const row of slice) {
        const payload = row.payload!;
        const docRef = row.sourceId
          ? doc(db, 'notes', row.sourceId)
          : doc(notesCollection);

        const { customUpdatedAt, clearGroup, group, ...restPayload } = payload;

        if (row.isExistingUpdate) {
          const updatablePayload: UpdateData<DocumentData> = {
            ...restPayload,
            updatedAt: customUpdatedAt ?? serverTimestamp(),
          };
          delete updatablePayload.authorId;
          if (clearGroup) {
            updatablePayload.group = deleteField();
          } else if (group !== undefined) {
            updatablePayload.group = group;
          }
          batch.update(docRef, updatablePayload);
        } else {
          const firestoreDoc = {
            ...restPayload,
            ...(group ? { group } : {}),
            authorId: user.uid,
            createdAt: serverTimestamp(),
            updatedAt: customUpdatedAt ?? serverTimestamp(),
          };
          batch.set(docRef, firestoreDoc);
        }

        batchEntries.push({
          rowIndex: row.rowIndex,
          sourceId: row.sourceId || '',
          firestoreNoteId: docRef.id,
          contentFormat: payload.contentFormat,
          lat: payload.location.lat,
          lng: payload.location.lng,
          privacy: payload.privacy,
          updatedAtIso: customUpdatedAt ? customUpdatedAt.toDate().toISOString() : 'serverTimestamp',
          group: clearGroup ? '' : (group ?? row.groupDisplay ?? ''),
        });
      }

      let lastErr: unknown;
      for (let attempt = 0; attempt <= MAX_BATCH_RETRY_ATTEMPTS; attempt++) {
        try {
          await batch.commit();
          return batchEntries.map((entry) => ({
            ...entry,
            batchNumber,
            status: 'created' as const,
          }));
        } catch (err) {
          lastErr = err;
          const retryable = isQuotaExhaustedError(err) || isTransientAvailabilityError(err);
          if (!retryable || attempt >= MAX_BATCH_RETRY_ATTEMPTS) {
            throw err;
          }
          const delay = batchRetryBaseDelayMs * Math.pow(2, attempt);
          await sleepMs(delay);
        }
      }
      throw lastErr;
    };

    try {
      for (let b = 0; b < totalBatches; b++) {
        const batchNumber = b + 1;
        const slice = validRows.slice(b * chunkSize, (b + 1) * chunkSize);

        try {
          const committedItems = await buildAndCommitBatch(slice, batchNumber);
          createdCount += committedItems.length;
          for (const item of committedItems) {
            collectedManifest.push(item);
            newlyCommittedItems.push(item);
            newlyCommittedIndices.add(item.rowIndex);
          }
          if (b < totalBatches - 1 && interBatchDelayMs > 0) {
            await sleepMs(interBatchDelayMs);
          }
        } catch (err) {
          if (isQuotaExhaustedError(err)) {
            notifyFirestoreQuotaExhausted();
          }
          const msg = err instanceof Error ? err.message : String(err);
          failedCount += slice.length;
          for (const row of slice) {
            const payload = row.payload!;
            const docRef = row.sourceId ? doc(db, 'notes', row.sourceId) : doc(notesCollection);
            collectedManifest.push({
              rowIndex: row.rowIndex,
              sourceId: row.sourceId || '',
              firestoreNoteId: docRef.id,
              batchNumber,
              contentFormat: payload.contentFormat,
              lat: payload.location.lat,
              lng: payload.location.lng,
              privacy: payload.privacy,
              updatedAtIso: payload.customUpdatedAt
                ? payload.customUpdatedAt.toDate().toISOString()
                : 'serverTimestamp',
              status: 'failed',
              error: msg,
              group: payload.clearGroup ? '' : (payload.group ?? row.groupDisplay ?? ''),
            });
          }
          setResumeState({
            signature: importSignature,
            committedRowIndices: Array.from(newlyCommittedIndices),
            committedManifest: newlyCommittedItems,
          });
          setImportError(
            t('admin.csvImporter.batch_error', {
              batch: batchNumber,
              total: totalBatches,
              message: msg,
              defaultValue:
                'Error in batch {{batch}}/{{total}}: {{message}}. Check the manifest to see which batches were saved before retrying.',
            })
          );
          break;
        }

        setBatchProgress({
          currentBatch: batchNumber,
          totalBatches,
          createdCount,
          failedCount,
        });
      }

      if (failedCount === 0) {
        setResumeState(null);
      }
      setManifest(collectedManifest);
      logAnalyticsEvent('admin_csv_import', {
        created_count: createdCount,
        failed_count: failedCount,
        total_batches: totalBatches,
        batch_size: chunkSize,
      });
    } finally {
      importTrace?.stop({
        created_count: createdCount,
        failed_count: failedCount,
        total_batches: totalBatches,
      });
      setIsImporting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Section 1: Auth & File Upload */}
      <div className="bg-white border border-stone-200 rounded-xl p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-stone-100 pb-4">
          <div>
            <h3 className="text-base font-bold text-stone-900">
              {t('admin.csvImporter.title', 'Bulk CSV import')}
            </h3>
            <p className="text-xs text-stone-500 mt-1">
              {t(
                'admin.csvImporter.subtitle',
                'Pre-validation against Firestore rules and real batched writes.'
              )}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleDownloadTemplate}
              className="px-3.5 py-2 bg-stone-100 hover:bg-stone-200 text-stone-700 rounded-lg text-xs font-semibold transition-colors flex items-center gap-2 whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              {t('admin.csvImporter.download_template', 'Download CSV template')}
            </button>
            {rawCsvText && (
              <button
                type="button"
                onClick={handleReset}
                className="px-3.5 py-2 bg-stone-100 hover:bg-stone-200 text-stone-700 rounded-lg text-xs font-semibold transition-colors flex items-center gap-2 whitespace-nowrap shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                {t('admin.csvImporter.clear', 'Clear')}
              </button>
            )}
          </div>
        </div>

        {/* Author / Verification Status Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 bg-stone-50 border border-stone-200 rounded-lg text-xs">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-stone-600">
            <span>
              <strong className="text-stone-900">
                {t('admin.csvImporter.author_uid_label', 'Author (authorId):')}
              </strong>{' '}
              <span className="font-mono">
                {user?.uid || t('admin.csvImporter.not_authenticated', 'Not signed in')}
              </span>
            </span>
            <span aria-hidden="true" className="text-stone-300">
              ·
            </span>
            <span>
              <strong className="text-stone-900">
                {t('admin.csvImporter.email_label', 'Email:')}
              </strong>{' '}
              {user?.email || '—'}
            </span>
            <span aria-hidden="true" className="text-stone-300">
              ·
            </span>
            <span className={user?.emailVerified ? 'text-emerald-700 font-semibold' : 'text-red-700 font-semibold'}>
              {user?.emailVerified
                ? t('admin.csvImporter.verified_badge', 'Verified account')
                : t('admin.csvImporter.unverified_badge', 'Unverified account (blocked by rules)')}
            </span>
          </div>
          <div className="text-stone-500 tabular-nums">
            {notesLoading
              ? t('admin.csvImporter.loading_existing', 'Loading existing notes...')
              : t('admin.csvImporter.existing_count', {
                  count: existingNotes.length,
                  defaultValue: '{{count}} notes in database',
                })}
          </div>
        </div>

        {/* Dropzone + Paste Toggle */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          className={`border border-dashed rounded-xl p-6 text-center transition-colors ${
            isDragging
              ? 'border-[#0d9488] bg-teal-50/40'
              : 'border-stone-300 bg-stone-50/50 hover:border-stone-400'
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,text/csv"
            onChange={(e) => handleFileSelected(e.target.files?.[0])}
            className="hidden"
          />
          <div className="flex flex-col items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-white border border-stone-200 flex items-center justify-center text-stone-600">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div>
              <p className="text-sm font-semibold text-stone-900">
                {fileName
                  ? t('admin.csvImporter.file_loaded', {
                      name: fileName,
                      defaultValue: 'Loaded file: {{name}}',
                    })
                  : t(
                      'admin.csvImporter.drop_prompt',
                      'Drag a CSV file here or select one from your computer'
                    )}
              </p>
              <p className="text-xs text-stone-500 mt-1">
                {t(
                  'admin.csvImporter.drop_hint',
                  'Supports comma (,), semicolon (;) or tab delimiters, RFC-4180 quotes, and UTF-8 / ISO-8859-1.'
                )}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="px-4 py-2 bg-[#081e2b] hover:bg-[#0e2a38] text-white rounded-lg text-xs font-semibold transition-colors flex items-center gap-2 whitespace-nowrap shrink-0"
              >
                <Upload className="w-3.5 h-3.5" />
                {t('admin.csvImporter.choose_file', 'Choose CSV file')}
              </button>
              <button
                type="button"
                onClick={() => setShowPasteInput((prev) => !prev)}
                className="px-4 py-2 bg-white border border-stone-200 hover:bg-stone-100 text-stone-700 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
              >
                {showPasteInput
                  ? t('admin.csvImporter.hide_paste', 'Hide CSV editor')
                  : t('admin.csvImporter.paste_csv', 'Paste CSV text')}
              </button>
            </div>
          </div>
        </div>

        {showPasteInput && (
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-stone-700">
              {t('admin.csvImporter.direct_csv_label', 'Direct CSV content')}
            </label>
            <textarea
              value={rawCsvText}
              onChange={(e) =>
                loadCsvContent(
                  e.target.value,
                  t('admin.csvImporter.pasted_filename', 'pasted-csv.csv')
                )
              }
              placeholder="id,content,contentFormat,lat,lng,type,privacy,color,emoji,language,authorName,updatedAt,expiresAt,group"
              rows={6}
              className="w-full p-3 font-mono text-xs bg-white border border-stone-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0d9488]"
            />
          </div>
        )}

        <div className="px-4 py-3 bg-stone-50 border border-stone-200 rounded-lg text-xs text-stone-600 space-y-1">
          <p className="font-semibold text-stone-800">
            {t('admin.csvImporter.rich_format_title', 'Optional rich formatting (contentFormat)')}
          </p>
          <p>
            {t('admin.csvImporter.rich_format_desc', {
              maxVisible: MAX_NOTE_LENGTH,
              maxStorage: MAX_NOTE_STORAGE_LENGTH,
              defaultValue:
                'Use plain (default) for literal text or markdown for bold (**text**), italic (*text*), headings (## / ###), lists, blockquotes (>), and safe links (http/https/mailto). Raw HTML and embedded images are not allowed. Limits: max {{maxVisible}} visible characters and up to {{maxStorage}} stored.',
            })}
          </p>
        </div>
      </div>

      {/* Section 2: Mapping & Defaults */}
      {parsedCsv.headers.length > 0 && (
        <div className="bg-white border border-stone-200 rounded-xl p-6 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-stone-100 pb-4">
            <div>
              <h3 className="text-base font-bold text-stone-900">
                {t('admin.csvImporter.mapping_title', 'Column mapping and defaults')}
              </h3>
              <p className="text-xs text-stone-500 mt-1">
                {t('admin.csvImporter.mapping_stats', {
                  cols: parsedCsv.headers.length,
                  rows: parsedCsv.rows.length,
                  defaultValue: '{{cols}} columns detected · {{rows}} data rows · Active delimiter:',
                })}{' '}
                <span className="font-mono font-semibold">
                  {parsedCsv.delimiter === '\t'
                    ? t('admin.csvImporter.delimiter_tab', 'TAB')
                    : `"${parsedCsv.delimiter}"`}
                </span>
              </p>
            </div>

            <div className="flex items-center gap-2">
              <label htmlFor="csv-delimiter" className="text-xs font-medium text-stone-600 whitespace-nowrap">
                {t('admin.csvImporter.delimiter_label', 'Delimiter:')}
              </label>
              <select
                id="csv-delimiter"
                value={delimiterOption}
                onChange={(e) => setDelimiterOption(e.target.value as DelimiterOption)}
                className="px-3 py-1.5 bg-white border border-stone-300 rounded-lg text-xs font-medium text-stone-800"
              >
                <option value="auto">{t('admin.csvImporter.delimiter_auto', 'Auto')}</option>
                <option value=",">{t('admin.csvImporter.delimiter_comma', 'Comma (,)')}</option>
                <option value=";">{t('admin.csvImporter.delimiter_semicolon', 'Semicolon (;)')}</option>
                <option value={'\t'}>{t('admin.csvImporter.delimiter_tab_opt', 'Tab')}</option>
              </select>
            </div>
          </div>

          {/* Field Mapping Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {SPOTHEON_FIELD_DEFS.map((def) => (
              <div key={def.field} className="space-y-1">
                <label
                  htmlFor={`map-${def.field}`}
                  className="flex items-center justify-between text-xs font-semibold text-stone-800"
                >
                  <span>
                    {def.labelKey ? t(def.labelKey, { defaultValue: def.label }) : def.label}
                    {def.required && <span className="text-red-600 ml-1">*</span>}
                  </span>
                </label>
                <select
                  id={`map-${def.field}`}
                  value={mapping[def.field]}
                  onChange={(e) => handleMappingChange(def.field, e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-stone-300 rounded-lg text-xs text-stone-800 focus:outline-none focus:ring-2 focus:ring-[#0d9488]"
                >
                  <option value="">
                    {t('admin.csvImporter.unmapped_option', '— Unmapped (use default / skip) —')}
                  </option>
                  {parsedCsv.headers.map((header) => (
                    <option key={header} value={header}>
                      {header}
                    </option>
                  ))}
                </select>
                <p className="text-[11px] text-stone-500">
                  {t(def.hintKey, { ...(def.hintParams || {}), defaultValue: def.hint })}
                </p>
              </div>
            ))}
          </div>

          {/* Defaults & Batch Controls */}
          <div className="border-t border-stone-100 pt-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="space-y-1">
              <label htmlFor="def-format" className="block text-xs font-semibold text-stone-700">
                {t('admin.csvImporter.default_format_label', 'Default contentFormat')}
              </label>
              <select
                id="def-format"
                value={defaults.contentFormat || 'plain'}
                onChange={(e) =>
                  setDefaults((d) => ({ ...d, contentFormat: e.target.value as ContentFormat }))
                }
                className="w-full px-3 py-2 bg-white border border-stone-300 rounded-lg text-xs text-stone-800"
              >
                <option value="plain">
                  {t('admin.csvImporter.format_plain_opt', 'plain (literal text)')}
                </option>
                <option value="markdown">
                  {t('admin.csvImporter.format_markdown_opt', 'markdown (rich text)')}
                </option>
              </select>
            </div>

            <div className="space-y-1">
              <label htmlFor="def-author" className="block text-xs font-semibold text-stone-700">
                {t('admin.csvImporter.default_author_label', 'Default authorName')}
              </label>
              <input
                id="def-author"
                type="text"
                maxLength={100}
                value={defaults.authorName}
                onChange={(e) => setDefaults((d) => ({ ...d, authorName: e.target.value }))}
                className="w-full px-3 py-2 bg-white border border-stone-300 rounded-lg text-xs text-stone-800"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="def-privacy" className="block text-xs font-semibold text-stone-700">
                {t('admin.csvImporter.default_privacy_label', 'Default privacy')}
              </label>
              <select
                id="def-privacy"
                value={defaults.privacy}
                onChange={(e) => setDefaults((d) => ({ ...d, privacy: e.target.value as NotePrivacy }))}
                className="w-full px-3 py-2 bg-white border border-stone-300 rounded-lg text-xs text-stone-800"
              >
                <option value="public">{t('filters.privacy_public', 'Public')}</option>
                <option value="unlisted">{t('filters.privacy_unlisted', 'Unlisted')}</option>
                <option value="private">{t('filters.privacy_private', 'Private')}</option>
              </select>
            </div>

            <div className="space-y-1">
              <label htmlFor="def-language" className="block text-xs font-semibold text-stone-700">
                {t('admin.csvImporter.default_language_label', 'Default language')}
              </label>
              <select
                id="def-language"
                value={defaults.language}
                onChange={(e) => setDefaults((d) => ({ ...d, language: e.target.value }))}
                className="w-full px-3 py-2 bg-white border border-stone-300 rounded-lg text-xs text-stone-800"
              >
                {SUPPORTED_LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code}>
                    {resolveNoteLanguageDisplay(
                      l.code,
                      t('filters.language_unspecified', 'Unspecified')
                    )}{' '}
                    ({l.code})
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <label htmlFor="def-color" className="block text-xs font-semibold text-stone-700">
                  {t('admin.csvImporter.color_label', 'color')}
                </label>
                <input
                  id="def-color"
                  type="text"
                  value={defaults.color}
                  onChange={(e) => setDefaults((d) => ({ ...d, color: e.target.value }))}
                  className="w-full px-3 py-2 font-mono bg-white border border-stone-300 rounded-lg text-xs text-stone-800"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="def-emoji" className="block text-xs font-semibold text-stone-700">
                  {t('admin.csvImporter.emoji_label', 'emoji')}
                </label>
                <input
                  id="def-emoji"
                  type="text"
                  maxLength={10}
                  value={defaults.emoji}
                  onChange={(e) => setDefaults((d) => ({ ...d, emoji: e.target.value }))}
                  className="w-full px-3 py-2 bg-white border border-stone-300 rounded-lg text-xs text-stone-800"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label htmlFor="def-batch-size" className="block text-xs font-semibold text-stone-700">
                {t('admin.csvImporter.batch_size_label', 'Records per batch (1–500)')}
              </label>
              <input
                id="def-batch-size"
                type="number"
                min={1}
                max={500}
                value={defaults.batchSize}
                onChange={(e) =>
                  setDefaults((d) => ({
                    ...d,
                    batchSize: Math.max(1, Math.min(500, Number(e.target.value) || 20)),
                  }))
                }
                className="w-full px-3 py-2 font-mono tabular-nums bg-white border border-stone-300 rounded-lg text-xs text-stone-800"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="def-max-len" className="block text-xs font-semibold text-stone-700">
                {t('admin.csvImporter.stored_limit_label', {
                  maxVisible: MAX_NOTE_LENGTH,
                  defaultValue: 'Stored limit (max {{maxVisible}} visible)',
                })}
              </label>
              <select
                id="def-max-len"
                value={defaults.maxContentLength}
                onChange={(e) =>
                  setDefaults((d) => ({
                    ...d,
                    maxContentLength: Number(e.target.value) as 1000 | 2000 | 4000,
                  }))
                }
                className="w-full px-3 py-2 bg-white border border-stone-300 rounded-lg text-xs text-stone-800"
              >
                <option value={2000}>
                  {t('admin.csvImporter.stored_limit_2000', '2000 stored characters (CSV standard)')}
                </option>
                <option value={1000}>
                  {t('admin.csvImporter.stored_limit_1000', '1000 stored characters (strict)')}
                </option>
                <option value={4000}>
                  {t('admin.csvImporter.stored_limit_4000', {
                    max: MAX_NOTE_STORAGE_LENGTH,
                    defaultValue: '{{max}} stored characters (firestore.rules max)',
                  })}
                </option>
              </select>
            </div>

            <div className="space-y-1">
              <GroupCombobox
                id="def-group"
                compact
                label={t('admin.csvImporter.default_group_label', 'Default group (batch)')}
                value={defaults.group || ''}
                onChange={(val) => setDefaults((d) => ({ ...d, group: val }))}
                suggestions={availableGroupSuggestions}
                placeholder={t('admin.csvImporter.default_group_placeholder', 'Optional: batch group...')}
              />
            </div>

            <div className="sm:col-span-2 lg:col-span-4 flex items-end pt-1">
              <label className="flex items-center gap-2.5 text-xs font-medium text-stone-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={defaults.skipDuplicates}
                  onChange={(e) => setDefaults((d) => ({ ...d, skipDuplicates: e.target.checked }))}
                  className="w-4 h-4 accent-[#0d9488] rounded"
                />
                {t(
                  'admin.csvImporter.skip_duplicates_label',
                  'Skip exact duplicates by ID or matching location, format, and text (potential duplicates with different formatting show a warning without being skipped)'
                )}
              </label>
            </div>
          </div>
        </div>
      )}

      {/* Section 3: Validation Summary & Preview Table */}
      {prepared && (
        <div className="bg-white border border-stone-200 rounded-xl p-6 space-y-5">
          {/* Metrics Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <div className="p-3 bg-stone-50 border border-stone-200 rounded-lg">
              <p className="text-[11px] font-medium text-stone-500">
                {t('admin.csvImporter.metric_total', 'Total rows')}
              </p>
              <p className="text-xl font-bold text-stone-900 font-mono tabular-nums mt-0.5">
                {prepared.rows.length}
              </p>
            </div>
            <div className="p-3 bg-stone-50 border border-stone-200 rounded-lg">
              <p className="text-[11px] font-medium text-stone-500">
                {t('admin.csvImporter.metric_valid', 'Ready to import')}
              </p>
              <p className="text-xl font-bold text-emerald-700 font-mono tabular-nums mt-0.5">
                {prepared.validCount}
              </p>
            </div>
            <div className="p-3 bg-stone-50 border border-stone-200 rounded-lg">
              <p className="text-[11px] font-medium text-stone-500">
                {t('admin.csvImporter.metric_error', 'With errors')}
              </p>
              <p className="text-xl font-bold text-red-700 font-mono tabular-nums mt-0.5">
                {prepared.errorCount}
              </p>
            </div>
            <div className="p-3 bg-stone-50 border border-stone-200 rounded-lg">
              <p className="text-[11px] font-medium text-stone-500">
                {t('admin.csvImporter.metric_duplicate', 'Skipped duplicates')}
              </p>
              <p className="text-xl font-bold text-amber-700 font-mono tabular-nums mt-0.5">
                {prepared.duplicateCount}
              </p>
              {prepared.unchangedCount > 0 && (
                <p className="text-[11px] text-stone-500 mt-0.5">
                  {t('admin.csvImporter.unchanged_skipped_note', {
                    count: prepared.unchangedCount,
                    defaultValue: '{{count}} unchanged vs Firestore',
                  })}
                </p>
              )}
            </div>
            <div className="p-3 bg-stone-50 border border-stone-200 rounded-lg">
              <p className="text-[11px] font-medium text-stone-500">
                {t('admin.csvImporter.metric_batches', 'Batches to run')}
              </p>
              <p className="text-xl font-bold text-stone-900 font-mono tabular-nums mt-0.5">
                {remainingValidRows.length > 0
                  ? Math.ceil(remainingValidRows.length / Math.max(1, Math.min(500, defaults.batchSize || 20)))
                  : 0}
              </p>
            </div>
          </div>

          {/* Filter, Preview Toggle & Execute Action */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-1 p-1 bg-stone-100 rounded-lg w-fit">
                {(
                  [
                    {
                      id: 'all',
                      label: t('admin.csvImporter.tab_all', {
                        count: prepared.rows.length,
                        defaultValue: 'All ({{count}})',
                      }),
                    },
                    {
                      id: 'valid',
                      label: t('admin.csvImporter.tab_valid', {
                        count: prepared.validCount,
                        defaultValue: 'Valid ({{count}})',
                      }),
                    },
                    {
                      id: 'error',
                      label: t('admin.csvImporter.tab_error', {
                        count: prepared.errorCount,
                        defaultValue: 'Errors ({{count}})',
                      }),
                    },
                    {
                      id: 'duplicate',
                      label: t('admin.csvImporter.tab_duplicate', {
                        count: prepared.duplicateCount,
                        defaultValue: 'Duplicates ({{count}})',
                      }),
                    },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setPreviewFilter(tab.id)}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      previewFilter === tab.id
                        ? 'bg-white text-stone-900 shadow-sm'
                        : 'text-stone-600 hover:text-stone-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div
                role="group"
                aria-label={t('admin.csvImporter.preview_mode_aria', 'Content preview mode')}
                className="flex items-center gap-1 p-1 bg-stone-100 rounded-lg w-fit"
              >
                <button
                  type="button"
                  aria-pressed={previewMode === 'rendered'}
                  onClick={() => setPreviewMode('rendered')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    previewMode === 'rendered'
                      ? 'bg-white text-stone-900 shadow-sm'
                      : 'text-stone-600 hover:text-stone-900'
                  }`}
                >
                  {t('admin.csvImporter.preview_rendered', 'Rendered')}
                </button>
                <button
                  type="button"
                  aria-pressed={previewMode === 'raw'}
                  onClick={() => setPreviewMode('raw')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    previewMode === 'raw'
                      ? 'bg-white text-stone-900 shadow-sm'
                      : 'text-stone-600 hover:text-stone-900'
                  }`}
                >
                  {t('admin.csvImporter.preview_raw', 'Raw Markdown')}
                </button>
              </div>
            </div>

            {(() => {
              const remainingCount = remainingValidRows.length;
              const remainingBatches =
                remainingCount > 0
                  ? Math.ceil(remainingCount / Math.max(1, Math.min(500, defaults.batchSize || 20)))
                  : 0;
              const isResuming = activeCommittedRowIndices.size > 0 && remainingCount > 0;
              return (
                <button
                  type="button"
                  disabled={isImporting || remainingCount === 0 || !user?.emailVerified}
                  onClick={handleExecuteBatchImport}
                  className="px-5 py-2.5 bg-[#081e2b] hover:bg-[#0e2a38] disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-lg text-xs font-semibold transition-colors flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
                >
                  <Play className="w-3.5 h-3.5 text-[#00a88f]" />
                  {isImporting
                    ? t('admin.csvImporter.importing_batches', 'Importing batches...')
                    : isResuming
                      ? t(
                          remainingBatches === 1
                            ? 'admin.csvImporter.resume_button_one'
                            : 'admin.csvImporter.resume_button_other',
                          {
                            count: remainingCount,
                            batches: remainingBatches,
                            defaultValue:
                              remainingBatches === 1
                                ? 'Resume remaining {{count}} notes in {{batches}} batch'
                                : 'Resume remaining {{count}} notes in {{batches}} batches',
                          }
                        )
                      : t(
                          prepared.batchCount === 1
                            ? 'admin.csvImporter.import_button_one'
                            : 'admin.csvImporter.import_button_other',
                          {
                            count: prepared.validCount,
                            batches: prepared.batchCount,
                            defaultValue:
                              prepared.batchCount === 1
                                ? 'Import {{count}} notes in {{batches}} batch'
                                : 'Import {{count}} notes in {{batches}} batches',
                          }
                        )}
                </button>
              );
            })()}
          </div>

          {importError && (
            <div className="p-4 bg-red-50 border border-red-200 rounded-lg flex items-start gap-3 text-xs text-red-800">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
              <p>{importError}</p>
            </div>
          )}

          {batchProgress && (
            <div className="p-4 bg-stone-50 border border-stone-200 rounded-lg space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold text-stone-800 tabular-nums">
                <span>
                  {t('admin.csvImporter.batch_progress', {
                    current: batchProgress.currentBatch,
                    total: batchProgress.totalBatches,
                    defaultValue: 'Batch progress: {{current}} / {{total}}',
                  })}
                </span>
                <span>
                  {t('admin.csvImporter.batch_counts', {
                    created: batchProgress.createdCount,
                    failed: batchProgress.failedCount,
                    defaultValue: 'Created: {{created}} · Failed: {{failed}}',
                  })}
                </span>
              </div>
              <div className="w-full h-2 bg-stone-200 rounded-full overflow-hidden">
                <div
                  className="h-full bg-[#0d9488] transition-all duration-200"
                  style={{
                    width: `${
                      batchProgress.totalBatches > 0
                        ? Math.round((batchProgress.currentBatch / batchProgress.totalBatches) * 100)
                        : 0
                    }%`,
                  }}
                />
              </div>
            </div>
          )}

          {manifest.length > 0 && (
            <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 text-xs text-emerald-900">
                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                <span>
                  {t('admin.csvImporter.manifest_generated', {
                    count: manifest.filter((m) => m.status === 'created').length,
                    defaultValue: 'Manifest generated with {{count}} records saved in Firestore.',
                  })}
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => handleDownloadManifest('csv')}
                  className="px-3 py-1.5 bg-white border border-emerald-300 hover:bg-emerald-100 text-emerald-900 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
                >
                  {t('admin.csvImporter.download_manifest_csv', 'Download CSV Manifest')}
                </button>
                <button
                  type="button"
                  onClick={() => handleDownloadManifest('json')}
                  className="px-3 py-1.5 bg-white border border-emerald-300 hover:bg-emerald-100 text-emerald-900 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
                >
                  {t('admin.csvImporter.download_manifest_json', 'Download JSON Manifest')}
                </button>
              </div>
            </div>
          )}

          {/* Data Grid Preview */}
          <div className="border border-stone-200 rounded-lg overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-stone-50 border-b border-stone-200 text-stone-600 font-semibold">
                  <th className="py-2.5 px-3 whitespace-nowrap">
                    {t('admin.csvImporter.col_row', '#')}
                  </th>
                  <th className="py-2.5 px-3 whitespace-nowrap">
                    {t('admin.csvImporter.col_status', 'Status')}
                  </th>
                  <th className="py-2.5 px-3 whitespace-nowrap">
                    {t('admin.csvImporter.col_source_id', 'Source ID')}
                  </th>
                  <th className="py-2.5 px-3">
                    {t('admin.csvImporter.col_content_format', 'Content / Format')}
                  </th>
                  <th className="py-2.5 px-3 whitespace-nowrap text-right">
                    {t('admin.csvImporter.col_coordinates', 'Coordinates')}
                  </th>
                  <th className="py-2.5 px-3 whitespace-nowrap">
                    {t('admin.csvImporter.col_group', 'Group')}
                  </th>
                  <th className="py-2.5 px-3 whitespace-nowrap">
                    {t('admin.csvImporter.col_privacy', 'Privacy')}
                  </th>
                  <th className="py-2.5 px-3 whitespace-nowrap">
                    {t('admin.csvImporter.col_updated_at', 'updatedAt')}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {filteredPreviewRows.slice(0, 100).map((row) => (
                  <tr key={row.rowIndex} className="hover:bg-stone-50/80 align-top">
                    <td className="py-2.5 px-3 font-mono tabular-nums text-stone-500">
                      {row.rowIndex}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      {row.status === 'valid' ? (
                        <span className="text-emerald-700 font-semibold">
                          {t('admin.csvImporter.status_valid', 'Valid')}
                        </span>
                      ) : row.status === 'duplicate' ? (
                        <span className="text-amber-700 font-semibold">
                          {t('admin.csvImporter.status_duplicate', 'Duplicate')}
                        </span>
                      ) : (
                        <span className="text-red-700 font-semibold">
                          {t('admin.csvImporter.status_error', 'Error')}
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-stone-600 whitespace-nowrap">
                      {row.sourceId || t('admin.csvImporter.id_auto', 'auto')}
                    </td>
                    <td className="py-2.5 px-3 max-w-md space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2 text-[11px]">
                        <span
                          className={`px-1.5 py-0.5 rounded font-mono font-semibold ${
                            row.contentFormat === 'markdown'
                              ? 'bg-teal-50 text-teal-800 border border-teal-200'
                              : 'bg-stone-100 text-stone-700 border border-stone-200'
                          }`}
                        >
                          {row.contentFormat}
                        </span>
                        <span className="font-mono tabular-nums text-stone-500">
                          {t('admin.csvImporter.counts_inline', {
                            visible: row.visibleLength,
                            max: MAX_NOTE_LENGTH,
                            storage: row.storageLength,
                            defaultValue: '{{visible}}/{{max}} vis. · {{storage}} st.',
                          })}
                        </span>
                      </div>

                      {previewMode === 'rendered' && row.contentFormat === 'markdown' ? (
                        <div className="max-h-40 overflow-y-auto rounded-lg bg-stone-50/80 border border-stone-200/80 px-2.5 py-2 text-xs text-stone-800">
                          <RichTextViewer
                            content={row.previewContent}
                            contentFormat="markdown"
                            variant="compact"
                            tone="light"
                          />
                        </div>
                      ) : (
                        <div
                          className={`max-h-40 overflow-y-auto rounded-lg border border-stone-200/80 px-2.5 py-2 whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-stone-800 ${
                            previewMode === 'raw' ? 'bg-stone-100/80 font-mono text-[11px]' : 'bg-stone-50/60 text-xs'
                          }`}
                        >
                          {row.previewContent || row.raw[mapping.content] || '—'}
                        </div>
                      )}

                      {row.errors.length > 0 && (
                        <p className="text-red-700 font-medium">{row.errors.join(' ')}</p>
                      )}
                      {row.warnings.length > 0 && (
                        <p className="text-amber-700 font-medium">{row.warnings.join(' ')}</p>
                      )}
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-right text-stone-700 whitespace-nowrap">
                      {row.payload
                        ? `${row.payload.location.lat.toFixed(5)}, ${row.payload.location.lng.toFixed(5)}`
                        : '—'}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      {row.groupDisplay ? (
                        <span className="inline-flex items-center px-2 py-0.5 rounded bg-teal-50 text-[#0d9488] border border-teal-200 text-[11px] font-semibold">
                          {row.groupDisplay}
                        </span>
                      ) : (
                        <span className="text-stone-400 italic">
                          {t('admin.csvImporter.ungrouped', 'Ungrouped')}
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-stone-700 whitespace-nowrap">
                      {row.payload?.privacy === 'public'
                        ? t('filters.privacy_public', 'Public')
                        : row.payload?.privacy === 'unlisted'
                          ? t('filters.privacy_unlisted', 'Unlisted')
                          : row.payload?.privacy === 'private'
                            ? t('filters.privacy_private', 'Private')
                            : '—'}
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-stone-600 whitespace-nowrap">
                      {row.payload?.customUpdatedAt
                        ? row.payload.customUpdatedAt.toDate().toISOString().slice(0, 10)
                        : 'serverTimestamp'}
                    </td>
                  </tr>
                ))}
                {filteredPreviewRows.length === 0 && (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-stone-500">
                      {t('admin.csvImporter.empty_filtered', 'No rows match the selected filter.')}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
            {filteredPreviewRows.length > 100 && (
              <div className="px-3 py-2 bg-stone-50 border-t border-stone-200 text-[11px] text-stone-500">
                {t('admin.csvImporter.truncated_preview', {
                  total: filteredPreviewRows.length,
                  defaultValue:
                    'Showing first 100 of {{total}} rows (all rows are validated and imported).',
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
