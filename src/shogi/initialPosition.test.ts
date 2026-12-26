import { describe, expect, it } from 'vitest';
import {
  BOARD_FILES,
  BOARD_RANKS,
  getHandPieceLabel,
  getPieceLabel,
  HAND_PIECE_ORDER,
  isPromotablePiece,
} from './constants';
import {
  createInitialBoard,
  createInitialGameState,
  getPieceAt,
  positionToIndices,
} from './initialPosition';
import type { BoardFile, BoardRank } from './types';

describe('initialPosition', () => {
  it('9×9の盤面に平手初期配置の全40駒（先手20・後手20・成駒0）が配置される', () => {
    const board = createInitialBoard();
    expect(board).toHaveLength(9);

    let total = 0;
    let senteCount = 0;
    let goteCount = 0;
    let promotedCount = 0;

    for (const row of board) {
      expect(row).toHaveLength(9);
      for (const cell of row) {
        if (cell !== null) {
          total += 1;
          if (cell.owner === 'sente') {
            senteCount += 1;
          } else {
            goteCount += 1;
          }
          if (cell.promoted) {
            promotedCount += 1;
          }
        }
      }
    }

    expect(total).toBe(40);
    expect(senteCount).toBe(20);
    expect(goteCount).toBe(20);
    expect(promotedCount).toBe(0);
  });

  it('平手初期配置の各駒が正しい座標に配置される', () => {
    const board = createInitialBoard();

    // 玉・王
    expect(getPieceAt(board, { file: 5, rank: 1 })).toEqual({
      owner: 'gote',
      type: 'king',
      promoted: false,
    });
    expect(getPieceAt(board, { file: 5, rank: 9 })).toEqual({
      owner: 'sente',
      type: 'king',
      promoted: false,
    });

    // 飛車・角行
    expect(getPieceAt(board, { file: 8, rank: 2 })).toEqual({
      owner: 'gote',
      type: 'rook',
      promoted: false,
    });
    expect(getPieceAt(board, { file: 2, rank: 2 })).toEqual({
      owner: 'gote',
      type: 'bishop',
      promoted: false,
    });
    expect(getPieceAt(board, { file: 8, rank: 8 })).toEqual({
      owner: 'sente',
      type: 'bishop',
      promoted: false,
    });
    expect(getPieceAt(board, { file: 2, rank: 8 })).toEqual({
      owner: 'sente',
      type: 'rook',
      promoted: false,
    });

    // 一段・九段の並び（9筋→1筋）
    const backTypes = [
      'lance',
      'knight',
      'silver',
      'gold',
      'king',
      'gold',
      'silver',
      'knight',
      'lance',
    ] as const;
    BOARD_FILES.forEach((file, index) => {
      const expectedType = backTypes[index];
      expect(getPieceAt(board, { file, rank: 1 })).toEqual({
        owner: 'gote',
        type: expectedType,
        promoted: false,
      });
      expect(getPieceAt(board, { file, rank: 9 })).toEqual({
        owner: 'sente',
        type: expectedType,
        promoted: false,
      });
    });

    // 三段・七段の歩
    for (const file of BOARD_FILES) {
      expect(getPieceAt(board, { file, rank: 3 })).toEqual({
        owner: 'gote',
        type: 'pawn',
        promoted: false,
      });
      expect(getPieceAt(board, { file, rank: 7 })).toEqual({
        owner: 'sente',
        type: 'pawn',
        promoted: false,
      });
    }

    // 四〜六段は空
    for (const rank of [4, 5, 6] as readonly BoardRank[]) {
      for (const file of BOARD_FILES) {
        expect(getPieceAt(board, { file, rank })).toBeNull();
      }
    }
  });

  it('positionToIndices が筋・段を正しく配列インデックスへ変換する', () => {
    expect(positionToIndices({ file: 9, rank: 1 })).toEqual({ row: 0, col: 0 });
    expect(positionToIndices({ file: 1, rank: 1 })).toEqual({ row: 0, col: 8 });
    expect(positionToIndices({ file: 9, rank: 9 })).toEqual({ row: 8, col: 0 });
    expect(positionToIndices({ file: 1, rank: 9 })).toEqual({ row: 8, col: 8 });
    expect(positionToIndices({ file: 5, rank: 5 })).toEqual({ row: 4, col: 4 });
  });

  it('初期局面の持ち駒はすべて0で、初期手番は先手である', () => {
    const state = createInitialGameState();
    expect(state.turn).toBe('sente');
    for (const pieceType of HAND_PIECE_ORDER) {
      expect(state.hands.sente[pieceType]).toBe(0);
      expect(state.hands.gote[pieceType]).toBe(0);
    }
    expect(BOARD_RANKS).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it('getPieceLabel が先手玉・後手王・生駒・成駒を正しく表記する', () => {
    expect(
      getPieceLabel({ owner: 'sente', type: 'king', promoted: false }),
    ).toBe('玉');
    expect(
      getPieceLabel({ owner: 'gote', type: 'king', promoted: false }),
    ).toBe('王');

    // 成れない駒は promoted=true でも生駒表記にフォールバック
    expect(
      getPieceLabel({ owner: 'sente', type: 'king', promoted: true }),
    ).toBe('玉');
    expect(getPieceLabel({ owner: 'gote', type: 'gold', promoted: true })).toBe(
      '金',
    );

    expect(isPromotablePiece('king')).toBe(false);
    expect(isPromotablePiece('gold')).toBe(false);
    expect(isPromotablePiece('pawn')).toBe(true);

    // 成駒の1文字表記
    expect(
      getPieceLabel({ owner: 'sente', type: 'rook', promoted: true }),
    ).toBe('龍');
    expect(
      getPieceLabel({ owner: 'sente', type: 'bishop', promoted: true }),
    ).toBe('馬');
    expect(
      getPieceLabel({ owner: 'sente', type: 'silver', promoted: true }),
    ).toBe('全');
    expect(
      getPieceLabel({ owner: 'sente', type: 'knight', promoted: true }),
    ).toBe('圭');
    expect(
      getPieceLabel({ owner: 'sente', type: 'lance', promoted: true }),
    ).toBe('杏');
    expect(
      getPieceLabel({ owner: 'sente', type: 'pawn', promoted: true }),
    ).toBe('と');

    // 持ち駒ラベル
    expect(HAND_PIECE_ORDER.map(getHandPieceLabel)).toEqual([
      '飛',
      '角',
      '金',
      '銀',
      '桂',
      '香',
      '歩',
    ]);
  });

  it('createInitialBoard の各呼び出しが独立したインスタンスを返す', () => {
    const boardA = createInitialBoard();
    const boardB = createInitialBoard();
    expect(boardA).not.toBe(boardB);
    expect(boardA[0]).not.toBe(boardB[0]);
    const file: BoardFile = 5;
    expect(getPieceAt(boardA, { file, rank: 9 })).not.toBe(
      getPieceAt(boardB, { file, rank: 9 }),
    );
  });
});
