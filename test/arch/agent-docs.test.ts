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

/**
 * The files and folders the text names that are not on disk, and the npm scripts that do not exist.
 * A path with a placeholder (`src/modules/<name>/index.ts`) is checked up to the folder before it.
 */
function brokenReferences(
  text: string,
  scripts: readonly string[],
  exists: (path: string) => boolean,
): string[] {
  const words = codeWords(text)
    .map((word) => word.replace(/[,.;:]+$/, ''))
    .filter((word) => !/^(\/|\.\/|http)/.test(word));
  const missing = words.flatMap((word) => {
    if (PLACEHOLDER.test(word)) {
      const before = word.slice(0, word.search(PLACEHOLDER));
      const folder = before.slice(0, before.lastIndexOf('/') + 1);
      return folder !== '' && /^[\w.@/-]+$/.test(folder) && !exists(folder) ? [word] : [];
    }
    const isPath = word.includes('/') || FILE.test(word);
    return isPath && /^[\w.@/-]+$/.test(word) && !exists(word) ? [word] : [];
  });
  const unknownScripts = [...text.matchAll(/npm run (?:--silent )?([\w:-]+)/g)]
    .map((match) => match[1] ?? '')
    .filter((name) => !scripts.includes(name))
    .map((name) => `npm run ${name}`);
  return [...new Set([...missing, ...unknownScripts])];
}

const SYMBOL = /^@?([A-Za-z_$][\w$]*)(?:\.([A-Za-z_$][\w$]*))?(?:\(.*\))?$/;

/**
 * Code symbols named in backticks (`UnitOfWork.run`, `@Public()`, `provideUseCase`) that no file of
 * `src` or `test` mentions. Plain lowercase words are prose, not symbols, and are skipped.
 */
function missingSymbols(text: string, known: ReadonlySet<string>): string[] {
  const spans = [...text.matchAll(/`([^`\n]+)`/g)].map((match) => (match[1] ?? '').trim());
  return [
    ...new Set(
      spans.flatMap((span) => {
        const match = SYMBOL.exec(span);
        if (match === null || !/[A-Z(@]/.test(span)) return [];
        const names = [match[1], match[2]].filter((name) => name !== undefined);
        return names.some((name) => !known.has(name)) ? [span] : [];
      }),
    ),
  ];
}

function sourceWords(): Set<string> {
  const words = new Set<string>();
  const visit = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== 'generated' && entry.name !== 'fixtures') visit(path);
      } else if (entry.name.endsWith('.ts')) {
        for (const word of readFileSync(path, 'utf8').match(/[A-Za-z_$][\w$]*/g) ?? [])
          words.add(word);
      }
    }
  };
  visit(join(root, 'src'));
  visit(join(root, 'test'));
  // Names that live outside the TypeScript code but that the recipes mention.
  for (const file of ['prisma/schema.prisma', '.env.example', 'compose.yaml', 'scripts/smoke.sh']) {
    for (const word of readFileSync(join(root, file), 'utf8').match(/[A-Za-z_$][\w$]*/g) ?? [])
      words.add(word);
  }
  return words;
}

const packageJson = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
  scripts: Record<string, string>;
};
const scripts = Object.keys(packageJson.scripts);
const onDisk = (path: string): boolean => existsSync(join(root, path));
const known = sourceWords();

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
      'Create `src/nowhere/<name>/index.ts` and `prisma/migrations/<timestamp>_<name>/migration.sql`.',
      '```',
      'npm run verify:fast && npm run test:nothing',
      '```',
    ].join('\n');

    expect(brokenReferences(text, scripts, onDisk)).toEqual([
      'src/modules/nope/nope.ts',
      'src/nowhere/<name>/index.ts',
      'npm run nope',
      'npm run test:nothing',
    ]);
  });

  it('finds a symbol that no file mentions', () => {
    const text = 'Use `UnitOfWork.run`, `@Public()`, `vanishedHelper(1)`, `Nope.run` and `prose`.';
    const mentioned = new Set(['UnitOfWork', 'run', 'Public']);

    expect(missingSymbols(text, mentioned)).toEqual(['vanishedHelper(1)', 'Nope.run']);
  });

  it.each(documents)('%s names only code symbols that exist', (path) => {
    expect(missingSymbols(readFileSync(join(root, path), 'utf8'), known)).toEqual([]);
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
