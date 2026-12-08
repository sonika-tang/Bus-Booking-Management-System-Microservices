'use strict';
// ESLint rules for every service and script. Run from the repo root or inside a service: npm run lint

const js = require('@eslint/js');
const globals = require('globals');

module.exports = [
  // The frontend has its own lint and format setup, so the root config skips it.
  { ignores: ['**/coverage/', 'frontend/**'] },
  js.configs.recommended,
  {
    files: ['**/*.js'],
    languageOptions: { ecmaVersion: 2024, sourceType: 'commonjs', globals: globals.node },
    // Prefix an intentionally unused argument with _ (e.g. _req).
    rules: { 'no-unused-vars': ['error', { argsIgnorePattern: '^_' }] },
  },
  {
    files: ['services/*/tests/**/*.js'],
    languageOptions: { globals: globals.jest },
  },
];
