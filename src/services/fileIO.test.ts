import { describe, expect, it, vi } from 'vitest';
import {
  createBrowserFileIOAdapter,
  createTauriFileIOAdapter,
  parseLoadedGameFile,
  type TauriFileIODeps,
} from '@/services/fileIO';
import { serializePositionKey } from '@/shogi/board';
import { createGameSession, playMove, resignGame } from '@/shogi/game';
import { serializeKif } from '@/shogi/kif';
import { serializeSfen } from '@/shogi/sfen';
import { makeState } from '@/shogi/testHelpers';

describe('fileIO: parseLoadedGameFile', () => {
  it('.kif（大文字拡張子含む）と .sfen を正しく読み込んで GameSession を返す', () => {
    let session = createGameSession();
    session = playMove(session, {
      kind: 'move',
      from: { file: 7, rank: 7 },
      to: { file: 7, rank: 6 },
      pieceType: 'pawn',
      promote: false,
    });
    session = resignGame(session);
    const kifText = serializeKif(session);

    const parsedKif = parseLoadedGameFile({
      name: 'sample.KIF',
      content: kifText,
    });
    expect(parsedKif.history).toHaveLength(1);
    expect(parsedKif.finalStatus).toEqual({
      type: 'resigned',
      winner: 'sente',
      loser: 'gote',
    });

    const customState = makeState(
      [
        { file: 5, rank: 1, owner: 'gote', type: 'king' },
        { file: 5, rank: 9, owner: 'sente', type: 'king' },
        { file: 5, rank: 3, owner: 'sente', type: 'gold' },
      ],
      'sente',
      { gold: 1 },
    );
    const sfenText = serializeSfen(customState, { moveNumber: 5 });
    const parsedSfen = parseLoadedGameFile({
      name: 'position.SFEN',
      content: sfenText,
    });
    expect(parsedSfen.history).toHaveLength(0);
    expect(serializePositionKey(parsedSfen.state)).toBe(
      serializePositionKey(customState),
    );
  });

  it('未対応拡張子・破損ファイル・非合法手を含むファイルで例外を送出する', () => {
    expect(() =>
      parseLoadedGameFile({ name: 'memo.txt', content: 'hello' }),
    ).toThrowError(/未対応のファイル形式/);

    expect(() =>
      parseLoadedGameFile({ name: 'noext', content: 'hello' }),
    ).toThrowError(/未対応のファイル形式/);

    expect(() =>
      parseLoadedGameFile({ name: 'broken.kif', content: '壊れた棋譜' }),
    ).toThrowError();

    expect(() =>
      parseLoadedGameFile({
        name: 'illegal.kif',
        content: '手合割：平手\n手数----指手---------\n   1 ７五歩(77)\n',
      }),
    ).toThrowError();

    expect(() =>
      parseLoadedGameFile({ name: 'broken.sfen', content: 'invalid-sfen' }),
    ).toThrowError();
  });
});

describe('fileIO: createTauriFileIOAdapter', () => {
  it('保存・読込（Windows/POSIX パス）およびキャンセルを正しく処理する', async () => {
    const mockDeps: TauriFileIODeps = {
      save: vi.fn<TauriFileIODeps['save']>(),
      open: vi.fn<TauriFileIODeps['open']>(),
      readTextFile: vi.fn<TauriFileIODeps['readTextFile']>(),
      writeTextFile: vi.fn<TauriFileIODeps['writeTextFile']>(),
    };
    const adapter = createTauriFileIOAdapter(mockDeps);

    // 保存成功（KIF）
    vi.mocked(mockDeps.save).mockResolvedValueOnce('C:\\games\\test.kif');
    vi.mocked(mockDeps.writeTextFile).mockResolvedValueOnce(undefined);
    const saved = await adapter.saveTextFile({
      content: 'kif-body',
      defaultFileName: 'shoko.kif',
      format: 'kif',
    });
    expect(saved).toBe('C:\\games\\test.kif');
    expect(mockDeps.save).toHaveBeenCalledWith({
      defaultPath: 'shoko.kif',
      filters: [{ name: 'KIF 棋譜ファイル (*.kif)', extensions: ['kif'] }],
    });
    expect(mockDeps.writeTextFile).toHaveBeenCalledWith(
      'C:\\games\\test.kif',
      'kif-body',
    );

    // 保存キャンセル時は writeTextFile を呼ばない
    vi.mocked(mockDeps.save).mockResolvedValueOnce(null);
    const cancelledSave = await adapter.saveTextFile({
      content: 'sfen-body',
      defaultFileName: 'shoko.sfen',
      format: 'sfen',
    });
    expect(cancelledSave).toBeNull();
    expect(mockDeps.writeTextFile).toHaveBeenCalledTimes(1);

    // 読込成功（Windows パスからファイル名抽出）
    vi.mocked(mockDeps.open).mockResolvedValueOnce('C:\\games\\match.kif');
    vi.mocked(mockDeps.readTextFile).mockResolvedValueOnce('loaded-content');
    const opened = await adapter.openTextFile();
    expect(opened).toEqual({
      name: 'match.kif',
      content: 'loaded-content',
    });

    // 読込成功（POSIX パスの配列返却を正規化）
    vi.mocked(mockDeps.open).mockResolvedValueOnce(['/home/user/pos.sfen']);
    vi.mocked(mockDeps.readTextFile).mockResolvedValueOnce('sfen-content');
    const openedPosix = await adapter.openTextFile();
    expect(openedPosix).toEqual({
      name: 'pos.sfen',
      content: 'sfen-content',
    });

    // 読込キャンセル（null および空文字）
    vi.mocked(mockDeps.open).mockResolvedValueOnce(null);
    expect(await adapter.openTextFile()).toBeNull();
    vi.mocked(mockDeps.open).mockResolvedValueOnce('');
    expect(await adapter.openTextFile()).toBeNull();
  });
});

describe('fileIO: createBrowserFileIOAdapter', () => {
  it('ブラウザフォールバックの保存とファイル選択・キャンセルを処理する', async () => {
    const adapter = createBrowserFileIOAdapter();

    const createObjectUrlSpy = vi
      .spyOn(URL, 'createObjectURL')
      .mockReturnValue('blob:mock-url');
    const revokeObjectUrlSpy = vi
      .spyOn(URL, 'revokeObjectURL')
      .mockImplementation(() => {});
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});

    vi.useFakeTimers();
    try {
      const savedName = await adapter.saveTextFile({
        content: 'test-content',
        defaultFileName: 'game.kif',
        format: 'kif',
      });
      expect(savedName).toBe('game.kif');
      expect(createObjectUrlSpy).toHaveBeenCalledTimes(1);
      expect(clickSpy).toHaveBeenCalledTimes(1);
      // ダウンロード開始前に同期解放されないことを確認し、猶予時間後に解放されることを確認
      expect(revokeObjectUrlSpy).not.toHaveBeenCalled();
      vi.advanceTimersByTime(999);
      expect(revokeObjectUrlSpy).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(revokeObjectUrlSpy).toHaveBeenCalledWith('blob:mock-url');
    } finally {
      vi.useRealTimers();
      createObjectUrlSpy.mockRestore();
      revokeObjectUrlSpy.mockRestore();
      clickSpy.mockRestore();
    }

    // openTextFile: キャンセルイベントで null を返す
    const inputClickSpy = vi
      .spyOn(HTMLInputElement.prototype, 'click')
      .mockImplementation(function (this: HTMLInputElement) {
        this.dispatchEvent(new Event('cancel'));
      });
    try {
      const cancelled = await adapter.openTextFile();
      expect(cancelled).toBeNull();
    } finally {
      inputClickSpy.mockRestore();
    }

    // openTextFile: ファイル選択で内容を返す
    const inputSelectSpy = vi
      .spyOn(HTMLInputElement.prototype, 'click')
      .mockImplementation(function (this: HTMLInputElement) {
        const file = new File(['sfen-data'], 'pos.sfen', {
          type: 'text/plain',
        });
        Object.defineProperty(this, 'files', {
          value: [file],
          configurable: true,
        });
        this.dispatchEvent(new Event('change'));
      });
    try {
      const selected = await adapter.openTextFile();
      expect(selected).toEqual({ name: 'pos.sfen', content: 'sfen-data' });
    } finally {
      inputSelectSpy.mockRestore();
    }

    // openTextFile: click() 例外発生時もDOMから <input> が確実にクリーンアップされる
    const inputThrowSpy = vi
      .spyOn(HTMLInputElement.prototype, 'click')
      .mockImplementation(() => {
        throw new Error('blocked by browser');
      });
    try {
      await expect(adapter.openTextFile()).rejects.toThrow(
        'blocked by browser',
      );
      expect(document.querySelector('input[type="file"]')).toBeNull();
    } finally {
      inputThrowSpy.mockRestore();
    }
  });
});
