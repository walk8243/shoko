import type {
  BasePieceType,
  BoardFile,
  BoardRank,
  HandPieceType,
  Piece,
  Player,
  PromotablePieceType,
} from './types';

/** 盤面上辺の筋表記（先手視点・左から右: 9筋 → 1筋） */
export const BOARD_FILES: readonly BoardFile[] = [9, 8, 7, 6, 5, 4, 3, 2, 1];

/** 盤面上辺の筋表記（後手視点・左から右: 1筋 → 9筋） */
export const FLIPPED_BOARD_FILES: readonly BoardFile[] = [
  1, 2, 3, 4, 5, 6, 7, 8, 9,
];

/** 盤面右辺の段表記（先手視点・上から下: 一段 → 九段） */
export const BOARD_RANKS: readonly BoardRank[] = [1, 2, 3, 4, 5, 6, 7, 8, 9];

/** 盤面右辺の段表記（後手視点・上から下: 九段 → 一段） */
export const FLIPPED_BOARD_RANKS: readonly BoardRank[] = [
  9, 8, 7, 6, 5, 4, 3, 2, 1,
];

export type PieceSizeRank = 'xl' | 'lg' | 'md' | 'sm' | 'xs';

/** 実物の将棋駒に準じた5段階の駒種別サイズランク（成駒は元駒のランクを維持） */
export const PIECE_SIZE_RANK: Readonly<Record<BasePieceType, PieceSizeRank>> = {
  king: 'xl',
  rook: 'lg',
  bishop: 'lg',
  gold: 'md',
  silver: 'md',
  knight: 'sm',
  lance: 'sm',
  pawn: 'xs',
};

export function getPieceSizeRank(type: BasePieceType): PieceSizeRank {
  return PIECE_SIZE_RANK[type];
}

export const RANK_KANJI: Readonly<Record<BoardRank, string>> = {
  1: '一',
  2: '二',
  3: '三',
  4: '四',
  5: '五',
  6: '六',
  7: '七',
  8: '八',
  9: '九',
};

/** 駒台に並べる持ち駒の順序（強い駒順） */
export const HAND_PIECE_ORDER: readonly HandPieceType[] = [
  'rook',
  'bishop',
  'gold',
  'silver',
  'knight',
  'lance',
  'pawn',
];

export const PLAYER_LABELS: Readonly<
  Record<Player, { readonly mark: string; readonly name: string }>
> = {
  sente: { mark: '☗', name: '先手' },
  gote: { mark: '☖', name: '後手' },
};

/** 盤面上の4つの星（グリッド交点インデックス: 3×3 と 6×6 の交点） */
export const STAR_POINTS: readonly {
  readonly id: string;
  readonly colLine: number;
  readonly rowLine: number;
}[] = [
  { id: '6-3', colLine: 3, rowLine: 3 },
  { id: '3-3', colLine: 6, rowLine: 3 },
  { id: '6-6', colLine: 3, rowLine: 6 },
  { id: '3-6', colLine: 6, rowLine: 6 },
];

const UNPROMOTED_HAND_LABELS: Readonly<Record<HandPieceType, string>> = {
  rook: '飛',
  bishop: '角',
  gold: '金',
  silver: '銀',
  knight: '桂',
  lance: '香',
  pawn: '歩',
};

const PROMOTED_LABELS: Readonly<Record<PromotablePieceType, string>> = {
  rook: '龍',
  bishop: '馬',
  silver: '全',
  knight: '圭',
  lance: '杏',
  pawn: 'と',
};

export function getOpponent(player: Player): Player {
  return player === 'sente' ? 'gote' : 'sente';
}

export function isInPromotionZone(player: Player, rank: BoardRank): boolean {
  return player === 'sente' ? rank <= 3 : rank >= 7;
}

export function isPromotablePiece(
  type: BasePieceType,
): type is PromotablePieceType {
  return type !== 'king' && type !== 'gold';
}

export function getHandPieceLabel(type: HandPieceType): string {
  return UNPROMOTED_HAND_LABELS[type];
}

export function getPieceLabel(piece: Piece): string {
  if (piece.promoted && isPromotablePiece(piece.type)) {
    return PROMOTED_LABELS[piece.type];
  }
  if (piece.type === 'king') {
    return piece.owner === 'sente' ? '玉' : '王';
  }
  return UNPROMOTED_HAND_LABELS[piece.type];
}
