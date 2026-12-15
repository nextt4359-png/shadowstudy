export function inferSafeDownloadFilename(title?: string, fallbackUrl?: string): string {
  const base = String(title || '')
    .trim()
    .replace(/[\\/:*?"<>|\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .slice(0, 120)
    .trim();

  let ext = '';
  if (fallbackUrl) {
    try {
      const cleanPath = fallbackUrl.split('?')[0].split('#')[0];
      const match = cleanPath.match(/\.([a-zA-Z0-9]{2,6})$/);
      if (match?.[1]) {
        ext = `.${match[1].toLowerCase()}`;
      }
    } catch {
      // ignore parse failure
    }
  }
  if (!ext) ext = '.pdf';

  if (!base) {
    return `study-material${ext}`;
  }
  if (/\.[a-zA-Z0-9]{2,6}$/.test(base)) {
    return base;
  }
  return `${base}${ext}`;
}

export async function downloadResourceFile(rawUrl: string, title?: string): Promise<void> {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) {
    throw new Error('Download link is not available for this file.');
  }

  const filename = inferSafeDownloadFilename(title, trimmed);
  const proxyUrl = `/api/download?url=${encodeURIComponent(trimmed)}&filename=${encodeURIComponent(filename)}`;

  const response = await fetch(proxyUrl, { credentials: 'include' });
  if (!response.ok) {
    let message = `Download failed (${response.status})`;
    try {
      const errJson = (await response.json()) as { error?: string };
      if (errJson?.error) message = errJson.error;
    } catch {
      // fallback to status error
    }
    throw new Error(message);
  }

  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = filename;
    link.rel = 'noopener noreferrer';
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  } finally {
    window.setTimeout(() => {
      URL.revokeObjectURL(objectUrl);
    }, 15000);
  }
}

function extractFirstClearKeyHex(clearKeysJson?: string): string {
  if (!clearKeysJson) return '';
  try {
    const parsed = JSON.parse(clearKeysJson) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return '';
    for (const val of Object.values(parsed)) {
      const hex = String(val || '')
        .trim()
        .toLowerCase()
        .replace(/-/g, '');
      if (/^[0-9a-f]{32}$/.test(hex)) return hex;
    }
  } catch {
    // ignore malformed clearKeysJson
  }
  return '';
}

function triggerDirectBrowserDownload(downloadUrl: string, filename: string): void {
  const link = document.createElement('a');
  link.href = downloadUrl;
  link.download = filename;
  link.rel = 'noopener noreferrer';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

const MAX_IN_MEMORY_VIDEO_BYTES = 550 * 1024 * 1024;

export async function downloadVideoFile(
  rawUrl: string,
  title?: string,
  clearKeysJson?: string,
  onProgress?: (percent: number) => void
): Promise<void> {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) {
    throw new Error('Video download link is not available yet.');
  }

  if (/(?:youtube\.com|youtu\.be|vimeo\.com|drive\.google\.com)/i.test(trimmed)) {
    throw new Error('Embedded YouTube/Drive videos cannot be downloaded directly as MP4.');
  }

  const baseTitle = String(title || 'lecture-video')
    .trim()
    .replace(/[\\/:*?"<>|\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .slice(0, 120)
    .trim();

  const cleanPath = trimmed.split('?')[0].split('#')[0].toLowerCase();
  const directExtMatch = cleanPath.match(/\.(mp4|mkv|webm|mov|m4v)$/);
  const ext = directExtMatch ? `.${directExtMatch[1]}` : '.mp4';
  const filename = /\.[a-zA-Z0-9]{2,5}$/.test(baseTitle)
    ? baseTitle.replace(/\.(m3u8|mpd)$/i, '.mp4')
    : `${baseTitle || 'lecture-video'}${ext}`;

  const keyHex = extractFirstClearKeyHex(clearKeysJson);
  const qs = new URLSearchParams({
    url: trimmed,
    filename,
  });
  if (keyHex) qs.set('key', keyHex);

  const downloadEndpoint = `/api/download-video?${qs.toString()}`;
  onProgress?.(0);

  const response = await fetch(downloadEndpoint, {
    credentials: 'include',
  });
  if (!response.ok) {
    let message = `Video download failed (${response.status})`;
    try {
      const errJson = (await response.json()) as { error?: string };
      if (errJson?.error) message = errJson.error;
    } catch {
      // ignore parse failure
    }
    throw new Error(message);
  }

  const contentLength = Number(response.headers.get('content-length') || 0);
  const estimatedBytes = Number(response.headers.get('x-estimated-bytes') || 0);
  const expectedTotal = contentLength > 0 ? contentLength : estimatedBytes;
  const mimeType = response.headers.get('content-type') || 'video/mp4';

  // For huge desktop lecture recordings (>550 MB), hand off cleanly to browser Download Manager
  if (expectedTotal > MAX_IN_MEMORY_VIDEO_BYTES) {
    try {
      await response.body?.cancel();
    } catch {
      // ignore
    }
    onProgress?.(100);
    triggerDirectBrowserDownload(downloadEndpoint, filename);
    return;
  }

  let blob: Blob;
  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    const chunks: BlobPart[] = [];
    let loaded = 0;
    let lastEmitted = 0;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          chunks.push(value);
          loaded += value.byteLength;
          if (loaded > MAX_IN_MEMORY_VIDEO_BYTES) {
            await reader.cancel().catch(() => undefined);
            chunks.length = 0;
            onProgress?.(100);
            triggerDirectBrowserDownload(downloadEndpoint, filename);
            return;
          }
          const pct =
            expectedTotal > 0
              ? Math.min(99, Math.max(1, Math.round((loaded / expectedTotal) * 100)))
              : Math.min(95, Math.max(1, Math.round(95 * (1 - Math.exp(-loaded / (18 * 1024 * 1024))))));
          if (pct !== lastEmitted) {
            lastEmitted = pct;
            onProgress?.(pct);
          }
        }
      }
      blob = new Blob(chunks, { type: mimeType });
    } catch {
      chunks.length = 0;
      onProgress?.(100);
      triggerDirectBrowserDownload(downloadEndpoint, filename);
      return;
    }
  } else {
    blob = await response.blob();
  }

  if (blob.size === 0) {
    throw new Error('Downloaded video file was empty. Please retry.');
  }

  onProgress?.(100);

  const objectUrl = URL.createObjectURL(blob);
  try {
    triggerDirectBrowserDownload(objectUrl, filename);
  } finally {
    window.setTimeout(() => {
      URL.revokeObjectURL(objectUrl);
    }, 60000);
  }
}

