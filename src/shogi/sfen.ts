import { HAND_PIECE_ORDER, isPromotablePiece } from './constants';
import { createEmptyHandCounts, createEmptyHands } from './initialPosition';
import type {
  BasePieceType,
  Board,
  BoardRow,
  Cell,
  GameState,
  HandCounts,
  HandPieceType,
  Hands,
  Piece,
  Player,
} from './types';

export const INITIAL_SFEN =
  'lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1';

export interface ParsedSfen {
  readonly state: GameState;
  readonly moveNumber: number;
}

export interface SerializeSfenOptions {
  readonly moveNumber?: number;
}

const BOARD_SIZE = 9;

/**
 * SFEN 駒文字（ASCII 16種のみ）の厳密なマッピング。
 * `toUpperCase()` を使うと Unicode ケースフォールディング（例: `\u017f` → `'S'`）で
 * 非 ASCII 文字が誤受理されるため、明示的な Map で照合する。
 */
const CHAR_TO_DECODED_PIECE: ReadonlyMap<
  string,
  { readonly owner: Player; readonly type: BasePieceType }
> = new Map([
  ['K', { owner: 'sente', type: 'king' }],
  ['R', { owner: 'sente', type: 'rook' }],
  ['B', { owner: 'sente', type: 'bishop' }],
  ['G', { owner: 'sente', type: 'gold' }],
  ['S', { owner: 'sente', type: 'silver' }],
  ['N', { owner: 'sente', type: 'knight' }],
  ['L', { owner: 'sente', type: 'lance' }],
  ['P', { owner: 'sente', type: 'pawn' }],
  ['k', { owner: 'gote', type: 'king' }],
  ['r', { owner: 'gote', type: 'rook' }],
  ['b', { owner: 'gote', type: 'bishop' }],
  ['g', { owner: 'gote', type: 'gold' }],
  ['s', { owner: 'gote', type: 'silver' }],
  ['n', { owner: 'gote', type: 'knight' }],
  ['l', { owner: 'gote', type: 'lance' }],
  ['p', { owner: 'gote', type: 'pawn' }],
]);

const PIECE_TYPE_TO_UPPER_CHAR: Readonly<Record<BasePieceType, string>> = {
  king: 'K',
  rook: 'R',
  bishop: 'B',
  gold: 'G',
  silver: 'S',
  knight: 'N',
  lance: 'L',
  pawn: 'P',
};

function isHandPieceType(type: BasePieceType): type is HandPieceType {
  return type !== 'king';
}

function isAsciiDigit(ch: string): boolean {
  return ch >= '0' && ch <= '9';
}

function decodePieceChar(
  ch: string,
): { readonly owner: Player; readonly type: BasePieceType } | null {
  return CHAR_TO_DECODED_PIECE.get(ch) ?? null;
}

function encodePieceChar(owner: Player, type: BasePieceType): string {
  const upper = PIECE_TYPE_TO_UPPER_CHAR[type];
  return owner === 'sente' ? upper : upper.toLowerCase();
}

function parseBoardRank(rankStr: string, rankIndex: number): BoardRow {
  const cells: Cell[] = [];
  let prevWasDigit = false;
  let i = 0;

  while (i < rankStr.length) {
    const ch = rankStr[i];
    if (ch === undefined) {
      break;
    }

    if (isAsciiDigit(ch)) {
      if (ch === '0') {
        throw new Error(
          `Invalid SFEN board rank ${rankIndex + 1}: empty square count cannot be 0.`,
        );
      }
      if (prevWasDigit) {
        throw new Error(
          `Invalid SFEN board rank ${rankIndex + 1}: consecutive digits are not allowed.`,
        );
      }
      const count = Number(ch);
      for (let k = 0; k < count; k += 1) {
        cells.push(null);
      }
      prevWasDigit = true;
      i += 1;
      continue;
    }

    prevWasDigit = false;

    if (ch === '+') {
      const nextCh = rankStr[i + 1];
      if (nextCh === undefined) {
        throw new Error(
          `Invalid SFEN board rank ${rankIndex + 1}: trailing "+" without piece character.`,
        );
      }
      const decoded = decodePieceChar(nextCh);
      if (decoded === null) {
        throw new Error(
          `Invalid SFEN board rank ${rankIndex + 1}: invalid promoted piece "+${nextCh}".`,
        );
      }
      if (!isPromotablePiece(decoded.type)) {
        throw new Error(
          `Invalid SFEN board rank ${rankIndex + 1}: piece "+${nextCh}" cannot be promoted.`,
        );
      }
      cells.push({
        owner: decoded.owner,
        type: decoded.type,
        promoted: true,
      });
      i += 2;
      continue;
    }

    const decoded = decodePieceChar(ch);
    if (decoded === null) {
      throw new Error(
        `Invalid SFEN board rank ${rankIndex + 1}: unknown piece character "${ch}".`,
      );
    }
    cells.push({
      owner: decoded.owner,
      type: decoded.type,
      promoted: false,
    });
    i += 1;
  }

  if (cells.length !== BOARD_SIZE) {
    throw new Error(
      `Invalid SFEN board rank ${rankIndex + 1}: expected ${BOARD_SIZE} squares, got ${cells.length}.`,
    );
  }

  return cells as unknown as BoardRow;
}

function parseBoard(boardStr: string): Board {
  const rankStrings = boardStr.split('/');
  if (rankStrings.length !== BOARD_SIZE) {
    throw new Error(
      `Invalid SFEN board: expected ${BOARD_SIZE} ranks, got ${rankStrings.length}.`,
    );
  }

  const rows = rankStrings.map((rankStr, index) => {
    if (rankStr.length === 0) {
      throw new Error(
        `Invalid SFEN board rank ${index + 1}: rank cannot be empty.`,
      );
    }
    return parseBoardRank(rankStr, index);
  });

  return rows as unknown as Board;
}

function parseTurn(turnStr: string): Player {
  if (turnStr === 'b') {
    return 'sente';
  }
  if (turnStr === 'w') {
    return 'gote';
  }
  throw new Error(
    `Invalid SFEN turn "${turnStr}": expected "b" (sente) or "w" (gote).`,
  );
}

function parseHands(handsStr: string): Hands {
  if (handsStr === '-') {
    return createEmptyHands();
  }
  if (handsStr.length === 0) {
    throw new Error('Invalid SFEN hands: cannot be empty.');
  }

  const senteCounts: Record<HandPieceType, number> = {
    ...createEmptyHandCounts(),
  };
  const goteCounts: Record<HandPieceType, number> = {
    ...createEmptyHandCounts(),
  };
  const seen = new Set<string>();

  let i = 0;
  while (i < handsStr.length) {
    let count = 1;
    const ch = handsStr[i];
    if (ch === undefined) {
      break;
    }

    if (isAsciiDigit(ch)) {
      if (ch === '0') {
        throw new Error(
          `Invalid SFEN hands "${handsStr}": count cannot start with "0".`,
        );
      }
      let numEnd = i;
      while (numEnd < handsStr.length) {
        const digitCh = handsStr[numEnd];
        if (digitCh === undefined || !isAsciiDigit(digitCh)) {
          break;
        }
        numEnd += 1;
      }
      if (numEnd >= handsStr.length) {
        throw new Error(
          `Invalid SFEN hands "${handsStr}": trailing count without piece character.`,
        );
      }
      const countStr = handsStr.slice(i, numEnd);
      const parsedCount = Number(countStr);
      if (!Number.isSafeInteger(parsedCount) || parsedCount < 2) {
        throw new Error(
          `Invalid SFEN hands "${handsStr}": piece count "${countStr}" must be a safe integer >= 2.`,
        );
      }
      count = parsedCount;
      i = numEnd;
    }

    const pieceCh = handsStr[i];
    if (pieceCh === undefined) {
      throw new Error(
        `Invalid SFEN hands "${handsStr}": missing piece character.`,
      );
    }

    const decoded = decodePieceChar(pieceCh);
    if (decoded === null || !isHandPieceType(decoded.type)) {
      throw new Error(
        `Invalid SFEN hands "${handsStr}": invalid hand piece "${pieceCh}".`,
      );
    }

    const key = `${decoded.owner}:${decoded.type}`;
    if (seen.has(key)) {
      throw new Error(
        `Invalid SFEN hands "${handsStr}": duplicate hand piece "${pieceCh}".`,
      );
    }
    seen.add(key);

    if (decoded.owner === 'sente') {
      senteCounts[decoded.type] = count;
    } else {
      goteCounts[decoded.type] = count;
    }

    i += 1;
  }

  return {
    sente: senteCounts,
    gote: goteCounts,
  };
}

function parseMoveNumber(moveNumberStr: string): number {
  if (!/^[1-9]\d*$/.test(moveNumberStr)) {
    throw new Error(
      `Invalid SFEN move number "${moveNumberStr}": expected a positive integer.`,
    );
  }
  const value = Number(moveNumberStr);
  if (!Number.isSafeInteger(value)) {
    throw new Error(
      `Invalid SFEN move number "${moveNumberStr}": exceeds safe integer range.`,
    );
  }
  return value;
}

/** 局面 SFEN 文字列（`<board> <turn> <hands> [<moveNumber>]`）を解析し `GameState` と手数を返す */
export function parseSfen(sfen: string): ParsedSfen {
  const trimmed = sfen.trim();
  if (trimmed.length === 0) {
    throw new Error('Invalid SFEN: input string cannot be empty.');
  }

  const tokens = trimmed.split(/\s+/);
  if (tokens.length !== 3 && tokens.length !== 4) {
    throw new Error(
      `Invalid SFEN: expected 3 or 4 fields, got ${tokens.length}.`,
    );
  }

  const [boardStr, turnStr, handsStr, moveNumberStr] = tokens;
  if (
    boardStr === undefined ||
    turnStr === undefined ||
    handsStr === undefined
  ) {
    throw new Error('Invalid SFEN: missing required fields.');
  }

  const board = parseBoard(boardStr);
  const turn = parseTurn(turnStr);
  const hands = parseHands(handsStr);
  const moveNumber =
    moveNumberStr === undefined ? 1 : parseMoveNumber(moveNumberStr);

  return {
    state: { board, hands, turn },
    moveNumber,
  };
}

function serializePiece(piece: Piece): string {
  if (piece.promoted && !isPromotablePiece(piece.type)) {
    throw new Error(`Invalid piece state: "${piece.type}" cannot be promoted.`);
  }
  const char = encodePieceChar(piece.owner, piece.type);
  return piece.promoted ? `+${char}` : char;
}

function serializeBoard(board: Board): string {
  if (board.length !== BOARD_SIZE) {
    throw new Error(
      `Invalid board: expected ${BOARD_SIZE} ranks, got ${board.length}.`,
    );
  }

  return board
    .map((row, rankIndex) => {
      if (row.length !== BOARD_SIZE) {
        throw new Error(
          `Invalid board rank ${rankIndex + 1}: expected ${BOARD_SIZE} squares, got ${row.length}.`,
        );
      }
      let rankStr = '';
      let emptyCount = 0;
      for (const cell of row) {
        if (cell === null) {
          emptyCount += 1;
          continue;
        }
        if (emptyCount > 0) {
          rankStr += String(emptyCount);
          emptyCount = 0;
        }
        rankStr += serializePiece(cell);
      }
      if (emptyCount > 0) {
        rankStr += String(emptyCount);
      }
      return rankStr;
    })
    .join('/');
}

function serializeHandCounts(counts: HandCounts, owner: Player): string {
  let result = '';
  for (const type of HAND_PIECE_ORDER) {
    const count = counts[type];
    if (!Number.isSafeInteger(count) || count < 0) {
      throw new Error(
        `Invalid hand count for ${owner} ${type}: expected a non-negative safe integer, got ${count}.`,
      );
    }
    if (count === 0) {
      continue;
    }
    const char = encodePieceChar(owner, type);
    result += count === 1 ? char : `${count}${char}`;
  }
  return result;
}

function serializeHands(hands: Hands): string {
  const result =
    serializeHandCounts(hands.sente, 'sente') +
    serializeHandCounts(hands.gote, 'gote');
  return result.length === 0 ? '-' : result;
}

/** `GameState` と任意の手数を標準 4 フィールドの局面 SFEN 文字列へ変換する */
export function serializeSfen(
  state: GameState,
  options?: SerializeSfenOptions,
): string {
  const moveNumber = options?.moveNumber ?? 1;
  if (!Number.isSafeInteger(moveNumber) || moveNumber < 1) {
    throw new Error(
      `Invalid moveNumber: expected a positive safe integer, got ${moveNumber}.`,
    );
  }

  const boardStr = serializeBoard(state.board);
  const turnStr = state.turn === 'sente' ? 'b' : 'w';
  const handsStr = serializeHands(state.hands);

  return `${boardStr} ${turnStr} ${handsStr} ${moveNumber}`;
}
