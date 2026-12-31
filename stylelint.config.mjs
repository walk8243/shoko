const BEM_CLASS_PATTERN =
  '^[a-z][a-z0-9]*(?:-[a-z0-9]+)*(?:__[a-z0-9]+(?:-[a-z0-9]+)*)?(?:--[a-z0-9]+(?:-[a-z0-9]+)*)?$';

/** @type {import('stylelint').Config} */
export default {
  extends: ['stylelint-config-standard-scss'],
  rules: {
    'at-rule-disallowed-list': [/^import$/i],
    'media-feature-range-notation': 'prefix',
    // Sass の `&__element` / `&--modifier` ネスト展開後のクラス名も検証するため scss/selector-class-pattern を使用する
    'selector-class-pattern': null,
    'scss/selector-class-pattern': [
      BEM_CLASS_PATTERN,
      {
        resolveNestedSelectors: true,
        message: (selector) =>
          `Expected class selector "${selector}" to follow BEM (block__element--modifier)`,
      },
    ],
  },
};
