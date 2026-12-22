import ts from 'typescript-eslint'
export default ts.config(
  {
    ignores: [
      '**/dist/**',
      'node_modules/**',
      '.agent-reach/**',
      '.superpowers/**',
      '.pnpm-store/**',
      'data/**',
      'test-results/**',
      'playwright-report/**',
    ],
  },
  ...ts.configs.recommended,
  { rules: { '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }] } },
)
