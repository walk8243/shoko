import {
  getPieceLabel,
  getPieceSizeRank,
  isPromotablePiece,
  PLAYER_LABELS,
} from '@/shogi/constants';
import type { Piece } from '@/shogi/types';
import './ShogiPiece.scss';

export interface ShogiPieceProps {
  readonly piece: Piece;
  readonly size?: 'board' | 'hand';
  readonly isFlipped?: boolean | undefined;
}

export function ShogiPiece({
  piece,
  size = 'board',
  isFlipped = false,
}: ShogiPieceProps) {
  const isPromoted = piece.promoted && isPromotablePiece(piece.type);
  const isInverted = isFlipped
    ? piece.owner === 'sente'
    : piece.owner === 'gote';
  const orientation = isInverted ? 'down' : 'up';
  const sizeRank = getPieceSizeRank(piece.type);
  const label = getPieceLabel(piece);
  const ownerName = PLAYER_LABELS[piece.owner].name;
  const classNames = [
    'shogi-piece',
    `shogi-piece--${piece.owner}`,
    `shogi-piece--${size}`,
    `shogi-piece--size-${sizeRank}`,
    isInverted ? 'shogi-piece--inverted' : '',
    isPromoted ? 'shogi-piece--promoted' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      className={classNames}
      role="img"
      aria-label={`${ownerName} ${label}`}
      data-owner={piece.owner}
      data-piece-type={piece.type}
      data-promoted={isPromoted ? 'true' : 'false'}
      data-size-rank={sizeRank}
      data-orientation={orientation}
    >
      <svg
        viewBox="0 0 100 110"
        className="shogi-piece__svg"
        aria-hidden="true"
      >
        <polygon
          points="50,5 84,19 92,103 8,103 16,19"
          className="shogi-piece__shape"
        />
        <polygon
          points="50,9 80,22 87,99 13,99 20,22"
          className="shogi-piece__inner-edge"
        />
        <text
          x="50"
          y="63"
          textAnchor="middle"
          dominantBaseline="central"
          className="shogi-piece__label"
        >
          {label}
        </text>
      </svg>
    </div>
  );
}
