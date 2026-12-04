-- ProjectMatch: реальные проекты и приглашения между зарегистрированными людьми.
-- Выполнить в Supabase Dashboard > SQL Editor (после community.sql).
-- service_role остаётся секретом и в браузер не попадает.

create extension if not exists pgcrypto;

-- ---------- таблицы ----------

create table if not exists public.projects (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 2 and 80),
  owner_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.project_members (
  project_id uuid not null references public.projects(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'member' check (role in ('owner', 'member')),
  joined_at timestamptz not null default now(),
  primary key (project_id, user_id)
);

create table if not exists public.project_invites (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  inviter_id uuid not null references auth.users(id) on delete cascade,
  invitee_id uuid not null references auth.users(id) on delete cascade,
  message text not null default '' check (char_length(message) <= 500),
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined')),
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  check (inviter_id <> invitee_id)
);

create index if not exists project_members_user_idx on public.project_members(user_id);
create index if not exists project_invites_invitee_idx on public.project_invites(invitee_id, status);
create unique index if not exists project_invites_pending_uniq
  on public.project_invites(project_id, invitee_id) where status = 'pending';

alter table public.projects enable row level security;
alter table public.project_members enable row level security;
alter table public.project_invites enable row level security;

-- ---------- вспомогательные функции ----------
-- security definer: читают таблицы в обход RLS, чтобы политики не зацикливались.

create or replace function public.is_project_member(p_project uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.project_members m
    where m.project_id = p_project and m.user_id = auth.uid()
  );
$$;

create or replace function public.has_project_invite(p_project uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.project_invites i
    where i.project_id = p_project
      and i.invitee_id = auth.uid()
      and i.status = 'pending'
  );
$$;

-- Владелец автоматически становится участником проекта.
create or replace function public.projects_add_owner()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.project_members(project_id, user_id, role)
  values (new.id, new.owner_id, 'owner')
  on conflict (project_id, user_id) do update set role = 'owner';
  return new;
end;
$$;

drop trigger if exists projects_add_owner on public.projects;
create trigger projects_add_owner
  after insert on public.projects
  for each row execute function public.projects_add_owner();

-- Нельзя приглашать того, кто уже участвует в проекте.
create or replace function public.project_invites_check()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if exists (
    select 1 from public.project_members m
    where m.project_id = new.project_id and m.user_id = new.invitee_id
  ) then
    raise exception 'Этот человек уже участвует в проекте';
  end if;
  return new;
end;
$$;

drop trigger if exists project_invites_check on public.project_invites;
create trigger project_invites_check
  before insert on public.project_invites
  for each row execute function public.project_invites_check();

-- Приглашённый принимает приглашение: добавляем в участники и закрываем инвайт.
create or replace function public.accept_project_invite(p_invite uuid)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_project uuid;
  v_invitee uuid;
begin
  select project_id, invitee_id into v_project, v_invitee
  from public.project_invites
  where id = p_invite and status = 'pending';

  if v_project is null then
    raise exception 'Приглашение не найдено или уже обработано';
  end if;
  if v_invitee is distinct from auth.uid() then
    raise exception 'Это приглашение не для вас';
  end if;

  insert into public.project_members(project_id, user_id, role)
  values (v_project, auth.uid(), 'member')
  on conflict (project_id, user_id) do nothing;

  update public.project_invites
  set status = 'accepted', responded_at = now()
  where id = p_invite;

  return v_project;
end;
$$;

create or replace function public.decline_project_invite(p_invite uuid)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_invitee uuid;
begin
  select invitee_id into v_invitee
  from public.project_invites
  where id = p_invite and status = 'pending';

  if v_invitee is null then
    raise exception 'Приглашение не найдено или уже обработано';
  end if;
  if v_invitee is distinct from auth.uid() then
    raise exception 'Это приглашение не для вас';
  end if;

  update public.project_invites
  set status = 'declined', responded_at = now()
  where id = p_invite;

  return true;
end;
$$;

-- ---------- политики ----------

drop policy if exists "Projects visible to members and invitees" on public.projects;
create policy "Projects visible to members and invitees" on public.projects
  for select to authenticated
  using (owner_id = auth.uid() or public.is_project_member(id) or public.has_project_invite(id));

drop policy if exists "Members create own projects" on public.projects;
create policy "Members create own projects" on public.projects
  for insert to authenticated
  with check (owner_id = auth.uid());

drop policy if exists "Owners update their projects" on public.projects;
create policy "Owners update their projects" on public.projects
  for update to authenticated
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());

drop policy if exists "Owners delete their projects" on public.projects;
create policy "Owners delete their projects" on public.projects
  for delete to authenticated using (owner_id = auth.uid());

drop policy if exists "Members see project members" on public.project_members;
create policy "Members see project members" on public.project_members
  for select to authenticated using (public.is_project_member(project_id));

drop policy if exists "Members see their invites" on public.project_invites;
create policy "Members see their invites" on public.project_invites
  for select to authenticated
  using (inviter_id = auth.uid() or invitee_id = auth.uid());

drop policy if exists "Members invite to their projects" on public.project_invites;
create policy "Members invite to their projects" on public.project_invites
  for insert to authenticated
  with check (inviter_id = auth.uid() and public.is_project_member(project_id));

-- ---------- права ----------

grant select, insert, update, delete on public.projects to authenticated;
grant select on public.project_members to authenticated;
grant select, insert on public.project_invites to authenticated;

grant execute on function public.is_project_member(uuid) to authenticated;
grant execute on function public.has_project_invite(uuid) to authenticated;
grant execute on function public.accept_project_invite(uuid) to authenticated;
grant execute on function public.decline_project_invite(uuid) to authenticated;

revoke all on function public.accept_project_invite(uuid) from public, anon;
revoke all on function public.decline_project_invite(uuid) from public, anon;
revoke all on function public.is_project_member(uuid), public.has_project_invite(uuid) from public, anon;

-- Supabase по умолчанию выдаёт новые таблицы ролям anon/authenticated целиком.
-- Оставляем только нужное: TRUNCATE и REFERENCES через RLS не контролируются.
revoke all on public.projects, public.project_members, public.project_invites from anon;
revoke truncate, references, trigger
  on public.projects, public.project_members, public.project_invites
  from authenticated;

-- service_role нужен для администрирования и тестов; ключ хранится только на сервере.
grant select, insert, update, delete on public.projects, public.project_members, public.project_invites to service_role;

-- Realtime: бейдж «Приглашения» обновляется без перезагрузки страницы.
do $$ begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'project_invites'
  ) then
    alter publication supabase_realtime add table public.project_invites;
  end if;
end $$;

notify pgrst, 'reload schema';
