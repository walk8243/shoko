import { describe, expect, it } from 'vitest';
import { createInitialGameState, getPieceAt } from './initialPosition';
import { INITIAL_SFEN, parseSfen, serializeSfen } from './sfen';
import { createEmptyBoard, makeState, makeStateFromSfen } from './testHelpers';
import type { GameState, Piece } from './types';

describe('sfen: 平手初期局面・空白・手数', () => {
  it('INITIAL_SFEN が平手初期局面と相互変換できる', () => {
    const parsed = parseSfen(INITIAL_SFEN);
    const initial = createInitialGameState();

    expect(parsed.moveNumber).toBe(1);
    expect(parsed.state).toEqual(initial);
    expect(serializeSfen(initial)).toBe(INITIAL_SFEN);
    expect(serializeSfen(parsed.state, { moveNumber: parsed.moveNumber })).toBe(
      INITIAL_SFEN,
    );
  });

  it('前後空白・複数空白区切りを許容し、第4フィールド省略時は手数1になる', () => {
    const sfenWithoutMoveNumber =
      '  lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL   b\t-  ';
    const parsed = parseSfen(sfenWithoutMoveNumber);

    expect(parsed.moveNumber).toBe(1);
    expect(parsed.state).toEqual(createInitialGameState());
  });

  it('任意の手数をパース・シリアライズできる', () => {
    const sfen42 =
      'lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL w - 42';
    const parsed42 = parseSfen(sfen42);
    expect(parsed42.moveNumber).toBe(42);
    expect(parsed42.state.turn).toBe('gote');
    expect(serializeSfen(parsed42.state, { moveNumber: 42 })).toBe(sfen42);

    const sfen100 =
      'lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 100';
    const parsed100 = parseSfen(sfen100);
    expect(parsed100.moveNumber).toBe(100);
    expect(serializeSfen(parsed100.state, { moveNumber: 100 })).toBe(sfen100);

    const maxSafe = Number.MAX_SAFE_INTEGER;
    const sfenMax = `9/9/9/9/9/9/9/9/9 b - ${maxSafe}`;
    const parsedMax = parseSfen(sfenMax);
    expect(parsedMax.moveNumber).toBe(maxSafe);
    expect(serializeSfen(parsedMax.state, { moveNumber: maxSafe })).toBe(
      sfenMax,
    );
  });
});

describe('sfen: 全駒種・成駒・座標・持ち駒・部分局面', () => {
  it('先手・後手の全生駒8種と全成駒6種の座標とラウンドトリップが正しい', () => {
    const sfen =
      'krbgsnlp1/+R+B+S+N+L+P3/9/9/9/9/9/+r+b+s+n+l+p3/KRBGSNLP1 b - 1';
    const parsed = parseSfen(sfen);
    const { board } = parsed.state;

    // 1段: 後手の生駒8種（9筋→2筋、1筋は空）
    expect(getPieceAt(board, { file: 9, rank: 1 })).toEqual({
      owner: 'gote',
      type: 'king',
      promoted: false,
    });
    expect(getPieceAt(board, { file: 8, rank: 1 })).toEqual({
      owner: 'gote',
      type: 'rook',
      promoted: false,
    });
    expect(getPieceAt(board, { file: 7, rank: 1 })).toEqual({
      owner: 'gote',
      type: 'bishop',
      promoted: false,
    });
    expect(getPieceAt(board, { file: 6, rank: 1 })).toEqual({
      owner: 'gote',
      type: 'gold',
      promoted: false,
    });
    expect(getPieceAt(board, { file: 5, rank: 1 })).toEqual({
      owner: 'gote',
      type: 'silver',
      promoted: false,
    });
    expect(getPieceAt(board, { file: 4, rank: 1 })).toEqual({
      owner: 'gote',
      type: 'knight',
      promoted: false,
    });
    expect(getPieceAt(board, { file: 3, rank: 1 })).toEqual({
      owner: 'gote',
      type: 'lance',
      promoted: false,
    });
    expect(getPieceAt(board, { file: 2, rank: 1 })).toEqual({
      owner: 'gote',
      type: 'pawn',
      promoted: false,
    });
    expect(getPieceAt(board, { file: 1, rank: 1 })).toBeNull();

    // 2段: 先手の成駒6種（9筋→4筋）
    expect(getPieceAt(board, { file: 9, rank: 2 })).toEqual({
      owner: 'sente',
      type: 'rook',
      promoted: true,
    });
    expect(getPieceAt(board, { file: 8, rank: 2 })).toEqual({
      owner: 'sente',
      type: 'bishop',
      promoted: true,
    });
    expect(getPieceAt(board, { file: 7, rank: 2 })).toEqual({
      owner: 'sente',
      type: 'silver',
      promoted: true,
    });
    expect(getPieceAt(board, { file: 6, rank: 2 })).toEqual({
      owner: 'sente',
      type: 'knight',
      promoted: true,
    });
    expect(getPieceAt(board, { file: 5, rank: 2 })).toEqual({
      owner: 'sente',
      type: 'lance',
      promoted: true,
    });
    expect(getPieceAt(board, { file: 4, rank: 2 })).toEqual({
      owner: 'sente',
      type: 'pawn',
      promoted: true,
    });

    // 8段: 後手の成駒6種
    expect(getPieceAt(board, { file: 9, rank: 8 })).toEqual({
      owner: 'gote',
      type: 'rook',
      promoted: true,
    });
    expect(getPieceAt(board, { file: 4, rank: 8 })).toEqual({
      owner: 'gote',
      type: 'pawn',
      promoted: true,
    });

    // 9段: 先手の生駒8種
    expect(getPieceAt(board, { file: 9, rank: 9 })).toEqual({
      owner: 'sente',
      type: 'king',
      promoted: false,
    });
    expect(getPieceAt(board, { file: 2, rank: 9 })).toEqual({
      owner: 'sente',
      type: 'pawn',
      promoted: false,
    });

    expect(serializeSfen(parsed.state, { moveNumber: parsed.moveNumber })).toBe(
      sfen,
    );
  });

  it('持ち駒の全7種・2桁表記を正しくラウンドトリップし、非標準順を正規化する', () => {
    const nonCanonical = '9/9/9/9/9/9/9/9/9 w 18p2BRg3sn4l2GSLNP 15';
    const parsed = parseSfen(nonCanonical);

    expect(parsed.state.turn).toBe('gote');
    expect(parsed.moveNumber).toBe(15);
    expect(parsed.state.hands).toEqual({
      sente: {
        rook: 1,
        bishop: 2,
        gold: 2,
        silver: 1,
        knight: 1,
        lance: 1,
        pawn: 1,
      },
      gote: {
        rook: 0,
        bishop: 0,
        gold: 1,
        silver: 3,
        knight: 1,
        lance: 4,
        pawn: 18,
      },
    });
    expect(serializeSfen(parsed.state, { moveNumber: parsed.moveNumber })).toBe(
      '9/9/9/9/9/9/9/9/9 w R2B2GSNLPg3sn4l18p 15',
    );

    const goteOnlySfen = '9/9/9/9/9/9/9/9/9 b 2p 3';
    const goteOnlyParsed = parseSfen(goteOnlySfen);
    expect(goteOnlyParsed.state.hands.gote.pawn).toBe(2);
    expect(
      serializeSfen(goteOnlyParsed.state, {
        moveNumber: goteOnlyParsed.moveNumber,
      }),
    ).toBe(goteOnlySfen);
  });

  it('玉なし部分局面および完全空盤面をラウンドトリップできる', () => {
    const emptySfen = '9/9/9/9/9/9/9/9/9 b - 1';
    const emptyParsed = parseSfen(emptySfen);
    expect(serializeSfen(emptyParsed.state)).toBe(emptySfen);

    const partialSfen = '9/4r4/9/9/4+P4/9/9/9/9 b G 7';
    const partialParsed = parseSfen(partialSfen);
    expect(getPieceAt(partialParsed.state.board, { file: 5, rank: 2 })).toEqual(
      {
        owner: 'gote',
        type: 'rook',
        promoted: false,
      },
    );
    expect(getPieceAt(partialParsed.state.board, { file: 5, rank: 5 })).toEqual(
      {
        owner: 'sente',
        type: 'pawn',
        promoted: true,
      },
    );
    expect(
      serializeSfen(partialParsed.state, {
        moveNumber: partialParsed.moveNumber,
      }),
    ).toBe(partialSfen);
  });
});

describe('testHelpers: 共通局面ビルダー', () => {
  it('makeStateFromSfen と makeState が等価な局面を返す', () => {
    const fromSfen = makeStateFromSfen('4k4/9/4+P4/9/9/9/9/9/4K4 w R2p 12');
    const fromBuilder = makeState(
      [
        { file: 5, rank: 1, owner: 'gote', type: 'king' },
        { file: 5, rank: 3, owner: 'sente', type: 'pawn', promoted: true },
        { file: 5, rank: 9, owner: 'sente', type: 'king' },
      ],
      'gote',
      { rook: 1 },
      { pawn: 2 },
    );

    expect(fromSfen).toEqual(fromBuilder);
  });

  it('createEmptyBoard の各段が独立した配列インスタンスを持つ', () => {
    const board = createEmptyBoard();
    expect(board).toHaveLength(9);
    for (let i = 0; i < board.length; i += 1) {
      for (let j = i + 1; j < board.length; j += 1) {
        expect(board[i]).not.toBe(board[j]);
      }
    }
  });
});

describe('sfen: 異常系バリデーション', () => {
  const validBoard = '9/9/9/9/9/9/9/9/9';

  it.each([
    ['空文字', ''],
    ['空白のみ', '   \t\n  '],
    ['フィールド数2', `${validBoard} b`],
    ['フィールド数5', `${validBoard} b - 1 extra`],
    ['段数8', '9/9/9/9/9/9/9/9 b - 1'],
    ['段数10', '9/9/9/9/9/9/9/9/9/9 b - 1'],
    ['空段', '9//9/9/9/9/9/9/9 b - 1'],
    ['先頭スラッシュ', '/9/9/9/9/9/9/9/9 b - 1'],
    ['末尾スラッシュ', '9/9/9/9/9/9/9/9/ b - 1'],
    ['各段マス数8', '8/9/9/9/9/9/9/9/9 b - 1'],
    ['各段マス数10', '9p/9/9/9/9/9/9/9/9 b - 1'],
    ['連続数字', '45/9/9/9/9/9/9/9/9 b - 1'],
    ['数字0', '09/9/9/9/9/9/9/9/9 b - 1'],
    ['未定義駒文字', '8x/9/9/9/9/9/9/9/9 b - 1'],
    [
      '非ASCIIケースフォールディング文字（盤面）',
      '\u017f8/9/9/9/9/9/9/9/9 b - 1',
    ],
    [
      '非ASCIIケースフォールディング文字（成駒）',
      '+\u017f8/9/9/9/9/9/9/9/9 b - 1',
    ],
    ['先手玉成り +K', '+K8/9/9/9/9/9/9/9/9 b - 1'],
    ['後手玉成り +k', '+k8/9/9/9/9/9/9/9/9 b - 1'],
    ['先手金成り +G', '+G8/9/9/9/9/9/9/9/9 b - 1'],
    ['後手金成り +g', '+g8/9/9/9/9/9/9/9/9 b - 1'],
    ['末尾単独 +', '8+/9/9/9/9/9/9/9/9 b - 1'],
    ['二重成り ++P', '++P7/9/9/9/9/9/9/9/9 b - 1'],
    ['+ の後ろが数字', '+17/9/9/9/9/9/9/9/9 b - 1'],
    ['不正手番 s', `${validBoard} s - 1`],
    ['不正手番 B', `${validBoard} B - 1`],
    ['不正手番 W', `${validBoard} W - 1`],
    ['持ち駒に K', `${validBoard} b K 1`],
    ['持ち駒に k', `${validBoard} b k 1`],
    ['持ち駒に 2K', `${validBoard} b 2K 1`],
    ['持ち駒に成駒 +P', `${validBoard} b +P 1`],
    ['持ち駒に 2+P', `${validBoard} b 2+P 1`],
    ['持ち駒に -P', `${validBoard} b -P 1`],
    ['持ち駒に P-', `${validBoard} b P- 1`],
    ['持ち駒に非ASCIIケースフォールディング文字', `${validBoard} b \u017f 1`],
    ['持ち駒に 0P', `${validBoard} b 0P 1`],
    ['持ち駒に 1P', `${validBoard} b 1P 1`],
    ['持ち駒に 02P', `${validBoard} b 02P 1`],
    ['持ち駒に P2', `${validBoard} b P2 1`],
    ['持ち駒に数字のみ', `${validBoard} b 2 1`],
    ['持ち駒の重複 PP', `${validBoard} b PP 1`],
    ['持ち駒の重複 2PP', `${validBoard} b 2PP 1`],
    ['持ち駒の重複 pp', `${validBoard} b pp 1`],
    ['持ち駒の安全整数超過', `${validBoard} b 9007199254740992P 1`],
    ['手数 0', `${validBoard} b - 0`],
    ['手数 -1', `${validBoard} b - -1`],
    ['手数 +1', `${validBoard} b - +1`],
    ['手数 01', `${validBoard} b - 01`],
    ['手数 1.5', `${validBoard} b - 1.5`],
    ['手数 abc', `${validBoard} b - abc`],
    ['手数の安全整数超過', `${validBoard} b - 9007199254740992`],
  ])('parseSfen が不正入力（%s）で Error を送出する', (_label, input) => {
    expect(() => parseSfen(input)).toThrowError();
  });

  it('serializeSfen が成れない駒の promoted: true で Error を送出する', () => {
    const invalidPieces: readonly Piece[] = [
      { owner: 'sente', type: 'king', promoted: true },
      { owner: 'gote', type: 'gold', promoted: true },
    ];
    for (const piece of invalidPieces) {
      const state = makeState([
        {
          file: 5,
          rank: 5,
          owner: piece.owner,
          type: piece.type,
          promoted: piece.promoted,
        },
      ]);
      expect(() => serializeSfen(state)).toThrowError();
    }
  });

  it.each([
    ['負数', -1],
    ['小数', 1.5],
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['安全整数超過', Number.MAX_SAFE_INTEGER + 1],
  ])(
    'serializeSfen が不正な持ち駒枚数（%s）で Error を送出する',
    (_label, count) => {
      const base = makeState([]);
      const invalidSente: GameState = {
        ...base,
        hands: {
          ...base.hands,
          sente: { ...base.hands.sente, pawn: count },
        },
      };
      expect(() => serializeSfen(invalidSente)).toThrowError();

      const invalidGote: GameState = {
        ...base,
        hands: {
          ...base.hands,
          gote: { ...base.hands.gote, rook: count },
        },
      };
      expect(() => serializeSfen(invalidGote)).toThrowError();
    },
  );

  it.each([
    ['0', 0],
    ['-1', -1],
    ['1.5', 1.5],
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['安全整数超過', Number.MAX_SAFE_INTEGER + 1],
  ])(
    'serializeSfen が不正な手数（%s）で Error を送出する',
    (_label, moveNumber) => {
      const state = makeState([]);
      expect(() => serializeSfen(state, { moveNumber })).toThrowError();
    },
  );
});
