import React, { useState, useEffect } from 'react';
import { X, AlertTriangle, Send, CheckCircle, Info } from 'lucide-react';
import { User } from 'firebase/auth';
import { useTranslation } from 'react-i18next';
import { Note, NoteReport, Comment } from '../types';
import { db, serverTimestamp, handleFirestoreError, OperationType, logAnalyticsEvent } from '../firebase';
import { collection, doc, setDoc, getDoc } from 'firebase/firestore';
import { verifyProtectedAction } from '../lib/fraudDefense';

interface ReportModalProps {
  note: Note | null;
  comment?: Comment | null;
  user: User | null;
  onClose: () => void;
}

export const ReportModal = ({ note, comment, user, onClose }: ReportModalProps) => {
  const { t } = useTranslation();
  const [reason, setReason] = useState<NoteReport['reason']>('spam');
  const [details, setDetails] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);
  const [hasAlreadyReported, setHasAlreadyReported] = useState(false);
  const [isCheckingExisting, setIsCheckingExisting] = useState(false);

  // Reset states when the modal is opened for a different item or closed
  useEffect(() => {
    if (!note && !comment) return;

    let isMounted = true;

    const itemId = comment ? comment.id : note?.id;
    if (!itemId) return;

    const checkExistingReport = async () => {
      // 1. Check localStorage first (fast, works for guests)
      const localReports = JSON.parse(localStorage.getItem('spotheon_reports') || '{}');
      if (localReports[itemId]) {
        if (isMounted) setHasAlreadyReported(true);
        return;
      }
      if (isMounted) setHasAlreadyReported(false);

      // 2. Check Firestore for registered users
      if (user) {
        if (isMounted) setIsCheckingExisting(true);
        try {
          const reportId = `${user.uid}_${itemId}`;
          const docSnap = await getDoc(doc(db, 'reports', reportId));
          if (docSnap.exists() && isMounted) {
            setHasAlreadyReported(true);
            // Sync to localStorage
            localReports[itemId] = true;
            localStorage.setItem('spotheon_reports', JSON.stringify(localReports));
          }
        } catch (error) {
          console.error("Error checking existing report:", error);
        } finally {
          if (isMounted) setIsCheckingExisting(false);
        }
      }
    };

    checkExistingReport();

    return () => {
      isMounted = false;
    };
  }, [note, comment, user]);

  if (!note && !comment) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (hasAlreadyReported) return;
    
    setIsSubmitting(true);
    try {
      await verifyProtectedAction('REPORT_ABUSE');
      const itemId = comment ? comment.id : note?.id;
      if (!itemId) throw new Error("Missing item ID");

      const reportData: Omit<NoteReport, 'id'> = {
        reporterId: user?.uid || 'anonymous',
        reason,
        details: details.trim(),
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        createdAt: serverTimestamp() as any,
        status: 'pending',
        noteId: comment ? comment.noteId : note!.id
      };

      if (comment) {
        reportData.commentId = comment.id;
      }

      if (user) {
        // Use deterministic ID for registered users to prevent duplicates
        const reportId = `${user.uid}_${itemId}`;
        await setDoc(doc(db, 'reports', reportId), reportData);
      } else {
        // Fallback for anonymous users
        const { addDoc } = await import('firebase/firestore');
        await addDoc(collection(db, 'reports'), reportData);
      }
      
      // Save to localStorage to prevent duplicate reports in the same browser
      const localReports = JSON.parse(localStorage.getItem('spotheon_reports') || '{}');
      localReports[itemId] = true;
      localStorage.setItem('spotheon_reports', JSON.stringify(localReports));

      logAnalyticsEvent('report_submit', {
        item_type: comment ? 'comment' : 'note',
        reason,
        item_id: itemId,
        note_id: comment ? comment.noteId : note!.id
      });

      setIsSuccess(true);
      setTimeout(onClose, 2000);
    } catch (error) {
      try {
        handleFirestoreError(error, OperationType.CREATE, 'reports');
      } catch {
        // Logged and reported via handleFirestoreError; avoid unhandled rejection in async submit handler
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-stone-900/60 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="bg-white w-full max-w-sm rounded-[32px] shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200 border border-stone-100">
        {/* Header */}
        <div className="px-6 py-5 border-b border-stone-100 flex items-center justify-between bg-stone-50/50">
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-amber-100 rounded-xl">
              <AlertTriangle className="w-5 h-5 text-amber-600" />
            </div>
            <h3 className="font-bold text-stone-900 tracking-tight">
              {comment
                ? t('report.title_comment', 'Report Comment')
                : t('report.title_note', 'Report Note')}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close', 'Close')}
            className="p-1.5 hover:bg-stone-200 rounded-full transition-colors"
          >
            <X className="w-5 h-5 text-stone-400" />
          </button>
        </div>

        {isSuccess ? (
          <div className="p-10 flex flex-col items-center text-center gap-4">
            <div className="w-20 h-20 bg-emerald-100 text-emerald-600 rounded-full flex items-center justify-center animate-bounce shadow-inner">
              <CheckCircle className="w-10 h-10" />
            </div>
            <div>
              <p className="text-xl font-black text-stone-900">
                {t('report.received_title', 'Report Received')}
              </p>
              <p className="text-stone-500 mt-2 text-sm max-w-[200px]">
                {t(
                  'report.received_desc',
                  'Thank you for helping keep the Spotheon community safe.'
                )}
              </p>
            </div>
          </div>
        ) : isCheckingExisting ? (
          <div className="p-12 flex flex-col items-center justify-center gap-4">
            <div className="w-8 h-8 border-4 border-amber-200 border-t-amber-600 rounded-full animate-spin" />
            <p className="text-stone-400 text-sm font-medium">
              {t('report.checking_status', 'Checking status...')}
            </p>
          </div>
        ) : hasAlreadyReported ? (
          <div className="p-10 flex flex-col items-center text-center gap-6">
            <div className="w-16 h-16 bg-blue-50 text-blue-500 rounded-2xl flex items-center justify-center shadow-sm">
              <Info className="w-8 h-8" />
            </div>
            <div>
              <p className="text-lg font-bold text-stone-900">
                {t('report.already_reported_title', 'Already Reported')}
              </p>
              <p className="text-stone-500 mt-2 text-sm leading-relaxed">
                {comment
                  ? t(
                      'report.already_reported_desc_comment',
                      'You have already submitted a report for this comment. Our moderation team will review it.'
                    )
                  : t(
                      'report.already_reported_desc_note',
                      'You have already submitted a report for this note. Our moderation team will review it.'
                    )}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="w-full py-4 bg-stone-900 text-white rounded-2xl font-bold hover:bg-stone-800 transition-all active:scale-95"
            >
              {t('report.got_it', 'Got it')}
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="p-6 space-y-6">
            <div className="space-y-4">
              <div>
                <label className="text-xs font-black text-stone-400 uppercase tracking-widest block mb-2 px-1">
                  {t('report.reason_label', 'Reason for reporting')}
                </label>
                <select 
                  value={reason}
                  onChange={(e) => setReason(e.target.value as NoteReport['reason'])}
                  className="w-full p-4 bg-stone-50 border border-stone-200 rounded-2xl outline-none focus:ring-4 focus:ring-amber-500/10 focus:border-amber-500 transition-all text-sm font-bold text-stone-700 appearance-none cursor-pointer"
                >
                  <option value="spam">{t('report.reasons.spam', 'Spam or unwanted content')}</option>
                  <option value="harassment">{t('report.reasons.harassment', 'Harassment or bullying')}</option>
                  <option value="hate_speech">{t('report.reasons.hate_speech', 'Hate speech or discrimination')}</option>
                  <option value="nsfw">{t('report.reasons.nsfw', 'NSFW or explicit content')}</option>
                  <option value="threat">{t('report.reasons.threat', 'Violence or safety threat')}</option>
                  <option value="other">{t('report.reasons.other', 'Other issue')}</option>
                </select>
              </div>

              <div>
                <label className="text-xs font-black text-stone-400 uppercase tracking-widest block mb-2 px-1">
                  {t('report.details_label', 'Additional details (optional)')}
                </label>
                <textarea 
                  value={details}
                  onChange={(e) => setDetails(e.target.value)}
                  placeholder={t('report.details_placeholder', 'Provide any context that might help moderators...')}
                  className="w-full p-4 bg-stone-50 border border-stone-200 rounded-2xl outline-none focus:ring-4 focus:ring-amber-500/10 focus:border-amber-500 transition-all text-sm font-medium text-stone-700 h-28 resize-none placeholder:text-stone-300"
                />
              </div>
            </div>

            <div className="flex gap-3 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="flex-1 px-4 py-4 bg-stone-100 text-stone-600 rounded-2xl font-bold hover:bg-stone-200 transition-all text-sm active:scale-95"
              >
                {t('report.cancel', 'Cancel')}
              </button>
              <button
                type="submit"
                disabled={isSubmitting}
                className="flex-[2] px-4 py-4 bg-stone-900 text-white rounded-2xl font-bold flex items-center justify-center gap-2 hover:bg-stone-800 disabled:opacity-50 transition-all text-sm shadow-xl active:scale-95 shadow-stone-900/10"
              >
                {isSubmitting ? (
                  <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                ) : (
                  <>
                    <Send className="w-4 h-4" />
                    {t('report.submit', 'Submit Report')}
                  </>
                )}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
