import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import tseslint from 'typescript-eslint'

export default [
  { ignores: ['design/**', 'dist/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  { files: ['scripts/{doctor,workers,postgres-readiness,worker-config,worker-config.smoke,hosted-acceptance,release-environment,release-environment.smoke}.mjs'], languageOptions: { globals: globals.node } },
  { files: ['scripts/browser-smoke.mjs'], languageOptions: { globals: { ...globals.node, ...globals.browser } } },
  { files: ['workers/**/*.ts'], languageOptions: { globals: globals.node } },
  { files: ['supabase/functions/**/*.ts'], languageOptions: { globals: { ...globals.browser, Deno: 'readonly' } } },
  {
    files: ['src/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
    plugins: { 'react-hooks': reactHooks },
    rules: reactHooks.configs.recommended.rules,
  },
]
