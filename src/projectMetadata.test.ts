import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  parseStrictSemver,
  updateCargoLockVersion,
  verifyWorkspaceVersion,
} from '../scripts/bump-version.mjs';

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(TEST_DIR, '..');

interface PackageManifest {
  readonly name: string;
  readonly version: string;
  readonly description?: string;
  readonly author?: string;
  readonly license?: string;
  readonly homepage?: string;
  readonly scripts?: Readonly<Record<string, string>>;
  readonly engines?: {
    readonly node?: string;
    readonly npm?: string;
  };
  readonly devDependencies?: Readonly<Record<string, string>>;
}

interface PackageLockManifest {
  readonly name: string;
  readonly version: string;
  readonly packages: Readonly<
    Record<
      string,
      {
        readonly name?: string;
        readonly version?: string;
        readonly engines?: {
          readonly node?: string;
          readonly npm?: string;
        };
        readonly devDependencies?: Readonly<Record<string, string>>;
      }
    >
  >;
}

interface TauriWixConfig {
  readonly language?:
    | string
    | readonly string[]
    | Readonly<Record<string, unknown>>;
  readonly upgradeCode?: string;
}

interface TauriNsisConfig {
  readonly languages?: readonly string[];
  readonly displayLanguageSelector?: boolean;
}

interface TauriBundleWindowsConfig {
  readonly wix?: TauriWixConfig;
  readonly nsis?: TauriNsisConfig;
}

interface TauriBundleConfig {
  readonly active?: boolean;
  readonly targets?: string | readonly string[];
  readonly publisher?: string;
  readonly homepage?: string;
  readonly copyright?: string;
  readonly category?: string;
  readonly shortDescription?: string;
  readonly longDescription?: string;
  readonly license?: string;
  readonly licenseFile?: string;
  readonly icon?: readonly string[];
  readonly windows?: TauriBundleWindowsConfig;
}

interface TauriConfigManifest {
  readonly productName: string;
  readonly version: string;
  readonly identifier: string;
  readonly bundle?: TauriBundleConfig;
}

interface CiSetupNodeStep {
  readonly nodeVersionFiles: readonly string[];
  readonly hasHardcodedNodeVersion: boolean;
}

function readUtf8(relativePath: string): string {
  return fs.readFileSync(path.join(ROOT_DIR, relativePath), 'utf8');
}

function extractCargoPackageStringField(
  cargoToml: string,
  fieldName: string,
): string {
  let inPackageSection = false;
  const escapedField = fieldName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const fieldPattern = new RegExp(`^${escapedField}\\s*=\\s*"([^"]*)"\\s*$`);

  for (const rawLine of cargoToml.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.length === 0 || line.startsWith('#')) {
      continue;
    }
    if (line.startsWith('[')) {
      inPackageSection = line === '[package]';
      continue;
    }
    if (!inPackageSection) {
      continue;
    }
    const match = fieldPattern.exec(line);
    const value = match?.[1];
    if (value !== undefined) {
      return value;
    }
  }

  throw new Error(`Cargo.toml [package] section missing field "${fieldName}"`);
}

function extractCargoPackageStringArrayField(
  cargoToml: string,
  fieldName: string,
): readonly string[] {
  let inPackageSection = false;
  const escapedField = fieldName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const fieldPattern = new RegExp(`^${escapedField}\\s*=\\s*\\[(.*)\\]\\s*$`);

  for (const rawLine of cargoToml.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.length === 0 || line.startsWith('#')) {
      continue;
    }
    if (line.startsWith('[')) {
      inPackageSection = line === '[package]';
      continue;
    }
    if (!inPackageSection) {
      continue;
    }
    const match = fieldPattern.exec(line);
    const body = match?.[1];
    if (body === undefined) {
      continue;
    }
    const trimmedBody = body.trim();
    if (trimmedBody.length === 0) {
      return [];
    }
    const items: string[] = [];
    for (const part of trimmedBody.split(',')) {
      const token = part.trim();
      if (token.length === 0) {
        continue;
      }
      const itemMatch = /^"([^"]*)"$/.exec(token);
      if (itemMatch?.[1] === undefined) {
        throw new Error(
          `Cargo.toml [package].${fieldName} contains non-string entry: ${token}`,
        );
      }
      items.push(itemMatch[1]);
    }
    return items;
  }

  throw new Error(
    `Cargo.toml [package] section missing array field "${fieldName}"`,
  );
}

function extractLicenseCopyrightLine(licenseText: string): string {
  const matches = licenseText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /^Copyright\s+\(c\)\s+\S+/.test(line));
  if (matches.length !== 1) {
    throw new Error(
      `Expected exactly 1 Copyright line in LICENSE, found ${matches.length}`,
    );
  }
  const line = matches[0];
  if (line === undefined) {
    throw new Error('LICENSE Copyright line is missing');
  }
  return line;
}

const DNS_NAMESPACE_UUID = '6ba7b810-9dad-11d1-80b4-00c04fd430c8';

function deriveTauriDefaultWixUpgradeCode(productName: string): string {
  const namespaceHex = DNS_NAMESPACE_UUID.replace(/-/g, '');
  const namespaceBytes = Buffer.from(namespaceHex, 'hex');
  const nameBytes = Buffer.from(`${productName}.exe.app.x64`, 'utf8');
  const hash = createHash('sha1')
    .update(namespaceBytes)
    .update(nameBytes)
    .digest();
  const bytes = Buffer.from(hash.subarray(0, 16));
  // RFC 4122 UUIDv5 version (0x50) and variant (0x80)
  const b6 = bytes[6];
  const b8 = bytes[8];
  if (b6 === undefined || b8 === undefined) {
    throw new Error('Failed to compute UUIDv5 bytes');
  }
  bytes[6] = (b6 & 0x0f) | 0x50;
  bytes[8] = (b8 & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20, 32),
  ].join('-');
}

function parseNodeVersionFile(raw: string): number {
  if (raw.includes('\r')) {
    throw new Error('.node-version must use LF line endings');
  }
  const trimmed = raw.trim();
  if (!/^[1-9]\d*$/.test(trimmed)) {
    throw new Error(
      `.node-version must be a positive integer, got "${trimmed}"`,
    );
  }
  return Number.parseInt(trimmed, 10);
}

function extractMinimumMajorFromEngineRange(range: string): number {
  const match = /^>=([1-9]\d*)\.0\.0$/.exec(range);
  const major = match?.[1];
  if (major === undefined) {
    throw new Error(`Engine range must match ">=MAJOR.0.0", got "${range}"`);
  }
  return Number.parseInt(major, 10);
}

function extractSemverRangeMajor(range: string): number {
  const match = /^[\^~]?([1-9]\d*)\.\d+\.\d+$/.exec(range);
  const major = match?.[1];
  if (major === undefined) {
    throw new Error(
      `Dependency range must match "[^~]?MAJOR.MINOR.PATCH", got "${range}"`,
    );
  }
  return Number.parseInt(major, 10);
}

function extractCiSetupNodeSteps(ciYaml: string): readonly CiSetupNodeStep[] {
  const steps: CiSetupNodeStep[] = [];

  let currentStepIndent: number | undefined;
  let currentStepLines: string[] = [];

  const flushStep = () => {
    if (currentStepLines.length === 0) {
      return;
    }
    const usesSetupNode = currentStepLines.some((line) =>
      /^\s*(?:-\s+)?uses:\s*['"]?actions\/setup-node@[^\s'"]+['"]?\s*(?:#.*)?$/.test(
        line,
      ),
    );
    if (usesSetupNode) {
      const nodeVersionFiles: string[] = [];
      let hasHardcodedNodeVersion = false;
      for (const line of currentStepLines) {
        const versionFileMatch =
          /^\s*node-version-file:\s*['"]?([^'"\s#]+)['"]?\s*(?:#.*)?$/.exec(
            line,
          );
        if (versionFileMatch?.[1] !== undefined) {
          nodeVersionFiles.push(versionFileMatch[1]);
        }
        if (/^\s*node-version:\s*/.test(line)) {
          hasHardcodedNodeVersion = true;
        }
      }
      steps.push({ nodeVersionFiles, hasHardcodedNodeVersion });
    }
    currentStepLines = [];
  };

  for (const rawLine of ciYaml.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (trimmed.length === 0 || trimmed.startsWith('#')) {
      continue;
    }
    const indentMatch = /^(\s*)/.exec(rawLine);
    const indent = indentMatch?.[1]?.length ?? 0;
    const isListItem = /^\s*-\s+/.test(rawLine);

    if (currentStepIndent !== undefined && indent <= currentStepIndent) {
      flushStep();
      currentStepIndent = undefined;
    }

    if (isListItem && currentStepIndent === undefined) {
      currentStepIndent = indent;
      currentStepLines.push(rawLine);
      continue;
    }

    if (currentStepIndent !== undefined) {
      currentStepLines.push(rawLine);
    }
  }
  flushStep();

  return steps;
}

interface ReleaseMatrixTarget {
  readonly label: string;
  readonly runsOn: string;
  readonly rustTarget: string;
  readonly expectedBundles?: string | undefined;
  readonly artifactGlobLines: readonly string[];
}

const REQUIRED_RELEASE_TARGETS: readonly {
  readonly label: string;
  readonly runsOn: string;
  readonly rustTarget: string;
}[] = [
  {
    label: 'windows-x64',
    runsOn: 'windows-latest',
    rustTarget: 'x86_64-pc-windows-msvc',
  },
  {
    label: 'macos-arm64',
    runsOn: 'macos-latest',
    rustTarget: 'aarch64-apple-darwin',
  },
  {
    label: 'macos-x64',
    runsOn: 'macos-latest',
    rustTarget: 'x86_64-apple-darwin',
  },
  {
    label: 'linux-x64',
    runsOn: 'ubuntu-24.04',
    rustTarget: 'x86_64-unknown-linux-gnu',
  },
];

function stripYamlScalarValue(raw: string): string {
  const withoutComment = raw.split('#')[0]?.trim() ?? raw.trim();
  if (
    (withoutComment.startsWith("'") && withoutComment.endsWith("'")) ||
    (withoutComment.startsWith('"') && withoutComment.endsWith('"'))
  ) {
    return withoutComment.slice(1, -1);
  }
  return withoutComment;
}

function getYamlIndent(line: string): number {
  return /^(\s*)/.exec(line)?.[1]?.length ?? 0;
}

function extractReleaseMatrixTargets(
  releaseYaml: string,
): readonly ReleaseMatrixTarget[] {
  const lines = releaseYaml.split(/\r?\n/);
  const targets: ReleaseMatrixTarget[] = [];

  let includeIndent: number | undefined;
  let itemIndent: number | undefined;
  let artifactGlobIndent: number | undefined;
  let current: {
    label?: string;
    runsOn?: string;
    rustTarget?: string;
    expectedBundles?: string;
    artifactGlobLines: string[];
  } = { artifactGlobLines: [] };

  const flushItem = () => {
    if (
      current.label !== undefined ||
      current.runsOn !== undefined ||
      current.rustTarget !== undefined
    ) {
      if (
        current.label === undefined ||
        current.runsOn === undefined ||
        current.rustTarget === undefined
      ) {
        throw new Error(
          `Incomplete matrix entry in release.yml: ${JSON.stringify(current)}`,
        );
      }
      targets.push({
        label: current.label,
        runsOn: current.runsOn,
        rustTarget: current.rustTarget,
        expectedBundles: current.expectedBundles,
        artifactGlobLines: current.artifactGlobLines,
      });
    }
    current = { artifactGlobLines: [] };
    artifactGlobIndent = undefined;
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (trimmed.length === 0 || trimmed.startsWith('#')) {
      continue;
    }
    const indent = getYamlIndent(rawLine);

    if (includeIndent === undefined) {
      if (/^include:\s*$/.test(trimmed)) {
        includeIndent = indent;
      }
      continue;
    }

    if (indent <= includeIndent) {
      flushItem();
      includeIndent = undefined;
      itemIndent = undefined;
      continue;
    }

    if (artifactGlobIndent !== undefined && indent > artifactGlobIndent) {
      current.artifactGlobLines.push(stripYamlScalarValue(trimmed));
      continue;
    }
    artifactGlobIndent = undefined;

    if (trimmed.startsWith('- ')) {
      if (itemIndent === undefined || indent === itemIndent) {
        flushItem();
        itemIndent = indent;
        const inlineEntry = trimmed.slice(2).trim();
        const labelMatch = /^label:\s*(.+)$/.exec(inlineEntry);
        if (labelMatch?.[1] !== undefined) {
          current.label = stripYamlScalarValue(labelMatch[1]);
        }
        const runsOnMatch = /^runs_on:\s*(.+)$/.exec(inlineEntry);
        if (runsOnMatch?.[1] !== undefined) {
          current.runsOn = stripYamlScalarValue(runsOnMatch[1]);
        }
        const targetMatch = /^rust_target:\s*(.+)$/.exec(inlineEntry);
        if (targetMatch?.[1] !== undefined) {
          current.rustTarget = stripYamlScalarValue(targetMatch[1]);
        }
        const expectedBundlesMatch = /^expected_bundles:\s*(.+)$/.exec(
          inlineEntry,
        );
        if (expectedBundlesMatch?.[1] !== undefined) {
          current.expectedBundles = stripYamlScalarValue(
            expectedBundlesMatch[1],
          );
        }
      }
      continue;
    }

    if (itemIndent !== undefined && indent > itemIndent) {
      const labelMatch = /^label:\s*(.+)$/.exec(trimmed);
      if (labelMatch?.[1] !== undefined) {
        current.label = stripYamlScalarValue(labelMatch[1]);
      }
      const runsOnMatch = /^runs_on:\s*(.+)$/.exec(trimmed);
      if (runsOnMatch?.[1] !== undefined) {
        current.runsOn = stripYamlScalarValue(runsOnMatch[1]);
      }
      const targetMatch = /^rust_target:\s*(.+)$/.exec(trimmed);
      if (targetMatch?.[1] !== undefined) {
        current.rustTarget = stripYamlScalarValue(targetMatch[1]);
      }
      const expectedBundlesMatch = /^expected_bundles:\s*(.+)$/.exec(trimmed);
      if (expectedBundlesMatch?.[1] !== undefined) {
        current.expectedBundles = stripYamlScalarValue(expectedBundlesMatch[1]);
      }
      const artifactGlobMatch = /^artifact_glob:\s*(.*)$/.exec(trimmed);
      if (artifactGlobMatch?.[1] !== undefined) {
        const value = artifactGlobMatch[1].trim();
        if (
          value === '|' ||
          value === '|-' ||
          value === '>' ||
          value === '>-'
        ) {
          artifactGlobIndent = indent;
        } else if (value.length > 0) {
          current.artifactGlobLines.push(stripYamlScalarValue(value));
        }
      }
    }
  }
  flushItem();

  return targets;
}

function validateReleaseWorkflow(
  releaseYaml: string,
  expectedWindowsWixLocale = 'ja-JP',
): void {
  const lines = releaseYaml.split(/\r?\n/);

  // 1. on.push.tags に v* が含まれ、かつ on.workflow_dispatch が定義されていること
  let inOnSection = false;
  let onIndent = 0;
  let inPushSection = false;
  let pushIndent = 0;
  let inTagsSection = false;
  let tagsIndent = 0;
  let hasVTagTrigger = false;
  let hasWorkflowDispatch = false;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (trimmed.length === 0 || trimmed.startsWith('#')) {
      continue;
    }
    const indent = getYamlIndent(rawLine);

    if (!inOnSection) {
      if (indent === 0 && /^on:\s*$/.test(trimmed)) {
        inOnSection = true;
        onIndent = indent;
      }
      continue;
    }

    if (indent <= onIndent) {
      break;
    }

    if (inTagsSection && indent <= tagsIndent) {
      inTagsSection = false;
    }
    if (inPushSection && indent <= pushIndent) {
      inPushSection = false;
      inTagsSection = false;
    }

    if (/^workflow_dispatch:\s*$/.test(trimmed) && indent > onIndent) {
      hasWorkflowDispatch = true;
      continue;
    }
    if (/^push:\s*$/.test(trimmed) && indent > onIndent) {
      inPushSection = true;
      pushIndent = indent;
      continue;
    }
    if (inPushSection && /^tags:\s*/.test(trimmed)) {
      const inlineTags = trimmed.slice('tags:'.length).trim();
      if (inlineTags.length > 0) {
        if (/^\[.*['"]?v\*['"]?.*\]$/.test(inlineTags)) {
          hasVTagTrigger = true;
        }
      } else {
        inTagsSection = true;
        tagsIndent = indent;
      }
      continue;
    }
    if (inTagsSection && trimmed.startsWith('- ')) {
      if (stripYamlScalarValue(trimmed.slice(2)) === 'v*') {
        hasVTagTrigger = true;
      }
    }
  }

  if (!hasVTagTrigger) {
    throw new Error('release.yml must configure on.push.tags with "v*"');
  }
  if (!hasWorkflowDispatch) {
    throw new Error('release.yml must configure on.workflow_dispatch trigger');
  }

  // 2. トップレベル permissions が contents: read のみ（最小権限）であること
  const jobsLineIndex = lines.findIndex((line) => /^jobs:\s*$/.test(line));
  if (jobsLineIndex === -1) {
    throw new Error('release.yml must define a top-level jobs section');
  }
  const headerLines = lines.slice(0, jobsLineIndex);
  let inTopPermissions = false;
  const topPermissionEntries: string[] = [];
  for (const rawLine of headerLines) {
    const trimmed = rawLine.trim();
    if (trimmed.length === 0 || trimmed.startsWith('#')) {
      continue;
    }
    const indent = getYamlIndent(rawLine);
    if (indent === 0) {
      if (/^permissions:\s+\S+/.test(trimmed)) {
        throw new Error(
          'release.yml top-level permissions must not use shorthand like write-all/read-all',
        );
      }
      inTopPermissions = /^permissions:\s*$/.test(trimmed);
      continue;
    }
    if (inTopPermissions) {
      const entryWithoutComment = trimmed.split('#')[0]?.trim() ?? trimmed;
      topPermissionEntries.push(entryWithoutComment);
    }
  }
  if (
    topPermissionEntries.length !== 1 ||
    !/^contents:\s*['"]?read['"]?$/.test(topPermissionEntries[0] ?? '')
  ) {
    throw new Error(
      'release.yml must declare top-level permissions with only "contents: read"',
    );
  }

  // 3. 必須 4 ターゲットの完全一致（label / runs_on / rust_target）
  const targets = extractReleaseMatrixTargets(releaseYaml);
  const actualKeys = targets.map(
    (t) => `${t.label}|${t.runsOn}|${t.rustTarget}`,
  );
  const uniqueKeys = new Set(actualKeys);
  if (uniqueKeys.size !== actualKeys.length) {
    throw new Error('release.yml contains duplicate build matrix targets');
  }
  const requiredKeys = new Set(
    REQUIRED_RELEASE_TARGETS.map(
      (t) => `${t.label}|${t.runsOn}|${t.rustTarget}`,
    ),
  );
  if (
    uniqueKeys.size !== requiredKeys.size ||
    [...requiredKeys].some((key) => !uniqueKeys.has(key))
  ) {
    throw new Error(
      `release.yml build matrix targets mismatch: got [${actualKeys.join(', ')}]`,
    );
  }

  // 3b. windows-x64 の MSI ロケール付き検証・artifact_glob 厳密化
  const windowsTarget = targets.find((t) => t.label === 'windows-x64');
  if (windowsTarget === undefined) {
    throw new Error('release.yml must define windows-x64 target');
  }
  const expectedMsiSpec = `msi:_${expectedWindowsWixLocale}.msi`;
  const bundleSpecs = (windowsTarget.expectedBundles ?? '')
    .split(',')
    .map((spec) => spec.trim())
    .filter(Boolean);
  if (bundleSpecs.length === 0) {
    throw new Error(
      'release.yml windows-x64 target must declare expected_bundles',
    );
  }
  const msiSpecs = bundleSpecs.filter((spec) => spec.startsWith('msi:'));
  if (msiSpecs.length !== 1 || msiSpecs[0] !== expectedMsiSpec) {
    throw new Error(
      `release.yml windows-x64 expected_bundles must require only "${expectedMsiSpec}", got [${msiSpecs.join(', ')}]`,
    );
  }
  if (!bundleSpecs.includes('nsis:-setup.exe')) {
    throw new Error(
      'release.yml windows-x64 expected_bundles must include "nsis:-setup.exe"',
    );
  }
  const expectedMsiGlob = `src-tauri/target/x86_64-pc-windows-msvc/release/bundle/msi/*_${expectedWindowsWixLocale}.msi`;
  const expectedNsisGlob =
    'src-tauri/target/x86_64-pc-windows-msvc/release/bundle/nsis/*-setup.exe';
  if (windowsTarget.artifactGlobLines.some((line) => line.endsWith('/*.msi'))) {
    throw new Error(
      'release.yml windows-x64 artifact_glob must not use unlocalized wildcard "*.msi"',
    );
  }
  if (!windowsTarget.artifactGlobLines.includes(expectedMsiGlob)) {
    throw new Error(
      `release.yml windows-x64 artifact_glob must include "${expectedMsiGlob}"`,
    );
  }
  if (!windowsTarget.artifactGlobLines.includes(expectedNsisGlob)) {
    throw new Error(
      `release.yml windows-x64 artifact_glob must include "${expectedNsisGlob}"`,
    );
  }

  // 4. Draft リリース作成ポリシーの検証
  if (!/^\s*draft:\s*true\s*(?:,)?\s*(?:#.*)?$/m.test(releaseYaml)) {
    throw new Error('release.yml must create GitHub Releases with draft: true');
  }
  if (/^\s*draft:\s*false\s*(?:,)?\s*(?:#.*)?$/m.test(releaseYaml)) {
    throw new Error('release.yml must not hardcode draft: false');
  }

  // 5. ジョブ出力互換性・各ステップのガード・キャッシュ分離・署名/アップデータ無効化・Linux AppImage環境変数の検証
  let jobIndent: number | undefined;
  let currentJob: string | undefined;
  let jobChildIndent: number | undefined;
  let inJobOutputs = false;
  let inJobSteps = false;
  let stepIndent: number | undefined;
  let stepLines: string[] = [];
  const prepareOutputLines: string[] = [];
  let verifyStepCount = 0;
  let releaseStepCount = 0;
  let hasValidTauriActionStep = false;
  let hasMatrixKeyedRustCache = false;
  let hasGatedUploadArtifact = false;

  const flushStep = () => {
    if (stepLines.length === 0 || stepIndent === undefined) {
      stepLines = [];
      return;
    }

    const currentStepIndent = stepIndent;
    const normalizedStepLines = stepLines.map((line, index) => {
      if (index === 0) {
        const dashMatch = /^(\s*)-\s(.*)$/.exec(line);
        if (dashMatch?.[1] !== undefined && dashMatch[2] !== undefined) {
          return `${dashMatch[1]}  ${dashMatch[2]}`;
        }
      }
      return line;
    });
    const stepKeyIndent = currentStepIndent + 2;

    if (currentJob === 'prepare') {
      const runsNpmInstall = normalizedStepLines.some((line) =>
        /\bnpm\s+(?:ci|install|i)\b/.test(line.split('#')[0] ?? ''),
      );
      if (runsNpmInstall) {
        throw new Error(
          'release.yml prepare job must remain zero-dependency and not run npm ci / npm install',
        );
      }
    }

    const isVerifyStep = normalizedStepLines.some(
      (line) =>
        getYamlIndent(line) === stepKeyIndent &&
        /^\s*id:\s*['"]?verify['"]?\s*(?:#.*)?$/.test(line),
    );
    if (isVerifyStep) {
      if (currentJob !== 'prepare') {
        throw new Error(
          'release.yml id: verify step must be defined inside the prepare job',
        );
      }
      const hasIfCondition = normalizedStepLines.some(
        (line) =>
          getYamlIndent(line) === stepKeyIndent && /^\s*if:\s*/.test(line),
      );
      if (hasIfCondition) {
        throw new Error(
          'release.yml verify step must run unconditionally without an if guard',
        );
      }
      const runsUnifiedVerify = normalizedStepLines.some(
        (line) =>
          getYamlIndent(line) === stepKeyIndent &&
          /^\s*run:\s*['"]?node scripts\/bump-version\.mjs --verify --github-actions['"]?\s*(?:#.*)?$/.test(
            line,
          ),
      );
      if (!runsUnifiedVerify) {
        throw new Error(
          'release.yml verify step must run "node scripts/bump-version.mjs --verify --github-actions"',
        );
      }

      const verifyEnvLines: string[] = [];
      let inVerifyEnv = false;
      for (const line of normalizedStepLines) {
        const lineIndent = getYamlIndent(line);
        if (lineIndent === stepKeyIndent) {
          inVerifyEnv = /^\s*env:\s*(?:#.*)?$/.test(line);
          continue;
        }
        if (inVerifyEnv && lineIndent > stepKeyIndent) {
          verifyEnvLines.push(line);
        }
      }

      const requiredEnvBindings: readonly (readonly [string, string])[] = [
        ['EVENT_NAME', 'github.event_name'],
        ['REF_TYPE', 'github.ref_type'],
        ['REF_NAME', 'github.ref_name'],
      ];
      for (const [envKey, expr] of requiredEnvBindings) {
        const escapedExpr = expr.replace(/\./g, '\\.');
        const bindingPattern = new RegExp(
          `^\\s*${envKey}:\\s*['"]?\\$\\{\\{\\s*${escapedExpr}\\s*\\}\\}['"]?\\s*(?:#.*)?$`,
        );
        if (!verifyEnvLines.some((line) => bindingPattern.test(line))) {
          throw new Error(
            `release.yml verify step must bind env ${envKey} to \${{ ${expr} }}`,
          );
        }
      }
      verifyStepCount++;
    }

    const usesGithubScript = normalizedStepLines.some(
      (line) =>
        getYamlIndent(line) === stepKeyIndent &&
        /^\s*uses:\s*['"]?actions\/github-script@[^\s'"]+['"]?\s*(?:#.*)?$/.test(
          line,
        ),
    );
    const isReleaseStep = normalizedStepLines.some(
      (line) =>
        getYamlIndent(line) === stepKeyIndent &&
        /^\s*id:\s*['"]?release['"]?\s*(?:#.*)?$/.test(line),
    );
    if (usesGithubScript || isReleaseStep) {
      if (currentJob !== 'prepare') {
        throw new Error(
          'release.yml Draft Release actions/github-script step must be defined inside the prepare job',
        );
      }
      if (!isReleaseStep || !usesGithubScript) {
        throw new Error(
          'release.yml Draft Release step must declare both id: release and uses: actions/github-script@...',
        );
      }
      const hasTagOnlyGuard = normalizedStepLines.some(
        (line) =>
          getYamlIndent(line) === stepKeyIndent &&
          /^\s*if:\s*['"]?steps\.verify\.outputs\.is_tag_release\s*==\s*'true'['"]?\s*(?:#.*)?$/.test(
            line,
          ),
      );
      if (!hasTagOnlyGuard) {
        throw new Error(
          "release.yml must gate actions/github-script Draft Release creation with if: steps.verify.outputs.is_tag_release == 'true'",
        );
      }

      const releaseEnvLines: string[] = [];
      let inReleaseEnv = false;
      for (const line of normalizedStepLines) {
        const lineIndent = getYamlIndent(line);
        if (lineIndent === stepKeyIndent) {
          inReleaseEnv = /^\s*env:\s*(?:#.*)?$/.test(line);
          continue;
        }
        if (inReleaseEnv && lineIndent > stepKeyIndent) {
          releaseEnvLines.push(line);
        }
      }

      const requiredReleaseEnvBindings: readonly (readonly [string, string])[] =
        [
          ['TAG_NAME', 'github.ref_name'],
          ['APP_VERSION', 'steps.verify.outputs.app_version'],
        ];
      for (const [envKey, expr] of requiredReleaseEnvBindings) {
        const escapedExpr = expr.replace(/\./g, '\\.');
        const bindingPattern = new RegExp(
          `^\\s*${envKey}:\\s*['"]?\\$\\{\\{\\s*${escapedExpr}\\s*\\}\\}['"]?\\s*(?:#.*)?$`,
        );
        if (!releaseEnvLines.some((line) => bindingPattern.test(line))) {
          throw new Error(
            `release.yml Draft Release step must bind env ${envKey} to \${{ ${expr} }}`,
          );
        }
      }

      const uncommentedScript = normalizedStepLines
        .filter((line) => !/^\s*\/\//.test(line))
        .join('\n');
      if (!uncommentedScript.includes('scripts/release-notes.mjs')) {
        throw new Error(
          'release.yml Draft Release step must import scripts/release-notes.mjs',
        );
      }
      if (!/\bformatReleaseDownloadGuide\s*\(/.test(uncommentedScript)) {
        throw new Error(
          'release.yml Draft Release step must call formatReleaseDownloadGuide',
        );
      }
      if (
        !/^\s*body:\s*releaseBody\s*,?\s*(?:#.*)?$/m.test(uncommentedScript)
      ) {
        throw new Error(
          'release.yml createRelease call must pass body: releaseBody',
        );
      }
      if (
        !/^\s*generate_release_notes:\s*true\s*,?\s*(?:#.*)?$/m.test(
          uncommentedScript,
        )
      ) {
        throw new Error(
          'release.yml createRelease call must keep generate_release_notes: true',
        );
      }
      releaseStepCount++;
    }

    const usesRustCache = stepLines.some((line) =>
      /^\s*(?:-\s+)?uses:\s*['"]?Swatinem\/rust-cache@/.test(line),
    );
    if (usesRustCache) {
      const hasMatrixLabelKey = stepLines.some((line) =>
        /^\s*key:\s*['"]?\$\{\{\s*matrix\.label\s*\}\}['"]?\s*(?:#.*)?$/.test(
          line,
        ),
      );
      if (hasMatrixLabelKey) {
        hasMatrixKeyedRustCache = true;
      }
    }

    const usesTauriAction = stepLines.some((line) =>
      /^\s*(?:-\s+)?uses:\s*['"]?tauri-apps\/tauri-action@/.test(line),
    );
    if (usesTauriAction) {
      const hasTagNameInput = stepLines.some((line) =>
        /^\s*tagName:\s*/.test(line),
      );
      if (hasTagNameInput) {
        throw new Error(
          'release.yml must not pass tagName to tauri-action (prevents unintended Release creation on workflow_dispatch and parallel Draft races)',
        );
      }
      const hasPreparedReleaseId = stepLines.some((line) =>
        /^\s*releaseId:\s*['"]?\$\{\{\s*needs\.prepare\.outputs\.release_id\s*\}\}['"]?\s*(?:#.*)?$/.test(
          line,
        ),
      );
      if (!hasPreparedReleaseId) {
        throw new Error(
          'release.yml must pass releaseId from needs.prepare.outputs.release_id to tauri-action',
        );
      }
      const disablesUpdaterJson = stepLines.some((line) =>
        /^\s*uploadUpdaterJson:\s*false\s*(?:#.*)?$/.test(line),
      );
      if (!disablesUpdaterJson) {
        throw new Error(
          'release.yml must explicitly set uploadUpdaterJson: false on tauri-action',
        );
      }
      const disablesUpdaterSignatures = stepLines.some((line) =>
        /^\s*uploadUpdaterSignatures:\s*false\s*(?:#.*)?$/.test(line),
      );
      if (!disablesUpdaterSignatures) {
        throw new Error(
          'release.yml must explicitly set uploadUpdaterSignatures: false on tauri-action',
        );
      }
      const hasNoStrip = stepLines.some((line) =>
        /^\s*NO_STRIP:\s*['"]?true['"]?\s*(?:#.*)?$/.test(line),
      );
      const hasAppImageExtractAndRun = stepLines.some((line) =>
        /^\s*APPIMAGE_EXTRACT_AND_RUN:\s*['"]?1['"]?\s*(?:#.*)?$/.test(line),
      );
      if (!hasNoStrip || !hasAppImageExtractAndRun) {
        throw new Error(
          'release.yml must set NO_STRIP="true" and APPIMAGE_EXTRACT_AND_RUN="1" on tauri-action for Ubuntu 24.04 AppImage bundling',
        );
      }
      hasValidTauriActionStep = true;
    }

    const usesUploadArtifact = stepLines.some((line) =>
      /^\s*(?:-\s+)?uses:\s*['"]?actions\/upload-artifact@/.test(line),
    );
    const hasManualOnlyGuard = stepLines.some((line) =>
      /^\s*(?:-\s+)?if:\s*['"]?needs\.prepare\.outputs\.is_tag_release\s*!=\s*'true'['"]?\s*(?:#.*)?$/.test(
        line,
      ),
    );
    if (usesUploadArtifact && hasManualOnlyGuard) {
      hasGatedUploadArtifact = true;
    }
    stepLines = [];
  };

  for (const rawLine of lines.slice(jobsLineIndex + 1)) {
    const trimmed = rawLine.trim();
    if (trimmed.length === 0 || trimmed.startsWith('#')) {
      continue;
    }
    const indent = getYamlIndent(rawLine);
    if (indent === 0) {
      flushStep();
      stepIndent = undefined;
      break;
    }

    if (jobIndent === undefined) {
      jobIndent = indent;
    }

    if (indent === jobIndent) {
      flushStep();
      stepIndent = undefined;
      inJobOutputs = false;
      inJobSteps = false;
      jobChildIndent = undefined;
      const jobMatch = /^([A-Za-z0-9_-]+):\s*(?:#.*)?$/.exec(trimmed);
      currentJob = jobMatch?.[1];
      continue;
    }

    if (currentJob === undefined || indent < jobIndent) {
      continue;
    }

    if (jobChildIndent === undefined || indent < jobChildIndent) {
      jobChildIndent = indent;
    }

    if (indent === jobChildIndent) {
      flushStep();
      stepIndent = undefined;
      inJobOutputs = /^outputs:\s*(?:#.*)?$/.test(trimmed);
      inJobSteps = /^steps:\s*(?:#.*)?$/.test(trimmed);
      continue;
    }

    if (inJobOutputs && currentJob === 'prepare') {
      prepareOutputLines.push(rawLine);
      continue;
    }

    if (!inJobSteps) {
      continue;
    }

    const isListItem = /^\s*-\s+/.test(rawLine);

    if (stepIndent !== undefined && indent <= stepIndent) {
      flushStep();
      stepIndent = undefined;
    }

    if (isListItem && stepIndent === undefined) {
      stepIndent = indent;
      stepLines.push(rawLine);
      continue;
    }

    if (stepIndent !== undefined) {
      stepLines.push(rawLine);
    }
  }
  flushStep();

  if (verifyStepCount !== 1) {
    throw new Error(
      `release.yml must define exactly 1 id: verify step in prepare job running "node scripts/bump-version.mjs --verify --github-actions", found ${verifyStepCount}`,
    );
  }
  const requiredPrepareOutputs: readonly (readonly [string, string])[] = [
    ['app_version', 'steps.verify.outputs.app_version'],
    ['is_tag_release', 'steps.verify.outputs.is_tag_release'],
    ['release_id', 'steps.release.outputs.release_id'],
  ];
  for (const [outputKey, expr] of requiredPrepareOutputs) {
    const escapedExpr = expr.replace(/\./g, '\\.');
    const outputPattern = new RegExp(
      `^\\s*${outputKey}:\\s*['"]?\\$\\{\\{\\s*${escapedExpr}\\s*\\}\\}['"]?\\s*(?:#.*)?$`,
    );
    if (!prepareOutputLines.some((line) => outputPattern.test(line))) {
      throw new Error(
        `release.yml prepare job outputs must expose ${outputKey}: \${{ ${expr} }}`,
      );
    }
  }
  if (releaseStepCount !== 1) {
    throw new Error(
      `release.yml must define exactly 1 tag-gated id: release actions/github-script step in prepare job, found ${releaseStepCount}`,
    );
  }
  if (!hasMatrixKeyedRustCache) {
    throw new Error(
      'release.yml must configure Swatinem/rust-cache with matrix.label key to avoid macOS cache collisions',
    );
  }
  if (!hasValidTauriActionStep) {
    throw new Error('release.yml must define a tauri-apps/tauri-action step');
  }
  if (!hasGatedUploadArtifact) {
    throw new Error(
      "release.yml must gate actions/upload-artifact with if: needs.prepare.outputs.is_tag_release != 'true'",
    );
  }
}

interface CiWorkflowStep {
  readonly uses?: string | undefined;
  readonly run?: string | undefined;
  readonly with: Readonly<Record<string, string>>;
}

interface CiWorkflowJob {
  readonly name?: string | undefined;
  readonly needs: readonly string[];
  readonly steps: readonly CiWorkflowStep[];
}

function parseInlineYamlList(raw: string): readonly string[] | undefined {
  const match = /^\[(.*)\]$/.exec(raw.trim());
  const body = match?.[1];
  if (body === undefined) {
    return undefined;
  }
  const trimmedBody = body.trim();
  if (trimmedBody.length === 0) {
    return [];
  }
  return trimmedBody
    .split(',')
    .map((item) => stripYamlScalarValue(item))
    .filter((item) => item.length > 0);
}

function validateCiWorkflow(ciYaml: string): void {
  const lines = ciYaml.split(/\r?\n/);

  // 1. on.push.branches および on.pull_request.branches に main が含まれること
  let inOnSection = false;
  let onIndent = 0;
  let currentEvent: 'push' | 'pull_request' | undefined;
  let eventIndent = 0;
  let inBranches = false;
  let branchesIndent = 0;
  let hasPushMain = false;
  let hasPrMain = false;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (trimmed.length === 0 || trimmed.startsWith('#')) {
      continue;
    }
    const indent = getYamlIndent(rawLine);

    if (!inOnSection) {
      if (indent === 0 && /^on:\s*$/.test(trimmed)) {
        inOnSection = true;
        onIndent = indent;
      }
      continue;
    }

    if (indent <= onIndent) {
      break;
    }

    if (inBranches && indent <= branchesIndent) {
      inBranches = false;
    }
    if (currentEvent !== undefined && indent <= eventIndent) {
      currentEvent = undefined;
      inBranches = false;
    }

    if (/^push:\s*$/.test(trimmed)) {
      currentEvent = 'push';
      eventIndent = indent;
      continue;
    }
    if (/^pull_request:\s*$/.test(trimmed)) {
      currentEvent = 'pull_request';
      eventIndent = indent;
      continue;
    }
    if (currentEvent !== undefined && /^branches:\s*/.test(trimmed)) {
      const rest = trimmed.slice('branches:'.length).trim();
      const inlineList =
        rest.length > 0 ? parseInlineYamlList(rest) : undefined;
      if (inlineList !== undefined) {
        if (inlineList.includes('main')) {
          if (currentEvent === 'push') {
            hasPushMain = true;
          } else {
            hasPrMain = true;
          }
        }
      } else if (rest.length === 0) {
        inBranches = true;
        branchesIndent = indent;
      }
      continue;
    }
    if (inBranches && trimmed.startsWith('- ')) {
      const branch = stripYamlScalarValue(trimmed.slice(2));
      if (branch === 'main') {
        if (currentEvent === 'push') {
          hasPushMain = true;
        } else {
          hasPrMain = true;
        }
      }
    }
  }

  if (!hasPushMain) {
    throw new Error('ci.yml must trigger on push to "main"');
  }
  if (!hasPrMain) {
    throw new Error('ci.yml must trigger on pull_request to "main"');
  }

  // 2. トップレベル permissions が contents: read のみ（最小権限）であること
  const jobsLineIndex = lines.findIndex((line) => /^jobs:\s*$/.test(line));
  if (jobsLineIndex === -1) {
    throw new Error('ci.yml must define a top-level jobs section');
  }
  const headerLines = lines.slice(0, jobsLineIndex);
  let inTopPermissions = false;
  const topPermissionEntries: string[] = [];
  for (const rawLine of headerLines) {
    const trimmed = rawLine.trim();
    if (trimmed.length === 0 || trimmed.startsWith('#')) {
      continue;
    }
    const indent = getYamlIndent(rawLine);
    if (indent === 0) {
      if (/^permissions:\s+\S+/.test(trimmed)) {
        throw new Error(
          'ci.yml top-level permissions must not use shorthand like write-all/read-all',
        );
      }
      inTopPermissions = /^permissions:\s*$/.test(trimmed);
      continue;
    }
    if (inTopPermissions) {
      const entryWithoutComment = trimmed.split('#')[0]?.trim() ?? trimmed;
      topPermissionEntries.push(entryWithoutComment);
    }
  }
  if (
    topPermissionEntries.length !== 1 ||
    !/^contents:\s*['"]?read['"]?$/.test(topPermissionEntries[0] ?? '')
  ) {
    throw new Error(
      'ci.yml must declare top-level permissions with only "contents: read"',
    );
  }

  // 3. jobs セクションの解析（frontend / rust / integration の 3 ジョブ厳密一致）
  const jobs = new Map<string, CiWorkflowJob>();
  let jobIndent: number | undefined;
  let currentJobId: string | undefined;
  let jobChildIndent: number | undefined;
  let currentJobName: string | undefined;
  let currentJobNeeds: string[] = [];
  let currentJobSteps: CiWorkflowStep[] = [];
  let inNeedsBlock = false;
  let inJobSteps = false;
  let stepIndent: number | undefined;
  let stepLines: string[] = [];

  const flushStep = () => {
    if (stepLines.length === 0 || stepIndent === undefined) {
      stepLines = [];
      return;
    }
    const normalizedStepLines = stepLines.map((line, index) => {
      if (index === 0) {
        const dashMatch = /^(\s*)-\s(.*)$/.exec(line);
        if (dashMatch?.[1] !== undefined && dashMatch[2] !== undefined) {
          return `${dashMatch[1]}  ${dashMatch[2]}`;
        }
      }
      return line;
    });
    const stepKeyIndent = stepIndent + 2;
    let uses: string | undefined;
    let run: string | undefined;
    const withMap: Record<string, string> = {};
    let inWith = false;

    for (const line of normalizedStepLines) {
      const lineIndent = getYamlIndent(line);
      const trimmed = line.trim();
      if (lineIndent === stepKeyIndent) {
        inWith = false;
        const usesMatch = /^uses:\s*(.+)$/.exec(trimmed);
        if (usesMatch?.[1] !== undefined) {
          uses = stripYamlScalarValue(usesMatch[1]);
          continue;
        }
        const runMatch = /^run:\s*(.+)$/.exec(trimmed);
        if (runMatch?.[1] !== undefined) {
          run = stripYamlScalarValue(runMatch[1]);
          continue;
        }
        if (/^with:\s*(?:#.*)?$/.test(trimmed)) {
          inWith = true;
        }
        continue;
      }
      if (inWith && lineIndent > stepKeyIndent) {
        const colonIndex = trimmed.indexOf(':');
        if (colonIndex > 0) {
          const key = trimmed.slice(0, colonIndex).trim();
          const val = stripYamlScalarValue(trimmed.slice(colonIndex + 1));
          withMap[key] = val;
        }
      }
    }

    currentJobSteps.push({ uses, run, with: withMap });
    stepLines = [];
  };

  const flushJob = () => {
    flushStep();
    stepIndent = undefined;
    if (currentJobId !== undefined) {
      if (jobs.has(currentJobId)) {
        throw new Error(`ci.yml contains duplicate job id "${currentJobId}"`);
      }
      jobs.set(currentJobId, {
        name: currentJobName,
        needs: currentJobNeeds,
        steps: currentJobSteps,
      });
    }
    currentJobId = undefined;
    jobChildIndent = undefined;
    currentJobName = undefined;
    currentJobNeeds = [];
    currentJobSteps = [];
    inNeedsBlock = false;
    inJobSteps = false;
  };

  for (const rawLine of lines.slice(jobsLineIndex + 1)) {
    const trimmed = rawLine.trim();
    if (trimmed.length === 0 || trimmed.startsWith('#')) {
      continue;
    }
    const indent = getYamlIndent(rawLine);
    if (indent === 0) {
      break;
    }
    if (jobIndent === undefined) {
      jobIndent = indent;
    }
    if (indent === jobIndent) {
      flushJob();
      const jobMatch = /^([A-Za-z0-9_-]+):\s*(?:#.*)?$/.exec(trimmed);
      currentJobId = jobMatch?.[1];
      continue;
    }
    if (currentJobId === undefined || indent < jobIndent) {
      continue;
    }
    if (jobChildIndent === undefined || indent < jobChildIndent) {
      jobChildIndent = indent;
    }
    if (indent === jobChildIndent) {
      flushStep();
      stepIndent = undefined;
      inNeedsBlock = false;
      inJobSteps = false;

      const nameMatch = /^name:\s*(.+)$/.exec(trimmed);
      if (nameMatch?.[1] !== undefined) {
        currentJobName = stripYamlScalarValue(nameMatch[1]);
        continue;
      }
      const needsMatch = /^needs:\s*(.*)$/.exec(trimmed);
      if (needsMatch?.[1] !== undefined) {
        const rest = needsMatch[1].trim();
        if (rest.length === 0) {
          inNeedsBlock = true;
        } else {
          const inlineNeeds = parseInlineYamlList(rest);
          if (inlineNeeds !== undefined) {
            currentJobNeeds.push(...inlineNeeds);
          } else {
            currentJobNeeds.push(stripYamlScalarValue(rest));
          }
        }
        continue;
      }
      if (/^steps:\s*(?:#.*)?$/.test(trimmed)) {
        inJobSteps = true;
      }
      continue;
    }

    if (inNeedsBlock && trimmed.startsWith('- ')) {
      currentJobNeeds.push(stripYamlScalarValue(trimmed.slice(2)));
      continue;
    }

    if (!inJobSteps) {
      continue;
    }

    const isListItem = /^\s*-\s+/.test(rawLine);
    if (stepIndent !== undefined && indent <= stepIndent) {
      flushStep();
      stepIndent = undefined;
    }
    if (isListItem && stepIndent === undefined) {
      stepIndent = indent;
      stepLines.push(rawLine);
      continue;
    }
    if (stepIndent !== undefined) {
      stepLines.push(rawLine);
    }
  }
  flushJob();

  const expectedJobIds = ['frontend', 'rust', 'integration'];
  const actualJobIds = [...jobs.keys()];
  if (
    actualJobIds.length !== expectedJobIds.length ||
    expectedJobIds.some((id) => !jobs.has(id))
  ) {
    throw new Error(
      `ci.yml must define exactly jobs [${expectedJobIds.join(', ')}], got [${actualJobIds.join(', ')}]`,
    );
  }

  const frontendJob = jobs.get('frontend');
  const rustJob = jobs.get('rust');
  const integrationJob = jobs.get('integration');
  if (
    frontendJob === undefined ||
    rustJob === undefined ||
    integrationJob === undefined
  ) {
    throw new Error('ci.yml required jobs are missing');
  }

  if (frontendJob.name !== 'Frontend (Lint, Test, Build)') {
    throw new Error(
      `ci.yml frontend job name must be "Frontend (Lint, Test, Build)", got "${frontendJob.name ?? ''}"`,
    );
  }
  if (rustJob.name !== 'Rust (fmt, clippy, test)') {
    throw new Error(
      `ci.yml rust job name must be "Rust (fmt, clippy, test)", got "${rustJob.name ?? ''}"`,
    );
  }
  if (integrationJob.name !== 'Integration (custom-protocol, dist)') {
    throw new Error(
      `ci.yml integration job name must be "Integration (custom-protocol, dist)", got "${integrationJob.name ?? ''}"`,
    );
  }

  if (frontendJob.needs.length !== 0) {
    throw new Error('ci.yml frontend job must run in parallel without needs');
  }
  if (rustJob.needs.length !== 0) {
    throw new Error('ci.yml rust job must run in parallel without needs');
  }
  const integrationNeedsSet = new Set(integrationJob.needs);
  if (
    integrationJob.needs.length !== 2 ||
    integrationNeedsSet.size !== 2 ||
    !integrationNeedsSet.has('frontend') ||
    !integrationNeedsSet.has('rust')
  ) {
    throw new Error(
      `ci.yml integration job must declare needs: [frontend, rust], got [${integrationJob.needs.join(', ')}]`,
    );
  }

  // 4. frontend ジョブのステップ順序と Artifact アップロード設定
  const npmCiIdx = frontendJob.steps.findIndex((s) => s.run === 'npm ci');
  const npmCheckIdx = frontendJob.steps.findIndex(
    (s) => s.run === 'npm run check',
  );
  const npmTestIdx = frontendJob.steps.findIndex((s) => s.run === 'npm test');
  const npmBuildIdx = frontendJob.steps.findIndex(
    (s) => s.run === 'npm run build',
  );
  const uploadIdx = frontendJob.steps.findIndex((s) =>
    s.uses?.startsWith('actions/upload-artifact@'),
  );
  if (
    npmCiIdx === -1 ||
    npmCheckIdx === -1 ||
    npmTestIdx === -1 ||
    npmBuildIdx === -1 ||
    uploadIdx === -1
  ) {
    throw new Error(
      'ci.yml frontend job must run npm ci, npm run check, npm test, npm run build, and actions/upload-artifact',
    );
  }
  if (
    !(
      npmCiIdx < npmCheckIdx &&
      npmCheckIdx < npmTestIdx &&
      npmTestIdx < npmBuildIdx &&
      npmBuildIdx < uploadIdx
    )
  ) {
    throw new Error(
      'ci.yml frontend job steps must run in order: npm ci -> npm run check -> npm test -> npm run build -> upload-artifact',
    );
  }
  const uploadStep = frontendJob.steps[uploadIdx];
  const uploadPath = uploadStep?.with['path'];
  if (
    uploadStep?.with['name'] !== 'frontend-dist' ||
    (uploadPath !== 'dist/' && uploadPath !== 'dist') ||
    uploadStep?.with['include-hidden-files'] !== 'true' ||
    uploadStep?.with['if-no-files-found'] !== 'error' ||
    uploadStep?.with['retention-days'] !== '1'
  ) {
    throw new Error(
      `ci.yml frontend upload-artifact config mismatch: ${JSON.stringify(uploadStep?.with)}`,
    );
  }

  // 5. rust ジョブの単体検証（空 dist/・dev モード・Node 非依存・キャッシュ分離・Composite Action）
  if (
    rustJob.steps.some(
      (s) =>
        s.uses?.startsWith('actions/setup-node@') ||
        s.uses?.startsWith('actions/download-artifact@') ||
        (s.run !== undefined &&
          /\b(?:npm\s+ci|npm\s+run\s+build)\b|--features\s+tauri\/custom-protocol\b/.test(
            s.run,
          )),
    )
  ) {
    throw new Error(
      'ci.yml rust job must remain standalone dev mode without Node build, download-artifact, or custom-protocol',
    );
  }
  if (
    !rustJob.steps.some(
      (s) => s.uses === './.github/actions/setup-tauri-linux-deps',
    )
  ) {
    throw new Error(
      'ci.yml rust job must use ./.github/actions/setup-tauri-linux-deps',
    );
  }
  const rustCacheStep = rustJob.steps.find((s) =>
    s.uses?.startsWith('Swatinem/rust-cache@'),
  );
  const rustCacheKey = rustCacheStep?.with['key'];
  if (
    rustCacheStep?.with['workspaces'] !== 'src-tauri -> target' ||
    rustCacheKey === undefined ||
    rustCacheKey.length === 0
  ) {
    throw new Error(
      'ci.yml rust job must configure Swatinem/rust-cache with workspaces "src-tauri -> target" and a non-empty key',
    );
  }
  const rustFmtIdx = rustJob.steps.findIndex(
    (s) => s.run === 'cargo fmt --manifest-path src-tauri/Cargo.toml --check',
  );
  const rustMkdirIdx = rustJob.steps.findIndex(
    (s) => s.run === 'mkdir -p dist',
  );
  const rustClippyIdx = rustJob.steps.findIndex(
    (s) =>
      s.run ===
      'cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings',
  );
  const rustTestIdx = rustJob.steps.findIndex(
    (s) => s.run === 'cargo test --manifest-path src-tauri/Cargo.toml',
  );
  if (
    rustFmtIdx === -1 ||
    rustMkdirIdx === -1 ||
    rustClippyIdx === -1 ||
    rustTestIdx === -1
  ) {
    throw new Error(
      'ci.yml rust job must run cargo fmt --check, mkdir -p dist, cargo clippy, and cargo test',
    );
  }
  if (!(rustMkdirIdx < rustClippyIdx && rustMkdirIdx < rustTestIdx)) {
    throw new Error(
      'ci.yml rust job must create empty dist placeholder (mkdir -p dist) before clippy and test',
    );
  }

  // 6. integration ジョブの結合検証（実 dist/ Artifact・custom-protocol・キャッシュ分離・Composite Action）
  if (
    !integrationJob.steps.some(
      (s) => s.uses === './.github/actions/setup-tauri-linux-deps',
    )
  ) {
    throw new Error(
      'ci.yml integration job must use ./.github/actions/setup-tauri-linux-deps',
    );
  }
  const integrationCacheStep = integrationJob.steps.find((s) =>
    s.uses?.startsWith('Swatinem/rust-cache@'),
  );
  const integrationCacheKey = integrationCacheStep?.with['key'];
  if (
    integrationCacheStep?.with['workspaces'] !== 'src-tauri -> target' ||
    integrationCacheKey === undefined ||
    integrationCacheKey.length === 0
  ) {
    throw new Error(
      'ci.yml integration job must configure Swatinem/rust-cache with workspaces "src-tauri -> target" and a non-empty key',
    );
  }
  if (integrationCacheKey === rustCacheKey) {
    throw new Error(
      `ci.yml rust and integration jobs must use distinct Swatinem/rust-cache keys (both "${rustCacheKey}")`,
    );
  }
  if (
    integrationJob.steps.some(
      (s) => s.run !== undefined && /\bmkdir\s+-p\s+dist\b/.test(s.run),
    )
  ) {
    throw new Error(
      'ci.yml integration job must not use mkdir -p dist placeholder',
    );
  }
  const downloadIdx = integrationJob.steps.findIndex((s) =>
    s.uses?.startsWith('actions/download-artifact@'),
  );
  const intClippyIdx = integrationJob.steps.findIndex(
    (s) =>
      s.run ===
      'cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets --features tauri/custom-protocol -- -D warnings',
  );
  const intTestIdx = integrationJob.steps.findIndex(
    (s) =>
      s.run ===
      'cargo test --manifest-path src-tauri/Cargo.toml --features tauri/custom-protocol',
  );
  if (downloadIdx === -1 || intClippyIdx === -1 || intTestIdx === -1) {
    throw new Error(
      'ci.yml integration job must download frontend-dist and run custom-protocol clippy and test',
    );
  }
  const downloadStep = integrationJob.steps[downloadIdx];
  const downloadPath = downloadStep?.with['path'];
  if (
    downloadStep?.with['name'] !== 'frontend-dist' ||
    (downloadPath !== 'dist' && downloadPath !== 'dist/')
  ) {
    throw new Error(
      `ci.yml integration download-artifact config mismatch: ${JSON.stringify(downloadStep?.with)}`,
    );
  }
  if (!(downloadIdx < intClippyIdx && downloadIdx < intTestIdx)) {
    throw new Error(
      'ci.yml integration job must download frontend-dist before custom-protocol clippy and test',
    );
  }
}

function extractReadmeRuntimeVersions(
  readme: string,
  runtimeLabel: 'Node.js' | 'npm',
): readonly string[] {
  const escapedLabel = runtimeLabel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(
    `(?<![A-Za-z0-9_-])${escapedLabel}\\s*\\(([^)]*)\\)`,
    'g',
  );
  const versions: string[] = [];
  for (const match of readme.matchAll(pattern)) {
    const inner = match[1];
    if (inner === undefined) {
      continue;
    }
    const suffixIndex = inner.indexOf('以上');
    if (suffixIndex !== -1) {
      versions.push(inner.slice(0, suffixIndex).trim());
    }
  }
  return versions;
}

describe('プロジェクト横断メタデータ・Node環境定義の整合性', () => {
  it('フロントエンドとTauriの主要マニフェスト間でアプリバージョン・パッケージ名が一致する', () => {
    const packageJson = JSON.parse(readUtf8('package.json')) as PackageManifest;
    const packageLock = JSON.parse(
      readUtf8('package-lock.json'),
    ) as PackageLockManifest;
    const tauriConf = JSON.parse(
      readUtf8('src-tauri/tauri.conf.json'),
    ) as TauriConfigManifest;
    const cargoToml = readUtf8('src-tauri/Cargo.toml');

    const rootLockPackage = packageLock.packages[''];
    expect(rootLockPackage).toBeDefined();

    const verified = verifyWorkspaceVersion({ rootDir: ROOT_DIR });
    expect(verified.entries).toHaveLength(6);
    expect(parseStrictSemver(verified.version).version).toBe(
      packageJson.version,
    );
    expect(packageLock.version).toBe(verified.version);
    expect(rootLockPackage?.version).toBe(verified.version);
    expect(tauriConf.version).toBe(verified.version);
    expect(extractCargoPackageStringField(cargoToml, 'version')).toBe(
      verified.version,
    );

    expect(packageJson.name).toBe('shoko');
    expect(packageLock.name).toBe('shoko');
    expect(rootLockPackage?.name).toBe('shoko');
    expect(tauriConf.productName).toBe('shoko');
    expect(extractCargoPackageStringField(cargoToml, 'name')).toBe('shoko');
  });

  it('.node-version・engines・@types/nodeのメジャー世代がpackage.jsonとpackage-lock.json間で一致する', () => {
    const nodeMajor = parseNodeVersionFile(readUtf8('.node-version'));
    const packageJson = JSON.parse(readUtf8('package.json')) as PackageManifest;
    const packageLock = JSON.parse(
      readUtf8('package-lock.json'),
    ) as PackageLockManifest;
    const rootLockPackage = packageLock.packages[''];

    const pkgNodeEngine = packageJson.engines?.node;
    const pkgNpmEngine = packageJson.engines?.npm;
    const lockNodeEngine = rootLockPackage?.engines?.node;
    const lockNpmEngine = rootLockPackage?.engines?.npm;
    const pkgTypesNode = packageJson.devDependencies?.['@types/node'];
    const lockTypesNode = rootLockPackage?.devDependencies?.['@types/node'];

    expect(pkgNodeEngine).toBeDefined();
    expect(pkgNpmEngine).toBeDefined();
    expect(pkgTypesNode).toBeDefined();
    expect(lockNodeEngine).toBe(pkgNodeEngine);
    expect(lockNpmEngine).toBe(pkgNpmEngine);
    expect(lockTypesNode).toBe(pkgTypesNode);

    if (
      pkgNodeEngine === undefined ||
      pkgNpmEngine === undefined ||
      pkgTypesNode === undefined
    ) {
      throw new Error('Required Node.js/npm metadata fields are missing');
    }

    expect(extractMinimumMajorFromEngineRange(pkgNodeEngine)).toBe(nodeMajor);
    expect(extractSemverRangeMajor(pkgTypesNode)).toBe(nodeMajor);
    expect(extractMinimumMajorFromEngineRange(pkgNpmEngine)).toBeGreaterThan(0);
  });

  it('ci.yml・release.ymlとREADME.mdのNode.js/npm定義が単一情報源と整合している', () => {
    const nodeMajor = parseNodeVersionFile(readUtf8('.node-version'));
    const packageJson = JSON.parse(readUtf8('package.json')) as PackageManifest;
    const npmEngine = packageJson.engines?.npm;
    expect(npmEngine).toBeDefined();
    if (npmEngine === undefined) {
      throw new Error('package.json engines.npm is missing');
    }
    const npmMajor = extractMinimumMajorFromEngineRange(npmEngine);

    const ciSteps = extractCiSetupNodeSteps(
      readUtf8('.github/workflows/ci.yml'),
    );
    expect(ciSteps.length).toBeGreaterThanOrEqual(1);
    for (const step of ciSteps) {
      expect(step.hasHardcodedNodeVersion).toBe(false);
      expect(step.nodeVersionFiles).toEqual(['.node-version']);
    }

    const releaseSteps = extractCiSetupNodeSteps(
      readUtf8('.github/workflows/release.yml'),
    );
    expect(releaseSteps.length).toBeGreaterThanOrEqual(2);
    for (const step of releaseSteps) {
      expect(step.hasHardcodedNodeVersion).toBe(false);
      expect(step.nodeVersionFiles).toEqual(['.node-version']);
    }

    const readme = readUtf8('README.md');
    const readmeNodeVersions = extractReadmeRuntimeVersions(readme, 'Node.js');
    const readmeNpmVersions = extractReadmeRuntimeVersions(readme, 'npm');

    expect(readmeNodeVersions.length).toBeGreaterThanOrEqual(1);
    expect(readmeNpmVersions.length).toBeGreaterThanOrEqual(1);
    for (const version of readmeNodeVersions) {
      expect(version).toBe(`v${nodeMajor}.0.0`);
    }
    for (const version of readmeNpmVersions) {
      expect(version).toBe(`v${npmMajor}.0.0`);
    }
  });

  it('release.ymlのトリガー・4ターゲット・Draft配布ポリシーが整合している', () => {
    expect(() =>
      validateReleaseWorkflow(readUtf8('.github/workflows/release.yml')),
    ).not.toThrow();
  });

  it('ci.ymlの3ジョブ構成・Composite Action・README.md・PRテンプレートが整合している', () => {
    expect(() =>
      validateCiWorkflow(readUtf8('.github/workflows/ci.yml')),
    ).not.toThrow();

    const linuxDepsAction = readUtf8(
      '.github/actions/setup-tauri-linux-deps/action.yml',
    );
    expect(linuxDepsAction).toMatch(/^\s*using:\s*['"]?composite['"]?\s*$/m);
    for (const pkg of [
      'libwebkit2gtk-4.1-dev',
      'libayatana-appindicator3-dev',
      'librsvg2-dev',
      'libssl-dev',
      'libxdo-dev',
    ]) {
      expect(linuxDepsAction).toContain(pkg);
    }

    const readme = readUtf8('README.md');
    const devSection = readme.split('## 開発コマンド')[1]?.split('## CI')[0];
    expect(devSection).toBeDefined();
    expect(devSection).toContain(
      'cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets --features tauri/custom-protocol -- -D warnings',
    );
    expect(devSection).toContain(
      'cargo test --manifest-path src-tauri/Cargo.toml --features tauri/custom-protocol',
    );

    const ciSection = readme
      .split('## CI（継続的インテグレーション）')[1]
      ?.split('## CD（マルチ OS ビルド＆リリース自動化）')[0];
    expect(ciSection).toBeDefined();
    expect(ciSection).toContain('3 ジョブ');
    expect(ciSection).not.toContain('2 ジョブを並列で自動実行');
    expect(ciSection).not.toContain('CI 2 ジョブ');
    for (const jobName of [
      'Frontend (Lint, Test, Build)',
      'Rust (fmt, clippy, test)',
      'Integration (custom-protocol, dist)',
    ]) {
      expect(ciSection).toContain(jobName);
    }

    const prTemplate = readUtf8('.github/pull_request_template.md');
    expect(prTemplate).toContain(
      'cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets --features tauri/custom-protocol -- -D warnings',
    );
    expect(prTemplate).toContain(
      'cargo test --manifest-path src-tauri/Cargo.toml --features tauri/custom-protocol',
    );
  });

  it('Tauriバンドルメタデータ・Windows日本語インストーラー設定が主要マニフェスト・LICENSE・release.yml・README.mdと整合している', () => {
    const packageJson = JSON.parse(readUtf8('package.json')) as PackageManifest;
    const tauriConf = JSON.parse(
      readUtf8('src-tauri/tauri.conf.json'),
    ) as TauriConfigManifest;
    const cargoToml = readUtf8('src-tauri/Cargo.toml');
    const licenseText = readUtf8('LICENSE');
    const releaseYaml = readUtf8('.github/workflows/release.yml');
    const readme = readUtf8('README.md');

    const bundle = tauriConf.bundle;
    expect(bundle).toBeDefined();
    if (bundle === undefined) {
      throw new Error('src-tauri/tauri.conf.json bundle section is missing');
    }

    expect(bundle.active).toBe(true);
    expect(bundle.targets).toBe('all');

    const identifierOrg = tauriConf.identifier.split('.')[1];
    expect(identifierOrg).toBe('walk8243');
    expect(bundle.publisher).toBe(identifierOrg);
    expect(packageJson.author).toContain(bundle.publisher ?? '');
    const cargoAuthors = extractCargoPackageStringArrayField(
      cargoToml,
      'authors',
    );
    expect(
      cargoAuthors.some((author) => author.includes(bundle.publisher ?? '')),
    ).toBe(true);

    const cargoRepository = extractCargoPackageStringField(
      cargoToml,
      'repository',
    );
    expect(bundle.homepage).toBe(cargoRepository);
    expect(packageJson.homepage?.replace(/#.*$/, '')).toBe(bundle.homepage);

    expect(bundle.copyright).toBe(extractLicenseCopyrightLine(licenseText));
    expect(bundle.category).toBe('BoardGame');

    const shortDescription = bundle.shortDescription;
    expect(shortDescription).toBeDefined();
    if (shortDescription === undefined) {
      throw new Error('bundle.shortDescription is missing');
    }
    expect(shortDescription.trim()).toBe(shortDescription);
    expect(shortDescription.length).toBeGreaterThan(0);
    expect(shortDescription.length).toBeLessThanOrEqual(80);
    expect(shortDescription).not.toMatch(/[\r\n]/);
    expect(shortDescription).not.toMatch(/[。. ]$/);

    const cargoDescription = extractCargoPackageStringField(
      cargoToml,
      'description',
    );
    expect(bundle.longDescription).toBe(packageJson.description);
    expect(bundle.longDescription).toBe(cargoDescription);

    const cargoLicense = extractCargoPackageStringField(cargoToml, 'license');
    expect(bundle.license).toBe('MIT');
    expect(bundle.license).toBe(packageJson.license);
    expect(bundle.license).toBe(cargoLicense);
    expect(licenseText.startsWith('MIT License')).toBe(true);

    expect(bundle.licenseFile).toBe('../LICENSE');
    const resolvedLicensePath = path.resolve(
      ROOT_DIR,
      'src-tauri',
      bundle.licenseFile ?? '',
    );
    expect(resolvedLicensePath).toBe(path.join(ROOT_DIR, 'LICENSE'));
    const licenseStat = fs.statSync(resolvedLicensePath);
    expect(licenseStat.isFile()).toBe(true);
    expect(licenseStat.size).toBeGreaterThan(0);
    // WiX RTF変換での文字化けを防ぐため、LICENSEは7-bit ASCII（印字可能文字+改行/タブ）のみで構成されること
    const licenseBytes = fs.readFileSync(resolvedLicensePath);
    expect(
      licenseBytes.every(
        (byte) =>
          byte === 0x09 ||
          byte === 0x0a ||
          byte === 0x0d ||
          (byte >= 0x20 && byte <= 0x7e),
      ),
    ).toBe(true);

    const wix = bundle.windows?.wix;
    expect(wix).toBeDefined();
    expect(wix?.language).toBe('ja-JP');
    expect(wix?.upgradeCode).toBe('2304231c-c1bb-57cb-aaf6-e4752e79090f');
    expect(wix?.upgradeCode).toBe(
      deriveTauriDefaultWixUpgradeCode(tauriConf.productName),
    );

    const nsis = bundle.windows?.nsis;
    expect(nsis).toBeDefined();
    expect(nsis?.languages).toEqual(['Japanese']);
    expect(nsis?.displayLanguageSelector ?? false).toBe(false);

    expect(() => validateReleaseWorkflow(releaseYaml, 'ja-JP')).not.toThrow();

    const windowsReadmeLines = readme
      .split(/\r?\n/)
      .filter((line) => line.includes('Windows (x64)'));
    expect(windowsReadmeLines.length).toBeGreaterThanOrEqual(1);
    for (const line of windowsReadmeLines) {
      expect(line).toContain('`_ja-JP.msi`');
      expect(line).not.toContain('`.msi`');
      expect(line).not.toContain('_en-US.msi');
    }
  });

  it('version:bump / version:check スクリプト定義・型宣言・README.md の開発コマンドとCD・リリース手順が整合している', () => {
    const packageJson = JSON.parse(readUtf8('package.json')) as PackageManifest;
    expect(packageJson.scripts?.['version:bump']).toBe(
      'node scripts/bump-version.mjs',
    );
    expect(packageJson.scripts?.['version:check']).toBe(
      'node scripts/bump-version.mjs --verify',
    );

    for (const relPath of [
      'scripts/bump-version.mjs',
      'scripts/bump-version.d.mts',
    ]) {
      const stat = fs.statSync(path.join(ROOT_DIR, relPath));
      expect(stat.isFile(), relPath).toBe(true);
      expect(stat.size, relPath).toBeGreaterThan(0);
    }

    const readme = readUtf8('README.md');
    const devCommandsSection = readme
      .split('## 開発コマンド')[1]
      ?.split('## CI')[0];
    expect(devCommandsSection).toBeDefined();
    expect(devCommandsSection).toContain('npm run version:bump');
    expect(devCommandsSection).toContain('npm run version:check');

    const releaseStepsSection = readme
      .split('### バージョンリリース手順')[1]
      ?.split('## 使用方法')[0];
    expect(releaseStepsSection).toBeDefined();
    expect(releaseStepsSection).toContain('npm run version:bump');
    expect(releaseStepsSection).toContain('npm run version:check');
    expect(releaseStepsSection).toContain(
      'node scripts/bump-version.mjs --verify --github-actions',
    );
  });
});

describe('ドリフト検出ヘルパーの単体テスト', () => {
  it('Cargo.tomlとCargo.lockで他セクション・他パッケージのversionを誤抽出しない', () => {
    const cargoToml = `
[dependencies]
version = "9.9.9"

[package]
name = "shoko"
# version = "0.1.0"
version = "1.2.3"

[dev-dependencies]
toml = "1"
`;
    expect(extractCargoPackageStringField(cargoToml, 'version')).toBe('1.2.3');
    expect(() => extractCargoPackageStringField(cargoToml, 'missing')).toThrow(
      /missing field/,
    );

    const cargoLock = `
[[package]]
name = "other"
version = "9.9.9"

[[package]]
name = "shoko"
version = "1.2.3"
`;
    expect(
      updateCargoLockVersion(cargoLock, null, 'shoko').previousEntries[0]
        ?.version,
    ).toBe('1.2.3');
    expect(() => updateCargoLockVersion(cargoLock, null, 'absent')).toThrow(
      /Expected exactly 1/,
    );

    const duplicateLock = `
[[package]]
name = "shoko"
version = "1.0.0"

[[package]]
name = "shoko"
version = "2.0.0"
`;
    expect(() => updateCargoLockVersion(duplicateLock, null, 'shoko')).toThrow(
      /Expected exactly 1/,
    );
  });

  it('.node-version・engines・@types/nodeの不正形式を拒否する', () => {
    expect(parseNodeVersionFile('26\n')).toBe(26);
    expect(() => parseNodeVersionFile('26\r\n')).toThrow(/LF/);
    expect(() => parseNodeVersionFile('v26\n')).toThrow(/positive integer/);
    expect(() => parseNodeVersionFile('0\n')).toThrow(/positive integer/);

    expect(extractMinimumMajorFromEngineRange('>=26.0.0')).toBe(26);
    expect(() => extractMinimumMajorFromEngineRange('^26.0.0')).toThrow(
      /Engine range/,
    );

    expect(extractSemverRangeMajor('^26.6.12')).toBe(26);
    expect(extractSemverRangeMajor('~26.1.0')).toBe(26);
    expect(extractSemverRangeMajor('26.0.0')).toBe(26);
    expect(() => extractSemverRangeMajor('>=26.0.0')).toThrow(
      /Dependency range/,
    );
  });

  it('ci.ymlのハードコード・指定漏れおよびREADMEの複数箇所ドリフトを検出できる', () => {
    const driftedCi = `
jobs:
  frontend:
    steps:
      - name: Setup Node.js
        uses: actions/setup-node@v7
        with:
          node-version: 22
  e2e:
    steps:
      - name: Setup Node.js without version-file
        uses: actions/setup-node@v7
        with:
          cache: npm
`;
    expect(extractCiSetupNodeSteps(driftedCi)).toEqual([
      {
        nodeVersionFiles: [],
        hasHardcodedNodeVersion: true,
      },
      {
        nodeVersionFiles: [],
        hasHardcodedNodeVersion: false,
      },
    ]);

    const driftedReadme = `
- Node.js (v26.0.0以上)
- npm (v11.0.0以上)
- Node.js (v22.0.0以上、LTS)
- Node.js (26.0.0以上)
- npm (v10.0.0 以上)
- pnpm (v9.0.0以上)
`;
    expect(extractReadmeRuntimeVersions(driftedReadme, 'Node.js')).toEqual([
      'v26.0.0',
      'v22.0.0',
      '26.0.0',
    ]);
    expect(extractReadmeRuntimeVersions(driftedReadme, 'npm')).toEqual([
      'v11.0.0',
      'v10.0.0',
    ]);
  });

  it('release.ymlの必須トリガー・ターゲット欠落・署名/Draft設定ドリフトを検出できる', () => {
    const validReleaseYaml = `
name: Release
on:
  push:
    tags:
      - 'v*'
  workflow_dispatch:
permissions:
  contents: read
jobs:
  prepare:
    outputs:
      app_version: \${{ steps.verify.outputs.app_version }}
      is_tag_release: \${{ steps.verify.outputs.is_tag_release }}
      release_id: \${{ steps.release.outputs.release_id }}
    steps:
      - name: Validate manifest versions and tag
        id: verify
        env:
          EVENT_NAME: \${{ github.event_name }}
          REF_TYPE: \${{ github.ref_type }}
          REF_NAME: \${{ github.ref_name }}
        run: node scripts/bump-version.mjs --verify --github-actions
      - name: Create release
        id: release
        if: steps.verify.outputs.is_tag_release == 'true'
        uses: actions/github-script@v9
        env:
          TAG_NAME: \${{ github.ref_name }}
          APP_VERSION: \${{ steps.verify.outputs.app_version }}
        with:
          script: |
            const { formatReleaseDownloadGuide } = await import(
              pathToFileURL(path.resolve('scripts/release-notes.mjs')).href,
            );
            const releaseBody = formatReleaseDownloadGuide(appVersion, {
              repository: \`\${context.repo.owner}/\${context.repo.repo}\`,
              tagName,
            });
            await github.rest.repos.createRelease({
              body: releaseBody,
              draft: true,
              generate_release_notes: true,
            });
  build:
    strategy:
      matrix:
        include:
          - label: windows-x64
            runs_on: windows-latest
            rust_target: x86_64-pc-windows-msvc
            expected_bundles: msi:_ja-JP.msi,nsis:-setup.exe
            artifact_glob: |
              src-tauri/target/x86_64-pc-windows-msvc/release/bundle/msi/*_ja-JP.msi
              src-tauri/target/x86_64-pc-windows-msvc/release/bundle/nsis/*-setup.exe
          - label: macos-arm64
            runs_on: macos-latest
            rust_target: aarch64-apple-darwin
          - label: macos-x64
            runs_on: macos-latest
            rust_target: x86_64-apple-darwin
          - label: linux-x64
            runs_on: ubuntu-24.04
            rust_target: x86_64-unknown-linux-gnu
    steps:
      - name: Rust cache
        uses: Swatinem/rust-cache@v2
        with:
          workspaces: src-tauri -> target
          key: \${{ matrix.label }}
      - name: Build
        uses: tauri-apps/tauri-action@v1
        env:
          NO_STRIP: "true"
          APPIMAGE_EXTRACT_AND_RUN: "1"
        with:
          releaseId: \${{ needs.prepare.outputs.release_id }}
          uploadUpdaterJson: false
          uploadUpdaterSignatures: false
      - name: Upload artifact
        if: needs.prepare.outputs.is_tag_release != 'true'
        uses: actions/upload-artifact@v7
`;
    expect(() => validateReleaseWorkflow(validReleaseYaml)).not.toThrow();

    expect(() =>
      validateReleaseWorkflow(
        validReleaseYaml.replace('workflow_dispatch:', ''),
      ),
    ).toThrow(/workflow_dispatch/);

    expect(() =>
      validateReleaseWorkflow(validReleaseYaml.replace("- 'v*'", "- 'app-*'")),
    ).toThrow(/v\*/);

    expect(() =>
      validateReleaseWorkflow(
        validReleaseYaml.replace(
          'permissions:\n  contents: read',
          'permissions: write-all',
        ),
      ),
    ).toThrow(/permissions/);

    expect(() =>
      validateReleaseWorkflow(
        validReleaseYaml.replace(
          'permissions:\n  contents: read',
          'permissions:\n  contents: read\n  packages: write',
        ),
      ),
    ).toThrow(/only "contents: read"/);

    expect(() =>
      validateReleaseWorkflow(
        validReleaseYaml.replace(
          '          - label: linux-x64\n            runs_on: ubuntu-24.04\n            rust_target: x86_64-unknown-linux-gnu\n',
          '',
        ),
      ),
    ).toThrow(/targets mismatch/);

    expect(() =>
      validateReleaseWorkflow(
        validReleaseYaml.replace(
          "        if: steps.verify.outputs.is_tag_release == 'true'\n",
          '',
        ),
      ),
    ).toThrow(/is_tag_release == 'true'/);

    expect(() =>
      validateReleaseWorkflow(
        validReleaseYaml.replace(
          `          APP_VERSION: \${{ steps.verify.outputs.app_version }}\n`,
          '',
        ),
      ),
    ).toThrow(/bind env APP_VERSION/);

    expect(() =>
      validateReleaseWorkflow(
        validReleaseYaml.replace(
          `          TAG_NAME: \${{ github.ref_name }}\n`,
          '',
        ),
      ),
    ).toThrow(/bind env TAG_NAME/);

    expect(() =>
      validateReleaseWorkflow(
        validReleaseYaml.replace(
          `        env:\n          TAG_NAME: \${{ github.ref_name }}\n          APP_VERSION: \${{ steps.verify.outputs.app_version }}\n        with:`,
          `        with:\n          TAG_NAME: \${{ github.ref_name }}\n          APP_VERSION: \${{ steps.verify.outputs.app_version }}`,
        ),
      ),
    ).toThrow(/bind env TAG_NAME/);

    expect(() =>
      validateReleaseWorkflow(
        validReleaseYaml.replace('        id: release\n', ''),
      ),
    ).toThrow(/id: release/);

    expect(() =>
      validateReleaseWorkflow(
        validReleaseYaml.replace(
          '      - name: Rust cache',
          '      - name: Extra script\n        uses: actions/github-script@v9\n      - name: Rust cache',
        ),
      ),
    ).toThrow(/inside the prepare job/);

    expect(() =>
      validateReleaseWorkflow(
        validReleaseYaml.replace(
          'scripts/release-notes.mjs',
          'scripts/missing.mjs',
        ),
      ),
    ).toThrow(/scripts\/release-notes\.mjs/);

    expect(() =>
      validateReleaseWorkflow(
        validReleaseYaml.replace('              body: releaseBody,\n', ''),
      ),
    ).toThrow(/body: releaseBody/);

    expect(() =>
      validateReleaseWorkflow(
        validReleaseYaml.replace(
          'generate_release_notes: true,',
          'generate_release_notes: false,',
        ),
      ),
    ).toThrow(/generate_release_notes: true/);

    expect(() =>
      validateReleaseWorkflow(
        validReleaseYaml.replace('        id: verify\n', ''),
      ),
    ).toThrow(/id: verify/);

    expect(() =>
      validateReleaseWorkflow(
        validReleaseYaml.replace(
          'run: node scripts/bump-version.mjs --verify --github-actions',
          'run: node --input-type=module',
        ),
      ),
    ).toThrow(/bump-version\.mjs --verify --github-actions/);

    expect(() =>
      validateReleaseWorkflow(
        validReleaseYaml.replace(
          `          EVENT_NAME: \${{ github.event_name }}\n`,
          '',
        ),
      ),
    ).toThrow(/EVENT_NAME/);

    expect(() =>
      validateReleaseWorkflow(
        validReleaseYaml.replace(
          `          REF_TYPE: \${{ github.ref_type }}\n`,
          '',
        ),
      ),
    ).toThrow(/REF_TYPE/);

    expect(() =>
      validateReleaseWorkflow(
        validReleaseYaml.replace(
          `          REF_NAME: \${{ github.ref_name }}\n`,
          '',
        ),
      ),
    ).toThrow(/REF_NAME/);

    expect(() =>
      validateReleaseWorkflow(
        validReleaseYaml.replace('        env:\n', '        with:\n'),
      ),
    ).toThrow(/bind env EVENT_NAME/);

    expect(() =>
      validateReleaseWorkflow(
        validReleaseYaml.replace(
          '        id: verify\n',
          "        id: verify\n        if: github.event_name == 'push'\n",
        ),
      ),
    ).toThrow(/without an if guard/);

    expect(() =>
      validateReleaseWorkflow(
        validReleaseYaml.replace(
          '    steps:\n      - name: Validate manifest versions and tag',
          '    steps:\n      - name: Install deps\n        run: npm ci\n      - name: Validate manifest versions and tag',
        ),
      ),
    ).toThrow(/not run npm ci/);

    expect(() =>
      validateReleaseWorkflow(
        validReleaseYaml.replace(
          `      app_version: \${{ steps.verify.outputs.app_version }}\n`,
          '',
        ),
      ),
    ).toThrow(/app_version/);

    expect(() =>
      validateReleaseWorkflow(
        validReleaseYaml.replace(
          `      is_tag_release: \${{ steps.verify.outputs.is_tag_release }}\n`,
          '',
        ),
      ),
    ).toThrow(/is_tag_release/);

    expect(() =>
      validateReleaseWorkflow(
        validReleaseYaml.replace(
          '      - name: Rust cache',
          '      - name: Misplaced verify\n        id: verify\n        run: node scripts/bump-version.mjs --verify --github-actions\n      - name: Rust cache',
        ),
      ),
    ).toThrow(/inside the prepare job/);

    expect(() =>
      validateReleaseWorkflow(
        validReleaseYaml.replace(
          '      - name: Create release',
          `      - name: Duplicate verify\n        id: verify\n        env:\n          EVENT_NAME: \${{ github.event_name }}\n          REF_TYPE: \${{ github.ref_type }}\n          REF_NAME: \${{ github.ref_name }}\n        run: node scripts/bump-version.mjs --verify --github-actions\n      - name: Create release`,
        ),
      ),
    ).toThrow(/exactly 1 id: verify/);

    expect(() =>
      validateReleaseWorkflow(
        validReleaseYaml.replace('draft: true,', 'draft: false,'),
      ),
    ).toThrow(/draft: true/);

    expect(() =>
      validateReleaseWorkflow(
        validReleaseYaml.replace(`          key: \${{ matrix.label }}\n`, ''),
      ),
    ).toThrow(/matrix\.label/);

    expect(() =>
      validateReleaseWorkflow(
        validReleaseYaml.replace(
          `          releaseId: \${{ needs.prepare.outputs.release_id }}`,
          `          releaseId: \${{ needs.prepare.outputs.release_id }}\n          tagName: v__VERSION__`,
        ),
      ),
    ).toThrow(/tagName/);

    expect(() =>
      validateReleaseWorkflow(
        validReleaseYaml.replace(
          `          releaseId: \${{ needs.prepare.outputs.release_id }}\n`,
          '',
        ),
      ),
    ).toThrow(/releaseId/);

    expect(() =>
      validateReleaseWorkflow(
        validReleaseYaml.replace(
          'uploadUpdaterJson: false',
          'uploadUpdaterJson: true',
        ),
      ),
    ).toThrow(/uploadUpdaterJson: false/);

    expect(() =>
      validateReleaseWorkflow(
        validReleaseYaml.replace(
          'uploadUpdaterSignatures: false',
          'uploadUpdaterSignatures: true',
        ),
      ),
    ).toThrow(/uploadUpdaterSignatures: false/);

    expect(() =>
      validateReleaseWorkflow(
        validReleaseYaml.replace('          NO_STRIP: "true"\n', ''),
      ),
    ).toThrow(/NO_STRIP/);

    expect(() =>
      validateReleaseWorkflow(
        validReleaseYaml.replace(
          "        if: needs.prepare.outputs.is_tag_release != 'true'\n",
          '',
        ),
      ),
    ).toThrow(/is_tag_release != 'true'/);

    expect(() =>
      validateReleaseWorkflow(
        validReleaseYaml.replace(
          'expected_bundles: msi:_ja-JP.msi,nsis:-setup.exe',
          'expected_bundles: msi:.msi,nsis:-setup.exe',
        ),
      ),
    ).toThrow(/msi:_ja-JP\.msi/);

    expect(() =>
      validateReleaseWorkflow(
        validReleaseYaml.replace(
          'expected_bundles: msi:_ja-JP.msi,nsis:-setup.exe',
          'expected_bundles: msi:_en-US.msi,nsis:-setup.exe',
        ),
      ),
    ).toThrow(/msi:_ja-JP\.msi/);

    expect(() =>
      validateReleaseWorkflow(
        validReleaseYaml.replace('bundle/msi/*_ja-JP.msi', 'bundle/msi/*.msi'),
      ),
    ).toThrow(/wildcard "\*\.msi"/);

    expect(() =>
      validateReleaseWorkflow(
        validReleaseYaml.replace(
          'expected_bundles: msi:_ja-JP.msi,nsis:-setup.exe',
          'expected_bundles: msi:_ja-JP.msi,msi:_en-US.msi,nsis:-setup.exe',
        ),
      ),
    ).toThrow(/msi:_ja-JP\.msi/);
  });

  it('ci.ymlの3ジョブ構成・Artifact連携・キャッシュ分離・custom-protocol手順ドリフトを検出できる', () => {
    const validCiYaml = `
name: CI
on:
  push:
    branches: [main]
  pull_request:
    branches: [main]
permissions:
  contents: read
jobs:
  frontend:
    name: Frontend (Lint, Test, Build)
    runs-on: ubuntu-latest
    steps:
      - name: Install dependencies
        run: npm ci
      - name: Lint and format check
        run: npm run check
      - name: Run tests
        run: npm test
      - name: Build
        run: npm run build
      - name: Upload frontend dist artifact
        uses: actions/upload-artifact@v7
        with:
          name: frontend-dist
          path: dist/
          include-hidden-files: true
          if-no-files-found: error
          retention-days: 1
  rust:
    name: Rust (fmt, clippy, test)
    runs-on: ubuntu-latest
    steps:
      - name: Check formatting
        run: cargo fmt --manifest-path src-tauri/Cargo.toml --check
      - name: Install Tauri v2 Linux dependencies
        uses: ./.github/actions/setup-tauri-linux-deps
      - name: Rust cache
        uses: Swatinem/rust-cache@v2
        with:
          workspaces: src-tauri -> target
          key: dev
      - name: Prepare frontendDist placeholder
        run: mkdir -p dist
      - name: Run Clippy
        run: cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
      - name: Run tests
        run: cargo test --manifest-path src-tauri/Cargo.toml
  integration:
    name: Integration (custom-protocol, dist)
    needs: [frontend, rust]
    runs-on: ubuntu-latest
    steps:
      - name: Install Tauri v2 Linux dependencies
        uses: ./.github/actions/setup-tauri-linux-deps
      - name: Rust cache
        uses: Swatinem/rust-cache@v2
        with:
          workspaces: src-tauri -> target
          key: custom-protocol
      - name: Download frontend dist artifact
        uses: actions/download-artifact@v8
        with:
          name: frontend-dist
          path: dist
      - name: Run Clippy (custom-protocol)
        run: cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets --features tauri/custom-protocol -- -D warnings
      - name: Run tests (custom-protocol)
        run: cargo test --manifest-path src-tauri/Cargo.toml --features tauri/custom-protocol
`;
    expect(() => validateCiWorkflow(validCiYaml)).not.toThrow();

    expect(() =>
      validateCiWorkflow(
        validCiYaml.replace('  push:\n    branches: [main]\n', ''),
      ),
    ).toThrow(/push to "main"/);
    expect(() =>
      validateCiWorkflow(
        validCiYaml.replace('  pull_request:\n    branches: [main]\n', ''),
      ),
    ).toThrow(/pull_request to "main"/);
    expect(() =>
      validateCiWorkflow(
        validCiYaml.replace(
          'permissions:\n  contents: read',
          'permissions:\n  contents: read\n  actions: read',
        ),
      ),
    ).toThrow(/only "contents: read"/);
    expect(() =>
      validateCiWorkflow(
        validCiYaml.replace(
          '    name: Integration (custom-protocol, dist)',
          '    name: Wrong Name',
        ),
      ),
    ).toThrow(/Integration \(custom-protocol, dist\)/);
    expect(() =>
      validateCiWorkflow(
        validCiYaml.replace(
          '    name: Rust (fmt, clippy, test)\n    runs-on: ubuntu-latest',
          '    name: Rust (fmt, clippy, test)\n    needs: [frontend]\n    runs-on: ubuntu-latest',
        ),
      ),
    ).toThrow(/without needs/);
    expect(() =>
      validateCiWorkflow(
        validCiYaml.replace('needs: [frontend, rust]', 'needs: [frontend]'),
      ),
    ).toThrow(/needs: \[frontend, rust\]/);
    expect(() =>
      validateCiWorkflow(
        validCiYaml.replace(
          'name: frontend-dist\n          path: dist/',
          'name: wrong\n          path: dist/',
        ),
      ),
    ).toThrow(/upload-artifact config mismatch/);
    expect(() =>
      validateCiWorkflow(
        validCiYaml.replace(
          'include-hidden-files: true',
          'include-hidden-files: false',
        ),
      ),
    ).toThrow(/upload-artifact config mismatch/);
    expect(() =>
      validateCiWorkflow(
        validCiYaml.replace('run: mkdir -p dist', 'run: echo skipped'),
      ),
    ).toThrow(/mkdir -p dist/);
    expect(() =>
      validateCiWorkflow(
        validCiYaml.replace('key: custom-protocol', 'key: dev'),
      ),
    ).toThrow(/distinct Swatinem\/rust-cache keys/);
    expect(() =>
      validateCiWorkflow(
        validCiYaml.replace(
          '      - name: Download frontend dist artifact\n        uses: actions/download-artifact@v8\n        with:\n          name: frontend-dist\n          path: dist\n',
          '',
        ),
      ),
    ).toThrow(/download frontend-dist/);
    expect(() =>
      validateCiWorkflow(
        validCiYaml.replace(
          '      - name: Run Clippy (custom-protocol)\n        run: cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets --features tauri/custom-protocol -- -D warnings\n      - name: Run tests (custom-protocol)\n        run: cargo test --manifest-path src-tauri/Cargo.toml --features tauri/custom-protocol\n',
          '      - name: Run Clippy (custom-protocol)\n        run: cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings\n',
        ),
      ),
    ).toThrow(/custom-protocol clippy and test/);
    expect(() =>
      validateCiWorkflow(
        validCiYaml.replace(
          '      - name: Install Tauri v2 Linux dependencies\n        uses: ./.github/actions/setup-tauri-linux-deps\n',
          '',
        ),
      ),
    ).toThrow(/setup-tauri-linux-deps/);
    expect(() =>
      validateCiWorkflow(
        validCiYaml.replace(
          '      - name: Rust cache\n        uses: Swatinem/rust-cache@v2\n        with:\n          workspaces: src-tauri -> target\n          key: custom-protocol\n',
          '      - name: Placeholder\n        run: mkdir -p dist\n      - name: Rust cache\n        uses: Swatinem/rust-cache@v2\n        with:\n          workspaces: src-tauri -> target\n          key: custom-protocol\n',
        ),
      ),
    ).toThrow(/must not use mkdir -p dist/);
  });

  it('WiX upgradeCode導出・LICENSE著作権抽出・Cargo配列抽出ヘルパーが正しく動作し異常系を検出する', () => {
    expect(deriveTauriDefaultWixUpgradeCode('shoko')).toBe(
      '2304231c-c1bb-57cb-aaf6-e4752e79090f',
    );
    expect(deriveTauriDefaultWixUpgradeCode('other-app')).not.toBe(
      '2304231c-c1bb-57cb-aaf6-e4752e79090f',
    );

    expect(
      extractLicenseCopyrightLine(
        'MIT License\n\nCopyright (c) 2025 walk8243\n\nPermission...',
      ),
    ).toBe('Copyright (c) 2025 walk8243');
    expect(() => extractLicenseCopyrightLine('MIT License\n')).toThrow(
      /Expected exactly 1 Copyright line/,
    );
    expect(() =>
      extractLicenseCopyrightLine(
        'Copyright (c) 2025 walk8243\nCopyright (c) 2026 other\n',
      ),
    ).toThrow(/Expected exactly 1 Copyright line/);

    const cargoToml = `
[package]
name = "shoko"
authors = ["walk8243 <walk8243@gmail.com>"]

[dependencies]
authors = ["ignored"]
`;
    expect(extractCargoPackageStringArrayField(cargoToml, 'authors')).toEqual([
      'walk8243 <walk8243@gmail.com>',
    ]);
    expect(() =>
      extractCargoPackageStringArrayField(cargoToml, 'missing'),
    ).toThrow(/missing array field/);
    expect(() =>
      extractCargoPackageStringArrayField(
        '[package]\nauthors = [123]\n',
        'authors',
      ),
    ).toThrow(/non-string entry/);
  });
});
