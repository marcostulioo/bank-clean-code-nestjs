// Architecture rules for src/. $1 is the module name captured in `from.path`.
// test/arch/boundaries.test.ts proves each rule fires on a fixture that breaks it.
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
      comment: 'Domain code has no third-party dependency, so business rules outlive the stack.',
      severity: 'error',
      from: { path: '^src/modules/[^/]+/domain/' },
      to: { dependencyTypes: NPM },
    },
    {
      name: 'application-is-framework-free',
      comment:
        'Use cases import only domain and application (own module or shared). No Nest, Prisma or Zod.',
      severity: 'error',
      from: { path: '^src/modules/([^/]+)/application/' },
      to: {
        dependencyTypesNot: ['core'],
        pathNot: ['^src/modules/$1/(domain|application)/', '^src/shared/(domain|application)/'],
      },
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
      name: 'modules-only-through-index',
      comment: 'A module exposes one public surface: its index.ts.',
      severity: 'error',
      from: { path: '^src/modules/([^/]+)/' },
      to: {
        path: '^src/modules/[^/]+/',
        pathNot: ['^src/modules/$1/', '^src/modules/[^/]+/index\\.ts$'],
      },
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
    doNotFollow: { path: 'node_modules' },
    // Count `import type` too: a type dependency is still a dependency.
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.json' },
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
    },
  },
};
