export type ThemeId = 'kaya' | 'shiraki' | 'dark' | 'green';

export interface ThemeOption {
  readonly id: ThemeId;
  readonly label: string;
}

export const DEFAULT_THEME_ID: ThemeId = 'kaya';
export const THEME_STORAGE_KEY = 'shoko:theme';

export const THEME_OPTIONS: readonly ThemeOption[] = [
  { id: 'kaya', label: '標準（榧）' },
  { id: 'shiraki', label: '淡色（白木）' },
  { id: 'dark', label: 'ダーク（黒檀）' },
  { id: 'green', label: '深緑（マット）' },
];

export interface ThemeStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function isThemeId(value: unknown): value is ThemeId {
  return (
    value === 'kaya' ||
    value === 'shiraki' ||
    value === 'dark' ||
    value === 'green'
  );
}

function resolveDefaultStorage(): ThemeStorageLike | null {
  if (typeof window === 'undefined') {
    return null;
  }
  try {
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

export function loadStoredTheme(storage?: ThemeStorageLike | null): ThemeId {
  try {
    const target = storage === undefined ? resolveDefaultStorage() : storage;
    if (target === null) {
      return DEFAULT_THEME_ID;
    }
    const stored = target.getItem(THEME_STORAGE_KEY);
    return isThemeId(stored) ? stored : DEFAULT_THEME_ID;
  } catch {
    return DEFAULT_THEME_ID;
  }
}

export function saveStoredTheme(
  themeId: ThemeId,
  storage?: ThemeStorageLike | null,
): void {
  try {
    const target = storage === undefined ? resolveDefaultStorage() : storage;
    if (target === null) {
      return;
    }
    target.setItem(THEME_STORAGE_KEY, themeId);
  } catch {
    // ストレージ無効環境や容量制限時はアプリの継続動作を優先し、書き込み失敗を無視する
  }
}

export function applyThemeToDocument(
  themeId: ThemeId,
  rootElement?: HTMLElement | null,
): void {
  const target =
    rootElement === undefined
      ? typeof document !== 'undefined'
        ? (document.documentElement ?? null)
        : null
      : rootElement;
  if (target === null) {
    return;
  }
  target.setAttribute('data-theme', themeId);
}
