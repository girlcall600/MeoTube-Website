create or replace function public.creator_promotion_track_event(p_promotion_id uuid, p_event text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare v_updated integer;
begin
  if p_promotion_id is null or p_event not in ('impression', 'click') then return false; end if;
  update public.channel_promotion_requests p
  set impressions_count = p.impressions_count + case when p_event = 'impression' then 1 else 0 end,
      clicks_count = p.clicks_count + case when p_event = 'click' then 1 else 0 end,
      updated_at = now()
  where p.id = p_promotion_id
    and p.status = 'active'
    and p.starts_at is not null and p.starts_at <= now()
    and p.ends_at is not null and p.ends_at > now()
    and exists (select 1 from public.channel_promotion_settings s where s.id = true and s.system_enabled = true);
  get diagnostics v_updated = row_count;
  return v_updated > 0;
end;
$$;
revoke all on function public.creator_promotion_track_event(uuid, text) from public;
revoke all on function public.creator_promotion_track_event(uuid, text) from anon, authenticated;
grant execute on function public.creator_promotion_track_event(uuid, text) to anon, authenticated;
