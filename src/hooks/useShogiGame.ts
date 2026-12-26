import { useCallback, useEffect, useMemo, useState } from 'react';
import { positionsEqual } from '@/shogi/board';
import {
  createGameSession,
  playMove,
  resetGame,
  resignGame,
  undoMove,
} from '@/shogi/game';
import { getPieceAt } from '@/shogi/initialPosition';
import {
  getLegalBoardMovesFrom,
  getLegalDropMovesForPiece,
  isLegalMove,
} from '@/shogi/rules';
import type {
  BasePieceType,
  BoardPosition,
  GameSession,
  GameState,
  HandPieceType,
  Move,
  Player,
} from '@/shogi/types';

export type Selection =
  | { readonly kind: 'board'; readonly position: BoardPosition }
  | {
      readonly kind: 'hand';
      readonly owner: Player;
      readonly pieceType: HandPieceType;
    };

export interface PendingPromotion {
  readonly from: BoardPosition;
  readonly to: BoardPosition;
  readonly pieceType: BasePieceType;
  readonly owner: Player;
}

export function toCoordKey(position: BoardPosition): string {
  return `${position.file}${position.rank}`;
}

function isEditableElement(target: EventTarget | null): boolean {
  const element =
    target instanceof HTMLElement
      ? target
      : target instanceof Node
        ? target.parentElement
        : null;
  if (element === null) {
    return false;
  }
  const tag = element.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    return true;
  }
  if (element.isContentEditable) {
    return true;
  }
  const contentEditableRoot = element.closest('[contenteditable]');
  if (contentEditableRoot === null) {
    return false;
  }
  const attr = contentEditableRoot.getAttribute('contenteditable');
  return attr === '' || attr === 'true' || attr === 'plaintext-only';
}

/** 連打等で古いクロージャから再実行されても非合法手例外でクラッシュしないよう安全に適用する */
function applyLegalMoveSafely(prev: GameSession, move: Move): GameSession {
  if (prev.status.type !== 'playing' || !isLegalMove(prev.state, move)) {
    return prev;
  }
  return playMove(prev, move);
}

export interface UseShogiGameResult {
  readonly session: GameSession;
  readonly selection: Selection | null;
  readonly pendingPromotion: PendingPromotion | null;
  readonly isGameOver: boolean;
  readonly ply: number;
  readonly canUndo: boolean;
  readonly lastMoveCoords: ReadonlySet<string>;
  readonly legalTargetCoords: ReadonlySet<string>;
  readonly captureTargetCoords: ReadonlySet<string>;
  readonly handleCellClick: (position: BoardPosition) => void;
  readonly handleHandPieceClick: (
    owner: Player,
    pieceType: HandPieceType,
  ) => void;
  readonly handlePromotionChoice: (promote: boolean) => void;
  readonly handleCancelPromotion: () => void;
  readonly handleNewGame: () => void;
  readonly handleUndo: () => void;
  readonly handleResign: () => void;
}

export function useShogiGame(initialState?: GameState): UseShogiGameResult {
  const [session, setSession] = useState<GameSession>(() =>
    createGameSession(initialState),
  );
  const [selection, setSelection] = useState<Selection | null>(null);
  const [pendingPromotion, setPendingPromotion] =
    useState<PendingPromotion | null>(null);

  const isGameOver = session.status.type !== 'playing';
  const ply = session.history.length;
  const canUndo =
    session.history.length > 0 || session.status.type === 'resigned';

  const lastMoveCoords = useMemo<ReadonlySet<string>>(() => {
    const coords = new Set<string>();
    const lastEntry = session.history[session.history.length - 1];
    if (lastEntry === undefined) {
      return coords;
    }
    const { move } = lastEntry.record;
    if (move.kind === 'move') {
      coords.add(toCoordKey(move.from));
    }
    coords.add(toCoordKey(move.to));
    return coords;
  }, [session.history]);

  const legalMovesForSelection = useMemo<readonly Move[]>(() => {
    if (isGameOver || selection === null) {
      return [];
    }
    if (selection.kind === 'board') {
      return getLegalBoardMovesFrom(session.state, selection.position);
    }
    if (selection.owner !== session.state.turn) {
      return [];
    }
    return getLegalDropMovesForPiece(session.state, selection.pieceType);
  }, [isGameOver, selection, session.state]);

  const { legalTargetCoords, captureTargetCoords } = useMemo(() => {
    const targets = new Set<string>();
    const captures = new Set<string>();
    for (const move of legalMovesForSelection) {
      const key = toCoordKey(move.to);
      targets.add(key);
      if (getPieceAt(session.state.board, move.to) !== null) {
        captures.add(key);
      }
    }
    return { legalTargetCoords: targets, captureTargetCoords: captures };
  }, [legalMovesForSelection, session.state.board]);

  const handleCellClick = useCallback(
    (position: BoardPosition) => {
      if (isGameOver || pendingPromotion !== null) {
        return;
      }

      if (selection !== null) {
        const matching = legalMovesForSelection.filter((move) =>
          positionsEqual(move.to, position),
        );
        if (matching.length === 2 && matching[0]?.kind === 'move') {
          const first = matching[0];
          setPendingPromotion({
            from: first.from,
            to: first.to,
            pieceType: first.pieceType,
            owner: session.state.turn,
          });
          return;
        }
        if (matching.length === 1 && matching[0] !== undefined) {
          const targetMove = matching[0];
          setSession((prev) => applyLegalMoveSafely(prev, targetMove));
          setSelection(null);
          setPendingPromotion(null);
          return;
        }
      }

      if (
        selection?.kind === 'board' &&
        positionsEqual(selection.position, position)
      ) {
        setSelection(null);
        return;
      }

      const piece = getPieceAt(session.state.board, position);
      if (piece !== null && piece.owner === session.state.turn) {
        setSelection({ kind: 'board', position });
        return;
      }

      setSelection(null);
    },
    [
      isGameOver,
      legalMovesForSelection,
      pendingPromotion,
      selection,
      session.state.board,
      session.state.turn,
    ],
  );

  const handleHandPieceClick = useCallback(
    (owner: Player, pieceType: HandPieceType) => {
      if (
        isGameOver ||
        pendingPromotion !== null ||
        owner !== session.state.turn ||
        session.state.hands[owner][pieceType] <= 0
      ) {
        return;
      }

      if (
        selection?.kind === 'hand' &&
        selection.owner === owner &&
        selection.pieceType === pieceType
      ) {
        setSelection(null);
        return;
      }

      setSelection({ kind: 'hand', owner, pieceType });
    },
    [
      isGameOver,
      pendingPromotion,
      selection,
      session.state.hands,
      session.state.turn,
    ],
  );

  const handlePromotionChoice = useCallback(
    (promote: boolean) => {
      if (pendingPromotion === null) {
        return;
      }
      const { from, to, pieceType } = pendingPromotion;
      setSession((prev) =>
        applyLegalMoveSafely(prev, {
          kind: 'move',
          from,
          to,
          pieceType,
          promote,
        }),
      );
      setSelection(null);
      setPendingPromotion(null);
    },
    [pendingPromotion],
  );

  const handleCancelPromotion = useCallback(() => {
    setPendingPromotion(null);
    setSelection(null);
  }, []);

  const handleNewGame = useCallback(() => {
    setSession(resetGame());
    setSelection(null);
    setPendingPromotion(null);
  }, []);

  const handleUndo = useCallback(() => {
    setSession((prev) => undoMove(prev));
    setSelection(null);
    setPendingPromotion(null);
  }, []);

  const handleResign = useCallback(() => {
    setSession((prev) => resignGame(prev));
    setSelection(null);
    setPendingPromotion(null);
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isEditableElement(event.target)) {
        return;
      }

      if (event.key === 'Escape') {
        if (pendingPromotion !== null) {
          event.preventDefault();
          handleCancelPromotion();
        } else if (selection !== null) {
          setSelection(null);
        }
        return;
      }

      if (
        (event.ctrlKey || event.metaKey) &&
        !event.altKey &&
        !event.shiftKey
      ) {
        const key = event.key.toLowerCase();
        if (key === 'n' || key === 'z') {
          event.preventDefault();
          if (pendingPromotion !== null) {
            return;
          }
          if (key === 'n') {
            handleNewGame();
          } else {
            handleUndo();
          }
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [
    handleCancelPromotion,
    handleNewGame,
    handleUndo,
    pendingPromotion,
    selection,
  ]);

  return {
    session,
    selection,
    pendingPromotion,
    isGameOver,
    ply,
    canUndo,
    lastMoveCoords,
    legalTargetCoords,
    captureTargetCoords,
    handleCellClick,
    handleHandPieceClick,
    handlePromotionChoice,
    handleCancelPromotion,
    handleNewGame,
    handleUndo,
    handleResign,
  };
}
