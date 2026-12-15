-- ============================================================================
-- CiteTrace LaTeX — Supabase PostgreSQL Schema (Free Tier, 100-200 Users)
-- Features: Projects, Files, Token-Based Collaborators, & Diff Change Logs
-- ============================================================================

create extension if not exists "pgcrypto";

-- 1. Projects
create table if not exists public.projects (
  id text primary key,
  name text not null,
  owner_id uuid references auth.users(id) on delete set null,
  owner_name text not null default 'Pemilik Proyek',
  main_document_file_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2. Project Files (.tex, .bib, .sty, metadata for PDFs/images stored in R2/Storage)
create table if not exists public.project_files (
  id text primary key,
  project_id text not null references public.projects(id) on delete cascade,
  name text not null,
  kind text not null check (kind in ('tex', 'bib', 'sty', 'image', 'asset-pdf', 'pdf')),
  folder text,
  content text,
  storage_key text,
  citation_key text,
  size_bytes bigint default 0,
  updated_at timestamptz not null default now()
);

create index if not exists idx_project_files_project on public.project_files(project_id);

-- 3. Project Members (Owner, Editor, Viewer)
create table if not exists public.project_members (
  id uuid primary key default gen_random_uuid(),
  project_id text not null references public.projects(id) on delete cascade,
  user_id uuid references auth.users(id) on delete cascade,
  display_name text not null,
  email text,
  role text not null check (role in ('owner', 'editor', 'viewer')) default 'editor',
  joined_via_token text,
  joined_at timestamptz not null default now(),
  unique (project_id, user_id)
);

create index if not exists idx_project_members_project on public.project_members(project_id);
create index if not exists idx_project_members_user on public.project_members(user_id);

-- 4. Project Invite Tokens (e.g. CT-8F4K-92XA)
create table if not exists public.project_invite_tokens (
  id uuid primary key default gen_random_uuid(),
  project_id text not null references public.projects(id) on delete cascade,
  token text not null unique,
  role text not null check (role in ('editor', 'viewer')) default 'editor',
  created_by_name text not null,
  max_uses integer not null default 10 check (max_uses >= 1 and max_uses <= 200),
  used_count integer not null default 0,
  expires_at timestamptz not null,
  revoked boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists idx_invite_tokens_token on public.project_invite_tokens(token);
create index if not exists idx_invite_tokens_project on public.project_invite_tokens(project_id);

-- 5. Project Change Logs (Audit Trail + Compact Unified Diff + Optional Snapshot)
create table if not exists public.project_change_logs (
  id uuid primary key default gen_random_uuid(),
  project_id text not null references public.projects(id) on delete cascade,
  file_id text,
  file_name text,
  actor_id text not null,
  actor_name text not null,
  action text not null check (
    action in (
      'edit_file',
      'create_file',
      'rename_file',
      'delete_file',
      'upload_pdf',
      'delete_pdf',
      'join_collaborator',
      'revoke_token',
      'restore_version',
      'compile'
    )
  ),
  summary text not null,
  added_lines integer not null default 0,
  removed_lines integer not null default 0,
  diff_patch text,
  content_snapshot text,
  created_at timestamptz not null default now()
);

create index if not exists idx_change_logs_project_time
  on public.project_change_logs(project_id, created_at desc);

-- ============================================================================
-- Row-Level Security (RLS) Policies
-- ============================================================================
alter table public.projects enable row level security;
alter table public.project_files enable row level security;
alter table public.project_members enable row level security;
alter table public.project_invite_tokens enable row level security;
alter table public.project_change_logs enable row level security;

-- Helper: check if current authenticated user is a member of project_id
create or replace function public.is_project_member(p_project_id text)
returns boolean
language sql
security definer
stable
as $$
  select exists (
    select 1 from public.project_members
    where project_id = p_project_id
      and user_id = auth.uid()
  );
$$;

create or replace function public.is_project_editor(p_project_id text)
returns boolean
language sql
security definer
stable
as $$
  select exists (
    select 1 from public.project_members
    where project_id = p_project_id
      and user_id = auth.uid()
      and role in ('owner', 'editor')
  );
$$;

-- Projects policies
create policy "Members can view projects" on public.projects
  for select using (owner_id = auth.uid() or public.is_project_member(id));

create policy "Owners can update projects" on public.projects
  for update using (owner_id = auth.uid() or public.is_project_editor(id));

create policy "Authenticated users can create projects" on public.projects
  for insert with check (auth.uid() is not null);

-- Files policies
create policy "Members can read files" on public.project_files
  for select using (public.is_project_member(project_id));

create policy "Editors can modify files" on public.project_files
  for all using (public.is_project_editor(project_id));

-- Members policies
create policy "Members can view roster" on public.project_members
  for select using (public.is_project_member(project_id));

-- Change logs policies
create policy "Members can read change logs" on public.project_change_logs
  for select using (public.is_project_member(project_id));

create policy "Editors can insert change logs" on public.project_change_logs
  for insert with check (public.is_project_editor(project_id));
