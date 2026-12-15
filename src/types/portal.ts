export interface PortalApp {
  id: string;
  name: string;
  thumbnail: string; // URL, data:image/*, or 'preset:...'
  url: string;
  openPwBatches?: boolean;
}

export interface PortalNotification {
  id: string;
  title: string;
  message: string;
  date: string;
}

export interface PortalConfig {
  pageTitle?: string;
  logoUrl: string; // URL, data:image/*, or 'preset:brand-logo'
  welcomeText: string;
  brandName: string;
  tagline: string;
  taglineHighlight: string;
  showNotifications: boolean;
  whatsappUrl?: string;
  joinWhatsappChannelUrl?: string;
  nextTopperExternalEnabled?: boolean;
  nextTopperExternalUrl?: string;
  notifications: PortalNotification[];
  apps: PortalApp[];
}

export type PwContentType = 'video' | 'note' | 'dpp' | 'other';

export interface PwBatch {
  id: string;
  name: string;
  byName: string;
  previewImage: string;
  startDate: string;
  endDate: string;
  language: string;
  className: string;
  batchCode: string;
  published?: boolean;
  source: 'api' | 'manual';
  createdAtMs?: number;
  updatedAtMs?: number;
}

export interface PwSubject {
  id: string; // `${batchId}__${subjectId}`
  batchId: string;
  subjectId: string;
  name: string;
  slug: string;
  imageUrl: string;
  fileUrl?: string;
  teacherName?: string;
  orderIndex: number;
  lectureCount?: number;
  tagCount?: number;
  published?: boolean;
  source: 'api' | 'manual';
}

export interface PwChapter {
  id: string; // `${batchId}__${subjectId}__${chapterId}`
  batchId: string;
  subjectId: string;
  chapterId: string;
  name: string;
  orderIndex: number;
  published?: boolean;
  source: 'api' | 'manual';
}

export interface PwContent {
  id: string; // Deterministic `${batchId}__${subjectId}__${childId}` for API or `manual__...`
  batchId: string;
  subjectId: string;
  childId: string;
  vid: string;
  videoId?: string;
  contentType: PwContentType;
  title: string;
  url: string;
  directUrl: string;
  streamUrl: string;
  signedUrl: string;
  clearKeysJson: string;
  drmToken: string;
  signatureExpireAt: number;
  chapterId?: string;
  chapterName?: string;
  thumbnailUrl?: string;
  durationText?: string;
  lectureOrder?: number;
  lectureNumber?: number;
  description?: string;
  notesUrl?: string;
  notesTitle?: string;
  published?: boolean;
  locked?: boolean;
  source: 'play_api' | 'batch_api' | 'manual';
}

export interface PwImportReportItem {
  id: string;
  label: string;
  category: 'batch' | 'subject' | 'chapter' | 'video' | 'note' | 'dpp' | 'other';
  status: 'imported' | 'updated' | 'skipped' | 'failed';
  detail: string;
}

export interface PwImportReport {
  timestamp: string;
  batchId: string;
  subjectId: string;
  childId: string;
  importedCount: number;
  updatedCount: number;
  skippedCount: number;
  failedCount: number;
  items: PwImportReportItem[];
  notes: string[];
}

export type VerificationScopeType = 'batch' | 'subject' | 'content';
export type VerificationPortalKind = 'pw' | 'nt' | 'any';
export type VerificationContentKind = 'batch' | 'subject' | 'video' | 'note' | 'dpp' | 'other';

export interface VerificationSettings {
  globalEnabled: boolean;
  defaultBatchEnabled: boolean;
  durationMinutes: number;
}

export const DEFAULT_VERIFICATION_SETTINGS: VerificationSettings = {
  globalEnabled: false,
  defaultBatchEnabled: false,
  durationMinutes: 60,
};

export interface VerificationBatchRule {
  batchId: string;
  enabled: boolean;
  updatedAtMs?: number;
}

export interface VerificationScopeRule {
  id: string;
  scopeType: VerificationScopeType;
  portal: VerificationPortalKind;
  batchId: string;
  subjectId: string;
  contentId: string;
  contentKind: VerificationContentKind;
  targetLabel: string;
  enabled: boolean;
  updatedAtMs?: number;
}

export type VerificationAuthMode = 'password_only' | 'name_and_password';

export interface VerificationCredential {
  id: string;
  authMode?: VerificationAuthMode;
  verifierLookupId?: string;
  studentName: string;
  nameLower: string;
  passwordHash: string;
  batchId: string; // 'ALL', batchId, subject__..., or content__...
  batchName: string;
  enabled: boolean;
  createdAtMs?: number;
  updatedAtMs?: number;
}

export interface VerificationSavedStudent {
  id: string;
  studentName: string;
  nameLower: string;
  notes: string;
  lastScopeLabel: string;
  linkedCredId: string;
  createdAtMs?: number;
  updatedAtMs?: number;
}

export interface VerificationLogRecord {
  id: string;
  credId: string;
  enteredName?: string;
  batchId: string;
  scopeType?: VerificationScopeType;
  subjectId?: string;
  contentId?: string;
  targetLabel?: string;
  status?: 'verified' | 'failed' | 'saved';
  savedByAdmin?: boolean;
  expiresAtMs: number;
  createdAtMs?: number;
}

export interface StudentVerificationGrant {
  credId: string;
  studentName: string;
  batchId: string;
  lookupId?: string;
  verifiedAtMs: number;
  expiresAtMs: number;
}

const RESERVED_WEIRD_NAME_TOKENS = new Set([
  'test',
  'testing',
  'tester',
  'fake',
  'none',
  'null',
  'undefined',
  'nan',
  'anonymous',
  'anon',
  'unknown',
  'user',
  'guest',
  'admin',
  'owner',
  'moderator',
  'asdf',
  'asdfg',
  'asdfgh',
  'qwer',
  'qwert',
  'qwerty',
  'zxcv',
  'zxcvb',
  'zxcvbn',
  'hjkl',
  'fghj',
  'sdfg',
  'dfgh',
  'xcvb',
  'cvbn',
  'wert',
  'erty',
  'rtyu',
  'tyui',
  'yuio',
  'uiop',
  'abcd',
  'abcde',
  'xyz',
  'cr7',
  'bot',
  'spam',
  'hello',
  'hii',
  'hey',
  'bro',
  'ok',
]);

export function isBlockedCr7Password(rawPassword: string): boolean {
  return String(rawPassword || '').trim().toUpperCase() === 'CR7';
}

export function validateStudentEntryName(rawName: string): {
  valid: boolean;
  cleaned: string;
  error?: string;
} {
  const cleaned = String(rawName || '')
    .trim()
    .replace(/\s+/g, ' ');
  if (!cleaned) {
    return { valid: false, cleaned, error: 'Please enter your real name.' };
  }
  if (cleaned.length < 2 || cleaned.length > 40) {
    return {
      valid: false,
      cleaned,
      error: 'Name must be between 2 and 40 characters.',
    };
  }
  if (cleaned.toUpperCase() === 'CR7') {
    return { valid: false, cleaned, error: 'Please enter your real name.' };
  }

  const words = cleaned.split(' ').filter(Boolean);
  if (words.length > 3) {
    return {
      valid: false,
      cleaned,
      error: 'Only up to 3 words allowed in your name (e.g. Aman Kumar Singh).',
    };
  }

  // Allow Latin and Devanagari letters (and optional trailing dot for middle initials like "K.")
  const wordRegex = /^[A-Za-z\u0900-\u097F]+(?:\.[A-Za-z\u0900-\u097F]*)?$/;
  let hasLongEnoughWord = false;

  for (const w of words) {
    const bare = w.replace(/\./g, '');
    if (!wordRegex.test(w) || bare.length === 0 || bare.length > 20) {
      return {
        valid: false,
        cleaned,
        error: 'Use only real letters in your name (no numbers, symbols, or weird text).',
      };
    }
    if (/(.)\1\1\1/i.test(bare)) {
      return {
        valid: false,
        cleaned,
        error: 'Please enter a valid real name without repeated characters.',
      };
    }
    const lowerBare = bare.toLowerCase();
    if (RESERVED_WEIRD_NAME_TOKENS.has(lowerBare)) {
      return {
        valid: false,
        cleaned,
        error: 'Please enter your real name, not placeholder or random text.',
      };
    }
    // Reject obvious random Latin keyboard mash (6+ consecutive consonants with no vowels)
    if (/^[A-Za-z]+$/.test(bare) && /[bcdfghjklmnpqrstvwxz]{6,}/i.test(bare)) {
      return {
        valid: false,
        cleaned,
        error: 'Please enter a valid real name.',
      };
    }
    if (bare.length >= 2) hasLongEnoughWord = true;
  }

  if (!hasLongEnoughWord) {
    return {
      valid: false,
      cleaned,
      error: 'Please enter a valid full name.',
    };
  }

  if (RESERVED_WEIRD_NAME_TOKENS.has(cleaned.toLowerCase())) {
    return {
      valid: false,
      cleaned,
      error: 'Please enter your real name.',
    };
  }

  return { valid: true, cleaned };
}

export function sanitizeScopePart(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_\-]/g, '_')
    .slice(0, 48);
}

export function buildScopeDocId(
  scopeType: VerificationScopeType,
  batchId: string,
  subOrContentId = ''
): string {
  const b = sanitizeScopePart(batchId) || 'batch';
  if (scopeType === 'batch') {
    return `batch__${b}`.slice(0, 128);
  }
  const s = sanitizeScopePart(subOrContentId) || 'item';
  const prefix = scopeType === 'subject' ? 'subject' : 'content';
  return `${prefix}__${b}__${s}`.slice(0, 128);
}

export function isBatchVerificationRequired(
  batchId: string,
  settings: VerificationSettings,
  batchRules: VerificationBatchRule[],
  scopeRules: VerificationScopeRule[] = []
): boolean {
  if (!settings.globalEnabled) return false;
  const scopeBatchDocId = buildScopeDocId('batch', batchId);
  const scopeOverride = scopeRules.find(
    (r) => r.id === scopeBatchDocId || (r.scopeType === 'batch' && r.batchId === batchId)
  );
  if (scopeOverride) return scopeOverride.enabled;
  const override = batchRules.find((r) => r.batchId === batchId);
  if (override) return override.enabled;
  return settings.defaultBatchEnabled;
}

export function resolveScopeProtection(params: {
  batchId: string;
  subjectId?: string;
  contentId?: string;
  settings: VerificationSettings;
  batchRules: VerificationBatchRule[];
  scopeRules: VerificationScopeRule[];
}): {
  required: boolean;
  matchedLevel: VerificationScopeType | 'default' | 'off';
  matchingScopeKeys: string[];
} {
  const { batchId, subjectId, contentId, settings, batchRules, scopeRules } = params;
  const matchingScopeKeys: string[] = ['ALL', batchId];
  const subKey = subjectId ? buildScopeDocId('subject', batchId, subjectId) : '';
  const cntKey = contentId ? buildScopeDocId('content', batchId, contentId) : '';
  if (subKey) matchingScopeKeys.unshift(subKey);
  if (cntKey) matchingScopeKeys.unshift(cntKey);

  if (!settings.globalEnabled) {
    return { required: false, matchedLevel: 'off', matchingScopeKeys };
  }

  // 1. Most specific: individual Video / Note / DPP rule
  if (contentId) {
    const contentRule = scopeRules.find(
      (r) =>
        r.scopeType === 'content' &&
        (r.id === cntKey || (r.batchId === batchId && r.contentId === contentId))
    );
    if (contentRule) {
      return {
        required: contentRule.enabled,
        matchedLevel: 'content',
        matchingScopeKeys,
      };
    }
  }

  // 2. Subject / Folder rule
  if (subjectId) {
    const subjectRule = scopeRules.find(
      (r) =>
        r.scopeType === 'subject' &&
        (r.id === subKey || (r.batchId === batchId && r.subjectId === subjectId))
    );
    if (subjectRule) {
      return {
        required: subjectRule.enabled,
        matchedLevel: 'subject',
        matchingScopeKeys,
      };
    }
  }

  // 3. Batch-level rule (verification_scopes first, then verification_batches)
  const batchScopeDocId = buildScopeDocId('batch', batchId);
  const batchScopeRule = scopeRules.find(
    (r) => r.id === batchScopeDocId || (r.scopeType === 'batch' && r.batchId === batchId)
  );
  if (batchScopeRule) {
    return {
      required: batchScopeRule.enabled,
      matchedLevel: 'batch',
      matchingScopeKeys,
    };
  }

  const legacyBatchRule = batchRules.find((r) => r.batchId === batchId);
  if (legacyBatchRule) {
    return {
      required: legacyBatchRule.enabled,
      matchedLevel: 'batch',
      matchingScopeKeys,
    };
  }

  return {
    required: settings.defaultBatchEnabled,
    matchedLevel: 'default',
    matchingScopeKeys,
  };
}

export function formatDurationLabel(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  if (minutes >= 1440 && minutes % 1440 === 0) {
    const days = Math.floor(minutes / 1440);
    return `${days} day${days > 1 ? 's' : ''}`;
  }
  if (minutes >= 1440) {
    const days = Math.floor(minutes / 1440);
    const remMins = minutes % 1440;
    const hrs = Math.floor(remMins / 60);
    return hrs > 0 ? `${days}d ${hrs}h` : `${days}d ${remMins}m`;
  }
  const hrs = Math.floor(minutes / 60);
  const rem = minutes % 60;
  if (rem === 0) return `${hrs} hr${hrs > 1 ? 's' : ''}`;
  return `${hrs}h ${rem}m`;
}

export function isPwAppCard(app: PortalApp): boolean {
  if (app.openPwBatches) return true;
  const n = app.name.trim().toLowerCase();
  const id = app.id.trim().toLowerCase();
  return (
    n === 'pw' ||
    /\bpw\b/.test(n) ||
    n.includes('physics wallah') ||
    id === 'pw' ||
    id.startsWith('pw-') ||
    app.url.trim().toLowerCase() === 'internal:pw-batches'
  );
}

export function isNextTopperAppCard(app: PortalApp): boolean {
  const n = app.name.trim().toLowerCase();
  const id = app.id.trim().toLowerCase();
  return (
    id === 'next-topper' ||
    id === 'nexttopper' ||
    id.startsWith('next-topper') ||
    /next\s*topper/.test(n) ||
    app.url.trim().toLowerCase() === 'internal:next-topper'
  );
}

export function isSayAnyProblemAppCard(app: PortalApp): boolean {
  const n = app.name.trim().toLowerCase();
  const id = app.id.trim().toLowerCase();
  const u = app.url.trim().toLowerCase();
  return (
    id === 'say-any-problem' ||
    id.startsWith('say-any-problem') ||
    id === 'shadow-chat' ||
    u === 'internal:say-any-problem' ||
    u === 'internal:shadow-chat' ||
    n.includes('say any problem') ||
    n.startsWith('say any probl')
  );
}

export function isMissionJeetAppCard(app: PortalApp): boolean {
  const n = app.name.trim().toLowerCase();
  const id = app.id.trim().toLowerCase();
  const u = app.url.trim().toLowerCase();
  return (
    id === 'mission-jeet' ||
    id === 'missionjeet' ||
    id.startsWith('mission-jeet') ||
    id === 'study-ace' ||
    u === 'internal:mission-jeet' ||
    /mission\s*jeet/.test(n) ||
    /study\s*ace/.test(n)
  );
}

export function isSfAppCard(app: PortalApp): boolean {
  const n = app.name.trim().toLowerCase();
  const id = app.id.trim().toLowerCase();
  const u = app.url.trim().toLowerCase();
  return (
    id === 'science-and-fun' ||
    id === 'sf' ||
    id === 's-f' ||
    id === 's-add-f' ||
    id.startsWith('sf-') ||
    id.startsWith('s-add-f') ||
    u === 'internal:sf' ||
    u === 'internal:s-add-f' ||
    /s[\s\-_]*add[\s\-_]*f/.test(n) ||
    /^s\s*(?:&|\/|\+|-)\s*f$/.test(n) ||
    n === 'sf' ||
    (n.includes('science') && n.includes('fun'))
  );
}

export const DEFAULT_PORTAL_CONFIG: PortalConfig = {
  pageTitle: 'SHADOW STUDY',
  logoUrl: 'preset:brand-logo',
  welcomeText: 'Welcome to',
  brandName: 'SHADOW STUDY',
  tagline: 'Education Must Be Free For Everyone',
  taglineHighlight: 'Free',
  showNotifications: true,
  whatsappUrl: '',
  joinWhatsappChannelUrl: '',
  nextTopperExternalEnabled: false,
  nextTopperExternalUrl: '',
  notifications: [
    {
      id: 'welcome-note',
      title: 'Welcome',
      message: 'Tap any study app card below to open its portal directly.',
      date: 'Pinned',
    },
  ],
  apps: [
    {
      id: 'next-topper',
      name: 'Next Topper',
      thumbnail: 'preset:next-topper',
      url: '',
    },
    {
      id: 'vidyagram',
      name: 'Vidyagram',
      thumbnail: 'preset:vidyagram',
      url: '',
    },
    {
      id: 'mission-jeet',
      name: 'Mission Jeet',
      thumbnail: 'preset:mission-jeet',
      url: '',
    },
    {
      id: 'science-and-fun',
      name: 'S & F',
      thumbnail: 'preset:sf',
      url: '',
    },
  ],
};

export function normalizeExternalUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  if (/^(javascript|data|vbscript):/i.test(trimmed)) {
    return '';
  }
  if (trimmed.startsWith('/') && !trimmed.startsWith('//') && !trimmed.includes('..')) {
    return trimmed;
  }
  if (/^(https?:\/\/|mailto:|tel:)/i.test(trimmed)) {
    return trimmed;
  }
  return `https://${trimmed}`;
}

export function normalizeMediaUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  if (/^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[a-zA-Z0-9+/=]+$/i.test(trimmed)) {
    return trimmed;
  }
  return normalizeExternalUrl(trimmed);
}

/**
 * Resolves external web video URLs (YouTube, Vimeo, Google Drive) into safe in-app iframe embed URLs
 * so lectures play inside the website without redirecting students externally.
 * Returns null for direct media files/streams (.mp4, .m3u8, .mpd, /uploads/...).
 */
export function resolveEmbeddedVideoUrl(rawUrl: string): string | null {
  const safe = normalizeExternalUrl(rawUrl);
  if (!safe || safe.startsWith('/')) return null;
  try {
    const parsed = new URL(safe);
    const host = parsed.hostname.toLowerCase();

    // YouTube watch / live / shorts / youtu.be / embed
    if (
      host === 'youtu.be' ||
      host.endsWith('.youtu.be') ||
      host === 'youtube.com' ||
      host.endsWith('.youtube.com') ||
      host === 'youtube-nocookie.com' ||
      host.endsWith('.youtube-nocookie.com')
    ) {
      let videoId = '';
      if (host === 'youtu.be' || host.endsWith('.youtu.be')) {
        videoId = parsed.pathname.split('/').filter(Boolean)[0] || '';
      } else if (parsed.pathname.startsWith('/embed/')) {
        videoId = parsed.pathname.split('/')[2] || '';
      } else if (parsed.pathname.startsWith('/shorts/') || parsed.pathname.startsWith('/live/')) {
        videoId = parsed.pathname.split('/')[2] || '';
      } else {
        videoId = parsed.searchParams.get('v') || '';
      }
      if (videoId && /^[a-zA-Z0-9_-]{6,20}$/.test(videoId)) {
        return `https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&rel=0&modestbranding=1`;
      }
    }

    // Vimeo
    if (host === 'vimeo.com' || host === 'www.vimeo.com' || host === 'player.vimeo.com') {
      const m = parsed.pathname.match(/\/(\d{5,15})/);
      if (m?.[1]) {
        return `https://player.vimeo.com/video/${m[1]}?autoplay=1`;
      }
    }

    // Google Drive preview
    if (host === 'drive.google.com') {
      const fileMatch = parsed.pathname.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
      if (fileMatch?.[1]) {
        return `https://drive.google.com/file/d/${fileMatch[1]}/preview`;
      }
      const idParam = parsed.searchParams.get('id');
      if (idParam && /^[a-zA-Z0-9_-]+$/.test(idParam)) {
        return `https://drive.google.com/file/d/${idParam}/preview`;
      }
    }
  } catch {
    return null;
  }
  return null;
}

export type PwClass910Tag = '9' | '10' | '9,10';

export function classifyPwClass9Or10(batch: {
  name?: string;
  byName?: string;
  className?: string;
  slug?: string;
  language?: string;
  board?: string;
}): PwClass910Tag | null {
  const nm = String(batch.name || '').trim();
  const by = String(batch.byName || '').trim();
  const clsRaw = String(batch.className || '').trim().toLowerCase();
  const slug = String(batch.slug || '').trim().toLowerCase();
  const lang = String(batch.language || '').trim().toLowerCase();
  const board = String(batch.board || '').trim().toLowerCase();
  const text = `${nm} ${by} ${board}`.toLowerCase();

  if (!nm && !clsRaw) return null;

  // 1. Strict CBSE only: exclude ICSE, ISC, IGCSE, IB, NIOS, and all State Boards
  if (
    /\b(icse|isc|igcse|ib\s*board|cambridge|nios|state\s*board|maharashtra|mht|mh\b|marathi|gujarat|gujarati|gujrati|gseb|ap\b|tg\b|andhra|telangana|telugu|bangla|bengali|wbbse|madhyamik|kerala|keralam|malayalam|karnataka|kannada|sslc|2nd\s*puc|puc\b|tamil|tn\b|tnpsc|assam|assamese|hslc|seba|odisha|odia|punjab|pseb|punjabi|punj\b|mp\b|mp\s*board|m\.p\.|up\b|up\s*board|u\.p\.|bihar|bseb|matric|rbse|rajasthan|jkbose|jac\b|jharkhand|haryana|hbse|cg\b|chhattisgarh|uttarakhand|uk\s*board|hp\s*board|himachal)\b/i.test(
      text
    ) ||
    /मेट्रिक/i.test(text)
  ) {
    return null;
  }

  // Exclude regional non-CBSE batch languages
  if (
    lang &&
    !/^(hinglish|english|hindi|bilingual|hindi\+english|english\+hindi)$/.test(lang)
  ) {
    return null;
  }

  // Exclude scholarship / offline / books pass / promo trial / non-CBSE competitive exams
  if (/nsat|pw-sat|pw sat|pw-isat|power sat|pwssp/i.test(text)) return null;
  if (
    /\b(ssc|upsc|bpsc|gate|clat|cuet|ca\s|cs\s|cma|banking|railway|defence|nda|cds|afcat|airforce|tgt|pgt|ctet|tet|ugc|net\s|iit[\s\-]?jam|jnvst|jnv|navodaya|sainik|nsejs)\b/i.test(
      text
    )
  ) {
    return null;
  }
  if (
    /\b(vidyapeeth|pathshala|tuition\s*cent(?:er|re)|scoremax|digital\s*books?\s*pass|books?\s*pass|ai\s*e-book|e-book|scholarship\s*test|admission\s*test|mega\s*mock\s*test|offline|test\s*series|mentorship|doubt\s*solving|saarthi|adani|ai\s*video|tablet|power\s*group|webinar|3\s*days\s*trial|1\s*week\s*demo|wrong\s*batch|spoken\s*english|study\s*championship)\b/i.test(
      text
    )
  ) {
    return null;
  }
  // Exclude offline center codes like "Tuition T45-...", "SIP S79-...", "12-NF301CA", "UF-Lecture(RJ)"
  if (
    /\b(tuition\s+t\d+|sip\s+s\d+|uf-lecture|uf-doubt)\b/i.test(text) ||
    /^\s*\d{1,2}-[nu]f\d+/i.test(nm)
  ) {
    return null;
  }

  if (
    /\b(11th|12th|class[\s\-_:]*11|class[\s\-_:]*12|11\s*&\s*12|12\s*pass|dropper|repeater|lakshya|arjuna|prayas|yakeen)\b/i.test(
      text
    )
  ) {
    return null;
  }
  if (
    /\b(6th|7th|8th|class[\s\-_:]*6|class[\s\-_:]*7|class[\s\-_:]*8|6\s*to\s*8|umang|junoon|parakram)\b/i.test(
      text
    ) &&
    !/\b(9th|10th|class[\s\-_:]*9|class[\s\-_:]*10|neev|udaan)\b/i.test(text)
  ) {
    return null;
  }

  const is9And10Combo = /\b(?:class[\s\-_:]*)?9(?:th)?\s*(?:&|and|to|,)\s*10(?:th)?\b/i.test(text);

  const is10 =
    is9And10Combo ||
    clsRaw === '10' ||
    clsRaw === '10th' ||
    clsRaw === 'class 10' ||
    clsRaw === 'class 10th' ||
    clsRaw === 'class 9th & 10th' ||
    clsRaw === '9 & 10' ||
    /\b(class[\s\-_:]*10(?:th)?|10th[\s\-_:]*class|10th\b|std[\s\-_:]*10(?:th)?|grade[\s\-_:]*10|udaan|board\s*booster\s*10)\b/i.test(
      text
    ) ||
    /(?:^|-)class-?10(?:th)?(?:-|$)/i.test(slug);

  const is9 =
    is9And10Combo ||
    clsRaw === '9' ||
    clsRaw === '9th' ||
    clsRaw === 'class 9' ||
    clsRaw === 'class 9th' ||
    clsRaw === 'class 9th & 10th' ||
    clsRaw === '9 & 10' ||
    /\b(class[\s\-_:]*9(?:th)?|9th[\s\-_:]*class|9th\b|std[\s\-_:]*9(?:th)?|grade[\s\-_:]*9|neev)\b/i.test(
      text
    ) ||
    /(?:^|-)class-?9(?:th)?(?:-|$)/i.test(slug);

  if (
    is10 &&
    /\b(jee|neet)\b/i.test(text) &&
    !/\b(foundation|10th|class[\s\-_:]*10|udaan)\b/i.test(nm)
  ) {
    return null;
  }
  if (
    is9 &&
    /\b(jee|neet)\b/i.test(text) &&
    !/\b(9th|class[\s\-_:]*9|neev)\b/i.test(nm)
  ) {
    return null;
  }

  if (is9 && is10) return '9,10';
  if (is10) return '10';
  if (is9) return '9';
  return null;
}

export const PW_PROJECT_45_CLASS10_ID = '6b0164724ccb8d05f6644d1d';

export function isClass10Project45Batch(batch?: {
  id?: string | null;
  name?: string | null;
} | null): boolean {
  if (!batch) return false;
  const cleanId = String(batch.id || '').trim();
  if (cleanId === PW_PROJECT_45_CLASS10_ID) return true;
  const cleanName = String(batch.name || '').trim();
  if (!cleanName) return false;
  return (
    /project\s*45/i.test(cleanName) &&
    /\b(10|10th|x)\b/i.test(cleanName) &&
    !/books?\s*pass/i.test(cleanName)
  );
}

export interface NtLiveVideo {
  id: string; // Deterministic `nt_${courseId}__${entityId}`
  courseId: string;
  entityId: string;
  title: string;
  thumbnail: string;
  durationSec: number;
  subjectName: string;
  createdAtMs: number;
  enabled: boolean;
  updatedAtMs?: number;
}

export interface NtEntry {
  id: string;
  studentName: string;
  nameLower: string;
  portalTarget: 'internal' | 'external';
  appName?: string;
  eventType?: 'app_entry' | 'batch_click';
  batchId?: string;
  batchTitle?: string;
  createdAtMs: number;
}

export interface ShadowChatMessage {
  id: string;
  senderName: string;
  senderRole: 'user' | 'owner';
  text: string;
  imageUrl?: string;
  createdAtMs: number;
}

export interface VideoComment {
  id: string;
  videoKey: string;
  videoTitle?: string;
  authorName: string;
  authorRole: 'student' | 'owner';
  text: string;
  createdAtMs: number;
}

export function buildVideoCommentKey(
  portal: 'nt' | 'pw' | 'sf',
  batchId: string,
  videoIdOrTitle: string
): string {
  const cleanBatch = String(batchId || 'batch').replace(/[^a-zA-Z0-9_\-]/g, '-');
  const cleanVideo = String(videoIdOrTitle || 'video').replace(/[^a-zA-Z0-9_\-]/g, '-');
  const raw = `${portal}_${cleanBatch}_${cleanVideo}`.replace(/-+/g, '-');
  return raw.slice(0, 128) || `${portal}_video`;
}

export function isAbhay10th2027Batch(title: string): boolean {
  const t = String(title || '').toLowerCase();
  if (!t) return false;
  return /abhay/.test(t) && /2027/.test(t) && /\b10(?:th)?\b/.test(t);
}

export function formatClockDuration(secVal: unknown): string {
  const sec = Math.floor(Number(secVal || 0));
  if (!Number.isFinite(sec) || sec <= 0) return '00:00';
  const hrs = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const rem = sec % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export function formatShortMonthDay(tsVal: unknown): string {
  const num = Number(tsVal || 0);
  if (!Number.isFinite(num) || num <= 0) return '';
  const ms = num < 1e12 ? num * 1000 : num;
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}


