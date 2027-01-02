export type RelativeBumpKind = 'major' | 'minor' | 'patch';

export interface ParsedSemver {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
  readonly version: string;
}

export type ParsedCliTarget =
  | {
      readonly kind: 'relative';
      readonly bump: RelativeBumpKind;
    }
  | {
      readonly kind: 'explicit';
      readonly version: string;
    };

export interface ParsedCliArgs {
  readonly help: boolean;
  readonly dryRun: boolean;
  readonly verify: boolean;
  readonly tag: string | null;
  readonly githubActions: boolean;
  readonly target: ParsedCliTarget | null;
}

export interface JsonManifestSpec {
  readonly relativePath: string;
  readonly nameField: 'name' | 'productName';
  readonly expectedName: string;
  readonly requireLockRootPackage: boolean;
}

export interface VersionLocationEntry {
  readonly location: string;
  readonly version: string;
}

export interface ManifestUpdateResult {
  readonly relativePath: string;
  readonly previousEntries: readonly VersionLocationEntry[];
  readonly updatedText: string;
  readonly changed: boolean;
}

export interface WorkspaceManifestSummary {
  readonly relativePath: string;
  readonly previousEntries: readonly VersionLocationEntry[];
  readonly nextVersion: string;
  readonly changed: boolean;
}

export type WriteFileFn = (
  filePath: string,
  data: string,
  encoding: BufferEncoding,
) => void;

export interface BumpWorkspaceOptions {
  readonly rootDir?: string | undefined;
  readonly target: string;
  readonly dryRun?: boolean | undefined;
  readonly writeFileImpl?: WriteFileFn | undefined;
}

export interface BumpWorkspaceResult {
  readonly rootDir: string;
  readonly targetVersion: string;
  readonly dryRun: boolean;
  readonly changedFiles: readonly string[];
  readonly results: readonly WorkspaceManifestSummary[];
}

export interface VerifyWorkspaceOptions {
  readonly rootDir?: string | undefined;
  readonly tag?: string | undefined;
  readonly githubActions?: boolean | undefined;
  readonly env?: Readonly<Record<string, string | undefined>> | undefined;
}

export interface VerifyWorkspaceResult {
  readonly rootDir: string;
  readonly version: string;
  readonly entries: readonly VersionLocationEntry[];
  readonly verifiedTag: string | null;
  readonly isTagRelease: boolean | null;
}

export interface RunCliIo {
  readonly rootDir?: string | undefined;
  readonly env?: Readonly<Record<string, string | undefined>> | undefined;
  readonly stdout?: ((message: string) => void) | undefined;
  readonly stderr?: ((message: string) => void) | undefined;
}

export const EXPECTED_PACKAGE_NAME: 'shoko';
export const WIX_MAX_MAJOR: 255;
export const WIX_MAX_MINOR: 255;
export const WIX_MAX_PATCH: 65535;
export const RELATIVE_BUMP_KINDS: readonly RelativeBumpKind[];
export const MANIFEST_PATHS: readonly string[];

export function parseStrictSemver(
  version: unknown,
  label?: string,
): ParsedSemver;

export function computeRelativeVersion(
  currentVersion: string,
  bumpKind: RelativeBumpKind,
): string;

export function parseCliArgs(argv: readonly string[]): ParsedCliArgs;

export function updateJsonManifestVersion(
  rawText: string,
  spec: JsonManifestSpec,
  targetVersion: string | null,
): ManifestUpdateResult;

export function updateCargoTomlVersion(
  rawText: string,
  targetVersion: string | null,
  expectedName?: string,
): ManifestUpdateResult;

export function updateCargoLockVersion(
  rawText: string,
  targetVersion: string | null,
  expectedName?: string,
): ManifestUpdateResult;

export function bumpWorkspaceVersion(
  options: BumpWorkspaceOptions,
): BumpWorkspaceResult;

export function verifyWorkspaceVersion(
  options?: VerifyWorkspaceOptions,
): VerifyWorkspaceResult;

export function runCli(argv: readonly string[], io?: RunCliIo): number;
