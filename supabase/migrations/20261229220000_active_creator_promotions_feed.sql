-- Public read-only feed payload for currently approved creator promotions.
-- Only explicitly public promotion fields and public channel/video metadata are returned.
create or replace function public.get_active_creator_promotions(p_limit integer default 3)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(to_jsonb(promo_row) order by promo_row.created_at desc), '[]'::jsonb)
  from (
    select p.id, p.promotion_type, p.title, p.description, p.cta_label,
      p.duration_days, p.ends_at, p.created_at, p.business_name, p.business_url,
      jsonb_build_object('id', c.id, 'channel_name', c.channel_name,
        'handle', c.handle, 'avatar_url', c.avatar_url) as channel,
      case when p.promotion_type = 'video' then
        jsonb_build_object('id', v.id, 'title', v.title,
          'thumbnail_url', v.thumbnail_url, 'views_count', v.views_count,
          'is_short', v.is_short)
      else null end as video
    from public.channel_promotion_requests p
    join public.channels c on c.id = p.owner_channel_id
    cross join public.channel_promotion_settings s
    left join public.videos v on v.id = p.video_id
    where s.id = true and s.system_enabled = true
      and ((p.promotion_type = 'video' and s.video_enabled and v.id is not null
            and v.status = 'approved' and v.visibility = 'public')
        or (p.promotion_type = 'channel' and s.channel_enabled)
        or (p.promotion_type = 'business' and s.business_enabled))
      and p.status = 'active' and p.starts_at is not null and p.starts_at <= now()
      and p.ends_at is not null and p.ends_at > now()
    order by p.created_at desc
    limit greatest(1, least(coalesce(p_limit, 3), 6))
  ) as promo_row;
$$;

revoke all on function public.get_active_creator_promotions(integer) from public, anon, authenticated;
grant execute on function public.get_active_creator_promotions(integer) to anon, authenticated;
