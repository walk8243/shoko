export type Player = 'sente' | 'gote';

export type HandPieceType =
  'rook' | 'bishop' | 'gold' | 'silver' | 'knight' | 'lance' | 'pawn';

export type BasePieceType = 'king' | HandPieceType;

export type PromotablePieceType =
  'rook' | 'bishop' | 'silver' | 'knight' | 'lance' | 'pawn';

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

export interface BoardMove {
  readonly kind: 'move';
  readonly from: BoardPosition;
  readonly to: BoardPosition;
  readonly pieceType: BasePieceType;
  readonly promote: boolean;
}

export interface DropMove {
  readonly kind: 'drop';
  readonly to: BoardPosition;
  readonly pieceType: HandPieceType;
}

export type Move = BoardMove | DropMove;

export type PromotionOption = 'none' | 'optional' | 'forced';

export interface MoveRecord {
  readonly move: Move;
  readonly player: Player;
  readonly captured: HandPieceType | null;
  readonly wasPromotedBefore: boolean;
  readonly givesCheck: boolean;
  readonly ply: number;
}

export type GameStatus =
  | { readonly type: 'playing' }
  | { readonly type: 'checkmate'; readonly winner: Player }
  | {
      readonly type: 'resigned';
      readonly winner: Player;
      readonly loser: Player;
    }
  | { readonly type: 'sennichite' }
  | {
      readonly type: 'perpetual_check_foul';
      readonly winner: Player;
      readonly loser: Player;
    };

export interface HistoryEntry {
  readonly record: MoveRecord;
  readonly stateBefore: GameState;
  readonly stateAfter: GameState;
  readonly positionKeyAfter: string;
  readonly inCheckAfter: boolean;
}

export interface GameSession {
  readonly initialState: GameState;
  readonly state: GameState;
  readonly status: GameStatus;
  readonly finalStatus: GameStatus;
  readonly inCheck: boolean;
  readonly history: readonly HistoryEntry[];
  readonly currentPly: number;
  readonly initialPositionKey: string;
}
