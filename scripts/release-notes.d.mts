export interface ReleaseDownloadOptions {
  readonly repository?: string | undefined;
  readonly tagName?: string | undefined;
}

export interface ReleaseDownloadEntry {
  readonly osLabel: string;
  readonly fileName: string;
  readonly downloadUrl: string;
  readonly description: string;
}

export const DEFAULT_GITHUB_REPOSITORY: 'walk8243/shoko';
export const DEFAULT_WINDOWS_WIX_LOCALE: 'ja-JP';

export function buildReleaseDownloadEntries(
  version: unknown,
  options?: ReleaseDownloadOptions,
): readonly ReleaseDownloadEntry[];

export function formatReleaseDownloadGuide(
  version: unknown,
  options?: ReleaseDownloadOptions,
): string;
