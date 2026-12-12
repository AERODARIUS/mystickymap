import React, { Suspense, lazy, useState, useRef, useCallback } from 'react';
import { X, Languages, Mic, Square, Send, Smile, Info, Globe, Link, Lock, Calendar, AlertCircle, Map as MapIcon, EyeOff } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useFeatureFlags } from '../hooks/useFeatureFlags';
import { auth, handleFirestoreError, logAnalyticsEvent, OperationType } from '../firebase';
import { Timestamp } from 'firebase/firestore';
import {
  ContentFormat,
  CustomMap,
  MAX_NOTE_LENGTH,
  MAX_NOTE_STORAGE_LENGTH,
  Note,
  SUPPORTED_LANGUAGES,
  NotePrivacy,
} from '../types';
import { SpeechRecognition, SpeechRecognitionErrorEvent, SpeechRecognitionEvent, SpeechRecognitionConstructor } from '../types/dom';
import * as Tooltip from '@radix-ui/react-tooltip';
import type { RichTextEditorChangeMeta, RichTextEditorHandle } from './RichTextEditor';
import { countVisibleCharacters, markdownToPlainText, validateContentLimits } from '../lib/richText';
import {
  getTodayCalendarDate,
  isNoteExpired,
  timestampToCalendarDate,
  validateExpirationDateInput,
} from '../lib/expiration';
import { normalizeGroupName, validateGroupName } from '../lib/groups';
import { resolveDefaultNoteLanguage, resolveNoteLanguageDisplay } from '../lib/language';
import {
  DEFAULT_CUSTOM_MAP_LIMITS,
  getEffectiveNotePrivacy,
  isNotePublishedToPublic,
} from '../lib/customMaps';
import { saveNoteWithDestinations } from '../services/customMapsService';
import { useGroupFilter } from '../context/GroupFilterContext';
import { GroupCombobox } from './GroupCombobox';

const LazyRichTextEditor = lazy(() => import('./RichTextEditor'));

const RecognitionConstructor = (typeof window !== 'undefined')
  ? ((window as unknown as { SpeechRecognition: SpeechRecognitionConstructor; webkitSpeechRecognition: SpeechRecognitionConstructor }).SpeechRecognition || (window as unknown as { SpeechRecognition: SpeechRecognitionConstructor; webkitSpeechRecognition: SpeechRecognitionConstructor }).webkitSpeechRecognition)
  : null;

export const NoteCreator = ({
  draftLocation,
  onNoteCreated,
  color,
  setColor,
  emoji,
  setEmoji,
  editingNote,
  content: propContent,
  setContent: propSetContent,
  contentFormat: propContentFormat,
  setContentFormat: propSetContentFormat,
  language: propLanguage,
  setLanguage: propSetLanguage,
  privacy: propPrivacy,
  setPrivacy: propSetPrivacy,
  hasExpiration: propHasExpiration,
  setHasExpiration: propSetHasExpiration,
  expirationDate: propExpirationDate,
  setExpirationDate: propSetExpirationDate,
  group: propGroup,
  setGroup: propSetGroup,
  availableGroups: propAvailableGroups,
  publishToPublic: propPublishToPublic,
  setPublishToPublic: propSetPublishToPublic,
  selectedCustomMapIds: propSelectedCustomMapIds,
  setSelectedCustomMapIds: propSetSelectedCustomMapIds,
  customMaps = [],
  defaultExclusiveMapId = null,
  maxNotesPerMap = DEFAULT_CUSTOM_MAP_LIMITS.maxNotesPerMap,
  ownerNotes = [],
  submitLabel,
  onProceedToPlacement,
  onCancel
}: {
  draftLocation: { lat: number, lng: number } | null,
  onNoteCreated?: () => void,
  color: string,
  setColor: (color: string) => void,
  emoji: string,
  setEmoji: (emoji: string) => void,
  editingNote?: Note | null,
  content?: string,
  setContent?: (content: string) => void,
  contentFormat?: ContentFormat,
  setContentFormat?: (format: ContentFormat) => void,
  language?: string,
  setLanguage?: (lang: string) => void,
  privacy?: NotePrivacy,
  setPrivacy?: (privacy: NotePrivacy) => void,
  hasExpiration?: boolean,
  setHasExpiration?: (hasExpiration: boolean) => void,
  expirationDate?: string,
  setExpirationDate?: (date: string) => void,
  group?: string,
  setGroup?: (group: string) => void,
  availableGroups?: string[],
  publishToPublic?: boolean,
  setPublishToPublic?: (publish: boolean) => void,
  selectedCustomMapIds?: string[],
  setSelectedCustomMapIds?: (mapIds: string[]) => void,
  customMaps?: CustomMap[],
  defaultExclusiveMapId?: string | null,
  maxNotesPerMap?: number,
  ownerNotes?: Note[],
  submitLabel?: string,
  onProceedToPlacement?: () => void,
  onCancel?: () => void
}) => {
  const { t } = useTranslation();
  const { flags } = useFeatureFlags();
  const { availableGroups: contextAvailableGroups } = useGroupFilter();
  const availableGroups = propAvailableGroups ?? contextAvailableGroups;
  const [localContent, setLocalContent] = useState(editingNote?.content || '');
  const [localContentFormat, setLocalContentFormat] = useState<ContentFormat>(
    editingNote ? (editingNote.contentFormat || 'plain') : 'markdown'
  );
  const [localLanguage, setLocalLanguage] = useState(
    () => editingNote?.language || resolveDefaultNoteLanguage()
  );
  const [localPrivacy, setLocalPrivacy] = useState<NotePrivacy>(() =>
    editingNote ? getEffectiveNotePrivacy(editingNote) : 'public'
  );
  const [localHasExpiration, setLocalHasExpiration] = useState<boolean>(
    () => editingNote?.expiresAt !== null && editingNote?.expiresAt !== undefined
  );
  const [localExpirationDate, setLocalExpirationDate] = useState<string>(
    () => (editingNote?.expiresAt ? timestampToCalendarDate(editingNote.expiresAt) : '')
  );
  const [localGroup, setLocalGroup] = useState<string>(
    () => normalizeGroupName(editingNote?.group) || ''
  );
  const [localPublishToPublic, setLocalPublishToPublic] = useState<boolean>(() => {
    if (editingNote) return isNotePublishedToPublic(editingNote);
    return defaultExclusiveMapId ? false : true;
  });
  const [localCustomMapIds, setLocalCustomMapIds] = useState<string[]>(() => {
    if (editingNote && Array.isArray(editingNote.customMapIds)) {
      return editingNote.customMapIds;
    }
    return defaultExclusiveMapId ? [defaultExclusiveMapId] : [];
  });
  const [expirationTouched, setExpirationTouched] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const content = propContent !== undefined ? propContent : localContent;
  const setContent = useCallback((val: string | ((prev: string) => string)) => {
    if (propSetContent) {
      if (typeof val === 'function') {
        propSetContent(val(content));
      } else {
        propSetContent(val);
      }
    } else {
      setLocalContent(val);
    }
  }, [propSetContent, content]);

  const contentFormat: ContentFormat = propContentFormat !== undefined ? propContentFormat : localContentFormat;
  const setContentFormat = useCallback((format: ContentFormat) => {
    if (propSetContentFormat) propSetContentFormat(format);
    else setLocalContentFormat(format);
  }, [propSetContentFormat]);

  const language = propLanguage !== undefined ? propLanguage : localLanguage;
  const setLanguage = (val: string) => {
    if (propSetLanguage) propSetLanguage(val);
    else setLocalLanguage(val);
  };

  const privacy = propPrivacy !== undefined ? propPrivacy : localPrivacy;
  const setPrivacy = (val: NotePrivacy) => {
    if (propSetPrivacy) propSetPrivacy(val);
    else setLocalPrivacy(val);
  };

  const hasExpiration = propHasExpiration !== undefined ? propHasExpiration : localHasExpiration;
  const setHasExpiration = (val: boolean) => {
    if (propSetHasExpiration) propSetHasExpiration(val);
    else setLocalHasExpiration(val);
  };

  const expirationDate = propExpirationDate !== undefined ? propExpirationDate : localExpirationDate;
  const setExpirationDate = (val: string) => {
    if (propSetExpirationDate) propSetExpirationDate(val);
    else setLocalExpirationDate(val);
  };

  const group = propGroup !== undefined ? propGroup : localGroup;
  const setGroup = (val: string) => {
    if (propSetGroup) propSetGroup(val);
    else setLocalGroup(val);
  };

  const publishToPublic =
    propPublishToPublic !== undefined ? propPublishToPublic : localPublishToPublic;
  const setPublishToPublic = (val: boolean) => {
    if (propSetPublishToPublic) propSetPublishToPublic(val);
    else setLocalPublishToPublic(val);
  };

  const selectedCustomMapIds =
    propSelectedCustomMapIds !== undefined ? propSelectedCustomMapIds : localCustomMapIds;
  const setSelectedCustomMapIds = (ids: string[]) => {
    if (propSetSelectedCustomMapIds) propSetSelectedCustomMapIds(ids);
    else setLocalCustomMapIds(ids);
  };

  const maxNoteLength = flags.maxNoteLength >= MAX_NOTE_LENGTH ? flags.maxNoteLength : MAX_NOTE_LENGTH;

  const [visibleLength, setVisibleLength] = useState(() =>
    countVisibleCharacters(markdownToPlainText(content, contentFormat))
  );
  const [storageLength, setStorageLength] = useState(() => content.trim().length);
  const editorRef = useRef<RichTextEditorHandle>(null);

  const allEmojis = [
    // Smileys
    '😀', '😃', '😄', '😁', '😅', '😂', '🤣', '😊', '😇', '🙂', '🙃', '😉', '😌', '😍', '🥰', '😘', '😗', '😙', '😚', '😋', '😛', '😝', '😜', '🤪', '🤨', '🧐', '🤓', '😎', '🤩', '🥳', '😏', '😒', '😞', '😔', '😟', '😕', '🙁', '☹️', '😣', '😖', '😫', '😩', '🥺', '😢', '😭', '😤', '😠', '😡', '🤬', '🤯', '😳', '🥵', '🥶', '😱', '😨', '😰', '😥', '😓', '🤗', '🤔', '🤭', '🤫', '🤥', '😶', '😐', '😑', '😬', '🙄', '😯', '😦', '😧', '😮', '😲', '🥱', '😴', '🤤', '😪', '😵', '🤐', '🥴', '🤢', '🤮', '🤧', '😷', '🤒', '🤕',
    // Hearts & Symbols
    '❤️', '🧡', '💛', '💚', '💙', '💜', '🖤', '🤍', '🤎', '💔', '❣️', '💕', '💞', '💓', '💗', '💖', '💘', '💝', '💟', '☮️', '✝️', '☪️', '🕉️', '☸️', '✡️', '🔯', '🕎', '☯️', '☦️', '🛐', '⛎', '♈', '♉', '♊', '♋', '♌', '♍', '♎', '♏', '♐', '♑', '♒', '♓', '🆔', '⚛️', '🉑', '☢️', '☣️', '📴', '📳', '🈶', '🈚', '🈸', '🈺', '🈷️', '✴️', '🆚', '💮', '🉐', '㊙️', '㊗️', '🈴', '🈵', '🈹', '🈲', '🅰️', '🅱️', '🆎', '🆏', '🅾️', '🆘', '❌', '⭕', '🛑', '⛔', '📛', '🚫', '💯', '💢', '♨️', '🚷', '🚯', '🚳', '🚱', '🔞', '📵', '🚭', '❗', '❕', '❓', '❔', '‼️', '⁉️', '🔅', '🔆', '🔱', '⚜️', '〽️', '⚠️', '🚸', '🔰', '♻️', '🈯', '💹', '❇️', '✳️', '❎', '✅', '💠', '🌀', '➿', '🌐', 'Ⓜ️', '🏧', '🈂️', '🛂', '🛃', '🛄', '🛅',
    // Activities & Objects
    '📝', '🔥', '💡', '💬', '🏠', '📍', '🗺️', '📸', '🎨', '🎉', '⭐', '✨', '🌈', '☀️', '🌙', '☁️', '❄️', '🍔', '🍕', '🍺', '☕', '🏢', '🚗', '🚲', '⚡', '👣', '🎒', '🧗', '🐕', '🐱', '🌳', '🌊', '⚽', '🏀', '🎮', '🎧', '📱', '💻', '⌚', '🎁', '🎈', '🛒', '🔑', '🔒', '💎', '💰'
  ];

  // Audio transcription state
  const [isRecording, setIsRecording] = useState(false);
  const [interimTranscript, setInterimTranscript] = useState('');
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const recognitionRef = useRef<SpeechRecognition | null>(null);
  const [isSpeechSupported] = useState(!!RecognitionConstructor && flags.enableAudioNotes);
  const [speechDetected, setSpeechDetected] = useState(false);
  const [isEmojiPopoverOpen, setIsEmojiPopoverOpen] = useState(false);
  const emojiPopoverRef = useRef<HTMLDivElement>(null);

  // Close emoji popover when clicking outside
  React.useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (emojiPopoverRef.current && !emojiPopoverRef.current.contains(event.target as Node)) {
        setIsEmojiPopoverOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleEditorChange = useCallback((markdown: string, meta: RichTextEditorChangeMeta) => {
    setContent(markdown);
    setContentFormat('markdown');
    setVisibleLength(meta.visibleLength);
    setStorageLength(meta.storageLength);
  }, [setContent, setContentFormat]);

  const startRecording = () => {
    setVoiceError(null);
    if (!RecognitionConstructor) {
      setVoiceError(
        t('creator.voice_not_supported', 'Voice recognition is not supported in this browser.')
      );
      return;
    }

    try {
      const recognition = new RecognitionConstructor() as SpeechRecognition;
      recognitionRef.current = recognition;

      recognition.lang = language;
      recognition.continuous = true;
      recognition.interimResults = true;

      recognition.onstart = () => {
        setIsRecording(true);
        setSpeechDetected(false);
        logAnalyticsEvent('voice_input_start', { language });
      };

      recognition.onspeechstart = () => {
        setSpeechDetected(true);
      };

      recognition.onspeechend = () => {
        setSpeechDetected(false);
      };

      recognition.onerror = (event: SpeechRecognitionErrorEvent) => {
        if (event.error === 'no-speech') return;
        console.error("Speech recognition error:", event.error);
        setIsRecording(false);
        setSpeechDetected(false);
        if (event.error === 'not-allowed') {
          setVoiceError(
            t(
              'creator.voice_mic_denied',
              'Microphone access was denied. Please enable permissions in your browser settings.'
            )
          );
        }
      };

      recognition.onend = () => {
        setIsRecording(false);
        setSpeechDetected(false);
        setInterimTranscript('');
      };

      recognition.onresult = (event: SpeechRecognitionEvent) => {
        setSpeechDetected(true);
        let interim = '';
        let final = '';

        for (let i = event.resultIndex; i < event.results.length; ++i) {
          const transcript = event.results[i][0].transcript;
          if (event.results[i].isFinal) {
            final += transcript;
          } else {
            interim += transcript;
          }
        }

        if (final) {
          if (editorRef.current) {
            editorRef.current.insertTranscript(final);
          } else {
            setContent(prev => {
              const current = prev.trim();
              const addition = final.trim();
              const combined = current ? `${current} ${addition}` : addition;
              return combined.slice(0, maxNoteLength);
            });
          }
          setInterimTranscript('');
        } else {
          setInterimTranscript(interim);
        }
      };

      recognition.start();
    } catch (err) {
      console.error("Error starting speech recognition:", err);
      setVoiceError(
        t('creator.voice_start_error', 'Could not start speech recognition. Please try again.')
      );
    }
  };

  const stopRecording = () => {
    if (recognitionRef.current) {
      recognitionRef.current.stop();
      setIsRecording(false);
    }
  };

  const validation = validateContentLimits(
    visibleLength,
    content,
    maxNoteLength,
    MAX_NOTE_STORAGE_LENGTH
  );

  const todayCalendarDate = getTodayCalendarDate();
  const expirationValidation = validateExpirationDateInput(hasExpiration, expirationDate);
  const groupValidation = validateGroupName(group);
  const isEditingExpiredNote = Boolean(editingNote && isNoteExpired(editingNote));
  const showExpirationError =
    hasExpiration &&
    !expirationValidation.valid &&
    (expirationTouched || expirationDate.trim().length > 0 || isEditingExpiredNote);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validation.valid) return;
    if (!groupValidation.valid) return;
    if (!expirationValidation.valid) {
      setExpirationTouched(true);
      return;
    }

    if (onProceedToPlacement) {
      onProceedToPlacement();
      return;
    }

    if (!draftLocation || !auth.currentUser || auth.currentUser.emailVerified === false) return;

    const expiresAtValue = expirationValidation.expiresAtDate
      ? Timestamp.fromDate(expirationValidation.expiresAtDate)
      : null;

    setIsSubmitting(true);
    try {
      await saveNoteWithDestinations({
        user: auth.currentUser,
        editingNote,
        content,
        contentFormat,
        location: draftLocation,
        privacy,
        publishToPublic,
        customMapIds: selectedCustomMapIds,
        color,
        emoji,
        language,
        group,
        availableGroups,
        expiresAt: expiresAtValue,
        allOwnerNotes: ownerNotes,
      });

      if (onNoteCreated) onNoteCreated();
    } catch (error) {
      try {
        handleFirestoreError(error, editingNote ? OperationType.UPDATE : OperationType.CREATE, editingNote ? `notes/${editingNote.id}` : 'notes');
      } catch {
        // Logged and reported via handleFirestoreError; avoid unhandled rejection in async submit handler
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const getPrivacyConfig = (p: NotePrivacy) => {
    switch (p) {
      case 'public':
        return {
          label: t('creator.privacy_public_label', 'Public'),
          icon: <Globe className="w-3.5 h-3.5" />,
          color: 'bg-emerald-50 border-emerald-100 text-emerald-600',
          desc: t('creator.privacy_public_desc', 'Visible to everyone on the map, search, and nearby views.'),
        };
      case 'unlisted':
        return {
          label: t('creator.privacy_unlisted_label', 'Unlisted'),
          icon: <Link className="w-3.5 h-3.5" />,
          color: 'bg-amber-50 border-amber-100 text-amber-600',
          desc: t('creator.privacy_unlisted_desc', 'Hidden from discovery; accessible via direct link or QR code.'),
        };
      case 'private':
        return {
          label: t('creator.privacy_private_label', 'Private'),
          icon: <Lock className="w-3.5 h-3.5" />,
          color: 'bg-rose-50 border-rose-100 text-rose-600',
          desc: t('creator.privacy_private_desc', 'Only visible to you when signed in.'),
        };
    }
  };

  return (
    <div
      data-testid="note-creator-container"
      className="bg-white h-[100dvh] w-full flex flex-col sm:block sm:h-auto sm:p-6 sm:pb-10 sm:rounded-t-3xl sm:shadow-2xl sm:border-t sm:border-stone-100 sm:max-h-[82dvh] sm:overflow-y-auto overscroll-contain touch-pan-y scrollbar-thin"
    >
      <div className="shrink-0 grid grid-cols-[1fr_auto] sm:flex sm:items-center sm:justify-between gap-y-2.5 gap-x-3 px-4 py-3 pt-[max(0.75rem,env(safe-area-inset-top))] border-b border-stone-100 bg-white sm:p-0 sm:border-b-0 sm:mb-4">
        <h3 className="font-bold text-base sm:text-sm text-stone-900 whitespace-nowrap self-center">
          {editingNote ? t('creator.edit_note') : t('creator.new_note')}
        </h3>

        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            aria-label={t('common.close', 'Close')}
            className="sm:hidden min-w-[44px] min-h-[44px] rounded-full bg-stone-100 hover:bg-stone-200 text-stone-700 flex items-center justify-center justify-self-end transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        )}

        <div className="col-span-2 flex items-center justify-between gap-3 sm:flex-1 sm:justify-between">
          <div className="flex gap-2 sm:gap-1.5 flex-wrap items-center">
            {['#0d9488', '#00a88f', '#3b82f6', '#f59e0b', '#ef4444', '#8b5cf6'].map(c => (
              <button
                key={c}
                type="button"
                onClick={() => setColor(c)}
                className={`w-6 h-6 sm:w-5 sm:h-5 rounded-full border-2 transition-transform hover:scale-110 ${color === c ? 'border-stone-900 scale-110' : 'border-stone-100'}`}
                style={{ backgroundColor: c }}
                aria-label={t('creator.color_aria', { color: c, defaultValue: `Select color ${c}` })}
              />
            ))}
          </div>

          {flags.enableEmojiPins && (
            <div className="relative" ref={emojiPopoverRef}>
              <button
                type="button"
                onClick={() => setIsEmojiPopoverOpen(!isEmojiPopoverOpen)}
                className="p-2 bg-stone-100 hover:bg-stone-200 rounded-xl transition-colors flex items-center gap-2"
                aria-label={t('creator.choose_emoji', 'Choose marker emoji')}
              >
                <span className="text-xl leading-none">{emoji}</span>
                <Smile className="w-4 h-4 text-stone-500" />
              </button>

              {isEmojiPopoverOpen && (
                <div className="absolute right-0 top-full mt-2 sm:top-auto sm:bottom-full sm:mt-0 sm:mb-2 bg-white p-3 rounded-2xl shadow-xl border border-stone-100 z-50 grid grid-cols-6 gap-1 animate-in fade-in zoom-in-95 duration-100 w-max max-w-[min(300px,calc(100vw-2rem))] max-h-64 overflow-y-auto scrollbar-thin">
                  {allEmojis.map((e, index) => (
                    <button
                      key={`${e}-${index}`}
                      type="button"
                      onClick={() => {
                        setEmoji(e);
                        setIsEmojiPopoverOpen(false);
                      }}
                      className={`text-xl p-2 rounded-xl transition-all hover:bg-stone-100 flex items-center justify-center ${emoji === e ? 'bg-stone-100 scale-110' : ''}`}
                    >
                      {e}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <form onSubmit={handleSubmit} className="flex-1 min-h-0 flex flex-col sm:block sm:space-y-4">
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain touch-pan-y scrollbar-thin px-4 py-4 space-y-4 sm:p-0 sm:overflow-visible">
        <div className="relative group">
          <Suspense
            fallback={
              <div className="w-full h-36 p-4 bg-stone-50 border border-stone-200 rounded-2xl flex items-center justify-center text-xs text-stone-400">
                {t('creator.loading_editor', 'Loading editor...')}
              </div>
            }
          >
            <LazyRichTextEditor
              ref={editorRef}
              mode="note"
              initialContent={content}
              contentFormat={contentFormat}
              maxVisibleLength={maxNoteLength}
              maxStorageLength={MAX_NOTE_STORAGE_LENGTH}
              placeholder={isRecording ? t('creator.listening') : t('creator.placeholder')}
              className={isRecording ? 'ring-2 ring-emerald-200 border-emerald-300' : ''}
              onChange={handleEditorChange}
            />
          </Suspense>

          {interimTranscript && isRecording && (
            <div className="mt-1.5 pointer-events-none">
              <p className="text-stone-500 italic text-xs animate-pulse line-clamp-2 bg-emerald-50/80 border border-emerald-100 px-3 py-1.5 rounded-xl">
                "{interimTranscript}"
              </p>
            </div>
          )}

          <div className="absolute bottom-2.5 right-2.5 flex items-center gap-2 z-10">
            {isRecording && (
              <div className="flex items-center gap-1.5 px-2 py-1 bg-emerald-50 rounded-full border border-emerald-100 shadow-sm animate-in fade-in slide-in-from-top-1">
                <div className={`w-1.5 h-1.5 rounded-full ${speechDetected ? 'bg-emerald-500 scale-125 transition-transform duration-75' : 'bg-emerald-200'} `} />
                <span className="text-[10px] font-medium text-emerald-600 uppercase tracking-wider">
                  {speechDetected ? t('creator.speech') : t('creator.waiting')}
                </span>
              </div>
            )}
            {!isRecording && visibleLength > 0 && (
              <button
                type="button"
                onClick={() => {
                  editorRef.current?.clear();
                  setContent('');
                  setContentFormat('markdown');
                  setVisibleLength(0);
                  setStorageLength(0);
                }}
                className="p-1.5 bg-stone-200/80 text-stone-500 hover:text-stone-700 rounded-full hover:bg-stone-300/80 transition-colors"
                title={t('creator.clear_text')}
                aria-label={t('creator.clear_text')}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {validation.exceedsStorage && (
          <p className="text-xs font-semibold text-red-600 px-1" role="alert">
            {t(
              'creator.storage_limit_error',
              'Formatted note is too long to save. Please shorten the text or links.'
            )}{' '}
            ({storageLength} / {MAX_NOTE_STORAGE_LENGTH})
          </p>
        )}

        {voiceError && (
          <p className="text-xs font-semibold text-red-600 px-1" role="alert">
            {voiceError}
          </p>
        )}

        {/* Controls and Stats below Editor */}
        <div className="space-y-4">
          {/* Row 1: Char Count, Mic, Language */}
          <div className="flex items-center justify-between px-1">
            <div className="flex items-center gap-3 flex-wrap">
              <span className={`text-xs font-mono font-medium px-3 py-2 rounded-xl border transition-colors ${
                visibleLength >= maxNoteLength || validation.exceedsStorage
                  ? 'bg-red-50 border-red-200 text-red-600'
                  : visibleLength >= (maxNoteLength * 0.9)
                  ? 'bg-amber-50 border-amber-200 text-amber-600'
                  : 'bg-stone-50 border-stone-200 text-stone-400'
              }`}>
                {visibleLength} / {maxNoteLength}
              </span>

              {isSpeechSupported && (
                <button
                  type="button"
                  onClick={isRecording ? stopRecording : startRecording}
                  className={`p-2 rounded-xl transition-all shadow-sm ${
                    isRecording
                      ? 'bg-red-600 text-white animate-pulse'
                      : 'bg-red-500 text-white hover:bg-red-600 transform hover:scale-105'
                  }`}
                  aria-label={
                    isRecording
                      ? t('creator.stop_dictation', 'Stop voice dictation')
                      : t('creator.start_dictation', 'Start voice dictation')
                  }
                >
                  {isRecording ? (
                    <Square className="w-5 h-5 fill-current" />
                  ) : (
                    <Mic className="w-5 h-5" />
                  )}
                </button>
              )}

              <div className="flex items-center gap-2 bg-stone-50 px-3 py-2 rounded-xl border border-stone-200">
                <Languages className="w-4 h-4 text-stone-400" />
                <select
                   value={language}
                   onChange={(e) => setLanguage(e.target.value)}
                   className="text-xs bg-transparent outline-none font-medium text-stone-600 appearance-none cursor-pointer pr-1"
                   aria-label={t('creator.note_language_aria', 'Note language')}
                >
                   {!SUPPORTED_LANGUAGES.some((lang) => lang.code === language) && language && (
                     <option value={language}>{resolveNoteLanguageDisplay(language)}</option>
                   )}
                   {SUPPORTED_LANGUAGES.map(lang => (
                     <option key={lang.code} value={lang.code}>{lang.label}</option>
                   ))}
                </select>
              </div>
            </div>
          </div>

          {/* Row 2: Visibility */}
          <div className="px-1">
            <div className="flex items-center gap-3">
              <div className="flex items-center gap-1.5 shrink-0">
                <span className="text-xs font-bold text-stone-500">
                  {t('creator.privacy_label', 'Visibility')}
                </span>
                <Tooltip.Provider>
                  <Tooltip.Root>
                    <Tooltip.Trigger asChild>
                      <button
                        type="button"
                        aria-label={t('creator.privacy_label', 'Visibility')}
                        className="p-1 text-stone-400 hover:text-stone-600 outline-none"
                      >
                        <Info className="w-3.5 h-3.5" />
                      </button>
                    </Tooltip.Trigger>
                    <Tooltip.Portal>
                      <Tooltip.Content
                        className="bg-stone-900 text-white p-3 rounded-xl shadow-xl text-xs max-w-xs z-[100] animate-in fade-in zoom-in-95 duration-200"
                        sideOffset={5}
                      >
                        <div className="space-y-2">
                          <p>{t('creator.privacy_tooltip_public', 'Public: Everyone can see this note')}</p>
                          <p>{t('creator.privacy_tooltip_unlisted', 'Unlisted: Only people with the link or QR code can see this note')}</p>
                          <p>{t('creator.privacy_tooltip_private', 'Private: Only you can see this note')}</p>
                        </div>
                        <Tooltip.Arrow className="fill-stone-900" />
                      </Tooltip.Content>
                    </Tooltip.Portal>
                  </Tooltip.Root>
                </Tooltip.Provider>
              </div>

              <div className="relative group">
                <select
                  value={privacy}
                  onChange={(e) => setPrivacy(e.target.value as NotePrivacy)}
                  aria-label={t('creator.privacy_label', 'Visibility')}
                  className={`w-fit pl-8 pr-8 py-2 rounded-xl border appearance-none outline-none focus:ring-2 focus:ring-emerald-500/20 text-xs font-bold cursor-pointer transition-all ${getPrivacyConfig(privacy).color}`}
                >
                  <option value="public">{t('creator.privacy_public_label', 'Public')}</option>
                  <option value="unlisted">{t('creator.privacy_unlisted_label', 'Unlisted')}</option>
                  <option value="private">{t('creator.privacy_private_label', 'Private')}</option>
                </select>
                <div className="absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none">
                  {getPrivacyConfig(privacy).icon}
                </div>
              </div>
            </div>
          </div>
          {/* Privacy Helper Text */}
          <p className="text-[10px] text-stone-400 px-1 font-medium flex items-center gap-1.5 pt-1">
            {getPrivacyConfig(privacy).icon}
            {getPrivacyConfig(privacy).desc}
          </p>

          {/* Row 2.4: Publish Destinations */}
          {auth.currentUser && (customMaps.length > 0 || Boolean(defaultExclusiveMapId)) && (
            <div className="px-1 pt-2 border-t border-stone-100 space-y-2" data-testid="publish-destinations-section">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-stone-700">
                  {t('creator.publish_to', 'Publish to')}
                </span>
                {!publishToPublic && (
                  <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#0d9488]">
                    <EyeOff className="w-3 h-3" aria-hidden="true" />
                    {t('creator.embed_exclusive_badge', 'Embed-exclusive')}
                  </span>
                )}
              </div>

              <div className="space-y-1.5 bg-stone-50 border border-stone-200/80 rounded-2xl p-3">
                <label className="flex items-center gap-2.5 text-xs font-semibold text-stone-800 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={publishToPublic}
                    onChange={(e) => setPublishToPublic(e.target.checked)}
                    className="w-4 h-4 accent-[#0d9488] rounded cursor-pointer"
                  />
                  <Globe className="w-3.5 h-3.5 text-[#0d9488] shrink-0" aria-hidden="true" />
                  <span>{t('creator.publish_to_public', 'Public Spotheon map')}</span>
                </label>

                {customMaps.map((customMap) => {
                  const isChecked = selectedCustomMapIds.includes(customMap.id);
                  const currentCount = customMap.noteCount ?? 0;
                  const atNoteLimit = !isChecked && currentCount >= maxNotesPerMap;
                  return (
                    <label
                      key={customMap.id}
                      className={`flex items-center justify-between gap-2 text-xs select-none ${
                        atNoteLimit ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'
                      }`}
                    >
                      <span className="flex items-center gap-2.5 min-w-0 font-semibold text-stone-700">
                        <input
                          type="checkbox"
                          disabled={atNoteLimit}
                          checked={isChecked}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedCustomMapIds([...selectedCustomMapIds, customMap.id]);
                            } else {
                              setSelectedCustomMapIds(
                                selectedCustomMapIds.filter((id) => id !== customMap.id)
                              );
                            }
                          }}
                          className="w-4 h-4 accent-[#0d9488] rounded cursor-pointer shrink-0"
                        />
                        <MapIcon className="w-3.5 h-3.5 text-stone-500 shrink-0" aria-hidden="true" />
                        <span className="truncate">{customMap.name}</span>
                      </span>
                      <span className="text-[10px] font-mono tabular-nums text-stone-400 shrink-0">
                        {currentCount}/{maxNotesPerMap}
                      </span>
                    </label>
                  );
                })}
              </div>

              {!publishToPublic && (
                <p className="text-[11px] text-stone-500 leading-relaxed">
                  {t(
                    'creator.embed_exclusive_hint',
                    'Hidden from the main Spotheon public map, search, Nearby, AR, and QR sharing.'
                  )}
                </p>
              )}
              {selectedCustomMapIds.length > 0 && privacy !== 'public' && (
                <p className="text-[11px] text-amber-700 font-medium leading-relaxed">
                  {t(
                    'creator.private_embed_hint',
                    'Notes marked Private or Unlisted remain hidden from external visitors on embedded maps.'
                  )}
                </p>
              )}
            </div>
          )}

          {/* Row 2.5: Optional Group */}
          <div className="px-1 pt-2 border-t border-stone-100">
            <GroupCombobox
              id="note-group-input"
              label={t('groups.label', 'Group (optional)')}
              value={group}
              onChange={setGroup}
              suggestions={availableGroups}
              placeholder={t('groups.placeholder', 'Select or type a group...')}
              helperText={t('groups.optional_hint', 'Organize this note into an existing or custom group.')}
            />
          </div>

          {/* Row 3: Optional Expiration */}
          <div className="px-1 pt-2 border-t border-stone-100 space-y-2.5">
            {isEditingExpiredNote && (
              <div className="flex items-start gap-2 p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                <div>
                  <span className="inline-block px-1.5 py-0.5 mr-1.5 rounded bg-amber-200/80 text-amber-900 text-[10px] font-bold uppercase tracking-wide">
                    {t('expiration.expired_badge', 'Expired')}
                  </span>
                  <span>
                    {t(
                      'creator.expired_edit_notice',
                      'This note is expired and hidden from the public. Pick a new future date or disable expiration to publish it again.'
                    )}
                  </span>
                </div>
              </div>
            )}

            <div className="flex items-center justify-between gap-3 flex-wrap">
              <label
                htmlFor="note-expiration-toggle"
                className="flex items-center gap-2.5 text-xs font-bold text-stone-700 cursor-pointer select-none"
              >
                <input
                  id="note-expiration-toggle"
                  type="checkbox"
                  checked={hasExpiration}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setHasExpiration(checked);
                    setExpirationTouched(false);
                    if (!checked) {
                      setExpirationDate('');
                    }
                  }}
                  className="w-4 h-4 accent-[#0d9488] rounded cursor-pointer"
                />
                <Calendar className="w-3.5 h-3.5 text-stone-500" />
                <span>{t('creator.enable_expiration', 'Set expiration date')}</span>
              </label>
            </div>

            {hasExpiration && (
              <div className="pl-6 space-y-1.5">
                <div className="flex items-center gap-3 flex-wrap">
                  <label
                    htmlFor="note-expiration-date"
                    className="text-xs font-semibold text-stone-600 whitespace-nowrap"
                  >
                    {t('creator.visible_until', 'Visible until')}
                  </label>
                  <input
                    id="note-expiration-date"
                    type="date"
                    min={todayCalendarDate}
                    value={expirationDate}
                    onChange={(e) => {
                      setExpirationDate(e.target.value);
                      setExpirationTouched(true);
                    }}
                    onBlur={() => setExpirationTouched(true)}
                    aria-describedby={
                      showExpirationError
                        ? 'note-expiration-helper note-expiration-error'
                        : 'note-expiration-helper'
                    }
                    aria-invalid={showExpirationError}
                    className={`px-3 py-1.5 rounded-xl border text-xs font-medium bg-stone-50 text-stone-800 outline-none focus:ring-2 ${
                      showExpirationError
                        ? 'border-red-300 focus:ring-red-500/20'
                        : 'border-stone-200 focus:ring-emerald-500/20'
                    }`}
                  />
                </div>
                <p id="note-expiration-helper" className="text-[11px] text-stone-500">
                  {t(
                    'creator.expiration_helper',
                    'The note will stop being publicly displayed after this date.'
                  )}
                </p>
                {showExpirationError && expirationValidation.errorKey && (
                  <p id="note-expiration-error" role="alert" className="text-xs font-semibold text-red-600">
                    {t(expirationValidation.errorKey)}
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
        </div>

        <div className="shrink-0 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t border-stone-100 bg-white sm:p-0 sm:border-t-0 sm:bg-transparent sm:pt-4">
          <button
            type="submit"
            disabled={isSubmitting || !validation.valid || !groupValidation.valid || (hasExpiration && expirationDate.trim() !== '' && !expirationValidation.valid)}
            className="w-full sm:w-fit px-10 py-3.5 bg-[#081e2b] text-white rounded-2xl font-black flex items-center justify-center gap-2 hover:bg-[#0e2a38] disabled:opacity-50 disabled:cursor-not-allowed transition-all mx-auto shadow-lg active:scale-95 border border-[#0d9488]/40"
          >
            {isSubmitting ? <div className="w-5 h-5 border-2 border-white/30 border-t-[#00a88f] rounded-full animate-spin" /> : <Send className="w-5 h-5 text-[#00a88f]" />}
            {submitLabel || t('creator.place_note', 'Place Note')}
          </button>
        </div>
      </form>
    </div>
  );
};
