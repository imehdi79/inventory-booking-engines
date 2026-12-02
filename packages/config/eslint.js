import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

/**
 * ESLint 9 flat config factory.
 * @param {{ tsconfigRootDir: string; react?: boolean }} opts
 */
export function createConfig({ tsconfigRootDir, react = false }) {
  return tseslint.config(
    {
      ignores: [
        'dist',
        'coverage',
        'drizzle',
        'public/mockServiceWorker.js',
        '*.config.js',
        '*.config.cjs',
        '**/*.mjs',
      ],
    },
    js.configs.recommended,
    ...tseslint.configs.recommendedTypeChecked,
    {
      languageOptions: {
        globals: react ? globals.browser : globals.node,
        parserOptions: { projectService: true, tsconfigRootDir },
      },
      rules: {
        '@typescript-eslint/no-explicit-any': 'error',
        '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      },
    },
    ...(react
      ? [
          {
            files: ['**/*.{ts,tsx}'],
            plugins: { 'react-hooks': reactHooks },
            rules: reactHooks.configs.recommended.rules,
          },
        ]
      : []),
  );
}
