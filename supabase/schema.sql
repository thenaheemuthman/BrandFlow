-- BrandFlow AI Phase 1 PostgreSQL Schema for Supabase
-- Run this SQL inside the Supabase SQL Editor when enabling Supabase persistence.

create extension if not exists "pgcrypto";

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = pg_catalog.now();
  return new;
end;
$$;

create table if not exists public.workspace_profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text not null default 'Workspace Owner',
  email text not null default '',
  role text not null default 'Brand Strategist',
  organization text not null default 'BrandFlow Workspace',
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_workspace_profiles_updated_at on public.workspace_profiles;
create trigger trg_workspace_profiles_updated_at
  before update on public.workspace_profiles
  for each row execute function public.set_updated_at();

create table if not exists public.brands (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  brand_name text not null,
  business_description text not null,
  industry text not null,
  products_or_services text not null,
  target_market text not null,
  primary_location text not null,
  website_url text not null default '',
  social_links text not null default '',
  existing_mission text not null default '',
  existing_vision text not null default '',
  marketing_challenges text not null default '',
  business_goals text not null default '',
  competitors text not null default '',
  additional_notes text not null default '',
  module_statuses jsonb not null default '{
    "brandFoundation": "not_started",
    "brandMessaging": "not_started",
    "customerIntelligence": "not_started",
    "marketingStrategy": "not_started",
    "contentStrategy": "not_started",
    "contentCalendar": "not_started",
    "contentStudio": "not_started"
  }'::jsonb,
  content_pieces_count integer not null default 0,
  pending_approvals_count integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_accessed_at timestamptz not null default now()
);

drop trigger if exists trg_brands_updated_at on public.brands;
create trigger trg_brands_updated_at
  before update on public.brands
  for each row execute function public.set_updated_at();

create index if not exists idx_brands_user_id on public.brands (user_id);
create index if not exists idx_brands_updated_at on public.brands (updated_at desc);

create table if not exists public.brand_activities (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  brand_id uuid references public.brands (id) on delete set null,
  brand_name text not null,
  type text not null,
  description text not null,
  created_at timestamptz not null default now(),
  constraint brand_activities_type_check
    check (
      type in (
        'brand_created',
        'brand_updated',
        'workspace_accessed',
        'brand_deleted',
        'module_updated',
        'module_completed'
      )
    )
);

create index if not exists idx_brand_activities_user_id on public.brand_activities (user_id, created_at desc);

-- Enable Row Level Security (RLS) for future Supabase Auth multi-user isolation
alter table public.workspace_profiles enable row level security;
alter table public.brands enable row level security;
alter table public.brand_activities enable row level security;

revoke all on table public.workspace_profiles from anon;
grant select, insert, update on table public.workspace_profiles to authenticated;

revoke all on table public.brands from anon;
grant select, insert, update, delete on table public.brands to authenticated;

revoke all on table public.brand_activities from anon;
grant select, insert on table public.brand_activities to authenticated;

create policy "Users manage their own profile"
  on public.workspace_profiles
  for all
  using (auth.uid() = id)
  with check (auth.uid() = id);

create policy "Users manage their own brands"
  on public.brands
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create policy "Users view their own brand activities"
  on public.brand_activities
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- Phase 2A: Persisted Brand Strategy Modules (Brand Foundation & Brand Messaging)
create table if not exists public.brand_strategy_modules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  brand_id uuid not null references public.brands (id) on delete cascade,
  module_key text not null,
  status text not null default 'not_started',
  content jsonb not null default '{}'::jsonb,
  prompt_id text,
  prompt_version text,
  model text,
  generated_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint chk_brand_strategy_modules_module_key
    check (module_key in ('brandFoundation', 'brandMessaging', 'customerIntelligence', 'marketingStrategy', 'contentStrategy')),
  constraint chk_brand_strategy_modules_status
    check (status in ('not_started', 'in_progress', 'completed')),
  constraint uq_brand_strategy_modules_brand_module
    unique (brand_id, module_key)
);

drop trigger if exists trg_brand_strategy_modules_updated_at on public.brand_strategy_modules;
create trigger trg_brand_strategy_modules_updated_at
  before update on public.brand_strategy_modules
  for each row execute function public.set_updated_at();

create index if not exists idx_brand_strategy_modules_user_id
  on public.brand_strategy_modules (user_id);

create index if not exists idx_brand_strategy_modules_brand_id
  on public.brand_strategy_modules (brand_id);

create index if not exists idx_brand_strategy_modules_user_brand
  on public.brand_strategy_modules (user_id, brand_id);

revoke all on table public.brand_strategy_modules from anon;
grant select, insert, update, delete on table public.brand_strategy_modules to authenticated;

alter table public.brand_strategy_modules enable row level security;

create policy "Users view their own brand strategy modules"
  on public.brand_strategy_modules
  for select
  to authenticated
  using (
    user_id = auth.uid()
    and exists (
      select 1
      from public.brands b
      where b.id = brand_id
        and b.user_id = auth.uid()
    )
  );

create policy "Users create strategy modules for their own brands"
  on public.brand_strategy_modules
  for insert
  to authenticated
  with check (
    user_id = auth.uid()
    and exists (
      select 1
      from public.brands b
      where b.id = brand_id
        and b.user_id = auth.uid()
    )
  );

create policy "Users update their own brand strategy modules"
  on public.brand_strategy_modules
  for update
  to authenticated
  using (
    user_id = auth.uid()
    and exists (
      select 1
      from public.brands b
      where b.id = brand_id
        and b.user_id = auth.uid()
    )
  )
  with check (
    user_id = auth.uid()
    and exists (
      select 1
      from public.brands b
      where b.id = brand_id
        and b.user_id = auth.uid()
    )
  );

create policy "Users delete their own brand strategy modules"
  on public.brand_strategy_modules
  for delete
  to authenticated
  using (
    user_id = auth.uid()
    and exists (
      select 1
      from public.brands b
      where b.id = brand_id
        and b.user_id = auth.uid()
    )
  );

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = pg_catalog.now();
  return new;
end;
$$;

create table if not exists public.content_calendars (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  brand_id uuid not null references public.brands(id) on delete cascade,
  name text not null,
  start_date date not null,
  end_date date not null,
  duration_days integer not null default 30,
  status text not null default 'draft',
  settings jsonb not null default '{}'::jsonb,
  upstream_snapshot jsonb not null default '{}'::jsonb,
  generation_state jsonb,
  prompt_id text,
  prompt_version text,
  model text,
  generated_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint content_calendars_status_check check (
    status in ('draft', 'generating', 'partial', 'active', 'completed', 'archived')
  ),
  constraint content_calendars_duration_check check (
    duration_days >= 1 and duration_days <= 90
  ),
  constraint content_calendars_date_range_check check (
    end_date >= start_date
  )
);

create table if not exists public.content_calendar_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  brand_id uuid not null references public.brands(id) on delete cascade,
  calendar_id uuid not null references public.content_calendars(id) on delete cascade,
  scheduled_date date not null,
  suggested_time text not null default '',
  platform text not null,
  title text not null,
  content_pillar text not null default '',
  content_theme text not null default '',
  content_format text not null default '',
  content_series text not null default '',
  target_audience text not null default '',
  audience_pain_point text not null default '',
  content_objective text not null default '',
  related_marketing_objective text not null default '',
  core_message text not null default '',
  suggested_angle text not null default '',
  intended_cta text not null default '',
  relevant_kpi text not null default '',
  production_notes text not null default '',
  workflow_status text not null default 'planned',
  batch_index integer,
  source text not null default 'ai_generated',
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint content_calendar_items_workflow_status_check check (
    workflow_status in (
      'planned',
      'in_progress',
      'ready_for_review',
      'approved',
      'published',
      'skipped'
    )
  ),
  constraint content_calendar_items_source_check check (
    source in ('ai_generated', 'edited_ai', 'manual')
  )
);

create index if not exists idx_content_calendars_brand_updated
  on public.content_calendars (brand_id, updated_at desc);

create index if not exists idx_content_calendars_user_brand
  on public.content_calendars (user_id, brand_id);

create index if not exists idx_content_calendar_items_calendar_date
  on public.content_calendar_items (calendar_id, scheduled_date asc, sort_order asc);

create index if not exists idx_content_calendar_items_brand_status
  on public.content_calendar_items (brand_id, workflow_status);

create index if not exists idx_content_calendar_items_user_calendar
  on public.content_calendar_items (user_id, calendar_id);

drop trigger if exists trg_content_calendars_updated_at on public.content_calendars;
create trigger trg_content_calendars_updated_at
  before update on public.content_calendars
  for each row execute function public.set_updated_at();

drop trigger if exists trg_content_calendar_items_updated_at on public.content_calendar_items;
create trigger trg_content_calendar_items_updated_at
  before update on public.content_calendar_items
  for each row execute function public.set_updated_at();

alter table public.content_calendars enable row level security;
alter table public.content_calendar_items enable row level security;

revoke all on public.content_calendars from anon;
revoke all on public.content_calendar_items from anon;

grant select, insert, update, delete on public.content_calendars to authenticated;
grant select, insert, update, delete on public.content_calendar_items to authenticated;

drop policy if exists "content_calendars_select_own" on public.content_calendars;
create policy "content_calendars_select_own"
  on public.content_calendars for select to authenticated
  using (
    user_id = auth.uid()
    and exists (
      select 1 from public.brands b
      where b.id = brand_id and b.user_id = auth.uid()
    )
  );

drop policy if exists "content_calendars_insert_own" on public.content_calendars;
create policy "content_calendars_insert_own"
  on public.content_calendars for insert to authenticated
  with check (
    user_id = auth.uid()
    and exists (
      select 1 from public.brands b
      where b.id = brand_id and b.user_id = auth.uid()
    )
  );

drop policy if exists "content_calendars_update_own" on public.content_calendars;
create policy "content_calendars_update_own"
  on public.content_calendars for update to authenticated
  using (
    user_id = auth.uid()
    and exists (
      select 1 from public.brands b
      where b.id = brand_id and b.user_id = auth.uid()
    )
  )
  with check (
    user_id = auth.uid()
    and exists (
      select 1 from public.brands b
      where b.id = brand_id and b.user_id = auth.uid()
    )
  );

drop policy if exists "content_calendars_delete_own" on public.content_calendars;
create policy "content_calendars_delete_own"
  on public.content_calendars for delete to authenticated
  using (
    user_id = auth.uid()
    and exists (
      select 1 from public.brands b
      where b.id = brand_id and b.user_id = auth.uid()
    )
  );

drop policy if exists "content_calendar_items_select_own" on public.content_calendar_items;
create policy "content_calendar_items_select_own"
  on public.content_calendar_items for select to authenticated
  using (
    user_id = auth.uid()
    and exists (
      select 1 from public.content_calendars c
      where c.id = calendar_id
        and c.brand_id = brand_id
        and c.user_id = auth.uid()
    )
  );

drop policy if exists "content_calendar_items_insert_own" on public.content_calendar_items;
create policy "content_calendar_items_insert_own"
  on public.content_calendar_items for insert to authenticated
  with check (
    user_id = auth.uid()
    and exists (
      select 1 from public.content_calendars c
      where c.id = calendar_id
        and c.brand_id = brand_id
        and c.user_id = auth.uid()
    )
  );

drop policy if exists "content_calendar_items_update_own" on public.content_calendar_items;
create policy "content_calendar_items_update_own"
  on public.content_calendar_items for update to authenticated
  using (
    user_id = auth.uid()
    and exists (
      select 1 from public.content_calendars c
      where c.id = calendar_id
        and c.brand_id = brand_id
        and c.user_id = auth.uid()
    )
  )
  with check (
    user_id = auth.uid()
    and exists (
      select 1 from public.content_calendars c
      where c.id = calendar_id
        and c.brand_id = brand_id
        and c.user_id = auth.uid()
    )
  );

drop policy if exists "content_calendar_items_delete_own" on public.content_calendar_items;
create policy "content_calendar_items_delete_own"
  on public.content_calendar_items for delete to authenticated
  using (
    user_id = auth.uid()
    and exists (
      select 1 from public.content_calendars c
      where c.id = calendar_id
        and c.brand_id = brand_id
        and c.user_id = auth.uid()
    )
  );

-- ============================================================================
-- PHASE 2B: CONTENT STUDIO (content_assets & content_asset_versions)
-- ============================================================================

create table if not exists public.content_assets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  brand_id uuid not null references public.brands (id) on delete cascade,
  calendar_id uuid references public.content_calendars (id) on delete set null,
  calendar_item_id uuid references public.content_calendar_items (id) on delete set null,
  title text not null,
  platform text not null,
  format_category text not null default 'social_post' check (
    format_category in (
      'social_post',
      'educational_post',
      'promotional_post',
      'story_post',
      'short_video_script',
      'carousel',
      'long_form_article',
      'platform_adaptation'
    )
  ),
  format_label text not null default '',
  content_pillar text not null default '',
  content_theme text not null default '',
  target_audience text not null default '',
  content_objective text not null default '',
  tone_of_voice text not null default '',
  content_length text not null default 'medium' check (
    content_length in ('short', 'medium', 'long')
  ),
  scheduled_date date,
  workflow_status text not null default 'draft' check (
    workflow_status in (
      'draft',
      'in_progress',
      'ready_for_review',
      'approved',
      'published',
      'archived'
    )
  ),
  source text not null default 'ai_generated' check (
    source in ('ai_generated', 'edited_ai', 'manual')
  ),
  current_version_number integer not null default 1 check (current_version_number >= 1),
  approved_version_number integer,
  approved_at timestamptz,
  published_at timestamptz,
  body jsonb not null default '{}'::jsonb,
  generation_options jsonb not null default '{}'::jsonb,
  handoff_snapshot jsonb,
  prompt_id text,
  prompt_version text,
  model text,
  generated_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_content_assets_brand_updated
  on public.content_assets (brand_id, updated_at desc);

create index if not exists idx_content_assets_user_brand_status
  on public.content_assets (user_id, brand_id, workflow_status);

create index if not exists idx_content_assets_calendar_item
  on public.content_assets (brand_id, calendar_item_id)
  where calendar_item_id is not null;

create index if not exists idx_content_assets_brand_platform_format
  on public.content_assets (brand_id, platform, format_category);

create table if not exists public.content_asset_versions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  brand_id uuid not null references public.brands (id) on delete cascade,
  asset_id uuid not null references public.content_assets (id) on delete cascade,
  version_number integer not null check (version_number >= 1),
  title text not null default '',
  body jsonb not null default '{}'::jsonb,
  change_summary text not null default '',
  action_type text not null default 'initial',
  source text not null default 'ai_generated' check (
    source in ('ai_generated', 'edited_ai', 'manual')
  ),
  prompt_id text,
  prompt_version text,
  model text,
  created_at timestamptz not null default now(),
  unique (asset_id, version_number)
);

create index if not exists idx_content_asset_versions_asset_ver
  on public.content_asset_versions (asset_id, version_number desc);

create index if not exists idx_content_asset_versions_user_brand
  on public.content_asset_versions (user_id, brand_id);

drop trigger if exists trg_content_assets_updated_at on public.content_assets;
create trigger trg_content_assets_updated_at
  before update on public.content_assets
  for each row execute function public.set_updated_at();

create or replace function public.validate_content_asset_calendar_link()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.calendar_item_id is not null and new.calendar_id is null then
    raise exception 'Content asset cannot have calendar_item_id (%) without calendar_id',
      new.calendar_item_id
      using errcode = '23514';
  end if;

  if new.calendar_id is not null and new.calendar_item_id is null then
    if not exists (
      select 1
      from public.content_calendars c
      where c.id = new.calendar_id
        and c.brand_id = new.brand_id
        and c.user_id = new.user_id
    ) then
      raise exception 'Content asset calendar_id (%) does not exist or belong to brand (%)',
        new.calendar_id, new.brand_id
        using errcode = '23514';
    end if;
  end if;

  if new.calendar_id is not null and new.calendar_item_id is not null then
    if not exists (
      select 1
      from public.content_calendar_items ci
      where ci.id = new.calendar_item_id
        and ci.calendar_id = new.calendar_id
        and ci.brand_id = new.brand_id
        and ci.user_id = new.user_id
    ) then
      raise exception 'Content asset calendar_item_id (%) does not belong to calendar_id (%) for brand (%)',
        new.calendar_item_id, new.calendar_id, new.brand_id
        using errcode = '23514';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_content_assets_validate_calendar_link on public.content_assets;
create trigger trg_content_assets_validate_calendar_link
  before insert or update of calendar_id, calendar_item_id, brand_id, user_id
  on public.content_assets
  for each row execute function public.validate_content_asset_calendar_link();

alter table public.content_assets enable row level security;
alter table public.content_asset_versions enable row level security;

revoke all on public.content_assets from anon;
revoke all on public.content_asset_versions from anon;

grant select, insert, update, delete on public.content_assets to authenticated;
revoke update, delete on public.content_asset_versions from authenticated;
grant select, insert on public.content_asset_versions to authenticated;

drop policy if exists "content_assets_select_own" on public.content_assets;
create policy "content_assets_select_own"
  on public.content_assets for select to authenticated
  using (
    user_id = auth.uid()
    and exists (
      select 1 from public.brands b
      where b.id = brand_id and b.user_id = auth.uid()
    )
  );

drop policy if exists "content_assets_insert_own" on public.content_assets;
create policy "content_assets_insert_own"
  on public.content_assets for insert to authenticated
  with check (
    user_id = auth.uid()
    and exists (
      select 1 from public.brands b
      where b.id = brand_id and b.user_id = auth.uid()
    )
    and (
      calendar_id is null
      or exists (
        select 1 from public.content_calendars c
        where c.id = calendar_id
          and c.brand_id = brand_id
          and c.user_id = auth.uid()
      )
    )
    and (
      calendar_item_id is null
      or exists (
        select 1 from public.content_calendar_items ci
        where ci.id = calendar_item_id
          and ci.brand_id = brand_id
          and ci.user_id = auth.uid()
          and (calendar_id is null or ci.calendar_id = calendar_id)
      )
    )
  );

drop policy if exists "content_assets_update_own" on public.content_assets;
create policy "content_assets_update_own"
  on public.content_assets for update to authenticated
  using (
    user_id = auth.uid()
    and exists (
      select 1 from public.brands b
      where b.id = brand_id and b.user_id = auth.uid()
    )
  )
  with check (
    user_id = auth.uid()
    and exists (
      select 1 from public.brands b
      where b.id = brand_id and b.user_id = auth.uid()
    )
    and (
      calendar_id is null
      or exists (
        select 1 from public.content_calendars c
        where c.id = calendar_id
          and c.brand_id = brand_id
          and c.user_id = auth.uid()
      )
    )
    and (
      calendar_item_id is null
      or exists (
        select 1 from public.content_calendar_items ci
        where ci.id = calendar_item_id
          and ci.brand_id = brand_id
          and ci.user_id = auth.uid()
          and (calendar_id is null or ci.calendar_id = calendar_id)
      )
    )
  );

drop policy if exists "content_assets_delete_own" on public.content_assets;
create policy "content_assets_delete_own"
  on public.content_assets for delete to authenticated
  using (
    user_id = auth.uid()
    and exists (
      select 1 from public.brands b
      where b.id = brand_id and b.user_id = auth.uid()
    )
  );

drop policy if exists "content_asset_versions_select_own" on public.content_asset_versions;
create policy "content_asset_versions_select_own"
  on public.content_asset_versions for select to authenticated
  using (
    user_id = auth.uid()
    and exists (
      select 1 from public.content_assets a
      where a.id = asset_id
        and a.brand_id = brand_id
        and a.user_id = auth.uid()
    )
  );

drop policy if exists "content_asset_versions_insert_own" on public.content_asset_versions;
create policy "content_asset_versions_insert_own"
  on public.content_asset_versions for insert to authenticated
  with check (
    user_id = auth.uid()
    and exists (
      select 1 from public.content_assets a
      where a.id = asset_id
        and a.brand_id = brand_id
        and a.user_id = auth.uid()
    )
  );

drop policy if exists "content_asset_versions_update_own" on public.content_asset_versions;
drop policy if exists "content_asset_versions_delete_own" on public.content_asset_versions;

-- ============================================================================
-- PHASE 4B: DATABASE INTEGRITY & TRANSACTIONAL PERSISTENCE (DEF-07 & DEF-09)
-- ============================================================================

alter table public.content_calendar_items
  add column if not exists operation_id text;

create index if not exists idx_content_calendar_items_operation_id
  on public.content_calendar_items (calendar_id, operation_id)
  where operation_id is not null;

create or replace function public.validate_content_calendar_item_date_window()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_start_date date;
  v_end_date date;
begin
  select c.start_date, c.end_date
    into v_start_date, v_end_date
  from public.content_calendars c
  where c.id = new.calendar_id
    and c.brand_id = new.brand_id
    and c.user_id = new.user_id;

  if not found then
    raise exception 'Content calendar (%) does not exist or belong to brand (%)',
      new.calendar_id, new.brand_id
      using errcode = '23514';
  end if;

  if new.scheduled_date < v_start_date or new.scheduled_date > v_end_date then
    raise exception 'Scheduled date (%) must fall within calendar window (% to %)',
      new.scheduled_date, v_start_date, v_end_date
      using errcode = '23514';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_content_calendar_items_validate_date_window on public.content_calendar_items;
create trigger trg_content_calendar_items_validate_date_window
  before insert or update of scheduled_date, calendar_id, brand_id, user_id
  on public.content_calendar_items
  for each row execute function public.validate_content_calendar_item_date_window();

create or replace function public.validate_content_calendar_date_range_change()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.end_date < new.start_date then
    raise exception 'endDate (%) cannot be earlier than startDate (%)',
      new.end_date, new.start_date
      using errcode = '23514';
  end if;

  if (new.start_date is distinct from old.start_date or new.end_date is distinct from old.end_date)
     and exists (
       select 1
       from public.content_calendar_items ci
       where ci.calendar_id = new.id
         and ci.brand_id = new.brand_id
         and ci.user_id = new.user_id
         and (ci.scheduled_date < new.start_date or ci.scheduled_date > new.end_date)
     ) then
    raise exception 'Cannot update calendar window (% to %) because existing calendar items fall outside the range.',
      new.start_date, new.end_date
      using errcode = '23514';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_content_calendars_validate_date_range on public.content_calendars;
create trigger trg_content_calendars_validate_date_range
  before update of start_date, end_date
  on public.content_calendars
  for each row execute function public.validate_content_calendar_date_range_change();

create or replace function public.replace_content_calendar_batch(
  p_brand_id uuid,
  p_calendar_id uuid,
  p_items jsonb,
  p_replace_batch_index integer default null,
  p_operation_id text default null
)
returns setof public.content_calendar_items
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_cal public.content_calendars%rowtype;
  v_op_id text := nullif(pg_catalog.btrim(coalesce(p_operation_id, '')), '');
  v_item jsonb;
  v_idx integer := 0;
  v_scheduled_date_text text;
  v_scheduled_date date;
  v_platform text;
  v_title text;
  v_workflow_status text;
  v_source text;
  v_batch_text text;
  v_batch_index integer;
begin
  if v_uid is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  if p_brand_id is null or p_calendar_id is null then
    raise exception 'brand_id and calendar_id are required.' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.brands b
    where b.id = p_brand_id and b.user_id = v_uid
  ) then
    raise exception 'Brand not found or access denied.' using errcode = 'P0002';
  end if;

  select *
    into v_cal
  from public.content_calendars c
  where c.id = p_calendar_id
    and c.brand_id = p_brand_id
    and c.user_id = v_uid
  for update;

  if not found then
    raise exception 'Content calendar not found for this brand.' using errcode = '23514';
  end if;

  if p_replace_batch_index is not null and p_replace_batch_index < 0 then
    raise exception 'replaceBatchIndex must be a non-negative integer.' using errcode = '22023';
  end if;

  if p_items is null or pg_catalog.jsonb_typeof(p_items) <> 'array' then
    raise exception 'items must be a non-empty array of calendar entries.' using errcode = '22023';
  end if;

  if pg_catalog.jsonb_array_length(p_items) = 0 then
    raise exception 'items must be a non-empty array of calendar entries.' using errcode = '22023';
  end if;

  if pg_catalog.jsonb_array_length(p_items) > 35 then
    raise exception 'Batch cannot exceed 35 calendar entries at once.' using errcode = '22023';
  end if;

  if v_op_id is not null and exists (
    select 1
    from public.content_calendar_items ci
    where ci.calendar_id = p_calendar_id
      and ci.brand_id = p_brand_id
      and ci.user_id = v_uid
      and ci.operation_id = v_op_id
  ) then
    return query
    select *
    from public.content_calendar_items ci
    where ci.calendar_id = p_calendar_id
      and ci.brand_id = p_brand_id
      and ci.user_id = v_uid
      and ci.operation_id = v_op_id
    order by ci.scheduled_date asc, ci.sort_order asc, ci.created_at asc;
    return;
  end if;

  for v_item in select value from pg_catalog.jsonb_array_elements(p_items)
  loop
    v_idx := v_idx + 1;
    if pg_catalog.jsonb_typeof(v_item) <> 'object' then
      raise exception 'Calendar item % must be a JSON object.', v_idx using errcode = '22023';
    end if;

    v_scheduled_date_text := pg_catalog.btrim(
      coalesce(v_item->>'scheduled_date', v_item->>'scheduledDate', '')
    );
    if v_scheduled_date_text !~ '^\d{4}-\d{2}-\d{2}$' then
      raise exception 'scheduledDate must be a valid YYYY-MM-DD date.' using errcode = '23514';
    end if;

    begin
      v_scheduled_date := v_scheduled_date_text::date;
    exception when others then
      raise exception 'scheduledDate must be a valid YYYY-MM-DD date.' using errcode = '23514';
    end;

    if v_scheduled_date < v_cal.start_date or v_scheduled_date > v_cal.end_date then
      raise exception 'Scheduled date (%) must fall within calendar window (% to %)',
        v_scheduled_date_text, v_cal.start_date, v_cal.end_date
        using errcode = '23514';
    end if;

    v_platform := pg_catalog.btrim(coalesce(v_item->>'platform', ''));
    if v_platform = '' then
      raise exception 'platform is required.' using errcode = '23514';
    end if;

    v_title := pg_catalog.btrim(coalesce(v_item->>'title', ''));
    if pg_catalog.char_length(v_title) < 2 then
      raise exception 'title must be at least 2 characters.' using errcode = '23514';
    end if;

    v_workflow_status := pg_catalog.btrim(
      coalesce(v_item->>'workflow_status', v_item->>'workflowStatus', 'planned')
    );
    if v_workflow_status not in (
      'planned', 'in_progress', 'ready_for_review', 'approved', 'published', 'skipped'
    ) then
      raise exception 'Invalid workflowStatus: %', v_workflow_status using errcode = '23514';
    end if;

    v_source := pg_catalog.btrim(coalesce(v_item->>'source', 'ai_generated'));
    if v_source not in ('ai_generated', 'edited_ai', 'manual') then
      raise exception 'Invalid calendar item source: %', v_source using errcode = '23514';
    end if;

    if p_replace_batch_index is not null then
      v_batch_text := coalesce(
        case when v_item ? 'batch_index' and pg_catalog.jsonb_typeof(v_item->'batch_index') <> 'null'
             then v_item->>'batch_index' end,
        case when v_item ? 'batchIndex' and pg_catalog.jsonb_typeof(v_item->'batchIndex') <> 'null'
             then v_item->>'batchIndex' end
      );
      if v_batch_text is not null and pg_catalog.btrim(v_batch_text) <> '' then
        begin
          v_batch_index := pg_catalog.btrim(v_batch_text)::integer;
        exception when others then
          raise exception 'Item batchIndex must be an integer.' using errcode = '22023';
        end;
        if v_batch_index <> p_replace_batch_index then
          raise exception 'Replacement item batchIndex (%) must match replaceBatchIndex (%).',
            v_batch_index, p_replace_batch_index
            using errcode = '23514';
        end if;
      end if;
    end if;
  end loop;

  if p_replace_batch_index is not null then
    delete from public.content_calendar_items ci
    where ci.calendar_id = p_calendar_id
      and ci.brand_id = p_brand_id
      and ci.user_id = v_uid
      and ci.batch_index = p_replace_batch_index;
  end if;

  update public.content_calendars
  set updated_at = pg_catalog.now()
  where id = p_calendar_id
    and brand_id = p_brand_id
    and user_id = v_uid;

  return query
  with parsed as (
    select
      pg_catalog.btrim(coalesce(elem->>'scheduled_date', elem->>'scheduledDate'))::date as scheduled_date,
      pg_catalog.btrim(coalesce(elem->>'suggested_time', elem->>'suggestedTime', '')) as suggested_time,
      pg_catalog.btrim(coalesce(elem->>'platform', '')) as platform,
      pg_catalog.btrim(coalesce(elem->>'title', '')) as title,
      pg_catalog.btrim(coalesce(elem->>'content_pillar', elem->>'contentPillar', '')) as content_pillar,
      pg_catalog.btrim(coalesce(elem->>'content_theme', elem->>'contentTheme', '')) as content_theme,
      pg_catalog.btrim(coalesce(elem->>'content_format', elem->>'contentFormat', '')) as content_format,
      pg_catalog.btrim(coalesce(elem->>'content_series', elem->>'contentSeries', '')) as content_series,
      pg_catalog.btrim(coalesce(elem->>'target_audience', elem->>'targetAudience', '')) as target_audience,
      pg_catalog.btrim(coalesce(elem->>'audience_pain_point', elem->>'audiencePainPoint', '')) as audience_pain_point,
      pg_catalog.btrim(coalesce(elem->>'content_objective', elem->>'contentObjective', '')) as content_objective,
      pg_catalog.btrim(coalesce(elem->>'related_marketing_objective', elem->>'relatedMarketingObjective', '')) as related_marketing_objective,
      pg_catalog.btrim(coalesce(elem->>'core_message', elem->>'coreMessage', '')) as core_message,
      pg_catalog.btrim(coalesce(elem->>'suggested_angle', elem->>'suggestedAngle', '')) as suggested_angle,
      pg_catalog.btrim(coalesce(elem->>'intended_cta', elem->>'intendedCta', '')) as intended_cta,
      pg_catalog.btrim(coalesce(elem->>'relevant_kpi', elem->>'relevantKpi', '')) as relevant_kpi,
      pg_catalog.btrim(coalesce(elem->>'production_notes', elem->>'productionNotes', '')) as production_notes,
      pg_catalog.btrim(coalesce(elem->>'workflow_status', elem->>'workflowStatus', 'planned')) as workflow_status,
      coalesce(
        p_replace_batch_index,
        nullif(pg_catalog.btrim(coalesce(elem->>'batch_index', elem->>'batchIndex', '')), '')::integer
      ) as batch_index,
      pg_catalog.btrim(coalesce(elem->>'source', 'ai_generated')) as source,
      coalesce(
        nullif(pg_catalog.btrim(coalesce(elem->>'sort_order', elem->>'sortOrder', '')), '')::integer,
        (ord - 1)::integer
      ) as sort_order
    from pg_catalog.jsonb_array_elements(p_items) with ordinality as t(elem, ord)
  )
  insert into public.content_calendar_items (
    user_id, brand_id, calendar_id, scheduled_date, suggested_time, platform, title,
    content_pillar, content_theme, content_format, content_series, target_audience,
    audience_pain_point, content_objective, related_marketing_objective, core_message,
    suggested_angle, intended_cta, relevant_kpi, production_notes, workflow_status,
    batch_index, source, sort_order, operation_id
  )
  select
    v_uid, p_brand_id, p_calendar_id, p.scheduled_date, p.suggested_time, p.platform, p.title,
    p.content_pillar, p.content_theme, p.content_format, p.content_series, p.target_audience,
    p.audience_pain_point, p.content_objective, p.related_marketing_objective, p.core_message,
    p.suggested_angle, p.intended_cta, p.relevant_kpi, p.production_notes, p.workflow_status,
    p.batch_index, p.source, p.sort_order, v_op_id
  from parsed p
  returning *;
end;
$$;

revoke all on function public.replace_content_calendar_batch(uuid, uuid, jsonb, integer, text) from public, anon;
grant execute on function public.replace_content_calendar_batch(uuid, uuid, jsonb, integer, text) to authenticated;

create or replace function public.create_content_asset_tx(
  p_brand_id uuid,
  p_payload jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_brand_name text;
  v_now timestamptz := pg_catalog.now();
  v_title text;
  v_platform text;
  v_format_category text;
  v_workflow_status text;
  v_source text;
  v_content_length text;
  v_calendar_id uuid;
  v_calendar_item_id uuid;
  v_scheduled_date date := null;
  v_scheduled_text text;
  v_body jsonb;
  v_gen_options jsonb;
  v_handoff jsonb;
  v_asset public.content_assets%rowtype;
  v_version public.content_asset_versions%rowtype;
  v_pieces_count integer := 0;
  v_pending_count integer := 0;
  v_total_count integer := 0;
  v_has_approved boolean := false;
  v_studio_status text;
begin
  if v_uid is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  if p_brand_id is null or p_payload is null or pg_catalog.jsonb_typeof(p_payload) <> 'object' then
    raise exception 'Valid brandId and JSON payload are required.' using errcode = '22023';
  end if;

  select b.brand_name
    into v_brand_name
  from public.brands b
  where b.id = p_brand_id
    and b.user_id = v_uid
  for update;

  if not found then
    raise exception 'Brand not found or access denied.' using errcode = 'P0002';
  end if;

  v_title := pg_catalog.btrim(coalesce(p_payload->>'title', ''));
  if pg_catalog.char_length(v_title) < 2 then
    raise exception 'Asset title must be at least 2 characters.' using errcode = '23514';
  end if;

  v_platform := pg_catalog.btrim(coalesce(p_payload->>'platform', ''));
  if v_platform = '' then
    raise exception 'Platform is required.' using errcode = '23514';
  end if;

  v_format_category := coalesce(nullif(pg_catalog.btrim(coalesce(p_payload->>'format_category', '')), ''), 'social_post');
  v_workflow_status := coalesce(nullif(pg_catalog.btrim(coalesce(p_payload->>'workflow_status', '')), ''), 'draft');
  v_source := coalesce(nullif(pg_catalog.btrim(coalesce(p_payload->>'source', '')), ''), 'ai_generated');
  v_content_length := coalesce(nullif(pg_catalog.btrim(coalesce(p_payload->>'content_length', '')), ''), 'medium');

  if not (p_payload ? 'body') or pg_catalog.jsonb_typeof(p_payload->'body') <> 'object' then
    raise exception 'body must be a valid JSON object.' using errcode = '23514';
  end if;
  v_body := p_payload->'body';

  v_gen_options := case
    when p_payload ? 'generation_options' and pg_catalog.jsonb_typeof(p_payload->'generation_options') = 'object'
      then p_payload->'generation_options'
    else '{}'::jsonb
  end;

  v_handoff := case
    when p_payload ? 'handoff_snapshot' and pg_catalog.jsonb_typeof(p_payload->'handoff_snapshot') = 'object'
      then p_payload->'handoff_snapshot'
    else null
  end;

  v_calendar_id := case
    when p_payload ? 'calendar_id' and pg_catalog.jsonb_typeof(p_payload->'calendar_id') <> 'null'
         and pg_catalog.btrim(coalesce(p_payload->>'calendar_id', '')) <> ''
      then (p_payload->>'calendar_id')::uuid
    else null
  end;

  v_calendar_item_id := case
    when p_payload ? 'calendar_item_id' and pg_catalog.jsonb_typeof(p_payload->'calendar_item_id') <> 'null'
         and pg_catalog.btrim(coalesce(p_payload->>'calendar_item_id', '')) <> ''
      then (p_payload->>'calendar_item_id')::uuid
    else null
  end;

  if p_payload ? 'scheduled_date' and pg_catalog.jsonb_typeof(p_payload->'scheduled_date') <> 'null'
     and pg_catalog.btrim(coalesce(p_payload->>'scheduled_date', '')) <> '' then
    v_scheduled_text := pg_catalog.btrim(p_payload->>'scheduled_date');
    if v_scheduled_text !~ '^\d{4}-\d{2}-\d{2}$' then
      raise exception 'scheduledDate must be a valid YYYY-MM-DD date.' using errcode = '23514';
    end if;
    begin
      v_scheduled_date := v_scheduled_text::date;
    exception when others then
      raise exception 'scheduledDate must be a valid YYYY-MM-DD date.' using errcode = '23514';
    end;
  end if;

  if v_calendar_id is not null and not exists (
    select 1 from public.content_calendars c
    where c.id = v_calendar_id and c.brand_id = p_brand_id and c.user_id = v_uid
  ) then
    raise exception 'Linked content calendar does not belong to this brand.' using errcode = '23514';
  end if;

  if v_calendar_item_id is not null and not exists (
    select 1 from public.content_calendar_items ci
    where ci.id = v_calendar_item_id
      and ci.brand_id = p_brand_id
      and ci.user_id = v_uid
      and (v_calendar_id is null or ci.calendar_id = v_calendar_id)
  ) then
    raise exception 'Linked content calendar entry does not belong to this brand or calendar.' using errcode = '23514';
  end if;

  insert into public.content_assets (
    user_id, brand_id, calendar_id, calendar_item_id,
    title, platform, format_category, format_label,
    content_pillar, content_theme, target_audience, content_objective,
    tone_of_voice, content_length, scheduled_date,
    workflow_status, source, current_version_number,
    approved_version_number, approved_at, published_at,
    body, generation_options, handoff_snapshot,
    prompt_id, prompt_version, model, generated_at,
    created_at, updated_at
  ) values (
    v_uid, p_brand_id, v_calendar_id, v_calendar_item_id,
    v_title, v_platform, v_format_category, pg_catalog.btrim(coalesce(p_payload->>'format_label', '')),
    pg_catalog.btrim(coalesce(p_payload->>'content_pillar', '')),
    pg_catalog.btrim(coalesce(p_payload->>'content_theme', '')),
    pg_catalog.btrim(coalesce(p_payload->>'target_audience', '')),
    pg_catalog.btrim(coalesce(p_payload->>'content_objective', '')),
    pg_catalog.btrim(coalesce(p_payload->>'tone_of_voice', '')),
    v_content_length, v_scheduled_date,
    v_workflow_status, v_source, 1,
    case when v_workflow_status = 'approved' then 1 else null end,
    case when v_workflow_status = 'approved' then v_now else null end,
    case when v_workflow_status = 'published' then v_now else null end,
    v_body, v_gen_options, v_handoff,
    case when pg_catalog.jsonb_typeof(p_payload->'prompt_id') = 'null' then null else p_payload->>'prompt_id' end,
    case when pg_catalog.jsonb_typeof(p_payload->'prompt_version') = 'null' then null else p_payload->>'prompt_version' end,
    case when pg_catalog.jsonb_typeof(p_payload->'model') = 'null' then null else p_payload->>'model' end,
    case
      when p_payload ? 'generated_at' and pg_catalog.jsonb_typeof(p_payload->'generated_at') <> 'null'
           and pg_catalog.btrim(coalesce(p_payload->>'generated_at', '')) <> ''
        then (p_payload->>'generated_at')::timestamptz
      else null
    end,
    v_now, v_now
  )
  returning * into v_asset;

  insert into public.content_asset_versions (
    user_id, brand_id, asset_id, version_number,
    title, body, change_summary, action_type, source,
    prompt_id, prompt_version, model, created_at
  ) values (
    v_uid, p_brand_id, v_asset.id, 1,
    v_asset.title, v_asset.body,
    pg_catalog.btrim(coalesce(p_payload->>'change_summary', 'Initial draft created')),
    pg_catalog.btrim(coalesce(p_payload->>'action_type', 'initial')),
    v_asset.source, v_asset.prompt_id, v_asset.prompt_version, v_asset.model, v_now
  )
  returning * into v_version;

  select
    pg_catalog.count(*) filter (where a.workflow_status <> 'archived')::integer,
    pg_catalog.count(*) filter (where a.workflow_status = 'ready_for_review')::integer,
    pg_catalog.count(*)::integer,
    coalesce(pg_catalog.bool_or(a.workflow_status in ('approved', 'published')), false)
  into v_pieces_count, v_pending_count, v_total_count, v_has_approved
  from public.content_assets a
  where a.brand_id = p_brand_id
    and a.user_id = v_uid;

  v_studio_status := case
    when v_has_approved then 'completed'
    when v_total_count > 0 then 'in_progress'
    else 'not_started'
  end;

  update public.brands
  set
    content_pieces_count = v_pieces_count,
    pending_approvals_count = v_pending_count,
    module_statuses = pg_catalog.jsonb_set(
      coalesce(module_statuses, '{}'::jsonb),
      '{contentStudio}',
      pg_catalog.to_jsonb(v_studio_status),
      true
    ),
    updated_at = v_now
  where id = p_brand_id
    and user_id = v_uid;

  insert into public.brand_activities (
    user_id, brand_id, brand_name, type, description
  ) values (
    v_uid, p_brand_id, v_brand_name, 'module_updated',
    'Created Content Studio asset "' || v_asset.title || '" for ' || v_brand_name
  );

  return pg_catalog.jsonb_build_object(
    'asset', pg_catalog.to_jsonb(v_asset),
    'versions', pg_catalog.jsonb_build_array(pg_catalog.to_jsonb(v_version))
  );
end;
$$;

revoke all on function public.create_content_asset_tx(uuid, jsonb) from public, anon;
grant execute on function public.create_content_asset_tx(uuid, jsonb) to authenticated;

create or replace function public.update_content_asset_tx(
  p_brand_id uuid,
  p_asset_id uuid,
  p_patch jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_brand_name text;
  v_now timestamptz := pg_catalog.now();
  v_existing public.content_assets%rowtype;
  v_updated public.content_assets%rowtype;
  v_is_protected boolean;
  v_has_body boolean;
  v_create_version boolean;
  v_should_snapshot boolean;
  v_max_ver integer := 0;
  v_next_ver integer;
  v_next_title text;
  v_next_platform text;
  v_next_body jsonb;
  v_next_source text;
  v_next_status text;
  v_scheduled_date date;
  v_scheduled_text text;
  v_prompt_id text;
  v_prompt_version text;
  v_model text;
  v_generated_at timestamptz;
  v_versions_json jsonb;
  v_pieces_count integer := 0;
  v_pending_count integer := 0;
  v_total_count integer := 0;
  v_has_approved boolean := false;
  v_studio_status text;
begin
  if v_uid is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  if p_brand_id is null or p_asset_id is null or p_patch is null or pg_catalog.jsonb_typeof(p_patch) <> 'object' then
    raise exception 'Valid brandId, assetId, and patch object are required.' using errcode = '22023';
  end if;

  select b.brand_name
    into v_brand_name
  from public.brands b
  where b.id = p_brand_id
    and b.user_id = v_uid
  for update;

  if not found then
    raise exception 'Brand not found or access denied.' using errcode = 'P0002';
  end if;

  select *
    into v_existing
  from public.content_assets a
  where a.id = p_asset_id
    and a.brand_id = p_brand_id
    and a.user_id = v_uid
  for update;

  if not found then
    return null;
  end if;

  v_is_protected := v_existing.workflow_status in ('approved', 'published');
  v_has_body := (p_patch ? 'body') and pg_catalog.jsonb_typeof(p_patch->'body') <> 'null';

  if p_patch ? 'body' and pg_catalog.jsonb_typeof(p_patch->'body') <> 'object' then
    raise exception 'body must be a valid JSON object.' using errcode = '23514';
  end if;

  v_create_version := coalesce((p_patch->>'create_version')::boolean, false);
  v_should_snapshot := v_has_body and (v_create_version or v_is_protected);

  v_next_title := case
    when p_patch ? 'title' then coalesce(nullif(pg_catalog.btrim(coalesce(p_patch->>'title', '')), ''), v_existing.title)
    else v_existing.title
  end;

  v_next_platform := case
    when p_patch ? 'platform' then coalesce(nullif(pg_catalog.btrim(coalesce(p_patch->>'platform', '')), ''), v_existing.platform)
    else v_existing.platform
  end;

  v_next_body := case when v_has_body then p_patch->'body' else v_existing.body end;

  v_next_source := case
    when p_patch ? 'source' and pg_catalog.btrim(coalesce(p_patch->>'source', '')) <> ''
      then pg_catalog.btrim(p_patch->>'source')
    when v_has_body and v_existing.source = 'ai_generated'
      then 'edited_ai'
    else v_existing.source
  end;

  v_next_status := case
    when p_patch ? 'workflow_status' and pg_catalog.btrim(coalesce(p_patch->>'workflow_status', '')) <> ''
      then pg_catalog.btrim(p_patch->>'workflow_status')
    when v_has_body and v_is_protected
      then 'in_progress'
    else v_existing.workflow_status
  end;

  if p_patch ? 'scheduled_date' then
    if pg_catalog.jsonb_typeof(p_patch->'scheduled_date') = 'null'
       or pg_catalog.btrim(coalesce(p_patch->>'scheduled_date', '')) = '' then
      v_scheduled_date := null;
    else
      v_scheduled_text := pg_catalog.btrim(p_patch->>'scheduled_date');
      if v_scheduled_text !~ '^\d{4}-\d{2}-\d{2}$' then
        raise exception 'scheduledDate must be a valid YYYY-MM-DD date.' using errcode = '23514';
      end if;
      begin
        v_scheduled_date := v_scheduled_text::date;
      exception when others then
        raise exception 'scheduledDate must be a valid YYYY-MM-DD date.' using errcode = '23514';
      end;
    end if;
  else
    v_scheduled_date := v_existing.scheduled_date;
  end if;

  v_prompt_id := case
    when p_patch ? 'prompt_id' then
      case when pg_catalog.jsonb_typeof(p_patch->'prompt_id') = 'null' then null else p_patch->>'prompt_id' end
    else v_existing.prompt_id
  end;

  v_prompt_version := case
    when p_patch ? 'prompt_version' then
      case when pg_catalog.jsonb_typeof(p_patch->'prompt_version') = 'null' then null else p_patch->>'prompt_version' end
    else v_existing.prompt_version
  end;

  v_model := case
    when p_patch ? 'model' then
      case when pg_catalog.jsonb_typeof(p_patch->'model') = 'null' then null else p_patch->>'model' end
    else v_existing.model
  end;

  v_generated_at := case
    when p_patch ? 'generated_at' then
      case
        when pg_catalog.jsonb_typeof(p_patch->'generated_at') = 'null'
             or pg_catalog.btrim(coalesce(p_patch->>'generated_at', '')) = ''
          then null
        else (p_patch->>'generated_at')::timestamptz
      end
    else v_existing.generated_at
  end;

  v_next_ver := v_existing.current_version_number;
  if v_should_snapshot then
    select coalesce(pg_catalog.max(v.version_number), 0)
      into v_max_ver
    from public.content_asset_versions v
    where v.asset_id = p_asset_id
      and v.brand_id = p_brand_id
      and v.user_id = v_uid;

    v_next_ver := pg_catalog.greatest(v_existing.current_version_number, v_max_ver) + 1;

    insert into public.content_asset_versions (
      user_id, brand_id, asset_id, version_number,
      title, body, change_summary, action_type, source,
      prompt_id, prompt_version, model, created_at
    ) values (
      v_uid, p_brand_id, p_asset_id, v_next_ver,
      v_next_title, v_next_body,
      pg_catalog.btrim(coalesce(
        nullif(p_patch->>'change_summary', ''),
        case
          when v_is_protected then 'Edited previously approved asset (preserved approved snapshot)'
          else 'Saved new draft version'
        end
      )),
      pg_catalog.btrim(coalesce(nullif(p_patch->>'action_type', ''), 'manual_edit')),
      v_next_source, v_prompt_id, v_prompt_version, v_model, v_now
    );
  end if;

  update public.content_assets
  set
    title = v_next_title,
    platform = v_next_platform,
    format_category = case
      when p_patch ? 'format_category' and pg_catalog.btrim(coalesce(p_patch->>'format_category', '')) <> ''
        then pg_catalog.btrim(p_patch->>'format_category')
      else v_existing.format_category
    end,
    format_label = case
      when p_patch ? 'format_label' then pg_catalog.btrim(coalesce(p_patch->>'format_label', ''))
      else v_existing.format_label
    end,
    content_pillar = case
      when p_patch ? 'content_pillar' then pg_catalog.btrim(coalesce(p_patch->>'content_pillar', ''))
      else v_existing.content_pillar
    end,
    content_theme = case
      when p_patch ? 'content_theme' then pg_catalog.btrim(coalesce(p_patch->>'content_theme', ''))
      else v_existing.content_theme
    end,
    target_audience = case
      when p_patch ? 'target_audience' then pg_catalog.btrim(coalesce(p_patch->>'target_audience', ''))
      else v_existing.target_audience
    end,
    content_objective = case
      when p_patch ? 'content_objective' then pg_catalog.btrim(coalesce(p_patch->>'content_objective', ''))
      else v_existing.content_objective
    end,
    tone_of_voice = case
      when p_patch ? 'tone_of_voice' then pg_catalog.btrim(coalesce(p_patch->>'tone_of_voice', ''))
      else v_existing.tone_of_voice
    end,
    content_length = case
      when p_patch ? 'content_length' and pg_catalog.btrim(coalesce(p_patch->>'content_length', '')) <> ''
        then pg_catalog.btrim(p_patch->>'content_length')
      else v_existing.content_length
    end,
    scheduled_date = v_scheduled_date,
    workflow_status = v_next_status,
    source = v_next_source,
    current_version_number = v_next_ver,
    approved_version_number = case
      when v_next_status = 'approved' then v_next_ver
      else v_existing.approved_version_number
    end,
    approved_at = case
      when v_next_status = 'approved' and v_existing.workflow_status <> 'approved' then v_now
      else v_existing.approved_at
    end,
    published_at = case
      when v_next_status = 'published' and v_existing.workflow_status <> 'published' then v_now
      else v_existing.published_at
    end,
    body = v_next_body,
    generation_options = case
      when p_patch ? 'generation_options' and pg_catalog.jsonb_typeof(p_patch->'generation_options') = 'object'
        then p_patch->'generation_options'
      else v_existing.generation_options
    end,
    prompt_id = v_prompt_id,
    prompt_version = v_prompt_version,
    model = v_model,
    generated_at = v_generated_at,
    updated_at = v_now
  where id = p_asset_id
    and brand_id = p_brand_id
    and user_id = v_uid
  returning * into v_updated;

  select
    pg_catalog.count(*) filter (where a.workflow_status <> 'archived')::integer,
    pg_catalog.count(*) filter (where a.workflow_status = 'ready_for_review')::integer,
    pg_catalog.count(*)::integer,
    coalesce(pg_catalog.bool_or(a.workflow_status in ('approved', 'published')), false)
  into v_pieces_count, v_pending_count, v_total_count, v_has_approved
  from public.content_assets a
  where a.brand_id = p_brand_id
    and a.user_id = v_uid;

  v_studio_status := case
    when v_has_approved then 'completed'
    when v_total_count > 0 then 'in_progress'
    else 'not_started'
  end;

  update public.brands
  set
    content_pieces_count = v_pieces_count,
    pending_approvals_count = v_pending_count,
    module_statuses = pg_catalog.jsonb_set(
      coalesce(module_statuses, '{}'::jsonb),
      '{contentStudio}',
      pg_catalog.to_jsonb(v_studio_status),
      true
    ),
    updated_at = v_now
  where id = p_brand_id
    and user_id = v_uid;

  if (p_patch ? 'workflow_status') and v_next_status is distinct from v_existing.workflow_status then
    insert into public.brand_activities (
      user_id, brand_id, brand_name, type, description
    ) values (
      v_uid,
      p_brand_id,
      v_brand_name,
      case when v_next_status = 'approved' then 'module_completed' else 'module_updated' end,
      'Marked Content Studio asset "' || v_updated.title || '" as ' || pg_catalog.replace(v_next_status, '_', ' ')
    );
  end if;

  select coalesce(
    pg_catalog.jsonb_agg(pg_catalog.to_jsonb(v) order by v.version_number desc),
    '[]'::jsonb
  )
    into v_versions_json
  from public.content_asset_versions v
  where v.asset_id = p_asset_id
    and v.brand_id = p_brand_id
    and v.user_id = v_uid;

  return pg_catalog.jsonb_build_object(
    'asset', pg_catalog.to_jsonb(v_updated),
    'versions', v_versions_json
  );
end;
$$;

revoke all on function public.update_content_asset_tx(uuid, uuid, jsonb) from public, anon;
grant execute on function public.update_content_asset_tx(uuid, uuid, jsonb) to authenticated;

create or replace function public.create_content_asset_version_tx(
  p_brand_id uuid,
  p_asset_id uuid,
  p_input jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_now timestamptz := pg_catalog.now();
  v_existing public.content_assets%rowtype;
  v_updated public.content_assets%rowtype;
  v_is_protected boolean;
  v_max_ver integer := 0;
  v_next_ver integer;
  v_next_title text;
  v_next_body jsonb;
  v_next_source text;
  v_next_status text;
  v_prompt_id text;
  v_prompt_version text;
  v_model text;
  v_generated_at timestamptz;
  v_versions_json jsonb;
  v_pieces_count integer := 0;
  v_pending_count integer := 0;
  v_total_count integer := 0;
  v_has_approved boolean := false;
  v_studio_status text;
begin
  if v_uid is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  if p_brand_id is null or p_asset_id is null or p_input is null or pg_catalog.jsonb_typeof(p_input) <> 'object' then
    raise exception 'Valid brandId, assetId, and input object are required.' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.brands b
    where b.id = p_brand_id and b.user_id = v_uid
  ) then
    raise exception 'Brand not found or access denied.' using errcode = 'P0002';
  end if;

  perform 1 from public.brands b where b.id = p_brand_id and b.user_id = v_uid for update;

  select *
    into v_existing
  from public.content_assets a
  where a.id = p_asset_id
    and a.brand_id = p_brand_id
    and a.user_id = v_uid
  for update;

  if not found then
    return null;
  end if;

  if not (p_input ? 'body') or pg_catalog.jsonb_typeof(p_input->'body') <> 'object' then
    raise exception 'body must be a valid JSON object.' using errcode = '23514';
  end if;
  v_next_body := p_input->'body';

  select coalesce(pg_catalog.max(v.version_number), 0)
    into v_max_ver
  from public.content_asset_versions v
  where v.asset_id = p_asset_id
    and v.brand_id = p_brand_id
    and v.user_id = v_uid;

  v_next_ver := pg_catalog.greatest(v_existing.current_version_number, v_max_ver) + 1;
  v_is_protected := v_existing.workflow_status in ('approved', 'published');
  v_next_title := coalesce(nullif(pg_catalog.btrim(coalesce(p_input->>'title', '')), ''), v_existing.title);
  v_next_source := coalesce(nullif(pg_catalog.btrim(coalesce(p_input->>'source', '')), ''), 'edited_ai');
  v_next_status := case
    when p_input ? 'workflow_status' and pg_catalog.btrim(coalesce(p_input->>'workflow_status', '')) <> ''
      then pg_catalog.btrim(p_input->>'workflow_status')
    when v_is_protected then 'in_progress'
    else v_existing.workflow_status
  end;

  v_prompt_id := case
    when p_input ? 'prompt_id' then
      case when pg_catalog.jsonb_typeof(p_input->'prompt_id') = 'null' then null else p_input->>'prompt_id' end
    else v_existing.prompt_id
  end;
  v_prompt_version := case
    when p_input ? 'prompt_version' then
      case when pg_catalog.jsonb_typeof(p_input->'prompt_version') = 'null' then null else p_input->>'prompt_version' end
    else v_existing.prompt_version
  end;
  v_model := case
    when p_input ? 'model' then
      case when pg_catalog.jsonb_typeof(p_input->'model') = 'null' then null else p_input->>'model' end
    else v_existing.model
  end;
  v_generated_at := case
    when p_input ? 'generated_at' then
      case
        when pg_catalog.jsonb_typeof(p_input->'generated_at') = 'null'
             or pg_catalog.btrim(coalesce(p_input->>'generated_at', '')) = ''
          then null
        else (p_input->>'generated_at')::timestamptz
      end
    else v_existing.generated_at
  end;

  insert into public.content_asset_versions (
    user_id, brand_id, asset_id, version_number,
    title, body, change_summary, action_type, source,
    prompt_id, prompt_version, model, created_at
  ) values (
    v_uid, p_brand_id, p_asset_id, v_next_ver,
    v_next_title, v_next_body,
    pg_catalog.btrim(coalesce(nullif(p_input->>'change_summary', ''), 'Version ' || v_next_ver || ' saved')),
    pg_catalog.btrim(coalesce(nullif(p_input->>'action_type', ''), 'refinement')),
    v_next_source, v_prompt_id, v_prompt_version, v_model, v_now
  );

  update public.content_assets
  set
    title = v_next_title,
    body = v_next_body,
    source = v_next_source,
    workflow_status = v_next_status,
    current_version_number = v_next_ver,
    prompt_id = v_prompt_id,
    prompt_version = v_prompt_version,
    model = v_model,
    generated_at = v_generated_at,
    updated_at = v_now
  where id = p_asset_id
    and brand_id = p_brand_id
    and user_id = v_uid
  returning * into v_updated;

  select
    pg_catalog.count(*) filter (where a.workflow_status <> 'archived')::integer,
    pg_catalog.count(*) filter (where a.workflow_status = 'ready_for_review')::integer,
    pg_catalog.count(*)::integer,
    coalesce(pg_catalog.bool_or(a.workflow_status in ('approved', 'published')), false)
  into v_pieces_count, v_pending_count, v_total_count, v_has_approved
  from public.content_assets a
  where a.brand_id = p_brand_id
    and a.user_id = v_uid;

  v_studio_status := case
    when v_has_approved then 'completed'
    when v_total_count > 0 then 'in_progress'
    else 'not_started'
  end;

  update public.brands
  set
    content_pieces_count = v_pieces_count,
    pending_approvals_count = v_pending_count,
    module_statuses = pg_catalog.jsonb_set(
      coalesce(module_statuses, '{}'::jsonb),
      '{contentStudio}',
      pg_catalog.to_jsonb(v_studio_status),
      true
    ),
    updated_at = v_now
  where id = p_brand_id
    and user_id = v_uid;

  select coalesce(
    pg_catalog.jsonb_agg(pg_catalog.to_jsonb(v) order by v.version_number desc),
    '[]'::jsonb
  )
    into v_versions_json
  from public.content_asset_versions v
  where v.asset_id = p_asset_id
    and v.brand_id = p_brand_id
    and v.user_id = v_uid;

  return pg_catalog.jsonb_build_object(
    'asset', pg_catalog.to_jsonb(v_updated),
    'versions', v_versions_json
  );
end;
$$;

revoke all on function public.create_content_asset_version_tx(uuid, uuid, jsonb) from public, anon;
grant execute on function public.create_content_asset_version_tx(uuid, uuid, jsonb) to authenticated;

create or replace function public.delete_content_asset_tx(
  p_brand_id uuid,
  p_asset_id uuid
)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_now timestamptz := pg_catalog.now();
  v_deleted_id uuid;
  v_pieces_count integer := 0;
  v_pending_count integer := 0;
  v_total_count integer := 0;
  v_has_approved boolean := false;
  v_studio_status text;
begin
  if v_uid is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  if p_brand_id is null or p_asset_id is null then
    raise exception 'brandId and assetId are required.' using errcode = '22023';
  end if;

  perform 1
  from public.brands b
  where b.id = p_brand_id
    and b.user_id = v_uid
  for update;

  if not found then
    raise exception 'Brand not found or access denied.' using errcode = 'P0002';
  end if;

  delete from public.content_assets a
  where a.id = p_asset_id
    and a.brand_id = p_brand_id
    and a.user_id = v_uid
  returning a.id into v_deleted_id;

  if v_deleted_id is null then
    return false;
  end if;

  select
    pg_catalog.count(*) filter (where a.workflow_status <> 'archived')::integer,
    pg_catalog.count(*) filter (where a.workflow_status = 'ready_for_review')::integer,
    pg_catalog.count(*)::integer,
    coalesce(pg_catalog.bool_or(a.workflow_status in ('approved', 'published')), false)
  into v_pieces_count, v_pending_count, v_total_count, v_has_approved
  from public.content_assets a
  where a.brand_id = p_brand_id
    and a.user_id = v_uid;

  v_studio_status := case
    when v_has_approved then 'completed'
    when v_total_count > 0 then 'in_progress'
    else 'not_started'
  end;

  update public.brands
  set
    content_pieces_count = v_pieces_count,
    pending_approvals_count = v_pending_count,
    module_statuses = pg_catalog.jsonb_set(
      coalesce(module_statuses, '{}'::jsonb),
      '{contentStudio}',
      pg_catalog.to_jsonb(v_studio_status),
      true
    ),
    updated_at = v_now
  where id = p_brand_id
    and user_id = v_uid;

  return true;
end;
$$;

revoke all on function public.delete_content_asset_tx(uuid, uuid) from public, anon;
grant execute on function public.delete_content_asset_tx(uuid, uuid) to authenticated;



