import { useEffect, useRef } from 'react';
import { formatMoveJapanese, formatTerminalStatusJapanese } from '@/shogi/kif';
import type { GameStatus, HistoryEntry } from '@/shogi/types';
import './KifuPanel.scss';

export interface KifuPanelProps {
  readonly history: readonly HistoryEntry[];
  readonly currentPly: number;
  readonly finalStatus: GameStatus;
  readonly disabled: boolean;
  readonly canGoStart: boolean;
  readonly canGoPrev: boolean;
  readonly canGoNext: boolean;
  readonly canGoEnd: boolean;
  readonly onSelectPly: (ply: number) => void;
  readonly onGoStart: () => void;
  readonly onGoPrev: () => void;
  readonly onGoNext: () => void;
  readonly onGoEnd: () => void;
}

export function KifuPanel({
  history,
  currentPly,
  finalStatus,
  disabled,
  canGoStart,
  canGoPrev,
  canGoNext,
  canGoEnd,
  onSelectPly,
  onGoStart,
  onGoPrev,
  onGoNext,
  onGoEnd,
}: KifuPanelProps) {
  const activeButtonRef = useRef<HTMLButtonElement | null>(null);
  const terminalText = formatTerminalStatusJapanese(finalStatus);

  // currentPly の変化時にアクティブ行が表示域に入るよう自動スクロールする
  useEffect(() => {
    void currentPly;
    activeButtonRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [currentPly]);

  return (
    <aside className="kifu-panel" aria-label="棋譜">
      <div className="kifu-panel__header">
        <span className="kifu-panel__title">棋譜</span>
        <span className="kifu-panel__summary">
          {currentPly} / {history.length}手
        </span>
      </div>

      <ol className="kifu-panel__list">
        <li className="kifu-panel__item">
          <button
            ref={currentPly === 0 ? activeButtonRef : null}
            type="button"
            className={`kifu-panel__row${
              currentPly === 0 ? ' kifu-panel__row--active' : ''
            }`}
            data-ply="0"
            data-active={currentPly === 0 ? 'true' : 'false'}
            aria-current={currentPly === 0 ? 'step' : undefined}
            disabled={disabled}
            onClick={() => onSelectPly(0)}
          >
            <span className="kifu-panel__ply">0</span>
            <span className="kifu-panel__move">開始局面</span>
          </button>
        </li>

        {history.map((entry, index) => {
          const previousTo =
            index > 0 ? history[index - 1]?.record.move.to : null;
          const isActive = currentPly === entry.record.ply;
          const moveLabel = formatMoveJapanese(entry.record, previousTo);
          return (
            <li key={entry.record.ply} className="kifu-panel__item">
              <button
                ref={isActive ? activeButtonRef : null}
                type="button"
                className={`kifu-panel__row${
                  isActive ? ' kifu-panel__row--active' : ''
                }`}
                data-ply={String(entry.record.ply)}
                data-active={isActive ? 'true' : 'false'}
                aria-current={isActive ? 'step' : undefined}
                disabled={disabled}
                onClick={() => onSelectPly(entry.record.ply)}
              >
                <span className="kifu-panel__ply">{entry.record.ply}</span>
                <span className="kifu-panel__move">{moveLabel}</span>
              </button>
            </li>
          );
        })}

        {terminalText !== null ? (
          <li className="kifu-panel__item kifu-panel__terminal">
            <span className="kifu-panel__ply">{history.length + 1}</span>
            <span className="kifu-panel__move">{terminalText}</span>
          </li>
        ) : null}
      </ol>

      <fieldset className="kifu-panel__controls" aria-label="棋譜再生操作">
        <button
          type="button"
          className="kifu-panel__control-button"
          aria-label="初手"
          title="初手"
          disabled={disabled || !canGoStart}
          onClick={onGoStart}
        >
          |◀
        </button>
        <button
          type="button"
          className="kifu-panel__control-button"
          aria-label="前手"
          title="前手"
          disabled={disabled || !canGoPrev}
          onClick={onGoPrev}
        >
          ◀
        </button>
        <button
          type="button"
          className="kifu-panel__control-button"
          aria-label="次手"
          title="次手"
          disabled={disabled || !canGoNext}
          onClick={onGoNext}
        >
          ▶
        </button>
        <button
          type="button"
          className="kifu-panel__control-button"
          aria-label="最終手"
          title="最終手"
          disabled={disabled || !canGoEnd}
          onClick={onGoEnd}
        >
          ▶|
        </button>
      </fieldset>
    </aside>
  );
}
