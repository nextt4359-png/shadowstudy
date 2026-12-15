import dotenv from 'dotenv';
dotenv.config({ override: true });
import crypto from 'crypto';
import { spawn } from 'child_process';
import dns from 'dns/promises';
import express from 'express';
import fs from 'fs';
import net from 'net';
import path from 'path';
import { Readable } from 'stream';
import {
  buildScopeDocId,
  classifyPwClass9Or10,
  DEFAULT_PORTAL_CONFIG,
  isBlockedCr7Password,
  isClass10Project45Batch,
  validateStudentEntryName,
  type PortalConfig,
  type PwClass910Tag,
} from './src/types/portal.ts';

const PORT = Number(process.env.PORT) || 3000;
const ADMIN_PIN = process.env.ADMIN_PIN || '976050';
const VERIFY_SIGNING_KEY =
  process.env.SESSION_SECRET ||
  process.env.VERIFICATION_SECRET ||
  crypto.randomBytes(32).toString('hex');
const VERIFY_COOKIE_NAME = 'ss_verify_token';
const TURNSTILE_COOKIE_NAME = 'ss_turnstile_verified';
const TURNSTILE_SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_TURNSTILE_SITE_KEY = '0x4AAAAAAGhWB4vkENEcPhVl';
const CLOUDFLARE_SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

function isTurnstileGateEnabled(): boolean {
  return String(process.env.TURNSTILE_ENABLED || 'false').trim().toLowerCase() === 'true';
}

function getTurnstileSiteKey(): string {
  return (
    String(process.env.TURNSTILE_SITE_KEY || process.env.VITE_TURNSTILE_SITE_KEY || '').trim() ||
    DEFAULT_TURNSTILE_SITE_KEY
  );
}

function getTurnstileConfigDiagnosis(): {
  secretKey: string;
  configured: boolean;
  issue: 'ok' | 'missing' | 'secret_equals_site_key';
} {
  const siteKey = getTurnstileSiteKey();
  const candidates = [
    process.env.TURNSTILE_SECRET_KEY,
    process.env.CLOUDFLARE_TURNSTILE_SECRET_KEY,
    process.env.CF_TURNSTILE_SECRET_KEY,
    process.env.TURNSTILE_SECRET,
  ]
    .map((v) => String(v || '').trim())
    .filter(Boolean);

  const valid = candidates.find((c) => c !== siteKey && c.length >= 20);
  if (valid) {
    return { secretKey: valid, configured: true, issue: 'ok' };
  }
  if (candidates.some((c) => c === siteKey)) {
    return { secretKey: '', configured: false, issue: 'secret_equals_site_key' };
  }
  return { secretKey: '', configured: false, issue: 'missing' };
}

function getTurnstileSecretKey(): string {
  return getTurnstileConfigDiagnosis().secretKey;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const CONFIG_FILE = path.join(DATA_DIR, 'portal-config.json');
const PW_TOKEN_FILE = path.join(DATA_DIR, 'pw-token.json');
const PW_API_CONFIG_FILE = path.join(DATA_DIR, 'pw-api-config.json');
const DEFAULT_PW_V2_API_BASE = 'https://s4-cdn.samfygros.com/radha/v2';

function readSavedPwV2BaseUrl(): string {
  try {
    if (fs.existsSync(PW_API_CONFIG_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(PW_API_CONFIG_FILE, 'utf-8')) as { baseUrl?: string };
      const raw = String(parsed?.baseUrl || '').trim().replace(/\/+$/, '');
      if (raw && /^https?:\/\//i.test(raw)) {
        return raw;
      }
    }
  } catch {
    // ignore corrupt config
  }
  const envBase = String(process.env.PW_V2_API_BASE || '').trim().replace(/\/+$/, '');
  return envBase && /^https?:\/\//i.test(envBase) ? envBase : DEFAULT_PW_V2_API_BASE;
}

function writeSavedPwV2BaseUrl(baseUrl: string): string {
  ensureDataDir();
  const clean = baseUrl.trim().replace(/\/+$/, '').slice(0, 512);
  if (!clean) {
    if (fs.existsSync(PW_API_CONFIG_FILE)) fs.unlinkSync(PW_API_CONFIG_FILE);
    return DEFAULT_PW_V2_API_BASE;
  }
  fs.writeFileSync(PW_API_CONFIG_FILE, JSON.stringify({ baseUrl: clean, updatedAt: Date.now() }), 'utf-8');
  return clean;
}

function readSavedPwToken(): string {
  try {
    if (fs.existsSync(PW_TOKEN_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(PW_TOKEN_FILE, 'utf-8')) as { token?: string };
      if (parsed?.token && typeof parsed.token === 'string') {
        return parsed.token.trim();
      }
    }
  } catch {
    // ignore corrupt token file
  }
  return String(process.env.PW_AUTH_TOKEN || '').trim();
}

function writeSavedPwToken(token: string): void {
  ensureDataDir();
  const clean = token.trim().slice(0, 4096);
  if (!clean) {
    if (fs.existsSync(PW_TOKEN_FILE)) fs.unlinkSync(PW_TOKEN_FILE);
    return;
  }
  fs.writeFileSync(PW_TOKEN_FILE, JSON.stringify({ token: clean, updatedAt: Date.now() }), 'utf-8');
}

function resolvePwAuthHeaders(explicitToken?: string): Record<string, string> | undefined {
  const tok = (explicitToken || '').trim() || readSavedPwToken();
  const cookie = String(process.env.PW_PEEDABLU_COOKIE || '').trim();
  const headers: Record<string, string> = {};
  if (tok) {
    headers.Authorization = tok.startsWith('Bearer ') ? tok : `Bearer ${tok}`;
  }
  if (cookie) {
    headers.Cookie = cookie;
  }
  return Object.keys(headers).length > 0 ? headers : undefined;
}

interface FirebaseAppletConfig {
  projectId: string;
  firestoreDatabaseId: string;
}

const firebaseConfig: FirebaseAppletConfig = (() => {
  try {
    const raw = fs.readFileSync(path.resolve(process.cwd(), 'firebase-applet-config.json'), 'utf-8');
    const parsed = JSON.parse(raw) as Partial<FirebaseAppletConfig>;
    return {
      projectId: String(parsed.projectId || ''),
      firestoreDatabaseId: String(parsed.firestoreDatabaseId || '(default)'),
    };
  } catch {
    return { projectId: '', firestoreDatabaseId: '(default)' };
  }
})();

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function sanitizeLegacyStrings(config: PortalConfig): PortalConfig {
  const rawBrand = config.brandName.trim();
  const cleanBrand =
    rawBrand.toLowerCase() === 'study bee' || /study\s*ace/i.test(rawBrand)
      ? 'SHADOW STUDY'
      : config.brandName;
  const cleanPageTitle =
    config.pageTitle &&
    (config.pageTitle.trim().toLowerCase().includes('study bee') ||
      /study\s*ace/i.test(config.pageTitle))
      ? cleanBrand
      : config.pageTitle;
  const cleanLogo =
    config.logoUrl === 'preset:study-bee' ? 'preset:brand-logo' : config.logoUrl;
  const cleanNotifications = config.notifications.map((n) =>
    /study\s*(bee|ace)/i.test(n.title) || /study\s*(bee|ace)/i.test(n.message)
      ? {
          ...n,
          title: n.title
            .replace(/welcome to\s+study\s*(bee|ace)/gi, 'Welcome')
            .replace(/study\s*(bee|ace)/gi, cleanBrand || 'SHADOW STUDY'),
          message: n.message.replace(/study\s*(bee|ace)/gi, cleanBrand || 'SHADOW STUDY'),
        }
      : n
  );

  return {
    ...config,
    brandName: cleanBrand,
    pageTitle: cleanPageTitle,
    logoUrl: cleanLogo,
    notifications: cleanNotifications,
  };
}

function readConfig(): PortalConfig {
  ensureDataDir();
  if (!fs.existsSync(CONFIG_FILE)) {
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(DEFAULT_PORTAL_CONFIG, null, 2), 'utf-8');
    return DEFAULT_PORTAL_CONFIG;
  }
  try {
    const raw = fs.readFileSync(CONFIG_FILE, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<PortalConfig>;
    const merged: PortalConfig = {
      ...DEFAULT_PORTAL_CONFIG,
      ...parsed,
      apps: Array.isArray(parsed.apps) ? parsed.apps : DEFAULT_PORTAL_CONFIG.apps,
      notifications: Array.isArray(parsed.notifications)
        ? parsed.notifications
        : DEFAULT_PORTAL_CONFIG.notifications,
    };
    const cleaned = sanitizeLegacyStrings(merged);
    if (JSON.stringify(cleaned) !== JSON.stringify(merged)) {
      fs.writeFileSync(CONFIG_FILE, JSON.stringify(cleaned, null, 2), 'utf-8');
    }
    return cleaned;
  } catch {
    return DEFAULT_PORTAL_CONFIG;
  }
}

function writeConfig(nextConfig: PortalConfig): PortalConfig {
  ensureDataDir();
  const sanitized: PortalConfig = {
    pageTitle: typeof nextConfig.pageTitle === 'string' ? nextConfig.pageTitle : '',
    logoUrl: typeof nextConfig.logoUrl === 'string' && nextConfig.logoUrl.trim() ? nextConfig.logoUrl.trim() : 'preset:brand-logo',
    welcomeText: typeof nextConfig.welcomeText === 'string' ? nextConfig.welcomeText : DEFAULT_PORTAL_CONFIG.welcomeText,
    brandName: typeof nextConfig.brandName === 'string' ? nextConfig.brandName : DEFAULT_PORTAL_CONFIG.brandName,
    tagline: typeof nextConfig.tagline === 'string' ? nextConfig.tagline : DEFAULT_PORTAL_CONFIG.tagline,
    taglineHighlight: typeof nextConfig.taglineHighlight === 'string' ? nextConfig.taglineHighlight : DEFAULT_PORTAL_CONFIG.taglineHighlight,
    showNotifications: typeof nextConfig.showNotifications === 'boolean' ? nextConfig.showNotifications : true,
    whatsappUrl: typeof nextConfig.whatsappUrl === 'string' ? nextConfig.whatsappUrl : '',
    joinWhatsappChannelUrl:
      typeof nextConfig.joinWhatsappChannelUrl === 'string' ? nextConfig.joinWhatsappChannelUrl : '',
    nextTopperExternalEnabled:
      typeof nextConfig.nextTopperExternalEnabled === 'boolean'
        ? nextConfig.nextTopperExternalEnabled
        : false,
    nextTopperExternalUrl:
      typeof nextConfig.nextTopperExternalUrl === 'string' ? nextConfig.nextTopperExternalUrl : '',
    notifications: Array.isArray(nextConfig.notifications) ? nextConfig.notifications : [],
    apps: Array.isArray(nextConfig.apps)
      ? nextConfig.apps.map((app) => ({
          id: String(app.id || `app-${Date.now()}`),
          name: String(app.name || 'Untitled App'),
          thumbnail: String(app.thumbnail || ''),
          url: String(app.url || ''),
          ...(typeof app.openPwBatches === 'boolean' ? { openPwBatches: app.openPwBatches } : {}),
        }))
      : [],
  };
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(sanitized, null, 2), 'utf-8');
  return sanitized;
}

const PW_PEEDABLU_ORIGIN = 'https://pww.peedablu.com';
const PW_UPSTREAM_ORIGIN = 'https://pwx.studybeepro.site';
const PW_PENPENCIL_ORIGIN = 'https://api.penpencil.co';
const NT_UPSTREAM_ORIGIN = 'https://nt.studybeepro.site';
const SF_UPSTREAM_ORIGIN = 'https://sf.studybeepro.site';
const SF_PDF_ORIGIN = 'https://studybeepro.site';
const MJT_UPSTREAM_ORIGIN = 'https://mjt.khatikgaurav38.workers.dev';
const VALID_PW_ID_RX = /^[a-zA-Z0-9_\-]{1,128}$/;
const VALID_NT_ID_RX = /^[a-zA-Z0-9_\-]{1,64}$/;
const VALID_SF_ID_RX = /^[a-zA-Z0-9_\-]{1,64}$/;
const VALID_MJT_ID_RX = /^[0-9]{1,12}$/;
const NT_TRENDING_IDS = new Set([265, 264, 249, 248, 247, 246, 245, 244, 238, 237, 236, 229, 228, 193, 192, 191]);
const MJT_VERIFIED_COURSE_IDS = [140, 151, 152, 184, 185, 186, 200, 201, 203, 204, 250, 251, 107];

interface CachedNtBatch {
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

let cachedNtBatches: CachedNtBatch[] = [];
let cachedNtBatchesAt = 0;

interface CachedPwBatch {
  id: string;
  name: string;
  byName: string;
  previewImage: string;
  startDate: string;
  endDate: string;
  language: string;
  className: string;
  batchCode: string;
  targetClass: PwClass910Tag | null;
}

let cachedBatchesList: CachedPwBatch[] = [];
let cachedBatchesAt = 0;

interface PwRawTopicMeta {
  subjectId: string;
  chapterId: string;
  name: string;
  slug: string;
  videosCount: number;
  notesCount: number;
  dppCount: number;
  orderIndex: number;
}

interface PwSubjectContentCacheEntry {
  chapters: Array<{
    batchId: string;
    subjectId: string;
    chapterId: string;
    name: string;
    orderIndex: number;
  }>;
  contents: Array<{
    id: string;
    batchId: string;
    subjectId: string;
    childId: string;
    vid: string;
    videoId?: string;
    contentType: 'video' | 'note' | 'dpp' | 'other';
    title: string;
    url: string;
    directUrl: string;
    streamUrl: string;
    signedUrl: string;
    clearKeysJson: string;
    drmToken: string;
    signatureExpireAt: number;
    chapterId: string;
    chapterName: string;
    thumbnailUrl: string;
    durationText: string;
    lectureOrder: number;
    source: 'play_api' | 'batch_api';
  }>;
  topicsMeta: PwRawTopicMeta[];
  failedItems: Array<{ id: string; label: string; category: string; detail: string }>;
  notes: string[];
  authRequired: boolean;
  v2WafBlocked: boolean;
  error?: string;
  cachedAt: number;
}

const pwSubjectContentCache = new Map<string, PwSubjectContentCacheEntry>();

function extractSafeHttpUrl(val: unknown): string {
  const s = typeof val === 'string' ? val.trim() : '';
  if (!s) return '';
  return /^https?:\/\//i.test(s) ? s.slice(0, 4096) : '';
}

function isCloudflareBlockResponse(status: number, bodyText: string): boolean {
  if (status !== 403 && status !== 503) return false;
  return /Attention Required!\s*\|\s*Cloudflare|cf-error-details|Sorry, you have been blocked/i.test(bodyText);
}

function joinPwBaseAndPath(base: string, relPath: string): string {
  const cleanBase = base.replace(/\/+$/, '');
  const cleanRel = relPath.startsWith('/') ? relPath : `/${relPath}`;
  return `${cleanBase}${cleanRel}`;
}

function decodeFirestoreValue(v: Record<string, unknown> | undefined): unknown {
  if (!v || typeof v !== 'object') return undefined;
  if ('stringValue' in v) return String(v.stringValue ?? '');
  if ('booleanValue' in v) return Boolean(v.booleanValue);
  if ('integerValue' in v) return Number(v.integerValue ?? 0);
  if ('doubleValue' in v) return Number(v.doubleValue ?? 0);
  if ('nullValue' in v) return null;
  if ('timestampValue' in v) return String(v.timestampValue ?? '');
  if ('mapValue' in v) {
    const mv = (v.mapValue as { fields?: Record<string, Record<string, unknown>> } | undefined)?.fields || {};
    const out: Record<string, unknown> = {};
    for (const [k, fv] of Object.entries(mv)) {
      out[k] = decodeFirestoreValue(fv);
    }
    return out;
  }
  return undefined;
}

async function fetchFirestoreDoc(
  collectionPath: string,
  docId: string
): Promise<Record<string, unknown> | null> {
  if (!firebaseConfig.projectId || !VALID_PW_ID_RX.test(docId)) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      firebaseConfig.projectId
    )}/databases/${encodeURIComponent(firebaseConfig.firestoreDatabaseId)}/documents/${encodeURIComponent(
      collectionPath
    )}/${encodeURIComponent(docId)}`;
    const resp = await fetch(url, { signal: controller.signal });
    if (!resp.ok) return null;
    const json = (await resp.json()) as { fields?: Record<string, Record<string, unknown>> };
    if (!json.fields) return null;
    const out: Record<string, unknown> = {};
    for (const [k, fv] of Object.entries(json.fields)) {
      out[k] = decodeFirestoreValue(fv);
    }
    return out;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function hashPasswordScrypt(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPasswordScrypt(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex || expectedHex.length % 2 !== 0) return false;
  try {
    const expectedBuf = Buffer.from(expectedHex, 'hex');
    const derivedBuf = crypto.scryptSync(password, salt, expectedBuf.length);
    return expectedBuf.length === derivedBuf.length && crypto.timingSafeEqual(expectedBuf, derivedBuf);
  } catch {
    return false;
  }
}

function computeVerifierLookupId(studentName: string, batchId: string): string {
  const normalized = `${studentName.trim().toLowerCase()}::${batchId.trim()}`;
  return crypto.createHash('sha256').update(normalized).digest('hex');
}

function computePasswordOnlyVerifierLookupId(batchId: string, password: string): string {
  const normalized = `__any__::${batchId.trim()}::${password}`;
  return crypto.createHash('sha256').update(normalized).digest('hex');
}

interface SignedGrant {
  credId: string;
  studentName: string;
  batchId: string;
  lookupId: string;
  verifiedAtMs: number;
  expiresAtMs: number;
}

function parseCookies(req: express.Request): Record<string, string> {
  const header = req.header('cookie') || '';
  const map: Record<string, string> = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) {
      try {
        map[k] = decodeURIComponent(v);
      } catch {
        map[k] = v;
      }
    }
  }
  return map;
}

function signGrantsToken(grants: SignedGrant[]): string {
  const body = Buffer.from(JSON.stringify({ grants }), 'utf-8').toString('base64url');
  const sig = crypto.createHmac('sha256', VERIFY_SIGNING_KEY).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function readGrantsFromRequest(req: express.Request): SignedGrant[] {
  const cookies = parseCookies(req);
  const raw = cookies[VERIFY_COOKIE_NAME];
  if (!raw) return [];
  const dot = raw.indexOf('.');
  if (dot <= 0) return [];
  const body = raw.slice(0, dot);
  const sig = raw.slice(dot + 1);
  if (!body || !sig) return [];

  try {
    const expectedSig = crypto
      .createHmac('sha256', VERIFY_SIGNING_KEY)
      .update(body)
      .digest('base64url');
    const a = Buffer.from(sig, 'utf-8');
    const b = Buffer.from(expectedSig, 'utf-8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return [];
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf-8')) as {
      grants?: unknown[];
    };
    if (!Array.isArray(parsed.grants)) return [];
    const now = Date.now();
    return parsed.grants
      .filter((g): g is SignedGrant => {
        if (!g || typeof g !== 'object') return false;
        const item = g as Partial<SignedGrant>;
        return (
          typeof item.credId === 'string' &&
          typeof item.studentName === 'string' &&
          typeof item.batchId === 'string' &&
          typeof item.lookupId === 'string' &&
          typeof item.expiresAtMs === 'number' &&
          item.expiresAtMs > now
        );
      })
      .slice(0, 25);
  } catch {
    return [];
  }
}

function buildNamedCookieString(
  req: express.Request,
  cookieName: string,
  value: string,
  maxAgeSec: number
): string {
  const isHttps = req.secure || req.header('x-forwarded-proto') === 'https';
  const base = `${cookieName}=${encodeURIComponent(value)}; Path=/; HttpOnly; Max-Age=${Math.max(0, Math.floor(maxAgeSec))}`;
  return isHttps ? `${base}; Secure; SameSite=None; Partitioned` : `${base}; SameSite=Lax`;
}

function buildCookieString(req: express.Request, value: string, maxAgeSec: number): string {
  return buildNamedCookieString(req, VERIFY_COOKIE_NAME, value, maxAgeSec);
}

interface TurnstileSessionPayload {
  v: 1;
  verifiedAtMs: number;
  expiresAtMs: number;
  uaHash: string;
}

function computeUaHash(req: express.Request): string {
  const ua = String(req.header('user-agent') || '').slice(0, 512);
  return crypto.createHash('sha256').update(ua).digest('hex').slice(0, 16);
}

function signTurnstileSessionToken(req: express.Request, expiresAtMs: number): string {
  const payload: TurnstileSessionPayload = {
    v: 1,
    verifiedAtMs: Date.now(),
    expiresAtMs,
    uaHash: computeUaHash(req),
  };
  const body = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
  const sig = crypto.createHmac('sha256', VERIFY_SIGNING_KEY).update(`ts:${body}`).digest('base64url');
  return `${body}.${sig}`;
}

function readTurnstileSessionFromRequest(req: express.Request): TurnstileSessionPayload | null {
  const cookies = parseCookies(req);
  const raw = cookies[TURNSTILE_COOKIE_NAME];
  if (!raw) return null;
  const dot = raw.indexOf('.');
  if (dot <= 0) return null;
  const body = raw.slice(0, dot);
  const sig = raw.slice(dot + 1);
  if (!body || !sig) return null;
  try {
    const expectedSig = crypto
      .createHmac('sha256', VERIFY_SIGNING_KEY)
      .update(`ts:${body}`)
      .digest('base64url');
    const a = Buffer.from(sig, 'utf-8');
    const b = Buffer.from(expectedSig, 'utf-8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf-8')) as Partial<TurnstileSessionPayload>;
    if (
      parsed.v !== 1 ||
      typeof parsed.verifiedAtMs !== 'number' ||
      typeof parsed.expiresAtMs !== 'number' ||
      typeof parsed.uaHash !== 'string' ||
      parsed.expiresAtMs <= Date.now()
    ) {
      return null;
    }
    if (parsed.uaHash !== computeUaHash(req)) {
      return null;
    }
    return parsed as TurnstileSessionPayload;
  } catch {
    return null;
  }
}

const ADMIN_SESSION_COOKIE_NAME = 'shadow_admin_session';

function signAdminSessionToken(req: express.Request): string {
  const payload = {
    v: 1,
    issuedAtMs: Date.now(),
    expiresAtMs: Date.now() + 12 * 60 * 60 * 1000,
    uaHash: computeUaHash(req),
  };
  const body = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', VERIFY_SIGNING_KEY)
    .update(`adm:${body}`)
    .digest('base64url');
  return `${body}.${sig}`;
}

function hasValidAdminSessionCookie(req: express.Request): boolean {
  const cookies = parseCookies(req);
  const raw = cookies[ADMIN_SESSION_COOKIE_NAME];
  if (!raw) return false;
  const dot = raw.indexOf('.');
  if (dot <= 0) return false;
  const body = raw.slice(0, dot);
  const sig = raw.slice(dot + 1);
  if (!body || !sig) return false;
  try {
    const expectedSig = crypto
      .createHmac('sha256', VERIFY_SIGNING_KEY)
      .update(`adm:${body}`)
      .digest('base64url');
    const a = Buffer.from(sig, 'utf-8');
    const b = Buffer.from(expectedSig, 'utf-8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf-8')) as {
      v?: number;
      expiresAtMs?: number;
      uaHash?: string;
    };
    if (
      parsed.v !== 1 ||
      typeof parsed.expiresAtMs !== 'number' ||
      parsed.expiresAtMs <= Date.now() ||
      parsed.uaHash !== computeUaHash(req)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function hasActiveAdminBypass(req: express.Request): boolean {
  if (String(req.header('x-admin-view') ?? '') !== '1') return false;
  const pin = String(req.header('x-admin-pin') ?? '');
  if (pin && pin === ADMIN_PIN) return true;
  return hasValidAdminSessionCookie(req);
}

const DEFAULT_TURNSTILE_ALLOWED_HOSTS = ['rg7-in.ai.studio'];

function normalizeHostname(raw: string): string {
  return raw.trim().toLowerCase().replace(/:\d+$/, '');
}

function getAuthorizedTurnstileHostnames(req?: express.Request): string[] {
  const hosts = new Set<string>(DEFAULT_TURNSTILE_ALLOWED_HOSTS);
  const extraEnv = String(process.env.TURNSTILE_ALLOWED_HOSTNAMES || '');
  for (const h of extraEnv.split(',')) {
    const clean = normalizeHostname(h);
    if (clean) hosts.add(clean);
  }
  const appUrlRaw = String(process.env.APP_URL || '').trim();
  if (appUrlRaw) {
    try {
      const u = new URL(appUrlRaw);
      const h = normalizeHostname(u.host);
      if (h) hosts.add(h);
    } catch {
      // ignore invalid APP_URL
    }
  }
  if (req) {
    for (const candidate of [req.header('x-forwarded-host'), req.header('host')]) {
      const first = String(candidate || '').split(',')[0].trim();
      const h = normalizeHostname(first);
      if (h) hosts.add(h);
    }
  }
  return Array.from(hosts);
}

function isAuthorizedTurnstileHostname(hostname: string, req?: express.Request): boolean {
  const clean = normalizeHostname(hostname);
  if (!clean) return false;
  const exactList = getAuthorizedTurnstileHostnames(req);
  if (exactList.includes(clean)) return true;
  if (clean === 'rg7-in.ai.studio' || clean.endsWith('.ai.studio')) return true;
  if (clean.endsWith('.run.app')) return true;
  if (clean === 'localhost' || clean === '127.0.0.1') return true;
  return false;
}

function isAllowedSameOriginPost(req: express.Request): boolean {
  const origin = String(req.header('origin') || '').trim();
  const host = String(req.header('x-forwarded-host') || req.header('host') || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  if (origin) {
    try {
      const parsedOrigin = new URL(origin);
      const originHost = parsedOrigin.host.toLowerCase();
      if (host && originHost === host) return true;
      return isAuthorizedTurnstileHostname(parsedOrigin.hostname, req);
    } catch {
      return false;
    }
  }
  return req.header('x-requested-with') === 'XMLHttpRequest';
}

function requireTurnstileHumanOrAdmin(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
): void {
  if (!isTurnstileGateEnabled()) {
    next();
    return;
  }
  const pin = String(req.header('x-admin-pin') ?? '');
  if ((pin && pin === ADMIN_PIN) || hasValidAdminSessionCookie(req)) {
    next();
    return;
  }
  const session = readTurnstileSessionFromRequest(req);
  if (session) {
    next();
    return;
  }
  res.status(403).json({
    success: false,
    turnstileRequired: true,
    error: 'Human verification required. Please complete Cloudflare Turnstile.',
  });
}

async function getVerificationSettingsFromFirestore(): Promise<{
  globalEnabled: boolean;
  defaultBatchEnabled: boolean;
  durationMinutes: number;
}> {
  const doc = await fetchFirestoreDoc('verification_settings', 'main');
  if (!doc) {
    return { globalEnabled: false, defaultBatchEnabled: false, durationMinutes: 60 };
  }
  return {
    globalEnabled: Boolean(doc.globalEnabled),
    defaultBatchEnabled:
      typeof doc.defaultBatchEnabled === 'boolean' ? doc.defaultBatchEnabled : false,
    durationMinutes: Math.min(Math.max(Number(doc.durationMinutes ?? 60) || 60, 1), 525600),
  };
}

async function resolveTargetProtectionInFirestore(
  batchId: string,
  subjectId?: string,
  contentId?: string
): Promise<{
  required: boolean;
  matchedLevel: 'batch' | 'subject' | 'content' | 'default' | 'off';
  matchingScopeKeys: string[];
  durationMinutes: number;
}> {
  const cleanBatch = batchId.trim();
  const cleanSub = (subjectId || '').trim();
  const cleanContent = (contentId || '').trim();
  const subKey = cleanSub ? buildScopeDocId('subject', cleanBatch, cleanSub) : '';
  const cntKey = cleanContent ? buildScopeDocId('content', cleanBatch, cleanContent) : '';
  const batchScopeDocId = buildScopeDocId('batch', cleanBatch);
  const matchingScopeKeys = Array.from(
    new Set([cntKey, subKey, cleanBatch, 'ALL'].filter(Boolean))
  );

  const settings = await getVerificationSettingsFromFirestore();
  if (!settings.globalEnabled) {
    return {
      required: false,
      matchedLevel: 'off',
      matchingScopeKeys,
      durationMinutes: settings.durationMinutes,
    };
  }

  const [contentRule, subjectRule, batchScopeRule, legacyBatchRule] = await Promise.all([
    cntKey ? fetchFirestoreDoc('verification_scopes', cntKey) : Promise.resolve(null),
    subKey ? fetchFirestoreDoc('verification_scopes', subKey) : Promise.resolve(null),
    fetchFirestoreDoc('verification_scopes', batchScopeDocId),
    fetchFirestoreDoc('verification_batches', cleanBatch),
  ]);

  if (contentRule && typeof contentRule.enabled === 'boolean') {
    return {
      required: contentRule.enabled,
      matchedLevel: 'content',
      matchingScopeKeys,
      durationMinutes: settings.durationMinutes,
    };
  }

  if (subjectRule && typeof subjectRule.enabled === 'boolean') {
    return {
      required: subjectRule.enabled,
      matchedLevel: 'subject',
      matchingScopeKeys,
      durationMinutes: settings.durationMinutes,
    };
  }

  if (batchScopeRule && typeof batchScopeRule.enabled === 'boolean') {
    return {
      required: batchScopeRule.enabled,
      matchedLevel: 'batch',
      matchingScopeKeys,
      durationMinutes: settings.durationMinutes,
    };
  }

  if (legacyBatchRule && typeof legacyBatchRule.enabled === 'boolean') {
    return {
      required: legacyBatchRule.enabled,
      matchedLevel: 'batch',
      matchingScopeKeys,
      durationMinutes: settings.durationMinutes,
    };
  }

  return {
    required: settings.defaultBatchEnabled,
    matchedLevel: 'default',
    matchingScopeKeys,
    durationMinutes: settings.durationMinutes,
  };
}

async function validateActiveGrantsAgainstFirestore(grants: SignedGrant[]): Promise<SignedGrant[]> {
  if (grants.length === 0) return [];
  const now = Date.now();
  const checks = await Promise.all(
    grants.map(async (g) => {
      if (g.expiresAtMs <= now || !g.lookupId) return null;
      const verifier = await fetchFirestoreDoc('verification_verifier', g.lookupId);
      if (!verifier) return null;
      if (verifier.enabled !== true || verifier.credId !== g.credId) return null;
      return g;
    })
  );
  return checks.filter((g): g is SignedGrant => Boolean(g));
}

async function hasValidGrantForScope(
  req: express.Request,
  matchingScopeKeys: string[]
): Promise<SignedGrant | null> {
  const rawGrants = readGrantsFromRequest(req);
  const keySet = new Set(matchingScopeKeys);
  const matching = rawGrants.filter((g) => keySet.has(g.batchId));
  if (matching.length === 0) return null;
  const active = await validateActiveGrantsAgainstFirestore(matching);
  return active[0] || null;
}

interface UpstreamJsonResult {
  status: number;
  ok: boolean;
  json: Record<string, unknown> | unknown[] | null;
  error?: string;
  wafBlocked?: boolean;
  source?: 'peedablu' | 'v2' | 'penpencil' | 'pwx_fallback';
}

async function fetchRawUpstreamJson(
  targetUrl: string,
  expectedOrigin: string,
  timeoutMs = 15000,
  extraHeaders?: Record<string, string>
): Promise<UpstreamJsonResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const upstreamUrl = new URL(targetUrl);
    if (upstreamUrl.origin !== expectedOrigin) {
      return { status: 400, ok: false, json: null, error: 'Disallowed upstream origin' };
    }
    const resp = await fetch(upstreamUrl.toString(), {
      signal: controller.signal,
      headers: {
        Accept: 'application/json, text/plain, */*',
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        ...(extraHeaders || {}),
      },
    });
    const text = await resp.text();
    if (isCloudflareBlockResponse(resp.status, text)) {
      return {
        status: resp.status,
        ok: false,
        json: null,
        wafBlocked: true,
        error: `Cloudflare WAF blocked server IP (${resp.status}) on ${upstreamUrl.hostname}`,
      };
    }
    try {
      const parsed = JSON.parse(text) as Record<string, unknown> | unknown[];
      return { status: resp.status, ok: resp.ok, json: parsed };
    } catch {
      return {
        status: resp.status,
        ok: false,
        json: null,
        error: `Non-JSON response (${resp.status})`,
      };
    }
  } catch (err) {
    return {
      status: 502,
      ok: false,
      json: null,
      error: err instanceof Error ? err.message : 'Upstream fetch failed',
    };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchPeedabluJson(
  urlPath: string,
  timeoutMs = 12000,
  extraHeaders?: Record<string, string>
): Promise<UpstreamJsonResult> {
  const full = new URL(urlPath, PW_PEEDABLU_ORIGIN).toString();
  const res = await fetchRawUpstreamJson(full, PW_PEEDABLU_ORIGIN, timeoutMs, {
    Origin: PW_PEEDABLU_ORIGIN,
    Referer: `${PW_PEEDABLU_ORIGIN}/`,
    ...(extraHeaders || {}),
  });
  return { ...res, source: 'peedablu' };
}

async function fetchUpstreamJson(
  urlPath: string,
  timeoutMs = 15000,
  extraHeaders?: Record<string, string>
): Promise<UpstreamJsonResult> {
  const full = new URL(urlPath, PW_UPSTREAM_ORIGIN).toString();
  const res = await fetchRawUpstreamJson(full, PW_UPSTREAM_ORIGIN, timeoutMs, extraHeaders);
  return { ...res, source: 'pwx_fallback' };
}

async function fetchPenpencilJson(
  urlPath: string,
  timeoutMs = 12000,
  extraHeaders?: Record<string, string>
): Promise<UpstreamJsonResult> {
  const full = new URL(urlPath, PW_PENPENCIL_ORIGIN).toString();
  const res = await fetchRawUpstreamJson(full, PW_PENPENCIL_ORIGIN, timeoutMs, {
    Origin: 'https://www.pw.live',
    Referer: 'https://www.pw.live/',
    ...(extraHeaders || {}),
  });
  return { ...res, source: 'penpencil' };
}

async function fetchPwV2WithFallback(opts: {
  peedabluPath?: string;
  preferPeedablu?: boolean;
  v2Path: string;
  pwxPath: string;
  penpencilPath?: string;
  requireAuthForPenpencil?: boolean;
  timeoutMs?: number;
  extraHeaders?: Record<string, string>;
}): Promise<UpstreamJsonResult & { v2WafBlocked: boolean }> {
  const {
    peedabluPath,
    preferPeedablu = true,
    v2Path,
    pwxPath,
    penpencilPath,
    requireAuthForPenpencil = false,
    timeoutMs = 15000,
    extraHeaders,
  } = opts;

  let peedabluResult: UpstreamJsonResult | null = null;
  if (peedabluPath && preferPeedablu) {
    peedabluResult = await fetchPeedabluJson(peedabluPath, Math.min(timeoutMs, 10000), extraHeaders);
    if (peedabluResult.ok && peedabluResult.json) {
      return { ...peedabluResult, source: 'peedablu', v2WafBlocked: false };
    }
  }

  const v2Base = readSavedPwV2BaseUrl();
  let v2Origin = '';
  try {
    v2Origin = new URL(v2Base).origin;
  } catch {
    v2Origin = '';
  }

  let v2WafBlocked = false;
  if (v2Origin) {
    const v2Url = joinPwBaseAndPath(v2Base, v2Path);
    const v2Res = await fetchRawUpstreamJson(v2Url, v2Origin, Math.min(timeoutMs, 10000), extraHeaders);
    if (v2Res.wafBlocked) v2WafBlocked = true;
    if (v2Res.ok && v2Res.json) {
      return { ...v2Res, source: 'v2', v2WafBlocked };
    }
  }

  if (peedabluPath && !preferPeedablu) {
    peedabluResult = await fetchPeedabluJson(peedabluPath, Math.min(timeoutMs, 10000), extraHeaders);
    if (peedabluResult.ok && peedabluResult.json) {
      return { ...peedabluResult, source: 'peedablu', v2WafBlocked };
    }
  }

  const hasAuthHeader = Boolean(extraHeaders?.Authorization);
  if (penpencilPath && (!requireAuthForPenpencil || hasAuthHeader)) {
    const ppRes = await fetchPenpencilJson(penpencilPath, Math.min(timeoutMs, 12000), extraHeaders);
    if (ppRes.ok && ppRes.json) {
      return { ...ppRes, source: 'penpencil', v2WafBlocked };
    }
  }

  const fallbackRes = await fetchUpstreamJson(pwxPath, Math.min(timeoutMs, 10000), extraHeaders);
  if (!fallbackRes.ok && peedabluResult && (peedabluResult.status === 401 || peedabluResult.status === 403)) {
    return {
      ...peedabluResult,
      source: 'peedablu',
      v2WafBlocked,
      error:
        peedabluResult.error ||
        `pww.peedablu.com returned HTTP ${peedabluResult.status} (authorization or enrollment required)`,
    };
  }
  return { ...fallbackRes, source: 'pwx_fallback', v2WafBlocked };
}

function normalizeRawPwBatchEntry(item: unknown): CachedPwBatch | null {
  if (!item || typeof item !== 'object') return null;
  const x = item as Record<string, unknown>;
  const id = String(x.batchId || x._id || x.id || '').trim();
  if (!VALID_PW_ID_RX.test(id)) return null;
  const name = String(x.batchName || x.name || '').trim();
  if (!name) return null;
  const byName = String(x.byName || '').slice(0, 240);
  const rawCls = String(x.class || x.className || '').slice(0, 60);
  const slug = String(x.slug || '').slice(0, 200);
  const lang = String(x.language || '').slice(0, 60);
  const board = String(x.board || '').slice(0, 80);
  const targetClass = classifyPwClass9Or10({
    name,
    byName,
    className: rawCls,
    slug,
    language: lang,
    board,
  });
  const normalizedClassName =
    targetClass === '9,10'
      ? 'Class 9th & 10th'
      : targetClass === '10'
        ? 'Class 10th'
        : targetClass === '9'
          ? 'Class 9th'
          : rawCls;

  const previewImgObj = x.previewImage as Record<string, unknown> | undefined;
  const previewImageStr =
    typeof x.previewImage === 'string'
      ? x.previewImage
      : previewImgObj?.key
        ? `${String(previewImgObj.baseUrl || 'https://static.pw.live/')}${String(previewImgObj.key)}`
        : '';

  return {
    id,
    name: name.slice(0, 200),
    byName,
    previewImage: extractSafeHttpUrl(x.batchImage || previewImageStr),
    startDate: String(x.startDate || '').slice(0, 60),
    endDate: String(x.endDate || '').slice(0, 60),
    language: lang,
    className: normalizedClassName,
    batchCode: String(x.batchCode || '').slice(0, 80),
    targetClass,
  };
}

let lastBatchesCatalogSource: 'peedablu' | 'v2' | 'pwx_fallback' = 'peedablu';
let lastBatchesV2WafBlocked = false;
const pwBatchDetailsEnrichCache = new Map<
  string,
  {
    previewImage: string;
    startDate: string;
    endDate: string;
    language: string;
    byName: string;
    className: string;
    batchCode: string;
    cachedAt: number;
  }
>();

async function enrichPwBatchesFromPeedablu(batches: CachedPwBatch[]): Promise<CachedPwBatch[]> {
  const now = Date.now();
  const needEnrich = batches.filter(
    (b) => (!b.previewImage || !b.startDate) && VALID_PW_ID_RX.test(b.id)
  );
  if (needEnrich.length === 0) return batches;

  const authHeaders = resolvePwAuthHeaders();
  const toFetch = needEnrich.filter((b) => {
    const cached = pwBatchDetailsEnrichCache.get(b.id);
    return !cached || now - cached.cachedAt > 15 * 60 * 1000;
  });

  if (toFetch.length > 0) {
    await Promise.all(
      toFetch.slice(0, 10).map(async (b) => {
        const res = await fetchPeedabluJson(
          `/api/pw/v3/batches/${encodeURIComponent(b.id)}/details`,
          7000,
          authHeaders
        );
        if (!res.ok || !res.json || Array.isArray(res.json)) return;
        const data = (res.json.data || res.json) as Record<string, unknown>;
        const norm = normalizeRawPwBatchEntry({ ...data, _id: b.id });
        if (!norm) return;
        pwBatchDetailsEnrichCache.set(b.id, {
          previewImage: norm.previewImage,
          startDate: norm.startDate,
          endDate: norm.endDate,
          language: norm.language,
          byName: norm.byName,
          className: norm.className,
          batchCode: norm.batchCode,
          cachedAt: now,
        });
      })
    );
  }

  return batches.map((b) => {
    const meta = pwBatchDetailsEnrichCache.get(b.id);
    if (!meta) return b;
    return {
      ...b,
      previewImage: b.previewImage || meta.previewImage,
      startDate: b.startDate || meta.startDate,
      endDate: b.endDate || meta.endDate,
      language: b.language || meta.language,
      byName: b.byName || meta.byName,
      className: b.className || meta.className,
      batchCode: b.batchCode || meta.batchCode,
    };
  });
}

async function loadPwBatchesCatalog(forceRefresh = false): Promise<CachedPwBatch[]> {
  const now = Date.now();
  if (!forceRefresh && cachedBatchesList.length > 0 && now - cachedBatchesAt < 2 * 60 * 1000) {
    return cachedBatchesList;
  }

  const authHeaders = resolvePwAuthHeaders();
  const collected: CachedPwBatch[] = [];
  const seenIds = new Set<string>();
  let peedabluWorked = false;
  let v2Worked = false;
  let wafBlocked = false;

  // 1. Primary official batch discovery on https://pww.peedablu.com (my-batches + CBSE Class 9/10 search endpoints)
  const peedabluSearchTerms = ['Project 45', 'Udaan', 'Neev', 'Class 10', 'Class 9', 'CBSE', 'Foundation'];
  await Promise.all([
    (async () => {
      for (let page = 1; page <= 3; page++) {
        const res = await fetchPeedabluJson(
          `/api/pw/v3/batches/my-batches?mode=1&page=${page}`,
          9000,
          authHeaders
        );
        if (!res.ok || !res.json || Array.isArray(res.json)) break;
        const arr = Array.isArray((res.json as Record<string, unknown>).data)
          ? ((res.json as Record<string, unknown>).data as unknown[])
          : [];
        if (arr.length === 0) break;
        peedabluWorked = true;
        let added = 0;
        for (const item of arr) {
          const norm = normalizeRawPwBatchEntry(item);
          if (norm && !seenIds.has(norm.id)) {
            seenIds.add(norm.id);
            collected.push(norm);
            added++;
          }
        }
        if (added === 0 || arr.length < 10) break;
      }
    })(),
    ...peedabluSearchTerms.map(async (term) => {
      for (let page = 1; page <= 2; page++) {
        const res = await fetchPeedabluJson(
          `/api/pw/v3/batches/search?name=${encodeURIComponent(term)}&page=${page}`,
          9000,
          authHeaders
        );
        if (!res.ok || !res.json || Array.isArray(res.json)) break;
        const arr = Array.isArray((res.json as Record<string, unknown>).data)
          ? ((res.json as Record<string, unknown>).data as unknown[])
          : [];
        if (arr.length === 0) break;
        peedabluWorked = true;
        for (const item of arr) {
          const norm = normalizeRawPwBatchEntry(item);
          if (norm && !seenIds.has(norm.id)) {
            seenIds.add(norm.id);
            collected.push(norm);
          }
        }
        if (arr.length < 20) break;
      }
    }),
  ]);

  // 2. Merge additional authorized Class 9/10 CBSE batches from PW v2 / companion fallback without duplicates
  const v2Base = readSavedPwV2BaseUrl();
  let v2Origin = '';
  try {
    v2Origin = new URL(v2Base).origin;
  } catch {
    v2Origin = '';
  }

  if (v2Origin) {
    for (let page = 1; page <= 20; page++) {
      const res = await fetchRawUpstreamJson(
        joinPwBaseAndPath(v2Base, `/batches?page=${page}`),
        v2Origin,
        10000,
        authHeaders
      );
      if (res.wafBlocked) {
        wafBlocked = true;
        break;
      }
      if (!res.ok || !res.json) break;
      const obj = !Array.isArray(res.json) ? (res.json as Record<string, unknown>) : null;
      const arr = Array.isArray(res.json)
        ? res.json
        : Array.isArray(obj?.batches)
          ? (obj.batches as unknown[])
          : Array.isArray(obj?.data)
            ? (obj.data as unknown[])
            : [];
      if (arr.length === 0) break;
      v2Worked = true;
      let addedOnPage = 0;
      for (const item of arr) {
        const norm = normalizeRawPwBatchEntry(item);
        if (norm && !seenIds.has(norm.id)) {
          seenIds.add(norm.id);
          collected.push(norm);
          addedOnPage++;
        }
      }
      if (addedOnPage === 0) break;
      const paginate = (obj?.paginate as Record<string, unknown> | undefined) || {};
      const totalCount = Number(paginate.totalCount || obj?.totalCount || 0);
      const pageLimit = Number(paginate.limit || arr.length || 20);
      if (totalCount > 0 && page * pageLimit >= totalCount) break;
      if (arr.length < 10) break;
    }
  }

  // 3. Companion fallback to /api.php/batches to enrich metadata & fill missing CBSE batches
  if (!v2Worked) {
    const res = await fetchUpstreamJson('/api.php/batches', 15000, authHeaders);
    if (res.ok && res.json) {
      const rawArr = Array.isArray(res.json)
        ? res.json
        : Array.isArray((res.json as Record<string, unknown>).batches)
          ? ((res.json as Record<string, unknown>).batches as unknown[])
          : Array.isArray((res.json as Record<string, unknown>).data)
            ? ((res.json as Record<string, unknown>).data as unknown[])
            : [];
      const fallbackById = new Map<string, CachedPwBatch>();
      for (const item of rawArr) {
        const norm = normalizeRawPwBatchEntry(item);
        if (!norm) continue;
        fallbackById.set(norm.id, norm);
        if (!seenIds.has(norm.id)) {
          seenIds.add(norm.id);
          collected.push(norm);
        }
      }
      // Enrich peedablu search items that only had id + name with previewImage/className/startDate
      for (let i = 0; i < collected.length; i++) {
        const existing = collected[i];
        const meta = fallbackById.get(existing.id);
        if (meta) {
          collected[i] = {
            ...existing,
            byName: existing.byName || meta.byName,
            previewImage: existing.previewImage || meta.previewImage,
            startDate: existing.startDate || meta.startDate,
            endDate: existing.endDate || meta.endDate,
            language: existing.language || meta.language,
            className: existing.className || meta.className,
            batchCode: existing.batchCode || meta.batchCode,
          };
        }
      }
    }
  }

  lastBatchesV2WafBlocked = wafBlocked;
  lastBatchesCatalogSource = peedabluWorked ? 'peedablu' : v2Worked ? 'v2' : 'pwx_fallback';

  if (collected.length > 0) {
    cachedBatchesList = collected;
    cachedBatchesAt = now;
  }
  return cachedBatchesList;
}

async function fetchNtUpstreamJson(
  urlPath: string,
  options?: {
    method?: 'GET' | 'POST';
    body?: string;
    timeoutMs?: number;
    refererPath?: string;
    headers?: Record<string, string>;
  }
): Promise<{ status: number; ok: boolean; json: Record<string, unknown> | unknown[] | null; error?: string }> {
  const controller = new AbortController();
  const timeoutMs = options?.timeoutMs ?? 15000;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const upstreamUrl = new URL(urlPath, NT_UPSTREAM_ORIGIN);
    if (upstreamUrl.origin !== NT_UPSTREAM_ORIGIN) {
      return { status: 400, ok: false, json: null, error: 'Disallowed Next Topper origin' };
    }
    const headers: Record<string, string> = {
      Accept: 'application/json, text/plain, */*',
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      Origin: NT_UPSTREAM_ORIGIN,
      Referer: `${NT_UPSTREAM_ORIGIN}${options?.refererPath || '/'}`,
      ...(options?.headers || {}),
    };
    if (options?.method === 'POST') {
      headers['Content-Type'] = 'application/json';
    }
    const resp = await fetch(upstreamUrl.toString(), {
      method: options?.method || 'GET',
      body: options?.body,
      signal: controller.signal,
      headers,
    });
    const text = await resp.text();
    try {
      const parsed = JSON.parse(text) as Record<string, unknown> | unknown[];
      return { status: resp.status, ok: resp.ok, json: parsed };
    } catch {
      return {
        status: resp.status,
        ok: false,
        json: null,
        error: `Non-JSON response (${resp.status})`,
      };
    }
  } catch (err) {
    return {
      status: 502,
      ok: false,
      json: null,
      error: err instanceof Error ? err.message : 'Next Topper upstream fetch failed',
    };
  } finally {
    clearTimeout(timer);
  }
}

const NT_STREAM_HEADER_SALT = 'St#dyB33HdrS@lt!99';

function toBase64Url(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function buildNtStreamToken(courseId: string, contentId: string): string {
  const header = toBase64Url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = toBase64Url(
    JSON.stringify({
      course_id: String(courseId),
      content_id: String(contentId),
      iat: Math.floor(Date.now() / 1000),
    })
  );
  const signingInput = `${header}.${payload}`;
  const sig = toBase64Url(
    crypto.createHmac('sha256', NT_STREAM_HEADER_SALT).update(signingInput).digest()
  );
  return `${signingInput}.${sig}`;
}

async function fetchNtMediaDetails(
  courseId: string,
  contentId: string,
  timeoutMs = 15000
): Promise<{ status: number; ok: boolean; json: Record<string, unknown> | unknown[] | null; error?: string }> {
  const refererPath = `/player.html?course_id=${encodeURIComponent(courseId)}&content_id=${encodeURIComponent(contentId)}`;
  const token = buildNtStreamToken(courseId, contentId);

  const primary = await fetchNtUpstreamJson(
    `/mjx.php?content_id=${encodeURIComponent(contentId)}&course_id=${encodeURIComponent(courseId)}`,
    {
      timeoutMs,
      refererPath,
      headers: {
        'X-Stream-Token': token,
      },
    }
  );
  if (primary.ok && primary.json && !Array.isArray(primary.json)) {
    return primary;
  }

  const fallback = await fetchNtUpstreamJson(
    `/mj.php?content_id=${encodeURIComponent(contentId)}&course_id=${encodeURIComponent(courseId)}`,
    {
      timeoutMs,
      refererPath,
    }
  );
  if (fallback.ok && fallback.json && !Array.isArray(fallback.json)) {
    return fallback;
  }
  return primary.json ? primary : fallback.error && !primary.error ? fallback : primary;
}

function normalizeNtBatchItem(raw: unknown, isNewFlag: boolean): CachedNtBatch | null {
  if (!raw || typeof raw !== 'object') return null;
  const b = raw as Record<string, unknown>;
  const idStr = String(b.id ?? b.course_id ?? '').trim();
  if (!VALID_NT_ID_RX.test(idStr)) return null;
  const numId = Number(idStr);
  const title = String(b.title || `Batch ${idStr}`).trim().slice(0, 220);
  const isOldSession = !isNewFlag || /2025\s*-\s*26|25\s*-\s*26/i.test(title);
  const isTrending =
    (Number.isFinite(numId) && NT_TRENDING_IDS.has(numId)) || b.is_trending === 'Trending';
  return {
    id: idStr,
    title,
    thumbnail: extractSafeHttpUrl(b.thumbnail),
    subtitle: String(b.subtitle || b.description || 'Complete Batch Lectures & Notes').slice(0, 220),
    language: String(b.language || 'Hinglish').slice(0, 60),
    startDate: String(b.start_date || '').slice(0, 60),
    endDate: String(b.end_date || '').slice(0, 60),
    isNew: isNewFlag,
    isOldSession,
    isTrending,
  };
}

async function loadNtBatchesCatalog(forceRefresh = false): Promise<CachedNtBatch[]> {
  const now = Date.now();
  if (!forceRefresh && cachedNtBatches.length > 0 && now - cachedNtBatchesAt < 5 * 60 * 1000) {
    return cachedNtBatches;
  }
  const res = await fetchNtUpstreamJson('/batches.json', { timeoutMs: 20000 });
  if (!res.ok || !res.json || Array.isArray(res.json)) {
    return cachedNtBatches;
  }
  const obj = res.json as Record<string, unknown>;
  const newArr = Array.isArray(obj.new) ? obj.new : [];
  const oldArr = Array.isArray(obj.old) ? obj.old : [];
  const mapped: CachedNtBatch[] = [];
  const seen = new Set<string>();

  for (const item of newArr) {
    const norm = normalizeNtBatchItem(item, true);
    if (norm && !seen.has(norm.id)) {
      seen.add(norm.id);
      mapped.push(norm);
    }
  }
  for (const item of oldArr) {
    const norm = normalizeNtBatchItem(item, false);
    if (norm && !seen.has(norm.id)) {
      seen.add(norm.id);
      mapped.push(norm);
    }
  }

  if (mapped.length > 0) {
    cachedNtBatches = mapped;
    cachedNtBatchesAt = now;
  }
  return cachedNtBatches;
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '25mb' }));

  // Explicit Content Security Policy allowing Cloudflare Turnstile (script, frame, connect) alongside study portal assets
  app.use((_req, res, next) => {
    res.setHeader(
      'Content-Security-Policy',
      [
        "default-src 'self'",
        "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://challenges.cloudflare.com https://apis.google.com https://www.gstatic.com https://www.googleapis.com",
        "frame-src 'self' https://challenges.cloudflare.com https://*.firebaseapp.com https://accounts.google.com blob:",
        "child-src 'self' https://challenges.cloudflare.com blob:",
        "connect-src 'self' https://challenges.cloudflare.com https: wss: ws:",
        "img-src 'self' data: blob: https:",
        "media-src 'self' blob: data: https:",
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        "font-src 'self' data: https://fonts.gstatic.com",
        "object-src 'self' blob:",
        "base-uri 'self'",
        "form-action 'self' https://challenges.cloudflare.com",
      ].join('; ')
    );
    next();
  });

  const pwUploadDir = path.resolve(DATA_DIR, 'uploads', 'pw');
  if (!fs.existsSync(pwUploadDir)) {
    fs.mkdirSync(pwUploadDir, { recursive: true });
  }
  const uploadsRootDir = path.resolve(DATA_DIR, 'uploads');
  app.use('/uploads', express.static(uploadsRootDir));

  const isPrivateOrReservedIp = (rawIp: string): boolean => {
    const ip = rawIp.trim().toLowerCase().split('%')[0];
    if (!ip) return true;
    if (ip.startsWith('::ffff:')) {
      return isPrivateOrReservedIp(ip.slice(7));
    }
    const ver = net.isIP(ip);
    if (ver === 4) {
      const octets = ip.split('.').map((n) => Number(n));
      if (octets.length !== 4 || octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
        return true;
      }
      const [a, b] = octets;
      if (a === 0 || a === 10 || a === 127) return true;
      if (a === 169 && b === 254) return true;
      if (a === 172 && b >= 16 && b <= 31) return true;
      if (a === 192 && b === 168) return true;
      if (a === 100 && b >= 64 && b <= 127) return true;
      if (a >= 224) return true;
      return false;
    }
    if (ver === 6) {
      if (ip === '::' || ip === '::1') return true;
      if (ip.startsWith('fc') || ip.startsWith('fd')) return true;
      if (ip.startsWith('fe80') || ip.startsWith('fe9') || ip.startsWith('fea') || ip.startsWith('feb')) {
        return true;
      }
      if (ip.startsWith('ff')) return true;
      return false;
    }
    return true;
  };

  const validateSafeDownloadUrl = async (rawUrl: string): Promise<URL | null> => {
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
      if (parsed.username || parsed.password) return null;
      const host = parsed.hostname.trim().toLowerCase();
      if (!host) return null;
      if (
        host === 'localhost' ||
        host.endsWith('.localhost') ||
        host.endsWith('.local') ||
        host.endsWith('.internal') ||
        host.endsWith('.arpa')
      ) {
        return null;
      }
      if (net.isIP(host)) {
        return isPrivateOrReservedIp(host) ? null : parsed;
      }
      const resolved = await dns.lookup(host, { all: true, verbatim: true });
      if (!Array.isArray(resolved) || resolved.length === 0) return null;
      for (const addr of resolved) {
        if (isPrivateOrReservedIp(addr.address)) {
          return null;
        }
      }
      return parsed;
    } catch {
      return null;
    }
  };

  const sanitizeAttachmentName = (rawName: string, fallbackExt = '.pdf'): string => {
    const cleaned = rawName
      .replace(/[\\/:*?"<>|\r\n\0]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 140);
    const base = cleaned || `study-material${fallbackExt}`;
    return /\.[a-zA-Z0-9]{2,6}$/.test(base) ? base : `${base}${fallbackExt}`;
  };

  // Safe attachment download proxy for Notes, DPPs, Syllabus & NYQ PDFs
  app.get('/api/download', requireTurnstileHumanOrAdmin, async (req, res) => {
    req.setTimeout(0);
    res.setTimeout(0);
    const rawUrl = String(req.query.url ?? '').trim();
    const requestedName = String(req.query.filename ?? '').trim();
    if (!rawUrl || rawUrl.length > 4096) {
      res.status(400).json({ success: false, error: 'Valid file URL is required.' });
      return;
    }

    // 1. Local uploaded files under /uploads/...
    if (rawUrl.startsWith('/uploads/') && !rawUrl.startsWith('//')) {
      const rel = rawUrl.slice('/uploads/'.length).split('?')[0].split('#')[0];
      let decodedRel = '';
      try {
        decodedRel = decodeURIComponent(rel);
      } catch {
        res.status(400).json({ success: false, error: 'Invalid upload file path.' });
        return;
      }
      const targetPath = path.resolve(uploadsRootDir, decodedRel);
      if (!targetPath.startsWith(uploadsRootDir + path.sep)) {
        res.status(403).json({ success: false, error: 'Access denied for requested file path.' });
        return;
      }
      if (!fs.existsSync(targetPath) || !fs.statSync(targetPath).isFile()) {
        res.status(404).json({ success: false, error: 'Uploaded file not found.' });
        return;
      }
      const ext = path.extname(targetPath) || '.pdf';
      const safeName = sanitizeAttachmentName(requestedName || path.basename(targetPath), ext);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.download(targetPath, safeName);
      return;
    }

    // 2. External resource URLs (validated against private/reserved IP ranges + redirects)
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 45000);
    try {
      let currentUrl = await validateSafeDownloadUrl(rawUrl);
      if (!currentUrl) {
        res.status(400).json({ success: false, error: 'Disallowed or invalid download URL.' });
        return;
      }

      let upstreamResp: Response | null = null;
      for (let hop = 0; hop < 4; hop++) {
        const resp = await fetch(currentUrl.toString(), {
          method: 'GET',
          redirect: 'manual',
          signal: controller.signal,
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
            Accept: 'application/pdf,application/octet-stream,*/*;q=0.8',
          },
        });
        if (resp.status >= 300 && resp.status < 400) {
          const loc = resp.headers.get('location');
          await resp.body?.cancel().catch(() => undefined);
          if (!loc) {
            res.status(502).json({ success: false, error: 'Broken redirect from file host.' });
            return;
          }
          const nextResolved = new URL(loc, currentUrl).toString();
          const validatedNext = await validateSafeDownloadUrl(nextResolved);
          if (!validatedNext) {
            res.status(400).json({ success: false, error: 'Disallowed redirect target.' });
            return;
          }
          currentUrl = validatedNext;
          continue;
        }
        upstreamResp = resp;
        break;
      }

      if (!upstreamResp) {
        res.status(502).json({ success: false, error: 'Too many redirects from file host.' });
        return;
      }
      if (!upstreamResp.ok || !upstreamResp.body) {
        res.status(upstreamResp.status || 502).json({
          success: false,
          error: `Upstream file server returned HTTP ${upstreamResp.status}.`,
        });
        return;
      }

      const contentType = upstreamResp.headers.get('content-type') || 'application/pdf';
      const inferredExt = /pdf/i.test(contentType)
        ? '.pdf'
        : path.extname(currentUrl.pathname) || '.pdf';
      const urlLeaf = path.basename(currentUrl.pathname) || 'study-material';
      const safeName = sanitizeAttachmentName(requestedName || urlLeaf, inferredExt);
      const asciiFallback = safeName.replace(/[^\x20-\x7E]/g, '_').replace(/"/g, "'");

      res.setHeader('Content-Type', contentType);
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(safeName)}`
      );
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'no-store');
      const contentLen = upstreamResp.headers.get('content-length');
      if (contentLen && /^\d+$/.test(contentLen)) {
        res.setHeader('Content-Length', contentLen);
      }

      const nodeStream = Readable.fromWeb(upstreamResp.body as Parameters<typeof Readable.fromWeb>[0]);
      nodeStream.on('error', () => {
        if (!res.headersSent) {
          res.status(502).end();
        } else {
          res.end();
        }
      });
      nodeStream.pipe(res);
    } catch (err) {
      if (!res.headersSent) {
        res.status(502).json({
          success: false,
          error: err instanceof Error ? err.message : 'Download stream failed.',
        });
      }
    } finally {
      clearTimeout(timeout);
    }
  });

  // Video & stream download proxy (streams direct MP4s or remuxes HLS .m3u8 / DASH .mpd via ffmpeg to MP4)
  app.get('/api/download-video', requireTurnstileHumanOrAdmin, async (req, res) => {
    req.setTimeout(0);
    res.setTimeout(0);
    const rawUrl = String(req.query.url ?? '').trim();
    const requestedName = String(req.query.filename ?? '').trim();
    const rawKeyHex = String(req.query.key ?? '').trim().toLowerCase();
    const isProbe = String(req.query.probe ?? '') === '1';

    if (!rawUrl || rawUrl.length > 4096) {
      res.status(400).json({ success: false, error: 'Valid video URL is required.' });
      return;
    }

    if (/(?:youtube\.com|youtu\.be|vimeo\.com|drive\.google\.com)/i.test(rawUrl)) {
      res.status(400).json({
        success: false,
        error: 'Embedded YouTube/Vimeo/Drive web links cannot be directly downloaded as MP4.',
      });
      return;
    }

    if (rawUrl.startsWith('/uploads/') && !rawUrl.startsWith('//')) {
      const rel = rawUrl.slice('/uploads/'.length).split('?')[0].split('#')[0];
      let decodedRel = '';
      try {
        decodedRel = decodeURIComponent(rel);
      } catch {
        res.status(400).json({ success: false, error: 'Invalid upload file path.' });
        return;
      }
      const targetPath = path.resolve(uploadsRootDir, decodedRel);
      if (!targetPath.startsWith(uploadsRootDir + path.sep)) {
        res.status(403).json({ success: false, error: 'Access denied for requested file path.' });
        return;
      }
      if (!fs.existsSync(targetPath) || !fs.statSync(targetPath).isFile()) {
        res.status(404).json({ success: false, error: 'Video file not found.' });
        return;
      }
      if (isProbe) {
        res.json({ success: true, mode: 'direct' });
        return;
      }
      const ext = path.extname(targetPath) || '.mp4';
      const safeName = sanitizeAttachmentName(requestedName || path.basename(targetPath), ext);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.download(targetPath, safeName);
      return;
    }

    const connectController = new AbortController();
    const connectTimeout = setTimeout(() => connectController.abort(), 20000);

    const resolvedVideoRawUrl =
      rawUrl.startsWith('/api/sf/upstream/') && !rawUrl.startsWith('//')
        ? new URL(rawUrl.slice('/api/sf/upstream'.length), SF_UPSTREAM_ORIGIN).toString()
        : rawUrl;

    try {
      let currentUrl = await validateSafeDownloadUrl(resolvedVideoRawUrl);
      if (!currentUrl) {
        res.status(400).json({ success: false, error: 'Disallowed or invalid video URL.' });
        return;
      }

      let upstreamResp: Response | null = null;
      for (let hop = 0; hop < 4; hop++) {
        const resp = await fetch(currentUrl.toString(), {
          method: 'GET',
          redirect: 'manual',
          signal: connectController.signal,
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
            Accept: '*/*',
          },
        });
        if (resp.status >= 300 && resp.status < 400) {
          const loc = resp.headers.get('location');
          await resp.body?.cancel().catch(() => undefined);
          if (!loc) {
            res.status(502).json({ success: false, error: 'Broken redirect from video server.' });
            return;
          }
          const nextResolved = new URL(loc, currentUrl).toString();
          const validatedNext = await validateSafeDownloadUrl(nextResolved);
          if (!validatedNext) {
            res.status(400).json({ success: false, error: 'Disallowed video redirect target.' });
            return;
          }
          currentUrl = validatedNext;
          continue;
        }
        upstreamResp = resp;
        break;
      }

      clearTimeout(connectTimeout);

      if (!upstreamResp) {
        res.status(502).json({ success: false, error: 'Too many redirects from video server.' });
        return;
      }
      if (!upstreamResp.ok || !upstreamResp.body) {
        await upstreamResp.body?.cancel().catch(() => undefined);
        res.status(upstreamResp.status || 502).json({
          success: false,
          error: `Video server returned HTTP ${upstreamResp.status}.`,
        });
        return;
      }

      const contentType = (upstreamResp.headers.get('content-type') || '').toLowerCase();
      const lowerPath = currentUrl.pathname.toLowerCase();
      const isHls =
        lowerPath.endsWith('.m3u8') ||
        contentType.includes('mpegurl') ||
        contentType.includes('x-mpegurl');
      const isDash = lowerPath.endsWith('.mpd') || contentType.includes('dash+xml');

      if (isProbe) {
        await upstreamResp.body.cancel().catch(() => undefined);
        res.json({ success: true, mode: isHls || isDash ? 'ffmpeg' : 'direct' });
        return;
      }

      const urlLeaf = path.basename(currentUrl.pathname) || 'lecture-video';
      if (isHls || isDash) {
        let estimatedBytes = 0;
        let bestVariantUrl = '';
        if (isHls) {
          try {
            const manifestText = await upstreamResp.text();
            let bandwidthBps = 0;
            let totalDurationSec = 0;

            if (/#EXT-X-STREAM-INF/i.test(manifestText)) {
              const lines = manifestText.split(/\r?\n/);
              let bestBandwidth = 0;
              let bestUri = '';
              for (let i = 0; i < lines.length; i++) {
                const line = lines[i].trim();
                if (!line.startsWith('#EXT-X-STREAM-INF')) continue;
                const bwMatch = line.match(/BANDWIDTH=(\d+)/i);
                const bw = bwMatch ? Number(bwMatch[1]) : 0;
                for (let j = i + 1; j < lines.length; j++) {
                  const candidateUri = (lines[j] || '').trim();
                  if (!candidateUri) continue;
                  if (candidateUri.startsWith('#')) break;
                  if (bw >= bestBandwidth) {
                    bestBandwidth = bw;
                    bestUri = candidateUri;
                  }
                  break;
                }
              }
              bandwidthBps = bestBandwidth;
              if (bestUri) {
                try {
                  const variantCandidate = new URL(bestUri, currentUrl).toString();
                  const validatedVariant = await validateSafeDownloadUrl(variantCandidate);
                  if (validatedVariant) {
                    bestVariantUrl = validatedVariant.toString();
                    const varCtrl = new AbortController();
                    const varTimer = setTimeout(() => varCtrl.abort(), 3500);
                    try {
                      const varResp = await fetch(bestVariantUrl, {
                        method: 'GET',
                        signal: varCtrl.signal,
                        headers: {
                          'User-Agent':
                            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
                          Accept: '*/*',
                        },
                      });
                      if (varResp.ok) {
                        const varText = await varResp.text();
                        const extInfMatches = varText.matchAll(/#EXTINF:([\d.]+)/gi);
                        for (const m of extInfMatches) {
                          totalDurationSec += Number(m[1] || 0);
                        }
                      } else {
                        await varResp.body?.cancel().catch(() => undefined);
                      }
                    } finally {
                      clearTimeout(varTimer);
                    }
                  }
                } catch {
                  // fallback to unestimated stream
                }
              }
            } else {
              const extInfMatches = manifestText.matchAll(/#EXTINF:([\d.]+)/gi);
              for (const m of extInfMatches) {
                totalDurationSec += Number(m[1] || 0);
              }
            }

            if (totalDurationSec > 0) {
              const effectiveBps = bandwidthBps > 0 ? bandwidthBps * 1.1 : 1_200_000;
              estimatedBytes = Math.max(64 * 1024, Math.round((effectiveBps / 8) * totalDurationSec));
            }
          } catch {
            // fallback gracefully if manifest parse fails
          }
        } else {
          await upstreamResp.body.cancel().catch(() => undefined);
        }

        const safeName = sanitizeAttachmentName(
          requestedName.replace(/\.(m3u8|mpd)$/i, '') || urlLeaf.replace(/\.(m3u8|mpd)$/i, ''),
          '.mp4'
        ).replace(/\.(m3u8|mpd)$/i, '.mp4');
        const asciiFallback = safeName.replace(/[^\x20-\x7E]/g, '_').replace(/"/g, "'");
        const ffmpegInputUrl = bestVariantUrl || currentUrl.toString();
        const inputOrigin = (() => {
          try {
            return new URL(ffmpegInputUrl).origin;
          } catch {
            return currentUrl.origin;
          }
        })();

        let headersSent = false;
        let clientClosed = false;
        let activeFf: ReturnType<typeof spawn> | null = null;

        const sendHeadersIfNeeded = () => {
          if (headersSent || res.headersSent) return;
          headersSent = true;
          res.setHeader('Content-Type', 'video/mp4');
          res.setHeader(
            'Content-Disposition',
            `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(safeName)}`
          );
          res.setHeader('Access-Control-Expose-Headers', 'Content-Length, X-Estimated-Bytes');
          if (estimatedBytes > 0) {
            res.setHeader('X-Estimated-Bytes', String(estimatedBytes));
          }
          res.setHeader('X-Content-Type-Options', 'nosniff');
          res.setHeader('Cache-Control', 'no-store');
          res.flushHeaders?.();
        };

        res.on('drain', () => {
          activeFf?.stdout?.resume();
        });

        req.on('close', () => {
          clientClosed = true;
          if (activeFf && !activeFf.killed) activeFf.kill('SIGKILL');
        });

        const spawnFfmpeg = (includeAacBsf: boolean) => {
          if (clientClosed) return;
          const args: string[] = [
            '-hide_banner',
            '-loglevel',
            'error',
            '-y',
            '-protocol_whitelist',
            'file,http,https,httpproxy,tcp,tls,crypto,data',
            '-rw_timeout',
            '20000000',
            '-user_agent',
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
            '-headers',
            `Origin: ${inputOrigin}\r\nReferer: ${inputOrigin}/\r\n`,
            '-reconnect',
            '1',
            '-reconnect_streamed',
            '1',
            '-reconnect_delay_max',
            '3',
          ];
          if (/^[0-9a-f]{32}$/.test(rawKeyHex)) {
            args.push('-decryption_key', rawKeyHex);
          }
          args.push('-i', ffmpegInputUrl, '-c', 'copy');
          if (includeAacBsf && isHls) {
            args.push('-bsf:a', 'aac_adtstoasc');
          }
          args.push(
            '-movflags',
            'frag_keyframe+empty_moov+default_base_moof',
            '-f',
            'mp4',
            'pipe:1'
          );

          const ff = spawn('/usr/bin/ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
          activeFf = ff;
          let stderrText = '';

          ff.stdout.on('data', (chunk: Buffer) => {
            sendHeadersIfNeeded();
            if (!res.writableEnded) {
              const ok = res.write(chunk);
              if (!ok) ff.stdout.pause();
            }
          });
          ff.stderr.on('data', (d: Buffer) => {
            if (stderrText.length < 1500) stderrText += d.toString('utf8');
          });
          ff.on('error', (err) => {
            if (activeFf !== ff) return;
            if (!res.headersSent) {
              res.status(502).json({
                success: false,
                error: err.message || 'Failed to prepare video stream for download.',
              });
            } else if (!res.writableEnded) {
              res.end();
            }
          });
          ff.on('close', (code) => {
            if (activeFf !== ff) return;
            if (!res.headersSent && !clientClosed && includeAacBsf && isHls && code !== 0) {
              spawnFfmpeg(false);
              return;
            }
            if (!res.headersSent) {
              res.status(502).json({
                success: false,
                error: stderrText.trim() || `Could not download video stream (exit ${code ?? -1}).`,
              });
            } else if (!res.writableEnded) {
              res.end();
            }
          });
        };

        spawnFfmpeg(isHls);
        return;
      }

      // Direct video file download (MP4 / WebM / MKV / MOV)
      const extFromPath = path.extname(currentUrl.pathname);
      const inferredExt = /\.(mp4|mkv|webm|mov|m4v)$/i.test(extFromPath)
        ? extFromPath.toLowerCase()
        : contentType.includes('webm')
          ? '.webm'
          : '.mp4';
      const safeName = sanitizeAttachmentName(requestedName || urlLeaf, inferredExt);
      const asciiFallback = safeName.replace(/[^\x20-\x7E]/g, '_').replace(/"/g, "'");

      res.setHeader('Content-Type', contentType || 'video/mp4');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(safeName)}`
      );
      res.setHeader('Access-Control-Expose-Headers', 'Content-Length, X-Estimated-Bytes');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'no-store');
      const contentLen = upstreamResp.headers.get('content-length');
      if (contentLen && /^\d+$/.test(contentLen)) {
        res.setHeader('Content-Length', contentLen);
      }

      const nodeStream = Readable.fromWeb(upstreamResp.body as Parameters<typeof Readable.fromWeb>[0]);
      req.on('close', () => {
        nodeStream.destroy();
      });
      nodeStream.on('error', () => {
        if (!res.headersSent) {
          res.status(502).end();
        } else if (!res.writableEnded) {
          res.end();
        }
      });
      nodeStream.pipe(res);
    } catch (err) {
      clearTimeout(connectTimeout);
      if (!res.headersSent) {
        res.status(502).json({
          success: false,
          error: err instanceof Error ? err.message : 'Video download failed.',
        });
      }
    }
  });

  // Admin: Upload PDF Notes or Image Thumbnails for PW batches/chapters/lectures
  app.post('/api/pw/upload', (req, res) => {
    const pin = String(req.header('x-admin-pin') ?? '');
    if (pin !== ADMIN_PIN) {
      res.status(401).json({ success: false, error: 'Unauthorized admin session' });
      return;
    }

    const rawName = String(req.body?.fileName ?? 'file').trim();
    const mimeType = String(req.body?.mimeType ?? '').trim().toLowerCase();
    const rawBase64 = String(req.body?.dataBase64 ?? '').trim();

    const MIME_TO_EXT: Record<string, string> = {
      'application/pdf': '.pdf',
      'image/png': '.png',
      'image/jpeg': '.jpg',
      'image/jpg': '.jpg',
      'image/webp': '.webp',
      'image/gif': '.gif',
    };

    const allowedExt = MIME_TO_EXT[mimeType];
    if (!allowedExt) {
      res.status(400).json({
        success: false,
        error: 'Only PDF documents (.pdf) and PNG/JPG/WEBP/GIF images are supported.',
      });
      return;
    }

    const cleanedB64 = rawBase64.replace(/^data:[^;]+;base64,/i, '');
    if (!cleanedB64 || !/^[A-Za-z0-9+/=]+$/.test(cleanedB64)) {
      res.status(400).json({ success: false, error: 'Invalid file data payload.' });
      return;
    }

    const buffer = Buffer.from(cleanedB64, 'base64');
    if (buffer.length === 0 || buffer.length > 15 * 1024 * 1024) {
      res.status(400).json({ success: false, error: 'File size must be between 1 byte and 15 MB.' });
      return;
    }

    const baseStem = path
      .basename(rawName, path.extname(rawName))
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 48) || 'pw_asset';
    const safeFileName = `${Date.now()}_${crypto.randomBytes(4).toString('hex')}_${baseStem}${allowedExt}`;
    const targetPath = path.resolve(pwUploadDir, safeFileName);
    if (!targetPath.startsWith(pwUploadDir + path.sep)) {
      res.status(400).json({ success: false, error: 'Invalid upload path.' });
      return;
    }

    fs.writeFileSync(targetPath, buffer);
    res.json({
      success: true,
      url: `/uploads/pw/${safeFileName}`,
      fileName: safeFileName,
      bytes: buffer.length,
    });
  });

  // Cloudflare Turnstile verification endpoints (secret key stays strictly server-side)
  app.get('/api/turnstile/status', (req, res) => {
    const enabled = isTurnstileGateEnabled();
    const session = enabled ? readTurnstileSessionFromRequest(req) : null;
    const diag = getTurnstileConfigDiagnosis();
    const currentHost = normalizeHostname(
      String(req.header('x-forwarded-host') || req.header('host') || '').split(',')[0] || ''
    );
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      success: true,
      enabled,
      verified: enabled ? Boolean(session) : true,
      expiresAtMs: enabled ? session?.expiresAtMs || 0 : 0,
      siteKey: getTurnstileSiteKey(),
      configured: diag.configured,
      configIssue: diag.issue,
      currentHost,
      authorizedHostnames: getAuthorizedTurnstileHostnames(req),
    });
  });

  app.post('/api/turnstile/verify', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!isAllowedSameOriginPost(req)) {
      res.status(403).json({
        success: false,
        verified: false,
        error: 'Disallowed request origin for verification.',
      });
      return;
    }

    const token = String(req.body?.token ?? '').trim();
    if (!token || token.length < 10 || token.length > 4096) {
      res.status(400).json({
        success: false,
        verified: false,
        error: 'Verification token is missing or invalid. Please retry the challenge.',
      });
      return;
    }

    const diag = getTurnstileConfigDiagnosis();
    const secretKey = diag.secretKey;
    if (!secretKey) {
      res.status(503).json({
        success: false,
        verified: false,
        errorCodes: [diag.issue === 'secret_equals_site_key' ? 'invalid-input-secret' : 'missing-input-secret'],
        error:
          diag.issue === 'secret_equals_site_key'
            ? 'Server TURNSTILE_SECRET_KEY is currently set to the public Site Key. Update TURNSTILE_SECRET_KEY in Settings -> Secrets to your Cloudflare Secret Key.'
            : 'Cloudflare Turnstile Secret Key is not configured on the server.',
      });
      return;
    }

    const clientIpRaw = String(
      req.header('cf-connecting-ip') || req.header('x-forwarded-for')?.split(',')[0] || req.ip || ''
    )
      .trim()
      .replace(/^::ffff:/i, '');
    const bodyParams = new URLSearchParams();
    bodyParams.set('secret', secretKey);
    bodyParams.set('response', token);
    if (clientIpRaw && net.isIP(clientIpRaw) && !isPrivateOrReservedIp(clientIpRaw)) {
      bodyParams.set('remoteip', clientIpRaw);
    }
    bodyParams.set('idempotency_key', crypto.randomUUID());

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    try {
      const cfResp = await fetch(CLOUDFLARE_SITEVERIFY_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: bodyParams.toString(),
        signal: controller.signal,
      });

      if (!cfResp.ok && cfResp.status >= 500) {
        res.status(502).json({
          success: false,
          verified: false,
          error: `Cloudflare verification service returned HTTP ${cfResp.status}. Please retry.`,
        });
        return;
      }

      let cfJson: {
        success?: boolean;
        'error-codes'?: string[];
        challenge_ts?: string;
        hostname?: string;
      } | null = null;
      try {
        cfJson = (await cfResp.json()) as {
          success?: boolean;
          'error-codes'?: string[];
          challenge_ts?: string;
          hostname?: string;
        };
      } catch {
        res.status(502).json({
          success: false,
          verified: false,
          error: 'Invalid response received from Cloudflare Siteverify. Please retry.',
        });
        return;
      }

      if (cfJson?.success !== true) {
        const codes = Array.isArray(cfJson?.['error-codes'])
          ? cfJson['error-codes'].filter((c) => typeof c === 'string')
          : [];
        const hasExpired = codes.includes('timeout-or-duplicate');
        const hasInvalidToken = codes.includes('invalid-input-response');
        const hasConfigIssue = codes.includes('invalid-input-secret') || codes.includes('missing-input-secret');
        const friendlyError = hasConfigIssue
          ? 'Server verification key configuration was rejected by Cloudflare. Ensure TURNSTILE_SECRET_KEY in Settings -> Secrets matches your Cloudflare Secret Key.'
          : hasExpired
            ? 'Verification expired or already used. Please complete the challenge again.'
            : hasInvalidToken
              ? 'Human verification could not be confirmed. Please retry.'
              : 'Human verification failed. Please retry.';

        res.setHeader('Set-Cookie', buildNamedCookieString(req, TURNSTILE_COOKIE_NAME, '', 0));
        res.status(403).json({
          success: false,
          verified: false,
          errorCodes: codes,
          error: friendlyError,
        });
        return;
      }

      const verifiedHostname = normalizeHostname(String(cfJson.hostname || ''));
      if (verifiedHostname && !isAuthorizedTurnstileHostname(verifiedHostname, req)) {
        res.setHeader('Set-Cookie', buildNamedCookieString(req, TURNSTILE_COOKIE_NAME, '', 0));
        res.status(403).json({
          success: false,
          verified: false,
          errorCodes: ['hostname-mismatch'],
          error: `Verification token issued for unauthorized hostname "${verifiedHostname}".`,
        });
        return;
      }

      const expiresAtMs = Date.now() + TURNSTILE_SESSION_TTL_MS;
      const sessionCookie = signTurnstileSessionToken(req, expiresAtMs);
      res.setHeader(
        'Set-Cookie',
        buildNamedCookieString(
          req,
          TURNSTILE_COOKIE_NAME,
          sessionCookie,
          Math.floor(TURNSTILE_SESSION_TTL_MS / 1000)
        )
      );
      res.json({
        success: true,
        verified: true,
        expiresAtMs,
        hostname: verifiedHostname || undefined,
      });
    } catch {
      res.status(504).json({
        success: false,
        verified: false,
        error: 'Could not reach Cloudflare verification servers. Please check connection and retry.',
      });
    } finally {
      clearTimeout(timeout);
    }
  });

  app.post('/api/turnstile/logout', (req, res) => {
    if (!isAllowedSameOriginPost(req)) {
      res.status(403).json({ success: false, error: 'Disallowed request origin.' });
      return;
    }
    res.setHeader('Set-Cookie', buildNamedCookieString(req, TURNSTILE_COOKIE_NAME, '', 0));
    res.json({ success: true, verified: false });
  });

  app.get('/api/config', (_req, res) => {
    const config = readConfig();
    res.json(config);
  });

  app.post('/api/admin/verify', (req, res) => {
    const pin = String(req.body?.pin ?? '');
    if (isBlockedCr7Password(pin)) {
      res.status(401).json({ ok: false, error: 'This password is disabled.' });
      return;
    }
    if (pin === ADMIN_PIN) {
      const token = signAdminSessionToken(req);
      res.setHeader('Set-Cookie', buildNamedCookieString(req, ADMIN_SESSION_COOKIE_NAME, token, 12 * 3600));
      res.json({ ok: true });
      return;
    }
    res.status(401).json({ ok: false, error: 'Incorrect password' });
  });

  app.put('/api/config', (req, res) => {
    const pin = String(req.header('x-admin-pin') ?? '');
    if (pin !== ADMIN_PIN) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const saved = writeConfig(req.body as PortalConfig);
    res.json(saved);
  });

  // Public PW Batches catalog proxy — strictly CBSE Class 9th & Class 10th batches with pagination (10 per page default)
  app.get('/api/pw/batches', requireTurnstileHumanOrAdmin, async (req, res) => {
    try {
      const q = String(req.query.q ?? '').trim().toLowerCase();
      const cls = String(req.query.cls ?? '').trim();
      const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
      const limit = Math.min(Math.max(Number(req.query.limit ?? 10) || 10, 1), 500);
      const requestedPage = Math.max(Number(req.query.page ?? 0) || 0, 0);
      const offset =
        requestedPage > 0
          ? (requestedPage - 1) * limit
          : Math.max(Number(req.query.offset ?? 0) || 0, 0);

      const all = await loadPwBatchesCatalog(forceRefresh);
      const class910Only = all.filter((b) => b.targetClass !== null);
      const class9Total = class910Only.filter(
        (b) => b.targetClass === '9' || b.targetClass === '9,10'
      ).length;
      const class10Total = class910Only.filter(
        (b) => b.targetClass === '10' || b.targetClass === '9,10'
      ).length;

      const filtered = class910Only.filter((b) => {
        if (cls === '9' && b.targetClass !== '9' && b.targetClass !== '9,10') return false;
        if (cls === '10' && b.targetClass !== '10' && b.targetClass !== '9,10') return false;
        if (q) {
          const n = b.name.toLowerCase();
          if (!n.includes(q) && !b.byName.toLowerCase().includes(q)) return false;
        }
        return true;
      });

      filtered.sort((a, b) => {
        const aP45 = isClass10Project45Batch(a) ? 0 : 1;
        const bP45 = isClass10Project45Batch(b) ? 0 : 1;
        return aP45 - bP45;
      });

      const pageSlice = await enrichPwBatchesFromPeedablu(filtered.slice(offset, offset + limit));
      const totalPages = Math.max(1, Math.ceil(filtered.length / limit));
      const currentPage = Math.min(totalPages, Math.floor(offset / limit) + 1);

      res.json({
        success: true,
        total: filtered.length,
        page: currentPage,
        limit,
        totalPages,
        allClass910Total: class910Only.length,
        class9Total,
        class10Total,
        updatedAt: cachedBatchesAt,
        apiSource: lastBatchesCatalogSource,
        v2BaseUrl: readSavedPwV2BaseUrl(),
        v2WafBlocked: lastBatchesV2WafBlocked,
        batches: pageSlice,
      });
    } catch (err) {
      res.status(502).json({
        success: false,
        error: err instanceof Error ? err.message : 'Failed to load batches catalog',
      });
    }
  });

  // Public PW Batch Details proxy (pww.peedablu.com v3 -> v2 -> penpencil v3 -> companion fallback)
  app.get('/api/pw/batch/:batchId/details', requireTurnstileHumanOrAdmin, async (req, res) => {
    const batchId = String(req.params.batchId ?? '').trim();
    if (!VALID_PW_ID_RX.test(batchId)) {
      res.status(400).json({ success: false, error: 'Invalid batchId' });
      return;
    }
    const detailsRes = await fetchPwV2WithFallback({
      peedabluPath: `/api/pw/v3/batches/${encodeURIComponent(batchId)}/details`,
      preferPeedablu: true,
      v2Path: `/batches/${encodeURIComponent(batchId)}/details`,
      penpencilPath: `/v3/batches/${encodeURIComponent(batchId)}/details`,
      pwxPath: `/api.php/batch/${encodeURIComponent(batchId)}/details`,
      extraHeaders: resolvePwAuthHeaders(),
    });
    if (!detailsRes.ok || !detailsRes.json || Array.isArray(detailsRes.json)) {
      res.status(detailsRes.status || 502).json({
        success: false,
        v2BaseUrl: readSavedPwV2BaseUrl(),
        v2WafBlocked: detailsRes.v2WafBlocked,
        authRequired: detailsRes.status === 401,
        permissionDenied: detailsRes.status === 403,
        error: detailsRes.error || 'Failed to fetch batch details',
      });
      return;
    }
    const data = (detailsRes.json.data || detailsRes.json) as Record<string, unknown> | undefined;
    if (!data || (!data._id && !data.subjects && !data.name && !data.batchName)) {
      res.status(404).json({ success: false, error: 'Batch details not found' });
      return;
    }
    const cardFiles = (data.config as Record<string, unknown> | undefined)?.card as
      | Record<string, unknown>
      | undefined;
    const firstFileUrl = Array.isArray(cardFiles?.files)
      ? extractSafeHttpUrl((cardFiles?.files[0] as Record<string, unknown> | undefined)?.url)
      : '';
    const subjectsRaw = Array.isArray(data.subjects) ? data.subjects : [];
    const subjects = subjectsRaw
      .map((s, idx) => {
        if (!s || typeof s !== 'object') return null;
        const sub = s as Record<string, unknown>;
        const sid = String(sub._id || sub.subjectId || '').trim();
        if (!VALID_PW_ID_RX.test(sid)) return null;
        const imgObj = sub.imageId as Record<string, unknown> | undefined;
        const imageUrl =
          imgObj?.key
            ? extractSafeHttpUrl(`${String(imgObj.baseUrl || 'https://static.pw.live/')}${String(imgObj.key)}`)
            : extractSafeHttpUrl(sub.imageUrl);
        const fileObj = sub.fileId as Record<string, unknown> | undefined;
        const fileUrl =
          fileObj?.key
            ? extractSafeHttpUrl(`${String(fileObj.baseUrl || 'https://static.pw.live/')}${String(fileObj.key)}`)
            : extractSafeHttpUrl(sub.fileUrl);
        const teachersRaw = Array.isArray(sub.teacherIds) ? sub.teacherIds : [];
        const teacherName = teachersRaw
          .slice(0, 3)
          .map((t) => {
            if (!t || typeof t !== 'object') return '';
            const tr = t as Record<string, unknown>;
            return `${String(tr.firstName || '').trim()} ${String(tr.lastName || '').trim()}`.trim();
          })
          .filter(Boolean)
          .join(', ')
          .slice(0, 200);
        return {
          subjectId: sid,
          name: String(sub.subject || sub.name || 'Subject').slice(0, 160),
          slug: String(sub.slug || '').slice(0, 200),
          imageUrl,
          fileUrl,
          teacherName,
          lectureCount: Number(sub.lectureCount ?? 0) || 0,
          tagCount: Number(sub.tagCount ?? 0) || 0,
          isResources: Boolean(sub.isResources),
          orderIndex: idx,
        };
      })
      .filter(Boolean);

    const detailsName = String(data.batchName || data.name || 'Batch').slice(0, 200);
    const detailsBy = String(data.byName || '').slice(0, 240);
    const detailsLang = String(data.language || '').slice(0, 60);
    const detailsBoard = String(data.board || (cardFiles?.examTarget as string | undefined) || '').slice(0, 80);
    const rawCls = String(data.class || (cardFiles?.target as string | undefined) || '').slice(0, 60);
    const clsTag = classifyPwClass9Or10({
      name: detailsName,
      byName: detailsBy,
      className: rawCls,
      slug: String(data.slug || ''),
      language: detailsLang,
      board: detailsBoard,
    });
    const normalizedClsName =
      clsTag === '9,10'
        ? 'Class 9th & 10th'
        : clsTag === '10'
          ? 'Class 10th'
          : clsTag === '9'
            ? 'Class 9th'
            : rawCls;

    res.json({
      success: true,
      apiSource: detailsRes.source,
      v2BaseUrl: readSavedPwV2BaseUrl(),
      v2WafBlocked: detailsRes.v2WafBlocked,
      isCbse: clsTag !== null,
      board: detailsBoard,
      batch: {
        id: batchId,
        name: detailsName,
        byName: detailsBy,
        previewImage: firstFileUrl || extractSafeHttpUrl(data.previewImage),
        startDate: String(data.startDate || '').slice(0, 60),
        endDate: String(data.endDate || '').slice(0, 60),
        language: detailsLang,
        className: normalizedClsName,
        batchCode: String(data.batchCode || '').slice(0, 80),
      },
      subjects,
    });
  });

  function combineSafeMediaUrl(rawUrl: unknown, rawBaseUrl: unknown): string {
    const direct = extractSafeHttpUrl(rawUrl);
    if (direct) return direct;
    const base = extractSafeHttpUrl(rawBaseUrl);
    const rel = typeof rawUrl === 'string' ? rawUrl.trim() : '';
    if (!base || !rel) return '';
    try {
      const resolved = rel.startsWith('?')
        ? `${base.split('?')[0]}${rel}`
        : new URL(rel, base).toString();
      return extractSafeHttpUrl(resolved);
    } catch {
      return '';
    }
  }

  // Unified PW video stream resolver (primary: https://pww.peedablu.com/api/resolve/video-url-details; authorized fallback: video.php / play.php)
  async function resolvePwVideoStream(opts: {
    batchId: string;
    subjectId: string;
    childId: string;
    videoId?: string;
    findKey?: string;
    type?: string;
    videoContainerType?: string;
    authToken?: string;
  }): Promise<{
    ok: boolean;
    status: number;
    authRequired: boolean;
    permissionDenied?: boolean;
    streamUrl: string;
    directUrl: string;
    signedUrl: string;
    baseUrl: string;
    urlType: string;
    videoContainer: string;
    session: Record<string, unknown> | null;
    dataFrom: string;
    clearKeysJson: string;
    drmToken: string;
    signatureExpireAt: number;
    vid: string;
    topic: string;
    thumbnail: string;
    duration: string;
    raw?: Record<string, unknown> | null;
    error?: string;
  }> {
    const {
      batchId,
      subjectId,
      childId,
      videoId,
      findKey,
      type = 'BATCHES',
      videoContainerType = 'DASH',
      authToken,
    } = opts;
    const authHeaders = resolvePwAuthHeaders(authToken);
    const effectiveVideoId = (videoId || findKey || childId).trim();
    const effectiveFindKey = (findKey || videoId || childId).trim();
    const safeType = type === 'BATCHES' ? 'BATCHES' : 'BATCHES';
    const safeContainer = ['DASH', 'HLS', 'MP4'].includes(String(videoContainerType).toUpperCase())
      ? String(videoContainerType).toUpperCase()
      : 'DASH';

    // 1. Primary authorized endpoint: https://pww.peedablu.com/api/resolve/video-url-details
    const resolveQs = new URLSearchParams({
      batchId,
      subjectId,
      childId,
      videoId: effectiveVideoId,
      type: safeType,
      videoContainerType: safeContainer,
    });
    const pdRes = await fetchPeedabluJson(
      `/api/resolve/video-url-details?${resolveQs.toString()}`,
      9000,
      authHeaders
    );
    const pdJson = pdRes.json && !Array.isArray(pdRes.json) ? (pdRes.json as Record<string, unknown>) : null;
    const pdInner =
      pdJson?.data && typeof pdJson.data === 'object' && !Array.isArray(pdJson.data)
        ? (pdJson.data as Record<string, unknown>)
        : {};
    const pdBaseUrl = extractSafeHttpUrl(pdJson?.baseUrl || pdInner.baseUrl);
    const pdFullUrl =
      combineSafeMediaUrl(pdJson?.url || pdInner.url, pdBaseUrl) ||
      combineSafeMediaUrl(pdJson?.signedUrl || pdInner.signedUrl, pdBaseUrl);
    const pdMsg = String(pdJson?.message || pdInner.message || pdRes.error || '').trim();
    const pdSession =
      pdJson?.session && typeof pdJson.session === 'object' && !Array.isArray(pdJson.session)
        ? (pdJson.session as Record<string, unknown>)
        : pdInner.session && typeof pdInner.session === 'object' && !Array.isArray(pdInner.session)
          ? (pdInner.session as Record<string, unknown>)
          : null;
    const pdSigExp =
      Number(
        pdJson?.signatureExpireAt ||
          pdInner.signatureExpireAt ||
          pdSession?.signatureExpireAt ||
          0
      ) || 0;
    const pdUrlType = String(pdJson?.urlType || pdInner.urlType || '').slice(0, 60);
    const pdVideoContainer = String(
      pdJson?.videoContainer || pdInner.videoContainer || safeContainer
    ).slice(0, 32);
    const pdDataFrom = String(pdJson?.dataFrom || pdInner.dataFrom || 'pww.peedablu.com').slice(0, 80);

    if (pdRes.ok && pdJson?.success === true && pdFullUrl) {
      let clearKeysObj: Record<string, string> | null =
        pdJson.clearKeys && typeof pdJson.clearKeys === 'object'
          ? (pdJson.clearKeys as Record<string, string>)
          : pdInner.clearKeys && typeof pdInner.clearKeys === 'object'
            ? (pdInner.clearKeys as Record<string, string>)
            : null;
      if (!clearKeysObj) {
        const ckRaw = String(pdJson.clearkey || pdInner.clearkey || '').trim();
        const ckParts = ckRaw.split(':');
        if (ckParts.length === 2 && ckParts[0] && ckParts[1]) {
          clearKeysObj = {
            [ckParts[0].trim().toLowerCase().replace(/-/g, '')]: ckParts[1].trim().toLowerCase().replace(/-/g, ''),
          };
        }
      }
      const clearKeysJson = clearKeysObj ? JSON.stringify(clearKeysObj).slice(0, 2048) : '';
      const rawSignedParam =
        typeof (pdJson.signedUrl || pdInner.signedUrl) === 'string'
          ? String(pdJson.signedUrl || pdInner.signedUrl).slice(0, 4096)
          : pdFullUrl;

      return {
        ok: true,
        status: 200,
        authRequired: false,
        streamUrl: pdFullUrl,
        directUrl: pdBaseUrl || pdFullUrl,
        signedUrl: rawSignedParam,
        baseUrl: pdBaseUrl || pdFullUrl,
        urlType: pdUrlType,
        videoContainer: pdVideoContainer,
        session: pdSession,
        dataFrom: pdDataFrom,
        clearKeysJson,
        drmToken: String(pdJson.drmToken || pdInner.drmToken || '').slice(0, 2048),
        signatureExpireAt: pdSigExp,
        vid: effectiveVideoId.slice(0, 128),
        topic: String(pdJson.topic || pdInner.topic || '').slice(0, 240),
        thumbnail: extractSafeHttpUrl(pdJson.thumbnail || pdInner.thumbnail),
        duration: String(pdJson.duration || pdInner.duration || '').slice(0, 40),
        raw: {
          success: true,
          url: pdFullUrl,
          baseUrl: pdBaseUrl || pdFullUrl,
          signedUrl: rawSignedParam,
          urlType: pdUrlType,
          videoContainer: pdVideoContainer,
          session: pdSession,
          signatureExpireAt: pdSigExp,
          dataFrom: pdDataFrom,
          streamUrl: pdFullUrl,
          directUrl: pdBaseUrl || pdFullUrl,
          data: {
            url: pdFullUrl,
            baseUrl: pdBaseUrl || pdFullUrl,
            urlType: pdUrlType,
            videoContainer: pdVideoContainer,
            session: pdSession,
            signatureExpireAt: pdSigExp,
            dataFrom: pdDataFrom,
            streamUrl: pdFullUrl,
            directUrl: pdBaseUrl || pdFullUrl,
            signedUrl: rawSignedParam,
            ...(clearKeysObj ? { clearKeys: clearKeysObj } : {}),
          },
        },
      };
    }

    // Respect enrollment, access permissions & DRM rules if upstream explicitly refuses authorization/enrollment
    const isExplicitPermissionDenied =
      pdRes.status === 401 ||
      pdRes.status === 403 ||
      /not enrolled|enrollment|forbidden|access denied|drm|subscription|purchase required/i.test(pdMsg);
    if (isExplicitPermissionDenied) {
      return {
        ok: false,
        status: pdRes.status === 401 ? 401 : 403,
        authRequired: pdRes.status === 401,
        permissionDenied: pdRes.status === 403,
        streamUrl: '',
        directUrl: '',
        signedUrl: '',
        baseUrl: pdBaseUrl,
        urlType: pdUrlType,
        videoContainer: pdVideoContainer,
        session: pdSession,
        dataFrom: pdDataFrom,
        clearKeysJson: '',
        drmToken: '',
        signatureExpireAt: 0,
        vid: effectiveVideoId.slice(0, 128),
        topic: '',
        thumbnail: '',
        duration: '',
        raw: pdJson,
        error:
          pdMsg ||
          (pdRes.status === 401
            ? 'Authorization required (401) by pww.peedablu.com to resolve this lecture.'
            : 'Access restricted (403) — enrollment or DRM permission denied by upstream API.'),
      };
    }

    // 2. Authorized fallback to video.php when resolve/video-url-details is unavailable (e.g. 404/network/missing endpoint)
    if (effectiveFindKey) {
      const vqs = new URLSearchParams({
        batchId,
        subjectId,
        findKey: effectiveFindKey,
      });
      const vRes = await fetchUpstreamJson(`/video.php?${vqs.toString()}`, 7000, authHeaders);
      const vj = vRes.json && !Array.isArray(vRes.json) ? (vRes.json as Record<string, unknown>) : null;
      const vInner =
        vj?.data && typeof vj.data === 'object' && !Array.isArray(vj.data)
          ? (vj.data as Record<string, unknown>)
          : {};
      const vUrl = extractSafeHttpUrl(
        vj?.video_url || vj?.streamUrl || vj?.url || vInner.video_url || vInner.streamUrl || vInner.url
      );
      if (vRes.ok && vUrl && (!vj?.status || Number(vj.status) === 200)) {
        const direct = extractSafeHttpUrl(vj?.directUrl || vInner.directUrl) || vUrl;
        const signed = extractSafeHttpUrl(vj?.signedUrl || vInner.signedUrl) || vUrl;
        let clearKeysObj: Record<string, string> | null =
          vInner.clearKeys && typeof vInner.clearKeys === 'object'
            ? (vInner.clearKeys as Record<string, string>)
            : vj?.clearKeys && typeof vj.clearKeys === 'object'
              ? (vj.clearKeys as Record<string, string>)
              : null;
        if (!clearKeysObj) {
          const kid = String(vj?.key_id || vInner.key_id || '').trim().toLowerCase().replace(/-/g, '');
          const key = String(vj?.key || vInner.key || '').trim().toLowerCase().replace(/-/g, '');
          if (kid && key) {
            clearKeysObj = { [kid]: key };
          }
        }
        const clearKeysJson = clearKeysObj ? JSON.stringify(clearKeysObj).slice(0, 2048) : '';
        return {
          ok: true,
          status: 200,
          authRequired: false,
          streamUrl: vUrl,
          directUrl: direct,
          signedUrl: signed,
          baseUrl: direct,
          urlType: 'penpencilvdo',
          videoContainer: vUrl.includes('.m3u8') ? 'HLS' : 'DASH',
          session: null,
          dataFrom: 'pwx_video_fallback',
          clearKeysJson,
          drmToken: String(vj?.drmToken || vInner.drmToken || '').slice(0, 2048),
          signatureExpireAt: Number(vj?.signatureExpireAt || vInner.signatureExpireAt || 0) || 0,
          vid: String(vj?.vid || vInner.vid || effectiveFindKey).slice(0, 128),
          topic: String(vj?.topic || vInner.topic || '').slice(0, 240),
          thumbnail: extractSafeHttpUrl(vj?.thumbnail || vInner.thumbnail),
          duration: String(vj?.duration || vInner.duration || '').slice(0, 40),
          raw: {
            success: true,
            url: vUrl,
            baseUrl: direct,
            urlType: 'penpencilvdo',
            videoContainer: vUrl.includes('.m3u8') ? 'HLS' : 'DASH',
            session: null,
            signatureExpireAt: Number(vj?.signatureExpireAt || vInner.signatureExpireAt || 0) || 0,
            dataFrom: 'pwx_video_fallback',
            streamUrl: vUrl,
            directUrl: direct,
            signedUrl: signed,
            data: {
              streamUrl: vUrl,
              directUrl: direct,
              signedUrl: signed,
              ...(clearKeysObj ? { clearKeys: clearKeysObj } : {}),
            },
          },
        };
      }
    }

    // 3. Final authorized fallback to play.php
    const pqs = new URLSearchParams({ batchId, subjectId, childId });
    const playRes = await fetchUpstreamJson(`/play.php?${pqs.toString()}`, 8000, authHeaders);
    const pj = playRes.json && !Array.isArray(playRes.json) ? (playRes.json as Record<string, unknown>) : null;
    const nested =
      pj?.data && typeof pj.data === 'object' && !Array.isArray(pj.data)
        ? (pj.data as Record<string, unknown>)
        : {};
    const streamUrl = extractSafeHttpUrl(pj?.streamUrl || nested.streamUrl);
    const directUrl = extractSafeHttpUrl(pj?.directUrl || nested.directUrl);
    const signedUrl = extractSafeHttpUrl(pj?.signedUrl || nested.signedUrl);
    const primaryUrl = extractSafeHttpUrl(pj?.url || nested.url) || streamUrl || directUrl || signedUrl;

    if (playRes.ok && pj?.success === true && primaryUrl) {
      const clearKeysObj =
        nested.clearKeys && typeof nested.clearKeys === 'object' ? nested.clearKeys : null;
      return {
        ok: true,
        status: 200,
        authRequired: false,
        streamUrl: streamUrl || primaryUrl,
        directUrl: directUrl || primaryUrl,
        signedUrl: signedUrl || primaryUrl,
        baseUrl: directUrl || primaryUrl,
        urlType: String(pj?.urlType || nested.urlType || 'penpencilvdo').slice(0, 60),
        videoContainer: String(
          pj?.videoContainer ||
            nested.videoContainer ||
            (primaryUrl.includes('.m3u8') ? 'HLS' : primaryUrl.includes('.mpd') ? 'DASH' : 'MP4')
        ).slice(0, 32),
        session: null,
        dataFrom: 'pwx_play_fallback',
        clearKeysJson: clearKeysObj ? JSON.stringify(clearKeysObj).slice(0, 2048) : '',
        drmToken: String(nested.drmToken || '').slice(0, 2048),
        signatureExpireAt: Number(pj.signatureExpireAt || nested.signatureExpireAt || 0) || 0,
        vid: String(pj.vid || nested.vid || childId).slice(0, 128),
        topic: String(pj.topic || nested.topic || '').slice(0, 240),
        thumbnail: extractSafeHttpUrl(pj.thumbnail || nested.thumbnail),
        duration: String(pj.duration || nested.duration || '').slice(0, 40),
        raw: {
          ...pj,
          url: streamUrl || primaryUrl,
          baseUrl: directUrl || primaryUrl,
          urlType: String(pj?.urlType || nested.urlType || 'penpencilvdo').slice(0, 60),
          videoContainer: String(
            pj?.videoContainer ||
              nested.videoContainer ||
              (primaryUrl.includes('.m3u8') ? 'HLS' : primaryUrl.includes('.mpd') ? 'DASH' : 'MP4')
          ).slice(0, 32),
          session: null,
          dataFrom: 'pwx_play_fallback',
        },
      };
    }

    const nestedMsg = String(nested.message || '');
    const isAuthErr =
      playRes.status === 401 ||
      pj?.status === 401 ||
      /unauthorized|unauthorised|invalid access token/i.test(nestedMsg);

    return {
      ok: false,
      status: isAuthErr ? 401 : pdRes.status || playRes.status || 502,
      authRequired: isAuthErr,
      streamUrl: '',
      directUrl: '',
      signedUrl: '',
      baseUrl: pdBaseUrl,
      urlType: pdUrlType,
      videoContainer: pdVideoContainer,
      session: pdSession,
      dataFrom: pdDataFrom,
      clearKeysJson: '',
      drmToken: '',
      signatureExpireAt: 0,
      vid: '',
      topic: '',
      thumbnail: '',
      duration: '',
      raw: pdJson || pj,
      error: isAuthErr
        ? 'Upstream PW video token expired (401). Set an active PW Auth Token in Admin Panel -> PW API.'
        : pdMsg || nestedMsg || (typeof pj?.message === 'string' ? pj.message : '') || playRes.error || 'Failed to resolve video stream',
    };
  }

  async function resolveScheduleAttachmentUrls(opts: {
    batchId: string;
    subjectId: string;
    scheduleId: string;
    authToken?: string;
  }): Promise<Array<{ topic: string; url: string }>> {
    const { batchId, subjectId, scheduleId, authToken } = opts;
    if (!VALID_PW_ID_RX.test(scheduleId)) return [];
    const authHeaders = resolvePwAuthHeaders(authToken);
    const res = await fetchPwV2WithFallback({
      peedabluPath: `/api/pw/v1/batches/${encodeURIComponent(batchId)}/subject/${encodeURIComponent(subjectId)}/schedule/${encodeURIComponent(scheduleId)}`,
      preferPeedablu: true,
      v2Path: `/batches/${encodeURIComponent(batchId)}/subject/${encodeURIComponent(subjectId)}/schedule/${encodeURIComponent(scheduleId)}`,
      penpencilPath: `/v1/batches/${encodeURIComponent(batchId)}/subject/${encodeURIComponent(subjectId)}/schedule/${encodeURIComponent(scheduleId)}`,
      requireAuthForPenpencil: true,
      pwxPath: `/api.php/batch/${encodeURIComponent(batchId)}/subject/${encodeURIComponent(subjectId)}/schedule/${encodeURIComponent(scheduleId)}`,
      timeoutMs: 10000,
      extraHeaders: authHeaders,
    });
    if (!res.ok || !res.json || Array.isArray(res.json)) return [];
    const d = (res.json.data && typeof res.json.data === 'object'
      ? res.json.data
      : res.json) as Record<string, unknown>;
    const out: Array<{ topic: string; url: string }> = [];

    if (Array.isArray(d.homeworkIds)) {
      for (const hw of d.homeworkIds as Array<Record<string, unknown>>) {
        const hwAttArr = Array.isArray(hw.attachmentIds) ? (hw.attachmentIds as Array<Record<string, unknown>>) : [];
        for (const att of hwAttArr) {
          const url = att?.key
            ? extractSafeHttpUrl(`${String(att.baseUrl || 'https://static.pw.live/')}${String(att.key)}`)
            : extractSafeHttpUrl(att?.url);
          if (url) {
            out.push({ topic: String(hw.topic || att.name || 'Class Notes').slice(0, 240), url });
          }
        }
      }
    }
    if (out.length === 0 && d.baseUrl && d.key) {
      const url = extractSafeHttpUrl(`${String(d.baseUrl)}${String(d.key)}`);
      if (url) out.push({ topic: String(d.topic || 'Study Material').slice(0, 240), url });
    }
    const attDet = d.attachmentDetails as Record<string, unknown> | undefined;
    if (out.length === 0 && attDet?.baseUrl && attDet?.key) {
      const url = extractSafeHttpUrl(`${String(attDet.baseUrl)}${String(attDet.key)}`);
      if (url) out.push({ topic: String(d.topic || 'Study Material').slice(0, 240), url });
    }
    if (out.length === 0 && d.url) {
      const url = extractSafeHttpUrl(d.url);
      if (url) out.push({ topic: String(d.topic || 'Study Material').slice(0, 240), url });
    }
    return out;
  }

  async function processPwSubjectTopicsAndRawContents(opts: {
    batchId: string;
    subjectId: string;
    topics: Array<Record<string, unknown>>;
    rawTopicContents: Array<{
      chapterId: string;
      chapterName: string;
      contentType: 'video' | 'note' | 'dpp' | 'other';
      items: Array<Record<string, unknown>>;
    }>;
    authToken?: string;
    resolveVideoStreams?: boolean;
  }): Promise<{
    chapters: PwSubjectContentCacheEntry['chapters'];
    contents: PwSubjectContentCacheEntry['contents'];
    failedItems: PwSubjectContentCacheEntry['failedItems'];
    notes: string[];
  }> {
    const {
      batchId,
      subjectId,
      topics,
      rawTopicContents,
      authToken,
      resolveVideoStreams = false,
    } = opts;

    const rawChapters: PwSubjectContentCacheEntry['chapters'] = topics.map((t, idx) => {
      const chIdRaw = String(t._id || t.slug || `ch-${idx + 1}`).trim();
      const chId = VALID_PW_ID_RX.test(chIdRaw) ? chIdRaw : `ch-${idx + 1}`;
      const chName = String(t.name || t.topic || `Chapter ${idx + 1}`).slice(0, 200);
      return {
        batchId,
        subjectId,
        chapterId: chId,
        name: chName,
        orderIndex: idx,
      };
    });

    const contents: PwSubjectContentCacheEntry['contents'] = [];
    const failedItems: PwSubjectContentCacheEntry['failedItems'] = [];
    const notes: string[] = [];
    const seenContentIds = new Set<string>();
    const pendingScheduleResolutions: Array<{
      rawItem: Record<string, unknown>;
      contentType: 'note' | 'dpp';
      chId: string;
      chName: string;
      orderIdx: number;
      scheduleId: string;
      title: string;
    }> = [];

    for (const bucket of rawTopicContents) {
      for (let idx = 0; idx < bucket.items.length; idx++) {
        const rawItem = bucket.items[idx];
        const contentType = bucket.contentType;
        const chId = bucket.chapterId;
        const chName = bucket.chapterName;
        const videoDetails = rawItem.videoDetails as Record<string, unknown> | undefined;
        const attachArr = rawItem.attachmentIds as Array<Record<string, unknown>> | undefined;
        const firstAttach = attachArr?.[0];
        const attachUrl =
          firstAttach?.key
            ? extractSafeHttpUrl(`${String(firstAttach.baseUrl || 'https://static.pw.live/')}${String(firstAttach.key)}`)
            : extractSafeHttpUrl(firstAttach?.url);
        const rawId = String(rawItem._id || videoDetails?.findKey || '').trim();
        if (!VALID_PW_ID_RX.test(rawId)) continue;

        if (contentType === 'note' || contentType === 'dpp') {
          const homeworkArr = Array.isArray(rawItem.homeworkIds)
            ? (rawItem.homeworkIds as Array<Record<string, unknown>>)
            : [];
          if (homeworkArr.length > 0) {
            let anyResolved = false;
            homeworkArr.forEach((hw, hwIdx) => {
              const hwIdRaw = String(hw._id || `${rawId}_${hwIdx}`).trim();
              const hwSafeId = VALID_PW_ID_RX.test(hwIdRaw) ? hwIdRaw : `${rawId}_${hwIdx}`;
              const hwAttArr = Array.isArray(hw.attachmentIds)
                ? (hw.attachmentIds as Array<Record<string, unknown>>)
                : [];
              const hwAttachList = hwAttArr.length > 0 ? hwAttArr : attachUrl ? [{ url: attachUrl }] : [];
              hwAttachList.forEach((hwAtt, attIdx) => {
                const hwUrl = hwAtt?.key
                  ? extractSafeHttpUrl(`${String(hwAtt.baseUrl || 'https://static.pw.live/')}${String(hwAtt.key)}`)
                  : extractSafeHttpUrl(hwAtt?.url) || attachUrl;
                if (!hwUrl) return;
                anyResolved = true;
                const childKey = attIdx === 0 ? hwSafeId : `${hwSafeId}_${attIdx}`.slice(0, 128);
                const docId = `${batchId}__${subjectId}__${childKey}`.slice(0, 128);
                if (seenContentIds.has(docId)) return;
                seenContentIds.add(docId);
                contents.push({
                  id: docId,
                  batchId,
                  subjectId,
                  childId: childKey,
                  vid: childKey,
                  contentType,
                  title: String(hw.topic || hwAtt.name || rawItem.topic || rawItem.name || 'Study Material').slice(0, 240),
                  url: hwUrl,
                  directUrl: hwUrl,
                  streamUrl: hwUrl,
                  signedUrl: '',
                  clearKeysJson: '',
                  drmToken: '',
                  signatureExpireAt: 0,
                  chapterId: chId,
                  chapterName: chName,
                  thumbnailUrl: '',
                  durationText: '',
                  lectureOrder: idx * 10 + hwIdx * 3 + attIdx,
                  source: 'batch_api',
                });
              });
            });
            if (!anyResolved) {
              pendingScheduleResolutions.push({
                rawItem,
                contentType,
                chId,
                chName,
                orderIdx: idx,
                scheduleId: rawId,
                title: String(rawItem.topic || rawItem.name || 'Study Material').slice(0, 240),
              });
            }
            continue;
          }

          const noteUrl = extractSafeHttpUrl(rawItem.url || rawItem.pdf_url) || attachUrl;
          if (!noteUrl) {
            pendingScheduleResolutions.push({
              rawItem,
              contentType,
              chId,
              chName,
              orderIdx: idx,
              scheduleId: rawId,
              title: String(rawItem.topic || rawItem.name || 'Study Material').slice(0, 240),
            });
            continue;
          }

          const docId = `${batchId}__${subjectId}__${rawId}`.slice(0, 128);
          if (seenContentIds.has(docId)) continue;
          seenContentIds.add(docId);
          contents.push({
            id: docId,
            batchId,
            subjectId,
            childId: rawId,
            vid: rawId,
            contentType,
            title: String(rawItem.topic || rawItem.name || 'Study Material').slice(0, 240),
            url: noteUrl,
            directUrl: noteUrl,
            streamUrl: noteUrl,
            signedUrl: '',
            clearKeysJson: '',
            drmToken: '',
            signatureExpireAt: 0,
            chapterId: chId,
            chapterName: chName,
            thumbnailUrl: '',
            durationText: '',
            lectureOrder: idx,
            source: 'batch_api',
          });
          continue;
        }

        // Video item (preserve videoDetails._id as videoId for /api/resolve/video-url-details)
        const findKey = String(videoDetails?.findKey || rawItem.findKey || rawId).slice(0, 128);
        const resolvedVideoId = String(videoDetails?._id || rawItem.videoId || findKey || rawId).slice(0, 128);
        const directVideoUrl =
          extractSafeHttpUrl(
            videoDetails?.videoUrl || videoDetails?.hls_url || rawItem.videoUrl || rawItem.url
          ) || attachUrl;
        const docId = `${batchId}__${subjectId}__${rawId}`.slice(0, 128);
        if (seenContentIds.has(docId)) continue;
        seenContentIds.add(docId);
        contents.push({
          id: docId,
          batchId,
          subjectId,
          childId: rawId,
          vid: findKey,
          videoId: resolvedVideoId,
          contentType,
          title: String(rawItem.topic || rawItem.name || 'Lecture').slice(0, 240),
          url: directVideoUrl,
          directUrl: directVideoUrl,
          streamUrl: directVideoUrl,
          signedUrl: '',
          clearKeysJson: '',
          drmToken: '',
          signatureExpireAt: 0,
          chapterId: chId,
          chapterName: chName,
          thumbnailUrl: extractSafeHttpUrl(videoDetails?.image || rawItem.previewImage || rawItem.image),
          durationText: String(videoDetails?.duration || rawItem.duration || '').slice(0, 40),
          lectureOrder: idx,
          source: 'batch_api',
        });
      }
    }

    // Companion endpoint #1: Resolve schedule PDFs for Notes/DPPs that lacked direct URLs
    if (pendingScheduleResolutions.length > 0) {
      for (let i = 0; i < pendingScheduleResolutions.length; i += 4) {
        const chunk = pendingScheduleResolutions.slice(i, i + 4);
        await Promise.all(
          chunk.map(async (p) => {
            const resolvedList = await resolveScheduleAttachmentUrls({
              batchId,
              subjectId,
              scheduleId: p.scheduleId,
              authToken,
            });
            if (resolvedList.length === 0) {
              failedItems.push({
                id: p.scheduleId,
                label: p.title,
                category: p.contentType,
                detail: 'Missing attachment URL in both /contents and /schedule endpoints',
              });
              return;
            }
            resolvedList.forEach((att, attIdx) => {
              const safeChild = `${p.scheduleId}_${attIdx}`.slice(0, 64);
              const docId = `${batchId}__${subjectId}__${safeChild}`.slice(0, 128);
              if (seenContentIds.has(docId)) return;
              seenContentIds.add(docId);
              contents.push({
                id: docId,
                batchId,
                subjectId,
                childId: safeChild,
                vid: safeChild,
                contentType: p.contentType,
                title: att.topic || p.title,
                url: att.url,
                directUrl: att.url,
                streamUrl: att.url,
                signedUrl: '',
                clearKeysJson: '',
                drmToken: '',
                signatureExpireAt: 0,
                chapterId: p.chId,
                chapterName: p.chName,
                thumbnailUrl: '',
                durationText: '',
                lectureOrder: p.orderIdx * 10 + attIdx,
                source: 'batch_api',
              });
            });
          })
        );
      }
    }

    // Companion endpoint #2: Verify & resolve playable video URLs via video.php / play.php
    if (resolveVideoStreams) {
      const videoCandidates = contents.filter((c) => c.contentType === 'video' && !c.streamUrl);
      const unplayableIds = new Set<string>();
      for (let i = 0; i < videoCandidates.length; i += 4) {
        const chunk = videoCandidates.slice(i, i + 4);
        await Promise.all(
          chunk.map(async (v) => {
            const resolved = await resolvePwVideoStream({
              batchId,
              subjectId,
              childId: v.childId,
              videoId: v.videoId || v.vid || v.childId,
              findKey: v.vid || v.childId,
              authToken,
            });
            if (resolved.ok && resolved.streamUrl) {
              v.url = resolved.streamUrl;
              v.streamUrl = resolved.streamUrl;
              v.directUrl = resolved.directUrl || resolved.streamUrl;
              v.signedUrl = resolved.signedUrl || resolved.streamUrl;
              v.clearKeysJson = resolved.clearKeysJson;
              v.drmToken = resolved.drmToken;
              v.signatureExpireAt = resolved.signatureExpireAt;
              if (!v.thumbnailUrl && resolved.thumbnail) v.thumbnailUrl = resolved.thumbnail;
              if (!v.durationText && resolved.duration) v.durationText = resolved.duration;
              v.source = 'play_api';
            } else {
              unplayableIds.add(v.id);
              failedItems.push({
                id: v.childId,
                label: v.title,
                category: 'video',
                detail: resolved.error || 'No playable video stream returned',
              });
            }
          })
        );
      }
      if (unplayableIds.size > 0) {
        for (let i = contents.length - 1; i >= 0; i--) {
          if (unplayableIds.has(contents[i].id)) {
            contents.splice(i, 1);
          }
        }
      }
    }

    // Drop empty chapters when contents exist; when /contents returned 0 items because of auth/WAF, keep non-empty topic headers
    const nonEmptyChapterIds = new Set(contents.map((c) => c.chapterId || 'general'));
    const topicHasCountsIds = new Set(
      topics
        .filter((t) => Number(t.videos || 0) > 0 || Number(t.notes || 0) > 0 || Number(t.exercises || 0) > 0)
        .map((t, idx) => {
          const chIdRaw = String(t._id || t.slug || `ch-${idx + 1}`).trim();
          return VALID_PW_ID_RX.test(chIdRaw) ? chIdRaw : `ch-${idx + 1}`;
        })
    );
    const chapters =
      contents.length > 0
        ? rawChapters.filter((ch) => nonEmptyChapterIds.has(ch.chapterId || 'general'))
        : rawChapters.filter((ch) => topicHasCountsIds.has(ch.chapterId || 'general'));
    const skippedEmptyCount = rawChapters.length - chapters.length;
    if (skippedEmptyCount > 0) {
      notes.push(`Skipped ${skippedEmptyCount} empty chapter(s) with no valid lectures or study materials.`);
    }

    return { chapters, contents, failedItems, notes };
  }

  async function fetchPwSubjectChaptersAndContents(opts: {
    batchId: string;
    subjectId: string;
    subjectSlug?: string;
    authToken?: string;
    forceRefresh?: boolean;
    resolveVideoStreams?: boolean;
  }): Promise<PwSubjectContentCacheEntry> {
    const {
      batchId,
      subjectId,
      subjectSlug,
      authToken,
      forceRefresh,
      resolveVideoStreams = false,
    } = opts;
    const cacheKey = `${batchId}__${subjectId}__${resolveVideoStreams ? 'resolved' : 'raw'}`;
    const now = Date.now();
    if (!forceRefresh && !authToken) {
      const cached = pwSubjectContentCache.get(cacheKey);
      if (cached && now - cached.cachedAt < 2 * 60 * 1000) {
        return cached;
      }
    }

    const upstreamAuthHeaders = resolvePwAuthHeaders(authToken);
    const subTargets = Array.from(new Set([subjectSlug || '', subjectId].filter(Boolean)));
    const penpencilSubTarget = subjectSlug || subjectId;
    const fetchedTopics: Array<Record<string, unknown>> = [];
    const seenTopicKeys = new Set<string>();
    let authRequired = false;
    let anyV2WafBlocked = false;
    let lastError = '';

    // 1. Dynamic unlimited pagination on /topics across pww.peedablu.com -> v2 -> api.penpencil.co v1 -> fallback /api.php
    for (const targetSub of subTargets) {
      let succeededForSub = false;
      for (let page = 1; page <= 100; page++) {
        const topicsRes = await fetchPwV2WithFallback({
          peedabluPath: `/api/pw/v1/batches/${encodeURIComponent(batchId)}/subject/${encodeURIComponent(targetSub)}/topics?page=${page}`,
          preferPeedablu: true,
          v2Path: `/batches/${encodeURIComponent(batchId)}/subject/${encodeURIComponent(targetSub)}/topics?page=${page}`,
          penpencilPath: `/v1/batches/${encodeURIComponent(batchId)}/subject/${encodeURIComponent(penpencilSubTarget)}/topics?page=${page}`,
          pwxPath: `/api.php/batch/${encodeURIComponent(batchId)}/subject/${encodeURIComponent(targetSub)}/topics?page=${page}`,
          timeoutMs: 12000,
          extraHeaders: upstreamAuthHeaders,
        });
        if (topicsRes.v2WafBlocked) anyV2WafBlocked = true;

        if (topicsRes.status === 401) {
          authRequired = true;
          lastError = topicsRes.v2WafBlocked
            ? 'New PW v2 API (samfygros.com) blocked server IP via Cloudflare WAF (403) and companion fallback returned 401 Unauthorized. Save an active PW Auth Token or retry from Admin browser.'
            : 'Upstream PW API returned 401 Unauthorized. Set an active PW Auth Token in Admin Panel -> PW API.';
          break;
        }

        const obj =
          topicsRes.json && !Array.isArray(topicsRes.json)
            ? (topicsRes.json as Record<string, unknown>)
            : null;
        const arr = Array.isArray(topicsRes.json)
          ? topicsRes.json
          : obj && (obj.success === true || obj.status === 200 || obj.statusCode === 200 || Array.isArray(obj.data))
            ? (Array.isArray(obj.data) ? obj.data : [])
            : null;

        if (!topicsRes.ok || !arr) {
          lastError =
            (obj && typeof obj.message === 'string' && obj.message) ||
            topicsRes.error ||
            `HTTP ${topicsRes.status}`;
          break;
        }

        succeededForSub = true;
        authRequired = false;
        let addedOnPage = 0;
        for (const rawTopic of arr) {
          if (!rawTopic || typeof rawTopic !== 'object') continue;
          const t = rawTopic as Record<string, unknown>;
          const key = String(t._id || t.slug || t.name || '').trim();
          if (!key || seenTopicKeys.has(key)) continue;
          seenTopicKeys.add(key);
          fetchedTopics.push(t);
          addedOnPage++;
        }

        if (arr.length === 0 || addedOnPage === 0) break;
        const paginate = (obj?.paginate as Record<string, unknown> | undefined) || {};
        const totalCount = Number(paginate.totalCount || obj?.totalCount || 0);
        const pageLimit = Number(paginate.limit || arr.length || 10);
        if (totalCount > 0 && page * pageLimit >= totalCount) break;
        if (arr.length < 10) break;
      }
      if (succeededForSub || authRequired) break;
    }

    const topicsMeta: PwRawTopicMeta[] = fetchedTopics.map((t, idx) => {
      const chIdRaw = String(t._id || t.slug || `ch-${idx + 1}`).trim();
      const chId = VALID_PW_ID_RX.test(chIdRaw) ? chIdRaw : `ch-${idx + 1}`;
      return {
        subjectId,
        chapterId: chId,
        name: String(t.name || t.topic || `Chapter ${idx + 1}`).slice(0, 200),
        slug: String(t.slug || t._id || '').trim().slice(0, 240),
        videosCount: Number(t.videos || t.lectureVideos || 0) || 0,
        notesCount: Number(t.notes || 0) || 0,
        dppCount: Number(t.exercises || 0) || 0,
        orderIndex: idx,
      };
    });

    const subSlugOrId = subjectSlug || subjectId;
    const rawTopicContents: Array<{
      chapterId: string;
      chapterName: string;
      contentType: 'video' | 'note' | 'dpp' | 'other';
      items: Array<Record<string, unknown>>;
    }> = [];

    // 2. Fetch ALL pages of /contents for non-empty topics across videos, notes, dpp/DppNotes, dppVideos/DppVideos
    //    Short-circuit immediately if upstream returns 401 authRequired with zero items so bulk batch loading finishes in ~1-2s.
    let contentsAuthBlocked = false;
    if (fetchedTopics.length > 0) {
      const nonEmptyTopics = fetchedTopics.filter((t) => {
        const hasDeclaredCounts = 'videos' in t || 'notes' in t || 'exercises' in t || 'lectureVideos' in t;
        if (!hasDeclaredCounts) return true;
        return (
          Number(t.videos || 0) > 0 ||
          Number(t.lectureVideos || 0) > 0 ||
          Number(t.notes || 0) > 0 ||
          Number(t.exercises || 0) > 0
        );
      });

      const contentTypeSpecs: Array<{
        apiTypes: string[];
        contentType: 'video' | 'note' | 'dpp' | 'other';
      }> = [
        { apiTypes: ['videos'], contentType: 'video' },
        { apiTypes: ['notes'], contentType: 'note' },
        { apiTypes: ['DppNotes', 'dpp'], contentType: 'dpp' },
        { apiTypes: ['DppVideos', 'dppVideos'], contentType: 'video' },
      ];

      for (let i = 0; i < nonEmptyTopics.length && !contentsAuthBlocked; i += 3) {
        const chunk = nonEmptyTopics.slice(i, i + 3);
        await Promise.all(
          chunk.map(async (t, offsetInChunk) => {
            if (contentsAuthBlocked) return;
            const chIdx = i + offsetInChunk;
            const chIdRaw = String(t._id || t.slug || `ch-${chIdx + 1}`).trim();
            const chId = VALID_PW_ID_RX.test(chIdRaw) ? chIdRaw : `ch-${chIdx + 1}`;
            const chName = String(t.name || t.topic || `Chapter ${chIdx + 1}`).slice(0, 200);
            const tag = String(t.slug || t._id || '').trim();
            if (!tag) return;

            for (const spec of contentTypeSpecs) {
              if (contentsAuthBlocked) break;
              for (const apiType of spec.apiTypes) {
                const seenInType = new Set<string>();
                const collectedItems: Array<Record<string, unknown>> = [];
                let hitAuth401 = false;
                let fetchedPeedabluOk = false;
                for (let p = 1; p <= 50; p++) {
                  const cRes = await fetchPwV2WithFallback({
                    peedabluPath: `/api/pw/v2/batches/${encodeURIComponent(batchId)}/subject/${encodeURIComponent(subSlugOrId)}/contents?page=${p}&contentType=${apiType}&tag=${encodeURIComponent(tag)}`,
                    preferPeedablu: true,
                    v2Path: `/batches/${encodeURIComponent(batchId)}/subject/${encodeURIComponent(subSlugOrId)}/contents?tag=${encodeURIComponent(tag)}&contentType=${apiType}&page=${p}`,
                    penpencilPath: `/v2/batches/${encodeURIComponent(batchId)}/subject/${encodeURIComponent(subSlugOrId)}/contents?tag=${encodeURIComponent(tag)}&contentType=${apiType}&page=${p}`,
                    requireAuthForPenpencil: true,
                    pwxPath: `/api.php/batch/${encodeURIComponent(batchId)}/subject/${encodeURIComponent(subSlugOrId)}/contents?tag=${encodeURIComponent(tag)}&contentType=${apiType}&page=${p}`,
                    timeoutMs: 10000,
                    extraHeaders: upstreamAuthHeaders,
                  });
                  if (cRes.v2WafBlocked) anyV2WafBlocked = true;
                  if (cRes.status === 401) {
                    hitAuth401 = true;
                    break;
                  }
                  if (cRes.source === 'peedablu' && cRes.ok) {
                    fetchedPeedabluOk = true;
                  }
                  const cObj =
                    cRes.json && !Array.isArray(cRes.json) ? (cRes.json as Record<string, unknown>) : null;
                  const cArr = Array.isArray(cRes.json)
                    ? cRes.json
                    : cObj && Array.isArray(cObj.data)
                      ? cObj.data
                      : null;
                  if (!cRes.ok || !cArr || cArr.length === 0) break;

                  let added = 0;
                  for (const item of cArr) {
                    if (!item || typeof item !== 'object') continue;
                    const rec = item as Record<string, unknown>;
                    const itemId = String(rec._id || rec.id || '').trim();
                    if (itemId && seenInType.has(itemId)) continue;
                    if (itemId) seenInType.add(itemId);
                    collectedItems.push(rec);
                    added++;
                  }
                  if (added === 0) break;
                  const paginate = (cObj?.paginate as Record<string, unknown> | undefined) || {};
                  const totalCount = Number(paginate.totalCount || cObj?.totalCount || 0);
                  const pageLimit = Number(paginate.limit || cArr.length || 20);
                  if (totalCount > 0 && p * pageLimit >= totalCount) break;
                  if (cArr.length < 20) break;
                }
                if (hitAuth401) {
                  authRequired = true;
                  if (rawTopicContents.length === 0) {
                    contentsAuthBlocked = true;
                    lastError = anyV2WafBlocked
                      ? 'PW v2 server IP blocked (403) & upstream token expired (401). Browser fallback or active PW Auth Token required for lecture/DPP/notes streams.'
                      : 'Upstream PW API requires an active PW Auth Token (401) for lectures, DPPs & notes.';
                  }
                  break;
                }
                if (collectedItems.length > 0) {
                  rawTopicContents.push({
                    chapterId: chId,
                    chapterName: chName,
                    contentType: spec.contentType,
                    items: collectedItems,
                  });
                  break;
                }
                if (fetchedPeedabluOk) {
                  break;
                }
              }
            }
          })
        );
      }
    }

    const processed = await processPwSubjectTopicsAndRawContents({
      batchId,
      subjectId,
      topics: fetchedTopics,
      rawTopicContents,
      authToken,
      resolveVideoStreams,
    });

    const entry: PwSubjectContentCacheEntry = {
      chapters: processed.chapters,
      contents: processed.contents,
      topicsMeta,
      failedItems: processed.failedItems,
      notes: processed.notes,
      authRequired: authRequired && processed.contents.length === 0,
      v2WafBlocked: anyV2WafBlocked,
      ...(lastError ? { error: lastError } : {}),
      cachedAt: now,
    };
    if (!authToken && (processed.chapters.length > 0 || processed.contents.length > 0)) {
      pwSubjectContentCache.set(cacheKey, entry);
    }
    return entry;
  }

  // Admin: Inspect or update PW v2 API Base URL & Auth Token status (never exposes secrets publicly)
  app.get('/api/pw/config', (req, res) => {
    const pin = String(req.header('x-admin-pin') ?? '');
    if (pin !== ADMIN_PIN) {
      res.status(401).json({ success: false, error: 'Unauthorized' });
      return;
    }
    res.json({
      success: true,
      v2BaseUrl: readSavedPwV2BaseUrl(),
      defaultV2BaseUrl: DEFAULT_PW_V2_API_BASE,
      tokenConfigured: Boolean(readSavedPwToken()),
    });
  });

  app.post('/api/pw/config', (req, res) => {
    const pin = String(req.header('x-admin-pin') ?? '');
    if (pin !== ADMIN_PIN) {
      res.status(401).json({ success: false, error: 'Unauthorized' });
      return;
    }
    const rawUrl = String(req.body?.v2BaseUrl ?? '').trim();
    if (rawUrl && !/^https?:\/\//i.test(rawUrl)) {
      res.status(400).json({ success: false, error: 'Valid http(s) API base URL is required.' });
      return;
    }
    const saved = writeSavedPwV2BaseUrl(rawUrl);
    cachedBatchesList = [];
    cachedBatchesAt = 0;
    pwSubjectContentCache.clear();
    res.json({ success: true, v2BaseUrl: saved });
  });

  // Admin: Configure optional server-side PW Auth Token (never exposed publicly)
  app.get('/api/pw/token/status', (req, res) => {
    const pin = String(req.header('x-admin-pin') ?? '');
    if (pin !== ADMIN_PIN) {
      res.status(401).json({ success: false, error: 'Unauthorized' });
      return;
    }
    res.json({ success: true, configured: Boolean(readSavedPwToken()) });
  });

  app.post('/api/pw/token', (req, res) => {
    const pin = String(req.header('x-admin-pin') ?? '');
    if (pin !== ADMIN_PIN) {
      res.status(401).json({ success: false, error: 'Unauthorized' });
      return;
    }
    const token = String(req.body?.token ?? '').trim();
    writeSavedPwToken(token);
    pwSubjectContentCache.clear();
    res.json({ success: true, configured: Boolean(token) });
  });

  // Public PW Subject Chapters & Lectures loader (with 5-min cache + ?refresh=1)
  app.get('/api/pw/batch/:batchId/subject/:subjectId/contents', requireTurnstileHumanOrAdmin, async (req, res) => {
    const batchId = String(req.params.batchId ?? '').trim();
    const subjectId = String(req.params.subjectId ?? '').trim();
    const subjectSlug = String(req.query.subjectSlug ?? '').trim().replace(/[^a-zA-Z0-9_\-|]/g, '').slice(0, 160);
    const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';

    if (!VALID_PW_ID_RX.test(batchId) || !VALID_PW_ID_RX.test(subjectId)) {
      res.status(400).json({ success: false, error: 'Valid batchId and subjectId are required' });
      return;
    }

    const result = await fetchPwSubjectChaptersAndContents({
      batchId,
      subjectId,
      subjectSlug,
      forceRefresh,
      resolveVideoStreams: false,
    });

    res.json({
      success: !result.authRequired && (result.chapters.length > 0 || result.contents.length > 0),
      authRequired: result.authRequired,
      v2BaseUrl: readSavedPwV2BaseUrl(),
      v2WafBlocked: result.v2WafBlocked,
      chapters: result.chapters,
      contents: result.contents,
      topicsMeta: result.topicsMeta,
      ...(result.error ? { error: result.error } : {}),
    });
  });

  // Public PW Batch All-Subjects Lectures loader (loads all non-empty chapters + valid lectures across the CBSE batch)
  app.get('/api/pw/batch/:batchId/all-contents', requireTurnstileHumanOrAdmin, async (req, res) => {
    const batchId = String(req.params.batchId ?? '').trim();
    const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
    if (!VALID_PW_ID_RX.test(batchId)) {
      res.status(400).json({ success: false, error: 'Invalid batchId' });
      return;
    }

    const detailsRes = await fetchPwV2WithFallback({
      peedabluPath: `/api/pw/v3/batches/${encodeURIComponent(batchId)}/details`,
      preferPeedablu: true,
      v2Path: `/batches/${encodeURIComponent(batchId)}/details`,
      penpencilPath: `/v3/batches/${encodeURIComponent(batchId)}/details`,
      pwxPath: `/api.php/batch/${encodeURIComponent(batchId)}/details`,
      extraHeaders: resolvePwAuthHeaders(),
    });
    const data =
      detailsRes.ok && detailsRes.json && !Array.isArray(detailsRes.json)
        ? ((detailsRes.json.data || detailsRes.json) as Record<string, unknown> | undefined)
        : undefined;
    const subjectsRaw = Array.isArray(data?.subjects) ? data.subjects : [];
    const targetSubjects = subjectsRaw
      .map((s) => {
        if (!s || typeof s !== 'object') return null;
        const sub = s as Record<string, unknown>;
        const sid = String(sub._id || sub.subjectId || '').trim();
        const name = String(sub.subject || sub.name || '').trim();
        if (!VALID_PW_ID_RX.test(sid) || sub.isResources || /^notices$/i.test(name)) return null;
        return { subjectId: sid, slug: String(sub.slug || '').trim(), name };
      })
      .filter((x): x is { subjectId: string; slug: string; name: string } => Boolean(x));

    const allChapters: PwSubjectContentCacheEntry['chapters'] = [];
    const allContents: PwSubjectContentCacheEntry['contents'] = [];
    const allTopicsMeta: PwRawTopicMeta[] = [];
    let anyAuthRequired = false;
    let anyV2WafBlocked = detailsRes.v2WafBlocked;
    let firstError = '';

    for (let i = 0; i < targetSubjects.length; i += 4) {
      const chunk = targetSubjects.slice(i, i + 4);
      const results = await Promise.all(
        chunk.map((sub) =>
          fetchPwSubjectChaptersAndContents({
            batchId,
            subjectId: sub.subjectId,
            subjectSlug: sub.slug,
            forceRefresh,
            resolveVideoStreams: false,
          })
        )
      );
      for (const r of results) {
        allChapters.push(...r.chapters);
        allContents.push(...r.contents);
        allTopicsMeta.push(...r.topicsMeta);
        if (r.authRequired) anyAuthRequired = true;
        if (r.v2WafBlocked) anyV2WafBlocked = true;
        if (r.error && !firstError) firstError = r.error;
      }
    }

    res.json({
      success: allChapters.length > 0 || allContents.length > 0,
      authRequired: anyAuthRequired && allContents.length === 0,
      v2BaseUrl: readSavedPwV2BaseUrl(),
      v2WafBlocked: anyV2WafBlocked,
      subjectsChecked: targetSubjects.length,
      subjectsLoaded: targetSubjects.length,
      chapters: allChapters,
      contents: allContents,
      topicsMeta: allTopicsMeta,
      ...(firstError && allContents.length === 0 ? { error: firstError } : {}),
    });
  });

  // Public student browser-side v2 payload normalizer (used ONLY when server IP hits Cloudflare 403)
  app.post('/api/pw/normalize-v2', requireTurnstileHumanOrAdmin, async (req, res) => {
    const batchId = String(req.body?.batchId ?? '').trim();
    const subjectId = String(req.body?.subjectId ?? '').trim();
    const topics = Array.isArray(req.body?.topics)
      ? (req.body.topics as Array<Record<string, unknown>>).slice(0, 200)
      : [];
    const rawTopicContents = Array.isArray(req.body?.rawTopicContents)
      ? (req.body.rawTopicContents as Array<{
          chapterId: string;
          chapterName: string;
          contentType: 'video' | 'note' | 'dpp' | 'other';
          items: Array<Record<string, unknown>>;
        }>).slice(0, 400)
      : [];

    if (!VALID_PW_ID_RX.test(batchId) || !VALID_PW_ID_RX.test(subjectId)) {
      res.status(400).json({ success: false, error: 'Valid batchId and subjectId are required.' });
      return;
    }

    const processed = await processPwSubjectTopicsAndRawContents({
      batchId,
      subjectId,
      topics,
      rawTopicContents,
      resolveVideoStreams: false,
    });

    res.json({
      success: processed.chapters.length > 0 || processed.contents.length > 0,
      chapters: processed.chapters,
      contents: processed.contents,
    });
  });

  // --- Student Verification Endpoints (Server-Side Validation + HttpOnly HMAC Cookie) ---

  // Admin: Hash password with salted scrypt & compute SHA-256 lookup key
  app.post('/api/admin/verification/hash', (req, res) => {
    const pin = String(req.header('x-admin-pin') ?? '');
    if (pin !== ADMIN_PIN) {
      res.status(401).json({ success: false, error: 'Unauthorized admin session' });
      return;
    }
    const rawMode = String(req.body?.authMode ?? '').trim();
    const studentName = String(req.body?.studentName ?? '').trim();
    const password = String(req.body?.password ?? '');
    const batchId = String(req.body?.batchId ?? 'ALL').trim() || 'ALL';
    const authMode =
      rawMode === 'name_and_password'
        ? 'name_and_password'
        : rawMode === 'password_only' || !studentName
          ? 'password_only'
          : 'name_and_password';

    if (authMode === 'name_and_password' && (!studentName || studentName.length > 120)) {
      res.status(400).json({ success: false, error: 'Student name (1-120 chars) is required.' });
      return;
    }
    if (studentName.length > 120) {
      res.status(400).json({ success: false, error: 'Label must be 120 characters or less.' });
      return;
    }
    if (!password || password.length > 128) {
      res.status(400).json({ success: false, error: 'Password (1-128 chars) is required.' });
      return;
    }
    if (isBlockedCr7Password(password)) {
      res.status(400).json({ success: false, error: 'Password "CR7" is blocked and cannot be used.' });
      return;
    }
    if (batchId !== 'ALL' && !VALID_PW_ID_RX.test(batchId)) {
      res.status(400).json({ success: false, error: 'Invalid batch assignment.' });
      return;
    }

    const passwordHash = hashPasswordScrypt(password);
    const lookupId =
      authMode === 'password_only'
        ? computePasswordOnlyVerifierLookupId(batchId, password)
        : computeVerifierLookupId(studentName, batchId);
    res.json({
      success: true,
      authMode,
      nameLower: authMode === 'password_only' ? '__any_name__' : studentName.toLowerCase(),
      passwordHash,
      lookupId,
    });
  });

  // Admin: Test/verify any student Name + Password (or Password-Only pass) against stored Firestore scrypt hashes
  app.post('/api/admin/verification/verify-test', async (req, res) => {
    const pin = String(req.header('x-admin-pin') ?? '');
    if (pin !== ADMIN_PIN) {
      res.status(401).json({ success: false, error: 'Unauthorized admin session' });
      return;
    }
    const studentName = String(req.body?.studentName ?? '').trim();
    const password = String(req.body?.password ?? '');
    const batchId = String(req.body?.batchId ?? 'ALL').trim() || 'ALL';
    const subjectId = String(req.body?.subjectId ?? '').trim();
    const contentId = String(req.body?.contentId ?? '').trim();

    if (!password) {
      res.status(400).json({ success: false, error: 'Enter a Password to verify.' });
      return;
    }
    if (isBlockedCr7Password(password)) {
      res.status(400).json({
        success: false,
        valid: false,
        enabled: false,
        error: 'CR7 password is permanently blocked and cannot be used.',
      });
      return;
    }

    const subKey = subjectId && batchId !== 'ALL' ? buildScopeDocId('subject', batchId, subjectId) : '';
    const cntKey = contentId && batchId !== 'ALL' ? buildScopeDocId('content', batchId, contentId) : '';
    const scopeKeys = Array.from(new Set([cntKey, subKey, batchId, 'ALL'].filter(Boolean)));
    const candidateLookups: Array<{ scopeKey: string; lookupId: string; mode: string }> = [];
    for (const k of scopeKeys) {
      candidateLookups.push({
        scopeKey: k,
        mode: 'password_only',
        lookupId: computePasswordOnlyVerifierLookupId(k, password),
      });
      if (studentName) {
        candidateLookups.push({
          scopeKey: k,
          mode: 'name_and_password',
          lookupId: computeVerifierLookupId(studentName, k),
        });
      }
    }

    const docs = await Promise.all(
      candidateLookups.map((c) => fetchFirestoreDoc('verification_verifier', c.lookupId))
    );

    for (let i = 0; i < candidateLookups.length; i++) {
      const doc = docs[i];
      if (!doc) continue;
      const hash = typeof doc.passwordHash === 'string' ? doc.passwordHash : '';
      if (hash && verifyPasswordScrypt(password, hash)) {
        res.json({
          success: true,
          valid: true,
          enabled: doc.enabled === true,
          credId: String(doc.credId || ''),
          matchedScope: candidateLookups[i].scopeKey,
          matchedMode: candidateLookups[i].mode,
          message:
            doc.enabled === true
              ? `Valid active ${candidateLookups[i].mode === 'password_only' ? 'password-only' : 'named'} credential matched (${candidateLookups[i].scopeKey}).`
              : `Password matches, but credential is currently PAUSED (${candidateLookups[i].scopeKey}).`,
        });
        return;
      }
    }

    res.json({
      success: true,
      valid: false,
      enabled: false,
      message: 'No matching active Password or Name+Password found for that scope.',
    });
  });

  // Check current student verification status across active HttpOnly grants
  app.get('/api/verification/status', async (req, res) => {
    const rawGrants = readGrantsFromRequest(req);
    const validGrants = await validateActiveGrantsAgainstFirestore(rawGrants);
    if (validGrants.length !== rawGrants.length) {
      if (validGrants.length === 0) {
        res.setHeader('Set-Cookie', buildCookieString(req, '', 0));
      } else {
        const maxExp = Math.max(...validGrants.map((g) => g.expiresAtMs));
        const maxAge = Math.max(1, Math.floor((maxExp - Date.now()) / 1000));
        res.setHeader('Set-Cookie', buildCookieString(req, signGrantsToken(validGrants), maxAge));
      }
    }
    res.json({
      success: true,
      grants: validGrants.map((g) => ({
        credId: g.credId,
        studentName: g.studentName,
        batchId: g.batchId,
        lookupId: g.lookupId,
        verifiedAtMs: g.verifiedAtMs,
        expiresAtMs: g.expiresAtMs,
      })),
    });
  });

  // Check whether a batch, subject, or individual video/note/dpp requires verification & whether student holds a valid grant
  app.get('/api/verification/check', requireTurnstileHumanOrAdmin, async (req, res) => {
    const batchId = String(req.query.batchId ?? '').trim();
    const subjectId = String(req.query.subjectId ?? '').trim();
    const contentId = String(req.query.contentId ?? '').trim();

    if (!VALID_PW_ID_RX.test(batchId)) {
      res.status(400).json({ success: false, error: 'Invalid batchId' });
      return;
    }
    if (subjectId && !VALID_PW_ID_RX.test(subjectId)) {
      res.status(400).json({ success: false, error: 'Invalid subjectId' });
      return;
    }
    if (contentId && !VALID_PW_ID_RX.test(contentId)) {
      res.status(400).json({ success: false, error: 'Invalid contentId' });
      return;
    }

    if (hasActiveAdminBypass(req)) {
      res.json({
        success: true,
        required: false,
        adminBypass: true,
        matchedLevel: 'none',
        verified: true,
        durationMinutes: 60,
        activeGrant: null,
      });
      return;
    }

    const policy = await resolveTargetProtectionInFirestore(batchId, subjectId, contentId);
    if (!policy.required) {
      res.json({
        success: true,
        required: false,
        matchedLevel: policy.matchedLevel,
        verified: true,
        durationMinutes: policy.durationMinutes,
        activeGrant: null,
      });
      return;
    }
    const grant = await hasValidGrantForScope(req, policy.matchingScopeKeys);
    res.json({
      success: true,
      required: true,
      matchedLevel: policy.matchedLevel,
      verified: Boolean(grant),
      durationMinutes: policy.durationMinutes,
      activeGrant: grant
        ? {
            credId: grant.credId,
            studentName: grant.studentName,
            batchId: grant.batchId,
            lookupId: grant.lookupId,
            verifiedAtMs: grant.verifiedAtMs,
            expiresAtMs: grant.expiresAtMs,
          }
        : null,
    });
  });

  // Verify student Name + Password strictly on backend against Firestore salted scrypt hash
  app.post('/api/verification/verify', requireTurnstileHumanOrAdmin, async (req, res) => {
    const rawStudentName = String(req.body?.studentName ?? '').trim();
    const password = String(req.body?.password ?? '');
    const batchId = String(req.body?.batchId ?? '').trim();
    const subjectId = String(req.body?.subjectId ?? '').trim();
    const contentId = String(req.body?.contentId ?? '').trim();

    if (!rawStudentName || rawStudentName.length > 120 || !password || password.length > 128) {
      res.status(400).json({ success: false, error: 'Please enter a valid Name and Password.' });
      return;
    }
    if (isBlockedCr7Password(password)) {
      res.status(401).json({
        success: false,
        error: 'This password is disabled and cannot be used.',
      });
      return;
    }
    const nameValidation = validateStudentEntryName(rawStudentName);
    if (!nameValidation.valid) {
      res.status(400).json({
        success: false,
        error: nameValidation.error || 'Please enter your real name (max 3 words).',
      });
      return;
    }
    const studentName = nameValidation.cleaned;

    if (!VALID_PW_ID_RX.test(batchId)) {
      res.status(400).json({ success: false, error: 'Invalid batch context.' });
      return;
    }

    const subKey = subjectId ? buildScopeDocId('subject', batchId, subjectId) : '';
    const cntKey = contentId ? buildScopeDocId('content', batchId, contentId) : '';
    const candidateKeys = Array.from(new Set([cntKey, subKey, batchId, 'ALL'].filter(Boolean)));
    const candidateLookups: Array<{ scopeKey: string; lookupId: string }> = [];
    for (const scopeKey of candidateKeys) {
      candidateLookups.push({
        scopeKey,
        lookupId: computePasswordOnlyVerifierLookupId(scopeKey, password),
      });
      candidateLookups.push({
        scopeKey,
        lookupId: computeVerifierLookupId(studentName, scopeKey),
      });
    }

    const [settings, ...verifierDocs] = await Promise.all([
      getVerificationSettingsFromFirestore(),
      ...candidateLookups.map((c) => fetchFirestoreDoc('verification_verifier', c.lookupId)),
    ]);

    let matched: {
      credId: string;
      batchId: string;
      lookupId: string;
    } | null = null;
    let foundPausedMatch = false;

    for (let i = 0; i < candidateLookups.length; i++) {
      const doc = verifierDocs[i];
      if (!doc) continue;
      const hash = typeof doc.passwordHash === 'string' ? doc.passwordHash : '';
      if (hash && verifyPasswordScrypt(password, hash)) {
        if (doc.enabled !== true) {
          foundPausedMatch = true;
          continue;
        }
        matched = {
          credId: String(doc.credId || ''),
          batchId: String(doc.batchId || candidateLookups[i].scopeKey),
          lookupId: candidateLookups[i].lookupId,
        };
        break;
      }
    }

    if (!matched || !matched.credId) {
      res.status(401).json({
        success: false,
        error: foundPausedMatch
          ? 'This password is currently paused by Admin.'
          : 'Incorrect Password or access disabled by Admin.',
      });
      return;
    }

    const now = Date.now();
    const expiresAtMs = now + settings.durationMinutes * 60 * 1000;
    const newGrant: SignedGrant = {
      credId: matched.credId,
      studentName,
      batchId: matched.batchId,
      lookupId: matched.lookupId,
      verifiedAtMs: now,
      expiresAtMs,
    };

    const existing = readGrantsFromRequest(req).filter(
      (g) => !(g.batchId === newGrant.batchId && g.credId === newGrant.credId)
    );
    const nextGrants = [newGrant, ...existing].slice(0, 25);
    const maxExp = Math.max(...nextGrants.map((g) => g.expiresAtMs));
    const maxAgeSec = Math.max(60, Math.floor((maxExp - now) / 1000));
    res.setHeader('Set-Cookie', buildCookieString(req, signGrantsToken(nextGrants), maxAgeSec));

    res.json({
      success: true,
      grant: {
        credId: newGrant.credId,
        studentName: newGrant.studentName,
        batchId: newGrant.batchId,
        lookupId: newGrant.lookupId,
        verifiedAtMs: newGrant.verifiedAtMs,
        expiresAtMs: newGrant.expiresAtMs,
      },
      grants: nextGrants.map((g) => ({
        credId: g.credId,
        studentName: g.studentName,
        batchId: g.batchId,
        lookupId: g.lookupId,
        verifiedAtMs: g.verifiedAtMs,
        expiresAtMs: g.expiresAtMs,
      })),
    });
  });

  app.post('/api/verification/logout', (req, res) => {
    res.setHeader('Set-Cookie', buildCookieString(req, '', 0));
    res.json({ success: true });
  });

  interface PwStreamProxySession {
    allowedOrigin: string;
    baseDirUrl: string;
    signedQuery: string;
    expiresAt: number;
  }

  const pwStreamProxySessions = new Map<string, PwStreamProxySession>();

  function isPrivateOrDisallowedHost(hostname: string): boolean {
    const h = hostname.trim().toLowerCase();
    if (!h) return true;
    if (
      h === 'localhost' ||
      h === '127.0.0.1' ||
      h === '0.0.0.0' ||
      h === '::1' ||
      h === '[::1]' ||
      h.endsWith('.local') ||
      h.endsWith('.internal')
    ) {
      return true;
    }
    if (/^10\.\d+\.\d+\.\d+$/.test(h) || /^192\.168\.\d+\.\d+$/.test(h) || /^169\.254\.\d+\.\d+$/.test(h)) {
      return true;
    }
    const m172 = /^172\.(\d+)\.\d+\.\d+$/.exec(h);
    if (m172 && Number(m172[1]) >= 16 && Number(m172[1]) <= 31) return true;
    return false;
  }

  function createPwStreamProxySession(streamUrl: string): string {
    try {
      const parsed = new URL(streamUrl);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
      if (isPrivateOrDisallowedHost(parsed.hostname)) return '';
      // Skip YouTube/Vimeo/Drive embed URLs (rendered via iframe)
      if (/youtube\.com|youtu\.be|vimeo\.com|drive\.google\.com/i.test(parsed.hostname)) {
        return '';
      }
      const pathname = parsed.pathname || '/';
      const lastSlash = pathname.lastIndexOf('/');
      const baseDirPath = lastSlash >= 0 ? pathname.slice(0, lastSlash + 1) : '/';
      const rawFileName = (lastSlash >= 0 ? pathname.slice(lastSlash + 1) : '') || 'master.mpd';
      const safeFileName = rawFileName.replace(/[^a-zA-Z0-9._-]/g, '_') || 'master.mpd';
      const baseDirUrl = `${parsed.origin}${baseDirPath}`;

      const now = Date.now();
      for (const [k, v] of pwStreamProxySessions.entries()) {
        if (v.expiresAt <= now) pwStreamProxySessions.delete(k);
      }
      if (pwStreamProxySessions.size >= 500) {
        const oldestKey = pwStreamProxySessions.keys().next().value;
        if (oldestKey) pwStreamProxySessions.delete(oldestKey);
      }

      const token = crypto.randomBytes(24).toString('hex');
      pwStreamProxySessions.set(token, {
        allowedOrigin: parsed.origin,
        baseDirUrl,
        signedQuery: parsed.search || '',
        expiresAt: now + 6 * 60 * 60 * 1000,
      });
      return `/api/pw/stream/${token}/${safeFileName}`;
    } catch {
      return '';
    }
  }

  // Same-origin tokenized DASH/HLS/MP4 stream proxy (eliminates CloudFront/CDN CORS 1001 & propagates signed query tokens to segments)
  app.get('/api/pw/stream/:token/*', async (req, res) => {
    const token = String(req.params.token ?? '').trim();
    if (!/^[a-f0-9]{32,64}$/i.test(token)) {
      res.status(400).end();
      return;
    }
    const session = pwStreamProxySessions.get(token);
    if (!session || session.expiresAt <= Date.now()) {
      pwStreamProxySessions.delete(token);
      res.status(404).json({ success: false, error: 'Stream session expired. Click Refresh Stream.' });
      return;
    }

    const rawSubPath = String((req.params as Record<string, string>)[0] ?? '').trim();
    if (
      !rawSubPath ||
      rawSubPath.startsWith('/') ||
      rawSubPath.includes('..') ||
      rawSubPath.includes('\\') ||
      rawSubPath.includes('://')
    ) {
      res.status(400).end();
      return;
    }

    let targetUrl: URL;
    try {
      targetUrl = new URL(rawSubPath, session.baseDirUrl);
    } catch {
      res.status(400).end();
      return;
    }
    if (targetUrl.origin !== session.allowedOrigin) {
      res.status(403).end();
      return;
    }
    const qIdx = req.originalUrl.indexOf('?');
    if (qIdx >= 0 && req.originalUrl.slice(qIdx).length > 1) {
      targetUrl.search = req.originalUrl.slice(qIdx);
    } else if (session.signedQuery) {
      targetUrl.search = session.signedQuery;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    try {
      const forwardHeaders: Record<string, string> = {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        Accept: '*/*',
      };
      const rangeHeader = req.header('range');
      if (rangeHeader) {
        forwardHeaders.Range = rangeHeader;
      }

      const upstream = await fetch(targetUrl.toString(), {
        method: 'GET',
        signal: controller.signal,
        headers: forwardHeaders,
      });

      if (!upstream.ok) {
        res.status(upstream.status || 502).end();
        return;
      }

      const ct = (upstream.headers.get('content-type') || '').toLowerCase();
      const lowerPath = targetUrl.pathname.toLowerCase();
      const isMpd = lowerPath.endsWith('.mpd') || ct.includes('dash+xml');
      const isM3u8 =
        lowerPath.endsWith('.m3u8') || ct.includes('mpegurl') || ct.includes('x-mpegurl');

      if (isMpd) {
        let mpdText = await upstream.text();
        const escapedOrigin = session.allowedOrigin.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        mpdText = mpdText.replace(
          new RegExp(`<BaseURL>\\s*${escapedOrigin}[^<]*</BaseURL>`, 'gi'),
          ''
        );
        res.setHeader('Content-Type', 'application/dash+xml');
        res.setHeader('Cache-Control', 'private, max-age=120');
        res.send(mpdText);
        return;
      }

      if (isM3u8) {
        const rawText = await upstream.text();
        const rewritten = rawText
          .split(/\r?\n/)
          .map((line) => {
            const trimmed = line.trim();
            if (!trimmed || trimmed.startsWith('#')) {
              return line.replace(/URI="([^"]+)"/g, (_m, uri: string) => {
                if (uri.startsWith(session.baseDirUrl)) {
                  return `URI="/api/pw/stream/${token}/${uri.slice(session.baseDirUrl.length)}"`;
                }
                return `URI="${uri}"`;
              });
            }
            if (trimmed.startsWith(session.baseDirUrl)) {
              return `/api/pw/stream/${token}/${trimmed.slice(session.baseDirUrl.length)}`;
            }
            return line;
          })
          .join('\n');
        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
        res.setHeader('Cache-Control', 'no-store');
        res.send(rewritten);
        return;
      }

      res.status(upstream.status);
      if (lowerPath.endsWith('.mp4') || lowerPath.endsWith('.m4s')) {
        res.setHeader('Content-Type', ct && ct !== 'application/octet-stream' ? ct : 'video/mp4');
      } else if (ct) {
        res.setHeader('Content-Type', ct);
      }
      const acceptRanges = upstream.headers.get('accept-ranges');
      if (acceptRanges) res.setHeader('Accept-Ranges', acceptRanges);
      const contentRange = upstream.headers.get('content-range');
      if (contentRange) res.setHeader('Content-Range', contentRange);
      const contentLen = upstream.headers.get('content-length');
      if (contentLen && /^\d+$/.test(contentLen)) {
        res.setHeader('Content-Length', contentLen);
      }
      res.setHeader('Cache-Control', 'private, max-age=300');

      if (!upstream.body) {
        res.end();
        return;
      }
      const nodeStream = Readable.fromWeb(upstream.body as Parameters<typeof Readable.fromWeb>[0]);
      req.on('close', () => {
        nodeStream.destroy();
      });
      nodeStream.on('error', () => {
        if (!res.headersSent) res.status(502).end();
        else res.end();
      });
      nodeStream.pipe(res);
    } catch {
      if (!res.headersSent) {
        res.status(502).json({ success: false, error: 'Stream proxy request failed.' });
      }
    } finally {
      clearTimeout(timer);
    }
  });

  // Public PW Play proxy (enforces active Firestore verification before calling https://pww.peedablu.com/api/resolve/video-url-details)
  app.get('/api/pw/play', requireTurnstileHumanOrAdmin, async (req, res) => {
    const batchId = String(req.query.batchId ?? '').trim();
    const subjectId = String(req.query.subjectId ?? '').trim();
    const childId = String(req.query.childId ?? '').trim();
    const videoId = String(req.query.videoId ?? '').trim();
    const findKey = String(req.query.findKey ?? '').trim();
    const type = String(req.query.type ?? 'BATCHES').trim() || 'BATCHES';
    const videoContainerType = String(req.query.videoContainerType ?? 'DASH').trim() || 'DASH';

    if (!VALID_PW_ID_RX.test(batchId) || !VALID_PW_ID_RX.test(subjectId) || !VALID_PW_ID_RX.test(childId)) {
      res.status(400).json({
        success: false,
        error: 'Valid batchId, subjectId, and childId are required',
      });
      return;
    }

    const adminBypass = hasActiveAdminBypass(req);
    const isProject45OpenBatch = isClass10Project45Batch({ id: batchId });
    if (!adminBypass && !isProject45OpenBatch) {
      const policy = await resolveTargetProtectionInFirestore(batchId, subjectId, childId);
      if (policy.required) {
        const grant = await hasValidGrantForScope(req, policy.matchingScopeKeys);
        if (!grant) {
          res.status(403).json({
            success: false,
            verificationRequired: true,
            error: 'Student verification is required before playing this video.',
          });
          return;
        }
      }
    }

    const resolved = await resolvePwVideoStream({
      batchId,
      subjectId,
      childId,
      videoId: VALID_PW_ID_RX.test(videoId) ? videoId : VALID_PW_ID_RX.test(findKey) ? findKey : childId,
      findKey: VALID_PW_ID_RX.test(findKey) ? findKey : VALID_PW_ID_RX.test(videoId) ? videoId : childId,
      type,
      videoContainerType,
    });

    if (!resolved.ok || !resolved.streamUrl) {
      res.status(resolved.status || 502).json({
        success: false,
        authRequired: resolved.authRequired,
        permissionDenied: Boolean(resolved.permissionDenied),
        dataFrom: resolved.dataFrom || undefined,
        error: resolved.error || 'Failed to resolve playable video stream',
        raw: resolved.raw || null,
      });
      return;
    }

    const proxyManifestUrl = createPwStreamProxySession(resolved.streamUrl);
    const payload = resolved.raw
      ? {
          ...resolved.raw,
          ...(proxyManifestUrl ? { proxyManifestUrl } : {}),
        }
      : {
          success: true,
          url: resolved.streamUrl,
          baseUrl: resolved.baseUrl || resolved.directUrl || resolved.streamUrl,
          urlType: resolved.urlType || '',
          videoContainer: resolved.videoContainer || 'DASH',
          session: resolved.session || null,
          signatureExpireAt: resolved.signatureExpireAt,
          dataFrom: resolved.dataFrom || 'pww.peedablu.com',
          streamUrl: resolved.streamUrl,
          directUrl: resolved.directUrl,
          signedUrl: resolved.signedUrl,
          ...(proxyManifestUrl ? { proxyManifestUrl } : {}),
        };

    res.json(payload);
  });

  // Admin PW API Import / Update inspection route (v2 samfygros.com + batch details + dynamic chapter/content/schedule/video resolution)
  app.post('/api/pw/import', async (req, res) => {
    const pin = String(req.header('x-admin-pin') ?? '');
    if (pin !== ADMIN_PIN) {
      res.status(401).json({ success: false, error: 'Unauthorized admin session' });
      return;
    }
    const batchId = String(req.body?.batchId ?? '').trim();
    const subjectId = String(req.body?.subjectId ?? '').trim();
    const childId = String(req.body?.childId ?? '').trim();
    const customChapterName = String(req.body?.chapterName ?? '').trim().slice(0, 200);
    const upstreamToken = String(req.body?.upstreamToken ?? '').trim().slice(0, 2048);

    if (!VALID_PW_ID_RX.test(batchId)) {
      res.status(400).json({ success: false, error: 'Valid Batch ID is required.' });
      return;
    }
    if (subjectId && !VALID_PW_ID_RX.test(subjectId)) {
      res.status(400).json({ success: false, error: 'Subject ID contains invalid characters.' });
      return;
    }
    if (childId && !VALID_PW_ID_RX.test(childId)) {
      res.status(400).json({ success: false, error: 'Child ID contains invalid characters.' });
      return;
    }

    const upstreamAuthHeaders = resolvePwAuthHeaders(upstreamToken);
    const notes: string[] = [];
    const failed: Array<{ id: string; label: string; category: string; detail: string }> = [];

    // 1. Fetch Batch Details + Subjects (v2 first, fallback /api.php)
    let batch: CachedPwBatch | null = null;
    let subjects: Array<{
      subjectId: string;
      name: string;
      slug: string;
      imageUrl: string;
      fileUrl: string;
      teacherName: string;
      isResources?: boolean;
      orderIndex: number;
    }> = [];
    let anyV2WafBlocked = false;

    const detailsRes = await fetchPwV2WithFallback({
      peedabluPath: `/api/pw/v3/batches/${encodeURIComponent(batchId)}/details`,
      preferPeedablu: true,
      v2Path: `/batches/${encodeURIComponent(batchId)}/details`,
      penpencilPath: `/v3/batches/${encodeURIComponent(batchId)}/details`,
      pwxPath: `/api.php/batch/${encodeURIComponent(batchId)}/details`,
      extraHeaders: upstreamAuthHeaders,
    });
    if (detailsRes.v2WafBlocked) anyV2WafBlocked = true;

    if (detailsRes.ok && detailsRes.json && !Array.isArray(detailsRes.json)) {
      const data = ((detailsRes.json.data || detailsRes.json) as Record<string, unknown>) || {};
      const cardFiles = (data.config as Record<string, unknown> | undefined)?.card as
        | Record<string, unknown>
        | undefined;
      const firstFileUrl = Array.isArray(cardFiles?.files)
        ? extractSafeHttpUrl((cardFiles?.files[0] as Record<string, unknown> | undefined)?.url)
        : '';
      const rawBatchName = String(data.batchName || data.name || `Batch ${batchId}`).slice(0, 200);
      const rawByName = String(data.byName || '').slice(0, 240);
      const rawLang = String(data.language || '').slice(0, 60);
      const rawBoard = String(data.board || (cardFiles?.examTarget as string | undefined) || '').slice(0, 80);
      const rawCls = String(data.class || (cardFiles?.target as string | undefined) || '').slice(0, 60);
      const targetCls = classifyPwClass9Or10({
        name: rawBatchName,
        byName: rawByName,
        className: rawCls,
        slug: String(data.slug || ''),
        language: rawLang,
        board: rawBoard,
      });

      if (targetCls === null) {
        res.status(422).json({
          success: false,
          batch: null,
          subjects: [],
          chapters: [],
          contents: [],
          failed: [
            {
              id: batchId,
              label: rawBatchName,
              category: 'batch',
              detail: `Skipped: "${rawBatchName}" is not a CBSE Class 9th or Class 10th batch.`,
            },
          ],
          notes: ['Only CBSE Class 9th and Class 10th batches are permitted for import.'],
          error: `"${rawBatchName}" is not a CBSE Class 9th or Class 10th batch.`,
        });
        return;
      }

      const normClsName =
        targetCls === '9,10'
          ? 'Class 9th & 10th'
          : targetCls === '10'
            ? 'Class 10th'
            : 'Class 9th';

      batch = {
        id: batchId,
        name: rawBatchName,
        byName: rawByName,
        previewImage: firstFileUrl || extractSafeHttpUrl(data.previewImage),
        startDate: String(data.startDate || '').slice(0, 60),
        endDate: String(data.endDate || '').slice(0, 60),
        language: rawLang,
        className: normClsName,
        batchCode: String(data.batchCode || '').slice(0, 80),
        targetClass: targetCls,
      };

      const subjectsRaw = Array.isArray(data.subjects) ? data.subjects : [];
      subjects = subjectsRaw
        .map((s, idx) => {
          if (!s || typeof s !== 'object') return null;
          const sub = s as Record<string, unknown>;
          const sid = String(sub._id || sub.subjectId || '').trim();
          if (!VALID_PW_ID_RX.test(sid)) return null;
          const imgObj = sub.imageId as Record<string, unknown> | undefined;
          const imageUrl = imgObj?.key
            ? extractSafeHttpUrl(`${String(imgObj.baseUrl || 'https://static.pw.live/')}${String(imgObj.key)}`)
            : extractSafeHttpUrl(sub.imageUrl);
          const fileObj = sub.fileId as Record<string, unknown> | undefined;
          const fileUrl = fileObj?.key
            ? extractSafeHttpUrl(`${String(fileObj.baseUrl || 'https://static.pw.live/')}${String(fileObj.key)}`)
            : extractSafeHttpUrl(sub.fileUrl);
          const teachersRaw = Array.isArray(sub.teacherIds) ? sub.teacherIds : [];
          const teacherName = teachersRaw
            .slice(0, 3)
            .map((t) => {
              if (!t || typeof t !== 'object') return '';
              const tr = t as Record<string, unknown>;
              return `${String(tr.firstName || '').trim()} ${String(tr.lastName || '').trim()}`.trim();
            })
            .filter(Boolean)
            .join(', ')
            .slice(0, 200);
          return {
            subjectId: sid,
            name: String(sub.subject || sub.name || 'Subject').slice(0, 160),
            slug: String(sub.slug || '').slice(0, 200),
            imageUrl,
            fileUrl,
            teacherName,
            isResources: Boolean(sub.isResources),
            orderIndex: idx,
          };
        })
        .filter((item): item is NonNullable<typeof item> => Boolean(item));
    } else {
      const allBatches = await loadPwBatchesCatalog();
      const found = allBatches.find((b) => b.id === batchId);
      if (found && found.targetClass !== null) {
        batch = found;
        notes.push('Batch metadata resolved from PW catalog.');
      } else {
        failed.push({
          id: batchId,
          label: `Batch ${batchId}`,
          category: 'batch',
          detail: detailsRes.error || `Batch details returned HTTP ${detailsRes.status}`,
        });
      }
    }

    // 2. Chapters & Contents containers
    const chapters: PwSubjectContentCacheEntry['chapters'] = [];
    const contents: PwSubjectContentCacheEntry['contents'] = [];

    const defaultChapterSlug = customChapterName
      ? customChapterName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 64) || 'general'
      : 'general';
    const defaultChapterTitle = customChapterName || 'Core Lectures';

    // 3. Paginate topics & contents for single subject OR all batch subjects, resolving schedules & video streams
    const targetSubjectsToImport = subjectId
      ? [{ subjectId, slug: subjects.find((s) => s.subjectId === subjectId)?.slug || '' }]
      : subjects
          .filter((s) => !s.isResources && !/^notices$/i.test(s.name))
          .map((s) => ({ subjectId: s.subjectId, slug: s.slug }));

    let anyTopicsAuthError = false;
    let lastImportTopicsError = '';
    for (let i = 0; i < targetSubjectsToImport.length; i += 3) {
      const chunk = targetSubjectsToImport.slice(i, i + 3);
      const resList = await Promise.all(
        chunk.map((sub) =>
          fetchPwSubjectChaptersAndContents({
            batchId,
            subjectId: sub.subjectId,
            subjectSlug: sub.slug,
            authToken: upstreamToken,
            forceRefresh: true,
            resolveVideoStreams: true,
          })
        )
      );
      for (const r of resList) {
        chapters.push(...r.chapters);
        contents.push(...r.contents);
        failed.push(
          ...r.failedItems.map((fi) => ({
            id: fi.id,
            label: fi.label,
            category: fi.category,
            detail: fi.detail,
          }))
        );
        notes.push(...r.notes);
        if (r.authRequired) anyTopicsAuthError = true;
        if (r.v2WafBlocked) anyV2WafBlocked = true;
        if (r.error) lastImportTopicsError = r.error;
      }
    }

    if (targetSubjectsToImport.length > 0 && chapters.length === 0 && contents.length === 0) {
      notes.push(
        anyTopicsAuthError
          ? `Topics/Lectures require authorization: ${lastImportTopicsError || 'Set active PW Auth Token in Admin Panel -> PW API'}. Batch metadata & ${subjects.length} subjects (with syllabus PDFs) were synced.`
          : `Chapters endpoint returned: ${lastImportTopicsError || 'No published non-empty chapters found yet'}. Batch metadata & ${subjects.length} subjects were synced.`
      );
    }

    // 4. Resolve specific lecture via video.php / play.php when batchId + subjectId + childId are supplied
    if (subjectId && childId) {
      const resolved = await resolvePwVideoStream({
        batchId,
        subjectId,
        childId,
        authToken: upstreamToken,
      });

      if (resolved.ok && resolved.streamUrl) {
        const existingChapterForPlay = chapters.find(
          (c) => c.subjectId === subjectId && c.chapterId === defaultChapterSlug
        );
        if (!existingChapterForPlay) {
          chapters.push({
            batchId,
            subjectId,
            chapterId: defaultChapterSlug,
            name: defaultChapterTitle,
            orderIndex: chapters.length,
          });
        }

        const vidDocId = `${batchId}__${subjectId}__${childId}`.slice(0, 128);
        if (!contents.some((c) => c.id === vidDocId)) {
          contents.push({
            id: vidDocId,
            batchId,
            subjectId,
            childId,
            vid: resolved.vid || childId,
            contentType: 'video',
            title: resolved.topic || 'Video Lecture',
            url: resolved.streamUrl,
            directUrl: resolved.directUrl || resolved.streamUrl,
            streamUrl: resolved.streamUrl,
            signedUrl: resolved.signedUrl || resolved.streamUrl,
            clearKeysJson: resolved.clearKeysJson,
            drmToken: resolved.drmToken,
            signatureExpireAt: resolved.signatureExpireAt,
            chapterId: defaultChapterSlug,
            chapterName: defaultChapterTitle,
            thumbnailUrl: resolved.thumbnail || batch?.previewImage || '',
            durationText: resolved.duration,
            lectureOrder: contents.length,
            source: 'play_api',
          });
        }
      } else {
        failed.push({
          id: childId,
          label: `Lecture (${childId})`,
          category: 'video',
          detail: resolved.error || 'Could not resolve playable video stream',
        });
      }
    }

    res.json({
      success: Boolean(batch || subjects.length > 0 || chapters.length > 0 || contents.length > 0),
      v2WafBlocked: anyV2WafBlocked,
      authRequired: anyTopicsAuthError,
      batch,
      subjects,
      chapters,
      contents,
      failed,
      notes: Array.from(new Set(notes)),
    });
  });

  // Admin: Normalize raw PW v2 JSON fetched from Admin's browser (if server IP hits Cloudflare 403)
  // Validates URLs, resolves video.php streams + ClearKeys, strips empty chapters, preserves deduplication
  app.post('/api/pw/normalize-client-v2', async (req, res) => {
    const pin = String(req.header('x-admin-pin') ?? '');
    if (pin !== ADMIN_PIN) {
      res.status(401).json({ success: false, error: 'Unauthorized admin session' });
      return;
    }
    const batchId = String(req.body?.batchId ?? '').trim();
    const subjectId = String(req.body?.subjectId ?? '').trim();
    const topics = Array.isArray(req.body?.topics) ? (req.body.topics as Array<Record<string, unknown>>) : [];
    const rawTopicContents = Array.isArray(req.body?.rawTopicContents)
      ? (req.body.rawTopicContents as Array<{
          chapterId: string;
          chapterName: string;
          contentType: 'video' | 'note' | 'dpp' | 'other';
          items: Array<Record<string, unknown>>;
        }>)
      : [];

    if (!VALID_PW_ID_RX.test(batchId) || !VALID_PW_ID_RX.test(subjectId)) {
      res.status(400).json({ success: false, error: 'Valid batchId and subjectId are required.' });
      return;
    }

    const processed = await processPwSubjectTopicsAndRawContents({
      batchId,
      subjectId,
      topics,
      rawTopicContents,
      resolveVideoStreams: true,
    });

    res.json({
      success: processed.chapters.length > 0 || processed.contents.length > 0,
      chapters: processed.chapters,
      contents: processed.contents,
      failed: processed.failedItems,
      notes: processed.notes,
    });
  });

  // --- Next Topper API Proxy Routes (https://nt.studybeepro.site/api.php) ---

  // 1. Authorized Next Topper Batches Catalog (supports search, session filter, pagination)
  app.get('/api/nt/batches', requireTurnstileHumanOrAdmin, async (req, res) => {
    try {
      const q = String(req.query.q ?? '').trim().toLowerCase();
      const session = String(req.query.session ?? 'all').trim().toLowerCase();
      const refresh = req.query.refresh === '1';
      const limit = Math.min(Math.max(Number(req.query.limit ?? 24) || 24, 1), 100);
      const page = Math.max(Number(req.query.page ?? 1) || 1, 1);

      const all = await loadNtBatchesCatalog(refresh);
      const filtered = all.filter((b) => {
        if (q && !b.title.toLowerCase().includes(q) && !b.subtitle.toLowerCase().includes(q)) {
          return false;
        }
        if (session === 'latest' && b.isOldSession) return false;
        if (session === 'old' && !b.isOldSession) return false;
        return true;
      });

      const offset = (page - 1) * limit;
      const sliced = filtered.slice(offset, offset + limit);

      res.json({
        success: true,
        total: filtered.length,
        allCount: all.length,
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(filtered.length / limit)),
        hasMore: offset + sliced.length < filtered.length,
        batches: sliced,
      });
    } catch (err) {
      res.status(502).json({
        success: false,
        error: err instanceof Error ? err.message : 'Failed to load Next Topper batches',
      });
    }
  });

  // 2. Course Overview & Tabs (api.php?action=overview&course_id=...)
  app.get('/api/nt/overview', requireTurnstileHumanOrAdmin, async (req, res) => {
    const courseId = String(req.query.course_id ?? '').trim();
    if (!VALID_NT_ID_RX.test(courseId)) {
      res.status(400).json({ success: false, error: 'Valid course_id is required' });
      return;
    }
    const ov = await fetchNtUpstreamJson(
      `/api.php?action=overview&course_id=${encodeURIComponent(courseId)}`,
      { refererPath: `/content.html?course_id=${encodeURIComponent(courseId)}` }
    );
    if (!ov.ok || !ov.json || Array.isArray(ov.json)) {
      res.status(ov.status || 502).json({
        success: false,
        error: ov.error || 'Failed to fetch Next Topper course overview',
      });
      return;
    }
    res.json(ov.json);
  });

  // 3. Course Content & Paginated Folders/Videos/Notes/DPPs/Tests (api.php?action=content)
  app.get('/api/nt/content', requireTurnstileHumanOrAdmin, async (req, res) => {
    const courseId = String(req.query.course_id ?? '').trim();
    const tabId = String(req.query.tab_id ?? '').trim();
    const folderId = String(req.query.folder_id ?? '0').trim() || '0';
    const page = Math.max(Number(req.query.page ?? 1) || 1, 1);
    const limit = Math.min(Math.max(Number(req.query.limit ?? 50) || 50, 1), 100);

    if (!VALID_NT_ID_RX.test(courseId) || !VALID_NT_ID_RX.test(tabId) || !VALID_NT_ID_RX.test(folderId)) {
      res.status(400).json({ success: false, error: 'Valid course_id, tab_id, and folder_id are required' });
      return;
    }

    const qs = new URLSearchParams({
      action: 'content',
      course_id: courseId,
      tab_id: tabId,
      folder_id: folderId,
      page: String(page),
      limit: String(limit),
    });

    const cnt = await fetchNtUpstreamJson(`/api.php?${qs.toString()}`, {
      refererPath: `/content.html?course_id=${encodeURIComponent(courseId)}`,
    });
    if (!cnt.ok || !cnt.json || Array.isArray(cnt.json)) {
      res.status(cnt.status || 502).json({
        success: false,
        error: cnt.error || 'Failed to fetch Next Topper content',
      });
      return;
    }
    res.json(cnt.json);
  });

  interface NtStreamProxySession {
    allowedOrigin: string;
    signedQuery: string;
    expiresAt: number;
  }

  const ntStreamProxySessions = new Map<string, NtStreamProxySession>();

  function createNtStreamProxySession(streamUrl: string): string {
    try {
      const parsed = new URL(streamUrl);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
      if (isPrivateOrDisallowedHost(parsed.hostname)) return '';
      if (/youtube\.com|youtu\.be|vimeo\.com|drive\.google\.com/i.test(parsed.hostname)) {
        return '';
      }
      if (/\.pdf($|\?)/i.test(parsed.pathname)) {
        return '';
      }
      const cleanPath = (parsed.pathname || '/').replace(/^\/+/, '');
      const safePath = cleanPath
        .split('/')
        .map((seg) => encodeURIComponent(decodeURIComponent(seg)))
        .join('/');

      const now = Date.now();
      for (const [k, v] of ntStreamProxySessions.entries()) {
        if (v.expiresAt <= now) ntStreamProxySessions.delete(k);
      }
      if (ntStreamProxySessions.size >= 500) {
        const oldestKey = ntStreamProxySessions.keys().next().value;
        if (oldestKey) ntStreamProxySessions.delete(oldestKey);
      }

      const token = crypto.randomBytes(24).toString('hex');
      ntStreamProxySessions.set(token, {
        allowedOrigin: parsed.origin,
        signedQuery: parsed.search || '',
        expiresAt: now + 6 * 60 * 60 * 1000,
      });
      return `/api/nt/stream/${token}/${safePath || 'playlist.m3u8'}${parsed.search || ''}`;
    } catch {
      return '';
    }
  }

  app.post('/api/nt/stream-session', requireTurnstileHumanOrAdmin, (req, res) => {
    const rawUrl = String(req.body?.url ?? '').trim();
    const proxyUrl = createNtStreamProxySession(rawUrl);
    if (!proxyUrl) {
      res.status(400).json({ success: false, error: 'Invalid or unsupported stream URL' });
      return;
    }
    res.json({ success: true, proxyUrl });
  });

  app.get('/api/nt/stream/:token/*', async (req, res) => {
    const token = String(req.params.token ?? '').trim();
    if (!/^[a-f0-9]{32,64}$/i.test(token)) {
      res.status(400).end();
      return;
    }
    const session = ntStreamProxySessions.get(token);
    if (!session || session.expiresAt <= Date.now()) {
      ntStreamProxySessions.delete(token);
      res.status(404).json({ success: false, error: 'Stream session expired. Please retry.' });
      return;
    }

    const rawSubPath = String((req.params as Record<string, string>)[0] ?? '').trim();
    if (
      !rawSubPath ||
      rawSubPath.startsWith('/') ||
      rawSubPath.includes('..') ||
      rawSubPath.includes('\\') ||
      rawSubPath.includes('://')
    ) {
      res.status(400).end();
      return;
    }

    let targetUrl: URL;
    try {
      targetUrl = new URL(rawSubPath, `${session.allowedOrigin}/`);
    } catch {
      res.status(400).end();
      return;
    }
    if (targetUrl.origin !== session.allowedOrigin) {
      res.status(403).end();
      return;
    }
    const qIdx = req.originalUrl.indexOf('?');
    if (qIdx >= 0 && req.originalUrl.slice(qIdx).length > 1) {
      targetUrl.search = req.originalUrl.slice(qIdx);
    } else if (session.signedQuery) {
      targetUrl.search = session.signedQuery;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    try {
      const forwardHeaders: Record<string, string> = {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        Accept: '*/*',
        Referer: `${NT_UPSTREAM_ORIGIN}/`,
        Origin: NT_UPSTREAM_ORIGIN,
      };
      const rangeHeader = req.header('range');
      if (rangeHeader) {
        forwardHeaders.Range = rangeHeader;
      }

      const upstream = await fetch(targetUrl.toString(), {
        method: 'GET',
        signal: controller.signal,
        headers: forwardHeaders,
      });

      if (!upstream.ok) {
        res.status(upstream.status || 502).end();
        return;
      }

      const ct = (upstream.headers.get('content-type') || '').toLowerCase();
      const lowerPath = targetUrl.pathname.toLowerCase();
      const isM3u8 =
        lowerPath.endsWith('.m3u8') || ct.includes('mpegurl') || ct.includes('x-mpegurl');
      const isMpd = lowerPath.endsWith('.mpd') || ct.includes('dash+xml');

      const toProxiedUri = (rawRef: string): string => {
        try {
          const resolved = new URL(rawRef.trim(), targetUrl);
          if (resolved.origin !== session.allowedOrigin) return rawRef;
          const p = resolved.pathname.replace(/^\/+/, '');
          const s = resolved.search || session.signedQuery || '';
          return `/api/nt/stream/${token}/${p}${s}`;
        } catch {
          return rawRef;
        }
      };

      if (isMpd) {
        let mpdText = await upstream.text();
        const escapedOrigin = session.allowedOrigin.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        mpdText = mpdText.replace(
          new RegExp(`<BaseURL>\\s*${escapedOrigin}[^<]*</BaseURL>`, 'gi'),
          ''
        );
        res.setHeader('Content-Type', 'application/dash+xml');
        res.setHeader('Cache-Control', 'private, max-age=120');
        res.send(mpdText);
        return;
      }

      if (isM3u8) {
        const rawText = await upstream.text();
        const rewritten = rawText
          .split(/\r?\n/)
          .map((line) => {
            const trimmed = line.trim();
            if (!trimmed || trimmed.startsWith('#')) {
              return line.replace(/URI="([^"]+)"/g, (_m, uri: string) => `URI="${toProxiedUri(uri)}"`);
            }
            return toProxiedUri(trimmed);
          })
          .join('\n');
        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
        res.setHeader('Cache-Control', 'no-store');
        res.send(rewritten);
        return;
      }

      res.status(upstream.status);
      if (lowerPath.endsWith('.ts')) {
        res.setHeader('Content-Type', 'video/mp2t');
      } else if (lowerPath.endsWith('.mp4') || lowerPath.endsWith('.m4s')) {
        res.setHeader('Content-Type', ct && ct !== 'application/octet-stream' ? ct : 'video/mp4');
      } else if (ct) {
        res.setHeader('Content-Type', ct);
      }
      const acceptRanges = upstream.headers.get('accept-ranges');
      if (acceptRanges) res.setHeader('Accept-Ranges', acceptRanges);
      const contentRange = upstream.headers.get('content-range');
      if (contentRange) res.setHeader('Content-Range', contentRange);
      const contentLen = upstream.headers.get('content-length');
      if (contentLen && /^\d+$/.test(contentLen)) {
        res.setHeader('Content-Length', contentLen);
      }
      res.setHeader('Cache-Control', 'private, max-age=300');

      if (!upstream.body) {
        res.end();
        return;
      }
      const nodeStream = Readable.fromWeb(upstream.body as Parameters<typeof Readable.fromWeb>[0]);
      req.on('close', () => {
        nodeStream.destroy();
      });
      nodeStream.on('error', () => {
        if (!res.headersSent) res.status(502).end();
        else res.end();
      });
      nodeStream.pipe(res);
    } catch {
      if (!res.headersSent) {
        res.status(502).json({ success: false, error: 'Next Topper stream proxy failed.' });
      }
    } finally {
      clearTimeout(timer);
    }
  });

  // 4. Resolve Original Video / PDF Media URL (mj.php?content_id=...&course_id=...)
  // Enforces active Firestore verification when protected at batch/subject/content level
  app.get('/api/nt/media', requireTurnstileHumanOrAdmin, async (req, res) => {
    const courseId = String(req.query.course_id ?? '').trim();
    const contentId = String(req.query.content_id ?? '').trim();
    const subjectId = String(req.query.subject_id ?? '').trim();
    if (!VALID_NT_ID_RX.test(courseId) || !VALID_NT_ID_RX.test(contentId)) {
      res.status(400).json({ success: false, error: 'Valid course_id and content_id are required' });
      return;
    }

    const adminBypass = hasActiveAdminBypass(req);
    const ntBatchKey = `nt_${courseId}`;
    const policy = await resolveTargetProtectionInFirestore(ntBatchKey, subjectId, contentId);
    if (policy.required && !adminBypass) {
      const grant = await hasValidGrantForScope(req, policy.matchingScopeKeys);
      if (!grant) {
        res.status(403).json({
          success: false,
          verificationRequired: true,
          error: 'Student verification is required before opening this content.',
        });
        return;
      }
    }

    const mj = await fetchNtMediaDetails(courseId, contentId);
    if (!mj.ok || !mj.json || Array.isArray(mj.json)) {
      res.status(mj.status || 502).json({
        success: false,
        error: mj.error || 'Failed to resolve media details from Next Topper',
      });
      return;
    }
    const payload = { ...(mj.json as Record<string, unknown>) };
    const innerData =
      payload.data && typeof payload.data === 'object' && !Array.isArray(payload.data)
        ? (payload.data as Record<string, unknown>)
        : null;
    if (innerData) {
      const fileUrl = String(innerData.file_url || '').trim();
      const proxyStreamUrl = /^https?:\/\//i.test(fileUrl)
        ? createNtStreamProxySession(fileUrl)
        : '';
      if (proxyStreamUrl) {
        payload.data = { ...innerData, proxyStreamUrl };
      }
    }
    res.json(payload);
  });

  interface NtRawContentEntry {
    type?: string;
    entity_id?: string | number;
    title?: string;
    created_at?: string | number;
    data?: Record<string, unknown>;
  }

  interface NtDetectedLiveItem {
    id: string;
    entity_id: string;
    title: string;
    thumbnail: string;
    file_url?: string;
    subjectName: string;
    live_from: string;
    live_to: string;
    start_time: string;
    status: 'LIVE' | 'UPCOMING';
    live_status: number;
  }

  const ntLiveInFlight = new Map<
    string,
    Promise<{ live: NtDetectedLiveItem[]; upcoming: NtDetectedLiveItem[] }>
  >();

  async function runInBatches<T>(
    items: T[],
    concurrency: number,
    worker: (item: T) => Promise<void>
  ): Promise<void> {
    for (let i = 0; i < items.length; i += concurrency) {
      await Promise.all(items.slice(i, i + concurrency).map((item) => worker(item)));
    }
  }

  async function discoverBatchLiveAndUpcoming(courseId: string): Promise<{
    live: NtDetectedLiveItem[];
    upcoming: NtDetectedLiveItem[];
  }> {
    const existingFlight = ntLiveInFlight.get(courseId);
    if (existingFlight) return existingFlight;

    const job = (async () => {
      const live: NtDetectedLiveItem[] = [];
      const upcoming: NtDetectedLiveItem[] = [];
      try {
        const ov = await fetchNtUpstreamJson(
          `/api.php?action=overview&course_id=${encodeURIComponent(courseId)}`,
          { timeoutMs: 7000, refererPath: `/content.html?course_id=${encodeURIComponent(courseId)}` }
        );
        if (!ov.ok || !ov.json || Array.isArray(ov.json)) return { live, upcoming };
        const tabs = Array.isArray((ov.json as { data?: unknown[] }).data)
          ? ((ov.json as { data: Array<Record<string, unknown>> }).data)
          : [];

        const contentTabs = tabs
          .filter((t) => t.type === 'content' && t.tab_id !== undefined)
          .map((t) => String(t.tab_id || '').trim())
          .filter((id) => VALID_NT_ID_RX.test(id));
        if (contentTabs.length === 0) return { live, upcoming };

        const candidates: Array<{
          entityId: string;
          title: string;
          thumbnail: string;
          subjectName: string;
          isLiveFlag: boolean;
          isUpcomingFlag: boolean;
          videoType: number;
          dur: number;
          createdAtSec: number;
          liveFromHint: string;
        }> = [];
        const seenCandidateIds = new Set<string>();
        const nowSec = Math.floor(Date.now() / 1000);

        const collectVideosFromItems = (items: NtRawContentEntry[], subjectName: string) => {
          for (const item of items) {
            if (item.type === 'folder' || item.type === 'test') continue;
            const d = item.data || {};
            if (Number(d.file_type) === 5) continue;
            const isVideo = Number(d.file_type) === 2 || Number(d.content_type) === 2;
            if (!isVideo) continue;

            const entityId = String(item.entity_id ?? d.id ?? '').trim();
            if (!VALID_NT_ID_RX.test(entityId) || seenCandidateIds.has(entityId)) continue;

            const statusStr = String(d.status || '').trim().toLowerCase();
            const hasLiveStatusField = d.live_status !== undefined && d.live_status !== null;
            const rawLiveStatus = hasLiveStatusField ? Number(d.live_status) : -1;
            const isLiveFlag =
              Number(d.is_live || 0) === 1 || rawLiveStatus === 1 || statusStr === 'live';
            const liveFromHint = String(d.live_from || d.start_time || '').trim();
            const isUpcomingFlag =
              Number(d.is_upcoming || 0) === 1 ||
              rawLiveStatus === 0 ||
              statusStr === 'upcoming' ||
              Boolean(liveFromHint);
            const videoType = Number(d.video_type || 0);
            const dur = Number(d.duration || 0);
            const createdAtSec = Number(d.created_at || item.created_at || 0);

            const isCandidate =
              isLiveFlag ||
              (isUpcomingFlag && dur === 0 && videoType !== 1 && videoType !== 4) ||
              (videoType === 3 && dur === 0) ||
              (dur === 0 && videoType !== 1 && videoType !== 4 && createdAtSec >= nowSec - 36 * 3600);
            if (!isCandidate) continue;

            seenCandidateIds.add(entityId);
            candidates.push({
              entityId,
              title: String(item.title || d.title || 'Live Class').trim().slice(0, 240),
              thumbnail: extractSafeHttpUrl(d.thumbnail),
              subjectName: subjectName.trim().slice(0, 80) || 'Live Class',
              isLiveFlag,
              isUpcomingFlag,
              videoType,
              dur,
              createdAtSec,
              liveFromHint,
            });
          }
        };

        for (const tabId of contentTabs.slice(0, 2)) {
          const rootRes = await fetchNtUpstreamJson(
            `/api.php?action=content&course_id=${encodeURIComponent(courseId)}&tab_id=${encodeURIComponent(tabId)}&folder_id=0&page=1&limit=100`,
            { timeoutMs: 7000, refererPath: `/content.html?course_id=${encodeURIComponent(courseId)}` }
          );
          if (!rootRes.ok || !rootRes.json || Array.isArray(rootRes.json)) continue;
          const rootItems = Array.isArray((rootRes.json as { data?: unknown[] }).data)
            ? ((rootRes.json as { data: NtRawContentEntry[] }).data)
            : [];

          collectVideosFromItems(rootItems, 'Live Class');

          const subjectFolders: Array<{ id: string; subjectName: string }> = [];
          for (const item of rootItems) {
            if (item.type !== 'folder') continue;
            const fid = String(item.entity_id ?? item.data?.id ?? '').trim();
            const title = String(item.title || item.data?.title || 'Subject').trim();
            if (VALID_NT_ID_RX.test(fid)) {
              subjectFolders.push({ id: fid, subjectName: title || 'Subject' });
            }
          }

          const prioritizedSubFolders: Array<{ folderId: string; subjectName: string }> = [];
          const secondarySubFolders: Array<{ folderId: string; subjectName: string }> = [];
          const seenFolderIds = new Set<string>();

          await runInBatches(subjectFolders.slice(0, 24), 6, async (sub) => {
            const subRes = await fetchNtUpstreamJson(
              `/api.php?action=content&course_id=${encodeURIComponent(courseId)}&tab_id=${encodeURIComponent(tabId)}&folder_id=${encodeURIComponent(sub.id)}&page=1&limit=60`,
              { timeoutMs: 6500, refererPath: `/content.html?course_id=${encodeURIComponent(courseId)}` }
            );
            if (!subRes.ok || !subRes.json || Array.isArray(subRes.json)) return;
            const subItems = Array.isArray((subRes.json as { data?: unknown[] }).data)
              ? ((subRes.json as { data: NtRawContentEntry[] }).data)
              : [];

            collectVideosFromItems(subItems, sub.subjectName);

            let extraCount = 0;
            for (const child of subItems) {
              if (child.type !== 'folder') continue;
              const childTitle = String(child.title || child.data?.title || '');
              const childId = String(child.entity_id ?? child.data?.id ?? '').trim();
              if (!VALID_NT_ID_RX.test(childId) || seenFolderIds.has(childId)) continue;
              seenFolderIds.add(childId);
              if (/\b(lecture|lectures|live|class|classes|video|videos|upcoming|stream)\b/i.test(childTitle)) {
                prioritizedSubFolders.push({ folderId: childId, subjectName: sub.subjectName });
              } else if (extraCount < 2) {
                extraCount += 1;
                secondarySubFolders.push({ folderId: childId, subjectName: sub.subjectName });
              }
            }
          });

          const subTargets = [...prioritizedSubFolders, ...secondarySubFolders].slice(0, 36);
          await runInBatches(subTargets, 8, async (target) => {
            const lecRes = await fetchNtUpstreamJson(
              `/api.php?action=content&course_id=${encodeURIComponent(courseId)}&tab_id=${encodeURIComponent(tabId)}&folder_id=${encodeURIComponent(target.folderId)}&page=1&limit=30`,
              { timeoutMs: 6000, refererPath: `/content.html?course_id=${encodeURIComponent(courseId)}` }
            );
            if (!lecRes.ok || !lecRes.json || Array.isArray(lecRes.json)) return;
            const lecItems = Array.isArray((lecRes.json as { data?: unknown[] }).data)
              ? ((lecRes.json as { data: NtRawContentEntry[] }).data)
              : [];
            collectVideosFromItems(lecItems, target.subjectName);
          });
        }

        if (candidates.length === 0) return { live, upcoming };

        const boundedCandidates = candidates.slice(0, 24);
        await runInBatches(boundedCandidates, 8, async (cand) => {
          const mjRes = await fetchNtMediaDetails(courseId, cand.entityId, 5500);
          const mjData =
            mjRes.ok && mjRes.json && !Array.isArray(mjRes.json)
              ? ((mjRes.json as { data?: Record<string, unknown> }).data || null)
              : null;

          const liveStatusRaw = mjData?.live_status;
          const liveStatus =
            liveStatusRaw !== undefined && liveStatusRaw !== null
              ? Number(liveStatusRaw)
              : cand.isLiveFlag
                ? 1
                : 0;
          const resolvedDur = Number(mjData?.duration ?? cand.dur) || 0;
          const resolvedVideoType = Number(mjData?.video_type ?? cand.videoType) || 0;
          const liveFrom = String(
            mjData?.live_from || cand.liveFromHint || cand.createdAtSec || ''
          ).trim();
          const liveTo = String(mjData?.live_to || '').trim();
          const liveToSec = Number(liveTo || 0) || 0;

          if (liveStatus === 2 || resolvedDur > 0 || resolvedVideoType === 4) {
            return;
          }
          if (liveStatus === 0 && !cand.isLiveFlag && liveToSec > 0 && nowSec > liveToSec + 3600) {
            return;
          }

          const isCurrentlyLive = cand.isLiveFlag || liveStatus === 1;
          const resolvedFileUrl = extractSafeHttpUrl(mjData?.file_url);
          const entry: NtDetectedLiveItem = {
            id: cand.entityId,
            entity_id: cand.entityId,
            title: String(mjData?.title || cand.title).trim().slice(0, 240),
            thumbnail: extractSafeHttpUrl(mjData?.thumbnail) || cand.thumbnail,
            ...(resolvedFileUrl ? { file_url: resolvedFileUrl } : {}),
            subjectName: cand.subjectName,
            live_from: liveFrom,
            live_to: liveTo,
            start_time: liveFrom,
            status: isCurrentlyLive ? 'LIVE' : 'UPCOMING',
            live_status: isCurrentlyLive ? 1 : 0,
          };

          if (isCurrentlyLive) {
            live.push(entry);
          } else {
            upcoming.push(entry);
          }
        });

        upcoming.sort((a, b) => (Number(a.live_from || 0) || 0) - (Number(b.live_from || 0) || 0));
        return { live, upcoming };
      } catch {
        return { live, upcoming };
      }
    })();

    ntLiveInFlight.set(courseId, job);
    try {
      return await job;
    } finally {
      ntLiveInFlight.delete(courseId);
    }
  }

  // 5. Live & Upcoming Classes inside ANY Batch (livex.php?course_id=... + universal subject/folder auto-detection)
  app.get('/api/nt/live', requireTurnstileHumanOrAdmin, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const courseId = String(req.query.course_id ?? '').trim();
    if (!VALID_NT_ID_RX.test(courseId)) {
      res.status(400).json({ success: false, error: 'Valid course_id is required' });
      return;
    }

    const [lv, detected] = await Promise.all([
      fetchNtUpstreamJson(`/livex.php?course_id=${encodeURIComponent(courseId)}`, {
        refererPath: `/live.html?course_id=${encodeURIComponent(courseId)}`,
      }),
      discoverBatchLiveAndUpcoming(courseId),
    ]);

    const upstreamData =
      lv.ok && lv.json && !Array.isArray(lv.json)
        ? ((lv.json as { data?: { live_classes?: Array<Record<string, unknown>>; upcoming_classes?: Array<Record<string, unknown>> } }).data || {})
        : {};
    const upstreamLive = Array.isArray(upstreamData.live_classes) ? upstreamData.live_classes : [];
    const upstreamUpcoming = Array.isArray(upstreamData.upcoming_classes) ? upstreamData.upcoming_classes : [];

    if (!lv.ok && detected.live.length === 0 && detected.upcoming.length === 0) {
      res.status(lv.status || 502).json({
        success: false,
        error: lv.error || 'Failed to load live classes',
      });
      return;
    }

    const liveIdSet = new Set<string>();
    const mergedLive: Array<NtDetectedLiveItem | Record<string, unknown>> = [];
    for (const item of [...detected.live, ...upstreamLive]) {
      const id = String(item.entity_id ?? item.id ?? '').trim();
      if (id && liveIdSet.has(id)) continue;
      if (id) liveIdSet.add(id);
      mergedLive.push(item);
    }

    const upcomingIdSet = new Set<string>();
    const mergedUpcoming: Array<NtDetectedLiveItem | Record<string, unknown>> = [];
    for (const item of [...detected.upcoming, ...upstreamUpcoming]) {
      const id = String(item.entity_id ?? item.id ?? '').trim();
      if (id && (liveIdSet.has(id) || upcomingIdSet.has(id))) continue;
      if (id) upcomingIdSet.add(id);
      mergedUpcoming.push(item);
    }

    res.json({
      success: true,
      course_id: courseId,
      counts: {
        live: mergedLive.length,
        upcoming: mergedUpcoming.length,
      },
      data: {
        live_classes: mergedLive,
        upcoming_classes: mergedUpcoming,
      },
    });
  });

  // 6. Online Test Support (instructions, data, submit, result, solution)
  app.get('/api/nt/test', requireTurnstileHumanOrAdmin, async (req, res) => {
    const op = String(req.query.op ?? '').trim();
    const testId = String(req.query.test_id ?? '').trim();
    const allowedOps = new Set(['test_instructions', 'test_data', 'test_result', 'test_solution']);
    if (!allowedOps.has(op) || !VALID_NT_ID_RX.test(testId)) {
      res.status(400).json({ success: false, error: 'Valid test op and test_id are required' });
      return;
    }
    const qs = new URLSearchParams({
      action: op,
      test_id: testId,
      ...(op === 'test_instructions' || op === 'test_data' ? { attempt_mode: 'practice' } : {}),
    });
    const tRes = await fetchNtUpstreamJson(`/api.php?${qs.toString()}`, {
      refererPath: '/content.html',
    });
    if (!tRes.ok || !tRes.json || Array.isArray(tRes.json)) {
      res.status(tRes.status || 502).json({
        success: false,
        error: tRes.error || 'Failed to fetch test data',
      });
      return;
    }
    res.json(tRes.json);
  });

  app.post('/api/nt/test-submit', requireTurnstileHumanOrAdmin, async (req, res) => {
    const testId = String(req.body?.test_id ?? '').trim();
    const courseId = String(req.body?.course_id ?? '').trim();
    if (!VALID_NT_ID_RX.test(testId) || !VALID_NT_ID_RX.test(courseId)) {
      res.status(400).json({ success: false, error: 'Valid test_id and course_id are required' });
      return;
    }
    const tRes = await fetchNtUpstreamJson('/api.php?action=test_submit', {
      method: 'POST',
      body: JSON.stringify(req.body),
      refererPath: `/content.html?course_id=${encodeURIComponent(courseId)}`,
    });
    if (!tRes.ok || !tRes.json || Array.isArray(tRes.json)) {
      res.status(tRes.status || 502).json({
        success: false,
        error: tRes.error || 'Failed to submit test',
      });
      return;
    }
    res.json(tRes.json);
  });

  // --- Official S/F (S-ADD-F) Course API Proxy Routes (https://sf.studybeepro.site) ---
  interface SfNormalizedCourse {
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

  let sfCoursesCache: SfNormalizedCourse[] = [];
  let sfCoursesCachedAt = 0;
  let sfCoursesInFlight: Promise<SfNormalizedCourse[]> | null = null;

  function stripSfUpstreamBranding(text: string): string {
    return String(text || '')
      .replace(/study\s*bee(?:\s*pro)?/gi, 'SHADOW STUDY')
      .replace(/studybeepro\.site/gi, 'shadowstudy');
  }

  function classifySfCourse(rawName: string, idStr: string): {
    classLabel: string;
    isCbsePriority: boolean;
    priorityScore: number;
  } {
    const name = rawName.trim();
    const isClass10 = /\b(?:class\s*)?10(?:th)?\b/i.test(name);
    const isClass9 = /\b(?:class\s*)?9(?:th)?\b/i.test(name);
    const isClass11 = /\b(?:class\s*)?11(?:th)?\b/i.test(name);
    const isClass12 = /\b(?:class\s*)?12(?:th)?\b/i.test(name);
    const is2026 = /2026\s*[-–]\s*27|2026-2027/i.test(name);
    const isMainBatch = /\b(foundation|newton)\b/i.test(name);
    const isCrash = /\bcrash\b/i.test(name);
    const numId = Number(idStr) || 0;

    if (isClass10 || isClass9) {
      const classLabel = isClass10 && isClass9
        ? 'Class 9 & 10 CBSE'
        : isClass10
          ? 'Class 10 CBSE'
          : 'Class 9 CBSE';
      let rank = 100;
      if (is2026 && isMainBatch && !isCrash) {
        rank = isClass10 ? 10 : 12;
      } else if (is2026 && isCrash) {
        rank = isClass10 ? 20 : 22;
      } else if (is2026) {
        rank = 30;
      } else {
        rank = 40;
      }
      return {
        classLabel,
        isCbsePriority: true,
        priorityScore: rank * 10000 - Math.min(numId, 9999),
      };
    }

    if (isClass11) {
      return {
        classLabel: 'Class 11',
        isCbsePriority: false,
        priorityScore: (is2026 ? 200 : 220) * 10000 - Math.min(numId, 9999),
      };
    }
    if (isClass12) {
      return {
        classLabel: 'Class 12',
        isCbsePriority: false,
        priorityScore: (is2026 ? 210 : 230) * 10000 - Math.min(numId, 9999),
      };
    }
    if (/\bcuet\b/i.test(name)) {
      return { classLabel: 'CUET', isCbsePriority: false, priorityScore: 300 * 10000 - Math.min(numId, 9999) };
    }
    if (/\b(jee|neet|nda|ca)\b/i.test(name)) {
      const m = name.match(/\b(jee|neet|nda|ca)\b/i);
      return {
        classLabel: (m?.[1] || 'Competitive').toUpperCase(),
        isCbsePriority: false,
        priorityScore: 320 * 10000 - Math.min(numId, 9999),
      };
    }
    return {
      classLabel: 'Boards & Prep',
      isCbsePriority: false,
      priorityScore: 350 * 10000 - Math.min(numId, 9999),
    };
  }

  function rewriteSfMediaPath(rawPath: string): string {
    const trimmed = String(rawPath || '').trim();
    if (!trimmed) return '';
    if (trimmed.startsWith('/api/')) {
      return `/api/sf/upstream${trimmed}`;
    }
    if (trimmed.startsWith(`${SF_UPSTREAM_ORIGIN}/api/`)) {
      return `/api/sf/upstream${trimmed.slice(SF_UPSTREAM_ORIGIN.length)}`;
    }
    return '';
  }

  function buildSfPdfProxyUrl(rawPdfUrl: string, rawProxiedUrl?: string): string {
    const direct = extractSafeHttpUrl(rawPdfUrl);
    if (direct) {
      return `/api/sf/pdf?url=${encodeURIComponent(direct)}`;
    }
    const proxied = extractSafeHttpUrl(rawProxiedUrl);
    if (proxied) {
      try {
        const parsed = new URL(proxied);
        const inner = extractSafeHttpUrl(parsed.searchParams.get('url') || '');
        if (inner) {
          return `/api/sf/pdf?url=${encodeURIComponent(inner)}`;
        }
      } catch {
        // ignore invalid proxied URL
      }
    }
    return '';
  }

  async function loadSfCoursesCatalog(forceRefresh = false): Promise<SfNormalizedCourse[]> {
    const now = Date.now();
    if (!forceRefresh && sfCoursesCache.length > 0 && now - sfCoursesCachedAt < 2 * 60 * 1000) {
      return sfCoursesCache;
    }
    if (sfCoursesInFlight && !forceRefresh) {
      return sfCoursesInFlight;
    }

    const job = (async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 16000);
      try {
        const resp = await fetch(`${SF_UPSTREAM_ORIGIN}/api/courses`, {
          method: 'GET',
          signal: controller.signal,
          headers: {
            Accept: 'application/json, text/plain, */*',
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
            Origin: SF_UPSTREAM_ORIGIN,
            Referer: `${SF_UPSTREAM_ORIGIN}/`,
          },
        });
        if (!resp.ok) {
          throw new Error(`Courses API returned HTTP ${resp.status}`);
        }
        const payload = (await resp.json()) as {
          status?: number;
          data?: Array<Record<string, unknown>>;
        };
        const rawList = Array.isArray(payload?.data) ? payload.data : [];
        const dedup = new Map<string, SfNormalizedCourse>();

        for (const item of rawList) {
          if (!item || typeof item !== 'object') continue;
          const id = String(item.id ?? '').trim();
          const rootFolderId = String(item.root_folder_id ?? '').trim();
          const courseName = stripSfUpstreamBranding(String(item.course_name ?? '').trim());
          if (!VALID_SF_ID_RX.test(id) || !courseName) continue;

          const { classLabel, isCbsePriority, priorityScore } = classifySfCourse(courseName, id);
          if (!dedup.has(id)) {
            dedup.set(id, {
              id,
              course_name: courseName.slice(0, 240),
              course_slug: String(item.course_slug ?? '').trim().slice(0, 200),
              cover_image: extractSafeHttpUrl(item.cover_image),
              video_count: Math.max(0, Number(item.video_count ?? 0) || 0),
              pdf_count: Math.max(0, Number(item.pdf_count ?? 0) || 0),
              test_count: Math.max(0, Number(item.test_count ?? 0) || 0),
              price: Math.max(0, Number(item.price ?? 0) || 0),
              root_folder_id: VALID_SF_ID_RX.test(rootFolderId) ? rootFolderId : '0',
              is_unlocked: Boolean(item.is_unlocked ?? true),
              classLabel,
              isCbsePriority,
              priorityScore,
            });
          }
        }

        const sorted = Array.from(dedup.values()).sort((a, b) => a.priorityScore - b.priorityScore);
        if (sorted.length > 0) {
          sfCoursesCache = sorted;
          sfCoursesCachedAt = Date.now();
        }
        return sorted;
      } finally {
        clearTimeout(timer);
      }
    })();

    sfCoursesInFlight = job;
    try {
      return await job;
    } finally {
      if (sfCoursesInFlight === job) {
        sfCoursesInFlight = null;
      }
    }
  }

  app.get('/api/sf/courses', requireTurnstileHumanOrAdmin, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const forceRefresh = req.query.refresh === '1';
    try {
      const courses = await loadSfCoursesCatalog(forceRefresh);
      res.json({
        success: true,
        total_courses: courses.length,
        cbse_priority_count: courses.filter((c) => c.isCbsePriority).length,
        syncedAtMs: sfCoursesCachedAt || Date.now(),
        data: courses,
      });
    } catch (err) {
      if (sfCoursesCache.length > 0) {
        res.json({
          success: true,
          stale: true,
          total_courses: sfCoursesCache.length,
          cbse_priority_count: sfCoursesCache.filter((c) => c.isCbsePriority).length,
          syncedAtMs: sfCoursesCachedAt || Date.now(),
          data: sfCoursesCache,
        });
        return;
      }
      res.status(502).json({
        success: false,
        error: err instanceof Error ? err.message : 'Failed to fetch batches from S/F API.',
      });
    }
  });

  app.post('/api/sf/folder-contents', requireTurnstileHumanOrAdmin, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const courseId = String(req.body?.course_id ?? '').trim();
    const parentId = String(req.body?.parent_id ?? '').trim();
    if (!VALID_SF_ID_RX.test(courseId) || !VALID_SF_ID_RX.test(parentId)) {
      res.status(400).json({ success: false, error: 'Valid course_id and parent_id are required.' });
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 16000);
    try {
      const resp = await fetch(`${SF_UPSTREAM_ORIGIN}/api/folder-contents`, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/plain, */*',
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          Origin: SF_UPSTREAM_ORIGIN,
          Referer: `${SF_UPSTREAM_ORIGIN}/`,
        },
        body: JSON.stringify({ course_id: courseId, parent_id: parentId }),
      });

      if (!resp.ok) {
        res.status(resp.status || 502).json({
          success: false,
          error: `Folder API returned HTTP ${resp.status}.`,
        });
        return;
      }

      const payload = (await resp.json()) as {
        status?: number;
        message?: string;
        data?: Array<Record<string, unknown>>;
      };
      const rawItems = Array.isArray(payload?.data) ? payload.data : [];
      const seenKeys = new Set<string>();
      const cleanedItems = [];

      for (const item of rawItems) {
        if (!item || typeof item !== 'object') continue;
        const itemId = String(item.id ?? '').trim();
        const materialType = String(item.material_type ?? '').trim().toUpperCase() || 'OTHER';
        const dedupKey = `${materialType}:${itemId || String(item.Title || '')}`;
        if (seenKeys.has(dedupKey)) continue;
        seenKeys.add(dedupKey);

        const safePdfUrl = buildSfPdfProxyUrl(
          String(item.decrypted_pdf_link || item.decrypted_file_link || item.decrypted_download_link || ''),
          String(item.proxied_pdf_url || '')
        );

        cleanedItems.push({
          id: itemId,
          parent_id: String(item.parent_id ?? parentId).trim(),
          Title: stripSfUpstreamBranding(String(item.Title ?? item.title ?? 'Untitled').trim()),
          description: stripSfUpstreamBranding(String(item.description ?? '').trim()),
          material_type: materialType,
          thumbnail: extractSafeHttpUrl(item.thumbnail),
          duration: Math.max(0, Number(item.duration_in_secs ?? item.duration ?? 0) || 0),
          videos_count: Math.max(0, Number(item.videos_count ?? 0) || 0),
          files_count: Math.max(0, Number(item.files_count ?? 0) || 0),
          tests_count: Math.max(0, Number(item.tests_count ?? 0) || 0),
          images_count: Math.max(0, Number(item.images_count ?? 0) || 0),
          date_and_time: String(item.date_and_time ?? item.event_date ?? '').trim(),
          live_status: String(item.live_status ?? '').trim(),
          pdf_proxy_url: safePdfUrl,
        });
      }

      res.json({
        success: true,
        status: payload?.status ?? 200,
        course_id: courseId,
        parent_id: parentId,
        data: cleanedItems,
      });
    } catch (err) {
      res.status(502).json({
        success: false,
        error: err instanceof Error ? err.message : 'Failed to fetch folder contents.',
      });
    } finally {
      clearTimeout(timer);
    }
  });

  app.post('/api/sf/video-details', requireTurnstileHumanOrAdmin, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const courseId = String(req.body?.course_id ?? '').trim();
    const videoId = String(req.body?.video_id ?? '').trim();
    if (!VALID_SF_ID_RX.test(courseId) || !VALID_SF_ID_RX.test(videoId)) {
      res.status(400).json({ success: false, error: 'Valid course_id and video_id are required.' });
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 16000);
    try {
      const resp = await fetch(`${SF_UPSTREAM_ORIGIN}/api/video-details`, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/plain, */*',
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          Origin: SF_UPSTREAM_ORIGIN,
          Referer: `${SF_UPSTREAM_ORIGIN}/`,
        },
        body: JSON.stringify({ course_id: courseId, video_id: videoId }),
      });

      if (!resp.ok) {
        res.status(resp.status || 502).json({
          success: false,
          error: `Video details API returned HTTP ${resp.status}.`,
        });
        return;
      }

      const payload = (await resp.json()) as {
        status?: number;
        proxied_stream_url?: string;
        decrypted_stream_url?: string;
        decrypted_links?: Array<{ quality?: string; url?: string; proxied_url?: string }>;
      };

      const rawLinks = Array.isArray(payload?.decrypted_links) ? payload.decrypted_links : [];
      const rewrittenLinks = rawLinks
        .map((lnk) => {
          const quality = String(lnk?.quality || 'Auto').trim();
          const candidate = rewriteSfMediaPath(String(lnk?.proxied_url || lnk?.url || ''));
          if (!candidate) return null;
          return {
            quality,
            url: candidate,
          };
        })
        .filter((x): x is { quality: string; url: string } => Boolean(x));

      const primaryStreamUrl =
        rewriteSfMediaPath(String(payload?.proxied_stream_url || '')) ||
        rewriteSfMediaPath(String(payload?.decrypted_stream_url || '')) ||
        rewrittenLinks[0]?.url ||
        '';

      res.json({
        success: true,
        status: payload?.status ?? 200,
        course_id: courseId,
        video_id: videoId,
        stream_url: primaryStreamUrl,
        qualities: rewrittenLinks,
      });
    } catch (err) {
      res.status(502).json({
        success: false,
        error: err instanceof Error ? err.message : 'Failed to resolve video playback stream.',
      });
    } finally {
      clearTimeout(timer);
    }
  });

  app.get('/api/sf/pdf', requireTurnstileHumanOrAdmin, async (req, res) => {
    const rawTarget = String(req.query.url ?? '').trim();
    const isDownload = String(req.query.download ?? '') === '1';
    const requestedName = String(req.query.filename ?? '').trim();

    const safeTarget = await validateSafeDownloadUrl(rawTarget);
    if (!safeTarget) {
      res.status(400).json({ success: false, error: 'Valid PDF target URL is required.' });
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 35000);
    try {
      const upstreamUrl = `${SF_PDF_ORIGIN}/pdf?url=${encodeURIComponent(safeTarget.toString())}`;
      const resp = await fetch(upstreamUrl, {
        method: 'GET',
        signal: controller.signal,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          Accept: 'application/pdf,*/*;q=0.8',
          Referer: `${SF_UPSTREAM_ORIGIN}/`,
        },
      });
      if (!resp.ok || !resp.body) {
        res.status(resp.status || 502).json({
          success: false,
          error: `PDF server returned HTTP ${resp.status}.`,
        });
        return;
      }

      const contentType = resp.headers.get('content-type') || 'application/pdf';
      const safeName = sanitizeAttachmentName(requestedName || 'study-notes', '.pdf');
      const asciiFallback = safeName.replace(/[^\x20-\x7E]/g, '_').replace(/"/g, "'");

      res.setHeader('Content-Type', contentType);
      res.setHeader(
        'Content-Disposition',
        `${isDownload ? 'attachment' : 'inline'}; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(safeName)}`
      );
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, max-age=300');
      const contentLen = resp.headers.get('content-length');
      if (contentLen && /^\d+$/.test(contentLen)) {
        res.setHeader('Content-Length', contentLen);
      }

      const nodeStream = Readable.fromWeb(resp.body as Parameters<typeof Readable.fromWeb>[0]);
      nodeStream.on('error', () => {
        if (!res.headersSent) res.status(502).end();
        else res.end();
      });
      nodeStream.pipe(res);
    } catch (err) {
      if (!res.headersSent) {
        res.status(502).json({
          success: false,
          error: err instanceof Error ? err.message : 'PDF proxy failed.',
        });
      }
    } finally {
      clearTimeout(timer);
    }
  });

  app.get('/api/sf/upstream/*', requireTurnstileHumanOrAdmin, async (req, res) => {
    const upstreamSuffix = req.originalUrl.slice('/api/sf/upstream'.length);
    const allowedPrefixes = [
      '/api/drm-playlist.m3u8',
      '/api/proxy-drm-segment',
      '/api/proxy-stream',
      '/api/proxy',
    ];
    if (!allowedPrefixes.some((prefix) => upstreamSuffix.startsWith(prefix))) {
      res.status(400).json({ success: false, error: 'Disallowed upstream stream endpoint.' });
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    try {
      const targetUrl = new URL(upstreamSuffix, SF_UPSTREAM_ORIGIN);
      if (targetUrl.origin !== SF_UPSTREAM_ORIGIN) {
        res.status(400).json({ success: false, error: 'Disallowed upstream origin.' });
        return;
      }

      const forwardHeaders: Record<string, string> = {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        Accept: '*/*',
        Origin: SF_UPSTREAM_ORIGIN,
        Referer: `${SF_UPSTREAM_ORIGIN}/`,
      };
      const rangeHeader = req.header('range');
      if (rangeHeader) {
        forwardHeaders.Range = rangeHeader;
      }

      const resp = await fetch(targetUrl.toString(), {
        method: 'GET',
        signal: controller.signal,
        headers: forwardHeaders,
      });

      if (!resp.ok) {
        res.status(resp.status || 502).end();
        return;
      }

      const contentType = (resp.headers.get('content-type') || '').toLowerCase();
      const isPlaylist =
        targetUrl.pathname.toLowerCase().endsWith('.m3u8') ||
        contentType.includes('mpegurl') ||
        contentType.includes('x-mpegurl');

      if (isPlaylist) {
        const rawText = await resp.text();
        const rewritten = rawText
          .split(/\r?\n/)
          .map((line) => {
            const trimmed = line.trim();
            if (!trimmed) return line;
            if (trimmed.startsWith('/api/')) {
              return `/api/sf/upstream${trimmed}`;
            }
            if (trimmed.startsWith(`${SF_UPSTREAM_ORIGIN}/api/`)) {
              return `/api/sf/upstream${trimmed.slice(SF_UPSTREAM_ORIGIN.length)}`;
            }
            if (trimmed.startsWith('#')) {
              return line.replace(/URI="(\/api\/[^"]+)"/g, 'URI="/api/sf/upstream$1"');
            }
            return line;
          })
          .join('\n');

        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
        res.setHeader('Cache-Control', 'no-store');
        res.send(rewritten);
        return;
      }

      res.status(resp.status);
      if (contentType) res.setHeader('Content-Type', contentType);
      const acceptRanges = resp.headers.get('accept-ranges');
      if (acceptRanges) res.setHeader('Accept-Ranges', acceptRanges);
      const contentRange = resp.headers.get('content-range');
      if (contentRange) res.setHeader('Content-Range', contentRange);
      const contentLen = resp.headers.get('content-length');
      if (contentLen && /^\d+$/.test(contentLen)) {
        res.setHeader('Content-Length', contentLen);
      }
      res.setHeader('Cache-Control', 'private, max-age=300');

      if (!resp.body) {
        res.end();
        return;
      }
      const nodeStream = Readable.fromWeb(resp.body as Parameters<typeof Readable.fromWeb>[0]);
      req.on('close', () => {
        nodeStream.destroy();
      });
      nodeStream.on('error', () => {
        if (!res.headersSent) res.status(502).end();
        else res.end();
      });
      nodeStream.pipe(res);
    } catch (err) {
      if (!res.headersSent) {
        res.status(502).json({
          success: false,
          error: err instanceof Error ? err.message : 'Stream proxy failed.',
        });
      }
    } finally {
      clearTimeout(timer);
    }
  });

  // --- Mission Jeet / Course API Proxy Routes (/api/nig -> https://mjt.khatikgaurav38.workers.dev/) ---
  interface MjtBatchCatalogItem {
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

  const mjtOverviewCache = new Map<string, { data: Record<string, unknown>; cachedAt: number }>();
  const mjtContentCache = new Map<string, { data: Record<string, unknown>; cachedAt: number }>();
  const mjtInFlight = new Map<string, Promise<{ status: number; ok: boolean; json: Record<string, unknown> | null; error?: string }>>();
  let mjtCatalogCache: MjtBatchCatalogItem[] = [];
  let mjtCatalogCachedAt = 0;
  let mjtSweepPromise: Promise<void> | null = null;
  let mjtLastFullSweepAt = 0;
  const mjtDiscoveredIds = new Set<number>(MJT_VERIFIED_COURSE_IDS);

  function isMjtPlaceholderCourse(title: string): boolean {
    const t = title.trim();
    if (!t) return true;
    return /\btesting\b|please\s*don'?t\s*purchase|before\s*payment|after\s*payment|^two\s*course\s*content$|^normal\s*course$/i.test(
      t
    );
  }

  function classifyMjtBatchCategory(title: string): MjtBatchCatalogItem['category'] {
    const t = title.toLowerCase();
    if (/\baits\b|test\s*series/.test(t)) return 'test';
    if (/\bncert\b/.test(t)) return 'ncert';
    if (/\bjee\b/.test(t)) return 'jee';
    if (/\bneet\b/.test(t)) return 'neet';
    if (/10th|9th|mission\s*jeet|release|foundation|prarambh/.test(t)) return 'foundation';
    return 'other';
  }

  async function fetchMjtWorkerJson(
    query: string,
    timeoutMs = 14000
  ): Promise<{ status: number; ok: boolean; json: Record<string, unknown> | null; error?: string }> {
    const existing = mjtInFlight.get(query);
    if (existing) return existing;

    const job = (async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const targetUrl = new URL(`${MJT_UPSTREAM_ORIGIN}/${query.startsWith('?') ? query : `?${query}`}`);
        if (targetUrl.origin !== MJT_UPSTREAM_ORIGIN) {
          return { status: 400, ok: false, json: null, error: 'Disallowed Course API origin' };
        }
        const resp = await fetch(targetUrl.toString(), {
          method: 'GET',
          signal: controller.signal,
          headers: {
            Accept: 'application/json, text/plain, */*',
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
          },
        });
        const text = await resp.text();
        try {
          const parsed = JSON.parse(text) as Record<string, unknown>;
          return { status: resp.status, ok: resp.ok, json: parsed };
        } catch {
          return {
            status: resp.status || 502,
            ok: false,
            json: null,
            error: `Upstream Course API returned non-JSON (${resp.status})`,
          };
        }
      } catch (err) {
        return {
          status: 502,
          ok: false,
          json: null,
          error: err instanceof Error ? err.message : 'Mission Jeet API fetch failed',
        };
      } finally {
        clearTimeout(timer);
      }
    })();

    mjtInFlight.set(query, job);
    try {
      return await job;
    } finally {
      mjtInFlight.delete(query);
    }
  }

  function extractMjtOverviewSummary(courseId: string, payload: Record<string, unknown>): MjtBatchCatalogItem | null {
    if (!payload?.success || !Array.isArray(payload.data) || payload.data.length === 0) return null;
    const sections = payload.data as Array<{
      type?: string;
      data?: Array<{ layout_type?: string; layout_data?: Array<Record<string, unknown>> }>;
    }>;
    const overviewSection = sections.find((s) => s?.type === 'overview') || sections[0];
    const blocks = Array.isArray(overviewSection?.data) ? overviewSection.data : [];
    const detailsBlock = blocks.find((b) => b?.layout_type === 'details');
    const detail = Array.isArray(detailsBlock?.layout_data) ? detailsBlock.layout_data[0] : undefined;
    if (!detail) return null;

    const title = String(detail.title || '').trim();
    if (!title || isMjtPlaceholderCourse(title)) return null;

    const packagesBlock = blocks.find((b) => b?.layout_type === 'packages');
    const packagesList = Array.isArray(packagesBlock?.layout_data) ? packagesBlock.layout_data : [];
    const packageIds: string[] = [];
    for (const pkg of packagesList) {
      const pid = String(pkg?.id ?? '').trim();
      if (VALID_MJT_ID_RX.test(pid)) {
        packageIds.push(pid);
        mjtDiscoveredIds.add(Number(pid));
      }
    }

    let thumb = extractSafeHttpUrl(detail.thumbnail);
    if (!thumb && typeof detail.description === 'string') {
      const imgMatch = detail.description.match(/<img[^>]+src=["'](https?:\/\/[^"']+)["']/i);
      if (imgMatch?.[1]) thumb = extractSafeHttpUrl(imgMatch[1]);
    }

    return {
      id: String(detail.id ?? courseId).trim(),
      title: title.slice(0, 220),
      thumbnail: thumb,
      mrp: String(detail.mrp ?? '').trim(),
      offerPrice: String(detail.offer_price ?? '').trim(),
      category: classifyMjtBatchCategory(title),
      isReleaseCourse: /mission\s*jeet|release\s*course/i.test(title),
      packageCount: packageIds.length,
      packageIds,
    };
  }

  async function loadMjtOverviewCached(
    courseId: string,
    forceRefresh = false
  ): Promise<{ status: number; ok: boolean; json: Record<string, unknown> | null; error?: string }> {
    const now = Date.now();
    const cached = mjtOverviewCache.get(courseId);
    if (!forceRefresh && cached && now - cached.cachedAt < 2 * 60 * 1000) {
      return { status: 200, ok: true, json: cached.data };
    }
    const res = await fetchMjtWorkerJson(`?overview=${encodeURIComponent(courseId)}`);
    if (res.ok && res.json) {
      if (mjtOverviewCache.size > 200) {
        const firstKey = mjtOverviewCache.keys().next().value;
        if (firstKey) mjtOverviewCache.delete(firstKey);
      }
      mjtOverviewCache.set(courseId, { data: res.json, cachedAt: now });
      extractMjtOverviewSummary(courseId, res.json);
    }
    return res;
  }

  function triggerBackgroundMjtDiscoverySweep(): void {
    const now = Date.now();
    if (mjtSweepPromise || now - mjtLastFullSweepAt < 15 * 60 * 1000) return;
    mjtLastFullSweepAt = now;
    mjtSweepPromise = (async () => {
      try {
        const probeIds: number[] = [];
        for (let id = 100; id <= 300; id++) {
          if (!mjtDiscoveredIds.has(id)) probeIds.push(id);
        }
        await runInBatches(probeIds, 3, async (id) => {
          const r = await loadMjtOverviewCached(String(id), false);
          if (r.ok && r.json) {
            const summary = extractMjtOverviewSummary(String(id), r.json);
            if (summary) {
              mjtDiscoveredIds.add(id);
            }
          }
        });
      } catch {
        // ignore background discovery errors
      } finally {
        mjtSweepPromise = null;
      }
    })();
  }

  async function loadMjtCatalog(forceRefresh = false): Promise<MjtBatchCatalogItem[]> {
    const now = Date.now();
    if (!forceRefresh && mjtCatalogCache.length > 0 && now - mjtCatalogCachedAt < 5 * 60 * 1000) {
      return mjtCatalogCache;
    }

    const idsToLoad = Array.from(mjtDiscoveredIds).sort((a, b) => a - b);
    const itemsMap = new Map<string, MjtBatchCatalogItem>();

    await runInBatches(idsToLoad, 4, async (id) => {
      const ov = await loadMjtOverviewCached(String(id), forceRefresh);
      if (ov.ok && ov.json) {
        const summary = extractMjtOverviewSummary(String(id), ov.json);
        if (summary && !itemsMap.has(summary.id)) {
          itemsMap.set(summary.id, summary);
        }
      }
    });

    // Also include any package IDs discovered during the overview pass
    const extraIds = Array.from(mjtDiscoveredIds).filter((id) => !itemsMap.has(String(id)));
    if (extraIds.length > 0) {
      await runInBatches(extraIds, 4, async (id) => {
        const ov = await loadMjtOverviewCached(String(id), forceRefresh);
        if (ov.ok && ov.json) {
          const summary = extractMjtOverviewSummary(String(id), ov.json);
          if (summary && !itemsMap.has(summary.id)) {
            itemsMap.set(summary.id, summary);
          }
        }
      });
    }

    const result = Array.from(itemsMap.values()).sort((a, b) => {
      if (a.isReleaseCourse !== b.isReleaseCourse) return a.isReleaseCourse ? -1 : 1;
      return Number(b.id) - Number(a.id);
    });

    if (result.length > 0) {
      mjtCatalogCache = result;
      mjtCatalogCachedAt = now;
    }

    triggerBackgroundMjtDiscoverySweep();
    return mjtCatalogCache.length > 0 ? mjtCatalogCache : result;
  }

  app.get('/api/nig', requireTurnstileHumanOrAdmin, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const refresh = req.query.refresh === '1';

    if (req.query.overview !== undefined) {
      const courseId = String(req.query.overview ?? '').trim();
      if (!VALID_MJT_ID_RX.test(courseId)) {
        res.status(400).json({ success: false, error: 'Valid numeric courseId is required for overview.' });
        return;
      }
      const ov = await loadMjtOverviewCached(courseId, refresh);
      if (!ov.ok || !ov.json) {
        res.status(ov.status || 502).json({
          success: false,
          error: ov.error || 'Failed to fetch batch overview.',
        });
        return;
      }
      res.json(ov.json);
      return;
    }

    if (req.query.content !== undefined) {
      const courseId = String(req.query.content ?? '').trim();
      const folderId = String(req.query.folder ?? '0').trim() || '0';
      if (!VALID_MJT_ID_RX.test(courseId) || !VALID_MJT_ID_RX.test(folderId)) {
        res.status(400).json({ success: false, error: 'Valid numeric courseId and folderId are required.' });
        return;
      }
      const cacheKey = `${courseId}:${folderId}`;
      const now = Date.now();
      const cached = mjtContentCache.get(cacheKey);
      if (!refresh && cached && now - cached.cachedAt < 45 * 1000) {
        res.json(cached.data);
        return;
      }
      const cnt = await fetchMjtWorkerJson(
        `?content=${encodeURIComponent(courseId)}&folder=${encodeURIComponent(folderId)}`
      );
      if (!cnt.ok || !cnt.json) {
        res.status(cnt.status || 502).json({
          success: false,
          error: cnt.error || 'Failed to fetch batch content.',
        });
        return;
      }
      if (mjtContentCache.size > 400) {
        const firstKey = mjtContentCache.keys().next().value;
        if (firstKey) mjtContentCache.delete(firstKey);
      }
      mjtContentCache.set(cacheKey, { data: cnt.json, cachedAt: now });
      res.json(cnt.json);
      return;
    }

    try {
      const q = String(req.query.q ?? '').trim().toLowerCase();
      const category = String(req.query.category ?? 'all').trim().toLowerCase();
      const limit = Math.min(Math.max(Number(req.query.limit ?? 24) || 24, 1), 100);
      const page = Math.max(Number(req.query.page ?? 1) || 1, 1);

      const all = await loadMjtCatalog(refresh);
      const filtered = all.filter((b) => {
        if (q && !b.title.toLowerCase().includes(q) && !b.id.includes(q)) return false;
        if (category !== 'all' && b.category !== category) return false;
        return true;
      });
      const offset = (page - 1) * limit;
      const sliced = filtered.slice(offset, offset + limit);

      res.json({
        success: true,
        total: filtered.length,
        allCount: all.length,
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(filtered.length / limit)),
        hasMore: offset + sliced.length < filtered.length,
        syncedAtMs: mjtCatalogCachedAt || Date.now(),
        batches: sliced,
      });
    } catch (err) {
      res.status(502).json({
        success: false,
        error: err instanceof Error ? err.message : 'Failed to load Mission Jeet batches',
      });
    }
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const appRootDir = import.meta.dirname || process.cwd();
    const distDir = path.resolve(appRootDir, 'dist');
    const publicDir = path.resolve(appRootDir, 'public');
    app.use(express.static(distDir));
    if (fs.existsSync(publicDir)) {
      app.use(express.static(publicDir));
    }
    app.use('/api', (_req, res) => {
      res.status(404).json({ success: false, error: 'API endpoint not found' });
    });
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const httpServer = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
  httpServer.requestTimeout = 0;
  httpServer.keepAliveTimeout = 65000;
  httpServer.headersTimeout = 66000;
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
