import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, Bell, Eye, Loader2, X } from 'lucide-react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { onAuthStateChanged } from 'firebase/auth';
import {
  DEFAULT_PORTAL_CONFIG,
  DEFAULT_VERIFICATION_SETTINGS,
  isMissionJeetAppCard,
  isNextTopperAppCard,
  isPwAppCard,
  isSayAnyProblemAppCard,
  isSfAppCard,
  normalizeExternalUrl,
  type NtLiveVideo,
  type PortalApp,
  type PortalConfig,
  type PwBatch,
  type PwChapter,
  type PwContent,
  type PwSubject,
  type VerificationBatchRule,
  type VerificationScopeRule,
  type VerificationSettings,
} from './types/portal';
import { AppThumbnail } from './lib/defaultIcons';
import { AdminPasswordModal } from './components/AdminPasswordModal';
import { AdminPanelModal } from './components/AdminPanelModal';
import { PwBatchesView } from './components/PwBatchesView';
import { NtBatchesView } from './components/NtBatchesView';
import { MissionJeetView } from './components/MissionJeetView';
import { SfBatchesView } from './components/SfBatchesView';
import { ShadowChatView } from './components/ShadowChatView';
import { StudentNameEntryModal } from './components/StudentNameEntryModal';
import { TurnstileGate } from './components/TurnstileGate';
import { auth } from './lib/firebase';
import {
  checkCloudInitialized,
  fetchInitialFallbackConfig,
  recordStudentActivity,
  subscribeNtLiveVideos,
  subscribePortalData,
  subscribePublicVerificationConfig,
  subscribePwData,
  syncConfigDiffToCloud,
} from './lib/portalStore';

const LOCAL_CACHE_KEY = 'portal_config_v1';
const EASE_SMOOTH: [number, number, number, number] = [0.16, 1, 0.3, 1];

function sanitizeConfig(data: PortalConfig): PortalConfig {
  const rawBrand = (data.brandName || '').trim();
  const brandName =
    rawBrand.toLowerCase() === 'study bee' || /study\s*ace/i.test(rawBrand)
      ? 'SHADOW STUDY'
      : data.brandName;
  const pageTitle =
    data.pageTitle && /study\s*(bee|ace)/i.test(data.pageTitle)
      ? brandName
      : data.pageTitle;
  const notifications = (data.notifications || []).map((n) => ({
    ...n,
    title: n.title
      .replace(/welcome to\s+study\s*(bee|ace)/gi, 'Welcome')
      .replace(/study\s*(bee|ace)/gi, brandName || 'SHADOW STUDY'),
    message: n.message.replace(/study\s*(bee|ace)/gi, brandName || 'SHADOW STUDY'),
  }));
  return { ...data, brandName, pageTitle, notifications };
}

export default function App() {
  const [config, setConfig] = useState<PortalConfig>(() => {
    try {
      const cached = localStorage.getItem(LOCAL_CACHE_KEY);
      if (cached) {
        return sanitizeConfig({ ...DEFAULT_PORTAL_CONFIG, ...JSON.parse(cached) });
      }
    } catch {
      // ignore storage errors
    }
    return DEFAULT_PORTAL_CONFIG;
  });

  const configRef = useRef<PortalConfig>(config);
  const hasCloudRecordRef = useRef<boolean>(false);

  useEffect(() => {
    configRef.current = config;
  }, [config]);

  useEffect(() => {
    const customTab = (config.pageTitle || '').trim();
    const fallbackBrand = (config.brandName || '').trim();
    document.title = customTab || fallbackBrand || 'SHADOW STUDY';
  }, [config.pageTitle, config.brandName]);

  useEffect(() => {
    const faviconEl = document.getElementById('app-favicon') as HTMLLinkElement | null;
    if (!faviconEl) return;
    const rawLogo = (config.logoUrl || '').trim();
    if (rawLogo && !rawLogo.startsWith('preset:')) {
      faviconEl.href = rawLogo;
    } else {
      faviconEl.href = '/favicon.ico';
    }
  }, [config.logoUrl]);

  const [notifOpen, setNotifOpen] = useState(false);
  const [entryReminderOpen, setEntryReminderOpen] = useState(true);
  const [unreadCount, setUnreadCount] = useState<number>(0);
  const [passwordModalOpen, setPasswordModalOpen] = useState(false);
  const [adminOpen, setAdminOpen] = useState(false);
  const [adminPin, setAdminPin] = useState('');
  const [adminGoogleEmail, setAdminGoogleEmail] = useState(() => auth.currentUser?.email || '');
  const [adminViewMode, setAdminViewMode] = useState<boolean>(() => {
    try {
      return sessionStorage.getItem('shadow_study_admin_view') === '1';
    } catch {
      return false;
    }
  });
  const [toastMsg, setToastMsg] = useState('');

  // Sky-Blue App Name Entry popup state (shared across ALL app cards)
  const [pendingAppEntry, setPendingAppEntry] = useState<PortalApp | null>(null);
  const [ntEnteredStudentName, setNtEnteredStudentName] = useState<string>(() => {
    try {
      return sessionStorage.getItem('shadow_study_nt_student_name') || '';
    } catch {
      return '';
    }
  });
  const [ntEntrySubmitting, setNtEntrySubmitting] = useState(false);

  // Sky-Blue SAY ANY PROBLEM Chat Name Entry & View state
  const [chatEntryModalOpen, setChatEntryModalOpen] = useState(false);
  const [chatEntryName, setChatEntryName] = useState('');
  const [chatEntryError, setChatEntryError] = useState('');
  const [chatSelectedApp, setChatSelectedApp] = useState<PortalApp | null>(null);
  const [chatUserName, setChatUserName] = useState<string>(() => {
    try {
      return sessionStorage.getItem('shadow_study_chat_user_name') || '';
    } catch {
      return '';
    }
  });
  const [chatViewOpen, setChatViewOpen] = useState<boolean>(false);

  // PW Batches, Next Topper, Mission Jeet & S/F separate page state (never auto-opened before/upon verification)
  const [pwViewOpen, setPwViewOpen] = useState<boolean>(false);
  const [ntViewOpen, setNtViewOpen] = useState<boolean>(false);
  const [mjViewOpen, setMjViewOpen] = useState<boolean>(false);
  const [sfViewOpen, setSfViewOpen] = useState<boolean>(false);
  const [pwBatches, setPwBatches] = useState<PwBatch[]>([]);
  const [pwSubjects, setPwSubjects] = useState<PwSubject[]>([]);
  const [pwChapters, setPwChapters] = useState<PwChapter[]>([]);
  const [pwContents, setPwContents] = useState<PwContent[]>([]);
  const [verificationSettings, setVerificationSettings] = useState<VerificationSettings>(
    DEFAULT_VERIFICATION_SETTINGS
  );
  const [verificationBatchRules, setVerificationBatchRules] = useState<VerificationBatchRule[]>([]);
  const [verificationScopeRules, setVerificationScopeRules] = useState<VerificationScopeRule[]>([]);
  const [ntLiveVideos, setNtLiveVideos] = useState<NtLiveVideo[]>([]);

  // Cloudflare Turnstile human verification gate state (currently disabled via TURNSTILE_ENABLED=false; toggleable anytime)
  const clientTurnstileEnabled =
    String(import.meta.env.VITE_TURNSTILE_ENABLED || 'false').trim().toLowerCase() === 'true';
  const [turnstileEnabled, setTurnstileEnabled] = useState(clientTurnstileEnabled);
  const [turnstileChecking, setTurnstileChecking] = useState(clientTurnstileEnabled);
  const [turnstileVerified, setTurnstileVerified] = useState(!clientTurnstileEnabled);
  const [turnstileSiteKey, setTurnstileSiteKey] = useState<string>(() =>
    String(import.meta.env.VITE_TURNSTILE_SITE_KEY || '0x4AAAAAAGhWB4vkENEcPhVl').trim()
  );
  const [turnstileConfigured, setTurnstileConfigured] = useState(true);
  const [turnstileConfigIssue, setTurnstileConfigIssue] = useState<'ok' | 'missing' | 'secret_equals_site_key'>('ok');
  const [turnstileExpiresAtMs, setTurnstileExpiresAtMs] = useState<number>(0);

  const isAdminSession =
    Boolean(adminPin) || adminGoogleEmail.trim().toLowerCase() === 'nextt4359@gmail.com';
  const effectiveAdminView = isAdminSession && adminViewMode;

  const handleToggleAdminView = (nextActive: boolean, closePanel = false) => {
    setAdminViewMode(nextActive);
    try {
      if (nextActive) {
        sessionStorage.setItem('shadow_study_admin_view', '1');
      } else {
        sessionStorage.removeItem('shadow_study_admin_view');
      }
    } catch {
      // ignore storage errors
    }
    if (closePanel) {
      setAdminOpen(false);
    }
    showToast(nextActive ? 'Admin View ON — locks & name popups bypassed for you.' : 'Admin View turned OFF.');
  };

  const tapCountRef = useRef(0);
  const lastTapTimeRef = useRef(0);
  const toastTimerRef = useRef<number | null>(null);
  const notifRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let active = true;

    // 1. Subscribe to permanent Cloud Firestore real-time state
    const unsub = subscribePortalData(
      (cloudConfig, hasCloudRecord) => {
        if (!active) return;
        hasCloudRecordRef.current = hasCloudRecord;
        if (hasCloudRecord) {
          const cleaned = sanitizeConfig(cloudConfig);
          setConfig(cleaned);
          setUnreadCount(cleaned.notifications?.length ?? 0);
          try {
            localStorage.setItem(LOCAL_CACHE_KEY, JSON.stringify(cleaned));
          } catch {
            // ignore
          }
        }
      },
      () => {
        // Firestore error handled via structured ErrorBoundary/console
      }
    );

    // 2. Only load server fallback if Cloud Firestore has never been initialized yet
    checkCloudInitialized().then((existsInCloud) => {
      if (!active || existsInCloud || hasCloudRecordRef.current) return;
      return fetchInitialFallbackConfig().then((fallback) => {
        if (!active || hasCloudRecordRef.current) return;
        const cleaned = sanitizeConfig(fallback);
        setConfig(cleaned);
        setUnreadCount(cleaned.notifications?.length ?? 0);
      });
    });

    // Ensure opening any link lands directly on the main Home Apps Dashboard
    if (
      window.location.hash === '#pw-batches' ||
      window.location.hash === '#next-topper' ||
      window.location.hash === '#mission-jeet' ||
      window.location.hash === '#sf-batches' ||
      window.location.hash === '#shadow-chat'
    ) {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }

    // 3. Check Cloudflare Turnstile status on backend with fast timeout so gate never stalls
    const statusAbort = new AbortController();
    const statusTimeout = window.setTimeout(() => statusAbort.abort(), 2500);
    fetch('/api/turnstile/status', {
      credentials: 'include',
      cache: 'no-store',
      signal: statusAbort.signal,
    })
      .then((res) => res.json())
      .then(
        (data: {
          enabled?: boolean;
          verified?: boolean;
          siteKey?: string;
          configured?: boolean;
          configIssue?: 'ok' | 'missing' | 'secret_equals_site_key';
          expiresAtMs?: number;
        }) => {
          window.clearTimeout(statusTimeout);
          if (!active) return;
          if (typeof data?.siteKey === 'string' && data.siteKey.trim()) {
            setTurnstileSiteKey(data.siteKey.trim());
          }
          if (typeof data?.configured === 'boolean') {
            setTurnstileConfigured(data.configured);
          }
          if (data?.configIssue) {
            setTurnstileConfigIssue(data.configIssue);
          }
          const serverEnabled = Boolean(data?.enabled);
          setTurnstileEnabled(serverEnabled);
          if (!serverEnabled) {
            setTurnstileVerified(true);
            setTurnstileExpiresAtMs(0);
            setTurnstileChecking(false);
            return;
          }
          const ok = Boolean(data?.verified);
          if (!ok) {
            setPwViewOpen(false);
            setNtViewOpen(false);
            setMjViewOpen(false);
            setSfViewOpen(false);
            setChatViewOpen(false);
            if (
              window.location.hash === '#pw-batches' ||
              window.location.hash === '#next-topper' ||
              window.location.hash === '#mission-jeet' ||
              window.location.hash === '#sf-batches' ||
              window.location.hash === '#shadow-chat'
            ) {
              window.history.replaceState(null, '', window.location.pathname + window.location.search);
            }
          }
          setTurnstileVerified(ok);
          setTurnstileExpiresAtMs(ok ? Number(data?.expiresAtMs || 0) : 0);
          setTurnstileChecking(false);
        }
      )
      .catch(() => {
        window.clearTimeout(statusTimeout);
        if (!active) return;
        if (!clientTurnstileEnabled) {
          setTurnstileEnabled(false);
          setTurnstileVerified(true);
          setTurnstileChecking(false);
          return;
        }
        setPwViewOpen(false);
        setNtViewOpen(false);
        setMjViewOpen(false);
        setSfViewOpen(false);
        setChatViewOpen(false);
        setTurnstileVerified(false);
        setTurnstileChecking(false);
      });

    const unsubAuth = onAuthStateChanged(auth, (nextUser) => {
      if (!active) return;
      setAdminGoogleEmail(nextUser?.email || '');
    });

    const handleHashChange = () => {
      if (window.location.hash === '#pw-batches') {
        setNtViewOpen(false);
        setMjViewOpen(false);
        setSfViewOpen(false);
        setChatViewOpen(false);
        setPwViewOpen(true);
      } else if (window.location.hash === '#next-topper') {
        setPwViewOpen(false);
        setMjViewOpen(false);
        setSfViewOpen(false);
        setChatViewOpen(false);
        setNtViewOpen(true);
      } else if (window.location.hash === '#mission-jeet') {
        setPwViewOpen(false);
        setNtViewOpen(false);
        setSfViewOpen(false);
        setChatViewOpen(false);
        setMjViewOpen(true);
      } else if (window.location.hash === '#sf-batches') {
        setPwViewOpen(false);
        setNtViewOpen(false);
        setMjViewOpen(false);
        setChatViewOpen(false);
        setSfViewOpen(true);
      } else if (window.location.hash === '#shadow-chat') {
        setPwViewOpen(false);
        setNtViewOpen(false);
        setMjViewOpen(false);
        setSfViewOpen(false);
        setChatViewOpen(true);
      } else {
        setPwViewOpen(false);
        setNtViewOpen(false);
        setMjViewOpen(false);
        setSfViewOpen(false);
        setChatViewOpen(false);
      }
    };
    window.addEventListener('hashchange', handleHashChange);

    return () => {
      active = false;
      window.clearTimeout(statusTimeout);
      statusAbort.abort();
      unsub();
      unsubAuth();
      window.removeEventListener('hashchange', handleHashChange);
    };
  }, []);

  // Re-lock cleanly when the server-signed Turnstile session expires (only when Turnstile is enabled)
  useEffect(() => {
    if (!turnstileEnabled || !turnstileVerified || !turnstileExpiresAtMs) return;
    const msLeft = turnstileExpiresAtMs - Date.now();
    if (msLeft <= 0) {
      setTurnstileVerified(false);
      setTurnstileExpiresAtMs(0);
      return;
    }
    const maxSafeTimer = Math.min(msLeft, 2147483000);
    const timer = window.setTimeout(() => {
      if (Date.now() >= turnstileExpiresAtMs) {
        setTurnstileVerified(false);
        setTurnstileExpiresAtMs(0);
      }
    }, maxSafeTimer);
    return () => window.clearTimeout(timer);
  }, [turnstileEnabled, turnstileVerified, turnstileExpiresAtMs]);

  // Only subscribe to batches, lectures, live videos & verification rules after human verification succeeds
  useEffect(() => {
    if (!turnstileVerified) return;
    let active = true;

    const unsubPw = subscribePwData(({ batches, subjects, chapters, contents }) => {
      if (!active) return;
      setPwBatches(batches);
      setPwSubjects(subjects);
      setPwChapters(chapters);
      setPwContents(contents);
    });

    const unsubVerify = subscribePublicVerificationConfig(({ settings, batchRules, scopeRules }) => {
      if (!active) return;
      setVerificationSettings(settings);
      setVerificationBatchRules(batchRules);
      setVerificationScopeRules(scopeRules);
    });

    const unsubNtLive = subscribeNtLiveVideos((videos) => {
      if (!active) return;
      setNtLiveVideos(videos);
    });

    return () => {
      active = false;
      unsubPw();
      unsubVerify();
      unsubNtLive();
    };
  }, [turnstileVerified]);

  const openPwBatchesPage = () => {
    if (window.location.hash !== '#pw-batches') {
      window.location.hash = 'pw-batches';
    }
    setNtViewOpen(false);
    setPwViewOpen(true);
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  };

  const closePwBatchesPage = () => {
    if (window.location.hash === '#pw-batches') {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
    setPwViewOpen(false);
  };

  const openNtPortalPage = () => {
    if (window.location.hash !== '#next-topper') {
      window.location.hash = 'next-topper';
    }
    setPwViewOpen(false);
    setNtViewOpen(true);
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  };

  const closeNtPortalPage = () => {
    if (window.location.hash === '#next-topper') {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
    setNtViewOpen(false);
  };

  const openMissionJeetPage = () => {
    if (window.location.hash !== '#mission-jeet') {
      window.location.hash = 'mission-jeet';
    }
    setPwViewOpen(false);
    setNtViewOpen(false);
    setSfViewOpen(false);
    setChatViewOpen(false);
    setMjViewOpen(true);
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  };

  const closeMissionJeetPage = () => {
    if (window.location.hash === '#mission-jeet') {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
    setMjViewOpen(false);
  };

  const openSfBatchesPage = () => {
    if (window.location.hash !== '#sf-batches') {
      window.location.hash = 'sf-batches';
    }
    setPwViewOpen(false);
    setNtViewOpen(false);
    setMjViewOpen(false);
    setChatViewOpen(false);
    setSfViewOpen(true);
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  };

  const closeSfBatchesPage = () => {
    if (window.location.hash === '#sf-batches') {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
    setSfViewOpen(false);
  };

  const openShadowChatPage = () => {
    if (window.location.hash !== '#shadow-chat') {
      window.location.hash = 'shadow-chat';
    }
    setPwViewOpen(false);
    setNtViewOpen(false);
    setMjViewOpen(false);
    setSfViewOpen(false);
    setChatViewOpen(true);
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  };

  const closeShadowChatPage = () => {
    if (window.location.hash === '#shadow-chat') {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
    setChatViewOpen(false);
  };

  const handleOpenChatNamePopup = (app: PortalApp) => {
    setChatSelectedApp(app);
    if (effectiveAdminView) {
      if (!chatUserName) setChatUserName('Admin');
      openShadowChatPage();
      return;
    }
    setChatEntryName(chatUserName || '');
    setChatEntryError('');
    setChatEntryModalOpen(true);
  };

  const saveStudentNameToSession = (cleanName: string) => {
    setNtEnteredStudentName(cleanName);
    try {
      sessionStorage.setItem('shadow_study_nt_student_name', cleanName);
    } catch {
      // ignore storage errors
    }
  };

  const handleSubmitChatEntry = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = chatEntryName.trim();
    if (!cleanName) {
      setChatEntryError('Please enter your Name to join chat.');
      return;
    }
    setChatUserName(cleanName);
    saveStudentNameToSession(cleanName);
    try {
      sessionStorage.setItem('shadow_study_chat_user_name', cleanName);
    } catch {
      // ignore storage errors
    }
    const appTitle = chatSelectedApp?.name || 'SAY ANY PROBLEM';
    void recordStudentActivity({
      studentName: cleanName,
      appName: appTitle,
      portalTarget: 'internal',
      eventType: 'app_entry',
    });
    setChatEntryModalOpen(false);
    openShadowChatPage();
  };

  useEffect(() => {
    const handleOutsideClick = (event: MouseEvent) => {
      if (notifRef.current && !notifRef.current.contains(event.target as Node)) {
        setNotifOpen(false);
      }
    };
    if (notifOpen) {
      document.addEventListener('mousedown', handleOutsideClick);
    }
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [notifOpen]);

  useEffect(() => {
    if (!entryReminderOpen) return;
    const timer = window.setTimeout(() => {
      setEntryReminderOpen(false);
    }, 9000);
    return () => window.clearTimeout(timer);
  }, [entryReminderOpen]);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastMsg('');
    }, 2600);
  };

  const launchPortalApp = (app: PortalApp): boolean => {
    const isNtCard = isNextTopperAppCard(app);
    const isInternalPortal =
      isPwAppCard(app) ||
      isMissionJeetAppCard(app) ||
      isSfAppCard(app) ||
      (isNtCard && !config.nextTopperExternalEnabled);
    const externalTarget = isNtCard
      ? normalizeExternalUrl(config.nextTopperExternalUrl || app.url)
      : normalizeExternalUrl(app.url);

    if (!isInternalPortal && !externalTarget) {
      showToast(
        isNtCard
          ? 'Next Topper external URL is not configured yet.'
          : `Link for "${app.name}" is not configured yet.`
      );
      return false;
    }

    if (isPwAppCard(app)) {
      openPwBatchesPage();
    } else if (isNtCard && !config.nextTopperExternalEnabled) {
      openNtPortalPage();
    } else if (isMissionJeetAppCard(app)) {
      openMissionJeetPage();
    } else if (isSfAppCard(app)) {
      openSfBatchesPage();
    } else if (externalTarget) {
      const a = document.createElement('a');
      a.href = externalTarget;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    }
    return true;
  };

  const handleOpenAppNamePopup = (app: PortalApp) => {
    if (isNextTopperAppCard(app) && config.nextTopperExternalEnabled) {
      const ntExtUrl = normalizeExternalUrl(config.nextTopperExternalUrl || app.url);
      if (!ntExtUrl) {
        showToast('Next Topper external URL is not configured yet.');
        return;
      }
    }
    if (effectiveAdminView) {
      launchPortalApp(app);
      return;
    }
    setPendingAppEntry(app);
  };

  const handleSubmitAppEntry = async (cleanName: string) => {
    const app = pendingAppEntry;
    if (!app) return;

    const isNtCard = isNextTopperAppCard(app);
    const isInternalPortal =
      isPwAppCard(app) ||
      isMissionJeetAppCard(app) ||
      isSfAppCard(app) ||
      (isNtCard && !config.nextTopperExternalEnabled);

    const externalTarget = isNtCard
      ? normalizeExternalUrl(config.nextTopperExternalUrl || app.url)
      : normalizeExternalUrl(app.url);

    if (!isInternalPortal && !externalTarget) {
      setPendingAppEntry(null);
      showToast(
        isNtCard
          ? 'Next Topper external URL is not configured yet.'
          : `Link for "${app.name}" is not configured yet.`
      );
      return;
    }

    saveStudentNameToSession(cleanName);

    setNtEntrySubmitting(true);
    try {
      await Promise.race([
        recordStudentActivity({
          studentName: cleanName,
          appName: app.name || 'Portal App',
          portalTarget: isInternalPortal ? 'internal' : 'external',
          eventType: 'app_entry',
        }),
        new Promise((resolve) => window.setTimeout(resolve, 2500)),
      ]);
    } finally {
      setNtEntrySubmitting(false);
    }

    setPendingAppEntry(null);

    if (isPwAppCard(app)) {
      openPwBatchesPage();
    } else if (isNtCard && !config.nextTopperExternalEnabled) {
      openNtPortalPage();
    } else if (isMissionJeetAppCard(app)) {
      openMissionJeetPage();
    } else if (isSfAppCard(app)) {
      openSfBatchesPage();
    } else if (externalTarget) {
      const a = document.createElement('a');
      a.href = externalTarget;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    }
  };

  // Secret 4-tap trigger on the top yellow logo
  const handleLogoTap = () => {
    const now = Date.now();
    if (now - lastTapTimeRef.current > 2400) {
      tapCountRef.current = 1;
    } else {
      tapCountRef.current += 1;
    }
    lastTapTimeRef.current = now;

    if (tapCountRef.current >= 4) {
      tapCountRef.current = 0;
      lastTapTimeRef.current = 0;
      setPasswordModalOpen(true);
    }
  };

  const handleSaveConfig = async (nextConfig: PortalConfig): Promise<void> => {
    // 1. Save permanently to Cloud Firestore (source of truth)
    await syncConfigDiffToCloud(nextConfig);

    // 2. Update live UI and local read cache
    setConfig(nextConfig);
    setUnreadCount(nextConfig.notifications?.length ?? 0);
    try {
      localStorage.setItem(LOCAL_CACHE_KEY, JSON.stringify(nextConfig));
    } catch {
      // ignore
    }

    // 3. Also mirror to backend file if PIN session is present (non-blocking)
    if (adminPin) {
      fetch('/api/config', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'x-admin-pin': adminPin,
        },
        body: JSON.stringify(nextConfig),
      }).catch(() => {
        // Cloud Firestore already persisted the source of truth
      });
    }
  };

  const renderTagline = () => {
    const text = config.tagline || '';
    const highlight = (config.taglineHighlight || '').trim();
    if (!highlight) {
      return <span>{text}</span>;
    }
    const idx = text.toLowerCase().indexOf(highlight.toLowerCase());
    if (idx === -1) {
      return <span>{text}</span>;
    }
    const before = text.slice(0, idx);
    const match = text.slice(idx, idx + highlight.length);
    const after = text.slice(idx + highlight.length);
    return (
      <>
        {before}
        <span className="text-[#19c37d] font-semibold">{match}</span>
        {after}
      </>
    );
  };

  const renderAppCard = (app: PortalApp, index: number) => {
    const targetUrl = normalizeExternalUrl(app.url);
    const cardInner = (
      <>
        <motion.div
          whileHover={{ scale: 1.06 }}
          transition={{ duration: 0.25, ease: EASE_SMOOTH }}
          className="w-20 h-20 sm:w-[84px] sm:h-[84px] rounded-2xl p-0.5 bg-gradient-to-br from-emerald-400/70 via-[#19c37d]/70 to-teal-700/60 shadow-[0_6px_24px_rgba(25,195,125,0.14)] group-hover:shadow-[0_8px_30px_rgba(25,195,125,0.28)] transition-shadow duration-200"
        >
          <div className="w-full h-full rounded-[14px] bg-[#060907] overflow-hidden">
            <AppThumbnail src={app.thumbnail} alt={app.name} />
          </div>
        </motion.div>
        <span className="text-sm sm:text-[15px] font-display font-semibold text-white tracking-tight text-center truncate w-full">
          {app.name}
        </span>
      </>
    );

    const cardClasses =
      'group rounded-2xl bg-[#0a0f0c] hover:bg-[#0f1712] border border-white/[0.08] hover:border-emerald-500/55 px-4 py-6 sm:py-7 flex flex-col items-center justify-center gap-4 transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 cursor-pointer';

    const motionProps = {
      initial: { opacity: 0, y: 18, scale: 0.96 },
      animate: { opacity: 1, y: 0, scale: 1 },
      transition: {
        duration: 0.45,
        delay: 0.22 + index * 0.06,
        ease: EASE_SMOOTH,
      },
      whileHover: { y: -4, scale: 1.015 },
      whileTap: { scale: 0.96 },
    };

    if (isSayAnyProblemAppCard(app)) {
      return (
        <motion.button
          key={app.id}
          type="button"
          onClick={() => handleOpenChatNamePopup(app)}
          className={cardClasses}
          {...motionProps}
        >
          {cardInner}
        </motion.button>
      );
    }

    if (
      isPwAppCard(app) ||
      isNextTopperAppCard(app) ||
      isMissionJeetAppCard(app) ||
      isSfAppCard(app) ||
      targetUrl
    ) {
      return (
        <motion.button
          key={app.id}
          type="button"
          onClick={() => handleOpenAppNamePopup(app)}
          className={cardClasses}
          {...motionProps}
        >
          {cardInner}
        </motion.button>
      );
    }

    return (
      <motion.button
        key={app.id}
        type="button"
        onClick={() => showToast(`Link for "${app.name}" is not configured yet.`)}
        className={cardClasses}
        {...motionProps}
      >
        {cardInner}
      </motion.button>
    );
  };

  if (turnstileEnabled && turnstileChecking) {
    return (
      <div className="min-h-[100dvh] bg-[#050a07] text-white flex flex-col items-center justify-center gap-3 px-4">
        <Loader2 className="w-7 h-7 text-[#19c37d] animate-spin" />
        <p className="text-sm font-bold tracking-wide text-emerald-300 text-center">
          Please wait for 4 to 5 SECOND...
        </p>
      </div>
    );
  }

  if (turnstileEnabled && !turnstileVerified) {
    return (
      <MotionConfig reducedMotion="user">
        <TurnstileGate
          siteKey={turnstileSiteKey}
          brandName={config.brandName}
          logoUrl={config.logoUrl}
          tagline={config.tagline}
          taglineHighlight={config.taglineHighlight}
          configured={turnstileConfigured}
          configIssue={turnstileConfigIssue}
          onVerified={(expiresAtMs) => {
            // Redirect strictly to the Main Home Portal (Apps Dashboard) after verification
            setPwViewOpen(false);
            setNtViewOpen(false);
            setMjViewOpen(false);
            setSfViewOpen(false);
            setChatViewOpen(false);
            setNotifOpen(false);
            setPendingAppEntry(null);
            setChatEntryModalOpen(false);
            setPasswordModalOpen(false);
            setAdminOpen(false);
            if (window.location.hash) {
              window.history.replaceState(null, '', window.location.pathname + window.location.search);
            }
            window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
            setTurnstileExpiresAtMs(expiresAtMs);
            setTurnstileVerified(true);
          }}
        />
      </MotionConfig>
    );
  }

  const adminViewBanner = effectiveAdminView && !adminOpen ? (
    <div className="fixed bottom-4 right-4 z-[85] flex items-center gap-2 px-3 py-2 rounded-2xl bg-[#0e1512]/95 border border-emerald-400/45 shadow-[0_12px_36px_rgba(0,0,0,0.65)] backdrop-blur-md">
      <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-emerald-300 whitespace-nowrap">
        <Eye className="w-3.5 h-3.5" />
        Admin View
      </span>
      <button
        type="button"
        onClick={() => setAdminOpen(true)}
        className="px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 text-[11px] font-extrabold transition-colors cursor-pointer whitespace-nowrap"
      >
        Admin Panel
      </button>
      <button
        type="button"
        onClick={() => handleToggleAdminView(false, false)}
        className="px-2 py-1 rounded-lg bg-white/[0.08] hover:bg-white/[0.15] text-zinc-200 text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap"
        title="Exit Admin View"
      >
        Exit
      </button>
    </div>
  ) : null;

  const sharedAdminModal = (
    <AdminPanelModal
      open={adminOpen}
      config={config}
      adminPin={adminPin}
      pwBatches={pwBatches}
      pwSubjects={pwSubjects}
      pwChapters={pwChapters}
      pwContents={pwContents}
      ntLiveVideos={ntLiveVideos}
      verificationSettings={verificationSettings}
      verificationBatchRules={verificationBatchRules}
      verificationScopeRules={verificationScopeRules}
      adminViewMode={adminViewMode}
      onToggleAdminView={handleToggleAdminView}
      onSave={handleSaveConfig}
      onClose={() => setAdminOpen(false)}
    />
  );

  if (pwViewOpen) {
    const pwPortalApp = config.apps.find((a) => isPwAppCard(a));
    return (
      <MotionConfig reducedMotion="user">
        <PwBatchesView
          pwBatches={pwBatches}
          pwSubjects={pwSubjects}
          pwChapters={pwChapters}
          pwContents={pwContents}
          verificationSettings={verificationSettings}
          verificationBatchRules={verificationBatchRules}
          verificationScopeRules={verificationScopeRules}
          isAdmin={isAdminSession}
          adminView={effectiveAdminView}
          adminPin={adminPin}
          studentName={ntEnteredStudentName}
          onStudentNameSet={saveStudentNameToSession}
          telegramUrl={normalizeExternalUrl(config.whatsappUrl ?? '')}
          brandName={config.brandName}
          logoUrl={config.logoUrl}
          pwAppLogoUrl={pwPortalApp?.thumbnail || config.logoUrl}
          pwAppName={pwPortalApp?.name || 'PW'}
          onBack={closePwBatchesPage}
        />
        {adminViewBanner}
        {sharedAdminModal}
      </MotionConfig>
    );
  }

  if (ntViewOpen) {
    return (
      <MotionConfig reducedMotion="user">
        <NtBatchesView
          brandName={config.brandName}
          logoUrl={config.logoUrl}
          isAdmin={isAdminSession}
          adminView={effectiveAdminView}
          adminPin={adminPin}
          enteredStudentName={ntEnteredStudentName}
          onStudentNameSet={saveStudentNameToSession}
          ntLiveVideos={ntLiveVideos}
          verificationSettings={verificationSettings}
          verificationBatchRules={verificationBatchRules}
          verificationScopeRules={verificationScopeRules}
          onBack={closeNtPortalPage}
        />
        {adminViewBanner}
        {sharedAdminModal}
      </MotionConfig>
    );
  }

  if (mjViewOpen) {
    return (
      <MotionConfig reducedMotion="user">
        <MissionJeetView
          brandName={config.brandName}
          logoUrl={config.logoUrl}
          isAdmin={isAdminSession}
          adminView={effectiveAdminView}
          studentName={ntEnteredStudentName}
          onStudentNameSet={saveStudentNameToSession}
          onBack={closeMissionJeetPage}
        />
        {adminViewBanner}
        {sharedAdminModal}
      </MotionConfig>
    );
  }

  if (sfViewOpen) {
    return (
      <MotionConfig reducedMotion="user">
        <SfBatchesView
          brandName={config.brandName}
          logoUrl={config.logoUrl}
          isAdmin={isAdminSession}
          adminView={effectiveAdminView}
          studentName={ntEnteredStudentName}
          onStudentNameSet={saveStudentNameToSession}
          onBack={closeSfBatchesPage}
        />
        {adminViewBanner}
        {sharedAdminModal}
      </MotionConfig>
    );
  }

  if (chatViewOpen) {
    const activeChatApp =
      chatSelectedApp || config.apps.find((a) => isSayAnyProblemAppCard(a)) || null;
    return (
      <MotionConfig reducedMotion="user">
        <ShadowChatView
          appTitle={activeChatApp?.name || 'SAY ANY PROBLEM'}
          appLogoUrl={activeChatApp?.thumbnail || config.logoUrl}
          userName={chatUserName || 'Student'}
          isAdminSession={isAdminSession}
          onUnlockPin={(pin) => setAdminPin(pin)}
          onOpenFullAdmin={() => setAdminOpen(true)}
          onChangeUserName={(nextName) => {
            setChatUserName(nextName);
            try {
              sessionStorage.setItem('shadow_study_chat_user_name', nextName);
            } catch {
              // ignore
            }
          }}
          onBack={closeShadowChatPage}
        />
        {adminViewBanner}
        {sharedAdminModal}
      </MotionConfig>
    );
  }

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen bg-[#050a07] text-white relative overflow-x-hidden flex flex-col">
        {/* Deep emerald radial ambient backdrop with gentle breathing motion */}
        <motion.div
          aria-hidden="true"
          className="pointer-events-none fixed inset-x-0 top-0 h-[460px]"
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{
            opacity: [0.85, 1, 0.85],
            scale: [1, 1.04, 1],
          }}
          transition={{
            opacity: { duration: 6, repeat: Infinity, ease: 'easeInOut' },
            scale: { duration: 6, repeat: Infinity, ease: 'easeInOut' },
          }}
          style={{
            background:
              'radial-gradient(ellipse 65% 70% at 50% 6%, rgba(25, 195, 125, 0.22) 0%, rgba(6, 95, 70, 0.08) 46%, transparent 78%)',
          }}
        />

        {/* Top-Right Corner: Continuously ringing notification bell + entry popup */}
        <div className="fixed top-4 right-4 sm:top-5 sm:right-6 z-30" ref={notifRef}>
          <motion.div
            className="relative"
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.4, ease: EASE_SMOOTH }}
          >
            <motion.button
              type="button"
              whileHover={{ scale: 1.07 }}
              whileTap={{ scale: 0.94 }}
              onClick={() => {
                setEntryReminderOpen(false);
                setNotifOpen((prev) => !prev);
                setUnreadCount(0);
              }}
              aria-label="Notifications"
              className="relative w-11 h-11 rounded-full bg-[#0c1410]/95 backdrop-blur-md hover:bg-[#132019] border border-emerald-400/35 flex items-center justify-center text-[#19c37d] transition-colors cursor-pointer shadow-[0_0_24px_rgba(25,195,125,0.2)]"
            >
              <motion.div
                style={{ transformOrigin: '50% 15%' }}
                animate={{ rotate: [0, -16, 16, -12, 12, -6, 6, 0] }}
                transition={{
                  duration: 1.25,
                  repeat: Infinity,
                  repeatDelay: 0.35,
                  ease: 'easeInOut',
                }}
              >
                <Bell className="w-5 h-5" />
              </motion.div>
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-500 text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
                  {unreadCount}
                </span>
              )}
            </motion.button>

            {/* Cute Entry Popup: CHECK NOTIFICATIONS */}
            <AnimatePresence>
              {entryReminderOpen && !notifOpen && (
                <motion.div
                  initial={{ opacity: 0, y: -10, scale: 0.88 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -8, scale: 0.9 }}
                  transition={{ duration: 0.38, delay: 0.35, ease: EASE_SMOOTH }}
                  className="absolute right-0 mt-3 w-64 max-w-[calc(100vw-2rem)] rounded-2xl bg-[#0c1410]/95 backdrop-blur-md border border-emerald-400/35 shadow-[0_12px_36px_rgba(0,0,0,0.65),0_0_24px_rgba(25,195,125,0.16)] p-3 z-30 origin-top-right"
                >
                  {/* Tiny pointer arrow toward the bell */}
                  <div
                    aria-hidden="true"
                    className="absolute -top-1.5 right-4 w-3 h-3 rotate-45 bg-[#0c1410] border-l border-t border-emerald-400/35"
                  />
                  <div className="relative flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        setEntryReminderOpen(false);
                        setNotifOpen(true);
                        setUnreadCount(0);
                      }}
                      className="flex-1 flex items-center gap-2.5 text-left cursor-pointer group"
                    >
                      <motion.span
                        aria-hidden="true"
                        animate={{ y: [0, -4, 0], rotate: [0, -8, 8, 0] }}
                        transition={{ duration: 1.6, repeat: Infinity, ease: 'easeInOut' }}
                        className="text-2xl leading-none select-none shrink-0"
                      >
                        🐣
                      </motion.span>
                      <div className="min-w-0">
                        <p className="text-xs font-extrabold tracking-wide text-emerald-300 group-hover:text-emerald-200 transition-colors">
                          CHECK NOTIFICATIONS
                        </p>
                        <p className="text-[11px] text-zinc-400 mt-0.5">
                          Tap the bell for latest updates ✨
                        </p>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => setEntryReminderOpen(false)}
                      aria-label="Dismiss reminder"
                      className="w-6 h-6 rounded-full flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/10 transition-colors shrink-0 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            <AnimatePresence>
              {notifOpen && (
                <motion.div
                  initial={{ opacity: 0, y: -8, scale: 0.96 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -6, scale: 0.96 }}
                  transition={{ duration: 0.2, ease: EASE_SMOOTH }}
                  className="absolute right-0 mt-2.5 w-80 max-w-[calc(100vw-2rem)] rounded-2xl bg-[#0c1410] border border-emerald-400/25 shadow-2xl p-4 z-30 origin-top-right"
                >
                  <div className="flex items-center justify-between mb-3">
                    <h2 className="text-xs font-semibold uppercase tracking-wider text-[#19c37d]">
                      Updates
                    </h2>
                    <button
                      type="button"
                      onClick={() => setNotifOpen(false)}
                      className="text-zinc-400 hover:text-white p-1"
                      aria-label="Close notifications"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  {config.notifications.length === 0 ? (
                    <p className="text-xs text-zinc-400 py-3 text-center">No updates right now.</p>
                  ) : (
                    <div className="space-y-2.5 max-h-64 overflow-y-auto">
                      {config.notifications.map((item) => (
                        <div
                          key={item.id}
                          className="rounded-xl bg-white/[0.03] border border-white/[0.06] p-3"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-white">{item.title}</span>
                            <span className="text-[11px] text-zinc-500 shrink-0">{item.date}</span>
                          </div>
                          {item.message && (
                            <p className="text-xs text-zinc-400 mt-1 leading-relaxed">
                              {item.message}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </motion.div>
        </div>

        {/* Main Content */}
        <main className="relative z-10 flex-1 w-full max-w-5xl mx-auto px-4 sm:px-6 pt-16 sm:pt-18 pb-16 flex flex-col items-center">
          {/* Top Circular Logo with emerald halo & smooth float */}
          <motion.div
            initial={{ opacity: 0, scale: 0.86, y: -14 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            transition={{ duration: 0.55, ease: EASE_SMOOTH }}
          >
            <motion.button
              type="button"
              onClick={handleLogoTap}
              aria-label={config.brandName}
              animate={{ y: [0, -5, 0] }}
              transition={{ duration: 4.2, repeat: Infinity, ease: 'easeInOut' }}
              whileHover={{ scale: 1.04 }}
              whileTap={{ scale: 0.93 }}
              className="w-24 h-24 sm:w-[100px] sm:h-[100px] rounded-full p-[2.5px] bg-gradient-to-b from-emerald-300/90 via-[#19c37d] to-emerald-800/80 shadow-[0_0_46px_rgba(25,195,125,0.3)] select-none cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
            >
              <div className="w-full h-full rounded-full overflow-hidden bg-[#06120c]">
                <AppThumbnail src={config.logoUrl} alt={config.brandName} className="w-full h-full object-cover" />
              </div>
            </motion.button>
          </motion.div>

          {/* Hero Heading with smooth opening reveal */}
          <motion.div
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.55, delay: 0.12, ease: EASE_SMOOTH }}
            className="mt-7 text-center max-w-2xl"
          >
            <h1 className="font-display font-bold tracking-tight leading-[1.12] text-balance">
              {config.welcomeText && (
                <span className="block text-4xl sm:text-5xl text-white">
                  {config.welcomeText}
                </span>
              )}
              <span className="block text-4xl sm:text-5xl text-[#19c37d] mt-1">
                {config.brandName}
              </span>
            </h1>
            {config.tagline && (
              <p className="mt-4 text-sm sm:text-base text-zinc-200 tracking-wide">
                {renderTagline()}
              </p>
            )}
          </motion.div>

          {/* Join Official Telegram Banner */}
          {(() => {
            const telegramHref = normalizeExternalUrl(config.whatsappUrl ?? '');
            const bannerClassName =
              'group w-full max-w-[540px] mt-7 rounded-2xl bg-[#0d1518]/95 hover:bg-[#111c20] border border-white/[0.1] hover:border-sky-400/55 px-4 sm:px-5 py-3.5 flex items-center justify-between gap-4 shadow-[0_10px_32px_rgba(0,0,0,0.5)] transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 cursor-pointer';
            const bannerMotionProps = {
              initial: { opacity: 0, y: 14, scale: 0.98 },
              animate: { opacity: 1, y: 0, scale: 1 },
              transition: { duration: 0.48, delay: 0.18, ease: EASE_SMOOTH },
              whileHover: { y: -2, scale: 1.01 },
              whileTap: { scale: 0.98 },
            };
            const bannerInner = (
              <>
                <div className="flex items-center gap-3.5 min-w-0 text-left">
                  <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-full bg-sky-500/15 border border-sky-400/45 flex items-center justify-center text-sky-400 shrink-0 shadow-[0_0_16px_rgba(56,189,248,0.2)]">
                    <svg
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      className="w-5 h-5 sm:w-[22px] sm:h-[22px] -translate-x-0.5 translate-y-0.5"
                      aria-hidden="true"
                    >
                      <path d="M22 2L11 13" />
                      <path d="M22 2L15 22L11 13L2 9L22 2Z" />
                    </svg>
                  </div>
                  <div className="min-w-0">
                    <span className="block font-display text-[15px] sm:text-base font-bold text-white tracking-tight truncate">
                      Join Official Telegram
                    </span>
                    <span className="mt-0.5 flex items-center gap-1.5 text-xs text-zinc-400 truncate">
                      <span className="w-2 h-2 rounded-full bg-[#19c37d] shrink-0" aria-hidden="true" />
                      <span className="truncate">Backup &amp; Latest Updates</span>
                    </span>
                  </div>
                </div>
                <span className="px-4 sm:px-5 py-2 rounded-full bg-[#0ea5e9] group-hover:bg-[#38bdf8] text-white text-xs font-extrabold tracking-wider uppercase shadow-[0_4px_16px_rgba(14,165,233,0.4)] transition-colors shrink-0">
                  JOIN
                </span>
              </>
            );

            if (telegramHref) {
              return (
                <motion.a
                  href={telegramHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={bannerClassName}
                  {...bannerMotionProps}
                >
                  {bannerInner}
                </motion.a>
              );
            }

            return (
              <motion.button
                type="button"
                onClick={() => showToast('Official Telegram link is not configured yet.')}
                className={bannerClassName}
                {...bannerMotionProps}
              >
                {bannerInner}
              </motion.button>
            );
          })()}

          {/* App Cards Grid with staggered smooth opening */}
          <section
            aria-label="Study Applications"
            className="w-full max-w-[920px] mt-8 sm:mt-9"
          >
            {config.apps.length === 0 ? (
              <motion.div
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.4, ease: EASE_SMOOTH }}
                className="rounded-2xl border border-white/[0.08] bg-[#0a0f0c] p-10 text-center text-sm text-zinc-400"
              >
                No apps added yet.
              </motion.div>
            ) : (
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4 sm:gap-5">
                {config.apps.map((app, index) => renderAppCard(app, index))}
              </div>
            )}
          </section>
        </main>

        <footer className="relative z-10 mt-auto w-full border-t border-white/[0.06] py-5 px-4 text-center">
          <p className="text-xs sm:text-sm font-bold tracking-wide text-zinc-300">
            Powered by <span className="text-[#19c37d]">RG7</span>
          </p>
        </footer>

        {/* Smooth animated Toast for unconfigured links */}
        <AnimatePresence>
          {toastMsg && (
            <motion.div
              initial={{ opacity: 0, y: 16, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 10, scale: 0.96 }}
              transition={{ duration: 0.22, ease: EASE_SMOOTH }}
              className="fixed bottom-6 left-1/2 -translate-x-1/2 z-40 px-4 py-2.5 rounded-xl bg-[#0c1410] border border-emerald-500/35 text-xs font-medium text-emerald-200 shadow-xl"
            >
              {toastMsg}
            </motion.div>
          )}
        </AnimatePresence>

        {/* Sky-Blue Student Name Entry Popup for ALL Apps */}
        <StudentNameEntryModal
          open={Boolean(pendingAppEntry)}
          appName={pendingAppEntry?.name || 'SHADOW STUDY'}
          logoUrl={pendingAppEntry?.thumbnail || config.logoUrl}
          initialName={ntEnteredStudentName}
          submitting={ntEntrySubmitting}
          subtitle={
            pendingAppEntry
              ? `Enter your name below to enter ${pendingAppEntry.name} and unlock all batches, lectures & study material.`
              : undefined
          }
          onClose={() => setPendingAppEntry(null)}
          onSubmitName={handleSubmitAppEntry}
        />

        {/* Sky-Blue SAY ANY PROBLEM Chat Name Entry Popup */}
        <AnimatePresence>
          {chatEntryModalOpen && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2, ease: EASE_SMOOTH }}
              className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-md p-4"
              role="dialog"
              aria-modal="true"
              aria-label="Enter Chat"
            >
              <motion.form
                onSubmit={handleSubmitChatEntry}
                initial={{ opacity: 0, scale: 0.92, y: 14 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.95, y: 10 }}
                transition={{ duration: 0.24, ease: EASE_SMOOTH }}
                className="relative w-full max-w-sm rounded-3xl bg-gradient-to-br from-sky-300 via-sky-200 to-cyan-100 border-2 border-white/80 shadow-[0_24px_70px_rgba(14,165,233,0.45),0_0_36px_rgba(125,211,252,0.4)] overflow-hidden text-slate-950"
              >
                <div className="relative px-5 py-4 border-b border-sky-400/40 bg-gradient-to-r from-sky-500/85 to-cyan-500/85 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-11 h-11 rounded-2xl p-[2px] bg-white shadow-md shrink-0">
                      <div className="w-full h-full rounded-[14px] overflow-hidden bg-slate-950">
                        <AppThumbnail
                          src={chatSelectedApp?.thumbnail || config.logoUrl}
                          alt={chatSelectedApp?.name || 'Chat'}
                        />
                      </div>
                    </div>
                    <div className="min-w-0">
                      <span className="block text-[10px] font-black uppercase tracking-[0.14em] text-sky-50">
                        SHADOW OWNER CHAT
                      </span>
                      <h2 className="text-base font-extrabold text-white truncate">
                        {chatSelectedApp?.name || 'SAY ANY PROBLEM'}
                      </h2>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setChatEntryModalOpen(false)}
                    className="w-8 h-8 rounded-xl flex items-center justify-center bg-white/20 hover:bg-white/35 text-white transition-colors cursor-pointer"
                    aria-label="Close popup"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="relative p-5 space-y-4">
                  <p className="text-xs font-bold text-sky-950/90 leading-relaxed">
                    Apna Name enter karein — sabhi chats dekhne aur apni problem ya image bhejne ke liye.
                  </p>

                  {chatEntryError && (
                    <div className="rounded-xl bg-rose-100 border border-rose-400 px-3.5 py-2 text-xs font-bold text-rose-800">
                      {chatEntryError}
                    </div>
                  )}

                  <div>
                    <label
                      htmlFor="shadow-chat-name-input"
                      className="block text-xs font-extrabold uppercase tracking-wider text-sky-950 mb-1.5"
                    >
                      Your Name *
                    </label>
                    <input
                      id="shadow-chat-name-input"
                      type="text"
                      required
                      autoFocus
                      maxLength={80}
                      value={chatEntryName}
                      onChange={(e) => {
                        setChatEntryName(e.target.value);
                        if (chatEntryError) setChatEntryError('');
                      }}
                      placeholder="Enter your name"
                      className="w-full h-11 rounded-xl bg-white border-2 border-sky-400 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-400/40 px-3.5 text-sm font-bold text-black placeholder:text-slate-400"
                    />
                  </div>

                  <button
                    type="submit"
                    className="w-full h-11 rounded-xl bg-gradient-to-r from-sky-600 to-cyan-600 hover:from-sky-500 hover:to-cyan-500 text-white text-sm font-extrabold tracking-wide shadow-[0_8px_24px_rgba(2,132,199,0.35)] transition-all inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
                  >
                    <span>ENTER CHAT</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </motion.form>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Secret 4-tap Admin Password Modal */}
        <AdminPasswordModal
          open={passwordModalOpen}
          onClose={() => setPasswordModalOpen(false)}
          onUnlock={(pin) => {
            setAdminPin(pin);
            setPasswordModalOpen(false);
            setAdminOpen(true);
          }}
        />

        {/* Full Admin Management Panel */}
        {sharedAdminModal}
        {adminViewBanner}
      </div>
    </MotionConfig>
  );
}
