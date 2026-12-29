import { BOARD_FILES, BOARD_RANKS, HAND_PIECE_ORDER } from './constants';
import { positionToIndices } from './initialPosition';
import type {
  Board,
  BoardFile,
  BoardPosition,
  BoardRank,
  BoardRow,
  Cell,
  GameState,
  Player,
} from './types';

export function isValidFile(value: number): value is BoardFile {
  return Number.isInteger(value) && value >= 1 && value <= 9;
}

export function isValidRank(value: number): value is BoardRank {
  return Number.isInteger(value) && value >= 1 && value <= 9;
}

export function offsetPosition(
  position: BoardPosition,
  dFile: number,
  dRank: number,
): BoardPosition | null {
  const file = position.file + dFile;
  const rank = position.rank + dRank;
  if (!isValidFile(file) || !isValidRank(rank)) {
    return null;
  }
  return { file, rank };
}

export function positionsEqual(a: BoardPosition, b: BoardPosition): boolean {
  return a.file === b.file && a.rank === b.rank;
}

export type ArrowDirection =
  'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight';

export const DEFAULT_ACTIVE_BOARD_POSITION: BoardPosition = {
  file: 5,
  rank: 5,
};

export function isArrowDirection(key: string): key is ArrowDirection {
  return (
    key === 'ArrowUp' ||
    key === 'ArrowDown' ||
    key === 'ArrowLeft' ||
    key === 'ArrowRight'
  );
}

/**
 * 画面上の見た目方向（矢印キー）と盤面反転状態から隣接マス座標を返す。
 * 盤端の外側へ出ようとした場合はループせず現在の座標をそのまま返す（クランプ）。
 */
export function getAdjacentBoardPosition(
  position: BoardPosition,
  direction: ArrowDirection,
  isFlipped = false,
): BoardPosition {
  const sign = isFlipped ? -1 : 1;
  let dFile = 0;
  let dRank = 0;
  switch (direction) {
    case 'ArrowUp':
      dRank = -1 * sign;
      break;
    case 'ArrowDown':
      dRank = 1 * sign;
      break;
    case 'ArrowLeft':
      dFile = 1 * sign;
      break;
    case 'ArrowRight':
      dFile = -1 * sign;
      break;
  }
  return offsetPosition(position, dFile, dRank) ?? position;
}

/** 盤面の指定座標を差し替えた新しい Board を返す（入力は変更しない） */
export function setPieceAt(
  board: Board,
  position: BoardPosition,
  cell: Cell,
): Board {
  const { row, col } = positionToIndices(position);
  const nextRows = board.map((currentRow, rIndex) => {
    if (rIndex !== row) {
      return currentRow;
    }
    const nextRow = currentRow.map((currentCell, cIndex) =>
      cIndex === col ? cell : currentCell,
    );
    return nextRow as unknown as BoardRow;
  });
  return nextRows as unknown as Board;
}

export function findKingPosition(
  board: Board,
  player: Player,
): BoardPosition | null {
  for (const rank of BOARD_RANKS) {
    for (const file of BOARD_FILES) {
      const { row, col } = positionToIndices({ file, rank });
      const cell = board[row]?.[col] ?? null;
      if (cell !== null && cell.owner === player && cell.type === 'king') {
        return { file, rank };
      }
    }
  }
  return null;
}

/** 千日手判定用に、手番・盤上81マス・双方の全持ち駒を固定順序で一意の文字列へ変換する */
export function serializePositionKey(state: GameState): string {
  const boardParts: string[] = [];
  for (const rank of BOARD_RANKS) {
    for (const file of BOARD_FILES) {
      const { row, col } = positionToIndices({ file, rank });
      const cell = state.board[row]?.[col] ?? null;
      if (cell === null) {
        boardParts.push('.');
      } else {
        const ownerCode = cell.owner === 'sente' ? 'S' : 'G';
        const promotedCode = cell.promoted ? '+' : '';
        boardParts.push(`${ownerCode}${promotedCode}${cell.type}`);
      }
    }
  }

  const senteHand = HAND_PIECE_ORDER.map(
    (type) => `${type}:${state.hands.sente[type]}`,
  ).join(',');
  const goteHand = HAND_PIECE_ORDER.map(
    (type) => `${type}:${state.hands.gote[type]}`,
  ).join(',');

  return `${state.turn}|${boardParts.join('/')}|S[${senteHand}]|G[${goteHand}]`;
}
