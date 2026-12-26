import type {
  BasePieceType,
  Board,
  BoardPosition,
  BoardRow,
  Cell,
  GameState,
  HandCounts,
  Hands,
  Piece,
  Player,
} from './types';

function createPiece(owner: Player, type: BasePieceType): Piece {
  return { owner, type, promoted: false };
}

function createEmptyRow(): BoardRow {
  return [null, null, null, null, null, null, null, null, null];
}

function createPawnRow(owner: Player): BoardRow {
  return [
    createPiece(owner, 'pawn'),
    createPiece(owner, 'pawn'),
    createPiece(owner, 'pawn'),
    createPiece(owner, 'pawn'),
    createPiece(owner, 'pawn'),
    createPiece(owner, 'pawn'),
    createPiece(owner, 'pawn'),
    createPiece(owner, 'pawn'),
    createPiece(owner, 'pawn'),
  ];
}

function createBackRow(owner: Player): BoardRow {
  return [
    createPiece(owner, 'lance'),
    createPiece(owner, 'knight'),
    createPiece(owner, 'silver'),
    createPiece(owner, 'gold'),
    createPiece(owner, 'king'),
    createPiece(owner, 'gold'),
    createPiece(owner, 'silver'),
    createPiece(owner, 'knight'),
    createPiece(owner, 'lance'),
  ];
}

/** 盤面座標（筋 1〜9, 段 1〜9）を 2 次元配列インデックスに変換する（row: 0=一段, col: 0=9筋） */
export function positionToIndices(position: BoardPosition): {
  readonly row: number;
  readonly col: number;
} {
  return {
    row: position.rank - 1,
    col: 9 - position.file,
  };
}

export function getPieceAt(board: Board, position: BoardPosition): Cell {
  const { row, col } = positionToIndices(position);
  return board[row]?.[col] ?? null;
}

export function createEmptyHandCounts(): HandCounts {
  return {
    rook: 0,
    bishop: 0,
    gold: 0,
    silver: 0,
    knight: 0,
    lance: 0,
    pawn: 0,
  };
}

export function createEmptyHands(): Hands {
  return {
    sente: createEmptyHandCounts(),
    gote: createEmptyHandCounts(),
  };
}

export function createInitialBoard(): Board {
  return [
    createBackRow('gote'),
    [
      null,
      createPiece('gote', 'rook'),
      null,
      null,
      null,
      null,
      null,
      createPiece('gote', 'bishop'),
      null,
    ],
    createPawnRow('gote'),
    createEmptyRow(),
    createEmptyRow(),
    createEmptyRow(),
    createPawnRow('sente'),
    [
      null,
      createPiece('sente', 'bishop'),
      null,
      null,
      null,
      null,
      null,
      createPiece('sente', 'rook'),
      null,
    ],
    createBackRow('sente'),
  ];
}

export function createInitialGameState(): GameState {
  return {
    board: createInitialBoard(),
    hands: createEmptyHands(),
    turn: 'sente',
  };
}
