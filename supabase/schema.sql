-- Midnight Spares – Supabase schema (run in Supabase → SQL Editor).
-- Only needed if you switch on Cloud Sync. The app works fully offline without it.
--
-- Fixes vs. the original draft:
--  • adds job_date (the date the job happened, which can be back-dated – created_at is when it was typed)
--  • adds notes and device_code
--  • CHECK constraints on job_type / status
--  • device_code: give each phone a letter in Settings (A, B, C...) so phones numbering offline never clash
--  • Row Level Security switched ON with no public policies: only the Netlify Function
--    (service_role key) can read/write. The anon key in a browser gets nothing.
--  • updated_at trigger so manual edits in the dashboard are stamped too

create table if not exists public.job_cards (
  id               uuid primary key,
  job_card_number  text not null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  job_date         timestamptz not null default now(),
  job_type         text not null default 'callout' check (job_type in ('callout', 'routine')),
  status           text not null default 'open' check (status in ('open', 'completed', 'invoiced', 'cancelled')),
  department       text not null,
  foreman_name     text not null default '',
  client_name      text not null default '',
  site_name        text not null default '',
  location_note    text not null default '',
  notes            text not null default '',
  items            jsonb not null default '[]'::jsonb,
  invoice_id       uuid,
  device_code      text not null default '',
  work_order       text not null default '',
  labour_hours     numeric(6,2) not null default 0,
  crew_count       integer not null default 0,
  vehicle_reg      text not null default '',
  number_typed     boolean not null default false
);

-- If you already created the old table, these bring it up to date safely:
alter table public.job_cards add column if not exists job_date    timestamptz not null default now();
alter table public.job_cards add column if not exists notes       text not null default '';
alter table public.job_cards add column if not exists device_code text not null default '';
alter table public.job_cards add column if not exists work_order   text not null default '';
alter table public.job_cards add column if not exists labour_hours numeric(6,2) not null default 0;
alter table public.job_cards add column if not exists crew_count   integer not null default 0;
alter table public.job_cards add column if not exists vehicle_reg  text not null default '';
alter table public.job_cards add column if not exists number_typed boolean not null default false;
create index if not exists job_cards_work_order_idx on public.job_cards (work_order);

-- Not unique on purpose: two phones without a device code could both make MS-2026-001 offline;
-- a unique index would then block that card from ever syncing. Rows are unique by id.
create index if not exists job_cards_number_idx on public.job_cards (job_card_number);
create index if not exists job_cards_client_date_idx on public.job_cards (client_name, job_date);
create index if not exists job_cards_status_idx on public.job_cards (status);

create or replace function public.set_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

drop trigger if exists job_cards_updated_at on public.job_cards;
create trigger job_cards_updated_at before update on public.job_cards
  for each row execute function public.set_updated_at();

alter table public.job_cards enable row level security;
-- No policies on purpose: the service_role key used by the Netlify Function bypasses RLS,
-- everyone else is denied.
