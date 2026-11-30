-- BrandFlow AI Phase 3 Database Trigger Integrity and Legacy Table Hardening
-- DEF-13: Forward-only migration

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

-- 1. Attach missing set_updated_at triggers to legacy tables
drop trigger if exists trg_workspace_profiles_updated_at on public.workspace_profiles;
create trigger trg_workspace_profiles_updated_at
  before update on public.workspace_profiles
  for each row execute function public.set_updated_at();

drop trigger if exists trg_brands_updated_at on public.brands;
create trigger trg_brands_updated_at
  before update on public.brands
  for each row execute function public.set_updated_at();

drop trigger if exists trg_brand_strategy_modules_updated_at on public.brand_strategy_modules;
create trigger trg_brand_strategy_modules_updated_at
  before update on public.brand_strategy_modules
  for each row execute function public.set_updated_at();

-- 2. Explicit anon permission revokes and authenticated grants for legacy tables
revoke all on table public.workspace_profiles from anon;
grant select, insert, update on table public.workspace_profiles to authenticated;

revoke all on table public.brands from anon;
grant select, insert, update, delete on table public.brands to authenticated;

revoke all on table public.brand_activities from anon;
grant select, insert on table public.brand_activities to authenticated;

revoke all on table public.brand_strategy_modules from anon;
grant select, insert, update, delete on table public.brand_strategy_modules to authenticated;

-- 3. Hardened validate_content_asset_calendar_link() function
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
