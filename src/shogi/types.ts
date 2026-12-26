export type Player = 'sente' | 'gote';

export type HandPieceType =
  | 'rook'
  | 'bishop'
  | 'gold'
  | 'silver'
  | 'knight'
  | 'lance'
  | 'pawn';

export type BasePieceType = 'king' | HandPieceType;

export type PromotablePieceType =
  | 'rook'
  | 'bishop'
  | 'silver'
  | 'knight'
  | 'lance'
  | 'pawn';

export interface Piece {
  readonly owner: Player;
  readonly type: BasePieceType;
  readonly promoted: boolean;
}

export type BoardFile = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
export type BoardRank = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;

export interface BoardPosition {
  readonly file: BoardFile;
  readonly rank: BoardRank;
}

export type Cell = Piece | null;

export type BoardRow = readonly [
  Cell,
  Cell,
  Cell,
  Cell,
  Cell,
  Cell,
  Cell,
  Cell,
  Cell,
];

export type Board = readonly [
  BoardRow,
  BoardRow,
  BoardRow,
  BoardRow,
  BoardRow,
  BoardRow,
  BoardRow,
  BoardRow,
  BoardRow,
];

export type HandCounts = Readonly<Record<HandPieceType, number>>;

export type Hands = Readonly<Record<Player, HandCounts>>;

export interface GameState {
  readonly board: Board;
  readonly hands: Hands;
  readonly turn: Player;
}
