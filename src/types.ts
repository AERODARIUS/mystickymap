import { Timestamp } from './firebase';

export const blobToBase64 = (blob: Blob): Promise<string> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const base64String = (reader.result as string).split(',')[1];
      resolve(base64String);
    };
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
};

export const calculateBearing = (lat1: number, lon1: number, lat2: number, lon2: number) => {
  const φ1 = lat1 * Math.PI / 180;
  const φ2 = lat2 * Math.PI / 180;
  const Δλ = (lon2 - lon1) * Math.PI / 180;
  const y = Math.sin(Δλ) * Math.cos(φ2);
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
  const θ = Math.atan2(y, x);
  return (θ * 180 / Math.PI + 360) % 360;
};

export const calculateDistance = (lat1: number, lon1: number, lat2: number, lon2: number) => {
  const R = 6371e3; // metres
  const φ1 = lat1 * Math.PI / 180;
  const φ2 = lat2 * Math.PI / 180;
  const Δφ = (lat2 - lat1) * Math.PI / 180;
  const Δλ = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(Δφ / 2) * Math.sin(Δφ / 2) +
            Math.cos(φ1) * Math.cos(φ2) *
            Math.sin(Δλ / 2) * Math.sin(Δλ / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
};

export const MAX_NOTE_LENGTH = 1000;
export const MAX_COMMENT_LENGTH = 500;
export const MAX_NOTE_STORAGE_LENGTH = 4000;
export const MAX_COMMENT_STORAGE_LENGTH = 1500;
export const MAX_GROUP_LENGTH = 60;

export type ContentFormat = 'plain' | 'markdown';

export type NotePrivacy = 'public' | 'unlisted' | 'private';

export type ModerationState = 'visible' | 'pending_review' | 'removed';

export interface Comment {
  id: string;
  noteId: string;
  authorId: string;
  authorName: string;
  content: string;
  contentFormat?: ContentFormat;
  createdAt: Timestamp;
}

export type NotePublishTarget = 'public' | 'custom_maps';

export interface Note {
  id: string;
  type: 'text' | 'audio';
  content?: string;
  contentFormat?: ContentFormat;
  audioUrl?: string;
  location: { lat: number; lng: number };
  authorId: string;
  authorName: string;
  privacy: NotePrivacy;
  intendedPrivacy?: NotePrivacy;
  publishToPublic?: boolean;
  customMapIds?: string[];
  createdAt: Timestamp;
  updatedAt?: Timestamp;
  expiresAt?: Timestamp | null;
  color?: string;
  emoji?: string;
  language?: string;
  group?: string;
  moderationState?: ModerationState;
  spatialCellKey?: string;
  isPartialBody?: boolean;
}

export type CustomMapStatus = 'draft' | 'published' | 'disabled';
export type CustomMapTheme = 'light' | 'dark';

export interface CustomMapAppearance {
  theme: CustomMapTheme;
  accentColor: string;
}

export interface CustomMapCapabilities {
  search: boolean;
  groupFilters: boolean;
  notesList: boolean;
  geolocation: boolean;
  zoomControls: boolean;
}

export interface CustomMapPublicFilter {
  center?: { lat: number; lng: number } | null;
  radiusMeters?: number | null;
  groups?: string[];
}

export interface CustomMap {
  id: string;
  ownerId: string;
  ownerName: string;
  name: string;
  description?: string;
  status: CustomMapStatus;
  adminDisabled?: boolean;
  adminDisableReason?: string;
  externalAccessPaused?: boolean;
  initialCenter: { lat: number; lng: number };
  initialZoom: number;
  autoFitBounds: boolean;
  appearance: CustomMapAppearance;
  capabilities: CustomMapCapabilities;
  includeCustomNotes: boolean;
  includePublicNotes: boolean;
  publicFilter?: CustomMapPublicFilter;
  authorizedWebsites: string[];
  noteCount: number;
  createdAt: Timestamp;
  updatedAt: Timestamp;
  publishedAt?: Timestamp | null;
}

export interface PublishedMapNote {
  id: string;
  mapId: string;
  noteId: string;
  authorId: string;
  authorName: string;
  type: 'text' | 'audio';
  content?: string;
  contentFormat?: ContentFormat;
  location: { lat: number; lng: number };
  privacy: 'public';
  color?: string;
  emoji?: string;
  language?: string;
  group?: string;
  moderationState: ModerationState;
  createdAt: Timestamp;
  updatedAt?: Timestamp;
  expiresAt?: Timestamp | null;
}

export interface CustomMapLimits {
  maxMapsPerUser: number;
  maxNotesPerMap: number;
  maxAuthorizedWebsitesPerMap: number;
  monthlyLoadsPerUser: number;
}

export interface CustomMapGlobalSettings extends CustomMapLimits {
  enabled: boolean;
  updatedAt?: Timestamp;
  updatedBy?: string;
}

export interface UserCustomMapUsage {
  userId: string;
  monthKey: string;
  loadsCount: number;
  limitsOverride?: Partial<CustomMapLimits>;
  updatedAt?: Timestamp;
}

export interface NoteReport {
  id: string;
  noteId?: string;
  commentId?: string;
  reporterId: string;
  reason: 'spam' | 'harassment' | 'hate_speech' | 'nsfw' | 'threat' | 'other';
  details?: string;
  createdAt: Timestamp;
  status: 'pending' | 'resolved' | 'dismissed';
}

export const SUPPORTED_LANGUAGES = [
  { code: 'en-US', label: 'English' },
  { code: 'es-ES', label: 'Español' },
  { code: 'fr-FR', label: 'Français' },
  { code: 'de-DE', label: 'Deutsch' },
  { code: 'it-IT', label: 'Italiano' },
  { code: 'pt-BR', label: 'Português' },
  { code: 'ja-JP', label: '日本語' },
  { code: 'ko-KR', label: '한국어' },
  { code: 'zh-CN', label: '简体中文' }
];
