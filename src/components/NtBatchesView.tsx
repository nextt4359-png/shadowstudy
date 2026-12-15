import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  BookOpen,
  Calendar,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  FileText,
  Filter,
  Flame,
  Folder,
  FolderOpen,
  Globe,
  GraduationCap,
  Layers,
  Loader2,
  Maximize,
  MessageSquare,
  Minimize,
  Pause,
  PictureInPicture2,
  Play,
  Radio,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Search,
  Settings,
  Volume2,
  VolumeX,
  X,
  ClipboardCheck,
  Lock,
  Unlock,
  Eye,
  EyeOff,
  ShieldCheck,
  ZoomIn,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { doc, onSnapshot } from 'firebase/firestore';
import Hls from 'hls.js';
import shaka from 'shaka-player/dist/shaka-player.compiled';
import {
  buildVideoCommentKey,
  formatClockDuration,
  formatDurationLabel,
  formatShortMonthDay,
  isAbhay10th2027Batch,
  isBlockedCr7Password,
  normalizeExternalUrl,
  resolveScopeProtection,
  validateStudentEntryName,
  type NtLiveVideo,
  type StudentVerificationGrant,
  type VerificationBatchRule,
  type VerificationScopeRule,
  type VerificationScopeType,
  type VerificationSettings,
} from '../types/portal';
import {
  buildNtLiveVideoDocId,
  recordNextTopperEntry,
  recordVerificationAttempt,
  recordVerificationLog,
  setNtLiveVideoSelected,
} from '../lib/portalStore';
import { auth, db } from '../lib/firebase';
import {
  enterFullscreenAndLandscape,
  exitFullscreenAndLandscape,
} from '../lib/fullscreenLandscape';
import { downloadResourceFile, downloadVideoFile } from '../lib/downloadFile';
import { AppThumbnail } from '../lib/defaultIcons';
import { CircularDownloadRing } from './CircularDownloadRing';
import { StudentNameEntryModal } from './StudentNameEntryModal';
import { VideoCommentsPanel } from './VideoCommentsPanel';

interface NtBatchesViewProps {
  brandName?: string;
  logoUrl?: string;
  isAdmin: boolean;
  adminView?: boolean;
  adminPin?: string;
  enteredStudentName?: string;
  onStudentNameSet?: (name: string) => void;
  ntLiveVideos?: NtLiveVideo[];
  verificationSettings: VerificationSettings;
  verificationBatchRules: VerificationBatchRule[];
  verificationScopeRules: VerificationScopeRule[];
  onBack: () => void;
}

interface NtBatch {
  id: string;
  title: string;
  thumbnail: string;
  subtitle: string;
  language: string;
  startDate: string;
  endDate: string;
  isNew: boolean;
  isOldSession: boolean;
  isTrending: boolean;
}

interface NtOverviewTab {
  title: string;
  type: 'overview' | 'extra_overview' | 'content' | string;
  tab_id?: string | number;
  description?: string;
  data?: Array<{
    layout_type?: string;
    layout_data?: Array<{
      id?: string | number;
      title?: string;
      thumbnail?: string;
      description?: string;
    }>;
  }>;
}

interface NtContentCounts {
  pdf?: { free?: number; paid?: number };
  test?: { free?: number; paid?: number };
  video?: { free?: number; paid?: number };
  folders?: { total?: number; direct?: number };
}

interface NtContentItem {
  type: 'folder' | 'file' | 'test' | string;
  course_id?: string | number;
  parent_id?: string | number;
  entity_id?: string | number;
  title?: string;
  created_at?: string | number;
  data?: {
    id?: string | number;
    title?: string;
    thumbnail?: string;
    file_url?: string;
    file_type?: number;
    content_type?: number;
    video_type?: number;
    duration?: string | number;
    created_at?: string | number;
    is_submitted?: boolean | number;
    is_live?: number | boolean;
    live_status?: number;
    is_upcoming?: number | boolean;
    live_from?: string | number;
    live_to?: string | number;
    start_time?: string | number;
    status?: string;
    dynamic_link?: string;
    download_urls?: string | Array<{ title?: string; url?: string }>;
    content_counts?: NtContentCounts;
  };
}

interface NtMediaDetails {
  title: string;
  thumbnail: string;
  fileUrl: string;
  proxyStreamUrl?: string;
  fileType: number;
  durationSec: number;
  lastWatchedSeconds: number;
  isPdf: boolean;
  isLive?: boolean;
  batchKey?: string;
  subjectId?: string;
  contentId?: string;
  rawItem?: NtContentItem;
}

type NtPendingTarget =
  | { kind: 'batch'; batch: NtBatch; batchKey: string; label: string }
  | { kind: 'folder'; batchKey: string; folderId: string; label: string }
  | {
      kind: 'media';
      item: NtContentItem;
      batchKey: string;
      subjectId: string;
      contentId: string;
      label: string;
      mode?: 'view' | 'download';
    }
  | { kind: 'test'; batchKey: string; subjectId: string; testId: string; label: string };

interface NtLiveItem {
  id?: string | number;
  entity_id?: string | number;
  title?: string;
  thumbnail?: string;
  file_url?: string;
  subjectName?: string;
  live_from?: string;
  live_to?: string;
  start_time?: string;
  status?: string;
  live_status?: number;
}

interface QualityOption {
  label: string;
  height: number;
  bandwidth: number;
  track: unknown;
}

interface TestQuestion {
  question_group_id: string;
  question_type?: string;
  marks_awarded?: number;
  isCorrect?: boolean;
  isAttempted?: boolean;
  correct_answer?: string[];
  selectedAnswers?: string[];
  languages?: Record<
    string,
    {
      question_text?: string;
      option_a?: string;
      option_b?: string;
      option_c?: string;
      option_d?: string;
      option_e?: string;
      explanation?: string;
    }
  >;
}

interface TestSection {
  section_name: string;
  sub_sections?: Array<{ section_name: string; questions?: TestQuestion[] }>;
  questions?: TestQuestion[];
}

const EASE_SMOOTH: [number, number, number, number] = [0.16, 1, 0.3, 1];
const NT_ENROLLED_KEY = 'shadow_study_nt_enrolled_v1';
const NT_PROGRESS_KEY = 'shadow_study_nt_progress_v1';
const BATCHES_PER_PAGE = 24;
const CONTENT_PAGE_LIMIT = 50;

function sanitizeRichHtml(rawHtml: string): string {
  if (!rawHtml) return '';
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(rawHtml, 'text/html');
    const allowedTags = new Set([
      'p',
      'br',
      'b',
      'strong',
      'i',
      'em',
      'u',
      'ul',
      'ol',
      'li',
      'h1',
      'h2',
      'h3',
      'h4',
      'h5',
      'h6',
      'div',
      'span',
      'img',
      'a',
      'table',
      'thead',
      'tbody',
      'tr',
      'th',
      'td',
      'blockquote',
      'sup',
      'sub',
    ]);

    const walk = (node: Element) => {
      const children = Array.from(node.children);
      for (const child of children) {
        const tag = child.tagName.toLowerCase();
        if (!allowedTags.has(tag)) {
          child.remove();
          continue;
        }
        // Strip unsafe attributes and event handlers
        for (const attr of Array.from(child.attributes)) {
          const name = attr.name.toLowerCase();
          if (name.startsWith('on') || name === 'style' || name === 'srcset') {
            child.removeAttribute(attr.name);
            continue;
          }
          if (name === 'href') {
            const safe = normalizeExternalUrl(attr.value);
            if (!safe) child.removeAttribute('href');
            else {
              child.setAttribute('href', safe);
              child.setAttribute('target', '_blank');
              child.setAttribute('rel', 'noopener noreferrer');
            }
          } else if (name === 'src') {
            const safe = normalizeExternalUrl(attr.value);
            if (!safe) child.remove();
            else {
              child.setAttribute('src', safe);
              child.setAttribute('referrerpolicy', 'no-referrer');
              child.setAttribute('loading', 'lazy');
            }
          } else if (!['alt', 'class', 'colspan', 'rowspan'].includes(name)) {
            child.removeAttribute(attr.name);
          }
        }
        walk(child);
      }
    };

    walk(doc.body);
    return doc.body.innerHTML;
  } catch {
    return rawHtml.replace(/<[^>]+>/g, ' ');
  }
}

function formatDurationBadge(secVal: unknown): string {
  const sec = Number(secVal || 0);
  if (!Number.isFinite(sec) || sec <= 0) return 'Video';
  const totalMins = Math.round(sec / 60);
  if (totalMins < 1) return `${Math.floor(sec)}s`;
  const hrs = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  if (hrs > 0 && mins > 0) return `${hrs}h ${mins} min`;
  if (hrs > 0) return `${hrs}h`;
  return `${mins} min`;
}

function formatCreatedDate(tsVal: unknown): string {
  const num = Number(tsVal || 0);
  if (!Number.isFinite(num) || num <= 0) return '';
  const ms = num < 1e12 ? num * 1000 : num;
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

function parseScheduleTimestampMs(val: unknown): number | null {
  const raw = String(val ?? '').trim();
  if (!raw) return null;
  if (/^\d+$/.test(raw)) {
    const num = Number(raw);
    if (Number.isFinite(num) && num > 0) {
      return num < 1e12 ? num * 1000 : num;
    }
    return null;
  }
  const timeOnlyMatch = raw.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?$/i);
  if (timeOnlyMatch) {
    let hrs = Number(timeOnlyMatch[1]);
    const mins = Number(timeOnlyMatch[2]);
    const secs = Number(timeOnlyMatch[3] || 0);
    const meridiem = (timeOnlyMatch[4] || '').toLowerCase();
    if (meridiem === 'pm' && hrs < 12) hrs += 12;
    if (meridiem === 'am' && hrs === 12) hrs = 0;
    const now = new Date();
    const target = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hrs, mins, secs, 0);
    return target.getTime();
  }
  const parsed = Date.parse(raw);
  if (!Number.isNaN(parsed)) return parsed;
  return null;
}

function formatReverseCountdown(
  targetMs: number | null,
  nowMs: number,
  isLive = false
): {
  hrs: string;
  mins: string;
  secs: string;
  clockText: string;
  isCountingDown: boolean;
  isTimerOver: boolean;
  scheduledClock: string;
} | null {
  if (!targetMs || !Number.isFinite(targetMs)) return null;
  const scheduledClock = new Date(targetMs).toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
  const diffSec = Math.floor((targetMs - nowMs) / 1000);
  if (diffSec > 0) {
    const days = Math.floor(diffSec / 86400);
    const hrsNum = Math.floor((diffSec % 86400) / 3600);
    const minsNum = Math.floor((diffSec % 3600) / 60);
    const secsNum = diffSec % 60;
    const hrs = String(hrsNum + days * 24).padStart(2, '0');
    const mins = String(minsNum).padStart(2, '0');
    const secs = String(secsNum).padStart(2, '0');
    const hms = `${String(hrsNum).padStart(2, '0')}:${mins}:${secs}`;
    return {
      hrs,
      mins,
      secs,
      isCountingDown: true,
      isTimerOver: false,
      scheduledClock,
      clockText: days > 0 ? `${days}d ${hms}` : hms,
    };
  }
  if (isLive) {
    const elapsedSec = Math.max(0, Math.floor((nowMs - targetMs) / 1000));
    const eHrsNum = Math.floor(elapsedSec / 3600);
    const eMinsNum = Math.floor((elapsedSec % 3600) / 60);
    const eSecsNum = elapsedSec % 60;
    const hrs = String(eHrsNum).padStart(2, '0');
    const mins = String(eMinsNum).padStart(2, '0');
    const secs = String(eSecsNum).padStart(2, '0');
    return {
      hrs,
      mins,
      secs,
      isCountingDown: false,
      isTimerOver: false,
      scheduledClock,
      clockText: `Live ${eHrsNum > 0 ? `${hrs}:${mins}:${secs}` : `${mins}:${secs}`}`,
    };
  }
  return {
    hrs: '00',
    mins: '00',
    secs: '00',
    isCountingDown: false,
    isTimerOver: true,
    scheduledClock,
    clockText: '00:00:00',
  };
}

function formatScheduleTime(val: unknown): string {
  const raw = String(val ?? '').trim();
  if (!raw) return '';
  if (/^\d+$/.test(raw)) {
    const num = Number(raw);
    if (Number.isFinite(num) && num > 0) {
      const ms = num < 1e12 ? num * 1000 : num;
      const d = new Date(ms);
      if (!Number.isNaN(d.getTime())) {
        return d.toLocaleString('en-IN', {
          day: '2-digit',
          month: 'short',
          hour: '2-digit',
          minute: '2-digit',
          hour12: true,
        });
      }
    }
    return '';
  }
  const parsed = Date.parse(raw);
  if (!Number.isNaN(parsed)) {
    return new Date(parsed).toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
  }
  return raw;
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

function extractYouTubeId(rawUrl: string): string {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';
  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) return trimmed;
  const m = trimmed.match(
    /(?:youtube\.com\/(?:[^/]+\/.+\/|(?:v|e(?:mbed)?|live|shorts)\/|.*[?&]v=)|youtu\.be\/)([a-zA-Z0-9_-]{11})/
  );
  return m ? m[1] : '';
}

function resolveNtMediaUrl(rawVal: string): string {
  const trimmed = String(rawVal || '').trim();
  if (!trimmed) return '';
  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) {
    return `https://www.youtube.com/watch?v=${trimmed}`;
  }
  return normalizeExternalUrl(trimmed);
}

function isPdfMediaUrl(url: string, fileType?: number): boolean {
  if (fileType === 1) return true;
  return /\.pdf($|\?)/i.test(url);
}

function readProgressMap(): Record<string, number> {
  try {
    const raw = localStorage.getItem(NT_PROGRESS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, number>) : {};
  } catch {
    return {};
  }
}

function saveProgress(key: string, sec: number, dur: number) {
  try {
    const map = readProgressMap();
    if (dur > 15 && sec >= dur - 8) {
      delete map[key];
    } else if (sec >= 5) {
      map[key] = Math.floor(sec);
    }
    const keys = Object.keys(map);
    if (keys.length > 150) delete map[keys[0]];
    localStorage.setItem(NT_PROGRESS_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

export const NtBatchesView: React.FC<NtBatchesViewProps> = ({
  brandName = 'SHADOW STUDY',
  logoUrl = '',
  isAdmin,
  adminView = false,
  adminPin = '',
  enteredStudentName = '',
  onStudentNameSet,
  ntLiveVideos = [],
  verificationSettings,
  verificationBatchRules,
  verificationScopeRules,
  onBack,
}) => {
  // Catalog state (paginated via /api/nt/batches)
  const [batches, setBatches] = useState<NtBatch[]>([]);
  const [totalBatches, setTotalBatches] = useState(0);
  const [allCatalogCount, setAllCatalogCount] = useState(0);
  const [batchPage, setBatchPage] = useState(1);
  const [totalBatchPages, setTotalBatchPages] = useState(1);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogError, setCatalogError] = useState('');

  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [batchTab, setBatchTab] = useState<'all' | 'enrolled'>('all');
  const [sessionFilter, setSessionFilter] = useState<'all' | 'latest' | 'old'>('latest');
  const [filterPanelOpen, setFilterPanelOpen] = useState(false);
  const [classFilter, setClassFilter] = useState<'all' | '9' | '10' | '11' | '12'>('all');
  const [trendingOnly, setTrendingOnly] = useState(false);

  const [enrolledIds, setEnrolledIds] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem(NT_ENROLLED_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed.map(String);
      }
    } catch {
      // ignore
    }
    return [];
  });

  // Enrolled cache so "My Batches" works seamlessly across pages
  const [enrolledBatchLookup, setEnrolledBatchLookup] = useState<Record<string, NtBatch>>({});

  // Selected batch drill-down state
  const [selectedBatch, setSelectedBatch] = useState<NtBatch | null>(null);
  const [overviewLoading, setOverviewLoading] = useState(false);
  const [overviewError, setOverviewError] = useState('');
  const [courseTitle, setCourseTitle] = useState('');
  const [courseBanner, setCourseBanner] = useState('');
  const [courseTabs, setCourseTabs] = useState<NtOverviewTab[]>([]);
  const [activeCourseTabIdx, setActiveCourseTabIdx] = useState<number>(0);
  const [liveTabSelected, setLiveTabSelected] = useState(false);

  // Content folder drill-down + pagination state
  const [folderStack, setFolderStack] = useState<Array<{ id: string; title: string }>>([]);
  const [contentItems, setContentItems] = useState<NtContentItem[]>([]);
  const [contentPage, setContentPage] = useState(1);
  const [contentTotal, setContentTotal] = useState<number | null>(null);
  const [contentHasMore, setContentHasMore] = useState(false);
  const [contentLoading, setContentLoading] = useState(false);
  const [contentLoadingMore, setContentLoadingMore] = useState(false);
  const [contentError, setContentError] = useState('');
  const [itemTypeFilter, setItemTypeFilter] = useState<'all' | 'folder' | 'video' | 'pdf' | 'test'>('all');

  // Live classes state
  const [liveLoading, setLiveLoading] = useState(false);
  const [liveClasses, setLiveClasses] = useState<NtLiveItem[]>([]);
  const [upcomingClasses, setUpcomingClasses] = useState<NtLiveItem[]>([]);
  const [folderDetectedLive, setFolderDetectedLive] = useState<NtLiveItem[]>([]);
  const [folderDetectedUpcoming, setFolderDetectedUpcoming] = useState<NtLiveItem[]>([]);
  const [notStartedCardId, setNotStartedCardId] = useState<string | null>(null);
  const notStartedTimerRef = useRef<number | null>(null);

  // Media resolution & player/document modal state
  const [resolvingMediaId, setResolvingMediaId] = useState<string | null>(null);
  const [downloadingMediaId, setDownloadingMediaId] = useState<string | null>(null);
  const [videoDownloadProgress, setVideoDownloadProgress] = useState<number | null>(null);
  const [activeVideo, setActiveVideo] = useState<NtMediaDetails | null>(null);
  const [activePdf, setActivePdf] = useState<NtMediaDetails | null>(null);
  const [mediaError, setMediaError] = useState('');
  const [togglingLiveId, setTogglingLiveId] = useState<string | null>(null);

  // Server-backed student verification grants & gate modal
  const [activeGrants, setActiveGrants] = useState<StudentVerificationGrant[]>([]);
  const [clockMs, setClockMs] = useState(() => Date.now());
  const [verifyModalOpen, setVerifyModalOpen] = useState(false);
  const [pendingTarget, setPendingTarget] = useState<NtPendingTarget | null>(null);
  const [verifyName, setVerifyName] = useState('');
  const [verifyPassword, setVerifyPassword] = useState('');
  const [showVerifyPw, setShowVerifyPw] = useState(false);
  const [verifySubmitting, setVerifySubmitting] = useState(false);
  const [verifyChecking, setVerifyChecking] = useState(false);
  const [verifyError, setVerifyError] = useState('');
  const [pendingBatchForName, setPendingBatchForName] = useState<NtBatch | null>(null);
  const [localStudentName, setLocalStudentName] = useState<string>(() => {
    try {
      return enteredStudentName || sessionStorage.getItem('shadow_study_nt_student_name') || '';
    } catch {
      return enteredStudentName || '';
    }
  });

  useEffect(() => {
    if (enteredStudentName && enteredStudentName.trim()) {
      setLocalStudentName(enteredStudentName.trim());
    }
  }, [enteredStudentName]);

  // Custom Video Player controls state
  const [playerLoading, setPlayerLoading] = useState(false);
  const [playerError, setPlayerError] = useState('');
  const [forceProxyStream, setForceProxyStream] = useState(false);
  const [playerReloadNonce, setPlayerReloadNonce] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedPct, setBufferedPct] = useState(0);
  const [volume, setVolume] = useState(1);
  const [isMuted, setIsMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [videoFitMode, setVideoFitMode] = useState<'contain' | 'cover'>('contain');
  const [isPlayerLocked, setIsPlayerLocked] = useState(false);
  const [settingsMenuOpen, setSettingsMenuOpen] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [videoCommentsCount, setVideoCommentsCount] = useState(0);
  const [qualityMenuOpen, setQualityMenuOpen] = useState(false);
  const [speedMenuOpen, setSpeedMenuOpen] = useState(false);
  const [qualityOptions, setQualityOptions] = useState<QualityOption[]>([]);
  const [selectedQualityLabel, setSelectedQualityLabel] = useState('Auto');
  const [resumedBanner, setResumedBanner] = useState('');

  // Online Test modal state
  const [testModalMode, setTestModalMode] = useState<
    'closed' | 'instructions' | 'active' | 'result' | 'solution'
  >('closed');
  const [activeTestId, setActiveTestId] = useState('');
  const [activeTestSubjectId, setActiveTestSubjectId] = useState('');
  const [activeTestTitle, setActiveTestTitle] = useState('');
  const [testInstructionsHtml, setTestInstructionsHtml] = useState('');
  const [testDurationSec, setTestDurationSec] = useState(0);
  const [testSections, setTestSections] = useState<TestSection[]>([]);
  const [testResponses, setTestResponses] = useState<Record<string, string[]>>({});
  const [testResultData, setTestResultData] = useState<Record<string, unknown> | null>(null);
  const [testSolutionSections, setTestSolutionSections] = useState<TestSection[]>([]);
  const [testBusy, setTestBusy] = useState(false);

  const [toastMsg, setToastMsg] = useState('');
  const toastTimerRef = useRef<number | null>(null);

  const videoElRef = useRef<HTMLVideoElement | null>(null);
  const playerContainerRef = useRef<HTMLDivElement | null>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const shakaInstanceRef = useRef<any>(null);
  const hlsInstanceRef = useRef<Hls | null>(null);
  const hideControlsTimerRef = useRef<number | null>(null);
  const lastProgressSaveRef = useRef(0);
  const restoredForUrlRef = useRef('');
  const lastRecordedBatchRef = useRef<{ id: string; at: number } | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastMsg(''), 2800);
  }, []);

  const triggerLiveNotStarted = useCallback(
    (cardId: string) => {
      setNotStartedCardId(cardId);
      if (notStartedTimerRef.current) window.clearTimeout(notStartedTimerRef.current);
      notStartedTimerRef.current = window.setTimeout(() => setNotStartedCardId(null), 2600);
      showToast('Live Not Started');
    },
    [showToast]
  );

  const fetchVerificationStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/verification/status', { credentials: 'include' });
      const data = await res.json();
      if (res.ok && data?.success && Array.isArray(data.grants)) {
        setActiveGrants(data.grants);
      }
    } catch {
      // ignore transient network errors
    }
  }, []);

  useEffect(() => {
    void fetchVerificationStatus();
    const timer = window.setInterval(() => {
      setClockMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [fetchVerificationStatus]);

  // Real-time Firestore listener on active grants' verifier docs -> immediate kickback when Admin pauses/deletes a password
  useEffect(() => {
    const lookupIds = Array.from(
      new Set(
        activeGrants
          .map((g) => g.lookupId)
          .filter((id): id is string => Boolean(id && /^[a-zA-Z0-9_-]{8,128}$/.test(id)))
      )
    );
    if (lookupIds.length === 0) return;

    const unsubs = lookupIds.map((lid) =>
      onSnapshot(
        doc(db, 'verification_verifier', lid),
        (snap) => {
          const data = snap.exists() ? snap.data() : null;
          if (!snap.exists() || data?.enabled !== true) {
            setActiveGrants((prev) => prev.filter((g) => g.lookupId !== lid));
            setClockMs(Date.now());
            void fetchVerificationStatus();
          }
        },
        () => {
          // Ignore transient listener errors; server API still validates on requests
        }
      )
    );

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [activeGrants, fetchVerificationStatus]);

  const hasValidGrantForScope = useCallback(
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

  const checkScopeAccess = useCallback(
    async (params: { batchId: string; subjectId?: string; contentId?: string }): Promise<boolean> => {
      if (adminView) return true;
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
        // fallback to client grant cache
      } finally {
        setVerifyChecking(false);
      }

      return Boolean(hasValidGrantForScope(protection.matchingScopeKeys));
    },
    [
      adminView,
      adminPin,
      verificationSettings,
      verificationBatchRules,
      verificationScopeRules,
      hasValidGrantForScope,
    ]
  );

  useEffect(() => {
    const t = window.setTimeout(() => {
      setDebouncedSearch(searchQuery.trim());
      setBatchPage(1);
    }, 220);
    return () => window.clearTimeout(t);
  }, [searchQuery]);

  // Fetch paginated batches from backend proxy (/api/nt/batches)
  const fetchBatches = useCallback(
    async (refresh = false) => {
      setCatalogLoading(true);
      setCatalogError('');
      try {
        const qs = new URLSearchParams({
          q: debouncedSearch,
          session: sessionFilter,
          page: String(batchPage),
          limit: String(BATCHES_PER_PAGE),
          ...(refresh ? { refresh: '1' } : {}),
        });
        const res = await fetch(`/api/nt/batches?${qs.toString()}`);
        const data = await res.json();
        if (res.ok && data?.success && Array.isArray(data.batches)) {
          setBatches(data.batches);
          setTotalBatches(Number(data.total ?? data.batches.length));
          setAllCatalogCount(Number(data.allCount ?? data.total ?? data.batches.length));
          setTotalBatchPages(Number(data.totalPages ?? 1));
          setEnrolledBatchLookup((prev) => {
            const next = { ...prev };
            for (const b of data.batches as NtBatch[]) {
              next[b.id] = b;
            }
            return next;
          });
        } else {
          setCatalogError(data?.error || 'Failed to load Next Topper batches.');
        }
      } catch {
        setCatalogError('Network error while loading Next Topper batches.');
      } finally {
        setCatalogLoading(false);
      }
    },
    [debouncedSearch, sessionFilter, batchPage]
  );

  useEffect(() => {
    void fetchBatches(false);
  }, [fetchBatches]);

  const toggleEnroll = (batch: NtBatch) => {
    setEnrolledIds((prev) => {
      const exists = prev.includes(batch.id);
      const next = exists ? prev.filter((id) => id !== batch.id) : [...prev, batch.id];
      try {
        localStorage.setItem(NT_ENROLLED_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      showToast(
        exists ? `Unenrolled from "${batch.title}"` : `Enrolled in "${batch.title}"`
      );
      return next;
    });
  };

  const displayedBatches = useMemo(() => {
    const base =
      batchTab === 'all'
        ? batches
        : enrolledIds
            .map((id) => batches.find((b) => b.id === id) || enrolledBatchLookup[id])
            .filter((b): b is NtBatch => Boolean(b));

    return base.filter((b) => {
      if (batchTab === 'enrolled') {
        const q = debouncedSearch.toLowerCase();
        if (q && !b.title.toLowerCase().includes(q) && !b.subtitle.toLowerCase().includes(q)) {
          return false;
        }
        if (sessionFilter === 'latest' && b.isOldSession) return false;
        if (sessionFilter === 'old' && !b.isOldSession) return false;
      }
      if (trendingOnly && !b.isTrending) return false;
      if (classFilter !== 'all') {
        const hay = `${b.title} ${b.subtitle}`.toLowerCase();
        if (classFilter === '9' && !/\b(9|9th|ix|neev)\b/.test(hay)) return false;
        if (classFilter === '10' && !/\b(10|10th|x|udaan|abhay)\b/.test(hay)) return false;
        if (classFilter === '11' && !/\b(11|11th|xi|aarambh)\b/.test(hay)) return false;
        if (classFilter === '12' && !/\b(12|12th|xii|nirbhay)\b/.test(hay)) return false;
      }
      return true;
    });
  }, [
    batchTab,
    batches,
    enrolledIds,
    enrolledBatchLookup,
    debouncedSearch,
    sessionFilter,
    classFilter,
    trendingOnly,
  ]);

  // Load paginated content for a folder inside selected batch
  const loadFolderContent = useCallback(
    async (
      courseId: string,
      tabId: string | number,
      folderId: string,
      pageNum: number,
      append: boolean
    ) => {
      if (append) {
        setContentLoadingMore(true);
      } else {
        setContentLoading(true);
        setContentError('');
        setContentItems([]);
        setContentTotal(null);
        setContentHasMore(false);
      }

      try {
        const qs = new URLSearchParams({
          course_id: courseId,
          tab_id: String(tabId),
          folder_id: folderId,
          page: String(pageNum),
          limit: String(CONTENT_PAGE_LIMIT),
        });
        const res = await fetch(`/api/nt/content?${qs.toString()}`);
        const json = await res.json();
        if (!res.ok || !json?.success) {
          if (!append) {
            setContentError(json?.message || 'No content available in this folder yet.');
          } else {
            showToast('All available items loaded.');
          }
          setContentHasMore(false);
          return;
        }

        const list = Array.isArray(json.data) ? (json.data as NtContentItem[]) : [];
        if (list.length === 0) {
          setContentHasMore(false);
          if (append) showToast('All content has been loaded.');
          return;
        }

        setContentItems((prev) => (append ? [...prev, ...list] : list));
        setContentPage(pageNum);
        const totalFromApi =
          json.total ?? json.total_count ?? json.pagination?.total ?? null;
        if (totalFromApi !== null && totalFromApi !== undefined) {
          const totalNum = Number(totalFromApi);
          setContentTotal(totalNum);
          setContentHasMore((append ? contentItems.length + list.length : list.length) < totalNum);
        } else {
          setContentHasMore(list.length >= CONTENT_PAGE_LIMIT);
        }

        // Immediately surface any live or upcoming videos found inside ANY batch folder into Live Section
        const nowSec = Math.floor(Date.now() / 1000);
        const currentFolderName =
          folderStack.find((f) => f.id === folderId)?.title ||
          folderStack[folderStack.length - 1]?.title ||
          '';
        const resolvedSubjectName =
          currentFolderName && currentFolderName !== 'Content' ? currentFolderName : 'Live Class';

        const foundLive: NtLiveItem[] = [];
        const foundUpcoming: NtLiveItem[] = [];
        for (const it of list) {
          if (it.type === 'folder' || it.type === 'test') continue;
          const d = it.data;
          if (!d || Number(d.file_type) === 5) continue;
          const isVideo = Number(d.file_type) === 2 || Number(d.content_type) === 2;
          if (!isVideo) continue;

          const eid = String(it.entity_id ?? d.id ?? '').trim();
          if (!eid) continue;

          const statusStr = String(d.status || '').trim().toLowerCase();
          const hasLiveStatus = d.live_status !== undefined && d.live_status !== null;
          const rawLiveStatus = hasLiveStatus ? Number(d.live_status) : -1;
          const dur = Number(d.duration || 0) || 0;
          const videoType = Number(d.video_type || 0) || 0;
          const createdAtSec = Number(d.created_at || it.created_at || 0) || 0;
          const liveFromHint = String(d.live_from || d.start_time || '').trim();

          if (rawLiveStatus === 2 || dur > 0 || videoType === 4) continue;

          const isLiveNow =
            Number(d.is_live || 0) === 1 || rawLiveStatus === 1 || statusStr === 'live';
          const isUpcomingSoon =
            Number(d.is_upcoming || 0) === 1 ||
            rawLiveStatus === 0 ||
            statusStr === 'upcoming' ||
            Boolean(liveFromHint) ||
            (videoType === 3 && dur === 0) ||
            (dur === 0 && videoType !== 1 && createdAtSec >= nowSec - 36 * 3600);

          if (!isLiveNow && !isUpcomingSoon) continue;

          const entry: NtLiveItem = {
            id: eid,
            entity_id: eid,
            title: String(it.title || d.title || 'Live Class').trim(),
            thumbnail: String(d.thumbnail || ''),
            file_url: d.file_url ? String(d.file_url) : undefined,
            subjectName: resolvedSubjectName,
            live_from: liveFromHint || (createdAtSec > 0 ? String(createdAtSec) : ''),
            live_to: d.live_to ? String(d.live_to) : undefined,
            start_time: liveFromHint || (createdAtSec > 0 ? String(createdAtSec) : ''),
            status: isLiveNow ? 'LIVE' : 'UPCOMING',
            live_status: isLiveNow ? 1 : 0,
          };

          if (isLiveNow) {
            foundLive.push(entry);
          } else {
            foundUpcoming.push(entry);
          }
        }

        if (foundLive.length > 0 || foundUpcoming.length > 0) {
          if (foundLive.length > 0) {
            setFolderDetectedLive((prev) => {
              const map = new Map<string, NtLiveItem>();
              for (const x of prev) map.set(String(x.entity_id ?? x.id ?? ''), x);
              for (const x of foundLive) map.set(String(x.entity_id ?? x.id ?? ''), x);
              return Array.from(map.values());
            });
          }
          if (foundUpcoming.length > 0) {
            setFolderDetectedUpcoming((prev) => {
              const map = new Map<string, NtLiveItem>();
              for (const x of prev) map.set(String(x.entity_id ?? x.id ?? ''), x);
              for (const x of foundUpcoming) map.set(String(x.entity_id ?? x.id ?? ''), x);
              return Array.from(map.values());
            });
          }
          void (async () => {
            try {
              const r = await fetch(`/api/nt/live?course_id=${encodeURIComponent(courseId)}`, {
                cache: 'no-store',
              });
              const j = await r.json();
              if (r.ok && j?.success) {
                setLiveClasses(Array.isArray(j?.data?.live_classes) ? j.data.live_classes : []);
                setUpcomingClasses(
                  Array.isArray(j?.data?.upcoming_classes) ? j.data.upcoming_classes : []
                );
              }
            } catch {
              // ignore transient sync errors
            }
          })();
        }
      } catch {
        if (!append) {
          setContentError('Network error while loading folder content.');
        } else {
          showToast('Error loading next page.');
        }
      } finally {
        setContentLoading(false);
        setContentLoadingMore(false);
      }
    },
    [contentItems.length, folderStack, showToast]
  );

  const fetchLiveClasses = useCallback(async (courseId: string, showSpinner = false) => {
    if (!courseId) return;
    if (showSpinner) setLiveLoading(true);
    try {
      const res = await fetch(`/api/nt/live?course_id=${encodeURIComponent(courseId)}`, {
        cache: 'no-store',
      });
      const json = await res.json();
      if (res.ok && json?.success) {
        setLiveClasses(Array.isArray(json?.data?.live_classes) ? json.data.live_classes : []);
        setUpcomingClasses(
          Array.isArray(json?.data?.upcoming_classes) ? json.data.upcoming_classes : []
        );
      } else if (showSpinner) {
        setLiveClasses([]);
        setUpcomingClasses([]);
      }
    } catch {
      if (showSpinner) {
        setLiveClasses([]);
        setUpcomingClasses([]);
      }
    } finally {
      if (showSpinner) setLiveLoading(false);
    }
  }, []);

  // Open a batch -> fetch overview & auto-select first Content tab
  const proceedOpenBatch = useCallback(
    async (batch: NtBatch) => {
      setSelectedBatch(batch);
      setCourseTitle(batch.title);
      setCourseBanner(batch.thumbnail);
      setCourseTabs([]);
      setFolderStack([]);
      setContentItems([]);
      setLiveClasses([]);
      setUpcomingClasses([]);
      setFolderDetectedLive([]);
      setFolderDetectedUpcoming([]);
      setLiveTabSelected(false);
      setItemTypeFilter('all');
      setOverviewError('');
      setOverviewLoading(true);
      window.scrollTo({ top: 0, behavior: 'smooth' });

      void fetchLiveClasses(batch.id, false);

      try {
        const res = await fetch(`/api/nt/overview?course_id=${encodeURIComponent(batch.id)}`);
        const json = await res.json();
        if (!res.ok || !json?.success || !Array.isArray(json.data)) {
          setOverviewError(json?.error || 'Could not load course details.');
          return;
        }
        const tabs = json.data as NtOverviewTab[];
        setCourseTabs(tabs);

        const ovTab = tabs.find((t) => t.type === 'overview');
        const detailItem = ovTab?.data?.find((b) => b.layout_type === 'details')?.layout_data?.[0];
        if (detailItem?.title) setCourseTitle(String(detailItem.title).trim());
        if (detailItem?.thumbnail) setCourseBanner(normalizeExternalUrl(String(detailItem.thumbnail)));

        const firstContentIdx = tabs.findIndex((t) => t.type === 'content');
        const initialIdx = firstContentIdx >= 0 ? firstContentIdx : 0;
        setActiveCourseTabIdx(initialIdx);
        const targetTab = tabs[initialIdx];
        if (targetTab && targetTab.type === 'content' && targetTab.tab_id !== undefined) {
          setFolderStack([{ id: '0', title: targetTab.title || 'Content' }]);
          void loadFolderContent(batch.id, targetTab.tab_id, '0', 1, false);
        }
      } catch {
        setOverviewError('Network error loading Next Topper batch overview.');
      } finally {
        setOverviewLoading(false);
      }
    },
    [fetchLiveClasses, loadFolderContent]
  );

  const continueOpenBatchWithName = useCallback(
    async (batch: NtBatch, resolvedStudentName: string) => {
      const now = Date.now();
      if (
        resolvedStudentName &&
        (!lastRecordedBatchRef.current ||
          lastRecordedBatchRef.current.id !== batch.id ||
          now - lastRecordedBatchRef.current.at > 2500)
      ) {
        lastRecordedBatchRef.current = { id: batch.id, at: now };
        void recordNextTopperEntry(resolvedStudentName, 'internal', {
          appName: 'Next Topper',
          eventType: 'batch_click',
          batchId: batch.id,
          batchTitle: batch.title,
        });
      }

      const batchKey = `nt_${batch.id}`;
      const ok = await checkScopeAccess({ batchId: batchKey });
      if (!ok) {
        setVerifyError('');
        setPendingTarget({ kind: 'batch', batch, batchKey, label: batch.title });
        setVerifyModalOpen(true);
        return;
      }
      await proceedOpenBatch(batch);
    },
    [checkScopeAccess, proceedOpenBatch]
  );

  const handleOpenBatch = useCallback(
    async (batch: NtBatch) => {
      if (adminView) {
        await proceedOpenBatch(batch);
        return;
      }
      const resolvedStudentName = (
        enteredStudentName ||
        localStudentName ||
        (() => {
          try {
            return sessionStorage.getItem('shadow_study_nt_student_name') || '';
          } catch {
            return '';
          }
        })()
      ).trim();

      if (!resolvedStudentName) {
        setPendingBatchForName(batch);
        return;
      }

      await continueOpenBatchWithName(batch, resolvedStudentName);
    },
    [adminView, enteredStudentName, localStudentName, continueOpenBatchWithName, proceedOpenBatch]
  );

  const handleSelectCourseTab = (idx: number) => {
    if (!selectedBatch) return;
    setLiveTabSelected(false);
    setActiveCourseTabIdx(idx);
    setItemTypeFilter('all');
    const tab = courseTabs[idx];
    if (tab && tab.type === 'content' && tab.tab_id !== undefined) {
      setFolderStack([{ id: '0', title: tab.title || 'Content' }]);
      void loadFolderContent(selectedBatch.id, tab.tab_id, '0', 1, false);
    } else {
      setFolderStack([]);
    }
  };

  const handleOpenLiveTab = async () => {
    if (!selectedBatch) return;
    setLiveTabSelected(true);
    await fetchLiveClasses(selectedBatch.id, true);
  };

  const proceedOpenFolder = useCallback(
    (folderId: string, title: string) => {
      if (!selectedBatch) return;
      const activeTab = courseTabs[activeCourseTabIdx];
      if (!activeTab || activeTab.tab_id === undefined) return;
      setItemTypeFilter('all');
      setFolderStack((prev) => [...prev, { id: folderId, title }]);
      void loadFolderContent(selectedBatch.id, activeTab.tab_id, folderId, 1, false);
    },
    [selectedBatch, courseTabs, activeCourseTabIdx, loadFolderContent]
  );

  const handleOpenFolder = async (folderId: string, title: string) => {
    if (!selectedBatch) return;
    const batchKey = `nt_${selectedBatch.id}`;
    const ok = await checkScopeAccess({ batchId: batchKey, subjectId: folderId });
    if (!ok) {
      setVerifyError('');
      setPendingTarget({ kind: 'folder', batchKey, folderId, label: title });
      setVerifyModalOpen(true);
      return;
    }
    proceedOpenFolder(folderId, title);
  };

  const handleFolderBack = () => {
    if (!selectedBatch || folderStack.length <= 1) return;
    const activeTab = courseTabs[activeCourseTabIdx];
    if (!activeTab || activeTab.tab_id === undefined) return;
    const nextStack = folderStack.slice(0, -1);
    const parent = nextStack[nextStack.length - 1];
    setItemTypeFilter('all');
    setFolderStack(nextStack);
    void loadFolderContent(selectedBatch.id, activeTab.tab_id, parent.id, 1, false);
  };

  const proceedOpenMediaItem = useCallback(
    async (
      item: NtContentItem,
      batchIdRaw: string,
      subjectId: string,
      entityId: string,
      isLiveStream = false,
      mode: 'view' | 'download' = 'view'
    ) => {
      const batchKey = `nt_${batchIdRaw}`;
      setMediaError('');
      if (mode === 'download') {
        setDownloadingMediaId(entityId);
      } else {
        setResolvingMediaId(entityId);
      }

      try {
        const qs = new URLSearchParams({
          course_id: batchIdRaw,
          content_id: entityId,
          ...(subjectId ? { subject_id: subjectId } : {}),
        });
        const res = await fetch(`/api/nt/media?${qs.toString()}`, {
          credentials: 'include',
          headers: adminView
            ? {
                'x-admin-view': '1',
                ...(adminPin ? { 'x-admin-pin': adminPin } : {}),
              }
            : undefined,
        });
        const json = await res.json();
        if (res.status === 403 && json?.verificationRequired) {
          setVerifyError('');
          setPendingTarget({
            kind: 'media',
            item,
            batchKey,
            subjectId,
            contentId: entityId,
            label: String(item.title || item.data?.title || 'Content'),
            mode,
          });
          setVerifyModalOpen(true);
          return;
        }
        const d = json?.data;
        let rawFileUrl = resolveNtMediaUrl(
          String(d?.file_url || item.data?.file_url || d?.dynamic_link || item.data?.dynamic_link || '')
        );
        if (!rawFileUrl) {
          const dlRaw = d?.download_urls ?? item.data?.download_urls;
          try {
            const parsedList =
              typeof dlRaw === 'string'
                ? JSON.parse(dlRaw)
                : Array.isArray(dlRaw)
                  ? dlRaw
                  : [];
            if (Array.isArray(parsedList)) {
              for (let idx = parsedList.length - 1; idx >= 0; idx--) {
                const candidate = resolveNtMediaUrl(String(parsedList[idx]?.url || ''));
                if (candidate) {
                  rawFileUrl = candidate;
                  break;
                }
              }
            }
          } catch {
            // ignore malformed download_urls
          }
        }
        if (!res.ok || !json?.success || !rawFileUrl) {
          showToast(
            isLiveStream
              ? 'Live Not Started'
              : json?.message || json?.error || 'Content stream is not available yet for this item.'
          );
          return;
        }

        const resolvedTitle = String(d?.title || item.title || 'Content').trim();
        const fileType = Number(d?.file_type ?? item.data?.file_type ?? 0);
        const isPdf = isPdfMediaUrl(rawFileUrl, fileType);
        const proxyStreamUrl =
          typeof d?.proxyStreamUrl === 'string' && d.proxyStreamUrl.startsWith('/api/nt/stream/')
            ? d.proxyStreamUrl
            : '';

        if (mode === 'download') {
          if (fileType === 2 || item.data?.content_type === 2) {
            showToast('Video downloads are disabled.');
            return;
          }
          showToast(`Downloading "${resolvedTitle}"...`);
          await downloadResourceFile(rawFileUrl, resolvedTitle);
          return;
        }

        const details: NtMediaDetails = {
          title: resolvedTitle,
          thumbnail: normalizeExternalUrl(String(d?.thumbnail || item.data?.thumbnail || '')),
          fileUrl: rawFileUrl,
          proxyStreamUrl,
          fileType,
          durationSec: Number(d?.duration ?? item.data?.duration ?? 0) || 0,
          lastWatchedSeconds: Number(d?.last_watched_seconds ?? 0) || 0,
          isPdf,
          isLive: isLiveStream,
          batchKey,
          subjectId,
          contentId: entityId,
          rawItem: item,
        };

        if (isPdf) {
          setActivePdf(details);
        } else {
          setIsPlayerLocked(false);
          setVideoFitMode('contain');
          setSettingsMenuOpen(false);
          setForceProxyStream(false);
          setPlayerReloadNonce(0);
          setActiveVideo(details);
        }
      } catch (err) {
        showToast(
          err instanceof Error ? err.message : 'Failed to resolve media from Next Topper.'
        );
      } finally {
        if (mode === 'download') {
          setDownloadingMediaId(null);
        } else {
          setResolvingMediaId(null);
        }
      }
    },
    [adminView, adminPin, showToast]
  );

  // Resolve content & enforce batch/subject/video/notes/DPP verification
  const handleOpenMediaItem = async (item: NtContentItem, isLiveStream = false) => {
    if (!selectedBatch) return;
    const entityId = String(item.entity_id ?? item.data?.id ?? '').trim();
    if (!entityId) return;
    const batchKey = `nt_${selectedBatch.id}`;
    const currentFolderId = folderStack[folderStack.length - 1]?.id;
    const subjectId = currentFolderId && currentFolderId !== '0' ? currentFolderId : '';
    const title = String(item.title || item.data?.title || 'Content').trim();

    const isLikelyVideo =
      isLiveStream || item.data?.file_type === 2 || item.data?.content_type === 2;
    if (isLikelyVideo) {
      const quickProtection = resolveScopeProtection({
        batchId: batchKey,
        subjectId: subjectId || undefined,
        contentId: entityId,
        settings: verificationSettings,
        batchRules: verificationBatchRules,
        scopeRules: verificationScopeRules,
      });
      if (adminView || !quickProtection.required || hasValidGrantForScope(quickProtection.matchingScopeKeys)) {
        void enterFullscreenAndLandscape(document.documentElement);
      }
    }

    const ok = await checkScopeAccess({
      batchId: batchKey,
      subjectId: subjectId || undefined,
      contentId: entityId,
    });
    if (!ok) {
      void exitFullscreenAndLandscape();
      setVerifyError('');
      setPendingTarget({
        kind: 'media',
        item,
        batchKey,
        subjectId,
        contentId: entityId,
        label: title,
        mode: 'view',
      });
      setVerifyModalOpen(true);
      return;
    }

    await proceedOpenMediaItem(item, selectedBatch.id, subjectId, entityId, isLiveStream, 'view');
  };

  // Download Notes / DPP / NYQ PDF directly (enforcing verification if locked)
  const handleDownloadMediaItem = async (item: NtContentItem) => {
    if (!selectedBatch) return;
    const entityId = String(item.entity_id ?? item.data?.id ?? '').trim();
    if (!entityId) return;
    const batchKey = `nt_${selectedBatch.id}`;
    const currentFolderId = folderStack[folderStack.length - 1]?.id;
    const subjectId = currentFolderId && currentFolderId !== '0' ? currentFolderId : '';
    const title = String(item.title || item.data?.title || 'Document').trim();

    const ok = await checkScopeAccess({
      batchId: batchKey,
      subjectId: subjectId || undefined,
      contentId: entityId,
    });
    if (!ok) {
      setVerifyError('');
      setPendingTarget({
        kind: 'media',
        item,
        batchKey,
        subjectId,
        contentId: entityId,
        label: title,
        mode: 'download',
      });
      setVerifyModalOpen(true);
      return;
    }

    await proceedOpenMediaItem(item, selectedBatch.id, subjectId, entityId, false, 'download');
  };

  const handleDownloadActivePdf = async () => {
    if (!activePdf?.fileUrl) return;
    setDownloadingMediaId('modal-pdf');
    try {
      showToast(`Downloading "${activePdf.title}"...`);
      await downloadResourceFile(activePdf.fileUrl, activePdf.title);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Download failed.');
    } finally {
      setDownloadingMediaId(null);
    }
  };

  const handleDownloadActiveVideo = async () => {
    if (!activeVideo?.fileUrl) {
      showToast('Video link is not available for download yet.');
      return;
    }
    setDownloadingMediaId('modal-video');
    setVideoDownloadProgress(0);
    let completed = false;
    try {
      await downloadVideoFile(activeVideo.fileUrl, activeVideo.title, undefined, (pct) => {
        setVideoDownloadProgress(pct);
      });
      completed = true;
      setVideoDownloadProgress(100);
      showToast(`"${activeVideo.title}" downloaded!`);
      window.setTimeout(() => {
        setDownloadingMediaId(null);
        setVideoDownloadProgress(null);
      }, 900);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Video download failed.');
    } finally {
      if (!completed) {
        setDownloadingMediaId(null);
        setVideoDownloadProgress(null);
      }
    }
  };

  // Online Test workflow handlers
  const proceedOpenTest = useCallback(async (testId: string, title: string, subjectId = '') => {
    setActiveTestId(testId);
    setActiveTestSubjectId(subjectId);
    setActiveTestTitle(title);
    setTestModalMode('instructions');
    setTestInstructionsHtml('Loading test instructions...');
    setTestDurationSec(0);
    setTestBusy(true);
    try {
      const res = await fetch(
        `/api/nt/test?op=test_instructions&test_id=${encodeURIComponent(testId)}`
      );
      const json = await res.json();
      if (json?.success && json.data) {
        setTestDurationSec(Number(json.data.total_time || 0));
        setTestInstructionsHtml(
          sanitizeRichHtml(String(json.data.test_instructions || '<p>Ready to start.</p>'))
        );
      } else {
        setTestInstructionsHtml('<p>Ready to begin practice test.</p>');
      }
    } catch {
      setTestInstructionsHtml('<p>Could not load instructions.</p>');
    } finally {
      setTestBusy(false);
    }
  }, []);

  const handleOpenTest = async (testId: string, title: string) => {
    if (selectedBatch) {
      const batchKey = `nt_${selectedBatch.id}`;
      const currentFolderId = folderStack[folderStack.length - 1]?.id;
      const subjectId = currentFolderId && currentFolderId !== '0' ? currentFolderId : '';
      const ok = await checkScopeAccess({
        batchId: batchKey,
        subjectId: subjectId || undefined,
        contentId: testId,
      });
      if (!ok) {
        setVerifyError('');
        setPendingTarget({ kind: 'test', batchKey, subjectId, testId, label: title });
        setVerifyModalOpen(true);
        return;
      }
      await proceedOpenTest(testId, title, subjectId);
      return;
    }
    await proceedOpenTest(testId, title);
  };

  const handleSubmitVerification = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingTarget) return;
    if (isBlockedCr7Password(verifyPassword)) {
      setVerifyError('This password is disabled and cannot be used.');
      return;
    }
    const nameCheck = validateStudentEntryName(verifyName);
    if (!nameCheck.valid) {
      setVerifyError(nameCheck.error || 'Please enter your real name (max 3 words).');
      return;
    }
    const trimmedName = nameCheck.cleaned;
    if (!verifyPassword) {
      setVerifyError('Please enter your verification Password.');
      return;
    }

    const batchKey = pendingTarget.batchKey;
    const subjectId =
      pendingTarget.kind === 'folder'
        ? pendingTarget.folderId
        : pendingTarget.kind === 'media' || pendingTarget.kind === 'test'
          ? pendingTarget.subjectId
          : '';
    const contentId =
      pendingTarget.kind === 'media'
        ? pendingTarget.contentId
        : pendingTarget.kind === 'test'
          ? pendingTarget.testId
          : '';
    const scopeType: VerificationScopeType = contentId
      ? 'content'
      : subjectId
        ? 'subject'
        : 'batch';

    setVerifySubmitting(true);
    setVerifyError('');
    try {
      const res = await fetch('/api/verification/verify', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          studentName: trimmedName,
          password: verifyPassword,
          batchId: batchKey,
          subjectId: subjectId || undefined,
          contentId: contentId || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success || !data.grant) {
        void recordVerificationAttempt({
          credId: 'unmatched',
          enteredName: trimmedName,
          batchId: batchKey,
          scopeType,
          subjectId: subjectId || undefined,
          contentId: contentId || undefined,
          targetLabel: pendingTarget.label,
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
        targetLabel: pendingTarget.label,
      });

      const target = pendingTarget;
      setVerifyPassword('');
      setVerifyModalOpen(false);
      setPendingTarget(null);

      if (target.kind === 'batch') {
        await proceedOpenBatch(target.batch);
      } else if (target.kind === 'folder') {
        proceedOpenFolder(target.folderId, target.label);
      } else if (target.kind === 'media') {
        const rawCourseId = target.batchKey.replace(/^nt_/, '');
        await proceedOpenMediaItem(
          target.item,
          rawCourseId,
          target.subjectId,
          target.contentId,
          false,
          target.mode || 'view'
        );
      } else if (target.kind === 'test') {
        await proceedOpenTest(target.testId, target.label, target.subjectId);
      }
    } catch {
      setVerifyError('Network error while verifying credentials. Please try again.');
    } finally {
      setVerifySubmitting(false);
    }
  };

  // Automatic lock & kickback watcher when admin pauses a password or verification timer expires
  useEffect(() => {
    if (adminView) return;
    const activeMedia = activeVideo || activePdf;
    if (activeMedia?.batchKey && !verifyModalOpen) {
      const protection = resolveScopeProtection({
        batchId: activeMedia.batchKey,
        subjectId: activeMedia.subjectId,
        contentId: activeMedia.contentId,
        settings: verificationSettings,
        batchRules: verificationBatchRules,
        scopeRules: verificationScopeRules,
      });
      if (protection.required && !hasValidGrantForScope(protection.matchingScopeKeys)) {
        if (videoElRef.current && !videoElRef.current.paused) {
          videoElRef.current.pause();
        }
        void exitFullscreenAndLandscape();
        const savedItem = activeMedia.rawItem || {
          type: 'file',
          entity_id: activeMedia.contentId,
          title: activeMedia.title,
          data: { file_type: activeMedia.fileType, thumbnail: activeMedia.thumbnail },
        };
        setPendingTarget({
          kind: 'media',
          item: savedItem,
          batchKey: activeMedia.batchKey,
          subjectId: activeMedia.subjectId || '',
          contentId: activeMedia.contentId || '',
          label: activeMedia.title,
        });
        setActiveVideo(null);
        setActivePdf(null);
        // If batch itself is also locked, kick back out of the batch too
        if (selectedBatch) {
          const batchProt = resolveScopeProtection({
            batchId: `nt_${selectedBatch.id}`,
            settings: verificationSettings,
            batchRules: verificationBatchRules,
            scopeRules: verificationScopeRules,
          });
          if (batchProt.required && !hasValidGrantForScope(batchProt.matchingScopeKeys)) {
            setSelectedBatch(null);
            setFolderStack([]);
            setContentItems([]);
            setLiveTabSelected(false);
            setPendingTarget({
              kind: 'batch',
              batch: selectedBatch,
              batchKey: `nt_${selectedBatch.id}`,
              label: selectedBatch.title,
            });
          }
        }
        setVerifyError('Access paused by Admin or verification timer expired. Please re-enter Password.');
        setVerifyModalOpen(true);
      }
    } else if (testModalMode !== 'closed' && selectedBatch && !verifyModalOpen) {
      const batchKey = `nt_${selectedBatch.id}`;
      const protection = resolveScopeProtection({
        batchId: batchKey,
        subjectId: activeTestSubjectId || undefined,
        contentId: activeTestId || undefined,
        settings: verificationSettings,
        batchRules: verificationBatchRules,
        scopeRules: verificationScopeRules,
      });
      if (protection.required && !hasValidGrantForScope(protection.matchingScopeKeys)) {
        setPendingTarget({
          kind: 'test',
          batchKey,
          subjectId: activeTestSubjectId,
          testId: activeTestId,
          label: activeTestTitle,
        });
        setTestModalMode('closed');
        setVerifyError('Access paused by Admin or verification timer expired. Please re-enter Password.');
        setVerifyModalOpen(true);
      }
    } else if (selectedBatch && !verifyModalOpen) {
      const batchKey = `nt_${selectedBatch.id}`;
      const batchProtection = resolveScopeProtection({
        batchId: batchKey,
        settings: verificationSettings,
        batchRules: verificationBatchRules,
        scopeRules: verificationScopeRules,
      });
      if (batchProtection.required && !hasValidGrantForScope(batchProtection.matchingScopeKeys)) {
        const kickedBatch = selectedBatch;
        setSelectedBatch(null);
        setFolderStack([]);
        setContentItems([]);
        setLiveTabSelected(false);
        setPendingTarget({
          kind: 'batch',
          batch: kickedBatch,
          batchKey,
          label: kickedBatch.title,
        });
        setVerifyError('Access paused by Admin or verification timer expired. Please re-enter Password.');
        setVerifyModalOpen(true);
        showToast('Access paused by Admin.');
      }
    }
  }, [
    clockMs,
    activeVideo,
    activePdf,
    testModalMode,
    activeTestId,
    activeTestSubjectId,
    activeTestTitle,
    selectedBatch,
    verifyModalOpen,
    verificationSettings,
    verificationBatchRules,
    verificationScopeRules,
    hasValidGrantForScope,
    showToast,
  ]);

  const handleStartTest = async () => {
    setTestBusy(true);
    try {
      const res = await fetch(
        `/api/nt/test?op=test_data&test_id=${encodeURIComponent(activeTestId)}`
      );
      const json = await res.json();
      if (json?.success && json.data && Array.isArray(json.data.sections)) {
        setTestSections(json.data.sections as TestSection[]);
        setTestResponses({});
        setTestModalMode('active');
      } else {
        showToast('Could not load test questions.');
      }
    } catch {
      showToast('Network error loading test questions.');
    } finally {
      setTestBusy(false);
    }
  };

  const handleSubmitTest = async () => {
    if (!selectedBatch) return;
    setTestBusy(true);
    const answers: Array<{
      question_id: string;
      selected_answers: string[];
      time_spent: string;
      status: string;
    }> = [];

    for (const sec of testSections) {
      const subs = sec.sub_sections?.length ? sec.sub_sections : [{ section_name: sec.section_name, questions: sec.questions }];
      for (const sub of subs) {
        for (const q of sub.questions || []) {
          const sel = testResponses[q.question_group_id] || [];
          answers.push({
            question_id: q.question_group_id,
            selected_answers: sel,
            time_spent: '0',
            status: sel.length > 0 ? '2' : '1',
          });
        }
      }
    }

    try {
      await fetch('/api/nt/test-submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          test_id: activeTestId,
          course_id: selectedBatch.id,
          attempt_mode: 'practice',
          answers,
        }),
      });
      const resRes = await fetch(
        `/api/nt/test?op=test_result&test_id=${encodeURIComponent(activeTestId)}`
      );
      const resJson = await resRes.json();
      setTestResultData(resJson?.data || null);
      setTestModalMode('result');
    } catch {
      showToast('Failed to submit test.');
    } finally {
      setTestBusy(false);
    }
  };

  const handleOpenSolutions = async () => {
    setTestBusy(true);
    try {
      const res = await fetch(
        `/api/nt/test?op=test_solution&test_id=${encodeURIComponent(activeTestId)}`
      );
      const json = await res.json();
      setTestSolutionSections(Array.isArray(json?.data?.sections) ? json.data.sections : []);
      setTestModalMode('solution');
    } catch {
      showToast('Could not load test solutions.');
    } finally {
      setTestBusy(false);
    }
  };

  // Player controls & Shaka setup for HLS/MP4
  const resetControlsAutoHide = useCallback(() => {
    setControlsVisible(true);
    if (hideControlsTimerRef.current) window.clearTimeout(hideControlsTimerRef.current);
    hideControlsTimerRef.current = window.setTimeout(() => {
      if (videoElRef.current && !videoElRef.current.paused) {
        setControlsVisible(false);
        setQualityMenuOpen(false);
        setSpeedMenuOpen(false);
      }
    }, 3000);
  }, []);

  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  const activeYoutubeId = activeVideo ? extractYouTubeId(activeVideo.fileUrl) : '';
  const activeVideoCommentKey = useMemo(() => {
    if (!activeVideo) return '';
    const batchPart = activeVideo.batchKey || selectedBatch?.id || 'batch';
    const itemPart =
      activeVideo.contentId ||
      String(activeVideo.rawItem?.entity_id ?? activeVideo.rawItem?.data?.id ?? activeVideo.title);
    return buildVideoCommentKey('nt', batchPart, itemPart);
  }, [activeVideo, selectedBatch?.id]);

  useEffect(() => {
    let cancelled = false;
    const refreshTracks = (player: unknown) => {
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const tracks = ((player as any).getVariantTracks?.() || []) as Array<{
          height?: number;
          bandwidth?: number;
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
          .map((x) => ({
            label: `${x.height}p`,
            height: x.height,
            bandwidth: x.bandwidth,
            track: x.track,
          }));
        if (!cancelled) setQualityOptions(sorted);
      } catch {
        // ignore
      }
    };

    let loadWatchdogTimer: number | null = null;
    const clearWatchdog = () => {
      if (loadWatchdogTimer) {
        window.clearTimeout(loadWatchdogTimer);
        loadWatchdogTimer = null;
      }
    };

    const init = async () => {
      if (!activeVideo || activeYoutubeId || !videoElRef.current) return;
      setPlayerLoading(true);
      setPlayerError('');
      setQualityOptions([]);
      setSelectedQualityLabel('Auto');
      setQualityMenuOpen(false);
      setSpeedMenuOpen(false);
      setResumedBanner('');
      setCurrentTime(0);
      setDuration(0);
      setBufferedPct(0);
      restoredForUrlRef.current = '';

      if (hlsInstanceRef.current) {
        try {
          hlsInstanceRef.current.destroy();
        } catch {
          // ignore
        }
        hlsInstanceRef.current = null;
      }
      if (shakaInstanceRef.current) {
        try {
          await shakaInstanceRef.current.destroy();
        } catch {
          // ignore
        }
        shakaInstanceRef.current = null;
      }

      let streamSrc = activeVideo.fileUrl;
      if (forceProxyStream) {
        if (activeVideo.proxyStreamUrl) {
          streamSrc = activeVideo.proxyStreamUrl;
        } else if (/^https?:\/\//i.test(activeVideo.fileUrl)) {
          try {
            const pRes = await fetch('/api/nt/stream-session', {
              method: 'POST',
              credentials: 'include',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ url: activeVideo.fileUrl }),
            });
            const pJson = await pRes.json();
            if (pRes.ok && pJson?.success && typeof pJson.proxyUrl === 'string') {
              streamSrc = pJson.proxyUrl;
            }
          } catch {
            // keep original streamSrc
          }
        }
      }

      if (cancelled || !videoElRef.current) return;

      const triggerProxyOrError = (errMsg: string) => {
        clearWatchdog();
        if (cancelled) return;
        if (!forceProxyStream && /^https?:\/\//i.test(activeVideo.fileUrl)) {
          setForceProxyStream(true);
          return;
        }
        setPlayerError(errMsg);
        setPlayerLoading(false);
      };

      loadWatchdogTimer = window.setTimeout(() => {
        if (cancelled) return;
        triggerProxyOrError('Stream took too long to load. Tap Retry Stream.');
      }, 12000);

      const isDash = /\.mpd(\?|$)/i.test(streamSrc);
      const isHls = !isDash && /\.m3u8/i.test(streamSrc);

      if (isHls && Hls.isSupported() && videoElRef.current) {
        try {
          const hls = new Hls({
            enableWorker: true,
            lowLatencyMode: false,
            backBufferLength: 30,
            maxBufferLength: 30,
            maxMaxBufferLength: 60,
            maxBufferHole: 1,
            highBufferWatchdogPeriod: 2,
            nudgeOffset: 0.2,
            nudgeMaxRetry: 5,
            startFragPrefetch: true,
            xhrSetup: (xhr, url) => {
              const isSameOrigin =
                url.startsWith('/') ||
                (typeof window !== 'undefined' && url.startsWith(window.location.origin));
              xhr.withCredentials = isSameOrigin;
            },
          });
          hlsInstanceRef.current = hls;
          let netRetries = 0;
          let mediaRetries = 0;

          hls.on(Hls.Events.MANIFEST_PARSED, () => {
            if (cancelled) return;
            clearWatchdog();
            const byHeight = new Map<number, { height: number; bandwidth: number; track: unknown }>();
            (hls.levels || []).forEach((lvl, idx) => {
              const h = Number(lvl.height || 0);
              const bw = Number(lvl.bitrate || 0);
              if (h <= 0) return;
              const prev = byHeight.get(h);
              if (!prev || bw > prev.bandwidth) {
                byHeight.set(h, { height: h, bandwidth: bw, track: { hlsLevelIndex: idx } });
              }
            });
            setQualityOptions(
              Array.from(byHeight.values())
                .sort((a, b) => b.height - a.height)
                .map((x) => ({
                  label: `${x.height}p`,
                  height: x.height,
                  bandwidth: x.bandwidth,
                  track: x.track,
                }))
            );
            setPlayerLoading(false);
            void videoElRef.current?.play().catch(() => {});
          });

          hls.on(Hls.Events.ERROR, (_ev, data) => {
            if (cancelled) return;
            if (
              data?.details === Hls.ErrorDetails.BUFFER_STALLED_ERROR ||
              data?.details === Hls.ErrorDetails.BUFFER_SEEK_OVER_HOLE
            ) {
              const el = videoElRef.current;
              if (el && !el.paused) {
                el.currentTime = el.currentTime + 0.15;
              }
              return;
            }
            if (!data?.fatal) return;
            if (data.type === Hls.ErrorTypes.NETWORK_ERROR && netRetries < 1) {
              netRetries += 1;
              hls.startLoad();
              return;
            }
            if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRetries < 1) {
              mediaRetries += 1;
              hls.recoverMediaError();
              return;
            }
            try {
              hls.destroy();
            } catch {
              // ignore
            }
            if (hlsInstanceRef.current === hls) hlsInstanceRef.current = null;
            if (!forceProxyStream && /^https?:\/\//i.test(activeVideo.fileUrl)) {
              clearWatchdog();
              setForceProxyStream(true);
              return;
            }
            if (videoElRef.current?.canPlayType('application/vnd.apple.mpegurl')) {
              videoElRef.current.src = streamSrc;
              clearWatchdog();
              setPlayerLoading(false);
              void videoElRef.current.play().catch(() => {});
            } else {
              triggerProxyOrError('Stream unavailable or blocked. Tap Retry Stream.');
            }
          });

          hls.loadSource(streamSrc);
          hls.attachMedia(videoElRef.current);
          return;
        } catch {
          if (hlsInstanceRef.current) {
            try {
              hlsInstanceRef.current.destroy();
            } catch {
              // ignore
            }
            hlsInstanceRef.current = null;
          }
        }
      }

      if (isDash || !isHls) {
        try {
          shaka.polyfill?.installAll?.();
          if (shaka.Player?.isBrowserSupported?.() && (isDash || /\.m3u8/i.test(streamSrc))) {
            const player = new shaka.Player();
            await player.attach(videoElRef.current);
            shakaInstanceRef.current = player;
            player.addEventListener('trackschanged', () => refreshTracks(player));
            player.addEventListener('adaptation', () => refreshTracks(player));
            player.addEventListener('error', (event: Event) => {
              const detail = (event as Event & { detail?: { code?: number } }).detail;
              if (!cancelled) {
                triggerProxyOrError(
                  `Playback issue${detail?.code ? ` (${detail.code})` : ''}. Tap Retry Stream.`
                );
              }
            });
            await player.load(streamSrc);
            if (!cancelled) {
              clearWatchdog();
              refreshTracks(player);
              setPlayerLoading(false);
              void videoElRef.current?.play().catch(() => {});
            }
            return;
          }
        } catch {
          if (shakaInstanceRef.current) {
            try {
              await shakaInstanceRef.current.destroy();
            } catch {
              // ignore
            }
            shakaInstanceRef.current = null;
          }
          if (!forceProxyStream && /^https?:\/\//i.test(activeVideo.fileUrl)) {
            clearWatchdog();
            setForceProxyStream(true);
            return;
          }
        }
      }

      if (!cancelled && videoElRef.current) {
        videoElRef.current.src = streamSrc;
        videoElRef.current.load();
        void videoElRef.current.play().catch(() => {});
      }
    };

    void init();
    return () => {
      cancelled = true;
      clearWatchdog();
      if (hlsInstanceRef.current) {
        try {
          hlsInstanceRef.current.destroy();
        } catch {
          // ignore
        }
        hlsInstanceRef.current = null;
      }
      if (shakaInstanceRef.current) {
        void shakaInstanceRef.current.destroy().catch(() => {});
        shakaInstanceRef.current = null;
      }
    };
  }, [activeVideo, activeYoutubeId, forceProxyStream, playerReloadNonce]);

  // Direct mobile fullscreen + landscape when video player mounts
  useEffect(() => {
    if (!activeVideo) return;
    const timer = window.setTimeout(() => {
      void enterFullscreenAndLandscape(playerContainerRef.current, videoElRef.current);
    }, 60);
    return () => window.clearTimeout(timer);
  }, [activeVideo]);

  const handleCloseVideoPlayer = useCallback(() => {
    setActiveVideo(null);
    setIsPlayerLocked(false);
    setVideoFitMode('contain');
    setSettingsMenuOpen(false);
    setCommentsOpen(false);
    setVideoCommentsCount(0);
    setQualityMenuOpen(false);
    setSpeedMenuOpen(false);
    void exitFullscreenAndLandscape();
  }, []);

  const togglePlayPause = useCallback(() => {
    if (isPlayerLocked) return;
    const el = videoElRef.current;
    if (!el) return;
    if (el.paused) void el.play().catch(() => {});
    else el.pause();
    resetControlsAutoHide();
  }, [isPlayerLocked, resetControlsAutoHide]);

  const seekBy = useCallback(
    (deltaSec: number) => {
      if (isPlayerLocked) return;
      const el = videoElRef.current;
      if (!el) return;
      const target = Math.min(Math.max(0, el.currentTime + deltaSec), el.duration || Infinity);
      el.currentTime = target;
      setCurrentTime(target);
      resetControlsAutoHide();
    },
    [isPlayerLocked, resetControlsAutoHide]
  );

  const toggleFullscreen = useCallback(async () => {
    const c = playerContainerRef.current;
    if (!c) return;
    try {
      if (document.fullscreenElement) await exitFullscreenAndLandscape();
      else await enterFullscreenAndLandscape(c, videoElRef.current);
    } catch {
      // ignore
    }
  }, []);

  const togglePip = async () => {
    const el = videoElRef.current as
      | (HTMLVideoElement & { requestPictureInPicture?: () => Promise<unknown> })
      | null;
    if (!el) return;
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else if (typeof el.requestPictureInPicture === 'function') await el.requestPictureInPicture();
    } catch {
      // ignore
    }
  };

  const handleToggleAdminLive = useCallback(
    async (e: React.MouseEvent, item: NtContentItem, currentlyLive: boolean) => {
      e.stopPropagation();
      if (!isAdmin || !selectedBatch) return;
      if (!auth.currentUser) {
        showToast('Sign in to Google Admin inside Admin Panel -> Settings first to sync Live.');
        return;
      }
      const entityId = String(item.entity_id ?? item.data?.id ?? '').trim();
      if (!entityId) return;
      const title = String(item.title || item.data?.title || 'Video Lecture').trim();
      const d = item.data || {};
      const currentFolder = folderStack[folderStack.length - 1];
      const subjectName =
        currentFolder && currentFolder.id !== '0' && currentFolder.title !== 'Content'
          ? currentFolder.title
          : 'Live Class';
      const durationSec = Number(d.duration || 0) || 0;
      const createdAtSec = Number(d.created_at || item.created_at || 0) || 0;
      const thumb = normalizeExternalUrl(String(d.thumbnail || ''));

      setTogglingLiveId(entityId);
      try {
        await setNtLiveVideoSelected({
          courseId: selectedBatch.id,
          entityId,
          title,
          thumbnail: thumb,
          durationSec,
          subjectName,
          createdAtMs: createdAtSec,
          enabled: !currentlyLive,
        });
        showToast(
          !currentlyLive
            ? `"${title}" added to Live section.`
            : `"${title}" removed from Live section.`
        );
      } catch {
        showToast('Could not update Live section in database.');
      } finally {
        setTogglingLiveId(null);
      }
    },
    [isAdmin, selectedBatch, folderStack, showToast]
  );

  const isAbhay2027Batch = useMemo(() => {
    if (!selectedBatch) return false;
    return isAbhay10th2027Batch(courseTitle || selectedBatch.title);
  }, [selectedBatch, courseTitle]);

  const batchAdminLiveVideos = useMemo(() => {
    if (!selectedBatch) return [];
    return ntLiveVideos.filter((v) => v.enabled && v.courseId === selectedBatch.id);
  }, [ntLiveVideos, selectedBatch]);

  const adminLiveDocIds = useMemo(() => {
    const s = new Set<string>();
    for (const v of batchAdminLiveVideos) {
      s.add(v.id);
    }
    return s;
  }, [batchAdminLiveVideos]);

  const adminLiveEntityIds = useMemo(() => {
    const s = new Set<string>();
    for (const v of batchAdminLiveVideos) {
      if (v.entityId) s.add(String(v.entityId));
    }
    return s;
  }, [batchAdminLiveVideos]);

  const dedupedLiveClasses = useMemo(() => {
    const seen = new Set<string>(adminLiveEntityIds);
    const out: NtLiveItem[] = [];
    for (const lv of [...liveClasses, ...folderDetectedLive]) {
      const id = String(lv.entity_id ?? lv.id ?? '').trim();
      if (id && seen.has(id)) continue;
      if (id) seen.add(id);
      out.push(lv);
    }
    return out;
  }, [liveClasses, folderDetectedLive, adminLiveEntityIds]);

  const dedupedUpcomingClasses = useMemo(() => {
    const seen = new Set<string>(adminLiveEntityIds);
    for (const lv of dedupedLiveClasses) {
      const id = String(lv.entity_id ?? lv.id ?? '').trim();
      if (id) seen.add(id);
    }
    const out: NtLiveItem[] = [];
    for (const lv of [...upcomingClasses, ...folderDetectedUpcoming]) {
      const id = String(lv.entity_id ?? lv.id ?? '').trim();
      if (id && seen.has(id)) continue;
      if (id) seen.add(id);
      out.push(lv);
    }
    return out;
  }, [upcomingClasses, folderDetectedUpcoming, adminLiveEntityIds, dedupedLiveClasses]);

  const activeLiveCount = batchAdminLiveVideos.length + dedupedLiveClasses.length;
  const totalLiveSectionCount = activeLiveCount + dedupedUpcomingClasses.length;

  // Auto-poll Live & Upcoming classes in ANY selected batch so new live/upcoming streams show up immediately
  useEffect(() => {
    if (!selectedBatch) return;
    const pollMs = liveTabSelected || dedupedUpcomingClasses.length > 0 ? 6000 : 12000;
    const intervalId = window.setInterval(() => {
      void fetchLiveClasses(selectedBatch.id, false);
    }, pollMs);
    return () => window.clearInterval(intervalId);
  }, [selectedBatch, liveTabSelected, dedupedUpcomingClasses.length, fetchLiveClasses]);

  const filteredContentItems = useMemo(() => {
    return contentItems.filter((item) => {
      if (itemTypeFilter === 'all') return true;
      const isFolder = item.type === 'folder';
      const isTest = item.type === 'test' || item.data?.file_type === 5;
      const isVideo =
        !isFolder && !isTest && (item.data?.file_type === 2 || item.data?.content_type === 2);
      const isPdf = !isFolder && !isTest && !isVideo;
      if (itemTypeFilter === 'folder') return isFolder;
      if (itemTypeFilter === 'video') return isVideo;
      if (itemTypeFilter === 'pdf') return isPdf;
      if (itemTypeFilter === 'test') return isTest;
      return true;
    });
  }, [contentItems, itemTypeFilter]);

  const activeCourseTab = courseTabs[activeCourseTabIdx];
  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  const brandParts = (brandName || 'SHADOW STUDY').trim().split(/\s+/);
  const brandFirstWord = brandParts[0] || 'SHADOW';
  const brandRestWords = brandParts.slice(1).join(' ') || 'STUDY';

  return (
    <div className="min-h-screen bg-[#13141f] text-white relative overflow-x-hidden flex flex-col font-sans-ui">
      {/* Warm Charcoal-Violet Top Ambient Glow matching reference UI */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-x-0 top-0 h-[420px]"
        style={{
          background:
            'radial-gradient(ellipse 80% 56% at 50% -6%, rgba(82, 60, 128, 0.30) 0%, rgba(234, 88, 12, 0.08) 48%, rgba(19, 20, 31, 0) 78%)',
        }}
      />

      {/* Sticky Header — SHADOW STUDY Logo + Wordmark on Left, Search + Actions on Right */}
      <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#0b0c12]/92 backdrop-blur-xl">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => {
                if (selectedBatch) {
                  setSelectedBatch(null);
                  setFolderStack([]);
                  setContentItems([]);
                } else {
                  onBack();
                }
              }}
              className="flex items-center gap-2.5 min-w-0 text-left group cursor-pointer"
              title={selectedBatch ? 'Back to All Batches' : 'Back to Home Portal'}
            >
              <div className="w-10 h-10 rounded-xl bg-[#271d0f] border border-[#b47a1c]/65 p-1 flex items-center justify-center shrink-0 overflow-hidden shadow-[0_0_16px_rgba(245,158,11,0.18)]">
                {logoUrl ? (
                  <AppThumbnail
                    src={logoUrl}
                    alt={brandName || 'SHADOW STUDY'}
                    className="w-full h-full object-cover rounded-lg"
                  />
                ) : (
                  <GraduationCap className="w-5 h-5 text-amber-400" />
                )}
              </div>
              <div className="min-w-0">
                <div className="font-sans-ui text-base sm:text-lg font-extrabold tracking-tight leading-none flex items-center gap-1 truncate">
                  <span className="text-white">{brandFirstWord}</span>
                  <span className="text-[#ea580c]">{brandRestWords}</span>
                </div>
                <p className="text-[9px] sm:text-[10px] font-bold uppercase tracking-[0.14em] text-[#ec4899] leading-none mt-1 truncate">
                  SMART LEARNING PORTAL
                </p>
              </div>
            </button>

            {selectedBatch && (
              <button
                type="button"
                onClick={() => {
                  setSelectedBatch(null);
                  setFolderStack([]);
                  setContentItems([]);
                }}
                className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#181924] hover:bg-[#222436] border border-white/[0.14] text-xs font-sans-ui font-semibold text-zinc-200 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <ChevronLeft className="w-3.5 h-3.5 text-amber-400" />
                <span>All Batches</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2.5 flex-1 justify-end max-w-xl">
            {!selectedBatch && (
              <div className="hidden md:flex items-center flex-1 max-w-xs lg:max-w-sm bg-[#1f2330] border border-white/[0.16] focus-within:border-[#8b5cf6]/70 rounded-xl px-3.5 h-10 gap-2 transition-colors">
                <Search className="w-4 h-4 text-zinc-400 shrink-0" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search batches..."
                  className="flex-1 min-w-0 bg-transparent font-sans-ui text-xs sm:text-sm text-white placeholder:text-zinc-400 focus:outline-none"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="w-6 h-6 rounded-md flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/[0.08] cursor-pointer shrink-0"
                    aria-label="Clear search"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}

            {!selectedBatch && (
              <button
                type="button"
                onClick={() => void fetchBatches(true)}
                disabled={catalogLoading}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#181924] hover:bg-[#222436] border border-white/[0.14] text-xs font-sans-ui font-semibold text-amber-300 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                title="Refresh latest batches"
              >
                <RefreshCw className={`w-3.5 h-3.5 text-amber-400 ${catalogLoading ? 'animate-spin' : ''}`} />
                <span className="hidden sm:inline">Refresh</span>
              </button>
            )}

            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#181924] hover:bg-[#222436] border border-white/[0.16] text-xs font-sans-ui font-semibold text-white transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5 text-amber-400" />
              <span>Home</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Container */}
      <main className="relative z-10 flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 pt-5 sm:pt-7 pb-10">
        {!selectedBatch ? (
          /* ================= BATCHES DISCOVERY HUB ================= */
          <div className="space-y-5">
            {/* Mobile Search Box */}
            <div className="flex md:hidden items-center bg-[#1f2330] border border-white/[0.16] focus-within:border-[#8b5cf6]/70 rounded-xl px-3.5 h-11 gap-2">
              <Search className="w-4 h-4 text-zinc-400 shrink-0" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search batches..."
                className="flex-1 min-w-0 bg-transparent font-sans-ui text-sm text-white placeholder:text-zinc-400 focus:outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="text-zinc-400 hover:text-white cursor-pointer"
                  aria-label="Clear search"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            {/* Discovery Toolbar Strip matching Reference Image 1 */}
            <div className="space-y-3">
              <div className="relative rounded-2xl bg-[#181924] border border-white/[0.12] p-2.5 sm:p-3 flex flex-wrap items-center justify-between gap-3 overflow-hidden shadow-[0_10px_28px_rgba(0,0,0,0.35)]">
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-[#8b5cf6]/80 via-[#ea580c]/85 to-[#f59e0b]/70"
                />

                {/* Left Segmented Tabs: All Batches / My Batches */}
                <div className="flex flex-wrap items-center gap-1 p-1 rounded-full bg-[#101119] border border-white/[0.1]">
                  <button
                    type="button"
                    onClick={() => {
                      setBatchTab('all');
                      setBatchPage(1);
                    }}
                    className={`inline-flex items-center gap-2 px-4 py-2 rounded-full font-sans-ui text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                      batchTab === 'all'
                        ? 'bg-[#282012] border border-[#b47a1c] text-white'
                        : 'border border-transparent text-zinc-300 hover:text-white'
                    }`}
                  >
                    <span>All Batches</span>
                    {(allCatalogCount || totalBatches) > 0 && (
                      <span className="px-2 py-0.5 rounded-full bg-white/[0.12] text-[11px] font-bold text-white">
                        {allCatalogCount || totalBatches}
                      </span>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => setBatchTab('enrolled')}
                    className={`inline-flex items-center gap-2 px-4 py-2 rounded-full font-sans-ui text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                      batchTab === 'enrolled'
                        ? 'bg-[#282012] border border-[#b47a1c] text-white'
                        : 'border border-transparent text-zinc-300 hover:text-white'
                    }`}
                  >
                    <span>My Batches</span>
                    <span className="px-2 py-0.5 rounded-full bg-white/[0.12] text-[11px] font-bold text-white">
                      {enrolledIds.length}
                    </span>
                  </button>
                </div>

                {/* Right Session Selector + Filter Button */}
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1 p-1 rounded-full bg-[#101119] border border-white/[0.1]">
                    <button
                      type="button"
                      onClick={() => {
                        setBatchTab('all');
                        setSessionFilter('all');
                        setBatchPage(1);
                      }}
                      className={`px-3.5 py-1.5 rounded-full font-sans-ui text-xs font-semibold transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                        sessionFilter === 'all'
                          ? 'bg-gradient-to-r from-[#8b5cf6] to-[#ec4899] text-white shadow-[0_4px_14px_rgba(139,92,246,0.35)]'
                          : 'text-zinc-300 hover:text-white'
                      }`}
                    >
                      All
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setBatchTab('all');
                        setSessionFilter('latest');
                        setBatchPage(1);
                      }}
                      className={`px-3.5 py-1.5 rounded-full font-sans-ui text-xs font-semibold transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                        sessionFilter === 'latest'
                          ? 'bg-gradient-to-r from-[#8b5cf6] to-[#ec4899] text-white shadow-[0_4px_14px_rgba(139,92,246,0.35)]'
                          : 'text-zinc-300 hover:text-white'
                      }`}
                    >
                      Latest (26-27)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setBatchTab('all');
                        setSessionFilter('old');
                        setBatchPage(1);
                      }}
                      className={`px-3.5 py-1.5 rounded-full font-sans-ui text-xs font-semibold transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                        sessionFilter === 'old'
                          ? 'bg-gradient-to-r from-[#8b5cf6] to-[#ec4899] text-white shadow-[0_4px_14px_rgba(139,92,246,0.35)]'
                          : 'text-zinc-300 hover:text-white'
                      }`}
                    >
                      Old (25-26)
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => setFilterPanelOpen((prev) => !prev)}
                    className={`inline-flex items-center gap-1.5 px-3.5 h-9 rounded-full border text-xs font-sans-ui font-semibold transition-colors cursor-pointer shrink-0 ${
                      filterPanelOpen || classFilter !== 'all' || trendingOnly
                        ? 'bg-[#282012] border-[#b47a1c] text-amber-300'
                        : 'bg-[#101119] hover:bg-[#1c1d2b] border-white/[0.14] text-zinc-200'
                    }`}
                  >
                    <Filter className="w-3.5 h-3.5" />
                    <span>Filter</span>
                  </button>
                </div>
              </div>

              {/* Expandable Class & Trending Filter Strip */}
              {filterPanelOpen && (
                <div className="rounded-2xl bg-[#161724] border border-white/[0.12] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-sans-ui text-xs font-semibold text-zinc-400 mr-1">Class:</span>
                    {(
                      [
                        { key: 'all', label: 'All Classes' },
                        { key: '9', label: 'Class 9th' },
                        { key: '10', label: 'Class 10th' },
                        { key: '11', label: 'Class 11th' },
                        { key: '12', label: 'Class 12th' },
                      ] as const
                    ).map((cls) => (
                      <button
                        key={cls.key}
                        type="button"
                        onClick={() => setClassFilter(cls.key)}
                        className={`px-3.5 py-1.5 rounded-full font-sans-ui text-xs font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
                          classFilter === cls.key
                            ? 'bg-gradient-to-r from-[#8b5cf6] to-[#ec4899] border-transparent text-white'
                            : 'bg-[#101119] border-white/[0.1] text-zinc-300 hover:text-white'
                        }`}
                      >
                        {cls.label}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setTrendingOnly((v) => !v)}
                      className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full font-sans-ui text-xs font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
                        trendingOnly
                          ? 'bg-amber-500/20 border-amber-400/60 text-amber-300'
                          : 'bg-[#101119] border-white/[0.1] text-zinc-300 hover:text-white'
                      }`}
                    >
                      <Flame className="w-3.5 h-3.5 text-orange-400" />
                      <span>Trending Only</span>
                    </button>

                    {(classFilter !== 'all' || trendingOnly || searchQuery) && (
                      <button
                        type="button"
                        onClick={() => {
                          setClassFilter('all');
                          setTrendingOnly(false);
                          setSearchQuery('');
                        }}
                        className="px-3 py-1.5 rounded-full text-xs font-sans-ui font-semibold text-zinc-400 hover:text-white cursor-pointer"
                      >
                        Reset
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>

            {catalogError && displayedBatches.length === 0 && (
              <div className="rounded-2xl bg-rose-500/10 border border-rose-500/25 p-4 text-xs text-rose-300">
                {catalogError}
              </div>
            )}

            {catalogLoading && displayedBatches.length === 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
                {Array.from({ length: 6 }).map((_, idx) => (
                  <div
                    key={idx}
                    className="rounded-2xl bg-[#12131c] border border-white/[0.1] overflow-hidden animate-pulse"
                  >
                    <div className="aspect-video bg-white/[0.05]" />
                    <div className="p-4 space-y-3">
                      <div className="h-5 w-3/4 rounded bg-white/[0.07]" />
                      <div className="h-3.5 w-1/2 rounded bg-white/[0.05]" />
                      <div className="pt-2 flex gap-2.5">
                        <div className="h-10 flex-1 rounded-xl bg-white/[0.07]" />
                        <div className="h-10 flex-1 rounded-xl bg-white/[0.04]" />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : displayedBatches.length === 0 ? (
              <div className="rounded-2xl bg-[#12131c] border border-white/[0.1] p-12 text-center space-y-3">
                <FolderOpen className="w-8 h-8 text-amber-400/75 mx-auto" />
                <p className="font-sans-ui text-lg font-bold text-white">
                  {batchTab === 'enrolled' ? 'No Enrolled Batches Yet' : 'No Batches Found'}
                </p>
                <p className="text-xs text-zinc-400">
                  {batchTab === 'enrolled'
                    ? 'Tap Enroll on any batch card to pin it here for quick access.'
                    : 'Try clearing your search or switching between Latest, Old, and All Batches.'}
                </p>
                <div className="flex items-center justify-center gap-2 pt-1">
                  {batchTab === 'enrolled' ? (
                    <button
                      type="button"
                      onClick={() => setBatchTab('all')}
                      className="px-4 py-2 rounded-xl bg-gradient-to-r from-[#8b5cf6] to-[#ec4899] text-xs font-sans-ui font-bold text-white cursor-pointer"
                    >
                      Explore Batches
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setClassFilter('all');
                        setTrendingOnly(false);
                        setSearchQuery('');
                        setSessionFilter('all');
                      }}
                      className="px-4 py-2 rounded-xl bg-gradient-to-r from-[#8b5cf6] to-[#ec4899] text-xs font-sans-ui font-bold text-white cursor-pointer"
                    >
                      Show All Batches
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
                  {displayedBatches.map((batch) => {
                    const isEnrolled = enrolledIds.includes(batch.id);
                    const dateText = batch.startDate
                      ? `Starts: ${batch.startDate}${batch.endDate ? ` · Ends: ${batch.endDate}` : ''}`
                      : 'Full Access · Watch Anytime';

                    return (
                      <motion.div
                        key={batch.id}
                        initial={{ opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.25, ease: EASE_SMOOTH }}
                        className={`rounded-2xl bg-[#12131c] border overflow-hidden flex flex-col transition-all shadow-[0_12px_32px_rgba(0,0,0,0.38)] ${
                          isEnrolled
                            ? 'border-[#b47a1c]/70 shadow-[0_8px_28px_rgba(245,158,11,0.16)]'
                            : 'border-white/[0.14] hover:border-amber-500/45'
                        }`}
                      >
                        <div className="relative aspect-video bg-[#0d0e15] overflow-hidden">
                          {batch.thumbnail ? (
                            <img
                              src={batch.thumbnail}
                              alt={batch.title}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-[#2b2042] via-[#171824] to-[#12131c]">
                              <span className="font-sans-ui text-lg font-extrabold tracking-tight">
                                <span className="text-white">{brandFirstWord} </span>
                                <span className="text-[#ea580c]">{brandRestWords}</span>
                              </span>
                            </div>
                          )}

                          <div
                            aria-hidden="true"
                            className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/15 to-transparent"
                          />

                          {/* Clean Top Status Tags matching Reference Image 1 */}
                          <div className="absolute top-3 inset-x-3 flex items-center justify-between gap-2 text-[11px] font-bold">
                            {batch.isTrending ? (
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-gradient-to-r from-[#f97316] to-[#ef4444] text-white shadow">
                                <Flame className="w-3 h-3" />
                                TRENDING
                              </span>
                            ) : batch.isNew && !batch.isOldSession ? (
                              <span className="px-2.5 py-1 rounded-full bg-gradient-to-r from-[#8b5cf6] to-[#ec4899] text-white shadow">
                                NEW BATCH
                              </span>
                            ) : (
                              <span />
                            )}

                            {isEnrolled && (
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-400 text-zinc-950 shadow">
                                <Check className="w-3 h-3" />
                                Enrolled
                              </span>
                            )}
                          </div>

                          <div className="absolute bottom-2.5 left-3 inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-black/75 border border-white/20 text-[11px] font-semibold text-white backdrop-blur-sm">
                            <Globe className="w-3 h-3 text-amber-400" />
                            <span>{batch.language || 'Hinglish'}</span>
                          </div>
                        </div>

                        <div className="p-4 flex-1 flex flex-col justify-between gap-3.5">
                          <div className="space-y-1.5">
                            <h2 className="font-sans-ui text-base sm:text-[17px] font-bold text-white leading-snug line-clamp-2">
                              {batch.title}
                            </h2>
                            <p className="text-xs text-zinc-300/80 line-clamp-1">{batch.subtitle}</p>
                            <div className="flex items-center gap-1.5 text-xs text-zinc-400 pt-0.5 tabular-nums">
                              <Calendar className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                              <span className="truncate">{dateText}</span>
                            </div>
                          </div>

                          <div className="pt-3 border-t border-dashed border-white/[0.12] space-y-3">
                            <div className="flex items-center justify-between text-xs tabular-nums">
                              <span className="text-base font-extrabold text-white tracking-tight">
                                FREE
                              </span>
                              <span className="px-2.5 py-0.5 rounded-full bg-emerald-950/50 border border-emerald-500/40 text-emerald-300 text-[11px] font-semibold">
                                100% Free
                              </span>
                            </div>

                            <div className="flex items-center gap-2.5">
                              <button
                                type="button"
                                onClick={() => void handleOpenBatch(batch)}
                                className="flex-1 h-10 px-3.5 rounded-xl bg-gradient-to-r from-[#8b5cf6] via-[#c048c0] to-[#fb7185] hover:brightness-110 text-white text-xs sm:text-sm font-sans-ui font-semibold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer whitespace-nowrap shadow-[0_6px_20px_rgba(139,92,246,0.28)]"
                              >
                                <GraduationCap className="w-4 h-4" />
                                Study Now
                              </button>
                              <button
                                type="button"
                                onClick={() => toggleEnroll(batch)}
                                className={`flex-1 h-10 px-3.5 rounded-xl text-xs sm:text-sm font-sans-ui font-semibold border inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                                  isEnrolled
                                    ? 'bg-[#282012] border-[#b47a1c]/65 text-amber-300 hover:bg-[#322816]'
                                    : 'bg-[#171824] border-white/[0.18] text-white hover:bg-[#1f2132]'
                                }`}
                              >
                                <Bookmark className="w-3.5 h-3.5" />
                                {isEnrolled ? 'Enrolled' : 'Enroll'}
                              </button>
                            </div>
                          </div>
                        </div>
                      </motion.div>
                    );
                  })}
                </div>

                {/* Full Batches Pagination Controls */}
                {batchTab === 'all' && totalBatchPages > 1 && (
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-white/[0.08]">
                    <p className="text-xs text-zinc-400 tabular-nums">
                      Page <strong className="text-white">{batchPage}</strong> of{' '}
                      <strong className="text-white">{totalBatchPages}</strong> · Showing{' '}
                      {displayedBatches.length} of {totalBatches} batches
                    </p>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={batchPage <= 1 || catalogLoading}
                        onClick={() => {
                          setBatchPage((p) => Math.max(1, p - 1));
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }}
                        className="h-9 px-3 rounded-lg bg-[#161724] hover:bg-[#1e2030] disabled:opacity-40 border border-white/[0.12] text-xs font-sans-ui font-semibold text-white inline-flex items-center gap-1 cursor-pointer"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                        Prev
                      </button>

                      {Array.from({ length: totalBatchPages }, (_, i) => i + 1)
                        .filter(
                          (p) =>
                            p === 1 ||
                            p === totalBatchPages ||
                            Math.abs(p - batchPage) <= 1
                        )
                        .map((p, idx, arr) => (
                          <React.Fragment key={p}>
                            {idx > 0 && arr[idx - 1] !== p - 1 && (
                              <span className="px-1 text-xs text-zinc-500">…</span>
                            )}
                            <button
                              type="button"
                              disabled={catalogLoading}
                              onClick={() => {
                                setBatchPage(p);
                                window.scrollTo({ top: 0, behavior: 'smooth' });
                              }}
                              className={`w-9 h-9 rounded-lg text-xs font-bold tabular-nums cursor-pointer ${
                                batchPage === p
                                  ? 'bg-gradient-to-r from-[#8b5cf6] to-[#ec4899] text-white'
                                  : 'bg-[#161724] hover:bg-[#1e2030] text-zinc-300 border border-white/[0.1]'
                              }`}
                            >
                              {p}
                            </button>
                          </React.Fragment>
                        ))}

                      <button
                        type="button"
                        disabled={batchPage >= totalBatchPages || catalogLoading}
                        onClick={() => {
                          setBatchPage((p) => Math.min(totalBatchPages, p + 1));
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }}
                        className="h-9 px-3 rounded-lg bg-[#161724] hover:bg-[#1e2030] disabled:opacity-40 border border-white/[0.12] text-xs font-sans-ui font-semibold text-white inline-flex items-center gap-1 cursor-pointer"
                      >
                        Next
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        ) : (
          /* ================= SELECTED BATCH CONTENT PORTAL ================= */
          <div className="space-y-6">
            {/* Course Hero Header */}
            <div className="rounded-2xl bg-[#14151e] border border-white/[0.14] p-5 sm:p-6 flex flex-col md:flex-row md:items-center justify-between gap-5">
              <div className="space-y-2 min-w-0">
                <div className="flex flex-wrap items-center gap-1.5 text-xs text-zinc-400">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedBatch(null);
                      setFolderStack([]);
                      setContentItems([]);
                    }}
                    className="hover:text-amber-300 cursor-pointer font-sans-ui font-medium"
                  >
                    All Batches
                  </button>
                  <ChevronRight className="w-3.5 h-3.5 text-zinc-500" />
                  <span className="text-amber-400 font-sans-ui font-semibold">Batch Details</span>
                </div>
                <h1 className="font-sans-ui text-xl sm:text-2xl font-bold text-white tracking-tight">
                  {courseTitle || selectedBatch.title}
                </h1>
                <p className="text-xs text-zinc-400">
                  {brandName || 'SHADOW STUDY'} · Subjects, Lectures, Videos, DPPs, Notes &amp; Live Classes
                </p>
              </div>

              {courseBanner && (
                <div className="w-full md:w-64 aspect-video rounded-xl overflow-hidden border border-white/[0.14] bg-[#0e0f17] shrink-0">
                  <img
                    src={courseBanner}
                    alt={courseTitle}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                </div>
              )}
            </div>

            {overviewError && (
              <div className="rounded-2xl bg-rose-500/10 border border-rose-500/25 p-4 text-xs text-rose-300">
                {overviewError}
              </div>
            )}

            {/* Course Tabs Bar (Overview, Content, Time Table, Live, etc.) */}
            <div className="flex items-center gap-2 overflow-x-auto pb-1">
              {courseTabs.map((tab, idx) => (
                <button
                  key={`${tab.title}-${idx}`}
                  type="button"
                  onClick={() => handleSelectCourseTab(idx)}
                  className={`px-4 py-2 rounded-full font-sans-ui text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer border ${
                    !liveTabSelected && activeCourseTabIdx === idx
                      ? 'bg-[#282012] border-[#b47a1c] text-white'
                      : 'bg-[#14151e] border-white/[0.12] text-zinc-300 hover:text-white hover:border-amber-500/40'
                  }`}
                >
                  {tab.title}
                </button>
              ))}

              <button
                type="button"
                onClick={() => void handleOpenLiveTab()}
                className={`inline-flex items-center gap-2 px-4 py-2 rounded-full font-sans-ui text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer border ${
                  liveTabSelected
                    ? 'bg-rose-600 border-rose-400/50 text-white'
                    : 'bg-[#14151e] border-white/[0.12] text-rose-300 hover:bg-rose-500/15'
                }`}
              >
                <span
                  className={`w-2 h-2 rounded-full ${
                    activeLiveCount > 0
                      ? 'bg-rose-400 animate-pulse'
                      : dedupedUpcomingClasses.length > 0
                        ? 'bg-amber-400'
                        : 'bg-rose-400 animate-pulse'
                  }`}
                />
                <span>Live Classes</span>
                {totalLiveSectionCount > 0 && (
                  <span className="px-1.5 py-0.5 rounded-full bg-white/15 text-[10px] font-extrabold tabular-nums">
                    {totalLiveSectionCount}
                  </span>
                )}
              </button>
            </div>

            {/* Tab Body */}
            {overviewLoading ? (
              <div className="rounded-2xl bg-[#14151e] border border-white/[0.1] p-12 flex flex-col items-center justify-center gap-3">
                <Loader2 className="w-7 h-7 text-amber-400 animate-spin" />
                <p className="text-xs text-zinc-400">Loading course modules...</p>
              </div>
            ) : liveTabSelected ? (
              /* LIVE & UPCOMING CLASSES VIEW WITH 1-SECOND REVERSE COUNTDOWN TIMERS & PLAYABLE UPCOMING */
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs text-zinc-400">
                    {activeLiveCount > 0 && (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-rose-500/15 border border-rose-500/30 text-rose-300 font-bold">
                        <span className="w-1.5 h-1.5 rounded-full bg-rose-400 animate-pulse" />
                        {activeLiveCount} Live Now
                      </span>
                    )}
                    {dedupedUpcomingClasses.length > 0 && (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-300 font-bold">
                        <Clock className="w-3.5 h-3.5" />
                        {dedupedUpcomingClasses.length} Upcoming
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => selectedBatch && void fetchLiveClasses(selectedBatch.id, true)}
                    disabled={liveLoading}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#14151e] hover:bg-[#1e202c] border border-amber-400/30 text-xs font-sans-ui font-semibold text-amber-300 cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 text-amber-400 ${liveLoading ? 'animate-spin' : ''}`} />
                    <span>Refresh Live</span>
                  </button>
                </div>

                {liveLoading && totalLiveSectionCount === 0 ? (
                  <div className="rounded-2xl bg-[#14151e] border border-white/[0.1] p-10 text-center">
                    <Loader2 className="w-6 h-6 text-amber-400 animate-spin mx-auto" />
                    <p className="text-xs text-zinc-400 mt-2">Checking live &amp; upcoming classes...</p>
                  </div>
                ) : totalLiveSectionCount === 0 ? (
                  <div className="rounded-2xl bg-[#14151e] border border-white/[0.1] p-10 text-center space-y-2">
                    <Radio className="w-7 h-7 text-amber-400/75 mx-auto" />
                    <p className="font-sans-ui text-sm font-semibold text-white">No Live or Upcoming Classes Right Now</p>
                    <p className="text-xs text-zinc-400">
                      Check recorded lectures and notes under the Content tab.
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
                    {batchAdminLiveVideos.map((lv) => {
                      const thumb = normalizeExternalUrl(lv.thumbnail || '');
                      const durClock = formatClockDuration(lv.durationSec);
                      const dateTxt = formatShortMonthDay(lv.createdAtMs);
                      const targetMs = parseScheduleTimestampMs(lv.createdAtMs);
                      const timerInfo = formatReverseCountdown(targetMs, clockMs, true);
                      const liveItem: NtContentItem = {
                        type: 'file',
                        entity_id: lv.entityId,
                        title: lv.title,
                        data: {
                          id: lv.entityId,
                          file_type: 2,
                          thumbnail: lv.thumbnail,
                          duration: lv.durationSec,
                          created_at: lv.createdAtMs,
                        },
                      };
                      return (
                        <div
                          key={lv.id}
                          role="button"
                          tabIndex={0}
                          onClick={() => void handleOpenMediaItem(liveItem, true)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              void handleOpenMediaItem(liveItem, true);
                            }
                          }}
                          className="group rounded-2xl bg-[#14151e] hover:bg-[#232014] border border-amber-500/35 hover:border-amber-400/70 overflow-hidden flex flex-col transition-all cursor-pointer shadow-[0_10px_28px_rgba(0,0,0,0.35)]"
                        >
                          <div className="relative aspect-video bg-[#0d0e15] overflow-hidden">
                            {thumb ? (
                              <img
                                src={thumb}
                                alt={lv.title}
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
                              />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-[#2b2042] via-[#171824] to-[#12131c] text-amber-400">
                                <Radio className="w-9 h-9" />
                              </div>
                            )}

                            <div className="absolute top-2.5 left-2.5 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-black/80 backdrop-blur-sm border border-rose-500/45">
                              <span className="inline-flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wider text-rose-400">
                                <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-pulse" />
                                LIVE
                              </span>
                            </div>

                            {lv.subjectName && (
                              <span className="absolute bottom-2.5 left-2.5 px-2.5 py-0.5 rounded-md bg-[#282012]/90 border border-[#b47a1c]/50 text-[11px] font-bold text-amber-200 backdrop-blur-sm">
                                {lv.subjectName}
                              </span>
                            )}

                            {durClock && (
                              <span className="absolute bottom-2.5 right-2.5 px-2 py-0.5 rounded bg-black/85 text-[11px] font-bold text-white tabular-nums">
                                {durClock}
                              </span>
                            )}
                          </div>

                          <div className="px-3.5 py-2.5 space-y-1">
                            <h3 className="font-sans-ui text-sm font-bold text-white line-clamp-2 leading-snug group-hover:text-amber-200 transition-colors">
                              {lv.title}
                            </h3>
                            <p className="text-[11px] text-zinc-400">
                              {[dateTxt || 'Live Stream', timerInfo?.scheduledClock].filter(Boolean).join(' · ')}
                            </p>
                          </div>

                          {/* Futuristic Digital Live Panel */}
                          <div className="mt-auto relative border-t border-amber-500/25 bg-gradient-to-b from-[#1d1924] via-[#14131c] to-[#0e0e15] px-4 py-3 text-center">
                            <div
                              aria-hidden="true"
                              className="pointer-events-none absolute top-1 left-2 w-4 h-4 border-t-2 border-l-2 border-amber-400/45"
                            />
                            <div
                              aria-hidden="true"
                              className="pointer-events-none absolute top-1 right-2 w-4 h-4 border-t-2 border-r-2 border-amber-400/45"
                            />
                            <div className="inline-flex items-center justify-center gap-2">
                              <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse shadow-[0_0_8px_rgba(244,63,94,0.8)]" />
                              <span className="font-sans-ui text-lg sm:text-xl font-black uppercase tracking-[0.18em] text-amber-300 drop-shadow-[0_0_12px_rgba(251,191,36,0.45)]">
                                LIVE
                              </span>
                            </div>

                            {timerInfo ? (
                              <div className="mt-1 flex items-center justify-center gap-2 font-mono tabular-nums">
                                <div className="flex flex-col items-center">
                                  <span className="text-xl sm:text-2xl font-black tracking-wider text-amber-300">
                                    {timerInfo.hrs}
                                  </span>
                                  <span className="text-[9px] font-bold tracking-[0.2em] text-zinc-400 uppercase">
                                    HRS
                                  </span>
                                </div>
                                <span className="text-xl font-black text-amber-400/80 -mt-3">:</span>
                                <div className="flex flex-col items-center">
                                  <span className="text-xl sm:text-2xl font-black tracking-wider text-amber-300">
                                    {timerInfo.mins}
                                  </span>
                                  <span className="text-[9px] font-bold tracking-[0.2em] text-zinc-400 uppercase">
                                    MIN
                                  </span>
                                </div>
                                <span className="text-xl font-black text-amber-400/80 -mt-3">:</span>
                                <div className="flex flex-col items-center">
                                  <span className="text-xl sm:text-2xl font-black tracking-wider text-amber-300">
                                    {timerInfo.secs}
                                  </span>
                                  <span className="text-[9px] font-bold tracking-[0.2em] text-zinc-400 uppercase">
                                    SEC
                                  </span>
                                </div>
                              </div>
                            ) : (
                              <div className="mt-1 inline-flex items-center justify-center gap-1.5 text-xs font-bold text-amber-300">
                                <Play className="w-3.5 h-3.5" />
                                <span>Watch Live Now</span>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}

                    {dedupedLiveClasses.map((lv, idx) => {
                      const lvId = String(lv.entity_id || lv.id || idx);
                      const hasTarget = Boolean(lv.entity_id || lv.id);
                      const thumb = normalizeExternalUrl(String(lv.thumbnail || ''));
                      const startedLabel = formatScheduleTime(lv.live_from || lv.start_time);
                      const targetMs = parseScheduleTimestampMs(lv.live_from || lv.start_time);
                      const timerInfo = formatReverseCountdown(targetMs, clockMs, true);
                      return (
                        <div
                          key={`api-live-${lvId}`}
                          role={hasTarget ? 'button' : undefined}
                          tabIndex={hasTarget ? 0 : undefined}
                          onClick={() => {
                            if (!hasTarget) return;
                            void handleOpenMediaItem(
                              {
                                type: 'file',
                                entity_id: lv.entity_id || lv.id,
                                title: lv.title,
                                data: {
                                  id: lv.entity_id || lv.id,
                                  file_type: 2,
                                  thumbnail: lv.thumbnail,
                                  file_url: lv.file_url,
                                },
                              },
                              true
                            );
                          }}
                          onKeyDown={(e) => {
                            if (hasTarget && (e.key === 'Enter' || e.key === ' ')) {
                              e.preventDefault();
                              void handleOpenMediaItem(
                                {
                                  type: 'file',
                                  entity_id: lv.entity_id || lv.id,
                                  title: lv.title,
                                  data: {
                                    id: lv.entity_id || lv.id,
                                    file_type: 2,
                                    thumbnail: lv.thumbnail,
                                    file_url: lv.file_url,
                                  },
                                },
                                true
                              );
                            }
                          }}
                          className="group rounded-2xl bg-[#14151e] hover:bg-[#232014] border border-amber-500/35 hover:border-amber-400/70 overflow-hidden flex flex-col transition-all cursor-pointer shadow-[0_10px_28px_rgba(0,0,0,0.35)]"
                        >
                          <div className="relative aspect-video bg-[#0d0e15] overflow-hidden">
                            {thumb ? (
                              <img
                                src={thumb}
                                alt={lv.title || 'Live Session'}
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
                              />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-[#2b2042] via-[#171824] to-[#12131c] text-amber-400">
                                <Radio className="w-8 h-8" />
                              </div>
                            )}
                            <div className="absolute top-2.5 left-2.5 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-black/80 backdrop-blur-sm border border-rose-500/45">
                              <span className="inline-flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wider text-rose-400">
                                <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-pulse" />
                                LIVE
                              </span>
                            </div>
                            {lv.subjectName && (
                              <span className="absolute bottom-2.5 left-2.5 px-2.5 py-0.5 rounded-md bg-[#282012]/90 border border-[#b47a1c]/50 text-[11px] font-bold text-amber-200 backdrop-blur-sm">
                                {lv.subjectName}
                              </span>
                            )}
                          </div>

                          <div className="px-3.5 py-2.5 space-y-1">
                            <p className="font-sans-ui text-sm font-bold text-white line-clamp-2 leading-snug group-hover:text-amber-200 transition-colors">
                              {lv.title || 'Live Session'}
                            </p>
                            <p className="text-[11px] text-zinc-400">
                              {[startedLabel || 'Live Stream', timerInfo?.scheduledClock].filter(Boolean).join(' · ')}
                            </p>
                          </div>

                          {/* Futuristic Digital Live Panel */}
                          <div className="mt-auto relative border-t border-amber-500/25 bg-gradient-to-b from-[#1d1924] via-[#14131c] to-[#0e0e15] px-4 py-3 text-center">
                            <div
                              aria-hidden="true"
                              className="pointer-events-none absolute top-1 left-2 w-4 h-4 border-t-2 border-l-2 border-amber-400/45"
                            />
                            <div
                              aria-hidden="true"
                              className="pointer-events-none absolute top-1 right-2 w-4 h-4 border-t-2 border-r-2 border-amber-400/45"
                            />
                            <div className="inline-flex items-center justify-center gap-2">
                              <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse shadow-[0_0_8px_rgba(244,63,94,0.8)]" />
                              <span className="font-sans-ui text-lg sm:text-xl font-black uppercase tracking-[0.18em] text-amber-300 drop-shadow-[0_0_12px_rgba(251,191,36,0.45)]">
                                LIVE
                              </span>
                            </div>

                            {timerInfo ? (
                              <div className="mt-1 flex items-center justify-center gap-2 font-mono tabular-nums">
                                <div className="flex flex-col items-center">
                                  <span className="text-xl sm:text-2xl font-black tracking-wider text-amber-300">
                                    {timerInfo.hrs}
                                  </span>
                                  <span className="text-[9px] font-bold tracking-[0.2em] text-zinc-400 uppercase">
                                    HRS
                                  </span>
                                </div>
                                <span className="text-xl font-black text-amber-400/80 -mt-3">:</span>
                                <div className="flex flex-col items-center">
                                  <span className="text-xl sm:text-2xl font-black tracking-wider text-amber-300">
                                    {timerInfo.mins}
                                  </span>
                                  <span className="text-[9px] font-bold tracking-[0.2em] text-zinc-400 uppercase">
                                    MIN
                                  </span>
                                </div>
                                <span className="text-xl font-black text-amber-400/80 -mt-3">:</span>
                                <div className="flex flex-col items-center">
                                  <span className="text-xl sm:text-2xl font-black tracking-wider text-amber-300">
                                    {timerInfo.secs}
                                  </span>
                                  <span className="text-[9px] font-bold tracking-[0.2em] text-zinc-400 uppercase">
                                    SEC
                                  </span>
                                </div>
                              </div>
                            ) : (
                              <div className="mt-1 inline-flex items-center justify-center gap-1.5 text-xs font-bold text-amber-300">
                                <Play className="w-3.5 h-3.5" />
                                <span>Watch Live Now</span>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}

                    {dedupedUpcomingClasses.map((lv, idx) => {
                      const lvId = String(lv.entity_id || lv.id || idx);
                      const hasTarget = Boolean(lv.entity_id || lv.id);
                      const thumb = normalizeExternalUrl(String(lv.thumbnail || ''));
                      const scheduledLabel = formatScheduleTime(lv.live_from || lv.start_time);
                      const targetMs = parseScheduleTimestampMs(lv.live_from || lv.start_time);
                      const timerInfo = formatReverseCountdown(targetMs, clockMs, false);
                      const isTimerOverLocked = Boolean(
                        !timerInfo || timerInfo.isTimerOver || !timerInfo.isCountingDown
                      );
                      const hrs = timerInfo ? timerInfo.hrs : '00';
                      const mins = timerInfo ? timerInfo.mins : '00';
                      const secs = timerInfo ? timerInfo.secs : '00';
                      const showNotStarted = notStartedCardId === `upcoming-${lvId}`;

                      const handleTapUpcoming = () => {
                        if (isTimerOverLocked || !hasTarget) {
                          triggerLiveNotStarted(`upcoming-${lvId}`);
                          return;
                        }
                        void handleOpenMediaItem(
                          {
                            type: 'file',
                            entity_id: lv.entity_id || lv.id,
                            title: lv.title,
                            data: {
                              id: lv.entity_id || lv.id,
                              file_type: 2,
                              thumbnail: lv.thumbnail,
                              file_url: lv.file_url,
                            },
                          },
                          true
                        );
                      };

                      return (
                        <div
                          key={`api-upcoming-${lvId}`}
                          role="button"
                          tabIndex={0}
                          onClick={handleTapUpcoming}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              handleTapUpcoming();
                            }
                          }}
                          className={`group rounded-2xl bg-[#14151e] border overflow-hidden flex flex-col transition-all ${
                            isTimerOverLocked
                              ? 'border-white/[0.12] cursor-not-allowed'
                              : 'hover:bg-[#232014] border-amber-500/35 hover:border-amber-400/70 cursor-pointer'
                          } shadow-[0_10px_28px_rgba(0,0,0,0.3)]`}
                        >
                          <div className="relative aspect-video bg-[#0d0e15] overflow-hidden">
                            {thumb ? (
                              <img
                                src={thumb}
                                alt={lv.title || 'Upcoming Class'}
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
                              />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-[#2b2042] via-[#171824] to-[#12131c] text-amber-400">
                                <Clock className="w-9 h-9" />
                              </div>
                            )}

                            <div className="absolute top-2.5 left-2.5 px-2.5 py-0.5 rounded-md bg-black/80 backdrop-blur-sm border border-amber-400/45">
                              <span className="font-sans-ui text-[11px] font-black uppercase tracking-wider text-amber-300">
                                UPCOMING
                              </span>
                            </div>

                            {lv.subjectName && (
                              <span className="absolute bottom-2.5 left-2.5 px-2.5 py-0.5 rounded-md bg-[#282012]/90 border border-[#b47a1c]/50 text-[11px] font-bold text-amber-200 backdrop-blur-sm">
                                {lv.subjectName}
                              </span>
                            )}
                          </div>

                          <div className="px-3.5 py-2.5 space-y-1">
                            <p className="font-sans-ui text-sm font-bold text-white line-clamp-2 leading-snug">
                              {lv.title || 'Upcoming Class'}
                            </p>
                            <p className="text-[11px] text-zinc-400">
                              {[scheduledLabel || 'Scheduled', timerInfo?.scheduledClock]
                                .filter(Boolean)
                                .join(' · ')}
                            </p>
                          </div>

                          {/* Futuristic UPCOMING Digital Countdown HUD */}
                          <div className="mt-auto relative border-t border-amber-500/25 bg-gradient-to-b from-[#1d1924] via-[#14131c] to-[#0e0e15] px-4 py-3 text-center">
                            <div
                              aria-hidden="true"
                              className="pointer-events-none absolute top-1 left-2 w-4 h-4 border-t-2 border-l-2 border-amber-400/45"
                            />
                            <div
                              aria-hidden="true"
                              className="pointer-events-none absolute top-1 right-2 w-4 h-4 border-t-2 border-r-2 border-amber-400/45"
                            />
                            <div className="font-sans-ui text-lg sm:text-xl font-black uppercase tracking-[0.16em] text-amber-300">
                              UPCOMING
                            </div>

                            <div className="mt-1 flex items-center justify-center gap-2 font-mono tabular-nums">
                              <div className="flex flex-col items-center">
                                <span className="text-xl sm:text-2xl font-black tracking-wider text-amber-300">
                                  {hrs}
                                </span>
                                <span className="text-[9px] font-bold tracking-[0.2em] text-zinc-400 uppercase">
                                  HRS
                                </span>
                              </div>
                              <span className="text-xl font-black text-amber-400/80 -mt-3">:</span>
                              <div className="flex flex-col items-center">
                                <span className="text-xl sm:text-2xl font-black tracking-wider text-amber-300">
                                  {mins}
                                </span>
                                <span className="text-[9px] font-bold tracking-[0.2em] text-zinc-400 uppercase">
                                  MIN
                                </span>
                              </div>
                              <span className="text-xl font-black text-amber-400/80 -mt-3">:</span>
                              <div className="flex flex-col items-center">
                                <span className="text-xl sm:text-2xl font-black tracking-wider text-amber-300">
                                  {secs}
                                </span>
                                <span className="text-[9px] font-bold tracking-[0.2em] text-zinc-400 uppercase">
                                  SEC
                                </span>
                              </div>
                            </div>

                            {showNotStarted && (
                              <div className="mt-2 px-2.5 py-1 rounded-lg bg-amber-500/15 border border-amber-400/45 text-[11px] font-bold text-amber-300">
                                Live Not Started
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : activeCourseTab?.type === 'overview' || activeCourseTab?.type === 'extra_overview' ? (
              /* OVERVIEW / SCHEDULE HTML VIEW */
              <div className="rounded-2xl bg-[#14151e] border border-white/[0.12] p-5 sm:p-6">
                {(() => {
                  const detailHtml =
                    activeCourseTab.type === 'overview'
                      ? activeCourseTab.data?.find((d) => d.layout_type === 'details')
                          ?.layout_data?.[0]?.description ||
                        activeCourseTab.description ||
                        '<p>No overview description provided.</p>'
                      : activeCourseTab.description || '<p>No updates uploaded yet.</p>';
                  const safeHtml = sanitizeRichHtml(detailHtml);
                  return (
                    <div
                      className="prose prose-invert prose-sm max-w-none text-zinc-300 leading-relaxed [&_img]:rounded-xl [&_img]:my-3 [&_a]:text-amber-300"
                      // Safe sanitized HTML parsed via DOMParser with script/style/handlers stripped
                      dangerouslySetInnerHTML={{ __html: safeHtml }}
                    />
                  );
                })()}
              </div>
            ) : (
              /* CONTENT EXPLORER (SUBJECTS -> CHAPTERS -> VIDEOS, DPPs, NOTES, TESTS) */
              <div className="space-y-4">
                {/* Folder Breadcrumbs & Type Filter */}
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    {folderStack.length > 1 && (
                      <button
                        type="button"
                        onClick={handleFolderBack}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#282012] hover:bg-[#342a18] border border-[#b47a1c]/60 text-xs font-sans-ui font-semibold text-amber-200 cursor-pointer shrink-0"
                      >
                        <ArrowLeft className="w-3.5 h-3.5" />
                        Back
                      </button>
                    )}
                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-zinc-400">
                      {folderStack.map((f, idx) => (
                        <React.Fragment key={`${f.id}-${idx}`}>
                          {idx > 0 && <ChevronRight className="w-3.5 h-3.5 text-zinc-600" />}
                          <span
                            className={
                              idx === folderStack.length - 1
                                ? 'text-amber-400 font-sans-ui font-semibold'
                                : 'text-zinc-400 font-sans-ui'
                            }
                          >
                            {f.title}
                          </span>
                        </React.Fragment>
                      ))}
                    </div>
                  </div>

                  {/* Quick Content Type Filter */}
                  {contentItems.length > 0 && (
                    <div className="flex items-center gap-1 p-1 rounded-full bg-[#101119] border border-white/[0.1] overflow-x-auto">
                      {(
                        [
                          { key: 'all', label: 'All' },
                          { key: 'folder', label: 'Folders' },
                          { key: 'video', label: 'Videos' },
                          { key: 'pdf', label: 'Notes & DPPs' },
                          { key: 'test', label: 'Tests' },
                        ] as const
                      ).map((t) => (
                        <button
                          key={t.key}
                          type="button"
                          onClick={() => setItemTypeFilter(t.key)}
                          className={`px-3.5 py-1.5 rounded-full font-sans-ui text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                            itemTypeFilter === t.key
                              ? 'bg-gradient-to-r from-[#8b5cf6] to-[#ec4899] text-white'
                              : 'text-zinc-400 hover:text-white'
                          }`}
                        >
                          {t.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {contentLoading ? (
                  <div className="space-y-3">
                    {Array.from({ length: 5 }).map((_, i) => (
                      <div
                        key={i}
                        className="h-20 rounded-2xl bg-[#14151e] border border-white/[0.08] animate-pulse"
                      />
                    ))}
                  </div>
                ) : contentError ? (
                  <div className="rounded-2xl bg-[#14151e] border border-white/[0.1] p-10 text-center space-y-2">
                    <Layers className="w-7 h-7 text-amber-400/75 mx-auto" />
                    <p className="font-sans-ui text-sm font-semibold text-white">{contentError}</p>
                  </div>
                ) : filteredContentItems.length === 0 ? (
                  <div className="rounded-2xl bg-[#14151e] border border-white/[0.1] p-10 text-center space-y-2">
                    <FolderOpen className="w-7 h-7 text-amber-400/75 mx-auto" />
                    <p className="font-sans-ui text-sm font-semibold text-white">No items in this view</p>
                    <p className="text-xs text-zinc-400">
                      Try switching tabs above or open another subject folder.
                    </p>
                  </div>
                ) : (
                  <>
                    {(() => {
                      const isVideoItem = (item: NtContentItem) =>
                        item.type !== 'folder' &&
                        item.type !== 'test' &&
                        item.data?.file_type !== 5 &&
                        (item.data?.file_type === 2 || item.data?.content_type === 2);

                      const folderRows = filteredContentItems.filter((it) => it.type === 'folder');
                      const videoRows = filteredContentItems.filter(isVideoItem);
                      const docOrTestItems = filteredContentItems.filter(
                        (it) => it.type !== 'folder' && !isVideoItem(it)
                      );

                      return (
                        <div className="space-y-4">
                          {/* SUBJECT & FOLDER LIST ROWS (Exact Reference Image 2 Style) */}
                          {folderRows.length > 0 && (
                            <div className="flex flex-col gap-3">
                              {folderRows.map((item, idx) => {
                                const entityId = String(item.entity_id ?? item.data?.id ?? idx);
                                const title = item.title || item.data?.title || 'Untitled';
                                const d = item.data || {};
                                const counts = d.content_counts || {};
                                const vids = (counts.video?.free || 0) + (counts.video?.paid || 0);
                                const pdfs = (counts.pdf?.free || 0) + (counts.pdf?.paid || 0);
                                const tests = (counts.test?.free || 0) + (counts.test?.paid || 0);
                                const folders = counts.folders?.total || 0;
                                const thumb = normalizeExternalUrl(String(d.thumbnail || ''));

                                return (
                                  <button
                                    key={`folder-${entityId}`}
                                    type="button"
                                    disabled={verifyChecking}
                                    onClick={() => void handleOpenFolder(entityId, title)}
                                    className="group w-full rounded-2xl bg-[#14151e] hover:bg-[#232014] border border-white/[0.15] hover:border-[#947d2a] px-4 py-3.5 flex items-center justify-between gap-4 text-left transition-all cursor-pointer"
                                  >
                                    <div className="flex items-center gap-3.5 min-w-0">
                                      {thumb ? (
                                        <div className="w-16 h-12 rounded-xl overflow-hidden bg-[#0e0f17] border border-white/[0.12] shrink-0">
                                          <img
                                            src={thumb}
                                            alt={title}
                                            referrerPolicy="no-referrer"
                                            className="w-full h-full object-cover"
                                          />
                                        </div>
                                      ) : (
                                        <div className="w-14 h-12 rounded-xl bg-[#271d0f] border border-[#947d2a]/50 text-amber-400 flex items-center justify-center shrink-0">
                                          <Folder className="w-5 h-5" />
                                        </div>
                                      )}
                                      <div className="min-w-0">
                                        <h3 className="font-sans-ui text-sm sm:text-[15px] font-bold text-white line-clamp-2 group-hover:text-amber-200 transition-colors">
                                          {title}
                                        </h3>
                                        <p className="text-xs text-zinc-300/80 mt-0.5 tabular-nums">
                                          Folders: {folders}, PDFs: {pdfs}, Videos: {vids}, Tests: {tests}
                                        </p>
                                      </div>
                                    </div>
                                    <span className="w-9 h-9 rounded-lg bg-[#1d1f29] border border-white/[0.15] text-zinc-300 group-hover:bg-[#3a3014] group-hover:border-[#947d2a] group-hover:text-amber-400 flex items-center justify-center shrink-0 transition-colors">
                                      <ChevronRight className="w-4 h-4" />
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          )}

                          {/* Tests, Notes & DPPs */}
                          {docOrTestItems.length > 0 && (
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                              {docOrTestItems.map((item, idx) => {
                                const entityId = String(item.entity_id ?? item.data?.id ?? idx);
                                const title = item.title || item.data?.title || 'Untitled';
                                const d = item.data || {};
                                const dateStr = formatCreatedDate(d.created_at || item.created_at);
                                const isResolving = resolvingMediaId === entityId;

                                if (item.type === 'test' || d.file_type === 5) {
                                  return (
                                    <button
                                      key={`test-${entityId}`}
                                      type="button"
                                      onClick={() => void handleOpenTest(entityId, title)}
                                      className="group rounded-2xl bg-[#14151e] hover:bg-[#232014] border border-white/[0.14] hover:border-[#947d2a] p-4 flex items-center justify-between gap-4 text-left transition-all cursor-pointer"
                                    >
                                      <div className="flex items-center gap-3.5 min-w-0">
                                        <div className="w-12 h-12 rounded-xl bg-[#271d0f] border border-[#947d2a]/50 text-amber-400 flex items-center justify-center shrink-0">
                                          <ClipboardCheck className="w-5 h-5" />
                                        </div>
                                        <div className="min-w-0">
                                          <h3 className="font-sans-ui text-sm font-bold text-white line-clamp-2 group-hover:text-amber-200 transition-colors">
                                            {title}
                                          </h3>
                                          <p className="text-xs text-amber-300/90 mt-1 tabular-nums">
                                            Online Test{dateStr ? ` · ${dateStr}` : ''}
                                            {d.is_submitted ? ' · Attempted' : ''}
                                          </p>
                                        </div>
                                      </div>
                                      <span className="px-3.5 py-1.5 rounded-xl bg-gradient-to-r from-[#8b5cf6] to-[#ec4899] text-white text-xs font-sans-ui font-semibold shrink-0">
                                        Attempt
                                      </span>
                                    </button>
                                  );
                                }

                                return (
                                  <div
                                    key={`media-doc-${entityId}`}
                                    className="rounded-2xl bg-[#14151e] border border-white/[0.14] hover:border-[#947d2a] p-4 flex items-center justify-between gap-4 transition-colors"
                                  >
                                    <div className="flex items-center gap-3.5 min-w-0">
                                      <div className="w-12 h-12 rounded-xl bg-[#271d0f] border border-[#947d2a]/50 text-amber-400 flex items-center justify-center shrink-0">
                                        <FileText className="w-5 h-5" />
                                      </div>
                                      <div className="min-w-0">
                                        <h3 className="font-sans-ui text-sm font-bold text-white line-clamp-2 leading-snug">
                                          {title}
                                        </h3>
                                        <p className="text-xs text-zinc-400 mt-1 truncate tabular-nums">
                                          PDF Notes / DPP{dateStr ? ` · ${dateStr}` : ''}
                                        </p>
                                      </div>
                                    </div>

                                    <div className="flex items-center gap-2 shrink-0">
                                      <button
                                        type="button"
                                        disabled={downloadingMediaId === entityId}
                                        onClick={() => void handleDownloadMediaItem(item)}
                                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#282012] hover:bg-[#342a18] border border-[#b47a1c]/55 text-amber-200 text-xs font-sans-ui font-semibold transition-colors shrink-0 cursor-pointer whitespace-nowrap disabled:opacity-60"
                                        title="Download Notes / DPP / NYQ PDF"
                                      >
                                        {downloadingMediaId === entityId ? (
                                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                        ) : (
                                          <Download className="w-3.5 h-3.5" />
                                        )}
                                        <span>{downloadingMediaId === entityId ? 'Saving...' : 'Download'}</span>
                                      </button>

                                      <button
                                        type="button"
                                        disabled={isResolving}
                                        onClick={() => void handleOpenMediaItem(item)}
                                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-gradient-to-r from-[#8b5cf6] to-[#ec4899] hover:brightness-110 text-white text-xs font-sans-ui font-semibold transition-all shrink-0 cursor-pointer whitespace-nowrap"
                                      >
                                        {isResolving ? (
                                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                        ) : (
                                          <FileText className="w-3.5 h-3.5" />
                                        )}
                                        <span>{isResolving ? 'Loading' : 'Open PDF'}</span>
                                      </button>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}

                          {/* UNIFIED HORIZONTAL LECTURE ROWS LIST */}
                          {videoRows.length > 0 && (
                            <div className="flex flex-col gap-2.5">
                              {videoRows.map((item, idx) => {
                                const entityId = String(item.entity_id ?? item.data?.id ?? idx);
                                const title = String(item.title || item.data?.title || 'Video Lecture').trim();
                                const d = item.data || {};
                                const thumb = normalizeExternalUrl(String(d.thumbnail || ''));
                                const durReadable = formatDurationBadge(d.duration);
                                const durClock = formatClockDuration(d.duration);
                                const dateFull = formatCreatedDate(d.created_at || item.created_at);
                                const isResolving = resolvingMediaId === entityId;
                                const liveDocId = selectedBatch
                                  ? buildNtLiveVideoDocId(selectedBatch.id, entityId)
                                  : '';
                                const isMarkedLive = Boolean(liveDocId && adminLiveDocIds.has(liveDocId));
                                const isToggling = togglingLiveId === entityId;

                                return (
                                  <div
                                    key={`lecture-row-${entityId}`}
                                    role="button"
                                    tabIndex={0}
                                    onClick={() => void handleOpenMediaItem(item, isMarkedLive)}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter' || e.key === ' ') {
                                        e.preventDefault();
                                        void handleOpenMediaItem(item, isMarkedLive);
                                      }
                                    }}
                                    className="group w-full rounded-2xl bg-[#14151e] hover:bg-[#232014] border border-white/[0.14] hover:border-[#947d2a] px-4 py-3 flex items-center justify-between gap-3.5 text-left transition-all cursor-pointer"
                                  >
                                    <div className="flex items-center gap-3.5 min-w-0 flex-1">
                                      {thumb ? (
                                        <div className="relative w-28 sm:w-32 aspect-video rounded-lg overflow-hidden bg-[#0d0e15] border border-white/[0.12] shrink-0">
                                          <img
                                            src={thumb}
                                            alt={title}
                                            referrerPolicy="no-referrer"
                                            className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
                                          />
                                          <div className="absolute inset-0 bg-black/20 flex items-center justify-center opacity-85 group-hover:opacity-100 transition-opacity">
                                            <div className="w-7 h-7 rounded-full bg-black/70 border border-white/25 text-white flex items-center justify-center">
                                              {isResolving ? (
                                                <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />
                                              ) : (
                                                <Play className="w-3 h-3 ml-0.5 fill-current" />
                                              )}
                                            </div>
                                          </div>
                                          {Number(d.duration || 0) > 0 && (
                                            <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-black/85 text-[10px] font-bold text-white tabular-nums">
                                              {durReadable !== 'Video' ? durReadable : durClock}
                                            </span>
                                          )}
                                        </div>
                                      ) : (
                                        <div className="w-12 h-11 rounded-xl bg-[#271d0f] border border-[#947d2a]/50 text-amber-400 flex items-center justify-center shrink-0">
                                          {isResolving ? (
                                            <Loader2 className="w-4 h-4 animate-spin" />
                                          ) : (
                                            <Play className="w-4 h-4 ml-0.5 fill-current" />
                                          )}
                                        </div>
                                      )}

                                      <div className="min-w-0 flex-1 space-y-1.5">
                                        <h3 className="font-sans-ui text-sm sm:text-[15px] font-bold text-white leading-snug line-clamp-2 group-hover:text-amber-200 transition-colors">
                                          {title}
                                        </h3>

                                        <div className="flex flex-wrap items-center gap-2 text-[11px] tabular-nums">
                                          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-500/12 border border-amber-400/30 text-amber-300 font-semibold">
                                            <Clock className="w-3 h-3 shrink-0" />
                                            <span>{durReadable}</span>
                                          </span>

                                          {dateFull && (
                                            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-white/[0.05] border border-white/[0.1] text-zinc-300 font-medium">
                                              <Calendar className="w-3 h-3 text-zinc-400 shrink-0" />
                                              <span>{dateFull}</span>
                                            </span>
                                          )}

                                          {isMarkedLive && (
                                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-500/15 border border-rose-500/30 text-[10px] font-extrabold text-rose-400 uppercase tracking-wide">
                                              <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-pulse" />
                                              LIVE
                                            </span>
                                          )}
                                        </div>
                                      </div>
                                    </div>

                                    <div className="flex items-center gap-2.5 shrink-0">
                                      {isAdmin && (
                                        <button
                                          type="button"
                                          disabled={isToggling}
                                          onClick={(e) => void handleToggleAdminLive(e, item, isMarkedLive)}
                                          title={
                                            isMarkedLive
                                              ? 'Remove from Live Section'
                                              : 'Mark as Live'
                                          }
                                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10px] font-extrabold border transition-colors cursor-pointer ${
                                            isMarkedLive
                                              ? 'bg-rose-600 border-rose-400 text-white'
                                              : 'bg-black/60 hover:bg-black border-white/20 text-zinc-300'
                                          }`}
                                        >
                                          {isToggling ? (
                                            <Loader2 className="w-3 h-3 animate-spin" />
                                          ) : (
                                            <span>{isMarkedLive ? 'LIVE ON' : '+ LIVE'}</span>
                                          )}
                                        </button>
                                      )}
                                      <span className="w-9 h-9 rounded-lg bg-[#1d1f29] border border-white/[0.15] text-zinc-300 group-hover:bg-[#3a3014] group-hover:border-[#947d2a] group-hover:text-amber-400 flex items-center justify-center shrink-0 transition-colors">
                                        <ChevronRight className="w-4 h-4" />
                                      </span>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })()}

                    {/* Full Content Pagination (Load More + Status Counter) */}
                    {(contentHasMore || contentItems.length > 0) && (
                      <div className="flex flex-col items-center gap-2 pt-3">
                        {contentHasMore && activeCourseTab?.tab_id !== undefined && (
                          <button
                            type="button"
                            disabled={contentLoadingMore}
                            onClick={() => {
                              const currentFolder = folderStack[folderStack.length - 1]?.id || '0';
                              void loadFolderContent(
                                selectedBatch.id,
                                activeCourseTab.tab_id!,
                                currentFolder,
                                contentPage + 1,
                                true
                              );
                            }}
                            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#8b5cf6] to-[#ec4899] hover:brightness-110 disabled:opacity-60 text-xs font-sans-ui font-bold text-white cursor-pointer shadow"
                          >
                            {contentLoadingMore ? (
                              <>
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                Loading Page {contentPage + 1}...
                              </>
                            ) : (
                              <>Load More (Page {contentPage + 1})</>
                            )}
                          </button>
                        )}
                        <p className="text-[11px] text-zinc-400 tabular-nums">
                          {contentTotal !== null
                            ? `Showing ${contentItems.length} of ${contentTotal} items`
                            : `Showing ${contentItems.length} items (Page ${contentPage})`}
                        </p>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        )}
      </main>

      {/* ================= ORIGINAL PDF / DPP / NOTES VIEWER MODAL ================= */}
      <AnimatePresence>
        {activePdf && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 backdrop-blur-md p-2 sm:p-4"
            role="dialog"
            aria-modal="true"
            aria-label={activePdf.title}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={{ duration: 0.2, ease: EASE_SMOOTH }}
              className="w-full max-w-5xl h-[90vh] rounded-2xl bg-[#14151e] border border-white/[0.15] overflow-hidden shadow-2xl flex flex-col"
            >
              <div className="flex flex-wrap items-center justify-between gap-3 px-4 sm:px-5 py-3 border-b border-white/[0.08] bg-[#101119]">
                <div className="min-w-0">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-amber-400">
                    {brandName || 'SHADOW STUDY'} · PDF / DPP
                  </span>
                  <h3 className="font-sans-ui text-sm sm:text-base font-bold text-white truncate">
                    {activePdf.title}
                  </h3>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={downloadingMediaId === 'modal-pdf'}
                    onClick={() => void handleDownloadActivePdf()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-gradient-to-r from-[#8b5cf6] to-[#ec4899] hover:brightness-110 disabled:opacity-60 text-white text-xs font-sans-ui font-bold cursor-pointer whitespace-nowrap"
                  >
                    {downloadingMediaId === 'modal-pdf' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Download className="w-3.5 h-3.5" />
                    )}
                    <span>{downloadingMediaId === 'modal-pdf' ? 'Downloading...' : 'Download'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setActivePdf(null)}
                    className="w-8 h-8 rounded-lg flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/[0.08] cursor-pointer"
                    aria-label="Close PDF viewer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <iframe
                src={activePdf.fileUrl}
                title={activePdf.title}
                className="flex-1 w-full bg-white"
              />
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ================= FULLSCREEN LANDSCAPE VIDEO PLAYER ================= */}
      <AnimatePresence>
        {activeVideo && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            ref={playerContainerRef}
            onMouseMove={resetControlsAutoHide}
            onTouchStart={() => {
              resetControlsAutoHide();
              if (!document.fullscreenElement) {
                void enterFullscreenAndLandscape(playerContainerRef.current, videoElRef.current);
              }
            }}
            className="fixed inset-0 z-50 bg-black flex flex-col justify-center overflow-hidden select-none"
            role="dialog"
            aria-modal="true"
            aria-label={activeVideo.title}
          >
            {activeYoutubeId ? (
              <div className="relative w-full h-full bg-black">
                <div className="absolute inset-x-0 top-0 z-20 flex items-center justify-between gap-3 px-4 py-3 bg-gradient-to-b from-black/85 via-black/45 to-transparent">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <button
                      type="button"
                      onClick={handleCloseVideoPlayer}
                      className="w-9 h-9 rounded-full bg-white/15 hover:bg-white/25 backdrop-blur-md flex items-center justify-center text-white shrink-0 cursor-pointer"
                      aria-label="Back"
                    >
                      <ArrowLeft className="w-4 h-4" />
                    </button>
                    <h3 className="text-sm sm:text-base font-bold text-white truncate">
                      {activeVideo.title}
                    </h3>
                    {activeVideo.isLive && (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-rose-600/90 text-[10px] font-extrabold text-white shrink-0">
                        <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                        LIVE
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={downloadingMediaId === 'modal-video'}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleDownloadActiveVideo();
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#282012]/90 hover:bg-[#382d18] border border-amber-400/50 backdrop-blur-md text-xs font-bold text-amber-200 cursor-pointer shrink-0 transition-colors disabled:opacity-60"
                      title="Download Video"
                      aria-label="Download Video"
                    >
                      {downloadingMediaId === 'modal-video' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Download className="w-3.5 h-3.5" />
                      )}
                      <span className="hidden sm:inline">Download</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setCommentsOpen((v) => !v)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full backdrop-blur-md text-xs font-semibold cursor-pointer shrink-0 transition-colors ${
                        commentsOpen
                          ? 'bg-gradient-to-r from-[#8b5cf6] to-[#ec4899] text-white font-bold'
                          : 'bg-white/15 hover:bg-white/25 text-white'
                      }`}
                      title="Comments"
                      aria-label="Toggle Comments"
                    >
                      <MessageSquare className="w-3.5 h-3.5" />
                      <span>Comments</span>
                      {videoCommentsCount > 0 && (
                        <span className="px-1.5 py-0.5 rounded-full bg-black/25 text-[10px] font-bold tabular-nums">
                          {videoCommentsCount}
                        </span>
                      )}
                    </button>
                  </div>
                </div>
                <iframe
                  src={`https://www.youtube.com/embed/${activeYoutubeId}?autoplay=1&rel=0&playsinline=1`}
                  title={activeVideo.title}
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                  referrerPolicy="strict-origin-when-cross-origin"
                  allowFullScreen
                  className="w-full h-full"
                />
              </div>
            ) : (
              <div className="relative w-full h-full bg-black flex items-center justify-center overflow-hidden">
                <video
                  ref={videoElRef}
                  autoPlay
                  playsInline
                  controlsList="nodownload noplaybackrate"
                  onContextMenu={(e) => e.preventDefault()}
                  poster={activeVideo.thumbnail || undefined}
                  onClick={() => {
                    if (isPlayerLocked) {
                      resetControlsAutoHide();
                      return;
                    }
                    togglePlayPause();
                  }}
                  onLoadedData={() => {
                    setPlayerLoading(false);
                    setPlayerError('');
                  }}
                  onCanPlay={() => {
                    setPlayerLoading(false);
                    setPlayerError('');
                  }}
                  onPlaying={() => {
                    setPlayerLoading(false);
                    setPlayerError('');
                  }}
                  onError={() => {
                    if (hlsInstanceRef.current || shakaInstanceRef.current) return;
                    if (!forceProxyStream && activeVideo && /^https?:\/\//i.test(activeVideo.fileUrl)) {
                      setForceProxyStream(true);
                      return;
                    }
                    setPlayerLoading(false);
                    setPlayerError('Could not load video stream. Tap Retry Stream.');
                  }}
                  onPlay={(e) => {
                    e.currentTarget.playbackRate = playbackRate;
                    setIsPlaying(true);
                    setPlayerLoading(false);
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
                    if (restoredForUrlRef.current !== activeVideo.fileUrl) {
                      restoredForUrlRef.current = activeVideo.fileUrl;
                      const saved =
                        readProgressMap()[activeVideo.fileUrl] || activeVideo.lastWatchedSeconds || 0;
                      if (saved > 5 && (!dur || saved < dur - 12)) {
                        el.currentTime = saved;
                        setCurrentTime(saved);
                        setResumedBanner(`Resumed from ${formatPlayerTime(saved)}`);
                        window.setTimeout(() => setResumedBanner(''), 3200);
                      }
                    }
                  }}
                  onTimeUpdate={(e) => {
                    const el = e.currentTarget;
                    const cur = el.currentTime;
                    const dur = el.duration || 0;
                    setCurrentTime(cur);
                    if (dur > 0) setDuration(dur);
                    try {
                      if (el.buffered.length > 0 && dur > 0) {
                        setBufferedPct(Math.min(100, (el.buffered.end(el.buffered.length - 1) / dur) * 100));
                      }
                    } catch {
                      // ignore
                    }
                    const nowMs = Date.now();
                    if (nowMs - lastProgressSaveRef.current > 2500) {
                      lastProgressSaveRef.current = nowMs;
                      saveProgress(activeVideo.fileUrl, cur, dur);
                    }
                  }}
                  className={`w-full h-full cursor-pointer ${
                    videoFitMode === 'cover' ? 'object-cover' : 'object-contain'
                  }`}
                />

                {/* Top Overlay Bar: Back + Title + LIVE pill | Download + Contain/Cover + Lock */}
                {!isPlayerLocked && (
                  <div
                    className={`absolute inset-x-0 top-0 z-20 flex items-center justify-between gap-3 px-3 sm:px-5 py-3 bg-gradient-to-b from-black/85 via-black/45 to-transparent transition-opacity duration-200 ${
                      controlsVisible || !isPlaying || downloadingMediaId === 'modal-video'
                        ? 'opacity-100'
                        : 'opacity-0 pointer-events-none'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <button
                        type="button"
                        onClick={handleCloseVideoPlayer}
                        className="w-9 h-9 rounded-full bg-white/15 hover:bg-white/25 backdrop-blur-md flex items-center justify-center text-white shrink-0 cursor-pointer"
                        aria-label="Close player"
                      >
                        <ArrowLeft className="w-4 h-4" />
                      </button>
                      <h3 className="text-sm sm:text-base font-bold text-white truncate">
                        {activeVideo.title}
                      </h3>
                      {activeVideo.isLive && (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-rose-600/90 text-[10px] font-extrabold text-white shrink-0">
                          <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                          LIVE
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={downloadingMediaId === 'modal-video'}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleDownloadActiveVideo();
                        }}
                        onTouchStart={(e) => e.stopPropagation()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#282012]/90 hover:bg-[#382d18] border border-amber-400/50 backdrop-blur-md text-xs font-bold text-amber-200 cursor-pointer disabled:opacity-95 transition-colors tabular-nums"
                        title="Download Video"
                        aria-label="Download Video"
                      >
                        {downloadingMediaId === 'modal-video' ? (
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

                      <button
                        type="button"
                        onClick={() =>
                          setVideoFitMode((m) => (m === 'contain' ? 'cover' : 'contain'))
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/15 hover:bg-white/25 backdrop-blur-md text-xs font-semibold text-white cursor-pointer"
                        title="Toggle Video Fit"
                      >
                        <ZoomIn className="w-3.5 h-3.5" />
                        <span>{videoFitMode === 'cover' ? 'Cover' : 'Contain'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setIsPlayerLocked(true);
                          setSettingsMenuOpen(false);
                        }}
                        className="w-9 h-9 rounded-full bg-white/15 hover:bg-white/25 backdrop-blur-md flex items-center justify-center text-white cursor-pointer"
                        title="Lock Screen Controls"
                        aria-label="Lock Screen Controls"
                      >
                        <Lock className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                )}

                {/* Screen Locked Floating Unlock Button */}
                {isPlayerLocked && controlsVisible && (
                  <button
                    type="button"
                    onClick={() => setIsPlayerLocked(false)}
                    className="absolute top-4 right-4 z-30 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-black/75 border border-white/25 text-xs font-bold text-white backdrop-blur-md cursor-pointer"
                  >
                    <Unlock className="w-3.5 h-3.5 text-amber-400" />
                    <span>Unlock</span>
                  </button>
                )}

                {playerLoading && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/65 pointer-events-none gap-2">
                    <Loader2 className="w-9 h-9 text-amber-400 animate-spin" />
                    <span className="text-xs text-zinc-300">Loading stream...</span>
                  </div>
                )}

                {resumedBanner && (
                  <div className="absolute top-16 left-4 px-3 py-1.5 rounded-lg bg-black/80 border border-amber-400/45 text-xs font-medium text-amber-300 flex items-center gap-1.5 pointer-events-none z-20">
                    <Clock className="w-3.5 h-3.5" />
                    {resumedBanner}
                  </div>
                )}

                {playerError && (
                  <div className="absolute top-16 inset-x-4 sm:inset-x-auto sm:left-1/2 sm:-translate-x-1/2 z-30 px-4 py-2.5 rounded-xl bg-rose-950/95 border border-rose-500/45 text-xs text-rose-200 flex items-center justify-center gap-3 shadow-xl">
                    <span>{playerError}</span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setPlayerError('');
                        setPlayerLoading(true);
                        setPlayerReloadNonce((n) => n + 1);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500/25 hover:bg-amber-500/40 border border-amber-400/45 text-amber-200 font-bold cursor-pointer shrink-0"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>Retry Stream</span>
                    </button>
                  </div>
                )}

                {!playerLoading && !isPlaying && !isPlayerLocked && (
                  <button
                    type="button"
                    onClick={togglePlayPause}
                    aria-label="Play video"
                    className="absolute inset-0 m-auto w-16 h-16 rounded-full bg-gradient-to-r from-[#8b5cf6] via-[#c048c0] to-[#fb7185] hover:brightness-110 text-white flex items-center justify-center shadow-[0_0_28px_rgba(139,92,246,0.55)] transition-transform hover:scale-105 cursor-pointer z-10"
                  >
                    <Play className="w-7 h-7 ml-0.5 fill-current" />
                  </button>
                )}

                {/* Bottom Overlay Bar (Gradient Seekbar + ↺ START + ● LIVE + Transport Controls) */}
                {!isPlayerLocked && (
                  <div
                    className={`absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/95 via-black/75 to-transparent pt-10 pb-3.5 px-3 sm:px-5 space-y-2.5 transition-opacity duration-200 ${
                      controlsVisible || !isPlaying ? 'opacity-100' : 'opacity-0 pointer-events-none'
                    }`}
                  >
                    {/* Row 1: Timestamp + Glowing Seekbar + START + LIVE */}
                    <div className="flex items-center gap-2.5 sm:gap-3">
                      <span className="text-xs font-mono font-semibold text-white tabular-nums shrink-0">
                        {formatPlayerTime(currentTime)}
                        {!activeVideo.isLive && duration > 0
                          ? ` / ${formatPlayerTime(duration)}`
                          : ''}
                      </span>

                      <div className="relative flex-1 h-5 flex items-center cursor-pointer">
                        <div className="w-full h-2 rounded-full bg-white/20 overflow-hidden relative">
                          <div
                            className="absolute inset-y-0 left-0 bg-white/30 rounded-full"
                            style={{ width: `${bufferedPct}%` }}
                          />
                          <div
                            className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-[#8b5cf6] via-[#ec4899] to-[#f59e0b] shadow-[0_0_14px_rgba(236,72,153,0.75)]"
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
                            if (videoElRef.current) videoElRef.current.currentTime = target;
                            resetControlsAutoHide();
                          }}
                          aria-label="Seek timeline"
                          className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                        />
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          if (videoElRef.current) {
                            videoElRef.current.currentTime = 0;
                            setCurrentTime(0);
                            void videoElRef.current.play().catch(() => {});
                          }
                          resetControlsAutoHide();
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-amber-500/45 bg-[#282012]/90 hover:bg-[#382d18] text-[11px] font-bold text-amber-300 tracking-wide shrink-0 cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>START</span>
                      </button>

                      {activeVideo.isLive && (
                        <button
                          type="button"
                          onClick={() => {
                            const el = videoElRef.current;
                            if (el) {
                              const liveEdge =
                                Number.isFinite(el.duration) && el.duration > 0
                                  ? Math.max(0, el.duration - 1)
                                  : el.seekable && el.seekable.length > 0
                                    ? el.seekable.end(el.seekable.length - 1)
                                    : el.currentTime;
                              el.currentTime = liveEdge;
                              setCurrentTime(liveEdge);
                              void el.play().catch(() => {});
                            }
                            resetControlsAutoHide();
                          }}
                          className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md text-[11px] font-extrabold text-rose-400 hover:text-rose-300 tracking-wide shrink-0 cursor-pointer"
                        >
                          <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-pulse" />
                          <span>LIVE</span>
                        </button>
                      )}
                    </div>

                    {/* Row 2: Rewind 10s, Play/Pause, Forward 10s, Volume | PiP, Settings, Fullscreen */}
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 sm:gap-3">
                        <button
                          type="button"
                          onClick={() => seekBy(-10)}
                          className="w-9 h-9 rounded-full hover:bg-white/15 flex items-center justify-center text-white cursor-pointer"
                          title="Rewind 10 seconds"
                          aria-label="Rewind 10 seconds"
                        >
                          <RotateCcw className="w-5 h-5" />
                        </button>

                        <button
                          type="button"
                          onClick={togglePlayPause}
                          className="w-11 h-11 rounded-full bg-gradient-to-r from-[#8b5cf6] to-[#ec4899] hover:brightness-110 text-white flex items-center justify-center shadow-[0_0_18px_rgba(139,92,246,0.5)] cursor-pointer transition-transform active:scale-95"
                          aria-label={isPlaying ? 'Pause' : 'Play'}
                        >
                          {isPlaying ? (
                            <Pause className="w-5 h-5 fill-current" />
                          ) : (
                            <Play className="w-5 h-5 ml-0.5 fill-current" />
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => seekBy(10)}
                          className="w-9 h-9 rounded-full hover:bg-white/15 flex items-center justify-center text-white cursor-pointer"
                          title="Forward 10 seconds"
                          aria-label="Forward 10 seconds"
                        >
                          <RotateCw className="w-5 h-5" />
                        </button>

                        <div className="flex items-center gap-1.5 ml-1">
                          <button
                            type="button"
                            onClick={() => {
                              if (videoElRef.current) {
                                const next = !isMuted;
                                videoElRef.current.muted = next;
                                setIsMuted(next);
                              }
                            }}
                            className="w-8 h-8 rounded-lg hover:bg-white/15 flex items-center justify-center text-white cursor-pointer"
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
                              const v = Number(e.target.value);
                              setVolume(v);
                              setIsMuted(v === 0);
                              if (videoElRef.current) {
                                videoElRef.current.volume = v;
                                videoElRef.current.muted = v === 0;
                              }
                            }}
                            aria-label="Volume"
                            className="w-14 sm:w-20 accent-[#f59e0b] cursor-pointer"
                          />
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 sm:gap-2">
                        <button
                          type="button"
                          onClick={() => void togglePip()}
                          className="w-9 h-9 rounded-lg hover:bg-white/15 flex items-center justify-center text-white cursor-pointer"
                          title="Picture in Picture"
                          aria-label="Picture in Picture"
                        >
                          <PictureInPicture2 className="w-4 h-4" />
                        </button>

                        {/* Comments Button beside Settings */}
                        <button
                          type="button"
                          onClick={() => {
                            setSettingsMenuOpen(false);
                            setCommentsOpen((v) => !v);
                          }}
                          className={`relative h-9 px-2.5 rounded-lg inline-flex items-center gap-1.5 text-xs font-semibold cursor-pointer transition-colors ${
                            commentsOpen
                              ? 'bg-gradient-to-r from-[#8b5cf6] to-[#ec4899] text-white font-bold'
                              : 'hover:bg-white/15 text-white'
                          }`}
                          title="Comments"
                          aria-label="Video Comments"
                        >
                          <MessageSquare className="w-4 h-4" />
                          <span className="hidden sm:inline">Comments</span>
                          {videoCommentsCount > 0 && (
                            <span
                              className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold tabular-nums ${
                                commentsOpen
                                  ? 'bg-white/20 text-white'
                                  : 'bg-amber-400 text-zinc-950'
                              }`}
                            >
                              {videoCommentsCount}
                            </span>
                          )}
                        </button>

                        {/* Settings Gear: Quality & Playback Speed Popup */}
                        <div className="relative">
                          <button
                            type="button"
                            onClick={() => {
                              setCommentsOpen(false);
                              setSettingsMenuOpen((v) => !v);
                            }}
                            className="w-9 h-9 rounded-lg hover:bg-white/15 flex items-center justify-center text-white cursor-pointer"
                            title="Quality & Speed Settings"
                            aria-label="Quality & Speed Settings"
                          >
                            <Settings className="w-4 h-4" />
                          </button>
                          {settingsMenuOpen && (
                            <div className="absolute right-0 bottom-11 w-48 rounded-xl bg-[#14151e] border border-white/15 shadow-2xl p-2 space-y-2 z-30">
                              <div>
                                <p className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                                  Speed ({playbackRate}x)
                                </p>
                                <div className="grid grid-cols-4 gap-1 px-1">
                                  {[0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3].map((r) => (
                                    <button
                                      key={r}
                                      type="button"
                                      onClick={() => {
                                        setPlaybackRate(r);
                                        if (videoElRef.current) videoElRef.current.playbackRate = r;
                                      }}
                                      className={`py-1 rounded text-[11px] font-semibold cursor-pointer ${
                                        playbackRate === r
                                          ? 'bg-gradient-to-r from-[#8b5cf6] to-[#ec4899] text-white font-bold'
                                          : 'text-zinc-200 hover:bg-white/10'
                                      }`}
                                    >
                                      {r}x
                                    </button>
                                  ))}
                                </div>
                              </div>

                              {qualityOptions.length > 0 && (
                                <div className="border-t border-white/10 pt-1.5">
                                  <p className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                                    Quality ({selectedQualityLabel})
                                  </p>
                                  <div className="max-h-36 overflow-y-auto space-y-0.5">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        if (hlsInstanceRef.current) {
                                          hlsInstanceRef.current.currentLevel = -1;
                                        }
                                        shakaInstanceRef.current?.configure?.({ abr: { enabled: true } });
                                        setSelectedQualityLabel('Auto');
                                        setSettingsMenuOpen(false);
                                      }}
                                      className={`w-full text-left px-2 py-1 rounded text-xs cursor-pointer ${
                                        selectedQualityLabel === 'Auto'
                                          ? 'bg-gradient-to-r from-[#8b5cf6] to-[#ec4899] text-white font-bold'
                                          : 'text-zinc-200 hover:bg-white/10'
                                      }`}
                                    >
                                      Auto
                                    </button>
                                    {qualityOptions.map((opt) => (
                                      <button
                                        key={opt.label}
                                        type="button"
                                        onClick={() => {
                                          const hlsTrack = opt.track as { hlsLevelIndex?: number } | undefined;
                                          if (
                                            hlsInstanceRef.current &&
                                            typeof hlsTrack?.hlsLevelIndex === 'number'
                                          ) {
                                            hlsInstanceRef.current.currentLevel = hlsTrack.hlsLevelIndex;
                                          } else {
                                            const pl = shakaInstanceRef.current;
                                            if (pl) {
                                              pl.configure({ abr: { enabled: false } });
                                              pl.selectVariantTrack(opt.track, true);
                                            }
                                          }
                                          setSelectedQualityLabel(opt.label);
                                          setSettingsMenuOpen(false);
                                        }}
                                        className={`w-full text-left px-2 py-1 rounded text-xs cursor-pointer ${
                                          selectedQualityLabel === opt.label
                                            ? 'bg-gradient-to-r from-[#8b5cf6] to-[#ec4899] text-white font-bold'
                                            : 'text-zinc-200 hover:bg-white/10'
                                        }`}
                                      >
                                        {opt.label}
                                      </button>
                                    ))}
                                  </div>
                                </div>
                              )}
                            </div>
                          )}
                        </div>

                        <button
                          type="button"
                          onClick={() => void toggleFullscreen()}
                          className="w-9 h-9 rounded-lg hover:bg-white/15 flex items-center justify-center text-white cursor-pointer"
                          title="Fullscreen"
                          aria-label="Toggle Fullscreen"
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
                )}
              </div>
            )}

            <VideoCommentsPanel
              open={commentsOpen}
              videoKey={activeVideoCommentKey}
              videoTitle={activeVideo.title}
              defaultAuthorName={enteredStudentName}
              isAdmin={isAdmin}
              accent="amber"
              onCountChange={setVideoCommentsCount}
              onClose={() => setCommentsOpen(false)}
            />
          </motion.div>
        )}
      </AnimatePresence>

      {/* ================= STUDENT VERIFICATION MODAL ================= */}
      <AnimatePresence>
        {verifyModalOpen && pendingTarget && (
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
              className="w-full max-w-md rounded-2xl bg-[#14151e] border border-amber-500/40 shadow-2xl overflow-hidden"
            >
              <div className="px-5 py-4 border-b border-white/[0.08] bg-[#101119] flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-[#282012] border border-[#b47a1c]/60 flex items-center justify-center text-amber-400 shrink-0">
                    <Lock className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-sans-ui text-sm font-bold text-white truncate">Student Verification</h3>
                    <p className="text-[11px] text-zinc-400 truncate">
                      Valid for {formatDurationLabel(verificationSettings.durationMinutes)} once verified
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setVerifyModalOpen(false);
                    setPendingTarget(null);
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
                  <span className="text-zinc-500">Protected Item: </span>
                  <span className="font-semibold text-white">{pendingTarget.label}</span>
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
                    className="w-full h-11 rounded-xl bg-[#0e0f17] border border-white/12 focus:border-amber-400/70 focus:outline-none px-3.5 text-sm text-white"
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
                      className="w-full h-11 rounded-xl bg-[#0e0f17] border border-white/12 focus:border-amber-400/70 focus:outline-none pl-3.5 pr-10 text-sm text-white"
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
                      setPendingTarget(null);
                    }}
                    className="h-10 px-4 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-xs font-semibold text-zinc-300 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={verifySubmitting}
                    className="h-10 px-5 rounded-xl bg-gradient-to-r from-[#8b5cf6] to-[#ec4899] hover:brightness-110 disabled:opacity-60 text-white text-xs font-sans-ui font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {verifySubmitting ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        Verifying...
                      </>
                    ) : (
                      <>
                        <ShieldCheck className="w-3.5 h-3.5" />
                        {pendingTarget.kind === 'media' && pendingTarget.mode === 'download'
                          ? 'Verify & Download'
                          : 'Verify & Open'}
                      </>
                    )}
                  </button>
                </div>
              </div>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ================= ONLINE TEST MODAL (INSTRUCTIONS / ATTEMPT / RESULT / SOLUTIONS) ================= */}
      <AnimatePresence>
        {testModalMode !== 'closed' && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 backdrop-blur-md p-3 sm:p-5"
            role="dialog"
            aria-modal="true"
            aria-label={activeTestTitle}
          >
            <div className="w-full max-w-4xl max-h-[90vh] rounded-2xl bg-[#14151e] border border-white/[0.15] overflow-hidden shadow-2xl flex flex-col">
              <div className="px-5 py-3.5 border-b border-white/[0.08] bg-[#101119] flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-amber-400">
                    {brandName || 'SHADOW STUDY'} · PRACTICE TEST
                  </span>
                  <h3 className="font-sans-ui text-sm sm:text-base font-bold text-white truncate">
                    {activeTestTitle}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setTestModalMode('closed')}
                  className="w-8 h-8 rounded-lg flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/[0.08] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-5 space-y-4">
                {testModalMode === 'instructions' && (
                  <div className="space-y-4">
                    {testDurationSec > 0 && (
                      <p className="text-xs font-semibold text-amber-400">
                        Duration: {formatDurationBadge(testDurationSec)}
                      </p>
                    )}
                    <div
                      className="prose prose-invert prose-sm max-w-none text-zinc-300"
                      dangerouslySetInnerHTML={{ __html: testInstructionsHtml }}
                    />
                    <button
                      type="button"
                      disabled={testBusy}
                      onClick={() => void handleStartTest()}
                      className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#8b5cf6] to-[#ec4899] hover:brightness-110 disabled:opacity-60 text-xs font-sans-ui font-bold text-white cursor-pointer"
                    >
                      {testBusy ? 'Loading Questions...' : 'Start Practice Test →'}
                    </button>
                  </div>
                )}

                {testModalMode === 'active' && (
                  <div className="space-y-5">
                    {testSections.map((sec, sIdx) => {
                      const subs = sec.sub_sections?.length
                        ? sec.sub_sections
                        : [{ section_name: sec.section_name, questions: sec.questions || [] }];
                      return (
                        <div key={`${sec.section_name}-${sIdx}`} className="space-y-3">
                          <h4 className="font-sans-ui text-xs font-bold uppercase tracking-wider text-amber-400">
                            {sec.section_name}
                          </h4>
                          {subs.map((sub, subIdx) =>
                            (sub.questions || []).map((q, qIdx) => {
                              const langObj =
                                q.languages?.english ||
                                Object.values(q.languages || {})[0] ||
                                {};
                              const selected = testResponses[q.question_group_id] || [];
                              return (
                                <div
                                  key={`${subIdx}-${q.question_group_id}-${qIdx}`}
                                  className="rounded-xl bg-[#101119] border border-white/[0.08] p-4 space-y-3"
                                >
                                  <div
                                    className="text-sm text-white leading-relaxed"
                                    dangerouslySetInnerHTML={{
                                      __html: sanitizeRichHtml(langObj.question_text || ''),
                                    }}
                                  />
                                  <div className="space-y-1.5">
                                    {(
                                      [
                                        'option_a',
                                        'option_b',
                                        'option_c',
                                        'option_d',
                                        'option_e',
                                      ] as const
                                    ).map((optKey) => {
                                      const optHtml = langObj[optKey];
                                      if (!optHtml) return null;
                                      const active = selected.includes(optKey);
                                      return (
                                        <button
                                          key={optKey}
                                          type="button"
                                          onClick={() =>
                                            setTestResponses((prev) => ({
                                              ...prev,
                                              [q.question_group_id]: [optKey],
                                            }))
                                          }
                                          className={`w-full text-left px-3.5 py-2.5 rounded-lg border text-xs transition-colors cursor-pointer ${
                                            active
                                              ? 'bg-[#282012] border-amber-400 text-white font-semibold'
                                              : 'bg-white/[0.03] border-white/[0.08] text-zinc-300 hover:bg-white/[0.07]'
                                          }`}
                                        >
                                          <span
                                            dangerouslySetInnerHTML={{
                                              __html: sanitizeRichHtml(optHtml),
                                            }}
                                          />
                                        </button>
                                      );
                                    })}
                                  </div>
                                </div>
                              );
                            })
                          )}
                        </div>
                      );
                    })}
                    <div className="pt-2 flex justify-end">
                      <button
                        type="button"
                        disabled={testBusy}
                        onClick={() => void handleSubmitTest()}
                        className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#8b5cf6] to-[#ec4899] hover:brightness-110 text-white text-xs font-sans-ui font-bold cursor-pointer"
                      >
                        {testBusy ? 'Submitting...' : 'Submit Test'}
                      </button>
                    </div>
                  </div>
                )}

                {testModalMode === 'result' && (
                  <div className="space-y-4">
                    {(() => {
                      const perf = (testResultData?.performance_summary || {}) as Record<
                        string,
                        unknown
                      >;
                      return (
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                          <div className="rounded-xl bg-[#101119] border border-white/[0.08] p-4">
                            <p className="text-[11px] text-zinc-400">Score</p>
                            <p className="text-lg font-extrabold text-white mt-1 tabular-nums">
                              {String(perf.score ?? 0)} / {String(perf.max_marks ?? 0)}
                            </p>
                          </div>
                          <div className="rounded-xl bg-[#101119] border border-white/[0.08] p-4">
                            <p className="text-[11px] text-zinc-400">Accuracy</p>
                            <p className="text-lg font-extrabold text-amber-400 mt-1 tabular-nums">
                              {String(perf.percentage ?? 0)}%
                            </p>
                          </div>
                          <div className="rounded-xl bg-[#101119] border border-white/[0.08] p-4">
                            <p className="text-[11px] text-zinc-400">Correct</p>
                            <p className="text-lg font-extrabold text-emerald-400 mt-1 tabular-nums">
                              {String(perf.correct ?? 0)}
                            </p>
                          </div>
                          <div className="rounded-xl bg-[#101119] border border-white/[0.08] p-4">
                            <p className="text-[11px] text-zinc-400">Incorrect</p>
                            <p className="text-lg font-extrabold text-rose-400 mt-1 tabular-nums">
                              {String(perf.wrong ?? 0)}
                            </p>
                          </div>
                        </div>
                      );
                    })()}
                    <button
                      type="button"
                      disabled={testBusy}
                      onClick={() => void handleOpenSolutions()}
                      className="px-4 py-2 rounded-xl bg-gradient-to-r from-[#8b5cf6] to-[#ec4899] hover:brightness-110 text-white text-xs font-sans-ui font-bold cursor-pointer"
                    >
                      {testBusy ? 'Loading Solutions...' : 'View Solutions'}
                    </button>
                  </div>
                )}

                {testModalMode === 'solution' && (
                  <div className="space-y-4">
                    {testSolutionSections.map((sec, idx) => {
                      const subs = sec.sub_sections?.length
                        ? sec.sub_sections
                        : [{ section_name: sec.section_name, questions: sec.questions || [] }];
                      return subs.map((sub, subIdx) =>
                        (sub.questions || []).map((q, qIdx) => {
                          const langObj =
                            q.languages?.english ||
                            Object.values(q.languages || {})[0] ||
                            {};
                          return (
                            <div
                              key={`${idx}-${subIdx}-${qIdx}`}
                              className="rounded-xl bg-[#101119] border border-white/[0.08] p-4 space-y-2"
                            >
                              <div className="flex items-center justify-between text-xs">
                                <span className="font-bold text-amber-400">
                                  Q.{qIdx + 1}
                                </span>
                                <span className={q.isCorrect ? 'text-emerald-400' : 'text-rose-400'}>
                                  <CheckCircle2 className="w-3.5 h-3.5 inline mr-1" />
                                  {q.marks_awarded ?? 0} Marks
                                </span>
                              </div>
                              <div
                                className="text-sm text-white"
                                dangerouslySetInnerHTML={{
                                  __html: sanitizeRichHtml(langObj.question_text || ''),
                                }}
                              />
                              {langObj.explanation && (
                                <div
                                  className="rounded-lg bg-white/[0.04] p-3 text-xs text-zinc-300"
                                  dangerouslySetInnerHTML={{
                                    __html: sanitizeRichHtml(langObj.explanation),
                                  }}
                                />
                              )}
                            </div>
                          );
                        })
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <StudentNameEntryModal
        open={Boolean(pendingBatchForName)}
        appName="Next Topper"
        logoUrl={logoUrl}
        initialName={localStudentName || enteredStudentName}
        subtitle={
          pendingBatchForName
            ? `Enter your name below to open "${pendingBatchForName.title}" batch.`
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
          const targetBatch = pendingBatchForName;
          setPendingBatchForName(null);
          if (targetBatch) {
            void continueOpenBatchWithName(targetBatch, cleanName);
          }
        }}
      />

      {/* Toast Notice */}
      <AnimatePresence>
        {(toastMsg || mediaError) && (
          <motion.div
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 10 }}
            className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[70] px-4 py-2.5 rounded-full bg-[#14151e] border border-amber-400/45 text-xs font-medium text-amber-200 shadow-xl"
          >
            {toastMsg || mediaError}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
