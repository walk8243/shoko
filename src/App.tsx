import { PieceStand } from '@/components/PieceStand';
import { PromotionDialog } from '@/components/PromotionDialog';
import { ShogiBoard } from '@/components/ShogiBoard';
import { useShogiGame } from '@/hooks/useShogiGame';
import { PLAYER_LABELS } from '@/shogi/constants';
import type { GameState, GameStatus } from '@/shogi/types';

export interface AppProps {
  readonly initialState?: GameState | undefined;
}

function formatGameResult(status: GameStatus): string | null {
  switch (status.type) {
    case 'playing':
      return null;
    case 'checkmate': {
      const winner = PLAYER_LABELS[status.winner];
      return `詰み — ${winner.mark} ${winner.name}の勝ち`;
    }
    case 'resigned': {
      const winner = PLAYER_LABELS[status.winner];
      return `投了 — ${winner.mark} ${winner.name}の勝ち`;
    }
    case 'sennichite':
      return '千日手 — 引き分け';
    case 'perpetual_check_foul': {
      const winner = PLAYER_LABELS[status.winner];
      return `連続王手の千日手（反則） — ${winner.mark} ${winner.name}の勝ち`;
    }
  }
}

export function App({ initialState }: AppProps) {
  const {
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
  } = useShogiGame(initialState);

  const currentTurn = PLAYER_LABELS[session.state.turn];
  const resultMessage = formatGameResult(session.status);
  const isPromotionOpen = pendingPromotion !== null;
  const isBoardLocked = isGameOver || isPromotionOpen;
  const selectedBoardPosition =
    selection?.kind === 'board' ? selection.position : null;
  const goteSelectedPiece =
    selection?.kind === 'hand' && selection.owner === 'gote'
      ? selection.pieceType
      : null;
  const senteSelectedPiece =
    selection?.kind === 'hand' && selection.owner === 'sente'
      ? selection.pieceType
      : null;

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="app-header__left">
          <h1 className="app-header__title">将皇</h1>
          <div className="app-header__status">
            <div className="app-header__turn" aria-live="polite">
              手番: {currentTurn.mark} {currentTurn.name}
            </div>
            <span className="app-header__ply" data-testid="ply-counter">
              {ply}手目
            </span>
            {session.inCheck && !isGameOver ? (
              <span className="app-header__check" role="status">
                王手
              </span>
            ) : null}
          </div>
        </div>

        <div className="app-header__controls">
          <button
            type="button"
            className="app-button"
            disabled={!canUndo || isPromotionOpen}
            title="一手戻る (Ctrl+Z)"
            onClick={handleUndo}
          >
            一手戻る
          </button>
          <button
            type="button"
            className="app-button app-button--danger"
            disabled={isBoardLocked}
            onClick={handleResign}
          >
            投了
          </button>
          <button
            type="button"
            className="app-button"
            disabled={isPromotionOpen}
            title="新規対局 (Ctrl+N)"
            onClick={handleNewGame}
          >
            新規対局
          </button>
        </div>
      </header>

      {resultMessage !== null ? (
        <div className="game-result-banner" role="status" aria-live="assertive">
          {resultMessage}
        </div>
      ) : null}

      <main className="game-arena">
        <PieceStand
          owner="gote"
          hand={session.state.hands.gote}
          isActiveTurn={session.state.turn === 'gote' && !isGameOver}
          selectedPieceType={goteSelectedPiece}
          interactive={session.state.turn === 'gote' && !isBoardLocked}
          onPieceSelect={(pieceType) => handleHandPieceClick('gote', pieceType)}
        />
        <ShogiBoard
          board={session.state.board}
          selectedPosition={selectedBoardPosition}
          legalTargetCoords={legalTargetCoords}
          captureTargetCoords={captureTargetCoords}
          lastMoveCoords={lastMoveCoords}
          disabled={isBoardLocked}
          onCellClick={handleCellClick}
        />
        <PieceStand
          owner="sente"
          hand={session.state.hands.sente}
          isActiveTurn={session.state.turn === 'sente' && !isGameOver}
          selectedPieceType={senteSelectedPiece}
          interactive={session.state.turn === 'sente' && !isBoardLocked}
          onPieceSelect={(pieceType) =>
            handleHandPieceClick('sente', pieceType)
          }
        />
      </main>

      {pendingPromotion !== null ? (
        <PromotionDialog
          pieceType={pendingPromotion.pieceType}
          owner={pendingPromotion.owner}
          onPromote={() => handlePromotionChoice(true)}
          onKeep={() => handlePromotionChoice(false)}
          onCancel={handleCancelPromotion}
        />
      ) : null}
    </div>
  );
}
