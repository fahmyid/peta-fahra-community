import { FileBackedStore } from './store';
import { PostgresBackedStore } from './postgres-store';

export function createAppStore(): FileBackedStore | PostgresBackedStore {
  const configuredDriver = process.env.STORAGE_DRIVER?.trim().toLowerCase();
  const isProduction = (process.env.NODE_ENV ?? '').trim().toLowerCase() === 'production';
  if (isProduction && !configuredDriver) {
    throw new Error('STORAGE_DRIVER must be explicitly set in production; refusing implicit file storage');
  }
  const driver = configuredDriver || 'file';
  if (driver === 'postgres') return new PostgresBackedStore();
  if (driver === 'file') return new FileBackedStore();
  throw new Error(`Unsupported STORAGE_DRIVER: ${driver}`);
}
