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

  it('ci.ymlとREADME.mdのNode.js/npm定義が単一情報源と整合している', () => {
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
});
