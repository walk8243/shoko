import { serializePositionKey } from './board';
import { getOpponent } from './constants';
import { createInitialGameState } from './initialPosition';
import {
  applyMoveToState,
  getAllLegalMoves,
  isInCheck,
  isLegalMove,
} from './rules';
import type {
  GameSession,
  GameState,
  GameStatus,
  HistoryEntry,
  Move,
  MoveRecord,
  Player,
} from './types';

const REPETITION_THRESHOLD = 4;

export function createGameSession(
  initialState: GameState = createInitialGameState(),
): GameSession {
  const initialPositionKey = serializePositionKey(initialState);
  const inCheck = isInCheck(initialState.board, initialState.turn);
  const status: GameStatus =
    getAllLegalMoves(initialState).length === 0
      ? { type: 'checkmate', winner: getOpponent(initialState.turn) }
      : { type: 'playing' };

  return {
    state: initialState,
    status,
    inCheck,
    history: [],
    initialPositionKey,
  };
}

function resolveRepetitionStatus(
  initialPositionKey: string,
  history: readonly HistoryEntry[],
  currentPositionKey: string,
): GameStatus | null {
  const keys = [
    initialPositionKey,
    ...history.map((entry) => entry.positionKeyAfter),
  ];

  let occurrences = 0;
  let firstIndex = -1;
  keys.forEach((key, index) => {
    if (key === currentPositionKey) {
      occurrences += 1;
      if (firstIndex === -1) {
        firstIndex = index;
      }
    }
  });

  if (occurrences < REPETITION_THRESHOLD) {
    return null;
  }

  // keys[firstIndex] から末尾までの指し手は history.slice(firstIndex) に対応する
  const cycleEntries = history.slice(firstIndex);
  const senteMoves = cycleEntries.filter(
    (entry) => entry.record.player === 'sente',
  );
  const goteMoves = cycleEntries.filter(
    (entry) => entry.record.player === 'gote',
  );

  const sentePerpetual =
    senteMoves.length > 0 &&
    senteMoves.every((entry) => entry.record.givesCheck);
  const gotePerpetual =
    goteMoves.length > 0 && goteMoves.every((entry) => entry.record.givesCheck);

  if (sentePerpetual && !gotePerpetual) {
    return { type: 'perpetual_check_foul', winner: 'gote', loser: 'sente' };
  }
  if (gotePerpetual && !sentePerpetual) {
    return { type: 'perpetual_check_foul', winner: 'sente', loser: 'gote' };
  }
  return { type: 'sennichite' };
}

export function playMove(session: GameSession, move: Move): GameSession {
  if (session.status.type !== 'playing') {
    throw new Error(
      `Cannot play a move when game status is "${session.status.type}".`,
    );
  }
  if (!isLegalMove(session.state, move)) {
    throw new Error('Attempted to play an illegal move.');
  }

  const player = session.state.turn;
  const {
    state: nextState,
    captured,
    wasPromotedBefore,
  } = applyMoveToState(session.state, move);
  const givesCheck = isInCheck(nextState.board, nextState.turn);
  const positionKeyAfter = serializePositionKey(nextState);
  const ply = session.history.length + 1;

  const record: MoveRecord = {
    move,
    player,
    captured,
    wasPromotedBefore,
    givesCheck,
    ply,
  };
  const entry: HistoryEntry = {
    record,
    stateBefore: session.state,
    positionKeyAfter,
    inCheckAfter: givesCheck,
  };
  const nextHistory = [...session.history, entry];

  let nextStatus: GameStatus = { type: 'playing' };
  if (getAllLegalMoves(nextState).length === 0) {
    nextStatus = { type: 'checkmate', winner: player };
  } else {
    const repetitionStatus = resolveRepetitionStatus(
      session.initialPositionKey,
      nextHistory,
      positionKeyAfter,
    );
    if (repetitionStatus !== null) {
      nextStatus = repetitionStatus;
    }
  }

  return {
    state: nextState,
    status: nextStatus,
    inCheck: givesCheck,
    history: nextHistory,
    initialPositionKey: session.initialPositionKey,
  };
}

export function undoMove(session: GameSession): GameSession {
  if (session.status.type === 'resigned') {
    return {
      ...session,
      status: { type: 'playing' },
    };
  }
  if (session.history.length === 0) {
    return session;
  }

  const lastEntry = session.history[session.history.length - 1];
  if (lastEntry === undefined) {
    return session;
  }
  const nextHistory = session.history.slice(0, -1);
  const prevEntry = nextHistory[nextHistory.length - 1];
  const inCheck =
    prevEntry !== undefined
      ? prevEntry.inCheckAfter
      : isInCheck(lastEntry.stateBefore.board, lastEntry.stateBefore.turn);

  return {
    state: lastEntry.stateBefore,
    status: { type: 'playing' },
    inCheck,
    history: nextHistory,
    initialPositionKey: session.initialPositionKey,
  };
}

export function resignGame(
  session: GameSession,
  loser: Player = session.state.turn,
): GameSession {
  if (session.status.type !== 'playing') {
    return session;
  }
  return {
    ...session,
    status: {
      type: 'resigned',
      winner: getOpponent(loser),
      loser,
    },
  };
}

export function resetGame(): GameSession {
  return createGameSession();
}
