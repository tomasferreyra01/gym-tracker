-- Liftrack: per-user sets table and sync RPCs for Supabase.
--
-- This migration reproduces, for each authenticated user, the sync contract that
-- apps-script/Code.gs implements for the Google Sheet:
--   * one row per set (soft deletes: deleted = true rows are tombstones that stay),
--   * last write wins on the client-supplied updated_at (strict ">"; equal is a no-op),
--   * a stale change is skipped and the stored row is returned in `current`,
--   * an invalid change is skipped and reported in `rejected` as { id, reason = field name },
--   * a delete carries the full record so an unknown id still stores a tombstone,
--   * the pull cursor is a server stamp (sync_seq), never a device clock.
--
-- Clients never write to the table directly: they call public.push_sets / public.pull_sets.
--
-- How to apply:
--   * Supabase dashboard -> SQL Editor -> paste this whole file -> Run, or
--   * `supabase db push` with the Supabase CLI linked to the project.
-- Run it once on a fresh project. It uses `if not exists` / `or replace` where that is cheap, but
-- it is not fully idempotent (re-running on a project that already holds data is not supported).
--
-- Project settings assumed: "automatic API grants for new tables" is OFF and "automatic RLS" is
-- ON, so every privilege below is granted explicitly.

-- ---------------------------------------------------------------------------------------------
-- Table
-- ---------------------------------------------------------------------------------------------

-- Server stamp for sync. A single global sequence is enough: push_sets takes a per-user advisory
-- lock first, so one user's batches commit in the same order as they draw their stamps. Stamps of
-- different users interleave, which is harmless because every pull filters on user_id. Values are
-- unique and increasing per user, which is what the strict "sync_seq > cursor" pull needs.
create sequence if not exists public.sets_sync_seq as bigint;

create table if not exists public.sets (
  user_id    uuid     not null default auth.uid() references auth.users (id) on delete cascade,
  id         text     not null,
  date       text     not null,
  day_key    text     not null,
  routine_id text     not null,
  exercise   text     not null,
  set_number numeric  not null,
  -- Position inside a drop set: 0 for a normal set and for the main segment (SetEntry.drop absent).
  drop_index integer  not null default 0,
  side       text     not null,
  weight     numeric  not null,
  unit       text     not null,
  reps       numeric  not null,
  rir        numeric,
  note       text,
  deleted    boolean  not null default false,
  -- Epoch milliseconds, as the app produces them.
  created_at bigint   not null,
  updated_at bigint   not null,
  -- Server stamp of the last write to the row; the pull cursor.
  sync_seq   bigint   not null,
  primary key (user_id, id),
  constraint sets_id_format       check (id ~ '^[A-Za-z0-9_-]{1,64}$'),
  constraint sets_date_format     check (date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
  constraint sets_day_key_enum    check (day_key in ('mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun')),
  constraint sets_routine_format  check (routine_id ~ '^[a-z0-9-]{1,40}$'),
  constraint sets_exercise_length check (char_length(exercise) <= 100 and exercise ~ '\S'),
  constraint sets_set_number_range check (set_number between 0 and 10000),
  constraint sets_drop_range      check (drop_index between 0 and 20),
  constraint sets_side_enum       check (side in ('both', 'left', 'right')),
  constraint sets_weight_range    check (weight between 0 and 100000),
  constraint sets_unit_enum       check (unit in ('kg', 'lb')),
  constraint sets_reps_range      check (reps between 0 and 10000),
  constraint sets_rir_range       check (rir is null or rir between 0 and 10),
  constraint sets_note_length     check (note is null or char_length(note) <= 500),
  constraint sets_created_at_range check (created_at >= 0),
  constraint sets_updated_at_range check (updated_at >= 0)
);

create index if not exists sets_user_sync_seq_idx on public.sets (user_id, sync_seq);

-- ---------------------------------------------------------------------------------------------
-- Row level security and privileges
-- ---------------------------------------------------------------------------------------------

alter table public.sets enable row level security;

-- Own rows only, read only. There is deliberately no insert/update/delete policy and no such
-- grant: writes go through public.push_sets (security definer) so validation and LWW cannot be
-- bypassed from the client.
drop policy if exists sets_select_own on public.sets;
create policy sets_select_own on public.sets
  for select to authenticated
  using (user_id = (select auth.uid()));

revoke all on public.sets from public, anon, authenticated;
grant select on public.sets to authenticated;

revoke all on sequence public.sets_sync_seq from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------
-- Helpers (internal)
-- ---------------------------------------------------------------------------------------------

-- True when `v` is a JSON number within [lo, hi]. A missing key (SQL null) or another JSON type
-- is false. CASE guarantees the cast never runs on a non-number.
create or replace function public.sets_num_in(v jsonb, lo numeric, hi numeric)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case
    when jsonb_typeof(v) = 'number' then (v #>> '{}')::numeric between lo and hi
    else false
  end
$$;

-- True when `v` is a whole JSON number in [0, now + 24h] (Code.gs isTimestamp, milliseconds).
create or replace function public.sets_timestamp_ok(v jsonb, now_ms bigint)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case
    when jsonb_typeof(v) = 'number' then
      (v #>> '{}')::numeric between 0 and (now_ms + 86400000)::numeric
      and (v #>> '{}')::numeric = trunc((v #>> '{}')::numeric)
    else false
  end
$$;

-- Name of the first field of `s` that is not acceptable, or '' when the set is valid. Same checks,
-- in the same order, as invalidField in Code.gs.
create or replace function public.sets_invalid_field(s jsonb, now_ms bigint)
returns text
language plpgsql
immutable
set search_path = ''
as $$
begin
  if coalesce(jsonb_typeof(s), '') <> 'object' then return 'set'; end if;
  if coalesce(jsonb_typeof(s -> 'id'), '') <> 'string' or (s ->> 'id') !~ '^[A-Za-z0-9_-]{1,64}$' then return 'id'; end if;
  if coalesce(jsonb_typeof(s -> 'date'), '') <> 'string' or (s ->> 'date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then return 'date'; end if;
  if coalesce(jsonb_typeof(s -> 'dayKey'), '') <> 'string'
     or (s ->> 'dayKey') <> all (array['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']) then return 'dayKey'; end if;
  if coalesce(jsonb_typeof(s -> 'routineId'), '') <> 'string' or (s ->> 'routineId') !~ '^[a-z0-9-]{1,40}$' then return 'routineId'; end if;
  if coalesce(jsonb_typeof(s -> 'exercise'), '') <> 'string'
     or (s ->> 'exercise') !~ '\S' or char_length(s ->> 'exercise') > 100 then return 'exercise'; end if;
  if not public.sets_num_in(s -> 'setNumber', 0, 10000) then return 'setNumber'; end if;
  if jsonb_typeof(s -> 'drop') is not null and jsonb_typeof(s -> 'drop') <> 'null' then
    if not public.sets_num_in(s -> 'drop', 0, 20) then return 'drop'; end if;
    -- Only a number reaches this cast (sets_num_in is false for every other type).
    if (s ->> 'drop')::numeric <> trunc((s ->> 'drop')::numeric) then return 'drop'; end if;
  end if;
  if coalesce(jsonb_typeof(s -> 'side'), '') <> 'string' or (s ->> 'side') <> all (array['both', 'left', 'right']) then return 'side'; end if;
  if not public.sets_num_in(s -> 'weight', 0, 100000) then return 'weight'; end if;
  if coalesce(jsonb_typeof(s -> 'unit'), '') <> 'string' or (s ->> 'unit') <> all (array['kg', 'lb']) then return 'unit'; end if;
  if not public.sets_num_in(s -> 'reps', 0, 10000) then return 'reps'; end if;
  if jsonb_typeof(s -> 'rir') is not null and jsonb_typeof(s -> 'rir') <> 'null' and not public.sets_num_in(s -> 'rir', 0, 10) then return 'rir'; end if;
  if jsonb_typeof(s -> 'note') is not null and jsonb_typeof(s -> 'note') <> 'null'
     and (jsonb_typeof(s -> 'note') <> 'string' or char_length(s ->> 'note') > 500) then return 'note'; end if;
  if jsonb_typeof(s -> 'deleted') is not null and jsonb_typeof(s -> 'deleted') not in ('null', 'boolean') then return 'deleted'; end if;
  if not public.sets_timestamp_ok(s -> 'createdAt', now_ms) then return 'createdAt'; end if;
  if not public.sets_timestamp_ok(s -> 'updatedAt', now_ms) then return 'updatedAt'; end if;
  return '';
end;
$$;

-- A row as the client parses it (parseRemoteSet in appsScriptGateway.ts): camelCase, optional
-- fields omitted when empty (drop = 0, rir null, note null, deleted false), sync_seq and user_id
-- never exposed.
create or replace function public.sets_to_json(r public.sets)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'id', r.id,
    'date', r.date,
    'dayKey', r.day_key,
    'routineId', r.routine_id,
    'exercise', r.exercise,
    'setNumber', r.set_number,
    'drop', nullif(r.drop_index, 0),
    'side', r.side,
    'weight', r.weight,
    'unit', r.unit,
    'reps', r.reps,
    'rir', r.rir,
    'note', r.note,
    'createdAt', r.created_at,
    'updatedAt', r.updated_at,
    'deleted', nullif(r.deleted, false)
  ))
$$;

-- ---------------------------------------------------------------------------------------------
-- push_sets
-- ---------------------------------------------------------------------------------------------

-- ops: [ { op: 'upsert', set } | { op: 'delete', id, updatedAt, set } ], at most 500.
-- Returns { applied, skipped, rejected: [{ id, reason }], current: [set] }.
--
-- security definer: the function writes to a table clients cannot write to. The caller is derived
-- only from auth.uid(); every statement filters on it explicitly because the owner bypasses RLS.
create or replace function public.push_sets(ops jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  c_max_ops constant integer := 500;
  v_uid uuid := auth.uid();
  v_now bigint := floor(extract(epoch from now()) * 1000)::bigint;
  v_op jsonb;
  v_src jsonb;
  v_set jsonb;
  v_id text;
  v_field text;
  v_updated_at bigint;
  v_is_delete boolean;
  v_base_set jsonb;
  v_found boolean;
  v_stored_at bigint;
  v_applied integer := 0;
  v_skipped integer := 0;
  v_rejected jsonb := '[]'::jsonb;
  v_current text[] := array[]::text[];
  v_result_current jsonb;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  if jsonb_typeof(ops) is distinct from 'array' then
    raise exception 'ops must be a list' using errcode = '22023';
  end if;
  if jsonb_array_length(ops) > c_max_ops then
    raise exception 'too many ops in one request' using errcode = '22023';
  end if;

  -- Serialize this user's writes until commit, so sync_seq order equals commit order and a pull
  -- cursor can never skip a row that is still being written.
  perform pg_advisory_xact_lock(hashtextextended('liftrack.sets:' || v_uid::text, 0));

  for v_op in select value from jsonb_array_elements(ops) loop
    -- Id used when the op is rejected (first 64 characters, '' when there is none).
    v_src := case
      when jsonb_typeof(v_op) = 'object' and v_op ->> 'op' = 'upsert' then v_op -> 'set'
      else v_op
    end;
    v_id := case
      when jsonb_typeof(v_src) = 'object' and jsonb_typeof(v_src -> 'id') = 'string' then left(v_src ->> 'id', 64)
      else ''
    end;

    if jsonb_typeof(v_op) <> 'object' or coalesce(v_op ->> 'op', '') not in ('upsert', 'delete') then
      v_rejected := v_rejected || jsonb_build_array(jsonb_build_object('id', v_id, 'reason', 'op'));
      continue;
    end if;

    v_is_delete := v_op ->> 'op' = 'delete';
    v_base_set := null;

    if not v_is_delete then
      v_field := public.sets_invalid_field(v_op -> 'set', v_now);
      if v_field <> '' then
        v_rejected := v_rejected || jsonb_build_array(jsonb_build_object('id', v_id, 'reason', v_field));
        continue;
      end if;
      v_set := v_op -> 'set';
      v_id := v_set ->> 'id';
      v_updated_at := (v_set ->> 'updatedAt')::numeric::bigint;
    else
      if jsonb_typeof(v_op -> 'id') is distinct from 'string' or (v_op ->> 'id') !~ '^[A-Za-z0-9_-]{1,64}$' then
        v_rejected := v_rejected || jsonb_build_array(jsonb_build_object('id', v_id, 'reason', 'id'));
        continue;
      end if;
      if not public.sets_timestamp_ok(v_op -> 'updatedAt', v_now) then
        v_rejected := v_rejected || jsonb_build_array(jsonb_build_object('id', v_id, 'reason', 'updatedAt'));
        continue;
      end if;
      v_id := v_op ->> 'id';
      v_updated_at := (v_op ->> 'updatedAt')::numeric::bigint;
      -- The record to keep as a tombstone when the id is unknown; ignored when it does not belong
      -- to this id or is itself invalid.
      v_set := v_op -> 'set';
      if jsonb_typeof(v_set) = 'object' and v_set ->> 'id' = v_id and public.sets_invalid_field(v_set, v_now) = '' then
        v_base_set := v_set;
      end if;
    end if;

    select s.updated_at into v_stored_at
      from public.sets s
     where s.user_id = v_uid and s.id = v_id;
    v_found := found;

    if v_found and not (v_updated_at > v_stored_at) then
      -- Equal: retry of an already applied change, nothing to do. Older: the device must learn
      -- the stored version.
      if v_updated_at < v_stored_at then
        v_current := array_append(v_current, v_id);
      end if;
      v_skipped := v_skipped + 1;
      continue;
    end if;

    if v_is_delete and v_found then
      update public.sets s
         set deleted = true,
             updated_at = v_updated_at,
             sync_seq = nextval('public.sets_sync_seq')
       where s.user_id = v_uid and s.id = v_id;
    elsif v_is_delete and v_base_set is null then
      -- Unknown id and no record to keep as a tombstone: nothing to propagate.
      v_skipped := v_skipped + 1;
      continue;
    else
      -- Upsert, or delete of an unknown id (tombstone built from the op's record).
      if v_is_delete then
        v_set := v_base_set;
      end if;
      insert into public.sets as t (
        user_id, id, date, day_key, routine_id, exercise, set_number, drop_index, side, weight, unit,
        reps, rir, note, deleted, created_at, updated_at, sync_seq
      ) values (
        v_uid,
        v_id,
        v_set ->> 'date',
        v_set ->> 'dayKey',
        v_set ->> 'routineId',
        v_set ->> 'exercise',
        (v_set ->> 'setNumber')::numeric,
        coalesce((v_set ->> 'drop')::numeric::integer, 0),
        v_set ->> 'side',
        (v_set ->> 'weight')::numeric,
        v_set ->> 'unit',
        (v_set ->> 'reps')::numeric,
        (v_set ->> 'rir')::numeric,
        nullif(v_set ->> 'note', ''),
        v_is_delete or coalesce(v_set -> 'deleted' = 'true'::jsonb, false),
        (v_set ->> 'createdAt')::numeric::bigint,
        v_updated_at,
        nextval('public.sets_sync_seq')
      )
      on conflict (user_id, id) do update set
        date = excluded.date,
        day_key = excluded.day_key,
        routine_id = excluded.routine_id,
        exercise = excluded.exercise,
        set_number = excluded.set_number,
        drop_index = excluded.drop_index,
        side = excluded.side,
        weight = excluded.weight,
        unit = excluded.unit,
        reps = excluded.reps,
        rir = excluded.rir,
        note = excluded.note,
        deleted = excluded.deleted,
        created_at = excluded.created_at,
        updated_at = excluded.updated_at,
        sync_seq = excluded.sync_seq;
    end if;

    -- Applied after an earlier stale op for the same id in this batch: the stored row is now ours.
    v_current := array_remove(v_current, v_id);
    v_applied := v_applied + 1;
  end loop;

  -- Final stored version of every id that was stale and not overwritten later in the batch.
  select coalesce(jsonb_agg(public.sets_to_json(s) order by s.sync_seq), '[]'::jsonb)
    into v_result_current
    from public.sets s
   where s.user_id = v_uid and s.id = any (v_current);

  return jsonb_build_object(
    'applied', v_applied,
    'skipped', v_skipped,
    'rejected', v_rejected,
    'current', v_result_current
  );
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- pull_sets
-- ---------------------------------------------------------------------------------------------

-- Sets written after the cursor `since` (all of them when null), tombstones included, oldest stamp
-- first. Returns { sets: [set], cursor: text | null }. The cursor is the highest stamp returned
-- (or `since` unchanged when nothing is new) and is opaque to the client.
--
-- security invoker: RLS applies; the user_id filter is repeated explicitly.
create or replace function public.pull_sets(since bigint default null)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_sets jsonb;
  v_cursor bigint;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  select coalesce(jsonb_agg(public.sets_to_json(s) order by s.sync_seq), '[]'::jsonb),
         max(s.sync_seq)
    into v_sets, v_cursor
    from public.sets s
   where s.user_id = v_uid and s.sync_seq > coalesce(since, 0);

  v_cursor := coalesce(v_cursor, since);
  return jsonb_build_object('sets', v_sets, 'cursor', v_cursor::text);
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Function privileges: signed-in users only
-- ---------------------------------------------------------------------------------------------

revoke all on function public.sets_num_in(jsonb, numeric, numeric) from public, anon, authenticated;
revoke all on function public.sets_timestamp_ok(jsonb, bigint) from public, anon, authenticated;
revoke all on function public.sets_invalid_field(jsonb, bigint) from public, anon, authenticated;
revoke all on function public.sets_to_json(public.sets) from public, anon;
revoke all on function public.push_sets(jsonb) from public, anon;
revoke all on function public.pull_sets(bigint) from public, anon;

-- push_sets (definer) calls the validators as its owner; pull_sets (invoker) runs sets_to_json as
-- the caller, so that one needs execute.
grant execute on function public.sets_to_json(public.sets) to authenticated;
grant execute on function public.push_sets(jsonb) to authenticated;
grant execute on function public.pull_sets(bigint) to authenticated;
