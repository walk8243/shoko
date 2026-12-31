import { useEffect, useId, useRef } from 'react';
import './ConfirmDialog.scss';

export interface ConfirmDialogProps {
  readonly title: string;
  readonly description: string;
  readonly confirmLabel: string;
  readonly variant?: 'default' | 'danger' | undefined;
  readonly restoreFocusOnConfirm?: boolean | undefined;
  readonly onConfirm: () => void;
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

export function ConfirmDialog({
  title,
  description,
  confirmLabel,
  variant = 'default',
  restoreFocusOnConfirm = true,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const titleId = useId();
  const descriptionId = useId();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const cancelButtonRef = useRef<HTMLButtonElement | null>(null);
  const confirmedRef = useRef(false);
  // DOM の disabled 反映で activeElement が外れる前の初回レンダー時点で元のフォーカス要素を捕捉する
  const previousFocusRef = useRef<HTMLElement | null>(
    typeof document !== 'undefined' &&
      document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null,
  );

  useEffect(() => {
    const previousFocus = previousFocusRef.current;
    cancelButtonRef.current?.focus();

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
      if (confirmedRef.current && !restoreFocusOnConfirm) {
        return;
      }
      if (
        previousFocus !== null &&
        previousFocus !== document.body &&
        previousFocus.isConnected &&
        !isDisabledElement(previousFocus)
      ) {
        previousFocus.focus();
      }
    };
  }, [restoreFocusOnConfirm]);

  return (
    <div className="confirm-dialog__backdrop">
      <div
        ref={dialogRef}
        className="confirm-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
      >
        <h2 id={titleId} className="confirm-dialog__title">
          {title}
        </h2>
        <p id={descriptionId} className="confirm-dialog__description">
          {description}
        </p>
        <div className="confirm-dialog__actions">
          <button
            ref={cancelButtonRef}
            type="button"
            className="app-button confirm-dialog__button"
            onClick={onCancel}
          >
            キャンセル
          </button>
          <button
            type="button"
            className={`app-button confirm-dialog__button${
              variant === 'danger' ? ' app-button--danger' : ''
            }`}
            onClick={() => {
              confirmedRef.current = true;
              onConfirm();
            }}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
