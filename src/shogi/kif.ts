import {
  isValidFile,
  isValidRank,
  positionsEqual,
  serializePositionKey,
} from './board';
import {
  BOARD_FILES,
  BOARD_RANKS,
  HAND_PIECE_ORDER,
  isPromotablePiece,
  PLAYER_LABELS,
  RANK_KANJI,
} from './constants';
import { createGameSession, playMove, resignGame } from './game';
import {
  createEmptyHandCounts,
  createInitialGameState,
  positionToIndices,
} from './initialPosition';
import { getPromotionOption } from './rules';
import type {
  BasePieceType,
  Board,
  BoardFile,
  BoardPosition,
  BoardRank,
  BoardRow,
  Cell,
  GameSession,
  GameState,
  GameStatus,
  HandCounts,
  HandPieceType,
  Move,
  MoveRecord,
  Piece,
  Player,
  PromotablePieceType,
} from './types';

const KIF_HEADER_ENCODING = '#KIF version=2.0 encoding=UTF-8';
const KIF_MOVES_HEADER = '手数----指手---------消費時間--';
const BOD_FILE_HEADER = '  ９ ８ ７ ６ ５ ４ ３ ２ １';
const BOD_BORDER = '+---------------------------+';

const FULL_WIDTH_FILES: Readonly<Record<BoardFile, string>> = {
  1: '１',
  2: '２',
  3: '３',
  4: '４',
  5: '５',
  6: '６',
  7: '７',
  8: '８',
  9: '９',
};

const FILE_CHAR_TO_NUMBER: ReadonlyMap<string, BoardFile> = new Map([
  ['１', 1],
  ['２', 2],
  ['３', 3],
  ['４', 4],
  ['５', 5],
  ['６', 6],
  ['７', 7],
  ['８', 8],
  ['９', 9],
  ['1', 1],
  ['2', 2],
  ['3', 3],
  ['4', 4],
  ['5', 5],
  ['6', 6],
  ['7', 7],
  ['8', 8],
  ['9', 9],
]);

const RANK_KANJI_TO_NUMBER: ReadonlyMap<string, BoardRank> = new Map([
  ['一', 1],
  ['二', 2],
  ['三', 3],
  ['四', 4],
  ['五', 5],
  ['六', 6],
  ['七', 7],
  ['八', 8],
  ['九', 9],
]);

const UNPROMOTED_KIF_LABELS: Readonly<Record<BasePieceType, string>> = {
  king: '玉',
  rook: '飛',
  bishop: '角',
  gold: '金',
  silver: '銀',
  knight: '桂',
  lance: '香',
  pawn: '歩',
};

const PROMOTED_KIF_LABELS: Readonly<Record<PromotablePieceType, string>> = {
  rook: '龍',
  bishop: '馬',
  silver: '成銀',
  knight: '成桂',
  lance: '成香',
  pawn: 'と',
};

const PROMOTED_BOD_LABELS: Readonly<Record<PromotablePieceType, string>> = {
  rook: '龍',
  bishop: '馬',
  silver: '全',
  knight: '圭',
  lance: '杏',
  pawn: 'と',
};

const KANJI_DIGITS: readonly string[] = [
  '',
  '一',
  '二',
  '三',
  '四',
  '五',
  '六',
  '七',
  '八',
  '九',
];

const KANJI_DIGIT_VALUES: ReadonlyMap<string, number> = new Map([
  ['一', 1],
  ['二', 2],
  ['三', 3],
  ['四', 4],
  ['五', 5],
  ['六', 6],
  ['七', 7],
  ['八', 8],
  ['九', 9],
]);

const KIF_PIECE_LABEL_MAP: ReadonlyMap<
  string,
  { readonly type: BasePieceType; readonly promoted: boolean }
> = new Map([
  ['玉', { type: 'king', promoted: false }],
  ['王', { type: 'king', promoted: false }],
  ['飛', { type: 'rook', promoted: false }],
  ['角', { type: 'bishop', promoted: false }],
  ['金', { type: 'gold', promoted: false }],
  ['銀', { type: 'silver', promoted: false }],
  ['桂', { type: 'knight', promoted: false }],
  ['香', { type: 'lance', promoted: false }],
  ['歩', { type: 'pawn', promoted: false }],
  ['龍', { type: 'rook', promoted: true }],
  ['竜', { type: 'rook', promoted: true }],
  ['馬', { type: 'bishop', promoted: true }],
  ['成銀', { type: 'silver', promoted: true }],
  ['全', { type: 'silver', promoted: true }],
  ['成桂', { type: 'knight', promoted: true }],
  ['圭', { type: 'knight', promoted: true }],
  ['成香', { type: 'lance', promoted: true }],
  ['杏', { type: 'lance', promoted: true }],
  ['と', { type: 'pawn', promoted: true }],
]);

const HAND_PIECE_LABEL_TO_TYPE: ReadonlyMap<string, HandPieceType> = new Map([
  ['飛', 'rook'],
  ['角', 'bishop'],
  ['金', 'gold'],
  ['銀', 'silver'],
  ['桂', 'knight'],
  ['香', 'lance'],
  ['歩', 'pawn'],
]);

const ALLOWED_METADATA_KEYS: ReadonlySet<string> = new Set([
  '開始日時',
  '終了日時',
  '対局日',
  '日付',
  '棋戦',
  '大会',
  'イベント',
  '戦型',
  '場所',
  '対局場所',
  'サイト',
  '持ち時間',
  '先手持ち時間',
  '後手持ち時間',
  '上手持ち時間',
  '下手持ち時間',
  '制限時間',
  '考慮時間',
  '加算時間',
  'フィッシャー',
  '消費時間',
  '先手消費時間',
  '後手消費時間',
  '上手消費時間',
  '下手消費時間',
  '時間',
  '秒読み',
  '先手',
  '後手',
  '上手',
  '下手',
  '先手省略名',
  '後手省略名',
  '先手段位',
  '後手段位',
  '先手レーティング',
  '後手レーティング',
  '表題',
  '棋譜番号',
  '作品番号',
  '作品名',
  '作者',
  '発表誌',
  '発表年月',
  '出典',
  '手数',
  '完全性',
  '分類',
  '受賞',
  'ヒント',
  '詰め手数',
  '結果',
  '終局理由',
  '記録係',
  '読み上げ',
  '解説',
  '備考',
  '対局ID',
  'バージョン',
]);

const STANDARD_INITIAL_POSITION_KEY = serializePositionKey(
  createInitialGameState(),
);

const CONSUMPTION_TIME_SUFFIX =
  /\s*\(\s*\d{1,3}:\d{2}(?::\d{2})?(?:\.\d+)?(?:\s*\/\s*\d{1,3}:\d{2}(?::\d{2})?(?:\.\d+)?)?\s*\)\s*$/;
const DROP_MOVE_PATTERN =
  /^([１-９1-9][一二三四五六七八九])(飛|角|金|銀|桂|香|歩)打$/;
const BOARD_MOVE_PATTERN =
  /^(同(?:　| {1,2})?|[１-９1-9][一二三四五六七八九])(成銀|成桂|成香|龍|竜|馬|全|圭|杏|と|玉|王|飛|角|金|銀|桂|香|歩)(不成|成)?\((\d)(\d)\)$/;
const BOD_ROW_PATTERN = /^\|(.+)\|([一二三四五六七八九])\s*$/;
const BOD_FILE_HEADER_PATTERN =
  /^[９9]\s+[８8]\s+[７7]\s+[６6]\s+[５5]\s+[４4]\s+[３3]\s+[２2]\s+[１1]$/;
const BOD_BORDER_PATTERN = /^\+-+\+$/;
const MOVES_HEADER_PATTERN = /^手数-+指手/;
const MOVE_LINE_PATTERN = /^\s*([1-9]\d*)\s+(.+)$/;
const SUMMARY_LINE_PATTERN =
  /^まで\s*(\d+)\s*手で(先手の勝ち|後手の勝ち|先手の反則勝ち|後手の反則勝ち|先手の反則負け|後手の反則負け|千日手|詰み)$/;
const HEADER_KV_PATTERN = /^([^：:]+)[：:](.*)$/;
const HAND_TOKEN_PATTERN = /^(飛|角|金|銀|桂|香|歩)([一二三四五六七八九十]+)?$/;

function getKifPieceLabel(type: BasePieceType, promoted: boolean): string {
  if (promoted) {
    if (!isPromotablePiece(type)) {
      throw new Error(`Invalid piece state: "${type}" cannot be promoted.`);
    }
    return PROMOTED_KIF_LABELS[type];
  }
  return UNPROMOTED_KIF_LABELS[type];
}

function getBodPieceLabel(piece: Piece): string {
  if (piece.promoted) {
    if (!isPromotablePiece(piece.type)) {
      throw new Error(
        `Invalid piece state: "${piece.type}" cannot be promoted.`,
      );
    }
    return PROMOTED_BOD_LABELS[piece.type];
  }
  return UNPROMOTED_KIF_LABELS[piece.type];
}

function formatDestination(
  to: BoardPosition,
  previousTo?: BoardPosition | null,
): string {
  if (
    previousTo !== undefined &&
    previousTo !== null &&
    positionsEqual(previousTo, to)
  ) {
    return '同　';
  }
  return `${FULL_WIDTH_FILES[to.file]}${RANK_KANJI[to.rank]}`;
}

function formatMoveBody(
  record: MoveRecord,
  previousTo?: BoardPosition | null,
  includeFromSquare = false,
): string {
  const { move } = record;
  if (move.kind === 'drop') {
    const dest = `${FULL_WIDTH_FILES[move.to.file]}${RANK_KANJI[move.to.rank]}`;
    return `${dest}${UNPROMOTED_KIF_LABELS[move.pieceType]}打`;
  }

  const dest = formatDestination(move.to, previousTo);
  const pieceLabel = getKifPieceLabel(move.pieceType, record.wasPromotedBefore);
  const promoteSuffix = move.promote
    ? '成'
    : getPromotionOption(
          {
            owner: record.player,
            type: move.pieceType,
            promoted: record.wasPromotedBefore,
          },
          move.from,
          move.to,
        ) === 'optional'
      ? '不成'
      : '';
  const fromSuffix = includeFromSquare
    ? `(${move.from.file}${move.from.rank})`
    : '';
  return `${dest}${pieceLabel}${promoteSuffix}${fromSuffix}`;
}

/** 棋譜一覧表示用の日本語指し手表記（例: `☗７六歩`, `☖同　銀`, `☗２二角成`, `☗５二金打`）を返す */
export function formatMoveJapanese(
  record: MoveRecord,
  previousTo?: BoardPosition | null,
): string {
  const mark = PLAYER_LABELS[record.player].mark;
  return `${mark}${formatMoveBody(record, previousTo, false)}`;
}

/** 終局状態を KIF 終局語へ変換する（対局中は null） */
export function formatTerminalStatusJapanese(
  status: GameStatus,
): string | null {
  switch (status.type) {
    case 'playing':
      return null;
    case 'resigned':
      return '投了';
    case 'checkmate':
      return '詰み';
    case 'sennichite':
      return '千日手';
    case 'perpetual_check_foul':
      return '反則負け';
  }
}

function formatKanjiCount(count: number): string {
  if (!Number.isSafeInteger(count) || count < 1 || count > 99) {
    throw new Error(
      `Invalid hand piece count for BOD serialization: ${count}.`,
    );
  }
  if (count < 10) {
    return KANJI_DIGITS[count] ?? '';
  }
  const tens = Math.floor(count / 10);
  const ones = count % 10;
  const tensStr = tens === 1 ? '十' : `${KANJI_DIGITS[tens] ?? ''}十`;
  const onesStr = ones === 0 ? '' : (KANJI_DIGITS[ones] ?? '');
  return `${tensStr}${onesStr}`;
}

function parseKanjiCount(kanji: string): number | null {
  if (kanji.length === 0) {
    return null;
  }
  const tenIndex = kanji.indexOf('十');
  if (tenIndex === -1) {
    if (kanji.length !== 1) {
      return null;
    }
    return KANJI_DIGIT_VALUES.get(kanji) ?? null;
  }

  // '十' が 2 回以上出現する不正表記を拒否
  if (kanji.indexOf('十', tenIndex + 1) !== -1) {
    return null;
  }

  const tensPart = kanji.slice(0, tenIndex);
  const onesPart = kanji.slice(tenIndex + 1);

  let tens = 1;
  if (tensPart.length > 0) {
    const parsedTens = KANJI_DIGIT_VALUES.get(tensPart);
    if (parsedTens === undefined || parsedTens < 2) {
      return null;
    }
    tens = parsedTens;
  }

  let ones = 0;
  if (onesPart.length > 0) {
    const parsedOnes = KANJI_DIGIT_VALUES.get(onesPart);
    if (parsedOnes === undefined) {
      return null;
    }
    ones = parsedOnes;
  }

  return tens * 10 + ones;
}

function formatBodHands(counts: HandCounts): string {
  const parts: string[] = [];
  for (const type of HAND_PIECE_ORDER) {
    const count = counts[type];
    if (count === 0) {
      continue;
    }
    const label = UNPROMOTED_KIF_LABELS[type];
    parts.push(count === 1 ? label : `${label}${formatKanjiCount(count)}`);
  }
  return parts.length === 0 ? 'なし' : parts.join('　');
}

function serializeBod(state: GameState): string[] {
  const lines: string[] = [];
  lines.push(`後手の持駒：${formatBodHands(state.hands.gote)}`);
  lines.push(BOD_FILE_HEADER);
  lines.push(BOD_BORDER);

  for (const rank of BOARD_RANKS) {
    let rowStr = '|';
    for (const file of BOARD_FILES) {
      const { row, col } = positionToIndices({ file, rank });
      const cell = state.board[row]?.[col] ?? null;
      if (cell === null) {
        rowStr += ' ・';
      } else {
        const prefix = cell.owner === 'gote' ? 'v' : ' ';
        rowStr += `${prefix}${getBodPieceLabel(cell)}`;
      }
    }
    rowStr += `|${RANK_KANJI[rank]}`;
    lines.push(rowStr);
  }

  lines.push(BOD_BORDER);
  lines.push(`先手の持駒：${formatBodHands(state.hands.sente)}`);
  if (state.turn === 'gote') {
    lines.push('後手番');
  }
  return lines;
}

/** 対局セッション全体を UTF-8 KIF 形式文字列へシリアライズする（currentPly に関わらず全手順を出力） */
export function serializeKif(session: GameSession): string {
  const lines: string[] = [KIF_HEADER_ENCODING];

  const isStandardStart =
    serializePositionKey(session.initialState) ===
    STANDARD_INITIAL_POSITION_KEY;
  if (isStandardStart) {
    lines.push('手合割：平手');
  } else {
    lines.push(...serializeBod(session.initialState));
  }

  lines.push(KIF_MOVES_HEADER);

  let previousTo: BoardPosition | null = null;
  for (const entry of session.history) {
    const plyStr = String(entry.record.ply).padStart(4, ' ');
    const moveBody = formatMoveBody(entry.record, previousTo, true);
    lines.push(`${plyStr} ${moveBody}`);
    previousTo = entry.record.move.to;
  }

  const terminalText = formatTerminalStatusJapanese(session.finalStatus);
  if (terminalText !== null) {
    const terminalPlyStr = String(session.history.length + 1).padStart(4, ' ');
    lines.push(`${terminalPlyStr} ${terminalText}`);
  }

  return `${lines.join('\n')}\n`;
}

function parseCoord(coord: string, ply: number): BoardPosition {
  const fileChar = coord[0];
  const rankChar = coord[1];
  const file =
    fileChar !== undefined ? FILE_CHAR_TO_NUMBER.get(fileChar) : undefined;
  const rank =
    rankChar !== undefined ? RANK_KANJI_TO_NUMBER.get(rankChar) : undefined;
  if (file === undefined || rank === undefined) {
    throw new Error(`Invalid KIF coordinate "${coord}" at ply ${ply}.`);
  }
  return { file, rank };
}

function parseBodHands(rawValue: string, label: string): HandCounts {
  const value = rawValue.replace(/^[\s　]+|[\s　]+$/g, '');
  if (value.length === 0) {
    throw new Error(`Invalid KIF BOD: "${label}" cannot be empty.`);
  }
  if (value === 'なし') {
    return createEmptyHandCounts();
  }

  const counts: Record<HandPieceType, number> = {
    ...createEmptyHandCounts(),
  };
  const seen = new Set<HandPieceType>();
  const tokens = value.split(/[\s　]+/);

  for (const token of tokens) {
    const match = HAND_TOKEN_PATTERN.exec(token);
    if (match === null) {
      throw new Error(`Invalid KIF BOD hand token "${token}" in "${label}".`);
    }
    const pieceLabel = match[1];
    const countStr = match[2];
    const pieceType =
      pieceLabel !== undefined
        ? HAND_PIECE_LABEL_TO_TYPE.get(pieceLabel)
        : undefined;
    if (pieceType === undefined) {
      throw new Error(
        `Invalid KIF BOD hand piece "${pieceLabel}" in "${label}".`,
      );
    }
    if (seen.has(pieceType)) {
      throw new Error(
        `Invalid KIF BOD: duplicate hand piece "${pieceLabel}" in "${label}".`,
      );
    }
    seen.add(pieceType);

    if (countStr === undefined) {
      counts[pieceType] = 1;
    } else {
      const count = parseKanjiCount(countStr);
      if (count === null || !Number.isSafeInteger(count) || count < 2) {
        throw new Error(
          `Invalid KIF BOD hand count "${countStr}" for "${pieceLabel}" in "${label}".`,
        );
      }
      counts[pieceType] = count;
    }
  }

  return counts;
}

function parseBodRow(content: string, rankChar: string): BoardRow {
  if (content.length !== 18) {
    throw new Error(
      `Invalid KIF BOD rank "${rankChar}": expected 9 cells (18 chars), got ${content.length} chars.`,
    );
  }

  const cells: Cell[] = [];
  for (let col = 0; col < 9; col += 1) {
    const marker = content[col * 2];
    const pieceChar = content[col * 2 + 1];
    if (marker === undefined || pieceChar === undefined) {
      throw new Error(`Invalid KIF BOD rank "${rankChar}": malformed cell.`);
    }

    if (pieceChar === '・') {
      if (marker !== ' ') {
        throw new Error(
          `Invalid KIF BOD rank "${rankChar}": empty square must start with space.`,
        );
      }
      cells.push(null);
      continue;
    }

    let owner: Player;
    if (marker === ' ') {
      owner = 'sente';
    } else if (marker === 'v') {
      owner = 'gote';
    } else {
      throw new Error(
        `Invalid KIF BOD rank "${rankChar}": invalid owner marker "${marker}".`,
      );
    }

    const decoded = KIF_PIECE_LABEL_MAP.get(pieceChar);
    if (decoded === undefined) {
      throw new Error(
        `Invalid KIF BOD rank "${rankChar}": unknown piece "${pieceChar}".`,
      );
    }

    cells.push({
      owner,
      type: decoded.type,
      promoted: decoded.promoted,
    });
  }

  return cells as unknown as BoardRow;
}

function parseMoveEntry(
  session: GameSession,
  rawMoveBody: string,
  ply: number,
  previousTo: BoardPosition | null,
): Move {
  const dropMatch = DROP_MOVE_PATTERN.exec(rawMoveBody);
  if (dropMatch !== null) {
    const coordStr = dropMatch[1];
    const pieceLabel = dropMatch[2];
    if (coordStr === undefined || pieceLabel === undefined) {
      throw new Error(`Invalid KIF drop move "${rawMoveBody}" at ply ${ply}.`);
    }
    const to = parseCoord(coordStr, ply);
    const pieceType = HAND_PIECE_LABEL_TO_TYPE.get(pieceLabel);
    if (pieceType === undefined) {
      throw new Error(`Invalid KIF drop piece "${pieceLabel}" at ply ${ply}.`);
    }
    return { kind: 'drop', to, pieceType };
  }

  const boardMatch = BOARD_MOVE_PATTERN.exec(rawMoveBody);
  if (boardMatch === null) {
    throw new Error(`Invalid KIF move "${rawMoveBody}" at ply ${ply}.`);
  }

  const destStr = boardMatch[1];
  const pieceLabel = boardMatch[2];
  const promoteStr = boardMatch[3];
  const fromFileNum = Number(boardMatch[4]);
  const fromRankNum = Number(boardMatch[5]);

  if (destStr === undefined || pieceLabel === undefined) {
    throw new Error(`Invalid KIF move "${rawMoveBody}" at ply ${ply}.`);
  }

  let to: BoardPosition;
  if (destStr.startsWith('同')) {
    if (previousTo === null) {
      throw new Error(
        `Invalid KIF move "${rawMoveBody}" at ply ${ply}: "同" cannot be used on the first move.`,
      );
    }
    to = previousTo;
  } else {
    to = parseCoord(destStr, ply);
  }

  if (!isValidFile(fromFileNum) || !isValidRank(fromRankNum)) {
    throw new Error(
      `Invalid KIF source coordinate (${fromFileNum}, ${fromRankNum}) at ply ${ply}.`,
    );
  }
  const from: BoardPosition = { file: fromFileNum, rank: fromRankNum };

  const expectedPiece = KIF_PIECE_LABEL_MAP.get(pieceLabel);
  if (expectedPiece === undefined) {
    throw new Error(`Invalid KIF piece label "${pieceLabel}" at ply ${ply}.`);
  }

  const { row, col } = positionToIndices(from);
  const actualPiece = session.state.board[row]?.[col] ?? null;
  if (actualPiece === null) {
    throw new Error(
      `Invalid KIF move "${rawMoveBody}" at ply ${ply}: no piece at (${from.file}, ${from.rank}).`,
    );
  }
  if (actualPiece.owner !== session.state.turn) {
    throw new Error(
      `Invalid KIF move "${rawMoveBody}" at ply ${ply}: piece at (${from.file}, ${from.rank}) belongs to opponent.`,
    );
  }
  if (
    actualPiece.type !== expectedPiece.type ||
    actualPiece.promoted !== expectedPiece.promoted
  ) {
    throw new Error(
      `Invalid KIF move "${rawMoveBody}" at ply ${ply}: piece mismatch at (${from.file}, ${from.rank}).`,
    );
  }

  const promote = promoteStr === '成';
  if (promote && actualPiece.promoted) {
    throw new Error(
      `Invalid KIF move "${rawMoveBody}" at ply ${ply}: piece at (${from.file}, ${from.rank}) is already promoted.`,
    );
  }
  if (
    promoteStr === '不成' &&
    getPromotionOption(actualPiece, from, to) !== 'optional'
  ) {
    throw new Error(
      `Invalid KIF move "${rawMoveBody}" at ply ${ply}: "不成" is only allowed when promotion is optional.`,
    );
  }

  return {
    kind: 'move',
    from,
    to,
    pieceType: actualPiece.type,
    promote,
  };
}

function applyTerminalWord(
  session: GameSession,
  terminalWord: string,
  ply: number,
): GameSession {
  switch (terminalWord) {
    case '投了':
      if (session.status.type !== 'playing') {
        throw new Error(
          `Invalid KIF terminal "投了" at ply ${ply}: game has already ended as "${session.status.type}".`,
        );
      }
      return resignGame(session);
    case '詰み':
      if (session.finalStatus.type !== 'checkmate') {
        throw new Error(
          `Invalid KIF terminal "詰み" at ply ${ply}: position is not checkmate.`,
        );
      }
      return session;
    case '千日手':
      if (session.finalStatus.type !== 'sennichite') {
        throw new Error(
          `Invalid KIF terminal "千日手" at ply ${ply}: position is not sennichite.`,
        );
      }
      return session;
    case '反則負け':
      if (session.finalStatus.type !== 'perpetual_check_foul') {
        throw new Error(
          `Invalid KIF terminal "反則負け" at ply ${ply}: position is not perpetual check foul.`,
        );
      }
      return session;
    default:
      throw new Error(
        `Unsupported KIF terminal "${terminalWord}" at ply ${ply}.`,
      );
  }
}

function validateSummaryLine(
  session: GameSession,
  declaredCount: number,
  outcome: string,
): void {
  if (
    !Number.isSafeInteger(declaredCount) ||
    declaredCount !== session.history.length
  ) {
    throw new Error(
      `Invalid KIF summary: move count ${declaredCount} does not match played moves (${session.history.length}).`,
    );
  }

  const { finalStatus } = session;
  let valid = false;
  switch (outcome) {
    case '先手の勝ち':
      valid =
        finalStatus.type !== 'playing' &&
        finalStatus.type !== 'sennichite' &&
        finalStatus.winner === 'sente';
      break;
    case '後手の勝ち':
      valid =
        finalStatus.type !== 'playing' &&
        finalStatus.type !== 'sennichite' &&
        finalStatus.winner === 'gote';
      break;
    case '先手の反則勝ち':
    case '後手の反則負け':
      valid =
        finalStatus.type === 'perpetual_check_foul' &&
        finalStatus.winner === 'sente';
      break;
    case '後手の反則勝ち':
    case '先手の反則負け':
      valid =
        finalStatus.type === 'perpetual_check_foul' &&
        finalStatus.winner === 'gote';
      break;
    case '千日手':
      valid = finalStatus.type === 'sennichite';
      break;
    case '詰み':
      valid = finalStatus.type === 'checkmate';
      break;
  }

  if (!valid) {
    throw new Error(
      `Invalid KIF summary "まで${declaredCount}手で${outcome}": inconsistent with final status "${finalStatus.type}".`,
    );
  }
}

const KNOWN_TERMINAL_WORDS: ReadonlySet<string> = new Set([
  '投了',
  '詰み',
  '千日手',
  '反則負け',
]);

/** KIF 形式文字列を解析・全手順検証し `GameSession` を復元する */
export function parseKif(kifText: string): GameSession {
  const normalized = kifText
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');

  if (normalized.trim().length === 0) {
    throw new Error('Invalid KIF: input string is empty.');
  }

  const lines = normalized.split('\n');

  let hasHandicapHirate = false;
  let hasHandicapOther = false;
  let hasBod = false;
  let hasBodFileHeader = false;
  let inMovesSection = false;

  let goteHand: HandCounts | null = null;
  let senteHand: HandCounts | null = null;
  const bodRows: (BoardRow | null)[] = Array(9).fill(null);
  let bodRowCount = 0;
  let bodBorderCount = 0;
  let bodTurn: Player | null = null;
  let headerTurn: Player | null = null;

  let session: GameSession | null = null;
  let expectedPly = 1;
  let previousTo: BoardPosition | null = null;
  let terminalSeen = false;
  let summarySeen = false;

  const buildInitialSession = (): GameSession => {
    if (headerTurn !== null && bodTurn !== null && headerTurn !== bodTurn) {
      throw new Error(
        'Invalid KIF: conflicting turn indicators ("手番" header and BOD turn).',
      );
    }

    const anyBodMarker =
      hasBod ||
      hasBodFileHeader ||
      goteHand !== null ||
      senteHand !== null ||
      bodBorderCount > 0 ||
      bodTurn !== null;

    if (anyBodMarker) {
      if (bodRowCount !== 9) {
        throw new Error(
          `Invalid KIF BOD: expected 9 board ranks, got ${bodRowCount}.`,
        );
      }
      if (goteHand === null || senteHand === null) {
        throw new Error(
          'Invalid KIF BOD: both "後手の持駒" and "先手の持駒" are required.',
        );
      }
      if (bodBorderCount !== 2) {
        throw new Error(
          `Invalid KIF BOD: expected 2 board borders, got ${bodBorderCount}.`,
        );
      }
      const board = bodRows as unknown as Board;
      return createGameSession({
        board,
        hands: { sente: senteHand, gote: goteHand },
        turn: bodTurn ?? headerTurn ?? 'sente',
      });
    }

    if (hasHandicapOther) {
      throw new Error(
        'Invalid KIF: "手合割：その他" requires a complete BOD board description.',
      );
    }

    if (hasHandicapHirate) {
      const initial = createInitialGameState();
      return createGameSession(
        headerTurn !== null && headerTurn !== initial.turn
          ? { ...initial, turn: headerTurn }
          : initial,
      );
    }

    throw new Error(
      'Invalid KIF: missing initial position ("手合割：平手" or complete BOD).',
    );
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (
      trimmed.length === 0 ||
      trimmed.startsWith('#') ||
      trimmed.startsWith('*') ||
      trimmed.startsWith('&')
    ) {
      continue;
    }

    if (trimmed.startsWith('変化：') || trimmed.startsWith('変化:')) {
      throw new Error(
        'Unsupported KIF: variation lines ("変化：") are not supported.',
      );
    }

    if (!inMovesSection) {
      if (MOVES_HEADER_PATTERN.test(trimmed)) {
        inMovesSection = true;
        continue;
      }

      if (BOD_BORDER_PATTERN.test(trimmed)) {
        bodBorderCount += 1;
        if (bodBorderCount === 2 && bodRowCount !== 9) {
          throw new Error(
            `Invalid KIF BOD: expected 9 board ranks before closing border, got ${bodRowCount}.`,
          );
        }
        if (bodBorderCount > 2) {
          throw new Error('Invalid KIF BOD: unexpected extra board border.');
        }
        continue;
      }

      if (BOD_FILE_HEADER_PATTERN.test(trimmed)) {
        if (hasBodFileHeader) {
          throw new Error('Invalid KIF BOD: duplicate file header.');
        }
        hasBodFileHeader = true;
        continue;
      }

      const bodRowMatch = BOD_ROW_PATTERN.exec(rawLine.trimEnd());
      if (bodRowMatch !== null) {
        if (bodBorderCount !== 1) {
          throw new Error(
            'Invalid KIF BOD: board ranks must appear between the two borders.',
          );
        }
        const content = bodRowMatch[1];
        const rankChar = bodRowMatch[2];
        if (content === undefined || rankChar === undefined) {
          throw new Error(`Invalid KIF BOD row: "${trimmed}".`);
        }
        const rankNum = RANK_KANJI_TO_NUMBER.get(rankChar);
        if (rankNum === undefined) {
          throw new Error(`Invalid KIF BOD rank "${rankChar}".`);
        }
        const rankIndex = rankNum - 1;
        if (bodRows[rankIndex] !== null) {
          throw new Error(`Invalid KIF BOD: duplicate rank "${rankChar}".`);
        }
        if (rankNum !== bodRowCount + 1) {
          throw new Error(
            `Invalid KIF BOD: unexpected rank "${rankChar}" at row ${bodRowCount + 1}.`,
          );
        }
        bodRows[rankIndex] = parseBodRow(content, rankChar);
        bodRowCount += 1;
        hasBod = true;
        continue;
      }

      if (trimmed === '先手番' || trimmed === '後手番') {
        if (bodTurn !== null) {
          throw new Error('Invalid KIF BOD: duplicate turn indicator.');
        }
        bodTurn = trimmed === '先手番' ? 'sente' : 'gote';
        continue;
      }

      const kvMatch = HEADER_KV_PATTERN.exec(trimmed);
      if (kvMatch !== null) {
        const key = kvMatch[1]?.trim() ?? '';
        const value = kvMatch[2]?.trim() ?? '';

        if (key === '手合割') {
          if (hasHandicapHirate || hasHandicapOther) {
            throw new Error('Invalid KIF: duplicate "手合割" header.');
          }
          if (value === '平手') {
            hasHandicapHirate = true;
            continue;
          }
          if (value === 'その他') {
            hasHandicapOther = true;
            continue;
          }
          throw new Error(`Unsupported KIF handicap: "${value}".`);
        }

        if (key === '手番') {
          if (headerTurn !== null) {
            throw new Error('Invalid KIF: duplicate "手番" header.');
          }
          if (value === '先手' || value === '先手番') {
            headerTurn = 'sente';
            continue;
          }
          if (value === '後手' || value === '後手番') {
            headerTurn = 'gote';
            continue;
          }
          throw new Error(`Unsupported KIF turn: "${value}".`);
        }

        if (key === '後手の持駒') {
          if (goteHand !== null) {
            throw new Error('Invalid KIF BOD: duplicate "後手の持駒".');
          }
          goteHand = parseBodHands(value, '後手の持駒');
          continue;
        }

        if (key === '先手の持駒') {
          if (senteHand !== null) {
            throw new Error('Invalid KIF BOD: duplicate "先手の持駒".');
          }
          senteHand = parseBodHands(value, '先手の持駒');
          continue;
        }

        if (ALLOWED_METADATA_KEYS.has(key)) {
          continue;
        }

        throw new Error(`Invalid KIF header line: "${trimmed}".`);
      }

      if (MOVE_LINE_PATTERN.test(rawLine)) {
        inMovesSection = true;
      } else {
        throw new Error(`Invalid KIF: unrecognized line "${trimmed}".`);
      }
    }

    // 指し手セクションの処理
    const summaryMatch = SUMMARY_LINE_PATTERN.exec(trimmed);
    if (summaryMatch !== null) {
      if (summarySeen) {
        throw new Error(`Invalid KIF: duplicate summary line "${trimmed}".`);
      }
      const declaredCountStr = summaryMatch[1];
      const outcome = summaryMatch[2];
      if (declaredCountStr === undefined || outcome === undefined) {
        throw new Error(`Invalid KIF summary line: "${trimmed}".`);
      }
      if (session === null) {
        session = buildInitialSession();
      }
      validateSummaryLine(session, Number(declaredCountStr), outcome);
      summarySeen = true;
      terminalSeen = true;
      continue;
    }

    const moveLineMatch = MOVE_LINE_PATTERN.exec(rawLine);
    if (moveLineMatch === null) {
      throw new Error(`Invalid KIF move line: "${trimmed}".`);
    }

    const plyStr = moveLineMatch[1];
    const bodyWithTime = moveLineMatch[2];
    if (plyStr === undefined || bodyWithTime === undefined) {
      throw new Error(`Invalid KIF move line: "${trimmed}".`);
    }

    const ply = Number(plyStr);
    if (terminalSeen) {
      throw new Error(
        `Invalid KIF: unexpected entry at ply ${ply} after terminal marker.`,
      );
    }
    if (!Number.isSafeInteger(ply) || ply !== expectedPly) {
      throw new Error(
        `Invalid KIF: expected move number ${expectedPly}, got ${ply}.`,
      );
    }

    if (session === null) {
      session = buildInitialSession();
    }

    const body = bodyWithTime.replace(CONSUMPTION_TIME_SUFFIX, '').trim();

    if (KNOWN_TERMINAL_WORDS.has(body)) {
      session = applyTerminalWord(session, body, ply);
      terminalSeen = true;
      expectedPly += 1;
      continue;
    }

    if (session.status.type !== 'playing') {
      throw new Error(
        `Invalid KIF: move ${ply} appears after game has already ended as "${session.status.type}".`,
      );
    }

    const move = parseMoveEntry(session, body, ply, previousTo);
    try {
      session = playMove(session, move);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(`Invalid KIF move "${body}" at ply ${ply}: ${reason}`);
    }
    previousTo = move.to;
    expectedPly += 1;
  }

  if (session === null) {
    session = buildInitialSession();
  }

  return session;
}
