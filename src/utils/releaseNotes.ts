export interface FeatureReleaseSpec {
  versionId: string;
  title: string;
  summary: string;
}

export const LATEST_FEATURE_RELEASE: FeatureReleaseSpec = {
  versionId: '2026-12-07-edit-and-branding',
  title: 'Edit Active Tasklets, Custom Favicon & Cleaner Focus',
  summary: [
    '• Edit Tasklet Details (Pencil Icon): Click the pencil icon beside any Active or Overdue tasklet title to edit its Name, Partner (Private or Partner), or Due Date & Time. Description remains editable anytime outside Edit mode, while Closed and Abandoned tasklets stay locked.',
    '• Due Date & Created Date Sorting: Sort your tasklet list by Due Date or Created Date directly above the tasklet list.',
    '• Browser Tab Favicon & Cleaner Detail View: The organization logo now appears as the browser favicon alongside the login screen and header, and tasklet details focus cleanly on the Title and Description.',
  ].join('\n'),
};
