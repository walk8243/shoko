import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/App';
import type { FileIOAdapter } from '@/services/fileIO';
import {
  applyThemeToDocument,
  DEFAULT_THEME_ID,
  isThemeId,
  loadStoredTheme,
  saveStoredTheme,
  THEME_OPTIONS,
  THEME_STORAGE_KEY,
  type ThemeId,
  type ThemeStorageLike,
} from '@/services/theme';
import { makeState } from '@/shogi/testHelpers';

function getCell(container: HTMLElement, coord: string): HTMLButtonElement {
  const cell = container.querySelector(`[data-coord="${coord}"]`);
  if (!(cell instanceof HTMLButtonElement)) {
    throw new Error(`Cell ${coord} not found`);
  }
  return cell;
}

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
  vi.restoreAllMocks();
});

describe('theme service', () => {
  it('4種類の統合テーマプリセットを定義し、isThemeId が有効・無効値を判定する', () => {
    expect(THEME_OPTIONS).toEqual([
      { id: 'kaya', label: '標準（榧）' },
      { id: 'shiraki', label: '淡色（白木）' },
      { id: 'dark', label: 'ダーク（黒檀）' },
      { id: 'green', label: '深緑（マット）' },
    ]);

    for (const option of THEME_OPTIONS) {
      expect(isThemeId(option.id)).toBe(true);
    }

    expect(isThemeId('')).toBe(false);
    expect(isThemeId('sepia')).toBe(false);
    expect(isThemeId(null)).toBe(false);
    expect(isThemeId(undefined)).toBe(false);
    expect(isThemeId(42)).toBe(false);
  });

  it('loadStoredTheme が未設定・有効値・不正値・ストレージ例外を適切に処理する', () => {
    expect(loadStoredTheme(null)).toBe(DEFAULT_THEME_ID);

    const store = new Map<string, string>();
    const memoryStorage: ThemeStorageLike = {
      getItem: (key) => store.get(key) ?? null,
      setItem: (key, value) => {
        store.set(key, value);
      },
    };

    expect(loadStoredTheme(memoryStorage)).toBe(DEFAULT_THEME_ID);

    for (const option of THEME_OPTIONS) {
      saveStoredTheme(option.id, memoryStorage);
      expect(store.get(THEME_STORAGE_KEY)).toBe(option.id);
      expect(loadStoredTheme(memoryStorage)).toBe(option.id);
    }

    store.set(THEME_STORAGE_KEY, 'unknown-theme');
    expect(loadStoredTheme(memoryStorage)).toBe(DEFAULT_THEME_ID);

    const throwingStorage: ThemeStorageLike = {
      getItem: () => {
        throw new Error('storage read denied');
      },
      setItem: () => {
        throw new Error('storage write denied');
      },
    };
    expect(loadStoredTheme(throwingStorage)).toBe(DEFAULT_THEME_ID);
    expect(() => saveStoredTheme('dark', throwingStorage)).not.toThrow();
    expect(() => saveStoredTheme('dark', null)).not.toThrow();

    const originalDescriptor = Object.getOwnPropertyDescriptor(
      window,
      'localStorage',
    );
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() {
        throw new Error('SecurityError');
      },
    });
    try {
      expect(loadStoredTheme()).toBe(DEFAULT_THEME_ID);
      expect(() => saveStoredTheme('green')).not.toThrow();
    } finally {
      if (originalDescriptor !== undefined) {
        Object.defineProperty(window, 'localStorage', originalDescriptor);
      } else {
        Reflect.deleteProperty(window, 'localStorage');
      }
    }

    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      value: undefined,
    });
    try {
      expect(loadStoredTheme()).toBe(DEFAULT_THEME_ID);
      expect(() => saveStoredTheme('dark')).not.toThrow();
    } finally {
      if (originalDescriptor !== undefined) {
        Object.defineProperty(window, 'localStorage', originalDescriptor);
      } else {
        Reflect.deleteProperty(window, 'localStorage');
      }
    }
  });

  it('applyThemeToDocument が既定および指定要素に data-theme 属性を設定し、null 要素を安全に無視する', () => {
    applyThemeToDocument('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');

    const el = document.createElement('div');
    applyThemeToDocument('green', el);
    expect(el.getAttribute('data-theme')).toBe('green');

    expect(() => applyThemeToDocument('dark', null)).not.toThrow();
  });
});

describe('App theme integration', () => {
  it('初期テーマを localStorage から復元し、不正値や未設定時は標準（kaya）へフォールバックする', () => {
    render(<App />);
    const selectDefault = screen.getByRole('combobox', {
      name: 'テーマ選択',
    }) as HTMLSelectElement;
    expect(selectDefault.value).toBe('kaya');
    expect(document.documentElement.getAttribute('data-theme')).toBe('kaya');
    cleanup();

    window.localStorage.setItem(THEME_STORAGE_KEY, 'dark');
    render(<App />);
    const selectDark = screen.getByRole('combobox', {
      name: 'テーマ選択',
    }) as HTMLSelectElement;
    expect(selectDark.value).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    cleanup();

    window.localStorage.setItem(THEME_STORAGE_KEY, 'green');
    render(<App />);
    const selectGreen = screen.getByRole('combobox', {
      name: 'テーマ選択',
    }) as HTMLSelectElement;
    expect(selectGreen.value).toBe('green');
    expect(document.documentElement.getAttribute('data-theme')).toBe('green');
    cleanup();

    window.localStorage.setItem(THEME_STORAGE_KEY, 'broken-theme');
    render(<App />);
    const selectFallback = screen.getByRole('combobox', {
      name: 'テーマ選択',
    }) as HTMLSelectElement;
    expect(selectFallback.value).toBe('kaya');
    expect(document.documentElement.getAttribute('data-theme')).toBe('kaya');
    cleanup();

    // localStorage アクセス自体が例外を送出する環境でも UI マウントとメモリ上のテーマ切替が機能する
    const originalDescriptor = Object.getOwnPropertyDescriptor(
      window,
      'localStorage',
    );
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() {
        throw new Error('SecurityError');
      },
    });
    try {
      render(<App />);
      const selectNoStorage = screen.getByRole('combobox', {
        name: 'テーマ選択',
      }) as HTMLSelectElement;
      expect(selectNoStorage.value).toBe('kaya');
      expect(document.documentElement.getAttribute('data-theme')).toBe('kaya');

      fireEvent.change(selectNoStorage, { target: { value: 'dark' } });
      expect(selectNoStorage.value).toBe('dark');
      expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    } finally {
      cleanup();
      if (originalDescriptor !== undefined) {
        Object.defineProperty(window, 'localStorage', originalDescriptor);
      } else {
        Reflect.deleteProperty(window, 'localStorage');
      }
    }
  });

  it('4テーマを即時切り替えでき、対局状態・盤上/持ち駒選択状態・過去手再生を維持したまま保存する', () => {
    const state = makeState(
      [
        { file: 7, rank: 7, owner: 'sente', type: 'pawn' },
        { file: 2, rank: 7, owner: 'sente', type: 'pawn' },
        { file: 3, rank: 3, owner: 'gote', type: 'pawn' },
        { file: 5, rank: 9, owner: 'sente', type: 'king' },
        { file: 5, rank: 1, owner: 'gote', type: 'king' },
      ],
      'sente',
      { gold: 1 },
    );
    const { container } = render(<App initialState={state} />);
    const select = screen.getByRole('combobox', {
      name: 'テーマ選択',
    }) as HTMLSelectElement;

    // 盤上駒（2七歩）選択中でもテーマ切替で選択と移動ガイドが維持される
    fireEvent.click(getCell(container, '27'));
    expect(getCell(container, '27').getAttribute('data-selected')).toBe('true');
    expect(getCell(container, '26').getAttribute('data-legal-target')).toBe(
      'true',
    );
    fireEvent.change(select, { target: { value: 'green' } });
    expect(document.documentElement.getAttribute('data-theme')).toBe('green');
    expect(getCell(container, '27').getAttribute('data-selected')).toBe('true');
    expect(getCell(container, '26').getAttribute('data-legal-target')).toBe(
      'true',
    );

    // 2手進めて持ち駒（金）を選択中にする
    fireEvent.click(getCell(container, '77'));
    fireEvent.click(getCell(container, '76'));
    fireEvent.click(getCell(container, '33'));
    fireEvent.click(getCell(container, '34'));

    const senteStand = screen.getByLabelText('先手の駒台');
    const handGoldBtn = within(senteStand).getByRole('button', {
      name: '金 1枚',
    });
    fireEvent.click(handGoldBtn);
    expect(handGoldBtn.getAttribute('data-selected')).toBe('true');

    const sequence: readonly ThemeId[] = ['shiraki', 'dark', 'green', 'kaya'];
    for (const nextTheme of sequence) {
      fireEvent.change(select, { target: { value: nextTheme } });
      expect(select.value).toBe(nextTheme);
      expect(document.documentElement.getAttribute('data-theme')).toBe(
        nextTheme,
      );
      expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe(nextTheme);
      expect(screen.getByTestId('ply-counter').textContent).toBe('2手目');
      expect(handGoldBtn.getAttribute('data-selected')).toBe('true');
    }

    // 未知の値が渡された場合は標準（kaya）へ安全にフォールバックする
    fireEvent.change(select, { target: { value: 'dark' } });
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    fireEvent.change(select, { target: { value: 'invalid-theme' } });
    expect(select.value).toBe('kaya');
    expect(document.documentElement.getAttribute('data-theme')).toBe('kaya');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('kaya');

    // 過去手再生中でもテーマ切り替えで再生状態と棋譜履歴が維持される
    const kifuPanel = screen.getByLabelText('棋譜');
    fireEvent.click(within(kifuPanel).getByRole('button', { name: '前手' }));
    expect(screen.getByText('再生中（全2手）')).toBeTruthy();
    expect(screen.getByTestId('ply-counter').textContent).toBe('1手目');

    fireEvent.change(select, { target: { value: 'dark' } });
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(screen.getByText('再生中（全2手）')).toBeTruthy();
    expect(screen.getByTestId('ply-counter').textContent).toBe('1手目');
    expect(within(kifuPanel).getByText('☗７六歩')).toBeTruthy();
    expect(within(kifuPanel).getByText('☖３四歩')).toBeTruthy();
  });

  it('確認ダイアログ・成り選択ダイアログ・ファイル I/O 中はテーマ選択が disabled になり変更イベントも拒否する', async () => {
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
    const select = screen.getByRole('combobox', {
      name: 'テーマ選択',
    }) as HTMLSelectElement;
    expect(select.disabled).toBe(false);

    // 確認ダイアログ（投了）表示中はロックされ、合成 change イベントでもテーマが変わらず、Escape で解除
    fireEvent.click(screen.getByRole('button', { name: '投了' }));
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(select.disabled).toBe(true);
    fireEvent.change(select, { target: { value: 'dark' } });
    expect(select.value).toBe('kaya');
    expect(document.documentElement.getAttribute('data-theme')).toBe('kaya');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(select.disabled).toBe(false);

    // 成り選択ダイアログ表示中はロックされ、選択後に解除
    fireEvent.click(getCell(container, '24'));
    fireEvent.click(getCell(container, '23'));
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(select.disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: /成る/ }));
    expect(select.disabled).toBe(false);

    // 1手進んだ状態での確認ダイアログ（新規対局）でもロックされる
    fireEvent.click(screen.getByRole('button', { name: '新規対局' }));
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(select.disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'キャンセル' }));
    expect(select.disabled).toBe(false);

    // 非同期ファイル保存（saveTextFile）処理中はロックされ、完了後に解除される
    fireEvent.click(screen.getByRole('button', { name: '棋譜保存' }));
    expect(select.disabled).toBe(true);
    resolveSave?.('C:\\games\\theme-test.kif');
    await waitFor(() => {
      expect(select.disabled).toBe(false);
    });

    // 非同期ファイル読込（openTextFile）処理中もロックされ、完了後に解除される
    fireEvent.click(screen.getByRole('button', { name: '開く' }));
    expect(select.disabled).toBe(true);
    resolveOpen?.(null);
    await waitFor(() => {
      expect(select.disabled).toBe(false);
    });
  });
});
