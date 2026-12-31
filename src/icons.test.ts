import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(TEST_DIR, '..');
const ASSETS_DIR = path.join(ROOT_DIR, 'assets');
const TAURI_ICONS_DIR = path.join(ROOT_DIR, 'src-tauri', 'icons');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');

const PNG_SIGNATURE = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);

type Rgb = readonly [number, number, number];
type Rgba = readonly [number, number, number, number];

interface DecodedPngSamples {
  readonly width: number;
  readonly height: number;
  readonly bitDepth: number;
  readonly colorType: number;
  readonly bottomLeft: Rgba;
  readonly midLeft: Rgba;
  readonly center: Rgba;
}

interface IcoEntry {
  readonly width: number;
  readonly height: number;
  readonly data: Buffer;
}

interface IcnsChunk {
  readonly osType: string;
  readonly payload: Buffer;
}

function byteAt(buffer: Uint8Array, index: number): number {
  const value = buffer[index];
  if (value === undefined) {
    throw new Error(`Buffer index out of bounds: ${index}`);
  }
  return value;
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) {
    return a;
  }
  if (pb <= pc) {
    return b;
  }
  return c;
}

function midLeftCoords(
  width: number,
  height: number,
): readonly [number, number] {
  // 5% left inset avoids resampling halo near the pentagon edge on 24px-32px small icons
  // while remaining solidly inside the rounded-square frame of large icons.
  return [Math.max(1, Math.floor(width * 0.05)), Math.floor(height * 0.5)];
}

function readRgba(row: Uint8Array, x: number, bpp: number): Rgba {
  const base = x * bpp;
  return [
    byteAt(row, base),
    byteAt(row, base + 1),
    byteAt(row, base + 2),
    bpp === 4 ? byteAt(row, base + 3) : 255,
  ];
}

function decodePngSamples(buffer: Buffer): DecodedPngSamples {
  expect(buffer.length).toBeGreaterThanOrEqual(8);
  expect(buffer.subarray(0, 8).equals(PNG_SIGNATURE)).toBe(true);

  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idatChunks: Buffer[] = [];

  let offset = 8;
  while (offset + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('ascii', offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    expect(dataEnd + 4).toBeLessThanOrEqual(buffer.length);

    if (type === 'IHDR') {
      width = buffer.readUInt32BE(dataStart);
      height = buffer.readUInt32BE(dataStart + 4);
      bitDepth = byteAt(buffer, dataStart + 8);
      colorType = byteAt(buffer, dataStart + 9);
      interlace = byteAt(buffer, dataStart + 12);
    } else if (type === 'IDAT') {
      idatChunks.push(buffer.subarray(dataStart, dataEnd));
    } else if (type === 'IEND') {
      break;
    }
    offset = dataEnd + 4;
  }

  expect(width).toBeGreaterThan(0);
  expect(height).toBeGreaterThan(0);
  expect(bitDepth).toBe(8);
  expect(colorType).toBe(6);
  expect(interlace).toBe(0);

  const bpp = 4;
  const stride = width * bpp;
  const inflated = inflateSync(Buffer.concat(idatChunks));
  expect(inflated.length).toBe(height * (1 + stride));

  const [midLeftX, midLeftY] = midLeftCoords(width, height);
  const centerX = Math.floor(width * 0.5);
  const centerY = Math.floor(height * 0.5);

  let prevRow = new Uint8Array(stride);
  let currentRow = new Uint8Array(stride);
  let midLeft: Rgba = [0, 0, 0, 0];
  let center: Rgba = [0, 0, 0, 0];

  for (let y = 0; y < height; y++) {
    const rowStart = y * (1 + stride);
    const filter = byteAt(inflated, rowStart);
    currentRow = new Uint8Array(stride);

    for (let x = 0; x < stride; x++) {
      const raw = byteAt(inflated, rowStart + 1 + x);
      const left = x >= bpp ? byteAt(currentRow, x - bpp) : 0;
      const up = byteAt(prevRow, x);
      const upLeft = x >= bpp ? byteAt(prevRow, x - bpp) : 0;

      let recon = raw;
      if (filter === 1) {
        recon = raw + left;
      } else if (filter === 2) {
        recon = raw + up;
      } else if (filter === 3) {
        recon = raw + Math.floor((left + up) / 2);
      } else if (filter === 4) {
        recon = raw + paethPredictor(left, up, upLeft);
      } else if (filter !== 0) {
        throw new Error(`Unsupported PNG filter type: ${filter}`);
      }
      currentRow[x] = recon & 0xff;
    }

    if (y === midLeftY) {
      midLeft = readRgba(currentRow, midLeftX, bpp);
    }
    if (y === centerY) {
      center = readRgba(currentRow, centerX, bpp);
    }
    prevRow = currentRow;
  }

  return {
    width,
    height,
    bitDepth,
    colorType,
    bottomLeft: readRgba(currentRow, 0, bpp),
    midLeft,
    center,
  };
}

function assertDesignSamples(
  decoded: DecodedPngSamples,
  label: string,
  variant: 'small' | 'large',
): void {
  expect(
    decoded.bottomLeft[3],
    `${label} bottomLeft=${decoded.bottomLeft.join(',')} should be transparent`,
  ).toBe(0);
  expect(
    decoded.center[3],
    `${label} center=${decoded.center.join(',')} should be opaque`,
  ).toBe(255);

  if (variant === 'small') {
    // 「皇」1文字デザイン（五角形の駒シルエット切り抜き）: 左端中央寄りは駒の外側のため透明
    expect(
      decoded.midLeft[3],
      `${label} midLeft=${decoded.midLeft.join(',')} should be transparent for small design`,
    ).toBe(0);
  } else {
    // 「将皇」2文字デザイン（角丸枠）: 左端中央寄りは不透明な木目・金枠の暖色系
    const [r, _g, b, a] = decoded.midLeft;
    expect(
      a,
      `${label} midLeft=${decoded.midLeft.join(',')} should be opaque for large design`,
    ).toBe(255);
    expect(
      r > b + 15,
      `${label} midLeft=${decoded.midLeft.join(',')} should be warm wood/gold tone for large design`,
    ).toBe(true);
  }
}

function parseIco(buffer: Buffer): IcoEntry[] {
  expect(buffer.length).toBeGreaterThanOrEqual(6);
  expect(buffer.readUInt16LE(0)).toBe(0);
  expect(buffer.readUInt16LE(2)).toBe(1);

  const count = buffer.readUInt16LE(4);
  expect(buffer.length).toBeGreaterThanOrEqual(6 + count * 16);

  const entries: IcoEntry[] = [];
  for (let i = 0; i < count; i++) {
    const dirOffset = 6 + i * 16;
    const rawWidth = byteAt(buffer, dirOffset);
    const rawHeight = byteAt(buffer, dirOffset + 1);
    const width = rawWidth === 0 ? 256 : rawWidth;
    const height = rawHeight === 0 ? 256 : rawHeight;
    const size = buffer.readUInt32LE(dirOffset + 8);
    const dataOffset = buffer.readUInt32LE(dirOffset + 12);
    expect(dataOffset + size).toBeLessThanOrEqual(buffer.length);
    entries.push({
      width,
      height,
      data: buffer.subarray(dataOffset, dataOffset + size),
    });
  }
  return entries;
}

function parseJpegDimensions(buffer: Buffer): {
  readonly width: number;
  readonly height: number;
} {
  expect(buffer.length).toBeGreaterThanOrEqual(4);
  expect(byteAt(buffer, 0)).toBe(0xff);
  expect(byteAt(buffer, 1)).toBe(0xd8);

  let offset = 2;
  while (offset + 4 <= buffer.length) {
    expect(byteAt(buffer, offset)).toBe(0xff);
    while (offset < buffer.length && byteAt(buffer, offset) === 0xff) {
      offset++;
    }
    const marker = byteAt(buffer, offset);
    offset++;

    if (marker === 0xd9 || marker === 0xda) {
      break;
    }
    expect(offset + 2).toBeLessThanOrEqual(buffer.length);
    const segmentLength = buffer.readUInt16BE(offset);
    expect(segmentLength).toBeGreaterThanOrEqual(2);
    expect(offset + segmentLength).toBeLessThanOrEqual(buffer.length);

    // SOF0 (Baseline DCT) or SOF2 (Progressive DCT)
    if (marker === 0xc0 || marker === 0xc2) {
      expect(segmentLength).toBeGreaterThanOrEqual(7);
      const height = buffer.readUInt16BE(offset + 3);
      const width = buffer.readUInt16BE(offset + 5);
      return { width, height };
    }
    offset += segmentLength;
  }

  throw new Error('JPEG SOF marker not found');
}

function decodeIcnsPackBitsCenter(payload: Buffer, size: number): Rgb {
  const pixelCount = size * size;
  const expectedLength = pixelCount * 3;
  const planar = new Uint8Array(expectedLength);

  let srcOffset = 0;
  let dstOffset = 0;
  while (srcOffset < payload.length && dstOffset < expectedLength) {
    const control = byteAt(payload, srcOffset);
    srcOffset++;
    if (control < 0x80) {
      const count = control + 1;
      expect(srcOffset + count).toBeLessThanOrEqual(payload.length);
      expect(dstOffset + count).toBeLessThanOrEqual(expectedLength);
      for (let i = 0; i < count; i++) {
        planar[dstOffset + i] = byteAt(payload, srcOffset + i);
      }
      srcOffset += count;
      dstOffset += count;
    } else {
      const count = control - 125;
      expect(srcOffset).toBeLessThan(payload.length);
      expect(dstOffset + count).toBeLessThanOrEqual(expectedLength);
      const repeated = byteAt(payload, srcOffset);
      srcOffset++;
      planar.fill(repeated, dstOffset, dstOffset + count);
      dstOffset += count;
    }
  }

  expect(srcOffset).toBe(payload.length);
  expect(dstOffset).toBe(expectedLength);

  const centerIndex = Math.floor(size * 0.5) * size + Math.floor(size * 0.5);
  return [
    byteAt(planar, centerIndex),
    byteAt(planar, pixelCount + centerIndex),
    byteAt(planar, pixelCount * 2 + centerIndex),
  ];
}

function parseIcns(buffer: Buffer): IcnsChunk[] {
  expect(buffer.length).toBeGreaterThanOrEqual(8);
  expect(buffer.toString('ascii', 0, 4)).toBe('icns');
  const totalLength = buffer.readUInt32BE(4);
  expect(totalLength).toBe(buffer.length);

  const chunks: IcnsChunk[] = [];
  let offset = 8;
  while (offset < totalLength) {
    expect(offset + 8).toBeLessThanOrEqual(totalLength);
    const osType = buffer.toString('ascii', offset, offset + 4);
    const chunkLength = buffer.readUInt32BE(offset + 4);
    expect(chunkLength).toBeGreaterThanOrEqual(8);
    expect(offset + chunkLength).toBeLessThanOrEqual(totalLength);
    chunks.push({
      osType,
      payload: buffer.subarray(offset + 8, offset + chunkLength),
    });
    offset += chunkLength;
  }
  return chunks;
}

function assertPngSpec(
  filePath: string,
  expectedSize: number,
  variant: 'small' | 'large',
): void {
  expect(fs.existsSync(filePath), `${filePath} should exist`).toBe(true);
  const decoded = decodePngSamples(fs.readFileSync(filePath));
  expect(decoded.width, filePath).toBe(expectedSize);
  expect(decoded.height, filePath).toBe(expectedSize);
  assertDesignSamples(decoded, filePath, variant);
}

describe('アプリアイコン・ブラウザアイコン資産', () => {
  it('マスター画像2種（2048x2048 透過RGBA PNG）と資料用カバー画像（JPEG）が配置され、旧JPEGマスターは削除されている', () => {
    const masterSpecs: readonly (readonly [string, 'small' | 'large'])[] = [
      ['icon-small.png', 'small'],
      ['icon-large.png', 'large'],
    ];
    for (const [fileName, variant] of masterSpecs) {
      assertPngSpec(path.join(ASSETS_DIR, fileName), 2048, variant);
    }

    const coverPath = path.join(ASSETS_DIR, 'cover.jpg');
    expect(fs.existsSync(coverPath), 'cover.jpg should exist').toBe(true);
    expect(parseJpegDimensions(fs.readFileSync(coverPath))).toEqual({
      width: 2048,
      height: 2049,
    });

    for (const legacyFileName of ['icon-small.jpg', 'icon-large.jpg']) {
      expect(
        fs.existsSync(path.join(ASSETS_DIR, legacyFileName)),
        `${legacyFileName} should be removed`,
      ).toBe(false);
    }

    expect(fs.readdirSync(ASSETS_DIR).sort()).toEqual([
      'cover.jpg',
      'icon-large.png',
      'icon-small.png',
    ]);
  });

  it('src-tauri/icons/ の単体 PNG が128px境界で小・大デザインに使い分けられ、不要なサブディレクトリが含まれない', () => {
    const smallSpecs: readonly (readonly [string, number])[] = [
      ['32x32.png', 32],
      ['64x64.png', 64],
      ['StoreLogo.png', 50],
      ['Square30x30Logo.png', 30],
      ['Square44x44Logo.png', 44],
      ['Square71x71Logo.png', 71],
      ['Square89x89Logo.png', 89],
      ['Square107x107Logo.png', 107],
    ];
    for (const [fileName, size] of smallSpecs) {
      assertPngSpec(path.join(TAURI_ICONS_DIR, fileName), size, 'small');
    }

    const largeSpecs: readonly (readonly [string, number])[] = [
      ['128x128.png', 128],
      ['128x128@2x.png', 256],
      ['icon.png', 512],
      ['Square142x142Logo.png', 142],
      ['Square150x150Logo.png', 150],
      ['Square284x284Logo.png', 284],
      ['Square310x310Logo.png', 310],
    ];
    for (const [fileName, size] of largeSpecs) {
      assertPngSpec(path.join(TAURI_ICONS_DIR, fileName), size, 'large');
    }

    const expectedFiles = [
      ...smallSpecs.map(([fileName]) => fileName),
      ...largeSpecs.map(([fileName]) => fileName),
      'icon.ico',
      'icon.icns',
    ].sort();
    expect(fs.readdirSync(TAURI_ICONS_DIR).sort()).toEqual(expectedFiles);
  });

  it('src-tauri/icons/icon.ico と public/favicon.ico が期待通りのマルチ解像度・透過・デザイン構成になっている', () => {
    const appIcoEntries = parseIco(
      fs.readFileSync(path.join(TAURI_ICONS_DIR, 'icon.ico')),
    );
    const appSizes = appIcoEntries
      .map((entry) => entry.width)
      .sort((a, b) => a - b);
    expect(appSizes).toEqual([16, 24, 32, 48, 64, 256]);

    for (const entry of appIcoEntries) {
      expect(entry.height).toBe(entry.width);
      const decoded = decodePngSamples(entry.data);
      expect(decoded.width).toBe(entry.width);
      expect(decoded.height).toBe(entry.height);
      assertDesignSamples(
        decoded,
        `icon.ico ${entry.width}px`,
        entry.width < 128 ? 'small' : 'large',
      );
    }

    const faviconEntries = parseIco(
      fs.readFileSync(path.join(PUBLIC_DIR, 'favicon.ico')),
    );
    const faviconSizes = faviconEntries
      .map((entry) => entry.width)
      .sort((a, b) => a - b);
    expect(faviconSizes).toEqual([16, 32, 48]);

    for (const entry of faviconEntries) {
      expect(entry.height).toBe(entry.width);
      const decoded = decodePngSamples(entry.data);
      expect(decoded.width).toBe(entry.width);
      expect(decoded.height).toBe(entry.height);
      assertDesignSamples(decoded, `favicon.ico ${entry.width}px`, 'small');
    }
  });

  it('src-tauri/icons/icon.icns が全12チャンクを含み、透過と解像度別の小・大デザイン使い分けを満たしている', () => {
    const chunks = parseIcns(
      fs.readFileSync(path.join(TAURI_ICONS_DIR, 'icon.icns')),
    );
    const expectedTypes = [
      'is32',
      's8mk',
      'ic11',
      'il32',
      'l8mk',
      'ic12',
      'ic07',
      'ic13',
      'ic08',
      'ic14',
      'ic09',
      'ic10',
    ];
    expect(chunks.map((chunk) => chunk.osType).sort()).toEqual(
      [...expectedTypes].sort(),
    );

    const byType = new Map(chunks.map((chunk) => [chunk.osType, chunk]));
    const pngChunkSpecs: readonly (readonly [
      string,
      number,
      'small' | 'large',
    ])[] = [
      ['ic11', 32, 'small'],
      ['ic12', 64, 'small'],
      ['ic07', 128, 'large'],
      ['ic13', 256, 'large'],
      ['ic08', 256, 'large'],
      ['ic14', 512, 'large'],
      ['ic09', 512, 'large'],
      ['ic10', 1024, 'large'],
    ];

    for (const [osType, size, variant] of pngChunkSpecs) {
      const chunk = byType.get(osType);
      expect(chunk, `ICNS chunk ${osType} should exist`).toBeDefined();
      if (!chunk) {
        continue;
      }
      const decoded = decodePngSamples(chunk.payload);
      expect(decoded.width, osType).toBe(size);
      expect(decoded.height, osType).toBe(size);
      assertDesignSamples(decoded, `ICNS ${osType}`, variant);
    }

    const packBitsSpecs: readonly (readonly [string, string, number])[] = [
      ['is32', 's8mk', 16],
      ['il32', 'l8mk', 32],
    ];
    for (const [rgbType, maskType, size] of packBitsSpecs) {
      const rgbChunk = byType.get(rgbType);
      const maskChunk = byType.get(maskType);
      expect(rgbChunk, `ICNS chunk ${rgbType} should exist`).toBeDefined();
      expect(maskChunk, `ICNS chunk ${maskType} should exist`).toBeDefined();
      if (!rgbChunk || !maskChunk) {
        continue;
      }
      const centerRgb = decodeIcnsPackBitsCenter(rgbChunk.payload, size);
      expect(centerRgb.length, `${rgbType} decoded center RGB`).toBe(3);

      expect(maskChunk.payload.length, maskType).toBe(size * size);
      const [midLeftX, midLeftY] = midLeftCoords(size, size);
      const bottomLeftMask = byteAt(maskChunk.payload, (size - 1) * size);
      const midLeftMask = byteAt(maskChunk.payload, midLeftY * size + midLeftX);
      const centerMask = byteAt(
        maskChunk.payload,
        Math.floor(size * 0.5) * size + Math.floor(size * 0.5),
      );
      expect(bottomLeftMask, `ICNS ${maskType} bottomLeft mask`).toBe(0);
      expect(midLeftMask, `ICNS ${maskType} midLeft mask`).toBe(0);
      expect(centerMask, `ICNS ${maskType} center mask`).toBe(255);
    }
  });

  it('public/ のブラウザ用 PNG・index.html の link 参照・README.md のカバー画像参照が整合している', () => {
    assertPngSpec(path.join(PUBLIC_DIR, 'favicon-16x16.png'), 16, 'small');
    assertPngSpec(path.join(PUBLIC_DIR, 'favicon-32x32.png'), 32, 'small');
    assertPngSpec(path.join(PUBLIC_DIR, 'apple-touch-icon.png'), 180, 'large');

    const indexHtml = fs.readFileSync(
      path.join(ROOT_DIR, 'index.html'),
      'utf8',
    );
    const linkMatches = [
      ...indexHtml.matchAll(
        /<link\b[^>]*\brel="(?:icon|apple-touch-icon)"[^>]*\bhref="([^"]+)"[^>]*>/g,
      ),
    ];
    expect(linkMatches.length).toBe(4);
    for (const match of linkMatches) {
      const href = match[1];
      expect(href).toBeDefined();
      if (!href) {
        continue;
      }
      const targetPath = path.join(PUBLIC_DIR, href.replace(/^\//, ''));
      expect(fs.existsSync(targetPath), `${href} should exist in public/`).toBe(
        true,
      );
    }

    const readme = fs.readFileSync(path.join(ROOT_DIR, 'README.md'), 'utf8');
    expect(readme).toContain('assets/cover.jpg');
    expect(readme).not.toContain('assets/icon-large.jpg');
    expect(readme).not.toContain('assets/icon-small.jpg');
    expect(fs.existsSync(path.join(ASSETS_DIR, 'cover.jpg'))).toBe(true);
  });
});
