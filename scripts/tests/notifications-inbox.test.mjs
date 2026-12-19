import assert from 'node:assert/strict';
import test from 'node:test';
import React, { act } from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import { screenRoot } from './helpers/react-screen.mjs';
import { loadSource } from './helpers/load-source.mjs';

const row = (id,read=false) => ({ id, read, title:id, created_at:'2026-01-02T12:00:00Z' });
const ok = { error:null };
const failed = { error:{message:'offline'}, data:null };

async function setup(t) {
  const root = screenRoot(t);
  const state = { requests:[], dismissed:0, seen:[] };
  const subscribe = key => fn => {
    state[key] = fn;
    return {remove:()=>{ delete state[key]; }};
  };
  const supabase = { from(table) {
    assert.equal(table,'notifications');
    const req = { ...Promise.withResolvers(), where:{} };
    state.requests.push(req);
    return {
      select(){req.action='read';return this;},
      update(){req.action='mark';return this;},
      delete(){req.action='delete';return this;},
      eq(column,value){req.where[column]=value;return this;},
      order(){return this;},limit(){return this;},
      then: req.promise.then.bind(req.promise),
    };
  }};
  const provider = loadSource('context/NotificationsContext.tsx', {
    react:React,'react/jsx-runtime':jsxRuntime,
    './AuthContext': { useAuth:()=>({ session:state.user ? {user:{id:state.user}} : null }) },
    '../lib/supabase':{supabase},
    'react-native': {AppState:{addEventListener:(_event,fn)=>subscribe('app')(fn)}},
    'expo-notifications': {
      addNotificationReceivedListener:subscribe('push'),addNotificationResponseReceivedListener:subscribe('tap'),
      dismissAllNotificationsAsync:async()=>{state.dismissed++;},
    },
  });
  const Inbox = () => {
    state.inbox = provider.useNotifications();
    state.seen.push([state.user, state.inbox.items.map(item => item.id)]);
    return null;
  };
  state.login = user=>act(async()=>{
    state.user=user;
    root.render(React.createElement(provider.NotificationsProvider,{},React.createElement(Inbox)));
  });
  state.finish = (index,response)=>act(async()=>{
    if (response instanceof Error) state.requests[index].reject(response);
    else state.requests[index].resolve(Array.isArray(response)?{...ok,data:response}:response);
  });
  await state.login('a');
  return state;
}

test('la bandeja de A nunca se muestra a B, tampoco al volver a A o recibir una respuesta tardía', async t=>{
  const h=await setup(t);
  await h.finish(0,[row('de-a')]);
  const stale=h.inbox;
  await act(async()=>h.push());
  await h.login('b');
  assert.equal(h.inbox.items.length,0);
  assert.equal(h.requests[2].where.user_id,'b');
  await h.finish(2,[row('de-b')]);
  await h.finish(1,[row('tardía')]);
  assert.deepEqual(h.inbox.items.map(item=>item.id),['de-b']);
  assert.ok(h.seen.filter(([id])=>id==='b').every(([,items])=>items.every(key=>key==='de-b')));
  await act(async()=>{stale.clearAll();stale.markAllRead();});
  assert.equal(h.requests.length,3);
  assert.equal(h.dismissed,0);
  await h.login(null);
  assert.equal(h.inbox.unreadCount,0);
  assert.equal(h.push,undefined);
  await h.login('a');
  assert.equal(h.inbox.items.length,0);
});

test('la última lectura prevalece y una desconexión conserva avisos válidos',async t=>{
  const h=await setup(t);
  await act(async()=>h.app('active'));
  await h.finish(1,[row('nuevo')]);
  await h.finish(0,[row('antiguo')]);
  await act(async()=>h.tap());
  await h.finish(2,failed);
  await act(async()=>h.push());
  await h.finish(3,new Error('network'));
  assert.deepEqual(h.inbox.items.map(item=>item.id),['nuevo']);
  assert.equal(h.inbox.unreadCount,1);
});

test('marcar como leído invalida la lectura previa y agrupa actualizaciones hasta confirmar',async t=>{
  const h=await setup(t);
  await h.finish(0,[row('x')]);
  await act(async()=>{ h.push(); h.inbox.markAllRead(); h.push(); h.tap(); });
  assert.equal(h.requests.length,3);
  assert.equal(h.requests[2].action,'mark');
  assert.deepEqual(h.requests[2].where,{user_id:'a',read:false});
  assert.equal(h.inbox.unreadCount,0);
  await h.finish(1,[row('x')]);
  assert.equal(h.inbox.unreadCount,0);
  await h.finish(2,ok);
  assert.equal(h.requests.length,4);
  await h.finish(3,[row('y'),row('x',true)]);
  assert.equal(h.inbox.unreadCount,1);
});

test('dos borrados concurrentes con un fallo revierten solo el fallido, incluso si falla la relectura',async t=>{
  const h=await setup(t);
  await h.finish(0,[row('x'),row('y')]);
  await act(async()=>{ h.inbox.remove('x'); h.inbox.remove('y'); });
  assert.equal(h.inbox.items.length,0);
  assert.deepEqual(h.requests[1].where,{user_id:'a',id:'x'});
  await h.finish(2,ok);
  await h.finish(1,failed);
  await h.finish(3,failed);
  assert.deepEqual(h.inbox.items.map(item=>item.id),['x']);
  await act(async()=>h.inbox.clearAll());
  await h.finish(4,new Error('offline'));
  assert.equal(h.inbox.items.length,1);
  assert.equal(h.dismissed,0);
  await h.finish(5,[row('x')]);
  await act(async()=>h.inbox.clearAll());
  await h.finish(6,ok);
  assert.equal(h.dismissed,1);
  assert.equal(h.inbox.items.length,0);
});
