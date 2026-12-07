import releaseNotesData from '../../release-notes.json';

export interface FeatureReleaseSpec {
  versionId: string;
  title: string;
  summary: string;
}

export const LATEST_FEATURE_RELEASE: FeatureReleaseSpec = {
  versionId: releaseNotesData.versionId,
  title: releaseNotesData.title,
  summary: releaseNotesData.summary,
};
