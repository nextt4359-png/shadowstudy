import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Bookmark,
  ChevronRight,
  Clock,
  Download,
  ExternalLink,
  FileText,
  Film,
  Folder,
  FolderOpen,
  GraduationCap,
  Image as ImageIcon,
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
import { buildVideoCommentKey, formatClockDuration } from '../types/portal';
import { AppThumbnail } from '../lib/defaultIcons';
import { downloadVideoFile, inferSafeDownloadFilename } from '../lib/downloadFile';
import {
  enterFullscreenAndLandscape,
  exitFullscreenAndLandscape,
} from '../lib/fullscreenLandscape';
import { CircularDownloadRing } from './CircularDownloadRing';
import { StudentNameEntryModal } from './StudentNameEntryModal';
import { VideoCommentsPanel } from './VideoCommentsPanel';
import { recordStudentActivity } from '../lib/portalStore';

const BATCHES_PER_PAGE = 10;
const ITEMS_PER_PAGE = 30;
const SAVED_SF_BATCHES_KEY = 'shadow_study_sf_saved_v1';
const VIDEO_PROGRESS_KEY = 'shadow_study_sf_progress_v1';
const EASE_SMOOTH: [number, number, number, number] = [0.16, 1, 0.3, 1];

interface SfBatchesViewProps {
  brandName: string;
  logoUrl: string;
  isAdmin: boolean;
  adminView?: boolean;
  studentName?: string;
  onStudentNameSet?: (name: string) => void;
  onBack: () => void;
}

export interface SfCourseItem {
  id: string;
  course_name: string;
  course_slug: string;
  cover_image: string;
  video_count: number;
  pdf_count: number;
  test_count: number;
  price: number;
  root_folder_id: string;
  is_unlocked: boolean;
  classLabel: string;
  isCbsePriority: boolean;
  priorityScore: number;
}

export interface SfFolderContentItem {
  id: string;
  parent_id: string;
  Title: string;
  description: string;
  material_type: 'FOLDER' | 'VIDEO' | 'PDF' | 'IMAGE' | string;
  thumbnail: string;
  duration: number;
  videos_count: number;
  files_count: number;
  tests_count: number;
  images_count: number;
  date_and_time: string;
  live_status: string;
  pdf_proxy_url: string;
}

interface SfStreamQuality {
  quality: string;
  url: string;
}

interface ActiveSfVideo {
  courseId: string;
  videoId: string;
  title: string;
  thumbnail: string;
  url: string;
  qualities: SfStreamQuality[];
  selectedQuality: string;
  durationSec: number;
  lastWatchedSec: number;
  pdfUrl?: string;
}

type BatchFilterKey = 'all' | 'cbse910' | 'class11' | 'class12' | 'exams';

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

export const SfBatchesView: React.FC<SfBatchesViewProps> = ({
  brandName,
  logoUrl,
  isAdmin,
  adminView = false,
  studentName = '',
  onStudentNameSet,
  onBack,
}) => {
  const displayBrand = (brandName || 'SHADOW STUDY').trim() || 'SHADOW STUDY';

  const [pendingBatchForName, setPendingBatchForName] = useState<SfCourseItem | null>(null);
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

  const [courses, setCourses] = useState<SfCourseItem[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogRefreshing, setCatalogRefreshing] = useState(false);
  const [catalogError, setCatalogError] = useState('');

  const [batchTab, setBatchTab] = useState<'all' | 'saved'>('all');
  const [classFilter, setClassFilter] = useState<BatchFilterKey>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [batchPage, setBatchPage] = useState(1);

  const [savedIds, setSavedIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(SAVED_SF_BATCHES_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.map(String) : [];
    } catch {
      return [];
    }
  });

  // Selected batch & nested folder explorer state
  const [selectedBatch, setSelectedBatch] = useState<SfCourseItem | null>(null);
  const [folderStack, setFolderStack] = useState<Array<{ id: string; title: string }>>([]);
  const [folderItems, setFolderItems] = useState<SfFolderContentItem[]>([]);
  const [contentLoading, setContentLoading] = useState(false);
  const [contentError, setContentError] = useState('');
  const [itemFilter, setItemFilter] = useState<'all' | 'FOLDER' | 'VIDEO' | 'PDF' | 'IMAGE'>('all');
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

  // Media modals & downloads
  const [resolvingVideoId, setResolvingVideoId] = useState('');
  const [activePdf, setActivePdf] = useState<{ title: string; url: string } | null>(null);
  const [activeImage, setActiveImage] = useState<{ title: string; url: string } | null>(null);
  const [downloadingKey, setDownloadingKey] = useState('');
  const [downloadProgress, setDownloadProgress] = useState<number | null>(null);

  // Video Player state
  const [activeVideo, setActiveVideo] = useState<ActiveSfVideo | null>(null);
  const [playerLoading, setPlayerLoading] = useState(false);
  const [playerError, setPlayerError] = useState('');
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedPct, setBufferedPct] = useState(0);
  const [volume, setVolume] = useState(1);
  const [isMuted, setIsMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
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
  const shakaRef = useRef<{ destroy?: () => Promise<void> | void } | null>(null);
  const isCleaningUpRef = useRef(false);
  const hideControlsTimerRef = useRef<number | null>(null);
  const folderCacheRef = useRef<Map<string, SfFolderContentItem[]>>(new Map());

  useEffect(() => {
    const prevTitle = document.title;
    document.title = selectedBatch
      ? `${selectedBatch.course_name} · ${displayBrand}`
      : `S-ADD-F Batches · ${displayBrand}`;
    return () => {
      document.title = prevTitle;
    };
  }, [selectedBatch, displayBrand]);

  const loadCourses = useCallback(async (opts?: { forceRefresh?: boolean }) => {
    const forceRefresh = Boolean(opts?.forceRefresh);
    if (forceRefresh) {
      setCatalogRefreshing(true);
    } else {
      setCatalogLoading(true);
    }
    setCatalogError('');

    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 18000);
    try {
      const resp = await fetch(`/api/sf/courses${forceRefresh ? '?refresh=1' : ''}`, {
        method: 'GET',
        credentials: 'include',
        cache: 'no-store',
        signal: controller.signal,
      });
      const json = (await resp.json()) as {
        success?: boolean;
        data?: SfCourseItem[];
        error?: string;
      };
      if (!resp.ok || !json?.success) {
        throw new Error(json?.error || `Failed to load batches (HTTP ${resp.status})`);
      }
      const list = Array.isArray(json.data) ? json.data : [];
      setCourses(list);
    } catch (err) {
      setCatalogError(
        err instanceof Error
          ? err.message
          : 'Unable to fetch live batches right now. Please try again.'
      );
    } finally {
      window.clearTimeout(timer);
      setCatalogLoading(false);
      setCatalogRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadCourses();
  }, [loadCourses]);

  const loadFolderContents = useCallback(
    async (courseId: string, parentId: string, forceRefresh = false) => {
      const cacheKey = `${courseId}:${parentId}`;
      setContentLoading(true);
      setContentError('');
      setVisibleItemsLimit(ITEMS_PER_PAGE);
      setContentSearch('');
      setItemFilter('all');

      if (!forceRefresh && folderCacheRef.current.has(cacheKey)) {
        const cached = folderCacheRef.current.get(cacheKey)!;
        setFolderItems(cached);
        setContentLoading(false);
        return;
      }

      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 18000);
      try {
        const resp = await fetch('/api/sf/folder-contents', {
          method: 'POST',
          credentials: 'include',
          cache: 'no-store',
          signal: controller.signal,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ course_id: courseId, parent_id: parentId }),
        });
        const json = (await resp.json()) as {
          success?: boolean;
          data?: SfFolderContentItem[];
          error?: string;
        };
        if (!resp.ok || !json?.success) {
          throw new Error(json?.error || `Folder request failed (HTTP ${resp.status})`);
        }
        const items = Array.isArray(json.data) ? json.data : [];
        folderCacheRef.current.set(cacheKey, items);
        setFolderItems(items);
        if (items.length === 0) {
          setContentError('No items found inside this folder yet.');
        }
      } catch (err) {
        setFolderItems([]);
        setContentError(
          err instanceof Error ? err.message : 'Unable to fetch folder content. Tap Retry.'
        );
      } finally {
        window.clearTimeout(timer);
        setContentLoading(false);
      }
    },
    []
  );

  const proceedOpenBatch = useCallback(
    (course: SfCourseItem, resolvedName: string) => {
      if (resolvedName) {
        const now = Date.now();
        if (
          !lastRecordedBatchRef.current ||
          lastRecordedBatchRef.current.id !== course.id ||
          now - lastRecordedBatchRef.current.at > 2500
        ) {
          lastRecordedBatchRef.current = { id: course.id, at: now };
          void recordStudentActivity({
            studentName: resolvedName,
            appName: 'S-ADD-F',
            portalTarget: 'internal',
            eventType: 'batch_click',
            batchId: course.id,
            batchTitle: course.course_name,
          });
        }
      }
      setSelectedBatch(course);
      const rootId = course.root_folder_id || '0';
      setFolderStack([{ id: rootId, title: 'Batch Content' }]);
      setFolderItems([]);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      void loadFolderContents(course.id, rootId);
    },
    [loadFolderContents]
  );

  const openBatch = useCallback(
    (course: SfCourseItem) => {
      if (adminView) {
        proceedOpenBatch(course, '');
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
        setPendingBatchForName(course);
        return;
      }

      proceedOpenBatch(course, resolvedName);
    },
    [adminView, studentName, localStudentName, proceedOpenBatch]
  );

  const openNestedFolder = (folder: SfFolderContentItem) => {
    if (!selectedBatch || !folder.id) return;
    setFolderStack((prev) => {
      const existingIdx = prev.findIndex((c) => c.id === folder.id);
      if (existingIdx >= 0) return prev.slice(0, existingIdx + 1);
      return [...prev, { id: folder.id, title: folder.Title || 'Folder' }];
    });
    void loadFolderContents(selectedBatch.id, folder.id);
  };

  const navigateBreadcrumb = (index: number) => {
    if (!selectedBatch) return;
    const target = folderStack[index];
    if (!target) return;
    setFolderStack((prev) => prev.slice(0, index + 1));
    void loadFolderContents(selectedBatch.id, target.id);
  };

  const toggleSaveBatch = (course: SfCourseItem) => {
    setSavedIds((prev) => {
      const exists = prev.includes(course.id);
      const next = exists ? prev.filter((id) => id !== course.id) : [...prev, course.id];
      try {
        localStorage.setItem(SAVED_SF_BATCHES_KEY, JSON.stringify(next));
      } catch {
        // ignore storage failures
      }
      showToast(
        exists ? `Removed "${course.course_name}" from Saved` : `Saved "${course.course_name}"`
      );
      return next;
    });
  };

  const openVideoLecture = async (item: SfFolderContentItem) => {
    if (!selectedBatch || !item.id) return;
    setResolvingVideoId(item.id);
    try {
      const resp = await fetch('/api/sf/video-details', {
        method: 'POST',
        credentials: 'include',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ course_id: selectedBatch.id, video_id: item.id }),
      });
      const json = (await resp.json()) as {
        success?: boolean;
        stream_url?: string;
        qualities?: SfStreamQuality[];
        error?: string;
      };
      if (!resp.ok || !json?.success) {
        throw new Error(json?.error || `Stream unavailable (HTTP ${resp.status})`);
      }
      const qualities = Array.isArray(json.qualities) ? json.qualities : [];
      const streamUrl = json.stream_url || qualities[0]?.url || '';
      if (!streamUrl) {
        throw new Error('Lecture stream is not available yet for this video.');
      }

      const matchedQuality =
        qualities.find((q) => q.url === streamUrl)?.quality || qualities[0]?.quality || 'Auto';

      let lastSec = 0;
      try {
        const raw = localStorage.getItem(VIDEO_PROGRESS_KEY);
        const map = raw ? (JSON.parse(raw) as Record<string, number>) : {};
        const saved = Number(map[`${selectedBatch.id}:${item.id}`] || 0);
        if (saved > 5 && (!item.duration || saved < item.duration - 15)) {
          lastSec = saved;
        }
      } catch {
        // ignore
      }

      setPlayerError('');
      setPlayerLoading(true);
      setIsPlaying(false);
      setCurrentTime(0);
      setDuration(item.duration || 0);
      setBufferedPct(0);
      setSettingsOpen(false);
      setCommentsOpen(false);
      setIsPlayerLocked(false);
      setControlsVisible(true);
      setResumedBanner(lastSec > 5 ? `Resumed from ${formatPlayerTime(lastSec)}` : '');

      setActiveVideo({
        courseId: selectedBatch.id,
        videoId: item.id,
        title: item.Title,
        thumbnail: item.thumbnail,
        url: streamUrl,
        qualities,
        selectedQuality: matchedQuality,
        durationSec: item.duration || 0,
        lastWatchedSec: lastSec,
        pdfUrl: item.pdf_proxy_url || undefined,
      });
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to play this video right now.');
    } finally {
      setResolvingVideoId('');
    }
  };

  const switchStreamQuality = (q: SfStreamQuality) => {
    const resumeAt = videoElRef.current?.currentTime || currentTime || 0;
    setSettingsOpen(false);
    setPlayerError('');
    setPlayerLoading(true);
    setActiveVideo((prev) =>
      prev
        ? {
            ...prev,
            url: q.url,
            selectedQuality: q.quality,
            lastWatchedSec: resumeAt,
          }
        : prev
    );
  };

  // Boot hls.js (for HLS .m3u8 / MPEG-TS .tsa streams), Shaka (for .mpd), or native video
  useEffect(() => {
    if (!activeVideo || !videoElRef.current) return;
    const videoEl = videoElRef.current;
    let cancelled = false;
    let localShaka: InstanceType<typeof shaka.Player> | null = null;
    let localHls: Hls | null = null;

    const cleanupPlayer = async () => {
      isCleaningUpRef.current = true;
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
      isCleaningUpRef.current = false;
    };

    const finishReady = () => {
      if (cancelled) return;
      if (activeVideo.lastWatchedSec > 3) {
        try {
          videoEl.currentTime = activeVideo.lastWatchedSec;
        } catch {
          // ignore
        }
      }
      videoEl.playbackRate = playbackRate;
      setPlayerError('');
      setPlayerLoading(false);
      void videoEl.play().catch(() => {
        // wait for user tap if autoplay blocked
      });
    };

    const boot = async () => {
      await cleanupPlayer();
      if (cancelled) return;

      let decodedUrl = activeVideo.url;
      try {
        decodedUrl = decodeURIComponent(activeVideo.url);
      } catch {
        // keep raw URL
      }
      const isDash =
        /\.mpd(\?|$)/i.test(activeVideo.url) || /\.mpd(\?|$)/i.test(decodedUrl);
      const isHls =
        !isDash &&
        (/\.m3u8(\?|$)/i.test(activeVideo.url) ||
          /\.m3u8(\?|$)/i.test(decodedUrl) ||
          /\/api\/sf\/upstream\/api\/(?:drm-playlist\.m3u8|proxy-stream)/i.test(activeVideo.url));

      if (isHls) {
        if (Hls.isSupported()) {
          localHls = new Hls({
            enableWorker: true,
            lowLatencyMode: false,
            maxBufferLength: 30,
            maxMaxBufferLength: 60,
            manifestLoadingTimeOut: 25000,
            fragLoadingTimeOut: 25000,
            xhrSetup: (xhr) => {
              xhr.withCredentials = true;
            },
          });
          hlsRef.current = localHls;

          let networkRetries = 0;
          let mediaRetries = 0;

          localHls.on(Hls.Events.MANIFEST_PARSED, () => {
            finishReady();
          });

          localHls.on(Hls.Events.ERROR, (_event, data) => {
            if (cancelled || !data?.fatal) return;
            if (data.type === Hls.ErrorTypes.NETWORK_ERROR && networkRetries < 2) {
              networkRetries += 1;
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
            if (hlsRef.current === localHls) {
              hlsRef.current = null;
            }
            if (videoEl.canPlayType('application/vnd.apple.mpegurl')) {
              videoEl.src = activeVideo.url;
              finishReady();
              return;
            }
            setPlayerError('Could not play this video stream. Try another quality in Settings.');
            setPlayerLoading(false);
          });

          localHls.loadSource(activeVideo.url);
          localHls.attachMedia(videoEl);
          return;
        }

        if (videoEl.canPlayType('application/vnd.apple.mpegurl')) {
          videoEl.src = activeVideo.url;
          finishReady();
          return;
        }
      }

      if (isDash || isHls) {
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
                setPlayerError('Playback error occurred. Try another quality in Settings.');
                setPlayerLoading(false);
              }
            });
            await localShaka.load(activeVideo.url);
            if (cancelled) return;
            finishReady();
            return;
          }
        } catch {
          // fall through to native video src
        }
      }

      videoEl.src = activeVideo.url;
      finishReady();
    };

    void boot();
    return () => {
      cancelled = true;
      void cleanupPlayer();
    };
  }, [activeVideo?.url]);

  useEffect(() => {
    if (!resumedBanner) return;
    const t = window.setTimeout(() => setResumedBanner(''), 3400);
    return () => window.clearTimeout(t);
  }, [resumedBanner]);

  useEffect(() => {
    if (!activeVideo || currentTime < 3) return;
    const t = window.setTimeout(() => {
      try {
        const raw = localStorage.getItem(VIDEO_PROGRESS_KEY);
        const map = raw ? (JSON.parse(raw) as Record<string, number>) : {};
        map[`${activeVideo.courseId}:${activeVideo.videoId}`] = Math.floor(currentTime);
        localStorage.setItem(VIDEO_PROGRESS_KEY, JSON.stringify(map));
      } catch {
        // ignore
      }
    }, 1500);
    return () => window.clearTimeout(t);
  }, [activeVideo, currentTime]);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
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
    const el = videoElRef.current;
    if (!el || !document.pictureInPictureEnabled) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else {
        await el.requestPictureInPicture();
      }
    } catch {
      // ignore PiP rejection
    }
  };

  const handleDownloadPdf = async (proxyUrl: string, title: string, key: string) => {
    if (!proxyUrl) {
      showToast('PDF download link is unavailable.');
      return;
    }
    setDownloadingKey(key);
    try {
      const filename = inferSafeDownloadFilename(title, '.pdf');
      const sep = proxyUrl.includes('?') ? '&' : '?';
      const downloadEndpoint = `${proxyUrl}${sep}download=1&filename=${encodeURIComponent(filename)}`;
      const resp = await fetch(downloadEndpoint, { credentials: 'include' });
      if (!resp.ok) {
        throw new Error(`PDF download failed (${resp.status})`);
      }
      const blob = await resp.blob();
      const objUrl = URL.createObjectURL(blob);
      try {
        const a = document.createElement('a');
        a.href = objUrl;
        a.download = filename;
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
      } finally {
        window.setTimeout(() => URL.revokeObjectURL(objUrl), 15000);
      }
      showToast(`Downloaded "${title}"`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'PDF download failed.');
    } finally {
      setDownloadingKey('');
    }
  };

  const handleDownloadVideo = async (streamUrl: string, title: string, key: string) => {
    if (!streamUrl) {
      showToast('Video download stream is unavailable.');
      return;
    }
    setDownloadingKey(key);
    setDownloadProgress(0);
    try {
      await downloadVideoFile(streamUrl, title, undefined, (pct) => {
        setDownloadProgress(pct);
      });
      setDownloadProgress(100);
      await new Promise((r) => window.setTimeout(r, 900));
      showToast(`Video downloaded: "${title}"`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Video download failed.');
    } finally {
      setDownloadingKey('');
      setDownloadProgress(null);
    }
  };

  const handleDownloadCardVideo = async (item: SfFolderContentItem) => {
    if (!selectedBatch || !item.id) return;
    const dlKey = `sf-video-${item.id}`;
    setDownloadingKey(dlKey);
    setDownloadProgress(0);
    try {
      const resp = await fetch('/api/sf/video-details', {
        method: 'POST',
        credentials: 'include',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ course_id: selectedBatch.id, video_id: item.id }),
      });
      const json = (await resp.json()) as {
        success?: boolean;
        stream_url?: string;
        qualities?: SfStreamQuality[];
        error?: string;
      };
      if (!resp.ok || !json?.success) {
        throw new Error(json?.error || `Stream unavailable (HTTP ${resp.status})`);
      }
      const qualities = Array.isArray(json.qualities) ? json.qualities : [];
      const streamUrl = json.stream_url || qualities[0]?.url || '';
      if (!streamUrl) {
        throw new Error('Download stream is not available yet for this video.');
      }
      await downloadVideoFile(streamUrl, item.Title, undefined, (pct) => {
        setDownloadProgress(pct);
      });
      setDownloadProgress(100);
      await new Promise((r) => window.setTimeout(r, 900));
      showToast(`Video downloaded: "${item.Title}"`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Video download failed.');
    } finally {
      setDownloadingKey('');
      setDownloadProgress(null);
    }
  };

  // Filtered batches + strict 10-batch-per-page cap
  const cbsePriorityCount = useMemo(
    () => courses.filter((c) => c.isCbsePriority).length,
    [courses]
  );

  const filteredBatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const base =
      batchTab === 'saved'
        ? courses.filter((c) => savedIds.includes(c.id))
        : courses;

    return base.filter((c) => {
      if (classFilter === 'cbse910' && !c.isCbsePriority) return false;
      if (classFilter === 'class11' && c.classLabel !== 'Class 11') return false;
      if (classFilter === 'class12' && c.classLabel !== 'Class 12') return false;
      if (
        classFilter === 'exams' &&
        (c.isCbsePriority || c.classLabel === 'Class 11' || c.classLabel === 'Class 12')
      ) {
        return false;
      }
      if (
        q &&
        !c.course_name.toLowerCase().includes(q) &&
        !c.classLabel.toLowerCase().includes(q) &&
        !c.id.includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [courses, batchTab, savedIds, classFilter, searchQuery]);

  const totalBatchPages = Math.max(1, Math.ceil(filteredBatches.length / BATCHES_PER_PAGE));
  const safeBatchPage = Math.min(batchPage, totalBatchPages);
  const pagedBatches = useMemo(() => {
    const start = (safeBatchPage - 1) * BATCHES_PER_PAGE;
    return filteredBatches.slice(start, start + BATCHES_PER_PAGE);
  }, [filteredBatches, safeBatchPage]);

  useEffect(() => {
    setBatchPage(1);
  }, [searchQuery, classFilter, batchTab]);

  // Folder items filtering
  const itemCounts = useMemo(() => {
    let folders = 0;
    let videos = 0;
    let pdfs = 0;
    let images = 0;
    for (const item of folderItems) {
      if (item.material_type === 'FOLDER') folders++;
      else if (item.material_type === 'VIDEO') videos++;
      else if (item.material_type === 'PDF') pdfs++;
      else if (item.material_type === 'IMAGE') images++;
    }
    return { total: folderItems.length, folders, videos, pdfs, images };
  }, [folderItems]);

  const filteredFolderItems = useMemo(() => {
    const q = contentSearch.trim().toLowerCase();
    return folderItems.filter((item) => {
      if (itemFilter !== 'all' && item.material_type !== itemFilter) return false;
      if (q && !item.Title.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [folderItems, itemFilter, contentSearch]);

  const displayedFolderItems = useMemo(
    () => filteredFolderItems.slice(0, visibleItemsLimit),
    [filteredFolderItems, visibleItemsLimit]
  );

  const activeVideoCommentKey = activeVideo
    ? buildVideoCommentKey('sf', activeVideo.courseId, activeVideo.videoId)
    : '';

  return (
    <div className="min-h-screen bg-[#050a07] text-white relative overflow-x-hidden flex flex-col">
      {/* Deep emerald ambient backdrop */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-x-0 top-0 h-[440px]"
        style={{
          background:
            'radial-gradient(ellipse 68% 70% at 50% 4%, rgba(25, 195, 125, 0.2) 0%, rgba(6, 95, 70, 0.08) 46%, transparent 78%)',
        }}
      />

      {/* Sticky Top Header */}
      <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#060c09]/92 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-3.5 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 sm:gap-3.5 min-w-0">
            <button
              type="button"
              onClick={() => {
                if (selectedBatch) {
                  setSelectedBatch(null);
                  setFolderStack([]);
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
                  S-ADD-F · Live Batches
                </span>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              if (selectedBatch) {
                const current = folderStack[folderStack.length - 1];
                void loadFolderContents(
                  selectedBatch.id,
                  current?.id || selectedBatch.root_folder_id || '0',
                  true
                );
              } else {
                void loadCourses({ forceRefresh: true });
              }
            }}
            disabled={catalogRefreshing || contentLoading}
            className="h-9 px-3 rounded-full bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.1] text-xs font-semibold text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0 transition-colors"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 text-[#19c37d] ${
                catalogRefreshing || contentLoading ? 'animate-spin' : ''
              }`}
            />
            <span className="hidden sm:inline">Refresh</span>
          </button>
        </div>
      </header>

      <main className="relative z-10 flex-1 w-full max-w-7xl mx-auto px-3.5 sm:px-6 py-6 sm:py-8 space-y-6">
        {!selectedBatch ? (
          <>
            {/* Focused Catalog Masthead */}
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-white/[0.08] pb-5">
              <div className="space-y-1">
                <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#19c37d]">
                  {displayBrand} · Student Side Batches
                </p>
                <h1 className="font-display text-2xl sm:text-3xl font-bold text-white tracking-tight">
                  CBSE Class 9 &amp; 10 Priority Batches
                </h1>
                <p className="text-xs sm:text-sm text-zinc-400 tabular-nums">
                  Showing up to {BATCHES_PER_PAGE} batches per page · {cbsePriorityCount} Class 9 &amp; 10 CBSE batches prioritized first
                </p>
              </div>

              <div className="inline-flex items-center p-1 rounded-full bg-[#0a0f0c] border border-white/[0.08] self-start md:self-auto">
                <button
                  type="button"
                  onClick={() => setBatchTab('all')}
                  className={`px-4 py-1.5 rounded-full text-xs font-display font-bold transition-colors cursor-pointer tabular-nums ${
                    batchTab === 'all'
                      ? 'bg-[#19c37d] text-[#04120b]'
                      : 'text-zinc-300 hover:text-white'
                  }`}
                >
                  All Batches ({courses.length})
                </button>
                <button
                  type="button"
                  onClick={() => setBatchTab('saved')}
                  className={`px-4 py-1.5 rounded-full text-xs font-display font-bold transition-colors cursor-pointer tabular-nums ${
                    batchTab === 'saved'
                      ? 'bg-[#19c37d] text-[#04120b]'
                      : 'text-zinc-300 hover:text-white'
                  }`}
                >
                  Saved ({savedIds.length})
                </button>
              </div>
            </div>

            {/* Class Priority Filters & Search */}
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { key: 'all', label: 'All (9 & 10 First)' },
                    { key: 'cbse910', label: 'Class 9 & 10 CBSE' },
                    { key: 'class11', label: 'Class 11' },
                    { key: 'class12', label: 'Class 12' },
                    { key: 'exams', label: 'CUET & Others' },
                  ] as const
                ).map((flt) => (
                  <button
                    key={flt.key}
                    type="button"
                    onClick={() => setClassFilter(flt.key)}
                    className={`px-3.5 py-1.5 rounded-full text-xs font-semibold border transition-colors cursor-pointer ${
                      classFilter === flt.key
                        ? 'bg-[#19c37d] border-[#19c37d] text-[#04120b]'
                        : 'bg-[#0a0f0c] border-white/[0.1] text-zinc-300 hover:text-white'
                    }`}
                  >
                    {flt.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center bg-[#0a0f0c] border border-white/[0.12] focus-within:border-emerald-400/55 rounded-full px-4 h-11 gap-2.5 lg:w-80">
                <Search className="w-4 h-4 text-zinc-400 shrink-0" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search by batch name, class, or ID..."
                  className="flex-1 min-w-0 bg-transparent text-sm text-white placeholder:text-zinc-500 focus:outline-none"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="w-6 h-6 rounded-full flex items-center justify-center text-zinc-400 hover:text-white cursor-pointer"
                    aria-label="Clear search"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            {/* Catalog Loading / Error / 10-Card Grid */}
            {catalogLoading && courses.length === 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
                {Array.from({ length: BATCHES_PER_PAGE }).map((_, idx) => (
                  <div
                    key={idx}
                    className="rounded-2xl bg-[#0a0f0c] border border-white/[0.08] overflow-hidden animate-pulse"
                  >
                    <div className="aspect-video bg-white/[0.04]" />
                    <div className="p-4 space-y-3">
                      <div className="h-3 w-28 rounded bg-white/[0.06]" />
                      <div className="h-5 w-full rounded bg-white/[0.08]" />
                      <div className="h-4 w-3/4 rounded bg-white/[0.05]" />
                      <div className="h-10 w-full rounded-xl bg-white/[0.06]" />
                    </div>
                  </div>
                ))}
              </div>
            ) : catalogError && courses.length === 0 ? (
              <div className="rounded-2xl bg-rose-500/10 border border-rose-400/30 p-8 text-center space-y-3 max-w-lg mx-auto">
                <AlertCircle className="w-8 h-8 text-rose-400 mx-auto" />
                <p className="font-display text-base font-bold text-white">
                  Failed to Load Batches
                </p>
                <p className="text-xs text-rose-200/90">{catalogError}</p>
                <button
                  type="button"
                  onClick={() => void loadCourses({ forceRefresh: true })}
                  className="px-5 py-2.5 rounded-full bg-[#19c37d] hover:bg-[#22d38a] text-[#04120b] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Retry</span>
                </button>
              </div>
            ) : pagedBatches.length === 0 ? (
              <div className="rounded-2xl bg-[#0a0f0c] border border-white/[0.08] p-12 text-center space-y-3">
                <FolderOpen className="w-8 h-8 text-emerald-400/70 mx-auto" />
                <p className="font-display text-lg font-bold text-white">
                  {batchTab === 'saved' ? 'No Saved Batches Yet' : 'No Matching Batches'}
                </p>
                <p className="text-xs text-zinc-400">
                  {batchTab === 'saved'
                    ? 'Tap the bookmark icon on any batch to save it here.'
                    : 'Clear your search query or choose another class filter.'}
                </p>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
                  {pagedBatches.map((course, idx) => {
                    const isSaved = savedIds.includes(course.id);
                    return (
                      <motion.div
                        key={course.id}
                        initial={{ opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.22, delay: idx * 0.02, ease: EASE_SMOOTH }}
                        className={`rounded-2xl bg-[#0a0f0c] border overflow-hidden flex flex-col transition-colors ${
                          isSaved
                            ? 'border-emerald-400/50'
                            : course.isCbsePriority
                              ? 'border-emerald-500/25 hover:border-emerald-400/50'
                              : 'border-white/[0.09] hover:border-emerald-400/40'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => openBatch(course)}
                          className="relative aspect-video bg-[#07100b] overflow-hidden text-left cursor-pointer group"
                        >
                          {course.cover_image ? (
                            <img
                              src={course.cover_image}
                              alt={course.course_name}
                              referrerPolicy="no-referrer"
                              loading="lazy"
                              className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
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
                            <span className="px-2 py-0.5 rounded-md bg-black/75 border border-white/15 text-emerald-300">
                              {course.classLabel}
                            </span>
                            <span className="text-zinc-300 tabular-nums">#{course.id}</span>
                          </div>
                        </button>

                        <div className="p-4 flex-1 flex flex-col justify-between gap-3.5">
                          <div className="space-y-1.5">
                            <h2 className="font-display text-[15px] font-bold text-white leading-snug line-clamp-2">
                              {course.course_name}
                            </h2>
                            <p className="text-xs text-zinc-400 tabular-nums">
                              {course.video_count.toLocaleString()} Videos ·{' '}
                              {course.pdf_count.toLocaleString()} PDFs
                              {course.test_count > 0
                                ? ` · ${course.test_count.toLocaleString()} Tests`
                                : ''}
                            </p>
                          </div>

                          <div className="pt-2.5 border-t border-white/[0.07] space-y-2.5">
                            <div className="flex items-center justify-between text-xs tabular-nums">
                              <span className="font-bold text-[#19c37d]">
                                {course.isCbsePriority ? 'CBSE PRIORITY' : 'FULL ACCESS'}
                              </span>
                              <span className="text-zinc-500">Free on {displayBrand}</span>
                            </div>

                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => openBatch(course)}
                                className="flex-1 h-10 px-3.5 rounded-xl bg-[#19c37d] hover:bg-[#22d38a] text-[#04120b] text-xs font-display font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
                              >
                                <GraduationCap className="w-4 h-4" />
                                <span>Open Batch</span>
                                <ArrowRight className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => toggleSaveBatch(course)}
                                className={`h-10 px-3 rounded-xl border text-xs font-semibold inline-flex items-center justify-center cursor-pointer transition-colors ${
                                  isSaved
                                    ? 'bg-emerald-500/15 border-emerald-400/45 text-emerald-300'
                                    : 'bg-white/[0.04] border-white/[0.1] text-zinc-200 hover:bg-white/[0.08]'
                                }`}
                                title={isSaved ? 'Remove from Saved' : 'Save Batch'}
                                aria-label={isSaved ? 'Remove from Saved' : 'Save Batch'}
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

                {/* Pagination capped strictly at 10 batches per page */}
                <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-white/[0.08]">
                  <p className="text-xs text-zinc-400 tabular-nums">
                    Showing{' '}
                    <strong className="text-white">
                      {(safeBatchPage - 1) * BATCHES_PER_PAGE + 1}–
                      {Math.min(safeBatchPage * BATCHES_PER_PAGE, filteredBatches.length)}
                    </strong>{' '}
                    of <strong className="text-white">{filteredBatches.length}</strong> batches (max{' '}
                    {BATCHES_PER_PAGE} per page)
                  </p>
                  {totalBatchPages > 1 && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={safeBatchPage <= 1}
                        onClick={() => setBatchPage((p) => Math.max(1, p - 1))}
                        className="px-3 py-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] disabled:opacity-40 text-xs font-semibold cursor-pointer"
                      >
                        Prev
                      </button>
                      {Array.from({ length: totalBatchPages }).map((_, idx) => {
                        const pageNum = idx + 1;
                        return (
                          <button
                            key={pageNum}
                            type="button"
                            onClick={() => setBatchPage(pageNum)}
                            className={`w-8 h-8 rounded-xl text-xs font-bold tabular-nums cursor-pointer transition-colors ${
                              safeBatchPage === pageNum
                                ? 'bg-[#19c37d] text-[#04120b]'
                                : 'bg-white/[0.05] hover:bg-white/[0.1] text-zinc-300'
                            }`}
                          >
                            {pageNum}
                          </button>
                        );
                      })}
                      <button
                        type="button"
                        disabled={safeBatchPage >= totalBatchPages}
                        onClick={() => setBatchPage((p) => Math.min(totalBatchPages, p + 1))}
                        className="px-3 py-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] disabled:opacity-40 text-xs font-semibold cursor-pointer"
                      >
                        Next
                      </button>
                    </div>
                  )}
                </div>
              </>
            )}
          </>
        ) : (
          /* ================= SELECTED BATCH DETAILS & NESTED CONTENT EXPLORER ================= */
          <div className="space-y-6">
            <div className="rounded-2xl bg-[#0a0f0c] border border-emerald-500/25 p-4 sm:p-6 flex flex-col md:flex-row items-start md:items-center justify-between gap-5">
              <div className="space-y-2 min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedBatch(null);
                      setFolderStack([]);
                      setFolderItems([]);
                    }}
                    className="hover:text-emerald-300 cursor-pointer transition-colors"
                  >
                    All Batches
                  </button>
                  <ChevronRight className="w-3.5 h-3.5" />
                  <span className="text-emerald-300 font-semibold">
                    {selectedBatch.classLabel}
                  </span>
                  <span className="text-zinc-600">·</span>
                  <span className="tabular-nums">Batch #{selectedBatch.id}</span>
                </div>

                <h1 className="font-display text-xl sm:text-2xl font-bold text-white leading-snug">
                  {selectedBatch.course_name}
                </h1>

                <p className="text-xs sm:text-sm text-zinc-400 tabular-nums">
                  {selectedBatch.video_count.toLocaleString()} Videos ·{' '}
                  {selectedBatch.pdf_count.toLocaleString()} PDFs
                  {selectedBatch.test_count > 0
                    ? ` · ${selectedBatch.test_count.toLocaleString()} Tests`
                    : ''}{' '}
                  · {displayBrand}
                </p>
              </div>

              {selectedBatch.cover_image && (
                <div className="w-full md:w-56 aspect-video rounded-xl overflow-hidden border border-white/10 bg-[#050a07] shrink-0">
                  <img
                    src={selectedBatch.cover_image}
                    alt={selectedBatch.course_name}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                </div>
              )}
            </div>

            {/* Breadcrumbs */}
            <div className="rounded-2xl bg-[#0a0f0c] border border-white/[0.08] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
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

            {/* Material Filters & Folder Search */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5 tabular-nums">
                {(
                  [
                    { key: 'all', label: `All (${itemCounts.total})` },
                    { key: 'FOLDER', label: `Folders (${itemCounts.folders})` },
                    { key: 'VIDEO', label: `Videos (${itemCounts.videos})` },
                    { key: 'PDF', label: `PDFs (${itemCounts.pdfs})` },
                    ...(itemCounts.images > 0
                      ? [{ key: 'IMAGE' as const, label: `Schedules (${itemCounts.images})` }]
                      : []),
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
                        : 'bg-[#0a0f0c] border-white/[0.1] text-zinc-300 hover:text-white'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center bg-[#0a0f0c] border border-white/[0.12] focus-within:border-emerald-400/55 rounded-full px-3.5 h-10 gap-2 sm:w-64">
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

            {/* Folder Items Grid */}
            {contentLoading ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                {Array.from({ length: 6 }).map((_, idx) => (
                  <div
                    key={idx}
                    className="h-24 rounded-2xl bg-[#0a0f0c] border border-white/[0.08] animate-pulse"
                  />
                ))}
              </div>
            ) : contentError && filteredFolderItems.length === 0 ? (
              <div className="rounded-2xl bg-[#0a0f0c] border border-white/[0.08] p-10 text-center space-y-3">
                <FolderOpen className="w-8 h-8 text-zinc-500 mx-auto" />
                <p className="text-sm font-semibold text-zinc-200">{contentError}</p>
                <button
                  type="button"
                  onClick={() => {
                    const current = folderStack[folderStack.length - 1];
                    void loadFolderContents(
                      selectedBatch.id,
                      current?.id || selectedBatch.root_folder_id || '0',
                      true
                    );
                  }}
                  className="px-4 py-2 rounded-full bg-[#19c37d] text-[#04120b] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Retry</span>
                </button>
              </div>
            ) : filteredFolderItems.length === 0 ? (
              <div className="rounded-2xl bg-[#0a0f0c] border border-white/[0.08] p-10 text-center text-sm text-zinc-400">
                No matching items inside this folder.
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                  {displayedFolderItems.map((item, idx) => {
                    if (item.material_type === 'FOLDER') {
                      return (
                        <button
                          key={`folder-${item.id}-${idx}`}
                          type="button"
                          onClick={() => openNestedFolder(item)}
                          className="group rounded-2xl bg-[#0a0f0c] hover:bg-[#0f1913] border border-white/[0.09] hover:border-emerald-400/45 p-4 flex items-center justify-between gap-3 text-left cursor-pointer transition-colors"
                        >
                          <div className="flex items-center gap-3.5 min-w-0">
                            <div className="w-11 h-11 rounded-xl bg-emerald-500/12 border border-emerald-400/30 flex items-center justify-center text-[#19c37d] shrink-0">
                              <Folder className="w-5 h-5" />
                            </div>
                            <div className="min-w-0">
                              <h3 className="font-display text-sm sm:text-[15px] font-bold text-white truncate group-hover:text-emerald-300 transition-colors">
                                {item.Title}
                              </h3>
                              <p className="text-[11px] text-zinc-400 mt-0.5 tabular-nums truncate">
                                {item.videos_count} Videos · {item.files_count} PDFs
                                {item.tests_count > 0 ? ` · ${item.tests_count} Tests` : ''}
                              </p>
                            </div>
                          </div>
                          <ChevronRight className="w-4 h-4 text-zinc-400 group-hover:text-emerald-300 shrink-0" />
                        </button>
                      );
                    }

                    if (item.material_type === 'VIDEO') {
                      const isResolving = resolvingVideoId === item.id;
                      return (
                        <div
                          key={`video-${item.id}-${idx}`}
                          className="rounded-2xl bg-[#0a0f0c] border border-white/[0.09] hover:border-emerald-400/45 p-3.5 flex items-center gap-3.5 transition-colors"
                        >
                          <button
                            type="button"
                            disabled={isResolving}
                            onClick={() => void openVideoLecture(item)}
                            className="relative w-28 sm:w-32 aspect-video rounded-xl overflow-hidden bg-[#060b08] border border-white/10 shrink-0 cursor-pointer group"
                          >
                            {item.thumbnail ? (
                              <img
                                src={item.thumbnail}
                                alt={item.Title}
                                referrerPolicy="no-referrer"
                                loading="lazy"
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center text-emerald-400/70">
                                <Film className="w-6 h-6" />
                              </div>
                            )}
                            <div className="absolute inset-0 bg-black/35 group-hover:bg-black/20 flex items-center justify-center transition-colors">
                              <div className="w-8 h-8 rounded-full bg-[#19c37d] text-[#04120b] flex items-center justify-center shadow">
                                {isResolving ? (
                                  <Loader2 className="w-4 h-4 animate-spin" />
                                ) : (
                                  <Play className="w-4 h-4 fill-current ml-0.5" />
                                )}
                              </div>
                            </div>
                            {item.duration > 0 && (
                              <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-black/80 text-[10px] font-mono text-white tabular-nums">
                                {formatClockDuration(item.duration)}
                              </span>
                            )}
                          </button>

                          <div className="min-w-0 flex-1 space-y-2">
                            <button
                              type="button"
                              disabled={isResolving}
                              onClick={() => void openVideoLecture(item)}
                              className="text-left w-full cursor-pointer"
                            >
                              <h3 className="font-display text-sm font-bold text-white hover:text-emerald-300 line-clamp-2 leading-snug transition-colors">
                                {item.Title}
                              </h3>
                              <p className="text-[11px] text-zinc-400 mt-0.5 tabular-nums">
                                Lecture Video
                                {item.duration > 0 ? ` · ${formatClockDuration(item.duration)}` : ''}
                                {item.date_and_time ? ` · ${item.date_and_time}` : ''}
                              </p>
                            </button>

                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                disabled={isResolving}
                                onClick={() => void openVideoLecture(item)}
                                className="px-3 py-1 rounded-lg bg-[#19c37d] hover:bg-[#22d38a] text-[#04120b] text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                              >
                                {isResolving ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Play className="w-3 h-3 fill-current" />
                                )}
                                <span>{isResolving ? 'Loading...' : 'Watch Lecture'}</span>
                              </button>
                              <button
                                type="button"
                                disabled={Boolean(downloadingKey)}
                                onClick={() => void handleDownloadCardVideo(item)}
                                className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60 transition-colors ${
                                  downloadingKey === `sf-video-${item.id}`
                                    ? 'bg-[#0b1510] border-emerald-400/50 text-emerald-300'
                                    : 'bg-white/[0.06] hover:bg-white/[0.12] border-white/[0.1] text-zinc-100'
                                }`}
                                title="Download Video"
                              >
                                {downloadingKey === `sf-video-${item.id}` ? (
                                  <>
                                    <CircularDownloadRing
                                      progress={downloadProgress ?? 0}
                                      size={18}
                                      accent="emerald"
                                    />
                                    <span className="tabular-nums">{downloadProgress ?? 0}%</span>
                                  </>
                                ) : (
                                  <>
                                    <Download className="w-3 h-3 text-emerald-300" />
                                    <span>Download</span>
                                  </>
                                )}
                              </button>
                              {item.pdf_proxy_url && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setActivePdf({
                                      title: `${item.Title} - Notes`,
                                      url: item.pdf_proxy_url,
                                    })
                                  }
                                  className="px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] text-[11px] font-semibold text-zinc-200 inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <FileText className="w-3 h-3 text-emerald-300" />
                                  <span>Notes PDF</span>
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    }

                    if (item.material_type === 'IMAGE') {
                      const imgUrl = item.thumbnail;
                      return (
                        <div
                          key={`image-${item.id}-${idx}`}
                          className="rounded-2xl bg-[#0a0f0c] border border-white/[0.09] hover:border-emerald-400/45 p-4 flex items-center justify-between gap-3 transition-colors"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-11 h-11 rounded-xl bg-emerald-500/12 border border-emerald-400/30 flex items-center justify-center text-[#19c37d] shrink-0 overflow-hidden">
                              {imgUrl ? (
                                <img
                                  src={imgUrl}
                                  alt={item.Title}
                                  referrerPolicy="no-referrer"
                                  className="w-full h-full object-cover"
                                />
                              ) : (
                                <ImageIcon className="w-5 h-5" />
                              )}
                            </div>
                            <div className="min-w-0">
                              <h3 className="font-display text-sm font-bold text-white line-clamp-1">
                                {item.Title}
                              </h3>
                              <p className="text-[11px] text-zinc-400 mt-0.5">
                                Image / Schedule
                              </p>
                            </div>
                          </div>

                          {imgUrl && (
                            <button
                              type="button"
                              onClick={() => setActiveImage({ title: item.Title, url: imgUrl })}
                              className="px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] text-xs font-semibold text-white cursor-pointer shrink-0"
                            >
                              View
                            </button>
                          )}
                        </div>
                      );
                    }

                    // PDF or downloadable document
                    const pdfUrl = item.pdf_proxy_url;
                    const dlKey = `pdf-${item.id}`;
                    return (
                      <div
                        key={`pdf-${item.id}-${idx}`}
                        className="rounded-2xl bg-[#0a0f0c] border border-white/[0.09] hover:border-emerald-400/45 p-4 flex items-center justify-between gap-3 transition-colors"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-11 h-11 rounded-xl bg-sky-500/15 border border-sky-400/30 flex items-center justify-center text-sky-300 shrink-0">
                            <FileText className="w-5 h-5" />
                          </div>
                          <div className="min-w-0">
                            <h3 className="font-display text-sm font-bold text-white line-clamp-2 leading-snug">
                              {item.Title}
                            </h3>
                            <p className="text-[11px] text-zinc-400 mt-0.5">
                              Study Material PDF
                            </p>
                          </div>
                        </div>

                        {pdfUrl ? (
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => setActivePdf({ title: item.Title, url: pdfUrl })}
                              className="px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] text-xs font-semibold text-white cursor-pointer"
                            >
                              View
                            </button>
                            <button
                              type="button"
                              disabled={downloadingKey === dlKey}
                              onClick={() => void handleDownloadPdf(pdfUrl, item.Title, dlKey)}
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
                          <span className="text-[11px] text-zinc-500 shrink-0">Unavailable</span>
                        )}
                      </div>
                    );
                  })}
                </div>

                {filteredFolderItems.length > visibleItemsLimit && (
                  <div className="flex justify-center pt-2">
                    <button
                      type="button"
                      onClick={() => setVisibleItemsLimit((v) => v + ITEMS_PER_PAGE)}
                      className="px-5 py-2.5 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.12] text-xs font-bold text-white cursor-pointer tabular-nums"
                    >
                      Show More ({filteredFolderItems.length - visibleItemsLimit} remaining)
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </main>

      <footer className="relative z-10 mt-auto w-full border-t border-white/[0.06] py-5 px-4 text-center">
        <p className="text-xs sm:text-sm font-bold tracking-wide text-zinc-300">
          Powered by <span className="text-[#19c37d]">RG7</span>
        </p>
      </footer>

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
            className="fixed inset-0 z-50 bg-black flex flex-col justify-center overflow-hidden select-none"
          >
            <video
              ref={videoElRef}
              playsInline
              onClick={() => {
                if (!isPlayerLocked) togglePlayPause();
              }}
              onLoadedMetadata={(e) => {
                const el = e.currentTarget;
                if (el.duration && Number.isFinite(el.duration)) setDuration(el.duration);
                if (activeVideo.lastWatchedSec > 3 && el.currentTime < 2) {
                  try {
                    el.currentTime = activeVideo.lastWatchedSec;
                  } catch {
                    // ignore
                  }
                }
              }}
              onTimeUpdate={(e) => {
                const el = e.currentTarget;
                setCurrentTime(el.currentTime || 0);
                if (el.duration && Number.isFinite(el.duration)) setDuration(el.duration);
                if (el.buffered.length > 0 && el.duration > 0) {
                  const end = el.buffered.end(el.buffered.length - 1);
                  setBufferedPct(Math.min(100, (end / el.duration) * 100));
                }
              }}
              onPlay={() => {
                setIsPlaying(true);
                setPlayerLoading(false);
              }}
              onPause={() => setIsPlaying(false)}
              onWaiting={() => setPlayerLoading(true)}
              onCanPlay={() => setPlayerLoading(false)}
              onError={(e) => {
                if (isCleaningUpRef.current || !e.currentTarget.currentSrc || hlsRef.current || shakaRef.current) {
                  return;
                }
                setPlayerLoading(false);
                setPlayerError('Could not load video stream. Try changing quality in Settings.');
              }}
              className={`w-full h-full ${
                videoFitMode === 'cover' ? 'object-cover' : 'object-contain'
              }`}
            />

            {/* Top Overlay Bar */}
            {!isPlayerLocked && (
              <div
                className={`absolute inset-x-0 top-0 z-20 flex items-center justify-between gap-3 px-3 sm:px-5 pt-3.5 pb-8 bg-gradient-to-b from-black/90 via-black/55 to-transparent transition-opacity duration-200 ${
                  controlsVisible || !isPlaying ? 'opacity-100' : 'opacity-0 pointer-events-none'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <button
                    type="button"
                    onClick={() => setActiveVideo(null)}
                    className="w-9 h-9 rounded-full bg-white/15 hover:bg-white/25 backdrop-blur-md flex items-center justify-center text-white cursor-pointer shrink-0"
                    aria-label="Close player"
                  >
                    <ArrowLeft className="w-5 h-5" />
                  </button>
                  <div className="w-7 h-7 rounded-full overflow-hidden border border-emerald-400/50 shrink-0 hidden sm:block">
                    <AppThumbnail src={logoUrl} alt={displayBrand} className="w-full h-full object-cover" />
                  </div>
                  <div className="min-w-0">
                    <span className="block text-[10px] font-bold uppercase tracking-[0.12em] text-emerald-300">
                      {displayBrand}
                    </span>
                    <h2 className="text-xs sm:text-sm font-semibold text-white truncate">
                      {activeVideo.title}
                    </h2>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {activeVideo.pdfUrl && (
                    <button
                      type="button"
                      onClick={() =>
                        setActivePdf({
                          title: `${activeVideo.title} - Notes`,
                          url: activeVideo.pdfUrl!,
                        })
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/15 hover:bg-white/25 backdrop-blur-md text-xs font-semibold text-white cursor-pointer"
                    >
                      <FileText className="w-3.5 h-3.5 text-emerald-300" />
                      <span className="hidden sm:inline">Notes</span>
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={downloadingKey === 'active-player-video'}
                    onClick={() =>
                      void handleDownloadVideo(
                        activeVideo.url,
                        activeVideo.title,
                        'active-player-video'
                      )
                    }
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold cursor-pointer transition-colors ${
                      downloadingKey === 'active-player-video'
                        ? 'bg-[#0b1510]/95 border border-emerald-400/50 text-emerald-300'
                        : 'bg-[#10b981] hover:bg-[#34d399] text-zinc-950 shadow-[0_0_14px_rgba(16,185,129,0.4)]'
                    }`}
                    title="Download Video"
                  >
                    {downloadingKey === 'active-player-video' ? (
                      <>
                        <CircularDownloadRing
                          progress={downloadProgress ?? 0}
                          size={20}
                          accent="emerald"
                        />
                        <span className="tabular-nums">{downloadProgress ?? 0}%</span>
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

                          {activeVideo.qualities.length > 0 && (
                            <div className="border-t border-white/10 pt-1.5">
                              <p className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                                Quality ({activeVideo.selectedQuality})
                              </p>
                              <div className="max-h-36 overflow-y-auto space-y-0.5">
                                {activeVideo.qualities.map((q) => (
                                  <button
                                    key={q.quality}
                                    type="button"
                                    onClick={() => switchStreamQuality(q)}
                                    className={`w-full text-left px-2 py-1 rounded text-xs cursor-pointer ${
                                      activeVideo.selectedQuality === q.quality
                                        ? 'bg-[#10b981] text-zinc-950 font-bold'
                                        : 'text-zinc-200 hover:bg-white/10'
                                    }`}
                                  >
                                    {q.quality}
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
                  disabled={downloadingKey === 'pdf-modal'}
                  onClick={() =>
                    void handleDownloadPdf(activePdf.url, activePdf.title, 'pdf-modal')
                  }
                  className="px-3 py-1.5 rounded-lg bg-[#19c37d] text-[#04120b] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  {downloadingKey === 'pdf-modal' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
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
                  aria-label="Close PDF"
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

      {/* ================= IMAGE / SCHEDULE LIGHTBOX ================= */}
      <AnimatePresence>
        {activeImage && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex flex-col bg-black/95 backdrop-blur-md"
          >
            <div className="h-14 px-4 border-b border-white/10 bg-[#08100c] flex items-center justify-between gap-3 shrink-0">
              <h3 className="font-display text-sm font-bold text-white truncate">
                {activeImage.title}
              </h3>
              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={activeImage.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-semibold text-white inline-flex items-center gap-1"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Open</span>
                </a>
                <button
                  type="button"
                  onClick={() => setActiveImage(null)}
                  className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center text-white cursor-pointer"
                  aria-label="Close image"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-auto flex items-center justify-center p-4">
              <img
                src={activeImage.url}
                alt={activeImage.title}
                referrerPolicy="no-referrer"
                className="max-w-full max-h-[85vh] rounded-xl border border-white/10 object-contain"
              />
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <StudentNameEntryModal
        open={Boolean(pendingBatchForName)}
        appName="S-ADD-F"
        logoUrl={logoUrl}
        initialName={localStudentName || studentName}
        subtitle={
          pendingBatchForName
            ? `Enter your name below to open "${pendingBatchForName.course_name}" batch.`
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
            proceedOpenBatch(target, cleanName);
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
