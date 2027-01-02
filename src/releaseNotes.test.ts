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

function extractReleaseStepScript(releaseYaml: string): string {
  const lines = releaseYaml.split(/\r?\n/);
  let inReleaseStep = false;
  let stepIndent = -1;
  let scriptBlockIndent = -1;
  const rawScriptLines: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    const indent = /^(\s*)/.exec(line)?.[1]?.length ?? 0;

    if (!inReleaseStep) {
      if (
        trimmed.startsWith('- ') &&
        trimmed.includes('Draft GitHub Release')
      ) {
        inReleaseStep = true;
        stepIndent = indent;
      }
      continue;
    }

    if (scriptBlockIndent !== -1) {
      if (trimmed.length === 0) {
        rawScriptLines.push('');
        continue;
      }
      if (indent > scriptBlockIndent) {
        rawScriptLines.push(line);
        continue;
      }
      break;
    }

    if (trimmed.length > 0 && indent <= stepIndent) {
      break;
    }

    if (/^script:\s*\|[-+]?\s*$/.test(trimmed)) {
      scriptBlockIndent = indent;
    }
  }

  const nonEmptyIndents = rawScriptLines
    .filter((line) => line.trim().length > 0)
    .map((line) => /^(\s*)/.exec(line)?.[1]?.length ?? 0);
  const minIndent = Math.min(...nonEmptyIndents);
  if (!Number.isFinite(minIndent) || rawScriptLines.length === 0) {
    throw new Error(
      'Failed to extract inline script from release.yml id: release step',
    );
  }
  return rawScriptLines
    .map((line) => (line.length >= minIndent ? line.slice(minIndent) : ''))
    .join('\n');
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
        readonly homepage?: string;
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
    expect(tauriConf.bundle?.homepage).toBe(
      `https://github.com/${DEFAULT_GITHUB_REPOSITORY}`,
    );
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

    expect(expectedBundleSuffixes).toHaveLength(9);
    const primaryBundleSuffixes = expectedBundleSuffixes.filter(
      (suffix) => suffix !== '.app.tar.gz' && suffix !== '.AppImage',
    );
    expect(primaryBundleSuffixes).toHaveLength(6);

    const entries = buildReleaseDownloadEntries('1.2.0');
    for (const entry of entries) {
      expect(
        primaryBundleSuffixes.some((suffix) => entry.fileName.endsWith(suffix)),
        entry.fileName,
      ).toBe(true);
    }
    for (const suffix of primaryBundleSuffixes) {
      expect(
        entries.some((entry) => entry.fileName.endsWith(suffix)),
        suffix,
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
      '. /shoko',
      'walk8243/shoko.git',
      'walk8243/shoko?foo=1',
      'walk8243/shoko#frag',
      'walk8243/shoko)(evil)',
      'https://github.com/walk8243/shoko',
    ]) {
      expect(
        () => buildReleaseDownloadEntries('1.2.0', { repository: badRepo }),
        badRepo,
      ).toThrow(/Invalid GitHub repository identifier/);
    }

    for (const badOptions of [null, [], 'walk8243/shoko', 123]) {
      expect(() =>
        buildReleaseDownloadEntries(
          '1.2.0',
          badOptions as unknown as Parameters<
            typeof buildReleaseDownloadEntries
          >[1],
        ),
      ).toThrow(/Invalid release download options/);
    }
  });

  it('release.yml の実インラインスクリプトを actions/github-script 互換 CJS 環境で実行し、新規 Draft 作成・既存 Draft 再利用・異常系を検証する', () => {
    const inlineScript = extractReleaseStepScript(
      readUtf8('.github/workflows/release.yml'),
    );
    const harness = `
      (async () => {
        const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
        const fn = new AsyncFunction('github', 'context', 'core', 'require', process.env.INLINE_SCRIPT);

        async function runScenario(env, existingReleases) {
          process.env.TAG_NAME = env.TAG_NAME ?? '';
          process.env.APP_VERSION = env.APP_VERSION ?? '';
          const createdCalls = [];
          const outputs = {};
          const failures = [];
          const github = {
            rest: {
              repos: {
                listReleases: async () => ({ data: existingReleases }),
                createRelease: async (params) => {
                  createdCalls.push(params);
                  return { data: { id: 901, html_url: 'https://example.test/r/901' } };
                },
              },
            },
            paginate: async () => existingReleases,
          };
          const context = { repo: { owner: 'walk8243', repo: 'shoko' } };
          const core = {
            info: () => {},
            setOutput: (k, v) => { outputs[k] = v; },
            setFailed: (msg) => { failures.push(msg); },
          };
          await fn(github, context, core, require);
          return { createdCalls, outputs, failures };
        }

        // 1. 新規 Draft Release 作成時: body と generate_release_notes: true が渡される
        const created = await runScenario(
          { TAG_NAME: 'v1.2.3', APP_VERSION: '1.2.3' },
          [],
        );

        // 2. 既存 Draft Release 1 件存在時: createRelease を呼ばず body も上書きしない
        const reused = await runScenario(
          { TAG_NAME: 'v1.2.3', APP_VERSION: '1.2.3' },
          [{ id: 777, tag_name: 'v1.2.3', draft: true, html_url: 'https://example.test/r/777' }],
        );

        // 3. APP_VERSION 未指定時: core.setFailed で安全に停止し createRelease を呼ばない
        const missingVersion = await runScenario(
          { TAG_NAME: 'v1.2.3', APP_VERSION: '' },
          [],
        );

        // 4. TAG_NAME と APP_VERSION の不一致時: 例外で拒否され createRelease を呼ばない
        let mismatchError = '';
        try {
          await runScenario({ TAG_NAME: 'v1.2.4', APP_VERSION: '1.2.3' }, []);
        } catch (err) {
          mismatchError = err instanceof Error ? err.message : String(err);
        }

        process.stdout.write(JSON.stringify({ created, reused, missingVersion, mismatchError }));
      })().catch((err) => {
        console.error(err);
        process.exit(1);
      });
    `;

    const rawResult = execFileSync(process.execPath, ['-e', harness], {
      cwd: ROOT_DIR,
      encoding: 'utf8',
      env: {
        ...process.env,
        INLINE_SCRIPT: inlineScript,
      },
    });
    const result = JSON.parse(rawResult) as {
      readonly created: {
        readonly createdCalls: readonly Record<string, unknown>[];
        readonly outputs: Readonly<Record<string, string>>;
        readonly failures: readonly string[];
      };
      readonly reused: {
        readonly createdCalls: readonly Record<string, unknown>[];
        readonly outputs: Readonly<Record<string, string>>;
        readonly failures: readonly string[];
      };
      readonly missingVersion: {
        readonly createdCalls: readonly Record<string, unknown>[];
        readonly outputs: Readonly<Record<string, string>>;
        readonly failures: readonly string[];
      };
      readonly mismatchError: string;
    };

    expect(result.created.failures).toEqual([]);
    expect(result.created.outputs['release_id']).toBe('901');
    expect(result.created.createdCalls).toHaveLength(1);
    expect(result.created.createdCalls[0]).toEqual({
      owner: 'walk8243',
      repo: 'shoko',
      tag_name: 'v1.2.3',
      name: 'v1.2.3',
      body: formatReleaseDownloadGuide('1.2.3', {
        repository: 'walk8243/shoko',
        tagName: 'v1.2.3',
      }),
      draft: true,
      prerelease: false,
      generate_release_notes: true,
    });

    expect(result.reused.failures).toEqual([]);
    expect(result.reused.createdCalls).toHaveLength(0);
    expect(result.reused.outputs['release_id']).toBe('777');

    expect(result.missingVersion.createdCalls).toHaveLength(0);
    expect(result.missingVersion.failures).toEqual([
      'APP_VERSION environment variable is empty.',
    ]);

    expect(result.mismatchError).toMatch(/does not match release version/);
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
