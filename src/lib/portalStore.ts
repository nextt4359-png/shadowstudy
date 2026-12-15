import {
  collection,
  deleteDoc,
  doc,
  getDocFromServer,
  getDocs,
  getDocsFromServer,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import {
  buildScopeDocId,
  classifyPwClass9Or10,
  DEFAULT_PORTAL_CONFIG,
  DEFAULT_VERIFICATION_SETTINGS,
  normalizeExternalUrl,
  type NtEntry,
  type NtLiveVideo,
  type PortalApp,
  type PortalConfig,
  type PortalNotification,
  type PwBatch,
  type PwChapter,
  type PwContent,
  type PwContentType,
  type PwImportReport,
  type PwImportReportItem,
  type PwSubject,
  type ShadowChatMessage,
  type StudentVerificationGrant,
  type VerificationAuthMode,
  type VerificationBatchRule,
  type VerificationContentKind,
  type VerificationCredential,
  type VerificationLogRecord,
  type VerificationPortalKind,
  type VerificationSavedStudent,
  type VerificationScopeRule,
  type VerificationScopeType,
  type VerificationSettings,
  type VideoComment,
} from '../types/portal';

const SETTINGS_COLLECTION = 'portal_settings';
const SETTINGS_DOC_ID = 'main';
const APPS_COLLECTION = 'portal_apps';
const NOTIFS_COLLECTION = 'portal_notifications';
const BACKUPS_COLLECTION = 'portal_backups';
const PW_BATCHES_COLLECTION = 'pw_batches';
const PW_SUBJECTS_COLLECTION = 'pw_subjects';
const PW_CHAPTERS_COLLECTION = 'pw_chapters';
const PW_CONTENTS_COLLECTION = 'pw_contents';
const VERIFY_SETTINGS_COLLECTION = 'verification_settings';
const VERIFY_BATCHES_COLLECTION = 'verification_batches';
const VERIFY_SCOPES_COLLECTION = 'verification_scopes';
const VERIFY_CREDS_COLLECTION = 'verification_credentials';
const VERIFY_STUDENTS_COLLECTION = 'verification_students';
const VERIFY_VERIFIER_COLLECTION = 'verification_verifier';
const VERIFY_LOGS_COLLECTION = 'verification_logs';
const NT_LIVE_VIDEOS_COLLECTION = 'nt_live_videos';
const NT_ENTRIES_COLLECTION = 'nt_entries';
const SHADOW_CHAT_COLLECTION = 'shadow_chat_messages';
const VIDEO_COMMENTS_COLLECTION = 'video_comments';

export interface PortalBackupRecord {
  id: string;
  label: string;
  appCount: number;
  notificationCount: number;
  settings: {
    pageTitle: string;
    logoUrl: string;
    welcomeText: string;
    brandName: string;
    tagline: string;
    taglineHighlight: string;
    showNotifications: boolean;
    whatsappUrl?: string;
    joinWhatsappChannelUrl?: string;
    nextTopperExternalEnabled?: boolean;
    nextTopperExternalUrl?: string;
  };
  apps: PortalApp[];
  notifications: PortalNotification[];
  createdBy: string;
  createdAtMs: number;
}

function clampStr(val: unknown, max: number): string {
  return String(val ?? '').slice(0, max);
}

function sanitizeId(raw: string, prefix: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_\-]/g, '-').slice(0, 128);
  return cleaned || `${prefix}-${Date.now()}`;
}

function buildSettingsPayload(config: PortalConfig) {
  return {
    pageTitle: clampStr(config.pageTitle ?? '', 120),
    logoUrl: clampStr(config.logoUrl || 'preset:brand-logo', 350000),
    welcomeText: clampStr(config.welcomeText ?? '', 120),
    brandName: clampStr(config.brandName ?? '', 120),
    tagline: clampStr(config.tagline ?? '', 240),
    taglineHighlight: clampStr(config.taglineHighlight ?? '', 80),
    showNotifications: Boolean(config.showNotifications),
    whatsappUrl: clampStr(config.whatsappUrl ?? '', 2048),
    joinWhatsappChannelUrl: clampStr(config.joinWhatsappChannelUrl ?? '', 2048),
    nextTopperExternalEnabled: Boolean(config.nextTopperExternalEnabled),
    nextTopperExternalUrl: clampStr(config.nextTopperExternalUrl ?? '', 2048),
  };
}

export async function checkCloudInitialized(): Promise<boolean> {
  try {
    const snap = await getDocFromServer(doc(db, SETTINGS_COLLECTION, SETTINGS_DOC_ID));
    return snap.exists();
  } catch {
    return false;
  }
}

export async function fetchInitialFallbackConfig(): Promise<PortalConfig> {
  try {
    const res = await fetch('/api/config');
    if (res.ok) {
      const data = (await res.json()) as Partial<PortalConfig>;
      return {
        ...DEFAULT_PORTAL_CONFIG,
        ...data,
        apps: Array.isArray(data.apps) ? data.apps : DEFAULT_PORTAL_CONFIG.apps,
        notifications: Array.isArray(data.notifications)
          ? data.notifications
          : DEFAULT_PORTAL_CONFIG.notifications,
      };
    }
  } catch {
    // ignore fallback error
  }
  return DEFAULT_PORTAL_CONFIG;
}

export function subscribePortalData(
  onUpdate: (data: PortalConfig, hasCloudRecord: boolean) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  let latestSettings: ReturnType<typeof buildSettingsPayload> | null = null;
  let latestApps: PortalApp[] | null = null;
  let latestNotifs: PortalNotification[] | null = null;
  let hasSettingsSnap = false;
  let hasAppsSnap = false;
  let hasNotifsSnap = false;
  let settingsExistsInCloud = false;

  const emitIfReady = () => {
    if (!hasSettingsSnap || !hasAppsSnap || !hasNotifsSnap) return;
    if (!settingsExistsInCloud) {
      onUpdate(DEFAULT_PORTAL_CONFIG, false);
      return;
    }
    onUpdate(
      {
        ...(latestSettings || buildSettingsPayload(DEFAULT_PORTAL_CONFIG)),
        apps: latestApps ?? [],
        notifications: latestNotifs ?? [],
      },
      true
    );
  };

  const unsubSettings = onSnapshot(
    doc(db, SETTINGS_COLLECTION, SETTINGS_DOC_ID),
    (snap) => {
      hasSettingsSnap = true;
      if (snap.exists()) {
        settingsExistsInCloud = true;
        const d = snap.data();
        latestSettings = {
          pageTitle: clampStr(d.pageTitle, 120),
          logoUrl: clampStr(d.logoUrl || 'preset:brand-logo', 350000),
          welcomeText: clampStr(d.welcomeText, 120),
          brandName: clampStr(d.brandName, 120),
          tagline: clampStr(d.tagline, 240),
          taglineHighlight: clampStr(d.taglineHighlight, 80),
          showNotifications: Boolean(d.showNotifications),
          whatsappUrl: clampStr(d.whatsappUrl ?? '', 2048),
          joinWhatsappChannelUrl: clampStr(d.joinWhatsappChannelUrl ?? '', 2048),
          nextTopperExternalEnabled: Boolean(d.nextTopperExternalEnabled),
          nextTopperExternalUrl: clampStr(d.nextTopperExternalUrl ?? '', 2048),
        };
      } else {
        settingsExistsInCloud = false;
        latestSettings = null;
      }
      emitIfReady();
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, `${SETTINGS_COLLECTION}/${SETTINGS_DOC_ID}`);
      } catch (wrapped) {
        onError?.(wrapped as Error);
      }
    }
  );

  const appsQuery = query(collection(db, APPS_COLLECTION), orderBy('orderIndex', 'asc'));
  const unsubApps = onSnapshot(
    appsQuery,
    (snap) => {
      hasAppsSnap = true;
      latestApps = snap.docs.map((d) => {
        const data = d.data();
        return {
          id: String(data.id || d.id),
          name: clampStr(data.name, 100),
          thumbnail: clampStr(data.thumbnail, 350000),
          url: clampStr(data.url, 2048),
          openPwBatches: Boolean(data.openPwBatches),
        };
      });
      emitIfReady();
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, APPS_COLLECTION);
      } catch (wrapped) {
        onError?.(wrapped as Error);
      }
    }
  );

  const unsubNotifs = onSnapshot(
    collection(db, NOTIFS_COLLECTION),
    (snap) => {
      hasNotifsSnap = true;
      latestNotifs = snap.docs.map((d) => {
        const data = d.data();
        return {
          id: String(data.id || d.id),
          title: clampStr(data.title, 160),
          message: clampStr(data.message, 1000),
          date: clampStr(data.date, 40),
        };
      });
      emitIfReady();
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, NOTIFS_COLLECTION);
      } catch (wrapped) {
        onError?.(wrapped as Error);
      }
    }
  );

  return () => {
    unsubSettings();
    unsubApps();
    unsubNotifs();
  };
}

/**
 * Seeds Firestore ONLY if portal_settings/main does not exist in Firestore yet.
 * Never overwrites existing cloud records.
 */
export async function ensureCloudSeeded(initialConfig: PortalConfig): Promise<void> {
  const settingsRef = doc(db, SETTINGS_COLLECTION, SETTINGS_DOC_ID);
  let snap;
  try {
    snap = await getDocFromServer(settingsRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `${SETTINGS_COLLECTION}/${SETTINGS_DOC_ID}`);
  }
  if (snap.exists()) {
    return;
  }

  const batch = writeBatch(db);
  batch.set(settingsRef, {
    ...buildSettingsPayload(initialConfig),
    updatedAt: serverTimestamp(),
  });

  initialConfig.apps.forEach((app, idx) => {
    const safeId = sanitizeId(app.id, 'app');
    batch.set(doc(db, APPS_COLLECTION, safeId), {
      id: safeId,
      name: clampStr(app.name || 'Untitled App', 100),
      thumbnail: clampStr(app.thumbnail || '', 350000),
      url: clampStr(app.url || '', 2048),
      openPwBatches: Boolean(app.openPwBatches),
      orderIndex: idx,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  });

  initialConfig.notifications.forEach((notif) => {
    const safeId = sanitizeId(notif.id, 'notif');
    batch.set(doc(db, NOTIFS_COLLECTION, safeId), {
      id: safeId,
      title: clampStr(notif.title || 'Update', 160),
      message: clampStr(notif.message || '', 1000),
      date: clampStr(notif.date || 'Today', 40),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, SETTINGS_COLLECTION);
  }
}

/**
 * Surgically saves changes between previous cloud state and nextConfig.
 * Updates/creates/deletes only changed documents without touching unchanged records.
 */
export async function syncConfigDiffToCloud(
  nextConfig: PortalConfig
): Promise<void> {
  const settingsRef = doc(db, SETTINGS_COLLECTION, SETTINGS_DOC_ID);
  let existingSettingsSnap;
  try {
    existingSettingsSnap = await getDocFromServer(settingsRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `${SETTINGS_COLLECTION}/${SETTINGS_DOC_ID}`);
  }

  // If cloud database has never been initialized yet, seed cleanly first with nextConfig
  if (!existingSettingsSnap.exists()) {
    await ensureCloudSeeded(nextConfig);
    return;
  }

  const batch = writeBatch(db);
  let hasWrites = false;

  const nextSettings = buildSettingsPayload(nextConfig);
  const serverSettings = buildSettingsPayload(existingSettingsSnap.data() as PortalConfig);
  if (JSON.stringify(nextSettings) !== JSON.stringify(serverSettings)) {
    batch.update(settingsRef, {
      ...nextSettings,
      updatedAt: serverTimestamp(),
    });
    hasWrites = true;
  }

  // Apps diff: fetch current server doc IDs so we never overwrite createdAt
  let existingAppsSnap;
  try {
    existingAppsSnap = await getDocsFromServer(collection(db, APPS_COLLECTION));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, APPS_COLLECTION);
  }
  const existingAppMap = new Map(existingAppsSnap.docs.map((d) => [d.id, d.data()]));
  const nextAppIds = new Set<string>();

  nextConfig.apps.forEach((app, idx) => {
    const safeId = sanitizeId(app.id, 'app');
    nextAppIds.add(safeId);
    const prevApp = existingAppMap.get(safeId);
    const cleanName = clampStr(app.name.trim() || 'Untitled App', 100);
    const cleanThumb = clampStr(app.thumbnail || '', 350000);
    const cleanUrl = clampStr(app.url || '', 2048);

    if (!prevApp) {
      batch.set(doc(db, APPS_COLLECTION, safeId), {
        id: safeId,
        name: cleanName,
        thumbnail: cleanThumb,
        url: cleanUrl,
        openPwBatches: Boolean(app.openPwBatches),
        orderIndex: idx,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      hasWrites = true;
    } else if (
      prevApp.name !== cleanName ||
      prevApp.thumbnail !== cleanThumb ||
      prevApp.url !== cleanUrl ||
      Boolean(prevApp.openPwBatches) !== Boolean(app.openPwBatches) ||
      prevApp.orderIndex !== idx
    ) {
      batch.update(doc(db, APPS_COLLECTION, safeId), {
        name: cleanName,
        thumbnail: cleanThumb,
        url: cleanUrl,
        openPwBatches: Boolean(app.openPwBatches),
        orderIndex: idx,
        updatedAt: serverTimestamp(),
      });
      hasWrites = true;
    }
  });

  existingAppMap.forEach((_val, existingId) => {
    if (!nextAppIds.has(existingId)) {
      batch.delete(doc(db, APPS_COLLECTION, existingId));
      hasWrites = true;
    }
  });

  // Notifications diff
  let existingNotifSnap;
  try {
    existingNotifSnap = await getDocsFromServer(collection(db, NOTIFS_COLLECTION));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, NOTIFS_COLLECTION);
  }
  const existingNotifMap = new Map(existingNotifSnap.docs.map((d) => [d.id, d.data()]));
  const nextNotifIds = new Set<string>();

  nextConfig.notifications.forEach((notif) => {
    const safeId = sanitizeId(notif.id, 'notif');
    nextNotifIds.add(safeId);
    const prevNotif = existingNotifMap.get(safeId);
    const cleanTitle = clampStr(notif.title.trim() || 'Update', 160);
    const cleanMsg = clampStr(notif.message || '', 1000);
    const cleanDate = clampStr(notif.date || 'Today', 40);

    if (!prevNotif) {
      batch.set(doc(db, NOTIFS_COLLECTION, safeId), {
        id: safeId,
        title: cleanTitle,
        message: cleanMsg,
        date: cleanDate,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      hasWrites = true;
    } else if (
      prevNotif.title !== cleanTitle ||
      prevNotif.message !== cleanMsg ||
      prevNotif.date !== cleanDate
    ) {
      batch.update(doc(db, NOTIFS_COLLECTION, safeId), {
        title: cleanTitle,
        message: cleanMsg,
        date: cleanDate,
        updatedAt: serverTimestamp(),
      });
      hasWrites = true;
    }
  });

  existingNotifMap.forEach((_val, existingId) => {
    if (!nextNotifIds.has(existingId)) {
      batch.delete(doc(db, NOTIFS_COLLECTION, existingId));
      hasWrites = true;
    }
  });

  if (hasWrites) {
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, SETTINGS_COLLECTION);
    }
  }
}

export async function createCloudBackup(
  label: string,
  config: PortalConfig
): Promise<PortalBackupRecord> {
  const uid = auth.currentUser?.uid;
  if (!uid) {
    throw new Error('Google Admin sign-in required to create cloud backups.');
  }
  const backupId = sanitizeId(`backup-${Date.now()}`, 'backup');
  const settings = buildSettingsPayload(config);
  const apps = config.apps.slice(0, 100).map((a) => ({
    id: sanitizeId(a.id, 'app'),
    name: clampStr(a.name || 'Untitled App', 100),
    thumbnail: clampStr(a.thumbnail || '', 350000),
    url: clampStr(a.url || '', 2048),
  }));
  const notifications = config.notifications.slice(0, 100).map((n) => ({
    id: sanitizeId(n.id, 'notif'),
    title: clampStr(n.title || 'Update', 160),
    message: clampStr(n.message || '', 1000),
    date: clampStr(n.date || 'Today', 40),
  }));

  const payload = {
    id: backupId,
    label: clampStr(label || 'Manual Backup', 160),
    appCount: apps.length,
    notificationCount: notifications.length,
    settings,
    apps,
    notifications,
    createdBy: uid,
    createdAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, BACKUPS_COLLECTION, backupId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `${BACKUPS_COLLECTION}/${backupId}`);
  }

  return {
    id: backupId,
    label: payload.label,
    appCount: payload.appCount,
    notificationCount: payload.notificationCount,
    settings,
    apps,
    notifications,
    createdBy: uid,
    createdAtMs: Date.now(),
  };
}

export async function listCloudBackups(): Promise<PortalBackupRecord[]> {
  const uid = auth.currentUser?.uid;
  if (!uid) return [];

  try {
    const q = query(
      collection(db, BACKUPS_COLLECTION),
      where('createdBy', '==', uid)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data();
        const createdAtMs =
          typeof data.createdAt?.toMillis === 'function' ? data.createdAt.toMillis() : 0;
        return {
          id: String(data.id || d.id),
          label: String(data.label || 'Backup'),
          appCount: Number(data.appCount ?? 0),
          notificationCount: Number(data.notificationCount ?? 0),
          settings: data.settings as PortalBackupRecord['settings'],
          apps: Array.isArray(data.apps) ? (data.apps as PortalApp[]) : [],
          notifications: Array.isArray(data.notifications)
            ? (data.notifications as PortalNotification[])
            : [],
          createdBy: String(data.createdBy || uid),
          createdAtMs,
        };
      })
      .sort((a, b) => b.createdAtMs - a.createdAtMs);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, BACKUPS_COLLECTION);
  }
}

export async function deleteCloudBackup(backupId: string): Promise<void> {
  const safeId = sanitizeId(backupId, 'backup');
  try {
    await deleteDoc(doc(db, BACKUPS_COLLECTION, safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${BACKUPS_COLLECTION}/${safeId}`);
  }
}

export async function deleteSingleAppFromCloud(appId: string): Promise<void> {
  const safeId = sanitizeId(appId, 'app');
  try {
    await deleteDoc(doc(db, APPS_COLLECTION, safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${APPS_COLLECTION}/${safeId}`);
  }
}

export function subscribePwData(
  onUpdate: (data: {
    batches: PwBatch[];
    subjects: PwSubject[];
    chapters: PwChapter[];
    contents: PwContent[];
  }) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  let latestBatches: PwBatch[] = [];
  let latestSubjects: PwSubject[] = [];
  let latestChapters: PwChapter[] = [];
  let latestContents: PwContent[] = [];

  const emit = () => {
    onUpdate({
      batches: latestBatches,
      subjects: latestSubjects,
      chapters: latestChapters,
      contents: latestContents,
    });
  };

  const unsubBatches = onSnapshot(
    collection(db, PW_BATCHES_COLLECTION),
    (snap) => {
      latestBatches = snap.docs
        .map((d) => {
          const data = d.data();
          return {
            id: String(data.id || d.id),
            name: clampStr(data.name, 200),
            byName: clampStr(data.byName, 240),
            previewImage: clampStr(data.previewImage, 350000),
            startDate: clampStr(data.startDate, 60),
            endDate: clampStr(data.endDate, 60),
            language: clampStr(data.language, 60),
            className: clampStr(data.className, 60),
            batchCode: clampStr(data.batchCode, 80),
            published: data.published !== false,
            source: (data.source === 'manual' ? 'manual' : 'api') as 'api' | 'manual',
            createdAtMs: typeof data.createdAt?.toMillis === 'function' ? data.createdAt.toMillis() : 0,
            updatedAtMs: typeof data.updatedAt?.toMillis === 'function' ? data.updatedAt.toMillis() : 0,
          };
        })
        .sort((a, b) => (b.updatedAtMs || 0) - (a.updatedAtMs || 0));
      emit();
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, PW_BATCHES_COLLECTION);
      } catch (wrapped) {
        onError?.(wrapped as Error);
      }
    }
  );

  const unsubSubjects = onSnapshot(
    collection(db, PW_SUBJECTS_COLLECTION),
    (snap) => {
      latestSubjects = snap.docs
        .map((d) => {
          const data = d.data();
          return {
            id: String(data.id || d.id),
            batchId: String(data.batchId || ''),
            subjectId: String(data.subjectId || ''),
            name: clampStr(data.name, 160),
            slug: clampStr(data.slug, 200),
            imageUrl: clampStr(data.imageUrl, 350000),
            fileUrl: clampStr(data.fileUrl ?? '', 2048),
            teacherName: clampStr(data.teacherName ?? '', 200),
            orderIndex: Number(data.orderIndex ?? 0),
            published: data.published !== false,
            source: (data.source === 'manual' ? 'manual' : 'api') as 'api' | 'manual',
          };
        })
        .sort((a, b) => a.orderIndex - b.orderIndex);
      emit();
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, PW_SUBJECTS_COLLECTION);
      } catch (wrapped) {
        onError?.(wrapped as Error);
      }
    }
  );

  const unsubChapters = onSnapshot(
    collection(db, PW_CHAPTERS_COLLECTION),
    (snap) => {
      latestChapters = snap.docs
        .map((d) => {
          const data = d.data();
          return {
            id: String(data.id || d.id),
            batchId: String(data.batchId || ''),
            subjectId: String(data.subjectId || ''),
            chapterId: String(data.chapterId || ''),
            name: clampStr(data.name || 'Chapter', 200),
            orderIndex: Number(data.orderIndex ?? 0),
            published: data.published !== false,
            source: (data.source === 'manual' ? 'manual' : 'api') as 'api' | 'manual',
          };
        })
        .sort((a, b) => a.orderIndex - b.orderIndex);
      emit();
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, PW_CHAPTERS_COLLECTION);
      } catch (wrapped) {
        onError?.(wrapped as Error);
      }
    }
  );

  const unsubContents = onSnapshot(
    collection(db, PW_CONTENTS_COLLECTION),
    (snap) => {
      latestContents = snap.docs
        .map((d) => {
          const data = d.data();
          const rawType = String(data.contentType || 'other');
          const contentType: PwContentType =
            rawType === 'video' || rawType === 'note' || rawType === 'dpp' ? rawType : 'other';
          const rawSource = String(data.source || 'play_api');
          const source: PwContent['source'] =
            rawSource === 'manual' || rawSource === 'batch_api' ? rawSource : 'play_api';
          return {
            id: String(data.id || d.id),
            batchId: String(data.batchId || ''),
            subjectId: String(data.subjectId || ''),
            childId: String(data.childId || ''),
            vid: String(data.vid || ''),
            contentType,
            title: clampStr(data.title, 240),
            url: clampStr(data.url, 4096),
            directUrl: clampStr(data.directUrl, 4096),
            streamUrl: clampStr(data.streamUrl, 4096),
            signedUrl: clampStr(data.signedUrl, 4096),
            clearKeysJson: clampStr(data.clearKeysJson, 2048),
            drmToken: clampStr(data.drmToken, 2048),
            signatureExpireAt: Number(data.signatureExpireAt ?? 0),
            chapterId: clampStr(data.chapterId ?? '', 128),
            chapterName: clampStr(data.chapterName ?? '', 200),
            thumbnailUrl: clampStr(data.thumbnailUrl ?? '', 350000),
            durationText: clampStr(data.durationText ?? '', 40),
            lectureOrder: Number(data.lectureOrder ?? 0),
            lectureNumber:
              typeof data.lectureNumber === 'number' ? Number(data.lectureNumber) : undefined,
            description: clampStr(data.description ?? '', 2000),
            notesUrl: clampStr(data.notesUrl ?? '', 4096),
            notesTitle: clampStr(data.notesTitle ?? '', 240),
            published: data.published !== false,
            locked: Boolean(data.locked),
            source,
          };
        })
        .sort((a, b) => (a.lectureOrder ?? 0) - (b.lectureOrder ?? 0));
      emit();
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, PW_CONTENTS_COLLECTION);
      } catch (wrapped) {
        onError?.(wrapped as Error);
      }
    }
  );

  return () => {
    unsubBatches();
    unsubSubjects();
    unsubChapters();
    unsubContents();
  };
}

export interface PwServerImportResponse {
  success: boolean;
  v2WafBlocked?: boolean;
  authRequired?: boolean;
  batch: Omit<PwBatch, 'source'> | null;
  subjects: Array<{
    subjectId: string;
    name: string;
    slug: string;
    imageUrl: string;
    fileUrl?: string;
    teacherName?: string;
    orderIndex: number;
  }>;
  chapters?: Array<{
    batchId: string;
    subjectId: string;
    chapterId: string;
    name: string;
    orderIndex: number;
  }>;
  contents: PwContent[];
  failed: Array<{
    id: string;
    label: string;
    category: PwImportReportItem['category'];
    detail: string;
  }>;
  notes: string[];
  error?: string;
}

/**
 * Persists fetched PW batch, subjects, chapters, and play.php content into Firestore
 * using deterministic unique IDs to prevent duplicates and preserve manual materials.
 */
export async function importPwApiToFirestore(params: {
  batchId: string;
  subjectId: string;
  childId: string;
  payload: PwServerImportResponse;
}): Promise<PwImportReport> {
  const { batchId, subjectId, childId, payload } = params;
  const items: PwImportReportItem[] = [];
  let importedCount = 0;
  let updatedCount = 0;
  let skippedCount = 0;
  let failedCount = 0;

  // Fetch existing docs so we detect duplicates, preserve createdAt, and never overwrite manual records
  const [
    existingBatchesSnap,
    existingSubjectsSnap,
    existingChaptersSnap,
    existingContentsSnap,
  ] = await Promise.all([
    getDocsFromServer(collection(db, PW_BATCHES_COLLECTION)),
    getDocsFromServer(collection(db, PW_SUBJECTS_COLLECTION)),
    getDocsFromServer(collection(db, PW_CHAPTERS_COLLECTION)),
    getDocsFromServer(collection(db, PW_CONTENTS_COLLECTION)),
  ]);

  const existingBatchMap = new Map(existingBatchesSnap.docs.map((d) => [d.id, d.data()]));
  const existingSubjectMap = new Map(existingSubjectsSnap.docs.map((d) => [d.id, d.data()]));
  const existingChapterMap = new Map(existingChaptersSnap.docs.map((d) => [d.id, d.data()]));
  const existingContentMap = new Map(existingContentsSnap.docs.map((d) => [d.id, d.data()]));

  let batch = writeBatch(db);
  let writeOps = 0;
  const flushBatchIfNeeded = async (force = false) => {
    if ((force && writeOps > 0) || writeOps >= 400) {
      try {
        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, PW_CONTENTS_COLLECTION);
      }
      batch = writeBatch(db);
      writeOps = 0;
    }
  };

  const extraNotes: string[] = [...(payload.notes || [])];

  // Validate batch eligibility (strictly CBSE Class 9th & 10th)
  if (payload.batch && classifyPwClass9Or10(payload.batch) === null) {
    failedCount++;
    items.push({
      id: payload.batch.id || batchId,
      label: payload.batch.name || batchId,
      category: 'batch',
      status: 'failed',
      detail: 'Skipped: Batch is not eligible CBSE Class 9th or Class 10th.',
    });
    return {
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
      batchId,
      subjectId,
      childId,
      importedCount: 0,
      updatedCount: 0,
      skippedCount: 0,
      failedCount,
      items,
      notes: extraNotes,
    };
  }

  // 1. Upsert Batch
  if (payload.batch) {
    const safeBatchId = sanitizeId(payload.batch.id, 'batch');
    const prev = existingBatchMap.get(safeBatchId);
    const batchData = {
      id: safeBatchId,
      name: clampStr(payload.batch.name || `Batch ${safeBatchId}`, 200),
      byName: clampStr(payload.batch.byName || '', 240),
      previewImage: clampStr(payload.batch.previewImage || '', 350000),
      startDate: clampStr(payload.batch.startDate || '', 60),
      endDate: clampStr(payload.batch.endDate || '', 60),
      language: clampStr(payload.batch.language || '', 60),
      className: clampStr(payload.batch.className || '', 60),
      batchCode: clampStr(payload.batch.batchCode || '', 80),
      source: 'api' as const,
    };

    if (!prev) {
      batch.set(doc(db, PW_BATCHES_COLLECTION, safeBatchId), {
        ...batchData,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      writeOps++;
      await flushBatchIfNeeded();
      importedCount++;
      items.push({
        id: safeBatchId,
        label: batchData.name,
        category: 'batch',
        status: 'imported',
        detail: 'Created batch record in Firestore',
      });
    } else if (prev.source === 'manual') {
      skippedCount++;
      items.push({
        id: safeBatchId,
        label: String(prev.name || batchData.name),
        category: 'batch',
        status: 'skipped',
        detail: 'Preserved manually edited batch record',
      });
    } else if (
      prev.name !== batchData.name ||
      prev.byName !== batchData.byName ||
      prev.previewImage !== batchData.previewImage ||
      prev.startDate !== batchData.startDate ||
      prev.endDate !== batchData.endDate ||
      prev.language !== batchData.language ||
      prev.className !== batchData.className ||
      prev.batchCode !== batchData.batchCode
    ) {
      batch.update(doc(db, PW_BATCHES_COLLECTION, safeBatchId), {
        name: batchData.name,
        byName: batchData.byName,
        previewImage: batchData.previewImage,
        startDate: batchData.startDate,
        endDate: batchData.endDate,
        language: batchData.language,
        className: batchData.className,
        batchCode: batchData.batchCode,
        source: batchData.source,
        updatedAt: serverTimestamp(),
      });
      writeOps++;
      await flushBatchIfNeeded();
      updatedCount++;
      items.push({
        id: safeBatchId,
        label: batchData.name,
        category: 'batch',
        status: 'updated',
        detail: 'Updated latest batch metadata',
      });
    } else {
      skippedCount++;
      items.push({
        id: safeBatchId,
        label: batchData.name,
        category: 'batch',
        status: 'skipped',
        detail: 'Already up to date (duplicate prevented)',
      });
    }
  }

  // 2. Upsert Subjects (all subjects from batch details, plus fallback if subjectId wasn't in details)
  const safeBatchIdForSub = sanitizeId(batchId, 'batch');
  const subjectsToSave = [...payload.subjects];
  if (subjectId && !subjectsToSave.some((s) => s.subjectId === subjectId)) {
    subjectsToSave.push({
      subjectId,
      name: `Subject ${subjectId.slice(-6)}`,
      slug: '',
      imageUrl: '',
      fileUrl: '',
      teacherName: '',
      orderIndex: subjectsToSave.length,
    });
  }

  for (const sub of subjectsToSave) {
    const safeSubId = sanitizeId(sub.subjectId, 'sub');
    const subDocId = sanitizeId(`${safeBatchIdForSub}__${safeSubId}`, 'subdoc');
    const prev = existingSubjectMap.get(subDocId);
    const subData = {
      id: subDocId,
      batchId: safeBatchIdForSub,
      subjectId: safeSubId,
      name: clampStr(sub.name || 'Subject', 160),
      slug: clampStr(sub.slug || '', 200),
      imageUrl: clampStr(sub.imageUrl || '', 350000),
      fileUrl: clampStr(sub.fileUrl || '', 2048),
      teacherName: clampStr(sub.teacherName || '', 200),
      orderIndex: Math.min(Math.max(Number(sub.orderIndex ?? 0), 0), 10000),
      source: 'api' as const,
    };

    if (!prev) {
      batch.set(doc(db, PW_SUBJECTS_COLLECTION, subDocId), {
        ...subData,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      writeOps++;
      importedCount++;
      items.push({
        id: subDocId,
        label: subData.name,
        category: 'subject',
        status: 'imported',
        detail: `Added under batch ${safeBatchIdForSub}`,
      });
    } else if (prev.source === 'manual') {
      skippedCount++;
      items.push({
        id: subDocId,
        label: String(prev.name || subData.name),
        category: 'subject',
        status: 'skipped',
        detail: 'Preserved manual subject entry',
      });
    } else if (
      prev.name !== subData.name ||
      prev.slug !== subData.slug ||
      prev.imageUrl !== subData.imageUrl ||
      (prev.fileUrl || '') !== subData.fileUrl ||
      (prev.teacherName || '') !== subData.teacherName ||
      prev.orderIndex !== subData.orderIndex
    ) {
      batch.update(doc(db, PW_SUBJECTS_COLLECTION, subDocId), {
        name: subData.name,
        slug: subData.slug,
        imageUrl: subData.imageUrl,
        fileUrl: subData.fileUrl,
        teacherName: subData.teacherName,
        orderIndex: subData.orderIndex,
        source: subData.source,
        updatedAt: serverTimestamp(),
      });
      writeOps++;
      updatedCount++;
      items.push({
        id: subDocId,
        label: subData.name,
        category: 'subject',
        status: 'updated',
        detail: 'Updated subject metadata',
      });
    } else {
      skippedCount++;
    }
    await flushBatchIfNeeded();
  }

  // 2.2 Filter out broken content links before persisting or deciding non-empty chapters
  const hasValidItemUrl = (c: Partial<PwContent>) =>
    Boolean(
      normalizeExternalUrl(String(c.url || '')) ||
        normalizeExternalUrl(String(c.streamUrl || '')) ||
        normalizeExternalUrl(String(c.directUrl || '')) ||
        normalizeExternalUrl(String(c.signedUrl || ''))
    );

  const validContents: PwContent[] = [];
  const populatedChapterKeys = new Set<string>();

  for (const [, existingDoc] of existingContentMap) {
    const exBatch = sanitizeId(String(existingDoc.batchId || ''), 'batch');
    const exSub = sanitizeId(String(existingDoc.subjectId || ''), 'sub');
    const exCh = sanitizeId(String(existingDoc.chapterId || 'general'), 'ch').slice(0, 48);
    const exType = String(existingDoc.contentType || 'other');
    const exHasUrl = hasValidItemUrl(existingDoc as Partial<PwContent>);
    if (exHasUrl || (exType === 'video' && String(existingDoc.childId || '').trim())) {
      populatedChapterKeys.add(`${exBatch}__${exSub}__${exCh}`);
    }
  }

  for (const c of payload.contents || []) {
    const isVideo = c.contentType === 'video';
    const hasUrl = hasValidItemUrl(c);
    if (!hasUrl && (!isVideo || !String(c.childId || '').trim())) {
      failedCount++;
      items.push({
        id: c.childId || c.id || 'broken_item',
        label: c.title || 'Untitled Material',
        category: c.contentType || 'other',
        status: 'failed',
        detail: isVideo
          ? 'Broken video link skipped (no playable stream URL or key)'
          : 'Broken document link skipped (no valid PDF/attachment URL)',
      });
      continue;
    }
    validContents.push(c);
    const cBatch = sanitizeId(c.batchId || batchId, 'batch');
    const cSub = sanitizeId(c.subjectId || subjectId, 'sub');
    const cCh = sanitizeId(c.chapterId || 'general', 'ch').slice(0, 48);
    populatedChapterKeys.add(`${cBatch}__${cSub}__${cCh}`);
  }

  // 2.5 Upsert Non-Empty Chapters only
  const chaptersInput = Array.isArray(payload.chapters) ? payload.chapters : [];
  let emptyChaptersSkipped = 0;
  for (const ch of chaptersInput) {
    const safeChBatchId = sanitizeId(ch.batchId || batchId, 'batch');
    const safeChSubId = sanitizeId(ch.subjectId || subjectId, 'sub');
    const safeChId = sanitizeId(ch.chapterId, 'ch').slice(0, 48);
    if (!populatedChapterKeys.has(`${safeChBatchId}__${safeChSubId}__${safeChId}`)) {
      emptyChaptersSkipped++;
      skippedCount++;
      continue;
    }
    const chapterDocId = sanitizeId(`${safeChBatchId}__${safeChSubId}__${safeChId}`, 'chdoc');
    const prev = existingChapterMap.get(chapterDocId);
    const chapterData = {
      id: chapterDocId,
      batchId: safeChBatchId,
      subjectId: safeChSubId,
      chapterId: safeChId,
      name: clampStr(ch.name || 'Chapter', 200),
      orderIndex: Math.min(Math.max(Number(ch.orderIndex ?? 0), 0), 10000),
      source: 'api' as const,
    };

    if (!prev) {
      batch.set(doc(db, PW_CHAPTERS_COLLECTION, chapterDocId), {
        ...chapterData,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      writeOps++;
      importedCount++;
      items.push({
        id: chapterDocId,
        label: chapterData.name,
        category: 'chapter',
        status: 'imported',
        detail: `Added chapter under subject ${safeChSubId}`,
      });
    } else if (prev.source === 'manual') {
      skippedCount++;
    } else if (prev.name !== chapterData.name || prev.orderIndex !== chapterData.orderIndex) {
      batch.update(doc(db, PW_CHAPTERS_COLLECTION, chapterDocId), {
        name: chapterData.name,
        orderIndex: chapterData.orderIndex,
        source: chapterData.source,
        updatedAt: serverTimestamp(),
      });
      writeOps++;
      updatedCount++;
    } else {
      skippedCount++;
    }
    await flushBatchIfNeeded();
  }
  if (emptyChaptersSkipped > 0) {
    extraNotes.push(`Skipped ${emptyChaptersSkipped} empty chapter(s) with no valid lectures/materials.`);
  }

  // 3. Upsert Valid Content items (preventing duplicates via deterministic `${batchId}__${subjectId}__${childId}`)
  for (const c of validContents) {
    const safeContentId = sanitizeId(c.id, 'content');
    const prev = existingContentMap.get(safeContentId);
    const cleanChapterId = c.chapterId ? sanitizeId(c.chapterId, 'ch').slice(0, 48) : '';
    const contentData = {
      id: safeContentId,
      batchId: sanitizeId(c.batchId || batchId, 'batch'),
      subjectId: sanitizeId(c.subjectId || subjectId, 'sub'),
      childId: clampStr(c.childId || childId, 128),
      vid: clampStr(c.vid || '', 128),
      contentType: c.contentType,
      title: clampStr(c.title || 'Study Content', 240),
      url: clampStr(c.url || '', 4096),
      directUrl: clampStr(c.directUrl || '', 4096),
      streamUrl: clampStr(c.streamUrl || '', 4096),
      signedUrl: clampStr(c.signedUrl || '', 4096),
      clearKeysJson: clampStr(c.clearKeysJson || '', 2048),
      drmToken: clampStr(c.drmToken || '', 2048),
      signatureExpireAt: Math.max(Number(c.signatureExpireAt ?? 0), 0),
      chapterId: cleanChapterId,
      chapterName: clampStr(c.chapterName || '', 200),
      thumbnailUrl: clampStr(c.thumbnailUrl || '', 350000),
      durationText: clampStr(c.durationText || '', 40),
      lectureOrder: Math.min(Math.max(Number(c.lectureOrder ?? 0), 0), 10000),
      source: c.source,
    };

    if (!prev) {
      batch.set(doc(db, PW_CONTENTS_COLLECTION, safeContentId), {
        ...contentData,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      writeOps++;
      importedCount++;
      items.push({
        id: safeContentId,
        label: contentData.title,
        category: contentData.contentType,
        status: 'imported',
        detail: `New ${contentData.contentType} saved (${contentData.childId})`,
      });
    } else if (prev.source === 'manual') {
      skippedCount++;
      items.push({
        id: safeContentId,
        label: String(prev.title || contentData.title),
        category: contentData.contentType,
        status: 'skipped',
        detail: 'Preserved manually added material',
      });
    } else if (
      prev.url !== contentData.url ||
      prev.streamUrl !== contentData.streamUrl ||
      prev.directUrl !== contentData.directUrl ||
      prev.signedUrl !== contentData.signedUrl ||
      prev.clearKeysJson !== contentData.clearKeysJson ||
      prev.signatureExpireAt !== contentData.signatureExpireAt ||
      prev.title !== contentData.title ||
      (prev.chapterId || '') !== contentData.chapterId ||
      (prev.chapterName || '') !== contentData.chapterName ||
      (prev.thumbnailUrl || '') !== contentData.thumbnailUrl ||
      (prev.durationText || '') !== contentData.durationText
    ) {
      batch.update(doc(db, PW_CONTENTS_COLLECTION, safeContentId), {
        childId: contentData.childId,
        vid: contentData.vid,
        contentType: contentData.contentType,
        title: contentData.title,
        url: contentData.url,
        directUrl: contentData.directUrl,
        streamUrl: contentData.streamUrl,
        signedUrl: contentData.signedUrl,
        clearKeysJson: contentData.clearKeysJson,
        drmToken: contentData.drmToken,
        signatureExpireAt: contentData.signatureExpireAt,
        chapterId: contentData.chapterId,
        chapterName: contentData.chapterName,
        thumbnailUrl: contentData.thumbnailUrl,
        durationText: contentData.durationText,
        lectureOrder: contentData.lectureOrder,
        source: contentData.source,
        updatedAt: serverTimestamp(),
      });
      writeOps++;
      updatedCount++;
      items.push({
        id: safeContentId,
        label: contentData.title,
        category: contentData.contentType,
        status: 'updated',
        detail: 'Refreshed latest signed URL / content metadata',
      });
    } else {
      skippedCount++;
      items.push({
        id: safeContentId,
        label: contentData.title,
        category: contentData.contentType,
        status: 'skipped',
        detail: 'Already imported (duplicate skipped)',
      });
    }
    await flushBatchIfNeeded();
  }

  for (const f of payload.failed || []) {
    failedCount++;
    items.push({
      id: f.id,
      label: f.label,
      category: f.category || 'other',
      status: 'failed',
      detail: f.detail,
    });
  }

  await flushBatchIfNeeded(true);

  return {
    timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
    batchId,
    subjectId,
    childId,
    importedCount,
    updatedCount,
    skippedCount,
    failedCount,
    items,
    notes: Array.from(new Set(extraNotes)),
  };
}

export async function saveManualPwContent(input: {
  batchId: string;
  batchName?: string;
  subjectId: string;
  subjectName?: string;
  chapterName?: string;
  contentType: PwContentType;
  title: string;
  url: string;
  thumbnailUrl?: string;
  durationText?: string;
}): Promise<void> {
  const safeBatchId = sanitizeId(input.batchId, 'batch');
  const safeSubId = sanitizeId(input.subjectId, 'sub');
  const subDocId = sanitizeId(`${safeBatchId}__${safeSubId}`, 'subdoc');
  const rawChapterName = (input.chapterName || '').trim() || 'Core Lectures';
  const safeChapterId = sanitizeId(
    rawChapterName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'general',
    'ch'
  ).slice(0, 48);
  const chapterDocId = sanitizeId(`${safeBatchId}__${safeSubId}__${safeChapterId}`, 'chdoc');
  const contentId = sanitizeId(`manual_${safeBatchId}_${safeSubId}_${Date.now()}`, 'manual');

  const batch = writeBatch(db);
  const [existingBatch, existingSub, existingChapter] = await Promise.all([
    getDocFromServer(doc(db, PW_BATCHES_COLLECTION, safeBatchId)),
    getDocFromServer(doc(db, PW_SUBJECTS_COLLECTION, subDocId)),
    getDocFromServer(doc(db, PW_CHAPTERS_COLLECTION, chapterDocId)),
  ]);

  if (!existingBatch.exists()) {
    batch.set(doc(db, PW_BATCHES_COLLECTION, safeBatchId), {
      id: safeBatchId,
      name: clampStr(input.batchName || `Batch ${safeBatchId}`, 200),
      byName: '',
      previewImage: '',
      startDate: '',
      endDate: '',
      language: '',
      className: '',
      batchCode: '',
      source: 'manual',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  if (!existingSub.exists()) {
    batch.set(doc(db, PW_SUBJECTS_COLLECTION, subDocId), {
      id: subDocId,
      batchId: safeBatchId,
      subjectId: safeSubId,
      name: clampStr(input.subjectName || `Subject ${safeSubId}`, 160),
      slug: '',
      imageUrl: '',
      fileUrl: '',
      teacherName: '',
      orderIndex: 0,
      source: 'manual',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  if (!existingChapter.exists()) {
    batch.set(doc(db, PW_CHAPTERS_COLLECTION, chapterDocId), {
      id: chapterDocId,
      batchId: safeBatchId,
      subjectId: safeSubId,
      chapterId: safeChapterId,
      name: clampStr(rawChapterName, 200),
      orderIndex: 0,
      source: 'manual',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  const cleanUrl = clampStr(input.url.trim(), 4096);
  batch.set(doc(db, PW_CONTENTS_COLLECTION, contentId), {
    id: contentId,
    batchId: safeBatchId,
    subjectId: safeSubId,
    childId: '',
    vid: '',
    contentType: input.contentType,
    title: clampStr(input.title.trim() || 'Study Material', 240),
    url: cleanUrl,
    directUrl: '',
    streamUrl: input.contentType === 'video' ? cleanUrl : '',
    signedUrl: '',
    clearKeysJson: '',
    drmToken: '',
    signatureExpireAt: 0,
    chapterId: safeChapterId,
    chapterName: clampStr(rawChapterName, 200),
    thumbnailUrl: clampStr(input.thumbnailUrl?.trim() || '', 2048),
    durationText: clampStr(input.durationText?.trim() || '', 40),
    lectureOrder: 0,
    source: 'manual',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, PW_CONTENTS_COLLECTION);
  }
}

export async function deletePwContentItem(contentDocId: string): Promise<void> {
  const safeId = sanitizeId(contentDocId, 'content');
  try {
    await deleteDoc(doc(db, PW_CONTENTS_COLLECTION, safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${PW_CONTENTS_COLLECTION}/${safeId}`);
  }
}

export async function deletePwBatchRecord(batchId: string): Promise<void> {
  const safeId = sanitizeId(batchId, 'batch');
  try {
    await deleteDoc(doc(db, PW_BATCHES_COLLECTION, safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${PW_BATCHES_COLLECTION}/${safeId}`);
  }
}

export async function deletePwChapterRecord(chapterDocId: string): Promise<void> {
  const safeId = sanitizeId(chapterDocId, 'chdoc');
  try {
    await deleteDoc(doc(db, PW_CHAPTERS_COLLECTION, safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${PW_CHAPTERS_COLLECTION}/${safeId}`);
  }
}

// --- Complete Admin PW CMS (Batches, Subjects, Chapters, Lectures & Notes) ---

export async function uploadPwAssetFile(file: File, adminPin: string): Promise<string> {
  if (file.size > 15 * 1024 * 1024) {
    throw new Error('File must be smaller than 15 MB.');
  }
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read file from device.'));
    reader.readAsDataURL(file);
  });

  const res = await fetch('/api/pw/upload', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-admin-pin': adminPin || '976050',
    },
    body: JSON.stringify({
      fileName: file.name,
      mimeType: file.type || (file.name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'image/png'),
      dataBase64: dataUrl,
    }),
  });
  const json = (await res.json()) as { success?: boolean; url?: string; error?: string };
  if (!res.ok || !json?.success || !json.url) {
    throw new Error(json?.error || 'Upload failed.');
  }
  return json.url;
}

export async function savePwBatchRecord(input: {
  id?: string;
  name: string;
  byName?: string;
  previewImage?: string;
  startDate?: string;
  endDate?: string;
  language?: string;
  className?: string;
  batchCode?: string;
  published?: boolean;
  source?: 'api' | 'manual';
}): Promise<string> {
  const safeBatchId = sanitizeId(
    input.id ||
      `pw-${input.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 32)}-${Date.now().toString(36)}`,
    'pw-batch'
  );
  const ref = doc(db, PW_BATCHES_COLLECTION, safeBatchId);
  const existing = await getDocFromServer(ref);
  const payload = {
    name: clampStr(input.name.trim() || `Batch ${safeBatchId}`, 200),
    byName: clampStr((input.byName || '').trim(), 240),
    previewImage: clampStr((input.previewImage || '').trim(), 350000),
    startDate: clampStr((input.startDate || '').trim(), 60),
    endDate: clampStr((input.endDate || '').trim(), 60),
    language: clampStr((input.language || '').trim(), 60),
    className: clampStr((input.className || 'Class 10th').trim(), 60),
    batchCode: clampStr((input.batchCode || '').trim(), 80),
    published: input.published !== false,
    source: input.source ?? 'manual',
    updatedAt: serverTimestamp(),
  };

  try {
    if (existing.exists()) {
      await updateDoc(ref, payload);
    } else {
      await setDoc(ref, {
        id: safeBatchId,
        ...payload,
        createdAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${PW_BATCHES_COLLECTION}/${safeBatchId}`);
  }
  return safeBatchId;
}

export async function deletePwBatchCascade(batchId: string): Promise<void> {
  const safeBatchId = sanitizeId(batchId, 'batch');
  try {
    const [subsSnap, chapsSnap, contentsSnap] = await Promise.all([
      getDocs(query(collection(db, PW_SUBJECTS_COLLECTION), where('batchId', '==', safeBatchId))),
      getDocs(query(collection(db, PW_CHAPTERS_COLLECTION), where('batchId', '==', safeBatchId))),
      getDocs(query(collection(db, PW_CONTENTS_COLLECTION), where('batchId', '==', safeBatchId))),
    ]);

    const refs = [
      doc(db, PW_BATCHES_COLLECTION, safeBatchId),
      ...subsSnap.docs.map((d) => d.ref),
      ...chapsSnap.docs.map((d) => d.ref),
      ...contentsSnap.docs.map((d) => d.ref),
    ];

    for (let i = 0; i < refs.length; i += 400) {
      const chunk = refs.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const r of chunk) batch.delete(r);
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${PW_BATCHES_COLLECTION}/${safeBatchId}`);
  }
}

export async function savePwSubjectRecord(input: {
  batchId: string;
  subjectId?: string;
  name: string;
  slug?: string;
  imageUrl?: string;
  fileUrl?: string;
  teacherName?: string;
  orderIndex?: number;
  published?: boolean;
  source?: 'api' | 'manual';
}): Promise<{ id: string; subjectId: string }> {
  const safeBatchId = sanitizeId(input.batchId, 'batch');
  const safeSubId = sanitizeId(
    input.subjectId ||
      `sub-${input.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 28)}-${Date.now().toString(36)}`,
    'sub'
  );
  const subDocId = sanitizeId(`${safeBatchId}__${safeSubId}`, 'subdoc');
  const ref = doc(db, PW_SUBJECTS_COLLECTION, subDocId);
  const existing = await getDocFromServer(ref);
  const cleanName = clampStr(input.name.trim() || 'Subject', 160);
  const slug = clampStr(
    (input.slug || cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')).trim(),
    200
  );

  const mutableFields = {
    name: cleanName,
    slug,
    imageUrl: clampStr((input.imageUrl || '').trim(), 350000),
    fileUrl: clampStr((input.fileUrl || '').trim(), 2048),
    teacherName: clampStr((input.teacherName || '').trim(), 200),
    orderIndex: Math.min(Math.max(Math.round(Number(input.orderIndex ?? 0)), 0), 10000),
    published: input.published !== false,
    source: input.source ?? 'manual',
    updatedAt: serverTimestamp(),
  };

  try {
    if (existing.exists()) {
      await updateDoc(ref, mutableFields);
    } else {
      await setDoc(ref, {
        id: subDocId,
        batchId: safeBatchId,
        subjectId: safeSubId,
        ...mutableFields,
        createdAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${PW_SUBJECTS_COLLECTION}/${subDocId}`);
  }
  return { id: subDocId, subjectId: safeSubId };
}

export async function reorderPwSubjects(subjects: PwSubject[]): Promise<void> {
  if (subjects.length === 0) return;
  try {
    for (let i = 0; i < subjects.length; i += 400) {
      const chunk = subjects.slice(i, i + 400);
      const batch = writeBatch(db);
      chunk.forEach((sub, offset) => {
        const orderIndex = i + offset;
        batch.update(doc(db, PW_SUBJECTS_COLLECTION, sanitizeId(sub.id, 'subdoc')), {
          orderIndex,
          source: 'manual',
          updatedAt: serverTimestamp(),
        });
      });
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, PW_SUBJECTS_COLLECTION);
  }
}

export async function deletePwSubjectCascade(batchId: string, subjectId: string, subjectDocId: string): Promise<void> {
  const safeBatchId = sanitizeId(batchId, 'batch');
  const safeSubId = sanitizeId(subjectId, 'sub');
  const safeSubDocId = sanitizeId(subjectDocId, 'subdoc');
  try {
    const [chapsSnap, contentsSnap] = await Promise.all([
      getDocs(
        query(
          collection(db, PW_CHAPTERS_COLLECTION),
          where('batchId', '==', safeBatchId),
          where('subjectId', '==', safeSubId)
        )
      ),
      getDocs(
        query(
          collection(db, PW_CONTENTS_COLLECTION),
          where('batchId', '==', safeBatchId),
          where('subjectId', '==', safeSubId)
        )
      ),
    ]);

    const refs = [
      doc(db, PW_SUBJECTS_COLLECTION, safeSubDocId),
      ...chapsSnap.docs.map((d) => d.ref),
      ...contentsSnap.docs.map((d) => d.ref),
    ];

    for (let i = 0; i < refs.length; i += 400) {
      const chunk = refs.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const r of chunk) batch.delete(r);
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${PW_SUBJECTS_COLLECTION}/${safeSubDocId}`);
  }
}

export async function savePwChapterRecord(input: {
  batchId: string;
  subjectId: string;
  chapterId?: string;
  chapterDocId?: string;
  name: string;
  orderIndex?: number;
  published?: boolean;
  source?: 'api' | 'manual';
}): Promise<{ id: string; chapterId: string }> {
  const safeBatchId = sanitizeId(input.batchId, 'batch');
  const safeSubId = sanitizeId(input.subjectId, 'sub');
  const safeChId = sanitizeId(
    input.chapterId ||
      `ch-${input.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 26)}-${Date.now().toString(36)}`,
    'ch'
  ).slice(0, 48);
  const chapterDocId = sanitizeId(
    input.chapterDocId || `${safeBatchId}__${safeSubId}__${safeChId}`,
    'chdoc'
  );
  const ref = doc(db, PW_CHAPTERS_COLLECTION, chapterDocId);
  const existing = await getDocFromServer(ref);
  const mutableFields = {
    name: clampStr(input.name.trim() || 'Chapter', 200),
    orderIndex: Math.min(Math.max(Math.round(Number(input.orderIndex ?? 0)), 0), 10000),
    published: input.published !== false,
    source: input.source ?? 'manual',
    updatedAt: serverTimestamp(),
  };

  try {
    if (existing.exists()) {
      await updateDoc(ref, mutableFields);
    } else {
      await setDoc(ref, {
        id: chapterDocId,
        batchId: safeBatchId,
        subjectId: safeSubId,
        chapterId: safeChId,
        ...mutableFields,
        createdAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${PW_CHAPTERS_COLLECTION}/${chapterDocId}`);
  }
  return { id: chapterDocId, chapterId: safeChId };
}

export async function reorderPwChapters(chapters: PwChapter[]): Promise<void> {
  if (chapters.length === 0) return;
  try {
    for (let i = 0; i < chapters.length; i += 400) {
      const chunk = chapters.slice(i, i + 400);
      const batch = writeBatch(db);
      chunk.forEach((ch, offset) => {
        const orderIndex = i + offset;
        batch.update(doc(db, PW_CHAPTERS_COLLECTION, sanitizeId(ch.id, 'chdoc')), {
          orderIndex,
          source: 'manual',
          updatedAt: serverTimestamp(),
        });
      });
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, PW_CHAPTERS_COLLECTION);
  }
}

export async function deletePwChapterCascade(
  batchId: string,
  subjectId: string,
  chapterId: string,
  chapterDocId: string
): Promise<void> {
  const safeBatchId = sanitizeId(batchId, 'batch');
  const safeSubId = sanitizeId(subjectId, 'sub');
  const safeChDocId = sanitizeId(chapterDocId, 'chdoc');
  try {
    const contentsSnap = await getDocs(
      query(
        collection(db, PW_CONTENTS_COLLECTION),
        where('batchId', '==', safeBatchId),
        where('subjectId', '==', safeSubId),
        where('chapterId', '==', chapterId)
      )
    );
    const refs = [doc(db, PW_CHAPTERS_COLLECTION, safeChDocId), ...contentsSnap.docs.map((d) => d.ref)];
    for (let i = 0; i < refs.length; i += 400) {
      const chunk = refs.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const r of chunk) batch.delete(r);
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${PW_CHAPTERS_COLLECTION}/${safeChDocId}`);
  }
}

export async function savePwContentRecord(input: {
  id?: string;
  batchId: string;
  subjectId: string;
  chapterId: string;
  chapterName: string;
  contentType: PwContentType;
  title: string;
  url: string;
  thumbnailUrl?: string;
  durationText?: string;
  lectureNumber?: number;
  lectureOrder?: number;
  description?: string;
  notesUrl?: string;
  notesTitle?: string;
  published?: boolean;
  locked?: boolean;
  childId?: string;
  vid?: string;
}): Promise<string> {
  const safeBatchId = sanitizeId(input.batchId, 'batch');
  const safeSubId = sanitizeId(input.subjectId, 'sub');
  const safeChId = sanitizeId(input.chapterId || 'general', 'ch').slice(0, 48);
  const contentId = sanitizeId(
    input.id || `manual_${safeBatchId}_${safeSubId}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
    'manual'
  );
  const ref = doc(db, PW_CONTENTS_COLLECTION, contentId);
  const existing = await getDocFromServer(ref);
  const cleanUrl = clampStr((input.url || '').trim(), 4096);
  const cleanNotesUrl = clampStr((input.notesUrl || '').trim(), 4096);

  const mutableFields = {
    childId: clampStr(input.childId ?? (existing.exists() ? String(existing.data()?.childId || '') : ''), 128),
    vid: clampStr(input.vid ?? (existing.exists() ? String(existing.data()?.vid || '') : ''), 128),
    contentType: input.contentType,
    title: clampStr(input.title.trim() || 'Study Material', 240),
    url: cleanUrl,
    directUrl: existing.exists() ? clampStr(existing.data()?.directUrl || '', 4096) : '',
    streamUrl: input.contentType === 'video' ? cleanUrl : '',
    signedUrl: existing.exists() ? clampStr(existing.data()?.signedUrl || '', 4096) : '',
    clearKeysJson: existing.exists() ? clampStr(existing.data()?.clearKeysJson || '', 2048) : '',
    drmToken: existing.exists() ? clampStr(existing.data()?.drmToken || '', 2048) : '',
    signatureExpireAt: existing.exists() ? Number(existing.data()?.signatureExpireAt ?? 0) : 0,
    chapterId: safeChId,
    chapterName: clampStr((input.chapterName || '').trim() || 'Core Lectures', 200),
    thumbnailUrl: clampStr((input.thumbnailUrl || '').trim(), 350000),
    durationText: clampStr((input.durationText || '').trim(), 40),
    lectureOrder: Math.min(Math.max(Math.round(Number(input.lectureOrder ?? 0)), 0), 10000),
    lectureNumber: Math.min(Math.max(Math.round(Number(input.lectureNumber ?? 1)), 0), 10000),
    description: clampStr((input.description || '').trim(), 2000),
    notesUrl: cleanNotesUrl,
    notesTitle: clampStr((input.notesTitle || '').trim(), 240),
    published: input.published !== false,
    locked: Boolean(input.locked),
    source: 'manual' as const,
    updatedAt: serverTimestamp(),
  };

  try {
    if (existing.exists()) {
      await updateDoc(ref, mutableFields);
    } else {
      await setDoc(ref, {
        id: contentId,
        batchId: safeBatchId,
        subjectId: safeSubId,
        ...mutableFields,
        createdAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${PW_CONTENTS_COLLECTION}/${contentId}`);
  }
  return contentId;
}

export async function reorderPwContents(items: PwContent[]): Promise<void> {
  if (items.length === 0) return;
  try {
    for (let i = 0; i < items.length; i += 400) {
      const chunk = items.slice(i, i + 400);
      const batch = writeBatch(db);
      chunk.forEach((item, offset) => {
        const lectureOrder = i + offset;
        batch.update(doc(db, PW_CONTENTS_COLLECTION, sanitizeId(item.id, 'content')), {
          lectureOrder,
          source: 'manual',
          updatedAt: serverTimestamp(),
        });
      });
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, PW_CONTENTS_COLLECTION);
  }
}

// --- Admin-Controlled Student Verification Persistence ---

async function computeVerifierLookupIdClient(studentName: string, batchId: string): Promise<string> {
  const normalized = `${studentName.trim().toLowerCase()}::${batchId.trim()}`;
  const encoded = new TextEncoder().encode(normalized);
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function subscribePublicVerificationConfig(
  onUpdate: (data: {
    settings: VerificationSettings;
    batchRules: VerificationBatchRule[];
    scopeRules: VerificationScopeRule[];
  }) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  let latestSettings: VerificationSettings = DEFAULT_VERIFICATION_SETTINGS;
  let latestRules: VerificationBatchRule[] = [];
  let latestScopeRules: VerificationScopeRule[] = [];

  const emit = () => {
    onUpdate({
      settings: latestSettings,
      batchRules: latestRules,
      scopeRules: latestScopeRules,
    });
  };

  const unsubSettings = onSnapshot(
    doc(db, VERIFY_SETTINGS_COLLECTION, SETTINGS_DOC_ID),
    (snap) => {
      if (snap.exists()) {
        const d = snap.data();
        latestSettings = {
          globalEnabled: Boolean(d.globalEnabled),
          defaultBatchEnabled:
            typeof d.defaultBatchEnabled === 'boolean' ? d.defaultBatchEnabled : false,
          durationMinutes: Math.min(Math.max(Number(d.durationMinutes ?? 60) || 60, 1), 525600),
        };
      } else {
        latestSettings = DEFAULT_VERIFICATION_SETTINGS;
      }
      emit();
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, `${VERIFY_SETTINGS_COLLECTION}/${SETTINGS_DOC_ID}`);
      } catch (wrapped) {
        onError?.(wrapped as Error);
      }
    }
  );

  const unsubBatches = onSnapshot(
    collection(db, VERIFY_BATCHES_COLLECTION),
    (snap) => {
      latestRules = snap.docs.map((d) => {
        const data = d.data();
        return {
          batchId: String(data.batchId || d.id),
          enabled: Boolean(data.enabled),
          updatedAtMs: typeof data.updatedAt?.toMillis === 'function' ? data.updatedAt.toMillis() : 0,
        };
      });
      emit();
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, VERIFY_BATCHES_COLLECTION);
      } catch (wrapped) {
        onError?.(wrapped as Error);
      }
    }
  );

  const unsubScopes = onSnapshot(
    collection(db, VERIFY_SCOPES_COLLECTION),
    (snap) => {
      latestScopeRules = snap.docs
        .map((d) => {
          const data = d.data();
          const st = String(data.scopeType || 'batch');
          const scopeType: VerificationScopeType =
            st === 'subject' || st === 'content' ? st : 'batch';
          const pt = String(data.portal || 'any');
          const portal: VerificationPortalKind = pt === 'pw' || pt === 'nt' ? pt : 'any';
          const ck = String(data.contentKind || 'batch');
          const contentKind: VerificationContentKind =
            ck === 'subject' || ck === 'video' || ck === 'note' || ck === 'dpp' || ck === 'other'
              ? ck
              : 'batch';
          return {
            id: String(data.id || d.id),
            scopeType,
            portal,
            batchId: String(data.batchId || ''),
            subjectId: String(data.subjectId || ''),
            contentId: String(data.contentId || ''),
            contentKind,
            targetLabel: clampStr(data.targetLabel || d.id, 240),
            enabled: Boolean(data.enabled),
            updatedAtMs: typeof data.updatedAt?.toMillis === 'function' ? data.updatedAt.toMillis() : 0,
          };
        })
        .sort((a, b) => (b.updatedAtMs || 0) - (a.updatedAtMs || 0));
      emit();
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, VERIFY_SCOPES_COLLECTION);
      } catch (wrapped) {
        onError?.(wrapped as Error);
      }
    }
  );

  return () => {
    unsubSettings();
    unsubBatches();
    unsubScopes();
  };
}

/**
 * Strictly Admin-only listeners for credentials, saved students & logs.
 * Must only be attached when auth.currentUser is signed in.
 */
export function subscribeAdminVerificationData(
  onUpdate: (data: {
    credentials: VerificationCredential[];
    logs: VerificationLogRecord[];
    savedStudents: VerificationSavedStudent[];
  }) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  if (!auth.currentUser) {
    return () => {};
  }

  let latestCreds: VerificationCredential[] = [];
  let latestLogs: VerificationLogRecord[] = [];
  let latestStudents: VerificationSavedStudent[] = [];

  const emit = () => {
    onUpdate({
      credentials: latestCreds,
      logs: latestLogs,
      savedStudents: latestStudents,
    });
  };

  const unsubCreds = onSnapshot(
    collection(db, VERIFY_CREDS_COLLECTION),
    (snap) => {
      latestCreds = snap.docs
        .map((d) => {
          const data = d.data();
          return {
            id: String(data.id || d.id),
            authMode:
              data.authMode === 'name_and_password' || data.authMode === 'password_only'
                ? data.authMode
                : data.nameLower === '__any_name__'
                  ? 'password_only'
                  : 'name_and_password',
            verifierLookupId: data.verifierLookupId ? String(data.verifierLookupId) : undefined,
            studentName: clampStr(data.studentName, 120),
            nameLower: clampStr(data.nameLower, 120),
            passwordHash: String(data.passwordHash || ''),
            batchId: String(data.batchId || 'ALL'),
            batchName: clampStr(data.batchName || 'All Batches', 200),
            enabled: Boolean(data.enabled),
            createdAtMs: typeof data.createdAt?.toMillis === 'function' ? data.createdAt.toMillis() : 0,
            updatedAtMs: typeof data.updatedAt?.toMillis === 'function' ? data.updatedAt.toMillis() : 0,
          };
        })
        .sort((a, b) => (b.updatedAtMs || 0) - (a.updatedAtMs || 0));
      emit();
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, VERIFY_CREDS_COLLECTION);
      } catch (wrapped) {
        onError?.(wrapped as Error);
      }
    }
  );

  const unsubLogs = onSnapshot(
    collection(db, VERIFY_LOGS_COLLECTION),
    (snap) => {
      latestLogs = snap.docs
        .map((d) => {
          const data = d.data();
          const rawStatus = String(data.status || 'verified');
          const status: 'verified' | 'failed' | 'saved' =
            rawStatus === 'failed' || rawStatus === 'saved' ? rawStatus : 'verified';
          const rawScope = String(data.scopeType || '');
          const scopeType: VerificationScopeType | undefined =
            rawScope === 'batch' || rawScope === 'subject' || rawScope === 'content'
              ? rawScope
              : undefined;
          return {
            id: String(data.id || d.id),
            credId: String(data.credId || ''),
            enteredName: data.enteredName ? clampStr(data.enteredName, 120) : undefined,
            batchId: String(data.batchId || ''),
            scopeType,
            subjectId: data.subjectId ? String(data.subjectId) : undefined,
            contentId: data.contentId ? String(data.contentId) : undefined,
            targetLabel: data.targetLabel ? clampStr(data.targetLabel, 240) : undefined,
            status,
            savedByAdmin: Boolean(data.savedByAdmin),
            expiresAtMs: Number(data.expiresAtMs ?? 0),
            createdAtMs: typeof data.createdAt?.toMillis === 'function' ? data.createdAt.toMillis() : 0,
          };
        })
        .sort((a, b) => (b.createdAtMs || b.expiresAtMs) - (a.createdAtMs || a.expiresAtMs));
      emit();
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, VERIFY_LOGS_COLLECTION);
      } catch (wrapped) {
        onError?.(wrapped as Error);
      }
    }
  );

  const unsubStudents = onSnapshot(
    collection(db, VERIFY_STUDENTS_COLLECTION),
    (snap) => {
      latestStudents = snap.docs
        .map((d) => {
          const data = d.data();
          return {
            id: String(data.id || d.id),
            studentName: clampStr(data.studentName, 120),
            nameLower: clampStr(data.nameLower, 120),
            notes: clampStr(data.notes || '', 240),
            lastScopeLabel: clampStr(data.lastScopeLabel || '', 240),
            linkedCredId: String(data.linkedCredId || ''),
            createdAtMs: typeof data.createdAt?.toMillis === 'function' ? data.createdAt.toMillis() : 0,
            updatedAtMs: typeof data.updatedAt?.toMillis === 'function' ? data.updatedAt.toMillis() : 0,
          };
        })
        .sort((a, b) => (b.updatedAtMs || 0) - (a.updatedAtMs || 0));
      emit();
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, VERIFY_STUDENTS_COLLECTION);
      } catch (wrapped) {
        onError?.(wrapped as Error);
      }
    }
  );

  return () => {
    unsubCreds();
    unsubLogs();
    unsubStudents();
  };
}

export async function saveVerificationSettings(settings: VerificationSettings): Promise<void> {
  const payload = {
    globalEnabled: Boolean(settings.globalEnabled),
    defaultBatchEnabled: Boolean(settings.defaultBatchEnabled),
    durationMinutes: Math.min(Math.max(Math.round(Number(settings.durationMinutes) || 60), 1), 525600),
    updatedAt: serverTimestamp(),
  };

  try {
    const ref = doc(db, VERIFY_SETTINGS_COLLECTION, SETTINGS_DOC_ID);
    await setDoc(ref, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${VERIFY_SETTINGS_COLLECTION}/${SETTINGS_DOC_ID}`);
  }
}

export async function setBatchVerificationRule(batchId: string, enabled: boolean): Promise<void> {
  const safeBatchId = sanitizeId(batchId, 'batch');
  const ref = doc(db, VERIFY_BATCHES_COLLECTION, safeBatchId);
  try {
    await setDoc(ref, {
      batchId: safeBatchId,
      enabled: Boolean(enabled),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${VERIFY_BATCHES_COLLECTION}/${safeBatchId}`);
  }
}

export async function setScopeVerificationRule(params: {
  scopeType: VerificationScopeType;
  portal: VerificationPortalKind;
  batchId: string;
  subjectId?: string;
  contentId?: string;
  contentKind: VerificationContentKind;
  targetLabel: string;
  enabled: boolean;
}): Promise<string> {
  const safeBatchId = sanitizeId(params.batchId, 'batch');
  const safeSubId = params.subjectId ? sanitizeId(params.subjectId, 'sub') : '';
  const safeCntId = params.contentId ? sanitizeId(params.contentId, 'cnt') : '';
  const scopeDocId = buildScopeDocId(
    params.scopeType,
    safeBatchId,
    params.scopeType === 'subject' ? safeSubId : safeCntId
  );

  const ref = doc(db, VERIFY_SCOPES_COLLECTION, scopeDocId);
  try {
    await setDoc(ref, {
      id: scopeDocId,
      scopeType: params.scopeType,
      portal: params.portal,
      batchId: safeBatchId,
      subjectId: safeSubId,
      contentId: safeCntId,
      contentKind: params.contentKind,
      targetLabel: clampStr(params.targetLabel.trim() || scopeDocId, 240),
      enabled: Boolean(params.enabled),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${VERIFY_SCOPES_COLLECTION}/${scopeDocId}`);
  }
  return scopeDocId;
}

export async function deleteScopeVerificationRule(scopeDocId: string): Promise<void> {
  const safeId = sanitizeId(scopeDocId, 'scope');
  try {
    await deleteDoc(doc(db, VERIFY_SCOPES_COLLECTION, safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${VERIFY_SCOPES_COLLECTION}/${safeId}`);
  }
}

export async function saveVerificationCredential(params: {
  id?: string;
  authMode?: VerificationAuthMode;
  studentName?: string;
  password?: string;
  batchId: string;
  batchName: string;
  enabled: boolean;
  adminPin: string;
  prevCred?: VerificationCredential;
}): Promise<void> {
  const effectiveMode: VerificationAuthMode =
    params.authMode || params.prevCred?.authMode || 'password_only';
  const rawName = (params.studentName ?? '').trim();
  if (effectiveMode === 'name_and_password' && !rawName) {
    throw new Error('Student Name is required for Name + Password mode.');
  }
  const cleanBatchId = params.batchId.trim() === 'ALL' ? 'ALL' : sanitizeId(params.batchId, 'batch');
  const cleanBatchName = clampStr(
    params.batchName.trim() || (cleanBatchId === 'ALL' ? 'All Scopes' : cleanBatchId),
    200
  );
  const cleanName = clampStr(
    rawName || (effectiveMode === 'password_only' ? `Pass Key (${cleanBatchName})` : ''),
    120
  );
  const credId = sanitizeId(
    params.id || `cred-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    'cred'
  );

  let passwordHash = params.prevCred?.passwordHash || '';
  let nameLower = effectiveMode === 'password_only' ? '__any_name__' : cleanName.toLowerCase();
  let lookupId =
    params.prevCred?.verifierLookupId ||
    (effectiveMode === 'name_and_password'
      ? await computeVerifierLookupIdClient(cleanName, cleanBatchId)
      : '');

  if (params.password && params.password.length > 0) {
    const res = await fetch('/api/admin/verification/hash', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-admin-pin': params.adminPin || '976050',
      },
      body: JSON.stringify({
        authMode: effectiveMode,
        studentName: cleanName,
        password: params.password,
        batchId: cleanBatchId,
      }),
    });
    const json = (await res.json()) as {
      success?: boolean;
      error?: string;
      passwordHash?: string;
      nameLower?: string;
      lookupId?: string;
    };
    if (!res.ok || !json.success || !json.passwordHash || !json.lookupId) {
      throw new Error(json.error || 'Failed to hash password securely on server.');
    }
    passwordHash = json.passwordHash;
    nameLower = json.nameLower || nameLower;
    lookupId = json.lookupId;
  } else if (!passwordHash) {
    throw new Error('Password is required when generating a pass.');
  } else if (effectiveMode === 'password_only') {
    const prevMode = params.prevCred?.authMode || 'name_and_password';
    if (!lookupId || prevMode !== 'password_only' || params.prevCred?.batchId !== cleanBatchId) {
      throw new Error('Enter password once when changing scope or switching to Password-Only mode.');
    }
  } else {
    lookupId = await computeVerifierLookupIdClient(cleanName, cleanBatchId);
  }

  const batch = writeBatch(db);

  // If editing an existing credential whose lookup key changed, remove old verifier index
  if (params.prevCred) {
    const oldLookupId =
      params.prevCred.verifierLookupId ||
      (params.prevCred.authMode !== 'password_only'
        ? await computeVerifierLookupIdClient(params.prevCred.studentName, params.prevCred.batchId)
        : '');
    if (oldLookupId && oldLookupId !== lookupId) {
      batch.delete(doc(db, VERIFY_VERIFIER_COLLECTION, oldLookupId));
    }

    batch.update(doc(db, VERIFY_CREDS_COLLECTION, credId), {
      authMode: effectiveMode,
      verifierLookupId: lookupId,
      studentName: cleanName,
      nameLower,
      passwordHash,
      batchId: cleanBatchId,
      batchName: cleanBatchName,
      enabled: Boolean(params.enabled),
      updatedAt: serverTimestamp(),
    });
  } else {
    batch.set(doc(db, VERIFY_CREDS_COLLECTION, credId), {
      id: credId,
      authMode: effectiveMode,
      verifierLookupId: lookupId,
      studentName: cleanName,
      nameLower,
      passwordHash,
      batchId: cleanBatchId,
      batchName: cleanBatchName,
      enabled: Boolean(params.enabled),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  batch.set(doc(db, VERIFY_VERIFIER_COLLECTION, lookupId), {
    id: lookupId,
    credId,
    batchId: cleanBatchId,
    passwordHash,
    enabled: Boolean(params.enabled),
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, VERIFY_CREDS_COLLECTION);
  }
}

export async function deleteVerificationCredential(cred: VerificationCredential): Promise<void> {
  const safeCredId = sanitizeId(cred.id, 'cred');
  const lookupId =
    cred.verifierLookupId ||
    (cred.authMode !== 'password_only'
      ? await computeVerifierLookupIdClient(cred.studentName, cred.batchId)
      : '');
  const batch = writeBatch(db);
  batch.delete(doc(db, VERIFY_CREDS_COLLECTION, safeCredId));
  if (lookupId) {
    batch.delete(doc(db, VERIFY_VERIFIER_COLLECTION, lookupId));
  }
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${VERIFY_CREDS_COLLECTION}/${safeCredId}`);
  }
}

export async function recordVerificationAttempt(params: {
  credId?: string;
  enteredName: string;
  batchId: string;
  scopeType?: VerificationScopeType;
  subjectId?: string;
  contentId?: string;
  targetLabel?: string;
  status: 'verified' | 'failed';
  expiresAtMs: number;
}): Promise<void> {
  const logId = sanitizeId(
    `vlog-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    'vlog'
  );
  const rawEntered = params.enteredName.trim();
  const cleanName = clampStr(rawEntered || 'Unknown', 120);
  const payload: Record<string, unknown> = {
    id: logId,
    credId: sanitizeId(params.credId || 'unmatched', 'cred'),
    enteredName: cleanName,
    batchId: params.batchId === 'ALL' ? 'ALL' : sanitizeId(params.batchId, 'batch'),
    status: params.status,
    savedByAdmin: false,
    expiresAtMs: Math.max(0, Number(params.expiresAtMs) || 0),
    createdAt: serverTimestamp(),
  };
  if (params.scopeType) payload.scopeType = params.scopeType;
  if (params.subjectId) payload.subjectId = sanitizeId(params.subjectId, 'sub');
  if (params.contentId) payload.contentId = sanitizeId(params.contentId, 'cnt');
  if (params.targetLabel) payload.targetLabel = clampStr(params.targetLabel.trim(), 240);

  try {
    await setDoc(doc(db, VERIFY_LOGS_COLLECTION, logId), payload);
  } catch {
    // Non-blocking audit log write
  }

  // Automatically save entered Student Name in Admin's Student Names Directory across devices
  if (rawEntered && rawEntered.toLowerCase() !== 'unknown') {
    const cleanStuName = clampStr(rawEntered, 120);
    const stuId = sanitizeId(
      `stu-${cleanStuName.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 32)}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      'stu'
    );
    try {
      await setDoc(doc(db, VERIFY_STUDENTS_COLLECTION, stuId), {
        id: stuId,
        studentName: cleanStuName,
        nameLower: cleanStuName.toLowerCase(),
        notes: params.status === 'verified' ? 'Auto-saved (Verified)' : 'Auto-saved (Attempt)',
        lastScopeLabel: clampStr(params.targetLabel?.trim() || params.batchId, 240),
        linkedCredId:
          params.credId && params.credId !== 'unmatched' ? sanitizeId(params.credId, 'cred') : '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch {
      // Non-blocking directory write
    }
  }
}

export async function recordVerificationLog(
  grant: StudentVerificationGrant,
  extra?: {
    scopeType?: VerificationScopeType;
    subjectId?: string;
    contentId?: string;
    targetLabel?: string;
  }
): Promise<void> {
  await recordVerificationAttempt({
    credId: grant.credId,
    enteredName: grant.studentName,
    batchId: grant.batchId,
    scopeType: extra?.scopeType,
    subjectId: extra?.subjectId,
    contentId: extra?.contentId,
    targetLabel: extra?.targetLabel,
    status: 'verified',
    expiresAtMs: grant.expiresAtMs,
  });
}

export async function updateVerificationLogEntry(
  logId: string,
  patch: {
    status?: 'verified' | 'failed' | 'saved';
    savedByAdmin?: boolean;
    expiresAtMs?: number;
  }
): Promise<void> {
  const safeId = sanitizeId(logId, 'vlog');
  try {
    await setDoc(doc(db, VERIFY_LOGS_COLLECTION, safeId), patch, { merge: true });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${VERIFY_LOGS_COLLECTION}/${safeId}`);
  }
}

export async function deleteVerificationLogEntry(logId: string): Promise<void> {
  const safeId = sanitizeId(logId, 'vlog');
  try {
    await deleteDoc(doc(db, VERIFY_LOGS_COLLECTION, safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${VERIFY_LOGS_COLLECTION}/${safeId}`);
  }
}

export async function saveStudentDirectoryEntry(params: {
  id?: string;
  studentName: string;
  notes?: string;
  lastScopeLabel?: string;
  linkedCredId?: string;
}): Promise<string> {
  const cleanName = clampStr(params.studentName.trim(), 120);
  if (!cleanName) {
    throw new Error('Student Name is required.');
  }
  const nameLower = cleanName.toLowerCase();
  const studentId = sanitizeId(
    params.id || `stu-${nameLower.replace(/[^a-z0-9]+/g, '-').slice(0, 40)}-${Date.now().toString(36)}`,
    'stu'
  );
  const payload = {
    id: studentId,
    studentName: cleanName,
    nameLower,
    notes: clampStr(params.notes ?? '', 240),
    lastScopeLabel: clampStr(params.lastScopeLabel ?? '', 240),
    linkedCredId: params.linkedCredId ? sanitizeId(params.linkedCredId, 'cred') : '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, VERIFY_STUDENTS_COLLECTION, studentId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${VERIFY_STUDENTS_COLLECTION}/${studentId}`);
  }
  return studentId;
}

export async function deleteStudentDirectoryEntry(studentId: string): Promise<void> {
  const safeId = sanitizeId(studentId, 'stu');
  try {
    await deleteDoc(doc(db, VERIFY_STUDENTS_COLLECTION, safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${VERIFY_STUDENTS_COLLECTION}/${safeId}`);
  }
}

export function buildNtLiveVideoDocId(courseId: string, entityId: string): string {
  return sanitizeId(`nt_${courseId}__${entityId}`, 'ntlive');
}

export function subscribeNtLiveVideos(
  onUpdate: (videos: NtLiveVideo[]) => void
): Unsubscribe {
  return onSnapshot(
    collection(db, NT_LIVE_VIDEOS_COLLECTION),
    (snap) => {
      const items: NtLiveVideo[] = snap.docs
        .map((docSnap) => {
          const d = docSnap.data();
          const updatedAtMs =
            typeof d.updatedAt?.toMillis === 'function' ? d.updatedAt.toMillis() : 0;
          return {
            id: String(d.id || docSnap.id),
            courseId: String(d.courseId || ''),
            entityId: String(d.entityId || ''),
            title: String(d.title || 'Live Lecture'),
            thumbnail: String(d.thumbnail || ''),
            durationSec: Number(d.durationSec || 0) || 0,
            subjectName: String(d.subjectName || ''),
            createdAtMs: Number(d.createdAtMs || 0) || 0,
            enabled: d.enabled !== false,
            updatedAtMs,
          };
        })
        .sort((a, b) => (b.updatedAtMs || 0) - (a.updatedAtMs || 0));
      onUpdate(items);
    },
    () => {
      // ignore transient snapshot error
    }
  );
}

export async function setNtLiveVideoSelected(params: {
  courseId: string;
  entityId: string;
  title: string;
  thumbnail?: string;
  durationSec?: number;
  subjectName?: string;
  createdAtMs?: number;
  enabled: boolean;
}): Promise<void> {
  const safeCourseId = sanitizeId(params.courseId, 'course');
  const safeEntityId = sanitizeId(params.entityId, 'vid');
  const docId = buildNtLiveVideoDocId(safeCourseId, safeEntityId);

  if (!params.enabled) {
    try {
      await deleteDoc(doc(db, NT_LIVE_VIDEOS_COLLECTION, docId));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `${NT_LIVE_VIDEOS_COLLECTION}/${docId}`);
    }
    return;
  }

  const rawTs = Number(params.createdAtMs || 0);
  const normalizedMs = rawTs > 0 && rawTs < 1e12 ? rawTs * 1000 : rawTs;

  const payload = {
    id: docId,
    courseId: safeCourseId,
    entityId: safeEntityId,
    title: clampStr(params.title.trim() || 'Live Lecture', 240),
    thumbnail: clampStr(params.thumbnail ?? '', 350000),
    durationSec: Math.max(0, Number(params.durationSec || 0) || 0),
    subjectName: clampStr(params.subjectName ?? '', 120),
    createdAtMs: Math.max(0, Number.isFinite(normalizedMs) ? normalizedMs : 0),
    enabled: true,
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, NT_LIVE_VIDEOS_COLLECTION, docId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${NT_LIVE_VIDEOS_COLLECTION}/${docId}`);
  }
}

export async function deleteNtLiveVideo(docId: string): Promise<void> {
  const safeId = sanitizeId(docId, 'ntlive');
  try {
    await deleteDoc(doc(db, NT_LIVE_VIDEOS_COLLECTION, safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${NT_LIVE_VIDEOS_COLLECTION}/${safeId}`);
  }
}

export async function recordNextTopperEntry(
  studentName: string,
  portalTarget: 'internal' | 'external' = 'internal',
  batchInfo?: {
    batchId?: string;
    batchTitle?: string;
    appName?: string;
    eventType?: 'app_entry' | 'batch_click';
  }
): Promise<void> {
  const cleanName = clampStr(studentName.trim(), 120);
  if (!cleanName) return;

  const slug = cleanName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  const entryId = sanitizeId(
    `nte-${slug || 'student'}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    'nte'
  );

  const cleanAppName = batchInfo?.appName ? clampStr(String(batchInfo.appName).trim(), 100) : '';
  const cleanBatchId = batchInfo?.batchId ? clampStr(String(batchInfo.batchId).trim(), 64) : '';
  const cleanBatchTitle = batchInfo?.batchTitle ? clampStr(String(batchInfo.batchTitle).trim(), 200) : '';
  const eventType: 'app_entry' | 'batch_click' =
    batchInfo?.eventType === 'batch_click' || cleanBatchId || cleanBatchTitle
      ? 'batch_click'
      : 'app_entry';

  const payload: Record<string, unknown> = {
    id: entryId,
    studentName: cleanName,
    nameLower: cleanName.toLowerCase(),
    portalTarget: portalTarget === 'external' ? 'external' : 'internal',
    eventType,
    createdAt: serverTimestamp(),
  };
  if (cleanAppName) payload.appName = cleanAppName;
  if (cleanBatchId) payload.batchId = cleanBatchId;
  if (cleanBatchTitle) payload.batchTitle = cleanBatchTitle;

  try {
    await setDoc(doc(db, NT_ENTRIES_COLLECTION, entryId), payload);
  } catch {
    // Non-blocking so transient network issues never lock the student out
  }
}

export async function recordStudentActivity(params: {
  studentName: string;
  appName: string;
  portalTarget?: 'internal' | 'external';
  eventType?: 'app_entry' | 'batch_click';
  batchId?: string;
  batchTitle?: string;
}): Promise<void> {
  return recordNextTopperEntry(params.studentName, params.portalTarget || 'internal', {
    appName: params.appName,
    eventType: params.eventType,
    batchId: params.batchId,
    batchTitle: params.batchTitle,
  });
}

export function subscribeNtEntries(
  onUpdate: (entries: NtEntry[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const q = query(
    collection(db, NT_ENTRIES_COLLECTION),
    orderBy('createdAt', 'desc'),
    limit(250)
  );
  return onSnapshot(
    q,
    (snap) => {
      const entries: NtEntry[] = snap.docs.map((docSnap) => {
        const d = docSnap.data();
        const createdAtMs =
          typeof d.createdAt?.toMillis === 'function' ? d.createdAt.toMillis() : 0;
        const eventType =
          d.eventType === 'batch_click' || d.eventType === 'app_entry'
            ? d.eventType
            : d.batchId || d.batchTitle
              ? 'batch_click'
              : 'app_entry';
        return {
          id: String(d.id || docSnap.id),
          studentName: String(d.studentName || 'Student'),
          nameLower: String(d.nameLower || ''),
          portalTarget: d.portalTarget === 'external' ? 'external' : 'internal',
          appName: d.appName ? String(d.appName) : undefined,
          eventType,
          batchId: d.batchId ? String(d.batchId) : undefined,
          batchTitle: d.batchTitle ? String(d.batchTitle) : undefined,
          createdAtMs,
        };
      });
      onUpdate(entries);
    },
    (error) => {
      onError?.(error instanceof Error ? error : new Error('Failed to load student entries'));
    }
  );
}

export async function deleteNtEntry(entryId: string): Promise<void> {
  const safeId = sanitizeId(entryId, 'nte');
  try {
    await deleteDoc(doc(db, NT_ENTRIES_COLLECTION, safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${NT_ENTRIES_COLLECTION}/${safeId}`);
  }
}

export async function deleteAllNtEntries(): Promise<number> {
  let deletedCount = 0;
  try {
    while (true) {
      const q = query(collection(db, NT_ENTRIES_COLLECTION), limit(450));
      const snap = await getDocs(q);
      if (snap.empty) break;
      const batch = writeBatch(db);
      for (const d of snap.docs) {
        batch.delete(d.ref);
      }
      await batch.commit();
      deletedCount += snap.size;
      if (snap.size < 450) break;
    }
    return deletedCount;
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, NT_ENTRIES_COLLECTION);
  }
}

export function subscribeShadowChatMessages(
  onUpdate: (messages: ShadowChatMessage[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const q = query(
    collection(db, SHADOW_CHAT_COLLECTION),
    orderBy('createdAt', 'desc'),
    limit(250)
  );
  return onSnapshot(
    q,
    (snap) => {
      const messages: ShadowChatMessage[] = snap.docs
        .map((docSnap) => {
          const d = docSnap.data();
          const createdAtMs =
            typeof d.createdAt?.toMillis === 'function' ? d.createdAt.toMillis() : Date.now();
          return {
            id: String(d.id || docSnap.id),
            senderName: String(d.senderName || 'Student'),
            senderRole: (d.senderRole === 'owner' ? 'owner' : 'user') as 'user' | 'owner',
            text: String(d.text || ''),
            imageUrl: d.imageUrl ? String(d.imageUrl) : undefined,
            createdAtMs,
          };
        })
        .reverse();
      onUpdate(messages);
    },
    (error) => {
      onError?.(error instanceof Error ? error : new Error('Failed to load chat messages'));
    }
  );
}

export async function sendShadowChatMessage(params: {
  senderName: string;
  senderRole: 'user' | 'owner';
  text: string;
  imageUrl?: string;
}): Promise<void> {
  const cleanRole: 'user' | 'owner' = params.senderRole === 'owner' ? 'owner' : 'user';
  const cleanName = clampStr(
    (cleanRole === 'owner' ? params.senderName.trim() || 'OWNER' : params.senderName.trim()) ||
      'Student',
    80
  );
  const cleanText = clampStr(String(params.text || '').trim(), 2000);
  const cleanImageUrl = params.imageUrl ? clampStr(String(params.imageUrl).trim(), 350000) : '';
  if (!cleanText && !cleanImageUrl) return;

  const msgId = sanitizeId(
    `msg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    'msg'
  );

  const payload: Record<string, unknown> = {
    id: msgId,
    senderName: cleanName,
    senderRole: cleanRole,
    text: cleanText,
    createdAt: serverTimestamp(),
  };
  if (cleanImageUrl) {
    payload.imageUrl = cleanImageUrl;
  }

  try {
    await setDoc(doc(db, SHADOW_CHAT_COLLECTION, msgId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `${SHADOW_CHAT_COLLECTION}/${msgId}`);
  }
}

export async function deleteShadowChatMessage(msgId: string): Promise<void> {
  const safeId = sanitizeId(msgId, 'msg');
  try {
    await deleteDoc(doc(db, SHADOW_CHAT_COLLECTION, safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${SHADOW_CHAT_COLLECTION}/${safeId}`);
  }
}

export async function deleteAllShadowChatMessages(): Promise<number> {
  let deletedCount = 0;
  try {
    while (true) {
      const q = query(collection(db, SHADOW_CHAT_COLLECTION), limit(450));
      const snap = await getDocs(q);
      if (snap.empty) break;
      const batch = writeBatch(db);
      for (const d of snap.docs) {
        batch.delete(d.ref);
      }
      await batch.commit();
      deletedCount += snap.size;
      if (snap.size < 450) break;
    }
    return deletedCount;
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, SHADOW_CHAT_COLLECTION);
  }
}

export function subscribeVideoComments(
  videoKey: string,
  onUpdate: (comments: VideoComment[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const safeKey = sanitizeId(videoKey, 'vid');
  const q = query(
    collection(db, VIDEO_COMMENTS_COLLECTION),
    where('videoKey', '==', safeKey),
    limit(250)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list: VideoComment[] = snap.docs
        .map((docSnap) => {
          const d = docSnap.data();
          const createdAtMs =
            typeof d.createdAt?.toMillis === 'function' ? d.createdAt.toMillis() : Date.now();
          return {
            id: String(d.id || docSnap.id),
            videoKey: String(d.videoKey || safeKey),
            videoTitle: d.videoTitle ? String(d.videoTitle) : undefined,
            authorName: String(d.authorName || 'Student'),
            authorRole: (d.authorRole === 'owner' ? 'owner' : 'student') as 'student' | 'owner',
            text: String(d.text || ''),
            createdAtMs,
          };
        })
        .sort((a, b) => b.createdAtMs - a.createdAtMs);
      onUpdate(list);
    },
    (error) => {
      onError?.(error instanceof Error ? error : new Error('Failed to load video comments'));
    }
  );
}

export async function postVideoComment(params: {
  videoKey: string;
  videoTitle?: string;
  authorName: string;
  authorRole: 'student' | 'owner';
  text: string;
}): Promise<void> {
  const safeKey = sanitizeId(params.videoKey, 'vid');
  const cleanRole: 'student' | 'owner' = params.authorRole === 'owner' ? 'owner' : 'student';
  const cleanName = clampStr(
    (cleanRole === 'owner' ? params.authorName.trim() || 'OWNER' : params.authorName.trim()) ||
      'Student',
    80
  );
  const cleanText = clampStr(String(params.text || '').trim(), 1000);
  if (!cleanText) return;

  const commentId = sanitizeId(
    `vc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    'vc'
  );

  const payload: Record<string, unknown> = {
    id: commentId,
    videoKey: safeKey,
    authorName: cleanName,
    authorRole: cleanRole,
    text: cleanText,
    createdAt: serverTimestamp(),
  };
  const cleanTitle = clampStr(String(params.videoTitle || '').trim(), 240);
  if (cleanTitle) {
    payload.videoTitle = cleanTitle;
  }

  try {
    await setDoc(doc(db, VIDEO_COMMENTS_COLLECTION, commentId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `${VIDEO_COMMENTS_COLLECTION}/${commentId}`);
  }
}

export async function deleteVideoComment(commentId: string): Promise<void> {
  const safeId = sanitizeId(commentId, 'vc');
  try {
    await deleteDoc(doc(db, VIDEO_COMMENTS_COLLECTION, safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${VIDEO_COMMENTS_COLLECTION}/${safeId}`);
  }
}

