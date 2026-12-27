import { isTauri } from '@tauri-apps/api/core';
import { open, save } from '@tauri-apps/plugin-dialog';
import { readTextFile, writeTextFile } from '@tauri-apps/plugin-fs';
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

export interface TauriFileIODeps {
  readonly open: typeof open;
  readonly save: typeof save;
  readonly readTextFile: typeof readTextFile;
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

export function createTauriFileIOAdapter(
  deps: TauriFileIODeps = { open, save, readTextFile, writeTextFile },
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
      const content = await deps.readTextFile(selectedPath);
      return {
        name: extractFileName(selectedPath),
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
          file.text().then(
            (content) => resolve({ name: file.name, content }),
            (error) => reject(error),
          );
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
  const dotIndex = file.name.lastIndexOf('.');
  const extension =
    dotIndex >= 0 ? file.name.slice(dotIndex).toLowerCase() : '';
  if (extension === '.kif') {
    return parseKif(file.content);
  }
  if (extension === '.sfen') {
    return createGameSessionFromSfen(file.content);
  }
  throw new Error(
    `未対応のファイル形式です（${file.name}）。.kif または .sfen ファイルを選択してください。`,
  );
}
