import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from '@/App';
import { setPieceAt } from '@/shogi/board';
import { createEmptyHandCounts } from '@/shogi/initialPosition';
import type {
  Board,
  BoardFile,
  BoardRank,
  BoardRow,
  GameState,
  HandCounts,
  Piece,
  Player,
} from '@/shogi/types';

afterEach(() => {
  cleanup();
});

function createEmptyBoard(): Board {
  const emptyRow: BoardRow = [
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
  ];
  return [
    emptyRow,
    emptyRow,
    emptyRow,
    emptyRow,
    emptyRow,
    emptyRow,
    emptyRow,
    emptyRow,
    emptyRow,
  ];
}

interface PiecePlacement {
  readonly file: BoardFile;
  readonly rank: BoardRank;
  readonly owner: Player;
  readonly type: Piece['type'];
  readonly promoted?: boolean;
}

function makeState(
  placements: readonly PiecePlacement[],
  turn: Player = 'sente',
  senteHand: Partial<HandCounts> = {},
  goteHand: Partial<HandCounts> = {},
): GameState {
  let board = createEmptyBoard();
  for (const p of placements) {
    board = setPieceAt(
      board,
      { file: p.file, rank: p.rank },
      { owner: p.owner, type: p.type, promoted: p.promoted ?? false },
    );
  }
  return {
    board,
    hands: {
      sente: { ...createEmptyHandCounts(), ...senteHand },
      gote: { ...createEmptyHandCounts(), ...goteHand },
    },
    turn,
  };
}

function getCell(container: HTMLElement, coord: string): HTMLButtonElement {
  const el = container.querySelector(`[data-coord="${coord}"]`);
  if (!(el instanceof HTMLButtonElement)) {
    throw new Error(`Cell button not found for coord ${coord}`);
  }
  return el;
}

describe('App: 2人対戦UIと操作フロー', () => {
  it('手番側の盤上駒選択・移動ガイド・解除（再クリック/Esc）・相手駒/空マス無視が動作する', () => {
    const { container } = render(<App />);

    // 相手駒（3三）・空マス（5五）は単独クリックしても選択されない
    fireEvent.click(getCell(container, '33'));
    expect(getCell(container, '33').getAttribute('data-selected')).toBe(
      'false',
    );
    fireEvent.click(getCell(container, '55'));
    expect(getCell(container, '55').getAttribute('data-selected')).toBe(
      'false',
    );

    // 手番側（7七歩）クリックで選択＆7六がガイド表示される
    fireEvent.click(getCell(container, '77'));
    expect(getCell(container, '77').getAttribute('data-selected')).toBe('true');
    expect(getCell(container, '76').getAttribute('data-legal-target')).toBe(
      'true',
    );

    // 同じマス再クリックで解除
    fireEvent.click(getCell(container, '77'));
    expect(getCell(container, '77').getAttribute('data-selected')).toBe(
      'false',
    );
    expect(getCell(container, '76').getAttribute('data-legal-target')).toBe(
      'false',
    );

    // Esc で解除
    fireEvent.click(getCell(container, '77'));
    expect(getCell(container, '77').getAttribute('data-selected')).toBe('true');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(getCell(container, '77').getAttribute('data-selected')).toBe(
      'false',
    );
  });

  it('移動で盤面・手番・手数・最終手ハイライトが更新され、捕獲・任意成り・持ち駒打ちが機能する', () => {
    const { container } = render(<App />);
    expect(screen.getByTestId('ply-counter').textContent).toBe('0手目');

    // 1. 先手 7七→7六
    fireEvent.click(getCell(container, '77'));
    fireEvent.click(getCell(container, '76'));
    expect(screen.getByTestId('ply-counter').textContent).toBe('1手目');
    expect(screen.getByText(/手番: ☖ 後手/)).toBeTruthy();
    expect(getCell(container, '77').getAttribute('data-last-move')).toBe(
      'true',
    );
    expect(getCell(container, '76').getAttribute('data-last-move')).toBe(
      'true',
    );

    // 2. 後手 3三→3四
    fireEvent.click(getCell(container, '33'));
    fireEvent.click(getCell(container, '34'));
    expect(screen.getByTestId('ply-counter').textContent).toBe('2手目');

    // 3. 先手 8八角 → 2二角（捕獲＆任意成りダイアログ表示）
    fireEvent.click(getCell(container, '88'));
    expect(getCell(container, '22').getAttribute('data-capture-target')).toBe(
      'true',
    );
    fireEvent.click(getCell(container, '22'));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('成りますか？')).toBeTruthy();

    // 「キャンセル」で移動せず選択解除される
    fireEvent.click(within(dialog).getByRole('button', { name: 'キャンセル' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByTestId('ply-counter').textContent).toBe('2手目');

    // 再度 8八 → 2二 から「成らない」を選択して捕獲完了
    fireEvent.click(getCell(container, '88'));
    fireEvent.click(getCell(container, '22'));
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: /成らない/,
      }),
    );
    expect(screen.getByTestId('ply-counter').textContent).toBe('3手目');
    expect(
      getCell(container, '22')
        .querySelector('[data-piece-type]')
        ?.getAttribute('data-promoted'),
    ).toBe('false');

    // 先手駒台に角が出現
    const senteStand = screen.getByLabelText('先手の駒台');
    expect(
      within(senteStand).getByRole('button', { name: '角 1枚' }),
    ).toBeTruthy();

    // 4. 後手 1三→1四
    fireEvent.click(getCell(container, '13'));
    fireEvent.click(getCell(container, '14'));

    // 5. 先手の持ち駒「角」を 5五 に打ち込む
    const handBishopBtn = within(senteStand).getByRole('button', {
      name: '角 1枚',
    });
    fireEvent.click(handBishopBtn);
    expect(handBishopBtn.getAttribute('data-selected')).toBe('true');
    expect(getCell(container, '55').getAttribute('data-legal-target')).toBe(
      'true',
    );
    fireEvent.click(getCell(container, '55'));
    expect(
      getCell(container, '55')
        .querySelector('[data-piece-type="bishop"]')
        ?.getAttribute('data-owner'),
    ).toBe('sente');
    expect(within(senteStand).getByText('持ち駒なし')).toBeTruthy();
  });

  it('任意成りの「成る」選択・Escキャンセルおよび強制成り（確認なし）が正しく動作する', () => {
    const state = makeState([
      { file: 5, rank: 4, owner: 'sente', type: 'silver' },
      { file: 2, rank: 2, owner: 'sente', type: 'pawn' },
      { file: 5, rank: 9, owner: 'sente', type: 'king' },
      { file: 9, rank: 1, owner: 'gote', type: 'king' },
    ]);
    const { container } = render(<App initialState={state} />);

    // 任意成り: Esc でダイアログが閉じて盤面は変化しない
    fireEvent.click(getCell(container, '54'));
    fireEvent.click(getCell(container, '53'));
    expect(screen.getByRole('dialog')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(
      getCell(container, '54').querySelector('[data-piece-type="silver"]'),
    ).toBeTruthy();

    // 任意成り: 「成る」選択で成銀「全」になる
    fireEvent.click(getCell(container, '54'));
    fireEvent.click(getCell(container, '53'));
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: /成る/ }),
    );
    const promotedSilver = getCell(container, '53').querySelector(
      '[data-piece-type="silver"]',
    );
    expect(promotedSilver?.getAttribute('data-promoted')).toBe('true');

    // 後手番を進める（9一玉 → 8一玉）
    fireEvent.click(getCell(container, '91'));
    fireEvent.click(getCell(container, '81'));

    // 強制成り: 先手2二歩 → 2一（ダイアログなしで自動的に「と」）
    fireEvent.click(getCell(container, '22'));
    fireEvent.click(getCell(container, '21'));
    expect(screen.queryByRole('dialog')).toBeNull();
    const promotedPawn = getCell(container, '21').querySelector(
      '[data-piece-type="pawn"]',
    );
    expect(promotedPawn?.getAttribute('data-promoted')).toBe('true');
  });

  it('王手バッジ表示・詰み終局バナー・盤面操作ロック・一手戻る・新規対局・ショートカットが動作する', () => {
    const preMateState = makeState(
      [
        { file: 5, rank: 1, owner: 'gote', type: 'king' },
        { file: 5, rank: 3, owner: 'sente', type: 'gold' },
        { file: 5, rank: 9, owner: 'sente', type: 'king' },
      ],
      'sente',
      { gold: 1 },
    );
    const { container } = render(<App initialState={preMateState} />);

    // 最初は王手なし、一手戻るは無効
    expect(screen.queryByText('王手')).toBeNull();
    expect(
      (screen.getByRole('button', { name: '一手戻る' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);

    // 5二金打ちで詰み
    const senteStand = screen.getByLabelText('先手の駒台');
    fireEvent.click(within(senteStand).getByRole('button', { name: '金 1枚' }));
    fireEvent.click(getCell(container, '52'));

    expect(screen.getByText('詰み — ☗ 先手の勝ち')).toBeTruthy();
    // 終局後は盤面ボタン・投了ボタンがロックされる
    expect(getCell(container, '52').disabled).toBe(true);
    expect(
      (screen.getByRole('button', { name: '投了' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);

    // Ctrl+Z で一手戻り、終局解除・持ち駒復元
    fireEvent.keyDown(window, { key: 'z', ctrlKey: true });
    expect(screen.queryByText(/詰み/)).toBeNull();
    expect(getCell(container, '52').disabled).toBe(false);
    expect(
      within(senteStand).getByRole('button', { name: '金 1枚' }),
    ).toBeTruthy();

    // 入力要素フォーカス中は Ctrl+Z / Ctrl+N を無視する
    const input = document.createElement('input');
    document.body.appendChild(input);
    input.focus();
    fireEvent.click(screen.getByRole('button', { name: '投了' }));
    expect(screen.getByText('投了 — ☖ 後手の勝ち')).toBeTruthy();
    fireEvent.keyDown(input, { key: 'z', ctrlKey: true });
    expect(screen.getByText('投了 — ☖ 後手の勝ち')).toBeTruthy();
    fireEvent.keyDown(input, { key: 'n', ctrlKey: true });
    expect(screen.getByText('投了 — ☖ 後手の勝ち')).toBeTruthy();
    document.body.removeChild(input);

    // 投了からボタン「一手戻る」で対局復帰
    fireEvent.click(screen.getByRole('button', { name: '一手戻る' }));
    expect(screen.queryByText('投了 — ☖ 後手の勝ち')).toBeNull();

    // Ctrl+N で平手初期局面へ新規対局リセット
    fireEvent.keyDown(window, { key: 'n', ctrlKey: true });
    expect(screen.getByTestId('ply-counter').textContent).toBe('0手目');
    expect(container.querySelectorAll('[data-piece-type]')).toHaveLength(40);
  });

  it('王手中の局面では王手バッジが表示され、回避すると消える', () => {
    const checkedState = makeState(
      [
        { file: 5, rank: 9, owner: 'sente', type: 'king' },
        { file: 5, rank: 5, owner: 'gote', type: 'rook' },
        { file: 1, rank: 1, owner: 'gote', type: 'king' },
      ],
      'sente',
    );
    const { container } = render(<App initialState={checkedState} />);

    expect(screen.getByText('王手')).toBeTruthy();
    // 5九玉 → 4九玉で王手回避
    fireEvent.click(getCell(container, '59'));
    fireEvent.click(getCell(container, '49'));
    expect(screen.queryByText('王手')).toBeNull();
  });

  it('通常千日手と連続王手の千日手バナーが正しく表示される', () => {
    // 通常千日手
    const { container, unmount } = render(<App />);
    const normalCycle: readonly [string, string][] = [
      ['28', '38'],
      ['82', '72'],
      ['38', '28'],
      ['72', '82'],
    ];
    for (let i = 0; i < 3; i += 1) {
      for (const [from, to] of normalCycle) {
        fireEvent.click(getCell(container, from));
        fireEvent.click(getCell(container, to));
      }
    }
    expect(screen.getByText('千日手 — 引き分け')).toBeTruthy();
    unmount();

    // 連続王手の千日手（先手が飛車往復で王手し続ける）
    const perpetualState = makeState([
      { file: 4, rank: 1, owner: 'gote', type: 'king' },
      { file: 5, rank: 3, owner: 'sente', type: 'rook' },
      { file: 9, rank: 9, owner: 'sente', type: 'king' },
    ]);
    const { container: pContainer } = render(
      <App initialState={perpetualState} />,
    );
    const checkCycle: readonly [string, string][] = [
      ['53', '43'],
      ['41', '51'],
      ['43', '53'],
      ['51', '41'],
    ];
    for (let i = 0; i < 3; i += 1) {
      for (const [from, to] of checkCycle) {
        fireEvent.click(getCell(pContainer, from));
        fireEvent.click(getCell(pContainer, to));
        const maybeDialog = screen.queryByRole('dialog');
        if (maybeDialog !== null) {
          fireEvent.click(
            within(maybeDialog).getByRole('button', { name: /成らない/ }),
          );
        }
      }
    }
    expect(
      screen.getByText('連続王手の千日手（反則） — ☖ 後手の勝ち'),
    ).toBeTruthy();
  });

  it('成りダイアログ表示中は盤面・駒台・ヘッダー操作と Ctrl+Z/Ctrl+N をロックし、フォーカスを循環する', () => {
    const state = makeState(
      [
        { file: 5, rank: 4, owner: 'sente', type: 'silver' },
        { file: 5, rank: 9, owner: 'sente', type: 'king' },
        { file: 9, rank: 1, owner: 'gote', type: 'king' },
      ],
      'sente',
      { pawn: 1 },
      { gold: 1 },
    );
    const { container } = render(<App initialState={state} />);

    // 非手番側（後手）の駒台ボタンは常に無効
    const goteStand = screen.getByLabelText('後手の駒台');
    const goteGoldBtn = within(goteStand).getByRole('button', {
      name: '金 1枚',
    }) as HTMLButtonElement;
    expect(goteGoldBtn.disabled).toBe(true);

    // 1手進めてから成りダイアログを開く準備ではなく、そのまま 5四→5三 で任意成りダイアログ表示
    fireEvent.click(getCell(container, '54'));
    fireEvent.click(getCell(container, '53'));
    const dialog = screen.getByRole('dialog');

    // ダイアログ表示中は盤面・手番駒台・ヘッダー操作ボタンがすべてロックされる
    expect(getCell(container, '59').disabled).toBe(true);
    const senteStand = screen.getByLabelText('先手の駒台');
    expect(
      (
        within(senteStand).getByRole('button', {
          name: '歩 1枚',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    expect(
      (screen.getByRole('button', { name: '投了' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(
      (screen.getByRole('button', { name: '新規対局' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);

    // 初期フォーカスは「成る」、Shift+Tab / Tab でダイアログ内を循環する
    const promoteBtn = within(dialog).getByRole('button', { name: /成る/ });
    const cancelBtn = within(dialog).getByRole('button', {
      name: 'キャンセル',
    });
    expect(document.activeElement).toBe(promoteBtn);

    fireEvent.keyDown(window, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(cancelBtn);

    fireEvent.keyDown(window, { key: 'Tab' });
    expect(document.activeElement).toBe(promoteBtn);

    // ダイアログ表示中の Ctrl+Z / Ctrl+N は無視され、ダイアログは開いたまま
    fireEvent.keyDown(window, { key: 'z', ctrlKey: true });
    fireEvent.keyDown(window, { key: 'n', ctrlKey: true });
    expect(screen.getByRole('dialog')).toBeTruthy();

    // Esc で閉じると盤面・ヘッダー操作のロックが解除される
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(getCell(container, '59').disabled).toBe(false);
    expect(
      (screen.getByRole('button', { name: '投了' }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
  });

  it('Cmd+Z/Cmd+N、修飾キー併用除外、TEXTAREA/SELECT/contentEditable フォーカス除外、駒切替選択が動作する', () => {
    const state = makeState(
      [
        { file: 7, rank: 7, owner: 'sente', type: 'pawn' },
        { file: 2, rank: 7, owner: 'sente', type: 'pawn' },
        { file: 5, rank: 9, owner: 'sente', type: 'king' },
        { file: 5, rank: 1, owner: 'gote', type: 'king' },
      ],
      'sente',
      { gold: 1 },
    );
    const { container } = render(<App initialState={state} />);

    // 持ち駒選択 → 盤上味方駒クリックで選択切替 → 別の盤上味方駒へ切替
    const senteStand = screen.getByLabelText('先手の駒台');
    const goldBtn = within(senteStand).getByRole('button', { name: '金 1枚' });
    fireEvent.click(goldBtn);
    expect(goldBtn.getAttribute('data-selected')).toBe('true');

    fireEvent.click(getCell(container, '77'));
    expect(goldBtn.getAttribute('data-selected')).toBe('false');
    expect(getCell(container, '77').getAttribute('data-selected')).toBe('true');

    fireEvent.click(getCell(container, '27'));
    expect(getCell(container, '77').getAttribute('data-selected')).toBe(
      'false',
    );
    expect(getCell(container, '27').getAttribute('data-selected')).toBe('true');

    // 2七→2六 へ進める
    fireEvent.click(getCell(container, '26'));
    expect(screen.getByTestId('ply-counter').textContent).toBe('1手目');

    // Ctrl+Shift+Z / Ctrl+Alt+N はショートカット発火しない
    fireEvent.keyDown(window, { key: 'z', ctrlKey: true, shiftKey: true });
    fireEvent.keyDown(window, { key: 'n', ctrlKey: true, altKey: true });
    expect(screen.getByTestId('ply-counter').textContent).toBe('1手目');

    // TEXTAREA / SELECT / contentEditable フォーカス時はショートカット無視
    const textarea = document.createElement('textarea');
    const select = document.createElement('select');
    const editable = document.createElement('div');
    editable.setAttribute('contenteditable', 'true');
    document.body.append(textarea, select, editable);

    for (const el of [textarea, select, editable]) {
      fireEvent.keyDown(el, { key: 'z', metaKey: true });
      fireEvent.keyDown(el, { key: 'n', metaKey: true });
      expect(screen.getByTestId('ply-counter').textContent).toBe('1手目');
    }
    textarea.remove();
    select.remove();
    editable.remove();

    // Cmd+Z で一手戻り、Cmd+N で平手初期局面（40駒）へリセット
    fireEvent.keyDown(window, { key: 'z', metaKey: true });
    expect(screen.getByTestId('ply-counter').textContent).toBe('0手目');

    fireEvent.keyDown(window, { key: 'n', metaKey: true });
    expect(container.querySelectorAll('[data-piece-type]')).toHaveLength(40);
  });
});
