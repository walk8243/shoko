import { isTauri } from '@tauri-apps/api/core';
import { open, save } from '@tauri-apps/plugin-dialog';
import { readFile, stat, writeTextFile } from '@tauri-apps/plugin-fs';
import { createGameSessionFromSfen } from '@/shogi/game';
import { parseKif } from '@/shogi/kif';
import type { GameSession } from '@/shogi/types';

export type GameFileFormat = 'kif' | 'sfen';

export interface SaveTextFileRequest {
  readonly content: string;
  readonly defaultFileName: string;
  readonly format: GameFileFormat;
}

export interface OpenedTextFile {
  readonly name: string;
  readonly content: string;
}

export interface FileIOAdapter {
  /** 保存先を選択して UTF-8 テキストを保存する。キャンセル時は null を返す */
  saveTextFile(request: SaveTextFileRequest): Promise<string | null>;
  /** 棋譜（.kif）または局面（.sfen）ファイルを選択して読み込む。キャンセル時は null を返す */
  openTextFile(): Promise<OpenedTextFile | null>;
}

/** 読込を許可する `.kif` / `.sfen` ファイルの最大サイズ（1 MB = 1,048,576 bytes） */
export const MAX_GAME_FILE_SIZE_BYTES = 1024 * 1024;

export interface TauriFileStat {
  readonly size: number;
  readonly isDirectory?: boolean | undefined;
}

export interface TauriFileIODeps {
  readonly open: typeof open;
  readonly save: typeof save;
  readonly stat: (path: string | URL) => Promise<TauriFileStat>;
  readonly readFile: (path: string | URL) => Promise<Uint8Array>;
  readonly writeTextFile: typeof writeTextFile;
}

function getSaveFilters(format: GameFileFormat) {
  if (format === 'sfen') {
    return [{ name: 'SFEN 局面ファイル (*.sfen)', extensions: ['sfen'] }];
  }
  return [{ name: 'KIF 棋譜ファイル (*.kif)', extensions: ['kif'] }];
}

const OPEN_FILTERS = [
  {
    name: '棋譜・局面ファイル (*.kif, *.sfen)',
    extensions: ['kif', 'sfen'],
  },
  { name: 'KIF 棋譜ファイル (*.kif)', extensions: ['kif'] },
  { name: 'SFEN 局面ファイル (*.sfen)', extensions: ['sfen'] },
];

export function extractFileName(filePath: string): string {
  const parts = filePath.split(/[\\/]/);
  const last = parts[parts.length - 1];
  return last !== undefined && last.length > 0 ? last : filePath;
}

export function resolveGameFileFormat(fileName: string): GameFileFormat {
  const dotIndex = fileName.lastIndexOf('.');
  const extension = dotIndex >= 0 ? fileName.slice(dotIndex).toLowerCase() : '';
  if (extension === '.kif') {
    return 'kif';
  }
  if (extension === '.sfen') {
    return 'sfen';
  }
  throw new Error(
    `未対応のファイル形式です（${fileName}）。.kif または .sfen ファイルを選択してください。`,
  );
}

export function assertValidGameFileSize(
  byteLength: number,
  fileName: string,
): void {
  if (!Number.isFinite(byteLength) || byteLength < 0) {
    throw new Error(`ファイルサイズが不正です（${fileName}）。`);
  }
  if (byteLength > MAX_GAME_FILE_SIZE_BYTES) {
    throw new Error(
      `ファイルサイズが上限（1 MB）を超えています（${fileName}）。`,
    );
  }
}

/**
 * 生バイト列をサイズ・バイナリ・BOM チェックの上で文字列へデコードする。
 * `.kif` は UTF-8 優先 → Shift_JIS（Windows-31J / CP932 包含）フォールバック、
 * `.sfen` は UTF-8 のみを厳密に受理する。
 */
export function decodeGameFileBytes(
  bytes: Uint8Array,
  format: GameFileFormat,
  fileName: string,
): string {
  assertValidGameFileSize(bytes.byteLength, fileName);

  // UTF-16 ASCII 文字は NUL バイトを含むため、NUL チェックより先に UTF-16 BOM を判定する
  if (
    (bytes[0] === 0xff && bytes[1] === 0xfe) ||
    (bytes[0] === 0xfe && bytes[1] === 0xff)
  ) {
    const supportedEncodings =
      format === 'sfen' ? 'UTF-8' : 'UTF-8 または Shift_JIS';
    throw new Error(
      `未対応の文字エンコーディング（UTF-16）です（${fileName}）。${supportedEncodings} 形式のファイルを選択してください。`,
    );
  }

  if (bytes.includes(0x00)) {
    throw new Error(
      `バイナリファイルまたは不正なデータが含まれています（${fileName}）。`,
    );
  }

  const utf8Decoder = new TextDecoder('utf-8', { fatal: true });

  // UTF-8 BOM が明示されている場合は破損時でも Shift_JIS へフォールバックしない
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    try {
      return utf8Decoder.decode(bytes);
    } catch {
      throw new Error(
        `ファイルの文字コードを認識できませんでした（${fileName}）。UTF-8 エンコードが不正です。`,
      );
    }
  }

  try {
    return utf8Decoder.decode(bytes);
  } catch {
    if (format === 'sfen') {
      throw new Error(
        `SFEN ファイルの文字コードを認識できませんでした（${fileName}）。UTF-8 形式のファイルを選択してください。`,
      );
    }
  }

  try {
    return new TextDecoder('shift_jis', { fatal: true }).decode(bytes);
  } catch {
    throw new Error(
      `KIF ファイルの文字コードを認識できませんでした（${fileName}）。UTF-8 または Shift_JIS 形式のファイルを選択してください。`,
    );
  }
}

export function createTauriFileIOAdapter(
  deps: TauriFileIODeps = { open, save, stat, readFile, writeTextFile },
): FileIOAdapter {
  return {
    async saveTextFile(request) {
      const selectedPath = await deps.save({
        defaultPath: request.defaultFileName,
        filters: getSaveFilters(request.format),
      });
      if (selectedPath === null || selectedPath.length === 0) {
        return null;
      }
      await deps.writeTextFile(selectedPath, request.content);
      return selectedPath;
    },

    async openTextFile() {
      const selected = await deps.open({
        multiple: false,
        directory: false,
        filters: OPEN_FILTERS,
      });
      const selectedPath = Array.isArray(selected) ? selected[0] : selected;
      if (
        selectedPath === null ||
        selectedPath === undefined ||
        selectedPath.length === 0
      ) {
        return null;
      }
      const name = extractFileName(selectedPath);
      const format = resolveGameFileFormat(name);
      const info = await deps.stat(selectedPath);
      if (info.isDirectory === true) {
        throw new Error(
          `ディレクトリは読み込めません（${name}）。ファイルを選択してください。`,
        );
      }
      assertValidGameFileSize(info.size, name);
      const bytes = await deps.readFile(selectedPath);
      const content = decodeGameFileBytes(bytes, format, name);
      return {
        name,
        content,
      };
    },
  };
}

export function createBrowserFileIOAdapter(): FileIOAdapter {
  return {
    async saveTextFile(request) {
      const blob = new Blob([request.content], {
        type: 'text/plain;charset=utf-8',
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = request.defaultFileName;
      link.style.display = 'none';
      document.body.appendChild(link);
      try {
        link.click();
      } finally {
        link.remove();
        window.setTimeout(() => {
          URL.revokeObjectURL(url);
        }, 1000);
      }
      return request.defaultFileName;
    },

    openTextFile() {
      return new Promise<OpenedTextFile | null>((resolve, reject) => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.kif,.sfen';
        input.style.display = 'none';

        let settled = false;
        const cleanup = () => {
          input.removeEventListener('change', onChange);
          input.removeEventListener('cancel', onCancel);
          input.remove();
        };

        const onCancel = () => {
          if (settled) {
            return;
          }
          settled = true;
          cleanup();
          resolve(null);
        };

        const onChange = () => {
          if (settled) {
            return;
          }
          settled = true;
          const file = input.files?.[0];
          cleanup();
          if (file === undefined) {
            resolve(null);
            return;
          }
          void (async () => {
            try {
              const format = resolveGameFileFormat(file.name);
              assertValidGameFileSize(file.size, file.name);
              const buffer = await file.arrayBuffer();
              const content = decodeGameFileBytes(
                new Uint8Array(buffer),
                format,
                file.name,
              );
              resolve({ name: file.name, content });
            } catch (error) {
              reject(error);
            }
          })();
        };

        input.addEventListener('change', onChange);
        input.addEventListener('cancel', onCancel);
        document.body.appendChild(input);
        try {
          input.click();
        } catch (error) {
          settled = true;
          cleanup();
          reject(error);
        }
      });
    },
  };
}

/** 実行環境（Tauri / ブラウザ）に応じて適切なアダプタへ委譲するデフォルト実装 */
export const defaultFileIOAdapter: FileIOAdapter = {
  saveTextFile(request) {
    const adapter = isTauri()
      ? createTauriFileIOAdapter()
      : createBrowserFileIOAdapter();
    return adapter.saveTextFile(request);
  },
  openTextFile() {
    const adapter = isTauri()
      ? createTauriFileIOAdapter()
      : createBrowserFileIOAdapter();
    return adapter.openTextFile();
  },
};

/** 拡張子に応じて `.kif` または `.sfen` テキストを解析し `GameSession` を返す */
export function parseLoadedGameFile(file: OpenedTextFile): GameSession {
  const format = resolveGameFileFormat(file.name);
  // Shift_JIS 1 MB 以下の正常ファイルが UTF-8 再エンコードで 1 MB 超になり誤拒否されないよう、
  // UTF-16 コード単位長（<= 1 MB の UTF-8/Shift_JIS は必ず <= 1,048,576）で多層防御を行う
  assertValidGameFileSize(file.content.length, file.name);
  if (file.content.includes('\0')) {
    throw new Error(
      `バイナリファイルまたは不正なデータが含まれています（${file.name}）。`,
    );
  }
  if (format === 'kif') {
    return parseKif(file.content);
  }
  return createGameSessionFromSfen(file.content);
}
