module.exports = {
  root: true,
  env: {
    es2022: true,
    browser: true,
    node: true,
  },
  parserOptions: {
    ecmaVersion: 2022,
    sourceType: 'module',
    ecmaFeatures: {
      jsx: true,
    },
  },
  extends: ['eslint:recommended'],
  rules: {
    'no-shadow': 'error',
    'prefer-const': 'error',
    eqeqeq: ['error', 'always', { null: 'ignore' }],
  },
  ignorePatterns: ['node_modules/', 'dist/', 'scripts/last-seed.json', 'src/trust/trusted-root.js'],
  overrides: [
    {
      // Listed so that a plain `eslint .` also checks the scripts, the demo kit and this file.
      files: ['**/*.mjs', '**/*.cjs'],
    },
    {
      files: ['src/frontend/**/*.jsx'],
      plugins: ['react', 'react-hooks'],
      extends: [
        'plugin:react/recommended',
        'plugin:react/jsx-runtime',
        'plugin:react-hooks/recommended',
      ],
      settings: {
        react: {
          version: '18.2',
        },
      },
      rules: {
        'react/prop-types': 'off',
      },
    },
  ],
};
