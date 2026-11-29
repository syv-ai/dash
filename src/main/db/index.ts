export { FolderOccupiedError } from './FolderOccupiedError';
export { getDb, getRawDb } from './client';
export { DatabaseService } from './DatabaseService';
/** @internal Test seam: other modules' tests migrate an in-memory database. */
export { runMigrations } from './migrate';
export { tasks } from './schema';
