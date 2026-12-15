import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Plus,
  Trash2,
  Upload,
  Link2,
  ArrowUp,
  ArrowDown,
  Save,
  X,
  RotateCcw,
  LayoutGrid,
  Sparkles,
  Bell,
  ExternalLink,
  Check,
  Cloud,
  CloudAlert,
  Loader2,
  History,
  LogIn,
  LogOut,
  ShieldCheck,
  Database,
  RefreshCw,
  BookOpen,
  Video,
  FileText,
  CheckCircle2,
  AlertTriangle,
  Lock,
  Unlock,
  Clock,
  Eye,
  EyeOff,
  Pencil,
  Users,
  Globe,
  Folder,
  Layers,
  Search,
  UserPlus,
  UserCheck,
  Server,
  KeyRound,
  Copy,
  Radio,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import {
  buildScopeDocId,
  classifyPwClass9Or10,
  DEFAULT_PORTAL_CONFIG,
  formatClockDuration,
  formatDurationLabel,
  isAbhay10th2027Batch,
  isBatchVerificationRequired,
  isBlockedCr7Password,
  isNextTopperAppCard,
  isPwAppCard,
  normalizeExternalUrl,
  type NtEntry,
  type NtLiveVideo,
  type PortalApp,
  type PortalConfig,
  type PortalNotification,
  type PwBatch,
  type PwChapter,
  type PwContent,
  type PwImportReport,
  type PwSubject,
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
} from '../types/portal';
import { AppThumbnail } from '../lib/defaultIcons';
import { readAndCompressImage } from '../lib/imageUpload';
import { auth, googleProvider } from '../lib/firebase';
import {
  buildNtLiveVideoDocId,
  createCloudBackup,
  deleteAllNtEntries,
  deleteCloudBackup,
  deleteNtEntry,
  deleteNtLiveVideo,
  deleteScopeVerificationRule,
  deleteStudentDirectoryEntry,
  deleteVerificationCredential,
  deleteVerificationLogEntry,
  importPwApiToFirestore,
  listCloudBackups,
  savePwBatchRecord,
  savePwSubjectRecord,
  saveStudentDirectoryEntry,
  saveVerificationCredential,
  saveVerificationSettings,
  setBatchVerificationRule,
  setNtLiveVideoSelected,
  setScopeVerificationRule,
  subscribeAdminVerificationData,
  subscribeNtEntries,
  updateVerificationLogEntry,
  type PortalBackupRecord,
  type PwServerImportResponse,
} from '../lib/portalStore';
import { PwAdminManager } from './PwAdminManager';

interface AdminPanelModalProps {
  open: boolean;
  config: PortalConfig;
  adminPin: string;
  pwBatches: PwBatch[];
  pwSubjects: PwSubject[];
  pwChapters: PwChapter[];
  pwContents: PwContent[];
  ntLiveVideos: NtLiveVideo[];
  verificationSettings: VerificationSettings;
  verificationBatchRules: VerificationBatchRule[];
  verificationScopeRules: VerificationScopeRule[];
  adminViewMode?: boolean;
  onToggleAdminView?: (nextActive: boolean, closePanel?: boolean) => void;
  onSave: (nextConfig: PortalConfig) => Promise<void>;
  onClose: () => void;
}

type AdminTab =
  | 'apps'
  | 'pw-api'
  | 'nt-live'
  | 'nt-entries'
  | 'verification'
  | 'branding'
  | 'notifications'
  | 'backups';
type SaveStatus = 'idle' | 'saving' | 'saved' | 'error' | 'auth-required';

const EASE_SMOOTH: [number, number, number, number] = [0.16, 1, 0.3, 1];

export const AdminPanelModal: React.FC<AdminPanelModalProps> = ({
  open,
  config,
  adminPin,
  pwBatches,
  pwSubjects,
  pwChapters,
  pwContents,
  ntLiveVideos,
  verificationSettings,
  verificationBatchRules,
  verificationScopeRules,
  adminViewMode = false,
  onToggleAdminView,
  onSave,
  onClose,
}) => {
  const [draft, setDraft] = useState<PortalConfig>(() => structuredClone(config));
  const [activeTab, setActiveTab] = useState<AdminTab>('apps');
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('idle');
  const [saveError, setSaveError] = useState('');
  const [lastSavedAt, setLastSavedAt] = useState<string>('');
  const [user, setUser] = useState<User | null>(() => auth.currentUser);
  const [authBusy, setAuthBusy] = useState(false);

  // Backups state
  const [backups, setBackups] = useState<PortalBackupRecord[]>([]);
  const [backupsLoading, setBackupsLoading] = useState(false);
  const [backupLabel, setBackupLabel] = useState('');

  // PW API (v2 samfygros.com + Class 9th/10th Batch importer & updater) state
  const [pwBatchId, setPwBatchId] = useState('6b0164724ccb8d05f6644d1d');
  const [pwSubjectId, setPwSubjectId] = useState('6b020937775ff7934ada5124');
  const [pwChildId, setPwChildId] = useState('6b0ec7a568fe30ed765e28a2');
  const [pwChapterName, setPwChapterName] = useState('Core Lectures');
  const [pwV2BaseUrl, setPwV2BaseUrl] = useState('https://s4-cdn.samfygros.com/radha/v2');
  const [pwV2Saving, setPwV2Saving] = useState(false);
  const [pwV2Msg, setPwV2Msg] = useState('');
  const [pwV2WafBlocked, setPwV2WafBlocked] = useState(false);
  const [pwUpstreamToken, setPwUpstreamToken] = useState('');
  const [pwServerTokenConfigured, setPwServerTokenConfigured] = useState(false);
  const [pwServerTokenSaving, setPwServerTokenSaving] = useState(false);
  const [pwServerTokenMsg, setPwServerTokenMsg] = useState('');
  const [pwImporting, setPwImporting] = useState(false);
  const [pwUpdatingItemId, setPwUpdatingItemId] = useState<string | null>(null);
  const [pwImportError, setPwImportError] = useState('');
  const [pwReport, setPwReport] = useState<PwImportReport | null>(null);
  const [pwCatalogList, setPwCatalogList] = useState<
    Array<{
      id: string;
      name: string;
      byName: string;
      previewImage: string;
      language: string;
      className: string;
      targetClass?: string | null;
    }>
  >([]);
  const [pwCatalogTotal, setPwCatalogTotal] = useState(0);
  const [pwCatalogClass9Total, setPwCatalogClass9Total] = useState(0);
  const [pwCatalogClass10Total, setPwCatalogClass10Total] = useState(0);
  const [pwCatalogClassFilter, setPwCatalogClassFilter] = useState<'' | '10' | '9'>('');
  const [pwCatalogSearch, setPwCatalogSearch] = useState('');
  const [pwCatalogLoading, setPwCatalogLoading] = useState(false);
  const [pwCatalogRefreshing, setPwCatalogRefreshing] = useState(false);
  const [pwCatalogError, setPwCatalogError] = useState('');
  const [pwSelectedBatchSubjects, setPwSelectedBatchSubjects] = useState<
    Array<{ subjectId: string; name: string; slug: string; teacherName?: string }>
  >([]);
  const [pwBatchSubjectsLoading, setPwBatchSubjectsLoading] = useState(false);
  const [pwBulkUpdating, setPwBulkUpdating] = useState(false);
  const [pwBulkStatus, setPwBulkStatus] = useState('');
  const [studioBatchId, setStudioBatchId] = useState<string | null>(null);
  const pwStudioRef = useRef<HTMLDivElement | null>(null);
  const pwStopSyncRef = useRef(false);

  // Verification Admin state
  const [verifyCredentials, setVerifyCredentials] = useState<VerificationCredential[]>([]);
  const [verifyLogs, setVerifyLogs] = useState<VerificationLogRecord[]>([]);
  const [savedStudents, setSavedStudents] = useState<VerificationSavedStudent[]>([]);
  const [ntEntries, setNtEntries] = useState<NtEntry[]>([]);
  const [ntEntriesSearch, setNtEntriesSearch] = useState('');
  const [ntEntriesConfirmAll, setNtEntriesConfirmAll] = useState(false);
  const [ntEntriesDeletingAll, setNtEntriesDeletingAll] = useState(false);
  const [ntEntriesNotice, setNtEntriesNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [verifySaving, setVerifySaving] = useState(false);
  const [verifyFeedback, setVerifyFeedback] = useState('');
  const [verifyErrorMsg, setVerifyErrorMsg] = useState('');
  const [customDurationVal, setCustomDurationVal] = useState('45');
  const [customDurationUnit, setCustomDurationUnit] = useState<'minutes' | 'hours' | 'days'>('minutes');
  const [customRuleBatchId, setCustomRuleBatchId] = useState('');

  // Granular Batch/Subject/Video/Notes/DPP Scope Picker state
  const [scopePickerPortal, setScopePickerPortal] = useState<'pw' | 'nt' | 'manual'>('pw');
  const [pickerPwBatchId, setPickerPwBatchId] = useState('');
  const [pickerPwSubjectId, setPickerPwSubjectId] = useState('');
  const [ntPickerBatches, setNtPickerBatches] = useState<Array<{ id: string; title: string }>>([]);
  const [ntPickerLoading, setNtPickerLoading] = useState(false);
  const [ntPickerSearch, setNtPickerSearch] = useState('');
  const [pickerNtBatchId, setPickerNtBatchId] = useState('');
  const [pickerNtTabId, setPickerNtTabId] = useState<string>('');
  const [pickerNtFolderStack, setPickerNtFolderStack] = useState<Array<{ id: string; title: string }>>([]);
  const [pickerNtItems, setPickerNtItems] = useState<
    Array<{
      entityId: string;
      type: string;
      title: string;
      fileType?: number;
      contentType?: number;
    }>
  >([]);
  const [pickerNtContentLoading, setPickerNtContentLoading] = useState(false);

  // Class 10th Abhay Batch 2027 Live Section Admin View picker state
  const [ntLiveBatches, setNtLiveBatches] = useState<Array<{ id: string; title: string }>>([]);
  const [ntLiveBatchesLoading, setNtLiveBatchesLoading] = useState(false);
  const [ntLiveBatchSearch, setNtLiveBatchSearch] = useState('Abhay');
  const [ntLiveSelectedBatchId, setNtLiveSelectedBatchId] = useState('');
  const [ntLiveSelectedBatchTitle, setNtLiveSelectedBatchTitle] = useState('');
  const [ntLiveTabId, setNtLiveTabId] = useState('');
  const [ntLiveFolderStack, setNtLiveFolderStack] = useState<Array<{ id: string; title: string }>>([]);
  const [ntLiveItems, setNtLiveItems] = useState<
    Array<{
      entityId: string;
      type: string;
      title: string;
      thumbnail: string;
      durationSec: number;
      createdAtMs: number;
      fileType?: number;
      contentType?: number;
    }>
  >([]);
  const [ntLiveContentLoading, setNtLiveContentLoading] = useState(false);
  const [ntLiveBusyEntityId, setNtLiveBusyEntityId] = useState<string | null>(null);
  const [ntLiveMsg, setNtLiveMsg] = useState('');
  const [ntLiveErr, setNtLiveErr] = useState('');

  // Manual scope entry state
  const [manualScopeType, setManualScopeType] = useState<VerificationScopeType>('batch');
  const [manualScopeKind, setManualScopeKind] = useState<VerificationContentKind>('batch');
  const [manualScopePortal, setManualScopePortal] = useState<VerificationPortalKind>('pw');
  const [manualScopeBatchId, setManualScopeBatchId] = useState('');
  const [manualScopeSubOrContentId, setManualScopeSubOrContentId] = useState('');
  const [manualScopeLabel, setManualScopeLabel] = useState('');

  // Admin "Verify Login Details" checker state
  const [testCheckName, setTestCheckName] = useState('');
  const [testCheckPassword, setTestCheckPassword] = useState('');
  const [testCheckScope, setTestCheckScope] = useState('ALL');
  const [testCheckBusy, setTestCheckBusy] = useState(false);
  const [testCheckResult, setTestCheckResult] = useState<{ ok: boolean; msg: string } | null>(null);

  // Saved Student manual quick-add state
  const [newStudentName, setNewStudentName] = useState('');
  const [newStudentNotes, setNewStudentNotes] = useState('');

  // Credential Create / Edit form state
  const [editingCred, setEditingCred] = useState<VerificationCredential | null>(null);
  const [credAuthMode, setCredAuthMode] = useState<VerificationAuthMode>('password_only');
  const [credName, setCredName] = useState('');
  const [credPassword, setCredPassword] = useState('');
  const [showCredPassword, setShowCredPassword] = useState(true);
  const [credCopied, setCredCopied] = useState(false);
  const [credBatchSelect, setCredBatchSelect] = useState('ALL');
  const [credCustomBatchId, setCredCustomBatchId] = useState('');
  const [credEnabled, setCredEnabled] = useState(true);
  const [credSaving, setCredSaving] = useState(false);
  const [lastGeneratedPass, setLastGeneratedPass] = useState<{
    password: string;
    batchId: string;
    batchName: string;
  } | null>(null);

  // New app form state
  const [showAddForm, setShowAddForm] = useState(false);
  const [newAppName, setNewAppName] = useState('');
  const [newAppThumb, setNewAppThumb] = useState('');
  const [newAppUrl, setNewAppUrl] = useState('');

  // New notification state
  const [newNotifTitle, setNewNotifTitle] = useState('');
  const [newNotifMsg, setNewNotifMsg] = useState('');

  const lastCommittedJsonRef = useRef<string>(JSON.stringify(config));
  const debounceTimerRef = useRef<number | null>(null);
  const isDirtyRef = useRef(false);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (open) {
      const cloned = structuredClone(config);
      setDraft(cloned);
      lastCommittedJsonRef.current = JSON.stringify(cloned);
      isDirtyRef.current = false;
      setSaveError('');
      setSaveStatus(auth.currentUser ? 'saved' : 'auth-required');
      setNtEntriesConfirmAll(false);
      setNtEntriesNotice(null);
    } else if (debounceTimerRef.current) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
  }, [open]);

  // Keep draft synced with external cloud updates ONLY when not actively editing unsaved changes
  useEffect(() => {
    if (!open || isDirtyRef.current) return;
    const incomingJson = JSON.stringify(config);
    if (incomingJson !== lastCommittedJsonRef.current) {
      setDraft(structuredClone(config));
      lastCommittedJsonRef.current = incomingJson;
    }
  }, [config, open]);

  const loadBackups = useCallback(async () => {
    if (!auth.currentUser) return;
    setBackupsLoading(true);
    try {
      const list = await listCloudBackups();
      setBackups(list);
    } catch {
      // Ignore if offline or unauthorized
    } finally {
      setBackupsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open && activeTab === 'backups' && user) {
      void loadBackups();
    }
  }, [open, activeTab, user, loadBackups]);

  // Attach Admin-only Verification & Next Topper Entry listeners ONLY when Admin Modal is open & signed in
  useEffect(() => {
    if (!open || !user) {
      setVerifyCredentials([]);
      setVerifyLogs([]);
      setSavedStudents([]);
      setNtEntries([]);
      return;
    }
    const unsub = subscribeAdminVerificationData(
      ({ credentials, logs, savedStudents: students }) => {
        setVerifyCredentials(credentials);
        setVerifyLogs(logs);
        setSavedStudents(students);
      },
      (err) => {
        setVerifyErrorMsg(err.message);
      }
    );
    const unsubNtEntries = subscribeNtEntries(
      (entries) => {
        setNtEntries(entries);
      },
      () => {
        // Ignore transient snapshot error
      }
    );
    return () => {
      unsub();
      unsubNtEntries();
    };
  }, [open, user]);

  useEffect(() => {
    if (!open || activeTab !== 'verification') return;
    if (ntPickerBatches.length === 0 && !ntPickerLoading) {
      void loadNtPickerBatches('');
    }
    if (pwCatalogList.length === 0 && !pwCatalogLoading) {
      void fetchPwApiCatalog(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, activeTab]);

  const fetchPwApiCatalog = useCallback(
    async (forceRefresh = false) => {
      if (forceRefresh) setPwCatalogRefreshing(true);
      else setPwCatalogLoading(true);
      setPwCatalogError('');
      try {
        const qs = new URLSearchParams({
          limit: '30',
          offset: '0',
        });
        if (pwCatalogClassFilter) qs.set('cls', pwCatalogClassFilter);
        if (pwCatalogSearch.trim()) qs.set('q', pwCatalogSearch.trim());
        if (forceRefresh) qs.set('refresh', '1');
        const res = await fetch(`/api/pw/batches?${qs.toString()}`);
        const json = await res.json();
        if (!res.ok || !json?.success) {
          throw new Error(json?.error || `HTTP ${res.status}`);
        }
        setPwCatalogList(Array.isArray(json.batches) ? json.batches : []);
        setPwCatalogTotal(Number(json.allClass910Total ?? json.total ?? 0));
        setPwCatalogClass9Total(Number(json.class9Total ?? 0));
        setPwCatalogClass10Total(Number(json.class10Total ?? 0));
        if (typeof json.v2BaseUrl === 'string' && json.v2BaseUrl) {
          setPwV2BaseUrl(json.v2BaseUrl);
        }
        setPwV2WafBlocked(Boolean(json.v2WafBlocked));
      } catch (err) {
        setPwCatalogError(err instanceof Error ? err.message : 'Failed to load Class 9th & 10th batches.');
      } finally {
        setPwCatalogLoading(false);
        setPwCatalogRefreshing(false);
      }
    },
    [pwCatalogClassFilter, pwCatalogSearch]
  );

  const fetchPwTokenStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/pw/config', {
        headers: { 'x-admin-pin': adminPin || '976050' },
      });
      const json = await res.json();
      if (res.ok && json?.success) {
        setPwServerTokenConfigured(Boolean(json.tokenConfigured));
        if (typeof json.v2BaseUrl === 'string' && json.v2BaseUrl) {
          setPwV2BaseUrl(json.v2BaseUrl);
        }
      }
    } catch {
      // ignore offline check
    }
  }, [adminPin]);

  const handleSavePwV2Config = async () => {
    setPwV2Saving(true);
    setPwV2Msg('');
    setPwImportError('');
    try {
      const res = await fetch('/api/pw/config', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-admin-pin': adminPin || '976050',
        },
        body: JSON.stringify({ v2BaseUrl: pwV2BaseUrl.trim() }),
      });
      const json = await res.json();
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || `HTTP ${res.status}`);
      }
      if (typeof json.v2BaseUrl === 'string') {
        setPwV2BaseUrl(json.v2BaseUrl);
      }
      setPwV2Msg('PW v2 API base URL saved.');
      void fetchPwApiCatalog(true);
    } catch (err) {
      setPwImportError(err instanceof Error ? err.message : 'Failed to save PW v2 API URL.');
    } finally {
      setPwV2Saving(false);
    }
  };

  const handleSavePwServerToken = async (clear = false) => {
    setPwServerTokenSaving(true);
    setPwServerTokenMsg('');
    setPwImportError('');
    try {
      const nextToken = clear ? '' : pwUpstreamToken.trim();
      const res = await fetch('/api/pw/token', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-admin-pin': adminPin || '976050',
        },
        body: JSON.stringify({ token: nextToken }),
      });
      const json = await res.json();
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || `HTTP ${res.status}`);
      }
      setPwServerTokenConfigured(Boolean(json.configured));
      if (clear) setPwUpstreamToken('');
      setPwServerTokenMsg(
        json.configured
          ? 'PW Auth Token saved securely on server.'
          : 'Saved server token cleared.'
      );
    } catch (err) {
      setPwImportError(err instanceof Error ? err.message : 'Could not save PW server token.');
    } finally {
      setPwServerTokenSaving(false);
    }
  };

  useEffect(() => {
    if (!open || activeTab !== 'pw-api') return;
    void fetchPwTokenStatus();
    const t = window.setTimeout(() => {
      void fetchPwApiCatalog(false);
    }, 220);
    return () => window.clearTimeout(t);
  }, [open, activeTab, fetchPwApiCatalog, fetchPwTokenStatus]);

  const loadPwBatchSubjectsForAdmin = async (batchId: string) => {
    const cleanId = batchId.trim();
    if (!cleanId) return;
    setPwBatchSubjectsLoading(true);
    try {
      const res = await fetch(`/api/pw/batch/${encodeURIComponent(cleanId)}/details?t=${Date.now()}`);
      const json = await res.json();
      if (res.ok && json?.success && Array.isArray(json.subjects)) {
        setPwSelectedBatchSubjects(json.subjects);
      } else {
        setPwSelectedBatchSubjects([]);
      }
    } catch {
      setPwSelectedBatchSubjects([]);
    } finally {
      setPwBatchSubjectsLoading(false);
    }
  };

  const handleOpenCatalogBatchInStudio = async (catalogBatch: {
    id: string;
    name: string;
    byName: string;
    previewImage: string;
    language: string;
    className: string;
  }) => {
    setPwImportError('');
    if (!auth.currentUser) {
      setPwImportError('Connect your Google Admin account above before managing batches in Firestore.');
      return;
    }

    const exists = pwBatches.some((b) => b.id === catalogBatch.id);
    if (!exists) {
      setPwUpdatingItemId(`studio-${catalogBatch.id}`);
      try {
        await savePwBatchRecord({
          id: catalogBatch.id,
          name: catalogBatch.name,
          byName: catalogBatch.byName,
          previewImage: catalogBatch.previewImage,
          language: catalogBatch.language,
          className: catalogBatch.className || 'Class 10th',
          published: true,
          source: 'api',
        });

        try {
          const res = await fetch(`/api/pw/batch/${encodeURIComponent(catalogBatch.id)}/details?t=${Date.now()}`);
          const json = await res.json();
          if (res.ok && json?.success && Array.isArray(json.subjects)) {
            for (let i = 0; i < json.subjects.length; i++) {
              const s = json.subjects[i] as {
                subjectId: string;
                name: string;
                slug?: string;
                imageUrl?: string;
                fileUrl?: string;
                teacherName?: string;
                orderIndex?: number;
              };
              const alreadySub = pwSubjects.some(
                (ps) => ps.batchId === catalogBatch.id && ps.subjectId === s.subjectId
              );
              if (!alreadySub && s.subjectId) {
                await savePwSubjectRecord({
                  batchId: catalogBatch.id,
                  subjectId: s.subjectId,
                  name: s.name || 'Subject',
                  slug: s.slug || '',
                  imageUrl: s.imageUrl || '',
                  fileUrl: s.fileUrl || '',
                  teacherName: s.teacherName || '',
                  orderIndex: Number(s.orderIndex ?? i),
                  published: true,
                  source: 'api',
                });
              }
            }
          }
        } catch {
          // Batch is created even if live subject details fetch fails
        }
      } catch (err) {
        setPwImportError(err instanceof Error ? err.message : 'Failed to initialize batch in studio.');
        setPwUpdatingItemId(null);
        return;
      } finally {
        setPwUpdatingItemId(null);
      }
    }

    setStudioBatchId(catalogBatch.id);
    pwStudioRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  // Pre-select first Class 9th/10th PW batch in granular scope picker
  useEffect(() => {
    if (!pickerPwBatchId && pwBatches.length > 0) {
      const first910 = pwBatches.find((b) => classifyPwClass9Or10(b) !== null);
      setPickerPwBatchId((first910 || pwBatches[0]).id);
    }
  }, [pwBatches, pickerPwBatchId]);

  const commitToCloud = useCallback(
    async (targetConfig: PortalConfig): Promise<boolean> => {
      if (!auth.currentUser) {
        setSaveStatus('auth-required');
        setSaveError('Sign in with Google Admin to save permanently to Cloud.');
        return false;
      }

      setSaveStatus('saving');
      setSaveError('');
      try {
        await onSave(targetConfig);
        lastCommittedJsonRef.current = JSON.stringify(targetConfig);
        isDirtyRef.current = false;
        setSaveStatus('saved');
        setLastSavedAt(
          new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        );
        return true;
      } catch (err) {
        setSaveStatus('error');
        const msg = err instanceof Error ? err.message : 'Failed to save to cloud';
        setSaveError(msg.includes('Missing or insufficient permissions')
          ? 'Permission denied: please sign in with authorized Admin Google account.'
          : 'Could not save to Cloud. Check connection and retry.');
        return false;
      }
    },
    [onSave]
  );

  // Auto-save whenever draft changes (debounced 700ms)
  useEffect(() => {
    if (!open) return;
    const currentJson = JSON.stringify(draft);
    if (currentJson === lastCommittedJsonRef.current) return;

    isDirtyRef.current = true;
    if (!user) {
      setSaveStatus('auth-required');
      return;
    }

    setSaveStatus('saving');
    if (debounceTimerRef.current) {
      window.clearTimeout(debounceTimerRef.current);
    }
    debounceTimerRef.current = window.setTimeout(() => {
      void commitToCloud(draft);
    }, 700);

    return () => {
      if (debounceTimerRef.current) {
        window.clearTimeout(debounceTimerRef.current);
      }
    };
  }, [draft, open, user, commitToCloud]);

  const handleGoogleSignIn = async () => {
    setAuthBusy(true);
    setSaveError('');
    try {
      await signInWithPopup(auth, googleProvider);
      if (isDirtyRef.current) {
        await commitToCloud(draft);
      } else {
        setSaveStatus('saved');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google sign-in failed';
      setSaveError(msg);
      setSaveStatus('error');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleGoogleSignOut = async () => {
    await signOut(auth);
    setSaveStatus('auth-required');
  };

  const updateApp = (id: string, patch: Partial<PortalApp>) => {
    setDraft((prev) => ({
      ...prev,
      apps: prev.apps.map((app) => (app.id === id ? { ...app, ...patch } : app)),
    }));
  };

  const removeApp = (id: string) => {
    setDraft((prev) => ({
      ...prev,
      apps: prev.apps.filter((app) => app.id !== id),
    }));
  };

  const moveApp = (index: number, direction: -1 | 1) => {
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= draft.apps.length) return;
    setDraft((prev) => {
      const next = [...prev.apps];
      const [item] = next.splice(index, 1);
      next.splice(targetIndex, 0, item);
      return { ...prev, apps: next };
    });
  };

  const handleAddApp = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAppName.trim()) return;
    const item: PortalApp = {
      id: `app-${Date.now()}`,
      name: newAppName.trim(),
      thumbnail: newAppThumb.trim(),
      url: newAppUrl.trim(),
    };
    setDraft((prev) => ({ ...prev, apps: [...prev.apps, item] }));
    setNewAppName('');
    setNewAppThumb('');
    setNewAppUrl('');
    setShowAddForm(false);
  };

  const handleUploadImage = async (
    file: File | undefined,
    onDone: (dataUrl: string) => void
  ) => {
    if (!file) return;
    try {
      const dataUrl = await readAndCompressImage(file, 384);
      onDone(dataUrl);
    } catch {
      setSaveError('Failed to process selected image.');
    }
  };

  const handleAddNotification = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newNotifTitle.trim() && !newNotifMsg.trim()) return;
    const item: PortalNotification = {
      id: `notif-${Date.now()}`,
      title: newNotifTitle.trim() || 'Update',
      message: newNotifMsg.trim(),
      date: new Date().toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
    };
    setDraft((prev) => ({
      ...prev,
      notifications: [item, ...prev.notifications],
    }));
    setNewNotifTitle('');
    setNewNotifMsg('');
  };

  const handleSaveAndExit = async () => {
    if (debounceTimerRef.current) {
      window.clearTimeout(debounceTimerRef.current);
    }
    if (!auth.currentUser) {
      await handleGoogleSignIn();
      if (!auth.currentUser) return;
    }
    const ok = await commitToCloud(draft);
    if (ok) {
      onClose();
    }
  };

  const handleManualSave = async () => {
    if (debounceTimerRef.current) {
      window.clearTimeout(debounceTimerRef.current);
    }
    if (!auth.currentUser) {
      await handleGoogleSignIn();
      return;
    }
    await commitToCloud(draft);
  };

  const handleCreateBackup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!auth.currentUser) return;
    setBackupsLoading(true);
    try {
      const created = await createCloudBackup(
        backupLabel.trim() || `Snapshot (${draft.apps.length} apps)`,
        draft
      );
      setBackups((prev) => [created, ...prev]);
      setBackupLabel('');
    } catch {
      setSaveError('Could not create backup snapshot.');
      setSaveStatus('error');
    } finally {
      setBackupsLoading(false);
    }
  };

  const handleRestoreBackup = async (backup: PortalBackupRecord) => {
    if (!auth.currentUser) return;
    // Save safety snapshot of current state before restoring
    try {
      await createCloudBackup('Auto-backup before restore', draft);
    } catch {
      // continue restore
    }

    const restored: PortalConfig = {
      ...backup.settings,
      apps: backup.apps,
      notifications: backup.notifications,
    };
    setDraft(restored);
    await commitToCloud(restored);
    await loadBackups();
  };

  const handleDeleteBackup = async (backupId: string) => {
    try {
      await deleteCloudBackup(backupId);
      setBackups((prev) => prev.filter((b) => b.id !== backupId));
    } catch {
      setSaveError('Failed to delete backup.');
    }
  };

  // Optional browser-side fallback for PW v2 (samfygros.com) ONLY when server IP hits Cloudflare WAF 403
  const tryClientSidePwV2ImportFallback = async (
    batchId: string,
    payload: PwServerImportResponse
  ): Promise<PwServerImportResponse> => {
    if (!payload.v2WafBlocked || payload.contents.length > 0 || payload.subjects.length === 0) {
      return payload;
    }
    const base = pwV2BaseUrl.trim().replace(/\/+$/, '');
    if (!/^https?:\/\//i.test(base)) return payload;

    const mergedChapters = [...(payload.chapters || [])];
    const mergedContents = [...(payload.contents || [])];
    const mergedFailed = [...(payload.failed || [])];
    const mergedNotes = [...(payload.notes || [])];
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (pwUpstreamToken.trim()) {
      headers.Authorization = pwUpstreamToken.trim().startsWith('Bearer ')
        ? pwUpstreamToken.trim()
        : `Bearer ${pwUpstreamToken.trim()}`;
    }

    let browserWorked = false;
    try {
      for (const sub of payload.subjects) {
        const subSlugOrId = sub.slug || sub.subjectId;
        const topics: Array<Record<string, unknown>> = [];
        const seenKeys = new Set<string>();
        for (const subTarget of Array.from(new Set([sub.subjectId, sub.slug].filter(Boolean)))) {
          let workedForTarget = false;
          for (let page = 1; page <= 50; page++) {
            const tRes = await fetch(
              `${base}/batches/${encodeURIComponent(batchId)}/subject/${encodeURIComponent(
                subTarget
              )}/topics?page=${page}`,
              { headers }
            );
            if (!tRes.ok) break;
            const tJson = await tRes.json();
            const arr = Array.isArray(tJson) ? tJson : Array.isArray(tJson?.data) ? tJson.data : [];
            if (!arr || arr.length === 0) break;
            workedForTarget = true;
            browserWorked = true;
            let added = 0;
            for (const rawTopic of arr) {
              if (!rawTopic || typeof rawTopic !== 'object') continue;
              const k = String(rawTopic._id || rawTopic.slug || rawTopic.name || '').trim();
              if (!k || seenKeys.has(k)) continue;
              seenKeys.add(k);
              topics.push(rawTopic as Record<string, unknown>);
              added++;
            }
            if (added === 0 || arr.length < 10) break;
          }
          if (workedForTarget) break;
        }
        if (topics.length === 0) continue;

        const rawTopicContents: Array<{
          chapterId: string;
          chapterName: string;
          contentType: 'video' | 'note' | 'dpp' | 'other';
          items: Array<Record<string, unknown>>;
        }> = [];
        for (let idx = 0; idx < topics.length; idx++) {
          const t = topics[idx];
          const chId = String(t._id || t.slug || `ch-${idx + 1}`).trim();
          const chName = String(t.name || t.topic || `Chapter ${idx + 1}`).slice(0, 200);
          const tag = String(t.slug || t._id || '').trim();
          if (!tag) continue;
          for (const spec of [
            { apiTypes: ['videos'], contentType: 'video' as const },
            { apiTypes: ['notes'], contentType: 'note' as const },
            { apiTypes: ['dpp', 'DppNotes'], contentType: 'dpp' as const },
            { apiTypes: ['dppVideos', 'DppVideos'], contentType: 'video' as const },
          ]) {
            for (const apiType of spec.apiTypes) {
              const collected: Array<Record<string, unknown>> = [];
              for (let p = 1; p <= 25; p++) {
                const cRes = await fetch(
                  `${base}/batches/${encodeURIComponent(batchId)}/subject/${encodeURIComponent(
                    subSlugOrId
                  )}/contents?tag=${encodeURIComponent(tag)}&contentType=${apiType}&page=${p}`,
                  { headers }
                );
                if (!cRes.ok) break;
                const cJson = await cRes.json();
                const cArr = Array.isArray(cJson) ? cJson : Array.isArray(cJson?.data) ? cJson.data : [];
                if (!cArr || cArr.length === 0) break;
                collected.push(...cArr);
                if (cArr.length < 20) break;
              }
              if (collected.length > 0) {
                rawTopicContents.push({
                  chapterId: chId,
                  chapterName: chName,
                  contentType: spec.contentType,
                  items: collected,
                });
                break;
              }
            }
          }
        }

        const normRes = await fetch('/api/pw/normalize-client-v2', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-admin-pin': adminPin || '976050',
          },
          body: JSON.stringify({
            batchId,
            subjectId: sub.subjectId,
            topics,
            rawTopicContents,
          }),
        });
        const normJson = await normRes.json();
        if (normRes.ok && normJson?.success) {
          if (Array.isArray(normJson.chapters)) mergedChapters.push(...normJson.chapters);
          if (Array.isArray(normJson.contents)) mergedContents.push(...normJson.contents);
          if (Array.isArray(normJson.failed)) mergedFailed.push(...normJson.failed);
          if (Array.isArray(normJson.notes)) mergedNotes.push(...normJson.notes);
        }
      }
    } catch {
      // Browser CORS or upstream Cloudflare block; preserve server report cleanly
    }

    if (!browserWorked) return payload;
    return {
      ...payload,
      success: Boolean(payload.batch || mergedContents.length > 0),
      chapters: mergedChapters,
      contents: mergedContents,
      failed: mergedFailed,
      notes: Array.from(new Set([...mergedNotes, 'Fetched v2 topics/contents via Admin browser session.'])),
    };
  };

  const runPwImport = async (
    targetBatchId: string,
    targetSubjectId: string,
    targetChildId: string,
    itemUpdatingId?: string
  ) => {
    const cleanBatch = targetBatchId.trim();
    const cleanSubject = targetSubjectId.trim();
    const cleanChild = targetChildId.trim();
    if (!cleanBatch) {
      setPwImportError('Please enter a valid Batch ID.');
      return;
    }
    if (!auth.currentUser) {
      setPwImportError('Connect your Google Admin account above before saving imported PW content to Firestore.');
      return;
    }

    setPwImportError('');
    if (itemUpdatingId) {
      setPwUpdatingItemId(itemUpdatingId);
    } else {
      setPwImporting(true);
    }

    try {
      const res = await fetch('/api/pw/import', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-admin-pin': adminPin || '976050',
        },
        body: JSON.stringify({
          batchId: cleanBatch,
          subjectId: cleanSubject,
          childId: cleanChild,
          chapterName: pwChapterName.trim() || 'Core Lectures',
          upstreamToken: pwUpstreamToken.trim(),
        }),
      });
      let payload = (await res.json()) as PwServerImportResponse;
      if (payload.v2WafBlocked !== undefined) {
        setPwV2WafBlocked(Boolean(payload.v2WafBlocked));
      }
      if (!res.ok && !payload.batch && (!payload.contents || payload.contents.length === 0)) {
        throw new Error(payload.error || `API returned HTTP ${res.status}`);
      }

      if (payload.v2WafBlocked && payload.contents.length === 0 && payload.subjects.length > 0) {
        payload = await tryClientSidePwV2ImportFallback(cleanBatch, payload);
      }

      const report = await importPwApiToFirestore({
        batchId: cleanBatch,
        subjectId: cleanSubject,
        childId: cleanChild,
        payload,
      });
      setPwReport(report);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to fetch from PW v2 API.';
      setPwImportError(msg);
    } finally {
      setPwImporting(false);
      setPwUpdatingItemId(null);
    }
  };

  // Full CBSE Class 9th & Class 10th Sync ("UPDATE FROM PW API")
  const handleBulkUpdateSyncedPwBatches = async () => {
    if (!auth.currentUser) {
      setPwImportError('Connect your Google Admin account above before syncing batches to Firestore.');
      return;
    }

    pwStopSyncRef.current = false;
    setPwBulkUpdating(true);
    setPwImportError('');
    setPwBulkStatus('Fetching complete CBSE Class 9th & Class 10th batch catalog from PW API...');

    try {
      const catalogBatchList: Array<{ id: string; name: string }> = [];
      const seenBatchIds = new Set<string>();
      for (let offset = 0; offset < 5000; offset += 500) {
        const catRes = await fetch(`/api/pw/batches?refresh=${offset === 0 ? '1' : '0'}&limit=500&offset=${offset}`);
        const catJson = await catRes.json();
        if (!catRes.ok || !catJson?.success) {
          throw new Error(catJson?.error || `Catalog returned HTTP ${catRes.status}`);
        }
        if (typeof catJson.v2WafBlocked === 'boolean') {
          setPwV2WafBlocked(catJson.v2WafBlocked);
        }
        const rows = Array.isArray(catJson.batches) ? catJson.batches : [];
        for (const r of rows) {
          if (r?.id && !seenBatchIds.has(r.id)) {
            seenBatchIds.add(r.id);
            catalogBatchList.push({ id: String(r.id), name: String(r.name || r.id) });
          }
        }
        if (rows.length < 500 || catalogBatchList.length >= Number(catJson.total || 0)) {
          break;
        }
      }

      // Include any previously saved Class 9th/10th Firestore batches as well
      for (const b of pwBatches) {
        if (classifyPwClass9Or10(b) !== null && !seenBatchIds.has(b.id)) {
          seenBatchIds.add(b.id);
          catalogBatchList.push({ id: b.id, name: b.name });
        }
      }

      if (catalogBatchList.length === 0) {
        setPwBulkStatus('No eligible CBSE Class 9th or Class 10th batches returned from PW API.');
        return;
      }

      let totalImported = 0;
      let totalUpdated = 0;
      let totalSkipped = 0;
      let totalFailed = 0;
      const aggregatedItems: PwImportReport['items'] = [];
      const aggregatedNotes = new Set<string>();
      let processedBatches = 0;

      for (let i = 0; i < catalogBatchList.length; i++) {
        if (pwStopSyncRef.current) {
          aggregatedNotes.add(`Sync paused by admin after ${processedBatches} of ${catalogBatchList.length} batches.`);
          break;
        }
        const b = catalogBatchList[i];
        setPwBulkStatus(`Syncing Batch ${i + 1}/${catalogBatchList.length}: ${b.name}...`);
        try {
          const res = await fetch('/api/pw/import', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-admin-pin': adminPin || '976050',
            },
            body: JSON.stringify({
              batchId: b.id,
              subjectId: '',
              childId: '',
              chapterName: pwChapterName.trim() || 'Core Lectures',
              upstreamToken: pwUpstreamToken.trim(),
            }),
          });
          let payload = (await res.json()) as PwServerImportResponse;
          if (!res.ok && !payload.batch && (!payload.contents || payload.contents.length === 0)) {
            totalFailed++;
            aggregatedItems.push({
              id: b.id,
              label: b.name,
              category: 'batch',
              status: 'failed',
              detail: payload.error || `HTTP ${res.status}`,
            });
            continue;
          }

          if (payload.v2WafBlocked && payload.contents.length === 0 && payload.subjects.length > 0) {
            payload = await tryClientSidePwV2ImportFallback(b.id, payload);
          }

          const report = await importPwApiToFirestore({
            batchId: b.id,
            subjectId: '',
            childId: '',
            payload,
          });
          processedBatches++;
          totalImported += report.importedCount;
          totalUpdated += report.updatedCount;
          totalSkipped += report.skippedCount;
          totalFailed += report.failedCount;
          report.notes.forEach((n) => aggregatedNotes.add(n));
          for (const item of report.items) {
            if (item.status === 'failed' || item.status === 'imported' || item.status === 'updated') {
              aggregatedItems.push(item);
            }
          }
        } catch (err) {
          totalFailed++;
          aggregatedItems.push({
            id: b.id,
            label: b.name,
            category: 'batch',
            status: 'failed',
            detail: err instanceof Error ? err.message : 'Batch sync request failed',
          });
        }
      }

      // Surface failed items first, cap total UI rows at 200 to keep Admin modal fast
      const sortedReportItems = [
        ...aggregatedItems.filter((it) => it.status === 'failed'),
        ...aggregatedItems.filter((it) => it.status !== 'failed'),
      ].slice(0, 200);

      setPwReport({
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
        batchId: 'ALL_CBSE_9_10',
        subjectId: 'ALL',
        childId: '',
        importedCount: totalImported,
        updatedCount: totalUpdated,
        skippedCount: totalSkipped,
        failedCount: totalFailed,
        items: sortedReportItems,
        notes: Array.from(aggregatedNotes),
      });

      setPwBulkStatus(
        `Sync finished (${processedBatches}/${catalogBatchList.length} CBSE batches): ${totalImported} imported · ${totalUpdated} updated · ${totalSkipped} skipped/dup · ${totalFailed} failed. Manual materials preserved.`
      );
    } catch (err) {
      setPwImportError(err instanceof Error ? err.message : 'Bulk PW API sync failed.');
      setPwBulkStatus('');
    } finally {
      setPwBulkUpdating(false);
    }
  };


  const handleUpdateVerifySettings = async (patch: Partial<VerificationSettings>) => {
    setVerifyErrorMsg('');
    setVerifyFeedback('');
    if (!auth.currentUser) {
      setVerifyErrorMsg('Connect Google Admin above to save verification settings.');
      return;
    }
    setVerifySaving(true);
    try {
      const next: VerificationSettings = {
        ...verificationSettings,
        ...patch,
      };
      await saveVerificationSettings(next);
      setVerifyFeedback('Verification settings saved permanently.');
    } catch (err) {
      setVerifyErrorMsg(err instanceof Error ? err.message : 'Failed to save verification settings.');
    } finally {
      setVerifySaving(false);
    }
  };

  const handleApplyCustomTimer = async () => {
    const raw = Number(customDurationVal);
    if (!Number.isFinite(raw) || raw <= 0) {
      setVerifyErrorMsg('Enter a positive number for custom duration.');
      return;
    }
    const mins =
      customDurationUnit === 'days'
        ? Math.round(raw * 1440)
        : customDurationUnit === 'hours'
          ? Math.round(raw * 60)
          : Math.round(raw);
    const clamped = Math.min(Math.max(mins, 1), 525600);
    await handleUpdateVerifySettings({ durationMinutes: clamped });
  };

  const handleToggleBatchRule = async (batchId: string, nextEnabled: boolean) => {
    setVerifyErrorMsg('');
    setVerifyFeedback('');
    if (!auth.currentUser) {
      setVerifyErrorMsg('Connect Google Admin above to update batch verification rules.');
      return;
    }
    try {
      await setBatchVerificationRule(batchId, nextEnabled);
      setVerifyFeedback(`Batch ${batchId} verification turned ${nextEnabled ? 'ON' : 'OFF'}.`);
    } catch (err) {
      setVerifyErrorMsg(err instanceof Error ? err.message : 'Could not update batch verification rule.');
    }
  };

  const handleSetScopeRule = async (params: {
    scopeType: VerificationScopeType;
    portal: VerificationPortalKind;
    batchId: string;
    subjectId?: string;
    contentId?: string;
    contentKind: VerificationContentKind;
    targetLabel: string;
    enabled: boolean;
  }) => {
    setVerifyErrorMsg('');
    setVerifyFeedback('');
    if (!auth.currentUser) {
      setVerifyErrorMsg('Connect Google Admin above to manage protection rules.');
      return;
    }
    try {
      await setScopeVerificationRule(params);
      setVerifyFeedback(
        `${params.targetLabel} (${params.contentKind.toUpperCase()}) verification set to ${
          params.enabled ? 'ON' : 'OFF'
        }.`
      );
    } catch (err) {
      setVerifyErrorMsg(err instanceof Error ? err.message : 'Failed to save scope rule.');
    }
  };

  const handleDeleteScopeRule = async (rule: VerificationScopeRule) => {
    setVerifyErrorMsg('');
    setVerifyFeedback('');
    if (!auth.currentUser) return;
    try {
      await deleteScopeVerificationRule(rule.id);
      setVerifyFeedback(`Removed protection rule for "${rule.targetLabel}".`);
    } catch (err) {
      setVerifyErrorMsg(err instanceof Error ? err.message : 'Failed to remove rule.');
    }
  };

  const loadNtPickerBatches = async (q = ntPickerSearch) => {
    setNtPickerLoading(true);
    try {
      const qs = new URLSearchParams({
        q: q.trim(),
        page: '1',
        limit: '60',
      });
      const res = await fetch(`/api/nt/batches?${qs.toString()}`);
      const json = await res.json();
      if (res.ok && json?.success && Array.isArray(json.batches)) {
        setNtPickerBatches(
          json.batches.map((b: { id: string; title: string }) => ({
            id: String(b.id),
            title: String(b.title),
          }))
        );
      }
    } catch {
      // ignore network glitches
    } finally {
      setNtPickerLoading(false);
    }
  };

  const loadNtFolderForPicker = async (courseId: string, tabId: string, folderId: string) => {
    setPickerNtContentLoading(true);
    try {
      const qs = new URLSearchParams({
        course_id: courseId,
        tab_id: tabId,
        folder_id: folderId,
        page: '1',
        limit: '100',
      });
      const res = await fetch(`/api/nt/content?${qs.toString()}`);
      const json = await res.json();
      if (res.ok && json?.success && Array.isArray(json.data)) {
        setPickerNtItems(
          json.data.map(
            (item: {
              entity_id?: string | number;
              type?: string;
              title?: string;
              data?: { id?: string | number; title?: string; file_type?: number; content_type?: number };
            }) => ({
              entityId: String(item.entity_id ?? item.data?.id ?? ''),
              type: String(item.type || ''),
              title: String(item.title || item.data?.title || 'Item'),
              fileType: item.data?.file_type,
              contentType: item.data?.content_type,
            })
          )
        );
      } else {
        setPickerNtItems([]);
      }
    } catch {
      setPickerNtItems([]);
    } finally {
      setPickerNtContentLoading(false);
    }
  };

  const handleSelectNtBatchForPicker = async (courseId: string, title: string) => {
    setPickerNtBatchId(courseId);
    setPickerNtItems([]);
    setPickerNtFolderStack([{ id: '0', title: title || 'Root Content' }]);
    setPickerNtContentLoading(true);
    try {
      const res = await fetch(`/api/nt/overview?course_id=${encodeURIComponent(courseId)}`);
      const json = await res.json();
      const tabs = Array.isArray(json?.data) ? json.data : [];
      const contentTab = tabs.find(
        (t: { type?: string; tab_id?: string | number }) =>
          t.type === 'content' && t.tab_id !== undefined
      );
      if (contentTab) {
        const tid = String(contentTab.tab_id);
        setPickerNtTabId(tid);
        await loadNtFolderForPicker(courseId, tid, '0');
      } else {
        setPickerNtTabId('');
        setPickerNtContentLoading(false);
      }
    } catch {
      setPickerNtContentLoading(false);
    }
  };

  const loadNtLiveFolder = useCallback(async (courseId: string, tabId: string, folderId: string) => {
    setNtLiveContentLoading(true);
    setNtLiveErr('');
    try {
      const qs = new URLSearchParams({
        course_id: courseId,
        tab_id: tabId,
        folder_id: folderId,
        page: '1',
        limit: '150',
      });
      const res = await fetch(`/api/nt/content?${qs.toString()}`);
      const json = await res.json();
      if (res.ok && json?.success && Array.isArray(json.data)) {
        setNtLiveItems(
          json.data.map(
            (item: {
              entity_id?: string | number;
              type?: string;
              title?: string;
              created_at?: string | number;
              data?: {
                id?: string | number;
                title?: string;
                thumbnail?: string;
                duration?: string | number;
                created_at?: string | number;
                file_type?: number;
                content_type?: number;
              };
            }) => ({
              entityId: String(item.entity_id ?? item.data?.id ?? ''),
              type: String(item.type || ''),
              title: String(item.title || item.data?.title || 'Item'),
              thumbnail: normalizeExternalUrl(String(item.data?.thumbnail || '')),
              durationSec: Number(item.data?.duration || 0) || 0,
              createdAtMs: Number(item.data?.created_at || item.created_at || 0) || 0,
              fileType: item.data?.file_type,
              contentType: item.data?.content_type,
            })
          )
        );
      } else {
        setNtLiveItems([]);
      }
    } catch {
      setNtLiveErr('Failed to load folder contents.');
      setNtLiveItems([]);
    } finally {
      setNtLiveContentLoading(false);
    }
  }, []);

  const selectNtLiveBatch = useCallback(
    async (courseId: string, title: string) => {
      setNtLiveSelectedBatchId(courseId);
      setNtLiveSelectedBatchTitle(title);
      setNtLiveItems([]);
      setNtLiveFolderStack([{ id: '0', title: title || 'Root Content' }]);
      setNtLiveContentLoading(true);
      setNtLiveErr('');
      try {
        const res = await fetch(`/api/nt/overview?course_id=${encodeURIComponent(courseId)}`);
        const json = await res.json();
        const tabs = Array.isArray(json?.data) ? json.data : [];
        const contentTab = tabs.find(
          (t: { type?: string; tab_id?: string | number }) =>
            t.type === 'content' && t.tab_id !== undefined
        );
        if (contentTab) {
          const tid = String(contentTab.tab_id);
          setNtLiveTabId(tid);
          await loadNtLiveFolder(courseId, tid, '0');
        } else {
          setNtLiveTabId('');
          setNtLiveContentLoading(false);
        }
      } catch {
        setNtLiveErr('Failed to load batch overview.');
        setNtLiveContentLoading(false);
      }
    },
    [loadNtLiveFolder]
  );

  const loadNtLiveBatches = useCallback(
    async (q = ntLiveBatchSearch, autoSelect = false) => {
      setNtLiveBatchesLoading(true);
      setNtLiveErr('');
      try {
        const qs = new URLSearchParams({
          q: q.trim(),
          page: '1',
          limit: '50',
        });
        const res = await fetch(`/api/nt/batches?${qs.toString()}`);
        const json = await res.json();
        if (res.ok && json?.success && Array.isArray(json.batches)) {
          const mapped = json.batches.map((b: { id: string | number; title: string }) => ({
            id: String(b.id),
            title: String(b.title),
          }));
          setNtLiveBatches(mapped);
          if (autoSelect && mapped.length > 0) {
            const preferred =
              mapped.find((b: { id: string; title: string }) => isAbhay10th2027Batch(b.title)) ||
              mapped[0];
            if (preferred) {
              void selectNtLiveBatch(preferred.id, preferred.title);
            }
          }
        }
      } catch {
        setNtLiveErr('Failed to fetch Next Topper batches.');
      } finally {
        setNtLiveBatchesLoading(false);
      }
    },
    [ntLiveBatchSearch, selectNtLiveBatch]
  );

  useEffect(() => {
    if (open && activeTab === 'nt-live' && ntLiveBatches.length === 0 && !ntLiveBatchesLoading) {
      void loadNtLiveBatches('Abhay', true);
    }
  }, [open, activeTab, ntLiveBatches.length, ntLiveBatchesLoading, loadNtLiveBatches]);

  const handleToggleNtLiveVideo = async (item: {
    entityId: string;
    title: string;
    thumbnail: string;
    durationSec: number;
    createdAtMs: number;
  }) => {
    setNtLiveErr('');
    setNtLiveMsg('');
    if (!auth.currentUser) {
      setNtLiveErr('Connect Google Admin account above first to save Live Section picks.');
      return;
    }
    if (!ntLiveSelectedBatchId || !item.entityId) return;
    const docId = buildNtLiveVideoDocId(ntLiveSelectedBatchId, item.entityId);
    const alreadyEnabled = ntLiveVideos.some((v) => v.id === docId && v.enabled);
    const currentFolderTitle =
      ntLiveFolderStack.length > 1 ? ntLiveFolderStack[ntLiveFolderStack.length - 1]?.title || '' : '';

    setNtLiveBusyEntityId(item.entityId);
    try {
      await setNtLiveVideoSelected({
        courseId: ntLiveSelectedBatchId,
        entityId: item.entityId,
        title: item.title,
        thumbnail: item.thumbnail,
        durationSec: item.durationSec,
        subjectName: currentFolderTitle,
        createdAtMs: item.createdAtMs,
        enabled: !alreadyEnabled,
      });
      setNtLiveMsg(
        !alreadyEnabled
          ? `Added "${item.title}" to LIVE Section!`
          : `Removed "${item.title}" from LIVE Section.`
      );
    } catch (err) {
      setNtLiveErr(err instanceof Error ? err.message : 'Failed to update Live video.');
    } finally {
      setNtLiveBusyEntityId(null);
    }
  };

  const resolveSelectedBatchMeta = useCallback(
    (rawBatchSelect: string, customRaw = credCustomBatchId) => {
      const chosenBatchId = rawBatchSelect === '__custom__' ? customRaw.trim() : rawBatchSelect;
      const chosenScopeRule = verificationScopeRules.find(
        (r) => r.id === chosenBatchId || r.batchId === chosenBatchId
      );
      const chosenPwBatchObj =
        pwBatches.find((b) => b.id === chosenBatchId) ||
        pwCatalogList.find((b) => b.id === chosenBatchId);
      const chosenNtBatchObj = ntPickerBatches.find((b) => `nt_${b.id}` === chosenBatchId);
      const chosenBatchName =
        chosenBatchId === 'ALL'
          ? 'All Scopes (Master Pass)'
          : chosenScopeRule
            ? `${chosenScopeRule.targetLabel} (${chosenScopeRule.scopeType})`
            : chosenPwBatchObj?.name ||
              (chosenNtBatchObj ? `NT: ${chosenNtBatchObj.title}` : chosenBatchId);
      return { chosenBatchId, chosenBatchName, chosenNtBatchObj, chosenPwBatchObj };
    },
    [credCustomBatchId, ntPickerBatches, pwBatches, pwCatalogList, verificationScopeRules]
  );

  const handleGeneratePasswordKey = async () => {
    const charset = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let generated = '';
    do {
      const bytes = new Uint8Array(8);
      if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
        crypto.getRandomValues(bytes);
      } else {
        for (let i = 0; i < bytes.length; i++) {
          bytes[i] = Math.floor(Math.random() * 256);
        }
      }
      generated = '';
      for (let i = 0; i < bytes.length; i++) {
        generated += charset[bytes[i] % charset.length];
      }
    } while (isBlockedCr7Password(generated));

    setCredPassword(generated);
    setShowCredPassword(true);
    setCredCopied(false);
    setVerifyErrorMsg('');

    if (editingCred) return;

    const { chosenBatchId, chosenBatchName } = resolveSelectedBatchMeta(credBatchSelect);
    if (!chosenBatchId) {
      setVerifyErrorMsg('Select a Batch Name first or enter a custom Batch ID.');
      return;
    }

    if (!auth.currentUser) {
      setLastGeneratedPass({ password: generated, batchId: chosenBatchId, batchName: chosenBatchName });
      setVerifyErrorMsg('Connect Google Admin above, then click Save Password Pass to activate.');
      return;
    }

    const displayLabel =
      credName.trim() ||
      (credAuthMode === 'password_only' ? `Pass Key (${chosenBatchName})` : '');

    if (credAuthMode === 'name_and_password' && !displayLabel) {
      setVerifyErrorMsg('Enter Assigned Student Name first, or switch to Password Only mode.');
      return;
    }

    setCredSaving(true);
    setVerifyFeedback('');
    try {
      await saveVerificationCredential({
        authMode: credAuthMode,
        studentName: displayLabel,
        password: generated,
        batchId: chosenBatchId,
        batchName: chosenBatchName,
        enabled: true,
        adminPin: adminPin || '976050',
      });
      setLastGeneratedPass({ password: generated, batchId: chosenBatchId, batchName: chosenBatchName });
      setVerifyFeedback(
        `Generated & activated password "${generated}" for "${chosenBatchName}". Students entering it on a locked batch will unlock it immediately.`
      );
      setCredName('');
    } catch (err) {
      setVerifyErrorMsg(err instanceof Error ? err.message : 'Failed to activate generated password.');
    } finally {
      setCredSaving(false);
    }
  };

  const handleCopyGeneratedPassword = async (overridePw?: string) => {
    const val = overridePw || credPassword;
    if (!val) return;
    try {
      await navigator.clipboard.writeText(val);
      setCredCopied(true);
      setTimeout(() => setCredCopied(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleTestVerifyLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setTestCheckResult(null);
    if (!testCheckPassword) {
      setTestCheckResult({ ok: false, msg: 'Enter a Password to verify.' });
      return;
    }
    if (isBlockedCr7Password(testCheckPassword)) {
      setTestCheckResult({ ok: false, msg: 'CR7 password is permanently blocked and cannot be used.' });
      return;
    }
    setTestCheckBusy(true);
    try {
      const res = await fetch('/api/admin/verification/verify-test', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-admin-pin': adminPin || '976050',
        },
        body: JSON.stringify({
          studentName: testCheckName.trim(),
          password: testCheckPassword,
          batchId: testCheckScope || 'ALL',
        }),
      });
      const json = await res.json();
      if (res.ok && json?.success && json.valid) {
        const who = testCheckName.trim() || 'Any Student Name';
        setTestCheckResult({
          ok: true,
          msg: `VALID: "${who}" matched ${json.matchedMode === 'password_only' ? 'password-only pass' : 'named credential'} on "${json.matchedScope}" (Cred ID: ${json.credId}).`,
        });
      } else {
        setTestCheckResult({
          ok: false,
          msg: json?.error || json?.message || 'Invalid Password or Name+Password for selected scope.',
        });
      }
    } catch {
      setTestCheckResult({ ok: false, msg: 'Network error while verifying login details.' });
    } finally {
      setTestCheckBusy(false);
    }
  };

  const handleSaveNameFromLog = async (log: VerificationLogRecord) => {
    setVerifyErrorMsg('');
    if (!auth.currentUser) {
      setVerifyErrorMsg('Connect Google Admin above to save student names.');
      return;
    }
    const displayName = log.enteredName || log.credId || 'Student';
    try {
      await saveStudentDirectoryEntry({
        studentName: displayName,
        notes: log.status === 'failed' ? 'Entered unverified / failed attempt' : 'Verified student',
        lastScopeLabel: log.targetLabel || log.batchId,
        linkedCredId: log.credId !== 'unmatched' ? log.credId : '',
      });
      await updateVerificationLogEntry(log.id, { savedByAdmin: true });
      setVerifyFeedback(`Saved "${displayName}" to Student Directory permanently.`);
    } catch (err) {
      setVerifyErrorMsg(err instanceof Error ? err.message : 'Failed to save student name.');
    }
  };

  const handleAddManualStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!auth.currentUser) {
      setVerifyErrorMsg('Connect Google Admin above to save students.');
      return;
    }
    if (!newStudentName.trim()) return;
    try {
      await saveStudentDirectoryEntry({
        studentName: newStudentName.trim(),
        notes: newStudentNotes.trim(),
      });
      setVerifyFeedback(`Saved student "${newStudentName.trim()}" permanently.`);
      setNewStudentName('');
      setNewStudentNotes('');
    } catch (err) {
      setVerifyErrorMsg(err instanceof Error ? err.message : 'Failed to save student.');
    }
  };

  const handleSaveCredential = async (e: React.FormEvent) => {
    e.preventDefault();
    setVerifyErrorMsg('');
    setVerifyFeedback('');
    if (!auth.currentUser) {
      setVerifyErrorMsg('Connect Google Admin above to generate or edit passwords.');
      return;
    }
    if (credPassword && isBlockedCr7Password(credPassword)) {
      setVerifyErrorMsg('Password "CR7" is permanently blocked and cannot be used.');
      return;
    }

    const { chosenBatchId, chosenBatchName } = resolveSelectedBatchMeta(credBatchSelect);
    if (!chosenBatchId) {
      setVerifyErrorMsg('Select a scope/batch or enter a custom ID.');
      return;
    }

    const displayLabel =
      credName.trim() ||
      (credAuthMode === 'password_only' ? `Pass Key (${chosenBatchName})` : '');

    setCredSaving(true);
    try {
      await saveVerificationCredential({
        id: editingCred?.id,
        authMode: credAuthMode,
        studentName: displayLabel,
        password: credPassword || undefined,
        batchId: chosenBatchId,
        batchName: chosenBatchName,
        enabled: credEnabled,
        adminPin: adminPin || '976050',
        prevCred: editingCred || undefined,
      });
      if (credPassword) {
        setLastGeneratedPass({
          password: credPassword,
          batchId: chosenBatchId,
          batchName: chosenBatchName,
        });
      }
      setVerifyFeedback(
        editingCred
          ? `Updated verification pass "${displayLabel}".`
          : `Saved password pass "${displayLabel}" permanently for "${chosenBatchName}".`
      );
      setEditingCred(null);
      setCredAuthMode('password_only');
      setCredName('');
      setCredPassword('');
      setCredBatchSelect('ALL');
      setCredCustomBatchId('');
      setCredEnabled(true);
    } catch (err) {
      setVerifyErrorMsg(err instanceof Error ? err.message : 'Failed to save password pass.');
    } finally {
      setCredSaving(false);
    }
  };

  const startEditCredential = (cred: VerificationCredential) => {
    setEditingCred(cred);
    setCredAuthMode(
      cred.authMode || (cred.nameLower === '__any_name__' ? 'password_only' : 'name_and_password')
    );
    setCredName(cred.studentName);
    setCredPassword('');
    const inSynced =
      pwBatches.some((b) => b.id === cred.batchId) ||
      pwCatalogList.some((b) => b.id === cred.batchId) ||
      verificationScopeRules.some((r) => r.id === cred.batchId) ||
      ntPickerBatches.some((b) => `nt_${b.id}` === cred.batchId);
    if (cred.batchId === 'ALL' || inSynced) {
      setCredBatchSelect(cred.batchId);
      setCredCustomBatchId('');
    } else {
      setCredBatchSelect('__custom__');
      setCredCustomBatchId(cred.batchId);
    }
    setCredEnabled(cred.enabled);
    setVerifyErrorMsg('');
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.22 }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-md p-3 sm:p-6"
          role="dialog"
          aria-modal="true"
          aria-label="Admin Panel"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 18 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 12 }}
            transition={{ duration: 0.28, ease: EASE_SMOOTH }}
            className="w-full max-w-4xl max-h-[92vh] flex flex-col rounded-2xl bg-[#0e0e11] border border-amber-500/25 shadow-2xl overflow-hidden"
          >
            {/* Header */}
            <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 border-b border-white/[0.08] bg-[#131318]">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-full overflow-hidden border border-amber-500/60 shrink-0">
                  <AppThumbnail src={draft.logoUrl} alt="Logo" />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-white leading-tight">Admin Panel</h2>
                  <p className="text-xs text-zinc-400">Permanent Cloud Auto-Save</p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {/* Live Persistence Status */}
                {saveStatus === 'saving' && (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-amber-500/10 border border-amber-500/25 text-xs font-medium text-amber-300 whitespace-nowrap">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Saving...
                  </span>
                )}
                {saveStatus === 'saved' && (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-xs font-medium text-emerald-300 whitespace-nowrap">
                    <Check className="w-3.5 h-3.5" />
                    Saved{lastSavedAt ? ` · ${lastSavedAt}` : ''}
                  </span>
                )}
                {saveStatus === 'error' && (
                  <button
                    type="button"
                    onClick={handleManualSave}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-rose-500/15 border border-rose-500/35 text-xs font-medium text-rose-300 hover:bg-rose-500/25 cursor-pointer whitespace-nowrap"
                  >
                    <CloudAlert className="w-3.5 h-3.5" />
                    Error · Retry
                  </button>
                )}
                {saveStatus === 'auth-required' && (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs font-medium text-amber-300 whitespace-nowrap">
                    <Cloud className="w-3.5 h-3.5" />
                    Connect Google to Save
                  </span>
                )}

                {onToggleAdminView && (
                  adminViewMode ? (
                    <>
                      <button
                        type="button"
                        onClick={() => onToggleAdminView(false, false)}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/45 text-xs font-semibold text-emerald-300 transition-colors whitespace-nowrap cursor-pointer"
                        title="Admin View is active — locks & name popups bypassed for you only. Click to turn OFF."
                      >
                        <Eye className="w-3.5 h-3.5" />
                        Admin View: ON
                      </button>
                      <button
                        type="button"
                        onClick={onClose}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/40 text-xs font-semibold text-sky-200 transition-colors whitespace-nowrap cursor-pointer"
                        title="Return to portal with Admin View active"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        View Site
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onToggleAdminView(true, true)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-zinc-950 text-xs font-bold transition-colors whitespace-nowrap cursor-pointer"
                      title="Open any app without name and open locked batches directly without changing student locks"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      Admin View
                    </button>
                  )
                )}

                <button
                  type="button"
                  onClick={handleManualSave}
                  disabled={saveStatus === 'saving'}
                  className="px-3.5 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.11] border border-white/10 text-xs font-medium text-white transition-colors whitespace-nowrap cursor-pointer"
                >
                  Save Now
                </button>
                <button
                  type="button"
                  onClick={handleSaveAndExit}
                  disabled={saveStatus === 'saving'}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  Save &amp; Exit
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="w-9 h-9 rounded-xl flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/[0.07] transition-colors cursor-pointer"
                  aria-label="Close Admin"
                  title="Close Admin"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Cloud Admin Authentication Banner */}
            <div className="px-5 py-2.5 border-b border-white/[0.06] bg-[#121217] flex flex-wrap items-center justify-between gap-2">
              {user ? (
                <div className="flex items-center gap-2 text-xs text-zinc-300">
                  <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span>
                    Cloud Sync Active: <strong className="text-white">{user.email}</strong>
                  </span>
                </div>
              ) : (
                <div className="flex items-center gap-2 text-xs text-amber-200">
                  <Cloud className="w-4 h-4 text-amber-400 shrink-0" />
                  <span>
                    Sign in with Google Admin to enable permanent cloud auto-save across all devices.
                  </span>
                </div>
              )}

              {user ? (
                <button
                  type="button"
                  onClick={handleGoogleSignOut}
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-xs text-zinc-300 cursor-pointer whitespace-nowrap"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Disconnect
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleGoogleSignIn}
                  disabled={authBusy}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  <LogIn className="w-3.5 h-3.5" />
                  {authBusy ? 'Connecting...' : 'Connect Google Account'}
                </button>
              )}
            </div>

            {saveError && (
              <div className="px-5 py-2 bg-rose-500/15 border-b border-rose-500/25 text-xs text-rose-300">
                {saveError}
              </div>
            )}

            {/* Navigation Tabs */}
            <div className="flex items-center gap-2 px-5 py-3 border-b border-white/[0.06] bg-[#101014] overflow-x-auto">
              <button
                type="button"
                onClick={() => setActiveTab('apps')}
                className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeTab === 'apps'
                    ? 'bg-amber-500/15 text-amber-400 border border-amber-500/30'
                    : 'text-zinc-400 hover:text-white hover:bg-white/[0.04] border border-transparent'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                Apps ({draft.apps.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('pw-api')}
                className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeTab === 'pw-api'
                    ? 'bg-amber-500/15 text-amber-400 border border-amber-500/30'
                    : 'text-zinc-400 hover:text-white hover:bg-white/[0.04] border border-transparent'
                }`}
              >
                <Database className="w-3.5 h-3.5" />
                PW API &amp; Batches ({pwBatches.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('nt-live')}
                className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeTab === 'nt-live'
                    ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                    : 'text-zinc-400 hover:text-white hover:bg-white/[0.04] border border-transparent'
                }`}
              >
                <Radio className="w-3.5 h-3.5" />
                Abhay 2027 Live ({ntLiveVideos.filter((v) => v.enabled).length})
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('nt-entries')}
                className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeTab === 'nt-entries'
                    ? 'bg-sky-500/15 text-sky-300 border border-sky-400/40'
                    : 'text-zinc-400 hover:text-white hover:bg-white/[0.04] border border-transparent'
                }`}
              >
                <Users className="w-3.5 h-3.5" />
                Student Activity ({ntEntries.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('verification')}
                className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeTab === 'verification'
                    ? 'bg-amber-500/15 text-amber-400 border border-amber-500/30'
                    : 'text-zinc-400 hover:text-white hover:bg-white/[0.04] border border-transparent'
                }`}
              >
                <Lock className="w-3.5 h-3.5" />
                Verification ({verificationSettings.globalEnabled ? 'ON' : 'OFF'})
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('branding')}
                className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeTab === 'branding'
                    ? 'bg-amber-500/15 text-amber-400 border border-amber-500/30'
                    : 'text-zinc-400 hover:text-white hover:bg-white/[0.04] border border-transparent'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5" />
                Logo &amp; Text
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('notifications')}
                className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeTab === 'notifications'
                    ? 'bg-amber-500/15 text-amber-400 border border-amber-500/30'
                    : 'text-zinc-400 hover:text-white hover:bg-white/[0.04] border border-transparent'
                }`}
              >
                <Bell className="w-3.5 h-3.5" />
                Notifications ({draft.notifications.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('backups')}
                className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeTab === 'backups'
                    ? 'bg-amber-500/15 text-amber-400 border border-amber-500/30'
                    : 'text-zinc-400 hover:text-white hover:bg-white/[0.04] border border-transparent'
                }`}
              >
                <History className="w-3.5 h-3.5" />
                Backups
              </button>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto p-5 space-y-5">
              {activeTab === 'apps' && (
                <div className="space-y-4">
                  {/* Join Official Telegram Banner Link */}
                  <div className="rounded-2xl bg-[#141419] border border-sky-400/30 p-4 flex flex-col sm:flex-row sm:items-center gap-3 shadow-[0_0_20px_rgba(56,189,248,0.08)]">
                    <div className="flex items-center gap-3 shrink-0">
                      <div className="w-10 h-10 rounded-full bg-sky-500/15 border border-sky-400/45 flex items-center justify-center text-sky-400 shrink-0 shadow-[0_0_14px_rgba(56,189,248,0.2)]">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="w-5 h-5" aria-hidden="true">
                          <path d="M22 2L11 13" />
                          <path d="M22 2L15 22L11 13L2 9L22 2Z" />
                        </svg>
                      </div>
                      <div>
                        <h3 className="text-sm font-semibold text-white">Join Official Telegram</h3>
                        <p className="text-[11px] text-zinc-400">
                          Telegram channel link for the banner &amp; JOIN button below the tagline
                        </p>
                      </div>
                    </div>

                    <div className="flex-1 flex items-center gap-2">
                      <input
                        type="text"
                        value={draft.whatsappUrl ?? ''}
                        onChange={(e) =>
                          setDraft((prev) => ({ ...prev, whatsappUrl: e.target.value }))
                        }
                        placeholder="https://t.me/..."
                        className="flex-1 h-9 rounded-lg bg-[#09090b] border border-white/10 focus:border-sky-400/60 focus:outline-none px-3 text-xs text-zinc-200"
                      />
                      {draft.whatsappUrl?.trim() && (
                        <a
                          href={normalizeExternalUrl(draft.whatsappUrl)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 h-9 px-3 rounded-lg bg-sky-500/10 hover:bg-sky-500/20 border border-sky-400/30 text-[11px] font-medium text-sky-300 shrink-0 whitespace-nowrap"
                        >
                          <ExternalLink className="w-3 h-3" />
                          Test
                        </a>
                      )}
                    </div>
                  </div>

                  {/* Next Topper Portal & External Link Toggle */}
                  <div className="rounded-2xl bg-[#141419] border border-amber-500/25 p-4 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-full bg-[#09090b] border border-amber-400/35 flex items-center justify-center text-amber-400 shrink-0">
                          <Globe className="w-5 h-5" />
                        </div>
                        <div>
                          <h3 className="text-sm font-semibold text-white">
                            Next Topper Portal &amp; External Link
                          </h3>
                          <p className="text-[11px] text-zinc-400">
                            {draft.nextTopperExternalEnabled
                              ? 'ON: Clicking NEXT TOPPER opens your custom External URL below.'
                              : 'OFF: Clicking NEXT TOPPER opens the API-integrated SHADOW STUDY.PRO portal.'}
                          </p>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() =>
                          setDraft((prev) => ({
                            ...prev,
                            nextTopperExternalEnabled: !prev.nextTopperExternalEnabled,
                          }))
                        }
                        className={`inline-flex items-center justify-center gap-1.5 h-9 px-3.5 rounded-xl text-xs font-semibold border transition-colors cursor-pointer shrink-0 whitespace-nowrap ${
                          draft.nextTopperExternalEnabled
                            ? 'bg-amber-500 text-zinc-950 border-amber-400 hover:bg-amber-400'
                            : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35 hover:bg-emerald-500/25'
                        }`}
                      >
                        {draft.nextTopperExternalEnabled
                          ? 'External Link: ON'
                          : 'External Link: OFF (API Portal)'}
                      </button>
                    </div>

                    <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                      <div className="flex-1 flex items-center gap-2">
                        <input
                          type="text"
                          value={draft.nextTopperExternalUrl ?? ''}
                          onChange={(e) =>
                            setDraft((prev) => ({
                              ...prev,
                              nextTopperExternalUrl: e.target.value,
                            }))
                          }
                          placeholder="https://nt.studybeepro.site"
                          className="flex-1 h-9 rounded-lg bg-[#09090b] border border-white/10 focus:border-amber-500/60 focus:outline-none px-3 text-xs text-zinc-200"
                        />
                        {draft.nextTopperExternalUrl?.trim() && (
                          <a
                            href={normalizeExternalUrl(draft.nextTopperExternalUrl)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 h-9 px-3 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-[11px] font-medium text-amber-400 shrink-0 whitespace-nowrap"
                          >
                            <ExternalLink className="w-3 h-3" />
                            Test
                          </a>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-semibold text-white">All Apps</h3>
                      <p className="text-xs text-zinc-400">
                        Every change auto-saves permanently to Firestore so all students see updates immediately.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowAddForm((v) => !v)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <Plus className="w-4 h-4" />
                      Add New App
                    </button>
                  </div>

                  {showAddForm && (
                    <form
                      onSubmit={handleAddApp}
                      className="rounded-2xl bg-[#15151b] border border-amber-500/30 p-4 space-y-3"
                    >
                      <div className="flex items-center justify-between">
                        <h4 className="text-xs font-semibold text-amber-400 uppercase tracking-wider">New App Card</h4>
                        <button
                          type="button"
                          onClick={() => setShowAddForm(false)}
                          className="text-xs text-zinc-400 hover:text-white"
                        >
                          Cancel
                        </button>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs text-zinc-400 mb-1">App Name *</label>
                          <input
                            type="text"
                            required
                            value={newAppName}
                            onChange={(e) => setNewAppName(e.target.value)}
                            placeholder="e.g. Physics Wallah"
                            className="w-full h-10 rounded-xl bg-[#09090b] border border-white/10 focus:border-amber-500/60 focus:outline-none px-3 text-sm text-white"
                          />
                        </div>
                        <div>
                          <label className="block text-xs text-zinc-400 mb-1">App Link (URL)</label>
                          <input
                            type="text"
                            value={newAppUrl}
                            onChange={(e) => setNewAppUrl(e.target.value)}
                            placeholder="https://..."
                            className="w-full h-10 rounded-xl bg-[#09090b] border border-white/10 focus:border-amber-500/60 focus:outline-none px-3 text-sm text-white"
                          />
                        </div>
                      </div>

                      <div className="flex flex-col sm:flex-row sm:items-end gap-3">
                        <div className="flex-1">
                          <label className="block text-xs text-zinc-400 mb-1">Thumbnail Image URL or Upload</label>
                          <input
                            type="text"
                            value={newAppThumb}
                            onChange={(e) => setNewAppThumb(e.target.value)}
                            placeholder="Paste image URL or upload file ->"
                            className="w-full h-10 rounded-xl bg-[#09090b] border border-white/10 focus:border-amber-500/60 focus:outline-none px-3 text-sm text-white"
                          />
                        </div>
                        <label className="inline-flex items-center justify-center gap-1.5 h-10 px-3.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-medium text-white cursor-pointer whitespace-nowrap">
                          <Upload className="w-3.5 h-3.5 text-amber-400" />
                          Upload Thumbnail
                          <input
                            type="file"
                            accept="image/*"
                            className="hidden"
                            onChange={(e) => handleUploadImage(e.target.files?.[0], setNewAppThumb)}
                          />
                        </label>
                        <button
                          type="submit"
                          className="h-10 px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-semibold whitespace-nowrap cursor-pointer"
                        >
                          Add App
                        </button>
                      </div>
                    </form>
                  )}

                  {draft.apps.length === 0 ? (
                    <div className="rounded-2xl border border-dashed border-white/10 p-8 text-center text-sm text-zinc-400">
                      No apps yet. Click &ldquo;Add New App&rdquo; to create your first card.
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {draft.apps.map((app, idx) => (
                        <div
                          key={app.id}
                          className="rounded-2xl bg-[#141419] border border-white/[0.08] p-4 flex flex-col md:flex-row md:items-center gap-4"
                        >
                          <div className="flex items-center gap-3 shrink-0">
                            <div className="w-16 h-16 rounded-2xl border-2 border-amber-500/70 bg-[#09090b] overflow-hidden shrink-0">
                              <AppThumbnail src={app.thumbnail} alt={app.name} />
                            </div>
                            <div className="flex flex-col gap-1.5">
                              <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-medium text-zinc-200 cursor-pointer whitespace-nowrap">
                                <Upload className="w-3.5 h-3.5 text-amber-400" />
                                Upload
                                <input
                                  type="file"
                                  accept="image/*"
                                  className="hidden"
                                  onChange={(e) =>
                                    handleUploadImage(e.target.files?.[0], (url) =>
                                      updateApp(app.id, { thumbnail: url })
                                    )
                                  }
                                />
                              </label>
                              {app.url && (
                                <a
                                  href={normalizeExternalUrl(app.url)}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 text-[11px] text-amber-400 hover:underline px-1"
                                >
                                  <ExternalLink className="w-3 h-3" />
                                  Test Link
                                </a>
                              )}
                            </div>
                          </div>

                          <div className="flex-1 space-y-2.5">
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                              <div>
                                <label className="block text-[11px] text-zinc-400 mb-1">App Name</label>
                                <input
                                  type="text"
                                  value={app.name}
                                  onChange={(e) => updateApp(app.id, { name: e.target.value })}
                                  className="w-full h-9 rounded-lg bg-[#09090b] border border-white/10 focus:border-amber-500/60 focus:outline-none px-2.5 text-sm text-white"
                                />
                              </div>
                              <div>
                                <label className="block text-[11px] text-zinc-400 mb-1">Thumbnail URL</label>
                                <input
                                  type="text"
                                  value={app.thumbnail}
                                  onChange={(e) => updateApp(app.id, { thumbnail: e.target.value })}
                                  placeholder="https://... or upload"
                                  className="w-full h-9 rounded-lg bg-[#09090b] border border-white/10 focus:border-amber-500/60 focus:outline-none px-2.5 text-xs text-zinc-200"
                                />
                              </div>
                              <div>
                                <label className="block text-[11px] text-zinc-400 mb-1 flex items-center gap-1">
                                  <Link2 className="w-3 h-3 text-amber-400" />
                                  Target Link URL
                                </label>
                                <input
                                  type="text"
                                  value={app.url}
                                  onChange={(e) => updateApp(app.id, { url: e.target.value })}
                                  placeholder="https://your-link.com"
                                  className="w-full h-9 rounded-lg bg-[#09090b] border border-white/10 focus:border-amber-500/60 focus:outline-none px-2.5 text-xs text-zinc-200"
                                />
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                              <span className="text-[11px] text-zinc-400">
                                Click Behavior:{' '}
                                <strong
                                  className={
                                    isPwAppCard(app) || isNextTopperAppCard(app)
                                      ? 'text-amber-300'
                                      : 'text-zinc-200'
                                  }
                                >
                                  {isPwAppCard(app)
                                    ? 'Opens PW Batches Page (2s loader)'
                                    : isNextTopperAppCard(app)
                                    ? draft.nextTopperExternalEnabled
                                      ? 'Opens External URL (Next Topper Toggle ON)'
                                      : 'Opens Integrated Next Topper Portal'
                                    : 'Opens External Link'}
                                </strong>
                              </span>
                              {(!isNextTopperAppCard(app) || app.openPwBatches) && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateApp(app.id, { openPwBatches: !app.openPwBatches })
                                  }
                                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer ${
                                    app.openPwBatches
                                      ? 'bg-amber-500/20 border-amber-400/50 text-amber-300'
                                      : 'bg-white/[0.04] border-white/10 text-zinc-300 hover:bg-white/[0.09]'
                                  }`}
                                >
                                  {app.openPwBatches ? 'PW Batches: ON' : 'Set as PW Batches Card'}
                                </button>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center justify-end gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => moveApp(idx, -1)}
                              disabled={idx === 0}
                              className="w-8 h-8 rounded-lg bg-white/[0.04] hover:bg-white/[0.1] disabled:opacity-30 flex items-center justify-center text-zinc-300 cursor-pointer"
                              title="Move up"
                            >
                              <ArrowUp className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => moveApp(idx, 1)}
                              disabled={idx === draft.apps.length - 1}
                              className="w-8 h-8 rounded-lg bg-white/[0.04] hover:bg-white/[0.1] disabled:opacity-30 flex items-center justify-center text-zinc-300 cursor-pointer"
                              title="Move down"
                            >
                              <ArrowDown className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => removeApp(app.id)}
                              className="w-8 h-8 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/20 flex items-center justify-center text-rose-400 cursor-pointer"
                              title="Remove app"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {activeTab === 'pw-api' && (
                <div className="space-y-5">
                  {pwImportError && (
                    <div className="rounded-xl bg-rose-500/15 border border-rose-500/30 px-4 py-2.5 text-xs text-rose-300 flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{pwImportError}</span>
                    </div>
                  )}

                  {/* Top Primary Action Bar: UPDATE FROM PW API (All CBSE Class 9th & 10th) */}
                  <div className="rounded-2xl bg-gradient-to-br from-[#191612] via-[#141419] to-[#12131a] border border-amber-500/35 p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-bold text-white flex items-center gap-2">
                            <Server className="w-4 h-4 text-amber-400" />
                            PW v2 CBSE Class 9th &amp; 10th Sync Engine
                          </h3>
                          {pwV2WafBlocked && (
                            <span className="px-2 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-[10px] font-semibold text-amber-300">
                              v2 IP Cloudflare 403 · Companion Endpoints Active
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-zinc-400 mt-1">
                          Imports ALL eligible CBSE Class 9th &amp; 10th batches, subjects, non-empty chapters, lectures, video streams, Notes, DPPs &amp; schedules into Firestore without duplicates.
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {pwBulkUpdating && (
                          <button
                            type="button"
                            onClick={() => {
                              pwStopSyncRef.current = true;
                            }}
                            className="px-3.5 py-2.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 text-xs font-semibold text-rose-300 cursor-pointer"
                          >
                            Stop Sync
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleBulkUpdateSyncedPwBatches()}
                          disabled={pwBulkUpdating}
                          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-zinc-950 text-xs font-extrabold tracking-wide uppercase transition-colors cursor-pointer whitespace-nowrap shadow-lg shadow-amber-500/15"
                        >
                          <RefreshCw className={`w-4 h-4 ${pwBulkUpdating ? 'animate-spin' : ''}`} />
                          {pwBulkUpdating ? 'Syncing CBSE 9th & 10th...' : 'UPDATE FROM PW API'}
                        </button>
                      </div>
                    </div>

                    {/* Editable PW v2 API Base URL */}
                    <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end pt-1">
                      <div className="md:col-span-9">
                        <label className="block text-[11px] text-zinc-400 mb-1">
                          PW v2 API Base URL (auto-handles /batches, /details, /topics, /contents &amp; /schedule pagination)
                        </label>
                        <input
                          type="url"
                          value={pwV2BaseUrl}
                          onChange={(e) => setPwV2BaseUrl(e.target.value)}
                          placeholder="https://s4-cdn.samfygros.com/radha/v2"
                          className="w-full h-9 rounded-lg bg-[#09090b] border border-white/10 focus:border-amber-500/60 focus:outline-none px-3 text-xs font-mono text-white"
                        />
                      </div>
                      <div className="md:col-span-3 flex items-center gap-2">
                        <button
                          type="button"
                          disabled={pwV2Saving || !pwV2BaseUrl.trim()}
                          onClick={() => void handleSavePwV2Config()}
                          className="w-full h-9 px-3 rounded-lg bg-white/[0.07] hover:bg-white/[0.13] border border-white/15 disabled:opacity-50 text-xs font-semibold text-white cursor-pointer"
                        >
                          {pwV2Saving ? 'Saving URL...' : 'Save v2 Endpoint'}
                        </button>
                      </div>
                    </div>

                    {pwV2Msg && <p className="text-[11px] text-emerald-300">{pwV2Msg}</p>}
                    {pwBulkStatus && (
                      <div className="rounded-xl bg-[#0b0b0f] border border-amber-500/25 px-3.5 py-2.5 text-xs text-amber-200 flex items-center gap-2">
                        {pwBulkUpdating ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400 shrink-0" />
                        ) : (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                        )}
                        <span className="truncate">{pwBulkStatus}</span>
                      </div>
                    )}
                  </div>

                  {/* PW Hierarchical Batch -> Subject -> Chapter -> Lecture & Notes Studio */}
                  <div ref={pwStudioRef}>
                    <PwAdminManager
                      adminPin={adminPin}
                      pwBatches={pwBatches}
                      pwSubjects={pwSubjects}
                      pwChapters={pwChapters}
                      pwContents={pwContents}
                      externalOpenBatchId={studioBatchId}
                      onClearExternalOpenBatch={() => setStudioBatchId(null)}
                    />
                  </div>

                  {/* 0. Live CBSE Class 9th & 10th API Batches Browser */}
                  <div className="rounded-2xl bg-[#141419] border border-white/[0.08] p-5 space-y-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2.5">
                      <div>
                        <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                          <Layers className="w-4 h-4 text-amber-400" />
                          CBSE Class 9th &amp; 10th Live API Batches
                        </h3>
                        <p className="text-xs text-zinc-400 mt-0.5">
                          Filtered strictly to CBSE Class 9th &amp; Class 10th batches from PW API. Sync any individual batch or use UPDATE FROM PW API above for all.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void fetchPwApiCatalog(true)}
                        disabled={pwCatalogRefreshing || pwCatalogLoading}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 disabled:opacity-60 text-xs font-semibold text-amber-300 transition-colors cursor-pointer"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${pwCatalogRefreshing ? 'animate-spin' : ''}`} />
                        {pwCatalogRefreshing ? 'Refreshing API...' : 'Update Batch List'}
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <div className="relative flex-1 min-w-[200px]">
                        <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={pwCatalogSearch}
                          onChange={(e) => setPwCatalogSearch(e.target.value)}
                          placeholder="Search CBSE Class 9th / 10th batches (e.g. Udaan, Neev, Project 45)..."
                          className="w-full h-9 rounded-lg bg-[#09090b] border border-white/10 focus:border-amber-500/60 focus:outline-none pl-8 pr-3 text-xs text-white"
                        />
                      </div>
                      <div className="flex items-center gap-1.5">
                        {[
                          { id: '' as const, label: `All CBSE (${pwCatalogTotal})` },
                          { id: '10' as const, label: `CBSE 10th (${pwCatalogClass10Total})` },
                          { id: '9' as const, label: `CBSE 9th (${pwCatalogClass9Total})` },
                        ].map((pill) => (
                          <button
                            key={pill.id || 'all'}
                            type="button"
                            onClick={() => setPwCatalogClassFilter(pill.id)}
                            className={`px-3 h-9 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
                              pwCatalogClassFilter === pill.id
                                ? 'bg-amber-500 text-zinc-950 border-amber-500'
                                : 'bg-[#09090b] text-zinc-300 border-white/10 hover:border-white/25'
                            }`}
                          >
                            {pill.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {pwCatalogError && (
                      <p className="text-xs text-rose-300">{pwCatalogError}</p>
                    )}

                    {pwCatalogLoading ? (
                      <div className="py-5 flex items-center justify-center gap-2 text-xs text-zinc-400">
                        <Loader2 className="w-4 h-4 animate-spin text-amber-400" />
                        Fetching Class 9th &amp; 10th batches from API...
                      </div>
                    ) : pwCatalogList.length === 0 ? (
                      <p className="text-xs text-zinc-500 py-4 text-center">
                        No matching Class 9th or Class 10th batches found for your filter.
                      </p>
                    ) : (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-60 overflow-y-auto pr-1">
                        {pwCatalogList.map((b) => {
                          const isSyncing = pwUpdatingItemId === `cat-${b.id}`;
                          return (
                            <div
                              key={b.id}
                              className="rounded-xl bg-[#0b0b0f] border border-white/[0.07] px-3 py-2.5 flex items-center justify-between gap-2.5"
                            >
                              <div className="min-w-0">
                                <p className="text-xs font-semibold text-white truncate">{b.name}</p>
                                <p className="text-[10px] text-zinc-400 truncate mt-0.5">
                                  <span className="text-amber-300 font-semibold">{b.className || 'Class 9th/10th'}</span>
                                  {b.language ? ` · ${b.language}` : ''} · <span className="font-mono">{b.id}</span>
                                </p>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  disabled={pwUpdatingItemId === `studio-${b.id}`}
                                  onClick={() => void handleOpenCatalogBatchInStudio(b)}
                                  className="px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 disabled:opacity-60 text-[11px] font-semibold text-zinc-200 cursor-pointer whitespace-nowrap"
                                >
                                  {pwUpdatingItemId === `studio-${b.id}` ? 'Opening...' : 'Manage'}
                                </button>
                                <button
                                  type="button"
                                  disabled={isSyncing}
                                  onClick={() => void runPwImport(b.id, '', '', `cat-${b.id}`)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-[11px] font-bold text-zinc-950 cursor-pointer whitespace-nowrap"
                                >
                                  <RefreshCw className={`w-3 h-3 ${isSyncing ? 'animate-spin' : ''}`} />
                                  {isSyncing ? 'Loading...' : 'Load All'}
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* A. Single Batch / Subject / Stream Importer */}
                  <div className="rounded-2xl bg-[#141419] border border-white/[0.08] p-5 space-y-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <h3 className="text-sm font-semibold text-white">
                          Single Batch / Subject &amp; Stream Importer
                        </h3>
                        <p className="text-xs text-zinc-400 mt-0.5">
                          Targets <span className="font-mono text-zinc-300">{pwV2BaseUrl}</span> plus companion details, paginated chapters/contents, schedule PDFs &amp; video stream endpoints.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void runPwImport(pwBatchId, pwSubjectId, pwChildId)}
                        disabled={pwImporting}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-zinc-950 text-xs font-bold transition-colors whitespace-nowrap cursor-pointer"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${pwImporting ? 'animate-spin' : ''}`} />
                        {pwImporting ? 'Importing...' : 'Import Batch'}
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-[11px] text-zinc-400 mb-1">Batch ID *</label>
                        <input
                          type="text"
                          value={pwBatchId}
                          onChange={(e) => setPwBatchId(e.target.value)}
                          placeholder="6b0164724ccb8d05f6644d1d"
                          className="w-full h-9 rounded-lg bg-[#09090b] border border-white/10 focus:border-amber-500/60 focus:outline-none px-3 text-xs font-mono text-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-zinc-400 mb-1">Subject ID (optional for all subjects)</label>
                        <input
                          type="text"
                          value={pwSubjectId}
                          onChange={(e) => setPwSubjectId(e.target.value)}
                          placeholder="6b020937775ff7934ada5124"
                          className="w-full h-9 rounded-lg bg-[#09090b] border border-white/10 focus:border-amber-500/60 focus:outline-none px-3 text-xs font-mono text-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-zinc-400 mb-1">Lecture / Child ID (optional)</label>
                        <input
                          type="text"
                          value={pwChildId}
                          onChange={(e) => setPwChildId(e.target.value)}
                          placeholder="6b0ec7a568fe30ed765e28a2"
                          className="w-full h-9 rounded-lg bg-[#09090b] border border-white/10 focus:border-amber-500/60 focus:outline-none px-3 text-xs font-mono text-white"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] text-zinc-400 mb-1">Default Chapter Label (direct video import)</label>
                        <input
                          type="text"
                          value={pwChapterName}
                          onChange={(e) => setPwChapterName(e.target.value)}
                          placeholder="Core Lectures"
                          className="w-full h-9 rounded-lg bg-[#09090b] border border-white/10 focus:border-amber-500/60 focus:outline-none px-3 text-xs text-white"
                        />
                      </div>
                      <div>
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <label className="block text-[11px] text-zinc-400">
                            PW Auth Token (for protected topics &amp; fallback streams)
                          </label>
                          {pwServerTokenConfigured && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-semibold text-emerald-300">
                              <ShieldCheck className="w-3 h-3" />
                              Server Token Active
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5">
                          <input
                            type="password"
                            value={pwUpstreamToken}
                            onChange={(e) => setPwUpstreamToken(e.target.value)}
                            placeholder={
                              pwServerTokenConfigured
                                ? 'Saved on server (paste new token to replace)'
                                : 'Paste active Bearer token if upstream returns 401'
                            }
                            className="flex-1 h-9 rounded-lg bg-[#09090b] border border-white/10 focus:border-amber-500/60 focus:outline-none px-3 text-xs text-white"
                          />
                          <button
                            type="button"
                            disabled={pwServerTokenSaving || !pwUpstreamToken.trim()}
                            onClick={() => void handleSavePwServerToken(false)}
                            className="h-9 px-3 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 disabled:opacity-50 text-[11px] font-semibold text-emerald-300 cursor-pointer whitespace-nowrap"
                          >
                            {pwServerTokenSaving ? 'Saving...' : 'Save Token'}
                          </button>
                          {pwServerTokenConfigured && (
                            <button
                              type="button"
                              disabled={pwServerTokenSaving}
                              onClick={() => void handleSavePwServerToken(true)}
                              className="h-9 px-2.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/25 text-[11px] text-rose-300 cursor-pointer whitespace-nowrap"
                              title="Clear saved server token"
                            >
                              Clear
                            </button>
                          )}
                        </div>
                        {pwServerTokenMsg && (
                          <p className="text-[11px] text-emerald-300 mt-1">{pwServerTokenMsg}</p>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5">
                      <button
                        type="button"
                        onClick={() => void runPwImport(pwBatchId, pwSubjectId, pwChildId)}
                        disabled={pwImporting}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white/[0.07] hover:bg-white/[0.12] border border-white/10 disabled:opacity-60 text-xs font-semibold text-white transition-colors cursor-pointer"
                      >
                        <Database className="w-3.5 h-3.5 text-amber-400" />
                        Fetch &amp; Import Batch
                      </button>
                      <button
                        type="button"
                        onClick={() => void loadPwBatchSubjectsForAdmin(pwBatchId)}
                        disabled={pwBatchSubjectsLoading || !pwBatchId.trim()}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 disabled:opacity-60 text-xs font-semibold text-zinc-200 transition-colors cursor-pointer"
                      >
                        <BookOpen className="w-3.5 h-3.5 text-amber-400" />
                        {pwBatchSubjectsLoading ? 'Loading Subjects...' : 'Load Batch Subjects'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setPwBatchId('6b0164724ccb8d05f6644d1d');
                          setPwSubjectId('6b020937775ff7934ada5124');
                          setPwChildId('6b0ec7a568fe30ed765e28a2');
                        }}
                        className="px-3 py-2 rounded-xl bg-white/[0.03] hover:bg-white/[0.08] border border-white/[0.06] text-[11px] text-zinc-300 cursor-pointer"
                      >
                        Fill Sample IDs
                      </button>
                    </div>

                    {pwSelectedBatchSubjects.length > 0 && (
                      <div className="rounded-xl bg-[#0b0b0f] border border-white/[0.07] p-3 space-y-2">
                        <p className="text-[11px] font-semibold text-zinc-300">
                          Batch Subjects ({pwSelectedBatchSubjects.length}) — click to pick Subject ID:
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {pwSelectedBatchSubjects.map((sub) => {
                            const active = pwSubjectId === sub.subjectId;
                            return (
                              <button
                                key={sub.subjectId}
                                type="button"
                                onClick={() => {
                                  setPwSubjectId(sub.subjectId);
                                }}
                                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer ${
                                  active
                                    ? 'bg-amber-500 text-zinc-950 border-amber-500 font-bold'
                                    : 'bg-white/[0.04] hover:bg-amber-500/15 border-white/[0.08] text-zinc-200'
                                }`}
                              >
                                <BookOpen className="w-3 h-3" />
                                {sub.name}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Import Report */}
                    {pwReport && (
                      <div className="rounded-xl bg-[#0b0b0f] border border-white/[0.08] p-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                            <span className="text-xs font-semibold text-white">
                              Import &amp; Update Report ({pwReport.timestamp})
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold tabular-nums">
                            <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300">
                              Imported: {pwReport.importedCount}
                            </span>
                            <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-300">
                              Updated: {pwReport.updatedCount}
                            </span>
                            <span className="px-2 py-0.5 rounded bg-white/[0.07] text-zinc-300">
                              Skipped/Dup: {pwReport.skippedCount}
                            </span>
                            <span className="px-2 py-0.5 rounded bg-rose-500/15 text-rose-300">
                              Failed: {pwReport.failedCount}
                            </span>
                          </div>
                        </div>

                        {pwReport.notes.length > 0 && (
                          <div className="space-y-1 text-[11px] text-amber-200/90 bg-amber-500/10 border border-amber-500/20 rounded-lg p-2.5">
                            {pwReport.notes.map((note, idx) => (
                              <p key={idx}>{note}</p>
                            ))}
                          </div>
                        )}

                        {pwReport.items.length > 0 && (
                          <div className="max-h-56 overflow-y-auto space-y-1.5 pr-1">
                            {pwReport.items.map((item, idx) => (
                              <div
                                key={`${item.category}-${item.id}-${idx}`}
                                className="flex items-center justify-between gap-2 text-xs px-2.5 py-1.5 rounded-lg bg-white/[0.03] border border-white/[0.05]"
                              >
                                <div className="min-w-0">
                                  <span className="font-medium text-white truncate block">
                                    [{item.category.toUpperCase()}] {item.label}
                                  </span>
                                  <span className="text-[11px] text-zinc-400 block truncate">
                                    {item.detail}
                                  </span>
                                </div>
                                <span
                                  className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase shrink-0 ${
                                    item.status === 'imported'
                                      ? 'bg-emerald-500/20 text-emerald-300'
                                      : item.status === 'updated'
                                        ? 'bg-amber-500/20 text-amber-300'
                                        : item.status === 'failed'
                                          ? 'bg-rose-500/20 text-rose-300'
                                          : 'bg-white/10 text-zinc-300'
                                  }`}
                                >
                                  {item.status}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* B. Database Summary & Quick Sync */}
                  <div className="rounded-2xl bg-[#141419] border border-white/[0.08] p-4 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h4 className="text-xs font-semibold text-zinc-200 uppercase tracking-wider">
                        Firestore Database ({pwBatches.length} Batches · {pwSubjects.length} Subjects · {pwChapters.length} Chapters · {pwContents.length} Items)
                      </h4>
                      <p className="text-[11px] text-zinc-400 mt-0.5">
                        All imported batches, chapters, videos, Notes, and DPPs stay permanently saved in Firestore. Manual edits are preserved automatically.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleBulkUpdateSyncedPwBatches()}
                      disabled={pwBulkUpdating}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 disabled:opacity-50 text-xs font-semibold text-amber-300 cursor-pointer whitespace-nowrap"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${pwBulkUpdating ? 'animate-spin' : ''}`} />
                      {pwBulkUpdating ? 'Syncing All...' : 'UPDATE FROM PW API'}
                    </button>
                  </div>
                </div>
              )}

              {activeTab === 'nt-live' && (
                <div className="space-y-5">
                  {ntLiveErr && (
                    <div className="rounded-xl bg-rose-500/15 border border-rose-500/30 px-4 py-2.5 text-xs text-rose-300 flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{ntLiveErr}</span>
                    </div>
                  )}
                  {ntLiveMsg && (
                    <div className="rounded-xl bg-emerald-500/15 border border-emerald-500/30 px-4 py-2.5 text-xs text-emerald-300 flex items-start gap-2">
                      <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{ntLiveMsg}</span>
                    </div>
                  )}

                  {/* Currently Ticked Live Section Videos */}
                  <div className="rounded-2xl bg-[#141419] border border-rose-500/30 p-5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                          <Radio className="w-4 h-4 text-rose-400" />
                          Selected Videos Shown in LIVE Section ({ntLiveVideos.filter((v) => v.enabled).length})
                        </h3>
                        <p className="text-xs text-zinc-400 mt-0.5">
                          Tick any lecture video in Class 10th Abhay Batch 2027 below to display it immediately in the Live Classes section.
                        </p>
                      </div>
                    </div>

                    {ntLiveVideos.filter((v) => v.enabled).length === 0 ? (
                      <div className="rounded-xl bg-[#0b0b0f] border border-dashed border-white/10 p-5 text-center text-xs text-zinc-400">
                        No videos ticked yet. Browse folders below and tick any video to show it in LIVE Section.
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-52 overflow-y-auto pr-1">
                        {ntLiveVideos
                          .filter((v) => v.enabled)
                          .map((lv) => (
                            <div
                              key={lv.id}
                              className="rounded-xl bg-[#0b0b0f] border border-white/[0.07] p-2.5 flex items-center justify-between gap-2.5"
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                <div className="w-16 aspect-video rounded-lg bg-[#181822] overflow-hidden shrink-0">
                                  {lv.thumbnail ? (
                                    <img
                                      src={lv.thumbnail}
                                      alt={lv.title}
                                      referrerPolicy="no-referrer"
                                      className="w-full h-full object-cover"
                                    />
                                  ) : (
                                    <div className="w-full h-full flex items-center justify-center text-rose-400">
                                      <Radio className="w-4 h-4" />
                                    </div>
                                  )}
                                </div>
                                <div className="min-w-0">
                                  <p className="text-xs font-semibold text-white line-clamp-1">{lv.title}</p>
                                  <p className="text-[11px] text-zinc-400 truncate mt-0.5 tabular-nums">
                                    {lv.subjectName ? `${lv.subjectName} · ` : ''}
                                    {lv.durationSec > 0 ? formatClockDuration(lv.durationSec) : 'LIVE'}
                                  </p>
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() => void deleteNtLiveVideo(lv.id)}
                                className="px-2.5 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-[11px] font-semibold text-rose-300 cursor-pointer shrink-0"
                              >
                                Untick
                              </button>
                            </div>
                          ))}
                      </div>
                    )}
                  </div>

                  {/* Admin View Batch & Folder Video Picker */}
                  <div className="rounded-2xl bg-[#141419] border border-white/[0.08] p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-semibold text-white">
                          Admin View — Browse 10th Abhay Batch 2027 &amp; Tick Videos
                        </h3>
                        <p className="text-xs text-zinc-400">
                          Open subject folders and tick the checkbox next to any video lecture to publish it to LIVE Section.
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={ntLiveBatchSearch}
                        onChange={(e) => setNtLiveBatchSearch(e.target.value)}
                        placeholder="Search Next Topper batch (e.g. Abhay)..."
                        className="flex-1 min-w-[200px] h-9 rounded-lg bg-[#09090b] border border-white/10 focus:border-rose-400/60 focus:outline-none px-3 text-xs text-white"
                      />
                      <button
                        type="button"
                        disabled={ntLiveBatchesLoading}
                        onClick={() => void loadNtLiveBatches(ntLiveBatchSearch, false)}
                        className="h-9 px-3.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-bold cursor-pointer shrink-0"
                      >
                        {ntLiveBatchesLoading ? 'Loading...' : 'Find Batch'}
                      </button>
                    </div>

                    {ntLiveBatches.length > 0 && (
                      <div className="flex flex-wrap gap-2">
                        {ntLiveBatches.map((b) => {
                          const isSelected = ntLiveSelectedBatchId === b.id;
                          const isAbhay = isAbhay10th2027Batch(b.title);
                          return (
                            <button
                              key={b.id}
                              type="button"
                              onClick={() => void selectNtLiveBatch(b.id, b.title)}
                              className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                                isSelected
                                  ? 'bg-rose-600 text-white border-rose-400'
                                  : isAbhay
                                    ? 'bg-amber-500/15 border-amber-400/40 text-amber-200 hover:bg-amber-500/25'
                                    : 'bg-[#0b0b0f] border-white/10 text-zinc-300 hover:text-white'
                              }`}
                            >
                              {b.title}
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {ntLiveSelectedBatchId && (
                      <div className="pt-3 border-t border-white/[0.07] space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5 text-xs text-zinc-400">
                            <span className="text-white font-semibold">{ntLiveSelectedBatchTitle}</span>
                            {ntLiveFolderStack.slice(1).map((f) => (
                              <span key={f.id} className="text-amber-300">
                                › {f.title}
                              </span>
                            ))}
                          </div>
                          {ntLiveFolderStack.length > 1 && ntLiveTabId && (
                            <button
                              type="button"
                              onClick={() => {
                                const next = ntLiveFolderStack.slice(0, -1);
                                setNtLiveFolderStack(next);
                                const prev = next[next.length - 1];
                                void loadNtLiveFolder(ntLiveSelectedBatchId, ntLiveTabId, prev.id);
                              }}
                              className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-semibold text-white cursor-pointer"
                            >
                              Back Folder
                            </button>
                          )}
                        </div>

                        {ntLiveContentLoading ? (
                          <div className="py-6 flex items-center justify-center gap-2 text-xs text-zinc-400">
                            <Loader2 className="w-4 h-4 animate-spin text-rose-400" />
                            Loading subjects &amp; lectures...
                          </div>
                        ) : ntLiveItems.length === 0 ? (
                          <p className="text-xs text-zinc-500 py-4 text-center">
                            No items inside this folder.
                          </p>
                        ) : (
                          <div className="space-y-1.5 max-h-80 overflow-y-auto pr-1">
                            {ntLiveItems.map((it) => {
                              const isFolder = it.type === 'folder';
                              const isVideo =
                                !isFolder && (it.fileType === 2 || it.contentType === 2);
                              const docId = buildNtLiveVideoDocId(ntLiveSelectedBatchId, it.entityId);
                              const isTicked = ntLiveVideos.some((v) => v.id === docId && v.enabled);
                              const isBusy = ntLiveBusyEntityId === it.entityId;

                              if (isFolder) {
                                return (
                                  <button
                                    key={`lv-f-${it.entityId}`}
                                    type="button"
                                    onClick={() => {
                                      if (!ntLiveTabId) return;
                                      setNtLiveFolderStack((prev) => [
                                        ...prev,
                                        { id: it.entityId, title: it.title },
                                      ]);
                                      void loadNtLiveFolder(ntLiveSelectedBatchId, ntLiveTabId, it.entityId);
                                    }}
                                    className="w-full rounded-xl bg-[#0b0b0f] hover:bg-[#171720] border border-white/[0.07] px-3.5 py-2.5 flex items-center justify-between gap-2 text-left cursor-pointer"
                                  >
                                    <div className="flex items-center gap-2.5 min-w-0">
                                      <Folder className="w-4 h-4 text-amber-400 shrink-0" />
                                      <span className="text-xs font-semibold text-amber-200 truncate">
                                        {it.title}
                                      </span>
                                    </div>
                                    <span className="text-[11px] text-zinc-400 shrink-0">Open Folder ›</span>
                                  </button>
                                );
                              }

                              if (!isVideo) return null;

                              return (
                                <button
                                  key={`lv-v-${it.entityId}`}
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleToggleNtLiveVideo(it)}
                                  className={`w-full rounded-xl border px-3.5 py-2.5 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
                                    isTicked
                                      ? 'bg-rose-500/12 border-rose-400/50'
                                      : 'bg-[#0b0b0f] hover:bg-[#15151d] border-white/[0.07]'
                                  }`}
                                >
                                  <div className="flex items-center gap-3 min-w-0">
                                    <span
                                      className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 ${
                                        isTicked
                                          ? 'bg-rose-500 border-rose-400 text-white'
                                          : 'bg-[#14141c] border-white/25 text-transparent'
                                      }`}
                                    >
                                      {isBusy ? (
                                        <Loader2 className="w-3.5 h-3.5 animate-spin text-white" />
                                      ) : (
                                        <Check className="w-3.5 h-3.5" />
                                      )}
                                    </span>
                                    {it.thumbnail && (
                                      <img
                                        src={it.thumbnail}
                                        alt={it.title}
                                        referrerPolicy="no-referrer"
                                        className="w-16 aspect-video rounded-md object-cover bg-[#181822] shrink-0"
                                      />
                                    )}
                                    <div className="min-w-0">
                                      <p className="text-xs font-semibold text-white line-clamp-1">
                                        {it.title}
                                      </p>
                                      <p className="text-[11px] text-zinc-400 mt-0.5 tabular-nums">
                                        {it.durationSec > 0 ? formatClockDuration(it.durationSec) : 'Video'}
                                      </p>
                                    </div>
                                  </div>

                                  <span
                                    className={`px-2.5 py-1 rounded-lg text-[10px] font-bold shrink-0 ${
                                      isTicked
                                        ? 'bg-rose-500 text-white'
                                        : 'bg-white/[0.06] text-zinc-300'
                                    }`}
                                  >
                                    {isTicked ? 'LIVE ON' : 'Tick for Live'}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {activeTab === 'verification' && (
                <div className="space-y-5">
                  {verifyErrorMsg && (
                    <div className="rounded-xl bg-rose-500/15 border border-rose-500/30 px-4 py-2.5 text-xs text-rose-300 flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{verifyErrorMsg}</span>
                    </div>
                  )}
                  {verifyFeedback && (
                    <div className="rounded-xl bg-emerald-500/15 border border-emerald-500/30 px-4 py-2.5 text-xs text-emerald-300 flex items-start gap-2">
                      <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{verifyFeedback}</span>
                    </div>
                  )}

                  {/* A. Global Master Control & Timer Configuration (Minutes / Hours / Days) */}
                  <div className="rounded-2xl bg-[#141419] border border-amber-500/25 p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h3 className="text-sm font-semibold text-white">
                          Master Verification System (Videos, Notes &amp; DPPs)
                        </h3>
                        <p className="text-xs text-zinc-400 mt-0.5">
                          When ON, verification applies strictly to the Batches, Subjects, Videos, Notes or DPPs selected below.
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={verifySaving}
                        onClick={() =>
                          void handleUpdateVerifySettings({
                            globalEnabled: !verificationSettings.globalEnabled,
                          })
                        }
                        className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
                          verificationSettings.globalEnabled
                            ? 'bg-emerald-500 text-zinc-950 hover:bg-emerald-400'
                            : 'bg-white/10 text-zinc-300 hover:bg-white/15'
                        }`}
                      >
                        {verificationSettings.globalEnabled ? (
                          <>
                            <Lock className="w-3.5 h-3.5" />
                            GLOBAL ON
                          </>
                        ) : (
                          <>
                            <Unlock className="w-3.5 h-3.5" />
                            GLOBAL OFF
                          </>
                        )}
                      </button>
                    </div>

                    <div className="pt-3 border-t border-white/[0.07] flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <p className="text-xs font-semibold text-zinc-200">
                          Protection Mode for Unlisted Items
                        </p>
                        <p className="text-[11px] text-zinc-400">
                          Recommended: &ldquo;Only Selected Targets&rdquo; so unlisted batches/content open directly.
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={verifySaving}
                        onClick={() =>
                          void handleUpdateVerifySettings({
                            defaultBatchEnabled: !verificationSettings.defaultBatchEnabled,
                          })
                        }
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer ${
                          verificationSettings.defaultBatchEnabled
                            ? 'bg-amber-500/15 border-amber-400/40 text-amber-300'
                            : 'bg-emerald-500/15 border-emerald-400/35 text-emerald-300'
                        }`}
                      >
                        {verificationSettings.defaultBatchEnabled
                          ? 'Mode: All Batches Protected'
                          : 'Mode: Only Selected Targets'}
                      </button>
                    </div>

                    {/* Timer System: Minutes / Hours / Days */}
                    <div className="pt-3 border-t border-white/[0.07] space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Clock className="w-4 h-4 text-amber-400" />
                          <span className="text-xs font-semibold text-white">
                            Password Validity Timer
                          </span>
                        </div>
                        <span className="text-xs font-semibold text-amber-300 tabular-nums">
                          Current: {formatDurationLabel(verificationSettings.durationMinutes)}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {[
                          { label: '15 Min', mins: 15 },
                          { label: '1 Hour', mins: 60 },
                          { label: '6 Hours', mins: 360 },
                          { label: '12 Hours', mins: 720 },
                          { label: '1 Day (24h)', mins: 1440 },
                          { label: '7 Days', mins: 10080 },
                          { label: '10 Days', mins: 14400 },
                        ].map((preset) => (
                          <button
                            key={preset.mins}
                            type="button"
                            disabled={verifySaving}
                            onClick={() => void handleUpdateVerifySettings({ durationMinutes: preset.mins })}
                            className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer transition-colors ${
                              verificationSettings.durationMinutes === preset.mins
                                ? 'bg-amber-500 text-zinc-950 border-amber-400'
                                : 'bg-white/[0.04] border-white/10 text-zinc-300 hover:bg-white/[0.09]'
                            }`}
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[11px] text-zinc-400">Custom Duration:</span>
                        <input
                          type="number"
                          min={1}
                          max={525600}
                          value={customDurationVal}
                          onChange={(e) => setCustomDurationVal(e.target.value)}
                          className="w-24 h-8 rounded-lg bg-[#09090b] border border-white/10 px-2.5 text-xs text-white tabular-nums"
                        />
                        <select
                          value={customDurationUnit}
                          onChange={(e) => {
                            const val = e.target.value;
                            setCustomDurationUnit(
                              val === 'days' ? 'days' : val === 'hours' ? 'hours' : 'minutes'
                            );
                          }}
                          className="h-8 rounded-lg bg-[#09090b] border border-white/10 px-2 text-xs text-white"
                        >
                          <option value="minutes">Minutes</option>
                          <option value="hours">Hours</option>
                          <option value="days">Days</option>
                        </select>
                        <button
                          type="button"
                          disabled={verifySaving}
                          onClick={() => void handleApplyCustomTimer()}
                          className="h-8 px-3 rounded-lg bg-white/[0.08] hover:bg-white/[0.15] border border-white/10 text-xs font-semibold text-white cursor-pointer"
                        >
                          Apply Timer
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* B. Granular Batch, Subject, Video, Notes & DPP Verification Controls */}
                  <div className="rounded-2xl bg-[#141419] border border-white/[0.08] p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h4 className="text-xs font-semibold text-amber-400 uppercase tracking-wider">
                          Selective Batch / Subject / Video / Notes / DPP Protection
                        </h4>
                        <p className="text-[11px] text-zinc-400 mt-0.5">
                          Choose exactly which Batches, Subjects, Videos, Notes, or DPPs require password verification.
                        </p>
                      </div>
                      <div className="flex items-center gap-1 p-1 rounded-xl bg-[#09090b] border border-white/10">
                        {(
                          [
                            { id: 'pw', label: 'PW Batches' },
                            { id: 'nt', label: 'Next Topper' },
                            { id: 'manual', label: 'Custom ID' },
                          ] as const
                        ).map((tab) => (
                          <button
                            key={tab.id}
                            type="button"
                            onClick={() => {
                              setScopePickerPortal(tab.id);
                              if (tab.id === 'nt' && ntPickerBatches.length === 0) {
                                void loadNtPickerBatches('');
                              }
                            }}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer transition-colors ${
                              scopePickerPortal === tab.id
                                ? 'bg-amber-500 text-zinc-950'
                                : 'text-zinc-400 hover:text-white'
                            }`}
                          >
                            {tab.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {scopePickerPortal === 'pw' && (
                      <div className="space-y-3 rounded-xl bg-[#0b0b0f] border border-white/[0.06] p-3.5">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <label className="block text-[11px] text-zinc-400 mb-1">1. Select PW Batch</label>
                            <div className="flex gap-2">
                              <select
                                value={pickerPwBatchId}
                                onChange={(e) => {
                                  setPickerPwBatchId(e.target.value);
                                  setPickerPwSubjectId('');
                                }}
                                className="flex-1 h-9 rounded-lg bg-[#141419] border border-white/10 px-2.5 text-xs text-white"
                              >
                                <option value="">-- Choose Batch --</option>
                                {pwBatches
                                  .filter(
                                    (b) =>
                                      b.source === 'manual' ||
                                      classifyPwClass9Or10(b) !== null ||
                                      verificationBatchRules.some((r) => r.batchId === b.id) ||
                                      verificationScopeRules.some((r) => r.batchId === b.id)
                                  )
                                  .map((b) => (
                                    <option key={b.id} value={b.id}>
                                      {b.name}
                                      {b.className ? ` (${b.className})` : ''}
                                    </option>
                                  ))}
                              </select>
                              {pickerPwBatchId && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const bObj = pwBatches.find((b) => b.id === pickerPwBatchId);
                                    const existingRule = verificationScopeRules.find(
                                      (r) => r.id === buildScopeDocId('batch', pickerPwBatchId)
                                    );
                                    void handleSetScopeRule({
                                      scopeType: 'batch',
                                      portal: 'pw',
                                      batchId: pickerPwBatchId,
                                      contentKind: 'batch',
                                      targetLabel: bObj?.name || pickerPwBatchId,
                                      enabled: !(existingRule?.enabled ?? false),
                                    });
                                  }}
                                  className="px-3 h-9 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 text-[11px] font-bold cursor-pointer shrink-0"
                                >
                                  Toggle Batch
                                </button>
                              )}
                            </div>
                          </div>

                          <div>
                            <label className="block text-[11px] text-zinc-400 mb-1">2. Select Subject (Optional)</label>
                            <div className="flex gap-2">
                              <select
                                value={pickerPwSubjectId}
                                onChange={(e) => setPickerPwSubjectId(e.target.value)}
                                disabled={!pickerPwBatchId}
                                className="flex-1 h-9 rounded-lg bg-[#141419] border border-white/10 px-2.5 text-xs text-white disabled:opacity-50"
                              >
                                <option value="">-- All Subjects in Batch --</option>
                                {pwSubjects
                                  .filter((s) => s.batchId === pickerPwBatchId)
                                  .map((s) => (
                                    <option key={s.id} value={s.subjectId}>
                                      {s.name}
                                    </option>
                                  ))}
                              </select>
                              {pickerPwBatchId && pickerPwSubjectId && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const sObj = pwSubjects.find(
                                      (s) => s.batchId === pickerPwBatchId && s.subjectId === pickerPwSubjectId
                                    );
                                    const existingRule = verificationScopeRules.find(
                                      (r) =>
                                        r.id === buildScopeDocId('subject', pickerPwBatchId, pickerPwSubjectId)
                                    );
                                    void handleSetScopeRule({
                                      scopeType: 'subject',
                                      portal: 'pw',
                                      batchId: pickerPwBatchId,
                                      subjectId: pickerPwSubjectId,
                                      contentKind: 'subject',
                                      targetLabel: sObj?.name || pickerPwSubjectId,
                                      enabled: !(existingRule?.enabled ?? false),
                                    });
                                  }}
                                  className="px-3 h-9 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-amber-300 text-[11px] font-bold cursor-pointer shrink-0"
                                >
                                  Toggle Subject
                                </button>
                              )}
                            </div>
                          </div>
                        </div>

                        {pickerPwBatchId && (
                          <div className="space-y-1.5 max-h-52 overflow-y-auto pr-1 pt-1">
                            <p className="text-[11px] text-zinc-400">
                              Individual Videos, Notes &amp; DPPs in Selection:
                            </p>
                            {pwContents
                              .filter(
                                (c) =>
                                  c.batchId === pickerPwBatchId &&
                                  (!pickerPwSubjectId || c.subjectId === pickerPwSubjectId)
                              )
                              .slice(0, 60)
                              .map((item) => {
                                const cId = item.childId || item.id;
                                const ruleId = buildScopeDocId('content', pickerPwBatchId, cId);
                                const rule = verificationScopeRules.find((r) => r.id === ruleId);
                                const kind: VerificationContentKind =
                                  item.contentType === 'video'
                                    ? 'video'
                                    : item.contentType === 'note'
                                      ? 'note'
                                      : item.contentType === 'dpp'
                                        ? 'dpp'
                                        : 'other';

                                return (
                                  <div
                                    key={item.id}
                                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#141419] border border-white/[0.06]"
                                  >
                                    <div className="min-w-0">
                                      <p className="text-xs font-medium text-white truncate">
                                        [{item.contentType.toUpperCase()}] {item.title}
                                      </p>
                                      <p className="text-[10px] text-zinc-500 font-mono truncate">
                                        {item.chapterName || 'Lecture'} · {cId}
                                      </p>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void handleSetScopeRule({
                                          scopeType: 'content',
                                          portal: 'pw',
                                          batchId: pickerPwBatchId,
                                          subjectId: item.subjectId,
                                          contentId: cId,
                                          contentKind: kind,
                                          targetLabel: item.title,
                                          enabled: !(rule?.enabled ?? false),
                                        })
                                      }
                                      className={`px-2.5 py-1 rounded-md text-[10px] font-bold cursor-pointer shrink-0 ${
                                        rule?.enabled
                                          ? 'bg-amber-500 text-zinc-950'
                                          : 'bg-white/[0.07] text-zinc-300 hover:bg-white/[0.14]'
                                      }`}
                                    >
                                      {rule?.enabled ? 'Protected ON' : 'Protect'}
                                    </button>
                                  </div>
                                );
                              })}
                          </div>
                        )}
                      </div>
                    )}

                    {scopePickerPortal === 'nt' && (
                      <div className="space-y-3 rounded-xl bg-[#0b0b0f] border border-white/[0.06] p-3.5">
                        <div className="flex flex-wrap gap-2">
                          <div className="relative flex-1 min-w-[180px]">
                            <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                            <input
                              type="text"
                              value={ntPickerSearch}
                              onChange={(e) => setNtPickerSearch(e.target.value)}
                              placeholder="Search Next Topper batches..."
                              className="w-full h-9 rounded-lg bg-[#141419] border border-white/10 pl-8 pr-2.5 text-xs text-white"
                            />
                          </div>
                          <button
                            type="button"
                            disabled={ntPickerLoading}
                            onClick={() => void loadNtPickerBatches(ntPickerSearch)}
                            className="h-9 px-3 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-bold cursor-pointer shrink-0"
                          >
                            {ntPickerLoading ? 'Loading...' : 'Load NT Batches'}
                          </button>
                        </div>

                        {ntPickerBatches.length > 0 && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-40 overflow-y-auto pr-1">
                            {ntPickerBatches.map((nb) => {
                              const ntKey = `nt_${nb.id}`;
                              const ruleId = buildScopeDocId('batch', ntKey);
                              const rule = verificationScopeRules.find((r) => r.id === ruleId);
                              const selected = pickerNtBatchId === nb.id;
                              return (
                                <div
                                  key={nb.id}
                                  className={`rounded-lg border px-3 py-2 flex items-center justify-between gap-2 ${
                                    selected
                                      ? 'bg-indigo-500/15 border-indigo-400/50'
                                      : 'bg-[#141419] border-white/[0.07]'
                                  }`}
                                >
                                  <button
                                    type="button"
                                    onClick={() => void handleSelectNtBatchForPicker(nb.id, nb.title)}
                                    className="text-left min-w-0 flex-1 cursor-pointer"
                                  >
                                    <p className="text-xs font-semibold text-white truncate">{nb.title}</p>
                                    <p className="text-[10px] text-zinc-400 font-mono">
                                      {ntKey} · Browse Folders/Videos
                                    </p>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void handleSetScopeRule({
                                        scopeType: 'batch',
                                        portal: 'nt',
                                        batchId: ntKey,
                                        contentKind: 'batch',
                                        targetLabel: `NT: ${nb.title}`,
                                        enabled: !(rule?.enabled ?? false),
                                      })
                                    }
                                    className={`px-2.5 py-1 rounded-md text-[10px] font-bold cursor-pointer shrink-0 ${
                                      rule?.enabled
                                        ? 'bg-amber-500 text-zinc-950'
                                        : 'bg-white/[0.07] text-zinc-300'
                                    }`}
                                  >
                                    {rule?.enabled ? 'Batch ON' : 'Protect'}
                                  </button>
                                </div>
                              );
                            })}
                          </div>
                        )}

                        {pickerNtBatchId && (
                          <div className="pt-2 border-t border-white/[0.06] space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-1 text-[11px] text-zinc-400">
                                {pickerNtFolderStack.map((f, idx) => (
                                  <span key={`${f.id}-${idx}`} className="text-amber-300 font-medium">
                                    {idx > 0 ? ' › ' : ''}
                                    {f.title}
                                  </span>
                                ))}
                              </div>
                              {pickerNtFolderStack.length > 1 && pickerNtTabId && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const nextStack = pickerNtFolderStack.slice(0, -1);
                                    setPickerNtFolderStack(nextStack);
                                    const prevFolder = nextStack[nextStack.length - 1];
                                    void loadNtFolderForPicker(pickerNtBatchId, pickerNtTabId, prevFolder.id);
                                  }}
                                  className="px-2 py-1 rounded bg-white/10 text-[11px] text-white cursor-pointer"
                                >
                                  Up One Folder
                                </button>
                              )}
                            </div>

                            {pickerNtContentLoading ? (
                              <p className="text-xs text-zinc-400 py-2">Loading Next Topper folders &amp; items...</p>
                            ) : (
                              <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                                {pickerNtItems.map((it) => {
                                  const ntKey = `nt_${pickerNtBatchId}`;
                                  const isFolder = it.type === 'folder';
                                  const isVideo = it.fileType === 2 || it.contentType === 2;
                                  const isPdf = it.fileType === 1 || /pdf|note|dpp/i.test(it.title);
                                  const kind: VerificationContentKind = isFolder
                                    ? 'subject'
                                    : isVideo
                                      ? 'video'
                                      : isPdf
                                        ? 'note'
                                        : 'dpp';
                                  const sType: VerificationScopeType = isFolder ? 'subject' : 'content';
                                  const ruleId = buildScopeDocId(sType, ntKey, it.entityId);
                                  const rule = verificationScopeRules.find((r) => r.id === ruleId);

                                  return (
                                    <div
                                      key={`${it.type}-${it.entityId}`}
                                      className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-[#141419] border border-white/[0.06]"
                                    >
                                      <div className="flex items-center gap-2 min-w-0 flex-1">
                                        {isFolder ? (
                                          <Folder className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                                        ) : isVideo ? (
                                          <Video className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                                        ) : (
                                          <FileText className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                                        )}
                                        <button
                                          type="button"
                                          disabled={!isFolder}
                                          onClick={() => {
                                            if (!isFolder || !pickerNtTabId) return;
                                            setPickerNtFolderStack((prev) => [
                                              ...prev,
                                              { id: it.entityId, title: it.title },
                                            ]);
                                            void loadNtFolderForPicker(pickerNtBatchId, pickerNtTabId, it.entityId);
                                          }}
                                          className={`text-left text-xs truncate ${
                                            isFolder
                                              ? 'text-amber-200 hover:underline cursor-pointer font-semibold'
                                              : 'text-white'
                                          }`}
                                        >
                                          {it.title}
                                        </button>
                                      </div>

                                      <button
                                        type="button"
                                        onClick={() =>
                                          void handleSetScopeRule({
                                            scopeType: sType,
                                            portal: 'nt',
                                            batchId: ntKey,
                                            subjectId: isFolder ? it.entityId : undefined,
                                            contentId: isFolder ? undefined : it.entityId,
                                            contentKind: kind,
                                            targetLabel: `NT: ${it.title}`,
                                            enabled: !(rule?.enabled ?? false),
                                          })
                                        }
                                        className={`px-2.5 py-1 rounded-md text-[10px] font-bold cursor-pointer shrink-0 ${
                                          rule?.enabled
                                            ? 'bg-amber-500 text-zinc-950'
                                            : 'bg-white/[0.07] text-zinc-300'
                                        }`}
                                      >
                                        {rule?.enabled ? 'Protected ON' : 'Protect'}
                                      </button>
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    {scopePickerPortal === 'manual' && (
                      <div className="space-y-3 rounded-xl bg-[#0b0b0f] border border-white/[0.06] p-3.5">
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                          <div>
                            <label className="block text-[11px] text-zinc-400 mb-1">Portal</label>
                            <select
                              value={manualScopePortal}
                              onChange={(e) =>
                                setManualScopePortal(e.target.value === 'nt' ? 'nt' : 'pw')
                              }
                              className="w-full h-9 rounded-lg bg-[#141419] border border-white/10 px-2.5 text-xs text-white"
                            >
                              <option value="pw">PW Batches</option>
                              <option value="nt">Next Topper</option>
                            </select>
                          </div>
                          <div>
                            <label className="block text-[11px] text-zinc-400 mb-1">Rule Level</label>
                            <select
                              value={manualScopeType}
                              onChange={(e) => {
                                const val = e.target.value as VerificationScopeType;
                                setManualScopeType(val);
                                if (val === 'batch') setManualScopeKind('batch');
                                else if (val === 'subject') setManualScopeKind('subject');
                                else setManualScopeKind('video');
                              }}
                              className="w-full h-9 rounded-lg bg-[#141419] border border-white/10 px-2.5 text-xs text-white"
                            >
                              <option value="batch">Batch Level</option>
                              <option value="subject">Subject / Folder Level</option>
                              <option value="content">Video / Note / DPP Level</option>
                            </select>
                          </div>
                          <div>
                            <label className="block text-[11px] text-zinc-400 mb-1">Content Type</label>
                            <select
                              value={manualScopeKind}
                              onChange={(e) =>
                                setManualScopeKind(e.target.value as VerificationContentKind)
                              }
                              className="w-full h-9 rounded-lg bg-[#141419] border border-white/10 px-2.5 text-xs text-white"
                            >
                              <option value="batch">Batch</option>
                              <option value="subject">Subject / Folder</option>
                              <option value="video">Video</option>
                              <option value="note">Notes</option>
                              <option value="dpp">DPP</option>
                            </select>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                          <input
                            type="text"
                            value={manualScopeBatchId}
                            onChange={(e) => setManualScopeBatchId(e.target.value)}
                            placeholder="Batch ID (use nt_123 for Next Topper)"
                            className="h-9 rounded-lg bg-[#141419] border border-white/10 px-2.5 text-xs font-mono text-white"
                          />
                          <input
                            type="text"
                            value={manualScopeSubOrContentId}
                            onChange={(e) => setManualScopeSubOrContentId(e.target.value)}
                            disabled={manualScopeType === 'batch'}
                            placeholder="Subject ID or Video/Note/DPP ID"
                            className="h-9 rounded-lg bg-[#141419] border border-white/10 px-2.5 text-xs font-mono text-white disabled:opacity-50"
                          />
                          <div className="flex gap-2">
                            <input
                              type="text"
                              value={manualScopeLabel}
                              onChange={(e) => setManualScopeLabel(e.target.value)}
                              placeholder="Display Label"
                              className="flex-1 h-9 rounded-lg bg-[#141419] border border-white/10 px-2.5 text-xs text-white"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                if (!manualScopeBatchId.trim()) return;
                                void handleSetScopeRule({
                                  scopeType: manualScopeType,
                                  portal: manualScopePortal,
                                  batchId: manualScopeBatchId.trim(),
                                  subjectId:
                                    manualScopeType === 'subject'
                                      ? manualScopeSubOrContentId.trim()
                                      : undefined,
                                  contentId:
                                    manualScopeType === 'content'
                                      ? manualScopeSubOrContentId.trim()
                                      : undefined,
                                  contentKind: manualScopeKind,
                                  targetLabel:
                                    manualScopeLabel.trim() ||
                                    `${manualScopeKind.toUpperCase()} ${manualScopeSubOrContentId || manualScopeBatchId}`,
                                  enabled: true,
                                });
                              }}
                              className="h-9 px-3 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-bold cursor-pointer shrink-0"
                            >
                              Save ON
                            </button>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Quick legacy Batch ID add */}
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={customRuleBatchId}
                        onChange={(e) => setCustomRuleBatchId(e.target.value)}
                        placeholder="Quick Batch ID protect (e.g. 6b0164724ccb8d05f6644d1d or nt_249)"
                        className="flex-1 h-9 rounded-lg bg-[#09090b] border border-white/10 px-3 text-xs font-mono text-white"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          if (!customRuleBatchId.trim()) return;
                          void handleToggleBatchRule(customRuleBatchId.trim(), true);
                          setCustomRuleBatchId('');
                        }}
                        className="h-9 px-3.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-bold whitespace-nowrap cursor-pointer"
                      >
                        Protect Batch
                      </button>
                    </div>

                    {/* Active Scope & Batch Rules Registry */}
                    <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                      <p className="text-[11px] font-semibold text-zinc-300">
                        Configured Rules ({verificationScopeRules.length + verificationBatchRules.length})
                      </p>
                      {verificationScopeRules.length === 0 && verificationBatchRules.length === 0 ? (
                        <p className="text-xs text-zinc-500 py-3 text-center">
                          No specific targets locked yet. Use the PW / Next Topper picker above to protect any Batch, Subject, Video, Note, or DPP.
                        </p>
                      ) : (
                        <>
                          {verificationScopeRules.map((rule) => (
                            <div
                              key={rule.id}
                              className="rounded-xl bg-[#0b0b0f] border border-white/[0.06] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2"
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-300 text-[10px] font-bold uppercase">
                                    {rule.portal}
                                  </span>
                                  <span className="px-1.5 py-0.5 rounded bg-white/10 text-zinc-200 text-[10px] font-bold uppercase">
                                    {rule.contentKind}
                                  </span>
                                  <span className="text-xs font-semibold text-white truncate">
                                    {rule.targetLabel}
                                  </span>
                                </div>
                                <p className="text-[10px] text-zinc-500 font-mono truncate mt-0.5">
                                  Rule Key: {rule.id}
                                </p>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setCredBatchSelect(rule.id);
                                    setVerifyFeedback(`Selected scope "${rule.targetLabel}" in Credential form below.`);
                                  }}
                                  className="px-2.5 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-[10px] font-semibold text-amber-300 cursor-pointer"
                                >
                                  Assign Pass
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleSetScopeRule({
                                      scopeType: rule.scopeType,
                                      portal: rule.portal,
                                      batchId: rule.batchId,
                                      subjectId: rule.subjectId || undefined,
                                      contentId: rule.contentId || undefined,
                                      contentKind: rule.contentKind,
                                      targetLabel: rule.targetLabel,
                                      enabled: !rule.enabled,
                                    })
                                  }
                                  className={`px-3 py-1.5 rounded-lg text-[11px] font-bold cursor-pointer ${
                                    rule.enabled
                                      ? 'bg-amber-500 text-zinc-950'
                                      : 'bg-white/[0.06] text-zinc-300 border border-white/10'
                                  }`}
                                >
                                  {rule.enabled ? 'ON' : 'OFF'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteScopeRule(rule)}
                                  className="w-7 h-7 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 flex items-center justify-center text-rose-400 cursor-pointer"
                                  title="Remove verification rule"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          ))}

                          {verificationBatchRules.map((rule) => {
                            const batchObj = pwBatches.find((b) => b.id === rule.batchId);
                            const effectiveGlobal = isBatchVerificationRequired(
                              rule.batchId,
                              verificationSettings,
                              verificationBatchRules,
                              verificationScopeRules
                            );
                            return (
                              <div
                                key={rule.batchId}
                                className="rounded-xl bg-[#0b0b0f] border border-white/[0.06] px-3.5 py-2.5 flex items-center justify-between gap-3"
                              >
                                <div className="min-w-0">
                                  <p className="text-xs font-semibold text-white truncate">
                                    {batchObj?.name || `Batch ${rule.batchId}`}
                                  </p>
                                  <p className="text-[11px] text-zinc-400 font-mono truncate">
                                    {rule.batchId} · {effectiveGlobal ? 'Protected now' : 'Open right now'}
                                  </p>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => void handleToggleBatchRule(rule.batchId, !rule.enabled)}
                                  className={`px-3 py-1.5 rounded-lg text-[11px] font-bold cursor-pointer shrink-0 ${
                                    rule.enabled
                                      ? 'bg-amber-500 text-zinc-950'
                                      : 'bg-white/[0.06] text-zinc-300 border border-white/10'
                                  }`}
                                >
                                  {rule.enabled ? 'Rule: ON' : 'Rule: OFF'}
                                </button>
                              </div>
                            );
                          })}
                        </>
                      )}
                    </div>
                  </div>

                  {/* C. Batch Password Generator / Student Credentials Manager */}
                  <form
                    onSubmit={handleSaveCredential}
                    className="rounded-2xl bg-[#141419] border border-amber-500/25 p-5 space-y-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h4 className="text-xs font-semibold text-amber-400 uppercase tracking-wider flex items-center gap-1.5">
                          <KeyRound className="w-3.5 h-3.5" />
                          {editingCred
                            ? `Edit Pass: ${editingCred.studentName}`
                            : 'Batch Password Generator'}
                        </h4>
                        <p className="text-[11px] text-zinc-400 mt-0.5">
                          Select a Batch Name and click Generate Password — any locked batch unlocks when students enter it, and pausing immediately blocks &amp; kicks back active users.
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <div className="flex items-center gap-1 p-0.5 rounded-lg bg-[#09090b] border border-white/10">
                          <button
                            type="button"
                            onClick={() => setCredAuthMode('password_only')}
                            className={`px-2 py-1 rounded-md text-[10px] font-semibold cursor-pointer ${
                              credAuthMode === 'password_only'
                                ? 'bg-amber-500 text-zinc-950'
                                : 'text-zinc-400 hover:text-white'
                            }`}
                          >
                            Password Only
                          </button>
                          <button
                            type="button"
                            onClick={() => setCredAuthMode('name_and_password')}
                            className={`px-2 py-1 rounded-md text-[10px] font-semibold cursor-pointer ${
                              credAuthMode === 'name_and_password'
                                ? 'bg-amber-500 text-zinc-950'
                                : 'text-zinc-400 hover:text-white'
                            }`}
                          >
                            Fixed Name + Pass
                          </button>
                        </div>
                        {editingCred && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingCred(null);
                              setCredAuthMode('password_only');
                              setCredName('');
                              setCredPassword('');
                              setCredBatchSelect('ALL');
                              setCredEnabled(true);
                            }}
                            className="text-xs text-zinc-400 hover:text-white cursor-pointer"
                          >
                            Cancel Edit
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Step 1: Select Batch + One-Click Generate Password */}
                    <div className="rounded-xl bg-[#0b0b0f] border border-white/[0.07] p-3.5 space-y-3">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 items-end">
                        <div className="sm:col-span-2">
                          <label className="block text-[11px] font-semibold text-zinc-300 mb-1">
                            1. Select Batch / Target Lock
                          </label>
                          <select
                            value={credBatchSelect}
                            onChange={(e) => setCredBatchSelect(e.target.value)}
                            className="w-full h-10 rounded-lg bg-[#09090b] border border-white/15 focus:border-amber-500/70 px-3 text-xs text-white"
                          >
                            <option value="ALL">All Locked Batches (Universal Pass)</option>
                            {verificationScopeRules.map((r) => (
                              <option key={r.id} value={r.id}>
                                [{r.enabled ? 'LOCKED' : 'OPEN'}] {r.portal.toUpperCase()} · {r.targetLabel}
                              </option>
                            ))}
                            {ntPickerBatches.map((nb) => {
                              const bid = `nt_${nb.id}`;
                              const isLocked = isBatchVerificationRequired(
                                bid,
                                verificationSettings,
                                verificationBatchRules,
                                verificationScopeRules
                              );
                              return (
                                <option key={bid} value={bid}>
                                  [{isLocked ? 'LOCKED' : 'OPEN'}] NT: {nb.title}
                                </option>
                              );
                            })}
                            {Array.from(
                              new Map(
                                [...pwBatches, ...pwCatalogList].map((b) => [b.id, b])
                              ).values()
                            ).map((b) => {
                              const isLocked = isBatchVerificationRequired(
                                b.id,
                                verificationSettings,
                                verificationBatchRules,
                                verificationScopeRules
                              );
                              return (
                                <option key={b.id} value={b.id}>
                                  [{isLocked ? 'LOCKED' : 'OPEN'}] PW: {b.name}
                                </option>
                              );
                            })}
                            <option value="__custom__">Enter Custom Scope / Batch ID...</option>
                          </select>
                        </div>

                        <button
                          type="button"
                          disabled={credSaving}
                          onClick={() => void handleGeneratePasswordKey()}
                          className="h-10 px-4 rounded-lg bg-gradient-to-r from-amber-500 to-yellow-400 hover:from-amber-400 hover:to-yellow-300 disabled:opacity-60 text-zinc-950 text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer shadow-lg shadow-amber-500/20 whitespace-nowrap"
                        >
                          {credSaving ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Sparkles className="w-3.5 h-3.5" />
                          )}
                          <span>{editingCred ? 'Regenerate Key' : 'Generate Password'}</span>
                        </button>
                      </div>

                      {lastGeneratedPass && (
                        <div className="rounded-xl bg-emerald-500/10 border border-emerald-400/35 p-3 flex flex-wrap items-center justify-between gap-3">
                          <div className="space-y-0.5 min-w-0">
                            <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-300">
                              Active Generated Password · {lastGeneratedPass.batchName}
                            </p>
                            <p className="font-mono text-lg font-extrabold tracking-widest text-white select-all">
                              {lastGeneratedPass.password}
                            </p>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => void handleCopyGeneratedPassword(lastGeneratedPass.password)}
                              className="h-8 px-3 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-zinc-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              {credCopied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                              <span>{credCopied ? 'Copied' : 'Copy Password'}</span>
                            </button>
                            {lastGeneratedPass.batchId !== 'ALL' &&
                              !isBatchVerificationRequired(
                                lastGeneratedPass.batchId,
                                verificationSettings,
                                verificationBatchRules,
                                verificationScopeRules
                              ) && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    void (async () => {
                                      if (!verificationSettings.globalEnabled) {
                                        await saveVerificationSettings({
                                          ...verificationSettings,
                                          globalEnabled: true,
                                        });
                                      }
                                      const isNt = lastGeneratedPass.batchId.startsWith('nt_');
                                      await handleSetScopeRule({
                                        scopeType: 'batch',
                                        portal: isNt ? 'nt' : 'pw',
                                        batchId: lastGeneratedPass.batchId,
                                        contentKind: 'batch',
                                        targetLabel: lastGeneratedPass.batchName,
                                        enabled: true,
                                      });
                                    })();
                                  }}
                                  className="h-8 px-3 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Lock className="w-3 h-3" />
                                  <span>Lock Batch Now</span>
                                </button>
                              )}
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Step 2: Optional Label / Manual Password Override */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] text-zinc-400 mb-1">
                          {credAuthMode === 'password_only'
                            ? 'Pass Label (Optional — Any Student Name Accepted)'
                            : 'Assigned Student Name *'}
                        </label>
                        <input
                          type="text"
                          required={credAuthMode === 'name_and_password'}
                          value={credName}
                          onChange={(e) => setCredName(e.target.value)}
                          placeholder={
                            credAuthMode === 'password_only'
                              ? 'e.g. Class 10 Batch Pass (optional)'
                              : 'e.g. Rahul Verma'
                          }
                          className="w-full h-9 rounded-lg bg-[#09090b] border border-white/10 px-3 text-xs text-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-zinc-400 mb-1">
                          {editingCred ? 'New Password (leave blank to keep)' : 'Or Type Custom Password'}
                        </label>
                        <div className="relative flex items-center gap-1.5">
                          <div className="relative flex-1">
                            <input
                              type={showCredPassword ? 'text' : 'password'}
                              required={!editingCred}
                              value={credPassword}
                              onChange={(e) => setCredPassword(e.target.value)}
                              placeholder={
                                editingCred ? '•••••••• (unchanged)' : 'Generated above or type custom'
                              }
                              className="w-full h-9 rounded-lg bg-[#09090b] border border-white/10 pl-3 pr-9 text-xs font-mono text-white"
                            />
                            <button
                              type="button"
                              onClick={() => setShowCredPassword((v) => !v)}
                              className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-white cursor-pointer"
                              aria-label="Toggle password visibility"
                            >
                              {showCredPassword ? (
                                <EyeOff className="w-3.5 h-3.5" />
                              ) : (
                                <Eye className="w-3.5 h-3.5" />
                              )}
                            </button>
                          </div>
                          {credPassword && (
                            <button
                              type="button"
                              onClick={() => void handleCopyGeneratedPassword()}
                              className="h-9 px-2.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-[11px] text-zinc-200 inline-flex items-center gap-1 cursor-pointer shrink-0"
                              title="Copy Password"
                            >
                              {credCopied ? (
                                <Check className="w-3.5 h-3.5 text-emerald-400" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                            </button>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                      {credBatchSelect === '__custom__' ? (
                        <div className="sm:col-span-2">
                          <label className="block text-[11px] text-zinc-400 mb-1">Custom Scope / Batch ID *</label>
                          <input
                            type="text"
                            required
                            value={credCustomBatchId}
                            onChange={(e) => setCredCustomBatchId(e.target.value)}
                            placeholder="6b0164724ccb8d05f6644d1d or nt_264"
                            className="w-full h-9 rounded-lg bg-[#09090b] border border-white/10 px-2.5 text-xs font-mono text-white"
                          />
                        </div>
                      ) : (
                        <div className="sm:col-span-2">
                          <label className="block text-[11px] text-zinc-400 mb-1">Initial Pass Status</label>
                          <button
                            type="button"
                            onClick={() => setCredEnabled((v) => !v)}
                            className={`w-full h-9 rounded-lg text-xs font-semibold border cursor-pointer ${
                              credEnabled
                                ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                                : 'bg-white/[0.04] border-white/10 text-zinc-400'
                            }`}
                          >
                            {credEnabled ? 'Status: Active (Students can enter)' : 'Status: Paused (Blocked)'}
                          </button>
                        </div>
                      )}

                      <button
                        type="submit"
                        disabled={credSaving}
                        className="h-9 px-4 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] border border-white/15 disabled:opacity-60 text-white text-xs font-bold cursor-pointer whitespace-nowrap"
                      >
                        {credSaving
                          ? 'Saving...'
                          : editingCred
                            ? 'Save Changes'
                            : 'Save Custom / Manual Pass'}
                      </button>
                    </div>
                  </form>

                  {/* D. Admin Verify Login Details Tester */}
                  <form
                    onSubmit={handleTestVerifyLogin}
                    className="rounded-2xl bg-[#141419] border border-white/[0.08] p-5 space-y-3"
                  >
                    <div>
                      <h4 className="text-xs font-semibold text-amber-400 uppercase tracking-wider flex items-center gap-1.5">
                        <UserCheck className="w-3.5 h-3.5" />
                        Verify Generated Password / Login Details
                      </h4>
                      <p className="text-[11px] text-zinc-400 mt-0.5">
                        Test any Password (leave Student Name blank for Password-Only passes) against saved backend hashes.
                      </p>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                      <input
                        type="text"
                        value={testCheckName}
                        onChange={(e) => setTestCheckName(e.target.value)}
                        placeholder="Student Name (optional)"
                        className="h-9 rounded-lg bg-[#09090b] border border-white/10 px-2.5 text-xs text-white"
                      />
                      <input
                        type="password"
                        value={testCheckPassword}
                        onChange={(e) => setTestCheckPassword(e.target.value)}
                        placeholder="Password to test"
                        className="h-9 rounded-lg bg-[#09090b] border border-white/10 px-2.5 text-xs text-white"
                      />
                      <select
                        value={testCheckScope}
                        onChange={(e) => setTestCheckScope(e.target.value)}
                        className="h-9 rounded-lg bg-[#09090b] border border-white/10 px-2.5 text-xs text-white"
                      >
                        <option value="ALL">Scope: ALL</option>
                        {pwBatches.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.name}
                          </option>
                        ))}
                        {verificationScopeRules.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.targetLabel}
                          </option>
                        ))}
                      </select>
                      <button
                        type="submit"
                        disabled={testCheckBusy}
                        className="h-9 px-3 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-bold text-white cursor-pointer"
                      >
                        {testCheckBusy ? 'Checking...' : 'Verify Password'}
                      </button>
                    </div>
                    {testCheckResult && (
                      <div
                        className={`rounded-xl px-3.5 py-2 text-xs border ${
                          testCheckResult.ok
                            ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                            : 'bg-rose-500/15 border-rose-500/35 text-rose-300'
                        }`}
                      >
                        {testCheckResult.msg}
                      </div>
                    )}
                  </form>

                  {/* E. Created Credentials List & Expiry Status */}
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between">
                      <h4 className="text-xs font-semibold text-zinc-300 uppercase tracking-wider flex items-center gap-1.5">
                        <Users className="w-3.5 h-3.5 text-amber-400" />
                        Active Passwords &amp; Credentials ({verifyCredentials.length})
                      </h4>
                    </div>

                    {verifyCredentials.length === 0 ? (
                      <div className="rounded-2xl border border-dashed border-white/10 p-6 text-center text-xs text-zinc-400">
                        No passwords generated yet. Click &ldquo;Generate Password&rdquo; above to create one.
                      </div>
                    ) : (
                      verifyCredentials.map((cred) => {
                        const latestLog = verifyLogs.find(
                          (l) => l.credId === cred.id && l.status !== 'failed'
                        );
                        const nowMs = Date.now();
                        const isCurrentlyVerified = latestLog && latestLog.expiresAtMs > nowMs;
                        const remMins = isCurrentlyVerified
                          ? Math.max(1, Math.ceil((latestLog.expiresAtMs - nowMs) / 60000))
                          : 0;
                        const isAnyNameMode =
                          cred.authMode === 'password_only' || cred.nameLower === '__any_name__';

                        return (
                          <div
                            key={cred.id}
                            className="rounded-xl bg-[#141419] border border-white/[0.08] p-3.5 flex flex-wrap items-center justify-between gap-3"
                          >
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-sm font-bold text-white">
                                  {cred.studentName}
                                </span>
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${
                                    isAnyNameMode
                                      ? 'bg-sky-500/20 text-sky-300'
                                      : 'bg-white/10 text-zinc-300'
                                  }`}
                                >
                                  {isAnyNameMode ? 'Any Student Name' : 'Fixed Name'}
                                </span>
                                <span
                                  className={`text-[11px] font-semibold ${
                                    cred.enabled ? 'text-emerald-300' : 'text-zinc-500'
                                  }`}
                                >
                                  · {cred.enabled ? 'Active' : 'Paused'}
                                </span>
                                <span className="text-[11px] text-amber-300">
                                  · {cred.batchName || (cred.batchId === 'ALL' ? 'All Scopes' : cred.batchId)}
                                </span>
                              </div>
                              <p className="text-[11px] text-zinc-400 tabular-nums">
                                {isCurrentlyVerified ? (
                                  <span className="text-emerald-300">
                                    Verified{latestLog.enteredName ? ` by ${latestLog.enteredName}` : ''} · Expires in {formatDurationLabel(remMins)} (
                                    {new Date(latestLog.expiresAtMs).toLocaleTimeString([], {
                                      hour: '2-digit',
                                      minute: '2-digit',
                                    })}
                                    )
                                  </span>
                                ) : latestLog ? (
                                  <span className="text-zinc-400">
                                    Last verified session expired at{' '}
                                    {new Date(latestLog.expiresAtMs).toLocaleString()}
                                  </span>
                                ) : (
                                  <span>Ready for student login · Password securely hashed</span>
                                )}
                              </p>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => {
                                  void (async () => {
                                    setVerifyErrorMsg('');
                                    try {
                                      await saveVerificationCredential({
                                        id: cred.id,
                                        authMode: isAnyNameMode ? 'password_only' : 'name_and_password',
                                        studentName: cred.studentName,
                                        batchId: cred.batchId,
                                        batchName: cred.batchName,
                                        enabled: !cred.enabled,
                                        adminPin: adminPin || '976050',
                                        prevCred: cred,
                                      });
                                      setVerifyFeedback(
                                        cred.enabled
                                          ? `Paused "${cred.studentName}" — new logins are blocked and active users are sent back immediately.`
                                          : `Resumed "${cred.studentName}" — students can now use this password again.`
                                      );
                                    } catch (err) {
                                      setVerifyErrorMsg(
                                        err instanceof Error ? err.message : 'Failed to toggle password status.'
                                      );
                                    }
                                  })();
                                }}
                                className={`px-3 py-1.5 rounded-lg border text-[11px] font-bold cursor-pointer ${
                                  cred.enabled
                                    ? 'bg-amber-500/15 hover:bg-amber-500/25 border-amber-400/35 text-amber-300'
                                    : 'bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-400/35 text-emerald-300'
                                }`}
                              >
                                {cred.enabled ? 'Pause' : 'Resume'}
                              </button>
                              <button
                                type="button"
                                onClick={() => startEditCredential(cred)}
                                className="w-8 h-8 rounded-lg bg-white/[0.05] hover:bg-amber-500/20 flex items-center justify-center text-amber-300 cursor-pointer"
                                title="Edit / Change Password"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void deleteVerificationCredential(cred)}
                                className="w-8 h-8 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 flex items-center justify-center text-rose-400 cursor-pointer"
                                title="Delete credential"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>

                  {/* F. Saved Student Names Directory */}
                  <div className="rounded-2xl bg-[#141419] border border-white/[0.08] p-5 space-y-3">
                    <div>
                      <h4 className="text-xs font-semibold text-amber-400 uppercase tracking-wider flex items-center gap-1.5">
                        <UserPlus className="w-3.5 h-3.5" />
                        Saved Student Names Directory ({savedStudents.length})
                      </h4>
                      <p className="text-[11px] text-zinc-400 mt-0.5">
                        All student names entered on the website are automatically saved here permanently, or you can add manually.
                      </p>
                    </div>

                    <form onSubmit={handleAddManualStudent} className="flex flex-wrap gap-2">
                      <input
                        type="text"
                        value={newStudentName}
                        onChange={(e) => setNewStudentName(e.target.value)}
                        placeholder="Student Name"
                        className="flex-1 min-w-[140px] h-9 rounded-lg bg-[#09090b] border border-white/10 px-2.5 text-xs text-white"
                      />
                      <input
                        type="text"
                        value={newStudentNotes}
                        onChange={(e) => setNewStudentNotes(e.target.value)}
                        placeholder="Note (optional, e.g. Class 10 Aarambh)"
                        className="flex-1 min-w-[160px] h-9 rounded-lg bg-[#09090b] border border-white/10 px-2.5 text-xs text-white"
                      />
                      <button
                        type="submit"
                        className="h-9 px-3.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-bold cursor-pointer shrink-0"
                      >
                        Save Student Name
                      </button>
                    </form>

                    {savedStudents.length > 0 && (() => {
                      const grouped = new Map<string, { latest: VerificationSavedStudent; ids: string[] }>();
                      for (const st of savedStudents) {
                        const key = (st.nameLower || st.studentName).trim().toLowerCase();
                        const existing = grouped.get(key);
                        if (!existing) {
                          grouped.set(key, { latest: st, ids: [st.id] });
                        } else {
                          existing.ids.push(st.id);
                          if ((st.updatedAtMs || 0) > (existing.latest.updatedAtMs || 0)) {
                            existing.latest = st;
                          }
                        }
                      }
                      const uniqueStudents = Array.from(grouped.values());
                      return (
                        <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
                          {uniqueStudents.map(({ latest: st, ids }) => (
                            <div
                              key={st.id}
                              className="rounded-lg bg-[#0b0b0f] border border-white/[0.06] px-3 py-2 flex flex-wrap items-center justify-between gap-2"
                            >
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <p className="text-xs font-bold text-white">{st.studentName}</p>
                                  {ids.length > 1 && (
                                    <span className="px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300 text-[10px] font-semibold tabular-nums">
                                      ×{ids.length}
                                    </span>
                                  )}
                                </div>
                                <p className="text-[11px] text-zinc-400 truncate">
                                  {st.notes || 'Saved Student'}
                                  {st.lastScopeLabel ? ` · ${st.lastScopeLabel}` : ''}
                                  {st.updatedAtMs ? ` · ${new Date(st.updatedAtMs).toLocaleString()}` : ''}
                                </p>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingCred(null);
                                    setCredAuthMode('name_and_password');
                                    setCredName(st.studentName);
                                    setVerifyFeedback(`Pre-filled "${st.studentName}" in Fixed Name + Pass mode above.`);
                                  }}
                                  className="px-2.5 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/30 text-[11px] font-semibold text-amber-300 cursor-pointer"
                                >
                                  Set Password
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    void Promise.all(ids.map((id) => deleteStudentDirectoryEntry(id)));
                                  }}
                                  className="w-7 h-7 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 flex items-center justify-center text-rose-400 cursor-pointer"
                                  title="Delete saved student"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      );
                    })()}
                  </div>

                  {/* G. Verification History & All Entered Names */}
                  <div className="rounded-2xl bg-[#141419] border border-white/[0.08] p-5 space-y-3">
                    <div>
                      <h4 className="text-xs font-semibold text-zinc-300 uppercase tracking-wider flex items-center gap-1.5">
                        <History className="w-3.5 h-3.5 text-amber-400" />
                        Verification History &amp; Entered Names ({verifyLogs.length})
                      </h4>
                      <p className="text-[11px] text-zinc-400 mt-0.5">
                        Every student login attempt (successful or wrong password) across devices is recorded here.
                      </p>
                    </div>

                    {verifyLogs.length === 0 ? (
                      <p className="text-xs text-zinc-500 py-4 text-center">
                        No verification attempts recorded yet.
                      </p>
                    ) : (
                      <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                        {verifyLogs.map((log) => {
                          const nowMs = Date.now();
                          const active = log.status !== 'failed' && log.expiresAtMs > nowMs;
                          const remMins = active
                            ? Math.max(1, Math.ceil((log.expiresAtMs - nowMs) / 60000))
                            : 0;
                          const displayName = log.enteredName || log.credId || 'Student';

                          return (
                            <div
                              key={log.id}
                              className="rounded-xl bg-[#0b0b0f] border border-white/[0.06] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2"
                            >
                              <div className="min-w-0 space-y-0.5">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="text-xs font-bold text-white">{displayName}</span>
                                  <span
                                    className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${
                                      log.status === 'failed'
                                        ? 'bg-rose-500/20 text-rose-300'
                                        : active
                                          ? 'bg-emerald-500/20 text-emerald-300'
                                          : 'bg-white/10 text-zinc-300'
                                    }`}
                                  >
                                    {log.status === 'failed'
                                      ? 'Wrong Password'
                                      : active
                                        ? `Active · ${formatDurationLabel(remMins)} left`
                                        : 'Expired'}
                                  </span>
                                  {log.savedByAdmin && (
                                    <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[10px] font-bold">
                                      Saved
                                    </span>
                                  )}
                                </div>
                                <p className="text-[11px] text-zinc-400 truncate">
                                  Target: {log.targetLabel || log.batchId}
                                  {log.createdAtMs
                                    ? ` · ${new Date(log.createdAtMs).toLocaleString()}`
                                    : ''}
                                </p>
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0">
                                {!log.savedByAdmin && (
                                  <button
                                    type="button"
                                    onClick={() => void handleSaveNameFromLog(log)}
                                    className="px-2.5 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-[11px] font-semibold text-emerald-300 cursor-pointer"
                                  >
                                    Save Name
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingCred(null);
                                    setCredAuthMode('name_and_password');
                                    setCredName(displayName);
                                    setVerifyFeedback(`Pre-filled "${displayName}" above.`);
                                  }}
                                  className="px-2.5 py-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-[11px] font-semibold text-amber-300 cursor-pointer"
                                >
                                  Set Pass
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void deleteVerificationLogEntry(log.id)}
                                  className="w-7 h-7 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 flex items-center justify-center text-rose-400 cursor-pointer"
                                  title="Delete log entry"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {activeTab === 'nt-entries' && (
                <div className="space-y-4">
                  <div className="rounded-2xl bg-[#0d1522] border border-sky-400/30 p-5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h3 className="text-sm font-bold text-white flex items-center gap-2">
                          <Users className="w-4 h-4 text-sky-400" />
                          Student App Entries &amp; Batch Clicks ({ntEntries.length})
                        </h3>
                        <p className="text-xs text-zinc-400 mt-0.5">
                          Every student who enters their Name on any app and every batch they click inside any portal is saved live here with App Name, Batch Name, Date &amp; Time.
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto justify-end">
                        <div className="relative flex-1 sm:w-64">
                          <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
                          <input
                            type="text"
                            value={ntEntriesSearch}
                            onChange={(e) => setNtEntriesSearch(e.target.value)}
                            placeholder="Search student, app, or batch..."
                            className="w-full h-9 rounded-lg bg-[#070c14] border border-sky-400/25 focus:border-sky-400/60 focus:outline-none pl-8 pr-3 text-xs text-white"
                          />
                        </div>
                        {user && ntEntries.length > 0 && (
                          ntEntriesConfirmAll ? (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={ntEntriesDeletingAll}
                                onClick={async () => {
                                  setNtEntriesDeletingAll(true);
                                  setNtEntriesNotice(null);
                                  try {
                                    const deleted = await deleteAllNtEntries();
                                    setNtEntriesConfirmAll(false);
                                    setNtEntriesSearch('');
                                    setNtEntriesNotice({
                                      type: 'ok',
                                      text:
                                        deleted > 0
                                          ? `Deleted all ${deleted} student name${deleted === 1 ? '' : 's'} successfully.`
                                          : 'All student names are already cleared.',
                                    });
                                  } catch (err) {
                                    setNtEntriesNotice({
                                      type: 'err',
                                      text:
                                        err instanceof Error
                                          ? err.message
                                          : 'Failed to delete all student names.',
                                    });
                                  } finally {
                                    setNtEntriesDeletingAll(false);
                                  }
                                }}
                                className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-60 text-xs font-bold text-white cursor-pointer whitespace-nowrap"
                              >
                                {ntEntriesDeletingAll ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <Trash2 className="w-3.5 h-3.5" />
                                )}
                                {ntEntriesDeletingAll ? 'Deleting...' : 'Confirm Delete All'}
                              </button>
                              <button
                                type="button"
                                disabled={ntEntriesDeletingAll}
                                onClick={() => setNtEntriesConfirmAll(false)}
                                className="h-9 px-2.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-semibold text-zinc-300 cursor-pointer whitespace-nowrap"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setNtEntriesNotice(null);
                                setNtEntriesConfirmAll(true);
                              }}
                              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 text-xs font-bold text-rose-300 cursor-pointer whitespace-nowrap"
                              title="Delete all Next Topper student names"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              Delete All ({ntEntries.length})
                            </button>
                          )
                        )}
                      </div>
                    </div>

                    {ntEntriesNotice && (
                      <div
                        className={`rounded-xl px-4 py-2.5 text-xs border flex items-center justify-between gap-2 ${
                          ntEntriesNotice.type === 'ok'
                            ? 'bg-emerald-500/10 border-emerald-400/30 text-emerald-200'
                            : 'bg-rose-500/10 border-rose-400/30 text-rose-200'
                        }`}
                      >
                        <span>{ntEntriesNotice.text}</span>
                        <button
                          type="button"
                          onClick={() => setNtEntriesNotice(null)}
                          className="text-current opacity-70 hover:opacity-100 cursor-pointer"
                          aria-label="Dismiss notice"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}

                    {!user ? (
                      <div className="rounded-xl bg-amber-500/10 border border-amber-400/30 px-4 py-3 text-xs text-amber-200">
                        Connect your Google Admin account at the top bar to view all saved student names, app entries, and batch clicks.
                      </div>
                    ) : (() => {
                      const q = ntEntriesSearch.trim().toLowerCase();
                      const filtered = ntEntries.filter(
                        (entry) =>
                          !q ||
                          entry.studentName.toLowerCase().includes(q) ||
                          (entry.appName || '').toLowerCase().includes(q) ||
                          (entry.batchTitle || '').toLowerCase().includes(q) ||
                          (entry.batchId || '').toLowerCase().includes(q)
                      );
                      if (filtered.length === 0) {
                        return (
                          <div className="rounded-xl bg-[#090d14] border border-dashed border-white/10 p-8 text-center text-xs text-zinc-400">
                            {ntEntries.length === 0
                              ? 'No student app entries or batch clicks recorded yet.'
                              : 'No matching students, apps, or batches found for your search.'}
                          </div>
                        );
                      }
                      return (
                        <div className="space-y-2 max-h-[420px] overflow-y-auto pr-1">
                          {filtered.map((entry) => {
                            const dt = entry.createdAtMs ? new Date(entry.createdAtMs) : null;
                            const dateStr = dt
                              ? dt.toLocaleDateString('en-IN', {
                                  day: '2-digit',
                                  month: 'short',
                                  year: 'numeric',
                                })
                              : 'Saving...';
                            const timeStr = dt
                              ? dt.toLocaleTimeString('en-IN', {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                  second: '2-digit',
                                })
                              : '';

                            const resolvedAppLabel =
                              entry.appName ||
                              (entry.portalTarget === 'external' ? 'External App' : 'Next Topper');
                            const isBatchEvent =
                              entry.eventType === 'batch_click' ||
                              Boolean(entry.batchTitle || entry.batchId);

                            return (
                              <div
                                key={entry.id}
                                className="rounded-xl bg-[#090e17] border border-white/[0.07] hover:border-sky-400/35 px-4 py-3 flex items-center justify-between gap-3 transition-colors"
                              >
                                <div className="min-w-0 space-y-1">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="text-sm font-bold text-white truncate">
                                      {entry.studentName}
                                    </span>
                                    <span
                                      className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${
                                        entry.portalTarget === 'external'
                                          ? 'bg-amber-500/15 text-amber-300 border border-amber-400/30'
                                          : 'bg-sky-500/15 text-sky-300 border border-sky-400/30'
                                      }`}
                                    >
                                      {resolvedAppLabel}
                                    </span>
                                    <span
                                      className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${
                                        isBatchEvent
                                          ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-400/35'
                                          : 'bg-white/[0.06] text-zinc-300 border border-white/15'
                                      }`}
                                    >
                                      {isBatchEvent ? 'Clicked Batch' : 'Entered App'}
                                    </span>
                                    {entry.batchTitle ? (
                                      <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-indigo-500/20 text-indigo-200 border border-indigo-400/35 truncate max-w-[260px]">
                                        Batch: {entry.batchTitle}
                                      </span>
                                    ) : entry.batchId ? (
                                      <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-indigo-500/20 text-indigo-200 border border-indigo-400/35">
                                        Batch #{entry.batchId}
                                      </span>
                                    ) : null}
                                  </div>
                                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-zinc-400 tabular-nums">
                                    <span className="inline-flex items-center gap-1 text-sky-300/90">
                                      <Clock className="w-3 h-3" />
                                      {dateStr}
                                      {timeStr ? ` · ${timeStr}` : ''}
                                    </span>
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => void deleteNtEntry(entry.id)}
                                  className="w-8 h-8 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 flex items-center justify-center text-rose-400 shrink-0 cursor-pointer"
                                  title="Delete entry"
                                  aria-label={`Delete entry for ${entry.studentName}`}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      );
                    })()}
                  </div>
                </div>
              )}

              {activeTab === 'branding' && (
                <div className="space-y-5">
                  <div className="rounded-2xl bg-[#141419] border border-white/[0.08] p-5 space-y-4">
                    <div className="flex items-center justify-between">
                      <div>
                        <h3 className="text-sm font-semibold text-white">Top Circular Logo</h3>
                        <p className="text-xs text-zinc-400">
                          Upload your own logo or paste an image URL. Tapping this logo 4 times opens Admin.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setDraft((prev) => ({ ...prev, logoUrl: DEFAULT_PORTAL_CONFIG.logoUrl }))}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-xs text-zinc-300 cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Reset Default
                      </button>
                    </div>

                    <div className="flex flex-col sm:flex-row sm:items-center gap-4">
                      <div className="w-24 h-24 rounded-full border-2 border-amber-400/70 shadow-[0_0_25px_rgba(234,179,8,0.22)] overflow-hidden bg-[#09090b] shrink-0">
                        <AppThumbnail src={draft.logoUrl} alt={draft.brandName} />
                      </div>
                      <div className="flex-1 space-y-2.5">
                        <div>
                          <label className="block text-xs text-zinc-400 mb-1">Logo Image URL</label>
                          <input
                            type="text"
                            value={draft.logoUrl}
                            onChange={(e) => setDraft((prev) => ({ ...prev, logoUrl: e.target.value }))}
                            placeholder="https://... or upload image"
                            className="w-full h-10 rounded-xl bg-[#09090b] border border-white/10 focus:border-amber-500/60 focus:outline-none px-3 text-sm text-white"
                          />
                        </div>
                        <label className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 text-xs font-semibold text-amber-300 cursor-pointer">
                          <Upload className="w-3.5 h-3.5" />
                          Upload Logo Image
                          <input
                            type="file"
                            accept="image/*"
                            className="hidden"
                            onChange={(e) =>
                              handleUploadImage(e.target.files?.[0], (url) =>
                                setDraft((prev) => ({ ...prev, logoUrl: url }))
                              )
                            }
                          />
                        </label>
                      </div>
                    </div>
                  </div>

                  <div className="rounded-2xl bg-[#141419] border border-white/[0.08] p-5 grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="sm:col-span-2">
                      <label className="block text-xs text-zinc-400 mb-1">Browser Tab Title (Top Bar)</label>
                      <input
                        type="text"
                        value={draft.pageTitle ?? ''}
                        onChange={(e) => setDraft((prev) => ({ ...prev, pageTitle: e.target.value }))}
                        placeholder="Leave blank to use Brand Title automatically"
                        className="w-full h-10 rounded-xl bg-[#09090b] border border-white/10 focus:border-amber-500/60 focus:outline-none px-3 text-sm text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-zinc-400 mb-1">Welcome Line</label>
                      <input
                        type="text"
                        value={draft.welcomeText}
                        onChange={(e) => setDraft((prev) => ({ ...prev, welcomeText: e.target.value }))}
                        className="w-full h-10 rounded-xl bg-[#09090b] border border-white/10 focus:border-amber-500/60 focus:outline-none px-3 text-sm text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-zinc-400 mb-1">Brand Title (Yellow)</label>
                      <input
                        type="text"
                        value={draft.brandName}
                        onChange={(e) => setDraft((prev) => ({ ...prev, brandName: e.target.value }))}
                        className="w-full h-10 rounded-xl bg-[#09090b] border border-white/10 focus:border-amber-500/60 focus:outline-none px-3 text-sm text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-zinc-400 mb-1">Subtitle / Tagline</label>
                      <input
                        type="text"
                        value={draft.tagline}
                        onChange={(e) => setDraft((prev) => ({ ...prev, tagline: e.target.value }))}
                        className="w-full h-10 rounded-xl bg-[#09090b] border border-white/10 focus:border-amber-500/60 focus:outline-none px-3 text-sm text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-zinc-400 mb-1">Highlighted Word in Tagline</label>
                      <input
                        type="text"
                        value={draft.taglineHighlight}
                        onChange={(e) => setDraft((prev) => ({ ...prev, taglineHighlight: e.target.value }))}
                        placeholder="e.g. Free"
                        className="w-full h-10 rounded-xl bg-[#09090b] border border-white/10 focus:border-amber-500/60 focus:outline-none px-3 text-sm text-white"
                      />
                    </div>
                  </div>
                </div>
              )}

              {activeTab === 'notifications' && (
                <div className="space-y-4">
                  <div className="rounded-2xl bg-[#141419] border border-white/[0.08] p-4 flex items-center justify-between">
                    <div>
                      <h3 className="text-sm font-semibold text-white">Show Notification Bell</h3>
                      <p className="text-xs text-zinc-400">Toggle the top-right notification icon on the main page</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setDraft((prev) => ({ ...prev, showNotifications: !prev.showNotifications }))}
                      className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                        draft.showNotifications
                          ? 'bg-amber-500 text-zinc-950'
                          : 'bg-white/10 text-zinc-300'
                      }`}
                    >
                      {draft.showNotifications ? 'Visible' : 'Hidden'}
                    </button>
                  </div>

                  <form
                    onSubmit={handleAddNotification}
                    className="rounded-2xl bg-[#141419] border border-white/[0.08] p-4 space-y-3"
                  >
                    <h4 className="text-xs font-semibold text-amber-400 uppercase tracking-wider">Add Announcement</h4>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <input
                        type="text"
                        value={newNotifTitle}
                        onChange={(e) => setNewNotifTitle(e.target.value)}
                        placeholder="Title (e.g. New Batch Added)"
                        className="h-10 rounded-xl bg-[#09090b] border border-white/10 focus:border-amber-500/60 focus:outline-none px-3 text-sm text-white"
                      />
                      <input
                        type="text"
                        value={newNotifMsg}
                        onChange={(e) => setNewNotifMsg(e.target.value)}
                        placeholder="Message details..."
                        className="h-10 rounded-xl bg-[#09090b] border border-white/10 focus:border-amber-500/60 focus:outline-none px-3 text-sm text-white"
                      />
                    </div>
                    <button
                      type="submit"
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-semibold cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add Notification
                    </button>
                  </form>

                  <div className="space-y-2.5">
                    {draft.notifications.map((n) => (
                      <div
                        key={n.id}
                        className="rounded-xl bg-[#141419] border border-white/[0.08] p-3.5 flex items-start justify-between gap-3"
                      >
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-semibold text-white">{n.title}</span>
                            <span className="text-[11px] text-zinc-500">· {n.date}</span>
                          </div>
                          {n.message && <p className="text-xs text-zinc-400 mt-1">{n.message}</p>}
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setDraft((prev) => ({
                              ...prev,
                              notifications: prev.notifications.filter((item) => item.id !== n.id),
                            }))
                          }
                          className="w-8 h-8 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 flex items-center justify-center text-rose-400 shrink-0 cursor-pointer"
                          aria-label="Delete notification"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {activeTab === 'backups' && (
                <div className="space-y-4">
                  <div className="rounded-2xl bg-[#141419] border border-white/[0.08] p-4 space-y-3">
                    <div>
                      <h3 className="text-sm font-semibold text-white">Cloud Backups</h3>
                      <p className="text-xs text-zinc-400">
                        Create point-in-time cloud snapshots in Firestore so you can restore anytime without losing data.
                      </p>
                    </div>
                    {!user ? (
                      <p className="text-xs text-amber-300">
                        Connect your Google Admin account above to create and view cloud backups.
                      </p>
                    ) : (
                      <form onSubmit={handleCreateBackup} className="flex flex-col sm:flex-row gap-2.5">
                        <input
                          type="text"
                          value={backupLabel}
                          onChange={(e) => setBackupLabel(e.target.value)}
                          placeholder="Backup label (e.g. Before adding new batch)"
                          className="flex-1 h-10 rounded-xl bg-[#09090b] border border-white/10 focus:border-amber-500/60 focus:outline-none px-3 text-sm text-white"
                        />
                        <button
                          type="submit"
                          disabled={backupsLoading}
                          className="h-10 px-4 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-zinc-950 text-xs font-semibold whitespace-nowrap cursor-pointer"
                        >
                          {backupsLoading ? 'Working...' : 'Create Backup Now'}
                        </button>
                      </form>
                    )}
                  </div>

                  {user && (
                    <div className="space-y-2.5">
                      {backupsLoading && backups.length === 0 ? (
                        <div className="rounded-xl bg-[#141419] border border-white/[0.08] p-6 text-center text-xs text-zinc-400">
                          Loading cloud backups...
                        </div>
                      ) : backups.length === 0 ? (
                        <div className="rounded-xl bg-[#141419] border border-dashed border-white/10 p-6 text-center text-xs text-zinc-400">
                          No backups saved yet. Click &ldquo;Create Backup Now&rdquo; to save your first snapshot.
                        </div>
                      ) : (
                        backups.map((b) => (
                          <div
                            key={b.id}
                            className="rounded-xl bg-[#141419] border border-white/[0.08] p-3.5 flex flex-wrap items-center justify-between gap-3"
                          >
                            <div>
                              <p className="text-sm font-semibold text-white">{b.label}</p>
                              <p className="text-xs text-zinc-400 mt-0.5 tabular-nums">
                                {b.appCount} apps · {b.notificationCount} notifications
                                {b.createdAtMs ? ` · ${new Date(b.createdAtMs).toLocaleString()}` : ''}
                              </p>
                            </div>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => handleRestoreBackup(b)}
                                className="px-3 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-xs font-semibold text-amber-300 cursor-pointer"
                              >
                                Restore
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteBackup(b.id)}
                                className="w-8 h-8 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 flex items-center justify-center text-rose-400 cursor-pointer"
                                aria-label="Delete backup"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
