import {
  getHandPieceLabel,
  HAND_PIECE_ORDER,
  PLAYER_LABELS,
} from '@/shogi/constants';
import type { HandCounts, HandPieceType, Player } from '@/shogi/types';
import { ShogiPiece } from './ShogiPiece';
import './PieceStand.scss';

export interface PieceStandProps {
  readonly owner: Player;
  readonly hand: HandCounts;
  readonly isFlipped?: boolean | undefined;
  readonly isActiveTurn?: boolean | undefined;
  readonly selectedPieceType?: HandPieceType | null | undefined;
  readonly interactive?: boolean | undefined;
  readonly onPieceSelect?: ((pieceType: HandPieceType) => void) | undefined;
}

export function PieceStand({
  owner,
  hand,
  isFlipped = false,
  isActiveTurn = false,
  selectedPieceType = null,
  interactive = false,
  onPieceSelect,
}: PieceStandProps) {
  const { mark, name } = PLAYER_LABELS[owner];
  const position = (isFlipped ? owner === 'sente' : owner === 'gote')
    ? 'top'
    : 'bottom';
  const entries = HAND_PIECE_ORDER.map((type) => ({
    type,
    count: hand[type],
  })).filter((entry) => entry.count > 0);

  const classNames = [
    'piece-stand',
    `piece-stand--${owner}`,
    `piece-stand--${position}`,
    isActiveTurn ? 'piece-stand--active' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <aside
      className={classNames}
      aria-label={`${name}の駒台`}
      data-owner={owner}
      data-position={position}
    >
      <header className="piece-stand__header">
        <span className="piece-stand__title">
          {mark} {name}
        </span>
      </header>

      <div className="piece-stand__tray">
        {entries.length === 0 ? (
          <p className="piece-stand__empty">持ち駒なし</p>
        ) : (
          <ul className="piece-stand__list">
            {entries.map(({ type, count }) => {
              const isSelected = selectedPieceType === type;
              const buttonClassNames = [
                'piece-stand__button',
                isSelected ? 'piece-stand__button--selected' : '',
              ]
                .filter(Boolean)
                .join(' ');

              return (
                <li
                  key={type}
                  className="piece-stand__item"
                  data-hand-piece={type}
                >
                  <button
                    type="button"
                    className={buttonClassNames}
                    data-selected={isSelected ? 'true' : 'false'}
                    aria-label={`${getHandPieceLabel(type)} ${count}枚`}
                    aria-pressed={isSelected}
                    disabled={!interactive}
                    onClick={() => onPieceSelect?.(type)}
                  >
                    <ShogiPiece
                      piece={{ owner, type, promoted: false }}
                      size="hand"
                      isFlipped={isFlipped}
                    />
                    {count > 1 ? (
                      <span className="piece-stand__count" aria-hidden="true">
                        {count}
                      </span>
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </aside>
  );
}
