import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Loader2, RefreshCw, ShieldCheck } from 'lucide-react';
import { motion } from 'motion/react';
import { AppThumbnail } from '../lib/defaultIcons';

interface TurnstileRenderOptions {
  sitekey: string;
  theme?: 'light' | 'dark' | 'auto';
  size?: 'normal' | 'compact' | 'flexible';
  appearance?: 'always' | 'execute' | 'interaction-only';
  callback?: (token: string) => void;
  'error-callback'?: (errorCode?: string | number) => void;
  'expired-callback'?: () => void;
  'timeout-callback'?: () => void;
}

interface TurnstileApi {
  render: (container: HTMLElement | string, options: TurnstileRenderOptions) => string;
  reset: (widgetId?: string) => void;
  remove: (widgetId: string) => void;
  ready?: (callback: () => void) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

interface TurnstileGateProps {
  siteKey: string;
  brandName: string;
  logoUrl: string;
  tagline?: string;
  taglineHighlight?: string;
  configured?: boolean;
  configIssue?: 'ok' | 'missing' | 'secret_equals_site_key';
  onVerified: (expiresAtMs: number) => void;
}

type GateStatus = 'loading' | 'ready' | 'verifying' | 'verified' | 'error' | 'expired';

const TURNSTILE_SCRIPT_BASE = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
const EASE_SMOOTH: [number, number, number, number] = [0.16, 1, 0.3, 1];

function formatTurnstileClientError(code?: string | number): string {
  const raw = code !== undefined && code !== null ? String(code).trim() : '';
  const host = typeof window !== 'undefined' ? window.location.hostname || 'this domain' : 'this domain';

  if (raw === '110200') {
    return `Domain "${host}" is not authorized for this Cloudflare Turnstile Site Key (Error 110200). Ensure "${host}" and "rg7-in.ai.studio" are added in Cloudflare Turnstile Hostname Management.`;
  }
  if (raw === '110100' || raw === '110110') {
    return `Cloudflare Turnstile Site Key is invalid or inactive (Error ${raw}).`;
  }
  if (raw === '110420' || raw === '110430' || raw === '110500') {
    return `Cloudflare widget configuration error (${raw}). Tap Retry to reload.`;
  }
  if (raw === '200100' || raw === '200500' || raw === '400020') {
    return `Could not load challenges.cloudflare.com frame (Error ${raw}). Allow third-party scripts/frames for challenges.cloudflare.com and retry.`;
  }
  if (/^(300|600)/.test(raw)) {
    return `Security check with challenges.cloudflare.com did not complete (Error ${raw}). Please retry.`;
  }
  if (raw) {
    return `Cloudflare security check error (Code ${raw}) from challenges.cloudflare.com. Please retry.`;
  }
  return 'Could not connect to challenges.cloudflare.com to render the security widget. Please retry.';
}

export const TurnstileGate: React.FC<TurnstileGateProps> = ({
  siteKey,
  brandName,
  logoUrl,
  tagline,
  taglineHighlight,
  configured = true,
  configIssue = 'ok',
  onVerified,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const widgetIdRef = useRef<string | null>(null);
  const verifyAbortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);

  const misconfiguredMessage =
    configIssue === 'secret_equals_site_key'
      ? 'Server security key configuration was rejected: TURNSTILE_SECRET_KEY is currently set to the Site Key. Replace TURNSTILE_SECRET_KEY in Settings -> Secrets with your Cloudflare Secret Key.'
      : 'Server security key is not configured yet.';

  const [status, setStatus] = useState<GateStatus>(configured ? 'loading' : 'error');
  const [errorMsg, setErrorMsg] = useState<string>(configured ? '' : misconfiguredMessage);
  const [renderCycle, setRenderCycle] = useState(0);
  const [showSlowReload, setShowSlowReload] = useState(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      verifyAbortRef.current?.abort();
    };
  }, []);

  const verifyTokenOnServer = useCallback(
    async (token: string) => {
      if (!mountedRef.current) return;
      verifyAbortRef.current?.abort();
      const controller = new AbortController();
      verifyAbortRef.current = controller;

      setStatus('verifying');
      setErrorMsg('');

      try {
        const resp = await fetch('/api/turnstile/verify', {
          method: 'POST',
          credentials: 'include',
          signal: controller.signal,
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'XMLHttpRequest',
          },
          body: JSON.stringify({
            token,
            clientHostname: typeof window !== 'undefined' ? window.location.hostname : '',
          }),
        });

        const data = (await resp.json().catch(() => null)) as {
          success?: boolean;
          verified?: boolean;
          expiresAtMs?: number;
          error?: string;
        } | null;

        if (!mountedRef.current || controller.signal.aborted) return;

        if (resp.ok && data?.success && data?.verified) {
          setStatus('verified');
          setErrorMsg('');
          onVerified(Number(data.expiresAtMs || Date.now() + 24 * 60 * 60 * 1000));
          return;
        }

        setStatus('error');
        setErrorMsg(
          data?.error || 'Security check could not be confirmed. Please retry.'
        );
      } catch (err) {
        if (!mountedRef.current || (err instanceof Error && err.name === 'AbortError')) return;
        setStatus('error');
        setErrorMsg('Network error while connecting to Cloudflare. Please retry.');
      }
    },
    [onVerified]
  );

  const cleanupWidget = useCallback(() => {
    if (widgetIdRef.current && window.turnstile) {
      try {
        window.turnstile.remove(widgetIdRef.current);
      } catch {
        // ignore stale widget cleanup errors
      }
      widgetIdRef.current = null;
    }
    if (containerRef.current) {
      containerRef.current.innerHTML = '';
    }
  }, []);

  useEffect(() => {
    if (!configured) {
      setStatus('error');
      setErrorMsg(misconfiguredMessage);
      return;
    }

    let cancelled = false;
    let pollTimer: number | null = null;
    let slowTimer: number | null = null;
    let frameVerifyTimer: number | null = null;
    let scriptElRef: HTMLScriptElement | null = null;

    setStatus('loading');
    setShowSlowReload(false);

    slowTimer = window.setTimeout(() => {
      if (!cancelled && mountedRef.current) {
        setShowSlowReload(true);
      }
    }, 4500);

    const mountWidgetNow = () => {
      if (cancelled || !mountedRef.current || !containerRef.current || !window.turnstile) return;
      cleanupWidget();

      const preferredSize: 'compact' | 'flexible' =
        typeof window !== 'undefined' && window.innerWidth < 360 ? 'compact' : 'flexible';

      const renderOptions = (size: 'normal' | 'compact' | 'flexible'): TurnstileRenderOptions => ({
        sitekey: siteKey,
        theme: 'dark',
        size,
        appearance: 'always',
        callback: (token: string) => {
          verifyTokenOnServer(token);
        },
        'error-callback': (code?: string | number) => {
          if (!mountedRef.current) return;
          setStatus('error');
          setErrorMsg(formatTurnstileClientError(code));
          return true;
        },
        'expired-callback': () => {
          if (!mountedRef.current) return;
          setStatus('expired');
          setErrorMsg('Security token expired. Please complete the check again.');
        },
        'timeout-callback': () => {
          if (!mountedRef.current) return;
          setStatus('expired');
          setErrorMsg('Security check timed out before completion. Please retry.');
        },
      });

      const doRender = () => {
        if (cancelled || !mountedRef.current || !containerRef.current || !window.turnstile) return;
        try {
          let id: string;
          try {
            id = window.turnstile.render(containerRef.current, renderOptions(preferredSize));
          } catch {
            cleanupWidget();
            id = window.turnstile.render(containerRef.current, renderOptions('normal'));
          }
          widgetIdRef.current = id;
          setStatus('ready');
          setShowSlowReload(false);
          if (slowTimer) {
            window.clearTimeout(slowTimer);
            slowTimer = null;
          }

          frameVerifyTimer = window.setTimeout(() => {
            if (cancelled || !mountedRef.current || !containerRef.current) return;
            const hasContent = containerRef.current.childElementCount > 0;
            if (!hasContent) {
              setStatus('error');
              setErrorMsg(
                'Turnstile frame from challenges.cloudflare.com did not render. Check browser privacy/CSP settings and tap Retry.'
              );
            }
          }, 8000);
        } catch {
          setStatus('error');
          setErrorMsg(
            'Could not initialize Cloudflare Turnstile widget. Tap Retry to reload.'
          );
        }
      };

      if (typeof window.turnstile.ready === 'function') {
        try {
          window.turnstile.ready(doRender);
        } catch {
          doRender();
        }
      } else {
        doRender();
      }
    };

    const handleScriptError = () => {
      if (pollTimer) {
        window.clearInterval(pollTimer);
        pollTimer = null;
      }
      if (!cancelled && mountedRef.current) {
        setStatus('error');
        setErrorMsg(
          'Failed to load script from challenges.cloudflare.com. Check your connection, CSP, or ad blocker and tap Retry.'
        );
      }
    };

    const handleScriptLoad = () => {
      if (cancelled || !mountedRef.current) return;
      if (window.turnstile) {
        if (pollTimer) {
          window.clearInterval(pollTimer);
          pollTimer = null;
        }
        mountWidgetNow();
      }
    };

    const injectFreshScript = (cacheBust: boolean) => {
      const staleScripts = document.querySelectorAll<HTMLScriptElement>(
        'script[src*="challenges.cloudflare.com/turnstile"]'
      );
      staleScripts.forEach((s) => s.remove());

      const script = document.createElement('script');
      script.src = cacheBust ? `${TURNSTILE_SCRIPT_BASE}&_r=${Date.now()}` : TURNSTILE_SCRIPT_BASE;
      script.async = true;
      script.defer = true;
      script.setAttribute('data-cf-turnstile', 'true');
      script.addEventListener('load', handleScriptLoad);
      script.addEventListener('error', handleScriptError);
      document.head.appendChild(script);
      scriptElRef = script;
    };

    if (window.turnstile && renderCycle === 0) {
      mountWidgetNow();
    } else {
      const existing = document.querySelector<HTMLScriptElement>(
        'script[src*="challenges.cloudflare.com/turnstile"]'
      );
      if (renderCycle > 0 || !existing) {
        injectFreshScript(renderCycle > 0);
      } else {
        scriptElRef = existing;
        existing.addEventListener('load', handleScriptLoad);
        existing.addEventListener('error', handleScriptError);
      }

      let attempts = 0;
      pollTimer = window.setInterval(() => {
        attempts += 1;
        if (window.turnstile) {
          if (pollTimer) window.clearInterval(pollTimer);
          pollTimer = null;
          mountWidgetNow();
        } else if (attempts >= 260) {
          if (pollTimer) window.clearInterval(pollTimer);
          pollTimer = null;
          if (!cancelled && mountedRef.current) {
            setStatus('error');
            setErrorMsg(
              'challenges.cloudflare.com took too long to load. Tap Retry to reconnect.'
            );
          }
        }
      }, 30);
    }

    return () => {
      cancelled = true;
      if (pollTimer) window.clearInterval(pollTimer);
      if (slowTimer) window.clearTimeout(slowTimer);
      if (frameVerifyTimer) window.clearTimeout(frameVerifyTimer);
      if (scriptElRef) {
        scriptElRef.removeEventListener('load', handleScriptLoad);
        scriptElRef.removeEventListener('error', handleScriptError);
      }
      cleanupWidget();
    };
  }, [siteKey, configured, renderCycle, cleanupWidget, verifyTokenOnServer]);

  const handleRetry = () => {
    verifyAbortRef.current?.abort();
    setErrorMsg('');
    setShowSlowReload(false);

    if (window.turnstile && widgetIdRef.current && status !== 'error') {
      try {
        setStatus('ready');
        window.turnstile.reset(widgetIdRef.current);
        return;
      } catch {
        // fall through to clean widget & script remount
      }
    }

    cleanupWidget();
    setRenderCycle((c) => c + 1);
  };

  const renderHighlightedTagline = () => {
    const text = tagline || 'Education Must Be Free For Everyone';
    const highlight = (taglineHighlight || 'Free').trim();
    if (!highlight) return <span>{text}</span>;
    const idx = text.toLowerCase().indexOf(highlight.toLowerCase());
    if (idx === -1) return <span>{text}</span>;
    return (
      <>
        {text.slice(0, idx)}
        <span className="text-[#19c37d] font-semibold">{text.slice(idx, idx + highlight.length)}</span>
        {text.slice(idx + highlight.length)}
      </>
    );
  };

  return (
    <div className="min-h-[100dvh] bg-[#050a07] text-white relative overflow-x-hidden flex flex-col items-center justify-center px-3.5 sm:px-6 py-8">
      {/* Deep emerald ambient backdrop matching the portal environment */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-x-0 top-0 h-[440px]"
        style={{
          background:
            'radial-gradient(ellipse 65% 75% at 50% 4%, rgba(25, 195, 125, 0.22) 0%, rgba(6, 95, 70, 0.08) 48%, transparent 78%)',
        }}
      />

      <motion.div
        initial={{ opacity: 0, y: 16, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.35, ease: EASE_SMOOTH }}
        className="relative z-10 w-full max-w-[440px]"
      >
        {/* Brand Header */}
        <div className="flex flex-col items-center text-center mb-6">
          <div className="w-20 h-20 sm:w-24 sm:h-24 rounded-full p-[2.5px] bg-gradient-to-b from-emerald-300/90 via-[#19c37d] to-emerald-800/80 shadow-[0_0_40px_rgba(25,195,125,0.28)] select-none">
            <div className="w-full h-full rounded-full overflow-hidden bg-[#06120c]">
              <AppThumbnail
                src={logoUrl}
                alt={brandName || 'SHADOW STUDY'}
                className="w-full h-full object-cover"
              />
            </div>
          </div>

          <h1 className="mt-4 font-display font-bold tracking-tight text-2xl sm:text-3xl text-[#19c37d]">
            {brandName || 'SHADOW STUDY'}
          </h1>
          <p className="mt-1.5 text-xs sm:text-sm text-zinc-300 tracking-wide">
            {renderHighlightedTagline()}
          </p>
        </div>

        {/* Focused Cloudflare Security Card */}
        <div className="rounded-2xl bg-[#0a0f0c] border border-white/[0.08] border-t-emerald-500/35 shadow-[0_20px_60px_rgba(0,0,0,0.65)] p-4 sm:p-6">
          <div className="flex items-start gap-3 mb-4">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/12 border border-emerald-400/35 flex items-center justify-center text-emerald-400 shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-extrabold text-emerald-300 tracking-tight">
                Please wait for 4 to 5 SECOND
              </h2>
              <p className="text-xs text-zinc-400 mt-0.5 leading-relaxed">
                Completing the Cloudflare security check below to open your study portal.
              </p>
            </div>
          </div>

          {/* Turnstile Managed Mode Container — kept visible in layout so iframe dimensions initialize reliably */}
          <div className="rounded-xl bg-[#060907] border border-white/[0.07] p-3 sm:p-3.5 min-h-[88px] flex flex-col items-center justify-center">
            {status === 'loading' && (
              <div className="flex items-center gap-2.5 text-xs text-zinc-300 py-2">
                <Loader2 className="w-4 h-4 text-emerald-400 animate-spin shrink-0" />
                <span>Please wait for 4 to 5 SECOND...</span>
              </div>
            )}

            <div
              ref={containerRef}
              className="w-full min-h-[65px] flex items-center justify-center"
            />
          </div>

          {/* Status & Feedback Regions */}
          {status === 'verifying' && (
            <div
              role="status"
              className="mt-3.5 rounded-xl bg-emerald-500/10 border border-emerald-400/30 px-3.5 py-2.5 flex items-center gap-2.5 text-xs font-medium text-emerald-200"
            >
              <Loader2 className="w-4 h-4 text-emerald-400 animate-spin shrink-0" />
              <span>Please wait for 4 to 5 SECOND...</span>
            </div>
          )}

          {status === 'verified' && (
            <div
              role="status"
              className="mt-3.5 rounded-xl bg-emerald-500/12 border border-emerald-400/35 px-3.5 py-2.5 flex items-center gap-2.5 text-xs font-semibold text-emerald-300"
            >
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>All set! Opening study portal...</span>
            </div>
          )}

          {(status === 'error' || status === 'expired') && (
            <div
              role="alert"
              className="mt-3.5 rounded-xl bg-rose-500/12 border border-rose-400/35 px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-rose-200"
            >
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <span className="leading-relaxed">
                {errorMsg || 'Security check expired or failed. Please try again.'}
              </span>
            </div>
          )}

          {(status === 'error' || status === 'expired' || (status === 'loading' && showSlowReload)) && (
            <button
              type="button"
              onClick={handleRetry}
              className="mt-4 w-full min-h-[44px] rounded-xl bg-[#19c37d] hover:bg-emerald-400 active:scale-[0.98] text-zinc-950 text-sm font-bold tracking-tight inline-flex items-center justify-center gap-2 transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
            >
              <RefreshCw className="w-4 h-4" />
              <span>Retry</span>
            </button>
          )}

          {status === 'ready' && (
            <div className="mt-3.5 flex items-center justify-between gap-3 text-[11px] text-zinc-500">
              <span>Protected by Cloudflare Turnstile</span>
              <button
                type="button"
                onClick={handleRetry}
                className="min-h-[44px] px-2 text-zinc-400 hover:text-emerald-300 font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" />
                <span>Refresh check</span>
              </button>
            </div>
          )}
        </div>

        <footer className="mt-6 text-center">
          <p className="text-xs sm:text-sm font-bold tracking-wide text-zinc-300">
            Powered by <span className="text-[#19c37d]">RG7</span>
          </p>
        </footer>
      </motion.div>
    </div>
  );
};
