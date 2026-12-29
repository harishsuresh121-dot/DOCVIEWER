-- DOCVIEWER feedback table
-- Run this once in the Supabase Dashboard -> SQL Editor.
--
-- The mobile app uses the public anon/publishable key and can only INSERT.
-- Reading, editing and deleting rows is done from the Supabase Dashboard
-- (service_role / postgres), so the public key can never read other people's
-- feedback. This file is safe to run again.

create table if not exists public.feedback (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  kind text not null default 'feedback' check (kind in ('feedback', 'feature')),
  message text not null check (char_length(btrim(message)) between 1 and 4000),
  app_version text check (app_version is null or char_length(app_version) <= 32),
  platform text check (platform is null or char_length(platform) <= 32),
  language text check (language is null or char_length(language) <= 16)
);

comment on table public.feedback is
  'Feedback sent from DOCVIEWER. Public clients may only insert; read rows in the Supabase Dashboard.';

alter table public.feedback enable row level security;

-- Remove any broad default grants, then allow only the columns the app sends.
-- created_at is filled by the database default and is not writable by clients.
revoke all on table public.feedback from anon, authenticated;
grant usage on schema public to anon, authenticated;
grant insert (id, kind, message, app_version, platform, language)
  on table public.feedback to anon, authenticated;

drop policy if exists "DOCVIEWER feedback insert only" on public.feedback;
create policy "DOCVIEWER feedback insert only"
  on public.feedback
  for insert
  to anon, authenticated
  with check (
    kind in ('feedback', 'feature')
    and char_length(btrim(message)) between 1 and 4000
    and (app_version is null or char_length(app_version) <= 32)
    and (platform is null or char_length(platform) <= 32)
    and (language is null or char_length(language) <= 16)
  );
