import {
  BOARD_FILES,
  BOARD_RANKS,
  RANK_KANJI,
  STAR_POINTS,
} from '@/shogi/constants';
import { getPieceAt } from '@/shogi/initialPosition';
import type { Board } from '@/shogi/types';
import { ShogiPiece } from './ShogiPiece';
import './ShogiBoard.css';

export interface ShogiBoardProps {
  readonly board: Board;
}

export function ShogiBoard({ board }: ShogiBoardProps) {
  return (
    <section className="shogi-board-frame" aria-label="将棋盤エリア">
      <div className="shogi-board__files" aria-hidden="true">
        {BOARD_FILES.map((file) => (
          <span key={file} className="shogi-board__coord">
            {file}
          </span>
        ))}
      </div>

      <div className="shogi-board__body">
        <div className="shogi-board__grid" role="grid" aria-label="将棋盤">
          {BOARD_RANKS.map((rank) =>
            BOARD_FILES.map((file) => {
              const piece = getPieceAt(board, { file, rank });
              const coord = `${file}${rank}`;
              return (
                <div
                  key={coord}
                  className="shogi-board__cell"
                  role="gridcell"
                  data-file={file}
                  data-rank={rank}
                  data-coord={coord}
                >
                  {piece !== null ? (
                    <ShogiPiece piece={piece} size="board" />
                  ) : null}
                </div>
              );
            }),
          )}

          {STAR_POINTS.map((star) => (
            <span
              key={star.id}
              className="shogi-board__star"
              aria-hidden="true"
              style={{
                left: `calc(${star.colLine} * 100% / 9)`,
                top: `calc(${star.rowLine} * 100% / 9)`,
              }}
            />
          ))}
        </div>

        <div className="shogi-board__ranks" aria-hidden="true">
          {BOARD_RANKS.map((rank) => (
            <span key={rank} className="shogi-board__coord">
              {RANK_KANJI[rank]}
            </span>
          ))}
        </div>
      </div>
    </section>
  );
}
