import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT_DIR = path.resolve(__dirname, '..');

export const EXPECTED_PACKAGE_NAME = 'shoko';
export const WIX_MAX_MAJOR = 255;
export const WIX_MAX_MINOR = 255;
export const WIX_MAX_PATCH = 65535;
export const RELATIVE_BUMP_KINDS = ['major', 'minor', 'patch'];

const STRICT_SEMVER_PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

const JSON_MANIFEST_SPECS = [
  {
    relativePath: 'package.json',
    nameField: 'name',
    expectedName: EXPECTED_PACKAGE_NAME,
    requireLockRootPackage: false,
  },
  {
    relativePath: 'package-lock.json',
    nameField: 'name',
    expectedName: EXPECTED_PACKAGE_NAME,
    requireLockRootPackage: true,
  },
  {
    relativePath: 'src-tauri/tauri.conf.json',
    nameField: 'productName',
    expectedName: EXPECTED_PACKAGE_NAME,
    requireLockRootPackage: false,
  },
];

export const MANIFEST_PATHS = [
  'package.json',
  'package-lock.json',
  'src-tauri/tauri.conf.json',
  'src-tauri/Cargo.toml',
  'src-tauri/Cargo.lock',
];

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isRelativeBumpKind(value) {
  return value === 'major' || value === 'minor' || value === 'patch';
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function toErrorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Validate a strict MAJOR.MINOR.PATCH version string and enforce
 * Windows WiX MSI ProductVersion bounds (<= 255.255.65535).
 */
export function parseStrictSemver(version, label = 'version') {
  if (typeof version !== 'string' || !STRICT_SEMVER_PATTERN.test(version)) {
    throw new Error(
      `Invalid strict SemVer for ${label}: ${JSON.stringify(version)}. Expected MAJOR.MINOR.PATCH without "v" prefix, leading zeros, pre-release, or build metadata.`,
    );
  }

  const parts = version.split('.');
  const major = Number.parseInt(parts[0] ?? '', 10);
  const minor = Number.parseInt(parts[1] ?? '', 10);
  const patch = Number.parseInt(parts[2] ?? '', 10);

  if (
    !Number.isSafeInteger(major) ||
    !Number.isSafeInteger(minor) ||
    !Number.isSafeInteger(patch)
  ) {
    throw new Error(`SemVer component is not a safe integer: ${version}`);
  }

  if (
    major < 0 ||
    major > WIX_MAX_MAJOR ||
    minor < 0 ||
    minor > WIX_MAX_MINOR ||
    patch < 0 ||
    patch > WIX_MAX_PATCH
  ) {
    throw new Error(
      `Version ${version} for ${label} exceeds Windows WiX MSI ProductVersion limits (max ${WIX_MAX_MAJOR}.${WIX_MAX_MINOR}.${WIX_MAX_PATCH}).`,
    );
  }

  return {
    major,
    minor,
    patch,
    version: `${major}.${minor}.${patch}`,
  };
}

export function computeRelativeVersion(currentVersion, bumpKind) {
  const parsed = parseStrictSemver(currentVersion, 'current version');
  let nextRaw;
  if (bumpKind === 'major') {
    nextRaw = `${parsed.major + 1}.0.0`;
  } else if (bumpKind === 'minor') {
    nextRaw = `${parsed.major}.${parsed.minor + 1}.0`;
  } else if (bumpKind === 'patch') {
    nextRaw = `${parsed.major}.${parsed.minor}.${parsed.patch + 1}`;
  } else {
    throw new Error(
      `Invalid bump kind: ${JSON.stringify(bumpKind)}. Expected one of: ${RELATIVE_BUMP_KINDS.join(', ')}.`,
    );
  }
  return parseStrictSemver(nextRaw, `bumped ${bumpKind} version`).version;
}

export function parseCliArgs(argv) {
  let help = false;
  let dryRun = false;
  const positional = [];

  for (const arg of argv) {
    if (arg === '--help' || arg === '-h') {
      help = true;
    } else if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg.startsWith('-')) {
      throw new Error(`Unknown option: ${arg}`);
    } else {
      positional.push(arg);
    }
  }

  if (help) {
    return {
      help: true,
      dryRun,
      target: null,
    };
  }

  if (positional.length === 0) {
    throw new Error(
      'Missing version argument. Expected <x.y.z | major | minor | patch>.',
    );
  }

  if (positional.length > 1) {
    throw new Error(
      `Unexpected extra argument(s): ${positional.slice(1).join(' ')}`,
    );
  }

  const rawTarget = positional[0];
  if (rawTarget === undefined) {
    throw new Error(
      'Missing version argument. Expected <x.y.z | major | minor | patch>.',
    );
  }

  if (isRelativeBumpKind(rawTarget)) {
    return {
      help: false,
      dryRun,
      target: {
        kind: 'relative',
        bump: rawTarget,
      },
    };
  }

  const parsed = parseStrictSemver(rawTarget, 'target version');
  return {
    help: false,
    dryRun,
    target: {
      kind: 'explicit',
      version: parsed.version,
    },
  };
}

function isJsonWhitespace(ch) {
  return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r';
}

function pathMatches(currentPath, targetPath) {
  if (currentPath.length !== targetPath.length) {
    return false;
  }
  for (let i = 0; i < currentPath.length; i++) {
    if (currentPath[i] !== targetPath[i]) {
      return false;
    }
  }
  return true;
}

/**
 * Recursive-descent RFC 8259 JSON token scanner that records exact source spans
 * for values located at specified object-key paths without reformatting the file.
 */
function scanJsonValueSpans(rawText, filePath, targetPaths) {
  let pos = 0;
  const len = rawText.length;
  const matches = new Map(targetPaths.map((p) => [p.join('\0'), []]));
  const currentPath = [];

  const fail = (message) => {
    throw new Error(
      `Invalid JSON structure in ${filePath}: ${message} at offset ${pos}`,
    );
  };

  const skipWhitespace = () => {
    while (pos < len && isJsonWhitespace(rawText[pos])) {
      pos++;
    }
  };

  const scanString = () => {
    const start = pos;
    if (rawText[pos] !== '"') {
      fail('expected string');
    }
    pos++;
    while (pos < len) {
      const ch = rawText[pos];
      if (ch === '\\') {
        pos += 2;
        continue;
      }
      if (ch === '"') {
        pos++;
        const raw = rawText.slice(start, pos);
        const value = JSON.parse(raw);
        return { type: 'string', start, end: pos, value };
      }
      pos++;
    }
    fail('unterminated string literal');
  };

  const scanNumber = () => {
    const start = pos;
    if (rawText[pos] === '-') {
      pos++;
    }
    while (pos < len && rawText[pos] >= '0' && rawText[pos] <= '9') {
      pos++;
    }
    if (rawText[pos] === '.') {
      pos++;
      while (pos < len && rawText[pos] >= '0' && rawText[pos] <= '9') {
        pos++;
      }
    }
    if (rawText[pos] === 'e' || rawText[pos] === 'E') {
      pos++;
      if (rawText[pos] === '+' || rawText[pos] === '-') {
        pos++;
      }
      while (pos < len && rawText[pos] >= '0' && rawText[pos] <= '9') {
        pos++;
      }
    }
    return { type: 'number', start, end: pos };
  };

  const scanLiteral = (literal, type) => {
    const start = pos;
    if (!rawText.startsWith(literal, pos)) {
      fail(`expected ${literal}`);
    }
    pos += literal.length;
    return { type, start, end: pos };
  };

  const recordIfMatched = (span) => {
    for (const targetPath of targetPaths) {
      if (pathMatches(currentPath, targetPath)) {
        const list = matches.get(targetPath.join('\0'));
        if (list) {
          list.push(span);
        }
      }
    }
  };

  const scanValue = () => {
    skipWhitespace();
    const ch = rawText[pos];
    if (ch === undefined) {
      fail('unexpected end of JSON input');
    }

    let span;
    if (ch === '{') {
      span = scanObject();
    } else if (ch === '[') {
      span = scanArray();
    } else if (ch === '"') {
      span = scanString();
    } else if (ch === 't') {
      span = scanLiteral('true', 'boolean');
    } else if (ch === 'f') {
      span = scanLiteral('false', 'boolean');
    } else if (ch === 'n') {
      span = scanLiteral('null', 'null');
    } else if (ch === '-' || (ch >= '0' && ch <= '9')) {
      span = scanNumber();
    } else {
      fail(`unexpected character ${JSON.stringify(ch)}`);
    }

    recordIfMatched(span);
    return span;
  };

  const scanObject = () => {
    const start = pos;
    pos++; // skip '{'
    skipWhitespace();
    if (rawText[pos] === '}') {
      pos++;
      return { type: 'object', start, end: pos };
    }

    while (pos < len) {
      skipWhitespace();
      const keyToken = scanString();
      skipWhitespace();
      if (rawText[pos] !== ':') {
        fail('expected ":" after object key');
      }
      pos++;
      currentPath.push(keyToken.value);
      scanValue();
      currentPath.pop();
      skipWhitespace();
      const next = rawText[pos];
      if (next === '}') {
        pos++;
        return { type: 'object', start, end: pos };
      }
      if (next !== ',') {
        fail('expected "," or "}" in object');
      }
      pos++;
    }
    fail('unterminated object');
  };

  const scanArray = () => {
    const start = pos;
    pos++; // skip '['
    skipWhitespace();
    if (rawText[pos] === ']') {
      pos++;
      return { type: 'array', start, end: pos };
    }

    let index = 0;
    while (pos < len) {
      currentPath.push(index);
      scanValue();
      currentPath.pop();
      index++;
      skipWhitespace();
      const next = rawText[pos];
      if (next === ']') {
        pos++;
        return { type: 'array', start, end: pos };
      }
      if (next !== ',') {
        fail('expected "," or "]" in array');
      }
      pos++;
    }
    fail('unterminated array');
  };

  scanValue();
  skipWhitespace();
  if (pos !== len) {
    fail('unexpected trailing content');
  }

  return matches;
}

function applySpanReplacements(rawText, replacements) {
  const sorted = [...replacements].sort((a, b) => b.start - a.start);
  let output = rawText;
  for (const item of sorted) {
    output =
      output.slice(0, item.start) + item.replacement + output.slice(item.end);
  }
  return output;
}

export function updateJsonManifestVersion(rawText, spec, targetVersion) {
  const filePath = spec.relativePath;
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch (error) {
    throw new Error(
      `Failed to parse ${filePath} as JSON: ${toErrorMessage(error)}`,
    );
  }

  if (!isPlainObject(parsed)) {
    throw new Error(`${filePath} root must be a JSON object.`);
  }

  const actualName = parsed[spec.nameField];
  if (actualName !== spec.expectedName) {
    throw new Error(
      `${filePath} ${spec.nameField} mismatch: expected "${spec.expectedName}", got ${JSON.stringify(actualName)}.`,
    );
  }

  const currentVersion = parsed.version;
  if (typeof currentVersion !== 'string' || currentVersion.length === 0) {
    throw new Error(
      `${filePath} must define a non-empty string "version" field.`,
    );
  }

  const targetPaths = [['version']];
  const previousEntries = [
    {
      location: filePath,
      version: currentVersion,
    },
  ];

  if (spec.requireLockRootPackage) {
    const packages = parsed.packages;
    if (!isPlainObject(packages)) {
      throw new Error(`${filePath} must define a "packages" object.`);
    }
    const rootPackage = packages[''];
    if (!isPlainObject(rootPackage)) {
      throw new Error(`${filePath} must define a packages[""] object.`);
    }
    if (rootPackage.name !== spec.expectedName) {
      throw new Error(
        `${filePath} packages[""].name mismatch: expected "${spec.expectedName}", got ${JSON.stringify(rootPackage.name)}.`,
      );
    }
    if (
      typeof rootPackage.version !== 'string' ||
      rootPackage.version.length === 0
    ) {
      throw new Error(
        `${filePath} must define a non-empty string packages[""].version field.`,
      );
    }
    targetPaths.push(['packages', '', 'version']);
    previousEntries.push({
      location: `${filePath} (packages[""])`,
      version: rootPackage.version,
    });
  }

  const matchedByPath = scanJsonValueSpans(rawText, filePath, targetPaths);
  const replacements = [];

  for (const targetPath of targetPaths) {
    const pathLabel = targetPath.join('.');
    const spans = matchedByPath.get(targetPath.join('\0')) ?? [];
    if (spans.length !== 1) {
      throw new Error(
        `Expected exactly 1 "${pathLabel}" field in ${filePath}, found ${spans.length}.`,
      );
    }
    const span = spans[0];
    if (span?.type !== 'string') {
      throw new Error(
        `Field "${pathLabel}" in ${filePath} must be a JSON string literal.`,
      );
    }
    if (targetVersion !== null) {
      replacements.push({
        start: span.start,
        end: span.end,
        replacement: JSON.stringify(targetVersion),
      });
    }
  }

  if (targetVersion === null) {
    return {
      relativePath: filePath,
      previousEntries,
      updatedText: rawText,
      changed: false,
    };
  }

  const validatedTarget = parseStrictSemver(
    targetVersion,
    'target version',
  ).version;
  const updatedText = applySpanReplacements(rawText, replacements);

  // Re-parse and verify no unrelated JSON property changed.
  const reparsed = JSON.parse(updatedText);
  const expected = structuredClone(parsed);
  expected.version = validatedTarget;
  if (spec.requireLockRootPackage) {
    expected.packages[''].version = validatedTarget;
  }
  if (!isDeepStrictEqual(reparsed, expected)) {
    throw new Error(
      `Integrity verification failed after updating ${filePath}: unexpected JSON mutation detected.`,
    );
  }

  return {
    relativePath: filePath,
    previousEntries,
    updatedText,
    changed: updatedText !== rawText,
  };
}

/**
 * Split raw text into line records preserving original line endings and exact offsets.
 */
function splitLinesWithOffsets(rawText) {
  const lines = [];
  let offset = 0;
  let lineNumber = 1;
  while (offset < rawText.length) {
    const lfIndex = rawText.indexOf('\n', offset);
    if (lfIndex === -1) {
      lines.push({
        lineNumber,
        start: offset,
        content: rawText.slice(offset),
        eol: '',
      });
      break;
    }
    const hasCr = lfIndex > offset && rawText[lfIndex - 1] === '\r';
    const contentEnd = hasCr ? lfIndex - 1 : lfIndex;
    lines.push({
      lineNumber,
      start: offset,
      content: rawText.slice(offset, contentEnd),
      eol: hasCr ? '\r\n' : '\n',
    });
    offset = lfIndex + 1;
    lineNumber++;
  }
  return lines;
}

/**
 * Track TOML multiline string delimiters (""" and ''') so embedded lines
 * are never misinterpreted as section headers or key assignments.
 */
function createMultilineStringTracker() {
  let state = null; // null | '"""' | "'''"

  return (lineContent) => {
    const startedInside = state !== null;
    let i = 0;
    while (i < lineContent.length) {
      const ch = lineContent[i];
      if (state === null) {
        if (ch === '#') {
          break;
        }
        if (lineContent.startsWith('"""', i)) {
          state = '"""';
          i += 3;
          continue;
        }
        if (lineContent.startsWith("'''", i)) {
          state = "'''";
          i += 3;
          continue;
        }
        if (ch === '"') {
          i++;
          while (i < lineContent.length) {
            if (lineContent[i] === '\\') {
              i += 2;
              continue;
            }
            if (lineContent[i] === '"') {
              i++;
              break;
            }
            i++;
          }
          continue;
        }
        if (ch === "'") {
          i++;
          while (i < lineContent.length && lineContent[i] !== "'") {
            i++;
          }
          i++;
          continue;
        }
        i++;
      } else if (state === '"""') {
        if (ch === '\\') {
          i += 2;
          continue;
        }
        if (lineContent.startsWith('"""', i)) {
          state = null;
          i += 3;
          continue;
        }
        i++;
      } else {
        if (lineContent.startsWith("'''", i)) {
          state = null;
          i += 3;
          continue;
        }
        i++;
      }
    }
    return startedInside;
  };
}

function parseTomlHeader(lineContent) {
  const trimmed = lineContent.trim();
  const arrayMatch = /^\[\[([^[\]#]+)\]\]\s*(?:#.*)?$/.exec(trimmed);
  if (arrayMatch?.[1] !== undefined) {
    return {
      isArray: true,
      name: arrayMatch[1].trim(),
    };
  }
  const tableMatch = /^\[([^[\]#]+)\]\s*(?:#.*)?$/.exec(trimmed);
  if (tableMatch?.[1] !== undefined) {
    return {
      isArray: false,
      name: tableMatch[1].trim(),
    };
  }
  return null;
}

function parseTomlKeyAssignment(line, filePath, targetKey) {
  const escapedKey = escapeRegExp(targetKey);
  const anyAssignmentPattern = new RegExp(
    `^\\s*(?:${escapedKey}|"${escapedKey}"|'${escapedKey}')(?:\\.[A-Za-z0-9_-]+)*\\s*=`,
  );
  if (!anyAssignmentPattern.test(line.content)) {
    return null;
  }

  const strictPattern = new RegExp(
    `^(\\s*${escapedKey}\\s*=\\s*")((?:[^"\\\\]|\\\\.)*)(")(?:\\s*(?:#.*)?)?$`,
  );
  const match = strictPattern.exec(line.content);
  if (!match || match[1] === undefined || match[2] === undefined) {
    throw new Error(
      `Unsupported or non-string "${targetKey}" assignment in ${filePath} (line ${line.lineNumber}): ${line.content.trim()}`,
    );
  }

  const rawInnerValue = match[2];
  if (rawInnerValue.includes('\\')) {
    throw new Error(
      `Escaped characters are not supported in "${targetKey}" in ${filePath} (line ${line.lineNumber}): ${line.content.trim()}`,
    );
  }

  const valueStart = line.start + match[1].length;
  return {
    lineNumber: line.lineNumber,
    value: rawInnerValue,
    start: valueStart,
    end: valueStart + rawInnerValue.length,
  };
}

function verifyOnlyTargetLineChanged(
  rawText,
  updatedText,
  targetLineNumber,
  filePath,
) {
  const beforeLines = splitLinesWithOffsets(rawText);
  const afterLines = splitLinesWithOffsets(updatedText);
  if (beforeLines.length !== afterLines.length) {
    throw new Error(
      `Integrity verification failed for ${filePath}: line count changed.`,
    );
  }
  for (let i = 0; i < beforeLines.length; i++) {
    const before = beforeLines[i];
    const after = afterLines[i];
    if (!before || !after) {
      throw new Error(
        `Integrity verification failed for ${filePath}: missing line.`,
      );
    }
    if (before.eol !== after.eol) {
      throw new Error(
        `Integrity verification failed for ${filePath}: line ending changed at line ${before.lineNumber}.`,
      );
    }
    if (
      before.lineNumber !== targetLineNumber &&
      before.content !== after.content
    ) {
      throw new Error(
        `Integrity verification failed for ${filePath}: unexpected edit at line ${before.lineNumber}.`,
      );
    }
  }
}

function inspectCargoToml(rawText, filePath, expectedName) {
  const lines = splitLinesWithOffsets(rawText);
  const isInsideMultiline = createMultilineStringTracker();
  let packageSectionCount = 0;
  let inPackageSection = false;
  const nameAssignments = [];
  const versionAssignments = [];

  for (const line of lines) {
    const startedInside = isInsideMultiline(line.content);
    if (startedInside) {
      continue;
    }
    const trimmed = line.content.trim();
    if (trimmed.length === 0 || trimmed.startsWith('#')) {
      continue;
    }
    const header = parseTomlHeader(line.content);
    if (header !== null) {
      if (!header.isArray && header.name === 'package') {
        packageSectionCount++;
        inPackageSection = true;
      } else {
        inPackageSection = false;
      }
      continue;
    }
    if (!inPackageSection) {
      continue;
    }

    const nameMatch = parseTomlKeyAssignment(line, filePath, 'name');
    if (nameMatch !== null) {
      nameAssignments.push(nameMatch);
    }
    const versionMatch = parseTomlKeyAssignment(line, filePath, 'version');
    if (versionMatch !== null) {
      versionAssignments.push(versionMatch);
    }
  }

  if (packageSectionCount !== 1) {
    throw new Error(
      `Expected exactly 1 [package] section in ${filePath}, found ${packageSectionCount}.`,
    );
  }
  if (nameAssignments.length !== 1) {
    throw new Error(
      `Expected exactly 1 [package].name entry in ${filePath}, found ${nameAssignments.length}.`,
    );
  }
  const pkgName = nameAssignments[0];
  if (!pkgName || pkgName.value !== expectedName) {
    throw new Error(
      `${filePath} [package].name mismatch: expected "${expectedName}", got ${JSON.stringify(pkgName?.value)}.`,
    );
  }
  if (versionAssignments.length !== 1) {
    throw new Error(
      `Expected exactly 1 [package].version entry in ${filePath}, found ${versionAssignments.length}.`,
    );
  }
  const pkgVersion = versionAssignments[0];
  if (!pkgVersion || pkgVersion.value.length === 0) {
    throw new Error(
      `${filePath} [package].version must be a non-empty string.`,
    );
  }

  return {
    name: pkgName.value,
    versionEntry: pkgVersion,
  };
}

export function updateCargoTomlVersion(
  rawText,
  targetVersion,
  expectedName = EXPECTED_PACKAGE_NAME,
) {
  const filePath = 'src-tauri/Cargo.toml';
  const inspected = inspectCargoToml(rawText, filePath, expectedName);
  const previousEntries = [
    {
      location: filePath,
      version: inspected.versionEntry.value,
    },
  ];

  if (targetVersion === null) {
    return {
      relativePath: filePath,
      previousEntries,
      updatedText: rawText,
      changed: false,
    };
  }

  const validatedTarget = parseStrictSemver(
    targetVersion,
    'target version',
  ).version;
  const updatedText = applySpanReplacements(rawText, [
    {
      start: inspected.versionEntry.start,
      end: inspected.versionEntry.end,
      replacement: validatedTarget,
    },
  ]);

  const reparsed = inspectCargoToml(updatedText, filePath, expectedName);
  if (reparsed.versionEntry.value !== validatedTarget) {
    throw new Error(
      `Integrity verification failed after updating ${filePath}: expected "${validatedTarget}", got "${reparsed.versionEntry.value}".`,
    );
  }
  verifyOnlyTargetLineChanged(
    rawText,
    updatedText,
    inspected.versionEntry.lineNumber,
    filePath,
  );

  return {
    relativePath: filePath,
    previousEntries,
    updatedText,
    changed: updatedText !== rawText,
  };
}

function inspectCargoLock(rawText, filePath, expectedName) {
  const lines = splitLinesWithOffsets(rawText);
  const isInsideMultiline = createMultilineStringTracker();
  const blocks = [];
  let currentBlock = null;

  const flushBlock = () => {
    if (currentBlock !== null) {
      blocks.push(currentBlock);
      currentBlock = null;
    }
  };

  for (const line of lines) {
    const startedInside = isInsideMultiline(line.content);
    if (startedInside) {
      continue;
    }
    const trimmed = line.content.trim();
    if (trimmed.length === 0 || trimmed.startsWith('#')) {
      continue;
    }
    const header = parseTomlHeader(line.content);
    if (header !== null) {
      flushBlock();
      if (header.isArray && header.name === 'package') {
        currentBlock = {
          nameAssignments: [],
          versionAssignments: [],
        };
      }
      continue;
    }
    if (currentBlock === null) {
      continue;
    }

    const nameMatch = parseTomlKeyAssignment(line, filePath, 'name');
    if (nameMatch !== null) {
      currentBlock.nameAssignments.push(nameMatch);
    }
    const versionMatch = parseTomlKeyAssignment(line, filePath, 'version');
    if (versionMatch !== null) {
      currentBlock.versionAssignments.push(versionMatch);
    }
  }
  flushBlock();

  const matchingBlocks = [];
  for (const block of blocks) {
    if (block.nameAssignments.length > 1) {
      throw new Error(
        `Duplicate "name" key detected inside a [[package]] block in ${filePath}.`,
      );
    }
    if (block.nameAssignments[0]?.value === expectedName) {
      matchingBlocks.push(block);
    }
  }

  if (matchingBlocks.length !== 1) {
    throw new Error(
      `Expected exactly 1 [[package]] entry for "${expectedName}" in ${filePath}, found ${matchingBlocks.length}.`,
    );
  }
  const targetBlock = matchingBlocks[0];
  if (targetBlock?.versionAssignments.length !== 1) {
    throw new Error(
      `Expected exactly 1 "version" field for [[package]] "${expectedName}" in ${filePath}, found ${targetBlock?.versionAssignments.length ?? 0}.`,
    );
  }
  const versionEntry = targetBlock.versionAssignments[0];
  if (!versionEntry || versionEntry.value.length === 0) {
    throw new Error(
      `${filePath} [[package]] "${expectedName}" version must be a non-empty string.`,
    );
  }

  return {
    totalPackageBlocks: blocks.length,
    versionEntry,
  };
}

export function updateCargoLockVersion(
  rawText,
  targetVersion,
  expectedName = EXPECTED_PACKAGE_NAME,
) {
  const filePath = 'src-tauri/Cargo.lock';
  const inspected = inspectCargoLock(rawText, filePath, expectedName);
  const previousEntries = [
    {
      location: `${filePath} (${expectedName})`,
      version: inspected.versionEntry.value,
    },
  ];

  if (targetVersion === null) {
    return {
      relativePath: filePath,
      previousEntries,
      updatedText: rawText,
      changed: false,
    };
  }

  const validatedTarget = parseStrictSemver(
    targetVersion,
    'target version',
  ).version;
  const updatedText = applySpanReplacements(rawText, [
    {
      start: inspected.versionEntry.start,
      end: inspected.versionEntry.end,
      replacement: validatedTarget,
    },
  ]);

  const reparsed = inspectCargoLock(updatedText, filePath, expectedName);
  if (reparsed.totalPackageBlocks !== inspected.totalPackageBlocks) {
    throw new Error(
      `Integrity verification failed after updating ${filePath}: [[package]] block count changed.`,
    );
  }
  if (reparsed.versionEntry.value !== validatedTarget) {
    throw new Error(
      `Integrity verification failed after updating ${filePath}: expected "${validatedTarget}", got "${reparsed.versionEntry.value}".`,
    );
  }
  verifyOnlyTargetLineChanged(
    rawText,
    updatedText,
    inspected.versionEntry.lineNumber,
    filePath,
  );

  return {
    relativePath: filePath,
    previousEntries,
    updatedText,
    changed: updatedText !== rawText,
  };
}

function readRequiredManifest(rootDir, relativePath) {
  const fullPath = path.join(rootDir, relativePath);
  if (!fs.existsSync(fullPath)) {
    throw new Error(`Required manifest file not found: ${relativePath}`);
  }
  return {
    relativePath,
    fullPath,
    rawText: fs.readFileSync(fullPath, 'utf8'),
  };
}

function inspectAllManifests(files) {
  const results = [];
  for (const spec of JSON_MANIFEST_SPECS) {
    const file = files.get(spec.relativePath);
    if (!file) {
      throw new Error(
        `Internal error: missing loaded file ${spec.relativePath}`,
      );
    }
    results.push(updateJsonManifestVersion(file.rawText, spec, null));
  }
  const cargoToml = files.get('src-tauri/Cargo.toml');
  const cargoLock = files.get('src-tauri/Cargo.lock');
  if (!cargoToml || !cargoLock) {
    throw new Error('Internal error: missing loaded Cargo manifest files');
  }
  results.push(
    updateCargoTomlVersion(cargoToml.rawText, null, EXPECTED_PACKAGE_NAME),
  );
  results.push(
    updateCargoLockVersion(cargoLock.rawText, null, EXPECTED_PACKAGE_NAME),
  );
  return results;
}

export function bumpWorkspaceVersion(options) {
  const rootDir = options.rootDir ?? DEFAULT_ROOT_DIR;
  const dryRun = Boolean(options.dryRun);
  const writeFileImpl = options.writeFileImpl ?? fs.writeFileSync;

  const files = new Map();
  for (const relPath of MANIFEST_PATHS) {
    files.set(relPath, readRequiredManifest(rootDir, relPath));
  }

  const inspections = inspectAllManifests(files);
  const allEntries = inspections.flatMap((item) => item.previousEntries);

  let targetVersion;
  if (isRelativeBumpKind(options.target)) {
    const uniqueVersions = new Set(allEntries.map((entry) => entry.version));
    if (uniqueVersions.size !== 1) {
      const details = allEntries
        .map((entry) => `  - ${entry.location}: ${entry.version}`)
        .join('\n');
      throw new Error(
        `Manifest version drift detected before relative "${options.target}" bump. Run with an explicit SemVer (x.y.z) to converge all manifests first:\n${details}`,
      );
    }
    const currentVersion = allEntries[0]?.version;
    if (currentVersion === undefined) {
      throw new Error('Failed to determine current manifest version.');
    }
    targetVersion = computeRelativeVersion(currentVersion, options.target);
  } else {
    targetVersion = parseStrictSemver(options.target, 'target version').version;
  }

  // Build and verify all 5 updated file contents in memory before touching disk.
  const plannedUpdates = [];
  for (const spec of JSON_MANIFEST_SPECS) {
    const file = files.get(spec.relativePath);
    if (!file) {
      throw new Error(
        `Internal error: missing loaded file ${spec.relativePath}`,
      );
    }
    const updated = updateJsonManifestVersion(
      file.rawText,
      spec,
      targetVersion,
    );
    plannedUpdates.push({
      ...updated,
      fullPath: file.fullPath,
      originalText: file.rawText,
    });
  }

  const cargoTomlFile = files.get('src-tauri/Cargo.toml');
  const cargoLockFile = files.get('src-tauri/Cargo.lock');
  if (!cargoTomlFile || !cargoLockFile) {
    throw new Error('Internal error: missing loaded Cargo manifest files');
  }

  const updatedCargoToml = updateCargoTomlVersion(
    cargoTomlFile.rawText,
    targetVersion,
    EXPECTED_PACKAGE_NAME,
  );
  plannedUpdates.push({
    ...updatedCargoToml,
    fullPath: cargoTomlFile.fullPath,
    originalText: cargoTomlFile.rawText,
  });

  const updatedCargoLock = updateCargoLockVersion(
    cargoLockFile.rawText,
    targetVersion,
    EXPECTED_PACKAGE_NAME,
  );
  plannedUpdates.push({
    ...updatedCargoLock,
    fullPath: cargoLockFile.fullPath,
    originalText: cargoLockFile.rawText,
  });

  const changedUpdates = plannedUpdates.filter((item) => item.changed);

  if (!dryRun && changedUpdates.length > 0) {
    const written = [];
    try {
      for (const update of changedUpdates) {
        writeFileImpl(update.fullPath, update.updatedText, 'utf8');
        written.push(update);
      }
    } catch (writeError) {
      const rollbackErrors = [];
      for (let i = written.length - 1; i >= 0; i--) {
        const entry = written[i];
        if (!entry) {
          continue;
        }
        try {
          writeFileImpl(entry.fullPath, entry.originalText, 'utf8');
        } catch (rollbackError) {
          rollbackErrors.push(
            `${entry.relativePath}: ${toErrorMessage(rollbackError)}`,
          );
        }
      }
      const suffix =
        rollbackErrors.length > 0
          ? ` Rollback failures: ${rollbackErrors.join('; ')}`
          : ' All previously modified files were rolled back.';
      throw new Error(
        `Failed to write manifest files: ${toErrorMessage(writeError)}.${suffix}`,
      );
    }

    // Re-read all 5 files from disk to verify final consistency across all 6 locations.
    const verifiedFiles = new Map();
    for (const relPath of MANIFEST_PATHS) {
      verifiedFiles.set(relPath, readRequiredManifest(rootDir, relPath));
    }
    const postInspections = inspectAllManifests(verifiedFiles);
    const mismatched = postInspections
      .flatMap((item) => item.previousEntries)
      .filter((entry) => entry.version !== targetVersion);
    if (mismatched.length > 0) {
      const details = mismatched
        .map((entry) => `  - ${entry.location}: ${entry.version}`)
        .join('\n');
      throw new Error(
        `Post-write verification failed; expected "${targetVersion}" everywhere:\n${details}`,
      );
    }
  }

  return {
    rootDir,
    targetVersion,
    dryRun,
    changedFiles: changedUpdates.map((item) => item.relativePath),
    results: plannedUpdates.map((item) => ({
      relativePath: item.relativePath,
      previousEntries: item.previousEntries,
      nextVersion: targetVersion,
      changed: item.changed,
    })),
  };
}

function formatUsage() {
  return [
    'Usage: npm run version:bump -- <x.y.z | major | minor | patch> [--dry-run]',
    '',
    'Options:',
    '  --dry-run   Validate manifests and preview changes without modifying files.',
    '  -h, --help  Show this help message.',
    '',
    'Rules:',
    '  - Strict SemVer only (MAJOR.MINOR.PATCH; no "v" prefix, leading zeros, or pre-release tags).',
    `  - Windows WiX MSI ProductVersion bounds enforced (max ${WIX_MAX_MAJOR}.${WIX_MAX_MINOR}.${WIX_MAX_PATCH}).`,
    '  - Relative bumps (major/minor/patch) require all 5 manifests (6 locations) to match beforehand.',
    '  - Explicit SemVer (x.y.z) converges all 5 manifests idempotently, even from a drifted state.',
    '  - Git commit and tag creation are intentionally NOT performed (Protect main PR workflow).',
    '',
  ].join('\n');
}

function formatTransitionLine(item) {
  const uniquePrevious = [
    ...new Set(item.previousEntries.map((e) => e.version)),
  ];
  const fromLabel =
    uniquePrevious.length === 1
      ? uniquePrevious[0]
      : item.previousEntries
          .map((e) => `${e.location}=${e.version}`)
          .join(', ');
  const status = item.changed ? 'update' : 'unchanged';
  return `  - ${item.relativePath}: ${fromLabel} -> ${item.nextVersion} (${status})`;
}

export function runCli(argv, io = {}) {
  const stdout = io.stdout ?? ((msg) => process.stdout.write(msg));
  const stderr = io.stderr ?? ((msg) => process.stderr.write(msg));

  try {
    const parsedArgs = parseCliArgs(argv);
    if (parsedArgs.help || parsedArgs.target === null) {
      stdout(formatUsage());
      return 0;
    }

    const targetValue =
      parsedArgs.target.kind === 'relative'
        ? parsedArgs.target.bump
        : parsedArgs.target.version;

    const result = bumpWorkspaceVersion({
      rootDir: io.rootDir,
      target: targetValue,
      dryRun: parsedArgs.dryRun,
    });

    const header = result.dryRun
      ? `[DRY RUN] Version transition preview -> ${result.targetVersion}`
      : result.changedFiles.length > 0
        ? `Updated ${result.changedFiles.length} manifest file(s) to ${result.targetVersion}`
        : `All 5 manifests are already at ${result.targetVersion} (no changes written)`;

    const lines = [
      header,
      ...result.results.map((item) => formatTransitionLine(item)),
    ];

    if (result.dryRun) {
      lines.push('', 'No files were modified (--dry-run).');
    } else {
      lines.push(
        '',
        'Next steps (Git commit/tag are not executed automatically under Protect main):',
        '  1. Verify locally: npm run check && npm test && cargo test --manifest-path src-tauri/Cargo.toml',
        '  2. Commit changes on a feature branch and merge to main via Pull Request.',
        `  3. On merged main, create and push the tag: git checkout main && git pull origin main && git tag v${result.targetVersion} && git push origin v${result.targetVersion}`,
      );
    }

    stdout(`${lines.join('\n')}\n`);
    return 0;
  } catch (error) {
    stderr(`Error: ${toErrorMessage(error)}\n`);
    return 1;
  }
}

function isExecutedDirectly() {
  const entryPath = process.argv[1];
  if (!entryPath) {
    return false;
  }
  try {
    return (
      fs.realpathSync(entryPath) ===
      fs.realpathSync(fileURLToPath(import.meta.url))
    );
  } catch {
    return false;
  }
}

if (isExecutedDirectly()) {
  process.exitCode = runCli(process.argv.slice(2));
}
