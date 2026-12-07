import { type KeyboardEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  Ban,
  Calendar,
  Check,
  MousePointerClick,
  Pencil,
  Search,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type { AuthorizedUser, FilterTab, Tasklet, TaskletVisibility, ToastType } from '../types';
import {
  capitalizeFirst,
  countWords,
  enforceWordLimit,
  formatDateDDMMYY,
  formatDeadline,
  getEffectiveStatus,
  MAX_TITLE_WORDS,
  MAX_WORDS,
  MIN_WORDS,
} from '../utils/tasklet';

export interface TaskletDetailUpdatePayload {
  title: string;
  deadlineISO: string;
  visibility: TaskletVisibility;
  partnerEmail: string | null;
  partnerName: string | null;
}

interface TaskletDetailPaneProps {
  tasklet: Tasklet | null;
  currentUserEmail: string;
  eligiblePartners: AuthorizedUser[];
  activeFilter: FilterTab;
  nowMs: number;
  isSandbox?: boolean;
  onBackToList: () => void;
  onSaveDescription: (tasklet: Tasklet, description: string, silent?: boolean) => Promise<void>;
  onUpdateTaskletDetails: (tasklet: Tasklet, updates: TaskletDetailUpdatePayload) => Promise<void>;
  onResolveTasklet: (tasklet: Tasklet, targetStatus: 'Closed' | 'Abandoned', description: string) => void;
  onDeleteSandboxTasklet?: (tasklet: Tasklet) => void;
  onNotify?: (message: string, type?: ToastType) => void;
}

function toLocalDateInputValue(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function toLocalTimeInputValue(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${min}`;
}

export function TaskletDetailPane({
  tasklet,
  currentUserEmail,
  eligiblePartners,
  activeFilter,
  nowMs,
  isSandbox = false,
  onBackToList,
  onSaveDescription,
  onUpdateTaskletDetails,
  onResolveTasklet,
  onDeleteSandboxTasklet,
  onNotify,
}: TaskletDetailPaneProps) {
  const [draftDescription, setDraftDescription] = useState(tasklet?.description ?? '');
  const [saveState, setSaveState] = useState<'saved' | 'saving'>('saved');
  const [showMinWarning, setShowMinWarning] = useState(false);

  const [isEditMode, setIsEditMode] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editDeadlineDate, setEditDeadlineDate] = useState('');
  const [editDeadlineTime, setEditDeadlineTime] = useState('');
  const [editVisibility, setEditVisibility] = useState<TaskletVisibility>('private');
  const [editPartnerEmail, setEditPartnerEmail] = useState('');
  const [editPartnerName, setEditPartnerName] = useState('');
  const [partnerSearchQuery, setPartnerSearchQuery] = useState('');
  const [isPartnerListOpen, setIsPartnerListOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const [editError, setEditError] = useState<string | null>(null);
  const [isSavingDetails, setIsSavingDetails] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const editTitleInputRef = useRef<HTMLTextAreaElement>(null);
  const partnerSearchInputRef = useRef<HTMLInputElement>(null);
  const debounceTimerRef = useRef<number | null>(null);
  const isEditingRef = useRef(false);
  const lastTaskletIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!tasklet) {
      lastTaskletIdRef.current = null;
      setDraftDescription('');
      setShowMinWarning(false);
      setSaveState('saved');
      setIsEditMode(false);
      setEditError(null);
      return;
    }

    const switchedTasklet = lastTaskletIdRef.current !== tasklet.id;
    if (switchedTasklet) {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      lastTaskletIdRef.current = tasklet.id;
      setDraftDescription(tasklet.description ?? '');
      setShowMinWarning(false);
      setSaveState('saved');
      setIsEditMode(false);
      setEditError(null);
      isEditingRef.current = false;
    } else if (!isEditingRef.current && tasklet.description !== draftDescription) {
      setDraftDescription(tasklet.description ?? '');
    }

    if (tasklet.status !== 'Active') {
      setIsEditMode(false);
      setEditError(null);
    }
  }, [tasklet, draftDescription]);

  useEffect(() => {
    return () => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
      }
    };
  }, []);

  const validPartnersForTasklet = useMemo(() => {
    if (!tasklet) return [];
    const creatorEmail = (tasklet.createdByEmail || '').toLowerCase();
    return eligiblePartners.filter((u) => u.email.toLowerCase() !== creatorEmail);
  }, [eligiblePartners, tasklet]);

  const filteredPartners = useMemo(() => {
    const tokens = partnerSearchQuery
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);

    if (tokens.length === 0) return validPartnersForTasklet;

    return validPartnersForTasklet.filter((u) => {
      const searchable = `${u.name} ${u.email}`.toLowerCase();
      return tokens.every((token) => searchable.includes(token));
    });
  }, [validPartnersForTasklet, partnerSearchQuery]);

  useEffect(() => {
    setHighlightedIndex(0);
  }, [partnerSearchQuery]);

  useLayoutEffect(() => {
    if (!isEditMode) return;
    const syncEditTitleHeight = () => {
      const el = editTitleInputRef.current;
      if (!el) return;
      el.style.height = 'auto';
      const computed = window.getComputedStyle(el);
      const borderY =
        (parseFloat(computed.borderTopWidth) || 0) +
        (parseFloat(computed.borderBottomWidth) || 0);
      el.style.height = `${el.scrollHeight + borderY}px`;
    };
    syncEditTitleHeight();
    window.addEventListener('resize', syncEditTitleHeight);
    return () => window.removeEventListener('resize', syncEditTitleHeight);
  }, [isEditMode, editTitle, tasklet?.id]);

  if (!tasklet) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center text-center p-8 my-auto">
        <div className="w-14 h-14 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center mb-4">
          <MousePointerClick className="w-7 h-7" strokeWidth={1.8} />
        </div>
        <h3 className="text-base font-bold text-slate-900">Select a Tasklet</h3>
        <p className="text-xs text-slate-500 mt-1.5 max-w-sm leading-relaxed">
          Choose any tasklet from the list to inspect its deadline, record notes, or mark it as Closed or Abandoned.
        </p>
      </div>
    );
  }

  const eff = getEffectiveStatus(tasklet, nowMs);
  const isEditable = eff === 'Active' || eff === 'Overdue';
  const wordCount = countWords(draftDescription);
  const hasMinWords = wordCount >= MIN_WORDS;
  const isPartnerView =
    Boolean(tasklet.createdByEmail) && tasklet.createdByEmail.toLowerCase() !== currentUserEmail.toLowerCase();
  const visibilityContext = isPartnerView
    ? 'You are Partner'
    : tasklet.visibility === 'partner' && tasklet.partnerName
    ? `Partner: ${tasklet.partnerName}`
    : 'Viewable only to me';

  const commitNow = (text: string, silent = false) => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    if (text !== tasklet.description) {
      void onSaveDescription(tasklet, text, silent);
    }
    setSaveState('saved');
  };

  const handleDescriptionChange = (rawVal: string) => {
    const capped = enforceWordLimit(rawVal, MAX_WORDS);
    setDraftDescription(capped);

    if (countWords(capped) >= MIN_WORDS && showMinWarning) {
      setShowMinWarning(false);
    }

    setSaveState('saving');
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
    }
    debounceTimerRef.current = window.setTimeout(() => {
      void onSaveDescription(tasklet, capped, false);
      setSaveState('saved');
      debounceTimerRef.current = null;
    }, 450);
  };

  const handleAttemptResolve = (targetStatus: 'Closed' | 'Abandoned') => {
    const capped = enforceWordLimit(draftDescription, MAX_WORDS);
    commitNow(capped, true);

    if (countWords(capped) < MIN_WORDS) {
      setShowMinWarning(true);
      onNotify?.(`Enter at least ${MIN_WORDS} words in Description to enable Abandoned / Close.`, 'error');
      textareaRef.current?.focus();
      return;
    }

    onResolveTasklet(tasklet, targetStatus, capped);
  };

  const handleOpenEditMode = () => {
    if (!isEditable) return;
    setEditTitle(tasklet.title);
    setEditDeadlineDate(toLocalDateInputValue(tasklet.deadlineISO));
    setEditDeadlineTime(toLocalTimeInputValue(tasklet.deadlineISO));
    const initVis: TaskletVisibility = tasklet.visibility === 'partner' && tasklet.partnerEmail ? 'partner' : 'private';
    setEditVisibility(initVis);
    setEditPartnerEmail(initVis === 'partner' ? tasklet.partnerEmail || '' : '');
    setEditPartnerName(initVis === 'partner' ? tasklet.partnerName || '' : '');
    setPartnerSearchQuery('');
    setIsPartnerListOpen(false);
    setHighlightedIndex(0);
    setEditError(null);
    setIsEditMode(true);
    window.setTimeout(() => editTitleInputRef.current?.focus(), 30);
  };

  const handleCancelEditMode = () => {
    setIsEditMode(false);
    setEditError(null);
    setIsPartnerListOpen(false);
    setPartnerSearchQuery('');
  };

  const handleSelectEditPartner = (partner: AuthorizedUser) => {
    setEditPartnerEmail(partner.email);
    setEditPartnerName(partner.name);
    setPartnerSearchQuery('');
    setIsPartnerListOpen(false);
    setEditError(null);
  };

  const handleClearEditPartner = () => {
    setEditPartnerEmail('');
    setEditPartnerName('');
    setPartnerSearchQuery('');
    setIsPartnerListOpen(true);
    setHighlightedIndex(0);
    setEditError(null);
    window.setTimeout(() => partnerSearchInputRef.current?.focus(), 20);
  };

  const handleEditVisibilityChange = (nextVisibility: TaskletVisibility) => {
    setEditError(null);
    setEditVisibility(nextVisibility);
    if (nextVisibility === 'private') {
      setEditPartnerEmail('');
      setEditPartnerName('');
      setPartnerSearchQuery('');
      setIsPartnerListOpen(false);
    } else {
      setIsPartnerListOpen(!editPartnerEmail);
      if (!editPartnerEmail) {
        window.setTimeout(() => partnerSearchInputRef.current?.focus(), 20);
      }
    }
  };

  const handlePartnerSearchKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!isPartnerListOpen) setIsPartnerListOpen(true);
      setHighlightedIndex((prev) =>
        filteredPartners.length === 0 ? 0 : Math.min(prev + 1, filteredPartners.length - 1)
      );
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightedIndex((prev) => Math.max(0, prev - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = filteredPartners[highlightedIndex] ?? filteredPartners[0];
      if (target) {
        handleSelectEditPartner(target);
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      if (partnerSearchQuery) {
        setPartnerSearchQuery('');
      } else {
        setIsPartnerListOpen(false);
      }
    }
  };

  const handleSaveDetails = async () => {
    if (!isEditable) return;
    setEditError(null);

    const failEdit = (msg: string) => {
      setEditError(msg);
      onNotify?.(msg, 'error');
    };

    const trimmedTitle = capitalizeFirst(editTitle.trim());
    if (!trimmedTitle) {
      failEdit('Please enter a Task Name.');
      editTitleInputRef.current?.focus();
      return;
    }

    if (countWords(trimmedTitle) > MAX_TITLE_WORDS) {
      failEdit(`Task Name cannot exceed ${MAX_TITLE_WORDS} words.`);
      editTitleInputRef.current?.focus();
      return;
    }

    if (!editDeadlineDate || !editDeadlineTime) {
      failEdit('Both Due Date and Due Time are mandatory.');
      return;
    }

    const [year, month, day] = editDeadlineDate.split('-').map(Number);
    const [hours, minutes] = editDeadlineTime.split(':').map(Number);
    const nextDeadline = new Date(year, month - 1, day, hours, minutes, 0, 0);

    if (Number.isNaN(nextDeadline.getTime())) {
      failEdit('Invalid due date or time selected.');
      return;
    }

    const originalDeadlineMs = Date.parse(tasklet.deadlineISO);
    const deadlineChanged = Number.isNaN(originalDeadlineMs) || nextDeadline.getTime() !== originalDeadlineMs;
    if (deadlineChanged && nextDeadline.getTime() <= Date.now()) {
      failEdit('Updated Due Date & Time cannot be in the past.');
      return;
    }

    const matchedPartner =
      editVisibility === 'partner' && editPartnerEmail
        ? validPartnersForTasklet.find((u) => u.email.toLowerCase() === editPartnerEmail.toLowerCase()) ??
          (tasklet.partnerEmail?.toLowerCase() === editPartnerEmail.toLowerCase()
            ? { email: tasklet.partnerEmail, name: editPartnerName || tasklet.partnerName || tasklet.partnerEmail }
            : null)
        : null;

    if (editVisibility === 'partner' && !matchedPartner) {
      failEdit('Please search and select a Partner, or choose "Private".');
      setIsPartnerListOpen(true);
      window.setTimeout(() => partnerSearchInputRef.current?.focus(), 20);
      return;
    }

    const nextDeadlineISO = nextDeadline.toISOString();
    const nextPartnerEmail = editVisibility === 'partner' && matchedPartner ? matchedPartner.email : null;
    const nextPartnerName = editVisibility === 'partner' && matchedPartner ? matchedPartner.name : null;

    const nothingChanged =
      trimmedTitle === tasklet.title &&
      nextDeadlineISO === tasklet.deadlineISO &&
      editVisibility === tasklet.visibility &&
      (nextPartnerEmail || '') === (tasklet.partnerEmail || '');

    if (nothingChanged) {
      setIsEditMode(false);
      return;
    }

    setIsSavingDetails(true);
    try {
      await onUpdateTaskletDetails(tasklet, {
        title: trimmedTitle,
        deadlineISO: nextDeadlineISO,
        visibility: editVisibility,
        partnerEmail: nextPartnerEmail,
        partnerName: nextPartnerName,
      });
      setIsEditMode(false);
    } finally {
      setIsSavingDetails(false);
    }
  };

  if (isEditable) {
    const editTitleWordCount = countWords(editTitle);
    const selectedEditPartner =
      editVisibility === 'partner' && editPartnerEmail
        ? validPartnersForTasklet.find((u) => u.email.toLowerCase() === editPartnerEmail.toLowerCase()) ?? {
            email: editPartnerEmail,
            name: editPartnerName || editPartnerEmail,
          }
        : null;

    return (
      <div className="flex-1 flex flex-col space-y-4 sm:space-y-5">
        {/* Mobile Back Navigation */}
        <div className="lg:hidden pb-2 border-b border-slate-100 flex items-center justify-between">
          <button
            type="button"
            onClick={onBackToList}
            className="inline-flex items-center gap-1.5 px-3 py-2 -ml-1 rounded-xl text-xs font-semibold text-slate-700 hover:bg-slate-100 active:bg-slate-200/70 transition cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4 text-slate-500" />
            <span>Back to List</span>
          </button>
          <span className="text-xs font-medium text-slate-400">{activeFilter}</span>
        </div>

        <div className="space-y-4 sm:space-y-5">
          {/* Meta Header */}
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3.5 sm:pb-4 border-b border-slate-100">
            <div className="flex items-center gap-2">
              <span className="px-2.5 py-1 rounded-xl bg-slate-100 text-slate-500 text-xs tabular-nums font-semibold">
                #{tasklet.seq}
              </span>
              <span className="px-2.5 py-1 rounded-xl bg-slate-100 text-slate-500 text-xs font-semibold">
                {eff}
              </span>
            </div>

            <div className="text-xs tabular-nums font-medium text-slate-500 flex items-center gap-1.5">
              <Calendar className="w-4 h-4 shrink-0 text-slate-400" />
              <span>Due: {formatDeadline(tasklet.deadlineISO)}</span>
            </div>
          </div>

          {/* Title (with Pencil Edit Trigger) OR Inline Edit Mode */}
          {!isEditMode ? (
            <div className="pb-1 sm:pb-2 flex items-start justify-between gap-3">
              <h2 className="text-lg sm:text-xl font-bold text-slate-900 leading-snug min-w-0 flex-1">
                {tasklet.title}
              </h2>
              <button
                type="button"
                onClick={handleOpenEditMode}
                title="Edit tasklet name, partner, or due date"
                aria-label="Edit tasklet details"
                className="p-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 hover:border-slate-300 text-slate-500 hover:text-slate-700 transition shrink-0 cursor-pointer"
              >
                <Pencil className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-600">Edit Tasklet Details</span>
                <button
                  type="button"
                  onClick={handleCancelEditMode}
                  aria-label="Close edit mode"
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-white transition cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Edit Task Name */}
              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label htmlFor="edit-task-name-input" className="text-xs font-semibold text-slate-500">
                    Task Name
                  </label>
                  <span
                    className={`text-xs tabular-nums font-medium ${
                      editTitleWordCount >= MAX_TITLE_WORDS ? 'text-amber-600' : 'text-slate-500'
                    }`}
                  >
                    {editTitleWordCount} / {MAX_TITLE_WORDS} words
                  </span>
                </div>
                <textarea
                  ref={editTitleInputRef}
                  id="edit-task-name-input"
                  rows={2}
                  value={editTitle}
                  maxLength={300}
                  onChange={(e) => {
                    const capped = enforceWordLimit(e.target.value, MAX_TITLE_WORDS).slice(0, 300);
                    setEditTitle(capitalizeFirst(capped));
                  }}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 text-base sm:text-sm font-semibold text-slate-900 outline-none transition resize-none overflow-hidden leading-snug"
                />
              </div>

              {/* Edit Due Date & Time */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="edit-deadline-date-input" className="block text-xs font-semibold text-slate-500 mb-1.5">
                    Due Date
                  </label>
                  <input
                    id="edit-deadline-date-input"
                    type="date"
                    value={editDeadlineDate}
                    onChange={(e) => setEditDeadlineDate(e.target.value)}
                    className="w-full px-3.5 py-2 rounded-xl border border-slate-200 bg-white focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 text-sm text-slate-800 outline-none transition"
                  />
                </div>
                <div>
                  <label htmlFor="edit-deadline-time-input" className="block text-xs font-semibold text-slate-500 mb-1.5">
                    Due Time
                  </label>
                  <input
                    id="edit-deadline-time-input"
                    type="time"
                    value={editDeadlineTime}
                    onChange={(e) => setEditDeadlineTime(e.target.value)}
                    className="w-full px-3.5 py-2 rounded-xl border border-slate-200 bg-white focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 text-sm text-slate-800 outline-none transition"
                  />
                </div>
              </div>

              {/* Edit Partner / Visibility */}
              <div className="space-y-2.5 pt-1 border-t border-slate-200/70">
                <span className="text-xs font-semibold text-slate-500 flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 text-slate-400" />
                  <span>Partner</span>
                </span>

                <div className="grid grid-cols-2 gap-2">
                  <label
                    className={`px-3 py-2 rounded-xl border text-xs font-semibold flex items-center gap-2 cursor-pointer transition ${
                      editVisibility === 'private'
                        ? 'border-emerald-500 bg-white text-emerald-800'
                        : 'border-slate-200 bg-white/70 text-slate-600 hover:bg-white'
                    }`}
                  >
                    <input
                      type="radio"
                      name="edit-tasklet-visibility"
                      value="private"
                      checked={editVisibility === 'private'}
                      onChange={() => handleEditVisibilityChange('private')}
                      className="accent-emerald-600 shrink-0"
                    />
                    <span>Private</span>
                  </label>

                  <label
                    className={`px-3 py-2 rounded-xl border text-xs font-semibold flex items-center gap-2 transition ${
                      validPartnersForTasklet.length === 0
                        ? 'border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed'
                        : editVisibility === 'partner'
                        ? 'border-emerald-500 bg-white text-emerald-800 cursor-pointer'
                        : 'border-slate-200 bg-white/70 text-slate-600 hover:bg-white cursor-pointer'
                    }`}
                  >
                    <input
                      type="radio"
                      name="edit-tasklet-visibility"
                      value="partner"
                      disabled={validPartnersForTasklet.length === 0}
                      checked={editVisibility === 'partner'}
                      onChange={() => handleEditVisibilityChange('partner')}
                      className="accent-emerald-600 shrink-0"
                    />
                    <span>Partner</span>
                  </label>
                </div>

                {editVisibility === 'partner' && (
                  <div className="space-y-1.5">
                    {selectedEditPartner ? (
                      <div className="px-3.5 py-2 rounded-xl border border-emerald-500 bg-white flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-xs sm:text-sm font-semibold text-slate-900 truncate">
                            {selectedEditPartner.name}
                          </p>
                          <p className="text-xs text-slate-500 truncate">{selectedEditPartner.email}</p>
                        </div>
                        <button
                          type="button"
                          onClick={handleClearEditPartner}
                          aria-label="Change partner"
                          title="Change partner"
                          className="p-1.5 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100 transition shrink-0 cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    ) : (
                      <>
                        <div className="relative">
                          <span className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                            <Search className="w-4 h-4" />
                          </span>
                          <input
                            ref={partnerSearchInputRef}
                            type="text"
                            value={partnerSearchQuery}
                            onFocus={() => setIsPartnerListOpen(true)}
                            onChange={(e) => {
                              setPartnerSearchQuery(e.target.value);
                              setIsPartnerListOpen(true);
                              setEditError(null);
                            }}
                            onKeyDown={handlePartnerSearchKeyDown}
                            placeholder="Search partner by name or email..."
                            aria-label="Search partner by name or email"
                            className="w-full pl-9 pr-9 py-2 rounded-xl border border-slate-200 bg-white focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 text-sm text-slate-900 placeholder-slate-400 outline-none transition"
                          />
                          {partnerSearchQuery && (
                            <button
                              type="button"
                              onClick={() => {
                                setPartnerSearchQuery('');
                                partnerSearchInputRef.current?.focus();
                              }}
                              aria-label="Clear partner search"
                              className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-400 hover:text-slate-600 cursor-pointer"
                            >
                              <X className="w-4 h-4" />
                            </button>
                          )}
                        </div>

                        {isPartnerListOpen && (
                          <div
                            role="listbox"
                            aria-label="Matching partners"
                            className="rounded-xl border border-slate-200 bg-white shadow-sm max-h-36 overflow-y-auto divide-y divide-slate-100"
                          >
                            {filteredPartners.length === 0 ? (
                              <div className="px-3.5 py-2.5 text-xs text-slate-500 text-center">
                                No authorized users match “{partnerSearchQuery.trim()}”.
                              </div>
                            ) : (
                              filteredPartners.map((u, idx) => (
                                <button
                                  key={u.email}
                                  type="button"
                                  role="option"
                                  aria-selected={u.email.toLowerCase() === editPartnerEmail.toLowerCase()}
                                  onMouseEnter={() => setHighlightedIndex(idx)}
                                  onClick={() => handleSelectEditPartner(u)}
                                  className={`w-full px-3.5 py-2 text-left flex items-center justify-between gap-2 transition cursor-pointer ${
                                    idx === highlightedIndex ? 'bg-emerald-50/80' : 'hover:bg-slate-50'
                                  }`}
                                >
                                  <div className="min-w-0">
                                    <p className="text-xs sm:text-sm font-semibold text-slate-900 truncate">{u.name}</p>
                                    <p className="text-[11px] sm:text-xs text-slate-500 truncate">{u.email}</p>
                                  </div>
                                </button>
                              ))
                            )}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}
              </div>

              {editError && (
                <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 text-rose-500" />
                  <span>{editError}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={isSavingDetails}
                  onClick={handleCancelEditMode}
                  className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 text-xs font-semibold transition cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isSavingDetails}
                  onClick={() => void handleSaveDetails()}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-semibold shadow-xs transition flex items-center gap-1.5 cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" strokeWidth={2.4} />
                  <span>{isSavingDetails ? 'Saving...' : 'Save Changes'}</span>
                </button>
              </div>
            </div>
          )}

          {/* Description Editor */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label htmlFor="detail-description-input" className="text-xs font-semibold text-slate-500">
                Description
              </label>
              <div className="flex items-center gap-2 text-xs text-slate-500">
                <span className={saveState === 'saving' ? 'text-slate-400 font-medium' : 'text-slate-500 font-medium'}>
                  {saveState === 'saving' ? 'Saving...' : 'Saved'}
                </span>
                <span className="text-slate-300" aria-hidden="true">
                  ·
                </span>
                <span className="tabular-nums font-medium text-slate-500">
                  {wordCount} / {MAX_WORDS} words
                </span>
              </div>
            </div>

            <textarea
              ref={textareaRef}
              id="detail-description-input"
              rows={5}
              value={draftDescription}
              onFocus={() => {
                isEditingRef.current = true;
              }}
              onBlur={() => {
                isEditingRef.current = false;
                const capped = enforceWordLimit(draftDescription, MAX_WORDS);
                if (capped !== draftDescription) setDraftDescription(capped);
                commitNow(capped);
              }}
              onChange={(e) => handleDescriptionChange(e.target.value)}
              placeholder="Summarize progress, outcome, or reason before closing or abandoning (min 3 words, max 50 words)..."
              className={`w-full p-3.5 sm:p-4 rounded-2xl border ${
                showMinWarning && !hasMinWords
                  ? 'border-rose-400 ring-2 ring-rose-500/20'
                  : 'border-slate-200 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20'
              } text-base sm:text-sm text-slate-900 placeholder-slate-400 leading-relaxed outline-none transition resize-none`}
            />

            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-xs text-slate-500">
              <p>
                {isPartnerView ? (
                  <>
                    Shared by <span className="font-medium text-slate-500">{tasklet.createdBy || 'Team Member'}</span>
                  </>
                ) : (
                  <>
                    Created by <span className="font-medium text-slate-500">{tasklet.createdBy || 'Team Member'}</span>
                  </>
                )}{' '}
                · <span className="tabular-nums text-slate-500">{formatDeadline(tasklet.createdAtISO)}</span>
              </p>
              <span className="font-medium text-slate-500">{visibilityContext}</span>
            </div>
          </div>

          {/* Minimum 3-word inline warning */}
          {showMinWarning && !hasMinWords && (
            <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-amber-800 text-xs font-medium flex items-center gap-2.5">
              <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
              <span>Enter at least {MIN_WORDS} words in Description to enable Abandoned / Close.</span>
            </div>
          )}

          {/* Action Buttons */}
          <div className="pt-3 border-t border-slate-100 grid grid-cols-2 sm:flex sm:flex-wrap items-center justify-end gap-2.5 sm:gap-3">
            {isSandbox && onDeleteSandboxTasklet && (
              <button
                type="button"
                onClick={() => onDeleteSandboxTasklet(tasklet)}
                className="col-span-2 sm:col-span-1 sm:mr-auto justify-center px-3.5 py-2.5 rounded-xl border border-slate-200 hover:bg-rose-50 hover:border-rose-200 text-slate-600 hover:text-rose-700 text-xs font-semibold transition flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete Practice Tasklet</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => handleAttemptResolve('Abandoned')}
              className="w-full sm:w-auto justify-center px-4 py-3 sm:py-2.5 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-sm font-semibold transition flex items-center gap-1.5 cursor-pointer"
            >
              <Ban className="w-4 h-4" />
              <span>Abandoned</span>
            </button>
            <button
              type="button"
              onClick={() => handleAttemptResolve('Closed')}
              className="w-full sm:w-auto justify-center px-5 py-3 sm:py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold shadow-sm shadow-emerald-600/20 transition flex items-center gap-1.5 cursor-pointer"
            >
              <Check className="w-4 h-4" strokeWidth={2.4} />
              <span>Close</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Read-only view for Closed or Abandoned tasklets
  const isClosed = tasklet.status === 'Closed';
  const resolvedDate = formatDateDDMMYY(tasklet.resolvedAtISO || tasklet.deadlineISO);

  return (
    <div className="flex-1 flex flex-col justify-between space-y-5 sm:space-y-6">
      <div className="space-y-4 sm:space-y-5">
        {/* Mobile Back Navigation */}
        <div className="lg:hidden pb-2 border-b border-slate-100 flex items-center justify-between">
          <button
            type="button"
            onClick={onBackToList}
            className="inline-flex items-center gap-1.5 px-3 py-2 -ml-1 rounded-xl text-xs font-semibold text-slate-700 hover:bg-slate-100 active:bg-slate-200/70 transition cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4 text-slate-500" />
            <span>Back to List</span>
          </button>
          <span className="text-xs font-medium text-slate-400">{activeFilter}</span>
        </div>

        {/* Top Meta Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3.5 sm:pb-4 border-b border-slate-100">
          <div className="flex items-center gap-2">
            <span className="px-2.5 py-1 rounded-xl bg-slate-100 text-slate-500 text-xs tabular-nums font-semibold">
              #{tasklet.seq}
            </span>
            <span className="px-3 py-1 rounded-xl bg-slate-100 text-slate-500 text-xs font-semibold">
              {isClosed ? `Closed on ${resolvedDate}` : `Abandoned on ${resolvedDate}`}
            </span>
          </div>
          <div className="text-xs tabular-nums font-medium text-slate-500 flex items-center gap-1.5">
            <Calendar className="w-4 h-4 shrink-0 text-slate-400" />
            <span>Original Deadline: {formatDeadline(tasklet.deadlineISO)}</span>
          </div>
        </div>

        {/* Title */}
        <div className="pb-1 sm:pb-2">
          <h2 className="text-lg sm:text-xl font-bold text-slate-900 leading-snug">{tasklet.title}</h2>
        </div>

        {/* Read-Only Description */}
        <div className="space-y-2">
          <span className="block text-xs font-semibold text-slate-500">
            Final Recorded Description (Read-Only)
          </span>
          <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/80 text-sm text-slate-900 leading-relaxed whitespace-pre-line">
            {(tasklet.description || 'No description provided.').trim()}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-xs text-slate-500">
            <p>
              {isPartnerView ? (
                <>
                  Shared by <span className="font-medium text-slate-500">{tasklet.createdBy || 'Team Member'}</span>
                </>
              ) : (
                <>
                  Created by <span className="font-medium text-slate-500">{tasklet.createdBy || 'Team Member'}</span>
                </>
              )}{' '}
              · <span className="tabular-nums text-slate-500">{formatDeadline(tasklet.createdAtISO)}</span>
            </p>
            <span className="font-medium text-slate-500">{visibilityContext}</span>
          </div>
        </div>
      </div>

      <div className="pt-4 border-t border-slate-100 flex items-center justify-between gap-3 text-xs text-slate-400">
        <span>This tasklet is archived and locked from further edits.</span>
        <div className="flex items-center gap-3 shrink-0">
          {isSandbox && onDeleteSandboxTasklet && (
            <button
              type="button"
              onClick={() => onDeleteSandboxTasklet(tasklet)}
              className="px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-rose-50 hover:border-rose-200 text-slate-600 hover:text-rose-700 text-xs font-semibold transition flex items-center gap-1.5 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Delete</span>
            </button>
          )}
          <span className="tabular-nums font-medium text-slate-500">
            {countWords(tasklet.description)} words
          </span>
        </div>
      </div>
    </div>
  );
}
