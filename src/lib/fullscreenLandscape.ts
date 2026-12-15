/**
 * Helper to launch native fullscreen and request landscape orientation on mobile devices
 * when a student taps any lecture video, and cleanly restore portrait/exit on close.
 */
export interface FullscreenLandscapeResult {
  fullscreenOk: boolean;
  orientationLocked: boolean;
}

export async function enterFullscreenAndLandscape(
  containerEl: HTMLElement | null,
  videoEl?: HTMLVideoElement | null
): Promise<FullscreenLandscapeResult> {
  let fullscreenOk = Boolean(document.fullscreenElement);
  let orientationLocked = false;

  try {
    if (!document.fullscreenElement) {
      const target = containerEl || document.documentElement;
      const anyTarget = target as HTMLElement & {
        webkitRequestFullscreen?: () => Promise<void> | void;
      };
      if (typeof target.requestFullscreen === 'function') {
        await target.requestFullscreen();
        fullscreenOk = Boolean(document.fullscreenElement);
      } else if (typeof anyTarget.webkitRequestFullscreen === 'function') {
        await anyTarget.webkitRequestFullscreen();
        fullscreenOk = true;
      } else {
        const anyVid = videoEl as (HTMLVideoElement & {
          webkitEnterFullscreen?: () => void;
        }) | null;
        if (anyVid && typeof anyVid.webkitEnterFullscreen === 'function') {
          anyVid.webkitEnterFullscreen();
          fullscreenOk = true;
        }
      }
    }
  } catch {
    // Fallback gracefully if fullscreen is blocked inside restricted embeds/iOS Safari
    try {
      const anyVid = videoEl as (HTMLVideoElement & {
        webkitEnterFullscreen?: () => void;
      }) | null;
      if (anyVid && typeof anyVid.webkitEnterFullscreen === 'function') {
        anyVid.webkitEnterFullscreen();
        fullscreenOk = true;
      }
    } catch {
      // ignore
    }
  }

  try {
    const orientation = screen?.orientation as (ScreenOrientation & {
      lock?: (orientation: string) => Promise<void>;
    }) | undefined;
    if (orientation && typeof orientation.lock === 'function') {
      await orientation.lock('landscape');
      orientationLocked = true;
    }
  } catch {
    // Orientation lock is only supported in fullscreen or mobile PWAs; ignore unsupported errors
  }

  return { fullscreenOk, orientationLocked };
}

export async function exitFullscreenAndLandscape(): Promise<void> {
  try {
    const orientation = screen?.orientation as (ScreenOrientation & {
      unlock?: () => void;
    }) | undefined;
    if (orientation && typeof orientation.unlock === 'function') {
      orientation.unlock();
    }
  } catch {
    // ignore
  }

  try {
    if (document.fullscreenElement) {
      await document.exitFullscreen();
    } else {
      const docAny = document as Document & {
        webkitExitFullscreen?: () => Promise<void> | void;
      };
      if (typeof docAny.webkitExitFullscreen === 'function') {
        await docAny.webkitExitFullscreen();
      }
    }
  } catch {
    // ignore
  }
}
