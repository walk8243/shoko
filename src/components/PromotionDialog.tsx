import type { BasePieceType, Player } from '@/shogi/types';
import { ShogiPiece } from './ShogiPiece';
import './PromotionDialog.css';

export interface PromotionDialogProps {
  readonly pieceType: BasePieceType;
  readonly owner: Player;
  readonly onPromote: () => void;
  readonly onKeep: () => void;
  readonly onCancel: () => void;
}

export function PromotionDialog({
  pieceType,
  owner,
  onPromote,
  onKeep,
  onCancel,
}: PromotionDialogProps) {
  return (
    <div className="promotion-dialog__backdrop">
      <div
        className="promotion-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="promotion-dialog-title"
      >
        <h2 id="promotion-dialog-title" className="promotion-dialog__title">
          成りますか？
        </h2>
        <div className="promotion-dialog__choices">
          <button
            type="button"
            className="promotion-dialog__choice"
            onClick={onPromote}
          >
            <ShogiPiece
              piece={{ owner, type: pieceType, promoted: true }}
              size="hand"
            />
            <span>成る</span>
          </button>
          <button
            type="button"
            className="promotion-dialog__choice"
            onClick={onKeep}
          >
            <ShogiPiece
              piece={{ owner, type: pieceType, promoted: false }}
              size="hand"
            />
            <span>成らない</span>
          </button>
        </div>
        <button
          type="button"
          className="promotion-dialog__cancel"
          onClick={onCancel}
        >
          キャンセル
        </button>
      </div>
    </div>
  );
}
