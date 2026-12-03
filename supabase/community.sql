-- ProjectMatch community: run this in Supabase Dashboard > SQL Editor.
-- Never put a service_role key in the website.
create extension if not exists pgcrypto;

create table if not exists public.community_profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null check (char_length(display_name) between 2 and 32),
  bio text not null default '' check (char_length(bio) <= 280),
  role text not null default '' check (char_length(role) <= 60),
  grade text not null default '' check (char_length(grade) <= 30),
  city text not null default '' check (char_length(city) <= 60),
  skills text not null default '' check (char_length(skills) <= 240),
  interests text not null default '' check (char_length(interests) <= 240),
  looking_for text not null default '' check (char_length(looking_for) <= 240),
  tone text not null default 'violet' check (char_length(tone) <= 20),
  created_at timestamptz not null default now()
);

-- Для уже созданной таблицы: добавить поля личного профиля.
alter table public.community_profiles
  add column if not exists role text not null default '',
  add column if not exists grade text not null default '',
  add column if not exists city text not null default '',
  add column if not exists skills text not null default '',
  add column if not exists interests text not null default '',
  add column if not exists looking_for text not null default '',
  add column if not exists tone text not null default 'violet';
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

-- PostgREST кэширует схему таблиц. После добавления колонок просим
-- Supabase обновить кэш сразу, иначе REST API продолжит отвечать
-- «Could not find the 'city' column ... in the schema cache».
notify pgrst, 'reload schema';
