import { createContext, useContext, useLayoutEffect, useMemo, useState } from 'react';
import { AppState } from 'react-native';
import * as Notifications from 'expo-notifications';
import { useAuth } from './AuthContext';
import { supabase } from '../lib/supabase';
import type { PushData } from '../lib/notifications';

/** Un aviso en la bandeja del usuario (fila de la tabla `notifications`). */
export interface InboxNotification {
  /** id de la fila en Supabase. Único. */
  id: string;
  type: NonNullable<PushData['type']> | 'general';
  /** Texto renderizado en servidor (idioma del envío). Solo FALLBACK: el panel
   *  re-renderiza con `data` + el idioma actual (ver NotificationsSheet). */
  title: string;
  body?: string;
  /** Piezas para re-traducir en el cliente (actor, product, more, group…) +
   *  deep-link (type, groupId). Las guarda send-push. */
  data: Record<string, unknown>;
  /** epoch ms (de created_at). */
  createdAt: number;
  read: boolean;
}

interface NotificationsContextValue {
  items: InboxNotification[];
  unreadCount: number;
  /** Borra un aviso de la bandeja (en Supabase). */
  remove: (id: string) => void;
  /** Vacía la bandeja entera (en Supabase) y descarta lo presentado por el SO. */
  clearAll: () => void;
  /** Marca todos como leídos (al abrir el panel). */
  markAllRead: () => void;
}

const NotificationsContext = createContext<NotificationsContextValue>({
  items: [],
  unreadCount: 0,
  remove: () => {},
  clearAll: () => {},
  markAllRead: () => {},
});

const MAX_ITEMS = 50;

/** Convierte una fila de `notifications` en un item de la bandeja. */
function fromRow(r: {
  id: string;
  type: string | null;
  title: string | null;
  body: string | null;
  data: Record<string, unknown> | null;
  read: boolean | null;
  created_at: string;
}): InboxNotification {
  return {
    id: r.id,
    type: (r.type as InboxNotification['type']) || 'general',
    title: r.title?.trim() || 'Notificación',
    body: r.body?.trim() || undefined,
    data: r.data ?? {},
    createdAt: new Date(r.created_at).getTime(),
    read: !!r.read,
  };
}

type InboxEdit = (items: InboxNotification[]) => InboxNotification[];

// Una instancia por sesión, incluso después de salir y volver a entrar en la
// misma cuenta. Una lectura solo puede publicar en la revisión que la inició.
function createInbox(userId: string | null, publish: (items: InboxNotification[]) => void) {
  let active = false;
  let revision = 0;
  let reading = false;
  let refreshPending = false;
  let confirmed: InboxNotification[] = [];
  const edits = new Set<InboxEdit>();

  const show = () => {
    let items = confirmed;
    for (const edit of edits) items = edit(items);
    publish(items);
  };

  const refresh = async () => {
    if (!active || !userId) return;
    if (edits.size) { refreshPending = true; return; }
    const request = ++revision;
    reading = true;
    try {
      const { data, error } = await supabase.from('notifications')
        .select('id, type, title, body, data, read, created_at')
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(MAX_ITEMS);
      if (error || !data || !active || request !== revision) return;
      confirmed = data.map(fromRow);
      show();
    } catch {
      // Una desconexión no significa que la bandeja esté vacía.
    } finally {
      if (request === revision) reading = false;
    }
  };

  const mutate = async (
    edit: InboxEdit,
    write: (id: string) => PromiseLike<{ error: unknown }>,
    onSuccess?: () => void,
  ) => {
    if (!active || !userId) return;
    revision++;
    refreshPending ||= reading;
    reading = false;
    edits.add(edit);
    show();
    let saved = false;
    try {
      const { error } = await write(userId);
      saved = !error;
    } catch {
      // Reconciliar también si el transporte rechaza la promesa.
    }
    if (!active || !edits.delete(edit)) return;
    if (saved) {
      confirmed = edit(confirmed);
      onSuccess?.();
    } else refreshPending = true;
    // Revertir únicamente la operación fallida, sin resucitar otras ya guardadas.
    show();
    if (!edits.size && refreshPending) {
      refreshPending = false;
      void refresh();
    }
  };

  return {
    start() {
      if (!userId) return;
      active = true;
      void refresh();
      const app = AppState.addEventListener('change', (state) => { if (state === 'active') void refresh(); });
      const recv = Notifications.addNotificationReceivedListener(() => { void refresh(); });
      const resp = Notifications.addNotificationResponseReceivedListener(() => { void refresh(); });
      return () => {
        active = false;
        revision++;
        reading = refreshPending = false;
        edits.clear();
        app.remove();
        recv.remove();
        resp.remove();
      };
    },
    remove(id: string) {
      void mutate(items => items.filter(item => item.id !== id),
        owner => supabase.from('notifications').delete().eq('id', id).eq('user_id', owner));
    },
    clearAll() {
      void mutate(() => [],
        owner => supabase.from('notifications').delete().eq('user_id', owner),
        () => { void Notifications.dismissAllNotificationsAsync().catch(() => {}); });
    },
    markAllRead() {
      void mutate(items => items.map(item => item.read ? item : { ...item, read: true }),
        owner => supabase.from('notifications').update({ read: true }).eq('user_id', owner).eq('read', false));
    },
  };
}

export function NotificationsProvider({ children }: { children: React.ReactNode }) {
  const { session } = useAuth();
  const userId = session?.user.id ?? null;
  const [snapshot, setSnapshot] = useState<{ owner: object; items: InboxNotification[] } | null>(null);
  const inbox = useMemo(() => {
    const owner = {};
    return { owner, ...createInbox(userId, items => setSnapshot({ owner, items })) };
  }, [userId]);
  useLayoutEffect(() => inbox.start(), [inbox]);

  // Ocultar el contenido anterior desde el primer render de la cuenta nueva.
  const items = snapshot?.owner === inbox.owner ? snapshot.items : [];
  const unreadCount = items.reduce((n, item) => item.read ? n : n + 1, 0);
  const { remove, clearAll, markAllRead } = inbox;
  return (
    <NotificationsContext.Provider value={{ items, unreadCount, remove, clearAll, markAllRead }}>
      {children}
    </NotificationsContext.Provider>
  );
}

export function useNotifications(): NotificationsContextValue {
  return useContext(NotificationsContext);
}
