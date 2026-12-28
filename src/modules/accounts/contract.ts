// What other modules' use cases may build on. Framework-free: only this module's domain and application.
export { Account, type AccountSnapshot, type AccountStatus } from './domain/account.js';
export { AccountNotFoundError } from './domain/errors.js';
export { requireOwnedAccount } from './application/owned-account.js';
export { AccountRepository } from './application/ports/account.repository.js';
