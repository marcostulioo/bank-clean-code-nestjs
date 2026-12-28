import { resolve } from 'node:path';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

const root = resolve(import.meta.dirname, '../..');
// Only the two probe paths are given a default project; every other file keeps the real setup.
const eslint = new ESLint({
  cwd: root,
  overrideConfig: {
    languageOptions: {
      parserOptions: {
        projectService: {
          allowDefaultProject: ['src/modules/probe/domain/env.ts', 'src/shared/config/env.ts'],
        },
        tsconfigRootDir: root,
      },
    },
  },
});

async function messagesFor(filePath: string, code: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: resolve(root, filePath) });
  return (result?.messages ?? []).map((message) => message.message);
}

const outside = 'src/modules/probe/domain/env.ts';
const bannedForms = {
  'process.env': 'export const port = process.env.PORT;\n',
  "process['env']": "export const port = process['env']['PORT'];\n",
  'named import from node:process':
    "import { env } from 'node:process';\nexport const port = env['PORT'];\n",
  'named import from process': "import { env } from 'process';\nexport const port = env['PORT'];\n",
  'default import then .env':
    "import process from 'node:process';\nexport const port = process.env['PORT'];\n",
  'namespace import':
    "import * as proc from 'node:process';\nexport const port = proc.env['PORT'];\n",
  'destructuring process': "const { env } = process;\nexport const port = env['PORT'];\n",
  'globalThis.process.env': "export const port = globalThis.process.env['PORT'];\n",
  "globalThis['process']['env']": "export const port = globalThis['process']['env']['PORT'];\n",
  'destructuring globalThis.process':
    "const { env } = globalThis.process;\nexport const port = env['PORT'];\n",
};

describe('process.env ban', () => {
  it.each(Object.entries(bannedForms))(
    'rejects %s outside src/shared/config',
    async (_name, code) => {
      const messages = await messagesFor(outside, code);
      expect(messages).toEqual([
        expect.stringContaining('Read configuration through src/shared/config, not process.env.'),
      ]);
    },
  );

  it.each(Object.entries(bannedForms))(
    'allows %s inside src/shared/config',
    async (_name, code) => {
      expect(await messagesFor('src/shared/config/env.ts', code)).toEqual([]);
    },
  );
});
