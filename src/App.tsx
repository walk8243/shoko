import { useState } from 'react';
import { PieceStand } from '@/components/PieceStand';
import { ShogiBoard } from '@/components/ShogiBoard';
import { PLAYER_LABELS } from '@/shogi/constants';
import { createInitialGameState } from '@/shogi/initialPosition';

export function App() {
  const [gameState] = useState(createInitialGameState);
  const currentTurn = PLAYER_LABELS[gameState.turn];

  return (
    <div className="app-shell">
      <header className="app-header">
        <h1 className="app-header__title">将皇</h1>
        <div className="app-header__turn" aria-live="polite">
          手番: {currentTurn.mark} {currentTurn.name}
        </div>
      </header>

      <main className="game-arena">
        <PieceStand
          owner="gote"
          hand={gameState.hands.gote}
          isActiveTurn={gameState.turn === 'gote'}
        />
        <ShogiBoard board={gameState.board} />
        <PieceStand
          owner="sente"
          hand={gameState.hands.sente}
          isActiveTurn={gameState.turn === 'sente'}
        />
      </main>
    </div>
  );
}
