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
    ['domain-is-pure', 'domain-is-pure'],
    ['domain-no-npm', 'domain-no-npm'],
    ['domain-no-core', 'domain-no-npm'],
    ['application-is-framework-free', 'application-is-framework-free'],
    ['application-not-other-index', 'application-is-framework-free'],
    ['contract-is-framework-free', 'contract-is-framework-free'],
    ['http-not-infra', 'http-not-infra'],
    ['infra-not-http', 'infra-not-http'],
    ['http-not-database', 'database-only-from-infra'],
    ['http-not-generated-client', 'database-only-from-infra'],
    ['module-root-not-database', 'database-only-from-infra'],
    ['modules-only-through-public-files', 'modules-only-through-public-files'],
    ['shared-domain-is-pure', 'shared-domain-is-pure'],
    ['shared-application-is-framework-free', 'shared-application-is-framework-free'],
    ['shared-application-not-core', 'shared-application-is-framework-free'],
    ['application-not-core', 'application-is-framework-free'],
    ['application-dynamic-import', 'application-is-framework-free'],
    ['domain-type-import', 'domain-is-pure'],
    ['domain-core-unprefixed', 'domain-no-npm'],
    ['unresolved-import', 'not-to-unresolvable'],
    ['app-only-through-public-files', 'app-only-through-public-files'],
    ['module-layout-importing', 'module-layout-importing'],
    ['module-layout-imported', 'module-layout-imported'],
    ['module-layout-orphan', 'module-layout-orphan'],
    ['shared-not-modules', 'shared-not-modules'],
    ['no-circular', 'no-circular'],
  ])('fixture %s reports only %s', async (fixture, rule) => {
    const names = await violationsIn(resolve(fixtures, fixture));
    expect(new Set(names)).toEqual(new Set([rule]));
  });

  it.each([
    'http-uses-index-is-allowed',
    'application-uses-contract-is-allowed',
    'app-through-index-is-allowed',
    'infra-uses-database-is-allowed',
  ])('fixture %s is accepted', async (fixture) => {
    expect(await violationsIn(resolve(fixtures, fixture))).toEqual([]);
  });

  it('finds no violation in the real source', async () => {
    expect(await violationsIn(root)).toEqual([]);
  });
});
