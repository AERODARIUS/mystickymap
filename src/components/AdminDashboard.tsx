import React, { useState, useEffect } from 'react';
import {
  collection,
  query,
  orderBy,
  onSnapshot,
  doc,
  updateDoc,
  getDoc,
  deleteDoc,
} from 'firebase/firestore';
import { User } from 'firebase/auth';
import { useTranslation } from 'react-i18next';
import { db, logAnalyticsEvent } from '../firebase';
import { NoteReport, Note, ModerationState, Comment } from '../types';
import {
  Settings,
  Trash2,
  CheckCircle,
  Clock,
  MapPin,
  AlertCircle,
  MessageCircle,
  FileSpreadsheet,
  Notebook,
  Flag,
  Layers,
} from 'lucide-react';
import { AdminCsvImporter } from './AdminCsvImporter';
import { AdminNotesManager } from './AdminNotesManager';
import { AdminCustomMapsManager } from './AdminCustomMapsManager';
import { NoteContent } from './NoteTranslation';
import { RichTextViewer } from './RichTextViewer';
import { syncAdminModerationToCustomMaps } from '../services/customMapsService';

interface AdminDashboardProps {
  onClose: () => void;
  user: User | null;
  onFocusNote?: (note: Note) => void;
}

type AdminSection = 'moderation' | 'notes' | 'custom_maps' | 'import_csv';

export const AdminDashboard = ({ onClose, user, onFocusNote }: AdminDashboardProps) => {
  const { t } = useTranslation();
  const [activeSection, setActiveSection] = useState<AdminSection>('moderation');

  // Reports state
  const [reports, setReports] = useState<NoteReport[]>([]);
  const [reportsLoading, setReportsLoading] = useState(true);
  const [reportsError, setReportsError] = useState<string | null>(null);
  const [filter, setFilter] = useState<'pending' | 'resolved' | 'dismissed'>('pending');

  // Subscribe once per dashboard session, only after a tool needs the full collection.
  const [notesRequested, setNotesRequested] = useState(false);
  const [adminNotes, setAdminNotes] = useState<Note[]>([]);
  const [notesLoading, setNotesLoading] = useState(true);
  const [notesError, setNotesError] = useState<string | null>(null);

  const openNotesTool = (section: 'notes' | 'import_csv') => {
    setNotesRequested(true);
    setActiveSection(section);
  };

  useEffect(() => {
    const q = query(collection(db, 'reports'), orderBy('createdAt', 'desc'));
    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const newReports = snapshot.docs.map((d) => ({
          id: d.id,
          ...d.data(),
        })) as NoteReport[];
        setReports(newReports);
        setReportsLoading(false);
        setReportsError(null);
      },
      (error) => {
        console.error('Failed to list reports:', error);
        setReportsError(
          error instanceof Error
            ? error.message
            : t(
                'admin.reports.load_error',
                'Could not read reports. Verify that your UID is in the admins collection.'
              )
        );
        setReportsLoading(false);
      }
    );
    return unsubscribe;
  }, [t]);

  useEffect(() => {
    if (!notesRequested) return;
    const q = query(collection(db, 'notes'), orderBy('createdAt', 'desc'));
    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const loaded = snapshot.docs.map((d) => ({
          id: d.id,
          ...d.data(),
        })) as Note[];
        setAdminNotes(loaded);
        setNotesLoading(false);
        setNotesError(null);
      },
      (error) => {
        console.error('Failed to list admin notes:', error);
        setNotesError(
          error instanceof Error
            ? error.message
            : t(
                'admin.notes.load_error',
                'Could not list all notes. Verify administrator permissions in /admins/{uid}.'
              )
        );
        setNotesLoading(false);
      }
    );
    return unsubscribe;
  }, [notesRequested, t]);

  const handleAction = async (report: NoteReport, action: 'dismiss' | 'remove') => {
    try {
      if (action === 'remove') {
        if (report.commentId && report.noteId) {
          const commentRef = doc(db, 'notes', report.noteId, 'comments', report.commentId);
          await deleteDoc(commentRef);
        } else if (report.noteId) {
          const noteRef = doc(db, 'notes', report.noteId);
          const affectedNote = await getDoc(noteRef);
          await updateDoc(noteRef, { moderationState: 'removed' as ModerationState });
          if (affectedNote.exists()) {
            await syncAdminModerationToCustomMaps(
              { ...affectedNote.data(), id: affectedNote.id } as Note,
              'removed'
            );
          }
        }
        await updateDoc(doc(db, 'reports', report.id), { status: 'resolved' });
      } else {
        await updateDoc(doc(db, 'reports', report.id), { status: 'dismissed' });
      }
      logAnalyticsEvent('admin_moderation_action', { action, report_id: report.id });
    } catch (error) {
      setReportsError(error instanceof Error ? error.message : String(error));
    }
  };

  const pendingReportsCount = reports.filter((r) => r.status === 'pending').length;
  const filteredReports = reports.filter((r) => r.status === filter);

  return (
    <div className="fixed inset-0 z-[110] bg-stone-50 flex flex-col">
      {/* Top Bar */}
      <header className="bg-white border-b border-stone-200 px-6 py-3.5 flex items-center justify-between gap-6 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="p-2 bg-[#081e2b] text-white rounded-lg shrink-0">
            <Settings className="w-4 h-4 text-[#00a88f]" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h2 className="text-base font-bold text-stone-900 leading-tight whitespace-nowrap">
              {t('admin.title', 'Spotheon Admin Panel')}
            </h2>
            <p className="text-xs text-stone-500 truncate">
              {user?.displayName || t('admin.admin_fallback', 'Admin')}
              {user?.email ? ` · ${user.email}` : ''}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="px-4 py-2 bg-stone-100 hover:bg-stone-200 text-stone-700 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
        >
          {t('admin.close_panel', 'Close panel')}
        </button>
      </header>

      {/* Workspace Body: Sidebar + Main Viewport */}
      <div className="flex-1 flex flex-col md:flex-row overflow-hidden">
        {/* Navigation Sidebar (desktop) / Tab Bar (mobile) */}
        <aside className="bg-white border-b md:border-b-0 md:border-r border-stone-200 md:w-60 shrink-0 p-3 flex md:flex-col gap-1 overflow-x-auto">
          <button
            type="button"
            onClick={() => setActiveSection('moderation')}
            className={`px-3 py-2.5 rounded-lg text-xs font-semibold flex items-center justify-between gap-3 transition-colors whitespace-nowrap shrink-0 ${
              activeSection === 'moderation'
                ? 'bg-[#081e2b] text-white'
                : 'text-stone-600 hover:bg-stone-100 hover:text-stone-900'
            }`}
          >
            <span className="flex items-center gap-2.5">
              <Flag className="w-4 h-4" />
              {t('admin.tabs.moderation', 'Moderation')}
            </span>
            <span className="font-mono tabular-nums text-[11px] opacity-80">
              {pendingReportsCount}
            </span>
          </button>

          <button
            type="button"
            onClick={() => openNotesTool('notes')}
            className={`px-3 py-2.5 rounded-lg text-xs font-semibold flex items-center justify-between gap-3 transition-colors whitespace-nowrap shrink-0 ${
              activeSection === 'notes'
                ? 'bg-[#081e2b] text-white'
                : 'text-stone-600 hover:bg-stone-100 hover:text-stone-900'
            }`}
          >
            <span className="flex items-center gap-2.5">
              <Notebook className="w-4 h-4" />
              {t('admin.tabs.notes', 'Notes')}
            </span>
            {!notesLoading && !notesError && (
              <span className="font-mono tabular-nums text-[11px] opacity-80">
                {adminNotes.length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveSection('custom_maps')}
            className={`px-3 py-2.5 rounded-lg text-xs font-semibold flex items-center justify-between gap-3 transition-colors whitespace-nowrap shrink-0 ${
              activeSection === 'custom_maps'
                ? 'bg-[#081e2b] text-white'
                : 'text-stone-600 hover:bg-stone-100 hover:text-stone-900'
            }`}
          >
            <span className="flex items-center gap-2.5">
              <Layers className="w-4 h-4" />
              {t('admin.tabs.custom_maps', 'Custom maps')}
            </span>
          </button>

          <button
            type="button"
            onClick={() => openNotesTool('import_csv')}
            className={`px-3 py-2.5 rounded-lg text-xs font-semibold flex items-center justify-between gap-3 transition-colors whitespace-nowrap shrink-0 ${
              activeSection === 'import_csv'
                ? 'bg-[#081e2b] text-white'
                : 'text-stone-600 hover:bg-stone-100 hover:text-stone-900'
            }`}
          >
            <span className="flex items-center gap-2.5">
              <FileSpreadsheet className="w-4 h-4" />
              {t('admin.tabs.import_csv', 'Import CSV')}
            </span>
          </button>
        </aside>

        {/* Main Content Viewport */}
        <main className="flex-1 overflow-auto p-6">
          <div className="max-w-6xl mx-auto">
            {activeSection === 'moderation' && (
              <div className="space-y-6">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex items-center gap-1 p-1 bg-stone-200/60 rounded-lg w-fit">
                    {(['pending', 'resolved', 'dismissed'] as const).map((f) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => setFilter(f)}
                        className={`px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                          filter === f
                            ? 'bg-white text-stone-900 shadow-sm'
                            : 'text-stone-600 hover:text-stone-900'
                        }`}
                      >
                        {t(`admin.reports.status_${f}`, f)}{' '}
                        <span className="font-mono tabular-nums">
                          ({reports.filter((r) => r.status === f).length})
                        </span>
                      </button>
                    ))}
                  </div>
                </div>

                {reportsError && (
                  <div className="p-4 bg-red-50 border border-red-200 rounded-lg flex items-start gap-3 text-xs text-red-800">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                    <p>{reportsError}</p>
                  </div>
                )}

                {reportsLoading ? (
                  <div className="bg-white border border-stone-200 rounded-xl p-12 text-center text-xs text-stone-500">
                    {t('admin.reports.loading', 'Loading reports...')}
                  </div>
                ) : filteredReports.length === 0 ? (
                  <div className="bg-white border border-stone-200 rounded-xl p-16 flex flex-col items-center text-center gap-3">
                    <CheckCircle className="w-10 h-10 text-stone-300" />
                    <div>
                      <p className="text-base font-bold text-stone-900">
                        {t('admin.reports.empty_title', 'No pending reports')}
                      </p>
                      <p className="text-xs text-stone-500 mt-1">
                        {t('admin.reports.empty_desc', {
                          status: t(`admin.reports.status_${filter}`, filter),
                          defaultValue: `There are no items in "${filter}" status right now.`,
                        })}
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="grid gap-4">
                    {filteredReports.map((report) => (
                      <ReportCard key={report.id} report={report} onAction={handleAction} />
                    ))}
                  </div>
                )}
              </div>
            )}

            {activeSection === 'notes' && (
              <AdminNotesManager
                notes={adminNotes}
                loading={notesLoading}
                error={notesError}
                onFocusNote={onFocusNote}
              />
            )}

            {activeSection === 'custom_maps' && (
              <AdminCustomMapsManager user={user} />
            )}

            {activeSection === 'import_csv' && (notesError ? (
              <p role="alert" className="text-sm text-red-800">{t('admin.notes.load_error')}</p>
            ) : notesLoading ? (
              <p role="status" className="text-sm text-stone-600">{t('admin.csvImporter.loading_existing')}</p>
            ) : (
              <AdminCsvImporter
                user={user}
                existingNotes={adminNotes}
                notesLoading={notesLoading}
              />
            ))}
          </div>
        </main>
      </div>
    </div>
  );
};

const ReportCard = ({
  report,
  onAction,
}: {
  report: NoteReport;
  onAction: (r: NoteReport, a: 'dismiss' | 'remove') => void;
}) => {
  const { t } = useTranslation();
  const [note, setNote] = useState<Note | null>(null);
  const [comment, setComment] = useState<Comment | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const fetchData = async () => {
      try {
        if (report.noteId) {
          const snap = await getDoc(doc(db, 'notes', report.noteId));
          if (snap.exists()) {
            setNote({ id: snap.id, ...snap.data() } as Note);
          }
        }

        if (report.commentId && report.noteId) {
          const snap = await getDoc(
            doc(db, 'notes', report.noteId, 'comments', report.commentId)
          );
          if (snap.exists()) {
            setComment({ id: snap.id, ...snap.data() } as Comment);
          }
        }
      } catch (e) {
        console.error('Failed to fetch reported content', e);
      } finally {
        setLoading(false);
      }
    };
    fetchData();
  }, [report.noteId, report.commentId]);

  return (
    <div className="bg-white rounded-xl border border-stone-200 overflow-hidden flex flex-col md:flex-row">
      {/* Left: Report Info */}
      <div className="flex-1 p-5 space-y-4">
        <div className="flex flex-wrap items-center gap-2 text-xs text-stone-500">
          <span
            className={`font-semibold ${
              report.reason === 'threat' || report.reason === 'hate_speech'
                ? 'text-red-700'
                : 'text-amber-700'
            }`}
          >
            {t(`report.reasons.${report.reason}`, report.reason.replace('_', ' '))}
          </span>
          <span aria-hidden="true">·</span>
          <span className="flex items-center gap-1 font-mono tabular-nums">
            <Clock className="w-3.5 h-3.5" />
            {report.createdAt.toDate().toLocaleString()}
          </span>
        </div>

        <div>
          <h4 className="text-xs font-semibold text-stone-700 mb-1.5">
            {t('admin.reports.details_heading', 'Report details')}
          </h4>
          <p className="text-xs text-stone-700 bg-stone-50 border border-stone-200 p-3 rounded-lg leading-relaxed">
            {report.details || t('admin.reports.no_details', 'No additional comments.')}
          </p>
        </div>

        {report.status === 'pending' && (
          <div className="flex gap-2 pt-1">
            <button
              type="button"
              onClick={() => onAction(report, 'remove')}
              className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white rounded-lg text-xs font-semibold transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5" />
              {t('admin.reports.remove_content', 'Remove content')}
            </button>
            <button
              type="button"
              onClick={() => onAction(report, 'dismiss')}
              className="px-4 py-2 bg-stone-100 hover:bg-stone-200 text-stone-700 rounded-lg text-xs font-semibold transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <CheckCircle className="w-3.5 h-3.5" />
              {t('admin.reports.dismiss', 'Dismiss')}
            </button>
          </div>
        )}
      </div>

      {/* Right: Content Preview */}
      <div className="w-full md:w-96 bg-stone-50 p-5 border-t md:border-t-0 md:border-l border-stone-200 flex flex-col">
        <h4 className="text-xs font-semibold text-stone-600 mb-3">
          {t('admin.reports.preview_heading', {
            type: report.commentId
              ? t('admin.reports.content_comment', 'Comment')
              : t('admin.reports.content_note', 'Note'),
            defaultValue: `Preview (${report.commentId ? 'Comment' : 'Note'})`,
          })}
        </h4>
        {loading ? (
          <div className="text-xs text-stone-400">
            {t('admin.reports.loading_content', 'Loading content...')}
          </div>
        ) : !note && !comment ? (
          <div className="flex flex-col items-center justify-center flex-1 text-stone-400 text-xs py-6 gap-1.5">
            <AlertCircle className="w-5 h-5" />
            {t('admin.reports.unavailable', 'Content unavailable or deleted.')}
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex items-center gap-2.5">
              <div
                className="w-8 h-8 rounded-lg flex items-center justify-center text-base border border-stone-200 shrink-0"
                style={{ backgroundColor: note?.color || '#f5f5f4' }}
              >
                {report.commentId ? (
                  <MessageCircle className="w-4 h-4 text-stone-600" />
                ) : (
                  note?.emoji || '📍'
                )}
              </div>
              <div className="min-w-0">
                <p className="text-xs font-semibold text-stone-900 truncate">
                  {comment ? comment.authorName : note?.authorName}
                </p>
                <div className="flex items-center gap-1 text-[11px] font-mono tabular-nums text-stone-500">
                  <MapPin className="w-3 h-3" />
                  {note
                    ? `${note.location.lat.toFixed(4)}, ${note.location.lng.toFixed(4)}`
                    : t('admin.reports.unknown_location', 'Unknown location')}
                </div>
              </div>
            </div>
            <div className="text-xs text-stone-800 leading-relaxed bg-white p-3 rounded-lg border border-stone-200 max-h-44 overflow-y-auto">
              {comment ? (
                <RichTextViewer content={comment.content} contentFormat={comment.contentFormat} variant="comment" />
              ) : (
                <NoteContent noteId={note?.id} privacy={note?.privacy} content={note?.content || ''} contentFormat={note?.contentFormat} language={note?.language} />
              )}
            </div>
            {comment && (
              <p className="text-[11px] text-stone-500">
                {t('admin.reports.reply_to', {
                  author: note?.authorName || t('common.explorer', 'Explorer'),
                  defaultValue: `Reply to note by ${note?.authorName || 'Explorer'}`,
                })}
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
