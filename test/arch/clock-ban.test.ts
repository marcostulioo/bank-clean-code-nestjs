import { resolve } from 'node:path';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

const root = resolve(import.meta.dirname, '../..');
const PROBES = [
  'src/modules/probe/domain/now.ts',
  'src/modules/probe/application/now.ts',
  'src/shared/domain/now.ts',
  'src/shared/application/now.ts',
  'src/shared/nest/now.ts',
];
const eslint = new ESLint({
  cwd: root,
  overrideConfig: {
    languageOptions: {
      parserOptions: {
        projectService: { allowDefaultProject: PROBES },
        tsconfigRootDir: root,
      },
    },
  },
});

async function messagesFor(filePath: string, code: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: resolve(root, filePath) });
  return (result?.messages ?? []).map((message) => message.message);
}

const [domain, application, sharedDomain, sharedApplication, adapter] = PROBES as [
  string,
  string,
  string,
  string,
  string,
];

describe('clock ban', () => {
  it.each([
    ['new Date()', 'export const now = new Date();\n', 'new Date()'],
    ['Date.now()', 'export const now = Date.now();\n', 'Date.now()'],
  ])('rejects %s in domain and application code', async (_name, code, shown) => {
    for (const path of [domain, application, sharedDomain, sharedApplication]) {
      expect(await messagesFor(path, code), path).toEqual([
        expect.stringContaining(`not ${shown}`),
      ]);
    }
  });

  it('allows a date built from a value, and the system clock outside the layers', async () => {
    expect(
      await messagesFor(domain, 'export const later = (at: Date) => new Date(at.getTime() + 1);\n'),
    ).toEqual([]);
    expect(await messagesFor(adapter, 'export const now = new Date();\n')).toEqual([]);
  });

  it('keeps the process.env ban in those layers', async () => {
    expect(
      await messagesFor(domain, 'export const port = globalThis.process.env["PORT"];\n'),
    ).toEqual([expect.stringContaining('process.env')]);
  });
});
