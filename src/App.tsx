import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  runTransaction,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import { AddTaskletModal } from './components/AddTaskletModal';
import { AdminUsersWorkspace } from './components/AdminUsersWorkspace';
import { ConfirmModal } from './components/ConfirmModal';
import { Header } from './components/Header';
import { LoginScreen } from './components/LoginScreen';
import { TaskletDetailPane, type TaskletDetailUpdatePayload } from './components/TaskletDetailPane';
import { TaskletListPane } from './components/TaskletListPane';
import { ToastContainer } from './components/ToastContainer';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from './lib/firebase';
import type {
  AuthorizedUser,
  ConfirmDialogConfig,
  DeletedTasklet,
  FilterTab,
  LatestAnnouncement,
  SortDirection,
  Tasklet,
  TaskletListScope,
  TaskletSortField,
  TaskletVisibility,
  ToastItem,
  ToastType,
  UserPreference,
  UserProfile,
} from './types';
import { sendEmailNotification, type EmailSendResult } from './utils/emailNotify';
import { LATEST_FEATURE_RELEASE } from './utils/releaseNotes';
import {
  capitalizeFirst,
  deriveNameFromEmail,
  extractTimestampMs,
  getEffectiveStatus,
  getISTDateKey,
  getLastMidnightISTMs,
  getNextMidnightISTMs,
  getNextPreviewSeq,
  HARDCODED_ADMIN_EMAIL,
  isAdminEmail,
  isEmbeddedPreview,
  isSandboxPath,
  isSandboxRecordExpired,
  isValidLogoDataUrl,
  loadCachedBrandingLogo,
  loadPreviewAuthorizedUsers,
  loadPreviewDeletedTasklets,
  loadPreviewLogo,
  loadPreviewPreference,
  loadPreviewTasklets,
  normalizeDeletedTasklet,
  normalizeTasklet,
  saveCachedBrandingLogo,
  savePreviewAuthorizedUsers,
  savePreviewDeletedTasklets,
  savePreviewLogo,
  savePreviewPreference,
  savePreviewTasklets,
} from './utils/tasklet';

type PreviewRole = 'admin' | 'arjun' | 'priya';

function formatAuthErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes('auth/popup-closed-by-user')) {
    return 'Google sign-in popup was closed before finishing (common inside embedded preview iframes). Open the Development App URL in a new browser tab to test real Google Sign-In, or use Design Preview.';
  }
  if (raw.includes('auth/popup-blocked')) {
    return 'Your browser blocked the Google sign-in popup. Allow popups for this site or open the app in a new tab.';
  }
  if (raw.includes('auth/unauthorized-domain')) {
    return 'This domain is not yet allowlisted in Firebase Authentication Authorized Domains.';
  }
  return raw || 'Google Sign-In failed.';
}

function normalizeListScope(val: unknown): TaskletListScope {
  if (val === 'partner' || val === 'supervisor') return 'partner';
  if (val === 'mine') return 'mine';
  return 'all';
}

function getCachedListScope(email: string, isSandbox = false): TaskletListScope {
  if (!email) return 'all';
  const prefix = isSandbox ? 'niwas_sandbox_list_scope_' : 'niwas_list_scope_';
  try {
    const raw = localStorage.getItem(`${prefix}${email.trim().toLowerCase()}`);
    if (raw) return normalizeListScope(raw);
  } catch {
    // Ignore storage access errors
  }
  return 'all';
}

function setCachedListScope(email: string, scope: TaskletListScope, isSandbox = false): void {
  if (!email) return;
  const prefix = isSandbox ? 'niwas_sandbox_list_scope_' : 'niwas_list_scope_';
  try {
    localStorage.setItem(`${prefix}${email.trim().toLowerCase()}`, scope);
  } catch {
    // Ignore storage access errors
  }
}

function buildDefaultPreference(email: string, isSandbox = false): UserPreference {
  return {
    email,
    defaultListScope: getCachedListScope(email, isSandbox),
  };
}

function filterPreviewTaskletsForUser(allTasklets: Tasklet[], userEmail: string, isAdmin: boolean): Tasklet[] {
  if (isAdmin) return [];
  const normalized = userEmail.trim().toLowerCase();
  return allTasklets.filter(
    (t) =>
      t.createdByEmail?.toLowerCase() === normalized ||
      (t.visibility === 'partner' && t.partnerEmail?.toLowerCase() === normalized)
  );
}

export default function App() {
  const embeddedPreview = useMemo(() => isEmbeddedPreview(), []);
  const isSandbox = useMemo(() => isSandboxPath(), []);
  const usersCol = isSandbox ? 'sandbox_users' : 'authorized_users';
  const taskletsCol = isSandbox ? 'sandbox_tasklets' : 'tasklets';
  const counterCol = isSandbox ? 'sandbox_counters' : 'counters';
  const prefsCol = isSandbox ? 'sandbox_preferences' : 'user_preferences';

  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [sandboxSessionDayIST, setSandboxSessionDayIST] = useState<string | null>(null);
  const [isPreviewMode, setIsPreviewMode] = useState(false);
  const [previewRole, setPreviewRole] = useState<PreviewRole>('arjun');
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  const [tasklets, setTasklets] = useState<Tasklet[]>([]);
  const [isLoadingTasklets, setIsLoadingTasklets] = useState(false);
  const [adminTasklets, setAdminTasklets] = useState<Tasklet[]>([]);
  const [deletedTasklets, setDeletedTasklets] = useState<DeletedTasklet[]>([]);
  const [isLoadingAdminTasklets, setIsLoadingAdminTasklets] = useState(false);
  const [authorizedUsers, setAuthorizedUsers] = useState<AuthorizedUser[]>(() =>
    isSandbox ? [] : [{ email: HARDCODED_ADMIN_EMAIL, name: 'Director' }]
  );
  const [userPreference, setUserPreference] = useState<UserPreference>(() =>
    buildDefaultPreference('', isSandbox)
  );

  const [activeFilter, setActiveFilter] = useState<FilterTab>('Active');
  const [sortField, setSortField] = useState<TaskletSortField>('created');
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc');
  const [searchQuery, setSearchQuery] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mobileView, setMobileView] = useState<'list' | 'detail'>('list');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const currentDayIST = useMemo(() => (isSandbox ? getISTDateKey(nowMs) : ''), [isSandbox, nowMs]);

  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isAddUserModalOpen, setIsAddUserModalOpen] = useState(false);
  const [confirmConfig, setConfirmConfig] = useState<ConfirmDialogConfig | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [appLogoUrl, setAppLogoUrl] = useState<string | null>(() => loadCachedBrandingLogo());
  const [latestAnnouncement, setLatestAnnouncement] = useState<LatestAnnouncement | null>(null);
  const [adminHomeSignal, setAdminHomeSignal] = useState(0);
  const autoReleaseCheckedRef = useRef<string | null>(null);

  const showToast = useCallback((message: string, type: ToastType = 'success') => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-2), { id, message, type }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, type === 'error' ? 5000 : 2800);
  }, []);

  const reportEmailResult = useCallback(
    (res: EmailSendResult, successMessage: string) => {
      if (res.delivered) {
        showToast(successMessage);
        return;
      }
      if (res.failedCount > 0 || !res.configured) {
        showToast(
          res.error ? `Email not sent: ${res.error}` : 'Email could not be sent.',
          'error'
        );
      }
    },
    [showToast]
  );

  const enterPreviewMode = useCallback(
    (role: PreviewRole = 'arjun', notify = false) => {
      if (!embeddedPreview) return;
      const localUsers = loadPreviewAuthorizedUsers();
      const allLocalTasks = loadPreviewTasklets();
      setAuthorizedUsers(localUsers);
      setPreviewRole(role);
      setIsPreviewMode(true);
      setLoginError(null);
      setMobileView('list');
      setSelectedId(null);

      if (role === 'admin') {
        setUser({
          uid: 'preview-admin',
          name: 'Director',
          email: HARDCODED_ADMIN_EMAIL,
          photoURL: '',
          isAdmin: true,
        });
        setTasklets([]);
        setAdminTasklets(allLocalTasks);
        setDeletedTasklets(loadPreviewDeletedTasklets());
        setUserPreference(buildDefaultPreference(HARDCODED_ADMIN_EMAIL));
        if (notify) showToast('Switched to Admin View (Preview).');
        return;
      }

      const nonAdmins = localUsers.filter((u) => !isAdminEmail(u.email));
      const targetMember =
        role === 'arjun'
          ? nonAdmins.find((u) => u.email === 'arjun@spmniwas.in') ?? nonAdmins[0]
          : nonAdmins.find((u) => u.email === 'priya@spmniwas.in') ?? nonAdmins[1] ?? nonAdmins[0];

      const memberEmail = targetMember?.email || (role === 'arjun' ? 'arjun@spmniwas.in' : 'priya@spmniwas.in');
      const memberName = targetMember?.name || (role === 'arjun' ? 'Arjun Sharma' : 'Priya Verma');

      setUser({
        uid: `preview-${role}`,
        name: memberName,
        email: memberEmail,
        photoURL: '',
        isAdmin: false,
      });
      setAdminTasklets([]);
      setDeletedTasklets([]);
      setTasklets(filterPreviewTaskletsForUser(allLocalTasks, memberEmail, false));
      setUserPreference(loadPreviewPreference(memberEmail));
      if (notify) showToast(`Switched to ${memberName} (Preview).`);
    },
    [embeddedPreview, showToast]
  );

  const cleanupExpiredSandboxTaskletsForEmail = useCallback(
    async (email: string, dayIST: string, cutoffMs: number) => {
      try {
        const [ownedSnap, partnerSnap] = await Promise.all([
          getDocs(query(collection(db, 'sandbox_tasklets'), where('createdByEmail', '==', email))),
          getDocs(query(collection(db, 'sandbox_tasklets'), where('partnerEmail', '==', email))),
        ]);
        const expiredRefs = new Map<string, (typeof ownedSnap.docs)[number]['ref']>();
        for (const d of [...ownedSnap.docs, ...partnerSnap.docs]) {
          const data = d.data() as Record<string, unknown>;
          const docDay = typeof data.dayIST === 'string' ? data.dayIST : undefined;
          const expMs = extractTimestampMs(data.expiresAt);
          if (isSandboxRecordExpired({ dayIST: docDay, expiresAtMs: expMs }, dayIST, cutoffMs)) {
            expiredRefs.set(d.id, d.ref);
          }
        }
        const refs = Array.from(expiredRefs.values());
        for (let i = 0; i < refs.length; i += 400) {
          const batch = writeBatch(db);
          refs.slice(i, i + 400).forEach((r) => batch.delete(r));
          await batch.commit();
        }
      } catch {
        // Best-effort background cleanup; UI already filters expired records
      }
    },
    []
  );

  // Re-evaluate overdue state every 30s and schedule exact 12:00 AM IST refresh in sandbox
  useEffect(() => {
    const intervalId = window.setInterval(() => {
      setNowMs(Date.now());
    }, 30000);

    let midnightTimerId: number | null = null;
    if (isSandbox) {
      const delayMs = Math.max(500, getNextMidnightISTMs(Date.now()) - Date.now() + 250);
      midnightTimerId = window.setTimeout(() => {
        setNowMs(Date.now());
      }, Math.min(delayMs, 2147483000));
    }

    return () => {
      window.clearInterval(intervalId);
      if (midnightTimerId !== null) window.clearTimeout(midnightTimerId);
    };
  }, [isSandbox, currentDayIST]);

  // Real-time public branding logo listener (shown on LoginScreen and Header across both portals)
  useEffect(() => {
    if (isPreviewMode) {
      setAppLogoUrl(loadPreviewLogo());
      return;
    }

    const brandingRef = doc(db, 'app_settings', 'branding');
    const unsubscribe = onSnapshot(
      brandingRef,
      (docSnap) => {
        if (!docSnap.exists()) {
          setAppLogoUrl(null);
          saveCachedBrandingLogo(null);
          return;
        }
        const data = docSnap.data() as { logoDataUrl?: unknown } | undefined;
        const nextLogo = isValidLogoDataUrl(data?.logoDataUrl) ? data.logoDataUrl : null;
        setAppLogoUrl(nextLogo);
        saveCachedBrandingLogo(nextLogo);
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.GET, 'app_settings/branding');
        } catch {
          // Branding falls back gracefully to default icon
        }
      }
    );

    return () => unsubscribe();
  }, [isPreviewMode]);

  // Keep page title, description, and theme-color metadata aligned with the active portal
  useEffect(() => {
    const title = isSandbox
      ? 'NIWAS Tasklet — Practice Sandbox'
      : 'NIWAS Tasklet — Team Deadline & Task Tracker';
    const description = isSandbox
      ? 'Practice creating, partnering, and resolving tasklets in the isolated NIWAS Tasklet sandbox (resets daily at 12:00 AM IST).'
      : 'Track deadlines, collaborate with team partners, and resolve tasklets on time with NIWAS Tasklet.';
    const themeColor = isSandbox ? '#d97706' : '#059669';

    document.title = title;
    const setMeta = (selector: string, content: string) => {
      const el = document.querySelector<HTMLMetaElement>(selector);
      if (el) el.content = content;
    };
    setMeta('meta[name="description"]', description);
    setMeta('meta[property="og:title"]', title);
    setMeta('meta[property="og:description"]', description);
    setMeta('meta[name="twitter:title"]', title);
    setMeta('meta[name="twitter:description"]', description);
    setMeta('meta[name="theme-color"]', themeColor);
  }, [isSandbox]);

  // Sync browser tab favicon and touch icon with the Admin-uploaded logo (or default icon fallback)
  useEffect(() => {
    let cancelled = false;

    const applyFaviconHref = (href: string, mimeType?: string) => {
      if (cancelled) return;
      const updateLink = (id: string, rel: string) => {
        let link = document.getElementById(id) as HTMLLinkElement | null;
        if (!link) {
          link = document.createElement('link');
          link.id = id;
          link.rel = rel;
          document.head.appendChild(link);
        }
        if (mimeType) {
          link.type = mimeType;
        } else {
          link.removeAttribute('type');
        }
        link.href = href;
      };
      updateLink('app-favicon', 'icon');
      updateLink('app-shortcut-icon', 'shortcut icon');
      updateLink('app-apple-touch-icon', 'apple-touch-icon');
    };

    if (!appLogoUrl) {
      const fill = isSandbox ? '#d97706' : '#059669';
      const defaultSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="16" fill="${fill}"/><circle cx="32" cy="32" r="17" fill="none" stroke="#ffffff" stroke-width="4.5"/><path d="M24.5 32.5l5 5 10.5-10.5" fill="none" stroke="#ffffff" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
      applyFaviconHref(`data:image/svg+xml,${encodeURIComponent(defaultSvg)}`, 'image/svg+xml');
      return () => {
        cancelled = true;
      };
    }

    // Apply immediately, then normalize into a crisp square 64x64 PNG so non-square logos never stretch
    applyFaviconHref(appLogoUrl);

    const img = new Image();
    img.onload = () => {
      if (cancelled) return;
      try {
        const size = 64;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx || !img.width || !img.height) return;

        const pad = 4;
        const maxSide = size - pad * 2;
        const scale = Math.min(maxSide / img.width, maxSide / img.height);
        const drawW = img.width * scale;
        const drawH = img.height * scale;
        const drawX = (size - drawW) / 2;
        const drawY = (size - drawH) / 2;
        ctx.clearRect(0, 0, size, size);
        ctx.drawImage(img, drawX, drawY, drawW, drawH);

        const squarePng = canvas.toDataURL('image/png');
        applyFaviconHref(squarePng, 'image/png');
      } catch {
        // Keep raw appLogoUrl applied above
      }
    };
    img.src = appLogoUrl;

    return () => {
      cancelled = true;
    };
  }, [appLogoUrl, isSandbox]);

  // Enforce automatic 12:00 AM IST reset if a sandbox tab remains open across midnight
  useEffect(() => {
    if (!isSandbox || !authReady || !user || !sandboxSessionDayIST || !currentDayIST) return;
    if (currentDayIST === sandboxSessionDayIST) return;

    let cancelled = false;
    const runMidnightReset = async () => {
      const resetNow = Date.now();
      await cleanupExpiredSandboxTaskletsForEmail(user.email, currentDayIST, resetNow);
      try {
        await deleteDoc(doc(db, 'sandbox_users', user.email));
      } catch {
        // Ignore if already deleted
      }
      if (cancelled) return;
      try {
        await signOut(auth);
      } catch {
        // Ignore sign-out error
      }
      setSandboxSessionDayIST(null);
      setUser(null);
      setTasklets([]);
      setAuthorizedUsers([]);
      setSelectedId(null);
      setMobileView('list');
      setLoginError(
        'Daily 12:00 AM IST sandbox reset cleared all dummy users and tasklets. Sign in with Google to start today’s session.'
      );
      showToast('Daily 12:00 AM IST sandbox reset completed.', 'abandoned');
    };

    void runMidnightReset();
    return () => {
      cancelled = true;
    };
  }, [
    authReady,
    cleanupExpiredSandboxTaskletsForEmail,
    currentDayIST,
    isSandbox,
    sandboxSessionDayIST,
    showToast,
    user,
  ]);

  // Firebase Auth state observer + automatic embedded preview fallback
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      try {
        if (!fbUser || !fbUser.email) {
          if (embeddedPreview && !isSandbox) {
            enterPreviewMode('arjun');
          } else {
            setIsPreviewMode(false);
            setUser(null);
            setSandboxSessionDayIST(null);
            setTasklets([]);
            setAuthorizedUsers(
              isSandbox ? [] : [{ email: HARDCODED_ADMIN_EMAIL, name: 'Director' }]
            );
            setUserPreference(buildDefaultPreference('', isSandbox));
            setSelectedId(null);
          }
          return;
        }

        const normalizedEmail = fbUser.email.trim().toLowerCase();

        if (isSandbox) {
          const sandboxUserPath = `sandbox_users/${normalizedEmail}`;
          try {
            const now = Date.now();
            const todayIST = getISTDateKey(now);
            const lastMidnightIST = getLastMidnightISTMs(now);
            const nextMidnightTs = Timestamp.fromMillis(getNextMidnightISTMs(now));
            const sandboxUserRef = doc(db, 'sandbox_users', normalizedEmail);
            const snap = await getDoc(sandboxUserRef);
            const rawDisplay = fbUser.displayName?.trim() || '';
            let resolvedName =
              capitalizeFirst(rawDisplay || deriveNameFromEmail(normalizedEmail)).slice(0, 100) ||
              'Member';

            if (snap.exists()) {
              const data = snap.data() as Record<string, unknown>;
              const docDay = typeof data.dayIST === 'string' ? data.dayIST : undefined;
              const expMs = extractTimestampMs(data.expiresAt);
              const userExpired = isSandboxRecordExpired(
                { dayIST: docDay, expiresAtMs: expMs },
                todayIST,
                now
              );

              if (userExpired) {
                await cleanupExpiredSandboxTaskletsForEmail(normalizedEmail, todayIST, now);
                const lastSignInMs = fbUser.metadata?.lastSignInTime
                  ? Date.parse(fbUser.metadata.lastSignInTime)
                  : 0;
                const signedInBeforeTodayReset =
                  !lastSignInMs || Number.isNaN(lastSignInMs) || lastSignInMs < lastMidnightIST;

                if (signedInBeforeTodayReset) {
                  try {
                    await deleteDoc(sandboxUserRef);
                  } catch {
                    // Ignore if already removed
                  }
                  setLoginError(
                    'Daily 12:00 AM IST sandbox reset cleared yesterday’s users and tasklets. Sign in with Google to start today’s session.'
                  );
                  await signOut(auth);
                  setIsPreviewMode(false);
                  setSandboxSessionDayIST(null);
                  setUser(null);
                  return;
                }

                await updateDoc(sandboxUserRef, {
                  name: resolvedName,
                  dayIST: todayIST,
                  expiresAt: nextMidnightTs,
                });
              } else {
                resolvedName =
                  rawDisplay ||
                  (data.name
                    ? capitalizeFirst(String(data.name).trim())
                    : deriveNameFromEmail(normalizedEmail));
                void cleanupExpiredSandboxTaskletsForEmail(normalizedEmail, todayIST, now);
              }
            } else {
              await setDoc(sandboxUserRef, {
                email: normalizedEmail,
                name: resolvedName,
                createdAtISO: new Date().toISOString(),
                dayIST: todayIST,
                expiresAt: nextMidnightTs,
              });
              void cleanupExpiredSandboxTaskletsForEmail(normalizedEmail, todayIST, now);
            }

            setLoginError(null);
            setIsPreviewMode(false);
            setSandboxSessionDayIST(todayIST);
            setUser({
              uid: fbUser.uid,
              email: normalizedEmail,
              name: resolvedName,
              photoURL: fbUser.photoURL ?? '',
              isAdmin: false,
            });
            setUserPreference(buildDefaultPreference(normalizedEmail, true));
          } catch (err) {
            try {
              handleFirestoreError(err, OperationType.WRITE, sandboxUserPath);
            } catch {
              // Logged for diagnostics; keep UI recoverable below
            }
            setLoginError(
              'Unable to initialize your sandbox profile right now. Please check your connection and try again.'
            );
            await signOut(auth);
            setIsPreviewMode(false);
            setSandboxSessionDayIST(null);
            setUser(null);
          }
          return;
        }

        const admin = isAdminEmail(normalizedEmail);

        if (!admin) {
          const userDocPath = `authorized_users/${normalizedEmail}`;
          let snap;
          try {
            snap = await getDoc(doc(db, 'authorized_users', normalizedEmail));
          } catch (err) {
            const rawErr = err instanceof Error ? err.message : String(err);
            if (
              rawErr.toLowerCase().includes('permission') ||
              rawErr.toLowerCase().includes('insufficient')
            ) {
              setLoginError(
                `Access denied for ${normalizedEmail}. Only accounts added by ${HARDCODED_ADMIN_EMAIL} can sign in.`
              );
            } else {
              try {
                handleFirestoreError(err, OperationType.GET, userDocPath);
              } catch {
                // Logged for diagnostics; keep UI recoverable below
              }
              setLoginError(
                'Unable to verify your account right now. Please check your connection and try again.'
              );
            }
            await signOut(auth);
            setIsPreviewMode(false);
            setUser(null);
            return;
          }

          if (!snap.exists()) {
            setLoginError(
              `Access denied for ${normalizedEmail}. Only accounts added by ${HARDCODED_ADMIN_EMAIL} can sign in.`
            );
            await signOut(auth);
            setIsPreviewMode(false);
            setUser(null);
            return;
          }

          const data = snap.data() as Partial<AuthorizedUser> | undefined;
          const resolvedName =
            fbUser.displayName?.trim() ||
            (data?.name ? capitalizeFirst(String(data.name).trim()) : deriveNameFromEmail(normalizedEmail));
          setLoginError(null);
          setIsPreviewMode(false);
          setUser({
            uid: fbUser.uid,
            email: normalizedEmail,
            name: resolvedName,
            photoURL: fbUser.photoURL ?? '',
            isAdmin: false,
          });
          setUserPreference(buildDefaultPreference(normalizedEmail, false));
        } else {
          setLoginError(null);
          setIsPreviewMode(false);
          setUser({
            uid: fbUser.uid,
            email: normalizedEmail,
            name: fbUser.displayName?.trim() || 'Director',
            photoURL: fbUser.photoURL ?? '',
            isAdmin: true,
          });
          setTasklets([]);
          setUserPreference(buildDefaultPreference(normalizedEmail, false));
        }
      } finally {
        setAuthReady(true);
      }
    });

    return () => unsubscribe();
  }, [cleanupExpiredSandboxTaskletsForEmail, embeddedPreview, enterPreviewMode, isSandbox]);

  // Real-time Firestore listeners for tasklets (NON-ADMIN ONLY: own + partner + legacy supervisor in prod)
  useEffect(() => {
    if (!authReady || !user || (user.isAdmin && !isSandbox) || isPreviewMode) {
      if (user?.isAdmin && !isSandbox) setTasklets([]);
      setIsLoadingTasklets(false);
      return;
    }

    setIsLoadingTasklets(true);
    const ownedMap = new Map<string, Tasklet>();
    const partnerMap = new Map<string, Tasklet>();
    const legacySupervisedMap = new Map<string, Tasklet>();
    let ownedReady = false;
    let partnerReady = false;
    let legacyReady = isSandbox;

    const syncMerged = () => {
      const merged = new Map<string, Tasklet>();
      const checkNow = Date.now();
      const todayIST = isSandbox ? getISTDateKey(checkNow) : '';
      const addIfActive = (t: Tasklet, id: string) => {
        if (isSandbox && isSandboxRecordExpired(t, todayIST, checkNow)) {
          return;
        }
        merged.set(id, t);
      };
      ownedMap.forEach((value, key) => addIfActive(value, key));
      partnerMap.forEach((value, key) => addIfActive(value, key));
      if (!isSandbox) {
        legacySupervisedMap.forEach((value, key) => merged.set(key, value));
      }
      setTasklets(Array.from(merged.values()));
      if (ownedReady && partnerReady && legacyReady) {
        setIsLoadingTasklets(false);
      }
    };

    const ownedQuery = query(collection(db, taskletsCol), where('createdByEmail', '==', user.email));
    const partnerQuery = query(collection(db, taskletsCol), where('partnerEmail', '==', user.email));

    const purgeExpiredDocsFromSnapshot = (docs: QueryDocumentSnapshot[]) => {
      if (!isSandbox) return;
      const checkNow = Date.now();
      const todayIST = getISTDateKey(checkNow);
      docs.forEach((docSnap) => {
        const raw = docSnap.data();
        const docDay = typeof raw.dayIST === 'string' ? raw.dayIST : undefined;
        const expMs = extractTimestampMs(raw.expiresAt);
        if (isSandboxRecordExpired({ dayIST: docDay, expiresAtMs: expMs }, todayIST, checkNow)) {
          void deleteDoc(docSnap.ref).catch(() => {});
        }
      });
    };

    const unsubOwned = onSnapshot(
      ownedQuery,
      (snapshot) => {
        ownedMap.clear();
        snapshot.forEach((docSnap) => {
          ownedMap.set(docSnap.id, normalizeTasklet(docSnap.id, docSnap.data() as Record<string, unknown>));
        });
        purgeExpiredDocsFromSnapshot(snapshot.docs);
        ownedReady = true;
        syncMerged();
      },
      (error) => {
        setIsLoadingTasklets(false);
        handleFirestoreError(error, OperationType.LIST, taskletsCol);
      }
    );

    const unsubPartner = onSnapshot(
      partnerQuery,
      (snapshot) => {
        partnerMap.clear();
        snapshot.forEach((docSnap) => {
          partnerMap.set(docSnap.id, normalizeTasklet(docSnap.id, docSnap.data() as Record<string, unknown>));
        });
        purgeExpiredDocsFromSnapshot(snapshot.docs);
        partnerReady = true;
        syncMerged();
      },
      (error) => {
        setIsLoadingTasklets(false);
        handleFirestoreError(error, OperationType.LIST, taskletsCol);
      }
    );

    let unsubLegacySupervised = () => {};
    if (!isSandbox) {
      const legacySupervisedQuery = query(
        collection(db, taskletsCol),
        where('supervisorEmail', '==', user.email)
      );
      unsubLegacySupervised = onSnapshot(
        legacySupervisedQuery,
        (snapshot) => {
          legacySupervisedMap.clear();
          snapshot.forEach((docSnap) => {
            legacySupervisedMap.set(
              docSnap.id,
              normalizeTasklet(docSnap.id, docSnap.data() as Record<string, unknown>)
            );
          });
          legacyReady = true;
          syncMerged();
        },
        (error) => {
          setIsLoadingTasklets(false);
          handleFirestoreError(error, OperationType.LIST, taskletsCol);
        }
      );
    }

    return () => {
      unsubOwned();
      unsubPartner();
      unsubLegacySupervised();
    };
  }, [authReady, user, isPreviewMode, isSandbox, taskletsCol]);

  // Real-time Firestore listeners for Admin Delete Tasklets tab & audit list (Production Admin only)
  useEffect(() => {
    if (!authReady || !user || !user.isAdmin || isPreviewMode || isSandbox) {
      if (!isPreviewMode || !user?.isAdmin || isSandbox) {
        setAdminTasklets([]);
        setDeletedTasklets([]);
      }
      setIsLoadingAdminTasklets(false);
      return;
    }

    setIsLoadingAdminTasklets(true);
    const unsubTasklets = onSnapshot(
      collection(db, 'tasklets'),
      (snapshot) => {
        const items: Tasklet[] = [];
        snapshot.forEach((docSnap) => {
          items.push(normalizeTasklet(docSnap.id, docSnap.data() as Record<string, unknown>));
        });
        setAdminTasklets(items);
        setIsLoadingAdminTasklets(false);
      },
      (error) => {
        setIsLoadingAdminTasklets(false);
        handleFirestoreError(error, OperationType.LIST, 'tasklets');
      }
    );

    const unsubDeleted = onSnapshot(
      collection(db, 'deleted_tasklets'),
      (snapshot) => {
        const items: DeletedTasklet[] = [];
        snapshot.forEach((docSnap) => {
          items.push(normalizeDeletedTasklet(docSnap.id, docSnap.data() as Record<string, unknown>));
        });
        setDeletedTasklets(items);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'deleted_tasklets');
      }
    );

    const unsubAnnouncement = onSnapshot(
      doc(db, 'app_settings', 'latest_announcement'),
      (docSnap) => {
        if (!docSnap.exists()) {
          setLatestAnnouncement(null);
          return;
        }
        const data = docSnap.data() as Partial<LatestAnnouncement>;
        if (typeof data.versionId === 'string' && typeof data.sentAtISO === 'string') {
          setLatestAnnouncement({
            versionId: data.versionId,
            title: String(data.title || ''),
            summary: String(data.summary || ''),
            sentByEmail: String(data.sentByEmail || ''),
            sentAtISO: data.sentAtISO,
            recipientCount: Number(data.recipientCount || 0),
          });
        }
      },
      (error) => {
        handleFirestoreError(error, OperationType.GET, 'app_settings/latest_announcement');
      }
    );

    return () => {
      unsubTasklets();
      unsubDeleted();
      unsubAnnouncement();
    };
  }, [authReady, user, isPreviewMode, isSandbox]);

  // Automatically email all added users when new features are deployed (no Admin intervention required)
  useEffect(() => {
    if (!authReady || !user || isPreviewMode || isSandbox) return;
    const checkKey = `${user.email}:${LATEST_FEATURE_RELEASE.versionId}`;
    if (autoReleaseCheckedRef.current === checkKey) return;
    autoReleaseCheckedRef.current = checkKey;

    let cancelled = false;
    const checkAndAutoBroadcast = async () => {
      try {
        const snap = await getDoc(doc(db, 'app_settings', 'latest_announcement'));
        if (cancelled) return;
        const sentVersionId = snap.exists()
          ? String((snap.data() as { versionId?: unknown }).versionId || '')
          : '';
        if (sentVersionId === LATEST_FEATURE_RELEASE.versionId) return;

        await sendEmailNotification({ event: 'auto_feature_announcement' });
      } catch {
        // Silent background check; subsequent sessions will retry if unannounced
      }
    };

    void checkAndAutoBroadcast();
    return () => {
      cancelled = true;
    };
  }, [authReady, user, isPreviewMode, isSandbox]);

  // Real-time Firestore listener for authorized_users or sandbox_users directory
  useEffect(() => {
    if (!authReady || !user || isPreviewMode) return;

    const unsubscribe = onSnapshot(
      collection(db, usersCol),
      (snapshot) => {
        const map = new Map<string, AuthorizedUser>();
        const checkNow = Date.now();
        const todayIST = isSandbox ? getISTDateKey(checkNow) : '';
        if (!isSandbox) {
          map.set(HARDCODED_ADMIN_EMAIL, {
            email: HARDCODED_ADMIN_EMAIL,
            name: 'Director',
          });
        }
        snapshot.forEach((docSnap) => {
          const data = docSnap.data() as Record<string, unknown>;
          const email = String(data.email || docSnap.id || '').trim().toLowerCase();
          if (!email) return;

          if (isSandbox) {
            const docDay = typeof data.dayIST === 'string' ? data.dayIST : undefined;
            const expMs = extractTimestampMs(data.expiresAt);
            if (isSandboxRecordExpired({ dayIST: docDay, expiresAtMs: expMs }, todayIST, checkNow)) {
              if (email !== user.email.toLowerCase()) {
                void deleteDoc(docSnap.ref).catch(() => {});
              }
              return;
            }
            map.set(email, {
              email,
              name: capitalizeFirst(String(data.name || deriveNameFromEmail(email)).trim()),
              createdAtISO: typeof data.createdAtISO === 'string' ? data.createdAtISO : undefined,
              dayIST: docDay,
              expiresAtMs: expMs,
            });
            return;
          }

          map.set(email, {
            email,
            name: capitalizeFirst(String(data.name || deriveNameFromEmail(email)).trim()),
            addedBy: typeof data.addedBy === 'string' ? data.addedBy : undefined,
            createdAtISO: typeof data.createdAtISO === 'string' ? data.createdAtISO : undefined,
          });
        });
        setAuthorizedUsers(Array.from(map.values()));
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, usersCol);
      }
    );

    return () => unsubscribe();
  }, [authReady, user, isPreviewMode, isSandbox, usersCol]);

  // Real-time Firestore listener for current user's list scope preference
  useEffect(() => {
    if (!authReady || !user || (user.isAdmin && !isSandbox) || isPreviewMode) return;

    const prefPath = `${prefsCol}/${user.email}`;
    const unsubscribe = onSnapshot(
      doc(db, prefsCol, user.email),
      (docSnap) => {
        if (!docSnap.exists()) {
          setUserPreference(buildDefaultPreference(user.email, isSandbox));
          return;
        }
        const data = docSnap.data() as {
          defaultListScope?: unknown;
          updatedAtISO?: string;
        };
        const resolvedScope =
          data.defaultListScope !== undefined
            ? normalizeListScope(data.defaultListScope)
            : getCachedListScope(user.email, isSandbox);
        setCachedListScope(user.email, resolvedScope, isSandbox);
        setUserPreference({
          email: user.email,
          defaultListScope: resolvedScope,
          updatedAtISO: data.updatedAtISO,
        });
      },
      (error) => {
        handleFirestoreError(error, OperationType.GET, prefPath);
      }
    );

    return () => unsubscribe();
  }, [authReady, user, isPreviewMode, isSandbox, prefsCol]);

  // Eligible Partners for creating a new tasklet (excludes self, and excludes Admin in production)
  const eligiblePartners = useMemo(() => {
    if (!user || (user.isAdmin && !isSandbox)) return [];
    const selfEmail = user.email.toLowerCase();
    return authorizedUsers
      .filter((u) => {
        if (u.email.toLowerCase() === selfEmail) return false;
        if (isSandbox) {
          return !isSandboxRecordExpired(u, currentDayIST, nowMs);
        }
        return !isAdminEmail(u.email);
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [authorizedUsers, user, isSandbox, currentDayIST, nowMs]);

  // All directory members eligible to be selected as a tasklet Partner (TaskletDetailPane filters out tasklet creator)
  const allEligibleDirectoryPartners = useMemo(() => {
    if (!user || (user.isAdmin && !isSandbox)) return [];
    return authorizedUsers
      .filter((u) => {
        if (isSandbox) {
          return !isSandboxRecordExpired(u, currentDayIST, nowMs);
        }
        return !isAdminEmail(u.email);
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [authorizedUsers, user, isSandbox, currentDayIST, nowMs]);

  const listScope: TaskletListScope = normalizeListScope(userPreference.defaultListScope);

  // Scope tasklets by the active ownership radio (All / Partner / Mine)
  const scopedTasklets = useMemo(() => {
    if (!user || (user.isAdmin && !isSandbox)) return [];
    const selfEmail = user.email.toLowerCase();
    const visibleTasklets = isSandbox
      ? tasklets.filter((t) => !isSandboxRecordExpired(t, currentDayIST, nowMs))
      : tasklets;
    if (listScope === 'mine') {
      return visibleTasklets.filter((t) => t.createdByEmail?.toLowerCase() === selfEmail);
    }
    if (listScope === 'partner') {
      return visibleTasklets.filter(
        (t) =>
          t.visibility === 'partner' &&
          t.partnerEmail?.toLowerCase() === selfEmail &&
          t.createdByEmail?.toLowerCase() !== selfEmail
      );
    }
    return visibleTasklets;
  }, [tasklets, user, isSandbox, listScope, currentDayIST, nowMs]);

  // Computed status counts strictly within the active ownership scope
  const statusCounts = useMemo<Record<FilterTab, number>>(() => {
    const counts: Record<FilterTab, number> = {
      All: scopedTasklets.length,
      Overdue: 0,
      Active: 0,
      Abandoned: 0,
      Closed: 0,
    };
    scopedTasklets.forEach((t) => {
      const eff = getEffectiveStatus(t, nowMs);
      counts[eff]++;
    });
    return counts;
  }, [scopedTasklets, nowMs]);

  // Filtered & sorted tasklets strictly within the active ownership scope
  const filteredTasklets = useMemo(() => {
    const tokens = searchQuery
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);

    return scopedTasklets
      .filter((t) => {
        const eff = getEffectiveStatus(t, nowMs);
        if (activeFilter !== 'All' && eff !== activeFilter) {
          return false;
        }
        if (tokens.length > 0) {
          const searchable = [
            `#${t.seq}`,
            String(t.seq),
            t.title || '',
            t.description || '',
            t.createdBy || '',
            t.partnerName || '',
            t.partnerEmail || '',
          ]
            .join(' ')
            .toLowerCase();
          return tokens.every((token) => searchable.includes(token));
        }
        return true;
      })
      .sort((a, b) => {
        if (sortField === 'due') {
          const dueA = a.deadlineISO ? Date.parse(a.deadlineISO) : Number.NaN;
          const dueB = b.deadlineISO ? Date.parse(b.deadlineISO) : Number.NaN;
          const validA = !Number.isNaN(dueA);
          const validB = !Number.isNaN(dueB);
          if (validA !== validB) return validA ? -1 : 1;
          if (validA && validB && dueA !== dueB) {
            return sortDirection === 'asc' ? dueA - dueB : dueB - dueA;
          }
          return b.seq - a.seq;
        }

        const createdA = a.createdAtISO ? Date.parse(a.createdAtISO) : Number.NaN;
        const createdB = b.createdAtISO ? Date.parse(b.createdAtISO) : Number.NaN;
        if (!Number.isNaN(createdA) && !Number.isNaN(createdB) && createdA !== createdB) {
          return sortDirection === 'asc' ? createdA - createdB : createdB - createdA;
        }
        return sortDirection === 'asc' ? a.seq - b.seq : b.seq - a.seq;
      });
  }, [scopedTasklets, activeFilter, searchQuery, nowMs, sortField, sortDirection]);

  // Ensure a valid initial selection when scoped tasklets arrive
  useEffect(() => {
    if (!user || user.isAdmin) {
      if (selectedId !== null) setSelectedId(null);
      return;
    }
    if (scopedTasklets.length === 0) {
      if (selectedId !== null) setSelectedId(null);
      return;
    }
    if (!selectedId || !scopedTasklets.some((t) => t.id === selectedId)) {
      const fallback = filteredTasklets[0] ?? [...scopedTasklets].sort((a, b) => b.seq - a.seq)[0];
      if (fallback) setSelectedId(fallback.id);
    }
  }, [user, scopedTasklets, filteredTasklets, selectedId]);

  const selectedTasklet = useMemo(
    () => scopedTasklets.find((t) => t.id === selectedId) ?? null,
    [scopedTasklets, selectedId]
  );

  const handleToggleSort = (field: TaskletSortField) => {
    setCurrentPage(1);
    if (sortField === field) {
      setSortDirection((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDirection(field === 'due' ? 'asc' : 'desc');
    }
  };

  // Handlers
  const handleGoogleSignIn = async () => {
    setLoginError(null);
    setIsSigningIn(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const friendly = formatAuthErrorMessage(err);
      setLoginError(friendly);
      showToast(friendly, 'error');
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleLogout = async () => {
    try {
      if (auth.currentUser) {
        await signOut(auth);
      }
      setIsPreviewMode(false);
      setSandboxSessionDayIST(null);
      setUser(null);
      setMobileView('list');
      showToast(isSandbox ? 'Logged out of Practice Sandbox.' : 'Logged out of NIWAS Tasklet.');
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to log out.';
      showToast(message, 'error');
    }
  };

  const handleSelectListScope = async (nextScope: TaskletListScope) => {
    if (!user || (user.isAdmin && !isSandbox)) return;
    setCurrentPage(1);
    setMobileView('list');
    setCachedListScope(user.email, nextScope, isSandbox);

    const nextPref: UserPreference = {
      email: user.email,
      defaultListScope: nextScope,
      updatedAtISO: new Date().toISOString(),
    };

    setUserPreference(nextPref);

    if (isPreviewMode) {
      savePreviewPreference(nextPref);
      return;
    }

    const prefPath = `${prefsCol}/${user.email}`;
    try {
      await setDoc(doc(db, prefsCol, user.email), nextPref);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, prefPath);
    }
  };

  const handleCreateTasklet = async ({
    title,
    deadlineISO,
    visibility,
    partnerEmail,
    partnerName,
  }: {
    title: string;
    deadlineISO: string;
    visibility: TaskletVisibility;
    partnerEmail: string | null;
    partnerName: string | null;
  }) => {
    if (!user || user.isAdmin) return;

    const nowISO = new Date().toISOString();
    const id = `tsk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const taskletPartnerEmail = visibility === 'partner' ? partnerEmail : null;
    const taskletPartnerName = visibility === 'partner' ? partnerName : null;

    if (isPreviewMode) {
      const allPreview = loadPreviewTasklets();
      const nextSeq = getNextPreviewSeq(allPreview);
      const newTasklet: Tasklet = {
        id,
        seq: nextSeq,
        title,
        deadlineISO,
        status: 'Active',
        description: '',
        resolvedAtISO: null,
        createdBy: user.name || deriveNameFromEmail(user.email),
        createdByEmail: user.email,
        createdByUid: user.uid,
        createdAtISO: nowISO,
        visibility,
        partnerEmail: taskletPartnerEmail,
        partnerName: taskletPartnerName,
      };
      const updatedAll = [newTasklet, ...allPreview];
      savePreviewTasklets(updatedAll);
      setTasklets(filterPreviewTaskletsForUser(updatedAll, user.email, false));
      setActiveFilter('Active');
      setCurrentPage(1);
      setSelectedId(id);
      setMobileView('list');
      showToast(`Tasklet #${nextSeq} created (Preview).`);
      return;
    }

    const docPath = `${taskletsCol}/${id}`;
    try {
      const counterRef = doc(db, counterCol, 'tasklet_seq');
      const taskletRef = doc(db, taskletsCol, id);
      const createNowMs = Date.now();
      const todayIST = getISTDateKey(createNowMs);
      const nextMidnightTs = Timestamp.fromMillis(getNextMidnightISTMs(createNowMs));

      const createdSeq = await runTransaction(db, async (tx) => {
        const counterSnap = await tx.get(counterRef);
        let nextSeq = 1;

        if (isSandbox) {
          const counterData = counterSnap.data() as { lastSeq?: number; dayIST?: string } | undefined;
          const sameDay = counterSnap.exists() && counterData?.dayIST === todayIST;
          nextSeq = sameDay ? Number(counterData?.lastSeq || 0) + 1 : 1;
          if (counterSnap.exists()) {
            tx.update(counterRef, { lastSeq: nextSeq, dayIST: todayIST });
          } else {
            tx.set(counterRef, { lastSeq: 1, dayIST: todayIST });
          }
        } else {
          nextSeq = counterSnap.exists()
            ? Number((counterSnap.data() as { lastSeq?: number }).lastSeq || 0) + 1
            : 1;
          if (counterSnap.exists()) {
            tx.update(counterRef, { lastSeq: nextSeq });
          } else {
            tx.set(counterRef, { lastSeq: 1 });
          }
        }

        const baseTasklet: Tasklet = {
          id,
          seq: nextSeq,
          title,
          deadlineISO,
          status: 'Active',
          description: '',
          resolvedAtISO: null,
          createdBy: user.name || deriveNameFromEmail(user.email),
          createdByEmail: user.email,
          createdByUid: user.uid,
          createdAtISO: nowISO,
          visibility,
          partnerEmail: taskletPartnerEmail,
          partnerName: taskletPartnerName,
        };

        const payload = isSandbox
          ? { ...baseTasklet, dayIST: todayIST, expiresAt: nextMidnightTs }
          : baseTasklet;

        tx.set(taskletRef, payload);
        return nextSeq;
      });

      setActiveFilter('Active');
      setCurrentPage(1);
      setSelectedId(id);
      setMobileView('list');
      showToast(isSandbox ? `Tasklet #${createdSeq} created (Sandbox).` : `Tasklet #${createdSeq} created.`);

      if (!isSandbox && visibility === 'partner' && taskletPartnerEmail) {
        void sendEmailNotification({
          event: 'tasklet_created_partner',
          actorName: user.name,
          partnerEmail: taskletPartnerEmail,
          partnerName: taskletPartnerName ?? undefined,
          taskletSeq: createdSeq,
          taskletTitle: title,
          taskletDeadlineISO: deadlineISO,
        }).then((res) => {
          reportEmailResult(res, `Email sent to Partner ${taskletPartnerName || taskletPartnerEmail}.`);
        });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, docPath);
    }
  };

  const handleSaveDescription = useCallback(
    async (tasklet: Tasklet, description: string) => {
      if (!user || (user.isAdmin && !isSandbox)) return;

      if (isPreviewMode) {
        const allPreview = loadPreviewTasklets();
        const updatedAll = allPreview.map((t) => (t.id === tasklet.id ? { ...t, description } : t));
        savePreviewTasklets(updatedAll);
        setTasklets(filterPreviewTaskletsForUser(updatedAll, user.email, false));
        return;
      }

      const docPath = `${taskletsCol}/${tasklet.id}`;
      try {
        await updateDoc(doc(db, taskletsCol, tasklet.id), { description });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, docPath);
      }
    },
    [isPreviewMode, isSandbox, taskletsCol, user]
  );

  const handleUpdateTaskletDetails = useCallback(
    async (tasklet: Tasklet, updates: TaskletDetailUpdatePayload) => {
      if (!user || (user.isAdmin && !isSandbox)) return;
      if (tasklet.status !== 'Active') {
        showToast('Closed and Abandoned tasklets cannot be edited.', 'error');
        return;
      }

      const nextPartnerEmail = updates.visibility === 'partner' ? updates.partnerEmail : null;
      const nextPartnerName = updates.visibility === 'partner' ? updates.partnerName : null;

      if (isPreviewMode) {
        const allPreview = loadPreviewTasklets();
        const updatedAll = allPreview.map((t) =>
          t.id === tasklet.id
            ? {
                ...t,
                title: updates.title,
                deadlineISO: updates.deadlineISO,
                visibility: updates.visibility,
                partnerEmail: nextPartnerEmail,
                partnerName: nextPartnerName,
              }
            : t
        );
        savePreviewTasklets(updatedAll);
        setTasklets(filterPreviewTaskletsForUser(updatedAll, user.email, false));
        showToast(`Tasklet #${tasklet.seq} updated (Preview).`);
        return;
      }

      const docPath = `${taskletsCol}/${tasklet.id}`;
      try {
        await updateDoc(doc(db, taskletsCol, tasklet.id), {
          title: updates.title,
          deadlineISO: updates.deadlineISO,
          visibility: updates.visibility,
          partnerEmail: nextPartnerEmail,
          partnerName: nextPartnerName,
        });
        showToast(`Tasklet #${tasklet.seq} updated.`);

        const prevPartner = (tasklet.partnerEmail || '').trim().toLowerCase();
        const nextPartner = (nextPartnerEmail || '').trim().toLowerCase();
        if (!isSandbox && updates.visibility === 'partner' && nextPartner && nextPartner !== prevPartner) {
          void sendEmailNotification({
            event: 'tasklet_created_partner',
            actorName: user.name,
            partnerEmail: nextPartner,
            partnerName: nextPartnerName ?? undefined,
            taskletSeq: tasklet.seq,
            taskletTitle: updates.title,
            taskletDeadlineISO: updates.deadlineISO,
          }).then((res) => {
            reportEmailResult(res, `Email sent to Partner ${nextPartnerName || nextPartner}.`);
          });
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, docPath);
      }
    },
    [isPreviewMode, isSandbox, reportEmailResult, showToast, taskletsCol, user]
  );

  const handleResolveTasklet = (
    tasklet: Tasklet,
    targetStatus: 'Closed' | 'Abandoned',
    description: string
  ) => {
    if (!user || (user.isAdmin && !isSandbox)) return;
    const isAbandon = targetStatus === 'Abandoned';
    setConfirmConfig({
      title: isAbandon ? 'Mark Tasklet as Abandoned?' : 'Close Tasklet?',
      message: isAbandon
        ? `Are you sure you want to mark "#${tasklet.seq} ${tasklet.title}" as Abandoned? This action locks the description.`
        : `Are you sure you want to close "#${tasklet.seq} ${tasklet.title}"? This action locks the description.`,
      confirmLabel: isAbandon ? 'Yes, Abandon' : 'Yes, Close',
      variant: isAbandon ? 'danger' : 'primary',
      onConfirm: async () => {
        const resolvedAtISO = new Date().toISOString();

        if (isPreviewMode) {
          const allPreview = loadPreviewTasklets();
          const updatedAll = allPreview.map((t) =>
            t.id === tasklet.id ? { ...t, description, status: targetStatus, resolvedAtISO } : t
          );
          savePreviewTasklets(updatedAll);
          setTasklets(filterPreviewTaskletsForUser(updatedAll, user.email, false));
          setMobileView('list');
          showToast(
            isAbandon ? `Tasklet #${tasklet.seq} abandoned.` : `Tasklet #${tasklet.seq} closed.`,
            isAbandon ? 'abandoned' : 'closed'
          );
          return;
        }

        const docPath = `${taskletsCol}/${tasklet.id}`;
        try {
          await updateDoc(doc(db, taskletsCol, tasklet.id), {
            description,
            status: targetStatus,
            resolvedAtISO,
          });
          setMobileView('list');
          showToast(
            isAbandon ? `Tasklet #${tasklet.seq} abandoned.` : `Tasklet #${tasklet.seq} closed.`,
            isAbandon ? 'abandoned' : 'closed'
          );

          if (!isSandbox && tasklet.visibility === 'partner' && tasklet.partnerEmail) {
            const actorIsCreator = tasklet.createdByEmail?.toLowerCase() === user.email.toLowerCase();
            const recipientEmail = actorIsCreator ? tasklet.partnerEmail : tasklet.createdByEmail;
            const recipientName = actorIsCreator ? tasklet.partnerName : tasklet.createdBy;
            if (recipientEmail && recipientEmail.toLowerCase() !== user.email.toLowerCase()) {
              void sendEmailNotification({
                event: targetStatus === 'Closed' ? 'tasklet_closed' : 'tasklet_abandoned',
                actorName: user.name,
                recipientEmail,
                recipientName: recipientName ?? undefined,
                taskletSeq: tasklet.seq,
                taskletTitle: tasklet.title,
                taskletDeadlineISO: tasklet.deadlineISO,
                taskletDescription: description,
                resolvedAtISO,
              }).then((res) => {
                reportEmailResult(res, `Resolution email sent to ${recipientName || recipientEmail}.`);
              });
            }
          }
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, docPath);
        }
      },
    });
  };

  const handleDeleteSandboxTasklet = (targetTasklet: Tasklet) => {
    if (!user || !isSandbox || isPreviewMode) return;

    setConfirmConfig({
      title: 'Delete Practice Tasklet?',
      message: `Permanently delete "#${targetTasklet.seq} ${targetTasklet.title}" from the Practice Sandbox?`,
      confirmLabel: 'Yes, Delete',
      variant: 'danger',
      onConfirm: async () => {
        const docPath = `sandbox_tasklets/${targetTasklet.id}`;
        try {
          await deleteDoc(doc(db, 'sandbox_tasklets', targetTasklet.id));
          if (selectedId === targetTasklet.id) {
            setSelectedId(null);
          }
          setMobileView('list');
          showToast(`Practice tasklet #${targetTasklet.seq} deleted.`);
        } catch (err) {
          handleFirestoreError(err, OperationType.DELETE, docPath);
        }
      },
    });
  };

  const handleClearMySandboxData = () => {
    if (!user || !isSandbox || isPreviewMode) return;

    const myCreatedTasklets = tasklets.filter(
      (t) => t.createdByEmail?.toLowerCase() === user.email.toLowerCase()
    );
    if (myCreatedTasklets.length === 0) {
      showToast('No practice tasklets created by you to clear.');
      return;
    }

    setConfirmConfig({
      title: 'Clear Your Practice Data?',
      message: `Permanently delete all ${myCreatedTasklets.length} practice tasklet${
        myCreatedTasklets.length === 1 ? '' : 's'
      } created by you in the Sandbox? Other users' practice data will not be affected.`,
      confirmLabel: 'Clear My Junk',
      variant: 'danger',
      onConfirm: async () => {
        try {
          const ownQuery = query(
            collection(db, 'sandbox_tasklets'),
            where('createdByEmail', '==', user.email)
          );
          const snapshot = await getDocs(ownQuery);
          if (snapshot.empty) {
            showToast('No practice tasklets created by you to clear.');
            return;
          }
          const docs = snapshot.docs;
          for (let i = 0; i < docs.length; i += 400) {
            const batch = writeBatch(db);
            docs.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
            await batch.commit();
          }
          setSelectedId(null);
          setMobileView('list');
          showToast(
            `Cleared ${docs.length} practice tasklet${docs.length === 1 ? '' : 's'}.`
          );
        } catch (err) {
          handleFirestoreError(err, OperationType.DELETE, 'sandbox_tasklets');
        }
      },
    });
  };

  const handleAddAuthorizedUser = async ({ name, email }: { name: string; email: string }): Promise<boolean> => {
    if (!user?.isAdmin) return false;
    const payload: AuthorizedUser = {
      name,
      email,
      addedBy: user.email,
      createdAtISO: new Date().toISOString(),
    };

    if (isPreviewMode) {
      const updated = [...authorizedUsers, payload];
      setAuthorizedUsers(updated);
      savePreviewAuthorizedUsers(updated);
      showToast(`User "${name}" added (Preview — sign in with Google to send live emails).`);
      return true;
    }

    const docPath = `authorized_users/${email}`;
    try {
      await setDoc(doc(db, 'authorized_users', email), payload);
      showToast(`User "${name}" (${email}) added successfully.`);
      void sendEmailNotification({
        event: 'user_added',
        actorName: user.name,
        targetName: name,
        targetEmail: email,
      }).then((res) => {
        reportEmailResult(res, `Welcome email sent to ${email}.`);
      });
      return true;
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, docPath);
    }
  };

  const handleRemoveAuthorizedUser = (targetUser: AuthorizedUser) => {
    if (!user?.isAdmin || isAdminEmail(targetUser.email)) return;

    setConfirmConfig({
      title: 'Remove Authorized User?',
      message: `Remove ${targetUser.name} (${targetUser.email}) from NIWAS Tasklet? They will no longer be able to sign in or be added as a Partner.`,
      confirmLabel: 'Remove User',
      variant: 'danger',
      onConfirm: async () => {
        if (isPreviewMode) {
          const updated = authorizedUsers.filter((u) => u.email !== targetUser.email);
          setAuthorizedUsers(updated);
          savePreviewAuthorizedUsers(updated);
          showToast(`Removed ${targetUser.email} from authorized users (Preview).`);
          return;
        }

        const docPath = `authorized_users/${targetUser.email}`;
        try {
          await deleteDoc(doc(db, 'authorized_users', targetUser.email));
          try {
            await deleteDoc(doc(db, 'user_preferences', targetUser.email));
          } catch {
            // Preference document may not exist
          }
          showToast(`Removed ${targetUser.email} from authorized users.`);
          void sendEmailNotification({
            event: 'user_removed',
            actorName: user.name,
            targetName: targetUser.name,
            targetEmail: targetUser.email,
          }).then((res) => {
            reportEmailResult(res, `Removal notice sent to ${targetUser.email}.`);
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.DELETE, docPath);
        }
      },
    });
  };

  const handleAdminDeleteTasklet = (targetTasklet: Tasklet) => {
    if (!user?.isAdmin) return;

    setConfirmConfig({
      title: 'Delete Accidental Tasklet?',
      message: `Permanently delete "#${targetTasklet.seq} ${targetTasklet.title}" created by ${targetTasklet.createdBy}? It will be recorded under Deleted Tasklets.`,
      confirmLabel: 'Yes, Delete Tasklet',
      variant: 'danger',
      onConfirm: async () => {
        const deletedRecord: DeletedTasklet = {
          id: targetTasklet.id,
          seq: targetTasklet.seq,
          title: (targetTasklet.title || 'Untitled').slice(0, 300),
          description: (targetTasklet.description || '').slice(0, 1500),
          status: targetTasklet.status,
          deadlineISO: targetTasklet.deadlineISO,
          createdBy: (targetTasklet.createdBy || 'Member').slice(0, 100),
          createdByEmail: targetTasklet.createdByEmail,
          createdAtISO: targetTasklet.createdAtISO,
          visibility: targetTasklet.visibility,
          partnerEmail: targetTasklet.partnerEmail ?? null,
          partnerName: targetTasklet.partnerName ?? null,
          deletedByEmail: user.email,
          deletedAtISO: new Date().toISOString(),
        };

        if (isPreviewMode) {
          const remaining = loadPreviewTasklets().filter((t) => t.id !== targetTasklet.id);
          savePreviewTasklets(remaining);
          setAdminTasklets(remaining);
          const nextDeleted = [
            deletedRecord,
            ...loadPreviewDeletedTasklets().filter((d) => d.id !== targetTasklet.id),
          ];
          savePreviewDeletedTasklets(nextDeleted);
          setDeletedTasklets(nextDeleted);
          showToast(`Tasklet #${targetTasklet.seq} deleted (Preview).`);
          return;
        }

        const taskletPath = `tasklets/${targetTasklet.id}`;
        try {
          const batch = writeBatch(db);
          batch.set(doc(db, 'deleted_tasklets', targetTasklet.id), deletedRecord);
          batch.delete(doc(db, 'tasklets', targetTasklet.id));
          await batch.commit();
          showToast(`Tasklet #${targetTasklet.seq} deleted.`);
        } catch (err) {
          handleFirestoreError(err, OperationType.DELETE, taskletPath);
        }
      },
    });
  };

  const handleSaveLogo = async (logoDataUrl: string) => {
    if (!user?.isAdmin) return;
    if (!isValidLogoDataUrl(logoDataUrl)) {
      showToast('Invalid logo image format or size.', 'error');
      return;
    }

    if (isPreviewMode) {
      savePreviewLogo(logoDataUrl);
      setAppLogoUrl(logoDataUrl);
      showToast('App logo updated (Preview).');
      return;
    }

    const docPath = 'app_settings/branding';
    try {
      await setDoc(doc(db, 'app_settings', 'branding'), {
        logoDataUrl,
        updatedAtISO: new Date().toISOString(),
      });
      setAppLogoUrl(logoDataUrl);
      saveCachedBrandingLogo(logoDataUrl);
      showToast('App logo updated.');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, docPath);
    }
  };

  const handleRemoveLogo = async () => {
    if (!user?.isAdmin) return;

    if (isPreviewMode) {
      savePreviewLogo(null);
      setAppLogoUrl(null);
      showToast('App logo removed (Preview).');
      return;
    }

    const docPath = 'app_settings/branding';
    try {
      await deleteDoc(doc(db, 'app_settings', 'branding'));
      setAppLogoUrl(null);
      saveCachedBrandingLogo(null);
      showToast('App logo removed.');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, docPath);
    }
  };

  const handleSendFeatureAnnouncement = ({
    versionId,
    title,
    summary,
    recipients,
  }: {
    versionId: string;
    title: string;
    summary: string;
    recipients: AuthorizedUser[];
  }) => {
    if (!user?.isAdmin || recipients.length === 0) return;

    setConfirmConfig({
      title: 'Send Feature Update Email?',
      message: `Send "${title}" explaining the new features to all ${recipients.length} added ${
        recipients.length === 1 ? 'user' : 'users'
      }?`,
      confirmLabel: `Yes, Email ${recipients.length} User${recipients.length === 1 ? '' : 's'}`,
      variant: 'primary',
      onConfirm: async () => {
        const sentAtISO = new Date().toISOString();
        const record: LatestAnnouncement = {
          versionId,
          title,
          summary,
          sentByEmail: user.email,
          sentAtISO,
          recipientCount: recipients.length,
        };

        if (isPreviewMode) {
          setLatestAnnouncement(record);
          showToast(
            `Feature update preview saved for ${recipients.length} users (sign in with Google on live portal to send emails).`
          );
          return;
        }

        const res = await sendEmailNotification({
          event: 'feature_announcement',
          actorName: user.name,
          announcementTitle: title,
          announcementSummary: summary,
          recipients: recipients.map((r) => ({ email: r.email, name: r.name })),
        });

        if (res.deliveredCount > 0) {
          const docPath = 'app_settings/latest_announcement';
          try {
            await setDoc(doc(db, 'app_settings', 'latest_announcement'), {
              ...record,
              recipientCount: res.deliveredCount,
            });
          } catch (err) {
            handleFirestoreError(err, OperationType.WRITE, docPath);
          }

          if (res.failedCount > 0) {
            showToast(
              `Sent feature update to ${res.deliveredCount} users (${res.failedCount} failed${
                res.error ? `: ${res.error}` : ''
              }).`,
              'error'
            );
          } else {
            showToast(
              `Feature update email sent to all ${res.deliveredCount} added ${
                res.deliveredCount === 1 ? 'user' : 'users'
              }.`
            );
          }
          return;
        }

        reportEmailResult(res, 'Feature update email sent.');
      },
    });
  };

  const handleGoHome = useCallback(() => {
    setIsAddModalOpen(false);
    setIsAddUserModalOpen(false);
    setConfirmConfig(null);
    setActiveFilter('Active');
    setSearchQuery('');
    setCurrentPage(1);
    setMobileView('list');
    setSelectedId(null);
    if (user?.isAdmin && !isSandbox) {
      setAdminHomeSignal((prev) => prev + 1);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [isSandbox, user?.isAdmin]);

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="text-sm font-medium text-slate-500">
          {isSandbox ? 'Loading Practice Sandbox...' : 'Loading NIWAS Tasklet...'}
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <>
        <LoginScreen
          isSandbox={isSandbox}
          logoUrl={appLogoUrl}
          onGoogleSignIn={() => void handleGoogleSignIn()}
          isSigningIn={isSigningIn}
          errorMessage={loginError}
          canEnterPreview={embeddedPreview && !isSandbox}
          onEnterPreview={() => enterPreviewMode('arjun', true)}
        />
        <ToastContainer toasts={toasts} />
      </>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-slate-50">
      <Header
        user={user}
        isPreviewMode={isPreviewMode && embeddedPreview}
        isSandbox={isSandbox}
        logoUrl={appLogoUrl}
        onGoHome={handleGoHome}
        onOpenAddModal={() => {
          if (!user.isAdmin || isSandbox) setIsAddModalOpen(true);
        }}
        onClearSandboxData={isSandbox ? handleClearMySandboxData : undefined}
        onLogout={() => void handleLogout()}
      />

      {user.isAdmin && !isSandbox ? (
        <AdminUsersWorkspace
          authorizedUsers={authorizedUsers}
          adminTasklets={adminTasklets}
          deletedTasklets={deletedTasklets}
          isLoadingAdminTasklets={isLoadingAdminTasklets}
          logoUrl={appLogoUrl}
          latestAnnouncement={latestAnnouncement}
          homeSignal={adminHomeSignal}
          isAddUserModalOpen={isAddUserModalOpen}
          onOpenAddUserModal={() => setIsAddUserModalOpen(true)}
          onCloseAddUserModal={() => setIsAddUserModalOpen(false)}
          onAddUser={handleAddAuthorizedUser}
          onRemoveUser={handleRemoveAuthorizedUser}
          onDeleteTasklet={handleAdminDeleteTasklet}
          onSaveLogo={handleSaveLogo}
          onRemoveLogo={handleRemoveLogo}
          onSendFeatureAnnouncement={handleSendFeatureAnnouncement}
          onNotify={showToast}
        />
      ) : (
        <main className="flex-1 w-full px-3 sm:px-6 py-3 sm:py-4 flex flex-col">
          <div className="flex-1 flex flex-col lg:flex-row gap-4 sm:gap-5 items-stretch">
            <TaskletListPane
              tasklets={filteredTasklets}
              currentUserEmail={user.email}
              listScope={listScope}
              activeFilter={activeFilter}
              sortField={sortField}
              sortDirection={sortDirection}
              searchQuery={searchQuery}
              currentPage={currentPage}
              selectedId={selectedId}
              statusCounts={statusCounts}
              nowMs={nowMs}
              isLoading={isLoadingTasklets}
              isVisibleOnMobile={mobileView === 'list'}
              onSelectListScope={(scope) => void handleSelectListScope(scope)}
              onToggleSort={handleToggleSort}
              onSearchChange={(val) => {
                setSearchQuery(val);
                setCurrentPage(1);
              }}
              onSelectFilter={(filter) => {
                setActiveFilter(filter);
                setCurrentPage(1);
                setMobileView('list');
              }}
              onSelectTasklet={(id) => {
                setSelectedId(id);
                setMobileView('detail');
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              onPageChange={setCurrentPage}
              onOpenAddModal={() => setIsAddModalOpen(true)}
            />

            <section
              className={`${
                mobileView === 'detail' ? 'flex' : 'hidden lg:flex'
              } w-full lg:w-[55%] bg-white rounded-2xl border border-slate-200/90 shadow-sm p-4 sm:p-7 min-h-[420px] sm:min-h-[460px] flex-col`}
            >
              <TaskletDetailPane
                tasklet={selectedTasklet}
                currentUserEmail={user.email}
                eligiblePartners={allEligibleDirectoryPartners}
                activeFilter={activeFilter}
                nowMs={nowMs}
                isSandbox={isSandbox}
                onBackToList={() => setMobileView('list')}
                onSaveDescription={handleSaveDescription}
                onUpdateTaskletDetails={handleUpdateTaskletDetails}
                onResolveTasklet={handleResolveTasklet}
                onDeleteSandboxTasklet={isSandbox ? handleDeleteSandboxTasklet : undefined}
                onNotify={showToast}
              />
            </section>
          </div>
        </main>
      )}

      {/* Design Preview Role Switcher (strictly hidden in production/standalone; only shown inside embedded AI Studio preview) */}
      {isPreviewMode && embeddedPreview && !isSandbox && (
        <div className="fixed bottom-4 left-4 z-40 flex items-center gap-1 p-1.5 rounded-2xl bg-slate-900/95 backdrop-blur-md border border-slate-700/80 shadow-xl">
          <button
            type="button"
            onClick={() => enterPreviewMode('admin', true)}
            className={`px-2.5 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer ${
              previewRole === 'admin'
                ? 'bg-emerald-600 text-white shadow-xs'
                : 'text-slate-300 hover:text-white hover:bg-slate-800'
            }`}
          >
            Admin
          </button>
          <button
            type="button"
            onClick={() => enterPreviewMode('arjun', true)}
            className={`px-2.5 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer ${
              previewRole === 'arjun'
                ? 'bg-emerald-600 text-white shadow-xs'
                : 'text-slate-300 hover:text-white hover:bg-slate-800'
            }`}
          >
            Arjun
          </button>
          <button
            type="button"
            onClick={() => enterPreviewMode('priya', true)}
            className={`px-2.5 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer ${
              previewRole === 'priya'
                ? 'bg-emerald-600 text-white shadow-xs'
                : 'text-slate-300 hover:text-white hover:bg-slate-800'
            }`}
          >
            Priya
          </button>
        </div>
      )}

      {(!user.isAdmin || isSandbox) && (
        <AddTaskletModal
          isOpen={isAddModalOpen}
          eligiblePartners={eligiblePartners}
          onClose={() => setIsAddModalOpen(false)}
          onNotify={showToast}
          onCreateTasklet={handleCreateTasklet}
        />
      )}

      <ConfirmModal config={confirmConfig} onCancel={() => setConfirmConfig(null)} />

      <ToastContainer toasts={toasts} />
    </div>
  );
}
