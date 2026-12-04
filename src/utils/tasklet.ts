import type {
  AuthorizedUser,
  DeletedTasklet,
  EffectiveStatus,
  Tasklet,
  TaskletStatus,
  TaskletVisibility,
  UserPreference,
} from '../types';

export const HARDCODED_ADMIN_EMAIL = 'director@spmniwas.in';
export const ITEMS_PER_PAGE = 25;
export const MIN_WORDS = 3;
export const MAX_WORDS = 50;
export const MAX_TITLE_WORDS = 25;

const PREVIEW_TASKLETS_KEY = 'niwas_tasklet_preview_data_v3';
const PREVIEW_USERS_KEY = 'niwas_tasklet_preview_users_v3';
const PREVIEW_PREFS_KEY = 'niwas_tasklet_preview_prefs_v3';
const PREVIEW_SEQ_KEY = 'niwas_tasklet_preview_seq_v3';
const PREVIEW_DELETED_KEY = 'niwas_tasklet_preview_deleted_v2';
const PREVIEW_LOGO_KEY = 'niwas_tasklet_preview_logo_v1';
const CACHED_BRANDING_LOGO_KEY = 'niwas_tasklet_branding_logo_v1';
export const APP_LOGO_MAX_DATA_URL_LENGTH = 250000;
export const APP_LOGO_DATA_URL_REGEX = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;

export function isEmbeddedPreview(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function isSandboxPath(): boolean {
  if (typeof window === 'undefined') return false;
  const p = window.location.pathname.toLowerCase();
  return p === '/sandbox' || p.startsWith('/sandbox/');
}

const IST_OFFSET_MS = 330 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export function getISTDateKey(ms = Date.now()): string {
  return new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10);
}

export function getLastMidnightISTMs(ms = Date.now()): number {
  const istDate = new Date(ms + IST_OFFSET_MS);
  const utcMidnightOfISTDay = Date.UTC(
    istDate.getUTCFullYear(),
    istDate.getUTCMonth(),
    istDate.getUTCDate(),
    0,
    0,
    0,
    0
  );
  return utcMidnightOfISTDay - IST_OFFSET_MS;
}

export function getNextMidnightISTMs(ms = Date.now()): number {
  return getLastMidnightISTMs(ms) + DAY_MS;
}

export function extractTimestampMs(val: unknown): number | null {
  if (!val) return null;
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'object') {
    const maybeTs = val as { toMillis?: () => number; seconds?: number };
    if (typeof maybeTs.toMillis === 'function') {
      return maybeTs.toMillis();
    }
    if (typeof maybeTs.seconds === 'number') {
      return maybeTs.seconds * 1000;
    }
  }
  if (typeof val === 'string') {
    const parsed = Date.parse(val);
    return Number.isNaN(parsed) ? null : parsed;
  }
  return null;
}

export function isSandboxRecordExpired(
  record: { dayIST?: string | null; expiresAtMs?: number | null },
  currentDayIST: string,
  nowMs: number
): boolean {
  if (!record.dayIST || record.dayIST !== currentDayIST) return true;
  if (typeof record.expiresAtMs === 'number' && record.expiresAtMs <= nowMs) return true;
  return false;
}

export function normalizeTasklet(id: string, raw: Record<string, unknown>): Tasklet {
  const rawVisibility = String(raw.visibility || 'private');
  const isPartnerShared = rawVisibility === 'partner' || rawVisibility === 'supervisor';
  const rawPartnerEmail = raw.partnerEmail ?? raw.supervisorEmail ?? null;
  const rawPartnerName = raw.partnerName ?? raw.supervisorName ?? null;
  const rawDayIST = typeof raw.dayIST === 'string' && raw.dayIST.trim() ? raw.dayIST.trim() : undefined;
  const expiresAtMs = extractTimestampMs(raw.expiresAt);

  return {
    id,
    seq: Number(raw.seq || 0),
    title: String(raw.title || ''),
    deadlineISO: String(raw.deadlineISO || ''),
    status: (raw.status as TaskletStatus) || 'Active',
    description: String(raw.description || ''),
    resolvedAtISO: raw.resolvedAtISO ? String(raw.resolvedAtISO) : null,
    createdBy: String(raw.createdBy || ''),
    createdByEmail: String(raw.createdByEmail || '').trim().toLowerCase(),
    createdByUid: String(raw.createdByUid || ''),
    createdAtISO: String(raw.createdAtISO || ''),
    visibility: isPartnerShared ? 'partner' : 'private',
    partnerEmail: isPartnerShared && rawPartnerEmail ? String(rawPartnerEmail).trim().toLowerCase() : null,
    partnerName: isPartnerShared && rawPartnerName ? String(rawPartnerName).trim() : null,
    ...(rawDayIST ? { dayIST: rawDayIST } : {}),
    ...(expiresAtMs !== null ? { expiresAtMs } : {}),
  };
}

export function normalizeDeletedTasklet(id: string, raw: Record<string, unknown>): DeletedTasklet {
  const rawVisibility = String(raw.visibility || 'private');
  const isPartnerShared = rawVisibility === 'partner' || rawVisibility === 'supervisor';
  const rawPartnerEmail = raw.partnerEmail ?? raw.supervisorEmail ?? null;
  const rawPartnerName = raw.partnerName ?? raw.supervisorName ?? null;

  return {
    id,
    seq: Number(raw.seq || 0),
    title: String(raw.title || ''),
    description: String(raw.description || ''),
    status: (raw.status as TaskletStatus) || 'Active',
    deadlineISO: String(raw.deadlineISO || ''),
    createdBy: String(raw.createdBy || ''),
    createdByEmail: String(raw.createdByEmail || '').trim().toLowerCase(),
    createdAtISO: String(raw.createdAtISO || ''),
    visibility: isPartnerShared ? 'partner' : 'private',
    partnerEmail: isPartnerShared && rawPartnerEmail ? String(rawPartnerEmail).trim().toLowerCase() : null,
    partnerName: isPartnerShared && rawPartnerName ? String(rawPartnerName).trim() : null,
    deletedByEmail: String(raw.deletedByEmail || '').trim().toLowerCase(),
    deletedAtISO: String(raw.deletedAtISO || ''),
  };
}

export function createSeedTasklets(): Tasklet[] {
  const now = new Date();
  const inTwoHours = new Date(now.getTime() + 2 * 60 * 60 * 1000);
  const tomorrow = new Date(now.getTime() + 26 * 60 * 60 * 1000);
  const yesterday = new Date(now.getTime() - 20 * 60 * 60 * 1000);
  const twoDaysAgo = new Date(now.getTime() - 48 * 60 * 60 * 1000);

  return [
    {
      id: 'tsk-1',
      seq: 1,
      title: 'Finalize Q4 cloud infrastructure migration plan',
      deadlineISO: inTwoHours.toISOString(),
      status: 'Active',
      description:
        'Review VPC peering rules, confirm database failover SLAs, and sign off on production cutover window with DevOps.',
      resolvedAtISO: null,
      createdBy: 'Arjun Sharma',
      createdByEmail: 'arjun@spmniwas.in',
      createdByUid: 'preview-arjun',
      createdAtISO: twoDaysAgo.toISOString(),
      visibility: 'partner',
      partnerEmail: 'priya@spmniwas.in',
      partnerName: 'Priya Verma',
    },
    {
      id: 'tsk-2',
      seq: 2,
      title: 'Personal annual tax document compilation',
      deadlineISO: tomorrow.toISOString(),
      status: 'Active',
      description: 'Collect investment proofs and rent receipts before submission.',
      resolvedAtISO: null,
      createdBy: 'Arjun Sharma',
      createdByEmail: 'arjun@spmniwas.in',
      createdByUid: 'preview-arjun',
      createdAtISO: now.toISOString(),
      visibility: 'private',
      partnerEmail: null,
      partnerName: null,
    },
    {
      id: 'tsk-3',
      seq: 3,
      title: 'Submit vendor security compliance audit',
      deadlineISO: yesterday.toISOString(),
      status: 'Active',
      description: '',
      resolvedAtISO: null,
      createdBy: 'Priya Verma',
      createdByEmail: 'priya@spmniwas.in',
      createdByUid: 'preview-priya',
      createdAtISO: twoDaysAgo.toISOString(),
      visibility: 'partner',
      partnerEmail: 'arjun@spmniwas.in',
      partnerName: 'Arjun Sharma',
    },
    {
      id: 'tsk-4',
      seq: 4,
      title: 'Audit legacy API deprecation endpoints',
      deadlineISO: twoDaysAgo.toISOString(),
      status: 'Closed',
      description: 'Verified zero external traffic on v1 endpoints and decommissioned legacy gateway routes.',
      resolvedAtISO: yesterday.toISOString(),
      createdBy: 'Arjun Sharma',
      createdByEmail: 'arjun@spmniwas.in',
      createdByUid: 'preview-arjun',
      createdAtISO: twoDaysAgo.toISOString(),
      visibility: 'partner',
      partnerEmail: 'rohan@spmniwas.in',
      partnerName: 'Rohan Mehta',
    },
  ];
}

export function loadPreviewTasklets(): Tasklet[] {
  try {
    const raw = localStorage.getItem(PREVIEW_TASKLETS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.map((item, idx) =>
          normalizeTasklet(String((item as { id?: string }).id || `tsk-${idx + 1}`), item as Record<string, unknown>)
        );
      }
    }
  } catch {
    // Fallback to seed tasklets
  }
  const seeded = createSeedTasklets();
  savePreviewTasklets(seeded);
  try {
    localStorage.setItem(PREVIEW_SEQ_KEY, String(seeded.length));
  } catch {
    // Ignore
  }
  return seeded;
}

export function savePreviewTasklets(tasklets: Tasklet[]): void {
  try {
    localStorage.setItem(PREVIEW_TASKLETS_KEY, JSON.stringify(tasklets));
  } catch {
    // Ignore storage quota errors in preview
  }
}

export function loadPreviewDeletedTasklets(): DeletedTasklet[] {
  try {
    const raw = localStorage.getItem(PREVIEW_DELETED_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.map((item, idx) =>
          normalizeDeletedTasklet(
            String((item as { id?: string }).id || `del-${idx + 1}`),
            item as Record<string, unknown>
          )
        );
      }
    }
  } catch {
    // Fallback
  }
  return [];
}

export function savePreviewDeletedTasklets(items: DeletedTasklet[]): void {
  try {
    localStorage.setItem(PREVIEW_DELETED_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota errors in preview
  }
}

export function getNextPreviewSeq(existingTasklets: Tasklet[]): number {
  const maxExisting = existingTasklets.reduce((max, t) => Math.max(max, t.seq || 0), 0);
  let stored = 0;
  try {
    stored = Number(localStorage.getItem(PREVIEW_SEQ_KEY) || '0') || 0;
  } catch {
    stored = 0;
  }
  const next = Math.max(maxExisting, stored) + 1;
  try {
    localStorage.setItem(PREVIEW_SEQ_KEY, String(next));
  } catch {
    // Ignore
  }
  return next;
}

export function loadPreviewAuthorizedUsers(): AuthorizedUser[] {
  try {
    const raw = localStorage.getItem(PREVIEW_USERS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed as AuthorizedUser[];
      }
    }
  } catch {
    // Fallback to defaults
  }
  const now = Date.now();
  const initial: AuthorizedUser[] = [
    { email: HARDCODED_ADMIN_EMAIL, name: 'Director', createdAtISO: new Date(now - 7 * 86400000).toISOString() },
    { email: 'arjun@spmniwas.in', name: 'Arjun Sharma', createdAtISO: new Date(now - 3 * 86400000).toISOString() },
    { email: 'priya@spmniwas.in', name: 'Priya Verma', createdAtISO: new Date(now - 2 * 86400000).toISOString() },
    { email: 'rohan@spmniwas.in', name: 'Rohan Mehta', createdAtISO: new Date(now - 1 * 86400000).toISOString() },
  ];
  savePreviewAuthorizedUsers(initial);
  return initial;
}

export function savePreviewAuthorizedUsers(users: AuthorizedUser[]): void {
  try {
    localStorage.setItem(PREVIEW_USERS_KEY, JSON.stringify(users));
  } catch {
    // Ignore storage quota errors in preview
  }
}

export function loadPreviewPreference(email: string): UserPreference {
  const normalized = email.trim().toLowerCase();
  try {
    const raw = localStorage.getItem(PREVIEW_PREFS_KEY);
    if (raw) {
      const map = JSON.parse(raw) as Record<string, UserPreference>;
      if (map && map[normalized]) {
        return map[normalized];
      }
    }
  } catch {
    // Fallback
  }
  return {
    email: normalized,
    defaultListScope: 'all',
  };
}

export function savePreviewPreference(pref: UserPreference): void {
  try {
    const raw = localStorage.getItem(PREVIEW_PREFS_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, UserPreference>) : {};
    map[pref.email.trim().toLowerCase()] = pref;
    localStorage.setItem(PREVIEW_PREFS_KEY, JSON.stringify(map));
  } catch {
    // Ignore
  }
}

export function isAdminEmail(email?: string | null): boolean {
  return (email ?? '').trim().toLowerCase() === HARDCODED_ADMIN_EMAIL;
}

export function capitalizeFirst(str: string): string {
  if (!str) return '';
  return str.charAt(0).toUpperCase() + str.slice(1);
}

export function deriveNameFromEmail(
  email?: string | null,
  authorizedUsers: Array<{ email: string; name: string }> = []
): string {
  const normalized = (email ?? '').trim().toLowerCase();
  if (isAdminEmail(normalized)) return 'Director';
  const existing = authorizedUsers.find((u) => u.email === normalized);
  if (existing?.name) return existing.name;
  const localPart = normalized.split('@')[0] || 'Member';
  return localPart
    .split(/[._-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export function isOverdue(tasklet: Pick<Tasklet, 'status' | 'deadlineISO'>, nowMs = Date.now()): boolean {
  if (tasklet.status !== 'Active') return false;
  const deadlineMs = new Date(tasklet.deadlineISO).getTime();
  return !Number.isNaN(deadlineMs) && deadlineMs < nowMs;
}

export function getEffectiveStatus(tasklet: Pick<Tasklet, 'status' | 'deadlineISO'>, nowMs = Date.now()): EffectiveStatus {
  if (tasklet.status === 'Closed') return 'Closed';
  if (tasklet.status === 'Abandoned') return 'Abandoned';
  return isOverdue(tasklet, nowMs) ? 'Overdue' : 'Active';
}

export function formatDateDDMMYY(isoOrDateString?: string | null): string {
  if (!isoOrDateString) return '--';
  const d = new Date(isoOrDateString);
  if (Number.isNaN(d.getTime())) return '--';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yy = String(d.getFullYear()).slice(-2);
  return `${dd}-${mm}-${yy}`;
}

export function formatTimeHHMM(isoString?: string | null): string {
  if (!isoString) return '--:--';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return '--:--';
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${min}`;
}

export function formatDeadline(isoString?: string | null): string {
  return `${formatDateDDMMYY(isoString)} at ${formatTimeHHMM(isoString)}`;
}

export function countWords(text?: string | null): number {
  const trimmed = (text ?? '').trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

export function enforceWordLimit(text: string, maxWords: number): string {
  const trimmedStart = text.replace(/^\s+/, '');
  if (!trimmedStart) return '';
  const words = trimmedStart.trim().split(/\s+/);
  if (words.length <= maxWords) return text;
  const matches = [...text.matchAll(/\S+/g)];
  if (matches.length > maxWords && matches[maxWords].index !== undefined) {
    return text.slice(0, matches[maxWords].index).trimEnd();
  }
  return words.slice(0, maxWords).join(' ');
}

export function isValidLogoDataUrl(val: unknown): val is string {
  return (
    typeof val === 'string' &&
    val.length >= 22 &&
    val.length <= APP_LOGO_MAX_DATA_URL_LENGTH &&
    APP_LOGO_DATA_URL_REGEX.test(val)
  );
}

export function loadPreviewLogo(): string | null {
  try {
    const raw = localStorage.getItem(PREVIEW_LOGO_KEY);
    return isValidLogoDataUrl(raw) ? raw : null;
  } catch {
    return null;
  }
}

export function savePreviewLogo(logoDataUrl: string | null): void {
  try {
    if (logoDataUrl && isValidLogoDataUrl(logoDataUrl)) {
      localStorage.setItem(PREVIEW_LOGO_KEY, logoDataUrl);
    } else {
      localStorage.removeItem(PREVIEW_LOGO_KEY);
    }
  } catch {
    // Ignore storage quota errors in preview
  }
}

export function loadCachedBrandingLogo(): string | null {
  try {
    const raw = localStorage.getItem(CACHED_BRANDING_LOGO_KEY);
    return isValidLogoDataUrl(raw) ? raw : null;
  } catch {
    return null;
  }
}

export function saveCachedBrandingLogo(logoDataUrl: string | null): void {
  try {
    if (logoDataUrl && isValidLogoDataUrl(logoDataUrl)) {
      localStorage.setItem(CACHED_BRANDING_LOGO_KEY, logoDataUrl);
    } else {
      localStorage.removeItem(CACHED_BRANDING_LOGO_KEY);
    }
  } catch {
    // Ignore storage access errors
  }
}

const ALLOWED_LOGO_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/svg+xml',
]);
const ALLOWED_LOGO_EXTENSIONS = /\.(png|jpe?g|webp|gif|svg)$/i;
const MAX_LOGO_UPLOAD_BYTES = 5 * 1024 * 1024;
const TARGET_MAX_LOGO_DATA_URL_LENGTH = 240000;

export async function processLogoFile(file: File): Promise<string> {
  const mime = (file.type || '').toLowerCase();
  if (!ALLOWED_LOGO_MIME_TYPES.has(mime) && !ALLOWED_LOGO_EXTENSIONS.test(file.name)) {
    throw new Error('Please upload a PNG, JPG, WebP, GIF, or SVG image.');
  }
  if (file.size > MAX_LOGO_UPLOAD_BYTES) {
    throw new Error('Logo image must be 5 MB or smaller.');
  }
  if (file.size === 0) {
    throw new Error('Selected image file is empty.');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not read image file. Please try another image.'));
      el.src = objectUrl;
    });

    const srcWidth = img.naturalWidth || 256;
    const srcHeight = img.naturalHeight || 256;

    const renderVariant = (maxDim: number, format: 'image/png' | 'image/webp', quality?: number): string => {
      const scale = Math.min(1, maxDim / Math.max(srcWidth, srcHeight));
      const width = Math.max(1, Math.round(srcWidth * scale));
      const height = Math.max(1, Math.round(srcHeight * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('Browser canvas is unavailable for image processing.');
      }
      ctx.clearRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);
      return canvas.toDataURL(format, quality);
    };

    const attempts: Array<{ maxDim: number; format: 'image/png' | 'image/webp'; quality?: number }> = [
      { maxDim: 256, format: 'image/png' },
      { maxDim: 256, format: 'image/webp', quality: 0.9 },
      { maxDim: 256, format: 'image/webp', quality: 0.8 },
      { maxDim: 192, format: 'image/png' },
      { maxDim: 192, format: 'image/webp', quality: 0.8 },
      { maxDim: 128, format: 'image/webp', quality: 0.75 },
    ];

    for (const attempt of attempts) {
      const dataUrl = renderVariant(attempt.maxDim, attempt.format, attempt.quality);
      if (dataUrl.length <= TARGET_MAX_LOGO_DATA_URL_LENGTH && isValidLogoDataUrl(dataUrl)) {
        return dataUrl;
      }
    }

    throw new Error('Processed logo is still too large. Please upload a simpler or smaller image.');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
