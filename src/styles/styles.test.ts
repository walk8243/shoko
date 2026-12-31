import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as prettier from 'prettier';
import * as sass from 'sass-embedded';
import stylelint from 'stylelint';
import { describe, expect, it } from 'vitest';

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(TEST_DIR, '..', '..');
const SRC_DIR = path.join(ROOT_DIR, 'src');

const EXPECTED_SCSS_FILES = [
  'src/index.scss',
  'src/styles/_variables.scss',
  'src/styles/_mixins.scss',
  'src/styles/_theme.scss',
  'src/components/ShogiBoard.scss',
  'src/components/ShogiPiece.scss',
  'src/components/PieceStand.scss',
  'src/components/KifuPanel.scss',
  'src/components/PromotionDialog.scss',
  'src/components/ConfirmDialog.scss',
] as const;

const ENTRY_SCSS_FILES = [
  'src/index.scss',
  'src/components/ShogiBoard.scss',
  'src/components/ShogiPiece.scss',
  'src/components/PieceStand.scss',
  'src/components/KifuPanel.scss',
  'src/components/PromotionDialog.scss',
  'src/components/ConfirmDialog.scss',
] as const;

interface PackageJsonShape {
  readonly devDependencies?: Readonly<Record<string, string>>;
  readonly scripts?: Readonly<Record<string, string>>;
}

interface BiomeConfigShape {
  readonly files?: {
    readonly includes?: readonly string[];
  };
}

function collectFilesRecursively(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFilesRecursively(fullPath));
    } else if (entry.isFile()) {
      results.push(fullPath);
    }
  }
  return results;
}

function toPosixRelative(filePath: string): string {
  return path.relative(ROOT_DIR, filePath).split(path.sep).join('/');
}

function stripSassComments(source: string): string {
  let result = '';
  let i = 0;
  let activeQuote: '"' | "'" | null = null;

  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];

    if (activeQuote !== null) {
      result += ch;
      if (ch === '\\' && next !== undefined) {
        result += next;
        i += 2;
        continue;
      }
      if (ch === activeQuote) {
        activeQuote = null;
      }
      i += 1;
      continue;
    }

    if (ch === '"' || ch === "'") {
      activeQuote = ch;
      result += ch;
      i += 1;
      continue;
    }

    if (ch === '/' && next === '/') {
      while (i < source.length && source[i] !== '\n') {
        i += 1;
      }
      continue;
    }

    if (ch === '/' && next === '*') {
      i += 2;
      while (
        i < source.length &&
        !(source[i] === '*' && source[i + 1] === '/')
      ) {
        if (source[i] === '\n') {
          result += '\n';
        }
        i += 1;
      }
      i += 2;
      continue;
    }

    result += ch;
    i += 1;
  }

  return result;
}

function hasDeprecatedAtImport(source: string): boolean {
  const withoutComments = stripSassComments(source);
  return /(^|[^\w-])@import\b/im.test(withoutComments);
}

function compileScssWithoutWarnings(relativePath: string): string {
  const warnings: string[] = [];
  const debugMessages: string[] = [];
  const fullPath = path.join(ROOT_DIR, relativePath);

  const result = sass.compile(fullPath, {
    style: 'expanded',
    logger: {
      warn(message) {
        warnings.push(message);
      },
      debug(message) {
        debugMessages.push(message);
      },
    },
  });

  expect(warnings, `Sass warnings in ${relativePath}`).toEqual([]);
  expect(debugMessages, `Sass debug logs in ${relativePath}`).toEqual([]);
  return result.css;
}

function extractCssRuleBlock(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`(^|\\n)${escaped}\\s*\\{([^}]*)\\}`);
  const match = pattern.exec(css);
  if (match?.[2] === undefined) {
    throw new Error(`Rule block not found for selector "${selector}"`);
  }
  return match[2];
}

describe('SCSS 移行構成とコンパイル整合性', () => {
  it('src/ 配下に旧 .css ファイルが残存せず、想定の全 .scss ファイルが存在する', () => {
    const allFiles = collectFilesRecursively(SRC_DIR).map(toPosixRelative);
    const cssFiles = allFiles.filter((file) => file.endsWith('.css')).sort();
    const scssFiles = allFiles.filter((file) => file.endsWith('.scss')).sort();

    expect(cssFiles).toEqual([]);
    expect(scssFiles).toEqual([...EXPECTED_SCSS_FILES].sort());
  });

  it('全 .scss ファイルで非推奨の @import が使用されていない', () => {
    for (const relativePath of EXPECTED_SCSS_FILES) {
      const content = fs.readFileSync(
        path.join(ROOT_DIR, relativePath),
        'utf8',
      );
      expect(
        hasDeprecatedAtImport(content),
        `${relativePath} should not contain deprecated @import`,
      ).toBe(false);
    }
  });

  it('hasDeprecatedAtImport がコメント言及を許容しつつ実 @import 文を検出する', () => {
    expect(
      hasDeprecatedAtImport(
        `// @import ではなく @use を使用する\n/* @import "old"; */\n@use './styles/theme';\n`,
      ),
    ).toBe(false);
    expect(hasDeprecatedAtImport(`@import './styles/theme';\n`)).toBe(true);
    expect(hasDeprecatedAtImport(`  @import "foo.scss";`)).toBe(true);
    expect(hasDeprecatedAtImport(`@IMPORT "foo.scss";`)).toBe(true);
  });

  it('package.json に SCSS 用ツールが登録・統合され、biome.json で .scss が除外されている', () => {
    const packageJson = JSON.parse(
      fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'),
    ) as PackageJsonShape;
    expect(packageJson.devDependencies?.['sass-embedded']).toBeDefined();
    expect(packageJson.devDependencies?.['stylelint']).toBeDefined();
    expect(
      packageJson.devDependencies?.['stylelint-config-standard-scss'],
    ).toBeDefined();
    expect(packageJson.devDependencies?.['prettier']).toBeDefined();

    expect(packageJson.scripts?.['lint:scss']).toContain('stylelint');
    expect(packageJson.scripts?.['lint:scss:fix']).toContain('stylelint');
    expect(packageJson.scripts?.['format:scss']).toContain('prettier');
    expect(packageJson.scripts?.['format:scss:check']).toContain('prettier');
    expect(packageJson.scripts?.['lint']).toContain('lint:scss');
    expect(packageJson.scripts?.['format']).toContain('format:scss');
    expect(packageJson.scripts?.['format:check']).toContain(
      'format:scss:check',
    );
    expect(packageJson.scripts?.['check']).toContain('lint:scss');
    expect(packageJson.scripts?.['check']).toContain('format:scss:check');
    expect(packageJson.scripts?.['check:fix']).toContain('lint:scss:fix');
    expect(packageJson.scripts?.['check:fix']).toContain('format:scss');

    const biomeConfig = JSON.parse(
      fs.readFileSync(path.join(ROOT_DIR, 'biome.json'), 'utf8'),
    ) as BiomeConfigShape;
    expect(biomeConfig.files?.includes).toContain('!**/*.scss');
  });

  it('.prettierignore が .scss のみを許可し Biome 管理対象および除外ディレクトリを無視している', async () => {
    const ignorePath = path.join(ROOT_DIR, '.prettierignore');

    for (const scssPath of [
      'src/index.scss',
      'src/styles/_variables.scss',
      'src/components/ShogiBoard.scss',
    ]) {
      const info = await prettier.getFileInfo(path.join(ROOT_DIR, scssPath), {
        ignorePath,
      });
      expect(info.ignored, `${scssPath} should not be ignored`).toBe(false);
    }

    for (const ignoredPath of [
      'src/App.tsx',
      'package.json',
      'biome.json',
      '.prettierrc.json',
      'stylelint.config.mjs',
      'README.md',
      'index.html',
      'node_modules/pkg/example.scss',
      'dist/example.scss',
      'src-tauri/example.scss',
      '.agents/example.scss',
      '.git/example.scss',
    ]) {
      const info = await prettier.getFileInfo(
        path.join(ROOT_DIR, ignoredPath),
        { ignorePath },
      );
      expect(info.ignored, `${ignoredPath} should be ignored`).toBe(true);
    }
  });

  it('全 .scss ファイルが Stylelint と Prettier をエラー・警告ゼロで通過する', async () => {
    const lintResult = await stylelint.lint({
      cwd: ROOT_DIR,
      files: 'src/**/*.scss',
    });
    expect(lintResult.errored).toBe(false);
    for (const result of lintResult.results) {
      expect(
        result.warnings,
        `Stylelint warnings in ${result.source ?? 'unknown'}`,
      ).toEqual([]);
    }

    for (const relativePath of EXPECTED_SCSS_FILES) {
      const filepath = path.join(ROOT_DIR, relativePath);
      const content = fs.readFileSync(filepath, 'utf8');
      const config = await prettier.resolveConfig(filepath);
      const isFormatted = await prettier.check(content, {
        ...config,
        filepath,
      });
      expect(isFormatted, `${relativePath} should be Prettier-formatted`).toBe(
        true,
      );
    }
  });

  it('Stylelint が非推奨 @import や BEM 規約外クラス名（ネスト展開後を含む）を検出し、Prettier が未整形 SCSS を検出する', async () => {
    for (const importCode of [
      '@import "./variables";\n',
      '@IMPORT "./variables";\n',
    ]) {
      const importResult = await stylelint.lint({
        cwd: ROOT_DIR,
        code: importCode,
        codeFilename: path.join(SRC_DIR, 'bad-import.scss'),
      });
      expect(importResult.errored).toBe(true);
      expect(
        importResult.results.flatMap((result) =>
          result.warnings.map((warning) => warning.rule),
        ),
      ).toContain('at-rule-disallowed-list');
    }

    for (const invalidClassCode of [
      '.invalidCamelCase {\n  color: red;\n}\n',
      '.valid-block {\n  &__invalidCamel {\n    color: red;\n  }\n}\n',
      '.valid-block {\n  &__elem-one {\n    &__elem-two {\n      color: red;\n    }\n  }\n}\n',
    ]) {
      const classPatternResult = await stylelint.lint({
        cwd: ROOT_DIR,
        code: invalidClassCode,
        codeFilename: path.join(SRC_DIR, 'bad-class.scss'),
      });
      expect(classPatternResult.errored).toBe(true);
      expect(
        classPatternResult.results.flatMap((result) =>
          result.warnings.map((warning) => warning.rule),
        ),
      ).toContain('scss/selector-class-pattern');
    }

    const samplePath = path.join(SRC_DIR, 'index.scss');
    const config = await prettier.resolveConfig(samplePath);
    const isFormatted = await prettier.check(
      '.app-shell{display:flex;   color:red;}',
      {
        ...config,
        filepath: samplePath,
      },
    );
    expect(isFormatted).toBe(false);
  });

  it('全エントリ .scss が警告なしでコンパイルされ、主要 BEM セレクタ・4 テーマ・レスポンシブ定義を保持している', () => {
    const compiled = new Map<string, string>();
    for (const entry of ENTRY_SCSS_FILES) {
      compiled.set(entry, compileScssWithoutWarnings(entry));
    }

    const indexCss = compiled.get('src/index.scss') ?? '';
    for (const token of [
      ':root[data-theme=kaya]',
      ':root[data-theme=shiraki]',
      ':root[data-theme=dark]',
      ':root[data-theme=green]',
      '--shogi-font-piece: "Yu Mincho"',
      '.app-shell',
      '.app-header__left',
      '.app-theme-select',
      '.app-button--danger',
      '.file-notice--error',
      '.game-arena',
      '@media (max-width: 1080px)',
      '@media (max-width: 820px)',
    ]) {
      expect(indexCss, `index.scss should include ${token}`).toContain(token);
    }
    const themeSelectBlock = extractCssRuleBlock(indexCss, '.app-theme-select');
    expect(themeSelectBlock).toContain('background-color:');
    expect(themeSelectBlock).not.toMatch(/(^|[\s;])background\s*:/);
    const gameArenaCss = indexCss.slice(indexCss.indexOf('.game-arena'));
    expect(gameArenaCss.indexOf('@media (max-width: 1080px)')).toBeGreaterThan(
      -1,
    );
    expect(gameArenaCss.indexOf('@media (max-width: 1080px)')).toBeLessThan(
      gameArenaCss.indexOf('@media (max-width: 820px)'),
    );

    const boardCss = compiled.get('src/components/ShogiBoard.scss') ?? '';
    for (const token of [
      '.shogi-board-frame',
      '.shogi-board__files',
      '.shogi-board__cell',
      '.shogi-board__cell--legal-target:not(.shogi-board__cell--capture-target)::after',
      '.shogi-board-frame:not(.shogi-board-frame--flipped)',
      '.shogi-board-frame--flipped .shogi-board__cell[data-rank="1"]',
    ]) {
      expect(boardCss, `ShogiBoard.scss should include ${token}`).toContain(
        token,
      );
    }
    expect(boardCss).not.toContain('.shogi-board-frame__');
    expect(boardCss.indexOf('@media (max-width: 1080px)')).toBeLessThan(
      boardCss.indexOf('@media (max-width: 820px)'),
    );

    const pieceCss = compiled.get('src/components/ShogiPiece.scss') ?? '';
    for (const size of ['xl', 'lg', 'md', 'sm', 'xs']) {
      expect(pieceCss).toContain(`.shogi-piece--size-${size}`);
    }
    expect(pieceCss).toContain('.shogi-piece--inverted .shogi-piece__svg');
    expect(pieceCss).toContain('.shogi-piece--promoted .shogi-piece__label');

    const standCss = compiled.get('src/components/PieceStand.scss') ?? '';
    expect(standCss).toContain('.piece-stand--active');
    expect(standCss).toContain('.piece-stand__button--selected');
    expect(standCss).toContain(
      '.piece-stand__button:not(:disabled, .piece-stand__button--selected):hover',
    );
    // 同詳細度の .piece-stand--top / --bottom より後にモバイル @media の .piece-stand (align-self: center) が出力されること
    const standTopIndex = standCss.indexOf('.piece-stand--top');
    const standBottomIndex = standCss.indexOf('.piece-stand--bottom');
    const standMobileMediaIndex = standCss.indexOf('@media (max-width: 820px)');
    expect(standTopIndex).toBeGreaterThan(-1);
    expect(standBottomIndex).toBeGreaterThan(-1);
    expect(standMobileMediaIndex).toBeGreaterThan(standTopIndex);
    expect(standMobileMediaIndex).toBeGreaterThan(standBottomIndex);

    const kifuCss = compiled.get('src/components/KifuPanel.scss') ?? '';
    expect(kifuCss).toContain('.kifu-panel__row--active');
    expect(kifuCss).toContain(
      '.kifu-panel__row:not(:disabled, .kifu-panel__row--active):hover',
    );

    const promotionCss =
      compiled.get('src/components/PromotionDialog.scss') ?? '';
    expect(promotionCss).toContain('.promotion-dialog');
    expect(promotionCss).toContain('.promotion-dialog__backdrop');

    const confirmCss = compiled.get('src/components/ConfirmDialog.scss') ?? '';
    expect(confirmCss).toContain('.confirm-dialog');
    expect(confirmCss).toContain('.confirm-dialog__backdrop');
  });
});
