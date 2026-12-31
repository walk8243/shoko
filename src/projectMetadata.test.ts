import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(TEST_DIR, '..');

interface PackageManifest {
  readonly name: string;
  readonly version: string;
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

interface TauriConfigManifest {
  readonly productName: string;
  readonly version: string;
}

interface CiSetupNodeStep {
  readonly nodeVersionFiles: readonly string[];
  readonly hasHardcodedNodeVersion: boolean;
}

function readUtf8(relativePath: string): string {
  return fs.readFileSync(path.join(ROOT_DIR, relativePath), 'utf8');
}

function isStrictSemver(version: string): boolean {
  return /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version);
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

function extractCargoLockPackageVersion(
  cargoLock: string,
  packageName: string,
): string {
  const matchedVersions: string[] = [];
  let inPackageBlock = false;
  let currentName: string | undefined;
  let currentVersion: string | undefined;

  const flushBlock = () => {
    if (inPackageBlock && currentName === packageName) {
      if (currentVersion === undefined) {
        throw new Error(
          `Cargo.lock [[package]] "${packageName}" is missing version`,
        );
      }
      matchedVersions.push(currentVersion);
    }
    currentName = undefined;
    currentVersion = undefined;
  };

  for (const rawLine of cargoLock.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.length === 0 || line.startsWith('#')) {
      continue;
    }
    if (line.startsWith('[')) {
      flushBlock();
      inPackageBlock = line === '[[package]]';
      continue;
    }
    if (!inPackageBlock) {
      continue;
    }
    const nameMatch = /^name\s*=\s*"([^"]*)"\s*$/.exec(line);
    if (nameMatch?.[1] !== undefined) {
      currentName = nameMatch[1];
      continue;
    }
    const versionMatch = /^version\s*=\s*"([^"]*)"\s*$/.exec(line);
    if (versionMatch?.[1] !== undefined) {
      currentVersion = versionMatch[1];
    }
  }
  flushBlock();

  if (matchedVersions.length !== 1) {
    throw new Error(
      `Expected exactly 1 Cargo.lock entry for "${packageName}", found ${matchedVersions.length}`,
    );
  }
  const version = matchedVersions[0];
  if (version === undefined) {
    throw new Error(`Cargo.lock entry for "${packageName}" has no version`);
  }
  return version;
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
}

const REQUIRED_RELEASE_TARGETS: readonly ReleaseMatrixTarget[] = [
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
  let current: { label?: string; runsOn?: string; rustTarget?: string } = {};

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
      });
    }
    current = {};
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
    }
  }
  flushItem();

  return targets;
}

function validateReleaseWorkflow(releaseYaml: string): void {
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

  // 4. Draft リリース作成ポリシーの検証
  if (!/^\s*draft:\s*true\s*(?:,)?\s*(?:#.*)?$/m.test(releaseYaml)) {
    throw new Error('release.yml must create GitHub Releases with draft: true');
  }
  if (/^\s*draft:\s*false\s*(?:,)?\s*(?:#.*)?$/m.test(releaseYaml)) {
    throw new Error('release.yml must not hardcode draft: false');
  }

  // 5. 各ステップのガード・キャッシュ分離・署名/アップデータ無効化・Linux AppImage環境変数の検証
  let stepIndent: number | undefined;
  let stepLines: string[] = [];
  let hasGatedReleaseScript = false;
  let hasValidTauriActionStep = false;
  let hasMatrixKeyedRustCache = false;
  let hasGatedUploadArtifact = false;

  const flushStep = () => {
    if (stepLines.length === 0) {
      return;
    }

    const usesGithubScript = stepLines.some((line) =>
      /^\s*(?:-\s+)?uses:\s*['"]?actions\/github-script@/.test(line),
    );
    if (usesGithubScript) {
      const hasTagOnlyGuard = stepLines.some((line) =>
        /^\s*(?:-\s+)?if:\s*['"]?steps\.verify\.outputs\.is_tag_release\s*==\s*'true'['"]?\s*(?:#.*)?$/.test(
          line,
        ),
      );
      if (!hasTagOnlyGuard) {
        throw new Error(
          "release.yml must gate actions/github-script Draft Release creation with if: steps.verify.outputs.is_tag_release == 'true'",
        );
      }
      hasGatedReleaseScript = true;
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

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (trimmed.length === 0 || trimmed.startsWith('#')) {
      continue;
    }
    const indent = getYamlIndent(rawLine);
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

  if (!hasGatedReleaseScript) {
    throw new Error(
      'release.yml must define a tag-gated actions/github-script step for single Draft Release creation',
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
    const cargoLock = readUtf8('src-tauri/Cargo.lock');

    const rootLockPackage = packageLock.packages[''];
    expect(rootLockPackage).toBeDefined();

    const versions: Record<string, string | undefined> = {
      'package.json': packageJson.version,
      'package-lock.json (top-level)': packageLock.version,
      'package-lock.json (packages[""])': rootLockPackage?.version,
      'src-tauri/tauri.conf.json': tauriConf.version,
      'src-tauri/Cargo.toml': extractCargoPackageStringField(
        cargoToml,
        'version',
      ),
      'src-tauri/Cargo.lock': extractCargoLockPackageVersion(
        cargoLock,
        'shoko',
      ),
    };

    const expectedVersion = packageJson.version;
    expect(isStrictSemver(expectedVersion)).toBe(true);
    for (const [source, version] of Object.entries(versions)) {
      expect(version, source).toBe(expectedVersion);
    }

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
    expect(extractCargoLockPackageVersion(cargoLock, 'shoko')).toBe('1.2.3');
    expect(() => extractCargoLockPackageVersion(cargoLock, 'absent')).toThrow(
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
    expect(() =>
      extractCargoLockPackageVersion(duplicateLock, 'shoko'),
    ).toThrow(/Expected exactly 1/);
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
    steps:
      - name: Create release
        if: steps.verify.outputs.is_tag_release == 'true'
        uses: actions/github-script@v9
        with:
          script: |
            await github.rest.repos.createRelease({
              draft: true,
            });
  build:
    strategy:
      matrix:
        include:
          - label: windows-x64
            runs_on: windows-latest
            rust_target: x86_64-pc-windows-msvc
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
  });
});
