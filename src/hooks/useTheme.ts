import { useCallback, useEffect, useState } from 'react';
import {
  applyThemeToDocument,
  DEFAULT_THEME_ID,
  isThemeId,
  loadStoredTheme,
  saveStoredTheme,
  type ThemeId,
} from '@/services/theme';

export interface UseThemeResult {
  readonly themeId: ThemeId;
  readonly handleThemeChange: (nextValue: string) => void;
}

export function useTheme(): UseThemeResult {
  const [themeId, setThemeId] = useState<ThemeId>(() => {
    const initial = loadStoredTheme();
    applyThemeToDocument(initial);
    return initial;
  });

  useEffect(() => {
    applyThemeToDocument(themeId);
  }, [themeId]);

  const handleThemeChange = useCallback((nextValue: string) => {
    const resolved = isThemeId(nextValue) ? nextValue : DEFAULT_THEME_ID;
    setThemeId(resolved);
    applyThemeToDocument(resolved);
    saveStoredTheme(resolved);
  }, []);

  return {
    themeId,
    handleThemeChange,
  };
}
