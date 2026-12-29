import { describe, expect, it, vi } from 'vitest';
import {
  createBrowserFileIOAdapter,
  createTauriFileIOAdapter,
  decodeGameFileBytes,
  MAX_GAME_FILE_SIZE_BYTES,
  parseLoadedGameFile,
  type TauriFileIODeps,
} from '@/services/fileIO';
import { serializePositionKey } from '@/shogi/board';
import { createGameSession, playMove, resignGame } from '@/shogi/game';
import { serializeKif } from '@/shogi/kif';
import { serializeSfen } from '@/shogi/sfen';
import { makeState } from '@/shogi/testHelpers';

let cachedSjisEncodeMap: Map<string, number[]> | null = null;

function encodeShiftJisForTest(text: string): Uint8Array {
  if (cachedSjisEncodeMap === null) {
    const decoder = new TextDecoder('shift_jis', { fatal: true });
    const map = new Map<string, number[]>();
    for (let b = 0; b <= 0x7f; b += 1) {
      map.set(String.fromCharCode(b), [b]);
    }
    for (let b = 0xa1; b <= 0xdf; b += 1) {
      map.set(decoder.decode(Uint8Array.from([b])), [b]);
    }
    for (const [start, end] of [
      [0x81, 0x9f],
      [0xe0, 0xfc],
    ] as const) {
      for (let hi = start; hi <= end; hi += 1) {
        for (let lo = 0x40; lo <= 0xfc; lo += 1) {
          if (lo === 0x7f) {
            continue;
          }
          try {
            const ch = decoder.decode(Uint8Array.from([hi, lo]));
            if (!map.has(ch)) {
              map.set(ch, [hi, lo]);
            }
          } catch {
            // 未割当のバイト列はスキップ
          }
        }
      }
    }
    cachedSjisEncodeMap = map;
  }

  const out: number[] = [];
  for (const ch of text) {
    const bytes = cachedSjisEncodeMap.get(ch);
    if (bytes === undefined) {
      throw new Error(`Unencodable Shift_JIS char in test: ${ch}`);
    }
    out.push(...bytes);
  }
  return Uint8Array.from(out);
}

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

  it('未対応拡張子・破損ファイル・非合法手・過大サイズ・NUL混入で例外を送出する', () => {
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

    expect(() =>
      parseLoadedGameFile({
        name: 'huge.kif',
        content: 'a'.repeat(MAX_GAME_FILE_SIZE_BYTES + 1),
      }),
    ).toThrowError(/上限（1 MB）/);

    expect(() =>
      parseLoadedGameFile({
        name: 'nul.kif',
        content: '手合割：平手\0\n',
      }),
    ).toThrowError(/バイナリ/);
  });
});

describe('fileIO: decodeGameFileBytes', () => {
  it('UTF-8（BOM有無）・Shift_JIS（CP932拡張文字含む）を自動判別し、1 MB 境界値を正しく判定する', () => {
    const encoder = new TextEncoder();

    // UTF-8 BOM なし
    const utf8Text = '手合割：平手\n手数----指手---------\n   1 ７六歩(77)\n';
    expect(
      decodeGameFileBytes(encoder.encode(utf8Text), 'kif', 'utf8.kif'),
    ).toBe(utf8Text);

    // UTF-8 BOM あり
    const utf8Bytes = encoder.encode(utf8Text);
    const bomBytes = new Uint8Array(utf8Bytes.length + 3);
    bomBytes.set([0xef, 0xbb, 0xbf], 0);
    bomBytes.set(utf8Bytes, 3);
    expect(decodeGameFileBytes(bomBytes, 'kif', 'bom.kif')).toBe(utf8Text);

    // Shift_JIS（Windows-31J / CP932 拡張文字・CRLF・しおり行・拡張ヘッダ）
    const sjisKif = [
      '#KIF version=2.0 encoding=Shift_JIS',
      '棋譜番号：42',
      '先手持ち時間：00:10:00',
      '先手：髙橋①',
      '手合割：平手',
      '&序盤の分岐',
      '手数----指手---------消費時間--',
      '   1 ７六歩(77)   (00:00:01/00:00:01)',
      '   2 投了',
      'まで1手で先手の勝ち',
      '',
    ].join('\r\n');
    const sjisBytes = encodeShiftJisForTest(sjisKif);
    const decodedSjis = decodeGameFileBytes(sjisBytes, 'kif', 'external.kif');
    expect(decodedSjis).toContain('髙橋①');
    const parsedSjis = parseLoadedGameFile({
      name: 'external.kif',
      content: decodedSjis,
    });
    expect(parsedSjis.history).toHaveLength(1);
    expect(parsedSjis.finalStatus).toEqual({
      type: 'resigned',
      winner: 'sente',
      loser: 'gote',
    });

    // ちょうど 1 MB の Shift_JIS（UTF-8 再エンコード時は 1 MB 超になるが正常に受理・パースできる）
    const baseHeader = '手合割：平手\n手数----指手---------\n   1 ７六歩(77)\n';
    const baseBytes = encodeShiftJisForTest(baseHeader);
    const remaining = MAX_GAME_FILE_SIZE_BYTES - baseBytes.byteLength;
    // '*'（1 byte）+ 日本語 'あ'（Shift_JIS 2 bytes, UTF-8 3 bytes）+ 末尾 ' '（奇数調整）
    const padCharCount = Math.floor((remaining - 1) / 2);
    const trailingAscii = remaining - 1 - padCharCount * 2;
    const commentLine = `*${'あ'.repeat(padCharCount)}${' '.repeat(trailingAscii)}`;
    const exact1MbKifBytes = encodeShiftJisForTest(
      `${commentLine}\n${baseHeader.slice(0, -1)}`,
    );
    expect(exact1MbKifBytes.byteLength).toBe(MAX_GAME_FILE_SIZE_BYTES);
    const exact1MbContent = decodeGameFileBytes(
      exact1MbKifBytes,
      'kif',
      'exact1mb.kif',
    );
    expect(encoder.encode(exact1MbContent).byteLength).toBeGreaterThan(
      MAX_GAME_FILE_SIZE_BYTES,
    );
    expect(
      parseLoadedGameFile({ name: 'exact1mb.kif', content: exact1MbContent })
        .history,
    ).toHaveLength(1);

    // 1 MB + 1 byte は拒否
    expect(() =>
      decodeGameFileBytes(
        new Uint8Array(MAX_GAME_FILE_SIZE_BYTES + 1).fill(0x61),
        'kif',
        'over.kif',
      ),
    ).toThrowError(/上限（1 MB）/);
  });

  it('バイナリ（NUL）・UTF-16 BOM・破損 UTF-8 BOM・不正バイト列・非 UTF-8 SFEN を拒否する', () => {
    // NUL バイト混入
    expect(() =>
      decodeGameFileBytes(
        Uint8Array.from([0x61, 0x00, 0x62]),
        'kif',
        'bin.kif',
      ),
    ).toThrowError(/バイナリ/);

    // UTF-16 LE / BE BOM（KIF・SFEN それぞれの案内文言も検証）
    expect(() =>
      decodeGameFileBytes(
        Uint8Array.from([0xff, 0xfe, 0x61, 0x00]),
        'kif',
        'utf16le.kif',
      ),
    ).toThrowError(/UTF-16.*UTF-8 または Shift_JIS/);
    expect(() =>
      decodeGameFileBytes(
        Uint8Array.from([0xfe, 0xff, 0x00, 0x61]),
        'kif',
        'utf16be.kif',
      ),
    ).toThrowError(/UTF-16/);
    expect(() =>
      decodeGameFileBytes(
        Uint8Array.from([0xff, 0xfe, 0x61, 0x00]),
        'sfen',
        'utf16le.sfen',
      ),
    ).toThrowError(/UTF-16.*UTF-8 形式/);

    // UTF-8 BOM 付きで不正バイト列（後続が有効な Shift_JIS バイト列でもフォールバックせず拒否）
    expect(() =>
      decodeGameFileBytes(
        Uint8Array.from([0xef, 0xbb, 0xbf, 0x82, 0xa0]),
        'kif',
        'bad-bom.kif',
      ),
    ).toThrowError(/UTF-8 エンコードが不正/);

    // UTF-8 でも Shift_JIS でも不正なバイト列
    expect(() =>
      decodeGameFileBytes(
        Uint8Array.from([0x80, 0xfd, 0xfe, 0xff]),
        'kif',
        'corrupt.kif',
      ),
    ).toThrowError(/文字コードを認識できません/);

    // 非 UTF-8 の SFEN ファイル
    const sjisBytes = encodeShiftJisForTest('手合');
    expect(() =>
      decodeGameFileBytes(sjisBytes, 'sfen', 'sjis.sfen'),
    ).toThrowError(/SFEN ファイルの文字コード/);
  });
});

describe('fileIO: createTauriFileIOAdapter', () => {
  it('保存・読込（Windows/POSIX パス・Shift_JIS）およびキャンセルを正しく処理する', async () => {
    const encoder = new TextEncoder();
    const mockDeps: TauriFileIODeps = {
      save: vi.fn<TauriFileIODeps['save']>(),
      open: vi.fn<TauriFileIODeps['open']>(),
      stat: vi.fn<TauriFileIODeps['stat']>(),
      readFile: vi.fn<TauriFileIODeps['readFile']>(),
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

    // 読込成功（Windows パス・Shift_JIS バイト列）
    const sjisText = '手合割：平手\r\n';
    const sjisBytes = encodeShiftJisForTest(sjisText);
    vi.mocked(mockDeps.open).mockResolvedValueOnce('C:\\games\\match.kif');
    vi.mocked(mockDeps.stat).mockResolvedValueOnce({
      size: sjisBytes.byteLength,
      isDirectory: false,
    });
    vi.mocked(mockDeps.readFile).mockResolvedValueOnce(sjisBytes);
    const opened = await adapter.openTextFile();
    expect(opened).toEqual({
      name: 'match.kif',
      content: sjisText,
    });

    // 読込成功（POSIX パスの配列返却を正規化）
    const sfenBytes = encoder.encode('sfen-content');
    vi.mocked(mockDeps.open).mockResolvedValueOnce(['/home/user/pos.sfen']);
    vi.mocked(mockDeps.stat).mockResolvedValueOnce({
      size: sfenBytes.byteLength,
      isDirectory: false,
    });
    vi.mocked(mockDeps.readFile).mockResolvedValueOnce(sfenBytes);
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

  it('未対応拡張子・ディレクトリ・1 MB 超過（事前 stat / TOCTOU 読込後）では安全に拒否する', async () => {
    const mockDeps: TauriFileIODeps = {
      save: vi.fn<TauriFileIODeps['save']>(),
      open: vi.fn<TauriFileIODeps['open']>(),
      stat: vi.fn<TauriFileIODeps['stat']>(),
      readFile: vi.fn<TauriFileIODeps['readFile']>(),
      writeTextFile: vi.fn<TauriFileIODeps['writeTextFile']>(),
    };
    const adapter = createTauriFileIOAdapter(mockDeps);

    // 未対応拡張子: stat / readFile を呼ばずに拒否
    vi.mocked(mockDeps.open).mockResolvedValueOnce('C:\\games\\notes.txt');
    await expect(adapter.openTextFile()).rejects.toThrow(
      /未対応のファイル形式/,
    );
    expect(mockDeps.stat).not.toHaveBeenCalled();
    expect(mockDeps.readFile).not.toHaveBeenCalled();

    // ディレクトリ: readFile を呼ばずに拒否
    vi.mocked(mockDeps.open).mockResolvedValueOnce('C:\\games\\dir.kif');
    vi.mocked(mockDeps.stat).mockResolvedValueOnce({
      size: 0,
      isDirectory: true,
    });
    await expect(adapter.openTextFile()).rejects.toThrow(/ディレクトリ/);
    expect(mockDeps.readFile).not.toHaveBeenCalled();

    // 事前サイズ超過: readFile を呼ばずに拒否
    vi.mocked(mockDeps.open).mockResolvedValueOnce('C:\\games\\large.kif');
    vi.mocked(mockDeps.stat).mockResolvedValueOnce({
      size: MAX_GAME_FILE_SIZE_BYTES + 1,
      isDirectory: false,
    });
    await expect(adapter.openTextFile()).rejects.toThrow(/上限（1 MB）/);
    expect(mockDeps.readFile).not.toHaveBeenCalled();

    // TOCTOU 対策: stat は上限内だが readFile 実バイト列が上限超過
    vi.mocked(mockDeps.open).mockResolvedValueOnce('C:\\games\\growing.kif');
    vi.mocked(mockDeps.stat).mockResolvedValueOnce({
      size: 100,
      isDirectory: false,
    });
    vi.mocked(mockDeps.readFile).mockResolvedValueOnce(
      new Uint8Array(MAX_GAME_FILE_SIZE_BYTES + 1).fill(0x61),
    );
    await expect(adapter.openTextFile()).rejects.toThrow(/上限（1 MB）/);
  });
});

describe('fileIO: createBrowserFileIOAdapter', () => {
  it('ブラウザフォールバックの保存とファイル選択（UTF-8 / Shift_JIS）・上限超過事前拒否・キャンセルを処理する', async () => {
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

    // openTextFile: UTF-8 SFEN ファイル選択で内容を返す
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

    // openTextFile: Shift_JIS KIF ファイル選択で正しくデコードされる
    const sjisKif = '手合割：平手\r\n';
    const sjisBytes = encodeShiftJisForTest(sjisKif);
    const inputSjisSpy = vi
      .spyOn(HTMLInputElement.prototype, 'click')
      .mockImplementation(function (this: HTMLInputElement) {
        const file = new File([new Uint8Array(sjisBytes)], 'legacy.kif', {
          type: 'text/plain',
        });
        Object.defineProperty(this, 'files', {
          value: [file],
          configurable: true,
        });
        this.dispatchEvent(new Event('change'));
      });
    try {
      const selectedSjis = await adapter.openTextFile();
      expect(selectedSjis).toEqual({ name: 'legacy.kif', content: sjisKif });
    } finally {
      inputSjisSpy.mockRestore();
    }

    // openTextFile: 未対応拡張子は arrayBuffer() を呼ばずに拒否される
    const unsupportedArrayBufferSpy = vi.fn<File['arrayBuffer']>();
    const inputUnsupportedSpy = vi
      .spyOn(HTMLInputElement.prototype, 'click')
      .mockImplementation(function (this: HTMLInputElement) {
        const file = new File(['hello'], 'notes.txt', { type: 'text/plain' });
        file.arrayBuffer = unsupportedArrayBufferSpy;
        Object.defineProperty(this, 'files', {
          value: [file],
          configurable: true,
        });
        this.dispatchEvent(new Event('change'));
      });
    try {
      await expect(adapter.openTextFile()).rejects.toThrow(
        /未対応のファイル形式/,
      );
      expect(unsupportedArrayBufferSpy).not.toHaveBeenCalled();
    } finally {
      inputUnsupportedSpy.mockRestore();
    }

    // openTextFile: 上限超過ファイルは arrayBuffer() を呼ばずに拒否される
    const arrayBufferSpy = vi.fn<File['arrayBuffer']>();
    const inputOversizedSpy = vi
      .spyOn(HTMLInputElement.prototype, 'click')
      .mockImplementation(function (this: HTMLInputElement) {
        const file = new File(['small'], 'huge.kif', { type: 'text/plain' });
        Object.defineProperty(file, 'size', {
          value: MAX_GAME_FILE_SIZE_BYTES + 1,
          configurable: true,
        });
        file.arrayBuffer = arrayBufferSpy;
        Object.defineProperty(this, 'files', {
          value: [file],
          configurable: true,
        });
        this.dispatchEvent(new Event('change'));
      });
    try {
      await expect(adapter.openTextFile()).rejects.toThrow(/上限（1 MB）/);
      expect(arrayBufferSpy).not.toHaveBeenCalled();
    } finally {
      inputOversizedSpy.mockRestore();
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
