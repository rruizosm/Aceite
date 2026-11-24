// Real PostgreSQL RLS regression, using only synthetic identities and fixtures.
// Usage: node scripts/test-group-read-policies-sql-local.mjs /absolute/path/to/pglite/dist/index.js
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';

if (!process.argv[2] || !isAbsolute(process.argv[2])) throw Error('Absolute PGlite module path required');
const { PGlite } = await import(pathToFileURL(process.argv[2]).href);
const db = new PGlite();
const migration = await readFile(new URL('../supabase/migrations/20261118134356_cache_group_membership_in_read_policies.sql', import.meta.url), 'utf8');
const uid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const tables = ['groups', 'group_members', 'shopping_lists', 'list_items', 'purchases'];
const rows = async sql => (await db.query(sql)).rows;
const asUser = async (user, sql) => {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${user ?? ''}', false)`);
  try { return await rows(sql); }
  finally { await db.exec('reset role; reset request.jwt.claim.sub'); }
};
const snapshot = async user => {
  const result = {};
  for (const table of tables) result[table] = await asUser(user, `select * from public.${table} order by id`);
  result.embedded = await asUser(user, `select g.id, (select jsonb_agg(m.user_id order by m.user_id)
    from public.group_members m where m.group_id=g.id) as members from public.groups g order by g.id`);
  return result;
};

try {
  await db.exec(`
    create role authenticated; create role anon; create role service_role bypassrls;
    create schema auth; create schema private;
    grant usage on schema auth, private to authenticated, service_role;
    create function auth.uid() returns uuid language sql stable as
      $$select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid$$;
    create table public.groups(id uuid primary key, created_by uuid);
    create table public.group_members(id uuid primary key, group_id uuid references public.groups,
      user_id uuid, unique(group_id,user_id));
    create index on public.group_members(user_id);
    create table public.shopping_lists(id uuid primary key, created_by uuid, group_id uuid references public.groups);
    create table public.list_items(id uuid primary key, list_id uuid references public.shopping_lists);
    create table public.purchases(id uuid primary key, group_id uuid references public.groups);
    create function public.is_group_member(gid uuid) returns boolean language sql stable
      security definer set search_path='' as $$select exists(select 1 from public.group_members
        where group_id=gid and user_id=auth.uid())$$;
    create policy "groups: ver si eres miembro" on public.groups for select to authenticated
      using (public.is_group_member(id));
    create policy "group_members: ver si eres miembro" on public.group_members for select to authenticated
      using (public.is_group_member(group_id));
    create policy "shopping_lists: ver propias o del grupo" on public.shopping_lists for select to authenticated
      using (created_by=(select auth.uid()) or public.is_group_member(group_id));
    create policy "list_items: ver si tienes acceso a la lista" on public.list_items for select to authenticated
      using (exists(select 1 from public.shopping_lists sl where sl.id=list_items.list_id
        and (sl.created_by=(select auth.uid()) or exists(select 1 from public.group_members gm
          where gm.group_id=sl.group_id and gm.user_id=(select auth.uid())))));
    create policy "purchases select: group members" on public.purchases for select to authenticated
      using (public.is_group_member(group_id));
    create policy "unchanged insert" on public.shopping_lists for insert to authenticated
      with check (created_by=(select auth.uid()) and (group_id is null or public.is_group_member(group_id)));
    insert into public.groups values ('${uid(101)}','${uid(1)}'), ('${uid(102)}','${uid(3)}'),
      ('${uid(103)}','${uid(4)}'), ('${uid(104)}','${uid(1)}'), ('${uid(105)}','${uid(5)}');
    insert into public.group_members values ('${uid(201)}','${uid(101)}','${uid(1)}'),
      ('${uid(202)}','${uid(101)}','${uid(2)}'), ('${uid(203)}','${uid(102)}','${uid(3)}'),
      ('${uid(204)}','${uid(103)}','${uid(3)}'), ('${uid(205)}','${uid(104)}','${uid(1)}');
    insert into public.shopping_lists values ('${uid(301)}','${uid(1)}','${uid(101)}'),
      ('${uid(302)}','${uid(3)}','${uid(102)}'), ('${uid(303)}','${uid(4)}','${uid(103)}'),
      ('${uid(304)}','${uid(1)}',null), ('${uid(305)}','${uid(5)}','${uid(105)}'),
      ('${uid(306)}','${uid(2)}','${uid(101)}');
    insert into public.list_items select md5(id::text)::uuid,id from public.shopping_lists;
    insert into public.purchases select md5(id::text)::uuid,id from public.groups;
  `);
  for (const table of tables) await db.exec(`alter table public.${table} enable row level security;
    grant select on public.${table} to authenticated, anon;`);
  const users = [1, 2, 3, 4, 5, 6].map(uid).concat(null);
  // Role changes share one connection and must run sequentially.
  const before = [];
  for (const user of users) before.push(await snapshot(user));
  const writePolicy = await rows("select with_check from pg_policies where policyname='unchanged insert'");
  await db.exec(`begin; ${migration} commit;`);
  for (let i = 0; i < users.length; i++) {
    assert.deepEqual(await snapshot(users[i]), before[i], `Access changed for synthetic user ${i + 1}`);
  }
  assert.equal(before[0].groups.length, 2);
  assert.equal(before[1].group_members.length, 2, 'A member sees peers in the same group');
  assert.equal(before[3].groups.length, 0, 'A removed creator cannot read the group');
  assert.equal(before[3].list_items.length, 1, 'A removed creator retains their own list');
  assert.equal(before[5].list_items.length, 0, 'Outsiders see no list items');
  assert.deepEqual(await rows("select with_check from pg_policies where policyname='unchanged insert'"), writePolicy);
  for (const table of tables) {
    await db.exec('set role anon');
    try { assert.equal((await rows(`select * from public.${table}`)).length, 0); }
    finally { await db.exec('reset role'); }
  }
  const privileges = await rows(`select
    has_function_privilege('anon','private.current_user_group_ids()','execute') as anon,
    has_function_privilege('authenticated','private.current_user_group_ids()','execute') as authenticated`);
  assert.deepEqual(privileges, [{ anon: false, authenticated: true }]);
  assert.deepEqual(await asUser(uid(6), 'select * from private.current_user_group_ids()'), []);
  // STABLE functions must not cache memberships across statements or JWTs.
  await db.exec(`delete from public.group_members where user_id='${uid(2)}'`);
  assert.equal((await asUser(uid(2), 'select * from public.groups')).length, 0);
  assert.equal((await asUser(uid(1), 'select * from public.groups')).length, 2);
  const plan = await asUser(uid(1), 'explain (analyze, verbose, format json) select * from public.groups');
  const planText = JSON.stringify(plan);
  assert.ok(!planText.includes('is_group_member'), 'No per-row membership helper');
  assert.ok(planText.includes('current_user_group_ids'), 'Membership set is resolved by the plan');
  console.log('OK: equivalent SELECT access for seven identities on five tables and embedded members; anonymous denial, helper ACL, unchanged write policy, membership revocation and JWT switching.');
} finally {
  await db.close();
}
