import {
  BOARD_FILES,
  BOARD_RANKS,
  FLIPPED_BOARD_FILES,
  FLIPPED_BOARD_RANKS,
  getPieceLabel,
  PLAYER_LABELS,
  RANK_KANJI,
  STAR_POINTS,
} from '@/shogi/constants';
import { getPieceAt } from '@/shogi/initialPosition';
import type { Board, BoardPosition } from '@/shogi/types';
import { ShogiPiece } from './ShogiPiece';
import './ShogiBoard.css';

export interface ShogiBoardProps {
  readonly board: Board;
  readonly isFlipped?: boolean | undefined;
  readonly selectedPosition?: BoardPosition | null | undefined;
  readonly legalTargetCoords?: ReadonlySet<string> | undefined;
  readonly captureTargetCoords?: ReadonlySet<string> | undefined;
  readonly lastMoveCoords?: ReadonlySet<string> | undefined;
  readonly disabled?: boolean | undefined;
  readonly onCellClick?: ((position: BoardPosition) => void) | undefined;
}

export function ShogiBoard({
  board,
  isFlipped = false,
  selectedPosition = null,
  legalTargetCoords,
  captureTargetCoords,
  lastMoveCoords,
  disabled = false,
  onCellClick,
}: ShogiBoardProps) {
  const files = isFlipped ? FLIPPED_BOARD_FILES : BOARD_FILES;
  const ranks = isFlipped ? FLIPPED_BOARD_RANKS : BOARD_RANKS;
  const frameClassNames = [
    'shogi-board-frame',
    isFlipped ? 'shogi-board-frame--flipped' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <section
      className={frameClassNames}
      aria-label="将棋盤エリア"
      data-flipped={isFlipped ? 'true' : 'false'}
    >
      <div className="shogi-board__files" aria-hidden="true">
        {files.map((file) => (
          <span key={file} className="shogi-board__coord">
            {file}
          </span>
        ))}
      </div>

      <div className="shogi-board__body">
        <div className="shogi-board__grid">
          {ranks.map((rank) =>
            files.map((file) => {
              const piece = getPieceAt(board, { file, rank });
              const coord = `${file}${rank}`;
              const isSelected =
                selectedPosition !== null &&
                selectedPosition.file === file &&
                selectedPosition.rank === rank;
              const isLegalTarget = legalTargetCoords?.has(coord) ?? false;
              const isCaptureTarget = captureTargetCoords?.has(coord) ?? false;
              const isLastMove = lastMoveCoords?.has(coord) ?? false;

              const cellClassNames = [
                'shogi-board__cell',
                isLastMove ? 'shogi-board__cell--last-move' : '',
                isSelected ? 'shogi-board__cell--selected' : '',
                isLegalTarget ? 'shogi-board__cell--legal-target' : '',
                isCaptureTarget ? 'shogi-board__cell--capture-target' : '',
              ]
                .filter(Boolean)
                .join(' ');

              const label =
                piece !== null
                  ? `${file}${RANK_KANJI[rank]} ${PLAYER_LABELS[piece.owner].name} ${getPieceLabel(piece)}`
                  : `${file}${RANK_KANJI[rank]}`;

              return (
                <button
                  key={coord}
                  type="button"
                  className={cellClassNames}
                  data-file={file}
                  data-rank={rank}
                  data-coord={coord}
                  data-selected={isSelected ? 'true' : 'false'}
                  data-legal-target={isLegalTarget ? 'true' : 'false'}
                  data-capture-target={isCaptureTarget ? 'true' : 'false'}
                  data-last-move={isLastMove ? 'true' : 'false'}
                  aria-label={label}
                  aria-pressed={isSelected}
                  disabled={disabled}
                  onClick={() => onCellClick?.({ file, rank })}
                >
                  {piece !== null ? (
                    <ShogiPiece
                      piece={piece}
                      size="board"
                      isFlipped={isFlipped}
                    />
                  ) : null}
                </button>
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
          {ranks.map((rank) => (
            <span key={rank} className="shogi-board__coord">
              {RANK_KANJI[rank]}
            </span>
          ))}
        </div>
      </div>
    </section>
  );
}
