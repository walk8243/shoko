import { setPieceAt } from './board';
import { createEmptyHandCounts } from './initialPosition';
import { parseSfen } from './sfen';
import type {
  Board,
  BoardFile,
  BoardRank,
  BoardRow,
  GameState,
  HandCounts,
  Piece,
  Player,
} from './types';

export interface PiecePlacement {
  readonly file: BoardFile;
  readonly rank: BoardRank;
  readonly owner: Player;
  readonly type: Piece['type'];
  readonly promoted?: boolean;
}

/** 全マスが空で、各段が独立した配列インスタンスを持つ 9×9 盤面を生成する */
export function createEmptyBoard(): Board {
  const createEmptyRow = (): BoardRow => [
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
  ];
  return [
    createEmptyRow(),
    createEmptyRow(),
    createEmptyRow(),
    createEmptyRow(),
    createEmptyRow(),
    createEmptyRow(),
    createEmptyRow(),
    createEmptyRow(),
    createEmptyRow(),
  ];
}

export function makeState(
  placements: readonly PiecePlacement[],
  turn: Player = 'sente',
  senteHand: Partial<HandCounts> = {},
  goteHand: Partial<HandCounts> = {},
): GameState {
  let board = createEmptyBoard();
  for (const p of placements) {
    board = setPieceAt(
      board,
      { file: p.file, rank: p.rank },
      { owner: p.owner, type: p.type, promoted: p.promoted ?? false },
    );
  }
  return {
    board,
    hands: {
      sente: { ...createEmptyHandCounts(), ...senteHand },
      gote: { ...createEmptyHandCounts(), ...goteHand },
    },
    turn,
  };
}

export function makeStateFromSfen(sfen: string): GameState {
  return parseSfen(sfen).state;
}
