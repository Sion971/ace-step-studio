// The React hooks rules: a hook called conditionally, or an effect or callback that misses something it reads, is an
// error. An effect that runs on purpose on part of what it reads says why, on an eslint-disable line above its list.
// A promise left floating is an error too (typed rule, hence projectService): a rejection nobody catches surfaces as
// an unhandled error. A call whose function catches its own errors is marked `void`; one that can fail gets a catch.
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';

export default [
  { ignores: ['node_modules/**', 'dist/**', 'server/dist/**', 'server/scripts/**', 'server/src/scripts/**', 'server/audio-editor/**', 'server/public/**', 'server/data/**', 'audiomass-editor/**', 'e2e/**', 'data/**'] },
  {
    files: ['**/*.ts', '**/*.tsx'],
    languageOptions: { parser: tseslint.parser, parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
    plugins: { 'react-hooks': reactHooks, '@typescript-eslint': tseslint.plugin },
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'error',
      '@typescript-eslint/no-floating-promises': 'error',
    },
  },
];
