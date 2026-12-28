import { resolve } from 'node:path';
import { cruise, type ICruiseResult } from 'dependency-cruiser';
import extractDepcruiseConfig from 'dependency-cruiser/config-utl/extract-depcruise-config';
import { describe, expect, it } from 'vitest';

const root = resolve(import.meta.dirname, '../..');
const fixtures = resolve(import.meta.dirname, 'fixtures');
const configPath = resolve(root, '.dependency-cruiser.cjs');

async function violationsIn(baseDir: string): Promise<string[]> {
  const config = await extractDepcruiseConfig(configPath);
  const result = await cruise(['src'], {
    ...config.options,
    ruleSet: config,
    validate: true,
    baseDir,
    tsConfig: { fileName: resolve(root, 'tsconfig.json') },
  });
  const output = result.output as ICruiseResult;
  return output.summary.violations.map((violation) => violation.rule.name);
}

describe('architecture boundaries', () => {
  it.each([
    'domain-is-pure',
    'domain-no-npm',
    'application-is-framework-free',
    'http-not-infra',
    'infra-not-http',
    'modules-only-through-index',
    'no-circular',
  ])('reports %s on a fixture that breaks it', async (rule) => {
    const names = await violationsIn(resolve(fixtures, rule));
    expect(new Set(names)).toEqual(new Set([rule]));
  });

  it('lets a module reach another one through its index', async () => {
    expect(await violationsIn(resolve(fixtures, 'through-index-is-allowed'))).toEqual([]);
  });

  it('finds no violation in the real source', async () => {
    expect(await violationsIn(root)).toEqual([]);
  });
});
