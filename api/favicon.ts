import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

interface VercelApiRequest {
  method?: string;
}

interface VercelApiResponse {
  status: (code: number) => VercelApiResponse;
  setHeader: (name: string, value: string) => void;
  send: (body: Buffer | string) => void;
}

interface FirebaseAppletConfig {
  projectId?: string;
  apiKey?: string;
  firestoreDatabaseId?: string;
}

export interface FaviconHandlerResult {
  status: number;
  contentType: string;
  cacheControl: string;
  body: Buffer | string;
}

const DATA_URL_REGEX = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/;

const DEFAULT_FAVICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <rect width="64" height="64" rx="16" fill="#059669"/>
  <circle cx="32" cy="32" r="17" fill="none" stroke="#ffffff" stroke-width="4.5"/>
  <path d="M24.5 32.5l5 5 10.5-10.5" fill="none" stroke="#ffffff" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;

function loadFirebaseWebConfig(): {
  projectId: string;
  apiKey: string;
  databaseId: string;
} {
  const envProjectId = (process.env.FIREBASE_PROJECT_ID || '').trim();
  const envApiKey = (process.env.FIREBASE_API_KEY || '').trim();
  const envDbId = (process.env.FIREBASE_DATABASE_ID || '').trim();

  const candidates = [path.resolve(process.cwd(), 'firebase-applet-config.json')];
  try {
    const here = path.dirname(fileURLToPath(import.meta.url));
    candidates.unshift(path.resolve(here, '../firebase-applet-config.json'));
  } catch {
    // Ignore when bundled into CommonJS or without import.meta.url
  }

  let fileConfig: FirebaseAppletConfig = {};
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) {
        fileConfig = JSON.parse(fs.readFileSync(candidate, 'utf8')) as FirebaseAppletConfig;
        break;
      }
    } catch {
      // Try next candidate
    }
  }

  return {
    projectId: envProjectId || (fileConfig.projectId || '').trim(),
    apiKey: envApiKey || (fileConfig.apiKey || '').trim(),
    databaseId: envDbId || (fileConfig.firestoreDatabaseId || '(default)').trim(),
  };
}

export async function handleFaviconRequest(): Promise<FaviconHandlerResult> {
  const { projectId, apiKey, databaseId } = loadFirebaseWebConfig();

  if (projectId && projectId !== 'remixed-project-id' && apiKey) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 3000);
    try {
      const endpoint = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
        projectId
      )}/databases/${encodeURIComponent(databaseId)}/documents/app_settings/branding?key=${encodeURIComponent(apiKey)}`;

      const resp = await fetch(endpoint, { signal: controller.signal });
      if (resp.ok) {
        const docJson = (await resp.json()) as {
          fields?: {
            logoDataUrl?: { stringValue?: string };
          };
        };
        const logoDataUrl = docJson.fields?.logoDataUrl?.stringValue?.trim() || '';
        const match = DATA_URL_REGEX.exec(logoDataUrl);
        if (match) {
          const [, ext, base64Data] = match;
          const imageBuffer = Buffer.from(base64Data, 'base64');
          if (imageBuffer.length > 0) {
            return {
              status: 200,
              contentType: `image/${ext}`,
              cacheControl: 'public, max-age=60, s-maxage=60, stale-while-revalidate=300',
              body: imageBuffer,
            };
          }
        }
      }
    } catch {
      // Fall back cleanly to default SVG icon
    } finally {
      clearTimeout(timeoutId);
    }
  }

  return {
    status: 200,
    contentType: 'image/svg+xml',
    cacheControl: 'public, max-age=60, s-maxage=60, stale-while-revalidate=300',
    body: DEFAULT_FAVICON_SVG,
  };
}

export default async function handler(
  req: VercelApiRequest,
  res: VercelApiResponse
): Promise<void> {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.status(405).setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.send('Method not allowed.');
    return;
  }

  const result = await handleFaviconRequest();
  res.setHeader('Content-Type', result.contentType);
  res.setHeader('Cache-Control', result.cacheControl);
  res.status(result.status).send(req.method === 'HEAD' ? '' : result.body);
}
