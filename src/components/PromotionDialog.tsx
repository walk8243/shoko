import { useEffect, useRef } from 'react';
import type { BasePieceType, Player } from '@/shogi/types';
import { ShogiPiece } from './ShogiPiece';
import './PromotionDialog.css';

export interface PromotionDialogProps {
  readonly pieceType: BasePieceType;
  readonly owner: Player;
  readonly isFlipped?: boolean | undefined;
  readonly onPromote: () => void;
  readonly onKeep: () => void;
  readonly onCancel: () => void;
}

export function PromotionDialog({
  pieceType,
  owner,
  isFlipped = false,
  onPromote,
  onKeep,
  onCancel,
}: PromotionDialogProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const promoteButtonRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const previousFocus =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    promoteButtonRef.current?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') {
        return;
      }
      const dialogEl = dialogRef.current;
      if (dialogEl === null) {
        return;
      }
      const focusables = Array.from(
        dialogEl.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      );
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (first === undefined || last === undefined) {
        return;
      }

      if (event.shiftKey) {
        if (
          document.activeElement === first ||
          !dialogEl.contains(document.activeElement)
        ) {
          event.preventDefault();
          last.focus();
        }
      } else if (
        document.activeElement === last ||
        !dialogEl.contains(document.activeElement)
      ) {
        event.preventDefault();
        first.focus();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      if (previousFocus?.isConnected) {
        previousFocus.focus();
      }
    };
  }, []);

  return (
    <div className="promotion-dialog__backdrop">
      <div
        ref={dialogRef}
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
            ref={promoteButtonRef}
            type="button"
            className="promotion-dialog__choice"
            onClick={onPromote}
          >
            <ShogiPiece
              piece={{ owner, type: pieceType, promoted: true }}
              size="hand"
              isFlipped={isFlipped}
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
              isFlipped={isFlipped}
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
