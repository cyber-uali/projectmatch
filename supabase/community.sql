-- ProjectMatch community: run this in Supabase Dashboard > SQL Editor.
-- Never put a service_role key in the website.
create extension if not exists pgcrypto;

create table if not exists public.community_profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null check (char_length(display_name) between 2 and 32),
  bio text not null default '' check (char_length(bio) <= 280),
  created_at timestamptz not null default now()
);
alter table public.community_profiles enable row level security;
drop policy if exists "Profiles are visible to signed-in members" on public.community_profiles;
create policy "Profiles are visible to signed-in members" on public.community_profiles
  for select to authenticated using (true);
drop policy if exists "Members create their own profile" on public.community_profiles;
create policy "Members create their own profile" on public.community_profiles
  for insert to authenticated with check (id = auth.uid());
drop policy if exists "Members update their own profile" on public.community_profiles;
create policy "Members update their own profile" on public.community_profiles
  for update to authenticated using (id = auth.uid()) with check (id = auth.uid());
grant select, insert, update on public.community_profiles to authenticated;

create table if not exists public.direct_threads (
  id uuid primary key default gen_random_uuid(),
  user_a uuid not null references auth.users(id) on delete cascade,
  user_b uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  check (user_a < user_b),
  unique (user_a, user_b)
);
alter table public.direct_threads enable row level security;
drop policy if exists "Members read their threads" on public.direct_threads;
create policy "Members read their threads" on public.direct_threads
  for select to authenticated using (auth.uid() in (user_a, user_b));
drop policy if exists "Members create threads with themselves" on public.direct_threads;
create policy "Members create threads with themselves" on public.direct_threads
  for insert to authenticated with check (auth.uid() in (user_a, user_b) and user_a <> user_b);
grant select, insert on public.direct_threads to authenticated;

create table if not exists public.direct_messages (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid not null references public.direct_threads(id) on delete cascade,
  sender_id uuid not null references auth.users(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 1000),
  created_at timestamptz not null default now()
);
create index if not exists direct_messages_thread_created_idx on public.direct_messages(thread_id, created_at);
alter table public.direct_messages enable row level security;
drop policy if exists "Thread members read messages" on public.direct_messages;
create policy "Thread members read messages" on public.direct_messages
  for select to authenticated using (exists (
    select 1 from public.direct_threads t where t.id = thread_id and auth.uid() in (t.user_a, t.user_b)
  ));
drop policy if exists "Members send as themselves" on public.direct_messages;
create policy "Members send as themselves" on public.direct_messages
  for insert to authenticated with check (sender_id = auth.uid() and exists (
    select 1 from public.direct_threads t where t.id = thread_id and auth.uid() in (t.user_a, t.user_b)
  ));
grant select, insert on public.direct_messages to authenticated;

-- Enable realtime updates for newly sent messages.
do $$ begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'direct_messages'
  ) then
    alter publication supabase_realtime add table public.direct_messages;
  end if;
end $$;
