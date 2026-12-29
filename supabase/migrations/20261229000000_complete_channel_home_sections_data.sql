-- Additive data model for channel Home sections.
-- Existing channel/video/playlist data is preserved.
alter table public.videos
  add column if not exists live_status text,
  add column if not exists live_started_at timestamptz,
  add column if not exists live_ended_at timestamptz;

do $$
begin
  if not exists (select 1 from pg_constraint where conname='videos_live_status_check' and conrelid='public.videos'::regclass) then
    alter table public.videos add constraint videos_live_status_check
      check (live_status is null or live_status in ('scheduled','live','ended','cancelled'));
  end if;
end $$;

create index if not exists videos_channel_live_status_idx on public.videos(channel_id,live_status,scheduled_at);

create table if not exists public.channel_featured_channels (
  id uuid primary key default gen_random_uuid(),
  channel_id uuid not null references public.channels(id) on delete cascade,
  featured_channel_id uuid not null references public.channels(id) on delete cascade,
  position integer not null default 0 check(position>=0),
  created_at timestamptz not null default now(),
  constraint channel_featured_channels_not_self check(channel_id<>featured_channel_id),
  constraint channel_featured_channels_unique unique(channel_id,featured_channel_id)
);
alter table public.channel_featured_channels enable row level security;
create index if not exists channel_featured_channels_order_idx on public.channel_featured_channels(channel_id,position,created_at);
drop policy if exists "Public can view featured channels on visible channels" on public.channel_featured_channels;
create policy "Public can view featured channels on visible channels" on public.channel_featured_channels
for select to anon,authenticated using(private.is_channel_public(channel_id) and private.is_channel_public(featured_channel_id));
drop policy if exists "Channel owners manage featured channels" on public.channel_featured_channels;
create policy "Channel owners manage featured channels" on public.channel_featured_channels
for all to authenticated
using(exists(select 1 from public.channels c where c.id=channel_featured_channels.channel_id and c.user_id=(select auth.uid())))
with check(exists(select 1 from public.channels c where c.id=channel_featured_channels.channel_id and c.user_id=(select auth.uid()))
and exists(select 1 from public.channels f where f.id=channel_featured_channels.featured_channel_id));

create table if not exists public.channel_collaborations (
  id uuid primary key default gen_random_uuid(),
  channel_id uuid not null references public.channels(id) on delete cascade,
  partner_channel_id uuid not null references public.channels(id) on delete cascade,
  invited_by uuid not null references auth.users(id),
  status text not null default 'pending' check(status in ('pending','accepted','rejected')),
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  constraint channel_collaborations_not_self check(channel_id<>partner_channel_id),
  constraint channel_collaborations_pair_unique unique(channel_id,partner_channel_id)
);
alter table public.channel_collaborations enable row level security;
create index if not exists channel_collaborations_channel_status_idx on public.channel_collaborations(channel_id,status,created_at desc);
create index if not exists channel_collaborations_partner_status_idx on public.channel_collaborations(partner_channel_id,status,created_at desc);
drop policy if exists "Participants and public viewers can view collaborations" on public.channel_collaborations;
create policy "Participants and public viewers can view collaborations" on public.channel_collaborations
for select to anon,authenticated using(
(status='accepted' and private.is_channel_public(channel_id) and private.is_channel_public(partner_channel_id))
or exists(select 1 from public.channels c where c.id=channel_collaborations.channel_id and c.user_id=(select auth.uid()))
or exists(select 1 from public.channels c where c.id=channel_collaborations.partner_channel_id and c.user_id=(select auth.uid()))
);
drop policy if exists "Channel owners can invite collaborators" on public.channel_collaborations;
create policy "Channel owners can invite collaborators" on public.channel_collaborations
for insert to authenticated with check(invited_by=(select auth.uid())
and exists(select 1 from public.channels c where c.id=channel_collaborations.channel_id and c.user_id=(select auth.uid()))
and exists(select 1 from public.channels p where p.id=channel_collaborations.partner_channel_id));
drop policy if exists "Invited channel owner can respond" on public.channel_collaborations;
create policy "Invited channel owner can respond" on public.channel_collaborations
for update to authenticated
using(status='pending' and exists(select 1 from public.channels p where p.id=channel_collaborations.partner_channel_id and p.user_id=(select auth.uid())))
with check(status in ('accepted','rejected') and exists(select 1 from public.channels p where p.id=channel_collaborations.partner_channel_id and p.user_id=(select auth.uid())));
drop policy if exists "Either channel owner can remove collaboration" on public.channel_collaborations;
create policy "Either channel owner can remove collaboration" on public.channel_collaborations
for delete to authenticated using(
exists(select 1 from public.channels c where c.id=channel_collaborations.channel_id and c.user_id=(select auth.uid()))
or exists(select 1 from public.channels p where p.id=channel_collaborations.partner_channel_id and p.user_id=(select auth.uid()))
);

create table if not exists public.channel_community_clips (
  id uuid primary key default gen_random_uuid(),
  channel_id uuid not null references public.channels(id) on delete cascade,
  video_id uuid not null references public.videos(id) on delete cascade,
  submitted_by uuid not null references auth.users(id),
  status text not null default 'pending' check(status in ('pending','approved','rejected')),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  constraint channel_community_clips_unique unique(channel_id,video_id)
);
alter table public.channel_community_clips enable row level security;
create index if not exists channel_community_clips_public_rank_idx on public.channel_community_clips(channel_id,status,created_at desc);
drop policy if exists "Public can view approved community clips" on public.channel_community_clips;
create policy "Public can view approved community clips" on public.channel_community_clips
for select to anon,authenticated using(status='approved' and private.is_channel_public(channel_id)
and exists(select 1 from public.videos v where v.id=channel_community_clips.video_id and v.is_short is true
and v.status='approved' and v.moderation_status='clear' and v.visibility='public'));
drop policy if exists "Channel owners can view all community clips" on public.channel_community_clips;
create policy "Channel owners can view all community clips" on public.channel_community_clips for select to authenticated using(exists(select 1 from public.channels c where c.id=channel_community_clips.channel_id and c.user_id=(select auth.uid())));
drop policy if exists "Submitters can view their own community clips" on public.channel_community_clips;
create policy "Submitters can view their own community clips" on public.channel_community_clips
for select to authenticated using(submitted_by=(select auth.uid()));
drop policy if exists "Users can submit their own public Shorts" on public.channel_community_clips;
create policy "Users can submit their own public Shorts" on public.channel_community_clips
for insert to authenticated with check(submitted_by=(select auth.uid())
and exists(select 1 from public.videos v where v.id=channel_community_clips.video_id and v.user_id=(select auth.uid())
and v.is_short is true and v.status='approved' and v.moderation_status='clear' and v.visibility='public')
and exists(select 1 from public.channels c where c.id=channel_community_clips.channel_id and private.is_channel_public(c.id)));
drop policy if exists "Channel owners can review community clips" on public.channel_community_clips;
create policy "Channel owners can review community clips" on public.channel_community_clips
for update to authenticated using(exists(select 1 from public.channels c where c.id=channel_community_clips.channel_id and c.user_id=(select auth.uid())))
with check(status in ('pending','approved','rejected') and exists(select 1 from public.channels c where c.id=channel_community_clips.channel_id and c.user_id=(select auth.uid())));
drop policy if exists "Submitters or channel owners can remove community clips" on public.channel_community_clips;
create policy "Submitters or channel owners can remove community clips" on public.channel_community_clips
for delete to authenticated using(submitted_by=(select auth.uid())
or exists(select 1 from public.channels c where c.id=channel_community_clips.channel_id and c.user_id=(select auth.uid())));

grant select on public.channel_featured_channels,public.channel_collaborations,public.channel_community_clips to anon,authenticated;
grant insert,update,delete on public.channel_featured_channels,public.channel_collaborations,public.channel_community_clips to authenticated;
revoke update on public.channel_collaborations,public.channel_community_clips from authenticated;
grant update(status,responded_at) on public.channel_collaborations to authenticated;
grant update(status,reviewed_at) on public.channel_community_clips to authenticated;

-- Public subscription shelves are opt-in per channel Home layout.
-- This exposes only subscriptions for a public channel that enabled the section.
drop policy if exists "Public can view channel subscriptions when Home section enabled" on public.channel_subscriptions;
create policy "Public can view channel subscriptions when Home section enabled"
on public.channel_subscriptions
for select
to anon
using (
  exists (
    select 1
    from public.channels subscriber
    join public.channels target on target.id = channel_subscriptions.channel_id
    where subscriber.id = channel_subscriptions.subscriber_channel_id
      and subscriber.home_tab_enabled is true
      and private.is_channel_public(subscriber.id)
      and private.is_channel_public(target.id)
      and jsonb_typeof(subscriber.home_layout) = 'array'
      and exists (
        select 1
        from jsonb_array_elements(subscriber.home_layout) as section
        where section->>'type' = 'subscriptions'
          and section->'enabled' is distinct from 'false'::jsonb
      )
  )
);

-- Expose scheduled/current live videos only when the channel enabled the matching Home section.
drop policy if exists "Public can view live streams on enabled Home sections" on public.videos;
create policy "Public can view live streams on enabled Home sections"
on public.videos
for select
to anon, authenticated
using (
  is_live is true
  and live_status in ('live','scheduled')
  and status = 'approved'
  and moderation_status = 'clear'
  and visibility = 'public'
  and channel_id is not null
  and exists (
    select 1
    from public.channels c
    where c.id = videos.channel_id
      and c.home_tab_enabled is true
      and private.is_channel_public(c.id)
      and jsonb_typeof(c.home_layout) = 'array'
      and exists (
        select 1
        from jsonb_array_elements(c.home_layout) as section
        where section->>'type' = case when videos.live_status = 'live' then 'live_now' else 'upcoming_live' end
          and section->'enabled' is distinct from 'false'::jsonb
      )
  )
);
