import { ConfirmDialog } from '@/components/ConfirmDialog';
import { KifuPanel } from '@/components/KifuPanel';
import { PieceStand } from '@/components/PieceStand';
import { PromotionDialog } from '@/components/PromotionDialog';
import { ShogiBoard } from '@/components/ShogiBoard';
import { useShogiGame } from '@/hooks/useShogiGame';
import { useTheme } from '@/hooks/useTheme';
import type { FileIOAdapter } from '@/services/fileIO';
import { THEME_OPTIONS } from '@/services/theme';
import { PLAYER_LABELS } from '@/shogi/constants';
import type { GameState, GameStatus } from '@/shogi/types';

export interface AppProps {
  readonly initialState?: GameState | undefined;
  readonly fileIO?: FileIOAdapter | undefined;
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

export function App({ initialState, fileIO }: AppProps) {
  const { themeId, handleThemeChange } = useTheme();
  const {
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
  } = useShogiGame(initialState, fileIO);

  const currentTurn = PLAYER_LABELS[session.state.turn];
  const resultMessage = formatGameResult(session.status);
  const isPromotionOpen = pendingPromotion !== null;
  const isConfirmOpen = pendingConfirm !== null;
  const isUiLocked = isPromotionOpen || isConfirmOpen || isFileBusy;
  const isBoardLocked = isGameOver || isUiLocked;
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
  const topPlayer = isFlipped ? 'sente' : 'gote';
  const bottomPlayer = isFlipped ? 'gote' : 'sente';

  const renderPieceStand = (owner: 'sente' | 'gote') => (
    <PieceStand
      key={owner}
      owner={owner}
      hand={session.state.hands[owner]}
      isFlipped={isFlipped}
      isActiveTurn={session.state.turn === owner && !isGameOver}
      selectedPieceType={
        owner === 'gote' ? goteSelectedPiece : senteSelectedPiece
      }
      interactive={session.state.turn === owner && !isBoardLocked}
      onPieceSelect={(pieceType) => handleHandPieceClick(owner, pieceType)}
    />
  );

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
            {isViewingPast ? (
              <span className="app-header__replay">
                再生中（全{totalPlies}手）
              </span>
            ) : null}
            {session.inCheck && !isGameOver ? (
              <span className="app-header__check" role="status">
                王手
              </span>
            ) : null}
          </div>
        </div>

        <div className="app-header__controls">
          <select
            className="app-theme-select"
            aria-label="テーマ選択"
            title="盤面・駒のデザインテーマを切り替え"
            value={themeId}
            disabled={isUiLocked}
            onChange={(event) => {
              if (isUiLocked) {
                return;
              }
              handleThemeChange(event.target.value);
            }}
          >
            {THEME_OPTIONS.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="app-button"
            aria-pressed={isFlipped}
            disabled={isUiLocked}
            title="盤面の視点を反転（先手視点／後手視点）"
            onClick={handleToggleFlip}
          >
            盤面反転
          </button>
          <span className="app-header__divider" aria-hidden="true" />
          <button
            type="button"
            className="app-button"
            disabled={isUiLocked}
            title="棋譜・局面を開く (Ctrl+O)"
            onClick={() => {
              void handleOpenFile();
            }}
          >
            開く
          </button>
          <button
            type="button"
            className="app-button"
            disabled={isUiLocked}
            title="棋譜を保存 (Ctrl+S)"
            onClick={() => {
              void handleSaveKif();
            }}
          >
            棋譜保存
          </button>
          <button
            type="button"
            className="app-button"
            disabled={isUiLocked}
            title="現在の局面を保存 (.sfen)"
            onClick={() => {
              void handleSaveSfen();
            }}
          >
            局面保存
          </button>
          <span className="app-header__divider" aria-hidden="true" />
          <button
            type="button"
            className="app-button"
            disabled={!canUndo || isUiLocked}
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
            disabled={isUiLocked}
            title="新規対局 (Ctrl+N)"
            onClick={handleNewGame}
          >
            新規対局
          </button>
        </div>
      </header>

      {fileNotice !== null ? (
        <div
          className={`file-notice file-notice--${fileNotice.kind}`}
          role={fileNotice.kind === 'error' ? 'alert' : 'status'}
          aria-live={fileNotice.kind === 'error' ? 'assertive' : 'polite'}
        >
          <span>{fileNotice.message}</span>
          <button
            type="button"
            className="file-notice__close"
            aria-label="通知を閉じる"
            disabled={isUiLocked}
            onClick={handleDismissNotice}
          >
            ×
          </button>
        </div>
      ) : null}

      {resultMessage !== null ? (
        <div className="game-result-banner" role="status" aria-live="assertive">
          {resultMessage}
        </div>
      ) : null}

      <main className="game-arena">
        {renderPieceStand(topPlayer)}
        <ShogiBoard
          board={session.state.board}
          isFlipped={isFlipped}
          activePosition={activePosition}
          onActivePositionChange={handleActivePositionChange}
          selectedPosition={selectedBoardPosition}
          legalTargetCoords={legalTargetCoords}
          captureTargetCoords={captureTargetCoords}
          lastMoveCoords={lastMoveCoords}
          disabled={isBoardLocked}
          onCellClick={handleCellClick}
        />
        {renderPieceStand(bottomPlayer)}
        <KifuPanel
          history={session.history}
          currentPly={session.currentPly}
          finalStatus={session.finalStatus}
          disabled={isUiLocked}
          canGoStart={canGoStart}
          canGoPrev={canGoPrev}
          canGoNext={canGoNext}
          canGoEnd={canGoEnd}
          onSelectPly={handleGoToPly}
          onGoStart={handleGoStart}
          onGoPrev={handleGoPrev}
          onGoNext={handleGoNext}
          onGoEnd={handleGoEnd}
        />
      </main>

      {pendingPromotion !== null ? (
        <PromotionDialog
          pieceType={pendingPromotion.pieceType}
          owner={pendingPromotion.owner}
          isFlipped={isFlipped}
          onPromote={() => handlePromotionChoice(true)}
          onKeep={() => handlePromotionChoice(false)}
          onCancel={handleCancelPromotion}
        />
      ) : null}

      {pendingConfirm !== null ? (
        <ConfirmDialog
          title={
            pendingConfirm === 'newGame'
              ? '新規対局を開始しますか？'
              : '投了しますか？'
          }
          description={
            pendingConfirm === 'newGame'
              ? '現在の対局の進行状況と棋譜はリセットされます。'
              : `現在の手番（${currentTurn.mark} ${currentTurn.name}）の負けとして対局を終了します。`
          }
          confirmLabel={
            pendingConfirm === 'newGame' ? '新規対局を開始' : '投了する'
          }
          variant={pendingConfirm === 'resign' ? 'danger' : 'default'}
          restoreFocusOnConfirm={pendingConfirm !== 'newGame'}
          onConfirm={handleConfirmAction}
          onCancel={handleCancelConfirm}
        />
      ) : null}
    </div>
  );
}
