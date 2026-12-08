-- Rat Race: shared Nest saves.
-- Run this once in your Supabase project's SQL Editor (or with `supabase db push`).
--
-- Each Nest is one JSON document keyed by its code. Clients merge before saving, and writes use
-- a version number (compare-and-swap) so two partners saving at once never overwrite each other.
-- The table itself is closed to the public API; access goes through two functions, so you need
-- a Nest's code to read or write it (nobody can list other people's Nests).

create table if not exists public.nests (
  code       text primary key check (code ~ '^[A-Z0-9]{4,8}$'),
  data       jsonb not null,
  version    integer not null default 1,
  updated_at timestamptz not null default now()
);

alter table public.nests enable row level security;
revoke all on public.nests from anon, authenticated;

-- Read a Nest. Returns no row if the code has never been saved.
create or replace function public.get_nest(p_code text)
returns table (nest jsonb, ver integer)
language sql
stable
security definer
set search_path = public
as $$
  select n.data, n.version from public.nests n where n.code = upper(p_code);
$$;

-- Save a Nest if nobody else saved since `p_version` (0 = it doesn't exist yet).
-- On conflict, returns ok = false with the current document so the client can merge and retry.
create or replace function public.save_nest(p_code text, p_data jsonb, p_version integer)
returns table (ok boolean, nest jsonb, ver integer)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_code text := upper(p_code);
  cur public.nests%rowtype;
begin
  if v_code !~ '^[A-Z0-9]{4,8}$' then
    raise exception 'bad nest code';
  end if;
  if pg_column_size(p_data) > 6 * 1024 * 1024 then
    raise exception 'nest too large';
  end if;
  if coalesce(p_data->>'code', '') <> v_code then
    raise exception 'nest code mismatch';
  end if;

  select * into cur from public.nests n where n.code = v_code for update;

  if not found then
    if p_version <> 0 then
      return query select false, null::jsonb, 0;
      return;
    end if;
    insert into public.nests (code, data, version) values (v_code, p_data, 1)
    on conflict (code) do nothing;
    if not found then
      -- Someone created it a moment ago: hand back their copy to merge with.
      return query select false, n.data, n.version from public.nests n where n.code = v_code;
      return;
    end if;
    return query select true, p_data, 1;
    return;
  end if;

  if cur.version <> p_version then
    return query select false, cur.data, cur.version;
    return;
  end if;

  update public.nests set data = p_data, version = cur.version + 1, updated_at = now() where code = v_code;
  return query select true, p_data, cur.version + 1;
end;
$$;

revoke all on function public.get_nest(text) from public;
revoke all on function public.save_nest(text, jsonb, integer) from public;
grant execute on function public.get_nest(text) to anon, authenticated;
grant execute on function public.save_nest(text, jsonb, integer) to anon, authenticated;
