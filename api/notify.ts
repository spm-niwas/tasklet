import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export type EmailTriggerEvent =
  | 'user_added'
  | 'user_removed'
  | 'user_data_cleared'
  | 'tasklet_created_partner'
  | 'tasklet_closed'
  | 'tasklet_abandoned'
  | 'feature_announcement'
  | 'auto_feature_announcement';

interface EmailMessageSpec {
  to: string;
  subject: string;
  html: string;
  text: string;
}

interface EmailPayloadInput {
  event: EmailTriggerEvent;
  actorName: string;
  actorEmail: string;
  appUrl: string;
  targetName?: string;
  targetEmail?: string;
  scopeDescription?: string;
  partnerName?: string;
  partnerEmail?: string;
  taskletSeq?: number;
  taskletTitle?: string;
  taskletDeadlineISO?: string;
  taskletDescription?: string;
  resolvedAtISO?: string;
  recipientEmail?: string;
  recipientName?: string;
  announcementTitle?: string;
  announcementSummary?: string;
  recipients?: Array<{ email: string; name?: string }>;
  isAutoAnnouncement?: boolean;
}

interface VercelApiRequest {
  method?: string;
  headers?: Record<string, string | string[] | undefined>;
  body?: unknown;
}

interface VercelApiResponse {
  status: (code: number) => VercelApiResponse;
  json: (payload: unknown) => void;
}

export interface NotifyHandlerResult {
  status: number;
  body: Record<string, unknown>;
}

const HARDCODED_ADMIN_EMAIL = 'director@spmniwas.in';
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const FIREBASE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

const ADMIN_EVENTS = new Set<EmailTriggerEvent>([
  'user_added',
  'user_removed',
  'user_data_cleared',
  'feature_announcement',
]);

const MEMBER_EVENTS = new Set<EmailTriggerEvent>([
  'tasklet_created_partner',
  'tasklet_closed',
  'tasklet_abandoned',
]);

const AUTO_MEMBER_OR_ADMIN_EVENTS = new Set<EmailTriggerEvent>(['auto_feature_announcement']);

let cachedCerts: Record<string, string> = {};
let certsExpiresAtMs = 0;

interface FirebaseWebConfig {
  projectId: string;
  apiKey: string;
  databaseId: string;
}

interface ReleaseNotesSpec {
  versionId: string;
  title: string;
  summary: string;
}

function readJsonCandidate<T>(relativeFileName: string): T | null {
  const candidates = [path.resolve(process.cwd(), relativeFileName)];
  try {
    const here = path.dirname(fileURLToPath(import.meta.url));
    candidates.unshift(path.resolve(here, `../${relativeFileName}`));
  } catch {
    // Ignore when bundled into CommonJS or without import.meta.url
  }

  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) {
        return JSON.parse(fs.readFileSync(candidate, 'utf8')) as T;
      }
    } catch {
      // Try next candidate
    }
  }
  return null;
}

function loadFirebaseWebConfig(): FirebaseWebConfig {
  const envProjectId = (process.env.FIREBASE_PROJECT_ID || '').trim();
  const envApiKey = (process.env.FIREBASE_API_KEY || '').trim();
  const envDbId = (process.env.FIREBASE_DATABASE_ID || '').trim();

  const fileConfig = readJsonCandidate<{
    projectId?: string;
    apiKey?: string;
    firestoreDatabaseId?: string;
  }>('firebase-applet-config.json');

  const rawFileProject = (fileConfig?.projectId || '').trim();
  const safeFileProject = rawFileProject && rawFileProject !== 'remixed-project-id' ? rawFileProject : '';

  return {
    projectId: envProjectId || safeFileProject,
    apiKey: envApiKey || (fileConfig?.apiKey || '').trim(),
    databaseId: envDbId || (fileConfig?.firestoreDatabaseId || '(default)').trim(),
  };
}

function loadLatestReleaseNotes(): ReleaseNotesSpec | null {
  const parsed = readJsonCandidate<Partial<ReleaseNotesSpec>>('release-notes.json');
  if (!parsed) return null;
  const versionId = cleanOptionalString(parsed.versionId, 80);
  const title = cleanOptionalString(parsed.title, 160);
  const summary = cleanOptionalString(parsed.summary, 3000);
  if (!versionId || !title || !summary) return null;
  return { versionId, title, summary };
}

function base64UrlToBuffer(input: string): Buffer {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  return Buffer.from(padded, 'base64');
}

async function fetchFirebasePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && certsExpiresAtMs > now && Object.keys(cachedCerts).length > 0) {
    return cachedCerts;
  }

  const resp = await fetch(FIREBASE_CERTS_URL);
  if (!resp.ok) {
    throw new Error(`Unable to fetch Google public certificates (HTTP ${resp.status}).`);
  }

  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = /max-age=(\d+)/i.exec(cacheControl);
  const maxAgeSec = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;
  const certs = (await resp.json()) as Record<string, string>;

  cachedCerts = certs;
  certsExpiresAtMs = now + Math.max(60, maxAgeSec) * 1000;
  return cachedCerts;
}

async function verifyFirebaseIdToken(
  token: string,
  projectId: string
): Promise<{ uid: string; email: string; emailVerified: boolean; name: string }> {
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed Firebase authentication token.');
  }

  const [headerB64, payloadB64, sigB64] = parts;
  let header: { alg?: unknown; kid?: unknown };
  try {
    header = JSON.parse(base64UrlToBuffer(headerB64).toString('utf8')) as {
      alg?: unknown;
      kid?: unknown;
    };
  } catch {
    throw new Error('Invalid Firebase authentication token.');
  }

  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
    throw new Error('Unsupported token header.');
  }

  let certs = await fetchFirebasePublicCerts(false);
  let certPem = certs[header.kid];
  if (!certPem) {
    certs = await fetchFirebasePublicCerts(true);
    certPem = certs[header.kid];
  }
  if (!certPem) {
    throw new Error('Unknown Firebase signing key.');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const validSig = verifier.verify(certPem, base64UrlToBuffer(sigB64));
  if (!validSig) {
    throw new Error('Invalid Firebase token signature.');
  }

  let payload: {
    exp?: unknown;
    iat?: unknown;
    auth_time?: unknown;
    aud?: unknown;
    iss?: unknown;
    sub?: unknown;
    email?: unknown;
    email_verified?: unknown;
    name?: unknown;
  };
  try {
    payload = JSON.parse(base64UrlToBuffer(payloadB64).toString('utf8')) as typeof payload;
  } catch {
    throw new Error('Invalid Firebase authentication token.');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    throw new Error('Firebase authentication token has expired.');
  }
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) {
    throw new Error('Firebase authentication token issued-at timestamp is invalid.');
  }
  if (typeof payload.auth_time !== 'number' || payload.auth_time > nowSec + 300) {
    throw new Error('Firebase authentication timestamp is invalid.');
  }
  if (payload.aud !== projectId) {
    throw new Error('Firebase authentication token audience mismatch.');
  }
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) {
    throw new Error('Firebase authentication token issuer mismatch.');
  }
  if (typeof payload.sub !== 'string' || !payload.sub || payload.sub.length > 128) {
    throw new Error('Firebase authentication token subject is invalid.');
  }

  const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
  const name = typeof payload.name === 'string' && payload.name.trim() ? payload.name.trim() : email;

  return {
    uid: payload.sub,
    email,
    emailVerified: payload.email_verified === true,
    name,
  };
}

function cleanOptionalString(val: unknown, maxLen: number): string | undefined {
  if (typeof val !== 'string') return undefined;
  const trimmed = val.trim();
  if (!trimmed) return undefined;
  return trimmed.slice(0, maxLen);
}

function cleanOptionalEmail(val: unknown): string | undefined {
  const str = cleanOptionalString(val, 160)?.toLowerCase();
  if (!str || !EMAIL_REGEX.test(str)) return undefined;
  return str;
}

function parseSafeAppsScriptUrl(rawUrl: string): { url: string | null; reason?: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { url: null, reason: 'APPS_SCRIPT_URL is not configured on the server.' };
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') {
      return { url: null, reason: 'APPS_SCRIPT_URL must start with https://.' };
    }
    const host = parsed.hostname.toLowerCase();
    if (host !== 'script.google.com' && host !== 'script.googleusercontent.com') {
      return { url: null, reason: 'APPS_SCRIPT_URL must point to script.google.com.' };
    }
    if (host === 'script.google.com' && !parsed.pathname.endsWith('/exec')) {
      return {
        url: null,
        reason: 'APPS_SCRIPT_URL must be the deployed Web App URL ending in /exec.',
      };
    }
    return { url: parsed.toString() };
  } catch {
    return { url: null, reason: 'APPS_SCRIPT_URL is not a valid URL.' };
  }
}

function resolveSafeAppUrl(): string {
  const configured = (process.env.APP_URL || '').trim();
  if (configured && configured !== 'MY_APP_URL') {
    return configured;
  }
  const prodHost = (process.env.VERCEL_PROJECT_PRODUCTION_URL || '').trim();
  if (prodHost) {
    return `https://${prodHost}`;
  }
  const previewHost = (process.env.VERCEL_URL || '').trim();
  if (previewHost) {
    return `https://${previewHost}`;
  }
  return '';
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeHttpUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    // Ignore invalid URL
  }
  return '';
}

function formatReadableTimestamp(iso?: string): string {
  if (!iso) return 'Not specified';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return escapeHtml(iso);
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
    timeZoneName: 'short',
  });
}

function renderBadgeHtml(label: string, tone: 'emerald' | 'rose' | 'amber' | 'slate'): string {
  const palette: Record<typeof tone, { bg: string; fg: string; border: string }> = {
    emerald: { bg: '#ecfdf5', fg: '#065f46', border: '#a7f3d0' },
    rose: { bg: '#fff1f2', fg: '#be123c', border: '#fecdd3' },
    amber: { bg: '#fffbeb', fg: '#92400e', border: '#fde68a' },
    slate: { bg: '#f1f5f9', fg: '#334155', border: '#cbd5e1' },
  };
  const c = palette[tone];
  return `<span style="display:inline-block;padding:4px 10px;border-radius:6px;background-color:${c.bg};color:${c.fg};border:1px solid ${c.border};font-size:12px;font-weight:700;letter-spacing:0.01em;">${escapeHtml(label)}</span>`;
}

function renderMetadataRows(rows: Array<{ label: string; value: string; mono?: boolean }>): string {
  if (rows.length === 0) return '';
  const cells = rows
    .map(
      (r) => `
      <tr>
        <td style="padding:10px 14px;border-bottom:1px solid #e2e8f0;font-size:12px;font-weight:600;color:#64748b;width:36%;vertical-align:top;">${escapeHtml(r.label)}</td>
        <td style="padding:10px 14px;border-bottom:1px solid #e2e8f0;font-size:13px;font-weight:600;color:#0f172a;${
          r.mono ? 'font-family:ui-monospace,SFMono-Regular,Menlo,monospace;' : ''
        }vertical-align:top;">${escapeHtml(r.value)}</td>
      </tr>`
    )
    .join('');

  return `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:20px 0;border:1px solid #e2e8f0;border-radius:10px;border-collapse:separate;overflow:hidden;background-color:#f8fafc;">
      ${cells}
    </table>
  `;
}

function wrapHtmlEmail(opts: {
  preheader: string;
  badgeLabel: string;
  badgeTone: 'emerald' | 'rose' | 'amber' | 'slate';
  heading: string;
  greeting: string;
  introParagraph: string;
  metadataRows?: Array<{ label: string; value: string; mono?: boolean }>;
  quoteLabel?: string;
  quoteBody?: string;
  noteParagraph?: string;
  ctaLabel?: string;
  ctaUrl?: string;
}): string {
  const safeCtaUrl = opts.ctaUrl ? sanitizeHttpUrl(opts.ctaUrl) : '';
  const metadataHtml = opts.metadataRows ? renderMetadataRows(opts.metadataRows) : '';
  const quoteHtml =
    opts.quoteBody !== undefined
      ? `
      <div style="margin:18px 0;padding:14px 16px;background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;">
        ${
          opts.quoteLabel
            ? `<p style="margin:0 0 6px 0;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;color:#64748b;">${escapeHtml(opts.quoteLabel)}</p>`
            : ''
        }
        <p style="margin:0;font-size:13px;line-height:1.6;color:#334155;white-space:pre-line;">${escapeHtml(opts.quoteBody)}</p>
      </div>`
      : '';

  const ctaHtml =
    safeCtaUrl && opts.ctaLabel
      ? `
      <table role="presentation" cellpadding="0" cellspacing="0" style="margin:24px 0 8px 0;">
        <tr>
          <td style="border-radius:10px;background-color:#059669;">
            <a href="${escapeHtml(safeCtaUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:12px 22px;font-size:14px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:10px;">${escapeHtml(opts.ctaLabel)}</a>
          </td>
        </tr>
      </table>`
      : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(opts.heading)}</title>
</head>
<body style="margin:0;padding:0;background-color:#f1f5f9;font-family:'Plus Jakarta Sans',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(opts.preheader)}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f1f5f9;padding:28px 14px;">
    <tr>
      <td align="center">
        <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background-color:#ffffff;border:1px solid #e2e8f0;border-radius:16px;overflow:hidden;">
          <tr>
            <td style="padding:20px 28px;background-color:#059669;color:#ffffff;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                <tr>
                  <td style="font-size:18px;font-weight:800;letter-spacing:-0.01em;color:#ffffff;">NIWAS Tasklet</td>
                  <td align="right" style="font-size:12px;font-weight:600;color:#d1fae5;">Activity Notification</td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:28px;">
              <div style="margin-bottom:14px;">${renderBadgeHtml(opts.badgeLabel, opts.badgeTone)}</div>
              <h1 style="margin:0 0 14px 0;font-size:20px;line-height:1.3;font-weight:800;color:#0f172a;">${escapeHtml(opts.heading)}</h1>
              <p style="margin:0 0 12px 0;font-size:14px;line-height:1.6;color:#334155;">${escapeHtml(opts.greeting)}</p>
              <p style="margin:0 0 8px 0;font-size:14px;line-height:1.6;color:#334155;">${escapeHtml(opts.introParagraph)}</p>
              ${metadataHtml}
              ${quoteHtml}
              ${
                opts.noteParagraph
                  ? `<p style="margin:14px 0 0 0;font-size:13px;line-height:1.6;color:#475569;">${escapeHtml(opts.noteParagraph)}</p>`
                  : ''
              }
              ${ctaHtml}
            </td>
          </tr>
          <tr>
            <td style="padding:16px 28px;background-color:#f8fafc;border-top:1px solid #e2e8f0;font-size:11px;line-height:1.5;color:#64748b;">
              Sent automatically by <strong>NIWAS Tasklet</strong>. Please do not reply directly to this system notification.
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function buildNotificationEmails(input: EmailPayloadInput): EmailMessageSpec[] {
  const actorLabel = input.actorName || input.actorEmail;
  const appUrl = sanitizeHttpUrl(input.appUrl);

  switch (input.event) {
    case 'user_added': {
      if (!input.targetEmail) return [];
      const name = input.targetName || input.targetEmail;
      const subject = 'Welcome to NIWAS Tasklet — Account Authorized';
      const intro = `${actorLabel} (${input.actorEmail}) has authorized your Google account to access NIWAS Tasklet.`;
      const note =
        'Sign in with your authorized Google account to create deadline tasklets, optionally add any teammate as a Partner per tasklet, or keep tasklets private.';
      return [
        {
          to: input.targetEmail,
          subject,
          html: wrapHtmlEmail({
            preheader: `${actorLabel} added you to NIWAS Tasklet.`,
            badgeLabel: 'Account Added',
            badgeTone: 'emerald',
            heading: 'You Have Been Added to NIWAS Tasklet',
            greeting: `Hello ${name},`,
            introParagraph: intro,
            metadataRows: [
              { label: 'Authorized Account', value: input.targetEmail },
              { label: 'Added By', value: `${actorLabel} (${input.actorEmail})` },
            ],
            noteParagraph: note,
            ctaLabel: appUrl ? 'Open NIWAS Tasklet' : undefined,
            ctaUrl: appUrl || undefined,
          }),
          text: `Hello ${name},\n\n${intro}\n\nAuthorized Account: ${input.targetEmail}\nAdded By: ${actorLabel} (${input.actorEmail})\n\n${note}${appUrl ? `\n\nOpen NIWAS Tasklet: ${appUrl}` : ''}`,
        },
      ];
    }

    case 'user_removed': {
      if (!input.targetEmail) return [];
      const name = input.targetName || input.targetEmail;
      const subject = 'NIWAS Tasklet — Account Access Removed';
      const intro = `${actorLabel} (${input.actorEmail}) has removed your account from the NIWAS Tasklet authorized users directory.`;
      const note =
        'You will no longer be able to sign in or be added as a Partner on tasklets. If this was unexpected, please contact the Admin.';
      return [
        {
          to: input.targetEmail,
          subject,
          html: wrapHtmlEmail({
            preheader: 'Your NIWAS Tasklet access has been removed.',
            badgeLabel: 'Access Removed',
            badgeTone: 'rose',
            heading: 'Account Access Removed',
            greeting: `Hello ${name},`,
            introParagraph: intro,
            metadataRows: [
              { label: 'Account', value: input.targetEmail },
              { label: 'Removed By', value: `${actorLabel} (${input.actorEmail})` },
            ],
            noteParagraph: note,
          }),
          text: `Hello ${name},\n\n${intro}\n\n${note}`,
        },
      ];
    }

    case 'user_data_cleared': {
      if (!input.targetEmail) return [];
      const name = input.targetName || input.targetEmail;
      const scope = input.scopeDescription || 'selected tasklet data';
      const subject = 'NIWAS Tasklet — Tasklet Data Cleared by Admin';
      const intro = `${actorLabel} (${input.actorEmail}) permanently cleared ${scope} under your account.`;
      return [
        {
          to: input.targetEmail,
          subject,
          html: wrapHtmlEmail({
            preheader: `Admin cleared ${scope} for your account.`,
            badgeLabel: 'Data Cleared',
            badgeTone: 'amber',
            heading: 'Tasklet Data Cleared',
            greeting: `Hello ${name},`,
            introParagraph: intro,
            metadataRows: [
              { label: 'Account', value: input.targetEmail },
              { label: 'Deletion Scope', value: scope },
              { label: 'Action By', value: `${actorLabel} (${input.actorEmail})` },
            ],
            ctaLabel: appUrl ? 'Open NIWAS Tasklet' : undefined,
            ctaUrl: appUrl || undefined,
          }),
          text: `Hello ${name},\n\n${intro}\n\nDeletion Scope: ${scope}\nAction By: ${actorLabel} (${input.actorEmail})`,
        },
      ];
    }

    case 'tasklet_created_partner': {
      if (!input.partnerEmail || !input.taskletSeq || !input.taskletTitle) return [];
      const partnerName = input.partnerName || input.partnerEmail;
      const seqStr = `#${input.taskletSeq}`;
      const deadlineStr = formatReadableTimestamp(input.taskletDeadlineISO);
      const subject = `[${seqStr}] New Tasklet Shared With You: ${input.taskletTitle}`;
      const intro = `${actorLabel} (${input.actorEmail}) created a new tasklet and added you as Partner.`;
      return [
        {
          to: input.partnerEmail,
          subject,
          html: wrapHtmlEmail({
            preheader: `${seqStr} ${input.taskletTitle} — Due ${deadlineStr}`,
            badgeLabel: `${seqStr} · Partner Tasklet`,
            badgeTone: 'emerald',
            heading: input.taskletTitle,
            greeting: `Hello ${partnerName},`,
            introParagraph: intro,
            metadataRows: [
              { label: 'Tasklet ID', value: seqStr, mono: true },
              { label: 'Created By', value: `${actorLabel} (${input.actorEmail})` },
              { label: 'Deadline', value: deadlineStr, mono: true },
            ],
            noteParagraph:
              'You can view this tasklet under your Partner filter, add progress notes, Close, or Abandon it.',
            ctaLabel: appUrl ? `Open Tasklet ${seqStr}` : undefined,
            ctaUrl: appUrl || undefined,
          }),
          text: `Hello ${partnerName},\n\n${intro}\n\nTasklet: ${seqStr} ${input.taskletTitle}\nDeadline: ${deadlineStr}${appUrl ? `\n\nOpen: ${appUrl}` : ''}`,
        },
      ];
    }

    case 'tasklet_closed':
    case 'tasklet_abandoned': {
      if (!input.recipientEmail || !input.taskletSeq || !input.taskletTitle) return [];
      const isClosed = input.event === 'tasklet_closed';
      const statusWord = isClosed ? 'Closed' : 'Abandoned';
      const seqStr = `#${input.taskletSeq}`;
      const recipientName = input.recipientName || input.recipientEmail;
      const resolvedStr = formatReadableTimestamp(input.resolvedAtISO);
      const deadlineStr = formatReadableTimestamp(input.taskletDeadlineISO);
      const subject = `[${seqStr}] Tasklet ${statusWord}: ${input.taskletTitle}`;
      const intro = `${actorLabel} (${input.actorEmail}) marked tasklet ${seqStr} as ${statusWord}.`;
      return [
        {
          to: input.recipientEmail,
          subject,
          html: wrapHtmlEmail({
            preheader: `${seqStr} ${input.taskletTitle} was marked ${statusWord} by ${actorLabel}.`,
            badgeLabel: `${seqStr} · ${statusWord}`,
            badgeTone: isClosed ? 'emerald' : 'amber',
            heading: input.taskletTitle,
            greeting: `Hello ${recipientName},`,
            introParagraph: intro,
            metadataRows: [
              { label: 'Tasklet ID', value: seqStr, mono: true },
              { label: 'Final Status', value: statusWord },
              { label: `${statusWord} By`, value: `${actorLabel} (${input.actorEmail})` },
              { label: 'Original Deadline', value: deadlineStr, mono: true },
              { label: `${statusWord} On`, value: resolvedStr, mono: true },
            ],
            quoteLabel: 'Final Recorded Description',
            quoteBody: input.taskletDescription || 'No description provided.',
            ctaLabel: appUrl ? 'View Archived Tasklet' : undefined,
            ctaUrl: appUrl || undefined,
          }),
          text: `Hello ${recipientName},\n\n${intro}\n\nTasklet: ${seqStr} ${input.taskletTitle}\nStatus: ${statusWord}\nFinal Description:\n${input.taskletDescription || 'No description provided.'}`,
        },
      ];
    }
    case 'feature_announcement':
    case 'auto_feature_announcement': {
      const title = input.announcementTitle;
      const summary = input.announcementSummary;
      const recipients = input.recipients || [];
      if (!title || !summary || recipients.length === 0) return [];

      const subject = `NIWAS Tasklet Update: ${title}`;
      const intro = input.isAutoAnnouncement
        ? 'New features and improvements have been added to NIWAS Tasklet.'
        : `${actorLabel} (${input.actorEmail}) has rolled out new features in NIWAS Tasklet.`;

      return recipients.map((recipient) => {
        const displayName = recipient.name || recipient.email;
        return {
          to: recipient.email,
          subject,
          html: wrapHtmlEmail({
            preheader: `${title} — New features added to NIWAS Tasklet.`,
            badgeLabel: "What's New",
            badgeTone: 'emerald',
            heading: title,
            greeting: `Hello ${displayName},`,
            introParagraph: intro,
            quoteLabel: 'New Features & Improvements',
            quoteBody: summary,
            noteParagraph:
              'Sign in to NIWAS Tasklet to try these updates right away, or test them safely in the Practice Sandbox.',
            ctaLabel: appUrl ? 'Open NIWAS Tasklet' : undefined,
            ctaUrl: appUrl || undefined,
          }),
          text: `Hello ${displayName},\n\n${intro}\n\n${title}\n\n${summary}${
            appUrl ? `\n\nOpen NIWAS Tasklet: ${appUrl}` : ''
          }`,
        };
      });
    }
  }
}

async function deliverEmails(messages: EmailMessageSpec[]): Promise<{
  configured: boolean;
  deliveredCount: number;
  failedCount: number;
  lastError?: string;
}> {
  if (messages.length === 0) {
    return { configured: true, deliveredCount: 0, failedCount: 0 };
  }

  const urlCheck = parseSafeAppsScriptUrl(process.env.APPS_SCRIPT_URL || '');
  const appsScriptSecret = (process.env.APPS_SCRIPT_SECRET || '').trim();

  if (!urlCheck.url) {
    return {
      configured: false,
      deliveredCount: 0,
      failedCount: messages.length,
      lastError: urlCheck.reason || 'Email delivery is not configured on the server.',
    };
  }

  let deliveredCount = 0;
  let failedCount = 0;
  let lastError: string | undefined;

  const sendSingle = async (msg: EmailMessageSpec) => {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 15000);
    try {
      const resp = await fetch(urlCheck.url!, {
        method: 'POST',
        redirect: 'follow',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          secret: appsScriptSecret,
          to: msg.to,
          subject: msg.subject,
          htmlBody: msg.html,
          textBody: msg.text,
          senderName: 'NIWAS Tasklet',
        }),
      });
      const bodyText = await resp.text();
      if (!resp.ok) {
        throw new Error(`Apps Script HTTP ${resp.status}`);
      }
      let parsedJson: { ok?: boolean; error?: string } | null = null;
      try {
        parsedJson = JSON.parse(bodyText) as { ok?: boolean; error?: string };
      } catch {
        parsedJson = null;
      }
      if (parsedJson && parsedJson.ok === false) {
        throw new Error(parsedJson.error || 'Apps Script rejected email request.');
      }
      if (!parsedJson && bodyText.trim().startsWith('<')) {
        throw new Error(
          'Apps Script returned a login/HTML page instead of JSON. In Apps Script Deploy settings, set "Who has access" to "Anyone" and use the /exec URL.'
        );
      }
      if (!parsedJson) {
        throw new Error('Apps Script returned an unexpected response.');
      }
      deliveredCount++;
    } catch (err) {
      failedCount++;
      lastError = err instanceof Error ? err.message : 'Failed to deliver email via Apps Script.';
      console.error(`[email] Failed to send Apps Script email to ${msg.to}:`, err);
    } finally {
      clearTimeout(timeoutId);
    }
  };

  const CHUNK_SIZE = 5;
  for (let i = 0; i < messages.length; i += CHUNK_SIZE) {
    await Promise.all(messages.slice(i, i + CHUNK_SIZE).map(sendSingle));
  }

  return { configured: true, deliveredCount, failedCount, lastError };
}

interface FirestoreRestDoc {
  name?: string;
  fields?: Record<string, { stringValue?: string; integerValue?: string }>;
  updateTime?: string;
}

function buildAnnouncementFirestoreFields(opts: {
  versionId: string;
  title: string;
  summary: string;
  sentByEmail: string;
  sentAtISO: string;
  recipientCount: number;
}): Record<string, { stringValue: string } | { integerValue: string }> {
  return {
    versionId: { stringValue: opts.versionId.slice(0, 80) },
    title: { stringValue: opts.title.slice(0, 160) },
    summary: { stringValue: opts.summary.slice(0, 3000) },
    sentByEmail: { stringValue: opts.sentByEmail.slice(0, 160) },
    sentAtISO: { stringValue: opts.sentAtISO.slice(0, 40) },
    recipientCount: { integerValue: String(Math.max(0, Math.min(500, opts.recipientCount))) },
  };
}

async function handleAutoFeatureAnnouncement(
  idToken: string,
  authUser: { uid: string; email: string; name: string },
  fbConfig: FirebaseWebConfig
): Promise<NotifyHandlerResult> {
  const urlCheck = parseSafeAppsScriptUrl(process.env.APPS_SCRIPT_URL || '');
  if (!urlCheck.url) {
    return {
      status: 200,
      body: {
        ok: true,
        configured: false,
        delivered: false,
        deliveredCount: 0,
        failedCount: 0,
        error: urlCheck.reason || 'Email delivery is not configured on the server.',
      },
    };
  }

  const releaseNotes = loadLatestReleaseNotes();
  if (!releaseNotes) {
    return {
      status: 200,
      body: { ok: true, configured: true, delivered: false, deliveredCount: 0, failedCount: 0 },
    };
  }

  if (!fbConfig.apiKey) {
    return {
      status: 500,
      body: { ok: false, error: 'Firebase API key configuration is missing on the server.' },
    };
  }

  const baseDocsUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    fbConfig.projectId
  )}/databases/${encodeURIComponent(fbConfig.databaseId)}/documents`;

  // 1. Fetch authorized_users using caller's Firebase ID Token (Firestore rules enforce isAuthorizedMember())
  const recipients: Array<{ email: string; name?: string }> = [];
  const seenEmails = new Set<string>();
  let nextPageToken = '';

  for (let page = 0; page < 4 && recipients.length < 250; page++) {
    const pageParam = nextPageToken ? `&pageToken=${encodeURIComponent(nextPageToken)}` : '';
    const listUrl = `${baseDocsUrl}/authorized_users?pageSize=250${pageParam}&key=${encodeURIComponent(
      fbConfig.apiKey
    )}`;
    const listResp = await fetch(listUrl, {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (listResp.status === 401 || listResp.status === 403) {
      return {
        status: 403,
        body: { ok: false, error: 'Only authorized members can trigger automatic release updates.' },
      };
    }
    if (!listResp.ok) {
      return {
        status: 502,
        body: { ok: false, error: `Unable to read authorized users (HTTP ${listResp.status}).` },
      };
    }

    const listJson = (await listResp.json()) as {
      documents?: FirestoreRestDoc[];
      nextPageToken?: string;
    };
    for (const docItem of listJson.documents || []) {
      const rawEmail =
        docItem.fields?.email?.stringValue ||
        (docItem.name ? docItem.name.split('/').pop() || '' : '');
      const email = cleanOptionalEmail(rawEmail);
      if (!email || email === HARDCODED_ADMIN_EMAIL || seenEmails.has(email)) continue;
      seenEmails.add(email);
      recipients.push({
        email,
        name: cleanOptionalString(docItem.fields?.name?.stringValue, 100),
      });
      if (recipients.length >= 250) break;
    }

    if (!listJson.nextPageToken) break;
    nextPageToken = listJson.nextPageToken;
  }

  if (recipients.length === 0) {
    return {
      status: 200,
      body: { ok: true, configured: true, delivered: false, deliveredCount: 0, failedCount: 0 },
    };
  }

  // 2. Check /app_settings/latest_announcement for current versionId and updateTime
  const announcementUrl = `${baseDocsUrl}/app_settings/latest_announcement`;
  const getResp = await fetch(`${announcementUrl}?key=${encodeURIComponent(fbConfig.apiKey)}`, {
    headers: { Authorization: `Bearer ${idToken}` },
  });

  if (getResp.status === 401 || getResp.status === 403) {
    return {
      status: 403,
      body: { ok: false, error: 'Not permitted to check announcement status.' },
    };
  }

  let existingDoc: FirestoreRestDoc | null = null;
  if (getResp.ok) {
    existingDoc = (await getResp.json()) as FirestoreRestDoc;
    const currentVersion = existingDoc.fields?.versionId?.stringValue || '';
    if (currentVersion === releaseNotes.versionId) {
      return {
        status: 200,
        body: {
          ok: true,
          configured: true,
          delivered: false,
          deliveredCount: 0,
          failedCount: 0,
          alreadySent: true,
        },
      };
    }
  } else if (getResp.status !== 404) {
    return {
      status: 502,
      body: { ok: false, error: `Unable to read announcement status (HTTP ${getResp.status}).` },
    };
  }

  // 3. Atomically claim this release version using Firestore REST precondition lock
  const sentAtISO = new Date().toISOString();
  const precondition =
    existingDoc?.updateTime
      ? `currentDocument.updateTime=${encodeURIComponent(existingDoc.updateTime)}`
      : 'currentDocument.exists=false';

  const claimResp = await fetch(
    `${announcementUrl}?${precondition}&key=${encodeURIComponent(fbConfig.apiKey)}`,
    {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        fields: buildAnnouncementFirestoreFields({
          versionId: releaseNotes.versionId,
          title: releaseNotes.title,
          summary: releaseNotes.summary,
          sentByEmail: authUser.email,
          sentAtISO,
          recipientCount: recipients.length,
        }),
      }),
    }
  );

  if (claimResp.status === 409 || claimResp.status === 400) {
    return {
      status: 200,
      body: {
        ok: true,
        configured: true,
        delivered: false,
        deliveredCount: 0,
        failedCount: 0,
        alreadySent: true,
      },
    };
  }
  if (!claimResp.ok) {
    return {
      status: 502,
      body: {
        ok: false,
        error: `Unable to claim release announcement lock (HTTP ${claimResp.status}).`,
      },
    };
  }

  const claimedDoc = (await claimResp.json()) as FirestoreRestDoc;

  // 4. Send What's New emails using server-side releaseNotes
  const messages = buildNotificationEmails({
    event: 'auto_feature_announcement',
    actorName: 'NIWAS Tasklet Updates',
    actorEmail: HARDCODED_ADMIN_EMAIL,
    appUrl: resolveSafeAppUrl(),
    announcementTitle: releaseNotes.title,
    announcementSummary: releaseNotes.summary,
    recipients,
    isAutoAnnouncement: true,
  });

  const result = await deliverEmails(messages);

  // 5. If every delivery failed, revert versionId so a future session retries automatically
  if (result.deliveredCount === 0 && claimedDoc.updateTime) {
    const revertPrecondition = `currentDocument.updateTime=${encodeURIComponent(claimedDoc.updateTime)}`;
    const revertFields = existingDoc?.fields
      ? existingDoc.fields
      : buildAnnouncementFirestoreFields({
          versionId: 'retry-pending',
          title: releaseNotes.title,
          summary: releaseNotes.summary,
          sentByEmail: authUser.email,
          sentAtISO,
          recipientCount: 0,
        });
    try {
      await fetch(
        `${announcementUrl}?${revertPrecondition}&key=${encodeURIComponent(fbConfig.apiKey)}`,
        {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${idToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ fields: revertFields }),
        }
      );
    } catch {
      // Best-effort rollback
    }
  } else if (
    result.deliveredCount > 0 &&
    result.deliveredCount !== recipients.length &&
    claimedDoc.updateTime
  ) {
    const countPrecondition = `currentDocument.updateTime=${encodeURIComponent(claimedDoc.updateTime)}`;
    try {
      await fetch(
        `${announcementUrl}?${countPrecondition}&key=${encodeURIComponent(fbConfig.apiKey)}`,
        {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${idToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            fields: buildAnnouncementFirestoreFields({
              versionId: releaseNotes.versionId,
              title: releaseNotes.title,
              summary: releaseNotes.summary,
              sentByEmail: authUser.email,
              sentAtISO,
              recipientCount: result.deliveredCount,
            }),
          }),
        }
      );
    } catch {
      // Best-effort count update
    }
  }

  return {
    status: 200,
    body: {
      ok: true,
      configured: result.configured,
      delivered: result.deliveredCount > 0,
      deliveredCount: result.deliveredCount,
      failedCount: result.failedCount,
      error: result.lastError,
    },
  };
}

export async function handleNotifyRequest(
  authorizationHeader: string | undefined,
  rawBody: unknown
): Promise<NotifyHandlerResult> {
  const authHeader = authorizationHeader || '';
  if (!authHeader.startsWith('Bearer ')) {
    return { status: 401, body: { ok: false, error: 'Missing Bearer authentication token.' } };
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    return { status: 401, body: { ok: false, error: 'Empty authentication token.' } };
  }

  const fbConfig = loadFirebaseWebConfig();
  if (!fbConfig.projectId) {
    return {
      status: 500,
      body: { ok: false, error: 'Firebase project configuration is missing on the server.' },
    };
  }

  let authUser: { uid: string; email: string; name: string };
  try {
    const decoded = await verifyFirebaseIdToken(token, fbConfig.projectId);
    if (!decoded.email || !decoded.emailVerified) {
      return { status: 403, body: { ok: false, error: 'Verified email required.' } };
    }
    authUser = {
      uid: decoded.uid,
      email: decoded.email,
      name: decoded.name || decoded.email,
    };
  } catch (err) {
    return {
      status: 401,
      body: {
        ok: false,
        error:
          err instanceof Error ? err.message : 'Invalid or expired Firebase authentication token.',
      },
    };
  }

  const body = (rawBody && typeof rawBody === 'object' ? rawBody : {}) as Record<string, unknown>;
  const rawEvent = typeof body.event === 'string' ? (body.event.trim() as EmailTriggerEvent) : null;

  if (
    !rawEvent ||
    (!ADMIN_EVENTS.has(rawEvent) &&
      !MEMBER_EVENTS.has(rawEvent) &&
      !AUTO_MEMBER_OR_ADMIN_EVENTS.has(rawEvent))
  ) {
    return { status: 400, body: { ok: false, error: 'Unsupported notification event.' } };
  }

  if (rawEvent === 'auto_feature_announcement') {
    return handleAutoFeatureAnnouncement(token, authUser, fbConfig);
  }

  const isAdmin = authUser.email === HARDCODED_ADMIN_EMAIL;
  if (ADMIN_EVENTS.has(rawEvent) && !isAdmin) {
    return {
      status: 403,
      body: { ok: false, error: 'Only Admin can trigger user management notifications.' },
    };
  }
  if (MEMBER_EVENTS.has(rawEvent) && isAdmin) {
    return {
      status: 403,
      body: { ok: false, error: 'Admin cannot trigger tasklet or partner notifications.' },
    };
  }

  const seqNum =
    typeof body.taskletSeq === 'number' && Number.isInteger(body.taskletSeq) && body.taskletSeq >= 1
      ? body.taskletSeq
      : undefined;

  const sanitizedRecipients: Array<{ email: string; name?: string }> = [];
  if (Array.isArray(body.recipients)) {
    const seen = new Set<string>();
    for (const rawItem of body.recipients.slice(0, 250)) {
      if (!rawItem || typeof rawItem !== 'object') continue;
      const item = rawItem as Record<string, unknown>;
      const email = cleanOptionalEmail(item.email);
      if (!email || email === HARDCODED_ADMIN_EMAIL || seen.has(email)) continue;
      seen.add(email);
      sanitizedRecipients.push({
        email,
        name: cleanOptionalString(item.name, 100),
      });
    }
  }

  const messages = buildNotificationEmails({
    event: rawEvent,
    actorName: cleanOptionalString(body.actorName, 100) || authUser.name,
    actorEmail: authUser.email,
    appUrl: resolveSafeAppUrl(),
    targetName: cleanOptionalString(body.targetName, 100),
    targetEmail: cleanOptionalEmail(body.targetEmail),
    scopeDescription: cleanOptionalString(body.scopeDescription, 200),
    partnerName: cleanOptionalString(body.partnerName, 100),
    partnerEmail: cleanOptionalEmail(body.partnerEmail),
    taskletSeq: seqNum,
    taskletTitle: cleanOptionalString(body.taskletTitle, 300),
    taskletDeadlineISO: cleanOptionalString(body.taskletDeadlineISO, 40),
    taskletDescription: cleanOptionalString(body.taskletDescription, 1500),
    resolvedAtISO: cleanOptionalString(body.resolvedAtISO, 40),
    recipientEmail: cleanOptionalEmail(body.recipientEmail),
    recipientName: cleanOptionalString(body.recipientName, 100),
    announcementTitle: cleanOptionalString(body.announcementTitle, 160),
    announcementSummary: cleanOptionalString(body.announcementSummary, 3000),
    recipients: sanitizedRecipients,
  });

  if (messages.length === 0) {
    return {
      status: 200,
      body: { ok: true, configured: true, delivered: false, deliveredCount: 0, failedCount: 0 },
    };
  }

  const result = await deliverEmails(messages);
  return {
    status: 200,
    body: {
      ok: true,
      configured: result.configured,
      delivered: result.deliveredCount > 0,
      deliveredCount: result.deliveredCount,
      failedCount: result.failedCount,
      error: result.lastError,
    },
  };
}

export default async function handler(
  req: VercelApiRequest,
  res: VercelApiResponse
): Promise<void> {
  try {
    if (req.method !== 'POST') {
      res.status(405).json({ ok: false, error: 'Method not allowed.' });
      return;
    }

    const rawAuth = req.headers?.authorization ?? req.headers?.Authorization;
    const authHeader = Array.isArray(rawAuth) ? rawAuth[0] : rawAuth;

    let parsedBody: unknown = req.body;
    if (typeof req.body === 'string') {
      if (req.body.length > 65536) {
        res.status(413).json({ ok: false, error: 'Payload too large.' });
        return;
      }
      try {
        parsedBody = JSON.parse(req.body);
      } catch {
        res.status(400).json({ ok: false, error: 'Invalid JSON request body.' });
        return;
      }
    }

    const result = await handleNotifyRequest(authHeader, parsedBody);
    res.status(result.status).json(result.body);
  } catch (err) {
    console.error('[api/notify] Unhandled error:', err);
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Internal notification server error.',
    });
  }
}
