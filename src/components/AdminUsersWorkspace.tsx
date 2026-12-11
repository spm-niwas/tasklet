import { type ChangeEvent, type DragEvent, type FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  History,
  Image as ImageIcon,
  Megaphone,
  Plus,
  Search,
  Send,
  Trash2,
  Upload,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type { AuthorizedUser, DeletedTasklet, LatestAnnouncement, Tasklet, ToastType } from '../types';
import {
  capitalizeFirst,
  deriveNameFromEmail,
  formatDateDDMMYY,
  formatDeadline,
  getEffectiveStatus,
  isAdminEmail,
  ITEMS_PER_PAGE,
  processLogoFile,
} from '../utils/tasklet';
import { LATEST_FEATURE_RELEASE } from '../utils/releaseNotes';

type AdminTab = 'users' | 'history' | 'delete-tasklets' | 'logo' | 'updates';
type UserSortField = 'dateAdded' | 'name';
type HistorySortField = 'name' | 'created' | 'partnered';
type SortDirection = 'asc' | 'desc';

interface StatusBreakup {
  Active: number;
  Overdue: number;
  Abandoned: number;
  Closed: number;
}

interface HistoryBreakupTarget {
  key: string;
  label: string;
  metric: 'Created' | 'Partnered';
  total: number;
  breakup: StatusBreakup;
  rect: {
    top: number;
    bottom: number;
    left: number;
    right: number;
  };
}

function createEmptyBreakup(): StatusBreakup {
  return {
    Active: 0,
    Overdue: 0,
    Abandoned: 0,
    Closed: 0,
  };
}

interface AdminUsersWorkspaceProps {
  authorizedUsers: AuthorizedUser[];
  adminTasklets: Tasklet[];
  deletedTasklets: DeletedTasklet[];
  isLoadingAdminTasklets: boolean;
  logoUrl: string | null;
  latestAnnouncement: LatestAnnouncement | null;
  homeSignal?: number;
  isAddUserModalOpen: boolean;
  onOpenAddUserModal: () => void;
  onCloseAddUserModal: () => void;
  onAddUser: (user: { name: string; email: string }) => Promise<boolean>;
  onRemoveUser: (user: AuthorizedUser) => void;
  onDeleteTasklet: (tasklet: Tasklet) => void;
  onSaveLogo: (logoDataUrl: string) => Promise<void>;
  onRemoveLogo: () => Promise<void>;
  onSendFeatureAnnouncement: (payload: {
    versionId: string;
    title: string;
    summary: string;
    recipients: AuthorizedUser[];
  }) => void;
  onNotify?: (message: string, type?: ToastType) => void;
}

export function AdminUsersWorkspace({
  authorizedUsers,
  adminTasklets,
  deletedTasklets,
  isLoadingAdminTasklets,
  logoUrl,
  latestAnnouncement,
  homeSignal = 0,
  isAddUserModalOpen,
  onOpenAddUserModal,
  onCloseAddUserModal,
  onAddUser,
  onRemoveUser,
  onDeleteTasklet,
  onSaveLogo,
  onRemoveLogo,
  onSendFeatureAnnouncement,
  onNotify,
}: AdminUsersWorkspaceProps) {
  const [activeTab, setActiveTab] = useState<AdminTab>('users');

  // Users tab state
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [userSearchQuery, setUserSearchQuery] = useState('');
  const [sortField, setSortField] = useState<UserSortField>('dateAdded');
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc');

  // History tab state
  const [historySearchQuery, setHistorySearchQuery] = useState('');
  const [historySortField, setHistorySortField] = useState<HistorySortField>('name');
  const [historySortDirection, setHistorySortDirection] = useState<SortDirection>('asc');
  const [historyNowMs, setHistoryNowMs] = useState(() => Date.now());
  const [hoveredBreakup, setHoveredBreakup] = useState<HistoryBreakupTarget | null>(null);
  const [pinnedBreakup, setPinnedBreakup] = useState<HistoryBreakupTarget | null>(null);
  const breakupPopoverRef = useRef<HTMLDivElement>(null);

  // Delete tasklets tab state
  const [taskletSearchQuery, setTaskletSearchQuery] = useState('');
  const [deletedPage, setDeletedPage] = useState(1);

  // Logo tab state
  const [isUploadingLogo, setIsUploadingLogo] = useState(false);
  const [isRemovingLogo, setIsRemovingLogo] = useState(false);
  const [logoUploadError, setLogoUploadError] = useState<string | null>(null);
  const [isDraggingLogo, setIsDraggingLogo] = useState(false);
  const [previewImgFailed, setPreviewImgFailed] = useState(false);
  const logoInputRef = useRef<HTMLInputElement>(null);

  // Updates tab state
  const [announcementTitle, setAnnouncementTitle] = useState(LATEST_FEATURE_RELEASE.title);
  const [announcementSummary, setAnnouncementSummary] = useState(LATEST_FEATURE_RELEASE.summary);
  const [announcementError, setAnnouncementError] = useState<string | null>(null);

  const nameInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setPreviewImgFailed(false);
  }, [logoUrl]);

  useEffect(() => {
    if (isAddUserModalOpen) {
      setName('');
      setEmail('');
      setErrorMsg(null);
      window.setTimeout(() => nameInputRef.current?.focus(), 40);
    }
  }, [isAddUserModalOpen]);

  useEffect(() => {
    if (homeSignal === 0) return;
    setActiveTab('users');
    setUserSearchQuery('');
    setHistorySearchQuery('');
    setTaskletSearchQuery('');
    setHoveredBreakup(null);
    setPinnedBreakup(null);
  }, [homeSignal]);

  useEffect(() => {
    if (activeTab !== 'history') {
      setHoveredBreakup(null);
      setPinnedBreakup(null);
      return;
    }
    setHistoryNowMs(Date.now());
    const intervalId = window.setInterval(() => {
      setHistoryNowMs(Date.now());
    }, 30000);
    return () => window.clearInterval(intervalId);
  }, [activeTab]);

  useEffect(() => {
    setHoveredBreakup(null);
    setPinnedBreakup(null);
  }, [historySearchQuery, historySortField, historySortDirection]);

  useEffect(() => {
    if (!pinnedBreakup && !hoveredBreakup) return;

    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-breakup-trigger="true"]')) return;
      if (breakupPopoverRef.current?.contains(target)) return;
      setPinnedBreakup(null);
      setHoveredBreakup(null);
    };

    const handleKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPinnedBreakup(null);
        setHoveredBreakup(null);
      }
    };

    const handleScroll = () => {
      setHoveredBreakup(null);
      setPinnedBreakup(null);
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('scroll', handleScroll, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [pinnedBreakup, hoveredBreakup]);

  const nonAdminUsers = useMemo(
    () => authorizedUsers.filter((u) => !isAdminEmail(u.email)),
    [authorizedUsers]
  );

  const visibleUsers = useMemo(() => {
    const q = userSearchQuery.trim().toLowerCase();
    const filtered = nonAdminUsers.filter((u) => {
      if (!q) return true;
      const displayName = (u.name || deriveNameFromEmail(u.email, nonAdminUsers)).toLowerCase();
      return displayName.includes(q) || u.email.toLowerCase().includes(q);
    });

    return [...filtered].sort((a, b) => {
      if (sortField === 'name') {
        const nameA = (a.name || deriveNameFromEmail(a.email, nonAdminUsers)).toLowerCase();
        const nameB = (b.name || deriveNameFromEmail(b.email, nonAdminUsers)).toLowerCase();
        const cmp = nameA.localeCompare(nameB);
        return sortDirection === 'asc' ? cmp : -cmp;
      }

      const timeA = a.createdAtISO ? new Date(a.createdAtISO).getTime() : 0;
      const timeB = b.createdAtISO ? new Date(b.createdAtISO).getTime() : 0;
      const safeA = Number.isNaN(timeA) ? 0 : timeA;
      const safeB = Number.isNaN(timeB) ? 0 : timeB;
      if (safeA !== safeB) {
        return sortDirection === 'asc' ? safeA - safeB : safeB - safeA;
      }
      const nameA = (a.name || deriveNameFromEmail(a.email, nonAdminUsers)).toLowerCase();
      const nameB = (b.name || deriveNameFromEmail(b.email, nonAdminUsers)).toLowerCase();
      return nameA.localeCompare(nameB);
    });
  }, [nonAdminUsers, userSearchQuery, sortField, sortDirection]);

  const userUsageRows = useMemo(() => {
    const createdCounts = new Map<string, number>();
    const partneredCounts = new Map<string, number>();
    const createdBreakups = new Map<string, StatusBreakup>();
    const partneredBreakups = new Map<string, StatusBreakup>();

    adminTasklets.forEach((t) => {
      const effStatus = getEffectiveStatus(t, historyNowMs);
      const creator = t.createdByEmail?.trim().toLowerCase();
      if (creator) {
        createdCounts.set(creator, (createdCounts.get(creator) ?? 0) + 1);
        const cb = createdBreakups.get(creator) ?? createEmptyBreakup();
        cb[effStatus]++;
        createdBreakups.set(creator, cb);
      }
      if (t.visibility === 'partner') {
        const partner = t.partnerEmail?.trim().toLowerCase();
        if (partner && partner !== creator) {
          partneredCounts.set(partner, (partneredCounts.get(partner) ?? 0) + 1);
          const pb = partneredBreakups.get(partner) ?? createEmptyBreakup();
          pb[effStatus]++;
          partneredBreakups.set(partner, pb);
        }
      }
    });

    const tokens = historySearchQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);

    return nonAdminUsers
      .map((u) => {
        const emailLower = u.email.trim().toLowerCase();
        const displayName = u.name || deriveNameFromEmail(u.email, nonAdminUsers);
        return {
          email: u.email,
          displayName,
          created: createdCounts.get(emailLower) ?? 0,
          partnered: partneredCounts.get(emailLower) ?? 0,
          createdBreakup: createdBreakups.get(emailLower) ?? createEmptyBreakup(),
          partneredBreakup: partneredBreakups.get(emailLower) ?? createEmptyBreakup(),
        };
      })
      .filter((row) => {
        if (tokens.length === 0) return true;
        const searchable = `${row.displayName} ${row.email}`.toLowerCase();
        return tokens.every((token) => searchable.includes(token));
      })
      .sort((a, b) => {
        if (historySortField === 'created') {
          if (a.created !== b.created) {
            return historySortDirection === 'asc' ? a.created - b.created : b.created - a.created;
          }
          return a.displayName.localeCompare(b.displayName);
        }
        if (historySortField === 'partnered') {
          if (a.partnered !== b.partnered) {
            return historySortDirection === 'asc' ? a.partnered - b.partnered : b.partnered - a.partnered;
          }
          return a.displayName.localeCompare(b.displayName);
        }
        const cmp = a.displayName.localeCompare(b.displayName);
        return historySortDirection === 'asc' ? cmp : -cmp;
      });
  }, [nonAdminUsers, adminTasklets, historyNowMs, historySearchQuery, historySortField, historySortDirection]);

  const historyTotals = useMemo(() => {
    const createdBreakup = createEmptyBreakup();
    const partneredBreakup = createEmptyBreakup();
    let created = 0;
    let partnered = 0;

    userUsageRows.forEach((row) => {
      created += row.created;
      partnered += row.partnered;
      createdBreakup.Active += row.createdBreakup.Active;
      createdBreakup.Overdue += row.createdBreakup.Overdue;
      createdBreakup.Abandoned += row.createdBreakup.Abandoned;
      createdBreakup.Closed += row.createdBreakup.Closed;

      partneredBreakup.Active += row.partneredBreakup.Active;
      partneredBreakup.Overdue += row.partneredBreakup.Overdue;
      partneredBreakup.Abandoned += row.partneredBreakup.Abandoned;
      partneredBreakup.Closed += row.partneredBreakup.Closed;
    });

    return { created, partnered, createdBreakup, partneredBreakup };
  }, [userUsageRows]);

  const matchingAdminTasklets = useMemo(() => {
    const raw = taskletSearchQuery.trim().toLowerCase();
    if (!raw) return [];

    const tokens = raw.split(/\s+/).filter(Boolean);
    const strippedSeqQuery = raw.replace(/^#/, '');
    const numericTarget = /^\d+$/.test(strippedSeqQuery) ? Number(strippedSeqQuery) : null;

    return adminTasklets
      .filter((t) => {
        const searchable = [
          `#${t.seq}`,
          String(t.seq),
          t.title || '',
          t.description || '',
          t.createdBy || '',
          t.createdByEmail || '',
          t.partnerName || '',
          t.partnerEmail || '',
        ]
          .join(' ')
          .toLowerCase();
        return tokens.every((token) => searchable.includes(token));
      })
      .sort((a, b) => {
        if (numericTarget !== null) {
          const aExact = a.seq === numericTarget ? 1 : 0;
          const bExact = b.seq === numericTarget ? 1 : 0;
          if (aExact !== bExact) return bExact - aExact;
        }
        return b.seq - a.seq;
      });
  }, [adminTasklets, taskletSearchQuery]);

  const sortedDeletedTasklets = useMemo(() => {
    return [...deletedTasklets].sort((a, b) => {
      const timeA = a.deletedAtISO ? new Date(a.deletedAtISO).getTime() : 0;
      const timeB = b.deletedAtISO ? new Date(b.deletedAtISO).getTime() : 0;
      const safeA = Number.isNaN(timeA) ? 0 : timeA;
      const safeB = Number.isNaN(timeB) ? 0 : timeB;
      if (safeA !== safeB) return safeB - safeA;
      return b.seq - a.seq;
    });
  }, [deletedTasklets]);

  const totalDeleted = sortedDeletedTasklets.length;
  const totalDeletedPages = Math.max(1, Math.ceil(totalDeleted / ITEMS_PER_PAGE));
  const safeDeletedPage = Math.min(deletedPage, totalDeletedPages);
  const deletedStartIndex = (safeDeletedPage - 1) * ITEMS_PER_PAGE;
  const pagedDeletedTasklets = sortedDeletedTasklets.slice(
    deletedStartIndex,
    deletedStartIndex + ITEMS_PER_PAGE
  );

  useEffect(() => {
    if (deletedPage > totalDeletedPages) {
      setDeletedPage(totalDeletedPages);
    }
  }, [deletedPage, totalDeletedPages]);

  const handleToggleSort = (field: UserSortField) => {
    if (sortField === field) {
      setSortDirection((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDirection(field === 'name' ? 'asc' : 'desc');
    }
  };

  const handleToggleHistorySort = (field: HistorySortField) => {
    if (historySortField === field) {
      setHistorySortDirection((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setHistorySortField(field);
      setHistorySortDirection(field === 'name' ? 'asc' : 'desc');
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const rawName = name.trim();
    const rawEmail = email.trim().toLowerCase();

    const failAdd = (msg: string) => {
      setErrorMsg(msg);
      onNotify?.(msg, 'error');
    };

    if (!rawName) {
      failAdd('Please enter the user’s Name.');
      nameInputRef.current?.focus();
      return;
    }

    const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!rawEmail || !emailPattern.test(rawEmail)) {
      failAdd('Please enter a valid Google, Gmail, or Google Workspace email.');
      return;
    }

    if (authorizedUsers.some((u) => u.email === rawEmail)) {
      failAdd(`${rawEmail} is already authorized.`);
      return;
    }

    setIsSubmitting(true);
    try {
      const added = await onAddUser({
        name: capitalizeFirst(rawName),
        email: rawEmail,
      });
      if (added) {
        setName('');
        setEmail('');
        onCloseAddUserModal();
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSelectedLogoFile = async (file: File) => {
    setLogoUploadError(null);
    setIsUploadingLogo(true);
    try {
      const dataUrl = await processLogoFile(file);
      await onSaveLogo(dataUrl);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to upload logo.';
      setLogoUploadError(msg);
      onNotify?.(msg, 'error');
    } finally {
      setIsUploadingLogo(false);
      if (logoInputRef.current) {
        logoInputRef.current.value = '';
      }
    }
  };

  const handleLogoFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      void handleSelectedLogoFile(file);
    }
  };

  const handleLogoDrop = (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    setIsDraggingLogo(false);
    if (isUploadingLogo || isRemovingLogo) return;
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void handleSelectedLogoFile(file);
    }
  };

  const handleRemoveLogoClick = async () => {
    setLogoUploadError(null);
    setIsRemovingLogo(true);
    try {
      await onRemoveLogo();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to remove logo.';
      setLogoUploadError(msg);
      onNotify?.(msg, 'error');
    } finally {
      setIsRemovingLogo(false);
    }
  };

  const showPreviewCustomLogo = Boolean(logoUrl && !previewImgFailed);
  const activeBreakup = hoveredBreakup ?? pinnedBreakup;

  const buildBreakupTarget = (
    key: string,
    label: string,
    metric: 'Created' | 'Partnered',
    total: number,
    breakup: StatusBreakup,
    el: HTMLButtonElement
  ): HistoryBreakupTarget => {
    const r = el.getBoundingClientRect();
    return {
      key,
      label,
      metric,
      total,
      breakup,
      rect: { top: r.top, bottom: r.bottom, left: r.left, right: r.right },
    };
  };

  const renderHistoryCountButton = ({
    cellKey,
    label,
    metric,
    total,
    breakup,
    isTotalRow = false,
  }: {
    cellKey: string;
    label: string;
    metric: 'Created' | 'Partnered';
    total: number;
    breakup: StatusBreakup;
    isTotalRow?: boolean;
  }) => {
    const isActive = activeBreakup?.key === cellKey;
    return (
      <button
        type="button"
        data-breakup-trigger="true"
        aria-expanded={isActive}
        aria-label={`${label} ${metric}: ${total}. Hover or click for status breakup.`}
        onMouseEnter={(e) => {
          setHoveredBreakup(buildBreakupTarget(cellKey, label, metric, total, breakup, e.currentTarget));
        }}
        onMouseLeave={() => {
          setHoveredBreakup((prev) => (prev?.key === cellKey ? null : prev));
        }}
        onFocus={(e) => {
          setHoveredBreakup(buildBreakupTarget(cellKey, label, metric, total, breakup, e.currentTarget));
        }}
        onBlur={() => {
          setHoveredBreakup((prev) => (prev?.key === cellKey ? null : prev));
        }}
        onClick={(e) => {
          if (pinnedBreakup?.key === cellKey) {
            setPinnedBreakup(null);
            setHoveredBreakup(null);
          } else {
            const next = buildBreakupTarget(cellKey, label, metric, total, breakup, e.currentTarget);
            setPinnedBreakup(next);
            setHoveredBreakup(next);
          }
        }}
        className={`inline-flex items-center justify-end min-w-[2.25rem] px-2.5 py-1 rounded-lg tabular-nums text-sm transition cursor-pointer ${
          isTotalRow ? 'font-bold' : 'font-semibold'
        } ${
          isActive
            ? 'bg-indigo-100 text-indigo-800 ring-1 ring-indigo-300'
            : isTotalRow
            ? 'text-slate-900 hover:bg-indigo-100/80 hover:text-indigo-800'
            : 'text-slate-800 hover:bg-indigo-50 hover:text-indigo-700'
        }`}
      >
        {total}
      </button>
    );
  };

  return (
    <main className="flex-1 w-full px-3 sm:px-6 py-4 sm:py-6">
      <div className="max-w-3xl mx-auto bg-white rounded-2xl border border-slate-200/90 shadow-sm p-4 sm:p-7 space-y-5">
        {/* Admin Settings Title + Tabs */}
        <div className="space-y-3 border-b border-slate-200/80 pb-4">
          <h1 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900">
            Admin Settings
          </h1>

          {/* Admin Workspace Tabs: Users | History | Delete tasklets | Logo */}
          <div
            role="tablist"
            aria-label="Admin sections"
            className="inline-flex flex-wrap sm:flex-nowrap items-center gap-1 p-1 bg-slate-100 rounded-xl border border-slate-200/70 max-w-full"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'users'}
              onClick={() => setActiveTab('users')}
              className={`px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold transition flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'users'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Users className="w-4 h-4 shrink-0 text-emerald-600" />
              <span>Users</span>
              <span className="tabular-nums text-xs text-slate-500">{nonAdminUsers.length}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'history'}
              onClick={() => setActiveTab('history')}
              className={`px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold transition flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'history'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <History className="w-4 h-4 shrink-0 text-indigo-600" />
              <span>History</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'delete-tasklets'}
              onClick={() => setActiveTab('delete-tasklets')}
              className={`px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold transition flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'delete-tasklets'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Trash2 className="w-4 h-4 shrink-0 text-rose-600" />
              <span>Delete tasklets</span>
              {totalDeleted > 0 && (
                <span className="tabular-nums text-xs text-slate-500">{totalDeleted}</span>
              )}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'logo'}
              onClick={() => setActiveTab('logo')}
              className={`px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold transition flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'logo'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ImageIcon className="w-4 h-4 shrink-0 text-sky-600" />
              <span>Logo</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'updates'}
              onClick={() => setActiveTab('updates')}
              className={`px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold transition flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'updates'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Megaphone className="w-4 h-4 shrink-0 text-emerald-600" />
              <span>Updates</span>
              {nonAdminUsers.length > 0 && latestAnnouncement?.versionId !== LATEST_FEATURE_RELEASE.versionId && (
                <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" title="New features ready to announce" />
              )}
            </button>
          </div>
        </div>

        {activeTab === 'users' ? (
          <div className="space-y-4">
            {/* Users Header + Add User Button Left of Search Bar */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                  <Users className="w-4 h-4" />
                </div>
                <div className="flex items-baseline gap-2">
                  <h2 className="text-base sm:text-lg font-bold text-slate-900 leading-tight">Users</h2>
                  <span className="tabular-nums text-xs font-semibold text-emerald-700">
                    ({visibleUsers.length}
                    {userSearchQuery.trim() ? ` of ${nonAdminUsers.length}` : ''})
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2 w-full sm:w-auto sm:ml-auto">
                <button
                  type="button"
                  onClick={onOpenAddUserModal}
                  aria-label="Add User"
                  title="Add User"
                  className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 text-white text-xs sm:text-sm font-semibold rounded-xl shadow-sm shadow-emerald-600/20 transition flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Plus className="w-4 h-4" strokeWidth={2.4} />
                  <span>Add User</span>
                </button>

                <div className="relative flex-1 sm:w-56">
                  <span className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                    <Search className="w-3.5 h-3.5" />
                  </span>
                  <input
                    type="text"
                    value={userSearchQuery}
                    onChange={(e) => setUserSearchQuery(e.target.value)}
                    placeholder="Search users..."
                    aria-label="Search users"
                    className="w-full pl-8 pr-8 py-1.5 rounded-xl border border-slate-200 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 text-sm text-slate-900 placeholder-slate-400 bg-white outline-none transition"
                  />
                  {userSearchQuery && (
                    <button
                      type="button"
                      onClick={() => setUserSearchQuery('')}
                      aria-label="Clear user search"
                      className="absolute inset-y-0 right-0 pr-2.5 flex items-center text-slate-400 hover:text-slate-600 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Users Table / Listing */}
            <div className="border border-slate-200/80 rounded-2xl overflow-hidden bg-white">
              {/* Users Column Header with Sort Options */}
              <div className="px-4 py-2.5 bg-slate-50/90 border-b border-slate-200/80 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs font-semibold text-slate-500 mr-1">Users:</span>
                  <button
                    type="button"
                    onClick={() => handleToggleSort('dateAdded')}
                    className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 ${
                      sortField === 'dateAdded'
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'text-slate-600 hover:bg-slate-200/60'
                    }`}
                  >
                    <span>Date Added</span>
                    {sortField === 'dateAdded' &&
                      (sortDirection === 'asc' ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />)}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleToggleSort('name')}
                    className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 ${
                      sortField === 'name'
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'text-slate-600 hover:bg-slate-200/60'
                    }`}
                  >
                    <span>Name</span>
                    {sortField === 'name' &&
                      (sortDirection === 'asc' ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />)}
                  </button>
                </div>
                <span className="hidden sm:inline text-xs font-semibold text-slate-500">Actions</span>
              </div>

              {visibleUsers.length === 0 ? (
                <div className="px-4 py-10 text-center text-xs text-slate-500">
                  {userSearchQuery.trim()
                    ? 'No users match your search.'
                    : 'No team members added yet. Tap the + button at the top right to add a user.'}
                </div>
              ) : (
                <ul className="divide-y divide-slate-100">
                  {visibleUsers.map((u) => {
                    const displayName = u.name || deriveNameFromEmail(u.email, nonAdminUsers);
                    return (
                      <li key={u.email} className="px-3.5 sm:px-4 py-3 flex items-center justify-between gap-2">
                        <div className="w-[80%] flex-1 min-w-0">
                          <p
                            title={displayName}
                            className="text-sm font-semibold text-slate-900 truncate cursor-default"
                          >
                            {displayName}
                          </p>
                          <div className="flex items-center gap-x-1.5 text-xs text-slate-500 min-w-0">
                            <span title={u.email} className="truncate">
                              {u.email}
                            </span>
                            {u.createdAtISO && (
                              <span className="hidden sm:inline-flex items-center gap-x-1.5 shrink-0 tabular-nums text-[11px] text-slate-400">
                                <span aria-hidden="true">·</span>
                                <span>Added {formatDateDDMMYY(u.createdAtISO)}</span>
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center justify-end gap-1 shrink-0">
                          <button
                            type="button"
                            title="Remove User"
                            aria-label={`Remove ${displayName}`}
                            onClick={() => onRemoveUser(u)}
                            className="p-2 rounded-lg border border-rose-200/90 bg-rose-50 hover:bg-rose-100 text-rose-600 transition flex items-center justify-center cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        ) : activeTab === 'history' ? (
          <div className="space-y-4">
            {/* History Header: Tasklet Count on Top + User Search Bar */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-indigo-100 text-indigo-700 flex items-center justify-center shrink-0">
                  <History className="w-4 h-4" />
                </div>
                <div>
                  <div className="flex items-baseline gap-2 flex-wrap">
                    <h2 className="text-base sm:text-lg font-bold text-slate-900 leading-tight">History</h2>
                    <span className="tabular-nums text-xs font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200/80 px-2 py-0.5 rounded-lg">
                      {isLoadingAdminTasklets ? '...' : `${adminTasklets.length} ${adminTasklets.length === 1 ? 'tasklet' : 'tasklets'}`}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Tasklet activity across {userUsageRows.length}
                    {historySearchQuery.trim() ? ` of ${nonAdminUsers.length}` : ''} users
                  </p>
                </div>
              </div>

              <div className="relative w-full sm:w-64">
                <span className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                  <Search className="w-3.5 h-3.5" />
                </span>
                <input
                  type="text"
                  value={historySearchQuery}
                  onChange={(e) => setHistorySearchQuery(e.target.value)}
                  placeholder="Search users..."
                  aria-label="Search users in history"
                  className="w-full pl-8 pr-8 py-1.5 rounded-xl border border-slate-200 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 text-sm text-slate-900 placeholder-slate-400 bg-white outline-none transition"
                />
                {historySearchQuery && (
                  <button
                    type="button"
                    onClick={() => setHistorySearchQuery('')}
                    aria-label="Clear history user search"
                    className="absolute inset-y-0 right-0 pr-2.5 flex items-center text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            {/* User Usage Table: Name | Created | Partnered */}
            <div className="border border-slate-200/80 rounded-2xl overflow-hidden bg-white">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50/90 border-b border-slate-200/80 text-xs font-semibold text-slate-600">
                      <th className="px-4 py-2.5">
                        <button
                          type="button"
                          onClick={() => handleToggleHistorySort('name')}
                          className={`inline-flex items-center gap-1 cursor-pointer transition ${
                            historySortField === 'name' ? 'text-indigo-700' : 'hover:text-slate-900'
                          }`}
                        >
                          <span>Name</span>
                          {historySortField === 'name' &&
                            (historySortDirection === 'asc' ? (
                              <ArrowUp className="w-3 h-3" />
                            ) : (
                              <ArrowDown className="w-3 h-3" />
                            ))}
                        </button>
                      </th>
                      <th className="px-4 py-2.5 text-right w-28 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => handleToggleHistorySort('created')}
                          className={`inline-flex items-center justify-end gap-1 cursor-pointer transition ${
                            historySortField === 'created' ? 'text-indigo-700' : 'hover:text-slate-900'
                          }`}
                        >
                          <span>Created</span>
                          {historySortField === 'created' &&
                            (historySortDirection === 'asc' ? (
                              <ArrowUp className="w-3 h-3" />
                            ) : (
                              <ArrowDown className="w-3 h-3" />
                            ))}
                        </button>
                      </th>
                      <th className="px-4 py-2.5 text-right w-28 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => handleToggleHistorySort('partnered')}
                          className={`inline-flex items-center justify-end gap-1 cursor-pointer transition ${
                            historySortField === 'partnered' ? 'text-indigo-700' : 'hover:text-slate-900'
                          }`}
                        >
                          <span>Partnered</span>
                          {historySortField === 'partnered' &&
                            (historySortDirection === 'asc' ? (
                              <ArrowUp className="w-3 h-3" />
                            ) : (
                              <ArrowDown className="w-3 h-3" />
                            ))}
                        </button>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {isLoadingAdminTasklets ? (
                      <tr>
                        <td colSpan={3} className="p-4">
                          <div className="space-y-2.5">
                            {[1, 2, 3].map((skeleton) => (
                              <div key={skeleton} className="h-10 rounded-xl bg-slate-50 animate-pulse" />
                            ))}
                          </div>
                        </td>
                      </tr>
                    ) : userUsageRows.length === 0 ? (
                      <tr>
                        <td colSpan={3} className="px-4 py-10 text-center text-xs text-slate-500">
                          {historySearchQuery.trim()
                            ? 'No users match your search.'
                            : 'No team members added yet.'}
                        </td>
                      </tr>
                    ) : (
                      userUsageRows.map((row) => (
                        <tr key={row.email} className="hover:bg-slate-50/70 transition">
                          <td className="px-4 py-3 min-w-0">
                            <p className="text-sm font-semibold text-slate-900 truncate">{row.displayName}</p>
                            <p className="text-xs text-slate-500 truncate">{row.email}</p>
                          </td>
                          <td className="px-4 py-2.5 text-right whitespace-nowrap">
                            {renderHistoryCountButton({
                              cellKey: `user:${row.email}:created`,
                              label: row.displayName,
                              metric: 'Created',
                              total: row.created,
                              breakup: row.createdBreakup,
                            })}
                          </td>
                          <td className="px-4 py-2.5 text-right whitespace-nowrap">
                            {renderHistoryCountButton({
                              cellKey: `user:${row.email}:partnered`,
                              label: row.displayName,
                              metric: 'Partnered',
                              total: row.partnered,
                              breakup: row.partneredBreakup,
                            })}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                  {!isLoadingAdminTasklets && userUsageRows.length > 0 && (
                    <tfoot>
                      <tr className="bg-slate-50/90 border-t-2 border-slate-200/90">
                        <td className="px-4 py-3 text-sm font-bold text-slate-900">
                          Total
                        </td>
                        <td className="px-4 py-2.5 text-right whitespace-nowrap">
                          {renderHistoryCountButton({
                            cellKey: 'total:created',
                            label: 'Total',
                            metric: 'Created',
                            total: historyTotals.created,
                            breakup: historyTotals.createdBreakup,
                            isTotalRow: true,
                          })}
                        </td>
                        <td className="px-4 py-2.5 text-right whitespace-nowrap">
                          {renderHistoryCountButton({
                            cellKey: 'total:partnered',
                            label: 'Total',
                            metric: 'Partnered',
                            total: historyTotals.partnered,
                            breakup: historyTotals.partneredBreakup,
                            isTotalRow: true,
                          })}
                        </td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            </div>

            {activeBreakup && typeof window !== 'undefined' && (() => {
              const POPOVER_W = 216;
              const POPOVER_H = 164;
              const openAbove = activeBreakup.rect.bottom + POPOVER_H + 12 > window.innerHeight;
              const top = openAbove
                ? Math.max(8, activeBreakup.rect.top - POPOVER_H - 6)
                : activeBreakup.rect.bottom + 6;
              const left = Math.min(
                Math.max(8, activeBreakup.rect.right - POPOVER_W),
                window.innerWidth - POPOVER_W - 8
              );
              const isPinnedOnly = Boolean(pinnedBreakup && pinnedBreakup.key === activeBreakup.key);

              return (
                <div
                  ref={breakupPopoverRef}
                  role="tooltip"
                  style={{ top: `${top}px`, left: `${left}px`, width: `${POPOVER_W}px` }}
                  className={`fixed z-50 rounded-xl border border-slate-200 bg-white shadow-xl p-3 space-y-2 ${
                    isPinnedOnly ? 'pointer-events-auto' : 'pointer-events-none'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-slate-100">
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-slate-900 truncate">{activeBreakup.label}</p>
                      <p className="text-[11px] font-medium text-slate-500">{activeBreakup.metric}</p>
                    </div>
                    <span className="tabular-nums text-xs font-bold text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded-md shrink-0">
                      {activeBreakup.total}
                    </span>
                  </div>

                  <div className="space-y-1 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="inline-flex items-center gap-1.5 font-medium text-slate-600">
                        <span className="w-2 h-2 rounded-full bg-emerald-500" />
                        Active
                      </span>
                      <span className="tabular-nums font-semibold text-slate-900">
                        {activeBreakup.breakup.Active}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="inline-flex items-center gap-1.5 font-medium text-slate-600">
                        <span className="w-2 h-2 rounded-full bg-rose-500" />
                        Overdue
                      </span>
                      <span className="tabular-nums font-semibold text-slate-900">
                        {activeBreakup.breakup.Overdue}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="inline-flex items-center gap-1.5 font-medium text-slate-600">
                        <span className="w-2 h-2 rounded-full bg-amber-500" />
                        Abandoned
                      </span>
                      <span className="tabular-nums font-semibold text-slate-900">
                        {activeBreakup.breakup.Abandoned}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="inline-flex items-center gap-1.5 font-medium text-slate-600">
                        <span className="w-2 h-2 rounded-full bg-slate-400" />
                        Closed
                      </span>
                      <span className="tabular-nums font-semibold text-slate-900">
                        {activeBreakup.breakup.Closed}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })()}
          </div>
        ) : activeTab === 'delete-tasklets' ? (
          <div className="space-y-6">
            {/* Search & Delete Accidental Tasklets Section */}
            <section className="space-y-3">
              <div>
                <h1 className="text-base sm:text-lg font-bold text-slate-900 leading-tight">
                  Delete Tasklets
                </h1>
                <p className="text-xs text-slate-500 mt-0.5">
                  Search by tasklet #number or content keywords to remove tasklets entered accidentally.
                </p>
              </div>

              <div className="relative w-full">
                <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400">
                  <Search className="w-4 h-4" />
                </span>
                <input
                  type="text"
                  value={taskletSearchQuery}
                  onChange={(e) => setTaskletSearchQuery(e.target.value)}
                  placeholder="Search by tasklet #number or content..."
                  aria-label="Search tasklets by number or content"
                  className="w-full pl-10 pr-9 py-2.5 rounded-xl border border-slate-200 focus:border-rose-500 focus:ring-2 focus:ring-rose-500/20 text-sm text-slate-900 placeholder-slate-400 bg-white outline-none transition"
                />
                {taskletSearchQuery && (
                  <button
                    type="button"
                    onClick={() => setTaskletSearchQuery('')}
                    aria-label="Clear tasklet search"
                    className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>

              {/* Search Results */}
              <div className="border border-slate-200/80 rounded-2xl overflow-hidden bg-white">
                {isLoadingAdminTasklets ? (
                  <div className="p-4 space-y-2.5">
                    {[1, 2].map((skeleton) => (
                      <div key={skeleton} className="p-3 rounded-xl bg-slate-50 animate-pulse space-y-2">
                        <div className="h-4 w-2/3 bg-slate-200 rounded" />
                        <div className="h-3 w-1/3 bg-slate-200 rounded" />
                      </div>
                    ))}
                  </div>
                ) : !taskletSearchQuery.trim() ? (
                  <div className="px-4 py-7 text-center text-xs text-slate-500">
                    Enter a tasklet number (e.g., <span className="font-semibold text-slate-700">#12</span>)
                    or words from its title or description to locate it for deletion.
                  </div>
                ) : matchingAdminTasklets.length === 0 ? (
                  <div className="px-4 py-7 text-center text-xs text-slate-500">
                    No active or archived tasklets match “{taskletSearchQuery.trim()}”.
                  </div>
                ) : (
                  <ul className="divide-y divide-slate-100">
                    {matchingAdminTasklets.map((t) => {
                      const effStatus = getEffectiveStatus(t);
                      return (
                        <li
                          key={t.id}
                          className="px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 transition"
                        >
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex items-baseline gap-2 min-w-0">
                              <span className="tabular-nums text-xs font-bold text-slate-700 shrink-0">
                                #{t.seq}
                              </span>
                              <p className="text-sm font-semibold text-slate-900 truncate">{t.title}</p>
                            </div>
                            {t.description && (
                              <p className="text-xs text-slate-600 line-clamp-2 leading-relaxed">
                                {t.description}
                              </p>
                            )}
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
                              <span>{t.createdBy}</span>
                              <span aria-hidden="true">·</span>
                              <span
                                className={
                                  effStatus === 'Overdue' ? 'text-rose-600 font-semibold' : 'font-medium'
                                }
                              >
                                {effStatus}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span className="tabular-nums">Due {formatDeadline(t.deadlineISO)}</span>
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => onDeleteTasklet(t)}
                            className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 active:bg-rose-800 text-white text-xs font-semibold transition inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer self-end sm:self-center"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Delete</span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </section>

            {/* Deleted Tasklets History Below (Auto-paginated after 25) */}
            <section className="space-y-3 pt-2 border-t border-slate-200/80">
              <div className="flex items-baseline justify-between gap-2">
                <h2 className="text-sm sm:text-base font-bold text-slate-900">Deleted Tasklets</h2>
                <span className="tabular-nums text-xs font-semibold text-slate-500">
                  {totalDeleted} {totalDeleted === 1 ? 'record' : 'records'}
                </span>
              </div>

              <div className="border border-slate-200/80 rounded-2xl overflow-hidden bg-white">
                {totalDeleted === 0 ? (
                  <div className="px-4 py-8 text-center text-xs text-slate-500">
                    No tasklets have been deleted from this tab yet.
                  </div>
                ) : (
                  <>
                    <ul className="divide-y divide-slate-100">
                      {pagedDeletedTasklets.map((item) => (
                        <li key={item.id} className="px-4 py-3 space-y-1">
                          <div className="flex items-baseline gap-2 min-w-0">
                            <span className="tabular-nums text-xs font-bold text-rose-700 shrink-0">
                              #{item.seq}
                            </span>
                            <p className="text-sm font-semibold text-slate-900 truncate">{item.title}</p>
                          </div>
                          {item.description && (
                            <p className="text-xs text-slate-600 line-clamp-2 leading-relaxed">
                              {item.description}
                            </p>
                          )}
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
                            <span>By {item.createdBy}</span>
                            <span aria-hidden="true">·</span>
                            <span>Was {item.status}</span>
                            <span aria-hidden="true">·</span>
                            <span className="tabular-nums">
                              Deleted {formatDeadline(item.deletedAtISO)}
                            </span>
                          </div>
                        </li>
                      ))}
                    </ul>

                    {totalDeleted > ITEMS_PER_PAGE && (
                      <div className="px-4 py-3 bg-slate-50/70 border-t border-slate-100 flex items-center justify-between text-xs text-slate-600">
                        <span className="font-medium tabular-nums">
                          Showing {deletedStartIndex + 1}–{Math.min(deletedStartIndex + ITEMS_PER_PAGE, totalDeleted)} of{' '}
                          {totalDeleted}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={safeDeletedPage <= 1}
                            onClick={() => setDeletedPage((p) => Math.max(1, p - 1))}
                            className="px-3.5 py-2 sm:py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 disabled:pointer-events-none font-medium transition cursor-pointer whitespace-nowrap shrink-0"
                          >
                            Prev
                          </button>
                          <span className="px-2 tabular-nums font-semibold text-slate-700">
                            {safeDeletedPage} / {totalDeletedPages}
                          </span>
                          <button
                            type="button"
                            disabled={safeDeletedPage >= totalDeletedPages}
                            onClick={() => setDeletedPage((p) => Math.min(totalDeletedPages, p + 1))}
                            className="px-3.5 py-2 sm:py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 disabled:pointer-events-none font-medium transition cursor-pointer whitespace-nowrap shrink-0"
                          >
                            Next
                          </button>
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
            </section>
          </div>
        ) : activeTab === 'logo' ? (
          <div className="space-y-5">
            <div>
              <h2 className="text-base sm:text-lg font-bold text-slate-900 leading-tight">App Logo</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Upload a logo to display on the app Login Screen, App Header, and browser Favicon across both portals.
              </p>
            </div>

            {/* File Upload Area */}
            <div className="space-y-3">
              <input
                ref={logoInputRef}
                id="admin-logo-file-input"
                type="file"
                accept="image/png,image/jpeg,image/webp,image/svg+xml,image/gif"
                onChange={handleLogoFileChange}
                disabled={isUploadingLogo || isRemovingLogo}
                className="sr-only"
              />

              <label
                htmlFor="admin-logo-file-input"
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDraggingLogo(true);
                }}
                onDragLeave={() => setIsDraggingLogo(false)}
                onDrop={handleLogoDrop}
                className={`block border-2 border-dashed rounded-2xl p-6 text-center transition cursor-pointer ${
                  isDraggingLogo
                    ? 'border-emerald-500 bg-emerald-50/70'
                    : 'border-slate-200 hover:border-emerald-400 bg-slate-50/70 hover:bg-slate-50'
                } ${isUploadingLogo || isRemovingLogo ? 'opacity-60 pointer-events-none' : ''}`}
              >
                <div className="flex flex-col items-center gap-2.5">
                  <div className="w-11 h-11 rounded-2xl bg-white border border-slate-200 shadow-xs flex items-center justify-center text-slate-600">
                    <Upload className="w-5 h-5" />
                  </div>
                  <div className="space-y-0.5">
                    <p className="text-sm font-semibold text-slate-900">
                      {isUploadingLogo
                        ? 'Processing & uploading logo...'
                        : logoUrl
                        ? 'Click to replace logo or drag & drop'
                        : 'Click to upload logo or drag & drop'}
                    </p>
                    <p className="text-xs text-slate-500">
                      PNG, JPG, WebP, GIF, or SVG (max 5 MB · auto-resized for crisp display)
                    </p>
                  </div>
                </div>
              </label>

              {logoUploadError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 text-rose-500" />
                  <span>{logoUploadError}</span>
                </div>
              )}

              {logoUrl && (
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <button
                    type="button"
                    disabled={isUploadingLogo || isRemovingLogo}
                    onClick={() => logoInputRef.current?.click()}
                    className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Replace Logo</span>
                  </button>
                  <button
                    type="button"
                    disabled={isUploadingLogo || isRemovingLogo}
                    onClick={() => void handleRemoveLogoClick()}
                    className="px-3.5 py-2 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-semibold transition inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>{isRemovingLogo ? 'Removing...' : 'Remove Logo'}</span>
                  </button>
                </div>
              )}
            </div>

            {/* Live Appearance Previews */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-200/80">
              {/* Login Screen Preview */}
              <div className="rounded-2xl border border-slate-200/80 bg-slate-50/70 p-4 space-y-3">
                <p className="text-xs font-semibold text-slate-500">Login Screen Preview</p>
                <div className="bg-white rounded-xl border border-slate-200 p-5 flex flex-col items-center text-center gap-2.5 shadow-2xs">
                  {showPreviewCustomLogo ? (
                    <div className="w-14 h-14 rounded-2xl bg-white border border-slate-200 shadow-xs flex items-center justify-center p-1.5 overflow-hidden">
                      <img
                        src={logoUrl!}
                        alt="Login logo preview"
                        onError={() => setPreviewImgFailed(true)}
                        className="w-full h-full object-contain"
                      />
                    </div>
                  ) : (
                    <div className="w-12 h-12 rounded-2xl bg-emerald-600 text-white flex items-center justify-center shadow-sm shadow-emerald-600/20">
                      <CheckCircle2 className="w-6 h-6" strokeWidth={2.2} />
                    </div>
                  )}
                  <p className="text-sm font-bold text-slate-900">NIWAS Tasklet</p>
                </div>
              </div>

              {/* App Header Preview */}
              <div className="rounded-2xl border border-slate-200/80 bg-slate-50/70 p-4 space-y-3">
                <p className="text-xs font-semibold text-slate-500">App Header Preview</p>
                <div className="bg-white rounded-xl border border-slate-200 px-3.5 py-2.5 flex items-center justify-between gap-2 shadow-2xs">
                  <div className="flex items-center gap-2.5 min-w-0">
                    {showPreviewCustomLogo ? (
                      <img
                        src={logoUrl!}
                        alt="Header logo preview"
                        onError={() => setPreviewImgFailed(true)}
                        className="w-9 h-9 object-contain rounded-xl border border-slate-200 bg-white p-0.5 shadow-xs shrink-0"
                      />
                    ) : (
                      <div className="w-9 h-9 rounded-xl bg-emerald-600 text-white flex items-center justify-center shadow-sm shadow-emerald-600/20 shrink-0">
                        <CheckCircle2 className="w-5 h-5" strokeWidth={2.2} />
                      </div>
                    )}
                    <span className="text-sm font-bold text-slate-900 truncate">NIWAS Tasklet</span>
                  </div>
                  <span className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-[11px] font-semibold shrink-0">
                    Add Tasklet
                  </span>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                  <Megaphone className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="text-base sm:text-lg font-bold text-slate-900 leading-tight">
                    Feature Updates Email
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    New release notes are emailed automatically to all {nonAdminUsers.length} added{' '}
                    {nonAdminUsers.length === 1 ? 'user' : 'users'} on the first live session after deployment. You can
                    also send a custom announcement anytime below.
                  </p>
                </div>
              </div>

              {latestAnnouncement?.versionId === LATEST_FEATURE_RELEASE.versionId ? (
                <span className="px-3 py-1 rounded-lg bg-emerald-50 border border-emerald-200/80 text-emerald-700 text-xs font-semibold self-start sm:self-center">
                  Sent on {formatDateDDMMYY(latestAnnouncement.sentAtISO)} ({latestAnnouncement.recipientCount} users)
                </span>
              ) : (
                <span className="px-3 py-1 rounded-lg bg-amber-50 border border-amber-200/80 text-amber-800 text-xs font-semibold self-start sm:self-center">
                  Pending auto-send (fires automatically on first live session)
                </span>
              )}
            </div>

            <div className="space-y-4">
              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label htmlFor="announcement-title-input" className="text-xs font-semibold text-slate-600">
                    Email Headline <span className="text-rose-500">*</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setAnnouncementTitle(LATEST_FEATURE_RELEASE.title);
                      setAnnouncementSummary(LATEST_FEATURE_RELEASE.summary);
                      setAnnouncementError(null);
                    }}
                    className="text-xs font-semibold text-emerald-700 hover:text-emerald-800 cursor-pointer"
                  >
                    Reset to Latest Release Notes
                  </button>
                </div>
                <input
                  id="announcement-title-input"
                  type="text"
                  maxLength={160}
                  value={announcementTitle}
                  onChange={(e) => {
                    setAnnouncementTitle(e.target.value);
                    setAnnouncementError(null);
                  }}
                  placeholder="e.g., Edit Active Tasklets, Custom Favicon & Cleaner Focus"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 text-sm font-semibold text-slate-900 outline-none transition"
                />
              </div>

              <div>
                <label htmlFor="announcement-summary-input" className="block text-xs font-semibold text-slate-600 mb-1.5">
                  New Features Explanation <span className="text-rose-500">*</span>
                </label>
                <textarea
                  id="announcement-summary-input"
                  rows={7}
                  maxLength={3000}
                  value={announcementSummary}
                  onChange={(e) => {
                    setAnnouncementSummary(e.target.value);
                    setAnnouncementError(null);
                  }}
                  placeholder="Describe each new feature clearly for team members..."
                  className="w-full p-3.5 rounded-xl border border-slate-200 bg-white focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 text-sm text-slate-900 leading-relaxed outline-none transition resize-y"
                />
              </div>

              {announcementError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 text-rose-500" />
                  <span>{announcementError}</span>
                </div>
              )}

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-slate-200/80">
                <p className="text-xs text-slate-500">
                  {nonAdminUsers.length === 0
                    ? 'Add at least one user in the Users tab before sending an update email.'
                    : `Will send an individual notification email to ${nonAdminUsers.length} added ${
                        nonAdminUsers.length === 1 ? 'user' : 'users'
                      }.`}
                </p>
                <button
                  type="button"
                  disabled={nonAdminUsers.length === 0}
                  onClick={() => {
                    const cleanTitle = announcementTitle.trim();
                    const cleanSummary = announcementSummary.trim();
                    if (!cleanTitle || !cleanSummary) {
                      const msg = 'Please enter both an Email Headline and New Features Explanation.';
                      setAnnouncementError(msg);
                      onNotify?.(msg, 'error');
                      return;
                    }
                    onSendFeatureAnnouncement({
                      versionId: LATEST_FEATURE_RELEASE.versionId,
                      title: cleanTitle,
                      summary: cleanSummary,
                      recipients: nonAdminUsers,
                    });
                  }}
                  className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs sm:text-sm font-semibold shadow-sm shadow-emerald-600/20 transition inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Send className="w-4 h-4" />
                  <span>Send Update Email ({nonAdminUsers.length})</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Add User Dialog */}
      {isAddUserModalOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-user-modal-title"
        >
          <div className="bg-white rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-xl w-full max-w-md overflow-hidden sm:my-auto">
            <div className="px-5 sm:px-6 py-4 border-b border-slate-100 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                  <UserPlus className="w-4 h-4" />
                </div>
                <h2 id="add-user-modal-title" className="text-base font-bold text-slate-900">
                  Add Authorized User
                </h2>
              </div>
              <button
                type="button"
                onClick={onCloseAddUserModal}
                aria-label="Close modal"
                className="p-2 text-slate-400 hover:text-slate-600 rounded-xl hover:bg-slate-100 transition cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="p-5 sm:p-6 space-y-4" noValidate>
              <div>
                <label htmlFor="admin-user-name-input" className="block text-xs font-semibold text-slate-600 mb-1.5">
                  Name <span className="text-rose-500">*</span>
                </label>
                <input
                  ref={nameInputRef}
                  id="admin-user-name-input"
                  type="text"
                  value={name}
                  onChange={(e) => setName(capitalizeFirst(e.target.value))}
                  placeholder="e.g., Arjun Sharma"
                  maxLength={100}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 text-base sm:text-sm text-slate-900 outline-none transition"
                  required
                />
              </div>

              <div>
                <label htmlFor="admin-user-email-input" className="block text-xs font-semibold text-slate-600 mb-1.5">
                  Google / Gmail / Workspace Email <span className="text-rose-500">*</span>
                </label>
                <input
                  id="admin-user-email-input"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="e.g., arjun@spmniwas.in"
                  maxLength={160}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 text-base sm:text-sm text-slate-900 outline-none transition"
                  required
                />
              </div>

              {errorMsg && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 text-rose-500" />
                  <span>{errorMsg}</span>
                </div>
              )}

              <div className="pt-2 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={onCloseAddUserModal}
                  className="px-4 py-2.5 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 text-sm font-medium transition cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-sm font-semibold shadow-sm shadow-emerald-600/20 transition flex items-center gap-1.5 cursor-pointer"
                >
                  <UserPlus className="w-4 h-4" />
                  <span>{isSubmitting ? 'Adding...' : 'Add User'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </main>
  );
}
