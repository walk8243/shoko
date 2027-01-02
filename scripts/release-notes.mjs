import { EXPECTED_PACKAGE_NAME, parseStrictSemver } from './bump-version.mjs';

export const DEFAULT_GITHUB_REPOSITORY = 'walk8243/shoko';
export const DEFAULT_WINDOWS_WIX_LOCALE = 'ja-JP';

const REPOSITORY_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validateRepository(repository) {
  if (typeof repository !== 'string' || !REPOSITORY_PATTERN.test(repository)) {
    throw new Error(
      `Invalid GitHub repository identifier: ${JSON.stringify(repository)}. Expected "owner/repo".`,
    );
  }
  const [owner, repo] = repository.split('/');
  if (owner === '.' || owner === '..' || repo === '.' || repo === '..') {
    throw new Error(
      `Invalid GitHub repository identifier: ${JSON.stringify(repository)}. Path segments "." and ".." are not allowed.`,
    );
  }
  if (repo?.endsWith('.git')) {
    throw new Error(
      `Invalid GitHub repository identifier: ${JSON.stringify(repository)}. Repository name must not end with ".git".`,
    );
  }
  return repository;
}

/**
 * Build the 6 primary OS/CPU installer/package download entries for a release.
 * Compressed .app.tar.gz archives and Linux .AppImage bundles are intentionally
 * omitted from the release-notes table (they remain attached under Assets).
 */
export function buildReleaseDownloadEntries(version, options = {}) {
  if (!isPlainObject(options)) {
    throw new Error(
      `Invalid release download options: expected a plain object, got ${JSON.stringify(options)}.`,
    );
  }
  const parsed = parseStrictSemver(version, 'release version');
  const v = parsed.version;
  const expectedTag = `v${v}`;
  const repository = validateRepository(
    options.repository ?? DEFAULT_GITHUB_REPOSITORY,
  );

  if (options.tagName !== undefined && options.tagName !== expectedTag) {
    throw new Error(
      `Git tag "${String(options.tagName)}" does not match release version "${v}" (expected "${expectedTag}").`,
    );
  }

  const baseUrl = `https://github.com/${repository}/releases/download/${expectedTag}`;
  const specs = [
    {
      osLabel: 'Windows (10 / 11, x64)',
      fileName: `${EXPECTED_PACKAGE_NAME}_${v}_x64-setup.exe`,
      description: '標準インストーラー（NSIS・日本語、推奨）',
    },
    {
      osLabel: 'Windows (10 / 11, x64)',
      fileName: `${EXPECTED_PACKAGE_NAME}_${v}_x64_${DEFAULT_WINDOWS_WIX_LOCALE}.msi`,
      description: 'Windows Installer 形式（MSI・日本語）',
    },
    {
      osLabel: 'macOS (Apple Silicon)',
      fileName: `${EXPECTED_PACKAGE_NAME}_${v}_aarch64.dmg`,
      description: 'ディスクイメージ',
    },
    {
      osLabel: 'macOS (Intel)',
      fileName: `${EXPECTED_PACKAGE_NAME}_${v}_x64.dmg`,
      description: 'ディスクイメージ',
    },
    {
      osLabel: 'Linux (Ubuntu / Debian 系, x64)',
      fileName: `${EXPECTED_PACKAGE_NAME}_${v}_amd64.deb`,
      description: 'Debian パッケージ',
    },
    {
      osLabel: 'Linux (Fedora / RHEL / openSUSE 系, x64)',
      fileName: `${EXPECTED_PACKAGE_NAME}-${v}-1.x86_64.rpm`,
      description: 'RPM パッケージ',
    },
  ];

  return specs.map((spec) => ({
    osLabel: spec.osLabel,
    fileName: spec.fileName,
    downloadUrl: `${baseUrl}/${spec.fileName}`,
    description: spec.description,
  }));
}

/**
 * Format the OS/CPU download guide Markdown table to prepend to GitHub's
 * auto-generated release notes (generate_release_notes: true).
 */
export function formatReleaseDownloadGuide(version, options = {}) {
  const entries = buildReleaseDownloadEntries(version, options);
  const rows = entries.map(
    (entry) =>
      `| ${entry.osLabel} | [\`${entry.fileName}\`](${entry.downloadUrl}) | ${entry.description} |`,
  );

  return [
    '## ダウンロード（OS・CPU別ファイル一覧）',
    '',
    'お使いの OS・CPU に合わせて、以下のリンク（または下部の **Assets**）からダウンロードしてください。',
    '',
    '| OS / 環境 | ファイル | 形式・用途 |',
    '| :--- | :--- | :--- |',
    ...rows,
    '',
    '',
  ].join('\n');
}
