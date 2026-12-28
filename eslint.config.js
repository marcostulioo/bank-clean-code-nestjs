import js from '@eslint/js';
import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';

const message = 'Read configuration through src/shared/config, not process.env.';
const envBan = { object: 'process', property: 'env', message };
// no-restricted-properties only sees a bare `process`; these cover `globalThis.process.env`.
const globalEnvSelectors = [
  "MemberExpression[property.name='env'][object.type='MemberExpression'][object.property.name='process']",
  "MemberExpression[property.value='env'][object.type='MemberExpression'][object.property.value='process']",
  "MemberExpression[property.name='env'][object.type='MemberExpression'][object.property.value='process']",
  "VariableDeclarator[init.type='MemberExpression'][init.property.name='process'] > ObjectPattern > Property[key.name='env']",
].map((selector) => ({ selector, message }));
const envImports = ['node:process', 'process'].map((name) => ({
  name,
  importNames: ['env'],
  message,
}));

export default defineConfig(
  {
    ignores: [
      'src/generated/**',
      'dist/**',
      'coverage/**',
      'reports/**',
      '.stryker-tmp/**',
      'test/arch/fixtures/**',
    ],
  },
  js.configs.recommended,
  tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    // Inline directives could silence any rule below, so they are not honoured at all.
    linterOptions: { noInlineConfig: true },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      // Nest modules are empty classes carrying a decorator.
      '@typescript-eslint/no-extraneous-class': ['error', { allowWithDecorator: true }],
      // Nest declares its option bags (NestApplicationContextOptions) as classes; literals are the idiom.
      '@typescript-eslint/no-unsafe-class-instance-assignment': 'off',
      'no-restricted-properties': ['error', envBan],
      'no-restricted-syntax': ['error', ...globalEnvSelectors],
      'no-restricted-imports': ['error', { paths: envImports }],
    },
  },
  {
    files: ['src/shared/config/**', 'test/support/**'],
    rules: {
      'no-restricted-properties': 'off',
      'no-restricted-syntax': 'off',
      'no-restricted-imports': 'off',
    },
  },
  {
    files: ['**/*.{js,cjs}'],
    extends: [tseslint.configs.disableTypeChecked],
    languageOptions: { sourceType: 'commonjs', globals: { module: 'writable' } },
  },
  {
    // Standalone Node scripts sit outside tsconfig, so they cannot be type-checked by the project service.
    files: ['scripts/**/*.mjs'],
    extends: [tseslint.configs.disableTypeChecked],
    languageOptions: { sourceType: 'module', globals: { console: 'readonly', URL: 'readonly' } },
  },
  {
    files: ['eslint.config.js'],
    languageOptions: { sourceType: 'module' },
  },
);
