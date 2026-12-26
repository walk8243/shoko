import {
  getHandPieceLabel,
  HAND_PIECE_ORDER,
  PLAYER_LABELS,
} from '@/shogi/constants';
import type { HandCounts, Player } from '@/shogi/types';
import { ShogiPiece } from './ShogiPiece';
import './PieceStand.css';

export interface PieceStandProps {
  readonly owner: Player;
  readonly hand: HandCounts;
  readonly isActiveTurn?: boolean;
}

export function PieceStand({
  owner,
  hand,
  isActiveTurn = false,
}: PieceStandProps) {
  const { mark, name } = PLAYER_LABELS[owner];
  const entries = HAND_PIECE_ORDER.map((type) => ({
    type,
    count: hand[type],
  })).filter((entry) => entry.count > 0);

  const classNames = [
    'piece-stand',
    `piece-stand--${owner}`,
    isActiveTurn ? 'piece-stand--active' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <aside
      className={classNames}
      aria-label={`${name}の駒台`}
      data-owner={owner}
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
            {entries.map(({ type, count }) => (
              <li
                key={type}
                className="piece-stand__item"
                data-hand-piece={type}
                aria-label={`${getHandPieceLabel(type)} ${count}枚`}
              >
                <ShogiPiece
                  piece={{ owner, type, promoted: false }}
                  size="hand"
                />
                {count > 1 ? (
                  <span className="piece-stand__count">{count}</span>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>
    </aside>
  );
}
