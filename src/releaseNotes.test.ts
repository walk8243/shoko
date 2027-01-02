import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  buildReleaseDownloadEntries,
  DEFAULT_GITHUB_REPOSITORY,
  DEFAULT_WINDOWS_WIX_LOCALE,
  formatReleaseDownloadGuide,
} from '../scripts/release-notes.mjs';

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(TEST_DIR, '..');

function readUtf8(relativePath: string): string {
  return fs.readFileSync(path.join(ROOT_DIR, relativePath), 'utf8');
}

describe('リリースノート用 OS・CPU 別ダウンロード対応表生成', () => {
  it('主要 6 ファイルの直ダウンロードリンク付き Markdown テーブルを生成し、圧縮アーカイブ・AppImage・初回起動補足を含めない', () => {
    const entries = buildReleaseDownloadEntries('1.2.0', {
      tagName: 'v1.2.0',
    });
    expect(entries).toHaveLength(6);
    expect(entries.map((entry) => entry.fileName)).toEqual([
      'shoko_1.2.0_x64-setup.exe',
      'shoko_1.2.0_x64_ja-JP.msi',
      'shoko_1.2.0_aarch64.dmg',
      'shoko_1.2.0_x64.dmg',
      'shoko_1.2.0_amd64.deb',
      'shoko-1.2.0-1.x86_64.rpm',
    ]);

    for (const entry of entries) {
      expect(entry.downloadUrl).toBe(
        `https://github.com/${DEFAULT_GITHUB_REPOSITORY}/releases/download/v1.2.0/${entry.fileName}`,
      );
    }

    const markdown = formatReleaseDownloadGuide('1.2.0', {
      tagName: 'v1.2.0',
    });
    expect(markdown.endsWith('\n\n')).toBe(true);
    expect(markdown).toContain('## ダウンロード（OS・CPU別ファイル一覧）');
    for (const entry of entries) {
      expect(markdown).toContain(
        `[\`${entry.fileName}\`](${entry.downloadUrl})`,
      );
      expect(markdown).toContain(entry.osLabel);
      expect(markdown).toContain(entry.description);
    }

    expect(markdown).not.toContain('.app.tar.gz');
    expect(markdown).not.toContain('.AppImage');
    expect(markdown).not.toContain('SmartScreen');
    expect(markdown).not.toContain('Gatekeeper');
    expect(`${markdown}## What's Changed`).toContain("|\n\n## What's Changed");
  });

  it('tauri.conf.json・package.json・Cargo.toml・release.yml の設定と整合している', () => {
    const packageJson = JSON.parse(readUtf8('package.json')) as {
      readonly name: string;
      readonly homepage?: string;
    };
    const tauriConf = JSON.parse(readUtf8('src-tauri/tauri.conf.json')) as {
      readonly productName: string;
      readonly bundle?: {
        readonly windows?: {
          readonly wix?: {
            readonly language?: string;
          };
        };
      };
    };
    const cargoToml = readUtf8('src-tauri/Cargo.toml');
    const releaseYaml = readUtf8('.github/workflows/release.yml');

    expect(tauriConf.productName).toBe(packageJson.name);
    expect(tauriConf.bundle?.windows?.wix?.language).toBe(
      DEFAULT_WINDOWS_WIX_LOCALE,
    );
    expect(cargoToml).toContain(
      `repository = "https://github.com/${DEFAULT_GITHUB_REPOSITORY}"`,
    );
    expect(packageJson.homepage?.replace(/#.*$/, '')).toBe(
      `https://github.com/${DEFAULT_GITHUB_REPOSITORY}`,
    );

    const expectedBundleSuffixes = [
      ...releaseYaml.matchAll(/expected_bundles:\s*(.+)/g),
    ]
      .flatMap((match) => (match[1] ?? '').split(','))
      .map((spec) => spec.trim().split(':')[1])
      .filter((suffix): suffix is string => Boolean(suffix));

    const entries = buildReleaseDownloadEntries('1.2.0');
    for (const entry of entries) {
      expect(
        expectedBundleSuffixes.some((suffix) =>
          entry.fileName.endsWith(suffix),
        ),
        entry.fileName,
      ).toBe(true);
    }
  });

  it('カスタム repository を反映し、不正 SemVer・WiX 上限超過・不正 repository・タグ不一致を拒否する', () => {
    const custom = formatReleaseDownloadGuide('2.0.1', {
      repository: 'example-org/shoko-fork',
      tagName: 'v2.0.1',
    });
    expect(custom).toContain(
      'https://github.com/example-org/shoko-fork/releases/download/v2.0.1/shoko_2.0.1_x64-setup.exe',
    );

    expect(() => buildReleaseDownloadEntries('v1.2.0')).toThrow(
      /Invalid strict SemVer/,
    );
    expect(() => buildReleaseDownloadEntries('1.2.0-rc.1')).toThrow(
      /Invalid strict SemVer/,
    );
    expect(() => buildReleaseDownloadEntries('256.0.0')).toThrow(/WiX MSI/);
    expect(() =>
      buildReleaseDownloadEntries('1.2.0', { tagName: 'v1.2.1' }),
    ).toThrow(/does not match release version/);
    expect(() =>
      buildReleaseDownloadEntries('1.2.0', { tagName: '1.2.0' }),
    ).toThrow(/does not match release version/);

    for (const badRepo of [
      '',
      'only-owner',
      'a/b/c',
      '../shoko',
      'walk8243/..',
      'https://github.com/walk8243/shoko',
    ]) {
      expect(
        () => buildReleaseDownloadEntries('1.2.0', { repository: badRepo }),
        badRepo,
      ).toThrow(/Invalid GitHub repository identifier/);
    }
  });

  it('actions/github-script と同等の Node CJS 実行環境から動的 import(pathToFileURL(...).href) で正常に読み込める', () => {
    const script = `
      (async () => {
        const path = require('node:path');
        const { pathToFileURL } = require('node:url');
        const { formatReleaseDownloadGuide } = await import(
          pathToFileURL(path.resolve('scripts/release-notes.mjs')).href,
        );
        const body = formatReleaseDownloadGuide('1.2.3', {
          repository: 'walk8243/shoko',
          tagName: 'v1.2.3',
        });
        process.stdout.write(body);
      })().catch((err) => {
        console.error(err);
        process.exit(1);
      });
    `;

    const output = execFileSync(process.execPath, ['-e', script], {
      cwd: ROOT_DIR,
      encoding: 'utf8',
    });
    expect(output).toContain(
      'https://github.com/walk8243/shoko/releases/download/v1.2.3/shoko_1.2.3_x64-setup.exe',
    );
    expect(output).not.toContain('.app.tar.gz');
    expect(output).not.toContain('.AppImage');
  });
});
