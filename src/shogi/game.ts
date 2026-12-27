import { serializePositionKey } from './board';
import { getOpponent } from './constants';
import { createInitialGameState } from './initialPosition';
import {
  applyMoveToState,
  getAllLegalMoves,
  isInCheck,
  isLegalMove,
} from './rules';
import { parseSfen } from './sfen';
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

function resolvePositionSnapshot(
  initialState: GameState,
  history: readonly HistoryEntry[],
  ply: number,
): { readonly state: GameState; readonly inCheck: boolean } {
  if (ply === 0) {
    return {
      state: initialState,
      inCheck: isInCheck(initialState.board, initialState.turn),
    };
  }
  const entry = history[ply - 1];
  if (entry === undefined) {
    throw new Error(`History entry not found for ply ${ply}.`);
  }
  return {
    state: entry.stateAfter,
    inCheck: entry.inCheckAfter,
  };
}

export function createGameSession(
  initialState: GameState = createInitialGameState(),
): GameSession {
  const initialPositionKey = serializePositionKey(initialState);
  const inCheck = isInCheck(initialState.board, initialState.turn);
  const finalStatus: GameStatus =
    getAllLegalMoves(initialState).length === 0
      ? { type: 'checkmate', winner: getOpponent(initialState.turn) }
      : { type: 'playing' };

  return {
    initialState,
    state: initialState,
    status: finalStatus,
    finalStatus,
    inCheck,
    history: [],
    currentPly: 0,
    initialPositionKey,
  };
}

export function createGameSessionFromSfen(sfen: string): GameSession {
  const { state } = parseSfen(sfen);
  return createGameSession(state);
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

  // 過去局面で指した場合は以降の履歴を切り捨てて新手順として続行する
  const baseHistory =
    session.currentPly < session.history.length
      ? session.history.slice(0, session.currentPly)
      : session.history;

  const player = session.state.turn;
  const {
    state: nextState,
    captured,
    wasPromotedBefore,
  } = applyMoveToState(session.state, move);
  const givesCheck = isInCheck(nextState.board, nextState.turn);
  const positionKeyAfter = serializePositionKey(nextState);
  const ply = baseHistory.length + 1;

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
    stateAfter: nextState,
    positionKeyAfter,
    inCheckAfter: givesCheck,
  };
  const nextHistory = [...baseHistory, entry];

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
    initialState: session.initialState,
    state: nextState,
    status: nextStatus,
    finalStatus: nextStatus,
    inCheck: givesCheck,
    history: nextHistory,
    currentPly: nextHistory.length,
    initialPositionKey: session.initialPositionKey,
  };
}

/** 履歴および finalStatus を破壊せずに指定手数へ表示カーソルを移動する */
export function goToPly(session: GameSession, ply: number): GameSession {
  const targetPly = Number.isNaN(ply)
    ? session.currentPly
    : Math.max(0, Math.min(session.history.length, Math.trunc(ply)));
  if (targetPly === session.currentPly) {
    return session;
  }

  const { state, inCheck } = resolvePositionSnapshot(
    session.initialState,
    session.history,
    targetPly,
  );
  const status: GameStatus =
    targetPly === session.history.length
      ? session.finalStatus
      : { type: 'playing' };

  return {
    ...session,
    state,
    status,
    inCheck,
    currentPly: targetPly,
  };
}

export function goToStart(session: GameSession): GameSession {
  return goToPly(session, 0);
}

export function goToPrev(session: GameSession): GameSession {
  return goToPly(session, session.currentPly - 1);
}

export function goToNext(session: GameSession): GameSession {
  return goToPly(session, session.currentPly + 1);
}

export function goToEnd(session: GameSession): GameSession {
  return goToPly(session, session.history.length);
}

export function undoMove(session: GameSession): GameSession {
  if (
    session.currentPly === session.history.length &&
    session.finalStatus.type === 'resigned'
  ) {
    return {
      ...session,
      status: { type: 'playing' },
      finalStatus: { type: 'playing' },
    };
  }
  if (session.currentPly === 0) {
    return session;
  }

  const targetPly = session.currentPly - 1;
  const nextHistory = session.history.slice(0, targetPly);
  const { state, inCheck } = resolvePositionSnapshot(
    session.initialState,
    nextHistory,
    targetPly,
  );

  return {
    initialState: session.initialState,
    state,
    status: { type: 'playing' },
    finalStatus: { type: 'playing' },
    inCheck,
    history: nextHistory,
    currentPly: targetPly,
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
  const nextHistory =
    session.currentPly < session.history.length
      ? session.history.slice(0, session.currentPly)
      : session.history;
  const resignedStatus: GameStatus = {
    type: 'resigned',
    winner: getOpponent(loser),
    loser,
  };
  return {
    ...session,
    history: nextHistory,
    status: resignedStatus,
    finalStatus: resignedStatus,
  };
}

export function resetGame(): GameSession {
  return createGameSession();
}
