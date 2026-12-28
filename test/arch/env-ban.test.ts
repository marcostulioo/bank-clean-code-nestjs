import { resolve } from 'node:path';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

const root = resolve(import.meta.dirname, '../..');
const snippet = "export const port = process.env['PORT'];\n";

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

async function messagesFor(filePath: string): Promise<string[]> {
  const [result] = await eslint.lintText(snippet, { filePath: resolve(root, filePath) });
  return (result?.messages ?? []).map((message) => message.message);
}

describe('process.env ban', () => {
  it('rejects process.env outside src/shared/config', async () => {
    const messages = await messagesFor('src/modules/probe/domain/env.ts');
    expect(messages).toEqual([
      expect.stringContaining('Read configuration through src/shared/config, not process.env.'),
    ]);
  });

  it('allows process.env inside src/shared/config', async () => {
    expect(await messagesFor('src/shared/config/env.ts')).toEqual([]);
  });
});
