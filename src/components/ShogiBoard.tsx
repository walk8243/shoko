import { useEffect, useRef, useState } from 'react';
import {
  DEFAULT_ACTIVE_BOARD_POSITION,
  getAdjacentBoardPosition,
  isArrowDirection,
  positionsEqual,
} from '@/shogi/board';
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
import './ShogiBoard.scss';

export interface ShogiBoardProps {
  readonly board: Board;
  readonly isFlipped?: boolean | undefined;
  readonly activePosition?: BoardPosition | undefined;
  readonly onActivePositionChange?:
    | ((position: BoardPosition) => void)
    | undefined;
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
  activePosition,
  onActivePositionChange,
  selectedPosition = null,
  legalTargetCoords,
  captureTargetCoords,
  lastMoveCoords,
  disabled = false,
  onCellClick,
}: ShogiBoardProps) {
  const [internalActivePosition, setInternalActivePosition] =
    useState<BoardPosition>(DEFAULT_ACTIVE_BOARD_POSITION);
  const resolvedActivePosition = activePosition ?? internalActivePosition;
  const gridRef = useRef<HTMLDivElement | null>(null);

  // 盤面内にフォーカスがある状態で外部から activePosition が変更・リセットされた場合（0手目の Ctrl+N 等）、DOM フォーカスも追従させる
  useEffect(() => {
    if (disabled) {
      return;
    }
    const gridEl = gridRef.current;
    if (gridEl === null || !gridEl.contains(document.activeElement)) {
      return;
    }
    const activeCoord = `${resolvedActivePosition.file}${resolvedActivePosition.rank}`;
    const activeCell = gridEl.querySelector<HTMLButtonElement>(
      `[data-coord="${activeCoord}"]`,
    );
    if (activeCell !== null && document.activeElement !== activeCell) {
      activeCell.focus();
    }
  }, [disabled, resolvedActivePosition]);

  const updateActivePosition = (next: BoardPosition) => {
    if (activePosition === undefined) {
      setInternalActivePosition((prev) =>
        positionsEqual(prev, next) ? prev : next,
      );
    }
    onActivePositionChange?.(next);
  };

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
        <div ref={gridRef} className="shogi-board__grid">
          {ranks.flatMap((rank) =>
            files.map((file) => {
              const cellPos: BoardPosition = { file, rank };
              const piece = getPieceAt(board, cellPos);
              const coord = `${file}${rank}`;
              const isActiveCell = positionsEqual(
                resolvedActivePosition,
                cellPos,
              );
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
                  data-active-cell={isActiveCell ? 'true' : 'false'}
                  data-selected={isSelected ? 'true' : 'false'}
                  data-legal-target={isLegalTarget ? 'true' : 'false'}
                  data-capture-target={isCaptureTarget ? 'true' : 'false'}
                  data-last-move={isLastMove ? 'true' : 'false'}
                  aria-label={label}
                  aria-pressed={isSelected}
                  tabIndex={!disabled && isActiveCell ? 0 : -1}
                  disabled={disabled}
                  onFocus={() => {
                    if (!disabled && !isActiveCell) {
                      updateActivePosition(cellPos);
                    }
                  }}
                  onKeyDown={(event) => {
                    if (
                      disabled ||
                      event.ctrlKey ||
                      event.metaKey ||
                      event.altKey ||
                      !isArrowDirection(event.key)
                    ) {
                      return;
                    }
                    event.preventDefault();
                    const next = getAdjacentBoardPosition(
                      cellPos,
                      event.key,
                      isFlipped,
                    );
                    if (!positionsEqual(next, cellPos)) {
                      updateActivePosition(next);
                      gridRef.current
                        ?.querySelector<HTMLButtonElement>(
                          `[data-coord="${next.file}${next.rank}"]`,
                        )
                        ?.focus();
                    }
                  }}
                  onClick={() => {
                    updateActivePosition(cellPos);
                    onCellClick?.(cellPos);
                  }}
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
