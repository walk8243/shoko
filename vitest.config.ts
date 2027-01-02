import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defaultExclude, defineConfig } from 'vitest/config';

const NODE_TEST_INCLUDE = [
  'src/shogi/**/*.{test,spec}.ts',
  'src/projectMetadata.test.ts',
  'src/styles/styles.test.ts',
  'src/versionBump.test.ts',
  'src/releaseNotes.test.ts',
];

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: 'node',
          environment: 'node',
          include: NODE_TEST_INCLUDE,
        },
      },
      {
        extends: true,
        test: {
          name: 'happy-dom',
          environment: 'happy-dom',
          include: ['src/**/*.{test,spec}.{ts,tsx}'],
          exclude: [...defaultExclude, ...NODE_TEST_INCLUDE],
        },
      },
    ],
  },
});
