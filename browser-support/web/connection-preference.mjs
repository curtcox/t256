import { connectionBase } from './addresses.mjs';

const key = 't256.resolver.connection.v1';
export function loadConnection(storage) {
  const value = storage.getItem(key);
  return value === null ? null : connectionBase(value);
}
export function saveConnection(storage, value) {
  const base = connectionBase(value);
  storage.setItem(key, base);
  return base;
}
export function forgetConnection(storage) { storage.removeItem(key); }
