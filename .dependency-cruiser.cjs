// Architecture rules for src/. $1 is the module name captured in `from.path`.
// test/arch/boundaries.test.ts proves each rule fires on a fixture that breaks it.
// A module folder holds only these. The module file name repeats the folder name; the named group
// (not a numbered backreference) survives dependency-cruiser joining pathNot entries into one regex.
const MODULE_LAYOUT = [
  '^src/modules/[^/]+/(domain|application|infra|http)/',
  '^src/modules/[^/]+/(index|contract)\\.ts$',
  '^src/modules/(?<module>[^/]+)/\\k<module>\\.module\\.ts$',
];

const NPM = [
  'npm',
  'npm-dev',
  'npm-optional',
  'npm-peer',
  'npm-bundled',
  'npm-no-pkg',
  'npm-unknown',
];

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'domain-is-pure',
      comment: 'A domain layer imports only its own domain and shared/domain.',
      severity: 'error',
      from: { path: '^src/modules/([^/]+)/domain/' },
      to: {
        dependencyTypes: ['local', 'aliased'],
        pathNot: ['^src/modules/$1/domain/', '^src/shared/domain/'],
      },
    },
    {
      name: 'domain-no-npm',
      comment:
        'Domain code has no third-party or Node core dependency: business rules outlive the stack and do no I/O.',
      severity: 'error',
      from: { path: '^src/modules/[^/]+/domain/' },
      to: { dependencyTypes: [...NPM, 'core'] },
    },
    {
      name: 'application-is-framework-free',
      comment:
        'Use cases import only domain and application (own module or shared) and the contract.ts of other modules. No Nest, Prisma or Zod.',
      severity: 'error',
      from: { path: '^src/modules/([^/]+)/application/' },
      to: {
        pathNot: [
          '^src/modules/$1/(domain|application)/',
          '^src/shared/(domain|application)/',
          '^src/modules/[^/]+/contract\\.ts$',
        ],
      },
    },
    {
      name: 'contract-is-framework-free',
      comment: 'contract.ts re-exports only from its own domain and application.',
      severity: 'error',
      from: { path: '^src/modules/([^/]+)/contract\\.ts$' },
      to: { pathNot: '^src/modules/$1/(domain|application)/' },
    },
    {
      name: 'shared-domain-is-pure',
      comment: 'shared/domain imports only shared/domain: no npm, no Node core, no other layer.',
      severity: 'error',
      from: { path: '^src/shared/domain/' },
      to: { pathNot: '^src/shared/domain/' },
    },
    {
      name: 'shared-application-is-framework-free',
      comment:
        'shared/application imports only shared/domain and shared/application: no npm, no Node core.',
      severity: 'error',
      from: { path: '^src/shared/application/' },
      to: { pathNot: '^src/shared/(domain|application)/' },
    },
    {
      name: 'shared-not-modules',
      comment: 'Shared code serves the modules, never the reverse.',
      severity: 'error',
      from: { path: '^src/shared/' },
      to: { path: '^src/modules/' },
    },
    {
      name: 'http-not-infra',
      comment: 'Delivery and persistence only meet in the use cases, wired by the module file.',
      severity: 'error',
      from: { path: '^src/modules/[^/]+/http/' },
      to: { path: '^src/modules/[^/]+/infra/' },
    },
    {
      name: 'infra-not-http',
      comment: 'Delivery and persistence only meet in the use cases, wired by the module file.',
      severity: 'error',
      from: { path: '^src/modules/[^/]+/infra/' },
      to: { path: '^src/modules/[^/]+/http/' },
    },
    {
      name: 'database-only-from-infra',
      comment:
        'In a module only infra reaches the database: a controller with PrismaService could write to any table and skip the use case. Module files and index.ts count too, or they could hand it over.',
      severity: 'error',
      from: { path: '^src/modules/[^/]+/(http/|[^/]+\\.ts$)' },
      to: { path: '^src/(shared/database|generated)/' },
    },
    {
      name: 'modules-only-through-public-files',
      comment: 'A module is reachable from outside only through its index.ts or contract.ts.',
      severity: 'error',
      from: { path: '^src/modules/([^/]+)/' },
      to: {
        path: '^src/modules/[^/]+/',
        pathNot: ['^src/modules/$1/', '^src/modules/[^/]+/(index|contract)\\.ts$'],
      },
    },
    {
      name: 'app-only-through-public-files',
      comment:
        'Files outside src/modules (main, app.module...) reach a module only through index.ts or contract.ts.',
      severity: 'error',
      from: { path: '^src/', pathNot: ['^src/modules/', '^src/shared/'] },
      to: { path: '^src/modules/', pathNot: '^src/modules/[^/]+/(index|contract)\\.ts$' },
    },
    {
      name: 'module-layout-importing',
      comment:
        'Every file in a module sits in domain, application, infra or http, or is index, contract or the module file.',
      severity: 'error',
      from: { path: '^src/modules/', pathNot: MODULE_LAYOUT },
      to: {},
    },
    {
      name: 'module-layout-imported',
      comment: 'Same layout rule, seen from the file that imports a stray file.',
      severity: 'error',
      from: {},
      to: { path: '^src/modules/', pathNot: MODULE_LAYOUT },
    },
    {
      name: 'module-layout-orphan',
      comment: 'Same layout rule for a stray file that nothing imports and that imports nothing.',
      severity: 'error',
      from: { orphan: true, path: '^src/modules/', pathNot: MODULE_LAYOUT },
      to: {},
    },
    {
      name: 'not-to-unresolvable',
      comment: 'An import that cannot be resolved would hide a boundary violation.',
      severity: 'error',
      from: {},
      to: { couldNotResolve: true },
    },
    {
      name: 'no-circular',
      comment: 'Cycles make load order and ownership ambiguous.',
      severity: 'error',
      from: {},
      to: { circular: true },
    },
  ],
  options: {
    // The generated client is a leaf: its own imports are not ours to police.
    doNotFollow: { path: 'node_modules|^src/generated/' },
    // Count `import type` too: a type dependency is still a dependency.
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.json' },
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
    },
  },
};
