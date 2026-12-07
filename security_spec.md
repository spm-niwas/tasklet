# NIWAS Tasklet Security Specification

## 1. Data Invariants
1. Admin (`director@spmniwas.in`) manages `/authorized_users`, per-user data deletion, and accidental tasklet deletion; Admin cannot create, read (`get`), or update tasklets, and cannot be tagged as a Partner.
2. Only authorized non-admin users in `/authorized_users/{email}` can create, view, update, close, or abandon tasklets.
3. A tasklet is readable (`get`, `list`) and editable (`update`) ONLY by its creator (`createdByEmail == email`) or its tagged Partner (`partnerEmail == email`, or legacy `supervisorEmail == email`).
4. A Partner is chosen per tasklet (1 Partner per tasklet or private) and can only be an authorized user added by Admin (`exists(/authorized_users/{partnerEmail})`), cannot be `director@spmniwas.in`, and cannot be the creator themselves.
5. Global tasklet `#seq` numbers come from `/counters/tasklet_seq` enforcing monotonic `+1` increments.
6. Per-user `/user_preferences/{email}` is strictly readable and writable only by that user.
7. While a tasklet is `'Active'`, its creator or tagged Partner may edit `title`, `deadlineISO`, `visibility`, `partnerEmail`, and `partnerName` (enforcing partner allowlisting against `existing().createdByEmail`), as well as `description`. Once a tasklet transitions to `'Closed'` or `'Abandoned'`, all fields are terminally locked.
8. Only Admin (`director@spmniwas.in`) can read and create `/deleted_tasklets/{taskletId}` audit records when deleting accidental tasklets; non-admin users have no access.
9. The `/sandbox` practice portal uses strictly isolated `/sandbox_users`, `/sandbox_preferences`, `/sandbox_counters`, and `/sandbox_tasklets` collections with self-registration on verified Google sign-in, no Admin role, daily 12:00 AM IST automatic expiry (`dayIST`, `expiresAt`) of both practice users and practice tasklets, and zero access to production collections.
10. Non-PII public branding at `/app_settings/branding` is readable (`get` only, no `list`) for displaying the app logo on the Login Screen, Header, and Favicon, and writable/deletable strictly by Admin (`director@spmniwas.in`).
11. `/app_settings/latest_announcement` is readable and atomically writable only by verified authorized members (`isAuthorizedMember()`) strictly for recording/claiming release announcement metadata (`isValidLatestAnnouncement`).

## 2. Adversarial "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. Unauthenticated read/write to `/tasklets/tsk-1` -> Denied.
2. Unverified email (`email_verified: false`) -> Denied.
3. External Google user (not in `/authorized_users`) attempting `list` on `/authorized_users` -> Denied.
4. Non-admin user attempting to add/remove `/authorized_users` -> Denied.
5. Admin attempting `get`, `create`, or `update` on `/tasklets/tsk-1` -> Denied.
6. Non-admin user attempting to `get` or `list` another user's private tasklet -> Denied.
7. User creating or editing tasklet tagging `director@spmniwas.in` or the tasklet creator as Partner -> Denied.
8. User creating or editing tasklet tagging an unapproved external email as Partner -> Denied.
9. User attempting to read/write another user's `/user_preferences/{otherEmail}` -> Denied.
10. User attempting to decrement or jump `/counters/tasklet_seq` -> Denied.
11. Creator or Partner updating a `'Closed'` or `'Abandoned'` tasklet's `title`, `deadlineISO`, `partnerEmail`, or `description` -> Denied.
12. Non-admin user attempting to `delete` a tasklet or read/write `/deleted_tasklets`, or an external/unlisted user attempting to read/write `/app_settings/latest_announcement` -> Denied.
