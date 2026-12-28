import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(import.meta.dirname, '../..');
const MAX_AGENTS_LINES = 80;

const SKILLS = join(root, '.claude/skills');
const FILE = /^[\w.@/-]*[\w-]\.(ts|js|cjs|mjs|json|md|yaml|yml|sh|sql|prisma|toml|example)$/;
// A pattern or a file the recipe tells the reader to create is written with one of these.
const PLACEHOLDER = /[<>{}*…]/;

/** Every word inside backticks, which is where a path or command is written. */
function codeWords(text: string): string[] {
  const spans = [...text.matchAll(/`([^`\n]+)`/g)].map((match) => match[1] ?? '');
  const blocks = [...text.matchAll(/```[^\n]*\n([\s\S]*?)```/g)].map((match) => match[1] ?? '');
  return [...spans, ...blocks].flatMap((span) => span.split(/\s+/)).filter(Boolean);
}

/** The files and folders the text names that are not on disk, and the npm scripts that do not exist. */
function brokenReferences(
  text: string,
  scripts: readonly string[],
  exists: (path: string) => boolean,
): string[] {
  const missing = codeWords(text)
    .map((word) => word.replace(/[,.;:]+$/, ''))
    .filter((word) => !word.startsWith('/') && !word.startsWith('http') && !PLACEHOLDER.test(word))
    .filter((word) => word.includes('/') || FILE.test(word))
    .filter((word) => /^[\w.@/-]+$/.test(word) && !exists(word));
  const unknownScripts = [...text.matchAll(/npm run ([\w:-]+)/g)]
    .map((match) => match[1] ?? '')
    .filter((name) => !scripts.includes(name))
    .map((name) => `npm run ${name}`);
  return [...new Set([...missing, ...unknownScripts])];
}

const packageJson = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
  scripts: Record<string, string>;
};
const scripts = Object.keys(packageJson.scripts);
const onDisk = (path: string): boolean => existsSync(join(root, path));

const documents = [
  'AGENTS.md',
  ...(existsSync(SKILLS)
    ? readdirSync(SKILLS).map((name) => `.claude/skills/${name}/SKILL.md`)
    : []),
];

describe('agent documents', () => {
  it('finds a file and a script that do not exist', () => {
    const text = [
      'Edit `src/modules/nope/nope.ts` and `README.md`, then run `npm run nope`.',
      'Create `src/modules/<name>/index.ts` and run `npm run verify`.',
      '```',
      'npm run verify:fast && npm run test:nothing',
      '```',
    ].join('\n');

    expect(brokenReferences(text, scripts, onDisk)).toEqual([
      'src/modules/nope/nope.ts',
      'npm run nope',
      'npm run test:nothing',
    ]);
  });

  it.each(documents)('%s names only files and npm scripts that exist', (path) => {
    expect(brokenReferences(readFileSync(join(root, path), 'utf8'), scripts, onDisk)).toEqual([]);
  });

  it('keeps AGENTS.md within the line limit, with CLAUDE.md importing it', () => {
    const lines = readFileSync(join(root, 'AGENTS.md'), 'utf8').trimEnd().split('\n');
    expect(lines.length).toBeLessThanOrEqual(MAX_AGENTS_LINES);
    expect(readFileSync(join(root, 'CLAUDE.md'), 'utf8').trim()).toBe('@AGENTS.md');
  });

  it('gives every recipe a name that is its folder and a description', () => {
    const folders = existsSync(SKILLS) ? readdirSync(SKILLS) : [];
    expect(folders.length).toBeGreaterThan(0);
    for (const folder of folders) {
      const text = readFileSync(join(SKILLS, folder, 'SKILL.md'), 'utf8');
      const front = /^---\n([\s\S]*?)\n---\n/.exec(text)?.[1] ?? '';
      expect(front, folder).toMatch(new RegExp(`^name: ${folder}$`, 'm'));
      // Angle brackets in a description are shown escaped, so they are left out.
      expect(front, folder).toMatch(/^description: [^<>\n]{40,}$/m);
    }
  });

  it('lists every recipe in AGENTS.md', () => {
    const agents = readFileSync(join(root, 'AGENTS.md'), 'utf8');
    for (const folder of existsSync(SKILLS) ? readdirSync(SKILLS) : []) {
      expect(agents).toContain(`.claude/skills/${folder}/SKILL.md`);
    }
  });
});
