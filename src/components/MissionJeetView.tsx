import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  BookOpen,
  Calendar,
  Check,
  ChevronRight,
  ClipboardCheck,
  Clock,
  Download,
  ExternalLink,
  FileText,
  Film,
  Folder,
  FolderOpen,
  GraduationCap,
  Layers,
  Loader2,
  Lock,
  Maximize,
  MessageSquare,
  Minimize,
  Pause,
  PictureInPicture2,
  Play,
  RotateCcw,
  RotateCw,
  Search,
  Settings,
  Unlock,
  Volume2,
  VolumeX,
  X,
  ZoomIn,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import Hls from 'hls.js';
import shaka from 'shaka-player/dist/shaka-player.compiled';
import {
  buildVideoCommentKey,
  formatClockDuration,
  normalizeExternalUrl,
} from '../types/portal';
import { AppThumbnail } from '../lib/defaultIcons';
import { downloadResourceFile, downloadVideoFile } from '../lib/downloadFile';
import {
  enterFullscreenAndLandscape,
  exitFullscreenAndLandscape,
} from '../lib/fullscreenLandscape';
import { CircularDownloadRing } from './CircularDownloadRing';
import { StudentNameEntryModal } from './StudentNameEntryModal';
import { VideoCommentsPanel } from './VideoCommentsPanel';
import { recordStudentActivity } from '../lib/portalStore';

const PRIMARY_NIG_API = '/api/nig';
const FALLBACK_WORKER_API = 'https://mjt.khatikgaurav38.workers.dev/';
const FALLBACK_COURSE_IDS = [140, 151, 152, 184, 185, 186, 200, 201, 203, 204, 250, 251, 107];
const SAVED_BATCHES_KEY = 'shadow_study_mj_saved_v1';
const VIDEO_PROGRESS_KEY = 'shadow_study_mj_progress_v1';
const EASE_SMOOTH: [number, number, number, number] = [0.16, 1, 0.3, 1];
const BATCHES_PER_PAGE = 12;
const ITEMS_PER_PAGE = 30;
const AUTO_SYNC_INTERVAL_MS = 180000;

interface MissionJeetViewProps {
  brandName: string;
  logoUrl: string;
  isAdmin: boolean;
  adminView?: boolean;
  studentName?: string;
  onStudentNameSet?: (name: string) => void;
  onBack: () => void;
}

export interface MjBatchItem {
  id: string;
  title: string;
  thumbnail: string;
  mrp: string;
  offerPrice: string;
  category: 'jee' | 'neet' | 'foundation' | 'test' | 'ncert' | 'other';
  isReleaseCourse: boolean;
  packageCount: number;
  packageIds: string[];
}

interface MjOverviewTab {
  title: string;
  type: 'overview' | 'content' | string;
  description?: string;
  data?: Array<{
    layout_type?: string;
    layout_title?: string;
    layout_data?: Array<Record<string, unknown>>;
  }>;
}

interface MjContentCounts {
  pdf?: { free?: number; paid?: number };
  test?: { free?: number; paid?: number };
  video?: { free?: number; paid?: number };
  folders?: { total?: number; direct?: number };
}

interface MjDownloadVariant {
  title: string;
  url: string;
}

interface MjContentData {
  id?: string | number;
  title?: string;
  test_name?: string;
  type?: string;
  vdc_id?: string | null;
  file_type?: number;
  content_type?: number;
  video_type?: number;
  duration?: string | number;
  file_url?: string;
  thumbnail?: string;
  created_at?: string | number;
  is_download?: number;
  is_live?: number | boolean;
  is_locked?: number | boolean;
  is_purchased?: number | boolean;
  download_urls?: string | MjDownloadVariant[] | null;
  dynamic_link?: string;
  schedule_start_time?: string | number;
  schedule_end_time?: string | number;
  result_specific_time?: string | number;
  is_practice_enabled?: number;
  enable_re_attempts?: number;
  is_submitted?: number;
  syllabus_url?: string | null;
  content_counts?: MjContentCounts;
}

export interface MjContentItem {
  type: 'folder' | 'file' | 'test' | string;
  course_id?: string | number;
  parent_id?: string | number;
  entity_id?: string | number;
  title?: string;
  created_at?: string | number;
  data?: MjContentData;
}

interface VideoOptionEntry {
  id: string;
  label: string;
  kind: 'stream' | 'download';
  url: string;
}

interface ActivePlayerVideo {
  courseId: string;
  contentId: string;
  title: string;
  thumbnail: string;
  url: string;
  durationSec: number;
  lastWatchedSec: number;
  isLive: boolean;
  downloadUrl: string;
}

interface ShakaQualityOption {
  label: string;
  height: number;
  bandwidth: number;
  track: unknown;
}

declare global {
  interface Window {
    showVideoOptions?: (courseId: string, contentId: string) => Promise<void> | void;
  }
}

function replaceStudyAceText(input: string): string {
  return String(input || '').replace(/study\s*ace/gi, 'SHADOW STUDY');
}

function sanitizeRichCourseHtml(rawHtml: string): string {
  if (!rawHtml) return '';
  const branded = replaceStudyAceText(rawHtml);
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(branded, 'text/html');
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
      'span',
      'div',
      'a',
      'img',
      'table',
      'thead',
      'tbody',
      'tr',
      'th',
      'td',
      'hr',
    ]);

    const walk = (node: Element) => {
      for (const child of Array.from(node.children)) {
        const tag = child.tagName.toLowerCase();
        if (!allowedTags.has(tag)) {
          child.remove();
          continue;
        }
        for (const attr of Array.from(child.attributes)) {
          const attrName = attr.name.toLowerCase();
          if (attrName.startsWith('on') || attrName === 'style' || attrName === 'class') {
            child.removeAttribute(attr.name);
            continue;
          }
          if (tag === 'a' && attrName === 'href') {
            const safe = normalizeExternalUrl(attr.value);
            if (!safe) {
              child.removeAttribute('href');
            } else {
              child.setAttribute('href', safe);
              child.setAttribute('target', '_blank');
              child.setAttribute('rel', 'noopener noreferrer');
            }
          } else if (tag === 'img' && attrName === 'src') {
            const safe = normalizeExternalUrl(attr.value);
            if (!safe) {
              child.remove();
              break;
            }
            child.setAttribute('src', safe);
            child.setAttribute('referrerpolicy', 'no-referrer');
            child.setAttribute('loading', 'lazy');
          } else if (tag === 'img' && attrName === 'alt') {
            child.setAttribute('alt', replaceStudyAceText(attr.value));
          } else {
            child.removeAttribute(attr.name);
          }
        }
        walk(child);
      }
    };

    walk(doc.body);
    return doc.body.innerHTML;
  } catch {
    return branded.replace(/<[^>]+>/g, ' ').trim();
  }
}

function formatUnixTime(raw: string | number | undefined): string {
  const num = Number(raw || 0);
  if (!Number.isFinite(num) || num <= 0) return '';
  const ms = num < 1e12 ? num * 1000 : num;
  try {
    return new Date(ms).toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
  } catch {
    return '';
  }
}

function classifyCategory(title: string): MjBatchItem['category'] {
  const t = title.toLowerCase();
  if (/\baits\b|test\s*series/.test(t)) return 'test';
  if (/\bncert\b/.test(t)) return 'ncert';
  if (/\bjee\b/.test(t)) return 'jee';
  if (/\bneet\b/.test(t)) return 'neet';
  if (/10th|9th|mission\s*jeet|release|foundation|prarambh/.test(t)) return 'foundation';
  return 'other';
}

function isPlaceholderTitle(title: string): boolean {
  const t = title.trim();
  if (!t) return true;
  return /\btesting\b|please\s*don'?t\s*purchase|before\s*payment|after\s*payment|^two\s*course\s*content$|^normal\s*course$/i.test(
    t
  );
}

function extractOverviewBatchMeta(
  courseId: string,
  payload: Record<string, unknown>
): MjBatchItem | null {
  if (!payload?.success || !Array.isArray(payload.data) || payload.data.length === 0) {
    return null;
  }
  const tabs = payload.data as MjOverviewTab[];
  const ovTab = tabs.find((t) => t.type === 'overview') || tabs[0];
  const blocks = Array.isArray(ovTab?.data) ? ovTab.data : [];
  const detailsBlock = blocks.find((b) => b.layout_type === 'details');
  const detail = detailsBlock?.layout_data?.[0];
  if (!detail) return null;

  const title = replaceStudyAceText(String(detail.title || '').trim());
  if (!title || isPlaceholderTitle(title)) return null;

  let thumb = normalizeExternalUrl(String(detail.thumbnail || ''));
  if (!thumb && typeof detail.description === 'string') {
    const imgMatch = detail.description.match(/<img[^>]+src=["'](https?:\/\/[^"']+)["']/i);
    if (imgMatch?.[1]) {
      thumb = normalizeExternalUrl(imgMatch[1]);
    }
  }

  const packagesBlock = blocks.find((b) => b.layout_type === 'packages');
  const packageIds: string[] = [];
  if (Array.isArray(packagesBlock?.layout_data)) {
    for (const pkg of packagesBlock.layout_data) {
      const pid = String(pkg?.id ?? '').trim();
      if (pid) packageIds.push(pid);
    }
  }

  return {
    id: String(detail.id ?? courseId).trim(),
    title,
    thumbnail: thumb,
    mrp: String(detail.mrp ?? '').trim(),
    offerPrice: String(detail.offer_price ?? '').trim(),
    category: classifyCategory(title),
    isReleaseCourse: /mission\s*jeet|release\s*course/i.test(title),
    packageCount: packageIds.length,
    packageIds,
  };
}

function parseDownloadUrls(raw: unknown): MjDownloadVariant[] {
  if (!raw) return [];
  let arr: unknown[] = [];
  if (Array.isArray(raw)) {
    arr = raw;
  } else if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed || trimmed === '""' || trimmed === 'null') return [];
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        arr = parsed;
      } else if (typeof parsed === 'string' && parsed.trim().startsWith('[')) {
        const inner = JSON.parse(parsed);
        if (Array.isArray(inner)) arr = inner;
      }
    } catch {
      return [];
    }
  }

  const out: MjDownloadVariant[] = [];
  const seen = new Set<string>();
  for (const entry of arr) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const url = normalizeExternalUrl(String(obj.url || ''));
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const labelRaw = String(obj.title || 'MP4').trim();
    const label = /^\d+$/.test(labelRaw) ? `${labelRaw}p` : labelRaw;
    out.push({ title: label, url });
  }
  return out;
}

function isVideoContentItem(item: MjContentItem): boolean {
  if (item.type === 'folder' || item.type === 'test') return false;
  const d = item.data;
  if (!d) return false;
  if (Number(d.file_type) === 5) return false;
  return Number(d.file_type) === 2 || Number(d.content_type) === 2 || Boolean(d.vdc_id);
}

function isPdfContentItem(item: MjContentItem): boolean {
  if (item.type === 'folder' || item.type === 'test') return false;
  const d = item.data;
  if (!d) return false;
  if (isVideoContentItem(item)) return false;
  return Number(d.file_type) === 1 || Number(d.content_type) === 1 || item.type === 'file';
}

function isTestContentItem(item: MjContentItem): boolean {
  return item.type === 'test' || Number(item.data?.file_type) === 5;
}

function formatQualityLabel(rawTitle: string): string {
  const clean = rawTitle.trim();
  if (!clean) return 'Video';
  if (/^\d+p\d*$/i.test(clean)) return clean.replace(/p30$/i, 'p');
  return clean;
}

function formatPlayerTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '00:00';
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const MissionJeetView: React.FC<MissionJeetViewProps> = ({
  brandName,
  logoUrl,
  isAdmin,
  adminView = false,
  studentName = '',
  onStudentNameSet,
  onBack,
}) => {
  const displayBrand = replaceStudyAceText(brandName || 'SHADOW STUDY').trim() || 'SHADOW STUDY';

  const [pendingBatchForName, setPendingBatchForName] = useState<
    { batch: MjBatchItem | { id: string; title: string; thumbnail?: string }; forceRefresh: boolean } | null
  >(null);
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

  // Sync page title while inside Mission Jeet
  const [selectedBatch, setSelectedBatch] = useState<MjBatchItem | null>(null);
  useEffect(() => {
    const prevTitle = document.title;
    document.title = selectedBatch
      ? `${selectedBatch.title} · ${displayBrand}`
      : `Mission Jeet · ${displayBrand}`;
    return () => {
      document.title = prevTitle;
    };
  }, [selectedBatch, displayBrand]);

  // Deduplicated in-flight request cache + primary -> fallback fetch
  const inFlightRequestsRef = useRef<Map<string, Promise<Record<string, unknown>>>>(new Map());
  const folderItemsCacheRef = useRef<Map<string, MjContentItem[]>>(new Map());

  const fetchNigJson = useCallback(
    async (query: string, forceRefresh = false): Promise<{ json: Record<string, unknown>; source: 'primary' | 'fallback' }> => {
      const cleanQuery = query.startsWith('?') ? query : query ? `?${query}` : '';
      const primaryQuery = forceRefresh
        ? cleanQuery
          ? `${cleanQuery}&refresh=1`
          : '?refresh=1'
        : cleanQuery;
      const cacheKey = `${cleanQuery}::${forceRefresh ? 'r' : 'c'}`;

      const fetchViaEndpoint = async (url: string, timeoutMs: number) => {
        const controller = new AbortController();
        const timer = window.setTimeout(() => controller.abort(), timeoutMs);
        try {
          const resp = await fetch(url, {
            method: 'GET',
            credentials: url.startsWith('/') ? 'include' : 'omit',
            cache: 'no-store',
            signal: controller.signal,
          });
          if (!resp.ok) {
            throw new Error(`HTTP ${resp.status}`);
          }
          const json = (await resp.json()) as Record<string, unknown>;
          if (!json || typeof json !== 'object') {
            throw new Error('Invalid JSON response');
          }
          return json;
        } finally {
          window.clearTimeout(timer);
        }
      };

      const existing = inFlightRequestsRef.current.get(cacheKey);
      if (existing) {
        const json = await existing;
        return { json, source: 'primary' };
      }

      let usedSource: 'primary' | 'fallback' = 'primary';
      const job = (async () => {
        try {
          const json = await fetchViaEndpoint(`${PRIMARY_NIG_API}${primaryQuery}`, 18000);
          usedSource = 'primary';
          return json;
        } catch {
          if (!cleanQuery || cleanQuery.startsWith('?batches=')) {
            throw new Error('Catalog API unreachable');
          }
          usedSource = 'fallback';
          return await fetchViaEndpoint(`${FALLBACK_WORKER_API}${cleanQuery}`, 15000);
        }
      })();

      inFlightRequestsRef.current.set(cacheKey, job);
      try {
        const json = await job;
        return { json, source: usedSource };
      } finally {
        inFlightRequestsRef.current.delete(cacheKey);
      }
    },
    []
  );

  // Batch Catalog state
  const [batches, setBatches] = useState<MjBatchItem[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogError, setCatalogError] = useState('');
  const [apiModeLabel, setApiModeLabel] = useState<'primary' | 'fallback'>('primary');

  const [batchTab, setBatchTab] = useState<'all' | 'saved'>('all');
  const [categoryFilter, setCategoryFilter] = useState<
    'all' | 'jee' | 'neet' | 'foundation' | 'test' | 'ncert'
  >('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [batchPage, setBatchPage] = useState(1);

  const [savedIds, setSavedIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(SAVED_BATCHES_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.map(String) : [];
    } catch {
      return [];
    }
  });

  // Course Overview & Nested Content Explorer state
  const [overviewLoading, setOverviewLoading] = useState(false);
  const [overviewError, setOverviewError] = useState('');
  const [overviewTabs, setOverviewTabs] = useState<MjOverviewTab[]>([]);
  const [courseDetailTitle, setCourseDetailTitle] = useState('');
  const [courseDetailBanner, setCourseDetailBanner] = useState('');
  const [courseDetailHtml, setCourseDetailHtml] = useState('');
  const [coursePackages, setCoursePackages] = useState<
    Array<{ id: string; title: string; thumbnail: string; packageType: string }>
  >([]);
  const [activeCourseView, setActiveCourseView] = useState<'content' | 'overview'>('content');

  const [folderStack, setFolderStack] = useState<Array<{ id: string; title: string }>>([
    { id: '0', title: 'All Subjects' },
  ]);
  const [folderItems, setFolderItems] = useState<MjContentItem[]>([]);
  const [contentLoading, setContentLoading] = useState(false);
  const [contentError, setContentError] = useState('');
  const [itemFilter, setItemFilter] = useState<'all' | 'folder' | 'video' | 'pdf' | 'test'>('all');
  const [contentSearch, setContentSearch] = useState('');
  const [visibleItemsLimit, setVisibleItemsLimit] = useState(ITEMS_PER_PAGE);

  // Toast feedback
  const [toastMsg, setToastMsg] = useState('');
  const toastTimerRef = useRef<number | null>(null);
  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastMsg(''), 2800);
  }, []);

  // Video Options Modal (showVideoOptions(courseId, contentId))
  const [videoOptionsModal, setVideoOptionsModal] = useState<{
    courseId: string;
    contentId: string;
    title: string;
    thumbnail: string;
    durationSec: number;
    isLocked: boolean;
    options: VideoOptionEntry[];
    loading: boolean;
    error: string;
  } | null>(null);

  // PDF Viewer Modal & Test Details Modal
  const [activePdf, setActivePdf] = useState<{ title: string; url: string } | null>(null);
  const [activeTest, setActiveTest] = useState<{
    title: string;
    data: MjContentData;
  } | null>(null);
  const [downloadingKey, setDownloadingKey] = useState('');
  const [downloadProgress, setDownloadProgress] = useState<number | null>(null);

  // Custom SHADOW STUDY Video Player state
  const [activeVideo, setActiveVideo] = useState<ActivePlayerVideo | null>(null);
  const [playerLoading, setPlayerLoading] = useState(false);
  const [playerError, setPlayerError] = useState('');
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedPct, setBufferedPct] = useState(0);
  const [volume, setVolume] = useState(1);
  const [isMuted, setIsMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [qualityOptions, setQualityOptions] = useState<ShakaQualityOption[]>([]);
  const [selectedQualityLabel, setSelectedQualityLabel] = useState('Auto');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [commentsCount, setCommentsCount] = useState(0);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [isPlayerLocked, setIsPlayerLocked] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [videoFitMode, setVideoFitMode] = useState<'contain' | 'cover'>('contain');
  const [resumedBanner, setResumedBanner] = useState('');

  const playerShellRef = useRef<HTMLDivElement | null>(null);
  const videoElRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const shakaRef = useRef<{ destroy?: () => Promise<void> | void; configure?: (c: unknown) => void; selectVariantTrack?: (t: unknown, clearBuffer?: boolean) => void; getVariantTracks?: () => unknown[] } | null>(null);
  const hideControlsTimerRef = useRef<number | null>(null);

  // Load All Available Batches (Primary /api/nig -> Fallback https://mjt.khatikgaurav38.workers.dev/)
  const loadBatchesCatalog = useCallback(
    async (opts?: { forceRefresh?: boolean; silent?: boolean }) => {
      const forceRefresh = Boolean(opts?.forceRefresh);
      const silent = Boolean(opts?.silent);
      if (!silent && batches.length === 0) {
        setCatalogLoading(true);
      }
      setCatalogError('');

      try {
        const res = await fetchNigJson('?batches=1&limit=100', forceRefresh);
        const rawList = Array.isArray(res.json.batches) ? (res.json.batches as MjBatchItem[]) : [];
        const dedup = new Map<string, MjBatchItem>();
        for (const b of rawList) {
          if (!b?.id) continue;
          const cleanTitle = replaceStudyAceText(String(b.title || '')).trim();
          if (!cleanTitle || isPlaceholderTitle(cleanTitle)) continue;
          if (!dedup.has(String(b.id))) {
            dedup.set(String(b.id), { ...b, title: cleanTitle });
          }
        }
        if (dedup.size > 0) {
          setBatches(Array.from(dedup.values()));
          setApiModeLabel('primary');
          return;
        }
        throw new Error('Primary batch list empty');
      } catch {
        // Fallback directly to https://mjt.khatikgaurav38.workers.dev/?overview={courseId}
        try {
          const collected = new Map<string, MjBatchItem>();
          const ids = [...FALLBACK_COURSE_IDS];
          for (let i = 0; i < ids.length; i += 3) {
            const slice = ids.slice(i, i + 3);
            await Promise.all(
              slice.map(async (cid) => {
                try {
                  const r = await fetch(`${FALLBACK_WORKER_API}?overview=${cid}`, {
                    cache: 'no-store',
                  });
                  if (!r.ok) return;
                  const j = (await r.json()) as Record<string, unknown>;
                  const summary = extractOverviewBatchMeta(String(cid), j);
                  if (summary && !collected.has(summary.id)) {
                    collected.set(summary.id, summary);
                  }
                } catch {
                  // skip unreachable ID
                }
              })
            );
          }
          if (collected.size > 0) {
            const sorted = Array.from(collected.values()).sort((a, b) => {
              if (a.isReleaseCourse !== b.isReleaseCourse) return a.isReleaseCourse ? -1 : 1;
              return Number(b.id) - Number(a.id);
            });
            setBatches(sorted);
            setApiModeLabel('fallback');
            return;
          }
          if (!silent && batches.length === 0) {
            setCatalogError('Unable to load Mission Jeet courses right now. Tap Refresh to retry.');
          }
        } catch {
          if (!silent && batches.length === 0) {
            setCatalogError('Network error while connecting to Mission Jeet Course API.');
          }
        }
      } finally {
        setCatalogLoading(false);
      }
    },
    [batches.length, fetchNigJson]
  );

  useEffect(() => {
    void loadBatchesCatalog();
  }, [loadBatchesCatalog]);

  // Periodic background sync (every 3 minutes while tab visible)
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      void loadBatchesCatalog({ forceRefresh: true, silent: true });
    }, AUTO_SYNC_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [loadBatchesCatalog]);

  // Deduplicate + filter + paginate batches
  const filteredBatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const base =
      batchTab === 'saved'
        ? batches.filter((b) => savedIds.includes(b.id))
        : batches;

    return base.filter((b) => {
      if (categoryFilter !== 'all' && b.category !== categoryFilter) return false;
      if (q && !b.title.toLowerCase().includes(q) && !b.id.includes(q)) return false;
      return true;
    });
  }, [batches, batchTab, savedIds, categoryFilter, searchQuery]);

  const totalBatchPages = Math.max(1, Math.ceil(filteredBatches.length / BATCHES_PER_PAGE));
  const pagedBatches = useMemo(() => {
    const safePage = Math.min(batchPage, totalBatchPages);
    const start = (safePage - 1) * BATCHES_PER_PAGE;
    return filteredBatches.slice(start, start + BATCHES_PER_PAGE);
  }, [filteredBatches, batchPage, totalBatchPages]);

  useEffect(() => {
    setBatchPage(1);
  }, [searchQuery, categoryFilter, batchTab]);

  const toggleSaveBatch = (batch: MjBatchItem) => {
    setSavedIds((prev) => {
      const exists = prev.includes(batch.id);
      const next = exists ? prev.filter((id) => id !== batch.id) : [...prev, batch.id];
      try {
        localStorage.setItem(SAVED_BATCHES_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      showToast(exists ? `Removed "${batch.title}" from Saved` : `Saved "${batch.title}"`);
      return next;
    });
  };

  // Load Folder Content (?content={courseId}&folder={folderId}) with duplicate prevention
  const loadFolderContent = useCallback(
    async (courseId: string, folderId: string, forceRefresh = false) => {
      const cacheKey = `${courseId}:${folderId}`;
      setContentLoading(true);
      setContentError('');
      setVisibleItemsLimit(ITEMS_PER_PAGE);
      setContentSearch('');
      setItemFilter('all');

      try {
        const res = await fetchNigJson(
          `?content=${encodeURIComponent(courseId)}&folder=${encodeURIComponent(folderId)}`,
          forceRefresh
        );
        setApiModeLabel(res.source);

        if (!res.json?.success) {
          setFolderItems([]);
          setContentError(String(res.json?.message || 'No content found in this folder.'));
          return;
        }

        const raw = Array.isArray(res.json.data) ? (res.json.data as MjContentItem[]) : [];
        const dedup = new Map<string, MjContentItem>();
        for (const item of raw) {
          const eid = String(item.entity_id ?? item.data?.id ?? '').trim();
          const key = `${item.type}:${eid || item.title || Math.random()}`;
          if (!dedup.has(key)) {
            dedup.set(key, {
              ...item,
              title: replaceStudyAceText(String(item.title || item.data?.title || item.data?.test_name || 'Untitled')),
            });
          }
        }
        const cleanedList = Array.from(dedup.values());
        folderItemsCacheRef.current.set(cacheKey, cleanedList);
        setFolderItems(cleanedList);
        if (cleanedList.length === 0) {
          setContentError(String(res.json?.message || 'This folder has no items yet.'));
        }
      } catch (err) {
        setFolderItems([]);
        setContentError(
          err instanceof Error ? err.message : 'Failed to load folder contents.'
        );
      } finally {
        setContentLoading(false);
      }
    },
    [fetchNigJson]
  );

  // Open a batch (?overview={courseId} + root ?content={courseId}&folder=0)
  const proceedOpenBatch = useCallback(
    async (
      batch: MjBatchItem | { id: string; title: string; thumbnail?: string },
      forceRefresh = false,
      resolvedStudentName = ''
    ) => {
      const normalized: MjBatchItem =
        'category' in batch
          ? batch
          : {
              id: batch.id,
              title: replaceStudyAceText(batch.title),
              thumbnail: batch.thumbnail || '',
              mrp: '',
              offerPrice: '',
              category: classifyCategory(batch.title),
              isReleaseCourse: /mission\s*jeet|release\s*course/i.test(batch.title),
              packageCount: 0,
              packageIds: [],
            };

      if (resolvedStudentName) {
        const now = Date.now();
        if (
          !lastRecordedBatchRef.current ||
          lastRecordedBatchRef.current.id !== normalized.id ||
          now - lastRecordedBatchRef.current.at > 2500
        ) {
          lastRecordedBatchRef.current = { id: normalized.id, at: now };
          void recordStudentActivity({
            studentName: resolvedStudentName,
            appName: 'Mission Jeet',
            portalTarget: 'internal',
            eventType: 'batch_click',
            batchId: normalized.id,
            batchTitle: normalized.title,
          });
        }
      }

      setSelectedBatch(normalized);
      setCourseDetailTitle(normalized.title);
      setCourseDetailBanner(normalized.thumbnail);
      setCourseDetailHtml('');
      setCoursePackages([]);
      setOverviewTabs([]);
      setOverviewError('');
      setOverviewLoading(true);
      setActiveCourseView('content');
      setFolderStack([{ id: '0', title: 'All Subjects' }]);
      setFolderItems([]);
      window.scrollTo({ top: 0, behavior: 'smooth' });

      // Fetch root folder content immediately in parallel with overview
      void loadFolderContent(normalized.id, '0', forceRefresh);

      try {
        const res = await fetchNigJson(
          `?overview=${encodeURIComponent(normalized.id)}`,
          forceRefresh
        );
        setApiModeLabel(res.source);

        const tabs = Array.isArray(res.json?.data) ? (res.json.data as MjOverviewTab[]) : [];
        setOverviewTabs(tabs);

        const ovTab = tabs.find((t) => t.type === 'overview') || tabs[0];
        const blocks = Array.isArray(ovTab?.data) ? ovTab.data : [];
        const detail = blocks.find((b) => b.layout_type === 'details')?.layout_data?.[0];
        if (detail) {
          if (detail.title) {
            setCourseDetailTitle(replaceStudyAceText(String(detail.title).trim()));
          }
          const thumb = normalizeExternalUrl(String(detail.thumbnail || ''));
          if (thumb) setCourseDetailBanner(thumb);
          if (typeof detail.description === 'string') {
            setCourseDetailHtml(sanitizeRichCourseHtml(detail.description));
          }
        }

        const pkgsRaw = blocks.find((b) => b.layout_type === 'packages')?.layout_data || [];
        const pkgMapped = pkgsRaw
          .map((p) => ({
            id: String(p?.id ?? '').trim(),
            title: replaceStudyAceText(String(p?.title || '').trim()),
            thumbnail: normalizeExternalUrl(String(p?.thumbnail || '')),
            packageType: String(p?.package_type || 'combo'),
          }))
          .filter((p) => p.id && p.title && !isPlaceholderTitle(p.title));
        setCoursePackages(pkgMapped);
      } catch (err) {
        setOverviewError(err instanceof Error ? err.message : 'Failed to load batch overview.');
      } finally {
        setOverviewLoading(false);
      }
    },
    [fetchNigJson, loadFolderContent]
  );

  const openBatch = useCallback(
    async (batch: MjBatchItem | { id: string; title: string; thumbnail?: string }, forceRefresh = false) => {
      if (adminView) {
        await proceedOpenBatch(batch, forceRefresh, '');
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

      if (!resolvedName) {
        setPendingBatchForName({ batch, forceRefresh });
        return;
      }

      await proceedOpenBatch(batch, forceRefresh, resolvedName);
    },
    [adminView, studentName, localStudentName, proceedOpenBatch]
  );

  // Navigate into nested folder via entity_id
  const openNestedFolder = (item: MjContentItem) => {
    if (!selectedBatch) return;
    const entityId = String(item.entity_id ?? item.data?.id ?? '').trim();
    if (!entityId) return;
    const title = replaceStudyAceText(String(item.title || 'Folder')).trim();
    setFolderStack((prev) => {
      const existingIdx = prev.findIndex((f) => f.id === entityId);
      if (existingIdx >= 0) return prev.slice(0, existingIdx + 1);
      return [...prev, { id: entityId, title }];
    });
    void loadFolderContent(selectedBatch.id, entityId);
  };

  const navigateBreadcrumb = (index: number) => {
    if (!selectedBatch) return;
    const target = folderStack[index];
    if (!target) return;
    setFolderStack((prev) => prev.slice(0, index + 1));
    void loadFolderContent(selectedBatch.id, target.id);
  };

  // Resolve a video item and build real quality/stream options: showVideoOptions(courseId, contentId)
  const buildOptionsFromItem = useCallback((item: MjContentItem): VideoOptionEntry[] => {
    const d = item.data;
    if (!d) return [];
    const options: VideoOptionEntry[] = [];
    const primaryUrl = normalizeExternalUrl(String(d.file_url || ''));
    if (primaryUrl) {
      options.push({
        id: 'primary-stream',
        label: /\.m3u8/i.test(primaryUrl)
          ? 'HD Adaptive Stream (Auto Quality)'
          : 'Direct Video Stream',
        kind: 'stream',
        url: primaryUrl,
      });
    }
    const variants = parseDownloadUrls(d.download_urls);
    for (let i = variants.length - 1; i >= 0; i--) {
      const v = variants[i];
      options.push({
        id: `dl-${i}-${v.title}`,
        label: `${formatQualityLabel(v.title)} MP4`,
        kind: 'download',
        url: v.url,
      });
    }
    return options;
  }, []);

  const findContentItemInCourse = useCallback(
    async (courseId: string, contentId: string): Promise<MjContentItem | null> => {
      // 1. Check currently displayed items
      const directHit = folderItems.find(
        (it) =>
          String(it.entity_id ?? it.data?.id ?? '').trim() === contentId &&
          String(it.course_id ?? courseId).trim() === courseId
      );
      if (directHit) return directHit;

      // 2. Check cached folders for this courseId
      for (const [key, list] of folderItemsCacheRef.current.entries()) {
        if (!key.startsWith(`${courseId}:`)) continue;
        const hit = list.find(
          (it) => String(it.entity_id ?? it.data?.id ?? '').trim() === contentId
        );
        if (hit) return hit;
      }

      // 3. Breadth-first shallow search (root + priority demo/subject folders, max 12 calls)
      try {
        const visited = new Set<string>();
        const queue: string[] = ['0'];
        let calls = 0;

        while (queue.length > 0 && calls < 12) {
          const fid = queue.shift()!;
          if (visited.has(fid)) continue;
          visited.add(fid);
          calls++;

          const res = await fetchNigJson(
            `?content=${encodeURIComponent(courseId)}&folder=${encodeURIComponent(fid)}`
          );
          const list = Array.isArray(res.json?.data) ? (res.json.data as MjContentItem[]) : [];
          folderItemsCacheRef.current.set(`${courseId}:${fid}`, list);

          const found = list.find(
            (it) => String(it.entity_id ?? it.data?.id ?? '').trim() === contentId
          );
          if (found) return found;

          // Prioritize Demo / Welcome / Lectures folders first
          const subFolders = list
            .filter((it) => it.type === 'folder' && it.entity_id)
            .sort((a, b) => {
              const aPrio = /demo|welcome|lecture|physics|chemistry|zoology|botany/i.test(
                String(a.title || '')
              )
                ? 0
                : 1;
              const bPrio = /demo|welcome|lecture|physics|chemistry|zoology|botany/i.test(
                String(b.title || '')
              )
                ? 0
                : 1;
              return aPrio - bPrio;
            });
          for (const sub of subFolders) {
            const subId = String(sub.entity_id || '').trim();
            if (subId && !visited.has(subId)) queue.push(subId);
          }
        }
      } catch {
        // ignore lookup failure
      }
      return null;
    },
    [fetchNigJson, folderItems]
  );

  const showVideoOptions = useCallback(
    async (courseId: string, contentId: string, knownItem?: MjContentItem) => {
      const cleanCourse = String(courseId || '').trim();
      const cleanContent = String(contentId || '').trim();
      if (!cleanCourse || !cleanContent) return;

      if (knownItem) {
        const opts = buildOptionsFromItem(knownItem);
        setVideoOptionsModal({
          courseId: cleanCourse,
          contentId: cleanContent,
          title: replaceStudyAceText(
            String(knownItem.title || knownItem.data?.title || 'Lecture Video')
          ),
          thumbnail: normalizeExternalUrl(String(knownItem.data?.thumbnail || '')),
          durationSec: Number(knownItem.data?.duration || 0) || 0,
          isLocked: Boolean(Number(knownItem.data?.is_locked || 0) === 1 && opts.length === 0),
          options: opts,
          loading: false,
          error:
            opts.length === 0
              ? 'Video stream is locked or unavailable from the Course API for this lecture.'
              : '',
        });
        return;
      }

      setVideoOptionsModal({
        courseId: cleanCourse,
        contentId: cleanContent,
        title: `Loading Video #${cleanContent}...`,
        thumbnail: '',
        durationSec: 0,
        isLocked: false,
        options: [],
        loading: true,
        error: '',
      });

      const found = await findContentItemInCourse(cleanCourse, cleanContent);
      if (!found) {
        setVideoOptionsModal({
          courseId: cleanCourse,
          contentId: cleanContent,
          title: `Video #${cleanContent}`,
          thumbnail: '',
          durationSec: 0,
          isLocked: false,
          options: [],
          loading: false,
          error: 'Could not locate this video in the course folders.',
        });
        return;
      }

      const opts = buildOptionsFromItem(found);
      setVideoOptionsModal({
        courseId: cleanCourse,
        contentId: cleanContent,
        title: replaceStudyAceText(
          String(found.title || found.data?.title || `Video #${cleanContent}`)
        ),
        thumbnail: normalizeExternalUrl(String(found.data?.thumbnail || '')),
        durationSec: Number(found.data?.duration || 0) || 0,
        isLocked: Boolean(Number(found.data?.is_locked || 0) === 1 && opts.length === 0),
        options: opts,
        loading: false,
        error:
          opts.length === 0
            ? 'Video stream is locked or unavailable from the Course API for this lecture.'
            : '',
      });
    },
    [buildOptionsFromItem, findContentItemInCourse]
  );

  useEffect(() => {
    window.showVideoOptions = showVideoOptions;
    return () => {
      if (window.showVideoOptions === showVideoOptions) {
        delete window.showVideoOptions;
      }
    };
  }, [showVideoOptions]);

  // Open Video in SHADOW STUDY Player
  const playVideoOption = (
    courseId: string,
    contentId: string,
    title: string,
    thumbnail: string,
    durationSec: number,
    chosenUrl: string,
    preferredDownloadUrl: string
  ) => {
    let lastSec = 0;
    try {
      const raw = localStorage.getItem(VIDEO_PROGRESS_KEY);
      const map = raw ? (JSON.parse(raw) as Record<string, number>) : {};
      const saved = Number(map[`${courseId}:${contentId}`] || 0);
      if (saved > 5 && (!durationSec || saved < durationSec - 15)) {
        lastSec = saved;
      }
    } catch {
      // ignore
    }

    setVideoOptionsModal(null);
    setPlayerError('');
    setPlayerLoading(true);
    setIsPlaying(false);
    setCurrentTime(0);
    setDuration(durationSec);
    setBufferedPct(0);
    setQualityOptions([]);
    setSelectedQualityLabel('Auto');
    setSettingsOpen(false);
    setCommentsOpen(false);
    setIsPlayerLocked(false);
    setControlsVisible(true);
    setResumedBanner(lastSec > 5 ? `Resumed from ${formatPlayerTime(lastSec)}` : '');

    setActiveVideo({
      courseId,
      contentId,
      title,
      thumbnail,
      url: chosenUrl,
      durationSec,
      lastWatchedSec: lastSec,
      isLive: false,
      downloadUrl: preferredDownloadUrl || chosenUrl,
    });
  };

  // Initialize Shaka Player or native HTML5 Video when activeVideo changes
  useEffect(() => {
    if (!activeVideo || !videoElRef.current) return;
    const videoEl = videoElRef.current;
    let cancelled = false;
    let localShaka: InstanceType<typeof shaka.Player> | null = null;
    let localHls: Hls | null = null;

    const cleanupPlayer = async () => {
      if (hlsRef.current) {
        try {
          hlsRef.current.destroy();
        } catch {
          // ignore
        }
        hlsRef.current = null;
      }
      if (shakaRef.current?.destroy) {
        try {
          await shakaRef.current.destroy();
        } catch {
          // ignore
        }
        shakaRef.current = null;
      }
      videoEl.removeAttribute('src');
      videoEl.load();
    };

    const boot = async () => {
      await cleanupPlayer();
      if (cancelled) return;

      const isDash = /\.mpd(\?|$)/i.test(activeVideo.url);
      const isHls = !isDash && /\.m3u8/i.test(activeVideo.url);
      const isAdaptive = isDash || isHls;

      if (isHls && Hls.isSupported()) {
        localHls = new Hls({
          enableWorker: true,
          lowLatencyMode: false,
          maxBufferLength: 30,
          maxMaxBufferLength: 60,
          xhrSetup: (xhr) => {
            xhr.withCredentials = true;
          },
        });
        hlsRef.current = localHls;
        let netRetries = 0;
        let mediaRetries = 0;

        await new Promise<void>((resolve) => {
          localHls!.on(Hls.Events.MANIFEST_PARSED, () => {
            if (cancelled) {
              resolve();
              return;
            }
            const byHeight = new Map<number, ShakaQualityOption>();
            (localHls!.levels || []).forEach((lvl, idx) => {
              const h = Number(lvl.height || 0);
              if (!h) return;
              const bw = Number(lvl.bitrate || 0);
              const existing = byHeight.get(h);
              if (!existing || bw > existing.bandwidth) {
                byHeight.set(h, {
                  label: `${h}p`,
                  height: h,
                  bandwidth: bw,
                  track: { hlsLevelIndex: idx },
                });
              }
            });
            setQualityOptions(Array.from(byHeight.values()).sort((a, b) => b.height - a.height));
            resolve();
          });

          localHls!.on(Hls.Events.ERROR, (_ev, data) => {
            if (cancelled || !data?.fatal) return;
            if (data.type === Hls.ErrorTypes.NETWORK_ERROR && netRetries < 2) {
              netRetries += 1;
              localHls?.startLoad();
              return;
            }
            if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRetries < 2) {
              mediaRetries += 1;
              localHls?.recoverMediaError();
              return;
            }
            try {
              localHls?.destroy();
            } catch {
              // ignore
            }
            if (hlsRef.current === localHls) hlsRef.current = null;
            if (videoEl.canPlayType('application/vnd.apple.mpegurl')) {
              videoEl.src = activeVideo.url;
            } else {
              setPlayerError('Stream playback encountered an issue. Try selecting an MP4 quality option.');
              setPlayerLoading(false);
            }
            resolve();
          });

          localHls!.loadSource(activeVideo.url);
          localHls!.attachMedia(videoEl);
        });
      } else if (isAdaptive) {
        try {
          shaka.polyfill.installAll();
          if (shaka.Player.isBrowserSupported()) {
            localShaka = new shaka.Player();
            await localShaka.attach(videoEl);
            if (cancelled) {
              await localShaka.destroy();
              return;
            }
            shakaRef.current = localShaka as unknown as typeof shakaRef.current;
            localShaka.addEventListener('error', () => {
              if (!cancelled) {
                setPlayerError('Stream playback encountered an issue. Try selecting an MP4 quality option.');
                setPlayerLoading(false);
              }
            });
            await localShaka.load(activeVideo.url);
            if (cancelled) return;

            const tracks = (localShaka.getVariantTracks?.() || []) as Array<{
              height?: number;
              bandwidth?: number;
            }>;
            const byHeight = new Map<number, ShakaQualityOption>();
            for (const tr of tracks) {
              const h = Number(tr.height || 0);
              if (!h) continue;
              const existing = byHeight.get(h);
              if (!existing || Number(tr.bandwidth || 0) > existing.bandwidth) {
                byHeight.set(h, {
                  label: `${h}p`,
                  height: h,
                  bandwidth: Number(tr.bandwidth || 0),
                  track: tr,
                });
              }
            }
            setQualityOptions(Array.from(byHeight.values()).sort((a, b) => b.height - a.height));
          } else {
            videoEl.src = activeVideo.url;
          }
        } catch {
          if (!cancelled) {
            videoEl.src = activeVideo.url;
          }
        }
      } else {
        videoEl.src = activeVideo.url;
      }

      if (cancelled) return;
      if (activeVideo.lastWatchedSec > 5) {
        try {
          videoEl.currentTime = activeVideo.lastWatchedSec;
        } catch {
          // ignore until metadata loaded
        }
      }
      videoEl.playbackRate = playbackRate;
      setPlayerLoading(false);
      void videoEl.play().catch(() => {
        // autoplay might wait for user tap
      });
    };

    void boot();

    return () => {
      cancelled = true;
      void cleanupPlayer();
    };
  }, [activeVideo]);

  useEffect(() => {
    if (!resumedBanner) return;
    const t = window.setTimeout(() => setResumedBanner(''), 3500);
    return () => window.clearTimeout(t);
  }, [resumedBanner]);

  // Save watch progress periodically
  useEffect(() => {
    if (!activeVideo || currentTime < 3) return;
    const timer = window.setTimeout(() => {
      try {
        const raw = localStorage.getItem(VIDEO_PROGRESS_KEY);
        const map = raw ? (JSON.parse(raw) as Record<string, number>) : {};
        map[`${activeVideo.courseId}:${activeVideo.contentId}`] = Math.floor(currentTime);
        localStorage.setItem(VIDEO_PROGRESS_KEY, JSON.stringify(map));
      } catch {
        // ignore
      }
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [activeVideo, currentTime]);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const resetControlsHide = useCallback(() => {
    setControlsVisible(true);
    if (hideControlsTimerRef.current) window.clearTimeout(hideControlsTimerRef.current);
    hideControlsTimerRef.current = window.setTimeout(() => {
      if (isPlaying && !settingsOpen && !commentsOpen) {
        setControlsVisible(false);
      }
    }, 3200);
  }, [isPlaying, settingsOpen, commentsOpen]);

  const togglePlayPause = () => {
    const el = videoElRef.current;
    if (!el) return;
    if (el.paused) {
      void el.play().catch(() => {});
    } else {
      el.pause();
    }
    resetControlsHide();
  };

  const seekBy = (delta: number) => {
    const el = videoElRef.current;
    if (!el) return;
    const next = Math.max(0, Math.min(el.duration || duration || 0, el.currentTime + delta));
    el.currentTime = next;
    setCurrentTime(next);
    resetControlsHide();
  };

  const toggleFullscreen = async () => {
    if (!playerShellRef.current) return;
    if (!document.fullscreenElement) {
      await enterFullscreenAndLandscape(playerShellRef.current);
    } else {
      await exitFullscreenAndLandscape();
    }
  };

  const togglePip = async () => {
    const el = videoElRef.current as (HTMLVideoElement & { requestPictureInPicture?: () => Promise<unknown> }) | null;
    if (!el) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else if (el.requestPictureInPicture) {
        await el.requestPictureInPicture();
      }
    } catch {
      showToast('Picture-in-Picture is not supported on this device.');
    }
  };

  const handleDownloadVideo = async (url: string, title: string, key: string) => {
    if (downloadingKey) return;
    setDownloadingKey(key);
    setDownloadProgress(0);
    let completed = false;
    try {
      await downloadVideoFile(url, title, undefined, (pct) => {
        setDownloadProgress(pct);
      });
      completed = true;
      setDownloadProgress(100);
      showToast(`"${title}" downloaded!`);
      window.setTimeout(() => {
        setDownloadingKey('');
        setDownloadProgress(null);
      }, 900);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Download failed.');
    } finally {
      if (!completed) {
        setDownloadingKey('');
        setDownloadProgress(null);
      }
    }
  };

  const handleDownloadPdf = async (url: string, title: string, key: string) => {
    if (downloadingKey) return;
    setDownloadingKey(key);
    try {
      await downloadResourceFile(url, title);
      showToast('PDF download started.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'PDF download failed.');
    } finally {
      setDownloadingKey('');
    }
  };

  // Filtered & paginated items inside current folder
  const filteredFolderItems = useMemo(() => {
    const q = contentSearch.trim().toLowerCase();
    return folderItems.filter((item) => {
      if (itemFilter === 'folder' && item.type !== 'folder') return false;
      if (itemFilter === 'video' && !isVideoContentItem(item)) return false;
      if (itemFilter === 'pdf' && !isPdfContentItem(item)) return false;
      if (itemFilter === 'test' && !isTestContentItem(item)) return false;
      if (q) {
        const title = String(item.title || item.data?.title || item.data?.test_name || '').toLowerCase();
        if (!title.includes(q)) return false;
      }
      return true;
    });
  }, [folderItems, itemFilter, contentSearch]);

  const displayedFolderItems = useMemo(
    () => filteredFolderItems.slice(0, visibleItemsLimit),
    [filteredFolderItems, visibleItemsLimit]
  );

  const itemCounts = useMemo(() => {
    let folders = 0;
    let videos = 0;
    let pdfs = 0;
    let tests = 0;
    for (const it of folderItems) {
      if (it.type === 'folder') folders++;
      else if (isVideoContentItem(it)) videos++;
      else if (isTestContentItem(it)) tests++;
      else if (isPdfContentItem(it)) pdfs++;
    }
    return { total: folderItems.length, folders, videos, pdfs, tests };
  }, [folderItems]);

  const activeVideoCommentKey = activeVideo
    ? buildVideoCommentKey('nt', activeVideo.courseId, activeVideo.contentId)
    : '';

  // ================= SHADOW STUDY LOADING SCREEN =================
  if (catalogLoading && batches.length === 0 && !selectedBatch) {
    return (
      <div className="min-h-[100dvh] bg-[#050a07] text-white flex flex-col items-center justify-center px-6 relative overflow-hidden">
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-x-0 top-0 h-[420px]"
          style={{
            background:
              'radial-gradient(ellipse 65% 75% at 50% 8%, rgba(25, 195, 125, 0.22) 0%, rgba(6, 95, 70, 0.08) 50%, transparent 80%)',
          }}
        />
        <div className="relative z-10 flex flex-col items-center text-center max-w-sm">
          <div className="w-24 h-24 rounded-full p-[2.5px] bg-gradient-to-b from-emerald-300 via-[#19c37d] to-emerald-800 shadow-[0_0_44px_rgba(25,195,125,0.32)]">
            <div className="w-full h-full rounded-full overflow-hidden bg-[#06120c]">
              <AppThumbnail src={logoUrl} alt={displayBrand} className="w-full h-full object-cover" />
            </div>
          </div>
          <h1 className="mt-5 font-display text-2xl font-bold tracking-tight text-white">
            {displayBrand}
          </h1>
          <p className="mt-1 text-xs font-semibold uppercase tracking-[0.18em] text-[#19c37d]">
            Mission Jeet · Course Portal
          </p>
          <div className="mt-6 flex items-center gap-2.5 text-xs text-zinc-300">
            <Loader2 className="w-4 h-4 text-[#19c37d] animate-spin" />
            <span>Syncing authorized batches...</span>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-[100dvh] bg-[#050a07] text-white relative overflow-x-hidden flex flex-col">
      {/* Ambient Emerald Glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-x-0 top-0 h-[400px]"
        style={{
          background:
            'radial-gradient(ellipse 68% 72% at 50% 0%, rgba(25, 195, 125, 0.2) 0%, rgba(6, 95, 70, 0.08) 48%, transparent 78%)',
        }}
      />

      {/* Sticky Top Header with Official SHADOW STUDY Branding */}
      <header className="sticky top-0 z-30 bg-[#060d09]/90 backdrop-blur-xl border-b border-white/[0.08]">
        <div className="max-w-7xl mx-auto px-3.5 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => {
                if (selectedBatch) {
                  setSelectedBatch(null);
                  setFolderItems([]);
                } else {
                  onBack();
                }
              }}
              className="h-9 px-3 rounded-full bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.1] text-xs font-semibold text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5 text-[#19c37d]" />
              <span className="hidden sm:inline">
                {selectedBatch ? 'All Batches' : 'Home Portal'}
              </span>
              <span className="sm:hidden">Back</span>
            </button>

            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-full p-[1.5px] bg-gradient-to-b from-emerald-300 to-emerald-700 shrink-0 shadow-[0_0_18px_rgba(25,195,125,0.25)]">
                <div className="w-full h-full rounded-full overflow-hidden bg-[#06120c]">
                  <AppThumbnail src={logoUrl} alt={displayBrand} className="w-full h-full object-cover" />
                </div>
              </div>
              <div className="min-w-0">
                <span className="block font-display text-sm sm:text-base font-bold text-white tracking-tight truncate">
                  {displayBrand}
                </span>
                <span className="block text-[10px] font-bold uppercase tracking-[0.14em] text-[#19c37d] truncate">
                  Mission Jeet · {apiModeLabel === 'fallback' ? 'Mirror Sync' : 'Live API'}
                </span>
              </div>
            </div>
          </div>
        </div>
      </header>

      <main className="relative z-10 flex-1 w-full max-w-7xl mx-auto px-3.5 sm:px-6 py-6 sm:py-8 space-y-6">
        {!selectedBatch ? (
          <>

            {/* Tabs, Search & Category Filter */}
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="inline-flex items-center p-1 rounded-full bg-[#0a130e] border border-white/[0.08]">
                  <button
                    type="button"
                    onClick={() => setBatchTab('all')}
                    className={`px-4 py-2 rounded-full text-xs font-display font-bold transition-colors cursor-pointer ${
                      batchTab === 'all'
                        ? 'bg-[#19c37d] text-[#04120b]'
                        : 'text-zinc-300 hover:text-white'
                    }`}
                  >
                    All Batches ({batches.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setBatchTab('saved')}
                    className={`px-4 py-2 rounded-full text-xs font-display font-bold transition-colors cursor-pointer ${
                      batchTab === 'saved'
                        ? 'bg-[#19c37d] text-[#04120b]'
                        : 'text-zinc-300 hover:text-white'
                    }`}
                  >
                    My Saved ({savedIds.length})
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { key: 'all', label: 'All' },
                      { key: 'foundation', label: 'Mission Jeet / 11th' },
                      { key: 'jee', label: 'JEE' },
                      { key: 'neet', label: 'NEET' },
                      { key: 'ncert', label: 'NCERT' },
                      { key: 'test', label: 'AITS / Tests' },
                    ] as const
                  ).map((cat) => (
                    <button
                      key={cat.key}
                      type="button"
                      onClick={() => setCategoryFilter(cat.key)}
                      className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors cursor-pointer ${
                        categoryFilter === cat.key
                          ? 'bg-[#19c37d] border-[#19c37d] text-[#04120b]'
                          : 'bg-[#0a130e] border-white/[0.1] text-zinc-300 hover:text-white'
                      }`}
                    >
                      {cat.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center bg-[#08100c] border border-white/[0.12] focus-within:border-emerald-400/55 rounded-full px-4 h-12 gap-3">
                <Search className="w-4 h-4 text-zinc-400 shrink-0" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search Mission Jeet batches by name or course ID..."
                  className="flex-1 min-w-0 bg-transparent text-sm text-white placeholder:text-zinc-500 focus:outline-none"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="w-7 h-7 rounded-full flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/10 cursor-pointer"
                    aria-label="Clear search"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            {catalogError && batches.length === 0 ? (
              <div className="rounded-2xl bg-rose-500/10 border border-rose-400/30 p-6 text-center space-y-3">
                <p className="text-sm text-rose-200">{catalogError}</p>
                <button
                  type="button"
                  onClick={() => void loadBatchesCatalog({ forceRefresh: true })}
                  className="px-4 py-2 rounded-full bg-[#19c37d] text-[#04120b] text-xs font-bold cursor-pointer"
                >
                  Retry Connection
                </button>
              </div>
            ) : pagedBatches.length === 0 ? (
              <div className="rounded-2xl bg-[#0a120e] border border-white/[0.08] p-12 text-center space-y-3">
                <FolderOpen className="w-8 h-8 text-emerald-400/70 mx-auto" />
                <p className="font-display text-lg font-bold text-white">
                  {batchTab === 'saved' ? 'No Saved Batches Yet' : 'No Matching Batches'}
                </p>
                <p className="text-xs text-zinc-400">
                  {batchTab === 'saved'
                    ? 'Tap Save on any batch card to keep it handy here.'
                    : 'Clear your search filter or switch categories to view all batches.'}
                </p>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
                  {pagedBatches.map((batch) => {
                    const isSaved = savedIds.includes(batch.id);
                    return (
                      <motion.div
                        key={batch.id}
                        initial={{ opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.24, ease: EASE_SMOOTH }}
                        className={`rounded-2xl bg-[#0a120e] border overflow-hidden flex flex-col transition-colors ${
                          isSaved
                            ? 'border-emerald-400/50 shadow-[0_8px_28px_rgba(25,195,125,0.14)]'
                            : 'border-white/[0.1] hover:border-emerald-400/45'
                        }`}
                      >
                        <div className="relative aspect-video bg-[#07100b] overflow-hidden">
                          {batch.thumbnail ? (
                            <img
                              src={batch.thumbnail}
                              alt={batch.title}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <div className="w-full h-full flex flex-col items-center justify-center gap-2 bg-gradient-to-br from-emerald-950/60 via-[#09150f] to-[#050a07] p-4">
                              <div className="w-11 h-11 rounded-full overflow-hidden border border-emerald-400/40">
                                <AppThumbnail
                                  src={logoUrl}
                                  alt={displayBrand}
                                  className="w-full h-full object-cover"
                                />
                              </div>
                              <span className="font-display text-xs font-bold tracking-wider text-emerald-300 uppercase">
                                {displayBrand}
                              </span>
                            </div>
                          )}
                          <div
                            aria-hidden="true"
                            className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/15 to-transparent"
                          />
                          <div className="absolute bottom-2.5 left-3 right-3 flex items-center justify-between gap-2 text-[11px] font-bold">
                            <span className="px-2 py-0.5 rounded-md bg-black/70 border border-white/15 text-zinc-200 uppercase">
                              {batch.category}
                            </span>
                            {isSaved && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-400 text-[#04120b]">
                                <Check className="w-3 h-3" />
                                Saved
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="p-4 flex-1 flex flex-col justify-between gap-3.5">
                          <div className="space-y-1.5">
                            <h2 className="font-display text-base font-bold text-white leading-snug line-clamp-2">
                              {batch.title}
                            </h2>
                            <p className="text-xs text-zinc-400 tabular-nums">
                              Course #{batch.id} · {displayBrand}
                            </p>
                          </div>

                          <div className="pt-2.5 border-t border-white/[0.07] space-y-2.5">
                            <div className="flex items-center justify-between text-xs tabular-nums">
                              <span className="font-extrabold text-[#19c37d]">FREE ACCESS</span>
                              {batch.packageCount > 0 && (
                                <span className="text-zinc-400">
                                  +{batch.packageCount} Included
                                </span>
                              )}
                            </div>

                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => void openBatch(batch)}
                                className="flex-1 h-10 px-3.5 rounded-xl bg-[#19c37d] hover:bg-[#22d38a] text-[#04120b] text-xs font-display font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
                              >
                                <GraduationCap className="w-4 h-4" />
                                <span>Explore</span>
                                <ArrowRight className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => toggleSaveBatch(batch)}
                                className={`h-10 px-3 rounded-xl border text-xs font-semibold inline-flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                                  isSaved
                                    ? 'bg-emerald-500/15 border-emerald-400/45 text-emerald-300'
                                    : 'bg-white/[0.04] border-white/[0.12] text-zinc-200 hover:bg-white/[0.08]'
                                }`}
                                title={isSaved ? 'Remove from Saved' : 'Save Batch'}
                              >
                                <Bookmark className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        </div>
                      </motion.div>
                    );
                  })}
                </div>

                {totalBatchPages > 1 && (
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-white/[0.08]">
                    <p className="text-xs text-zinc-400 tabular-nums">
                      Page <strong className="text-white">{batchPage}</strong> of{' '}
                      <strong className="text-white">{totalBatchPages}</strong> ·{' '}
                      {filteredBatches.length} batches
                    </p>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={batchPage <= 1}
                        onClick={() => setBatchPage((p) => Math.max(1, p - 1))}
                        className="px-3.5 py-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] disabled:opacity-40 text-xs font-semibold cursor-pointer"
                      >
                        Prev
                      </button>
                      <button
                        type="button"
                        disabled={batchPage >= totalBatchPages}
                        onClick={() => setBatchPage((p) => Math.min(totalBatchPages, p + 1))}
                        className="px-3.5 py-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] disabled:opacity-40 text-xs font-semibold cursor-pointer"
                      >
                        Next
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </>
        ) : (
          /* ================= SELECTED BATCH: OVERVIEW + NESTED CONTENT EXPLORER ================= */
          <div className="space-y-6">
            {/* Course Hero Card */}
            <div className="rounded-3xl bg-[#09120d] border border-emerald-500/25 p-4 sm:p-6 flex flex-col md:flex-row items-start md:items-center justify-between gap-5">
              <div className="space-y-2 min-w-0 flex-1">
                <div className="flex items-center gap-2 text-xs text-zinc-400">
                  <button
                    type="button"
                    onClick={() => setSelectedBatch(null)}
                    className="hover:text-emerald-300 cursor-pointer transition-colors"
                  >
                    All Batches
                  </button>
                  <ChevronRight className="w-3.5 h-3.5" />
                  <span className="text-emerald-300 font-semibold truncate">
                    Course #{selectedBatch.id}
                  </span>
                </div>
                <h1 className="font-display text-xl sm:text-2xl font-bold text-white leading-snug">
                  {courseDetailTitle || selectedBatch.title}
                </h1>
                <p className="text-xs text-zinc-400">
                  {displayBrand} · Lectures, Nested Folders, PDFs &amp; Available Tests
                </p>
              </div>

              {courseDetailBanner && (
                <div className="w-full md:w-56 aspect-video rounded-2xl overflow-hidden border border-white/10 bg-[#050a07] shrink-0">
                  <img
                    src={courseDetailBanner}
                    alt={courseDetailTitle}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                </div>
              )}
            </div>

            {/* Section Toggle: Content Explorer vs Course Overview */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="inline-flex items-center p-1 rounded-full bg-[#0a130e] border border-white/[0.08]">
                <button
                  type="button"
                  onClick={() => setActiveCourseView('content')}
                  className={`px-4 py-2 rounded-full text-xs font-display font-bold transition-colors cursor-pointer ${
                    activeCourseView === 'content'
                      ? 'bg-[#19c37d] text-[#04120b]'
                      : 'text-zinc-300 hover:text-white'
                  }`}
                >
                  Course Content ({itemCounts.total})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveCourseView('overview')}
                  className={`px-4 py-2 rounded-full text-xs font-display font-bold transition-colors cursor-pointer ${
                    activeCourseView === 'overview'
                      ? 'bg-[#19c37d] text-[#04120b]'
                      : 'text-zinc-300 hover:text-white'
                  }`}
                >
                  Batch Overview
                </button>
              </div>

              {overviewTabs.filter((t) => t.type === 'content').length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-zinc-400">
                  <Layers className="w-3.5 h-3.5 text-[#19c37d]" />
                  <span>Sections:</span>
                  {overviewTabs
                    .filter((t) => t.type === 'content')
                    .map((t) => (
                      <span
                        key={t.title}
                        className="px-2.5 py-0.5 rounded-full bg-white/[0.04] border border-white/[0.08] text-zinc-200"
                      >
                        {t.title}
                      </span>
                    ))}
                </div>
              )}
            </div>

            {activeCourseView === 'overview' ? (
              <div className="space-y-6">
                {overviewLoading ? (
                  <div className="rounded-2xl bg-[#0a120e] border border-white/[0.08] p-10 flex items-center justify-center gap-2.5 text-sm text-zinc-300">
                    <Loader2 className="w-5 h-5 text-[#19c37d] animate-spin" />
                    <span>Loading batch overview...</span>
                  </div>
                ) : overviewError ? (
                  <div className="rounded-2xl bg-rose-500/10 border border-rose-400/30 p-5 text-xs text-rose-200">
                    {overviewError}
                  </div>
                ) : (
                  <>
                    {courseDetailHtml && (
                      <div className="rounded-2xl bg-[#0a120e] border border-white/[0.08] p-5 sm:p-6 overflow-x-auto">
                        <div
                          className="prose prose-invert prose-sm max-w-none prose-img:rounded-xl prose-table:border-collapse prose-td:border prose-td:border-white/15 prose-td:p-2.5"
                          dangerouslySetInnerHTML={{ __html: courseDetailHtml }}
                        />
                      </div>
                    )}

                    {coursePackages.length > 0 && (
                      <div className="space-y-3">
                        <h2 className="font-display text-base font-bold text-white">
                          Included Courses &amp; Packages ({coursePackages.length})
                        </h2>
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                          {coursePackages.map((pkg) => (
                            <button
                              key={pkg.id}
                              type="button"
                              onClick={() => void openBatch(pkg)}
                              className="rounded-2xl bg-[#0a120e] hover:bg-[#0f1c15] border border-white/[0.1] hover:border-emerald-400/45 p-3.5 flex items-center gap-3 text-left cursor-pointer transition-colors"
                            >
                              <div className="w-16 h-12 rounded-xl overflow-hidden bg-[#060b08] border border-white/10 shrink-0">
                                {pkg.thumbnail ? (
                                  <img
                                    src={pkg.thumbnail}
                                    alt={pkg.title}
                                    referrerPolicy="no-referrer"
                                    className="w-full h-full object-cover"
                                  />
                                ) : (
                                  <div className="w-full h-full flex items-center justify-center text-emerald-400">
                                    <BookOpen className="w-5 h-5" />
                                  </div>
                                )}
                              </div>
                              <div className="min-w-0 flex-1">
                                <p className="text-sm font-bold text-white line-clamp-1">
                                  {pkg.title}
                                </p>
                                <p className="text-[11px] text-emerald-300 mt-0.5">
                                  Open Course #{pkg.id} →
                                </p>
                              </div>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
            ) : (
              /* ================= CONTENT TREE VIEW ================= */
              <div className="space-y-4">
                {/* Breadcrumb Path */}
                <div className="rounded-2xl bg-[#09120d] border border-white/[0.08] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    {folderStack.map((crumb, idx) => {
                      const isLast = idx === folderStack.length - 1;
                      return (
                        <React.Fragment key={`${crumb.id}-${idx}`}>
                          {idx > 0 && <ChevronRight className="w-3.5 h-3.5 text-zinc-500" />}
                          <button
                            type="button"
                            disabled={isLast}
                            onClick={() => navigateBreadcrumb(idx)}
                            className={`px-2.5 py-1 rounded-lg transition-colors ${
                              isLast
                                ? 'bg-emerald-500/15 text-emerald-300 font-bold'
                                : 'text-zinc-300 hover:text-white hover:bg-white/[0.06] cursor-pointer'
                            }`}
                          >
                            {crumb.title}
                          </button>
                        </React.Fragment>
                      );
                    })}
                  </div>

                  {folderStack.length > 1 && (
                    <button
                      type="button"
                      onClick={() => navigateBreadcrumb(folderStack.length - 2)}
                      className="px-3 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.1] text-xs font-semibold text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      <span>Up One Folder</span>
                    </button>
                  )}
                </div>

                {/* Type Filters & Search inside Folder */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-1.5 tabular-nums">
                    {(
                      [
                        { key: 'all', label: `All (${itemCounts.total})` },
                        { key: 'folder', label: `Folders (${itemCounts.folders})` },
                        { key: 'video', label: `Videos (${itemCounts.videos})` },
                        { key: 'pdf', label: `PDFs (${itemCounts.pdfs})` },
                        { key: 'test', label: `Tests (${itemCounts.tests})` },
                      ] as const
                    ).map((f) => (
                      <button
                        key={f.key}
                        type="button"
                        onClick={() => {
                          setItemFilter(f.key);
                          setVisibleItemsLimit(ITEMS_PER_PAGE);
                        }}
                        className={`px-3.5 py-1.5 rounded-full text-xs font-semibold border transition-colors cursor-pointer ${
                          itemFilter === f.key
                            ? 'bg-[#19c37d] border-[#19c37d] text-[#04120b]'
                            : 'bg-[#0a130e] border-white/[0.1] text-zinc-300 hover:text-white'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center bg-[#08100c] border border-white/[0.12] focus-within:border-emerald-400/55 rounded-full px-3.5 h-10 gap-2 sm:w-64">
                    <Search className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                    <input
                      type="text"
                      value={contentSearch}
                      onChange={(e) => setContentSearch(e.target.value)}
                      placeholder="Filter this folder..."
                      className="flex-1 min-w-0 bg-transparent text-xs text-white placeholder:text-zinc-500 focus:outline-none"
                    />
                    {contentSearch && (
                      <button
                        type="button"
                        onClick={() => setContentSearch('')}
                        className="text-zinc-400 hover:text-white cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Folder Items List */}
                {contentLoading ? (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                    {Array.from({ length: 6 }).map((_, i) => (
                      <div
                        key={i}
                        className="h-20 rounded-2xl bg-[#0a120e] border border-white/[0.08] animate-pulse"
                      />
                    ))}
                  </div>
                ) : contentError && filteredFolderItems.length === 0 ? (
                  <div className="rounded-2xl bg-[#0a120e] border border-white/[0.08] p-10 text-center space-y-2">
                    <FolderOpen className="w-8 h-8 text-zinc-500 mx-auto" />
                    <p className="text-sm font-semibold text-zinc-200">{contentError}</p>
                  </div>
                ) : filteredFolderItems.length === 0 ? (
                  <div className="rounded-2xl bg-[#0a120e] border border-white/[0.08] p-10 text-center text-sm text-zinc-400">
                    No matching items in this folder.
                  </div>
                ) : (
                  <>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                      {displayedFolderItems.map((item, idx) => {
                        const entityId = String(item.entity_id ?? item.data?.id ?? idx).trim();
                        const title = replaceStudyAceText(
                          String(item.title || item.data?.title || item.data?.test_name || 'Untitled')
                        );

                        if (item.type === 'folder') {
                          const cc = item.data?.content_counts;
                          const folderCount = cc?.folders?.total || cc?.folders?.direct || 0;
                          const vidCount = (cc?.video?.free || 0) + (cc?.video?.paid || 0);
                          const pdfCount = (cc?.pdf?.free || 0) + (cc?.pdf?.paid || 0);
                          const testCount = (cc?.test?.free || 0) + (cc?.test?.paid || 0);

                          return (
                            <button
                              key={`folder-${entityId}-${idx}`}
                              type="button"
                              onClick={() => openNestedFolder(item)}
                              className="group rounded-2xl bg-[#0a120e] hover:bg-[#0f1c15] border border-white/[0.1] hover:border-emerald-400/45 p-4 flex items-center justify-between gap-3 text-left cursor-pointer transition-colors"
                            >
                              <div className="flex items-center gap-3.5 min-w-0">
                                <div className="w-11 h-11 rounded-xl bg-emerald-500/12 border border-emerald-400/30 flex items-center justify-center text-[#19c37d] shrink-0">
                                  <Folder className="w-5 h-5" />
                                </div>
                                <div className="min-w-0">
                                  <h3 className="font-display text-sm sm:text-[15px] font-bold text-white truncate group-hover:text-emerald-300 transition-colors">
                                    {title}
                                  </h3>
                                  <p className="text-[11px] text-zinc-400 mt-0.5 tabular-nums truncate">
                                    {folderCount} Folders · {vidCount} Videos · {pdfCount} PDFs ·{' '}
                                    {testCount} Tests
                                  </p>
                                </div>
                              </div>
                              <ChevronRight className="w-4 h-4 text-zinc-400 group-hover:text-emerald-300 shrink-0" />
                            </button>
                          );
                        }

                        if (isTestContentItem(item)) {
                          const startStr = formatUnixTime(item.data?.schedule_start_time);
                          return (
                            <button
                              key={`test-${entityId}-${idx}`}
                              type="button"
                              onClick={() =>
                                setActiveTest({
                                  title,
                                  data: item.data || {},
                                })
                              }
                              className="rounded-2xl bg-[#0a120e] hover:bg-[#101c15] border border-amber-500/25 hover:border-amber-400/50 p-4 flex items-center justify-between gap-3 text-left cursor-pointer transition-colors"
                            >
                              <div className="flex items-center gap-3.5 min-w-0">
                                <div className="w-11 h-11 rounded-xl bg-amber-500/15 border border-amber-400/35 flex items-center justify-center text-amber-300 shrink-0">
                                  <ClipboardCheck className="w-5 h-5" />
                                </div>
                                <div className="min-w-0">
                                  <h3 className="font-display text-sm font-bold text-white line-clamp-1">
                                    {title}
                                  </h3>
                                  <p className="text-[11px] text-amber-300/90 mt-0.5 truncate tabular-nums">
                                    {startStr ? `Scheduled: ${startStr}` : 'Online Test Details'}
                                  </p>
                                </div>
                              </div>
                              <span className="px-2.5 py-1 rounded-lg bg-amber-500/15 text-amber-300 text-[11px] font-bold shrink-0">
                                View Test
                              </span>
                            </button>
                          );
                        }

                        if (isVideoContentItem(item)) {
                          const thumb = normalizeExternalUrl(String(item.data?.thumbnail || ''));
                          const durSec = Number(item.data?.duration || 0) || 0;
                          const opts = buildOptionsFromItem(item);
                          const hasPlayable = opts.length > 0;

                          return (
                            <div
                              key={`video-${entityId}-${idx}`}
                              className="rounded-2xl bg-[#0a120e] border border-white/[0.1] hover:border-emerald-400/45 p-3.5 flex items-center gap-3.5 transition-colors"
                            >
                              <button
                                type="button"
                                onClick={() =>
                                  void showVideoOptions(selectedBatch.id, entityId, item)
                                }
                                className="relative w-28 sm:w-32 aspect-video rounded-xl overflow-hidden bg-[#060b08] border border-white/10 shrink-0 cursor-pointer group"
                              >
                                {thumb ? (
                                  <img
                                    src={thumb}
                                    alt={title}
                                    referrerPolicy="no-referrer"
                                    className="w-full h-full object-cover"
                                  />
                                ) : (
                                  <div className="w-full h-full flex items-center justify-center text-emerald-400/70">
                                    <Film className="w-6 h-6" />
                                  </div>
                                )}
                                <div className="absolute inset-0 bg-black/35 group-hover:bg-black/20 flex items-center justify-center transition-colors">
                                  <div className="w-8 h-8 rounded-full bg-[#19c37d] text-[#04120b] flex items-center justify-center shadow">
                                    <Play className="w-4 h-4 fill-current ml-0.5" />
                                  </div>
                                </div>
                                {durSec > 0 && (
                                  <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-black/80 text-[10px] font-mono text-white tabular-nums">
                                    {formatClockDuration(durSec)}
                                  </span>
                                )}
                              </button>

                              <div className="min-w-0 flex-1 space-y-2">
                                <button
                                  type="button"
                                  onClick={() =>
                                    void showVideoOptions(selectedBatch.id, entityId, item)
                                  }
                                  className="text-left w-full cursor-pointer"
                                >
                                  <h3 className="font-display text-sm font-bold text-white line-clamp-2 hover:text-emerald-300 transition-colors">
                                    {title}
                                  </h3>
                                </button>
                                <div className="flex flex-wrap items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void showVideoOptions(selectedBatch.id, entityId, item)
                                    }
                                    className="px-3 py-1 rounded-lg bg-[#19c37d] hover:bg-[#22d38a] text-[#04120b] text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    <Play className="w-3 h-3 fill-current" />
                                    <span>{hasPlayable ? 'Watch / Quality' : 'Options'}</span>
                                  </button>
                                  {!hasPlayable && (
                                    <span className="inline-flex items-center gap-1 text-[11px] text-zinc-400">
                                      <Lock className="w-3 h-3 text-amber-400" />
                                      Locked by API
                                    </span>
                                  )}
                                </div>
                              </div>
                            </div>
                          );
                        }

                        // PDF / Notes / Document
                        const pdfUrl = normalizeExternalUrl(String(item.data?.file_url || ''));
                        const dlKey = `pdf-${entityId}`;

                        return (
                          <div
                            key={`pdf-${entityId}-${idx}`}
                            className="rounded-2xl bg-[#0a120e] border border-white/[0.1] p-4 flex items-center justify-between gap-3"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <div className="w-11 h-11 rounded-xl bg-sky-500/12 border border-sky-400/30 flex items-center justify-center text-sky-300 shrink-0">
                                <FileText className="w-5 h-5" />
                              </div>
                              <div className="min-w-0">
                                <h3 className="font-display text-sm font-bold text-white line-clamp-2">
                                  {title}
                                </h3>
                                <p className="text-[11px] text-zinc-400 mt-0.5">
                                  {pdfUrl ? 'PDF Document Ready' : 'Locked on Upstream API'}
                                </p>
                              </div>
                            </div>

                            {pdfUrl ? (
                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => setActivePdf({ title, url: pdfUrl })}
                                  className="px-3 py-1.5 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/35 text-xs font-bold text-sky-200 cursor-pointer"
                                >
                                  View
                                </button>
                                <button
                                  type="button"
                                  disabled={downloadingKey === dlKey}
                                  onClick={() => void handleDownloadPdf(pdfUrl, title, dlKey)}
                                  className="w-8 h-8 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/35 text-emerald-300 flex items-center justify-center cursor-pointer disabled:opacity-50"
                                  title="Download PDF"
                                  aria-label="Download PDF"
                                >
                                  {downloadingKey === dlKey ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  ) : (
                                    <Download className="w-3.5 h-3.5" />
                                  )}
                                </button>
                              </div>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/[0.04] border border-white/[0.08] text-[11px] text-zinc-400 shrink-0">
                                <Lock className="w-3 h-3 text-amber-400" />
                                Locked
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {filteredFolderItems.length > visibleItemsLimit && (
                      <div className="flex items-center justify-center gap-3 pt-2">
                        <button
                          type="button"
                          onClick={() => setVisibleItemsLimit((v) => v + ITEMS_PER_PAGE)}
                          className="px-5 py-2.5 rounded-full bg-[#19c37d] hover:bg-[#22d38a] text-[#04120b] text-xs font-display font-bold cursor-pointer"
                        >
                          Load More ({filteredFolderItems.length - visibleItemsLimit} remaining)
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        )}
      </main>

      {/* ================= showVideoOptions(courseId, contentId) MODAL ================= */}
      <AnimatePresence>
        {videoOptionsModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-md p-4"
            role="dialog"
            aria-modal="true"
            aria-label="Video Options"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 14 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 10 }}
              transition={{ duration: 0.2, ease: EASE_SMOOTH }}
              className="w-full max-w-lg rounded-2xl bg-[#0a120e] border border-emerald-500/35 shadow-2xl overflow-hidden"
            >
              <div className="px-5 py-4 border-b border-white/[0.08] bg-[#08100c] flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-full overflow-hidden border border-emerald-400/40 shrink-0">
                    <AppThumbnail src={logoUrl} alt={displayBrand} className="w-full h-full object-cover" />
                  </div>
                  <div className="min-w-0">
                    <span className="block text-[10px] font-bold uppercase tracking-[0.14em] text-[#19c37d]">
                      {displayBrand} · Video Options
                    </span>
                    <h3 className="font-display text-sm font-bold text-white truncate">
                      {videoOptionsModal.title}
                    </h3>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setVideoOptionsModal(null)}
                  className="w-8 h-8 rounded-lg flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/[0.08] cursor-pointer"
                  aria-label="Close"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
                <div className="flex items-center justify-between text-xs text-zinc-400 tabular-nums">
                  <span>
                    Course #{videoOptionsModal.courseId} · Content #{videoOptionsModal.contentId}
                  </span>
                  {videoOptionsModal.durationSec > 0 && (
                    <span>Duration: {formatClockDuration(videoOptionsModal.durationSec)}</span>
                  )}
                </div>

                {videoOptionsModal.loading ? (
                  <div className="py-8 flex flex-col items-center justify-center gap-2 text-xs text-zinc-300">
                    <Loader2 className="w-6 h-6 text-[#19c37d] animate-spin" />
                    <span>Resolving video qualities...</span>
                  </div>
                ) : videoOptionsModal.options.length === 0 ? (
                  <div className="rounded-xl bg-amber-500/10 border border-amber-400/30 p-4 text-xs text-amber-200 leading-relaxed">
                    {videoOptionsModal.error ||
                      'No stream or download URLs were returned by the API for this lecture.'}
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {videoOptionsModal.options.map((opt) => {
                      const dlKey = `opt-${opt.id}`;
                      const fallbackMp4 =
                        videoOptionsModal.options.find((o) => o.kind === 'download')?.url || opt.url;
                      return (
                        <div
                          key={opt.id}
                          className="rounded-xl bg-[#07100b] border border-white/[0.08] p-3 flex items-center justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <p className="text-xs sm:text-sm font-bold text-white truncate">
                              {opt.label}
                            </p>
                            <p className="text-[11px] text-zinc-400">
                              {opt.kind === 'stream'
                                ? 'Adaptive HLS Stream'
                                : 'Direct MP4 Quality'}
                            </p>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() =>
                                playVideoOption(
                                  videoOptionsModal.courseId,
                                  videoOptionsModal.contentId,
                                  videoOptionsModal.title,
                                  videoOptionsModal.thumbnail,
                                  videoOptionsModal.durationSec,
                                  opt.url,
                                  fallbackMp4
                                )
                              }
                              className="px-3.5 py-2 rounded-xl bg-[#19c37d] hover:bg-[#22d38a] text-[#04120b] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              <Play className="w-3.5 h-3.5 fill-current" />
                              <span>Play</span>
                            </button>

                            <button
                              type="button"
                              disabled={Boolean(downloadingKey)}
                              onClick={() =>
                                void handleDownloadVideo(
                                  opt.url,
                                  `${videoOptionsModal.title} - ${opt.label}`,
                                  dlKey
                                )
                              }
                              className="px-3 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.12] text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-90 tabular-nums"
                            >
                              {downloadingKey === dlKey ? (
                                <>
                                  <CircularDownloadRing
                                    progress={downloadProgress ?? 0}
                                    size={20}
                                    accent="emerald"
                                  />
                                  <span>{Math.round(downloadProgress ?? 0)}%</span>
                                </>
                              ) : (
                                <>
                                  <Download className="w-3.5 h-3.5" />
                                  <span className="hidden sm:inline">Download</span>
                                </>
                              )}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ================= SHADOW STUDY CUSTOM VIDEO PLAYER ================= */}
      <AnimatePresence>
        {activeVideo && (
          <motion.div
            ref={playerShellRef}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onMouseMove={resetControlsHide}
            onClick={resetControlsHide}
            className="fixed inset-0 z-50 bg-black flex flex-col justify-center items-center select-none"
          >
            <video
              ref={videoElRef}
              playsInline
              poster={activeVideo.thumbnail || undefined}
              onClick={togglePlayPause}
              onPlay={() => setIsPlaying(true)}
              onPause={() => setIsPlaying(false)}
              onTimeUpdate={() => {
                const el = videoElRef.current;
                if (!el) return;
                setCurrentTime(el.currentTime);
                if (el.duration && Number.isFinite(el.duration)) setDuration(el.duration);
                if (el.buffered.length > 0 && el.duration > 0) {
                  setBufferedPct(
                    Math.min(100, (el.buffered.end(el.buffered.length - 1) / el.duration) * 100)
                  );
                }
              }}
              onLoadedMetadata={() => {
                const el = videoElRef.current;
                if (!el) return;
                if (el.duration && Number.isFinite(el.duration)) setDuration(el.duration);
                if (activeVideo.lastWatchedSec > 5) {
                  el.currentTime = activeVideo.lastWatchedSec;
                }
              }}
              className={`w-full h-full ${
                videoFitMode === 'cover' ? 'object-cover' : 'object-contain'
              }`}
            />

            {/* Top Player Bar with Top-Right Download Button */}
            {!isPlayerLocked && (
              <div
                className={`absolute inset-x-0 top-0 z-20 bg-gradient-to-b from-black/90 via-black/55 to-transparent px-3 sm:px-5 py-3 flex items-center justify-between gap-3 transition-opacity duration-200 ${
                  controlsVisible || !isPlaying || downloadingKey === 'player-dl'
                    ? 'opacity-100'
                    : 'opacity-0 pointer-events-none'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <button
                    type="button"
                    onClick={() => {
                      if (document.fullscreenElement) {
                        void exitFullscreenAndLandscape();
                      }
                      setActiveVideo(null);
                    }}
                    className="w-9 h-9 rounded-full bg-white/15 hover:bg-white/25 backdrop-blur-md flex items-center justify-center text-white cursor-pointer shrink-0"
                    aria-label="Close player"
                  >
                    <ArrowLeft className="w-4 h-4" />
                  </button>
                  <div className="min-w-0">
                    <span className="block text-[10px] font-bold uppercase tracking-wider text-[#19c37d]">
                      {displayBrand}
                    </span>
                    <h3 className="text-sm font-bold text-white truncate">{activeVideo.title}</h3>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={Boolean(downloadingKey)}
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleDownloadVideo(
                        activeVideo.downloadUrl || activeVideo.url,
                        activeVideo.title,
                        'player-dl'
                      );
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#19c37d]/25 hover:bg-[#19c37d]/40 border border-[#19c37d]/50 backdrop-blur-md text-xs font-bold text-emerald-200 cursor-pointer disabled:opacity-95 tabular-nums"
                    title="Download Video"
                  >
                    {downloadingKey === 'player-dl' ? (
                      <>
                        <CircularDownloadRing
                          progress={downloadProgress ?? 0}
                          size={22}
                          accent="emerald"
                        />
                        <span>{Math.round(downloadProgress ?? 0)}%</span>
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
                  >
                    <ZoomIn className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">
                      {videoFitMode === 'cover' ? 'Cover' : 'Contain'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setIsPlayerLocked(true);
                      setSettingsOpen(false);
                    }}
                    className="w-9 h-9 rounded-full bg-white/15 hover:bg-white/25 backdrop-blur-md flex items-center justify-center text-white cursor-pointer"
                    title="Lock Controls"
                  >
                    <Lock className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}

            {isPlayerLocked && controlsVisible && (
              <button
                type="button"
                onClick={() => setIsPlayerLocked(false)}
                className="absolute top-4 right-4 z-30 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-black/75 border border-white/25 text-xs font-bold text-white backdrop-blur-md cursor-pointer"
              >
                <Unlock className="w-3.5 h-3.5 text-emerald-400" />
                <span>Unlock</span>
              </button>
            )}

            {playerLoading && (
              <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/65 pointer-events-none gap-2">
                <Loader2 className="w-9 h-9 text-emerald-400 animate-spin" />
                <span className="text-xs text-zinc-300">Loading {displayBrand} stream...</span>
              </div>
            )}

            {resumedBanner && (
              <div className="absolute top-16 left-4 px-3 py-1.5 rounded-lg bg-black/80 border border-emerald-400/40 text-xs font-medium text-emerald-300 flex items-center gap-1.5 pointer-events-none z-20">
                <Clock className="w-3.5 h-3.5" />
                {resumedBanner}
              </div>
            )}

            {playerError && (
              <div className="absolute top-16 inset-x-4 sm:inset-x-auto sm:left-1/2 sm:-translate-x-1/2 z-20 px-4 py-2 rounded-xl bg-rose-950/90 border border-rose-500/40 text-xs text-rose-200 text-center">
                {playerError}
              </div>
            )}

            {!playerLoading && !isPlaying && !isPlayerLocked && (
              <button
                type="button"
                onClick={togglePlayPause}
                aria-label="Play video"
                className="absolute inset-0 m-auto w-16 h-16 rounded-full bg-[#10b981] hover:bg-[#34d399] text-zinc-950 flex items-center justify-center shadow-[0_0_28px_rgba(16,185,129,0.55)] cursor-pointer z-10"
              >
                <Play className="w-7 h-7 ml-0.5 fill-current" />
              </button>
            )}

            {/* Bottom Transport Bar */}
            {!isPlayerLocked && (
              <div
                className={`absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/95 via-black/75 to-transparent pt-10 pb-3.5 px-3 sm:px-5 space-y-2.5 transition-opacity duration-200 ${
                  controlsVisible || !isPlaying ? 'opacity-100' : 'opacity-0 pointer-events-none'
                }`}
              >
                <div className="flex items-center gap-2.5 sm:gap-3">
                  <span className="text-xs font-mono font-semibold text-white tabular-nums shrink-0">
                    {formatPlayerTime(currentTime)}
                    {duration > 0 ? ` / ${formatPlayerTime(duration)}` : ''}
                  </span>
                  <div className="relative flex-1 h-5 flex items-center cursor-pointer">
                    <div className="w-full h-2 rounded-full bg-white/20 overflow-hidden relative">
                      <div
                        className="absolute inset-y-0 left-0 bg-white/30 rounded-full"
                        style={{ width: `${bufferedPct}%` }}
                      />
                      <div
                        className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-[#059669] via-[#10b981] to-[#34d399]"
                        style={{
                          width: `${
                            duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0
                          }%`,
                        }}
                      />
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={duration || 100}
                      step={0.5}
                      value={Math.min(currentTime, duration || 100)}
                      onChange={(e) => {
                        const t = Number(e.target.value);
                        setCurrentTime(t);
                        if (videoElRef.current) videoElRef.current.currentTime = t;
                        resetControlsHide();
                      }}
                      aria-label="Seek timeline"
                      className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 sm:gap-3">
                    <button
                      type="button"
                      onClick={() => seekBy(-10)}
                      className="w-9 h-9 rounded-full hover:bg-white/15 flex items-center justify-center text-white cursor-pointer"
                      aria-label="Rewind 10s"
                    >
                      <RotateCcw className="w-5 h-5" />
                    </button>
                    <button
                      type="button"
                      onClick={togglePlayPause}
                      className="w-11 h-11 rounded-full bg-[#10b981] hover:bg-[#34d399] text-zinc-950 flex items-center justify-center cursor-pointer"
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
                      aria-label="Forward 10s"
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
                        className="w-14 sm:w-20 accent-[#10b981] cursor-pointer"
                      />
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 sm:gap-2">
                    <button
                      type="button"
                      onClick={() => void togglePip()}
                      className="w-9 h-9 rounded-lg hover:bg-white/15 flex items-center justify-center text-white cursor-pointer"
                      title="Picture in Picture"
                    >
                      <PictureInPicture2 className="w-4 h-4" />
                    </button>

                    {/* Comments beside Settings */}
                    <button
                      type="button"
                      onClick={() => {
                        setSettingsOpen(false);
                        setCommentsOpen((v) => !v);
                      }}
                      className={`h-9 px-2.5 rounded-lg inline-flex items-center gap-1.5 text-xs font-semibold cursor-pointer ${
                        commentsOpen
                          ? 'bg-[#10b981] text-zinc-950 font-bold'
                          : 'hover:bg-white/15 text-white'
                      }`}
                    >
                      <MessageSquare className="w-4 h-4" />
                      <span className="hidden sm:inline">Comments</span>
                      {commentsCount > 0 && (
                        <span className="px-1.5 py-0.5 rounded-full bg-[#10b981] text-zinc-950 text-[10px] font-bold tabular-nums">
                          {commentsCount}
                        </span>
                      )}
                    </button>

                    <div className="relative">
                      <button
                        type="button"
                        onClick={() => {
                          setCommentsOpen(false);
                          setSettingsOpen((v) => !v);
                        }}
                        className="w-9 h-9 rounded-lg hover:bg-white/15 flex items-center justify-center text-white cursor-pointer"
                        title="Settings"
                      >
                        <Settings className="w-4 h-4" />
                      </button>
                      {settingsOpen && (
                        <div className="absolute right-0 bottom-11 w-48 rounded-xl bg-[#14161f] border border-white/15 shadow-2xl p-2 space-y-2 z-30">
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
                                      ? 'bg-[#10b981] text-zinc-950 font-bold'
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
                                    if (hlsRef.current) {
                                      hlsRef.current.currentLevel = -1;
                                    }
                                    shakaRef.current?.configure?.({ abr: { enabled: true } });
                                    setSelectedQualityLabel('Auto');
                                    setSettingsOpen(false);
                                  }}
                                  className={`w-full text-left px-2 py-1 rounded text-xs cursor-pointer ${
                                    selectedQualityLabel === 'Auto'
                                      ? 'bg-[#10b981] text-zinc-950 font-bold'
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
                                        hlsRef.current &&
                                        typeof hlsTrack?.hlsLevelIndex === 'number'
                                      ) {
                                        hlsRef.current.currentLevel = hlsTrack.hlsLevelIndex;
                                      } else {
                                        const pl = shakaRef.current;
                                        if (pl?.configure && pl?.selectVariantTrack) {
                                          pl.configure({ abr: { enabled: false } });
                                          pl.selectVariantTrack(opt.track, true);
                                        }
                                      }
                                      setSelectedQualityLabel(opt.label);
                                      setSettingsOpen(false);
                                    }}
                                    className={`w-full text-left px-2 py-1 rounded text-xs cursor-pointer ${
                                      selectedQualityLabel === opt.label
                                        ? 'bg-[#10b981] text-zinc-950 font-bold'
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

            <VideoCommentsPanel
              open={commentsOpen}
              videoKey={activeVideoCommentKey}
              videoTitle={activeVideo.title}
              defaultAuthorName={localStudentName || studentName}
              isAdmin={isAdmin}
              accent="emerald"
              onCountChange={setCommentsCount}
              onClose={() => setCommentsOpen(false)}
            />
          </motion.div>
        )}
      </AnimatePresence>

      {/* ================= PDF VIEWER MODAL ================= */}
      <AnimatePresence>
        {activePdf && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex flex-col bg-black/95 backdrop-blur-md"
          >
            <div className="h-14 px-4 border-b border-white/10 bg-[#08100c] flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-7 h-7 rounded-full overflow-hidden border border-emerald-400/40 shrink-0">
                  <AppThumbnail src={logoUrl} alt={displayBrand} className="w-full h-full object-cover" />
                </div>
                <h3 className="font-display text-sm font-bold text-white truncate">
                  {activePdf.title}
                </h3>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleDownloadPdf(activePdf.url, activePdf.title, 'pdf-modal')}
                  className="px-3 py-1.5 rounded-lg bg-[#19c37d] text-[#04120b] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download</span>
                </button>
                <a
                  href={activePdf.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-semibold text-white inline-flex items-center gap-1"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Open Tab</span>
                </a>
                <button
                  type="button"
                  onClick={() => setActivePdf(null)}
                  className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <iframe
              src={activePdf.url}
              title={activePdf.title}
              className="w-full flex-1 bg-white"
            />
          </motion.div>
        )}
      </AnimatePresence>

      {/* ================= TEST METADATA MODAL ================= */}
      <AnimatePresence>
        {activeTest && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-md p-4"
          >
            <div className="w-full max-w-md rounded-2xl bg-[#0a120e] border border-amber-400/35 shadow-2xl overflow-hidden">
              <div className="px-5 py-4 border-b border-white/[0.08] bg-[#08100c] flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-amber-300">
                    {displayBrand} · Test Information
                  </span>
                  <h3 className="font-display text-sm font-bold text-white truncate">
                    {activeTest.title}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTest(null)}
                  className="w-8 h-8 rounded-lg flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/[0.08] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="p-5 space-y-3 text-xs text-zinc-300">
                <div className="grid grid-cols-2 gap-3">
                  <div className="rounded-xl bg-white/[0.03] border border-white/[0.07] p-3">
                    <span className="block text-[10px] uppercase text-zinc-400">Test ID</span>
                    <span className="font-bold text-white tabular-nums">
                      #{activeTest.data.id || '-'}
                    </span>
                  </div>
                  <div className="rounded-xl bg-white/[0.03] border border-white/[0.07] p-3">
                    <span className="block text-[10px] uppercase text-zinc-400">Format</span>
                    <span className="font-bold text-white uppercase">
                      {activeTest.data.type || 'Test'}
                    </span>
                  </div>
                </div>
                {formatUnixTime(activeTest.data.schedule_start_time) && (
                  <div className="rounded-xl bg-white/[0.03] border border-white/[0.07] p-3 flex items-center justify-between">
                    <span className="text-zinc-400">Start Time</span>
                    <span className="font-semibold text-white tabular-nums">
                      {formatUnixTime(activeTest.data.schedule_start_time)}
                    </span>
                  </div>
                )}
                {formatUnixTime(activeTest.data.schedule_end_time) && (
                  <div className="rounded-xl bg-white/[0.03] border border-white/[0.07] p-3 flex items-center justify-between">
                    <span className="text-zinc-400">End Time</span>
                    <span className="font-semibold text-white tabular-nums">
                      {formatUnixTime(activeTest.data.schedule_end_time)}
                    </span>
                  </div>
                )}
                {formatUnixTime(activeTest.data.result_specific_time) && (
                  <div className="rounded-xl bg-white/[0.03] border border-white/[0.07] p-3 flex items-center justify-between">
                    <span className="text-zinc-400">Result Release</span>
                    <span className="font-semibold text-white tabular-nums">
                      {formatUnixTime(activeTest.data.result_specific_time)}
                    </span>
                  </div>
                )}
                <div className="rounded-xl bg-amber-500/10 border border-amber-400/25 p-3 text-amber-200 leading-relaxed">
                  {Number(activeTest.data.is_locked) === 1
                    ? 'Online test attempt questions are protected on the source server. Check adjacent folders for test question paper PDFs, answer keys, and video solutions.'
                    : 'Test schedule and metadata loaded from the Course API.'}
                </div>
                {normalizeExternalUrl(String(activeTest.data.syllabus_url || '')) && (
                  <button
                    type="button"
                    onClick={() => {
                      const sUrl = normalizeExternalUrl(String(activeTest.data.syllabus_url || ''));
                      setActiveTest(null);
                      setActivePdf({ title: `${activeTest.title} - Syllabus`, url: sUrl });
                    }}
                    className="w-full py-2.5 rounded-xl bg-[#19c37d] text-[#04120b] font-bold cursor-pointer"
                  >
                    Open Test Syllabus PDF
                  </button>
                )}
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <StudentNameEntryModal
        open={Boolean(pendingBatchForName)}
        appName="Mission Jeet"
        logoUrl={logoUrl}
        initialName={localStudentName || studentName}
        subtitle={
          pendingBatchForName
            ? `Enter your name below to open "${replaceStudyAceText(pendingBatchForName.batch.title)}" batch.`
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
            void proceedOpenBatch(target.batch, target.forceRefresh, cleanName);
          }
        }}
      />

      {/* Toast */}
      <AnimatePresence>
        {toastMsg && (
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 10 }}
            className="fixed bottom-5 left-1/2 -translate-x-1/2 z-[60] px-4 py-2.5 rounded-xl bg-[#0c1410] border border-emerald-500/40 text-xs font-medium text-emerald-200 shadow-xl"
          >
            {toastMsg}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
