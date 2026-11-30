-- BrandFlow AI — Phase 4B: Database Integrity & Transactional Persistence
-- Forward-only additive migration (DEF-07 & DEF-09).
-- Establishes single-transaction PostgreSQL RPCs for multi-step calendar batch replacement
-- and Content Studio asset/version/metric persistence, plus DB-level date-window triggers.
-- All functions use SECURITY INVOKER, SET search_path = '', strict auth.uid() checks,
-- and least-privilege authenticated-only EXECUTE grants.

-- ---------------------------------------------------------------------------
-- 1. Optional batch idempotency key on content_calendar_items
-- ---------------------------------------------------------------------------
alter table public.content_calendar_items
  add column if not exists operation_id text;

create index if not exists idx_content_calendar_items_operation_id
  on public.content_calendar_items (calendar_id, operation_id)
  where operation_id is not null;

-- ---------------------------------------------------------------------------
-- 2. DEF-07 & DEF-09: Database-level calendar date-window trigger safeguards
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- 3. DEF-09: Transactional calendar batch replacement RPC
-- ---------------------------------------------------------------------------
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
    select 1
    from public.brands b
    where b.id = p_brand_id
      and b.user_id = v_uid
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

  -- Idempotent retry guard serialized behind FOR UPDATE lock on content_calendars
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

  -- Validate every replacement item BEFORE deleting any existing batch rows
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

-- ---------------------------------------------------------------------------
-- 4. DEF-09: Transactional Content Studio RPCs (asset + version + metrics + activity)
-- ---------------------------------------------------------------------------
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
