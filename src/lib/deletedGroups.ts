import { peekStartupCache, startupKeys, writeStartupCache } from './startupCache';
import type { GroupSummary } from '../api/groups';

// Los identificadores eliminados nunca se reutilizan. Mantenerlos durante la
// sesión evita que una consulta iniciada antes del borrado los vuelva a mostrar.
const deleted = new Map<string, Set<string>>();
const listeners = new Set<(userId: string, groupId: string) => void>();

export function excludeDeletedGroups(userId: string, groups: GroupSummary[]): GroupSummary[] {
  const ids = deleted.get(userId);
  return ids ? groups.filter((group) => !ids.has(group.id)) : groups;
}

export function recordDeletedGroup(userId: string, groupId: string): void {
  const ids = deleted.get(userId) ?? new Set<string>();
  ids.add(groupId);
  deleted.set(userId, ids);
  const key = startupKeys.groups(userId);
  const cached = peekStartupCache<GroupSummary[]>(key);
  if (cached) writeStartupCache(key, excludeDeletedGroups(userId, cached));
  listeners.forEach((listener) => listener(userId, groupId));
}

export function subscribeDeletedGroups(listener: (userId: string, groupId: string) => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
