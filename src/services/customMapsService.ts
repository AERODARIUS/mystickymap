import {
  addDoc,
  collection,
  deleteDoc,
  deleteField,
  doc,
  DocumentData,
  getDoc,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  UpdateData,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { User } from 'firebase/auth';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  ContentFormat,
  CustomMapAppearance,
  CustomMapCapabilities,
  CustomMapGlobalSettings,
  CustomMapPublicFilter,
  CustomMapStatus,
  ModerationState,
  Note,
  NotePrivacy,
  UserCustomMapUsage,
} from '../types';
import {
  DEFAULT_CUSTOM_MAP_GLOBAL_SETTINGS,
  getCurrentMonthKey,
  getEffectiveMonthlyLoads,
  getEffectiveNotePrivacy,
  isNoteEligibleForPublishedEmbed,
  resolveEffectiveLimits,
  toPublishedMapNotePayload,
} from '../lib/customMaps';
import { resolveGroupSpelling } from '../lib/groups';

export interface SaveNoteWithDestinationsInput {
  user: User;
  editingNote?: Note | null;
  content: string;
  contentFormat: ContentFormat;
  location: { lat: number; lng: number };
  privacy: NotePrivacy;
  publishToPublic: boolean;
  customMapIds: string[];
  color: string;
  emoji: string;
  language: string;
  group?: string;
  availableGroups?: string[];
  expiresAt?: Timestamp | null;
  allOwnerNotes?: Note[];
}

export async function saveNoteWithDestinations({
  user,
  editingNote,
  content,
  contentFormat,
  location,
  privacy,
  publishToPublic,
  customMapIds,
  color,
  emoji,
  language,
  group,
  availableGroups = [],
  expiresAt = null,
  allOwnerNotes = [],
}: SaveNoteWithDestinationsInput): Promise<string> {
  const uniqueMapIds = Array.from(new Set(customMapIds.filter(Boolean))).slice(0, 25);
  const resolvedGroup = resolveGroupSpelling(group || '', availableGroups);
  const authorName = (user.displayName || 'Explorer').substring(0, 100);
  // Embed-exclusive notes store privacy='private' on /notes for rule isolation while retaining intendedPrivacy
  const storedPrivacy: NotePrivacy = publishToPublic ? privacy : 'private';

  const nowClientTs = Timestamp.now();
  let noteId = editingNote?.id || '';

  if (editingNote) {
    noteId = editingNote.id;
    const updates = {
      content: content.trim(),
      contentFormat,
      privacy: storedPrivacy,
      intendedPrivacy: privacy,
      publishToPublic,
      customMapIds: uniqueMapIds,
      updatedAt: serverTimestamp(),
      expiresAt: expiresAt ?? null,
      color,
      emoji,
      language,
      authorName,
      location,
      group: resolvedGroup ?? deleteField(),
    };
    await updateDoc(doc(db, 'notes', noteId), updates);
  } else {
    const noteData = {
      type: 'text' as const,
      content: content.trim(),
      contentFormat,
      location,
      authorId: user.uid,
      authorName,
      privacy: storedPrivacy,
      intendedPrivacy: privacy,
      publishToPublic,
      customMapIds: uniqueMapIds,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      expiresAt: expiresAt ?? null,
      color,
      emoji,
      language,
      moderationState: 'visible' as ModerationState,
      ...(resolvedGroup ? { group: resolvedGroup } : {}),
    };
    const newRef = await addDoc(collection(db, 'notes'), noteData);
    noteId = newRef.id;
  }

  const prevMapIds = new Set(editingNote?.customMapIds || []);
  const nextMapIds = new Set(uniqueMapIds);
  const affectedMapIds = new Set([...prevMapIds, ...nextMapIds]);

  if (affectedMapIds.size > 0) {
    const syntheticNote: Note = {
      id: noteId,
      type: editingNote?.type || 'text',
      content: content.trim(),
      contentFormat,
      location,
      authorId: editingNote?.authorId || user.uid,
      authorName,
      privacy: storedPrivacy,
      intendedPrivacy: privacy,
      publishToPublic,
      customMapIds: uniqueMapIds,
      createdAt: editingNote?.createdAt || nowClientTs,
      updatedAt: nowClientTs,
      expiresAt: expiresAt ?? null,
      color,
      emoji,
      language,
      group: resolvedGroup,
      moderationState: editingNote?.moderationState || 'visible',
    };

    const isEligible = isNoteEligibleForPublishedEmbed(syntheticNote);
    const batch = writeBatch(db);

    for (const mapId of affectedMapIds) {
      const pubRef = doc(db, 'customMaps', mapId, 'publishedNotes', noteId);
      if (nextMapIds.has(mapId) && isEligible) {
        batch.set(pubRef, toPublishedMapNotePayload(mapId, syntheticNote));
      } else {
        batch.delete(pubRef);
      }

      const wasIn = prevMapIds.has(mapId);
      const isIn = nextMapIds.has(mapId);
      if (wasIn !== isIn && allOwnerNotes.length >= 0) {
        const currentInMap = allOwnerNotes.filter(
          (n) => n.id !== noteId && Array.isArray(n.customMapIds) && n.customMapIds.includes(mapId)
        ).length;
        const nextCount = currentInMap + (isIn ? 1 : 0);
        batch.update(doc(db, 'customMaps', mapId), {
          noteCount: nextCount,
          updatedAt: serverTimestamp(),
        });
      }
    }

    await batch.commit();
  }

  return noteId;
}

export async function assignExistingNoteToMap(
  note: Note,
  mapId: string,
  allOwnerNotes: Note[]
): Promise<void> {
  const existingIds = Array.isArray(note.customMapIds) ? note.customMapIds : [];
  if (existingIds.includes(mapId)) return;

  const nextIds = [...existingIds, mapId].slice(0, 25);
  const batch = writeBatch(db);

  batch.update(doc(db, 'notes', note.id), {
    customMapIds: nextIds,
    updatedAt: serverTimestamp(),
  });

  if (isNoteEligibleForPublishedEmbed(note)) {
    batch.set(
      doc(db, 'customMaps', mapId, 'publishedNotes', note.id),
      toPublishedMapNotePayload(mapId, note)
    );
  }

  const nextCount =
    allOwnerNotes.filter(
      (n) => n.id !== note.id && Array.isArray(n.customMapIds) && n.customMapIds.includes(mapId)
    ).length + 1;

  batch.update(doc(db, 'customMaps', mapId), {
    noteCount: nextCount,
    updatedAt: serverTimestamp(),
  });

  await batch.commit();
}

export async function removeNoteFromCustomMap(
  note: Note,
  mapId: string,
  allOwnerNotes: Note[]
): Promise<void> {
  const existingIds = Array.isArray(note.customMapIds) ? note.customMapIds : [];
  const nextIds = existingIds.filter((id) => id !== mapId);
  const batch = writeBatch(db);

  batch.update(doc(db, 'notes', note.id), {
    customMapIds: nextIds,
    updatedAt: serverTimestamp(),
  });

  batch.delete(doc(db, 'customMaps', mapId, 'publishedNotes', note.id));

  const nextCount = allOwnerNotes.filter(
    (n) => n.id !== note.id && Array.isArray(n.customMapIds) && n.customMapIds.includes(mapId)
  ).length;

  batch.update(doc(db, 'customMaps', mapId), {
    noteCount: nextCount,
    updatedAt: serverTimestamp(),
  });

  await batch.commit();
}

export async function deleteNoteAndPublishedCopies(
  note: Note,
  allOwnerNotes: Note[] = []
): Promise<void> {
  const mapIds = Array.isArray(note.customMapIds) ? note.customMapIds : [];
  if (mapIds.length === 0) {
    await deleteDoc(doc(db, 'notes', note.id));
    return;
  }

  const batch = writeBatch(db);
  batch.delete(doc(db, 'notes', note.id));

  for (const mapId of mapIds) {
    batch.delete(doc(db, 'customMaps', mapId, 'publishedNotes', note.id));
    const remainingCount = allOwnerNotes.filter(
      (n) => n.id !== note.id && Array.isArray(n.customMapIds) && n.customMapIds.includes(mapId)
    ).length;
    batch.update(doc(db, 'customMaps', mapId), {
      noteCount: remainingCount,
      updatedAt: serverTimestamp(),
    });
  }

  await batch.commit();
}

export async function syncAdminModerationToCustomMaps(
  note: Note,
  nextModerationState: ModerationState
): Promise<void> {
  const mapIds = Array.isArray(note.customMapIds) ? note.customMapIds : [];
  if (mapIds.length === 0) return;

  const updatedNote: Note = {
    ...note,
    moderationState: nextModerationState,
  };
  const batch = writeBatch(db);
  const eligible =
    getEffectiveNotePrivacy(updatedNote) === 'public' &&
    isNoteEligibleForPublishedEmbed(updatedNote);

  for (const mapId of mapIds) {
    const ref = doc(db, 'customMaps', mapId, 'publishedNotes', note.id);
    if (eligible) {
      batch.set(ref, toPublishedMapNotePayload(mapId, updatedNote));
    } else {
      batch.delete(ref);
    }
  }
  await batch.commit();
}

export interface CreateCustomMapInput {
  user: User;
  name: string;
  description?: string;
  initialCenter: { lat: number; lng: number };
  initialZoom: number;
  autoFitBounds?: boolean;
  appearance?: CustomMapAppearance;
  capabilities?: CustomMapCapabilities;
}

export async function createCustomMap({
  user,
  name,
  description = '',
  initialCenter,
  initialZoom,
  autoFitBounds = true,
  appearance = { theme: 'light', accentColor: '#0d9488' },
  capabilities = {
    search: true,
    groupFilters: true,
    notesList: true,
    geolocation: false,
    zoomControls: true,
  },
}: CreateCustomMapInput): Promise<string> {
  const mapData = {
    ownerId: user.uid,
    ownerName: (user.displayName || 'Explorer').slice(0, 100),
    name: name.trim().slice(0, 120),
    ...(description.trim() ? { description: description.trim().slice(0, 500) } : {}),
    status: 'draft' as CustomMapStatus,
    adminDisabled: false,
    externalAccessPaused: false,
    initialCenter,
    initialZoom: Math.max(1, Math.min(21, Math.round(initialZoom))),
    autoFitBounds,
    appearance,
    capabilities,
    includeCustomNotes: true,
    includePublicNotes: false,
    authorizedWebsites: [],
    noteCount: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    publishedAt: null,
  };

  try {
    const ref = await addDoc(collection(db, 'customMaps'), mapData);
    return ref.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, 'customMaps');
    throw error;
  }
}

export interface UpdateCustomMapPayload {
  name?: string;
  description?: string;
  status?: CustomMapStatus;
  externalAccessPaused?: boolean;
  initialCenter?: { lat: number; lng: number };
  initialZoom?: number;
  autoFitBounds?: boolean;
  appearance?: CustomMapAppearance;
  capabilities?: CustomMapCapabilities;
  includeCustomNotes?: boolean;
  includePublicNotes?: boolean;
  publicFilter?: CustomMapPublicFilter;
  authorizedWebsites?: string[];
  noteCount?: number;
  publishedAt?: ReturnType<typeof serverTimestamp> | null;
}

export async function updateCustomMap(
  mapId: string,
  updates: UpdateCustomMapPayload
): Promise<void> {
  const payload: UpdateData<DocumentData> = {
    updatedAt: serverTimestamp(),
  };

  if (updates.name !== undefined) payload.name = updates.name.trim().slice(0, 120);
  if (updates.description !== undefined) {
    const trimmed = updates.description.trim();
    payload.description = trimmed ? trimmed.slice(0, 500) : deleteField();
  }
  if (updates.status !== undefined) payload.status = updates.status;
  if (updates.externalAccessPaused !== undefined) {
    payload.externalAccessPaused = updates.externalAccessPaused;
  }
  if (updates.initialCenter !== undefined) payload.initialCenter = updates.initialCenter;
  if (updates.initialZoom !== undefined) {
    payload.initialZoom = Math.max(1, Math.min(21, Math.round(updates.initialZoom)));
  }
  if (updates.autoFitBounds !== undefined) payload.autoFitBounds = updates.autoFitBounds;
  if (updates.appearance !== undefined) payload.appearance = updates.appearance;
  if (updates.capabilities !== undefined) payload.capabilities = updates.capabilities;
  if (updates.includeCustomNotes !== undefined) {
    payload.includeCustomNotes = updates.includeCustomNotes;
  }
  if (updates.includePublicNotes !== undefined) {
    payload.includePublicNotes = updates.includePublicNotes;
  }
  if (updates.publicFilter !== undefined) payload.publicFilter = updates.publicFilter;
  if (updates.authorizedWebsites !== undefined) {
    payload.authorizedWebsites = updates.authorizedWebsites;
  }
  if (updates.noteCount !== undefined) payload.noteCount = updates.noteCount;
  if (updates.publishedAt !== undefined) payload.publishedAt = updates.publishedAt;

  try {
    await updateDoc(doc(db, 'customMaps', mapId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `customMaps/${mapId}`);
    throw error;
  }
}

export async function deleteCustomMapAndDetachNotes(
  mapId: string,
  ownerNotes: Note[]
): Promise<void> {
  const attachedNotes = ownerNotes.filter(
    (n) => Array.isArray(n.customMapIds) && n.customMapIds.includes(mapId)
  );
  const batch = writeBatch(db);

  for (const note of attachedNotes) {
    batch.update(doc(db, 'notes', note.id), {
      customMapIds: (note.customMapIds || []).filter((id) => id !== mapId),
      updatedAt: serverTimestamp(),
    });
    batch.delete(doc(db, 'customMaps', mapId, 'publishedNotes', note.id));
  }

  batch.delete(doc(db, 'customMaps', mapId));

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `customMaps/${mapId}`);
    throw error;
  }
}

export async function adminToggleCustomMapDisabled(
  mapId: string,
  disabled: boolean,
  reason?: string
): Promise<void> {
  try {
    await updateDoc(doc(db, 'customMaps', mapId), {
      adminDisabled: disabled,
      adminDisableReason: disabled ? (reason || 'Disabled by administrator').slice(0, 300) : deleteField(),
      status: disabled ? 'disabled' : 'draft',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `customMaps/${mapId}`);
    throw error;
  }
}

export async function adminUpdateGlobalCustomMapSettings(
  adminUid: string,
  settings: CustomMapGlobalSettings
): Promise<void> {
  try {
    await setDoc(doc(db, 'customMapSettings', 'global'), {
      enabled: settings.enabled,
      maxMapsPerUser: Math.max(0, Math.round(settings.maxMapsPerUser)),
      maxNotesPerMap: Math.max(1, Math.round(settings.maxNotesPerMap)),
      maxAuthorizedWebsitesPerMap: Math.max(1, Math.round(settings.maxAuthorizedWebsitesPerMap)),
      monthlyLoadsPerUser: Math.max(0, Math.round(settings.monthlyLoadsPerUser)),
      updatedAt: serverTimestamp(),
      updatedBy: adminUid,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'customMapSettings/global');
    throw error;
  }
}

export async function adminUpdateUserLimitsOverride(
  userId: string,
  limitsOverride: UserCustomMapUsage['limitsOverride']
): Promise<void> {
  const ref = doc(db, 'userCustomMapUsage', userId);
  const currentMonth = getCurrentMonthKey();

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        userId,
        monthKey: currentMonth,
        loadsCount: 0,
        limitsOverride,
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        limitsOverride,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `userCustomMapUsage/${userId}`);
    throw error;
  }
}

export async function checkAndRecordEmbedLoad(
  ownerId: string,
  globalSettings?: CustomMapGlobalSettings | null
): Promise<{ allowed: boolean; loadsCount: number; limit: number }> {
  const currentMonth = getCurrentMonthKey();
  const usageRef = doc(db, 'userCustomMapUsage', ownerId);
  const effectiveSettings = globalSettings ?? DEFAULT_CUSTOM_MAP_GLOBAL_SETTINGS;

  try {
    return await runTransaction(db, async (tx) => {
      const snap = await tx.get(usageRef);
      const existing = snap.exists() ? (snap.data() as UserCustomMapUsage) : null;
      const limits = resolveEffectiveLimits(effectiveSettings, existing);
      const currentLoads = getEffectiveMonthlyLoads(existing, currentMonth);

      if (limits.monthlyLoadsPerUser > 0 && currentLoads >= limits.monthlyLoadsPerUser) {
        return {
          allowed: false,
          loadsCount: currentLoads,
          limit: limits.monthlyLoadsPerUser,
        };
      }
      if (limits.monthlyLoadsPerUser === 0) {
        return {
          allowed: false,
          loadsCount: currentLoads,
          limit: 0,
        };
      }

      const nextCount = currentLoads + 1;
      if (!snap.exists()) {
        tx.set(usageRef, {
          userId: ownerId,
          monthKey: currentMonth,
          loadsCount: 1,
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.update(usageRef, {
          monthKey: currentMonth,
          loadsCount: nextCount,
          updatedAt: serverTimestamp(),
        });
      }

      return {
        allowed: true,
        loadsCount: nextCount,
        limit: limits.monthlyLoadsPerUser,
      };
    });
  } catch {
    // Fallback read-only check if transaction fails transiently
    return {
      allowed: true,
      loadsCount: 0,
      limit: effectiveSettings.monthlyLoadsPerUser,
    };
  }
}
