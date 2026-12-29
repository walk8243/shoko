import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/App';
import type { FileIOAdapter, SaveTextFileRequest } from '@/services/fileIO';
import { createGameSession, playMove, resignGame } from '@/shogi/game';
import { serializeKif } from '@/shogi/kif';
import { serializeSfen } from '@/shogi/sfen';
import { makeState } from '@/shogi/testHelpers';

afterEach(() => {
  cleanup();
});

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

    // 投了（確認ダイアログで確定）し、入力要素フォーカス中は Ctrl+Z / Ctrl+N を無視する
    fireEvent.click(screen.getByRole('button', { name: '投了' }));
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: '投了する',
      }),
    );
    expect(screen.getByText('投了 — ☖ 後手の勝ち')).toBeTruthy();

    const input = document.createElement('input');
    document.body.appendChild(input);
    input.focus();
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

describe('App: 棋譜一覧・再生操作・ファイル保存読込', () => {
  function createMockFileIO(): {
    adapter: FileIOAdapter;
    saveMock: ReturnType<typeof vi.fn<FileIOAdapter['saveTextFile']>>;
    openMock: ReturnType<typeof vi.fn<FileIOAdapter['openTextFile']>>;
  } {
    const saveMock = vi.fn<FileIOAdapter['saveTextFile']>();
    const openMock = vi.fn<FileIOAdapter['openTextFile']>();
    return {
      adapter: {
        saveTextFile: saveMock,
        openTextFile: openMock,
      },
      saveMock,
      openMock,
    };
  }

  it('棋譜一覧クリック・再生ボタンで任意手数を再生でき、最終手ハイライトが追従する', () => {
    const { container } = render(<App />);
    const kifuPanel = screen.getByLabelText('棋譜');

    // 1. 先手 7六歩
    fireEvent.click(getCell(container, '77'));
    fireEvent.click(getCell(container, '76'));
    // 2. 後手 3四歩
    fireEvent.click(getCell(container, '33'));
    fireEvent.click(getCell(container, '34'));
    // 3. 先手 2六歩
    fireEvent.click(getCell(container, '27'));
    fireEvent.click(getCell(container, '26'));

    expect(screen.getByTestId('ply-counter').textContent).toBe('3手目');
    expect(within(kifuPanel).getByText('☗７六歩')).toBeTruthy();
    expect(within(kifuPanel).getByText('☖３四歩')).toBeTruthy();
    expect(within(kifuPanel).getByText('☗２六歩')).toBeTruthy();

    // 初手ボタン（0手目へ）
    fireEvent.click(within(kifuPanel).getByRole('button', { name: '初手' }));
    expect(screen.getByTestId('ply-counter').textContent).toBe('0手目');
    expect(screen.getByText('再生中（全3手）')).toBeTruthy();
    expect(getCell(container, '26').getAttribute('data-last-move')).toBe(
      'false',
    );
    expect(
      (
        within(kifuPanel).getByRole('button', {
          name: '初手',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    expect(
      (
        within(kifuPanel).getByRole('button', {
          name: '前手',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);

    // 棋譜リストから 2手目 をクリックしてジャンプ
    const ply2Btn = within(kifuPanel).getByRole('button', { name: /３四歩/ });
    fireEvent.click(ply2Btn);
    expect(screen.getByTestId('ply-counter').textContent).toBe('2手目');
    expect(ply2Btn.getAttribute('aria-current')).toBe('step');
    expect(ply2Btn.getAttribute('data-active')).toBe('true');
    expect(getCell(container, '33').getAttribute('data-last-move')).toBe(
      'true',
    );
    expect(getCell(container, '34').getAttribute('data-last-move')).toBe(
      'true',
    );
    expect(
      getCell(container, '26').querySelector('[data-piece-type]'),
    ).toBeNull();

    // 次手ボタンで 3手目（最終手）へ戻る
    fireEvent.click(within(kifuPanel).getByRole('button', { name: '次手' }));
    expect(screen.getByTestId('ply-counter').textContent).toBe('3手目');
    expect(screen.queryByText(/再生中/)).toBeNull();
    expect(
      (
        within(kifuPanel).getByRole('button', {
          name: '最終手',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);

    // 前手 → 最終手
    fireEvent.click(within(kifuPanel).getByRole('button', { name: '前手' }));
    expect(screen.getByTestId('ply-counter').textContent).toBe('2手目');
    fireEvent.click(within(kifuPanel).getByRole('button', { name: '最終手' }));
    expect(screen.getByTestId('ply-counter').textContent).toBe('3手目');
  });

  it('過去局面から合法手を指すと以降の履歴を切り捨てて続行でき、Ctrl+Z とも整合する', () => {
    const { container } = render(<App />);
    const kifuPanel = screen.getByLabelText('棋譜');

    // 1. 7六歩 2. 3四歩 3. 2六歩
    fireEvent.click(getCell(container, '77'));
    fireEvent.click(getCell(container, '76'));
    fireEvent.click(getCell(container, '33'));
    fireEvent.click(getCell(container, '34'));
    fireEvent.click(getCell(container, '27'));
    fireEvent.click(getCell(container, '26'));

    // 1手目へ戻って別手順 8四歩 を指す
    fireEvent.click(within(kifuPanel).getByRole('button', { name: /７六歩/ }));
    expect(screen.getByTestId('ply-counter').textContent).toBe('1手目');
    fireEvent.click(getCell(container, '83'));
    fireEvent.click(getCell(container, '84'));

    expect(screen.getByTestId('ply-counter').textContent).toBe('2手目');
    expect(within(kifuPanel).getByText('☖８四歩')).toBeTruthy();
    expect(within(kifuPanel).queryByText('☖３四歩')).toBeNull();
    expect(within(kifuPanel).queryByText('☗２六歩')).toBeNull();

    // Ctrl+Z で 1手目へ戻る
    fireEvent.keyDown(window, { key: 'z', ctrlKey: true });
    expect(screen.getByTestId('ply-counter').textContent).toBe('1手目');
    expect(within(kifuPanel).queryByText('☖８四歩')).toBeNull();
  });

  it('ボタンと Ctrl+S / Ctrl+O で KIF・SFEN を保存・読込できる', async () => {
    const { adapter, saveMock, openMock } = createMockFileIO();
    saveMock.mockResolvedValue('C:\\games\\saved.kif');

    const { container } = render(<App fileIO={adapter} />);
    const kifuPanel = screen.getByLabelText('棋譜');

    // 2手進めて1手目を表示中に Ctrl+S → 全手順（2手）が KIF として保存される
    fireEvent.click(getCell(container, '77'));
    fireEvent.click(getCell(container, '76'));
    fireEvent.click(getCell(container, '33'));
    fireEvent.click(getCell(container, '34'));
    fireEvent.click(within(kifuPanel).getByRole('button', { name: /７六歩/ }));

    fireEvent.keyDown(window, { key: 's', ctrlKey: true });
    await waitFor(() => {
      expect(saveMock).toHaveBeenCalledTimes(1);
    });
    const kifRequest = saveMock.mock.calls[0]?.[0] as SaveTextFileRequest;
    expect(kifRequest.format).toBe('kif');
    expect(kifRequest.content).toContain('1 ７六歩(77)');
    expect(kifRequest.content).toContain('2 ３四歩(33)');
    expect(screen.getByText(/棋譜を保存しました: saved\.kif/)).toBeTruthy();

    // 局面保存ボタン → 現在表示中の 1手目の SFEN が保存される
    saveMock.mockResolvedValueOnce('C:\\games\\pos.sfen');
    fireEvent.click(screen.getByRole('button', { name: '局面保存' }));
    await waitFor(() => {
      expect(saveMock).toHaveBeenCalledTimes(2);
    });
    const sfenRequest = saveMock.mock.calls[1]?.[0] as SaveTextFileRequest;
    expect(sfenRequest.format).toBe('sfen');
    expect(sfenRequest.content).toContain(' w - 2');

    // Ctrl+O で終局済み KIF を読み込む
    let sampleSession = createGameSession();
    sampleSession = playMove(sampleSession, {
      kind: 'move',
      from: { file: 2, rank: 7 },
      to: { file: 2, rank: 6 },
      pieceType: 'pawn',
      promote: false,
    });
    sampleSession = resignGame(sampleSession);
    openMock.mockResolvedValueOnce({
      name: 'loaded.kif',
      content: serializeKif(sampleSession),
    });

    fireEvent.keyDown(window, { key: 'o', ctrlKey: true });
    await waitFor(() => {
      expect(screen.getByText('投了 — ☗ 先手の勝ち')).toBeTruthy();
    });
    expect(within(kifuPanel).getByText('☗２六歩')).toBeTruthy();
    expect(within(kifuPanel).getByText('投了')).toBeTruthy();

    // 開くボタンで任意局面 SFEN を読み込む
    const customState = makeState(
      [
        { file: 5, rank: 1, owner: 'gote', type: 'king' },
        { file: 5, rank: 3, owner: 'sente', type: 'gold' },
        { file: 5, rank: 9, owner: 'sente', type: 'king' },
      ],
      'sente',
      { gold: 1 },
    );
    openMock.mockResolvedValueOnce({
      name: 'custom.sfen',
      content: serializeSfen(customState),
    });
    fireEvent.click(screen.getByRole('button', { name: '開く' }));
    await waitFor(() => {
      expect(screen.getByText(/読み込みました: custom\.sfen/)).toBeTruthy();
    });
    expect(screen.getByTestId('ply-counter').textContent).toBe('0手目');
    expect(container.querySelectorAll('[data-piece-type]')).toHaveLength(4);
    expect(
      within(screen.getByLabelText('先手の駒台')).getByRole('button', {
        name: '金 1枚',
      }),
    ).toBeTruthy();
  });

  it('破損・非合法ファイル読込時は対局状態を維持してエラー通知を表示し、閉じるボタンで消せる', async () => {
    const { adapter, openMock } = createMockFileIO();
    const { container } = render(<App fileIO={adapter} />);

    // 1手進めておく
    fireEvent.click(getCell(container, '77'));
    fireEvent.click(getCell(container, '76'));
    expect(screen.getByTestId('ply-counter').textContent).toBe('1手目');

    // 非合法手 KIF を開く
    openMock.mockResolvedValueOnce({
      name: 'bad.kif',
      content: '手合割：平手\n手数----指手---------\n   1 ７五歩(77)\n',
    });
    fireEvent.click(screen.getByRole('button', { name: '開く' }));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeTruthy();
    });
    expect(screen.getByRole('alert').textContent).toContain(
      'ファイルの読み込みに失敗しました',
    );
    // 現在の対局状態（1手目）が維持されている
    expect(screen.getByTestId('ply-counter').textContent).toBe('1手目');
    expect(
      getCell(container, '76').querySelector('[data-piece-type="pawn"]'),
    ).toBeTruthy();

    // 閉じるボタンで通知を消去
    fireEvent.click(screen.getByRole('button', { name: '通知を閉じる' }));
    expect(screen.queryByRole('alert')).toBeNull();

    // キャンセル時は通知なし・状態維持
    openMock.mockResolvedValueOnce(null);
    fireEvent.click(screen.getByRole('button', { name: '開く' }));
    await waitFor(() => {
      expect(openMock).toHaveBeenCalledTimes(2);
    });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByTestId('ply-counter').textContent).toBe('1手目');

    // サイズ上限超過エラー時は既存対局状態を維持してエラー通知を表示
    openMock.mockRejectedValueOnce(
      new Error('ファイルサイズが上限（1 MB）を超えています（huge.kif）。'),
    );
    fireEvent.click(screen.getByRole('button', { name: '開く' }));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeTruthy();
    });
    expect(screen.getByRole('alert').textContent).toContain('上限（1 MB）');
    expect(screen.getByTestId('ply-counter').textContent).toBe('1手目');
    expect(
      getCell(container, '76').querySelector('[data-piece-type="pawn"]'),
    ).toBeTruthy();
  });

  it('入力要素フォーカス中および成りダイアログ表示中は Ctrl+S / Ctrl+O を無視する', () => {
    const { adapter, saveMock, openMock } = createMockFileIO();
    const state = makeState([
      { file: 5, rank: 4, owner: 'sente', type: 'silver' },
      { file: 5, rank: 9, owner: 'sente', type: 'king' },
      { file: 9, rank: 1, owner: 'gote', type: 'king' },
    ]);
    const { container } = render(<App initialState={state} fileIO={adapter} />);

    // 入力要素フォーカス中
    const input = document.createElement('input');
    document.body.appendChild(input);
    fireEvent.keyDown(input, { key: 's', ctrlKey: true });
    fireEvent.keyDown(input, { key: 'o', ctrlKey: true });
    input.remove();
    expect(saveMock).not.toHaveBeenCalled();
    expect(openMock).not.toHaveBeenCalled();

    // 成りダイアログ表示中（ブラウザ標準ダイアログ抑止の preventDefault も確認）
    fireEvent.click(getCell(container, '54'));
    fireEvent.click(getCell(container, '53'));
    expect(screen.getByRole('dialog')).toBeTruthy();
    const saveEventDuringDialog = new KeyboardEvent('keydown', {
      key: 's',
      ctrlKey: true,
      cancelable: true,
    });
    window.dispatchEvent(saveEventDuringDialog);
    expect(saveEventDuringDialog.defaultPrevented).toBe(true);
    fireEvent.keyDown(window, { key: 'o', ctrlKey: true });
    expect(saveMock).not.toHaveBeenCalled();
    expect(openMock).not.toHaveBeenCalled();
  });

  it('ファイルダイアログ待機中は UI をロックし、多重起動とブラウザ標準ショートカットを防止する', async () => {
    const { adapter, saveMock, openMock } = createMockFileIO();
    let resolveSave: ((value: string | null) => void) | undefined;
    saveMock.mockImplementationOnce(
      () =>
        new Promise<string | null>((resolve) => {
          resolveSave = resolve;
        }),
    );

    const { container } = render(<App fileIO={adapter} />);

    // Ctrl+S で保存開始（Promise 待機中）
    fireEvent.keyDown(window, { key: 's', ctrlKey: true });
    await waitFor(() => {
      expect(
        (screen.getByRole('button', { name: '棋譜保存' }) as HTMLButtonElement)
          .disabled,
      ).toBe(true);
    });

    // 待機中は盤面・ヘッダー・棋譜パネルがすべてロックされる
    expect(getCell(container, '77').disabled).toBe(true);
    expect(
      (screen.getByRole('button', { name: '開く' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(
      (screen.getByRole('button', { name: '新規対局' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(
      (
        within(screen.getByLabelText('棋譜')).getByRole('button', {
          name: /開始局面/,
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);

    // 待機中に Ctrl+S / Ctrl+O を再押下しても preventDefault されつつ二重起動されない
    const repeatSaveEvent = new KeyboardEvent('keydown', {
      key: 's',
      ctrlKey: true,
      cancelable: true,
    });
    const repeatOpenEvent = new KeyboardEvent('keydown', {
      key: 'o',
      ctrlKey: true,
      cancelable: true,
    });
    window.dispatchEvent(repeatSaveEvent);
    window.dispatchEvent(repeatOpenEvent);
    expect(repeatSaveEvent.defaultPrevented).toBe(true);
    expect(repeatOpenEvent.defaultPrevented).toBe(true);
    expect(saveMock).toHaveBeenCalledTimes(1);
    expect(openMock).not.toHaveBeenCalled();

    // Promise 完了後にロック解除・通知表示される
    resolveSave?.('C:\\games\\locked.kif');
    await waitFor(() => {
      expect(screen.getByText(/棋譜を保存しました: locked\.kif/)).toBeTruthy();
    });
    expect(getCell(container, '77').disabled).toBe(false);
    expect(
      (screen.getByRole('button', { name: '棋譜保存' }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
  });
});

describe('App: 新規対局・投了の確認ダイアログ', () => {
  function createMockFileIO(): {
    adapter: FileIOAdapter;
    saveMock: ReturnType<typeof vi.fn<FileIOAdapter['saveTextFile']>>;
    openMock: ReturnType<typeof vi.fn<FileIOAdapter['openTextFile']>>;
  } {
    const saveMock = vi.fn<FileIOAdapter['saveTextFile']>();
    const openMock = vi.fn<FileIOAdapter['openTextFile']>();
    return {
      adapter: {
        saveTextFile: saveMock,
        openTextFile: openMock,
      },
      saveMock,
      openMock,
    };
  }

  it('新規対局は進行中（未終局・終局済みの過去手再生中含む）のみ確認し、0手時・終局画面では即リセットされる', () => {
    const { container } = render(<App />);
    const kifuPanel = screen.getByLabelText('棋譜');

    // 0手時はボタン・Ctrl+N ともに確認なしで即実行
    fireEvent.click(screen.getByRole('button', { name: '新規対局' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.keyDown(window, { key: 'n', ctrlKey: true });
    expect(screen.queryByRole('dialog')).toBeNull();

    // 2手進めて 2七 を選択中に「新規対局」ボタン → キャンセルで状態・選択維持
    fireEvent.click(getCell(container, '77'));
    fireEvent.click(getCell(container, '76'));
    fireEvent.click(getCell(container, '33'));
    fireEvent.click(getCell(container, '34'));
    fireEvent.click(getCell(container, '27'));
    expect(getCell(container, '27').getAttribute('data-selected')).toBe('true');

    fireEvent.click(screen.getByRole('button', { name: '新規対局' }));
    let dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('新規対局を開始しますか？')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'キャンセル' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByTestId('ply-counter').textContent).toBe('2手目');
    expect(getCell(container, '27').getAttribute('data-selected')).toBe('true');

    // Ctrl+N → Esc キャンセルでも対局・選択維持
    fireEvent.keyDown(window, { key: 'n', ctrlKey: true });
    expect(screen.getByRole('dialog')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByTestId('ply-counter').textContent).toBe('2手目');
    expect(getCell(container, '27').getAttribute('data-selected')).toBe('true');

    // 初手（0手目・再生中）表示中でも履歴が1手以上あれば Cmd+N で確認→確定でリセット
    fireEvent.click(within(kifuPanel).getByRole('button', { name: '初手' }));
    expect(screen.getByTestId('ply-counter').textContent).toBe('0手目');
    expect(screen.getByText('再生中（全2手）')).toBeTruthy();

    fireEvent.keyDown(window, { key: 'n', metaKey: true });
    dialog = screen.getByRole('dialog');
    fireEvent.click(
      within(dialog).getByRole('button', { name: '新規対局を開始' }),
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByTestId('ply-counter').textContent).toBe('0手目');
    expect(screen.queryByText(/再生中/)).toBeNull();
    expect(within(kifuPanel).queryByText('☗７六歩')).toBeNull();

    // 2手進めてから投了確定した終局状態（history.length === 2）を検証
    fireEvent.click(getCell(container, '77'));
    fireEvent.click(getCell(container, '76'));
    fireEvent.click(getCell(container, '33'));
    fireEvent.click(getCell(container, '34'));
    fireEvent.click(screen.getByRole('button', { name: '投了' }));
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: '投了する',
      }),
    );
    expect(screen.getByText('投了 — ☖ 後手の勝ち')).toBeTruthy();

    // 終局済み棋譜でも過去手（1手目・再生中）に戻っている間は確認ダイアログで棋譜消失を防ぐ
    fireEvent.click(within(kifuPanel).getByRole('button', { name: '前手' }));
    expect(screen.getByText('再生中（全2手）')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '新規対局' }));
    dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'キャンセル' }));
    expect(within(kifuPanel).getByText('☖３四歩')).toBeTruthy();

    // 最終手（終局画面・history.length > 0 && status.type !== 'playing'）では確認なしで即リセットされる
    fireEvent.click(within(kifuPanel).getByRole('button', { name: '最終手' }));
    expect(screen.getByText('投了 — ☖ 後手の勝ち')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '新規対局' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByText(/投了 —/)).toBeNull();
    expect(screen.getByTestId('ply-counter').textContent).toBe('0手目');
    expect(within(kifuPanel).queryByText('☗７六歩')).toBeNull();
  });

  it('投了は0手・SFEN読込直後・進行中・過去手再生中のすべてで現在手番の確認ダイアログを表示する', async () => {
    const { adapter, openMock } = createMockFileIO();
    const { container } = render(<App fileIO={adapter} />);
    const kifuPanel = screen.getByLabelText('棋譜');

    // 0手目（先手番）でも確認ダイアログを表示しキャンセルで維持
    fireEvent.click(screen.getByRole('button', { name: '投了' }));
    let dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('投了しますか？')).toBeTruthy();
    expect(
      within(dialog).getByText(
        '現在の手番（☗ 先手）の負けとして対局を終了します。',
      ),
    ).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'キャンセル' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByText(/投了 —/)).toBeNull();

    // 後手番カスタム SFEN 読込直後（0手目）: 投了は後手番確認を表示し、0手新規対局は確認なしで平手へ戻る
    const customGoteState = makeState(
      [
        { file: 5, rank: 1, owner: 'gote', type: 'king' },
        { file: 3, rank: 3, owner: 'gote', type: 'pawn' },
        { file: 5, rank: 9, owner: 'sente', type: 'king' },
      ],
      'gote',
    );
    openMock.mockResolvedValueOnce({
      name: 'gote-start.sfen',
      content: serializeSfen(customGoteState),
    });
    fireEvent.click(screen.getByRole('button', { name: '開く' }));
    await waitFor(() => {
      expect(screen.getByText(/読み込みました: gote-start\.sfen/)).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: '投了' }));
    dialog = screen.getByRole('dialog');
    expect(
      within(dialog).getByText(
        '現在の手番（☖ 後手）の負けとして対局を終了します。',
      ),
    ).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();

    // SFEN から1手進めると新規対局でも確認ダイアログが表示され、キャンセル後に確定で平手40駒へリセットされる
    fireEvent.click(getCell(container, '33'));
    fireEvent.click(getCell(container, '34'));
    fireEvent.click(screen.getByRole('button', { name: '新規対局' }));
    dialog = screen.getByRole('dialog');
    fireEvent.click(
      within(dialog).getByRole('button', { name: '新規対局を開始' }),
    );
    expect(container.querySelectorAll('[data-piece-type]')).toHaveLength(40);

    // SFEN 読込直後（0手目）での新規対局は確認なしで即座に平手40駒へリセットされる
    openMock.mockResolvedValueOnce({
      name: 'gote-zero-ply.sfen',
      content: serializeSfen(customGoteState),
    });
    fireEvent.click(screen.getByRole('button', { name: '開く' }));
    await waitFor(() => {
      expect(
        screen.getByText(/読み込みました: gote-zero-ply\.sfen/),
      ).toBeTruthy();
    });
    expect(container.querySelectorAll('[data-piece-type]')).toHaveLength(3);
    fireEvent.keyDown(window, { key: 'n', ctrlKey: true });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(container.querySelectorAll('[data-piece-type]')).toHaveLength(40);

    // 2手進めて1手目（後手番・再生中）へ戻り、投了 → キャンセルで全2手維持 → 確定で履歴切り捨て＆先手勝ち
    fireEvent.click(getCell(container, '77'));
    fireEvent.click(getCell(container, '76'));
    fireEvent.click(getCell(container, '33'));
    fireEvent.click(getCell(container, '34'));
    fireEvent.click(within(kifuPanel).getByRole('button', { name: '前手' }));
    expect(screen.getByText('再生中（全2手）')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '投了' }));
    dialog = screen.getByRole('dialog');
    expect(
      within(dialog).getByText(
        '現在の手番（☖ 後手）の負けとして対局を終了します。',
      ),
    ).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText('再生中（全2手）')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '投了' }));
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: '投了する',
      }),
    );
    expect(screen.getByText('投了 — ☗ 先手の勝ち')).toBeTruthy();
    expect(within(kifuPanel).queryByText('☖３四歩')).toBeNull();
  });

  it('確認ダイアログは初期フォーカスをキャンセルに置き、Tab循環・全背景UI/ショートカットロック・有効時のみのフォーカス復帰を行う', async () => {
    const { adapter, saveMock, openMock } = createMockFileIO();
    saveMock.mockResolvedValueOnce('C:\\games\\notice.kif');
    const state = makeState(
      [
        { file: 7, rank: 7, owner: 'sente', type: 'pawn' },
        { file: 3, rank: 3, owner: 'gote', type: 'pawn' },
        { file: 5, rank: 9, owner: 'sente', type: 'king' },
        { file: 5, rank: 1, owner: 'gote', type: 'king' },
      ],
      'sente',
      { gold: 1 },
    );
    const { container } = render(<App initialState={state} fileIO={adapter} />);

    // ファイル通知バナーを表示させておき、2手進めて持ち駒（金）を選択中にする
    fireEvent.click(screen.getByRole('button', { name: '棋譜保存' }));
    await waitFor(() => {
      expect(screen.getByText(/棋譜を保存しました: notice\.kif/)).toBeTruthy();
    });
    saveMock.mockClear();

    fireEvent.click(getCell(container, '77'));
    fireEvent.click(getCell(container, '76'));
    fireEvent.click(getCell(container, '33'));
    fireEvent.click(getCell(container, '34'));

    const senteStand = screen.getByLabelText('先手の駒台');
    const handGoldBtn = within(senteStand).getByRole('button', {
      name: '金 1枚',
    }) as HTMLButtonElement;
    fireEvent.click(handGoldBtn);
    expect(handGoldBtn.getAttribute('data-selected')).toBe('true');

    // 「新規対局」ボタンにフォーカスして押下
    const newGameBtn = screen.getByRole('button', {
      name: '新規対局',
    }) as HTMLButtonElement;
    newGameBtn.focus();
    fireEvent.click(newGameBtn);

    const dialog = screen.getByRole('dialog');
    const cancelBtn = within(dialog).getByRole('button', {
      name: 'キャンセル',
    });
    const confirmBtn = within(dialog).getByRole('button', {
      name: '新規対局を開始',
    });

    // 初期フォーカスは「キャンセル」
    expect(document.activeElement).toBe(cancelBtn);

    // Shift+Tab / Tab でダイアログ内の先頭⇔末尾フォーカスが循環し、ダイアログ外からも引き戻す
    fireEvent.keyDown(window, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(confirmBtn);
    fireEvent.keyDown(window, { key: 'Tab' });
    expect(document.activeElement).toBe(cancelBtn);
    (document.activeElement as HTMLElement | null)?.blur();
    fireEvent.keyDown(window, { key: 'Tab' });
    expect(document.activeElement).toBe(cancelBtn);
    (document.activeElement as HTMLElement | null)?.blur();
    fireEvent.keyDown(window, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(confirmBtn);

    // ダイアログ外の全ボタン（盤面・駒台・ヘッダー・通知閉じる・棋譜パネル）が1つ残らず disabled
    const outsideButtons = Array.from(
      container.querySelectorAll('button'),
    ).filter((btn) => !dialog.contains(btn));
    expect(outsideButtons.length).toBeGreaterThan(0);
    expect(outsideButtons.every((btn) => btn.disabled)).toBe(true);
    expect(
      (
        screen.getByRole('button', {
          name: '通知を閉じる',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);

    // Ctrl+N / Ctrl+Z / Ctrl+S / Ctrl+O を preventDefault しつつ抑止
    for (const key of ['n', 'z', 's', 'o']) {
      const event = new KeyboardEvent('keydown', {
        key,
        ctrlKey: true,
        cancelable: true,
      });
      window.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
    }
    expect(saveMock).not.toHaveBeenCalled();
    expect(openMock).not.toHaveBeenCalled();
    expect(screen.getByTestId('ply-counter').textContent).toBe('2手目');

    // 1回目の Esc でダイアログのみが閉じて持ち駒選択は維持され、元の「新規対局」ボタンへフォーカス復帰する
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(newGameBtn.disabled).toBe(false);
    expect(document.activeElement).toBe(newGameBtn);
    expect(handGoldBtn.getAttribute('data-selected')).toBe('true');

    // 2回目の Esc で持ち駒選択が解除される（Esc 優先順位）
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(handGoldBtn.getAttribute('data-selected')).toBe('false');

    // 「投了」ボタンから開いてキャンセル時は復帰し、投了確定時は終局で disabled になるため復帰しない
    const resignBtn = screen.getByRole('button', {
      name: '投了',
    }) as HTMLButtonElement;
    resignBtn.focus();
    fireEvent.click(resignBtn);
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'キャンセル',
      }),
    );
    expect(resignBtn.disabled).toBe(false);
    expect(document.activeElement).toBe(resignBtn);

    fireEvent.click(resignBtn);
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: '投了する',
      }),
    );
    expect(resignBtn.disabled).toBe(true);
    expect(document.activeElement).not.toBe(resignBtn);
  });
});

describe('App: 盤面反転（先手・後手視点切替）', () => {
  it('盤面反転ボタンで座標・マス順・駒向き・駒台配置が一貫して反転し、対局状態・選択・過去手再生を維持する', () => {
    const state = makeState(
      [
        { file: 7, rank: 7, owner: 'sente', type: 'pawn' },
        { file: 2, rank: 7, owner: 'sente', type: 'pawn' },
        { file: 3, rank: 3, owner: 'gote', type: 'pawn' },
        { file: 5, rank: 9, owner: 'sente', type: 'king' },
        { file: 5, rank: 1, owner: 'gote', type: 'king' },
      ],
      'sente',
      { gold: 2 },
      { silver: 1 },
    );
    const { container } = render(<App initialState={state} />);
    const flipBtn = screen.getByRole('button', { name: '盤面反転' });
    const boardFrame = container.querySelector('.shogi-board-frame');
    const arena = container.querySelector('.game-arena');

    // 初期状態（先手視点）
    expect(flipBtn.getAttribute('aria-pressed')).toBe('false');
    expect(boardFrame?.getAttribute('data-flipped')).toBe('false');
    expect(container.querySelector('.shogi-board__files')?.textContent).toBe(
      '987654321',
    );
    expect(container.querySelector('.shogi-board__ranks')?.textContent).toBe(
      '一二三四五六七八九',
    );
    const initialCells = container.querySelectorAll('[data-coord]');
    expect(initialCells[0]?.getAttribute('data-coord')).toBe('91');
    expect(initialCells[80]?.getAttribute('data-coord')).toBe('19');
    expect(
      Array.from(arena?.children ?? []).map((el) =>
        el.getAttribute('aria-label'),
      ),
    ).toEqual(['後手の駒台', '将棋盤エリア', '先手の駒台', '棋譜']);
    expect(
      screen.getByLabelText('後手の駒台').getAttribute('data-position'),
    ).toBe('top');
    expect(
      screen.getByLabelText('先手の駒台').getAttribute('data-position'),
    ).toBe('bottom');

    // 盤上駒（2七歩）選択中に反転しても選択状態と移動ガイドが維持される
    fireEvent.click(getCell(container, '27'));
    expect(getCell(container, '27').getAttribute('data-selected')).toBe('true');
    expect(getCell(container, '26').getAttribute('data-legal-target')).toBe(
      'true',
    );

    fireEvent.click(flipBtn);
    expect(flipBtn.getAttribute('aria-pressed')).toBe('true');
    expect(boardFrame?.getAttribute('data-flipped')).toBe('true');
    expect(container.querySelector('.shogi-board__files')?.textContent).toBe(
      '123456789',
    );
    expect(container.querySelector('.shogi-board__ranks')?.textContent).toBe(
      '九八七六五四三二一',
    );
    const flippedCells = container.querySelectorAll('[data-coord]');
    expect(flippedCells[0]?.getAttribute('data-coord')).toBe('19');
    expect(flippedCells[80]?.getAttribute('data-coord')).toBe('91');

    // 選択・ガイドが維持される
    expect(getCell(container, '27').getAttribute('data-selected')).toBe('true');
    expect(getCell(container, '26').getAttribute('data-legal-target')).toBe(
      'true',
    );

    // 駒の向きが盤上・駒台ともに反転し、駒台の見出し・枚数は維持される
    const senteKing = getCell(container, '59').querySelector(
      '[data-piece-type]',
    );
    const goteKing = getCell(container, '51').querySelector(
      '[data-piece-type]',
    );
    expect(senteKing?.getAttribute('data-orientation')).toBe('down');
    expect(senteKing?.classList.contains('shogi-piece--inverted')).toBe(true);
    expect(goteKing?.getAttribute('data-orientation')).toBe('up');
    expect(goteKing?.classList.contains('shogi-piece--inverted')).toBe(false);

    expect(
      Array.from(arena?.children ?? []).map((el) =>
        el.getAttribute('aria-label'),
      ),
    ).toEqual(['先手の駒台', '将棋盤エリア', '後手の駒台', '棋譜']);
    const senteStand = screen.getByLabelText('先手の駒台');
    const goteStand = screen.getByLabelText('後手の駒台');
    expect(senteStand.getAttribute('data-position')).toBe('top');
    expect(goteStand.getAttribute('data-position')).toBe('bottom');
    expect(within(senteStand).getByText('☗ 先手')).toBeTruthy();
    expect(within(goteStand).getByText('☖ 後手')).toBeTruthy();
    expect(senteStand.querySelector('.piece-stand__count')?.textContent).toBe(
      '2',
    );
    expect(
      senteStand
        .querySelector('[data-piece-type="gold"]')
        ?.getAttribute('data-orientation'),
    ).toBe('down');
    expect(
      goteStand
        .querySelector('[data-piece-type="silver"]')
        ?.getAttribute('data-orientation'),
    ).toBe('up');

    // 反転中でも盤上移動・持ち駒打ちが正常に動作する
    fireEvent.click(getCell(container, '77'));
    fireEvent.click(getCell(container, '76'));
    expect(screen.getByTestId('ply-counter').textContent).toBe('1手目');
    expect(screen.getByText(/手番: ☖ 後手/)).toBeTruthy();

    const goteSilverBtn = within(goteStand).getByRole('button', {
      name: '銀 1枚',
    });
    fireEvent.click(goteSilverBtn);
    fireEvent.click(getCell(container, '55'));
    expect(screen.getByTestId('ply-counter').textContent).toBe('2手目');
    expect(
      getCell(container, '55')
        .querySelector('[data-piece-type="silver"]')
        ?.getAttribute('data-orientation'),
    ).toBe('up');

    // 過去手再生中・終局後も反転状態を切り替えられる
    const kifuPanel = screen.getByLabelText('棋譜');
    fireEvent.click(within(kifuPanel).getByRole('button', { name: '前手' }));
    expect(screen.getByText('再生中（全2手）')).toBeTruthy();
    expect(flipBtn.getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(flipBtn);
    expect(flipBtn.getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByText('再生中（全2手）')).toBeTruthy();
    expect(screen.getByTestId('ply-counter').textContent).toBe('1手目');

    fireEvent.click(within(kifuPanel).getByRole('button', { name: '最終手' }));
    fireEvent.click(screen.getByRole('button', { name: '投了' }));
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: '投了する',
      }),
    );
    expect((flipBtn as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(flipBtn);
    expect(flipBtn.getAttribute('aria-pressed')).toBe('true');
  });

  it('新規対局・ファイル読込成功時に先手視点へリセットされ、キャンセルや読込失敗時は反転状態を維持する', async () => {
    const validSfen =
      'lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1';
    const openMock = vi
      .fn<FileIOAdapter['openTextFile']>()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ name: 'broken.sfen', content: 'invalid sfen' })
      .mockResolvedValueOnce({ name: 'valid.sfen', content: validSfen });
    const fileIO: FileIOAdapter = {
      saveTextFile: vi.fn<FileIOAdapter['saveTextFile']>(),
      openTextFile: openMock,
    };

    const { container } = render(<App fileIO={fileIO} />);
    const flipBtn = screen.getByRole('button', { name: '盤面反転' });

    // 0手目の新規対局でも先手視点にリセットされる
    fireEvent.click(flipBtn);
    expect(flipBtn.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: '新規対局' }));
    expect(flipBtn.getAttribute('aria-pressed')).toBe('false');

    // 1手進めて反転し、新規対局キャンセル / Esc では反転状態を維持、確定時はリセット
    fireEvent.click(getCell(container, '77'));
    fireEvent.click(getCell(container, '76'));
    fireEvent.click(flipBtn);
    expect(flipBtn.getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(screen.getByRole('button', { name: '新規対局' }));
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'キャンセル',
      }),
    );
    expect(flipBtn.getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(screen.getByRole('button', { name: '新規対局' }));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(flipBtn.getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(screen.getByRole('button', { name: '新規対局' }));
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: '新規対局を開始',
      }),
    );
    expect(flipBtn.getAttribute('aria-pressed')).toBe('false');

    // ファイル読込キャンセル（null）と読込失敗（エラー）では反転を維持し、成功時に先手視点へリセット
    fireEvent.click(flipBtn);
    expect(flipBtn.getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(screen.getByRole('button', { name: '開く' }));
    await waitFor(() => {
      expect(openMock).toHaveBeenCalledTimes(1);
    });
    expect(flipBtn.getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(screen.getByRole('button', { name: '開く' }));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeTruthy();
    });
    expect(flipBtn.getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(screen.getByRole('button', { name: '開く' }));
    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toContain('valid.sfen');
    });
    expect(flipBtn.getAttribute('aria-pressed')).toBe('false');
  });

  it('確認ダイアログ・成り選択ダイアログ（駒アイコン反転連動）・ファイル I/O 中は盤面反転ボタンが disabled になる', async () => {
    let resolveSave: ((value: string | null) => void) | undefined;
    let resolveOpen: ((value: null) => void) | undefined;
    const fileIO: FileIOAdapter = {
      saveTextFile: () =>
        new Promise<string | null>((resolve) => {
          resolveSave = resolve;
        }),
      openTextFile: () =>
        new Promise<null>((resolve) => {
          resolveOpen = resolve;
        }),
    };

    const state = makeState([
      { file: 2, rank: 4, owner: 'sente', type: 'pawn' },
      { file: 5, rank: 9, owner: 'sente', type: 'king' },
      { file: 5, rank: 1, owner: 'gote', type: 'king' },
    ]);
    const { container } = render(<App initialState={state} fileIO={fileIO} />);
    const flipBtn = screen.getByRole('button', {
      name: '盤面反転',
    }) as HTMLButtonElement;

    // 反転中に成り選択ダイアログを開くとダイアログ内の駒も視点に合わせて下向きとなり、ボタンは disabled
    fireEvent.click(flipBtn);
    expect(flipBtn.getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(getCell(container, '24'));
    fireEvent.click(getCell(container, '23'));
    const promoDialog = screen.getByRole('dialog');
    expect(flipBtn.disabled).toBe(true);
    const dialogPieces = promoDialog.querySelectorAll(
      '[data-piece-type="pawn"]',
    );
    expect(dialogPieces).toHaveLength(2);
    expect(dialogPieces[0]?.getAttribute('data-orientation')).toBe('down');
    expect(dialogPieces[1]?.getAttribute('data-orientation')).toBe('down');
    fireEvent.click(within(promoDialog).getByRole('button', { name: /成る/ }));
    expect(flipBtn.disabled).toBe(false);

    // 確認ダイアログ表示中は disabled
    fireEvent.click(screen.getByRole('button', { name: '投了' }));
    expect(flipBtn.disabled).toBe(true);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(flipBtn.disabled).toBe(false);

    // 非同期ファイル保存・読込中は disabled
    fireEvent.click(screen.getByRole('button', { name: '棋譜保存' }));
    expect(flipBtn.disabled).toBe(true);
    resolveSave?.('C:\\games\\flip-test.kif');
    await waitFor(() => {
      expect(flipBtn.disabled).toBe(false);
    });

    fireEvent.click(screen.getByRole('button', { name: '開く' }));
    expect(flipBtn.disabled).toBe(true);
    resolveOpen?.(null);
    await waitFor(() => {
      expect(flipBtn.disabled).toBe(false);
    });
  });
});

function pressKeyOnFocused(key: string): void {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement)) {
    throw new Error(`No focused element for key ${key}`);
  }
  fireEvent.keyDown(active, { key });
  if ((key === 'Enter' || key === ' ') && active instanceof HTMLButtonElement) {
    fireEvent.click(active);
  }
}

function getTabbableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>(
      'button:not([disabled]), select:not([disabled]), [tabindex="0"]:not([disabled])',
    ),
  ).filter((el) => el.tabIndex >= 0);
}

describe('App: キーボード矢印キー操作・フォーカス移動', () => {
  it('矢印キー・Enter/Space・Escape のみで盤上駒の選択・キャンセル・移動・反転視点移動が完結する', () => {
    const { container } = render(<App />);

    // 初期状態で盤面上は 5五 のみ tabIndex=0
    expect(
      container.querySelectorAll('.shogi-board__cell[tabindex="0"]'),
    ).toHaveLength(1);
    const cell55 = getCell(container, '55');
    expect(cell55.tabIndex).toBe(0);

    // 5五 → 7七（左2・下2）へ矢印キー移動して Enter で選択
    cell55.focus();
    pressKeyOnFocused('ArrowLeft');
    pressKeyOnFocused('ArrowLeft');
    pressKeyOnFocused('ArrowDown');
    pressKeyOnFocused('ArrowDown');
    expect(document.activeElement).toBe(getCell(container, '77'));

    pressKeyOnFocused('Enter');
    expect(getCell(container, '77').getAttribute('data-selected')).toBe('true');

    // 7六へ移動してから Escape で選択解除し、フォーカスが 7六 に留まることを確認
    pressKeyOnFocused('ArrowUp');
    expect(document.activeElement).toBe(getCell(container, '76'));
    const escEvent = new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      window.dispatchEvent(escEvent);
    });
    expect(escEvent.defaultPrevented).toBe(true);
    expect(getCell(container, '77').getAttribute('data-selected')).toBe(
      'false',
    );
    expect(document.activeElement).toBe(getCell(container, '76'));

    // 再度 7七へ戻り Space で選択 → 7六へ移動 → Space で移動確定
    pressKeyOnFocused('ArrowDown');
    pressKeyOnFocused(' ');
    pressKeyOnFocused('ArrowUp');
    pressKeyOnFocused(' ');
    expect(screen.getByTestId('ply-counter').textContent).toBe('1手目');
    expect(screen.getByText(/手番: ☖ 後手/)).toBeTruthy();

    // 盤面反転してもアクティブマス（7六）が維持され、見た目方向（ArrowUp=rank+1, ArrowRight=file+1）で後手 3三→3四 を指せる
    const flipBtn = screen.getByRole('button', { name: '盤面反転' });
    fireEvent.click(flipBtn);
    expect(getCell(container, '76').tabIndex).toBe(0);

    // 7六 から反転時の見た目方向で 3三（file-4, rank-3 → ArrowLeft×4, ArrowDown×3）へ移動
    getCell(container, '76').focus();
    pressKeyOnFocused('ArrowLeft');
    pressKeyOnFocused('ArrowLeft');
    pressKeyOnFocused('ArrowLeft');
    pressKeyOnFocused('ArrowLeft');
    pressKeyOnFocused('ArrowDown');
    pressKeyOnFocused('ArrowDown');
    pressKeyOnFocused('ArrowDown');
    expect(document.activeElement).toBe(getCell(container, '33'));

    pressKeyOnFocused('Enter');
    // 後手視点で手前（上）へ1マス = 3四（rank+1）
    pressKeyOnFocused('ArrowUp');
    expect(document.activeElement).toBe(getCell(container, '34'));
    pressKeyOnFocused('Enter');
    expect(screen.getByTestId('ply-counter').textContent).toBe('2手目');
  });

  it('Roving tabindex により Tab/Shift+Tab 1回で盤面と駒台を往復して持ち駒打ちまで完了できる', () => {
    const state = makeState(
      [
        { file: 5, rank: 9, owner: 'sente', type: 'king' },
        { file: 5, rank: 1, owner: 'gote', type: 'king' },
      ],
      'sente',
      { gold: 1 },
    );
    const { container } = render(<App initialState={state} />);
    const cell55 = getCell(container, '55');
    cell55.focus();

    // 盤面の次の tabbable 要素は手番側（先手）の持ち駒ボタン（81マスを巡回しない）
    const tabbables = getTabbableElements(container);
    const boardIndex = tabbables.indexOf(cell55);
    const nextEl = tabbables[boardIndex + 1];
    const handGoldBtn = within(screen.getByLabelText('先手の駒台')).getByRole(
      'button',
      { name: '金 1枚' },
    );
    expect(nextEl).toBe(handGoldBtn);

    // 持ち駒ボタンを Enter で選択 → Shift+Tab で1回で盤面（5五）に戻る
    handGoldBtn.focus();
    pressKeyOnFocused('Enter');
    expect(handGoldBtn.getAttribute('data-selected')).toBe('true');

    const prevEl = tabbables[boardIndex];
    expect(prevEl).toBe(cell55);
    prevEl?.focus();

    // 矢印キーで 5四 へ移動して Space で金打ち完了
    pressKeyOnFocused('ArrowUp');
    pressKeyOnFocused(' ');
    expect(screen.getByTestId('ply-counter').textContent).toBe('1手目');
    expect(
      getCell(container, '54').querySelector('[data-piece-type="gold"]'),
    ).toBeTruthy();
  });

  it('成り選択ダイアログのキーボード操作・フォーカス復帰（通常時のみ復帰・詰み時は非復帰）が機能する', () => {
    const normalState = makeState([
      { file: 2, rank: 4, owner: 'sente', type: 'pawn' },
      { file: 5, rank: 9, owner: 'sente', type: 'king' },
      { file: 5, rank: 1, owner: 'gote', type: 'king' },
    ]);
    const { container } = render(<App initialState={normalState} />);

    // 5五 → 2四（右3・上1）へ移動して選択 → 2三へ移動して成りダイアログ表示
    const cell55 = getCell(container, '55');
    cell55.focus();
    pressKeyOnFocused('ArrowRight');
    pressKeyOnFocused('ArrowRight');
    pressKeyOnFocused('ArrowRight');
    pressKeyOnFocused('ArrowUp');
    expect(document.activeElement).toBe(getCell(container, '24'));
    pressKeyOnFocused('Enter');
    pressKeyOnFocused('ArrowUp');
    expect(document.activeElement).toBe(getCell(container, '23'));
    pressKeyOnFocused('Enter');

    const dialog = screen.getByRole('dialog');
    const promoteBtn = within(dialog).getByRole('button', { name: /成る/ });
    const keepBtn = within(dialog).getByRole('button', { name: /成らない/ });
    const cancelBtn = within(dialog).getByRole('button', {
      name: 'キャンセル',
    });
    expect(document.activeElement).toBe(promoteBtn);

    // 矢印キーで選択肢を巡回できる
    pressKeyOnFocused('ArrowRight');
    expect(document.activeElement).toBe(keepBtn);
    pressKeyOnFocused('ArrowDown');
    expect(document.activeElement).toBe(cancelBtn);
    pressKeyOnFocused('ArrowLeft');
    expect(document.activeElement).toBe(keepBtn);
    pressKeyOnFocused('ArrowUp');
    expect(document.activeElement).toBe(promoteBtn);

    // Esc キャンセルで元のマス（2三）へフォーカス復帰する
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(getCell(container, '23'));

    // 再度ダイアログを開き「成る」を確定すると成り完了＆元のマス（2三）へフォーカス復帰する
    pressKeyOnFocused('ArrowDown');
    pressKeyOnFocused('Enter');
    pressKeyOnFocused('ArrowUp');
    pressKeyOnFocused('Enter');
    pressKeyOnFocused('Enter');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByTestId('ply-counter').textContent).toBe('1手目');
    expect(
      getCell(container, '23')
        .querySelector('[data-piece-type="pawn"]')
        ?.getAttribute('data-promoted'),
    ).toBe('true');
    expect(document.activeElement).toBe(getCell(container, '23'));

    cleanup();

    // 成りで詰み終局する場合は盤面マスが disabled になるためフォーカス復帰を試みない
    const mateState = makeState([
      { file: 5, rank: 1, owner: 'gote', type: 'king' },
      { file: 4, rank: 2, owner: 'sente', type: 'gold' },
      { file: 6, rank: 2, owner: 'sente', type: 'gold' },
      { file: 5, rank: 4, owner: 'sente', type: 'rook' },
      { file: 5, rank: 9, owner: 'sente', type: 'king' },
    ]);
    const { container: mateContainer } = render(
      <App initialState={mateState} />,
    );
    const cell54 = getCell(mateContainer, '54');
    cell54.focus();
    pressKeyOnFocused('Enter');
    pressKeyOnFocused('ArrowUp');
    pressKeyOnFocused('ArrowUp');
    expect(document.activeElement).toBe(getCell(mateContainer, '52'));
    pressKeyOnFocused('Enter');
    expect(screen.getByRole('dialog')).toBeTruthy();
    pressKeyOnFocused('Enter');
    expect(screen.getByText(/詰み — ☗ 先手の勝ち/)).toBeTruthy();
    expect(getCell(mateContainer, '52').disabled).toBe(true);
    expect(document.activeElement).not.toBe(getCell(mateContainer, '52'));
  });

  it('アクティブマスが新規対局確定・ファイル読込成功時のみ 5五 にリセットされ、キャンセルや失敗時は維持される', async () => {
    const validSfen =
      'lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1';
    const openMock = vi
      .fn<FileIOAdapter['openTextFile']>()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ name: 'broken.sfen', content: 'invalid sfen' })
      .mockResolvedValueOnce({ name: 'valid.sfen', content: validSfen });
    const fileIO: FileIOAdapter = {
      saveTextFile: vi.fn<FileIOAdapter['saveTextFile']>(),
      openTextFile: openMock,
    };

    const { container } = render(<App fileIO={fileIO} />);

    // 0手目で盤面マス（7七）にフォーカスがある状態から Ctrl+N を押下すると、tabIndex=0 と DOM フォーカスの双方が 5五 にリセットされる
    const cell55 = getCell(container, '55');
    cell55.focus();
    pressKeyOnFocused('ArrowLeft');
    pressKeyOnFocused('ArrowLeft');
    pressKeyOnFocused('ArrowDown');
    pressKeyOnFocused('ArrowDown');
    expect(document.activeElement).toBe(getCell(container, '77'));
    expect(getCell(container, '77').tabIndex).toBe(0);
    fireEvent.keyDown(window, { key: 'n', ctrlKey: true });
    expect(getCell(container, '55').tabIndex).toBe(0);
    expect(document.activeElement).toBe(getCell(container, '55'));

    // 7七歩を指してアクティブマスを 7六 へ移動
    pressKeyOnFocused('ArrowLeft');
    pressKeyOnFocused('ArrowLeft');
    pressKeyOnFocused('ArrowDown');
    pressKeyOnFocused('ArrowDown');
    pressKeyOnFocused('Enter');
    pressKeyOnFocused('ArrowUp');
    pressKeyOnFocused('Enter');
    expect(getCell(container, '76').tabIndex).toBe(0);
    expect(document.activeElement).toBe(getCell(container, '76'));

    // 盤面マスにフォーカスがある状態からの Ctrl+N → Esc キャンセルでは 7六 へフォーカス復帰し、Ctrl+N → 確定では旧マス復帰に上書きされず 5五 にリセットされる
    fireEvent.keyDown(window, { key: 'n', ctrlKey: true });
    expect(screen.getByRole('dialog')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(getCell(container, '76').tabIndex).toBe(0);
    expect(document.activeElement).toBe(getCell(container, '76'));

    fireEvent.keyDown(window, { key: 'n', ctrlKey: true });
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: '新規対局を開始',
      }),
    );
    expect(getCell(container, '55').tabIndex).toBe(0);

    // 再度 1手進めてヘッダー「新規対局」ボタン経由のキャンセル・確定も検証
    getCell(container, '55').focus();
    pressKeyOnFocused('ArrowLeft');
    pressKeyOnFocused('ArrowLeft');
    pressKeyOnFocused('ArrowDown');
    pressKeyOnFocused('ArrowDown');
    pressKeyOnFocused('Enter');
    pressKeyOnFocused('ArrowUp');
    pressKeyOnFocused('Enter');
    expect(getCell(container, '76').tabIndex).toBe(0);

    // 新規対局キャンセルでは 7六 のまま維持
    fireEvent.click(screen.getByRole('button', { name: '新規対局' }));
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'キャンセル',
      }),
    );
    expect(getCell(container, '76').tabIndex).toBe(0);

    // 新規対局確定で 5五 にリセット
    fireEvent.click(screen.getByRole('button', { name: '新規対局' }));
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: '新規対局を開始',
      }),
    );
    expect(getCell(container, '55').tabIndex).toBe(0);

    // 再び 4五 へ移動してファイル読込テスト
    getCell(container, '55').focus();
    pressKeyOnFocused('ArrowRight');
    expect(getCell(container, '45').tabIndex).toBe(0);

    // キャンセル・読込失敗では 4五 を維持
    fireEvent.click(screen.getByRole('button', { name: '開く' }));
    await waitFor(() => {
      expect(openMock).toHaveBeenCalledTimes(1);
    });
    expect(getCell(container, '45').tabIndex).toBe(0);

    fireEvent.click(screen.getByRole('button', { name: '開く' }));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeTruthy();
    });
    expect(getCell(container, '45').tabIndex).toBe(0);

    // 読込成功時に 5五 にリセット
    fireEvent.click(screen.getByRole('button', { name: '開く' }));
    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toContain('valid.sfen');
    });
    expect(getCell(container, '55').tabIndex).toBe(0);
  });
});
