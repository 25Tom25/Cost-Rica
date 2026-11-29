-- Costa Rica Expenses: database setup
-- Run once in Supabase: SQL Editor -> New query -> paste -> Run

-- Only requests that send the secret trip code (header x-trip-code) get access.
create or replace function public.trip_ok() returns boolean
language sql stable as $$
  select coalesce(
    (current_setting('request.headers', true)::json ->> 'x-trip-code') = 'ERYu9XsGSeETph7K',
    false
  );
$$;

create table if not exists public.expenses (
  id           uuid primary key,
  spent_on     date not null,
  amount       numeric(14,2) not null check (amount > 0),
  currency     text not null check (currency in ('EUR','USD','CRC')),
  rate_to_eur  numeric(14,6) not null,   -- units of currency per 1 EUR
  amount_eur   numeric(14,2) not null,
  category     text not null,
  description  text not null default '',
  paid_by      text not null check (paid_by in ('Miri','Tom','Janis','Cindy')),
  deleted      boolean not null default false,
  created_by   text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create table if not exists public.settings (
  id          int primary key default 1 check (id = 1),
  usd_per_eur numeric(14,6) not null default 1.15,
  crc_per_eur numeric(14,6) not null default 580,
  updated_at  timestamptz not null default now()
);
insert into public.settings (id) values (1) on conflict (id) do nothing;

alter table public.expenses enable row level security;
alter table public.settings enable row level security;

drop policy if exists trip_all on public.expenses;
create policy trip_all on public.expenses
  for all to anon using (public.trip_ok()) with check (public.trip_ok());

drop policy if exists trip_all on public.settings;
create policy trip_all on public.settings
  for all to anon using (public.trip_ok()) with check (public.trip_ok());

grant usage on schema public to anon;
grant select, insert, update, delete on public.expenses to anon;
grant select, insert, update on public.settings to anon;
grant execute on function public.trip_ok() to anon;
