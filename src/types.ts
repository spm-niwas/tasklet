export type TaskletStatus = 'Active' | 'Closed' | 'Abandoned';

export type EffectiveStatus = 'Active' | 'Overdue' | 'Closed' | 'Abandoned';

export type FilterTab = 'All' | 'Overdue' | 'Active' | 'Abandoned' | 'Closed';

export type TaskletVisibility = 'partner' | 'private';

export type TaskletListScope = 'all' | 'partner' | 'mine';

export type TaskletSortField = 'created' | 'due';

export type SortDirection = 'asc' | 'desc';

export interface Tasklet {
  id: string;
  seq: number;
  title: string;
  deadlineISO: string;
  status: TaskletStatus;
  description: string;
  resolvedAtISO: string | null;
  createdBy: string;
  createdByEmail: string;
  createdByUid: string;
  createdAtISO: string;
  visibility: TaskletVisibility;
  partnerEmail: string | null;
  partnerName: string | null;
  dayIST?: string;
  expiresAtMs?: number | null;
}

export interface DeletedTasklet {
  id: string;
  seq: number;
  title: string;
  description: string;
  status: TaskletStatus;
  deadlineISO: string;
  createdBy: string;
  createdByEmail: string;
  createdAtISO: string;
  visibility: TaskletVisibility;
  partnerEmail?: string | null;
  partnerName?: string | null;
  deletedByEmail: string;
  deletedAtISO: string;
}

export interface AuthorizedUser {
  email: string;
  name: string;
  addedBy?: string;
  createdAtISO?: string;
  dayIST?: string;
  expiresAtMs?: number | null;
}

export interface UserPreference {
  email: string;
  defaultListScope?: TaskletListScope;
  updatedAtISO?: string;
}

export interface UserProfile {
  uid: string;
  name: string;
  email: string;
  photoURL: string;
  isAdmin: boolean;
}

export type ToastType = 'success' | 'error' | 'closed' | 'abandoned';

export interface ToastItem {
  id: string;
  message: string;
  type: ToastType;
}

export interface ConfirmDialogConfig {
  title: string;
  message: string;
  confirmLabel: string;
  variant: 'primary' | 'danger';
  onConfirm: () => void | Promise<void>;
}

export interface LatestAnnouncement {
  versionId: string;
  title: string;
  summary: string;
  sentByEmail: string;
  sentAtISO: string;
  recipientCount: number;
}

