import {
  findKingPosition,
  offsetPosition,
  positionsEqual,
  setPieceAt,
} from './board';
import {
  BOARD_FILES,
  BOARD_RANKS,
  getOpponent,
  HAND_PIECE_ORDER,
  isInPromotionZone,
  isPromotablePiece,
} from './constants';
import { getPieceAt } from './initialPosition';
import type {
  Board,
  BoardMove,
  BoardPosition,
  DropMove,
  GameState,
  HandPieceType,
  Move,
  Piece,
  Player,
  PromotionOption,
} from './types';

type Direction = readonly [dFile: number, dRank: number];

interface PieceMovementPattern {
  readonly steps: readonly Direction[];
  readonly slides: readonly Direction[];
}

const KING_STEPS: readonly Direction[] = [
  [-1, -1],
  [0, -1],
  [1, -1],
  [-1, 0],
  [1, 0],
  [-1, 1],
  [0, 1],
  [1, 1],
];

const ROOK_DIRECTIONS: readonly Direction[] = [
  [0, -1],
  [0, 1],
  [-1, 0],
  [1, 0],
];

const BISHOP_DIRECTIONS: readonly Direction[] = [
  [-1, -1],
  [1, -1],
  [-1, 1],
  [1, 1],
];

function getGoldSteps(dir: number): readonly Direction[] {
  return [
    [-1, dir],
    [0, dir],
    [1, dir],
    [-1, 0],
    [1, 0],
    [0, -dir],
  ];
}

function getMovementPattern(piece: Piece): PieceMovementPattern {
  const dir = piece.owner === 'sente' ? -1 : 1;

  if (piece.promoted && isPromotablePiece(piece.type)) {
    switch (piece.type) {
      case 'rook':
        return { steps: BISHOP_DIRECTIONS, slides: ROOK_DIRECTIONS };
      case 'bishop':
        return { steps: ROOK_DIRECTIONS, slides: BISHOP_DIRECTIONS };
      case 'silver':
      case 'knight':
      case 'lance':
      case 'pawn':
        return { steps: getGoldSteps(dir), slides: [] };
    }
  }

  switch (piece.type) {
    case 'king':
      return { steps: KING_STEPS, slides: [] };
    case 'rook':
      return { steps: [], slides: ROOK_DIRECTIONS };
    case 'bishop':
      return { steps: [], slides: BISHOP_DIRECTIONS };
    case 'gold':
      return { steps: getGoldSteps(dir), slides: [] };
    case 'silver':
      return {
        steps: [
          [-1, dir],
          [0, dir],
          [1, dir],
          [-1, -dir],
          [1, -dir],
        ],
        slides: [],
      };
    case 'knight':
      return {
        steps: [
          [-1, 2 * dir],
          [1, 2 * dir],
        ],
        slides: [],
      };
    case 'lance':
      return { steps: [], slides: [[0, dir]] };
    case 'pawn':
      return { steps: [[0, dir]], slides: [] };
  }
}

/** 駒の移動パターンと遮蔽のみを考慮した擬似合法な移動先マスを列挙する */
function getPseudoLegalTargets(
  board: Board,
  from: BoardPosition,
  piece: Piece,
): BoardPosition[] {
  const { steps, slides } = getMovementPattern(piece);
  const targets: BoardPosition[] = [];

  for (const [dFile, dRank] of steps) {
    const next = offsetPosition(from, dFile, dRank);
    if (next === null) {
      continue;
    }
    const occupant = getPieceAt(board, next);
    if (occupant === null || occupant.owner !== piece.owner) {
      targets.push(next);
    }
  }

  for (const [dFile, dRank] of slides) {
    let current = offsetPosition(from, dFile, dRank);
    while (current !== null) {
      const occupant = getPieceAt(board, current);
      if (occupant === null) {
        targets.push(current);
        current = offsetPosition(current, dFile, dRank);
        continue;
      }
      if (occupant.owner !== piece.owner) {
        targets.push(current);
      }
      break;
    }
  }

  return targets;
}

/** 指定マスが attacker 側のいずれかの駒に効かれているか判定する */
export function isSquareAttackedBy(
  board: Board,
  target: BoardPosition,
  attacker: Player,
): boolean {
  for (const rank of BOARD_RANKS) {
    for (const file of BOARD_FILES) {
      const from: BoardPosition = { file, rank };
      const piece = getPieceAt(board, from);
      if (piece === null || piece.owner !== attacker) {
        continue;
      }
      const { steps, slides } = getMovementPattern(piece);
      for (const [dFile, dRank] of steps) {
        const next = offsetPosition(from, dFile, dRank);
        if (next !== null && positionsEqual(next, target)) {
          return true;
        }
      }
      for (const [dFile, dRank] of slides) {
        let current = offsetPosition(from, dFile, dRank);
        while (current !== null) {
          if (positionsEqual(current, target)) {
            return true;
          }
          if (getPieceAt(board, current) !== null) {
            break;
          }
          current = offsetPosition(current, dFile, dRank);
        }
      }
    }
  }
  return false;
}

/** player の玉が相手からの王手を受けているか判定する（玉がない盤面では false） */
export function isInCheck(board: Board, player: Player): boolean {
  const kingPos = findKingPosition(board, player);
  if (kingPos === null) {
    return false;
  }
  return isSquareAttackedBy(board, kingPos, getOpponent(player));
}

function isDeadEndRank(
  player: Player,
  pieceType: HandPieceType,
  rank: BoardPosition['rank'],
): boolean {
  if (pieceType === 'pawn' || pieceType === 'lance') {
    return player === 'sente' ? rank === 1 : rank === 9;
  }
  if (pieceType === 'knight') {
    return player === 'sente' ? rank <= 2 : rank >= 8;
  }
  return false;
}

export function canPromote(
  piece: Piece,
  from: BoardPosition,
  to: BoardPosition,
): boolean {
  if (piece.promoted || !isPromotablePiece(piece.type)) {
    return false;
  }
  return (
    isInPromotionZone(piece.owner, from.rank) ||
    isInPromotionZone(piece.owner, to.rank)
  );
}

export function mustPromote(piece: Piece, to: BoardPosition): boolean {
  if (piece.promoted || !isPromotablePiece(piece.type)) {
    return false;
  }
  return isDeadEndRank(piece.owner, piece.type, to.rank);
}

export function getPromotionOption(
  piece: Piece,
  from: BoardPosition,
  to: BoardPosition,
): PromotionOption {
  if (mustPromote(piece, to)) {
    return 'forced';
  }
  if (canPromote(piece, from, to)) {
    return 'optional';
  }
  return 'none';
}

function hasUnpromotedPawnOnFile(
  board: Board,
  player: Player,
  file: BoardPosition['file'],
): boolean {
  for (const rank of BOARD_RANKS) {
    const piece = getPieceAt(board, { file, rank });
    if (
      piece !== null &&
      piece.owner === player &&
      piece.type === 'pawn' &&
      !piece.promoted
    ) {
      return true;
    }
  }
  return false;
}

export interface AppliedMoveResult {
  readonly state: GameState;
  readonly captured: HandPieceType | null;
  readonly wasPromotedBefore: boolean;
}

/** 合法性チェックを行わずに指し手を局面へイミュータブル適用する */
export function applyMoveToState(
  state: GameState,
  move: Move,
): AppliedMoveResult {
  const player = state.turn;
  const nextTurn = getOpponent(player);

  if (move.kind === 'drop') {
    const placedPiece: Piece = {
      owner: player,
      type: move.pieceType,
      promoted: false,
    };
    const nextBoard = setPieceAt(state.board, move.to, placedPiece);
    const nextPlayerHand = {
      ...state.hands[player],
      [move.pieceType]: state.hands[player][move.pieceType] - 1,
    };
    const nextHands =
      player === 'sente'
        ? { sente: nextPlayerHand, gote: state.hands.gote }
        : { sente: state.hands.sente, gote: nextPlayerHand };

    return {
      state: { board: nextBoard, hands: nextHands, turn: nextTurn },
      captured: null,
      wasPromotedBefore: false,
    };
  }

  const movingPiece = getPieceAt(state.board, move.from);
  if (movingPiece === null) {
    throw new Error(
      `No piece at source square (${move.from.file}, ${move.from.rank}).`,
    );
  }

  const targetPiece = getPieceAt(state.board, move.to);
  let captured: HandPieceType | null = null;
  let nextHands = state.hands;

  if (targetPiece !== null && targetPiece.type !== 'king') {
    captured = targetPiece.type;
    const nextPlayerHand = {
      ...state.hands[player],
      [captured]: state.hands[player][captured] + 1,
    };
    nextHands =
      player === 'sente'
        ? { sente: nextPlayerHand, gote: state.hands.gote }
        : { sente: state.hands.sente, gote: nextPlayerHand };
  }

  const movedPiece: Piece = {
    owner: movingPiece.owner,
    type: movingPiece.type,
    promoted: movingPiece.promoted || move.promote,
  };
  const boardWithoutFrom = setPieceAt(state.board, move.from, null);
  const nextBoard = setPieceAt(boardWithoutFrom, move.to, movedPiece);

  return {
    state: { board: nextBoard, hands: nextHands, turn: nextTurn },
    captured,
    wasPromotedBefore: movingPiece.promoted,
  };
}

/** 盤上移動のみで王手回避可能か判定する（打ち歩詰めは隣接王手のため合駒不要で完全等価） */
function hasAnyLegalBoardMove(state: GameState): boolean {
  for (const rank of BOARD_RANKS) {
    for (const file of BOARD_FILES) {
      const from: BoardPosition = { file, rank };
      const piece = getPieceAt(state.board, from);
      if (piece === null || piece.owner !== state.turn) {
        continue;
      }
      const targets = getPseudoLegalTargets(state.board, from, piece);
      for (const to of targets) {
        const boardWithoutFrom = setPieceAt(state.board, from, null);
        const nextBoard = setPieceAt(boardWithoutFrom, to, piece);
        if (!isInCheck(nextBoard, state.turn)) {
          return true;
        }
      }
    }
  }
  return false;
}

export function getLegalBoardMovesFrom(
  state: GameState,
  from: BoardPosition,
): BoardMove[] {
  const piece = getPieceAt(state.board, from);
  if (piece === null || piece.owner !== state.turn) {
    return [];
  }

  const targets = getPseudoLegalTargets(state.board, from, piece);
  const moves: BoardMove[] = [];

  for (const to of targets) {
    const promotionOption = getPromotionOption(piece, from, to);
    const promoteFlags: readonly boolean[] =
      promotionOption === 'forced'
        ? [true]
        : promotionOption === 'optional'
          ? [false, true]
          : [false];

    const candidateBoard = setPieceAt(
      setPieceAt(state.board, from, null),
      to,
      piece,
    );
    if (isInCheck(candidateBoard, state.turn)) {
      continue;
    }

    for (const promote of promoteFlags) {
      moves.push({
        kind: 'move',
        from,
        to,
        pieceType: piece.type,
        promote,
      });
    }
  }

  return moves;
}

export function getLegalDropMovesForPiece(
  state: GameState,
  pieceType: HandPieceType,
): DropMove[] {
  const player = state.turn;
  if (state.hands[player][pieceType] <= 0) {
    return [];
  }

  const moves: DropMove[] = [];

  for (const file of BOARD_FILES) {
    if (
      pieceType === 'pawn' &&
      hasUnpromotedPawnOnFile(state.board, player, file)
    ) {
      continue;
    }

    for (const rank of BOARD_RANKS) {
      const to: BoardPosition = { file, rank };
      if (getPieceAt(state.board, to) !== null) {
        continue;
      }
      if (isDeadEndRank(player, pieceType, rank)) {
        continue;
      }

      const dropMove: DropMove = { kind: 'drop', to, pieceType };
      const { state: nextState } = applyMoveToState(state, dropMove);

      // 自玉の王手放置は禁止
      if (isInCheck(nextState.board, player)) {
        continue;
      }

      // 打ち歩詰めは禁止（突き歩詰めは kind === 'move' のため対象外）
      if (
        pieceType === 'pawn' &&
        isInCheck(nextState.board, nextState.turn) &&
        !hasAnyLegalBoardMove(nextState)
      ) {
        continue;
      }

      moves.push(dropMove);
    }
  }

  return moves;
}

export function getAllLegalMoves(state: GameState): Move[] {
  const moves: Move[] = [];

  for (const rank of BOARD_RANKS) {
    for (const file of BOARD_FILES) {
      const from: BoardPosition = { file, rank };
      const piece = getPieceAt(state.board, from);
      if (piece !== null && piece.owner === state.turn) {
        moves.push(...getLegalBoardMovesFrom(state, from));
      }
    }
  }

  for (const pieceType of HAND_PIECE_ORDER) {
    if (state.hands[state.turn][pieceType] > 0) {
      moves.push(...getLegalDropMovesForPiece(state, pieceType));
    }
  }

  return moves;
}

export function movesEqual(a: Move, b: Move): boolean {
  if (a.kind !== b.kind) {
    return false;
  }
  if (a.kind === 'drop' && b.kind === 'drop') {
    return a.pieceType === b.pieceType && positionsEqual(a.to, b.to);
  }
  if (a.kind === 'move' && b.kind === 'move') {
    return (
      a.pieceType === b.pieceType &&
      a.promote === b.promote &&
      positionsEqual(a.from, b.from) &&
      positionsEqual(a.to, b.to)
    );
  }
  return false;
}

export function isLegalMove(state: GameState, move: Move): boolean {
  if (move.kind === 'drop') {
    return getLegalDropMovesForPiece(state, move.pieceType).some((candidate) =>
      movesEqual(candidate, move),
    );
  }
  return getLegalBoardMovesFrom(state, move.from).some((candidate) =>
    movesEqual(candidate, move),
  );
}
