import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  defaultFileIOAdapter,
  extractFileName,
  type FileIOAdapter,
  parseLoadedGameFile,
} from '@/services/fileIO';
import { DEFAULT_ACTIVE_BOARD_POSITION, positionsEqual } from '@/shogi/board';
import {
  createGameSession,
  goToEnd,
  goToNext,
  goToPly,
  goToPrev,
  goToStart,
  playMove,
  resetGame,
  resignGame,
  undoMove,
} from '@/shogi/game';
import { getPieceAt } from '@/shogi/initialPosition';
import { serializeKif } from '@/shogi/kif';
import {
  getLegalBoardMovesFrom,
  getLegalDropMovesForPiece,
  isLegalMove,
} from '@/shogi/rules';
import { serializeSfen } from '@/shogi/sfen';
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

export type PendingConfirmAction = 'newGame' | 'resign';

export interface FileNotice {
  readonly kind: 'error' | 'info';
  readonly message: string;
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

function formatErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export interface UseShogiGameResult {
  readonly session: GameSession;
  readonly activePosition: BoardPosition;
  readonly selection: Selection | null;
  readonly pendingPromotion: PendingPromotion | null;
  readonly pendingConfirm: PendingConfirmAction | null;
  readonly isGameOver: boolean;
  readonly isFlipped: boolean;
  readonly isViewingPast: boolean;
  readonly ply: number;
  readonly totalPlies: number;
  readonly canUndo: boolean;
  readonly canGoStart: boolean;
  readonly canGoPrev: boolean;
  readonly canGoNext: boolean;
  readonly canGoEnd: boolean;
  readonly isFileBusy: boolean;
  readonly fileNotice: FileNotice | null;
  readonly lastMoveCoords: ReadonlySet<string>;
  readonly legalTargetCoords: ReadonlySet<string>;
  readonly captureTargetCoords: ReadonlySet<string>;
  readonly handleActivePositionChange: (position: BoardPosition) => void;
  readonly handleCellClick: (position: BoardPosition) => void;
  readonly handleHandPieceClick: (
    owner: Player,
    pieceType: HandPieceType,
  ) => void;
  readonly handlePromotionChoice: (promote: boolean) => void;
  readonly handleCancelPromotion: () => void;
  readonly handleConfirmAction: () => void;
  readonly handleCancelConfirm: () => void;
  readonly handleNewGame: () => void;
  readonly handleToggleFlip: () => void;
  readonly handleUndo: () => void;
  readonly handleResign: () => void;
  readonly handleGoToPly: (ply: number) => void;
  readonly handleGoStart: () => void;
  readonly handleGoPrev: () => void;
  readonly handleGoNext: () => void;
  readonly handleGoEnd: () => void;
  readonly handleSaveKif: () => Promise<void>;
  readonly handleSaveSfen: () => Promise<void>;
  readonly handleOpenFile: () => Promise<void>;
  readonly handleDismissNotice: () => void;
}

export function useShogiGame(
  initialState?: GameState,
  fileIO: FileIOAdapter = defaultFileIOAdapter,
): UseShogiGameResult {
  const [session, setSession] = useState<GameSession>(() =>
    createGameSession(initialState),
  );
  const [activePosition, setActivePosition] = useState<BoardPosition>(
    DEFAULT_ACTIVE_BOARD_POSITION,
  );
  const [selection, setSelection] = useState<Selection | null>(null);
  const [pendingPromotion, setPendingPromotion] =
    useState<PendingPromotion | null>(null);
  const [pendingConfirm, setPendingConfirm] =
    useState<PendingConfirmAction | null>(null);
  const [isFileBusy, setIsFileBusy] = useState(false);
  const [fileNotice, setFileNotice] = useState<FileNotice | null>(null);
  const [isFlipped, setIsFlipped] = useState(false);

  const isModalOpen = pendingPromotion !== null || pendingConfirm !== null;

  const sessionRef = useRef(session);
  sessionRef.current = session;
  const isFileBusyRef = useRef(false);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const isGameOver = session.status.type !== 'playing';
  const ply = session.currentPly;
  const totalPlies = session.history.length;
  const isViewingPast = ply < totalPlies;
  const canGoStart = ply > 0;
  const canGoPrev = ply > 0;
  const canGoNext = ply < totalPlies;
  const canGoEnd = ply < totalPlies;
  const canUndo =
    ply > 0 || (ply === totalPlies && session.finalStatus.type === 'resigned');

  const lastMoveCoords = useMemo<ReadonlySet<string>>(() => {
    const coords = new Set<string>();
    const lastEntry =
      session.currentPly > 0
        ? session.history[session.currentPly - 1]
        : undefined;
    if (lastEntry === undefined) {
      return coords;
    }
    const { move } = lastEntry.record;
    if (move.kind === 'move') {
      coords.add(toCoordKey(move.from));
    }
    coords.add(toCoordKey(move.to));
    return coords;
  }, [session.currentPly, session.history]);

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

  const handleActivePositionChange = useCallback((next: BoardPosition) => {
    setActivePosition((prev) => (positionsEqual(prev, next) ? prev : next));
  }, []);

  const handleCellClick = useCallback(
    (position: BoardPosition) => {
      if (isGameOver || isModalOpen || isFileBusyRef.current) {
        return;
      }

      setActivePosition((prev) =>
        positionsEqual(prev, position) ? prev : position,
      );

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
      isModalOpen,
      legalMovesForSelection,
      selection,
      session.state.board,
      session.state.turn,
    ],
  );

  const handleHandPieceClick = useCallback(
    (owner: Player, pieceType: HandPieceType) => {
      if (
        isGameOver ||
        isModalOpen ||
        isFileBusyRef.current ||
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
      isModalOpen,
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

  const executeNewGame = useCallback(() => {
    setSession(resetGame());
    setActivePosition(DEFAULT_ACTIVE_BOARD_POSITION);
    setSelection(null);
    setPendingPromotion(null);
    setPendingConfirm(null);
    setFileNotice(null);
    setIsFlipped(false);
  }, []);

  const handleToggleFlip = useCallback(() => {
    if (isModalOpen || isFileBusyRef.current) {
      return;
    }
    setIsFlipped((prev) => !prev);
  }, [isModalOpen]);

  const handleNewGame = useCallback(() => {
    if (isModalOpen || isFileBusyRef.current) {
      return;
    }
    const current = sessionRef.current;
    if (current.history.length > 0 && current.status.type === 'playing') {
      setPendingConfirm('newGame');
      return;
    }
    executeNewGame();
  }, [executeNewGame, isModalOpen]);

  const handleUndo = useCallback(() => {
    if (isModalOpen || isFileBusyRef.current) {
      return;
    }
    setSession((prev) => undoMove(prev));
    setSelection(null);
    setPendingPromotion(null);
  }, [isModalOpen]);

  const handleResign = useCallback(() => {
    if (isModalOpen || isFileBusyRef.current) {
      return;
    }
    if (sessionRef.current.status.type !== 'playing') {
      return;
    }
    setPendingConfirm('resign');
  }, [isModalOpen]);

  const handleConfirmAction = useCallback(() => {
    if (pendingConfirm === null) {
      return;
    }
    if (pendingConfirm === 'newGame') {
      executeNewGame();
      return;
    }
    setSession((prev) => resignGame(prev));
    setSelection(null);
    setPendingPromotion(null);
    setPendingConfirm(null);
  }, [executeNewGame, pendingConfirm]);

  const handleCancelConfirm = useCallback(() => {
    setPendingConfirm(null);
  }, []);

  const handleGoToPly = useCallback(
    (targetPly: number) => {
      if (isModalOpen || isFileBusyRef.current) {
        return;
      }
      setSession((prev) => goToPly(prev, targetPly));
      setSelection(null);
      setPendingPromotion(null);
    },
    [isModalOpen],
  );

  const handleGoStart = useCallback(() => {
    if (isModalOpen || isFileBusyRef.current) {
      return;
    }
    setSession((prev) => goToStart(prev));
    setSelection(null);
    setPendingPromotion(null);
  }, [isModalOpen]);

  const handleGoPrev = useCallback(() => {
    if (isModalOpen || isFileBusyRef.current) {
      return;
    }
    setSession((prev) => goToPrev(prev));
    setSelection(null);
    setPendingPromotion(null);
  }, [isModalOpen]);

  const handleGoNext = useCallback(() => {
    if (isModalOpen || isFileBusyRef.current) {
      return;
    }
    setSession((prev) => goToNext(prev));
    setSelection(null);
    setPendingPromotion(null);
  }, [isModalOpen]);

  const handleGoEnd = useCallback(() => {
    if (isModalOpen || isFileBusyRef.current) {
      return;
    }
    setSession((prev) => goToEnd(prev));
    setSelection(null);
    setPendingPromotion(null);
  }, [isModalOpen]);

  const handleDismissNotice = useCallback(() => {
    if (isModalOpen || isFileBusyRef.current) {
      return;
    }
    setFileNotice(null);
  }, [isModalOpen]);

  const handleSaveKif = useCallback(async () => {
    if (isFileBusyRef.current || isModalOpen) {
      return;
    }
    isFileBusyRef.current = true;
    setIsFileBusy(true);
    setFileNotice(null);
    try {
      const content = serializeKif(sessionRef.current);
      const savedPath = await fileIO.saveTextFile({
        content,
        defaultFileName: 'shoko.kif',
        format: 'kif',
      });
      if (savedPath !== null && isMountedRef.current) {
        setFileNotice({
          kind: 'info',
          message: `棋譜を保存しました: ${extractFileName(savedPath)}`,
        });
      }
    } catch (error) {
      if (isMountedRef.current) {
        setFileNotice({
          kind: 'error',
          message: `棋譜の保存に失敗しました: ${formatErrorMessage(error)}`,
        });
      }
    } finally {
      isFileBusyRef.current = false;
      if (isMountedRef.current) {
        setIsFileBusy(false);
      }
    }
  }, [fileIO, isModalOpen]);

  const handleSaveSfen = useCallback(async () => {
    if (isFileBusyRef.current || isModalOpen) {
      return;
    }
    isFileBusyRef.current = true;
    setIsFileBusy(true);
    setFileNotice(null);
    try {
      const current = sessionRef.current;
      const content = serializeSfen(current.state, {
        moveNumber: current.currentPly + 1,
      });
      const savedPath = await fileIO.saveTextFile({
        content,
        defaultFileName: 'shoko.sfen',
        format: 'sfen',
      });
      if (savedPath !== null && isMountedRef.current) {
        setFileNotice({
          kind: 'info',
          message: `局面を保存しました: ${extractFileName(savedPath)}`,
        });
      }
    } catch (error) {
      if (isMountedRef.current) {
        setFileNotice({
          kind: 'error',
          message: `局面の保存に失敗しました: ${formatErrorMessage(error)}`,
        });
      }
    } finally {
      isFileBusyRef.current = false;
      if (isMountedRef.current) {
        setIsFileBusy(false);
      }
    }
  }, [fileIO, isModalOpen]);

  const handleOpenFile = useCallback(async () => {
    if (isFileBusyRef.current || isModalOpen) {
      return;
    }
    isFileBusyRef.current = true;
    setIsFileBusy(true);
    setFileNotice(null);
    try {
      const loaded = await fileIO.openTextFile();
      if (loaded === null) {
        return;
      }
      const nextSession = parseLoadedGameFile(loaded);
      if (isMountedRef.current) {
        setSession(nextSession);
        setActivePosition(DEFAULT_ACTIVE_BOARD_POSITION);
        setSelection(null);
        setPendingPromotion(null);
        setPendingConfirm(null);
        setIsFlipped(false);
        setFileNotice({
          kind: 'info',
          message: `読み込みました: ${loaded.name}`,
        });
      }
    } catch (error) {
      // 読み込み失敗時は現在の対局状態を破壊せずエラー通知のみ表示する
      if (isMountedRef.current) {
        setFileNotice({
          kind: 'error',
          message: `ファイルの読み込みに失敗しました: ${formatErrorMessage(error)}`,
        });
      }
    } finally {
      isFileBusyRef.current = false;
      if (isMountedRef.current) {
        setIsFileBusy(false);
      }
    }
  }, [fileIO, isModalOpen]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isEditableElement(event.target)) {
        return;
      }

      if (event.key === 'Escape') {
        if (pendingConfirm !== null) {
          event.preventDefault();
          handleCancelConfirm();
        } else if (pendingPromotion !== null) {
          event.preventDefault();
          handleCancelPromotion();
        } else if (selection !== null) {
          event.preventDefault();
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
        if (key === 'n' || key === 'z' || key === 's' || key === 'o') {
          event.preventDefault();
          if (isModalOpen || isFileBusyRef.current) {
            return;
          }
          if (key === 'n') {
            handleNewGame();
          } else if (key === 'z') {
            handleUndo();
          } else if (key === 's') {
            void handleSaveKif();
          } else {
            void handleOpenFile();
          }
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [
    handleCancelConfirm,
    handleCancelPromotion,
    handleNewGame,
    handleOpenFile,
    handleSaveKif,
    handleUndo,
    isModalOpen,
    pendingConfirm,
    pendingPromotion,
    selection,
  ]);

  return {
    session,
    activePosition,
    selection,
    pendingPromotion,
    pendingConfirm,
    isGameOver,
    isFlipped,
    isViewingPast,
    ply,
    totalPlies,
    canUndo,
    canGoStart,
    canGoPrev,
    canGoNext,
    canGoEnd,
    isFileBusy,
    fileNotice,
    lastMoveCoords,
    legalTargetCoords,
    captureTargetCoords,
    handleActivePositionChange,
    handleCellClick,
    handleHandPieceClick,
    handlePromotionChoice,
    handleCancelPromotion,
    handleConfirmAction,
    handleCancelConfirm,
    handleNewGame,
    handleToggleFlip,
    handleUndo,
    handleResign,
    handleGoToPly,
    handleGoStart,
    handleGoPrev,
    handleGoNext,
    handleGoEnd,
    handleSaveKif,
    handleSaveSfen,
    handleOpenFile,
    handleDismissNotice,
  };
}
