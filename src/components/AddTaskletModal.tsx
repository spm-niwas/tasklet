import { type FormEvent, type KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Check, Search, Users, X } from 'lucide-react';
import type { AuthorizedUser, TaskletVisibility, ToastType } from '../types';
import { capitalizeFirst, countWords, enforceWordLimit, MAX_TITLE_WORDS } from '../utils/tasklet';

interface AddTaskletModalProps {
  isOpen: boolean;
  eligiblePartners: AuthorizedUser[];
  onClose: () => void;
  onNotify?: (message: string, type?: ToastType) => void;
  onCreateTasklet: (payload: {
    title: string;
    deadlineISO: string;
    visibility: TaskletVisibility;
    partnerEmail: string | null;
    partnerName: string | null;
  }) => Promise<void>;
}

function getTodayDateString(): string {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function AddTaskletModal({
  isOpen,
  eligiblePartners,
  onClose,
  onNotify,
  onCreateTasklet,
}: AddTaskletModalProps) {
  const [title, setTitle] = useState('');
  const [deadlineDate, setDeadlineDate] = useState(getTodayDateString);
  const [deadlineTime, setDeadlineTime] = useState('');
  const [selectedPartnerEmail, setSelectedPartnerEmail] = useState<string>('');
  const [partnerSearchQuery, setPartnerSearchQuery] = useState('');
  const [isPartnerListOpen, setIsPartnerListOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const [visibility, setVisibility] = useState<TaskletVisibility>('private');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const titleInputRef = useRef<HTMLTextAreaElement>(null);
  const partnerSearchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isOpen) {
      setTitle('');
      setDeadlineDate(getTodayDateString());
      setDeadlineTime('');
      setSelectedPartnerEmail('');
      setPartnerSearchQuery('');
      setIsPartnerListOpen(false);
      setHighlightedIndex(0);
      setVisibility('private');
      setErrorMsg(null);

      window.setTimeout(() => titleInputRef.current?.focus(), 40);
    }
  }, [isOpen]);

  const filteredPartners = useMemo(() => {
    const tokens = partnerSearchQuery
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);

    if (tokens.length === 0) return eligiblePartners;

    return eligiblePartners.filter((u) => {
      const searchable = `${u.name} ${u.email}`.toLowerCase();
      return tokens.every((token) => searchable.includes(token));
    });
  }, [eligiblePartners, partnerSearchQuery]);

  useEffect(() => {
    setHighlightedIndex(0);
  }, [partnerSearchQuery]);

  if (!isOpen) return null;

  const minDate = getTodayDateString();
  const selectedPartner = eligiblePartners.find((u) => u.email === selectedPartnerEmail) ?? null;

  const handleSelectPartner = (partner: AuthorizedUser) => {
    setSelectedPartnerEmail(partner.email);
    setPartnerSearchQuery('');
    setIsPartnerListOpen(false);
    setErrorMsg(null);
  };

  const handleClearSelectedPartner = () => {
    setSelectedPartnerEmail('');
    setPartnerSearchQuery('');
    setIsPartnerListOpen(true);
    setHighlightedIndex(0);
    setErrorMsg(null);
    window.setTimeout(() => partnerSearchInputRef.current?.focus(), 20);
  };

  const handleVisibilityChange = (nextVisibility: TaskletVisibility) => {
    setErrorMsg(null);
    setVisibility(nextVisibility);
    if (nextVisibility === 'private') {
      setSelectedPartnerEmail('');
      setPartnerSearchQuery('');
      setIsPartnerListOpen(false);
    } else {
      setIsPartnerListOpen(!selectedPartnerEmail);
      if (!selectedPartnerEmail) {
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
        handleSelectPartner(target);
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

  const submitForm = async () => {
    setErrorMsg(null);
    const rawName = title.trim();

    const failValidation = (msg: string) => {
      setErrorMsg(msg);
      onNotify?.(msg, 'error');
    };

    if (!rawName) {
      failValidation('Please enter a Task Name.');
      titleInputRef.current?.focus();
      return;
    }

    if (countWords(rawName) > MAX_TITLE_WORDS) {
      failValidation(`Task Name cannot exceed ${MAX_TITLE_WORDS} words.`);
      titleInputRef.current?.focus();
      return;
    }

    if (!deadlineDate || !deadlineTime) {
      failValidation('Both Deadline Date and Deadline Time are mandatory.');
      return;
    }

    const [year, month, day] = deadlineDate.split('-').map(Number);
    const [hours, minutes] = deadlineTime.split(':').map(Number);
    const deadlineDateObj = new Date(year, month - 1, day, hours, minutes, 0, 0);

    if (Number.isNaN(deadlineDateObj.getTime())) {
      failValidation('Invalid date or time selected.');
      return;
    }

    if (deadlineDateObj.getTime() <= Date.now()) {
      failValidation('Deadline Date & Time cannot be in the past. Please choose a future time.');
      return;
    }

    if (visibility === 'partner' && !selectedPartner) {
      failValidation('Please search and select a Partner, or choose "Private".');
      setIsPartnerListOpen(true);
      window.setTimeout(() => partnerSearchInputRef.current?.focus(), 20);
      return;
    }

    setIsSubmitting(true);
    try {
      await onCreateTasklet({
        title: capitalizeFirst(rawName),
        deadlineISO: deadlineDateObj.toISOString(),
        visibility,
        partnerEmail: visibility === 'partner' && selectedPartner ? selectedPartner.email : null,
        partnerName: visibility === 'partner' && selectedPartner ? selectedPartner.name : null,
      });
      onClose();
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleFormSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submitForm();
  };

  const handleTitleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void submitForm();
    }
  };

  const isPartnerMode = visibility === 'partner';
  const titleWordCount = countWords(title);

  return (
    <div
      className="fixed inset-0 z-40 bg-slate-900/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-tasklet-modal-title"
    >
      <div className="bg-white rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-xl w-full max-w-md overflow-hidden sm:my-auto max-h-[92dvh] overflow-y-auto pb-safe sm:pb-0">
        <div className="px-5 sm:px-6 py-4 border-b border-slate-100 flex items-center justify-between sticky top-0 bg-white z-10">
          <h2 id="add-tasklet-modal-title" className="text-base font-bold text-slate-900">
            Create New Tasklet
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-2 text-slate-400 hover:text-slate-600 rounded-xl hover:bg-slate-100 transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleFormSubmit} className="p-5 sm:p-6 space-y-4" noValidate>
          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label htmlFor="task-name-input" className="block text-xs font-semibold text-slate-600">
                Task Name <span className="text-rose-500">*</span>
              </label>
              <span
                className={`text-xs font-mono tabular-nums font-semibold ${
                  titleWordCount >= MAX_TITLE_WORDS ? 'text-amber-600' : 'text-slate-500'
                }`}
              >
                {titleWordCount} / {MAX_TITLE_WORDS} words
              </span>
            </div>
            <textarea
              ref={titleInputRef}
              id="task-name-input"
              rows={2}
              value={title}
              maxLength={300}
              onChange={(e) => {
                const capped = enforceWordLimit(e.target.value, MAX_TITLE_WORDS).slice(0, 300);
                setTitle(capitalizeFirst(capped));
              }}
              onKeyDown={handleTitleKeyDown}
              placeholder="e.g., Finalize quarterly architecture review"
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 text-base sm:text-sm text-slate-900 outline-none transition resize-none leading-snug"
              required
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label htmlFor="deadline-date-input" className="block text-xs font-semibold text-slate-600 mb-1.5">
                Deadline Date <span className="text-rose-500">*</span>
              </label>
              <input
                id="deadline-date-input"
                type="date"
                min={minDate}
                value={deadlineDate}
                onChange={(e) => setDeadlineDate(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 text-base sm:text-sm text-slate-900 outline-none transition"
                required
              />
            </div>

            <div>
              <label htmlFor="deadline-time-input" className="block text-xs font-semibold text-slate-600 mb-1.5">
                Deadline Time <span className="text-rose-500">*</span>
              </label>
              <input
                id="deadline-time-input"
                type="time"
                value={deadlineTime}
                onChange={(e) => setDeadlineTime(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 text-base sm:text-sm text-slate-900 outline-none transition"
                required
              />
            </div>
          </div>

          {/* Tasklet Visibility Section */}
          <div className="pt-2 border-t border-slate-100 space-y-3">
            <span className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
              <Users className="w-4 h-4 text-emerald-600" />
              <span>Tasklet Visibility</span>
            </span>

            {/* Visibility Radio Buttons: Private | Partner */}
            <div className="grid grid-cols-2 gap-2">
              <label
                className={`px-3.5 py-2.5 rounded-xl border text-xs sm:text-sm font-semibold flex items-center gap-2 cursor-pointer transition ${
                  visibility === 'private'
                    ? 'border-emerald-500 bg-emerald-50/70 text-emerald-900'
                    : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                }`}
              >
                <input
                  type="radio"
                  name="tasklet-visibility"
                  value="private"
                  checked={visibility === 'private'}
                  onChange={() => handleVisibilityChange('private')}
                  className="accent-emerald-600 shrink-0"
                />
                <span>Private</span>
              </label>

              <label
                className={`px-3.5 py-2.5 rounded-xl border text-xs sm:text-sm font-semibold flex items-center gap-2 transition ${
                  eligiblePartners.length === 0
                    ? 'border-slate-100 bg-slate-50 text-slate-400 cursor-not-allowed'
                    : visibility === 'partner'
                    ? 'border-emerald-500 bg-emerald-50/70 text-emerald-900 cursor-pointer'
                    : 'border-slate-200 hover:bg-slate-50 text-slate-700 cursor-pointer'
                }`}
              >
                <input
                  type="radio"
                  name="tasklet-visibility"
                  value="partner"
                  disabled={eligiblePartners.length === 0}
                  checked={visibility === 'partner'}
                  onChange={() => handleVisibilityChange('partner')}
                  className="accent-emerald-600 shrink-0"
                />
                <span>Partner</span>
              </label>
            </div>

            {/* Searchable Partner Box (Active only when Partner is selected) */}
            <div className="space-y-1.5">
              <label
                htmlFor="modal-partner-search"
                className={`block text-xs font-medium ${isPartnerMode ? 'text-slate-600' : 'text-slate-400'}`}
              >
                Select Partner
              </label>

              {isPartnerMode && selectedPartner ? (
                <div className="px-3.5 py-2 rounded-xl border border-emerald-500 bg-emerald-50/60 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-emerald-950 truncate">{selectedPartner.name}</p>
                    <p className="text-xs text-emerald-800/80 truncate">{selectedPartner.email}</p>
                  </div>
                  <button
                    type="button"
                    onClick={handleClearSelectedPartner}
                    aria-label="Change selected partner"
                    title="Change partner"
                    className="p-1.5 rounded-lg text-emerald-700 hover:text-emerald-950 hover:bg-emerald-100 transition shrink-0 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              ) : (
                <>
                  <div className="relative">
                    <span
                      className={`absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none ${
                        isPartnerMode ? 'text-slate-400' : 'text-slate-300'
                      }`}
                    >
                      <Search className="w-4 h-4" />
                    </span>
                    <input
                      ref={partnerSearchInputRef}
                      id="modal-partner-search"
                      type="text"
                      value={partnerSearchQuery}
                      disabled={!isPartnerMode}
                      onFocus={() => {
                        if (isPartnerMode) setIsPartnerListOpen(true);
                      }}
                      onChange={(e) => {
                        setPartnerSearchQuery(e.target.value);
                        setIsPartnerListOpen(true);
                        setErrorMsg(null);
                      }}
                      onKeyDown={handlePartnerSearchKeyDown}
                      placeholder={
                        !isPartnerMode
                          ? 'Select Partner above to search users...'
                          : 'Search partner by name or email...'
                      }
                      aria-label="Search partner by name or email"
                      aria-expanded={isPartnerMode && isPartnerListOpen}
                      aria-autocomplete="list"
                      className="w-full pl-9 pr-9 py-2 rounded-xl border border-slate-200 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 disabled:bg-slate-50 disabled:text-slate-400 disabled:border-slate-200/80 disabled:cursor-not-allowed text-base sm:text-sm text-slate-900 placeholder-slate-400 bg-white outline-none transition"
                    />
                    {isPartnerMode && partnerSearchQuery && (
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

                  {isPartnerMode && isPartnerListOpen && (
                    <div
                      role="listbox"
                      aria-label="Matching partners"
                      className="rounded-xl border border-slate-200 bg-white shadow-sm max-h-40 overflow-y-auto divide-y divide-slate-100"
                    >
                      {filteredPartners.length === 0 ? (
                        <div className="px-3.5 py-3 text-xs text-slate-500 text-center">
                          No authorized users match “{partnerSearchQuery.trim()}”.
                        </div>
                      ) : (
                        filteredPartners.map((u, idx) => {
                          const isHighlighted = idx === highlightedIndex;
                          const isChosen = u.email === selectedPartnerEmail;
                          return (
                            <button
                              key={u.email}
                              type="button"
                              role="option"
                              aria-selected={isChosen}
                              onMouseEnter={() => setHighlightedIndex(idx)}
                              onClick={() => handleSelectPartner(u)}
                              className={`w-full px-3.5 py-2 text-left flex items-center justify-between gap-2 transition cursor-pointer ${
                                isHighlighted ? 'bg-emerald-50/80' : 'hover:bg-slate-50'
                              }`}
                            >
                              <div className="min-w-0">
                                <p className="text-xs sm:text-sm font-semibold text-slate-900 truncate">{u.name}</p>
                                <p className="text-[11px] sm:text-xs text-slate-500 truncate">{u.email}</p>
                              </div>
                              {isChosen && <Check className="w-4 h-4 text-emerald-600 shrink-0" />}
                            </button>
                          );
                        })
                      )}
                    </div>
                  )}
                </>
              )}

              {eligiblePartners.length === 0 && (
                <p className="text-[11px] text-slate-500">
                  No other users have been added by the Admin yet.
                </p>
              )}
            </div>
          </div>

          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-500" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div className="pt-2 flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 text-sm font-medium transition cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-sm font-semibold shadow-sm shadow-emerald-600/20 transition cursor-pointer"
            >
              {isSubmitting ? 'Creating...' : 'Create Tasklet'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
