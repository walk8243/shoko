import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const TAURI_CLI_BIN = require.resolve('@tauri-apps/cli/tauri.js');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const ASSETS_DIR = path.join(ROOT_DIR, 'assets');
const SMALL_MASTER = path.join(ASSETS_DIR, 'icon-small.png');
const LARGE_MASTER = path.join(ASSETS_DIR, 'icon-large.png');
const TAURI_ICONS_DIR = path.join(ROOT_DIR, 'src-tauri', 'icons');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');

const LARGE_ICON_MIN_PX = 128;

const SMALL_TAURI_PNGS = [
  '32x32.png',
  '64x64.png',
  'StoreLogo.png',
  'Square30x30Logo.png',
  'Square44x44Logo.png',
  'Square71x71Logo.png',
  'Square89x89Logo.png',
  'Square107x107Logo.png',
];

const LARGE_TAURI_PNGS = [
  '128x128.png',
  '128x128@2x.png',
  'icon.png',
  'Square142x142Logo.png',
  'Square150x150Logo.png',
  'Square284x284Logo.png',
  'Square310x310Logo.png',
];

const FAVICON_ICO_SIZES = [16, 32, 48];

// ICNS chunk types grouped by the 128px visual boundary.
const SMALL_ICNS_TYPES = new Set([
  'is32',
  's8mk',
  'ic11',
  'il32',
  'l8mk',
  'ic12',
]);
const LARGE_ICNS_TYPES = new Set([
  'ic07',
  'ic13',
  'ic08',
  'ic14',
  'ic09',
  'ic10',
]);

function assertFileExists(filePath) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Required file not found: ${filePath}`);
  }
}

function runTauriIcon(args) {
  execFileSync(process.execPath, [TAURI_CLI_BIN, 'icon', ...args], {
    cwd: ROOT_DIR,
    stdio: 'inherit',
  });
}

function parseIco(buffer) {
  if (buffer.length < 6) {
    throw new Error('Invalid ICO: header shorter than 6 bytes');
  }
  const reserved = buffer.readUInt16LE(0);
  const type = buffer.readUInt16LE(2);
  const count = buffer.readUInt16LE(4);
  if (reserved !== 0 || type !== 1) {
    throw new Error(`Invalid ICO header: reserved=${reserved}, type=${type}`);
  }
  if (buffer.length < 6 + count * 16) {
    throw new Error('Invalid ICO: directory truncated');
  }

  const entries = [];
  for (let i = 0; i < count; i++) {
    const dirOffset = 6 + i * 16;
    const rawWidth = buffer[dirOffset];
    const rawHeight = buffer[dirOffset + 1];
    const width = rawWidth === 0 ? 256 : rawWidth;
    const height = rawHeight === 0 ? 256 : rawHeight;
    const header = Buffer.from(buffer.subarray(dirOffset, dirOffset + 8));
    const byteSize = buffer.readUInt32LE(dirOffset + 8);
    const dataOffset = buffer.readUInt32LE(dirOffset + 12);
    if (dataOffset + byteSize > buffer.length) {
      throw new Error(`Invalid ICO: entry ${i} exceeds buffer bounds`);
    }
    const data = Buffer.from(
      buffer.subarray(dataOffset, dataOffset + byteSize),
    );
    entries.push({ width, height, header, data });
  }
  return entries;
}

function buildIco(entries) {
  const headerSize = 6;
  const dirSize = entries.length * 16;
  const headerBuf = Buffer.alloc(headerSize + dirSize);
  headerBuf.writeUInt16LE(0, 0);
  headerBuf.writeUInt16LE(1, 2);
  headerBuf.writeUInt16LE(entries.length, 4);

  let dataOffset = headerSize + dirSize;
  const dataChunks = [];
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const dirOffset = headerSize + i * 16;
    entry.header.copy(headerBuf, dirOffset, 0, 8);
    headerBuf.writeUInt32LE(entry.data.length, dirOffset + 8);
    headerBuf.writeUInt32LE(dataOffset, dirOffset + 12);
    dataChunks.push(entry.data);
    dataOffset += entry.data.length;
  }

  return Buffer.concat([headerBuf, ...dataChunks]);
}

function mergeIco(smallBuf, largeBuf) {
  const smallEntries = parseIco(smallBuf);
  const largeEntries = parseIco(largeBuf);
  const largeBySize = new Map(
    largeEntries.map((entry) => [`${entry.width}x${entry.height}`, entry]),
  );

  const merged = smallEntries.map((entry) => {
    if (entry.width >= LARGE_ICON_MIN_PX || entry.height >= LARGE_ICON_MIN_PX) {
      const key = `${entry.width}x${entry.height}`;
      const replacement = largeBySize.get(key);
      if (!replacement) {
        throw new Error(`Missing large ICO entry for size ${key}`);
      }
      return replacement;
    }
    return entry;
  });

  const hasSmall = merged.some(
    (entry) =>
      entry.width < LARGE_ICON_MIN_PX && entry.height < LARGE_ICON_MIN_PX,
  );
  const hasLarge = merged.some(
    (entry) =>
      entry.width >= LARGE_ICON_MIN_PX || entry.height >= LARGE_ICON_MIN_PX,
  );
  if (!hasSmall || !hasLarge) {
    throw new Error(
      `Merged ICO must include both <${LARGE_ICON_MIN_PX}px and >=${LARGE_ICON_MIN_PX}px entries`,
    );
  }

  return buildIco(merged);
}

function buildFaviconIco(smallBuf) {
  const smallEntries = parseIco(smallBuf);
  const bySize = new Map(
    smallEntries
      .filter((entry) => entry.width === entry.height)
      .map((entry) => [entry.width, entry]),
  );

  const selected = FAVICON_ICO_SIZES.map((size) => {
    const entry = bySize.get(size);
    if (!entry) {
      throw new Error(
        `Missing small ICO entry for favicon size ${size}x${size}`,
      );
    }
    return entry;
  });

  return buildIco(selected);
}

function parseIcns(buffer) {
  if (buffer.length < 8) {
    throw new Error('Invalid ICNS: header shorter than 8 bytes');
  }
  const magic = buffer.toString('ascii', 0, 4);
  const totalLength = buffer.readUInt32BE(4);
  if (magic !== 'icns') {
    throw new Error(`Invalid ICNS magic: ${magic}`);
  }
  if (totalLength !== buffer.length) {
    throw new Error(
      `Invalid ICNS length: header=${totalLength}, actual=${buffer.length}`,
    );
  }

  const chunks = [];
  let offset = 8;
  while (offset < totalLength) {
    if (offset + 8 > totalLength) {
      throw new Error(`Invalid ICNS: truncated chunk header at ${offset}`);
    }
    const osType = buffer.toString('ascii', offset, offset + 4);
    const chunkLength = buffer.readUInt32BE(offset + 4);
    if (chunkLength < 8 || offset + chunkLength > totalLength) {
      throw new Error(
        `Invalid ICNS: chunk ${osType} length ${chunkLength} out of bounds`,
      );
    }
    const rawChunk = Buffer.from(buffer.subarray(offset, offset + chunkLength));
    chunks.push({ osType, rawChunk });
    offset += chunkLength;
  }
  return chunks;
}

function buildIcns(chunks) {
  const totalLength =
    8 + chunks.reduce((sum, chunk) => sum + chunk.rawChunk.length, 0);
  const header = Buffer.alloc(8);
  header.write('icns', 0, 4, 'ascii');
  header.writeUInt32BE(totalLength, 4);
  return Buffer.concat([header, ...chunks.map((chunk) => chunk.rawChunk)]);
}

function mergeIcns(smallBuf, largeBuf) {
  const smallChunks = parseIcns(smallBuf);
  const largeChunks = parseIcns(largeBuf);
  const largeByType = new Map(
    largeChunks.map((chunk) => [chunk.osType, chunk]),
  );

  const merged = smallChunks.map((chunk) => {
    if (SMALL_ICNS_TYPES.has(chunk.osType)) {
      return chunk;
    }
    if (LARGE_ICNS_TYPES.has(chunk.osType)) {
      const replacement = largeByType.get(chunk.osType);
      if (!replacement) {
        throw new Error(`Missing large ICNS chunk for type ${chunk.osType}`);
      }
      return replacement;
    }
    throw new Error(`Unexpected ICNS chunk type: ${chunk.osType}`);
  });

  const mergedTypes = new Set(merged.map((chunk) => chunk.osType));
  for (const requiredType of [...SMALL_ICNS_TYPES, ...LARGE_ICNS_TYPES]) {
    if (!mergedTypes.has(requiredType)) {
      throw new Error(`Missing required ICNS chunk type: ${requiredType}`);
    }
  }

  return buildIcns(merged);
}

function main() {
  assertFileExists(SMALL_MASTER);
  assertFileExists(LARGE_MASTER);

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'shoko-icons-'));
  const smallDir = path.join(tempRoot, 'small');
  const largeDir = path.join(tempRoot, 'large');
  const webSmallDir = path.join(tempRoot, 'web-small');
  const webLargeDir = path.join(tempRoot, 'web-large');

  try {
    for (const dir of [smallDir, largeDir, webSmallDir, webLargeDir]) {
      fs.mkdirSync(dir, { recursive: true });
    }

    runTauriIcon([SMALL_MASTER, '-o', smallDir]);
    runTauriIcon([LARGE_MASTER, '-o', largeDir]);
    runTauriIcon([SMALL_MASTER, '-o', webSmallDir, '-p', '16', '-p', '32']);
    runTauriIcon([LARGE_MASTER, '-o', webLargeDir, '-p', '180']);

    fs.mkdirSync(TAURI_ICONS_DIR, { recursive: true });
    for (const fileName of SMALL_TAURI_PNGS) {
      fs.copyFileSync(
        path.join(smallDir, fileName),
        path.join(TAURI_ICONS_DIR, fileName),
      );
    }
    for (const fileName of LARGE_TAURI_PNGS) {
      fs.copyFileSync(
        path.join(largeDir, fileName),
        path.join(TAURI_ICONS_DIR, fileName),
      );
    }

    const smallIcoBuf = fs.readFileSync(path.join(smallDir, 'icon.ico'));
    const largeIcoBuf = fs.readFileSync(path.join(largeDir, 'icon.ico'));
    fs.writeFileSync(
      path.join(TAURI_ICONS_DIR, 'icon.ico'),
      mergeIco(smallIcoBuf, largeIcoBuf),
    );

    const smallIcnsBuf = fs.readFileSync(path.join(smallDir, 'icon.icns'));
    const largeIcnsBuf = fs.readFileSync(path.join(largeDir, 'icon.icns'));
    fs.writeFileSync(
      path.join(TAURI_ICONS_DIR, 'icon.icns'),
      mergeIcns(smallIcnsBuf, largeIcnsBuf),
    );

    fs.mkdirSync(PUBLIC_DIR, { recursive: true });
    fs.copyFileSync(
      path.join(webSmallDir, '16x16.png'),
      path.join(PUBLIC_DIR, 'favicon-16x16.png'),
    );
    fs.copyFileSync(
      path.join(webSmallDir, '32x32.png'),
      path.join(PUBLIC_DIR, 'favicon-32x32.png'),
    );
    fs.writeFileSync(
      path.join(PUBLIC_DIR, 'favicon.ico'),
      buildFaviconIco(smallIcoBuf),
    );
    fs.copyFileSync(
      path.join(webLargeDir, '180x180.png'),
      path.join(PUBLIC_DIR, 'apple-touch-icon.png'),
    );

    console.log(
      'Generated Tauri and web icons successfully (threshold: 128px).',
    );
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
}

try {
  main();
} catch (err) {
  console.error(err);
  process.exit(1);
}
