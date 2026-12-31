import { useEffect, useRef } from 'react';
import type { BasePieceType, Player } from '@/shogi/types';
import { ShogiPiece } from './ShogiPiece';
import './PromotionDialog.scss';

export interface PromotionDialogProps {
  readonly pieceType: BasePieceType;
  readonly owner: Player;
  readonly isFlipped?: boolean | undefined;
  readonly onPromote: () => void;
  readonly onKeep: () => void;
  readonly onCancel: () => void;
}

function isDisabledElement(element: HTMLElement): boolean {
  if (element.hasAttribute('disabled')) {
    return true;
  }
  return (
    'disabled' in element &&
    typeof element.disabled === 'boolean' &&
    element.disabled
  );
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
  // DOM の disabled 反映で activeElement が外れる前の初回レンダー時点で元のフォーカス要素を捕捉する
  const previousFocusRef = useRef<HTMLElement | null>(
    typeof document !== 'undefined' &&
      document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null,
  );

  useEffect(() => {
    const previousFocus = previousFocusRef.current;
    promoteButtonRef.current?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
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

      if (event.key === 'Tab') {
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
        return;
      }

      if (event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }

      if (
        event.key === 'ArrowRight' ||
        event.key === 'ArrowDown' ||
        event.key === 'ArrowLeft' ||
        event.key === 'ArrowUp'
      ) {
        event.preventDefault();
        const currentIndex =
          document.activeElement instanceof HTMLElement
            ? focusables.indexOf(document.activeElement)
            : -1;
        const delta =
          event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : -1;
        const nextIndex =
          currentIndex === -1
            ? delta > 0
              ? 0
              : focusables.length - 1
            : (currentIndex + delta + focusables.length) % focusables.length;
        focusables[nextIndex]?.focus();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      if (
        previousFocus !== null &&
        previousFocus !== document.body &&
        previousFocus.isConnected &&
        !isDisabledElement(previousFocus)
      ) {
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
