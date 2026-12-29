-- Creator promotions: non-payment request, review, and expiry foundation.
create table if not exists public.channel_promotion_requests (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null references auth.users(id) on delete cascade,
  owner_channel_id uuid not null references public.channels(id) on delete cascade,
  promotion_type text not null check (promotion_type in ('video','channel','business')),
  video_id uuid null references public.videos(id) on delete cascade,
  business_name text null,
  business_url text null,
  title text not null check (char_length(btrim(title)) between 3 and 120),
  description text not null default '' check (char_length(description) <= 1000),
  cta_label text not null,
  duration_days integer not null check (duration_days between 1 and 30),
  status text not null default 'pending_review'
    check (status in ('pending_review','active','paused','rejected','expired','completed')),
  starts_at timestamptz null,
  ends_at timestamptz null,
  reviewer_note text not null default '',
  reviewed_by uuid null references auth.users(id) on delete set null,
  reviewed_at timestamptz null,
  impressions_count bigint not null default 0 check (impressions_count >= 0),
  clicks_count bigint not null default 0 check (clicks_count >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint channel_promotion_target_check check (
    (promotion_type='video' and video_id is not null and business_name is null and business_url is null and cta_label in ('Watch Video','Subscribe'))
    or
    (promotion_type='channel' and video_id is null and business_name is null and business_url is null and cta_label in ('Visit Channel','Subscribe'))
    or
    (promotion_type='business' and video_id is null and nullif(btrim(business_name),'') is not null
      and business_url is not null and business_url ~* '^(https?://|mailto:|tel:)'
      and cta_label in ('Visit Website','Contact Business'))
  )
);
create index if not exists channel_promotion_owner_created_idx
  on public.channel_promotion_requests(owner_user_id,created_at desc);
create index if not exists channel_promotion_active_idx
  on public.channel_promotion_requests(status,starts_at,ends_at) where status='active';
alter table public.channel_promotion_requests enable row level security;
revoke all on table public.channel_promotion_requests from anon,authenticated;

create table if not exists public.channel_promotion_settings (
  id boolean primary key default true check (id),
  system_enabled boolean not null default true,
  video_enabled boolean not null default true,
  channel_enabled boolean not null default true,
  business_enabled boolean not null default true,
  require_approval boolean not null default true,
  max_duration_days integer not null default 30 check (max_duration_days between 1 and 30),
  updated_by uuid null references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table public.channel_promotion_settings enable row level security;
revoke all on table public.channel_promotion_settings from anon,authenticated;
insert into public.channel_promotion_settings(id) values(true) on conflict(id) do nothing;

create or replace function public.creator_promotion_settings_get()
returns jsonb language plpgsql security definer set search_path=''
as $$
begin
  if auth.uid() is null then raise exception 'Sign in required.' using errcode='42501'; end if;
  return (select to_jsonb(s) from public.channel_promotion_settings s where s.id=true);
end; $$;

create or replace function public.creator_promotion_submit(
  p_channel_id uuid,p_type text,p_title text,p_description text,p_video_id uuid,
  p_business_name text,p_business_url text,p_cta_label text,p_duration_days integer
) returns jsonb language plpgsql security definer set search_path=''
as $$
declare v_settings public.channel_promotion_settings%rowtype; v_id uuid;
begin
  if auth.uid() is null then raise exception 'Sign in required.' using errcode='42501'; end if;
  select * into v_settings from public.channel_promotion_settings where id=true;
  if not coalesce(v_settings.system_enabled,false) then raise exception 'Promotions are currently disabled.' using errcode='42501'; end if;
  if not exists(select 1 from public.channels c where c.id=p_channel_id and c.user_id=auth.uid()) then
    raise exception 'Channel owner access required.' using errcode='42501';
  end if;
  if p_type not in ('video','channel','business') then raise exception 'Invalid promotion type.' using errcode='22023'; end if;
  if (p_type='video' and not v_settings.video_enabled) or (p_type='channel' and not v_settings.channel_enabled)
    or (p_type='business' and not v_settings.business_enabled) then
    raise exception 'This promotion type is currently disabled.' using errcode='42501';
  end if;
  if p_duration_days is null or p_duration_days<1 or p_duration_days>v_settings.max_duration_days then
    raise exception 'Selected duration exceeds the current limit.' using errcode='22023';
  end if;
  if p_type='video' then
    if p_video_id is null or not exists(select 1 from public.videos v where v.id=p_video_id
      and v.user_id=auth.uid() and v.channel_id=p_channel_id and v.status='approved' and v.visibility='public') then
      raise exception 'Choose one of your public, approved videos.' using errcode='22023';
    end if;
    if p_cta_label not in ('Watch Video','Subscribe') then raise exception 'Invalid video button.' using errcode='22023'; end if;
  elsif p_type='channel' then
    if p_video_id is not null or p_cta_label not in ('Visit Channel','Subscribe') then
      raise exception 'Invalid channel promotion details.' using errcode='22023';
    end if;
  else
    if nullif(btrim(p_business_name),'') is null or p_business_url is null
      or p_business_url !~* '^(https?://|mailto:|tel:)' or p_cta_label not in ('Visit Website','Contact Business') then
      raise exception 'Enter a business name and a valid website or contact link.' using errcode='22023';
    end if;
  end if;
  insert into public.channel_promotion_requests(owner_user_id,owner_channel_id,promotion_type,video_id,
    business_name,business_url,title,description,cta_label,duration_days,status)
  values(auth.uid(),p_channel_id,p_type,p_video_id,
    case when p_type='business' then btrim(p_business_name) else null end,
    case when p_type='business' then btrim(p_business_url) else null end,
    btrim(p_title),coalesce(p_description,''),p_cta_label,p_duration_days,
    case when v_settings.require_approval then 'pending_review' else 'active' end)
  returning id into v_id;
  if not v_settings.require_approval then
    update public.channel_promotion_requests set starts_at=now(),ends_at=now()+(p_duration_days*interval '1 day') where id=v_id;
  end if;
  return jsonb_build_object('success',true,'id',v_id,'status',case when v_settings.require_approval then 'pending_review' else 'active' end);
end; $$;

create or replace function public.creator_promotion_list(p_channel_id uuid default null)
returns jsonb language plpgsql security definer set search_path=''
as $$
begin
  if auth.uid() is null then raise exception 'Sign in required.' using errcode='42501'; end if;
  update public.channel_promotion_requests set status='expired',updated_at=now()
  where owner_user_id=auth.uid() and status='active' and ends_at is not null and ends_at<=now();
  return jsonb_build_object('promotions',coalesce((select jsonb_agg(to_jsonb(p) order by p.created_at desc)
    from public.channel_promotion_requests p where p.owner_user_id=auth.uid()
    and (p_channel_id is null or p.owner_channel_id=p_channel_id)),'[]'::jsonb));
end; $$;

create or replace function public.admin_creator_promotions_list()
returns jsonb language plpgsql security definer set search_path=''
as $$
begin
  if auth.uid() is null or not private.is_super_admin_owner() then raise exception 'Super Admin access required.' using errcode='42501'; end if;
  update public.channel_promotion_requests set status='expired',updated_at=now()
    where status='active' and ends_at is not null and ends_at<=now();
  return jsonb_build_object(
    'promotions',coalesce((select jsonb_agg(to_jsonb(p) order by p.created_at desc) from public.channel_promotion_requests p),'[]'::jsonb),
    'settings',(select to_jsonb(s) from public.channel_promotion_settings s where s.id=true));
end; $$;

create or replace function public.admin_creator_promotion_review(p_id uuid,p_status text,p_note text default '')
returns jsonb language plpgsql security definer set search_path=''
as $$
declare v_days integer;
begin
  if auth.uid() is null or not private.is_super_admin_owner() then raise exception 'Super Admin access required.' using errcode='42501'; end if;
  if p_status not in ('active','rejected','paused') then raise exception 'Invalid review status.' using errcode='22023'; end if;
  select duration_days into v_days from public.channel_promotion_requests where id=p_id;
  if not found then raise exception 'Promotion request not found.' using errcode='P0002'; end if;
  update public.channel_promotion_requests set status=p_status,
    starts_at=case when p_status='active' then now() else starts_at end,
    ends_at=case when p_status='active' then now()+(v_days*interval '1 day') else ends_at end,
    reviewer_note=coalesce(p_note,''),reviewed_by=auth.uid(),reviewed_at=now(),updated_at=now()
    where id=p_id;
  return jsonb_build_object('success',true,'status',p_status);
end; $$;

create or replace function public.admin_creator_promotion_settings_save(
  p_system_enabled boolean,p_video_enabled boolean,p_channel_enabled boolean,p_business_enabled boolean,
  p_require_approval boolean,p_max_duration_days integer
) returns jsonb language plpgsql security definer set search_path=''
as $$
begin
  if auth.uid() is null or not private.is_super_admin_owner() then raise exception 'Super Admin access required.' using errcode='42501'; end if;
  if p_max_duration_days is null or p_max_duration_days<1 or p_max_duration_days>30 then
    raise exception 'Maximum duration must be between 1 and 30 days.' using errcode='22023';
  end if;
  update public.channel_promotion_settings set system_enabled=p_system_enabled,video_enabled=p_video_enabled,
    channel_enabled=p_channel_enabled,business_enabled=p_business_enabled,require_approval=p_require_approval,
    max_duration_days=p_max_duration_days,updated_by=auth.uid(),updated_at=now() where id=true;
  return jsonb_build_object('success',true);
end; $$;

revoke all on function public.creator_promotion_settings_get() from public,anon;
revoke all on function public.creator_promotion_submit(uuid,text,text,text,uuid,text,text,text,integer) from public,anon;
revoke all on function public.creator_promotion_list(uuid) from public,anon;
revoke all on function public.admin_creator_promotions_list() from public,anon;
revoke all on function public.admin_creator_promotion_review(uuid,text,text) from public,anon;
revoke all on function public.admin_creator_promotion_settings_save(boolean,boolean,boolean,boolean,boolean,integer) from public,anon;
grant execute on function public.creator_promotion_settings_get() to authenticated;
grant execute on function public.creator_promotion_submit(uuid,text,text,text,uuid,text,text,text,integer) to authenticated;
grant execute on function public.creator_promotion_list(uuid) to authenticated;
grant execute on function public.admin_creator_promotions_list() to authenticated;
grant execute on function public.admin_creator_promotion_review(uuid,text,text) to authenticated;
grant execute on function public.admin_creator_promotion_settings_save(boolean,boolean,boolean,boolean,boolean,integer) to authenticated;
