import React, { Suspense, lazy, useState, useRef, useEffect, useCallback } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { X, Send, Trash2, MessageSquare, Clock, AlertTriangle, Pencil } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { User } from 'firebase/auth';
import {
  Note,
  MAX_COMMENT_LENGTH,
  MAX_COMMENT_STORAGE_LENGTH,
  Comment,
} from '../types';
import { useFeatureFlags } from '../hooks/useFeatureFlags';
import { useComments } from '../hooks/useComments';
import { NoteContent } from './NoteTranslation';
import { RichTextViewer } from './RichTextViewer';
import type { RichTextEditorChangeMeta, RichTextEditorHandle } from './RichTextEditor';
import { validateContentLimits } from '../lib/richText';
import { isNoteExpired } from '../lib/expiration';
import { verifyProtectedAction } from '../lib/fraudDefense';
import { useSpatialNotesOptional } from '../context/SpatialNotesContext';

const LazyRichTextEditor = lazy(() => import('./RichTextEditor'));

interface CommentsViewProps {
  note: Note | null;
  isOpen: boolean;
  user: User | null;
  onClose: () => void;
  onEditNote?: (note: Note) => void;
  onReportComment: (comment: Comment) => void;
  onReportNote: (note: Note) => void;
  onRequestVerifyEmail?: () => void;
  onEnsureNoteDetail?: (noteId: string) => Promise<Note | null> | void;
}

export const CommentsView = ({ note, isOpen, user, onClose, onEditNote, onReportComment, onReportNote, onRequestVerifyEmail, onEnsureNoteDetail }: CommentsViewProps) => {
  const { t } = useTranslation();
  const { flags } = useFeatureFlags();
  const spatial = useSpatialNotesOptional();
  const [hydratedNote, setHydratedNote] = useState<Note | null>(null);
  const [commentMarkdown, setCommentMarkdown] = useState('');
  const [visibleLength, setVisibleLength] = useState(0);
  const [storageLength, setStorageLength] = useState(0);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const { comments, loading, addComment, deleteComment } = useComments(note?.id || null, user);
  const scrollRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<RichTextEditorHandle>(null);

  useEffect(() => {
    if (!isOpen || !note?.isPartialBody) return;
    const loader = onEnsureNoteDetail ?? (spatial?.enabled ? spatial.ensureNoteDetail : undefined);
    if (!loader) return;
    let active = true;
    Promise.resolve(loader(note.id)).then((fullNote) => {
      if (active && fullNote) {
        setHydratedNote(fullNote);
      }
    }).catch(() => {});
    return () => {
      active = false;
    };
  }, [isOpen, note?.id, note?.isPartialBody, onEnsureNoteDetail, spatial]);

  const effectiveNote =
    note && hydratedNote && hydratedNote.id === note.id && note.isPartialBody
      ? hydratedNote
      : note;

  // Auto-scroll to bottom when comments change
  useEffect(() => {
    if (scrollRef.current && !loading && typeof scrollRef.current.scrollTo === 'function') {
      scrollRef.current.scrollTo({
        top: scrollRef.current.scrollHeight,
        behavior: 'smooth'
      });
    }
  }, [comments, loading]);

  const handleEditorChange = useCallback((markdown: string, meta: RichTextEditorChangeMeta) => {
    setCommentMarkdown(markdown);
    setVisibleLength(meta.visibleLength);
    setStorageLength(meta.storageLength);
  }, []);

  const validation = validateContentLimits(
    visibleLength,
    commentMarkdown,
    MAX_COMMENT_LENGTH,
    MAX_COMMENT_STORAGE_LENGTH
  );

  const submitComment = useCallback(async () => {
    if (!validation.valid || isSubmitting) return;

    setIsSubmitting(true);
    try {
      await verifyProtectedAction('CREATE_COMMENT');
      await addComment(commentMarkdown.trim(), 'markdown');
      editorRef.current?.clear();
      setCommentMarkdown('');
      setVisibleLength(0);
      setStorageLength(0);
    } catch {
      // Logged and reported via handleFirestoreError in useComments; keep editor intact and avoid unhandled rejection
    } finally {
      setIsSubmitting(false);
    }
  }, [validation.valid, isSubmitting, addComment, commentMarkdown]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitComment();
  };

  if (!note) return null;

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center pointer-events-none">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="absolute inset-0 bg-stone-900/60 backdrop-blur-sm pointer-events-auto"
          />

          <motion.div
            data-testid="comments-view-panel"
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ type: 'spring', damping: 25, stiffness: 200 }}
            className="relative w-full h-[100dvh] max-h-none rounded-none sm:h-auto sm:max-w-lg sm:rounded-3xl bg-white shadow-2xl pointer-events-auto flex flex-col sm:max-h-[75dvh]"
          >
            {/* Header */}
            <div className="flex items-center justify-between p-4 pt-[max(1rem,env(safe-area-inset-top))] sm:p-6 border-b border-stone-100 shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-full flex items-center justify-center shrink-0" style={{ backgroundColor: note.color || '#10b981' }}>
                  <MessageSquare className="w-5 h-5 text-white" />
                </div>
                <div className="min-w-0">
                  <h3 className="font-black text-stone-900 text-lg leading-tight">{t('comments.title')}</h3>
                  <p className="text-[10px] text-stone-400 font-bold uppercase tracking-widest truncate">{t('anchor.created_by')} {note.authorName}</p>
                </div>
              </div>
              <button
                onClick={onClose}
                className="min-w-[44px] min-h-[44px] flex items-center justify-center p-2 hover:bg-stone-100 rounded-full transition-colors shrink-0"
                aria-label={t('common.close', 'Close')}
              >
                <X className="w-6 h-6 text-stone-400" />
              </button>
            </div>

            {/* Note Context */}
            <div className="px-6 py-4 bg-stone-50 border-b border-stone-100 space-y-2 shrink-0">
              {isNoteExpired(note) && (
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2">
                    <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-black uppercase tracking-wider">
                      {t('expiration.expired_badge', 'Expired')}
                    </span>
                  </div>
                  {user && note.authorId === user.uid && onEditNote && (
                    <button
                      type="button"
                      onClick={() => onEditNote(note)}
                      className="px-2.5 py-1 rounded-lg bg-[#081e2b] text-white hover:bg-[#0e2a38] text-[11px] font-bold flex items-center gap-1 transition-colors"
                    >
                      <Pencil className="w-3 h-3 text-[#00a88f]" />
                      <span>{t('anchor.renew_note', 'Renew')}</span>
                    </button>
                  )}
                </div>
              )}
              <div className="flex items-center justify-between gap-4">
                <div className="text-sm text-stone-600 flex-1 max-h-36 overflow-y-auto overscroll-contain touch-pan-y scrollbar-thin min-w-0">
                  <NoteContent
                    key={effectiveNote?.id || note.id}
                    noteId={effectiveNote?.id || note.id}
                    privacy={effectiveNote?.privacy ?? note.privacy}
                    content={effectiveNote?.content || ''}
                    contentFormat={effectiveNote?.contentFormat}
                    language={effectiveNote?.language}
                    variant="compact"
                    tone="light"
                  />
                </div>
                {flags.enableModeration && (
                  <button
                    onClick={() => onReportNote(note)}
                    className="p-2 text-stone-600 hover:text-amber-500 transition-colors shrink-0"
                    title={t('comments.report_note', 'Report Note')}
                  >
                    <AlertTriangle className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>

            {/* Comments List */}
            <div
              ref={scrollRef}
              className="flex-1 min-h-0 overflow-y-auto overscroll-contain touch-pan-y scrollbar-thin px-6 py-5 space-y-5"
            >
              {loading ? (
                <div className="flex flex-col items-center justify-center py-10 space-y-3">
                  <div className="w-6 h-6 border-2 border-stone-200 border-t-stone-600 rounded-full animate-spin" />
                  <p className="text-xs text-stone-400 font-medium">{t('comments.loading')}</p>
                </div>
              ) : comments.length === 0 ? (
                <div className="text-center py-10 space-y-4">
                  <div className="w-12 h-12 bg-stone-100 rounded-full flex items-center justify-center mx-auto">
                    <MessageSquare className="w-6 h-6 text-stone-300" />
                  </div>
                  <p className="text-stone-400 text-sm italic">{t('comments.no_comments')}</p>
                </div>
              ) : (
                comments.map((comment) => (
                  <div key={comment.id} className="group flex gap-3">
                    <div className="flex-1 space-y-1 min-w-0">
                      <div className="flex items-center justify-between">
                        <p className="text-[11px] font-black text-stone-900">{comment.authorName}</p>
                        <div className="flex items-center gap-2">
                          <span className="flex items-center gap-1 text-[9px] text-stone-400 font-bold uppercase tracking-tighter">
                            <Clock className="w-2.5 h-2.5" />
                            {comment.createdAt?.toDate ? comment.createdAt.toDate().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '...'}
                          </span>
                          {user && (comment.authorId === user.uid || note.authorId === user.uid) && (
                            <button
                              onClick={() => {
                                Promise.resolve(deleteComment(comment.id)).catch(() => {
                                  // Logged and reported via handleFirestoreError in useComments
                                });
                              }}
                              className="p-1 text-stone-300 hover:text-red-500 transition-colors"
                              aria-label={t('comments.delete')}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {flags.enableModeration && (
                            <button
                              onClick={() => onReportComment(comment)}
                              className="p-1 text-stone-600 hover:text-amber-500 transition-colors"
                              title={t('comments.report_comment', 'Report Comment')}
                            >
                              <AlertTriangle className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                      <div className="p-3 bg-stone-100 rounded-2xl rounded-tl-none">
                        <RichTextViewer
                          content={comment.content}
                          contentFormat={comment.contentFormat}
                          variant="comment"
                          tone="light"
                          className="text-stone-700"
                        />
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* Input Area */}
            <div className="p-4 sm:p-6 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] sm:pb-6 border-t border-stone-100 bg-white rounded-none sm:rounded-b-3xl shrink-0">
              {user && user.emailVerified === false ? (
                <div
                  data-testid="comments-verify-email-prompt"
                  className="p-4 bg-amber-50 rounded-2xl border border-amber-200 flex items-center justify-between gap-3 flex-wrap"
                >
                  <p className="text-xs text-amber-950 font-semibold">
                    {t('auth.verify_comment_prompt')}
                  </p>
                  {onRequestVerifyEmail && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onRequestVerifyEmail();
                      }}
                      className="px-3 py-1.5 rounded-xl bg-[#081e2b] text-white hover:bg-[#0e2a38] text-xs font-bold transition-colors shrink-0"
                    >
                      {t('auth.verify_banner_action')}
                    </button>
                  )}
                </div>
              ) : user ? (
                <form onSubmit={handleSubmit} className="space-y-2.5">
                  <Suspense
                    fallback={
                      <div className="w-full h-24 bg-stone-100 rounded-2xl flex items-center justify-center text-xs text-stone-400">
                        {t('comments.loading_editor', 'Loading editor...')}
                      </div>
                    }
                  >
                    <LazyRichTextEditor
                      ref={editorRef}
                      mode="comment"
                      initialContent=""
                      contentFormat="markdown"
                      maxVisibleLength={MAX_COMMENT_LENGTH}
                      maxStorageLength={MAX_COMMENT_STORAGE_LENGTH}
                      placeholder={t('comments.placeholder')}
                      compact
                      className="bg-stone-100 border-stone-200 focus-within:ring-stone-900"
                      onChange={handleEditorChange}
                      onSubmitShortcut={submitComment}
                    />
                  </Suspense>

                  {validation.exceedsStorage && (
                    <p className="text-[11px] font-semibold text-red-600 px-1" role="alert">
                      {t(
                        'comments.storage_limit_error',
                        'Formatted comment is too long to save. Please shorten the text or links.'
                      )}{' '}
                      ({storageLength} / {MAX_COMMENT_STORAGE_LENGTH})
                    </p>
                  )}

                  <div className="flex justify-between items-center gap-3 px-1">
                    <div className="flex items-center gap-2 min-w-0">
                      <p className={`text-[10px] font-bold ${visibleLength >= MAX_COMMENT_LENGTH || validation.exceedsStorage ? 'text-red-500' : 'text-stone-400'}`}>
                        {visibleLength} / {MAX_COMMENT_LENGTH}
                      </p>
                      {visibleLength >= MAX_COMMENT_LENGTH && (
                        <p className="text-[10px] font-bold text-red-500 uppercase tracking-tighter truncate">{t('comments.character_limit')}</p>
                      )}
                    </div>

                    <button
                      type="submit"
                      disabled={!validation.valid || isSubmitting}
                      aria-label={t('comments.send')}
                      className="px-4 py-2 bg-[#081e2b] text-[#00a88f] hover:text-white rounded-xl disabled:opacity-30 disabled:cursor-not-allowed hover:scale-105 active:scale-95 transition-all shadow-md border border-[#0d9488]/30 flex items-center gap-1.5 text-xs font-bold shrink-0"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>{t('comments.send')}</span>
                    </button>
                  </div>
                </form>
              ) : (
                <div className="p-4 bg-emerald-50 rounded-2xl border border-emerald-100 text-center">
                  <p className="text-xs text-emerald-700 font-bold uppercase tracking-wider">{t('nav.login_prompt')}</p>
                </div>
              )}
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};
