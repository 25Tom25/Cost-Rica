-- Costa Rica Expenses: automatic backups
-- Weekly (Sundays) until 26 Dec 2026, daily from 27 Dec 2026, at 06:00 UTC.
-- Run once in Supabase: SQL Editor -> New query -> paste -> Run

create table if not exists public.expense_backups (
  id            bigserial primary key,
  taken_at      timestamptz not null default now(),
  expense_count int not null,
  expenses      jsonb not null,
  settings      jsonb
);
-- No policies: not reachable with the invite link, only via the dashboard.
alter table public.expense_backups enable row level security;
revoke all on public.expense_backups from anon, authenticated;

create or replace function public.backup_expenses(force boolean default false)
returns text language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not force and current_date < date '2026-12-27' and extract(isodow from current_date) <> 7 then
    return 'skipped (weekly phase, not Sunday)';
  end if;
  insert into public.expense_backups (expense_count, expenses, settings)
  select (select count(*) from public.expenses where not deleted),
         coalesce((select jsonb_agg(to_jsonb(e) order by e.spent_on, e.created_at) from public.expenses e), '[]'::jsonb),
         (select to_jsonb(s) from public.settings s where id = 1)
  returning expense_count into n;
  return 'backup done: ' || n || ' expenses';
end $$;
revoke execute on function public.backup_expenses(boolean) from public, anon, authenticated;

-- Lets the app show "Last backup: ..." (time and count only, no data).
create or replace function public.backup_status()
returns json language sql stable security definer set search_path = public as $$
  select case when public.trip_ok() then (
    select json_build_object('taken_at', taken_at, 'expense_count', expense_count)
    from public.expense_backups order by taken_at desc limit 1
  ) end;
$$;
revoke execute on function public.backup_status() from public, authenticated;
grant execute on function public.backup_status() to anon;

create extension if not exists pg_cron;
select cron.schedule('expenses-backup', '0 6 * * *', $$select public.backup_expenses(false)$$);

-- First backup right now, to check that everything works:
select public.backup_expenses(true) as result;
