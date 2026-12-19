export { FolderOccupiedError } from './FolderOccupiedError';
export { getRawDb } from './client';
export { databaseService, type TaskSession } from './DatabaseService';
export { MigrationRefusedError } from './migrationGuard';
/** @internal Test seam: other modules' tests migrate an in-memory database. */
export { runMigrations } from './migrate';
