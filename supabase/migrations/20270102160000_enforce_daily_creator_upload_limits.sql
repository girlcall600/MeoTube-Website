-- Enforce account-wide daily creator upload quotas.
-- Limits reset at midnight Asia/Karachi and apply to all channels owned by a user.
-- Upload events are retained even if a creator later deletes the uploaded content.

create table if not exists private.creator_daily_upload_events (
  id bigint generated always as identity primary key,
  user_id uuid not null,
  media_type text not null check (media_type in ('short','long_video','audio')),
  uploaded_at timestamptz not null
);

alter table private.creator_daily_upload_events enable row level security;
revoke all on table private.creator_daily_upload_events from public, anon, authenticated;
create index if not exists creator_daily_upload_events_user_type_time_idx
  on private.creator_daily_upload_events (user_id, media_type, uploaded_at);

do $seed$
declare
  v_start timestamptz;
  v_end timestamptz;
begin
  v_start := date_trunc('day', now() at time zone 'Asia/Karachi') at time zone 'Asia/Karachi';
  v_end := v_start + interval '1 day';

  if not exists (
    select 1 from private.creator_daily_upload_events
    where uploaded_at >= v_start and uploaded_at < v_end
  ) then
    insert into private.creator_daily_upload_events (user_id, media_type, uploaded_at)
    select user_id, case when is_short then 'short' else 'long_video' end, created_at
    from public.videos
    where is_live is false
      and created_at >= v_start and created_at < v_end
    union all
    select user_id, 'audio', created_at
    from public.music_tracks
    where created_at >= v_start and created_at < v_end;
  end if;
end;
$seed$;

create or replace function private.enforce_daily_creator_upload_limits()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $function$
declare
  v_day_start timestamptz;
  v_day_end timestamptz;
  v_count integer;
  v_limit integer;
  v_kind text;
begin
  if new.user_id is null then
    raise exception 'An authenticated uploader is required.' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended('meotube-daily-upload:' || new.user_id::text, 0)
  );

  new.created_at := clock_timestamp();
  v_day_start := date_trunc('day', new.created_at at time zone 'Asia/Karachi')
                 at time zone 'Asia/Karachi';
  v_day_end := v_day_start + interval '1 day';

  if tg_table_name = 'videos' then
    if coalesce(new.is_live, false) then
      return new;
    end if;

    if coalesce(new.is_short, false) then
      v_limit := 5;
      v_kind := 'SHORT';
    else
      v_limit := 2;
      v_kind := 'LONG_VIDEO';
    end if;
  elsif tg_table_name = 'music_tracks' then
    v_limit := 5;
    v_kind := 'AUDIO';
  else
    return new;
  end if;

  select count(*)::integer into v_count
  from private.creator_daily_upload_events
  where user_id = new.user_id
    and media_type = case v_kind when 'SHORT' then 'short' when 'LONG_VIDEO' then 'long_video' else 'audio' end
    and uploaded_at >= v_day_start
    and uploaded_at < v_day_end;

  if v_count >= v_limit then
    raise exception 'DAILY_UPLOAD_LIMIT:%:%', v_kind, v_limit
      using errcode = 'P0001',
            detail = 'Daily upload quota reached. The quota resets at midnight Pakistan time.';
  end if;

  insert into private.creator_daily_upload_events (user_id, media_type, uploaded_at)
  values (
    new.user_id,
    case v_kind when 'SHORT' then 'short' when 'LONG_VIDEO' then 'long_video' else 'audio' end,
    new.created_at
  );

  return new;
end;
$function$;

revoke all on function private.enforce_daily_creator_upload_limits() from public, anon, authenticated;

drop trigger if exists zz_meotube_daily_upload_limit on public.videos;
create trigger zz_meotube_daily_upload_limit
before insert on public.videos
for each row execute function private.enforce_daily_creator_upload_limits();

drop trigger if exists zz_meotube_daily_upload_limit on public.music_tracks;
create trigger zz_meotube_daily_upload_limit
before insert on public.music_tracks
for each row execute function private.enforce_daily_creator_upload_limits();
