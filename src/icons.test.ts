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

interface DecodedPngCorner {
  readonly width: number;
  readonly height: number;
  readonly bottomLeft: Rgb;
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

function decodePngCorner(buffer: Buffer): DecodedPngCorner {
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
  expect([2, 6]).toContain(colorType);
  expect(interlace).toBe(0);

  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  const inflated = inflateSync(Buffer.concat(idatChunks));
  expect(inflated.length).toBe(height * (1 + stride));

  let prevRow = new Uint8Array(stride);
  let currentRow = new Uint8Array(stride);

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
    prevRow = currentRow;
  }

  return {
    width,
    height,
    bottomLeft: [
      byteAt(currentRow, 0),
      byteAt(currentRow, 1),
      byteAt(currentRow, 2),
    ],
  };
}

function isSmallDesignCorner([r, _g, b]: Rgb): boolean {
  // 「皇」1文字デザイン: 紺背景 (32px以上 ≈ RGB(10-31, 41-55, 74-79)、16pxは格子線平均化で約(64, 78, 87))
  return b > r + 15 && r < 80;
}

function isLargeDesignCorner([r, _g, b]: Rgb): boolean {
  // 「将皇」2文字デザイン: 木目将棋盤背景 (例: RGB ≈ 210, 167, 109)
  return r > 140 && r > b + 40;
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

function decodeIcnsPackBitsCorner(payload: Buffer, size: number): Rgb {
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

  const bottomLeftIndex = (size - 1) * size;
  return [
    byteAt(planar, bottomLeftIndex),
    byteAt(planar, pixelCount + bottomLeftIndex),
    byteAt(planar, pixelCount * 2 + bottomLeftIndex),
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
  const decoded = decodePngCorner(fs.readFileSync(filePath));
  expect(decoded.width, filePath).toBe(expectedSize);
  expect(decoded.height, filePath).toBe(expectedSize);
  if (variant === 'small') {
    expect(
      isSmallDesignCorner(decoded.bottomLeft),
      `${filePath} bottomLeft=${decoded.bottomLeft.join(',')} should match small design`,
    ).toBe(true);
  } else {
    expect(
      isLargeDesignCorner(decoded.bottomLeft),
      `${filePath} bottomLeft=${decoded.bottomLeft.join(',')} should match large design`,
    ).toBe(true);
  }
}

describe('アプリアイコン・ブラウザアイコン資産', () => {
  it('マスター画像2種が存在し、2000x2000 の有効な JPEG である', () => {
    for (const fileName of ['icon-small.jpg', 'icon-large.jpg']) {
      const filePath = path.join(ASSETS_DIR, fileName);
      expect(fs.existsSync(filePath), `${fileName} should exist`).toBe(true);
      const dims = parseJpegDimensions(fs.readFileSync(filePath));
      expect(dims, fileName).toEqual({ width: 2000, height: 2000 });
    }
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

  it('src-tauri/icons/icon.ico と public/favicon.ico が期待通りのマルチ解像度・デザイン構成になっている', () => {
    const appIcoEntries = parseIco(
      fs.readFileSync(path.join(TAURI_ICONS_DIR, 'icon.ico')),
    );
    const appSizes = appIcoEntries
      .map((entry) => entry.width)
      .sort((a, b) => a - b);
    expect(appSizes).toEqual([16, 24, 32, 48, 64, 256]);

    for (const entry of appIcoEntries) {
      expect(entry.height).toBe(entry.width);
      const decoded = decodePngCorner(entry.data);
      expect(decoded.width).toBe(entry.width);
      expect(decoded.height).toBe(entry.height);
      if (entry.width < 128) {
        expect(
          isSmallDesignCorner(decoded.bottomLeft),
          `icon.ico ${entry.width}px bottomLeft=${decoded.bottomLeft.join(',')}`,
        ).toBe(true);
      } else {
        expect(
          isLargeDesignCorner(decoded.bottomLeft),
          `icon.ico ${entry.width}px bottomLeft=${decoded.bottomLeft.join(',')}`,
        ).toBe(true);
      }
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
      const decoded = decodePngCorner(entry.data);
      expect(decoded.width).toBe(entry.width);
      expect(decoded.height).toBe(entry.height);
      expect(
        isSmallDesignCorner(decoded.bottomLeft),
        `favicon.ico ${entry.width}px bottomLeft=${decoded.bottomLeft.join(',')}`,
      ).toBe(true);
    }
  });

  it('src-tauri/icons/icon.icns が全12チャンクを含み、解像度別に小・大デザインに使い分けられている', () => {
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
      const decoded = decodePngCorner(chunk.payload);
      expect(decoded.width, osType).toBe(size);
      expect(decoded.height, osType).toBe(size);
      if (variant === 'small') {
        expect(
          isSmallDesignCorner(decoded.bottomLeft),
          `ICNS ${osType} bottomLeft=${decoded.bottomLeft.join(',')}`,
        ).toBe(true);
      } else {
        expect(
          isLargeDesignCorner(decoded.bottomLeft),
          `ICNS ${osType} bottomLeft=${decoded.bottomLeft.join(',')}`,
        ).toBe(true);
      }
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
      const bottomLeft = decodeIcnsPackBitsCorner(rgbChunk.payload, size);
      expect(
        isSmallDesignCorner(bottomLeft),
        `ICNS ${rgbType} bottomLeft=${bottomLeft.join(',')}`,
      ).toBe(true);
      expect(maskChunk.payload.length, maskType).toBe(size * size);
    }
  });

  it('public/ のブラウザ用 PNG・index.html の link 参照・README.md のメインビジュアル参照が整合している', () => {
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
    expect(readme).toContain('assets/icon-large.jpg');
    expect(fs.existsSync(path.join(ASSETS_DIR, 'icon-large.jpg'))).toBe(true);
  });
});
