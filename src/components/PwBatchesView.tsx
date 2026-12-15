import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  BookOpen,
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  Eye,
  EyeOff,
  FileText,
  Film,
  FolderOpen,
  Globe,
  Layers,
  Loader2,
  Lock,
  Maximize,
  MessageSquare,
  Minimize,
  Pause,
  PictureInPicture2,
  Play,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Search,
  Send,
  Settings,
  ShieldCheck,
  SkipBack,
  SkipForward,
  Sparkles,
  Unlock,
  Users,
  Video,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { doc, onSnapshot } from 'firebase/firestore';
import shaka from 'shaka-player/dist/shaka-player.compiled';
import {
  buildVideoCommentKey,
  classifyPwClass9Or10,
  formatDurationLabel,
  isBatchVerificationRequired,
  isBlockedCr7Password,
  isClass10Project45Batch,
  normalizeExternalUrl,
  resolveEmbeddedVideoUrl,
  resolveScopeProtection,
  validateStudentEntryName,
  type PwBatch,
  type PwChapter,
  type PwContent,
  type PwContentType,
  type PwSubject,
  type StudentVerificationGrant,
  type VerificationBatchRule,
  type VerificationScopeRule,
  type VerificationScopeType,
  type VerificationSettings,
} from '../types/portal';
import { db } from '../lib/firebase';
import {
  recordStudentActivity,
  recordVerificationAttempt,
  recordVerificationLog,
} from '../lib/portalStore';
import {
  enterFullscreenAndLandscape,
  exitFullscreenAndLandscape,
} from '../lib/fullscreenLandscape';
import { downloadResourceFile, downloadVideoFile } from '../lib/downloadFile';
import { AppThumbnail } from '../lib/defaultIcons';
import { CircularDownloadRing } from './CircularDownloadRing';
import { StudentNameEntryModal } from './StudentNameEntryModal';
import { VideoCommentsPanel } from './VideoCommentsPanel';

interface PwBatchesViewProps {
  pwBatches: PwBatch[];
  pwSubjects: PwSubject[];
  pwChapters: PwChapter[];
  pwContents: PwContent[];
  verificationSettings: VerificationSettings;
  verificationBatchRules: VerificationBatchRule[];
  verificationScopeRules: VerificationScopeRule[];
  isAdmin: boolean;
  adminView?: boolean;
  adminPin?: string;
  studentName?: string;
  onStudentNameSet?: (name: string) => void;
  telegramUrl?: string;
  brandName?: string;
  logoUrl?: string;
  pwAppLogoUrl?: string;
  pwAppName?: string;
  onBack: () => void;
}

interface PwDocViewerItem {
  item?: PwContent;
  subject?: PwSubject;
  title: string;
  url: string;
  batchId: string;
  subjectId: string;
  contentId: string;
  chapterName?: string;
  mode?: 'view' | 'download';
}

const EASE_SMOOTH: [number, number, number, number] = [0.16, 1, 0.3, 1];
const ENROLLED_STORAGE_KEY = 'shadow_study_pw_enrolled_v1';
const PLAYBACK_PROGRESS_KEY = 'shadow_study_playback_progress_v1';
const BATCHES_PER_PAGE = 10;

interface CatalogApiBatch {
  id: string;
  name: string;
  byName: string;
  previewImage: string;
  startDate: string;
  endDate: string;
  language: string;
  className: string;
  batchCode: string;
}

interface QualityOption {
  label: string;
  height: number;
  bandwidth: number;
  track: unknown;
}

function getContentBadgeLabel(type: PwContentType): string {
  if (type === 'video') return 'Video';
  if (type === 'note') return 'Notes';
  if (type === 'dpp') return 'DPP';
  return 'Resource';
}

function isValidPwDisplayContent(item: PwContent): boolean {
  const hasUrl = Boolean(
    normalizeExternalUrl(item.streamUrl || '') ||
      normalizeExternalUrl(item.directUrl || '') ||
      normalizeExternalUrl(item.url || '') ||
      normalizeExternalUrl(item.signedUrl || '')
  );
  if (item.contentType === 'video') {
    return hasUrl || Boolean(item.childId && item.batchId && item.subjectId);
  }
  return hasUrl;
}

function formatPlayerTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatRemainingCountdown(expiresAtMs: number, nowMs: number): string {
  const diffMin = Math.max(0, Math.ceil((expiresAtMs - nowMs) / 60000));
  if (diffMin <= 1) return '<1m left';
  return `${formatDurationLabel(diffMin)} left`;
}

function readProgressMap(): Record<string, number> {
  try {
    const raw = localStorage.getItem(PLAYBACK_PROGRESS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, number>) : {};
  } catch {
    return {};
  }
}

function saveLectureProgress(lectureId: string, seconds: number, duration: number) {
  try {
    const map = readProgressMap();
    if (duration > 15 && seconds >= duration - 8) {
      delete map[lectureId];
    } else if (seconds >= 5) {
      map[lectureId] = Math.floor(seconds);
    }
    // Keep up to 150 entries
    const keys = Object.keys(map);
    if (keys.length > 150) {
      delete map[keys[0]];
    }
    localStorage.setItem(PLAYBACK_PROGRESS_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

export const PwBatchesView: React.FC<PwBatchesViewProps> = ({
  pwBatches,
  pwSubjects,
  pwChapters,
  pwContents,
  verificationSettings,
  verificationBatchRules,
  verificationScopeRules,
  isAdmin,
  adminView = false,
  adminPin = '',
  studentName = '',
  onStudentNameSet,
  telegramUrl = '',
  brandName = 'SHADOW STUDY',
  logoUrl = '',
  pwAppLogoUrl = '',
  pwAppName = 'PW',
  onBack,
}) => {
  const effectivePwLogo = pwAppLogoUrl || logoUrl;
  const [telegramLockBatch, setTelegramLockBatch] = useState<PwBatch | null>(null);
  const [pendingBatchForName, setPendingBatchForName] = useState<PwBatch | null>(null);
  const [localStudentName, setLocalStudentName] = useState<string>(() => {
    try {
      return studentName || sessionStorage.getItem('shadow_study_nt_student_name') || '';
    } catch {
      return studentName || '';
    }
  });
  const lastRecordedBatchRef = useRef<{ id: string; at: number } | null>(null);

  useEffect(() => {
    if (studentName && studentName.trim()) {
      setLocalStudentName(studentName.trim());
    }
  }, [studentName]);

  useEffect(() => {
    if (!telegramLockBatch) return;
    const blockEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener('keydown', blockEscape, true);
    return () => window.removeEventListener('keydown', blockEscape, true);
  }, [telegramLockBatch]);

  // Dedicated 2-second loading gate on opening the separate Batches page
  const [initialLoading, setInitialLoading] = useState(true);
  const [catalogBatches, setCatalogBatches] = useState<CatalogApiBatch[]>([]);
  const [catalogTotal, setCatalogTotal] = useState(0);
  const [catalogTotalPages, setCatalogTotalPages] = useState(1);
  const [class9Total, setClass9Total] = useState(0);
  const [class10Total, setClass10Total] = useState(0);
  const [catalogUpdatedAt, setCatalogUpdatedAt] = useState<number>(0);
  const [catalogApiSource, setCatalogApiSource] = useState('');
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogRefreshing, setCatalogRefreshing] = useState(false);
  const [catalogError, setCatalogError] = useState('');

  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [activeTab, setActiveTab] = useState<'all' | 'synced' | 'enrolled'>('all');
  const [classFilter, setClassFilter] = useState<string>('');
  const [currentPage, setCurrentPage] = useState(1);

  const [enrolledIds, setEnrolledIds] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem(ENROLLED_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed.map(String);
      }
    } catch {
      // ignore storage errors
    }
    return [];
  });

  // 4-Level drill-down state: Batch -> Subject -> Chapter -> Content
  const [selectedBatch, setSelectedBatch] = useState<PwBatch | null>(null);
  const [batchDetailsLoading, setBatchDetailsLoading] = useState(false);
  const [liveSubjects, setLiveSubjects] = useState<PwSubject[]>([]);
  const [liveChapters, setLiveChapters] = useState<PwChapter[]>([]);
  const [liveContents, setLiveContents] = useState<PwContent[]>([]);
  const [liveTopicsMeta, setLiveTopicsMeta] = useState<
    Array<{
      subjectId: string;
      chapterId: string;
      name: string;
      slug: string;
      videosCount: number;
      notesCount: number;
      dppCount: number;
      orderIndex: number;
    }>
  >([]);
  const [subjectContentsLoading, setSubjectContentsLoading] = useState(false);
  const [subjectContentsError, setSubjectContentsError] = useState('');
  const [subjectAuthRequired, setSubjectAuthRequired] = useState(false);
  const [allBatchLecturesLoading, setAllBatchLecturesLoading] = useState(false);
  const [batchLecturesMessage, setBatchLecturesMessage] = useState('');
  const [batchLecturesError, setBatchLecturesError] = useState('');
  const [selectedSubject, setSelectedSubject] = useState<PwSubject | null>(null);
  const [selectedChapter, setSelectedChapter] = useState<PwChapter | null>(null);
  const [contentFilter, setContentFilter] = useState<'all' | PwContentType>('all');

  // Server-backed student verification grants & gate modal
  const [activeGrants, setActiveGrants] = useState<StudentVerificationGrant[]>([]);
  const [clockMs, setClockMs] = useState(() => Date.now());
  const [verifyModalOpen, setVerifyModalOpen] = useState(false);
  const [pendingBatch, setPendingBatch] = useState<PwBatch | null>(null);
  const [pendingSubject, setPendingSubject] = useState<PwSubject | null>(null);
  const [pendingDoc, setPendingDoc] = useState<PwDocViewerItem | null>(null);
  const [pendingVideo, setPendingVideo] = useState<PwContent | null>(null);
  const [verifyName, setVerifyName] = useState('');
  const [verifyPassword, setVerifyPassword] = useState('');
  const [showVerifyPw, setShowVerifyPw] = useState(false);
  const [verifySubmitting, setVerifySubmitting] = useState(false);
  const [verifyChecking, setVerifyChecking] = useState(false);
  const [verifyError, setVerifyError] = useState('');

  // Custom Video Player & In-App Document/PDF viewer modal state
  const [activeVideo, setActiveVideo] = useState<PwContent | null>(null);
  const [activeEmbedUrl, setActiveEmbedUrl] = useState<string | null>(null);
  const [resolvedVideoSource, setResolvedVideoSource] = useState<{
    url: string;
    baseUrl?: string;
    urlType?: string;
    videoContainer?: string;
    signatureExpireAt?: number;
    dataFrom?: string;
    clearKeysJson: string;
  } | null>(null);
  const [downloadingVideo, setDownloadingVideo] = useState(false);
  const [videoDownloadProgress, setVideoDownloadProgress] = useState<number | null>(null);
  const [activeDoc, setActiveDoc] = useState<PwDocViewerItem | null>(null);
  const [downloadingDocKey, setDownloadingDocKey] = useState<string | null>(null);
  const [docToast, setDocToast] = useState('');
  const docToastTimerRef = useRef<number | null>(null);
  const [playerError, setPlayerError] = useState('');
  const [playerLoading, setPlayerLoading] = useState(false);
  const [refreshingStream, setRefreshingStream] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedPct, setBufferedPct] = useState(0);
  const [volume, setVolume] = useState(1);
  const [isMuted, setIsMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [autoLandscape, setAutoLandscape] = useState(false);
  const [isPortraitViewport, setIsPortraitViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerHeight > window.innerWidth : false
  );
  const [controlsVisible, setControlsVisible] = useState(true);
  const [qualityMenuOpen, setQualityMenuOpen] = useState(false);
  const [speedMenuOpen, setSpeedMenuOpen] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [videoCommentsCount, setVideoCommentsCount] = useState(0);
  const [qualityOptions, setQualityOptions] = useState<QualityOption[]>([]);
  const [selectedQualityLabel, setSelectedQualityLabel] = useState('Auto');
  const [autoplayNext, setAutoplayNext] = useState(true);
  const [countdownNextSec, setCountdownNextSec] = useState<number | null>(null);
  const [resumedBanner, setResumedBanner] = useState('');
  const [savedProgressMap, setSavedProgressMap] = useState<Record<string, number>>(() => readProgressMap());

  const videoElRef = useRef<HTMLVideoElement | null>(null);
  const playerContainerRef = useRef<HTMLDivElement | null>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const shakaInstanceRef = useRef<any>(null);
  const hideControlsTimerRef = useRef<number | null>(null);
  const lastProgressSaveRef = useRef(0);
  const restoredForVideoIdRef = useRef<string>('');

  // Premium PW logo splash reveal when opening PW
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setInitialLoading(false);
    }, 1450);
    return () => window.clearTimeout(timer);
  }, []);

  // Track viewport aspect so auto-landscape works reliably even if browser restricts orientation.lock
  useEffect(() => {
    const syncOrientation = () => {
      setIsPortraitViewport(window.innerHeight > window.innerWidth);
    };
    syncOrientation();
    window.addEventListener('resize', syncOrientation);
    window.addEventListener('orientationchange', syncOrientation);
    return () => {
      window.removeEventListener('resize', syncOrientation);
      window.removeEventListener('orientationchange', syncOrientation);
    };
  }, []);

  // Refresh server-backed verification cookie status on mount + tick every 5s for expiry
  const fetchVerificationStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/verification/status', { credentials: 'include' });
      const data = await res.json();
      if (res.ok && data?.success && Array.isArray(data.grants)) {
        setActiveGrants(data.grants);
      }
    } catch {
      // ignore transient offline checks
    }
  }, []);

  useEffect(() => {
    void fetchVerificationStatus();
    const interval = window.setInterval(() => {
      setClockMs(Date.now());
    }, 1000);
    return () => window.clearInterval(interval);
  }, [fetchVerificationStatus]);

  const activeGrantLookupKey = useMemo(
    () =>
      Array.from(
        new Set(
          activeGrants
            .map((g) => g.lookupId)
            .filter((id): id is string => Boolean(id && id.trim()))
        )
      )
        .sort()
        .join('|'),
    [activeGrants]
  );

  // Real-time Firestore listener so pausing/deleting any password immediately revokes & kicks unlocked students
  useEffect(() => {
    if (!activeGrantLookupKey) return;
    const lookupIds = activeGrantLookupKey.split('|').filter(Boolean);
    const unsubs = lookupIds.map((lookupId) =>
      onSnapshot(
        doc(db, 'verification_verifier', lookupId),
        (snap) => {
          const data = snap.exists() ? snap.data() : null;
          const stillEnabled = Boolean(data && data.enabled === true);
          if (!stillEnabled) {
            setActiveGrants((prev) => prev.filter((g) => g.lookupId !== lookupId));
            setClockMs(Date.now());
            void fetchVerificationStatus();
          }
        },
        () => {
          // ignore transient snapshot errors
        }
      )
    );
    return () => {
      unsubs.forEach((unsub) => unsub());
    };
  }, [activeGrantLookupKey, fetchVerificationStatus]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      setDebouncedSearch(searchQuery.trim());
      setCurrentPage(1);
    }, 220);
    return () => window.clearTimeout(t);
  }, [searchQuery]);

  // Fetch Class 9th & 10th CBSE batches from server proxy (/api/pw/batches, up to 10 batches per page)
  const fetchCatalogBatches = useCallback(
    async (forceRefresh = false) => {
      if (forceRefresh) {
        setCatalogRefreshing(true);
      } else {
        setCatalogLoading(true);
      }
      setCatalogError('');
      try {
        const fetchLimit = activeTab === 'enrolled' ? 100 : BATCHES_PER_PAGE;
        const pageToFetch = activeTab === 'enrolled' ? 1 : currentPage;
        const qs = new URLSearchParams({
          q: debouncedSearch,
          cls: classFilter === 'custom' ? '' : classFilter,
          limit: String(fetchLimit),
          page: String(pageToFetch),
          ...(forceRefresh ? { refresh: '1' } : {}),
        });
        const r = await fetch(`/api/pw/batches?${qs.toString()}`);
        const data = await r.json();
        if (data?.success && Array.isArray(data.batches)) {
          setCatalogBatches(data.batches);
          setCatalogTotal(Number(data.total ?? data.batches.length));
          setCatalogTotalPages(Math.max(1, Number(data.totalPages ?? Math.ceil(Number(data.total ?? data.batches.length) / BATCHES_PER_PAGE))));
          if (typeof data.class9Total === 'number') setClass9Total(data.class9Total);
          if (typeof data.class10Total === 'number') setClass10Total(data.class10Total);
          if (typeof data.updatedAt === 'number') setCatalogUpdatedAt(data.updatedAt);
          if (typeof data.apiSource === 'string') setCatalogApiSource(data.apiSource);
        } else {
          setCatalogError(data?.error || 'Could not load live CBSE batches catalog.');
        }
      } catch {
        setCatalogError('Network error while loading batches catalog.');
      } finally {
        setCatalogLoading(false);
        setCatalogRefreshing(false);
      }
    },
    [debouncedSearch, classFilter, currentPage, activeTab]
  );

  useEffect(() => {
    void fetchCatalogBatches(false);
  }, [fetchCatalogBatches]);

  const getActiveGrantForScope = useCallback(
    (matchingScopeKeys: string[]): StudentVerificationGrant | null => {
      const now = clockMs;
      return (
        activeGrants.find(
          (g) => g.expiresAtMs > now && matchingScopeKeys.includes(g.batchId)
        ) || null
      );
    },
    [activeGrants, clockMs]
  );

  const getActiveGrantForBatch = useCallback(
    (batchId: string): StudentVerificationGrant | null => {
      return getActiveGrantForScope(['ALL', batchId]);
    },
    [getActiveGrantForScope]
  );

  const isProject45BatchById = useCallback(
    (batchId?: string | null, nameHint?: string | null): boolean => {
      const cleanId = String(batchId || '').trim();
      if (isClass10Project45Batch({ id: cleanId, name: nameHint })) return true;
      if (selectedBatch && selectedBatch.id === cleanId && isClass10Project45Batch(selectedBatch)) {
        return true;
      }
      const inCatalog = catalogBatches.find((b) => b.id === cleanId);
      if (inCatalog && isClass10Project45Batch(inCatalog)) return true;
      const inSaved = pwBatches.find((b) => b.id === cleanId);
      if (inSaved && isClass10Project45Batch(inSaved)) return true;
      return false;
    },
    [selectedBatch, catalogBatches, pwBatches]
  );

  const checkScopeAccess = useCallback(
    async (params: { batchId: string; subjectId?: string; contentId?: string }): Promise<boolean> => {
      if (adminView || isProject45BatchById(params.batchId)) return true;
      const protection = resolveScopeProtection({
        batchId: params.batchId,
        subjectId: params.subjectId,
        contentId: params.contentId,
        settings: verificationSettings,
        batchRules: verificationBatchRules,
        scopeRules: verificationScopeRules,
      });

      if (!protection.required) return true;

      setVerifyChecking(true);
      try {
        const qs = new URLSearchParams({
          batchId: params.batchId,
          ...(params.subjectId ? { subjectId: params.subjectId } : {}),
          ...(params.contentId ? { contentId: params.contentId } : {}),
        });
        const res = await fetch(`/api/verification/check?${qs.toString()}`, {
          credentials: 'include',
          headers: adminView
            ? {
                'x-admin-view': '1',
                ...(adminPin ? { 'x-admin-pin': adminPin } : {}),
              }
            : undefined,
        });
        const data = await res.json();
        if (res.ok && data?.success) {
          if (data.activeGrant) {
            setActiveGrants((prev) => {
              const filtered = prev.filter((g) => g.credId !== data.activeGrant.credId);
              return [data.activeGrant, ...filtered];
            });
          }
          if (!data.required || data.verified) return true;
          setClockMs(Date.now());
          return false;
        }
      } catch {
        // Fallback to local grant cache on transient network error
      } finally {
        setVerifyChecking(false);
      }

      return Boolean(getActiveGrantForScope(protection.matchingScopeKeys));
    },
    [
      adminView,
      adminPin,
      isProject45BatchById,
      verificationSettings,
      verificationBatchRules,
      verificationScopeRules,
      getActiveGrantForScope,
    ]
  );

  const toggleEnroll = (batchId: string) => {
    setEnrolledIds((prev) => {
      const next = prev.includes(batchId)
        ? prev.filter((id) => id !== batchId)
        : [...prev, batchId];
      try {
        localStorage.setItem(ENROLLED_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const syncedClass910Batches = useMemo(() => {
    return pwBatches.filter(
      (b) => b.published !== false && (b.source === 'manual' || classifyPwClass9Or10(b) !== null)
    );
  }, [pwBatches]);

  const customManualBatchCount = useMemo(() => {
    return syncedClass910Batches.filter((b) => b.source === 'manual').length;
  }, [syncedClass910Batches]);

  // Merge Firestore saved batches (CBSE Class 9th/10th + Custom Admin Batches) with deduplicated live CBSE 9/10 API page
  const { mergedBatches, totalVisibleBatches, totalVisiblePages } = useMemo(() => {
    const syncedFiltered = syncedClass910Batches.filter((b) => {
      if (classFilter === 'custom') {
        if (b.source !== 'manual') return false;
      } else {
        const tag = classifyPwClass9Or10(b);
        if (classFilter === '9' && tag !== '9' && tag !== '9,10') return false;
        if (classFilter === '10' && tag !== '10' && tag !== '9,10') return false;
      }
      const q = debouncedSearch.toLowerCase();
      if (q && !b.name.toLowerCase().includes(q) && !b.byName.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });

    if (activeTab === 'synced') {
      const start = (currentPage - 1) * BATCHES_PER_PAGE;
      return {
        mergedBatches: syncedFiltered.slice(start, start + BATCHES_PER_PAGE),
        totalVisibleBatches: syncedFiltered.length,
        totalVisiblePages: Math.max(1, Math.ceil(syncedFiltered.length / BATCHES_PER_PAGE)),
      };
    }

    const syncedIds = new Set(syncedClass910Batches.map((b) => b.id));
    const catalogNormalized: PwBatch[] =
      classFilter === 'custom'
        ? []
        : catalogBatches
            .filter((b) => !syncedIds.has(b.id) && classifyPwClass9Or10(b) !== null)
            .map((b) => ({
              ...b,
              source: 'api' as const,
            }));

    if (activeTab === 'enrolled') {
      const allEnrolled = [...syncedFiltered, ...catalogNormalized].filter((b) =>
        enrolledIds.includes(b.id)
      );
      const start = (currentPage - 1) * BATCHES_PER_PAGE;
      return {
        mergedBatches: allEnrolled.slice(start, start + BATCHES_PER_PAGE),
        totalVisibleBatches: allEnrolled.length,
        totalVisiblePages: Math.max(1, Math.ceil(allEnrolled.length / BATCHES_PER_PAGE)),
      };
    }

    if (classFilter === 'custom') {
      const start = (currentPage - 1) * BATCHES_PER_PAGE;
      return {
        mergedBatches: syncedFiltered.slice(start, start + BATCHES_PER_PAGE),
        totalVisibleBatches: syncedFiltered.length,
        totalVisiblePages: Math.max(1, Math.ceil(syncedFiltered.length / BATCHES_PER_PAGE)),
      };
    }

    // On 'all' tab: show up to 10 batches per page; prioritize Project 45 Class 10 & prepend matching synced batches on page 1 without duplicates
    const combinedList =
      currentPage === 1
        ? [...syncedFiltered, ...catalogNormalized]
        : catalogNormalized;
    if (currentPage === 1) {
      combinedList.sort((a, b) => {
        const aP45 = isClass10Project45Batch(a) ? 0 : 1;
        const bP45 = isClass10Project45Batch(b) ? 0 : 1;
        return aP45 - bP45;
      });
    }
    const combined = combinedList.slice(0, BATCHES_PER_PAGE);

    return {
      mergedBatches: combined,
      totalVisibleBatches: Math.max(catalogTotal, combined.length),
      totalVisiblePages: Math.max(1, catalogTotalPages),
    };
  }, [
    syncedClass910Batches,
    catalogBatches,
    catalogTotal,
    catalogTotalPages,
    debouncedSearch,
    classFilter,
    activeTab,
    enrolledIds,
    currentPage,
  ]);

  const mergeLiveChaptersAndContents = useCallback(
    (incomingChapters: PwChapter[] = [], incomingContents: PwContent[] = []) => {
      if (incomingChapters.length > 0) {
        setLiveChapters((prev) => {
          const map = new Map<string, PwChapter>();
          for (const ch of prev) map.set(ch.id, ch);
          for (const ch of incomingChapters) map.set(ch.id, ch);
          return Array.from(map.values());
        });
      }
      if (incomingContents.length > 0) {
        setLiveContents((prev) => {
          const map = new Map<string, PwContent>();
          for (const c of prev) map.set(c.id, c);
          for (const c of incomingContents) map.set(c.id, c);
          return Array.from(map.values());
        });
      }
    },
    []
  );

  const tryBrowserPwV2SubjectFetch = useCallback(
    async (opts: {
      v2BaseUrl: string;
      batchId: string;
      subjectId: string;
      subjectSlug?: string;
      knownTopics?: Array<{ chapterId: string; name: string; slug: string }>;
    }): Promise<{ chapters: PwChapter[]; contents: PwContent[]; worked: boolean }> => {
      const base = opts.v2BaseUrl.trim().replace(/\/+$/, '');
      if (!/^https?:\/\//i.test(base)) return { chapters: [], contents: [], worked: false };
      const headers = { Accept: 'application/json' };
      const subSlugOrId = opts.subjectSlug || opts.subjectId;
      let worked = false;

      try {
        const topics: Array<Record<string, unknown>> = [];
        if (opts.knownTopics && opts.knownTopics.length > 0) {
          for (const kt of opts.knownTopics) {
            topics.push({ _id: kt.chapterId, name: kt.name, slug: kt.slug });
          }
        } else {
          const seenKeys = new Set<string>();
          for (let page = 1; page <= 25; page++) {
            const tRes = await fetch(
              `${base}/batches/${encodeURIComponent(opts.batchId)}/subject/${encodeURIComponent(
                opts.subjectId
              )}/topics?page=${page}`,
              { headers }
            );
            if (!tRes.ok) break;
            const tJson = await tRes.json();
            const arr = Array.isArray(tJson) ? tJson : Array.isArray(tJson?.data) ? tJson.data : [];
            if (!arr || arr.length === 0) break;
            worked = true;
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
        }

        if (topics.length === 0) {
          return { chapters: [], contents: [], worked };
        }

        const rawTopicContents: Array<{
          chapterId: string;
          chapterName: string;
          contentType: 'video' | 'note' | 'dpp' | 'other';
          items: Array<Record<string, unknown>>;
        }> = [];

        let abortedOnAuth = false;
        for (let idx = 0; idx < topics.length && !abortedOnAuth; idx++) {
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
            if (abortedOnAuth) break;
            for (const apiType of spec.apiTypes) {
              const collected: Array<Record<string, unknown>> = [];
              let failedStatus = 0;
              for (let p = 1; p <= 20; p++) {
                const cRes = await fetch(
                  `${base}/batches/${encodeURIComponent(opts.batchId)}/subject/${encodeURIComponent(
                    subSlugOrId
                  )}/contents?tag=${encodeURIComponent(tag)}&contentType=${apiType}&page=${p}`,
                  { headers }
                );
                if (!cRes.ok) {
                  failedStatus = cRes.status;
                  break;
                }
                worked = true;
                const cJson = await cRes.json();
                const cArr = Array.isArray(cJson) ? cJson : Array.isArray(cJson?.data) ? cJson.data : [];
                if (!cArr || cArr.length === 0) break;
                collected.push(...cArr);
                if (cArr.length < 20) break;
              }
              if ((failedStatus === 401 || failedStatus === 403) && rawTopicContents.length === 0 && idx === 0) {
                abortedOnAuth = true;
                break;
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

        if (rawTopicContents.length === 0) {
          return { chapters: [], contents: [], worked };
        }

        const normRes = await fetch('/api/pw/normalize-v2', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            batchId: opts.batchId,
            subjectId: opts.subjectId,
            topics,
            rawTopicContents,
          }),
        });
        const normJson = await normRes.json();
        if (normRes.ok && normJson?.success) {
          return {
            chapters: Array.isArray(normJson.chapters) ? (normJson.chapters as PwChapter[]) : [],
            contents: Array.isArray(normJson.contents) ? (normJson.contents as PwContent[]) : [],
            worked: true,
          };
        }
      } catch {
        // Browser CORS or upstream Cloudflare block
      }
      return { chapters: [], contents: [], worked };
    },
    []
  );

  const loadSubjectContents = useCallback(
    async (batchId: string, subjectId: string, subjectSlug?: string, forceRefresh = false) => {
      if (!batchId || !subjectId) return;
      setSubjectContentsLoading(true);
      setSubjectContentsError('');
      try {
        const qs = new URLSearchParams();
        if (subjectSlug) qs.set('subjectSlug', subjectSlug);
        if (forceRefresh) qs.set('refresh', '1');
        const res = await fetch(
          `/api/pw/batch/${encodeURIComponent(batchId)}/subject/${encodeURIComponent(subjectId)}/contents?${qs.toString()}`
        );
        const json = await res.json();
        let chapters = Array.isArray(json?.chapters) ? (json.chapters as PwChapter[]) : [];
        let contents = Array.isArray(json?.contents) ? (json.contents as PwContent[]) : [];
        const tMeta = Array.isArray(json?.topicsMeta) ? json.topicsMeta : [];
        if (tMeta.length > 0) {
          setLiveTopicsMeta((prev) => {
            const map = new Map(prev.map((m) => [`${m.subjectId}__${m.chapterId}`, m]));
            for (const item of tMeta) {
              map.set(`${item.subjectId}__${item.chapterId}`, item);
            }
            return Array.from(map.values());
          });
        }

        if (contents.length === 0 && json?.v2WafBlocked && json?.v2BaseUrl) {
          const browserRes = await tryBrowserPwV2SubjectFetch({
            v2BaseUrl: String(json.v2BaseUrl),
            batchId,
            subjectId,
            subjectSlug,
            knownTopics: tMeta
              .filter((t: { videosCount?: number; notesCount?: number; dppCount?: number }) =>
                (t.videosCount || 0) + (t.notesCount || 0) + (t.dppCount || 0) > 0
              )
              .map((t: { chapterId: string; name: string; slug: string }) => ({
                chapterId: t.chapterId,
                name: t.name,
                slug: t.slug,
              })),
          });
          if (browserRes.contents.length > 0 || browserRes.chapters.length > 0) {
            chapters = browserRes.chapters.length > 0 ? browserRes.chapters : chapters;
            contents = browserRes.contents;
          }
        }

        mergeLiveChaptersAndContents(chapters, contents);
        const stillAuthLocked = Boolean(json?.authRequired) && contents.length === 0;
        setSubjectAuthRequired(stillAuthLocked);
        if (stillAuthLocked) {
          setSubjectContentsError(
            tMeta.length > 0
              ? 'Chapters loaded. Lectures, DPPs & Notes streams require an active PW Auth Token in Admin Panel -> PW API (or Firestore synced items).'
              : json?.error ||
                  'Upstream PW API requires an active Auth Token (401). Save an active token in Admin Panel -> PW API or use Synced materials.'
          );
        } else if (!json?.success && contents.length === 0 && json?.error) {
          setSubjectContentsError(String(json.error));
        }
      } catch {
        setSubjectContentsError('Could not load chapters & lectures for this subject.');
      } finally {
        setSubjectContentsLoading(false);
      }
    },
    [mergeLiveChaptersAndContents, tryBrowserPwV2SubjectFetch]
  );

  const loadAllBatchLecturesFor = useCallback(
    async (batchId: string, forceRefresh = false, subjectsHint: PwSubject[] = []) => {
      if (!batchId) return;
      setAllBatchLecturesLoading(true);
      setBatchLecturesError('');
      setBatchLecturesMessage('');
      try {
        const qs = forceRefresh ? '?refresh=1' : '';
        const res = await fetch(
          `/api/pw/batch/${encodeURIComponent(batchId)}/all-contents${qs}`
        );
        const json = await res.json();
        let chapters = Array.isArray(json?.chapters) ? (json.chapters as PwChapter[]) : [];
        let contents = Array.isArray(json?.contents) ? (json.contents as PwContent[]) : [];
        const tMeta = Array.isArray(json?.topicsMeta) ? json.topicsMeta : [];
        if (tMeta.length > 0) {
          setLiveTopicsMeta((prev) => {
            const map = new Map(prev.map((m) => [`${m.subjectId}__${m.chapterId}`, m]));
            for (const item of tMeta) {
              map.set(`${item.subjectId}__${item.chapterId}`, item);
            }
            return Array.from(map.values());
          });
        }

        // Browser-direct v2 fallback when Cloud Run server IP hits Cloudflare 403 WAF
        if (contents.length === 0 && json?.v2WafBlocked && json?.v2BaseUrl) {
          const candidates = (subjectsHint.length > 0 ? subjectsHint : liveSubjects).filter(
            (s) => !/^notices$/i.test(s.name)
          );
          if (candidates.length > 0) {
            const probeSub = candidates[0];
            const probeMeta = tMeta.filter((m: { subjectId: string; videosCount?: number; notesCount?: number; dppCount?: number }) =>
              m.subjectId === probeSub.subjectId &&
              (m.videosCount || 0) + (m.notesCount || 0) + (m.dppCount || 0) > 0
            );
            const firstRes = await tryBrowserPwV2SubjectFetch({
              v2BaseUrl: String(json.v2BaseUrl),
              batchId,
              subjectId: probeSub.subjectId,
              subjectSlug: probeSub.slug,
              knownTopics: probeMeta,
            });
            if (firstRes.contents.length > 0) {
              const extraChapters = [...firstRes.chapters];
              const extraContents = [...firstRes.contents];
              for (let i = 1; i < candidates.length; i += 3) {
                const chunk = candidates.slice(i, i + 3);
                const chunkRes = await Promise.all(
                  chunk.map((sub) =>
                    tryBrowserPwV2SubjectFetch({
                      v2BaseUrl: String(json.v2BaseUrl),
                      batchId,
                      subjectId: sub.subjectId,
                      subjectSlug: sub.slug,
                      knownTopics: tMeta.filter(
                        (m: { subjectId: string; videosCount?: number; notesCount?: number; dppCount?: number }) =>
                          m.subjectId === sub.subjectId &&
                          (m.videosCount || 0) + (m.notesCount || 0) + (m.dppCount || 0) > 0
                      ),
                    })
                  )
                );
                for (const r of chunkRes) {
                  extraChapters.push(...r.chapters);
                  extraContents.push(...r.contents);
                }
              }
              chapters = extraChapters.length > 0 ? extraChapters : chapters;
              contents = extraContents;
            }
          }
        }

        mergeLiveChaptersAndContents(chapters, contents);
        const stillAuthLocked = Boolean(json?.authRequired) && contents.length === 0;
        setSubjectAuthRequired(stillAuthLocked);
        if (stillAuthLocked) {
          setBatchLecturesError(
            tMeta.length > 0
              ? `Loaded ${chapters.length} chapters across ${
                  json?.subjectsLoaded ?? json?.subjectsChecked ?? 0
                } subjects. Video/DPP/Notes streams require an active PW Auth Token in Admin Panel -> PW API.`
              : 'Upstream PW API returned 401 Unauthorized. Add an active PW Auth Token in Admin Panel -> PW API to stream all chapters directly.'
          );
        } else if (contents.length > 0 || chapters.length > 0) {
          const vidCount = contents.filter((c) => c.contentType === 'video').length;
          const noteCount = contents.filter((c) => c.contentType === 'note').length;
          const dppCount = contents.filter((c) => c.contentType === 'dpp').length;
          setBatchLecturesMessage(
            `Loaded ${chapters.length} chapters · ${vidCount} Lectures · ${noteCount} Notes · ${dppCount} DPPs across ${
              json?.subjectsLoaded ?? json?.subjectsChecked ?? 0
            } subjects.`
          );
        }
      } catch {
        setBatchLecturesError('Network error while loading all lectures for this batch.');
      } finally {
        setAllBatchLecturesLoading(false);
      }
    },
    [liveSubjects, mergeLiveChaptersAndContents, tryBrowserPwV2SubjectFetch]
  );

  const loadAllBatchLectures = useCallback(
    async (forceRefresh = false) => {
      if (!selectedBatch) return;
      await loadAllBatchLecturesFor(selectedBatch.id, forceRefresh);
    },
    [selectedBatch, loadAllBatchLecturesFor]
  );

  const proceedOpenBatch = useCallback(
    async (batch: PwBatch, forceFresh = false) => {
      setSelectedBatch(batch);
      if (!forceFresh) {
        setSelectedSubject(null);
        setSelectedChapter(null);
        setLiveSubjects([]);
        setLiveChapters([]);
        setLiveContents([]);
        setLiveTopicsMeta([]);
        setSubjectContentsError('');
        setSubjectAuthRequired(false);
        setBatchLecturesError('');
        setBatchLecturesMessage('');
      }
      setBatchDetailsLoading(true);
      let loadedSubjects: PwSubject[] = [];
      try {
        const qs = forceFresh ? `?t=${Date.now()}` : '';
        const res = await fetch(`/api/pw/batch/${encodeURIComponent(batch.id)}/details${qs}`);
        const json = await res.json();
        if (json?.success && json.batch) {
          setSelectedBatch((prev) =>
            prev
              ? {
                  ...prev,
                  name: json.batch.name || prev.name,
                  byName: json.batch.byName || prev.byName,
                  previewImage: json.batch.previewImage || prev.previewImage,
                  startDate: json.batch.startDate || prev.startDate,
                  endDate: json.batch.endDate || prev.endDate,
                  language: json.batch.language || prev.language,
                  className: json.batch.className || prev.className,
                }
              : prev
          );
        }
        if (json?.success && Array.isArray(json.subjects)) {
          const mapped: PwSubject[] = json.subjects.map(
            (s: {
              subjectId: string;
              name: string;
              slug: string;
              imageUrl: string;
              fileUrl?: string;
              teacherName?: string;
              orderIndex: number;
              lectureCount?: number;
              tagCount?: number;
            }) => ({
              id: `${batch.id}__${s.subjectId}`,
              batchId: batch.id,
              subjectId: s.subjectId,
              name: s.name,
              slug: s.slug || '',
              imageUrl: s.imageUrl || '',
              fileUrl: s.fileUrl || '',
              teacherName: s.teacherName || '',
              orderIndex: Number(s.orderIndex ?? 0),
              lectureCount: Number(s.lectureCount ?? 0),
              tagCount: Number(s.tagCount ?? 0),
              source: 'api',
            })
          );
          loadedSubjects = mapped;
          setLiveSubjects(mapped);
        }
      } catch {
        // Firestore saved subjects will still display
      } finally {
        setBatchDetailsLoading(false);
      }

      if (loadedSubjects.length > 0) {
        void loadAllBatchLecturesFor(batch.id, forceFresh, loadedSubjects);
      }
    },
    [loadAllBatchLecturesFor]
  );

  // Automatic background synchronization for newly added lectures, Notes, DPPs, and batches (deduplicated by ID)
  useEffect(() => {
    const interval = window.setInterval(() => {
      if (document.visibilityState !== 'visible' || verifyModalOpen) return;
      if (selectedSubject && selectedBatch) {
        void loadSubjectContents(
          selectedBatch.id,
          selectedSubject.subjectId,
          selectedSubject.slug,
          true
        );
      } else if (selectedBatch) {
        void loadAllBatchLecturesFor(selectedBatch.id, true);
      } else {
        void fetchCatalogBatches(true);
      }
    }, 90000);
    return () => window.clearInterval(interval);
  }, [
    selectedBatch,
    selectedSubject,
    verifyModalOpen,
    loadSubjectContents,
    loadAllBatchLecturesFor,
    fetchCatalogBatches,
  ]);

  const recordAndOpenBatch = useCallback(
    async (batch: PwBatch, resolvedName: string) => {
      if (resolvedName) {
        const now = Date.now();
        if (
          !lastRecordedBatchRef.current ||
          lastRecordedBatchRef.current.id !== batch.id ||
          now - lastRecordedBatchRef.current.at > 2500
        ) {
          lastRecordedBatchRef.current = { id: batch.id, at: now };
          void recordStudentActivity({
            studentName: resolvedName,
            appName: 'PW',
            portalTarget: 'internal',
            eventType: 'batch_click',
            batchId: batch.id,
            batchTitle: batch.name,
          });
        }
      }
      setVerifyError('');
      // Allow anyone to enter any PW batch freely; Telegram 40-member popup triggers on video tap
      void proceedOpenBatch(batch);
    },
    [proceedOpenBatch]
  );

  // Ask name if missing (unless Admin View or Class 10 Project 45 open batch), log batch click to Admin, and open batch content
  const handleOpenBatch = useCallback(
    async (batch: PwBatch) => {
      if (adminView) {
        setVerifyError('');
        void proceedOpenBatch(batch);
        return;
      }
      const resolvedName = (
        studentName ||
        localStudentName ||
        (() => {
          try {
            return sessionStorage.getItem('shadow_study_nt_student_name') || '';
          } catch {
            return '';
          }
        })()
      ).trim();

      if (isClass10Project45Batch(batch)) {
        await recordAndOpenBatch(batch, resolvedName);
        return;
      }

      if (!resolvedName) {
        setPendingBatchForName(batch);
        return;
      }

      await recordAndOpenBatch(batch, resolvedName);
    },
    [adminView, studentName, localStudentName, recordAndOpenBatch, proceedOpenBatch]
  );

  // Open any subject inside the entered batch directly
  const handleOpenSubject = useCallback(
    async (subject: PwSubject) => {
      setVerifyError('');
      setSelectedSubject(subject);
      setSelectedChapter(null);
      setContentFilter('all');
      void loadSubjectContents(subject.batchId, subject.subjectId, subject.slug, false);
    },
    [loadSubjectContents]
  );

  const showDocToast = useCallback((msg: string) => {
    setDocToast(msg);
    if (docToastTimerRef.current) window.clearTimeout(docToastTimerRef.current);
    docToastTimerRef.current = window.setTimeout(() => setDocToast(''), 2800);
  }, []);

  const performDocDownload = useCallback(
    async (docItem: PwDocViewerItem, keyOverride?: string) => {
      const busyKey = keyOverride || docItem.contentId || docItem.title;
      setDownloadingDocKey(busyKey);
      try {
        showDocToast(`Downloading "${docItem.title}"...`);
        await downloadResourceFile(docItem.url, docItem.title);
      } catch (err) {
        showDocToast(err instanceof Error ? err.message : 'Download failed.');
      } finally {
        setDownloadingDocKey(null);
      }
    },
    [showDocToast]
  );

  // Prompt verification when tapping Notes, DPP, NYQ, or Syllabus PDF
  const handleOpenDocument = useCallback(
    async (docItem: PwDocViewerItem) => {
      setVerifyError('');
      const ok = await checkScopeAccess({
        batchId: docItem.batchId,
        subjectId: docItem.subjectId || undefined,
        contentId: docItem.contentId || undefined,
      });
      if (!ok) {
        setPendingBatch(null);
        setPendingSubject(null);
        setPendingDoc({ ...docItem, mode: docItem.mode || 'view' });
        setPendingVideo(null);
        setVerifyModalOpen(true);
        return;
      }
      if (docItem.mode === 'download') {
        await performDocDownload(docItem);
      } else {
        setActiveDoc(docItem);
      }
    },
    [checkScopeAccess, performDocDownload]
  );

  // Subjects for selectedBatch: combine Firestore published saved subjects + live batch details subjects
  const activeSubjects = useMemo(() => {
    if (!selectedBatch) return [];
    const savedForBatch = pwSubjects.filter(
      (s) => s.batchId === selectedBatch.id && s.published !== false
    );
    const bySubId = new Map<string, PwSubject>();
    for (const s of liveSubjects) {
      bySubId.set(s.subjectId, s);
    }
    for (const s of savedForBatch) {
      const existingLive = bySubId.get(s.subjectId);
      bySubId.set(s.subjectId, {
        ...existingLive,
        ...s,
        fileUrl: s.fileUrl || existingLive?.fileUrl || '',
        teacherName: s.teacherName || existingLive?.teacherName || '',
        imageUrl: s.imageUrl || existingLive?.imageUrl || '',
        lectureCount: existingLive?.lectureCount ?? s.lectureCount,
        tagCount: existingLive?.tagCount ?? s.tagCount,
      });
    }
    return Array.from(bySubId.values()).sort((a, b) => a.orderIndex - b.orderIndex);
  }, [selectedBatch, pwSubjects, liveSubjects]);

  // All valid contents for selectedBatch + selectedSubject (Firestore published saved + Live API loaded; broken links hidden)
  const allSubjectContents = useMemo(() => {
    if (!selectedBatch || !selectedSubject) return [];
    const byKey = new Map<string, PwContent>();
    const addIfMatch = (c: PwContent) => {
      if (c.published === false) return;
      if (c.batchId !== selectedBatch.id || c.subjectId !== selectedSubject.subjectId) return;
      if (!isValidPwDisplayContent(c)) return;
      const dedupKey = c.id;
      if (!byKey.has(dedupKey)) {
        byKey.set(dedupKey, c);
      }
    };
    for (const c of pwContents) addIfMatch(c);
    for (const c of liveContents) addIfMatch(c);
    return Array.from(byKey.values()).sort((a, b) => (a.lectureOrder ?? 0) - (b.lectureOrder ?? 0));
  }, [selectedBatch, selectedSubject, pwContents, liveContents]);

  // Chapters for selectedBatch + selectedSubject (populated chapters + non-empty topic headers from API)
  const subjectChapters = useMemo(() => {
    if (!selectedBatch || !selectedSubject) return [];
    const populatedChapterIds = new Set(allSubjectContents.map((c) => c.chapterId || 'general'));
    const map = new Map<string, PwChapter>();

    for (const ch of pwChapters) {
      if (ch.published === false) continue;
      if (ch.batchId === selectedBatch.id && ch.subjectId === selectedSubject.subjectId) {
        const key = ch.chapterId || 'general';
        if (populatedChapterIds.has(key) || ch.source === 'manual') map.set(key, ch);
      }
    }

    for (const ch of liveChapters) {
      if (ch.batchId === selectedBatch.id && ch.subjectId === selectedSubject.subjectId) {
        const key = ch.chapterId || 'general';
        if (!map.has(key)) map.set(key, ch);
      }
    }

    for (const c of allSubjectContents) {
      const chId = c.chapterId || 'general';
      if (!map.has(chId)) {
        map.set(chId, {
          id: `${selectedBatch.id}__${selectedSubject.subjectId}__${chId}`,
          batchId: selectedBatch.id,
          subjectId: selectedSubject.subjectId,
          chapterId: chId,
          name: c.chapterName || (chId === 'general' ? 'Core Lectures' : chId),
          orderIndex: map.size,
          source: 'api',
        });
      }
    }

    return Array.from(map.values()).sort((a, b) => a.orderIndex - b.orderIndex);
  }, [selectedBatch, selectedSubject, pwChapters, liveChapters, allSubjectContents]);

  // Filtered contents inside the active chapter
  const chapterContents = useMemo(() => {
    if (!selectedChapter) return [];
    const targetChId = selectedChapter.chapterId || 'general';
    return allSubjectContents.filter((c) => {
      const itemChId = c.chapterId || 'general';
      if (itemChId !== targetChId) return false;
      if (contentFilter !== 'all' && c.contentType !== contentFilter) return false;
      return true;
    });
  }, [selectedChapter, allSubjectContents, contentFilter]);

  // Ordered video playlist inside current chapter for Prev / Next / Autoplay
  const chapterPlaylist = useMemo(() => {
    if (!activeVideo) return [];
    const targetChId = activeVideo.chapterId || selectedChapter?.chapterId || 'general';
    const byId = new Map<string, PwContent>();
    for (const c of [...pwContents, ...liveContents]) {
      if (
        c.published !== false &&
        c.batchId === activeVideo.batchId &&
        c.subjectId === activeVideo.subjectId &&
        c.contentType === 'video' &&
        (c.chapterId || 'general') === targetChId &&
        isValidPwDisplayContent(c) &&
        !byId.has(c.id)
      ) {
        byId.set(c.id, c);
      }
    }
    return Array.from(byId.values()).sort((a, b) => (a.lectureOrder ?? 0) - (b.lectureOrder ?? 0));
  }, [activeVideo, selectedChapter, pwContents, liveContents]);

  const currentPlaylistIndex = useMemo(() => {
    if (!activeVideo) return -1;
    return chapterPlaylist.findIndex((c) => c.id === activeVideo.id);
  }, [activeVideo, chapterPlaylist]);

  const subjectContentCounts = useMemo(() => {
    if (!selectedBatch) return new Map<string, number>();
    const seen = new Set<string>();
    const map = new Map<string, number>();
    for (const c of [...pwContents, ...liveContents]) {
      if (c.published === false) continue;
      if (c.batchId !== selectedBatch.id || seen.has(c.id) || !isValidPwDisplayContent(c)) continue;
      seen.add(c.id);
      map.set(c.subjectId, (map.get(c.subjectId) || 0) + 1);
    }
    return map;
  }, [selectedBatch, pwContents, liveContents]);

  const subjectTypeBreakdown = useMemo(() => {
    if (!selectedBatch) return new Map<string, { video: number; note: number; dpp: number }>();
    const seen = new Set<string>();
    const map = new Map<string, { video: number; note: number; dpp: number }>();
    for (const c of [...pwContents, ...liveContents]) {
      if (c.published === false) continue;
      if (c.batchId !== selectedBatch.id || seen.has(c.id) || !isValidPwDisplayContent(c)) continue;
      seen.add(c.id);
      const cur = map.get(c.subjectId) || { video: 0, note: 0, dpp: 0 };
      if (c.contentType === 'video') cur.video++;
      else if (c.contentType === 'note') cur.note++;
      else if (c.contentType === 'dpp') cur.dpp++;
      map.set(c.subjectId, cur);
    }
    return map;
  }, [selectedBatch, pwContents, liveContents]);

  const subjectChapterCounts = useMemo(() => {
    if (!selectedBatch) return new Map<string, Set<string>>();
    const map = new Map<string, Set<string>>();
    for (const c of [...pwContents, ...liveContents]) {
      if (c.published === false) continue;
      if (c.batchId !== selectedBatch.id || !isValidPwDisplayContent(c)) continue;
      if (!map.has(c.subjectId)) map.set(c.subjectId, new Set());
      map.get(c.subjectId)!.add(c.chapterId || 'general');
    }
    for (const ch of liveChapters) {
      if (ch.batchId !== selectedBatch.id) continue;
      if (!map.has(ch.subjectId)) map.set(ch.subjectId, new Set());
      map.get(ch.subjectId)!.add(ch.chapterId || 'general');
    }
    return map;
  }, [selectedBatch, pwContents, liveContents, liveChapters]);

  const batchContentCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of pwContents) {
      if (c.published === false || !isValidPwDisplayContent(c)) continue;
      map.set(c.batchId, (map.get(c.batchId) || 0) + 1);
    }
    return map;
  }, [pwContents]);

  // Triggered whenever user taps Watch / Next / Previous video
  const handleRequestWatchVideo = useCallback(
    async (videoItem: PwContent) => {
      setVerifyError('');
      if (adminView || isProject45BatchById(videoItem.batchId)) {
        setAutoLandscape(true);
        void enterFullscreenAndLandscape(document.documentElement);
        setActiveVideo(videoItem);
        return;
      }

      // For students: anyone can enter any PW batch, and tapping a video triggers the batch's 40-member Telegram gate popup
      const matchingCatalog = catalogBatches.find((b) => b.id === videoItem.batchId);
      const matchingSaved = pwBatches.find((b) => b.id === videoItem.batchId);
      const batchForPopup: PwBatch =
        selectedBatch?.id === videoItem.batchId
          ? selectedBatch
          : matchingSaved ||
            (matchingCatalog
              ? { ...matchingCatalog, source: 'api' }
              : selectedBatch || {
                  id: videoItem.batchId,
                  name: 'PW Batch',
                  byName: '',
                  previewImage: '',
                  startDate: '',
                  endDate: '',
                  language: '',
                  className: '',
                  batchCode: '',
                  source: 'api',
                });
      setTelegramLockBatch(batchForPopup);
    },
    [adminView, isProject45BatchById, selectedBatch, pwBatches, catalogBatches]
  );

  const handleSubmitVerification = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetBatchId =
      pendingVideo?.batchId ||
      pendingDoc?.batchId ||
      pendingSubject?.batchId ||
      pendingBatch?.id;
    if (!targetBatchId) return;
    const nameCheck = validateStudentEntryName(verifyName);
    if (!nameCheck.valid) {
      setVerifyError(nameCheck.error || 'Please enter a valid Student Name (max 3 words).');
      return;
    }
    if (!verifyPassword) {
      setVerifyError('Please enter Password.');
      return;
    }
    if (isBlockedCr7Password(verifyPassword)) {
      setVerifyError('CR7 password is disabled by Admin.');
      return;
    }

    const subjectId = pendingVideo?.subjectId || pendingDoc?.subjectId || pendingSubject?.subjectId || '';
    const contentId =
      pendingVideo?.childId || pendingVideo?.id || pendingDoc?.contentId || '';
    const scopeType: VerificationScopeType = pendingVideo || pendingDoc
      ? 'content'
      : pendingSubject
        ? 'subject'
        : 'batch';
    const targetLabel =
      pendingVideo?.title ||
      pendingDoc?.title ||
      pendingSubject?.name ||
      pendingBatch?.name ||
      targetBatchId;

    setVerifySubmitting(true);
    setVerifyError('');
    try {
      const res = await fetch('/api/verification/verify', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          studentName: nameCheck.cleaned,
          password: verifyPassword,
          batchId: targetBatchId,
          ...(subjectId ? { subjectId } : {}),
          ...(contentId ? { contentId } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success || !data.grant) {
        void recordVerificationAttempt({
          credId: 'unmatched',
          enteredName: nameCheck.cleaned,
          batchId: targetBatchId,
          scopeType,
          subjectId: subjectId || undefined,
          contentId: contentId || undefined,
          targetLabel,
          status: 'failed',
          expiresAtMs: 0,
        });
        setVerifyError(data?.error || 'Incorrect Password or invalid credentials.');
        return;
      }
      setActiveGrants(Array.isArray(data.grants) ? data.grants : [data.grant]);
      setClockMs(Date.now());
      void recordVerificationLog(data.grant as StudentVerificationGrant, {
        scopeType,
        subjectId: subjectId || undefined,
        contentId: contentId || undefined,
        targetLabel,
      });

      const targetVideo = pendingVideo;
      const targetDoc = pendingDoc;
      const targetSubject = pendingSubject;
      const targetBatch = pendingBatch;
      setVerifyPassword('');
      setVerifyModalOpen(false);
      setPendingVideo(null);
      setPendingDoc(null);
      setPendingSubject(null);
      setPendingBatch(null);

      if (targetVideo) {
        setAutoLandscape(true);
        void enterFullscreenAndLandscape(document.documentElement);
        setActiveVideo(targetVideo);
      } else if (targetDoc) {
        if (targetDoc.mode === 'download') {
          void performDocDownload(targetDoc);
        } else {
          setActiveDoc(targetDoc);
        }
      } else if (targetSubject) {
        setSelectedSubject(targetSubject);
        setSelectedChapter(null);
        setContentFilter('all');
        void loadSubjectContents(targetSubject.batchId, targetSubject.subjectId, targetSubject.slug, false);
      } else if (targetBatch) {
        void proceedOpenBatch(targetBatch);
      }
    } catch {
      setVerifyError('Network error while verifying credentials. Please try again.');
    } finally {
      setVerifySubmitting(false);
    }
  };

  const handleLogoutVerification = async () => {
    try {
      await fetch('/api/verification/logout', { method: 'POST', credentials: 'include' });
    } catch {
      // ignore
    }
    setActiveGrants([]);
  };

  // Automatic lock, kickback & re-prompt watcher when verification timer expires OR Admin pauses password
  useEffect(() => {
    if (adminView) return;
    if (activeVideo && !verifyModalOpen && !isProject45BatchById(activeVideo.batchId)) {
      const protection = resolveScopeProtection({
        batchId: activeVideo.batchId,
        subjectId: activeVideo.subjectId,
        contentId: activeVideo.childId || activeVideo.id,
        settings: verificationSettings,
        batchRules: verificationBatchRules,
        scopeRules: verificationScopeRules,
      });
      if (protection.required && !getActiveGrantForScope(protection.matchingScopeKeys)) {
        if (videoElRef.current && !videoElRef.current.paused) {
          videoElRef.current.pause();
        }
        void exitFullscreenAndLandscape();
        setPendingVideo(activeVideo);
        setPendingDoc(null);
        setPendingSubject(null);
        setPendingBatch(null);
        setActiveVideo(null);
        showDocToast('Access paused by Admin.');
        setVerifyError('Access paused by Admin or verification timer expired. Please enter an active Password.');
        setVerifyModalOpen(true);
      }
    } else if (activeDoc && !verifyModalOpen && !isProject45BatchById(activeDoc.batchId)) {
      const protection = resolveScopeProtection({
        batchId: activeDoc.batchId,
        subjectId: activeDoc.subjectId,
        contentId: activeDoc.contentId,
        settings: verificationSettings,
        batchRules: verificationBatchRules,
        scopeRules: verificationScopeRules,
      });
      if (protection.required && !getActiveGrantForScope(protection.matchingScopeKeys)) {
        setPendingDoc(activeDoc);
        setPendingVideo(null);
        setPendingSubject(null);
        setPendingBatch(null);
        setActiveDoc(null);
        showDocToast('Access paused by Admin.');
        setVerifyError('Access paused by Admin or verification timer expired. Please enter an active Password.');
        setVerifyModalOpen(true);
      }
    }
  }, [
    adminView,
    isProject45BatchById,
    clockMs,
    activeVideo,
    activeDoc,
    verifyModalOpen,
    verificationSettings,
    verificationBatchRules,
    verificationScopeRules,
    getActiveGrantForScope,
    showDocToast,
  ]);

  // Show/auto-hide controls timer
  const resetControlsAutoHide = useCallback(() => {
    setControlsVisible(true);
    if (hideControlsTimerRef.current) {
      window.clearTimeout(hideControlsTimerRef.current);
    }
    hideControlsTimerRef.current = window.setTimeout(() => {
      if (videoElRef.current && !videoElRef.current.paused) {
        setControlsVisible(false);
        setQualityMenuOpen(false);
        setSpeedMenuOpen(false);
      }
    }, 3000);
  }, []);

  // Track Fullscreen changes
  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Setup Shaka Player & Quality Options whenever activeVideo opens/changes
  useEffect(() => {
    let cancelled = false;

    const refreshVariantTracks = (player: unknown) => {
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const tracks = ((player as any).getVariantTracks?.() || []) as Array<{
          height?: number;
          bandwidth?: number;
          active?: boolean;
        }>;
        const byHeight = new Map<number, { height: number; bandwidth: number; track: unknown }>();
        for (const t of tracks) {
          const h = Number(t.height || 0);
          const bw = Number(t.bandwidth || 0);
          if (h <= 0) continue;
          const prev = byHeight.get(h);
          if (!prev || bw > prev.bandwidth) {
            byHeight.set(h, { height: h, bandwidth: bw, track: t });
          }
        }
        const sorted = Array.from(byHeight.values())
          .sort((a, b) => b.height - a.height)
          .map((item) => ({
            label: `${item.height}p`,
            height: item.height,
            bandwidth: item.bandwidth,
            track: item.track,
          }));
        if (!cancelled) {
          setQualityOptions(sorted);
        }
      } catch {
        // ignore track inspection failure
      }
    };

    const setupPlayer = async () => {
      if (!activeVideo) return;
      setPlayerLoading(true);
      setPlayerError('');
      setActiveEmbedUrl(null);
      setResolvedVideoSource(null);
      setQualityOptions([]);
      setSelectedQualityLabel('Auto');
      setQualityMenuOpen(false);
      setSpeedMenuOpen(false);
      setCountdownNextSec(null);
      setResumedBanner('');
      setCurrentTime(0);
      setDuration(0);
      setBufferedPct(0);
      restoredForVideoIdRef.current = '';

      if (shakaInstanceRef.current) {
        try {
          await shakaInstanceRef.current.destroy();
        } catch {
          // ignore
        }
        shakaInstanceRef.current = null;
      }

      const resolveFreshPlayStream = async () => {
        if (!activeVideo.childId || !activeVideo.batchId || !activeVideo.subjectId) {
          return { ok: false as const, error: 'Missing lecture stream identifier.' };
        }
        const effectiveVideoId = activeVideo.videoId || activeVideo.vid || activeVideo.childId;
        const qs = new URLSearchParams({
          batchId: activeVideo.batchId,
          subjectId: activeVideo.subjectId,
          childId: activeVideo.childId,
          videoId: effectiveVideoId,
          type: 'BATCHES',
          videoContainerType: 'DASH',
          ...(activeVideo.vid ? { findKey: activeVideo.vid } : {}),
        });
        const res = await fetch(`/api/pw/play?${qs.toString()}`, {
          credentials: 'include',
          headers: adminView
            ? {
                'x-admin-view': '1',
                ...(adminPin ? { 'x-admin-pin': adminPin } : {}),
              }
            : undefined,
        });
        const pj = await res.json();
        if (res.status === 403 && pj?.verificationRequired) {
          return { ok: false as const, verificationRequired: true };
        }
        const nested = pj?.data && typeof pj.data === 'object' ? pj.data : {};
        const resolvedBaseUrl = normalizeExternalUrl(pj?.baseUrl || nested.baseUrl || '');
        const resolvedUrl =
          normalizeExternalUrl(pj?.streamUrl || nested.streamUrl || '') ||
          normalizeExternalUrl(pj?.url || nested.url || '') ||
          normalizeExternalUrl(pj?.directUrl || nested.directUrl || '') ||
          resolvedBaseUrl;
        const proxyManifestUrl =
          typeof pj?.proxyManifestUrl === 'string' &&
          pj.proxyManifestUrl.startsWith('/api/pw/stream/')
            ? pj.proxyManifestUrl
            : '';
        const resolvedSigExp =
          Number(
            pj?.signatureExpireAt ||
              nested.signatureExpireAt ||
              pj?.session?.signatureExpireAt ||
              nested.session?.signatureExpireAt ||
              0
          ) || undefined;
        if (pj?.success && (resolvedUrl || proxyManifestUrl)) {
          return {
            ok: true as const,
            streamUrl: resolvedUrl,
            proxyManifestUrl,
            baseUrl: resolvedBaseUrl || resolvedUrl,
            urlType: String(pj?.urlType || nested.urlType || ''),
            videoContainer: String(pj?.videoContainer || nested.videoContainer || 'DASH'),
            signatureExpireAt: resolvedSigExp,
            dataFrom: String(pj?.dataFrom || nested.dataFrom || ''),
            clearKeysJson: nested.clearKeys ? JSON.stringify(nested.clearKeys) : '',
          };
        }
        return {
          ok: false as const,
          authRequired: res.status === 401 || Boolean(pj?.authRequired),
          permissionDenied: res.status === 403 || Boolean(pj?.permissionDenied),
          error:
            res.status === 401 || pj?.authRequired
              ? pj?.error || 'PW upstream stream auth required (401). Configure PW_AUTH_TOKEN on the server.'
              : res.status === 403 || pj?.permissionDenied
                ? pj?.error || 'Access denied by PW upstream permissions or enrollment.'
                : pj?.message || pj?.error || 'Could not resolve playable video stream.',
        };
      };

      let streamSrc =
        normalizeExternalUrl(activeVideo.streamUrl) ||
        normalizeExternalUrl(activeVideo.directUrl) ||
        normalizeExternalUrl(activeVideo.url);
      let playbackProxyUrl = '';
      let resolvedBaseUrl = streamSrc;
      let resolvedUrlType = '';
      let resolvedContainer = 'DASH';
      let resolvedSigExp = activeVideo.signatureExpireAt;
      let resolvedDataFrom = '';
      let clearKeysJson = activeVideo.clearKeysJson || '';
      const isDirectEmbed = Boolean(streamSrc && resolveEmbeddedVideoUrl(streamSrc));
      const isSignedExpired =
        Boolean(activeVideo.signatureExpireAt) &&
        Number(activeVideo.signatureExpireAt) > 0 &&
        Number(activeVideo.signatureExpireAt) < Date.now() + 30000;

      // Resolve authorized playback + same-origin proxy manifest via /api/pw/play -> https://pww.peedablu.com/api/resolve/video-url-details
      if (
        !isDirectEmbed &&
        activeVideo.childId &&
        activeVideo.batchId &&
        activeVideo.subjectId &&
        (!playbackProxyUrl || !streamSrc || isSignedExpired || !activeVideo.signatureExpireAt)
      ) {
        try {
          const fresh = await resolveFreshPlayStream();
          if (cancelled) return;
          if (fresh.verificationRequired && !isProject45BatchById(activeVideo.batchId)) {
            setPendingVideo(activeVideo);
            setPendingBatch(null);
            setPendingSubject(null);
            setPendingDoc(null);
            setActiveVideo(null);
            setPlayerLoading(false);
            setVerifyModalOpen(true);
            return;
          }
          if (fresh.ok && (fresh.streamUrl || fresh.proxyManifestUrl)) {
            if (fresh.streamUrl) streamSrc = fresh.streamUrl;
            if (fresh.proxyManifestUrl) playbackProxyUrl = fresh.proxyManifestUrl;
            resolvedBaseUrl = fresh.baseUrl || streamSrc;
            resolvedUrlType = fresh.urlType || '';
            resolvedContainer = fresh.videoContainer || 'DASH';
            resolvedSigExp = fresh.signatureExpireAt ?? resolvedSigExp;
            resolvedDataFrom = fresh.dataFrom || '';
            if (fresh.clearKeysJson) clearKeysJson = fresh.clearKeysJson;
          } else if (fresh.authRequired || fresh.permissionDenied || (!streamSrc && !playbackProxyUrl)) {
            setPlayerError(fresh.error || 'Could not resolve playable video stream.');
            setPlayerLoading(false);
            return;
          }
        } catch {
          if (!streamSrc && !playbackProxyUrl && !cancelled) {
            setPlayerError('Failed to connect to PW stream proxy.');
            setPlayerLoading(false);
            return;
          }
        }
      }

      if (!streamSrc && !playbackProxyUrl) {
        setPlayerError('No playable video URL found for this item.');
        setPlayerLoading(false);
        return;
      }

      if (!cancelled) {
        setResolvedVideoSource({
          url: streamSrc || playbackProxyUrl,
          baseUrl: resolvedBaseUrl || streamSrc,
          urlType: resolvedUrlType,
          videoContainer: resolvedContainer,
          signatureExpireAt: resolvedSigExp,
          dataFrom: resolvedDataFrom,
          clearKeysJson,
        });
      }

      // Check for embeddable YouTube / Vimeo / Drive video URL
      const embed = resolveEmbeddedVideoUrl(streamSrc);
      if (embed) {
        if (!cancelled) {
          setActiveEmbedUrl(embed);
          setPlayerLoading(false);
        }
        return;
      }

      if (!videoElRef.current) {
        setPlayerLoading(false);
        return;
      }

      const loadShakaSource = async (targetSrc: string, targetKeysJson: string) => {
        shaka.polyfill?.installAll?.();
        if (!shaka.Player?.isBrowserSupported?.() || !videoElRef.current) return false;
        videoElRef.current.removeAttribute('src');
        const player = new shaka.Player();
        await player.attach(videoElRef.current);
        shakaInstanceRef.current = player;

        if (targetKeysJson) {
          try {
            const parsedKeys = JSON.parse(targetKeysJson) as Record<string, string>;
            if (parsedKeys && typeof parsedKeys === 'object' && Object.keys(parsedKeys).length > 0) {
              player.configure({
                drm: {
                  clearKeys: parsedKeys,
                },
              });
            }
          } catch {
            // ignore malformed clearKeys
          }
        }

        player.addEventListener('trackschanged', () => refreshVariantTracks(player));
        player.addEventListener('adaptation', () => refreshVariantTracks(player));
        player.addEventListener('error', (event: Event) => {
          const detail = (event as Event & { detail?: { message?: string; code?: number } }).detail;
          if (!cancelled) {
            setPlayerError(
              `Stream error${detail?.code ? ` (${detail.code})` : ''}. Try "Refresh Stream" or check connection.`
            );
          }
        });

        await player.load(targetSrc);
        if (!cancelled) {
          refreshVariantTracks(player);
          setPlayerLoading(false);
        }
        return true;
      };

      const shakaPrimarySrc = playbackProxyUrl || streamSrc;
      try {
        if (await loadShakaSource(shakaPrimarySrc, clearKeysJson)) return;
      } catch {
        // Attempt one automatic live stream refresh on initial Shaka failure (e.g. expired signature or direct CDN CORS)
        if (!cancelled && activeVideo.childId && activeVideo.batchId && activeVideo.subjectId) {
          try {
            if (shakaInstanceRef.current) {
              await shakaInstanceRef.current.destroy().catch(() => {});
              shakaInstanceRef.current = null;
            }
            const freshRetry = await resolveFreshPlayStream();
            if (!cancelled && freshRetry.ok && (freshRetry.proxyManifestUrl || freshRetry.streamUrl)) {
              streamSrc = freshRetry.streamUrl || streamSrc;
              playbackProxyUrl = freshRetry.proxyManifestUrl || playbackProxyUrl;
              clearKeysJson = freshRetry.clearKeysJson || clearKeysJson;
              setResolvedVideoSource({
                url: streamSrc || playbackProxyUrl,
                baseUrl: freshRetry.baseUrl || streamSrc,
                urlType: freshRetry.urlType || '',
                videoContainer: freshRetry.videoContainer || 'DASH',
                signatureExpireAt: freshRetry.signatureExpireAt ?? resolvedSigExp,
                dataFrom: freshRetry.dataFrom || '',
                clearKeysJson,
              });
              if (await loadShakaSource(playbackProxyUrl || streamSrc, clearKeysJson)) return;
            }
          } catch {
            // Fall through to native HTML5 video fallback
          }
        }
      }

      if (!cancelled && videoElRef.current) {
        videoElRef.current.src = playbackProxyUrl || streamSrc;
        setPlayerLoading(false);
      }
    };

    void setupPlayer();

    return () => {
      cancelled = true;
      if (shakaInstanceRef.current) {
        void shakaInstanceRef.current.destroy().catch(() => {});
        shakaInstanceRef.current = null;
      }
    };
  }, [activeVideo]);

  // Countdown for Auto-Play Next Lecture
  useEffect(() => {
    if (countdownNextSec === null) return;
    if (countdownNextSec <= 0) {
      setCountdownNextSec(null);
      if (currentPlaylistIndex >= 0 && currentPlaylistIndex + 1 < chapterPlaylist.length) {
        void handleRequestWatchVideo(chapterPlaylist[currentPlaylistIndex + 1]);
      }
      return;
    }
    const timer = window.setTimeout(() => {
      setCountdownNextSec((prev) => (prev === null ? null : prev - 1));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [countdownNextSec, currentPlaylistIndex, chapterPlaylist, handleRequestWatchVideo]);

  const handleSelectQuality = (opt: QualityOption | 'auto') => {
    const player = shakaInstanceRef.current;
    setQualityMenuOpen(false);
    if (!player) return;
    if (opt === 'auto') {
      player.configure({ abr: { enabled: true } });
      setSelectedQualityLabel('Auto');
      return;
    }
    player.configure({ abr: { enabled: false } });
    player.selectVariantTrack(opt.track, true);
    setSelectedQualityLabel(opt.label);
  };

  const handleSelectSpeed = (rate: number) => {
    setPlaybackRate(rate);
    setSpeedMenuOpen(false);
    if (videoElRef.current) {
      videoElRef.current.playbackRate = rate;
    }
  };

  const togglePlayPause = useCallback(() => {
    const el = videoElRef.current;
    if (!el) return;
    if (el.paused) {
      void el.play().catch(() => {});
    } else {
      el.pause();
    }
    resetControlsAutoHide();
  }, [resetControlsAutoHide]);

  const seekBy = useCallback(
    (deltaSec: number) => {
      const el = videoElRef.current;
      if (!el) return;
      const target = Math.min(Math.max(0, el.currentTime + deltaSec), el.duration || Infinity);
      el.currentTime = target;
      setCurrentTime(target);
      resetControlsAutoHide();
    },
    [resetControlsAutoHide]
  );

  // Direct mobile fullscreen + landscape when PW video opens
  useEffect(() => {
    if (!activeVideo) return;
    setAutoLandscape(true);
    const timer = window.setTimeout(() => {
      void enterFullscreenAndLandscape(playerContainerRef.current, videoElRef.current);
    }, 60);
    return () => window.clearTimeout(timer);
  }, [activeVideo]);

  const activeVideoCommentKey = useMemo(() => {
    if (!activeVideo) return '';
    return buildVideoCommentKey(
      'pw',
      activeVideo.batchId || selectedBatch?.id || 'batch',
      activeVideo.vid || activeVideo.childId || activeVideo.id || activeVideo.title
    );
  }, [activeVideo, selectedBatch?.id]);

  const handleCloseVideoPlayer = useCallback(() => {
    setActiveVideo(null);
    setResolvedVideoSource(null);
    setCommentsOpen(false);
    setVideoCommentsCount(0);
    setAutoLandscape(false);
    void exitFullscreenAndLandscape();
  }, []);

  const handleDownloadActiveVideo = useCallback(async () => {
    if (!activeVideo) return;
    const rawUrl =
      resolvedVideoSource?.url ||
      normalizeExternalUrl(activeVideo.streamUrl) ||
      normalizeExternalUrl(activeVideo.directUrl) ||
      normalizeExternalUrl(activeVideo.url);
    if (!rawUrl) {
      showDocToast('Video stream link is still loading. Please wait a moment.');
      return;
    }
    const keys = resolvedVideoSource?.clearKeysJson || activeVideo.clearKeysJson || '';
    setDownloadingVideo(true);
    setVideoDownloadProgress(0);
    let completed = false;
    try {
      await downloadVideoFile(rawUrl, activeVideo.title, keys, (pct) => {
        setVideoDownloadProgress(pct);
      });
      completed = true;
      setVideoDownloadProgress(100);
      showDocToast(`"${activeVideo.title}" downloaded!`);
      window.setTimeout(() => {
        setDownloadingVideo(false);
        setVideoDownloadProgress(null);
      }, 900);
    } catch (err) {
      showDocToast(err instanceof Error ? err.message : 'Video download failed.');
    } finally {
      if (!completed) {
        setDownloadingVideo(false);
        setVideoDownloadProgress(null);
      }
    }
  }, [activeVideo, resolvedVideoSource, showDocToast]);

  const toggleFullscreen = useCallback(async () => {
    const container = playerContainerRef.current;
    if (!container) return;
    try {
      if (document.fullscreenElement) {
        await exitFullscreenAndLandscape();
      } else {
        await enterFullscreenAndLandscape(container, videoElRef.current);
      }
    } catch {
      // ignore if fullscreen denied
    }
  }, []);

  const togglePip = async () => {
    const el = videoElRef.current as (HTMLVideoElement & { requestPictureInPicture?: () => Promise<unknown> }) | null;
    if (!el) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else if (typeof el.requestPictureInPicture === 'function') {
        await el.requestPictureInPicture();
      }
    } catch {
      // ignore unsupported PiP
    }
  };

  // Keyboard shortcuts inside open video player
  useEffect(() => {
    if (!activeVideo) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (verifyModalOpen) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const key = e.key.toLowerCase();
      if (key === ' ' || key === 'k') {
        e.preventDefault();
        togglePlayPause();
      } else if (e.key === 'ArrowLeft' || key === 'j') {
        e.preventDefault();
        seekBy(-10);
      } else if (e.key === 'ArrowRight' || key === 'l') {
        e.preventDefault();
        seekBy(10);
      } else if (key === 'f') {
        e.preventDefault();
        void toggleFullscreen();
      } else if (key === 'm') {
        e.preventDefault();
        if (videoElRef.current) {
          videoElRef.current.muted = !videoElRef.current.muted;
          setIsMuted(videoElRef.current.muted);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeVideo, verifyModalOpen, togglePlayPause, seekBy, toggleFullscreen]);

  const handleRefreshLiveStream = async () => {
    if (!activeVideo || !activeVideo.childId) return;
    setRefreshingStream(true);
    setPlayerError('');
    try {
      const effectiveVideoId = activeVideo.videoId || activeVideo.vid || activeVideo.childId;
      const qs = new URLSearchParams({
        batchId: activeVideo.batchId,
        subjectId: activeVideo.subjectId,
        childId: activeVideo.childId,
        videoId: effectiveVideoId,
        type: 'BATCHES',
        videoContainerType: 'DASH',
        ...(activeVideo.vid ? { findKey: activeVideo.vid } : {}),
      });
      const res = await fetch(`/api/pw/play?${qs.toString()}`, {
        credentials: 'include',
        headers: adminView
          ? {
              'x-admin-view': '1',
              ...(adminPin ? { 'x-admin-pin': adminPin } : {}),
            }
          : undefined,
      });
      const pj = await res.json();
      if (res.status === 403 && pj?.verificationRequired) {
        setPendingVideo(activeVideo);
        setPendingBatch(null);
        setPendingSubject(null);
        setPendingDoc(null);
        setActiveVideo(null);
        setVerifyModalOpen(true);
        return;
      }
      const nested = pj?.data && typeof pj.data === 'object' ? pj.data : {};
      const nextUrl = normalizeExternalUrl(
        pj?.streamUrl || nested.streamUrl || pj?.url || nested.url || pj?.directUrl || ''
      );
      const nextSigExp =
        Number(
          pj?.signatureExpireAt ||
            nested.signatureExpireAt ||
            pj?.session?.signatureExpireAt ||
            nested.session?.signatureExpireAt ||
            0
        ) || Date.now() + 600000;
      if (pj?.success && nextUrl) {
        setActiveVideo((prev) =>
          prev
            ? {
                ...prev,
                url: nextUrl,
                streamUrl: pj.streamUrl || nested.streamUrl || nextUrl,
                directUrl: pj.directUrl || nested.directUrl || prev.directUrl,
                signedUrl: pj.signedUrl || nested.signedUrl || prev.signedUrl,
                signatureExpireAt: nextSigExp,
                clearKeysJson: nested.clearKeys
                  ? JSON.stringify(nested.clearKeys)
                  : prev.clearKeysJson,
              }
            : null
        );
      } else {
        setPlayerError(pj?.message || pj?.error || 'Could not refresh stream from PW API.');
      }
    } catch {
      setPlayerError('Failed to connect to PW stream proxy.');
    } finally {
      setRefreshingStream(false);
    }
  };

  const handleBackNavigation = () => {
    if (selectedChapter) {
      setSelectedChapter(null);
    } else if (selectedSubject) {
      setSelectedSubject(null);
    } else if (selectedBatch) {
      setSelectedBatch(null);
    } else {
      onBack();
    }
  };

  const headerBackLabel = selectedChapter
    ? 'Chapters'
    : selectedSubject
      ? 'Subjects'
      : selectedBatch
        ? 'All Batches'
        : 'Back';

  const headerTitle = selectedChapter
    ? selectedChapter.name
    : selectedSubject
      ? selectedSubject.name
      : selectedBatch
        ? selectedBatch.name
        : 'SHADOW STUDY · CBSE 9th & 10th';

  const currentBatchGrant = selectedBatch ? getActiveGrantForBatch(selectedBatch.id) : null;
  const currentBatchProtected = selectedBatch
    ? isBatchVerificationRequired(
        selectedBatch.id,
        verificationSettings,
        verificationBatchRules,
        verificationScopeRules
      )
    : false;

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  const isLandscapeTheatre = autoLandscape || isFullscreen;
  const useRotatedLandscape = autoLandscape && isPortraitViewport && !isFullscreen;

  return (
    <div className="min-h-screen bg-[#13141f] text-white relative overflow-x-hidden flex flex-col">
      {/* Deep charcoal-violet & warm amber ambient backdrop */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-x-0 top-0 h-[440px]"
        style={{
          background:
            'radial-gradient(ellipse 68% 72% at 50% 6%, rgba(82, 60, 128, 0.30) 0%, rgba(234, 88, 12, 0.08) 46%, transparent 78%)',
        }}
      />

      {/* Premium Logo Opening Splash on PW App Click */}
      <AnimatePresence>
        {initialLoading && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0, scale: 1.03 }}
            transition={{ duration: 0.35, ease: EASE_SMOOTH }}
            className="fixed inset-0 z-[80] bg-[#13141f] flex flex-col items-center justify-center px-6 overflow-hidden"
          >
            <div
              aria-hidden="true"
              className="pointer-events-none fixed inset-x-0 top-0 h-[520px]"
              style={{
                background:
                  'radial-gradient(ellipse 68% 72% at 50% 18%, rgba(139, 92, 246, 0.28) 0%, rgba(234, 88, 12, 0.12) 48%, transparent 80%)',
              }}
            />

            <motion.div
              initial={{ opacity: 0, scale: 0.84, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              transition={{ duration: 0.5, ease: EASE_SMOOTH }}
              className="relative z-10 flex flex-col items-center text-center max-w-sm"
            >
              <div className="relative">
                <motion.div
                  aria-hidden="true"
                  animate={{ scale: [1, 1.12, 1], opacity: [0.45, 0.85, 0.45] }}
                  transition={{ duration: 1.8, repeat: Infinity, ease: 'easeInOut' }}
                  className="absolute -inset-3 rounded-full bg-[#ea580c]/20 blur-xl"
                />
                <div className="relative w-28 h-28 sm:w-32 sm:h-32 rounded-full p-[3px] bg-gradient-to-b from-amber-300/95 via-[#ea580c] to-[#8b5cf6] shadow-[0_0_54px_rgba(234,88,12,0.38)]">
                  <div className="w-full h-full rounded-full overflow-hidden bg-[#14151e]">
                    <AppThumbnail
                      src={effectivePwLogo}
                      alt={pwAppName || 'PW'}
                      className="w-full h-full object-cover"
                    />
                  </div>
                </div>
              </div>

              <motion.div
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.42, delay: 0.12, ease: EASE_SMOOTH }}
                className="mt-6 space-y-1.5"
              >
                <p className="text-[11px] font-bold uppercase tracking-[0.22em] text-amber-400">
                  {brandName}
                </p>
                <h2 className="font-display text-2xl sm:text-3xl font-bold text-white tracking-tight text-balance">
                  {pwAppName || 'PW'} · CBSE Batches
                </h2>
                <p className="text-xs text-zinc-400">
                  Opening live lectures, notes &amp; DPPs...
                </p>
              </motion.div>

              <div className="mt-6 w-52 h-1.5 rounded-full bg-[#181924] border border-white/[0.12] overflow-hidden">
                <motion.div
                  initial={{ x: '-100%' }}
                  animate={{ x: '0%' }}
                  transition={{ duration: 1.35, ease: 'easeOut' }}
                  className="h-full w-full bg-gradient-to-r from-[#8b5cf6] via-[#ec4899] to-[#f59e0b]"
                />
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Sticky Header */}
      <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#0b0c12]/92 backdrop-blur-xl">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={handleBackNavigation}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#181924] hover:bg-[#222436] border border-white/[0.14] hover:border-amber-500/45 text-xs font-semibold text-zinc-200 transition-colors cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-4 h-4 text-amber-400" />
              <span>{headerBackLabel}</span>
            </button>

            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-full p-[1.5px] bg-gradient-to-b from-amber-300/90 via-[#ea580c] to-[#8b5cf6]/85 shrink-0 shadow-[0_0_18px_rgba(234,88,12,0.28)]">
                <div className="w-full h-full rounded-full overflow-hidden bg-[#14151e]">
                  <AppThumbnail
                    src={effectivePwLogo}
                    alt={pwAppName || brandName}
                    className="w-full h-full object-cover"
                  />
                </div>
              </div>
              <div className="min-w-0">
                <h1 className="font-display text-sm sm:text-base font-bold text-white tracking-tight truncate">
                  {headerTitle}
                </h1>
              </div>
            </div>
          </div>

          {!selectedBatch && !initialLoading && (
            <div className="hidden md:flex items-center flex-1 max-w-md bg-[#1f2330] border border-white/[0.16] focus-within:border-[#8b5cf6]/70 rounded-xl px-3 h-10 gap-2 transition-colors">
              <Search className="w-4 h-4 text-zinc-400 shrink-0" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search CBSE Class 9th & 10th batches (e.g. Udaan, Neev)..."
                className="flex-1 bg-transparent text-xs text-white placeholder:text-zinc-500 focus:outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="text-zinc-400 hover:text-white cursor-pointer"
                  aria-label="Clear search"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          )}

          <div className="flex items-center gap-2 shrink-0">
            {activeGrants.some((g) => g.expiresAtMs > clockMs) && (
              <button
                type="button"
                onClick={handleLogoutVerification}
                className="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#282012] hover:bg-[#322816] border border-[#b47a1c]/60 text-xs font-medium text-amber-300 cursor-pointer whitespace-nowrap"
                title="Active student verification — click to lock session"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>Verified</span>
              </button>
            )}
            <button
              type="button"
              onClick={onBack}
              className="px-3.5 py-2 rounded-xl bg-gradient-to-r from-[#8b5cf6] via-[#c048c0] to-[#fb7185] hover:brightness-110 text-white text-xs font-bold transition-all whitespace-nowrap cursor-pointer shadow-[0_4px_18px_rgba(139,92,246,0.28)]"
            >
              Home Portal
            </button>
          </div>
        </div>
      </header>

      {/* Main Container */}
      <main className="relative z-10 flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
        {initialLoading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div
                key={idx}
                className="rounded-2xl bg-[#12131c] border border-white/[0.1] overflow-hidden animate-pulse"
              >
                <div className="h-44 bg-[#1c1e2e]" />
                <div className="p-5 space-y-3">
                  <div className="h-5 w-3/4 rounded bg-white/[0.07]" />
                  <div className="h-3.5 w-1/2 rounded bg-white/[0.05]" />
                  <div className="pt-2 flex gap-2.5">
                    <div className="h-10 flex-1 rounded-xl bg-[#8b5cf6]/15" />
                    <div className="h-10 flex-1 rounded-xl bg-white/[0.04]" />
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : !selectedBatch ? (
          /* LEVEL 1: BATCHES LIST VIEW */
          <div className="space-y-6">
            {/* Mobile Search */}
            <div className="flex md:hidden items-center bg-[#1f2330] border border-white/[0.16] focus-within:border-[#8b5cf6]/70 rounded-xl px-3 h-11 gap-2">
              <Search className="w-4 h-4 text-zinc-400 shrink-0" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search batches..."
                className="flex-1 bg-transparent text-sm text-white placeholder:text-zinc-500 focus:outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="text-zinc-400 hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            {/* Tabs & Class Filter Controls */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1 p-1 rounded-xl bg-[#14151e] border border-white/[0.12]">
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('all');
                    setCurrentPage(1);
                  }}
                  className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    activeTab === 'all'
                      ? 'bg-[#282012] border border-[#b47a1c]/65 text-white'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  All Batches
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('synced');
                    setCurrentPage(1);
                  }}
                  className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    activeTab === 'synced'
                      ? 'bg-[#282012] border border-[#b47a1c]/65 text-white'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  Synced in Portal ({syncedClass910Batches.length})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('enrolled');
                    setCurrentPage(1);
                  }}
                  className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    activeTab === 'enrolled'
                      ? 'bg-[#282012] border border-[#b47a1c]/65 text-white'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  Enrolled ({enrolledIds.length})
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 overflow-x-auto">
                {[
                  { key: '', label: 'All CBSE (9th & 10th)' },
                  {
                    key: '10',
                    label: class10Total > 0 ? `CBSE Class 10th (${class10Total})` : 'CBSE Class 10th',
                  },
                  {
                    key: '9',
                    label: class9Total > 0 ? `CBSE Class 9th (${class9Total})` : 'CBSE Class 9th',
                  },
                  ...(customManualBatchCount > 0
                    ? [{ key: 'custom', label: `Custom Batches (${customManualBatchCount})` }]
                    : []),
                ].map((item) => (
                  <button
                    key={item.key || 'all'}
                    type="button"
                    onClick={() => {
                      setClassFilter(item.key);
                      setCurrentPage(1);
                    }}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      classFilter === item.key
                        ? 'bg-gradient-to-r from-[#8b5cf6] to-[#ec4899] border-transparent text-white font-semibold'
                        : 'bg-[#14151e] border-white/[0.12] text-zinc-300 hover:text-white hover:border-[#947d2a]'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => void fetchCatalogBatches(true)}
                  disabled={catalogRefreshing || catalogLoading}
                  title={
                    catalogUpdatedAt
                      ? `Last API sync: ${new Date(catalogUpdatedAt).toLocaleTimeString()}${catalogApiSource ? ` (${catalogApiSource})` : ''}`
                      : 'Fetch latest Class 9th & 10th batches from API'
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#282012] hover:bg-[#322816] border border-[#b47a1c]/55 text-amber-300 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${catalogRefreshing ? 'animate-spin' : ''}`} />
                  {catalogRefreshing ? 'Updating...' : 'Update Batches'}
                </button>
              </div>
            </div>

            {catalogError && mergedBatches.length === 0 && (
              <div className="rounded-2xl bg-rose-500/10 border border-rose-500/25 p-4 text-xs text-rose-300">
                {catalogError}
              </div>
            )}

            {mergedBatches.length === 0 && !catalogLoading ? (
              <div className="rounded-2xl bg-[#14151e] border border-white/[0.12] p-12 text-center space-y-2">
                <FolderOpen className="w-8 h-8 text-amber-400/60 mx-auto" />
                <p className="text-base font-semibold text-white">No batches found</p>
                <p className="text-xs text-zinc-400">
                  Try clearing your search or import batches via Admin Panel.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                {mergedBatches.map((batch) => {
                  const isEnrolled = enrolledIds.includes(batch.id);
                  const savedContentCount = batchContentCounts.get(batch.id) || 0;
                  const savedSubjectCount = pwSubjects.filter((s) => s.batchId === batch.id).length;
                  const batchProtected = isBatchVerificationRequired(
                    batch.id,
                    verificationSettings,
                    verificationBatchRules,
                    verificationScopeRules
                  );
                  const grant = getActiveGrantForBatch(batch.id);

                  return (
                    <motion.div
                      key={batch.id}
                      initial={{ opacity: 0, y: 12 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.28, ease: EASE_SMOOTH }}
                      onClick={() => void handleOpenBatch(batch)}
                      className="group rounded-2xl bg-[#12131c] hover:bg-[#191a26] border border-white/[0.15] hover:border-[#947d2a] overflow-hidden flex flex-col transition-colors cursor-pointer"
                    >
                      <div className="relative h-44 bg-[#0d0e15] overflow-hidden">
                        {batch.previewImage ? (
                          <img
                            src={batch.previewImage}
                            alt={batch.name}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-[#2b2042] via-[#171824] to-[#12131c]">
                            <span className="font-display text-xl font-bold text-[#ea580c] tracking-tight">
                              SHADOW STUDY
                            </span>
                          </div>
                        )}
                      </div>

                      <div className="p-5 flex-1 flex flex-col justify-between gap-4">
                        <div className="space-y-2">
                          <h2 className="font-display text-base font-bold text-white leading-snug line-clamp-2">
                            {batch.name}
                          </h2>
                          {batch.byName && (
                            <p className="text-xs text-zinc-400 line-clamp-1">{batch.byName}</p>
                          )}

                          <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400 pt-1 tabular-nums">
                            {batch.className && (
                              <span className="font-semibold text-amber-300">
                                {batch.className}
                              </span>
                            )}
                            {batch.className && (batch.language || batch.startDate) && (
                              <span aria-hidden="true">·</span>
                            )}
                            {batch.language && (
                              <span className="inline-flex items-center gap-1">
                                <Globe className="w-3.5 h-3.5 text-amber-400" />
                                {batch.language}
                              </span>
                            )}
                            {batch.language && batch.startDate && <span aria-hidden="true">·</span>}
                            {batch.startDate && (
                              <span className="inline-flex items-center gap-1">
                                <Calendar className="w-3.5 h-3.5 text-zinc-500" />
                                {batch.startDate}
                                {batch.endDate ? ` – ${batch.endDate}` : ''}
                              </span>
                            )}
                          </div>

                          {(savedSubjectCount > 0 || savedContentCount > 0 || batchProtected) && (
                            <div className="flex flex-wrap items-center gap-2 text-xs font-medium tabular-nums pt-0.5">
                              {(savedSubjectCount > 0 || savedContentCount > 0) && (
                                <span className="text-amber-300/90">
                                  {savedSubjectCount} Subjects · {savedContentCount} Items
                                </span>
                              )}
                              {batchProtected && (
                                <span
                                  className={`inline-flex items-center gap-1 ${
                                    grant ? 'text-amber-300' : 'text-zinc-400'
                                  }`}
                                >
                                  {(savedSubjectCount > 0 || savedContentCount > 0) && (
                                    <span className="text-zinc-600" aria-hidden="true">
                                      ·
                                    </span>
                                  )}
                                  {grant ? (
                                    <>
                                      <Unlock className="w-3 h-3" />
                                      Verified ({formatRemainingCountdown(grant.expiresAtMs, clockMs)})
                                    </>
                                  ) : (
                                    <>
                                      <Lock className="w-3 h-3 text-amber-400" />
                                      Video Passcode On
                                    </>
                                  )}
                                </span>
                              )}
                            </div>
                          )}
                        </div>

                        <div className="flex items-center gap-2.5 pt-2">
                          <button
                            type="button"
                            disabled={verifyChecking}
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleOpenBatch(batch);
                            }}
                            className="flex-1 h-10 px-4 rounded-xl bg-gradient-to-r from-[#8b5cf6] via-[#c048c0] to-[#fb7185] hover:brightness-110 disabled:opacity-60 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer whitespace-nowrap shadow-[0_4px_16px_rgba(139,92,246,0.28)]"
                          >
                            {batchProtected && !grant ? (
                              <Lock className="w-3.5 h-3.5" />
                            ) : (
                              <BookOpen className="w-3.5 h-3.5" />
                            )}
                            {batchProtected && !grant ? 'Verify & Study' : 'Study'}
                            <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleEnroll(batch.id);
                            }}
                            className={`h-10 px-4 rounded-xl text-xs font-semibold border inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                              isEnrolled
                                ? 'bg-[#282012] border-[#b47a1c]/65 text-amber-300 hover:bg-[#322816]'
                                : 'bg-[#0d0e15] border-white/[0.15] text-zinc-200 hover:bg-[#1d1f29] hover:border-[#947d2a]'
                            }`}
                          >
                            <Bookmark className="w-3.5 h-3.5" />
                            {isEnrolled ? 'Enrolled' : 'Enroll'}
                          </button>
                        </div>
                      </div>
                    </motion.div>
                  );
                })}
              </div>
            )}

            {totalVisibleBatches > 0 && (totalVisiblePages > 1 || currentPage > 1) && (
              <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-3 border-t border-white/[0.07]">
                <p className="text-xs text-zinc-400 tabular-nums">
                  Showing {(currentPage - 1) * BATCHES_PER_PAGE + 1}–
                  {Math.min(
                    (currentPage - 1) * BATCHES_PER_PAGE + mergedBatches.length,
                    totalVisibleBatches
                  )}{' '}
                  of {totalVisibleBatches} CBSE batches · Page {currentPage} of {totalVisiblePages}
                </p>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={currentPage <= 1 || catalogLoading}
                    onClick={() => {
                      setCurrentPage((p) => Math.max(1, p - 1));
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    className="h-9 px-3 rounded-xl bg-[#14151e] hover:bg-[#1d1f29] disabled:opacity-40 border border-white/[0.12] text-xs font-semibold text-white inline-flex items-center gap-1 transition-colors cursor-pointer disabled:cursor-not-allowed"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    Prev
                  </button>

                  {Array.from({ length: totalVisiblePages }, (_, idx) => idx + 1)
                    .filter(
                      (pageNum) =>
                        totalVisiblePages <= 5 ||
                        pageNum === 1 ||
                        pageNum === totalVisiblePages ||
                        Math.abs(pageNum - currentPage) <= 1
                    )
                    .map((pageNum, idx, arr) => {
                      const prevPageNum = idx > 0 ? arr[idx - 1] : null;
                      const showGap = prevPageNum !== null && pageNum - prevPageNum > 1;
                      return (
                        <React.Fragment key={pageNum}>
                          {showGap && (
                            <span className="px-1.5 text-xs text-zinc-500" aria-hidden="true">
                              …
                            </span>
                          )}
                          <button
                            type="button"
                            disabled={catalogLoading}
                            onClick={() => {
                              setCurrentPage(pageNum);
                              window.scrollTo({ top: 0, behavior: 'smooth' });
                            }}
                            className={`min-w-9 h-9 px-2.5 rounded-xl text-xs font-bold border transition-colors tabular-nums cursor-pointer ${
                              currentPage === pageNum
                                ? 'bg-gradient-to-r from-[#8b5cf6] to-[#ec4899] border-transparent text-white'
                                : 'bg-[#14151e] hover:bg-[#1d1f29] border-white/[0.12] text-zinc-300'
                            }`}
                          >
                            {pageNum}
                          </button>
                        </React.Fragment>
                      );
                    })}

                  <button
                    type="button"
                    disabled={currentPage >= totalVisiblePages || catalogLoading}
                    onClick={() => {
                      setCurrentPage((p) => Math.min(totalVisiblePages, p + 1));
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    className="h-9 px-3 rounded-xl bg-[#14151e] hover:bg-[#1d1f29] disabled:opacity-40 border border-white/[0.12] text-xs font-semibold text-white inline-flex items-center gap-1 transition-colors cursor-pointer disabled:cursor-not-allowed"
                  >
                    Next
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : !selectedSubject ? (
          /* LEVEL 2: SUBJECTS INSIDE SELECTED BATCH */
          <div className="space-y-6">
            <div className="rounded-2xl bg-[#14151e] border border-white/[0.12] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <h2 className="font-display text-lg sm:text-xl font-bold text-white">{selectedBatch.name}</h2>
                {selectedBatch.byName && (
                  <p className="text-xs text-zinc-400">{selectedBatch.byName}</p>
                )}
                <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400 pt-1 tabular-nums">
                  <span>{activeSubjects.length} Subjects</span>
                  {selectedBatch.language && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{selectedBatch.language}</span>
                    </>
                  )}
                  {selectedBatch.startDate && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{selectedBatch.startDate}</span>
                    </>
                  )}
                  {currentBatchProtected && (
                    <>
                      <span aria-hidden="true">·</span>
                      {currentBatchGrant ? (
                        <span className="inline-flex items-center gap-1 text-amber-300 font-medium">
                          <Unlock className="w-3.5 h-3.5" />
                          Verified as {currentBatchGrant.studentName} (
                          {formatRemainingCountdown(currentBatchGrant.expiresAtMs, clockMs)})
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-amber-300 font-medium">
                          <Lock className="w-3.5 h-3.5" />
                          Name &amp; Password required for videos
                        </span>
                      )}
                    </>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0 self-start sm:self-center">
                <button
                  type="button"
                  onClick={() => void loadAllBatchLectures(true)}
                  disabled={allBatchLecturesLoading || batchDetailsLoading}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-gradient-to-r from-[#8b5cf6] via-[#c048c0] to-[#fb7185] hover:brightness-110 text-white text-xs font-bold disabled:opacity-60 cursor-pointer shrink-0"
                >
                  <Layers className={`w-3.5 h-3.5 ${allBatchLecturesLoading ? 'animate-spin' : ''}`} />
                  {allBatchLecturesLoading ? 'Loading Lectures...' : 'Load All Lectures'}
                </button>
                <button
                  type="button"
                  onClick={() => void proceedOpenBatch(selectedBatch, true)}
                  disabled={batchDetailsLoading}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#181924] hover:bg-[#232014] border border-white/[0.12] hover:border-[#947d2a] text-xs font-semibold text-amber-300 disabled:opacity-60 cursor-pointer shrink-0"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${batchDetailsLoading ? 'animate-spin' : ''}`} />
                  {batchDetailsLoading ? 'Updating...' : 'Update Batch'}
                </button>
              </div>
            </div>

            {batchLecturesMessage && (
              <div className="rounded-xl bg-[#282012] border border-[#b47a1c]/45 px-4 py-2.5 text-xs text-amber-300">
                {batchLecturesMessage}
              </div>
            )}
            {batchLecturesError && (
              <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-4 py-2.5 text-xs text-rose-200">
                {batchLecturesError}
              </div>
            )}

            {batchDetailsLoading && activeSubjects.length === 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {Array.from({ length: 6 }).map((_, idx) => (
                  <div
                    key={idx}
                    className="h-24 rounded-2xl bg-[#14151e] border border-white/[0.1] animate-pulse"
                  />
                ))}
              </div>
            ) : activeSubjects.length === 0 ? (
              <div className="rounded-2xl bg-[#14151e] border border-white/[0.12] p-10 text-center text-sm text-zinc-400">
                No subjects found for this batch yet.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {activeSubjects.map((subject) => {
                  const count = subjectContentCounts.get(subject.subjectId) || 0;
                  const breakdown = subjectTypeBreakdown.get(subject.subjectId);
                  const chCount = subjectChapterCounts.get(subject.subjectId)?.size || 0;
                  const metaForSub = liveTopicsMeta.filter((m) => m.subjectId === subject.subjectId);
                  const metaVideoSum = metaForSub.reduce((s, m) => s + (m.videosCount || 0), 0);
                  const metaNoteSum = metaForSub.reduce((s, m) => s + (m.notesCount || 0), 0);
                  const metaDppSum = metaForSub.reduce((s, m) => s + (m.dppCount || 0), 0);
                  const apiLecCount = Number(subject.lectureCount || 0);
                  const apiTagCount = Number(subject.tagCount || 0);
                  const syllabusHref = normalizeExternalUrl(subject.fileUrl || '');
                  const subProtection = resolveScopeProtection({
                    batchId: subject.batchId,
                    subjectId: subject.subjectId,
                    settings: verificationSettings,
                    batchRules: verificationBatchRules,
                    scopeRules: verificationScopeRules,
                  });
                  const subGrant = getActiveGrantForScope(subProtection.matchingScopeKeys);
                  const subLocked = subProtection.required && !subGrant;

                  const summaryLabel =
                    count > 0 && breakdown
                      ? `${chCount} Ch · ${breakdown.video} Lectures · ${breakdown.note} Notes · ${breakdown.dpp} DPPs`
                      : chCount > 0 || metaVideoSum + metaNoteSum + metaDppSum > 0
                        ? `${chCount || metaForSub.length} Ch · ${metaVideoSum} Lectures · ${metaNoteSum} Notes · ${metaDppSum} DPPs`
                        : apiLecCount > 0 || apiTagCount > 0
                          ? `${apiTagCount > 0 ? `${apiTagCount} Chapters · ` : ''}${apiLecCount} Lectures`
                          : 'Open Chapters, Lectures & Notes';

                  return (
                    <div
                      key={subject.id}
                      className="group rounded-2xl bg-[#14151e] hover:bg-[#232014] border border-white/[0.15] hover:border-[#947d2a] p-4 flex flex-col justify-between gap-3 transition-colors"
                    >
                      <button
                        type="button"
                        onClick={() => void handleOpenSubject(subject)}
                        className="flex items-center justify-between gap-3 text-left w-full cursor-pointer"
                      >
                        <div className="flex items-center gap-3.5 min-w-0">
                          <div className="w-12 h-12 rounded-xl bg-[#0e0f17] border border-white/[0.14] group-hover:border-[#947d2a] overflow-hidden flex items-center justify-center shrink-0">
                            {subject.imageUrl ? (
                              <img
                                src={subject.imageUrl}
                                alt={subject.name}
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <BookOpen className="w-5 h-5 text-amber-400" />
                            )}
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <p className="text-sm font-bold text-white truncate">{subject.name}</p>
                              {subLocked && <Lock className="w-3.5 h-3.5 text-amber-400 shrink-0" />}
                            </div>
                            {subject.teacherName && (
                              <p className="text-[11px] text-zinc-400 truncate mt-0.5">
                                {subject.teacherName}
                              </p>
                            )}
                            <p className="text-xs text-zinc-400 group-hover:text-amber-200/90 mt-0.5 tabular-nums truncate">
                              {summaryLabel}
                            </p>
                          </div>
                        </div>
                        <ChevronRight className="w-4 h-4 text-zinc-500 group-hover:text-amber-400 transition-colors shrink-0" />
                      </button>

                      {syllabusHref && (
                        <div className="pt-2 border-t border-white/[0.06] flex items-center justify-between gap-2">
                          <span className="text-[11px] text-zinc-400 truncate">Subject Planner / PDF</span>
                          <div className="flex items-center gap-3 shrink-0">
                            <button
                              type="button"
                              disabled={downloadingDocKey === `${subject.subjectId}_syllabus`}
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleOpenDocument({
                                  subject,
                                  title: `${subject.name} · Syllabus`,
                                  url: syllabusHref,
                                  batchId: selectedBatch.id,
                                  subjectId: subject.subjectId,
                                  contentId: `${subject.subjectId}_syllabus`,
                                  mode: 'download',
                                });
                              }}
                              className="inline-flex items-center gap-1 text-[11px] font-semibold text-sky-300 hover:text-sky-200 cursor-pointer disabled:opacity-60"
                            >
                              {downloadingDocKey === `${subject.subjectId}_syllabus` ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <Download className="w-3 h-3" />
                              )}
                              Download
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleOpenDocument({
                                  subject,
                                  title: `${subject.name} · Syllabus`,
                                  url: syllabusHref,
                                  batchId: selectedBatch.id,
                                  subjectId: subject.subjectId,
                                  contentId: `${subject.subjectId}_syllabus`,
                                  mode: 'view',
                                });
                              }}
                              className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-300 hover:text-amber-200 cursor-pointer"
                            >
                              {subLocked ? (
                                <Lock className="w-3 h-3" />
                              ) : (
                                <FileText className="w-3 h-3" />
                              )}
                              Open Syllabus
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : !selectedChapter ? (
          /* LEVEL 3: CHAPTERS INSIDE SELECTED SUBJECT */
          <div className="space-y-6">
            <div className="rounded-2xl bg-[#14151e] border border-white/[0.12] p-5 flex flex-wrap items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2 text-xs text-zinc-400">
                  <button
                    type="button"
                    onClick={() => setSelectedSubject(null)}
                    className="hover:text-amber-300 cursor-pointer"
                  >
                    {selectedBatch.name}
                  </button>
                  <ChevronRight className="w-3.5 h-3.5 text-zinc-600" />
                  <span className="text-amber-300 font-semibold">{selectedSubject.name}</span>
                </div>
                <h2 className="font-display text-lg sm:text-xl font-bold text-white mt-1">
                  {selectedSubject.name} · Chapters
                </h2>
                {selectedSubject.teacherName && (
                  <p className="text-xs text-zinc-400 mt-0.5">Faculty: {selectedSubject.teacherName}</p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    void loadSubjectContents(
                      selectedBatch.id,
                      selectedSubject.subjectId,
                      selectedSubject.slug,
                      true
                    )
                  }
                  disabled={subjectContentsLoading}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#282012] hover:bg-[#322816] border border-[#b47a1c]/55 text-xs font-semibold text-amber-300 disabled:opacity-60 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${subjectContentsLoading ? 'animate-spin' : ''}`} />
                  {subjectContentsLoading ? 'Loading Lectures...' : 'Refresh Lectures'}
                </button>
                {normalizeExternalUrl(selectedSubject.fileUrl || '') && (
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={downloadingDocKey === `${selectedSubject.subjectId}_syllabus`}
                      onClick={() => {
                        const url = normalizeExternalUrl(selectedSubject.fileUrl || '');
                        if (!url) return;
                        void handleOpenDocument({
                          subject: selectedSubject,
                          title: `${selectedSubject.name} · Syllabus`,
                          url,
                          batchId: selectedBatch.id,
                          subjectId: selectedSubject.subjectId,
                          contentId: `${selectedSubject.subjectId}_syllabus`,
                          mode: 'download',
                        });
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/35 text-xs font-semibold text-sky-200 disabled:opacity-60 shrink-0 cursor-pointer"
                    >
                      {downloadingDocKey === `${selectedSubject.subjectId}_syllabus` ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Download className="w-3.5 h-3.5" />
                      )}
                      Download PDF
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const url = normalizeExternalUrl(selectedSubject.fileUrl || '');
                        if (!url) return;
                        void handleOpenDocument({
                          subject: selectedSubject,
                          title: `${selectedSubject.name} · Syllabus`,
                          url,
                          batchId: selectedBatch.id,
                          subjectId: selectedSubject.subjectId,
                          contentId: `${selectedSubject.subjectId}_syllabus`,
                          mode: 'view',
                        });
                      }}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#181924] hover:bg-[#232014] border border-white/[0.12] hover:border-[#947d2a] text-xs font-semibold text-amber-300 shrink-0 cursor-pointer"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      Subject Planner PDF
                    </button>
                  </div>
                )}
              </div>
            </div>

            {subjectContentsError && (
              <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-4 py-2.5 text-xs text-rose-200">
                {subjectContentsError}
              </div>
            )}

            {subjectContentsLoading && subjectChapters.length === 0 ? (
              <div className="rounded-2xl bg-[#14151e] border border-white/[0.12] p-10 text-center space-y-2.5">
                <Loader2 className="w-7 h-7 text-amber-400 mx-auto animate-spin" />
                <p className="text-sm font-semibold text-white">Loading chapters and lectures...</p>
                <p className="text-xs text-zinc-400">
                  Fetching videos, notes, and DPPs for {selectedSubject.name}
                </p>
              </div>
            ) : subjectChapters.length === 0 ? (
              <div className="rounded-2xl bg-[#14151e] border border-white/[0.12] p-10 text-center space-y-2">
                <Layers className="w-7 h-7 text-amber-400/55 mx-auto" />
                <p className="text-sm font-semibold text-white">
                  {subjectAuthRequired
                    ? 'Upstream PW API requires an active Auth Token (401)'
                    : 'No chapters found for this subject yet'}
                </p>
                <p className="text-xs text-zinc-400">
                  {subjectAuthRequired
                    ? 'Open Admin Panel -> PW API to save an active PW Auth Token, or import lectures via play.php.'
                    : 'Click Refresh Lectures above or sync this subject from Admin Panel -> PW API.'}
                </p>
                {isAdmin && (
                  <p className="text-[11px] text-zinc-500 pt-1">
                    Batch ID: <span className="font-mono text-amber-300">{selectedBatch.id}</span> · Subject ID:{' '}
                    <span className="font-mono text-amber-300">{selectedSubject.subjectId}</span>
                  </p>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {subjectChapters.map((chapter, idx) => {
                  const chId = chapter.chapterId || 'general';
                  const itemsInCh = allSubjectContents.filter(
                    (c) => (c.chapterId || 'general') === chId
                  );
                  const metaCh = liveTopicsMeta.find(
                    (m) => m.subjectId === selectedSubject.subjectId && m.chapterId === chId
                  );
                  const videoCount =
                    itemsInCh.length > 0
                      ? itemsInCh.filter((c) => c.contentType === 'video').length
                      : metaCh?.videosCount || 0;
                  const noteCount =
                    itemsInCh.length > 0
                      ? itemsInCh.filter((c) => c.contentType === 'note').length
                      : metaCh?.notesCount || 0;
                  const dppCount =
                    itemsInCh.length > 0
                      ? itemsInCh.filter((c) => c.contentType === 'dpp').length
                      : metaCh?.dppCount || 0;

                  return (
                    <button
                      key={chapter.id}
                      type="button"
                      onClick={() => {
                        setSelectedChapter(chapter);
                        setContentFilter('all');
                      }}
                      className="group rounded-2xl bg-[#14151e] hover:bg-[#232014] border border-white/[0.15] hover:border-[#947d2a] p-5 flex items-center justify-between gap-4 text-left transition-colors cursor-pointer"
                    >
                      <div className="flex items-center gap-4 min-w-0">
                        <div className="w-11 h-11 rounded-xl bg-[#271d0f] border border-[#947d2a]/50 text-amber-300 font-bold text-sm tabular-nums flex items-center justify-center shrink-0">
                          {String(idx + 1).padStart(2, '0')}
                        </div>
                        <div className="min-w-0">
                          <h3 className="text-sm sm:text-base font-bold text-white truncate">
                            {chapter.name}
                          </h3>
                          <p className="text-xs text-zinc-400 mt-1 tabular-nums">
                            {videoCount} Video{videoCount !== 1 ? 's' : ''}
                            <span aria-hidden="true"> · </span>
                            {noteCount} Note{noteCount !== 1 ? 's' : ''}
                            <span aria-hidden="true"> · </span>
                            {dppCount} DPP{dppCount !== 1 ? 's' : ''}
                          </p>
                        </div>
                      </div>

                      <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-400 group-hover:translate-x-0.5 transition-transform shrink-0">
                        <span>Lectures</span>
                        <ChevronRight className="w-4 h-4" />
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          /* LEVEL 4: LECTURES, NOTES & DPPs INSIDE SELECTED CHAPTER */
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-1.5 text-xs text-zinc-400">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedChapter(null);
                      setSelectedSubject(null);
                    }}
                    className="hover:text-amber-300 cursor-pointer"
                  >
                    {selectedBatch.name}
                  </button>
                  <ChevronRight className="w-3.5 h-3.5 text-zinc-600" />
                  <button
                    type="button"
                    onClick={() => setSelectedChapter(null)}
                    className="hover:text-amber-300 cursor-pointer"
                  >
                    {selectedSubject.name}
                  </button>
                  <ChevronRight className="w-3.5 h-3.5 text-zinc-600" />
                  <span className="text-amber-300 font-semibold">{selectedChapter.name}</span>
                </div>
                <h2 className="font-display text-lg sm:text-xl font-bold text-white mt-1">
                  {selectedChapter.name}
                </h2>
              </div>

              <div className="flex items-center gap-1 p-1 rounded-xl bg-[#14151e] border border-white/[0.12]">
                {(
                  [
                    { key: 'all', label: 'All' },
                    { key: 'video', label: 'Videos' },
                    { key: 'note', label: 'Notes' },
                    { key: 'dpp', label: 'DPPs' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setContentFilter(tab.key)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      contentFilter === tab.key
                        ? 'bg-gradient-to-r from-[#8b5cf6] to-[#ec4899] text-white'
                        : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            {chapterContents.length === 0 ? (
              <div className="rounded-2xl bg-[#14151e] border border-white/[0.12] p-10 text-center space-y-2">
                <Film className="w-7 h-7 text-amber-400/55 mx-auto" />
                <p className="text-sm font-semibold text-white">
                  {subjectAuthRequired && contentFilter === 'all'
                    ? 'Active PW Auth Token required to stream lectures, Notes & DPPs'
                    : 'No materials in this filter'}
                </p>
                <p className="text-xs text-zinc-400">
                  {subjectAuthRequired && contentFilter === 'all'
                    ? 'Add an active PW Auth Token in Admin Panel -> PW API or upload/add lectures manually under this chapter.'
                    : 'Switch tabs above or add more lectures/notes from Admin Panel.'}
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {chapterContents.map((item) => {
                  const openHref =
                    normalizeExternalUrl(item.url) ||
                    normalizeExternalUrl(item.streamUrl) ||
                    normalizeExternalUrl(item.directUrl);
                  const isVideo = item.contentType === 'video';
                  const thumb = normalizeExternalUrl(item.thumbnailUrl || '') || selectedBatch.previewImage;
                  const savedSec = savedProgressMap[item.id] || 0;
                  const itemContentId = item.childId || item.id;
                  const itemProtection = resolveScopeProtection({
                    batchId: item.batchId,
                    subjectId: item.subjectId,
                    contentId: itemContentId,
                    settings: verificationSettings,
                    batchRules: verificationBatchRules,
                    scopeRules: verificationScopeRules,
                  });
                  const itemGrant = getActiveGrantForScope(itemProtection.matchingScopeKeys);
                  const itemLocked = itemProtection.required && !itemGrant;

                  return (
                    <div
                      key={item.id}
                      className="rounded-2xl bg-[#14151e] hover:bg-[#232014] border border-white/[0.15] hover:border-[#947d2a] p-4 flex items-center justify-between gap-4 transition-colors"
                    >
                      <div className="flex items-center gap-3.5 min-w-0">
                        {isVideo ? (
                          <div className="relative w-24 h-14 rounded-xl bg-[#0e0f17] border border-white/[0.12] overflow-hidden shrink-0">
                            {thumb ? (
                              <img
                                src={thumb}
                                alt={item.title}
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover opacity-80"
                              />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center bg-[#271d0f] text-amber-400">
                                <Video className="w-5 h-5" />
                              </div>
                            )}
                            <div className="absolute inset-0 bg-black/30 flex items-center justify-center">
                              <div className="w-7 h-7 rounded-full bg-gradient-to-r from-[#8b5cf6] to-[#ec4899] text-white flex items-center justify-center shadow">
                                {itemLocked ? (
                                  <Lock className="w-3.5 h-3.5" />
                                ) : (
                                  <Play className="w-3.5 h-3.5 ml-0.5" />
                                )}
                              </div>
                            </div>
                          </div>
                        ) : (
                          <div className="w-12 h-12 rounded-xl bg-[#271d0f] border border-[#947d2a]/50 flex items-center justify-center text-amber-400 shrink-0">
                            {itemLocked ? <Lock className="w-5 h-5" /> : <FileText className="w-5 h-5" />}
                          </div>
                        )}

                        <div className="min-w-0">
                          <h3 className="text-sm font-bold text-white line-clamp-2 leading-snug">
                            {item.title}
                          </h3>
                          <p className="text-xs text-zinc-400 mt-1 truncate tabular-nums">
                            {getContentBadgeLabel(item.contentType)}
                            {item.durationText ? ` · ${item.durationText}` : ''}
                            {savedSec >= 5 && isVideo ? ` · Resume ${formatPlayerTime(savedSec)}` : ''}
                            {!item.durationText && item.vid ? ` · VID ${item.vid.slice(-6)}` : ''}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {isVideo ? (
                          <button
                            type="button"
                            disabled={verifyChecking}
                            onClick={() => void handleRequestWatchVideo(item)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-gradient-to-r from-[#8b5cf6] via-[#c048c0] to-[#fb7185] hover:brightness-110 disabled:opacity-60 text-white text-xs font-bold transition-all cursor-pointer whitespace-nowrap"
                          >
                            {itemLocked ? (
                              <Lock className="w-3.5 h-3.5" />
                            ) : (
                              <Play className="w-3.5 h-3.5" />
                            )}
                            {verifyChecking ? 'Checking...' : 'Watch'}
                          </button>
                        ) : openHref ? (
                          <>
                            <button
                              type="button"
                              disabled={verifyChecking || downloadingDocKey === itemContentId}
                              onClick={() =>
                                void handleOpenDocument({
                                  item,
                                  title: item.title,
                                  url: openHref,
                                  batchId: item.batchId,
                                  subjectId: item.subjectId,
                                  contentId: itemContentId,
                                  chapterName: item.chapterName,
                                  mode: 'download',
                                })
                              }
                              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/35 disabled:opacity-60 text-sky-200 text-xs font-bold transition-colors cursor-pointer whitespace-nowrap"
                              title="Download Notes / DPP / NYQ PDF"
                            >
                              {downloadingDocKey === itemContentId ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Download className="w-3.5 h-3.5" />
                              )}
                              <span>{downloadingDocKey === itemContentId ? 'Saving...' : 'Download'}</span>
                            </button>
                            <button
                              type="button"
                              disabled={verifyChecking}
                              onClick={() =>
                                void handleOpenDocument({
                                  item,
                                  title: item.title,
                                  url: openHref,
                                  batchId: item.batchId,
                                  subjectId: item.subjectId,
                                  contentId: itemContentId,
                                  chapterName: item.chapterName,
                                  mode: 'view',
                                })
                              }
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-gradient-to-r from-[#8b5cf6] via-[#c048c0] to-[#fb7185] hover:brightness-110 disabled:opacity-60 text-white text-xs font-bold transition-all cursor-pointer whitespace-nowrap"
                            >
                              {itemLocked ? (
                                <Lock className="w-3.5 h-3.5" />
                              ) : (
                                <FileText className="w-3.5 h-3.5" />
                              )}
                              {verifyChecking ? 'Checking...' : 'Open'}
                            </button>
                          </>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </main>

      {/* Student Batch, Subject & Content Verification Modal */}
      <AnimatePresence>
        {verifyModalOpen && (pendingVideo || pendingDoc || pendingSubject || pendingBatch) && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[60] flex items-center justify-center bg-black/85 backdrop-blur-md p-4"
            role="dialog"
            aria-modal="true"
            aria-label="Student Verification"
          >
            <motion.form
              onSubmit={handleSubmitVerification}
              initial={{ opacity: 0, scale: 0.95, y: 14 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 10 }}
              transition={{ duration: 0.22, ease: EASE_SMOOTH }}
              className="w-full max-w-md rounded-2xl bg-[#14151e] border border-[#947d2a]/60 shadow-2xl overflow-hidden"
            >
              <div className="px-5 py-4 border-b border-white/[0.1] bg-[#181924] flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-[#271d0f] border border-[#947d2a]/60 flex items-center justify-center text-amber-400 shrink-0">
                    <Lock className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-sm font-bold text-white truncate">Student Verification</h3>
                    <p className="text-[11px] text-zinc-400 truncate">
                      Valid for {formatDurationLabel(verificationSettings.durationMinutes)} once verified
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setVerifyModalOpen(false);
                    setPendingVideo(null);
                    setPendingDoc(null);
                    setPendingSubject(null);
                    setPendingBatch(null);
                    setVerifyError('');
                  }}
                  className="w-8 h-8 rounded-lg flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/[0.08] cursor-pointer"
                  aria-label="Cancel verification"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-5 space-y-4">
                <div className="rounded-xl bg-[#0e0f17] border border-white/[0.08] px-3.5 py-2.5 text-xs text-zinc-300">
                  <span className="text-zinc-500">
                    {pendingVideo
                      ? 'Video: '
                      : pendingDoc
                        ? 'Document / PDF: '
                        : pendingSubject
                          ? 'Subject: '
                          : 'Batch: '}
                  </span>
                  <span className="font-semibold text-white">
                    {pendingVideo?.title ||
                      pendingDoc?.title ||
                      pendingSubject?.name ||
                      pendingBatch?.name}
                  </span>
                </div>

                {verifyError && (
                  <div className="rounded-xl bg-rose-500/15 border border-rose-500/30 px-3.5 py-2.5 text-xs text-rose-300">
                    {verifyError}
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                    Your Name *
                  </label>
                  <input
                    type="text"
                    required
                    autoFocus
                    maxLength={40}
                    value={verifyName}
                    onChange={(e) => setVerifyName(e.target.value)}
                    placeholder="Your name (max 3 words)"
                    className="w-full h-11 rounded-xl bg-[#0e0f17] border border-white/15 focus:border-[#8b5cf6]/70 focus:outline-none px-3.5 text-sm text-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                    Password *
                  </label>
                  <div className="relative">
                    <input
                      type={showVerifyPw ? 'text' : 'password'}
                      required
                      value={verifyPassword}
                      onChange={(e) => setVerifyPassword(e.target.value)}
                      placeholder="Enter verification Password"
                      className="w-full h-11 rounded-xl bg-[#0e0f17] border border-white/15 focus:border-[#8b5cf6]/70 focus:outline-none pl-3.5 pr-10 text-sm text-white"
                    />
                    <button
                      type="button"
                      onClick={() => setShowVerifyPw((v) => !v)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 w-7 h-7 rounded-lg flex items-center justify-center text-zinc-400 hover:text-white cursor-pointer"
                      aria-label={showVerifyPw ? 'Hide password' : 'Show password'}
                    >
                      {showVerifyPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setVerifyModalOpen(false);
                      setPendingVideo(null);
                      setPendingDoc(null);
                      setPendingSubject(null);
                      setPendingBatch(null);
                      setVerifyError('');
                    }}
                    className="h-10 px-4 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-xs font-semibold text-zinc-300 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={verifySubmitting}
                    className="h-10 px-5 rounded-xl bg-gradient-to-r from-[#8b5cf6] via-[#c048c0] to-[#fb7185] hover:brightness-110 disabled:opacity-60 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {verifySubmitting ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        Verifying...
                      </>
                    ) : (
                      <>
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        {pendingVideo
                          ? 'Verify & Watch'
                          : pendingDoc
                            ? pendingDoc.mode === 'download'
                              ? 'Verify & Download'
                              : 'Verify & Open'
                            : pendingSubject
                              ? 'Verify & Open Subject'
                              : 'Verify & Open Batch'}
                      </>
                    )}
                  </button>
                </div>
              </div>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>

      {/* In-App Notes / DPP / Syllabus PDF Viewer Modal (Source URL hidden from students) */}
      <AnimatePresence>
        {activeDoc && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 backdrop-blur-md p-2 sm:p-4"
            role="dialog"
            aria-modal="true"
            aria-label={activeDoc.title}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={{ duration: 0.2, ease: EASE_SMOOTH }}
              className="w-full max-w-5xl h-[90vh] rounded-2xl bg-[#14151e] border border-[#947d2a]/60 overflow-hidden shadow-2xl flex flex-col"
            >
              <div className="flex flex-wrap items-center justify-between gap-3 px-4 sm:px-5 py-3 border-b border-white/[0.1] bg-[#181924]">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-amber-400">
                      SHADOW STUDY · NOTES / PDF
                    </span>
                    {activeDoc.chapterName && (
                      <>
                        <span className="text-zinc-600 text-xs">·</span>
                        <span className="text-xs text-zinc-400 truncate">{activeDoc.chapterName}</span>
                      </>
                    )}
                  </div>
                  <h3 className="text-sm sm:text-base font-bold text-white truncate">
                    {activeDoc.title}
                  </h3>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={downloadingDocKey === 'modal-doc'}
                    onClick={() => void performDocDownload(activeDoc, 'modal-doc')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-gradient-to-r from-[#8b5cf6] to-[#ec4899] hover:brightness-110 disabled:opacity-60 text-white text-xs font-bold cursor-pointer whitespace-nowrap"
                  >
                    {downloadingDocKey === 'modal-doc' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Download className="w-3.5 h-3.5" />
                    )}
                    <span>{downloadingDocKey === 'modal-doc' ? 'Downloading...' : 'Download'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveDoc(null)}
                    className="w-8 h-8 rounded-lg flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/[0.08] cursor-pointer"
                    aria-label="Close document viewer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <iframe
                src={activeDoc.url}
                title={activeDoc.title}
                className="flex-1 w-full bg-white"
              />
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Full-Feature Custom Auto-Landscape Video Player Modal */}
      <AnimatePresence>
        {activeVideo && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className={`fixed inset-0 z-[100] flex items-center justify-center bg-black/95 backdrop-blur-md ${
              isLandscapeTheatre ? 'p-0 overflow-hidden' : 'p-2 sm:p-4'
            }`}
            role="dialog"
            aria-modal="true"
            aria-label={activeVideo.title}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={{ duration: 0.22, ease: EASE_SMOOTH }}
              style={
                useRotatedLandscape
                  ? {
                      position: 'fixed',
                      top: '50%',
                      left: '50%',
                      width: '100dvh',
                      height: '100vw',
                      transform: 'translate(-50%, -50%) rotate(90deg)',
                    }
                  : undefined
              }
              className={
                useRotatedLandscape
                  ? 'bg-black overflow-hidden flex flex-col z-[101]'
                  : isLandscapeTheatre
                    ? 'w-screen h-[100dvh] bg-[#13141f] overflow-hidden flex flex-col'
                    : 'w-full max-w-5xl rounded-2xl bg-[#14151e] border border-[#947d2a]/60 overflow-hidden shadow-2xl flex flex-col max-h-[95vh]'
              }
            >
              {/* Top Bar (auto-hides in landscape theatre mode for pure video focus) */}
              <div
                className={
                  isLandscapeTheatre
                    ? `absolute inset-x-0 top-0 z-20 flex items-center justify-between gap-3 px-4 sm:px-5 py-2.5 bg-gradient-to-b from-black/90 via-black/55 to-transparent transition-opacity duration-200 ${
                        controlsVisible || !isPlaying || activeEmbedUrl
                          ? 'opacity-100'
                          : 'opacity-0 pointer-events-none'
                      }`
                    : 'flex items-center justify-between gap-3 px-4 sm:px-5 py-3 border-b border-white/[0.1] bg-[#181924]'
                }
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] font-bold tracking-wider uppercase text-amber-400">
                      SHADOW STUDY
                    </span>
                    {activeVideo.chapterName && (
                      <>
                        <span className="text-zinc-600 text-xs">·</span>
                        <span className="text-xs text-zinc-400 truncate">
                          {activeVideo.chapterName}
                        </span>
                      </>
                    )}
                  </div>
                  <h3 className="text-sm sm:text-base font-bold text-white truncate">
                    {activeVideo.title}
                  </h3>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      if (autoLandscape) {
                        setAutoLandscape(false);
                        void exitFullscreenAndLandscape();
                      } else {
                        setAutoLandscape(true);
                        void enterFullscreenAndLandscape(
                          playerContainerRef.current || document.documentElement,
                          videoElRef.current
                        );
                      }
                    }}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer transition-colors ${
                      autoLandscape
                        ? 'bg-[#282012] border-[#b47a1c]/65 text-amber-300'
                        : 'bg-white/[0.06] hover:bg-white/[0.12] border-white/[0.1] text-zinc-200'
                    }`}
                    title={autoLandscape ? 'Exit Landscape View' : 'Auto Landscape View'}
                  >
                    {autoLandscape ? <Minimize className="w-3.5 h-3.5" /> : <Maximize className="w-3.5 h-3.5" />}
                    <span className="hidden sm:inline">{autoLandscape ? 'Landscape' : 'Expand'}</span>
                  </button>
                  {activeEmbedUrl && (
                    <button
                      type="button"
                      onClick={() => setCommentsOpen((v) => !v)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium cursor-pointer transition-colors ${
                        commentsOpen
                          ? 'bg-gradient-to-r from-[#8b5cf6] to-[#ec4899] border-transparent text-white font-bold'
                          : 'bg-white/[0.06] hover:bg-white/[0.12] border-white/[0.1] text-white'
                      }`}
                      title="Comments"
                    >
                      <MessageSquare className="w-3.5 h-3.5" />
                      <span>Comments</span>
                      {videoCommentsCount > 0 && (
                        <span className="px-1.5 py-0.5 rounded-full bg-black/25 text-[10px] font-bold tabular-nums">
                          {videoCommentsCount}
                        </span>
                      )}
                    </button>
                  )}
                  {activeVideo.childId && (
                    <button
                      type="button"
                      onClick={handleRefreshLiveStream}
                      disabled={refreshingStream}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] text-xs font-medium text-amber-300 cursor-pointer"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${refreshingStream ? 'animate-spin' : ''}`} />
                      <span className="hidden sm:inline">Refresh Stream</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleCloseVideoPlayer}
                    className="w-8 h-8 rounded-lg flex items-center justify-center text-zinc-300 hover:text-white bg-black/40 hover:bg-white/[0.12] cursor-pointer"
                    aria-label="Close player"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Custom Theatre Player Wrapper (includes Fullscreen + Auto-Landscape target) */}
              <div
                ref={playerContainerRef}
                onMouseMove={resetControlsAutoHide}
                onTouchStart={() => {
                  resetControlsAutoHide();
                  if (!document.fullscreenElement || !autoLandscape) {
                    setAutoLandscape(true);
                    void enterFullscreenAndLandscape(playerContainerRef.current, videoElRef.current);
                  }
                }}
                className={`relative bg-black select-none group overflow-hidden ${
                  isLandscapeTheatre ? 'flex-1 w-full h-full' : 'aspect-video w-full'
                }`}
              >
                {activeEmbedUrl ? (
                  <iframe
                    src={activeEmbedUrl}
                    title={activeVideo.title}
                    allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
                    allowFullScreen
                    className="w-full h-full border-0"
                  />
                ) : (
                  <video
                    ref={videoElRef}
                    autoPlay
                    playsInline
                    controlsList="nodownload noplaybackrate"
                    onContextMenu={(e) => e.preventDefault()}
                    onClick={togglePlayPause}
                    onPlay={(e) => {
                      e.currentTarget.playbackRate = playbackRate;
                      setIsPlaying(true);
                      setCountdownNextSec(null);
                      resetControlsAutoHide();
                    }}
                    onPause={() => {
                      setIsPlaying(false);
                      setControlsVisible(true);
                    }}
                    onLoadedMetadata={(e) => {
                      const el = e.currentTarget;
                      const dur = el.duration || 0;
                      setDuration(dur);
                      el.playbackRate = playbackRate;
                      el.volume = volume;
                      el.muted = isMuted;
                      if (activeVideo && restoredForVideoIdRef.current !== activeVideo.id) {
                        restoredForVideoIdRef.current = activeVideo.id;
                        const savedSec = readProgressMap()[activeVideo.id] || 0;
                        if (savedSec > 5 && (!dur || savedSec < dur - 12)) {
                          el.currentTime = savedSec;
                          setCurrentTime(savedSec);
                          setResumedBanner(`Resumed from ${formatPlayerTime(savedSec)}`);
                          window.setTimeout(() => setResumedBanner(''), 3200);
                        }
                      }
                    }}
                    onTimeUpdate={(e) => {
                      const el = e.currentTarget;
                      const nowSec = el.currentTime;
                      const dur = el.duration || 0;
                      setCurrentTime(nowSec);
                      if (dur > 0) setDuration(dur);
                      try {
                        if (el.buffered.length > 0 && dur > 0) {
                          const bufEnd = el.buffered.end(el.buffered.length - 1);
                          setBufferedPct(Math.min(100, (bufEnd / dur) * 100));
                        }
                      } catch {
                        // ignore
                      }
                      const nowMs = Date.now();
                      if (activeVideo && nowMs - lastProgressSaveRef.current > 2500) {
                        lastProgressSaveRef.current = nowMs;
                        saveLectureProgress(activeVideo.id, nowSec, dur);
                        setSavedProgressMap(readProgressMap());
                      }
                    }}
                    onEnded={() => {
                      setIsPlaying(false);
                      setControlsVisible(true);
                      if (activeVideo) {
                        saveLectureProgress(activeVideo.id, duration, duration);
                        setSavedProgressMap(readProgressMap());
                      }
                      if (
                        autoplayNext &&
                        currentPlaylistIndex >= 0 &&
                        currentPlaylistIndex + 1 < chapterPlaylist.length
                      ) {
                        setCountdownNextSec(4);
                      }
                    }}
                    className="w-full h-full object-contain cursor-pointer"
                  />
                )}

                {/* Top-Right Corner Video Download Button */}
                <button
                  type="button"
                  disabled={downloadingVideo}
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleDownloadActiveVideo();
                  }}
                  onTouchStart={(e) => e.stopPropagation()}
                  className={`absolute ${
                    isLandscapeTheatre ? 'top-14 right-4' : 'top-3 right-3'
                  } z-20 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-black/75 hover:bg-[#8b5cf6] border border-amber-400/50 hover:border-[#8b5cf6] text-xs font-bold text-amber-300 hover:text-white backdrop-blur-md shadow-lg cursor-pointer disabled:opacity-95 transition-all duration-200 tabular-nums ${
                    controlsVisible || !isPlaying || activeEmbedUrl || downloadingVideo
                      ? 'opacity-100'
                      : 'opacity-0 pointer-events-none'
                  }`}
                  title="Download Video"
                  aria-label="Download Video"
                >
                  {downloadingVideo ? (
                    <>
                      <CircularDownloadRing
                        progress={videoDownloadProgress ?? 0}
                        size={22}
                        accent="amber"
                      />
                      <span>{Math.round(videoDownloadProgress ?? 0)}%</span>
                    </>
                  ) : (
                    <>
                      <Download className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">Download</span>
                    </>
                  )}
                </button>

                {/* Loading Spinner */}
                {playerLoading && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/65 pointer-events-none gap-2">
                    <Loader2 className="w-9 h-9 text-amber-400 animate-spin" />
                    <span className="text-xs text-zinc-300">Loading stream...</span>
                  </div>
                )}

                {/* Resumed Toast */}
                {resumedBanner && (
                  <div
                    className={`absolute ${
                      isLandscapeTheatre ? 'top-14 left-4' : 'top-3 left-3'
                    } px-3 py-1.5 rounded-lg bg-black/80 border border-amber-400/45 text-xs font-medium text-amber-300 flex items-center gap-1.5 pointer-events-none`}
                  >
                    <Clock className="w-3.5 h-3.5" />
                    {resumedBanner}
                  </div>
                )}

                {/* Auto-play Next Lecture Overlay */}
                {countdownNextSec !== null &&
                  currentPlaylistIndex >= 0 &&
                  currentPlaylistIndex + 1 < chapterPlaylist.length && (
                    <div className="absolute inset-0 bg-black/75 flex flex-col items-center justify-center gap-3 p-4 text-center z-20">
                      <p className="text-xs font-semibold uppercase tracking-wider text-amber-400">
                        Up Next in {countdownNextSec}s
                      </p>
                      <p className="text-sm sm:text-base font-bold text-white max-w-md">
                        {chapterPlaylist[currentPlaylistIndex + 1].title}
                      </p>
                      <div className="flex items-center gap-2.5">
                        <button
                          type="button"
                          onClick={() => setCountdownNextSec(null)}
                          className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-semibold text-white cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setCountdownNextSec(null);
                            void handleRequestWatchVideo(chapterPlaylist[currentPlaylistIndex + 1]);
                          }}
                          className="px-4 py-2 rounded-xl bg-gradient-to-r from-[#8b5cf6] to-[#ec4899] hover:brightness-110 text-xs font-bold text-white cursor-pointer"
                        >
                          Play Now
                        </button>
                      </div>
                    </div>
                  )}

                {/* Center Quick Play/Skip Tap Overlay when paused */}
                {!activeEmbedUrl && !playerLoading && !isPlaying && countdownNextSec === null && (
                  <button
                    type="button"
                    onClick={togglePlayPause}
                    aria-label="Play video"
                    className="absolute inset-0 m-auto w-16 h-16 rounded-full bg-gradient-to-r from-[#8b5cf6] via-[#c048c0] to-[#fb7185] hover:brightness-110 text-white flex items-center justify-center shadow-[0_0_32px_rgba(139,92,246,0.45)] transition-transform hover:scale-105 cursor-pointer"
                  >
                    <Play className="w-7 h-7 ml-0.5" />
                  </button>
                )}

                {/* Custom Bottom Controls Bar */}
                <div
                  className={`absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/95 via-black/75 to-transparent pt-10 pb-3 px-3 sm:px-4 transition-opacity duration-200 z-10 ${
                    controlsVisible || !isPlaying ? 'opacity-100' : 'opacity-0 pointer-events-none'
                  }`}
                >
                  {/* Interactive Seekbar */}
                  <div className="relative h-5 flex items-center group/seek cursor-pointer">
                    <div className="w-full h-1.5 rounded-full bg-white/20 overflow-hidden relative">
                      <div
                        className="absolute inset-y-0 left-0 bg-white/35"
                        style={{ width: `${bufferedPct}%` }}
                      />
                      <div
                        className="absolute inset-y-0 left-0 bg-gradient-to-r from-[#8b5cf6] via-[#ec4899] to-[#f59e0b]"
                        style={{ width: `${progressPct}%` }}
                      />
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={duration || 100}
                      step={0.5}
                      value={Math.min(currentTime, duration || 100)}
                      onChange={(e) => {
                        const target = Number(e.target.value);
                        setCurrentTime(target);
                        if (videoElRef.current) {
                          videoElRef.current.currentTime = target;
                        }
                        resetControlsAutoHide();
                      }}
                      aria-label="Seek timeline"
                      className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    {/* Left Controls */}
                    <div className="flex items-center gap-1.5 sm:gap-2">
                      <button
                        type="button"
                        onClick={togglePlayPause}
                        className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center text-white cursor-pointer"
                        aria-label={isPlaying ? 'Pause' : 'Play'}
                      >
                        {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
                      </button>

                      <button
                        type="button"
                        onClick={() => seekBy(-10)}
                        className="h-8 px-2 rounded-lg hover:bg-white/15 flex items-center gap-1 text-[11px] font-semibold text-zinc-200 cursor-pointer"
                        title="Rewind 10 seconds"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">10s</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => seekBy(10)}
                        className="h-8 px-2 rounded-lg hover:bg-white/15 flex items-center gap-1 text-[11px] font-semibold text-zinc-200 cursor-pointer"
                        title="Forward 10 seconds"
                      >
                        <RotateCw className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">10s</span>
                      </button>

                      {/* Volume */}
                      <div className="hidden sm:flex items-center gap-1.5 ml-1">
                        <button
                          type="button"
                          onClick={() => {
                            if (videoElRef.current) {
                              const nextMuted = !isMuted;
                              videoElRef.current.muted = nextMuted;
                              setIsMuted(nextMuted);
                            }
                          }}
                          className="w-7 h-7 rounded-lg hover:bg-white/15 flex items-center justify-center text-zinc-200 cursor-pointer"
                          aria-label={isMuted ? 'Unmute' : 'Mute'}
                        >
                          {isMuted || volume === 0 ? (
                            <VolumeX className="w-4 h-4 text-rose-400" />
                          ) : (
                            <Volume2 className="w-4 h-4" />
                          )}
                        </button>
                        <input
                          type="range"
                          min={0}
                          max={1}
                          step={0.05}
                          value={isMuted ? 0 : volume}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            setVolume(val);
                            setIsMuted(val === 0);
                            if (videoElRef.current) {
                              videoElRef.current.volume = val;
                              videoElRef.current.muted = val === 0;
                            }
                          }}
                          aria-label="Volume"
                          className="w-16 accent-[#f59e0b] cursor-pointer"
                        />
                      </div>

                      {/* Timestamp */}
                      <span className="text-[11px] sm:text-xs font-mono text-zinc-200 tabular-nums ml-1">
                        {formatPlayerTime(currentTime)} / {formatPlayerTime(duration)}
                      </span>
                    </div>

                    {/* Right Controls */}
                    <div className="flex items-center gap-1.5">
                      {/* Prev / Next Lecture */}
                      {chapterPlaylist.length > 1 && (
                        <>
                          <button
                            type="button"
                            disabled={currentPlaylistIndex <= 0}
                            onClick={() => {
                              if (currentPlaylistIndex > 0) {
                                void handleRequestWatchVideo(chapterPlaylist[currentPlaylistIndex - 1]);
                              }
                            }}
                            className="w-8 h-8 rounded-lg hover:bg-white/15 disabled:opacity-30 flex items-center justify-center text-zinc-200 cursor-pointer"
                            title="Previous lecture"
                          >
                            <SkipBack className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            disabled={
                              currentPlaylistIndex < 0 ||
                              currentPlaylistIndex >= chapterPlaylist.length - 1
                            }
                            onClick={() => {
                              if (currentPlaylistIndex + 1 < chapterPlaylist.length) {
                                void handleRequestWatchVideo(chapterPlaylist[currentPlaylistIndex + 1]);
                              }
                            }}
                            className="w-8 h-8 rounded-lg hover:bg-white/15 disabled:opacity-30 flex items-center justify-center text-zinc-200 cursor-pointer"
                            title="Next lecture"
                          >
                            <SkipForward className="w-4 h-4" />
                          </button>
                        </>
                      )}

                      {/* Speed Selector */}
                      <div className="relative">
                        <button
                          type="button"
                          onClick={() => {
                            setSpeedMenuOpen((v) => !v);
                            setQualityMenuOpen(false);
                          }}
                          className="h-8 px-2.5 rounded-lg bg-white/10 hover:bg-white/20 text-[11px] font-bold text-white cursor-pointer tabular-nums"
                        >
                          {playbackRate}x
                        </button>
                        {speedMenuOpen && (
                          <div className="absolute right-0 bottom-10 w-24 rounded-xl bg-[#14151e] border border-[#947d2a]/60 shadow-2xl p-1 space-y-0.5 z-30">
                            {[0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3].map((r) => (
                              <button
                                key={r}
                                type="button"
                                onClick={() => handleSelectSpeed(r)}
                                className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                                  playbackRate === r
                                    ? 'bg-gradient-to-r from-[#8b5cf6] to-[#ec4899] text-white font-bold'
                                    : 'text-zinc-200 hover:bg-white/10'
                                }`}
                              >
                                {r}x
                              </button>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* Video Quality Selector */}
                      <div className="relative">
                        <button
                          type="button"
                          onClick={() => {
                            setQualityMenuOpen((v) => !v);
                            setSpeedMenuOpen(false);
                            setCommentsOpen(false);
                          }}
                          className="h-8 px-2.5 rounded-lg bg-white/10 hover:bg-white/20 inline-flex items-center gap-1 text-[11px] font-bold text-amber-300 cursor-pointer"
                          title="Video Quality"
                        >
                          <Settings className="w-3.5 h-3.5" />
                          <span>{selectedQualityLabel}</span>
                        </button>
                        {qualityMenuOpen && (
                          <div className="absolute right-0 bottom-10 w-36 rounded-xl bg-[#14151e] border border-[#947d2a]/60 shadow-2xl p-1 space-y-0.5 z-30">
                            <button
                              type="button"
                              onClick={() => handleSelectQuality('auto')}
                              className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                                selectedQualityLabel === 'Auto'
                                  ? 'bg-gradient-to-r from-[#8b5cf6] to-[#ec4899] text-white font-bold'
                                  : 'text-zinc-200 hover:bg-white/10'
                              }`}
                            >
                              Auto (ABR)
                            </button>
                            {qualityOptions.length === 0 ? (
                              <p className="px-2.5 py-1.5 text-[11px] text-zinc-400">
                                Source stream quality
                              </p>
                            ) : (
                              qualityOptions.map((opt) => (
                                <button
                                  key={opt.height}
                                  type="button"
                                  onClick={() => handleSelectQuality(opt)}
                                  className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                                    selectedQualityLabel === opt.label
                                      ? 'bg-gradient-to-r from-[#8b5cf6] to-[#ec4899] text-white font-bold'
                                      : 'text-zinc-200 hover:bg-white/10'
                                  }`}
                                >
                                  {opt.label}
                                </button>
                              ))
                            )}
                          </div>
                        )}
                      </div>

                      {/* Comments Button beside Settings */}
                      <button
                        type="button"
                        onClick={() => {
                          setSpeedMenuOpen(false);
                          setQualityMenuOpen(false);
                          setCommentsOpen((v) => !v);
                        }}
                        className={`h-8 px-2.5 rounded-lg inline-flex items-center gap-1.5 text-[11px] font-bold cursor-pointer transition-colors ${
                          commentsOpen
                            ? 'bg-gradient-to-r from-[#8b5cf6] to-[#ec4899] text-white'
                            : 'bg-white/10 hover:bg-white/20 text-white'
                        }`}
                        title="Comments"
                        aria-label="Video Comments"
                      >
                        <MessageSquare className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">Comments</span>
                        {videoCommentsCount > 0 && (
                          <span
                            className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold tabular-nums ${
                              commentsOpen
                                ? 'bg-black/25 text-white'
                                : 'bg-amber-400 text-[#13141f]'
                            }`}
                          >
                            {videoCommentsCount}
                          </span>
                        )}
                      </button>

                      {/* Picture-in-Picture */}
                      {typeof document !== 'undefined' && document.pictureInPictureEnabled && (
                        <button
                          type="button"
                          onClick={() => void togglePip()}
                          className="hidden sm:flex w-8 h-8 rounded-lg hover:bg-white/15 items-center justify-center text-zinc-200 cursor-pointer"
                          title="Picture-in-Picture"
                        >
                          <PictureInPicture2 className="w-4 h-4" />
                        </button>
                      )}

                      {/* Fullscreen */}
                      <button
                        type="button"
                        onClick={() => void toggleFullscreen()}
                        className="w-8 h-8 rounded-lg hover:bg-white/15 flex items-center justify-center text-zinc-200 cursor-pointer"
                        title={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
                      >
                        {isFullscreen ? (
                          <Minimize className="w-4 h-4" />
                        ) : (
                          <Maximize className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>
                </div>

                <VideoCommentsPanel
                  open={commentsOpen}
                  videoKey={activeVideoCommentKey}
                  videoTitle={activeVideo.title}
                  isAdmin={isAdmin}
                  accent="amber"
                  onCountChange={setVideoCommentsCount}
                  onClose={() => setCommentsOpen(false)}
                />
              </div>

              {/* Footer Controls: Auto-play, Error / Stream status, Next/Prev (shown in compact window mode) */}
              {!isLandscapeTheatre && (
                <div className="px-4 sm:px-5 py-3 border-t border-white/[0.1] flex flex-wrap items-center justify-between gap-3 bg-[#181924]">
                  <div className="flex items-center gap-3 min-w-0">
                    <button
                      type="button"
                      onClick={() => setAutoplayNext((v) => !v)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer ${
                        autoplayNext
                          ? 'bg-[#282012] border-[#b47a1c]/60 text-amber-300'
                          : 'bg-white/[0.04] border-white/10 text-zinc-400'
                      }`}
                    >
                      Auto-Play Next: {autoplayNext ? 'ON' : 'OFF'}
                    </button>
                    <p className={`text-xs truncate ${playerError ? 'text-rose-300' : 'text-zinc-400'}`}>
                      {playerError ||
                        (qualityOptions.length > 0
                          ? `Quality tracks ready (${qualityOptions.map((q) => q.label).join(', ')})${
                              resolvedVideoSource?.videoContainer
                                ? ` · ${resolvedVideoSource.videoContainer}`
                                : ''
                            }`
                          : `Streaming ${resolvedVideoSource?.videoContainer || 'DASH'} via SHADOW STUDY Player${
                              resolvedVideoSource?.dataFrom
                                ? ` · ${resolvedVideoSource.dataFrom}`
                                : ''
                            }`)}
                    </p>
                  </div>

                  {chapterPlaylist.length > 1 && (
                    <div className="flex items-center gap-2 text-xs text-zinc-300 tabular-nums">
                      <span>
                        Lecture {Math.max(1, currentPlaylistIndex + 1)} of {chapterPlaylist.length}
                      </span>
                    </div>
                  )}
                </div>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {docToast && (
          <motion.div
            initial={{ opacity: 0, y: 14, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.96 }}
            transition={{ duration: 0.2, ease: EASE_SMOOTH }}
            className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[110] px-4 py-2.5 rounded-xl bg-[#14151e] border border-[#b47a1c]/60 text-xs font-semibold text-amber-200 shadow-2xl"
          >
            {docToast}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Cute Mandatory Non-Dismissible Telegram 40 Members Access Popup (Triggered on PW Video Tap) */}
      <AnimatePresence>
        {telegramLockBatch && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[90] flex items-center justify-center bg-black/85 backdrop-blur-md p-4"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="pw-telegram-lock-title"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.9, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              transition={{ type: 'spring', stiffness: 320, damping: 24 }}
              className="relative w-full max-w-md rounded-3xl bg-gradient-to-b from-[#1d192c] via-[#14151e] to-[#0d0e15] border border-amber-400/45 shadow-[0_25px_90px_rgba(139,92,246,0.28)] overflow-hidden p-6 sm:p-7 text-center"
            >
              {/* Soft Ambient Glow & Decorative Sparkles */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -top-20 left-1/2 -translate-x-1/2 w-64 h-40 rounded-full bg-[#8b5cf6]/25 blur-3xl"
              />
              <motion.span
                aria-hidden="true"
                animate={{ opacity: [0.4, 1, 0.4], scale: [0.9, 1.15, 0.9] }}
                transition={{ duration: 2.2, repeat: Infinity, ease: 'easeInOut' }}
                className="absolute top-6 left-7 text-amber-300"
              >
                <Sparkles className="w-4 h-4" />
              </motion.span>
              <motion.span
                aria-hidden="true"
                animate={{ opacity: [0.35, 1, 0.35], scale: [1, 0.85, 1] }}
                transition={{ duration: 2.6, repeat: Infinity, ease: 'easeInOut', delay: 0.4 }}
                className="absolute top-8 right-7 text-sky-300"
              >
                <Sparkles className="w-4 h-4" />
              </motion.span>

              {/* Cute Floating Brand + Telegram Paper Plane Emblem */}
              <div className="relative mx-auto w-24 h-24 mb-5 flex items-center justify-center">
                <div className="w-20 h-20 rounded-full overflow-hidden border-2 border-amber-400/65 shadow-[0_0_32px_rgba(245,158,11,0.3)] bg-[#14151e]">
                  <AppThumbnail
                    src={effectivePwLogo}
                    alt={brandName}
                    className="w-full h-full object-cover"
                  />
                </div>
                <motion.div
                  animate={{ y: [0, -4, 0], rotate: [0, -6, 0] }}
                  transition={{ duration: 2.2, repeat: Infinity, ease: 'easeInOut' }}
                  className="absolute -bottom-1 -right-0.5 w-10 h-10 rounded-full bg-gradient-to-br from-[#8b5cf6] to-[#ec4899] border-2 border-[#14151e] shadow-lg flex items-center justify-center text-white"
                >
                  <Send className="w-4 h-4 -ml-0.5 mt-0.5" />
                </motion.div>
              </div>

              <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-amber-400 mb-2">
                {brandName} · Telegram Access Gate
              </p>

              <h2
                id="pw-telegram-lock-title"
                className="font-display text-xl sm:text-2xl font-extrabold text-white leading-tight tracking-tight"
              >
                Complete 40 Members On Telegram To Get Access
              </h2>

              <p className="mt-3 text-xs sm:text-sm text-zinc-300 leading-relaxed">
                You are watching{' '}
                <span className="font-semibold text-amber-300">{telegramLockBatch.name}</span>.
                Join our official Telegram community and help us reach{' '}
                <span className="font-bold text-sky-300">40 members</span> to unlock full video
                access!
              </p>

              {/* Cute Community Milestone Card */}
              <div className="mt-5 rounded-2xl bg-[#0e0f17]/90 border border-[#947d2a]/45 p-3.5 text-left space-y-2">
                <div className="flex items-center justify-between text-xs font-semibold">
                  <span className="inline-flex items-center gap-1.5 text-amber-200">
                    <Users className="w-4 h-4 text-amber-400" />
                    Telegram Milestone Target
                  </span>
                  <span className="text-amber-300 font-bold tabular-nums">40 Members</span>
                </div>
                <div className="h-2.5 w-full rounded-full bg-white/[0.08] overflow-hidden">
                  <motion.div
                    initial={{ width: '15%' }}
                    animate={{ width: ['55%', '72%', '55%'] }}
                    transition={{ duration: 3, repeat: Infinity, ease: 'easeInOut' }}
                    className="h-full rounded-full bg-gradient-to-r from-[#8b5cf6] via-[#ec4899] to-[#f59e0b]"
                  />
                </div>
              </div>

              {/* Action CTA (Opens Telegram in a new tab without closing this popup) */}
              <div className="mt-6 space-y-2.5">
                {telegramUrl ? (
                  <a
                    href={telegramUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full h-12 rounded-2xl bg-gradient-to-r from-[#8b5cf6] via-[#ec4899] to-[#f59e0b] hover:brightness-110 text-white font-display text-sm font-extrabold inline-flex items-center justify-center gap-2 shadow-[0_10px_30px_rgba(139,92,246,0.35)] transition-all"
                  >
                    <Send className="w-4 h-4" />
                    <span>Join Telegram Now</span>
                  </a>
                ) : (
                  <div className="w-full py-3 px-4 rounded-2xl bg-[#282012] border border-[#b47a1c]/55 text-xs font-bold text-amber-200">
                    Complete 40 Members on Official {brandName} Telegram
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setTelegramLockBatch(null);
                    onBack();
                  }}
                  className="w-full h-11 rounded-2xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.12] text-zinc-200 hover:text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" />
                  <span>Go Back to Home</span>
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <StudentNameEntryModal
        open={Boolean(pendingBatchForName)}
        appName="PW"
        logoUrl={effectivePwLogo}
        initialName={localStudentName || studentName}
        subtitle={
          pendingBatchForName
            ? `Enter your name below to select "${pendingBatchForName.name}" batch.`
            : undefined
        }
        onClose={() => setPendingBatchForName(null)}
        onSubmitName={(cleanName) => {
          setLocalStudentName(cleanName);
          onStudentNameSet?.(cleanName);
          try {
            sessionStorage.setItem('shadow_study_nt_student_name', cleanName);
          } catch {
            // ignore storage errors
          }
          const target = pendingBatchForName;
          setPendingBatchForName(null);
          if (target) {
            void recordAndOpenBatch(target, cleanName);
          }
        }}
      />
    </div>
  );
};
