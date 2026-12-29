-- Independent MeoTube Website ad controls.
-- These settings are intentionally separate from Android app ad settings.

create table if not exists public.website_ad_control_settings (
  id boolean primary key default true check (id = true),
  ads_settings jsonb not null default '{}'::jsonb,
  sponsored_settings jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id)
);

insert into public.website_ad_control_settings (id)
values (true)
on conflict (id) do nothing;

alter table public.website_ad_control_settings enable row level security;
revoke all on public.website_ad_control_settings from anon, authenticated;

create or replace function public.admin_get_website_ad_control_settings()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_row public.website_ad_control_settings%rowtype;
begin
  if auth.uid() is null or not private.is_super_admin_owner() then
    raise exception 'Super Admin access required.' using errcode = '42501';
  end if;
  select * into v_row from public.website_ad_control_settings where id = true;
  return jsonb_build_object(
    'success', true,
    'ads_settings', coalesce(v_row.ads_settings, '{}'::jsonb),
    'sponsored_settings', coalesce(v_row.sponsored_settings, '{}'::jsonb),
    'updated_at', v_row.updated_at
  );
end;
$$;

create or replace function public.admin_save_website_ad_control_settings(
  p_ads_settings jsonb,
  p_sponsored_settings jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not private.is_super_admin_owner() then
    raise exception 'Super Admin access required.' using errcode = '42501';
  end if;
  if jsonb_typeof(coalesce(p_ads_settings, '{}'::jsonb)) <> 'object'
     or jsonb_typeof(coalesce(p_sponsored_settings, '{}'::jsonb)) <> 'object' then
    raise exception 'Settings must be JSON objects.' using errcode = '22023';
  end if;
  insert into public.website_ad_control_settings
    (id, ads_settings, sponsored_settings, updated_at, updated_by)
  values
    (true, coalesce(p_ads_settings, '{}'::jsonb),
     coalesce(p_sponsored_settings, '{}'::jsonb), now(), auth.uid())
  on conflict (id) do update set
    ads_settings = excluded.ads_settings,
    sponsored_settings = excluded.sponsored_settings,
    updated_at = now(),
    updated_by = auth.uid();
  return jsonb_build_object('success', true);
end;
$$;

revoke all on function public.admin_get_website_ad_control_settings() from public, anon;
revoke all on function public.admin_save_website_ad_control_settings(jsonb, jsonb) from public, anon;
grant execute on function public.admin_get_website_ad_control_settings() to authenticated;
grant execute on function public.admin_save_website_ad_control_settings(jsonb, jsonb) to authenticated;
