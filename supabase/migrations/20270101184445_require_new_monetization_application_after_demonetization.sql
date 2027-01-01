-- Require a fresh, complete creator application after an administrator demonetizes a channel.
-- Previous application records remain archived and are never reused.

CREATE OR REPLACE FUNCTION public.admin_set_channel_demonetization(p_channel_id uuid, p_demonetized boolean, p_admin_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor uuid := auth.uid();
  v_user uuid;
  v_status text;
begin
  if v_actor is null or not private.is_super_admin_owner() then
    raise exception 'Super administrator access required.' using errcode='42501';
  end if;
  if p_channel_id is null or p_demonetized is null then
    raise exception 'Channel and demonetization state are required.' using errcode='22023';
  end if;
  if length(btrim(coalesce(p_admin_note,''))) > 1000 then
    raise exception 'Admin note is too long.' using errcode='22023';
  end if;

  select c.user_id into v_user from public.channels c where c.id=p_channel_id;
  if v_user is null then raise exception 'Channel not found.' using errcode='P0002'; end if;

  if not p_demonetized
     and exists (select 1 from private.archived_channel_monetization_status s where s.channel_id=p_channel_id and s.user_id=v_user and s.is_demonetized=true)
     and not exists (select 1 from private.archived_channel_monetization_applications a where a.channel_id=p_channel_id and a.user_id=v_user and a.status='approved' and a.closed_at is null) then
    raise exception 'A new monetization application must be approved before this channel can be restored.' using errcode='22023';
  end if;

  insert into private.archived_channel_monetization_status(
    channel_id,user_id,status,is_demonetized,demonetized_at,demonetized_by,
    demonetization_note,ads_enabled,updated_at
  )
  values(
    p_channel_id,v_user,'not_eligible',p_demonetized,
    case when p_demonetized then pg_catalog.now() else null end,
    case when p_demonetized then v_actor else null end,
    nullif(btrim(coalesce(p_admin_note,'')),''),
    true,pg_catalog.now()
  )
  on conflict(channel_id) do update
    set user_id=excluded.user_id,
        is_demonetized=excluded.is_demonetized,
        demonetized_at=excluded.demonetized_at,
        demonetized_by=excluded.demonetized_by,
        demonetization_note=excluded.demonetization_note,
        ads_enabled=true,
        updated_at=pg_catalog.now();

  if p_demonetized then
    update private.archived_channel_monetization_applications
       set closed_at=coalesce(closed_at,pg_catalog.now()),
           closed_reason='demonetized'
     where channel_id=p_channel_id
       and user_id=v_user
       and status in ('pending_review','approved')
       and closed_at is null;
  end if;

  select status into v_status from private.archived_channel_monetization_status where channel_id=p_channel_id;

  insert into private.admin_audit_logs(actor_user_id,action,details)
  values(v_actor,
    case when p_demonetized then 'channel.monetization.demonetized' else 'channel.monetization.restored' end,
    jsonb_build_object('channel_id',p_channel_id,'user_id',v_user,
      'admin_note',nullif(btrim(coalesce(p_admin_note,'')),''),
      'ads_remain_enabled',true,
      'creator_share_percent',case when p_demonetized then 0 else 50 end,
      'platform_share_percent',case when p_demonetized then 100 else 50 end));

  return jsonb_build_object('success',true,'channel_id',p_channel_id,
    'is_demonetized',p_demonetized,'monetization_status',v_status,
    'ads_enabled',true,
    'creator_share_percent',case when p_demonetized then 0 else 50 end,
    'platform_share_percent',case when p_demonetized then 100 else 50 end);
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_set_channel_monetization_override(p_channel_id uuid, p_enabled boolean, p_admin_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor uuid := auth.uid();
  v_user uuid;
begin
  if v_actor is null or not private.is_super_admin_owner() then
    raise exception 'Super administrator access required.' using errcode='42501';
  end if;
  if p_channel_id is null or p_enabled is null then
    raise exception 'Channel and override state are required.' using errcode='22023';
  end if;
  if p_admin_note is not null and length(btrim(p_admin_note)) > 1000 then
    raise exception 'Admin note is too long.' using errcode='22023';
  end if;

  select c.user_id into v_user
  from public.channels c
  where c.id = p_channel_id;
  if v_user is null then
    raise exception 'Channel not found.' using errcode='P0002';
  end if;

  if p_enabled
     and exists (select 1 from private.archived_channel_monetization_status s where s.channel_id=p_channel_id and s.user_id=v_user and s.is_demonetized=true)
     and not exists (select 1 from private.archived_channel_monetization_applications a where a.channel_id=p_channel_id and a.user_id=v_user and a.status='approved' and a.closed_at is null) then
    raise exception 'A new monetization application must be approved before this channel can be monetized again.' using errcode='22023';
  end if;

  insert into private.archived_channel_monetization_status
    (channel_id,user_id,status,is_super_admin_override,override_note,override_by,override_at,updated_at)
  values
    (p_channel_id,v_user,case when p_enabled then 'eligible' else 'not_eligible' end,
     p_enabled,nullif(btrim(coalesce(p_admin_note,'')),''),case when p_enabled then v_actor else null end,
     case when p_enabled then pg_catalog.now() else null end,pg_catalog.now())
  on conflict (channel_id) do update
    set user_id=excluded.user_id,
        status=excluded.status,
        is_super_admin_override=excluded.is_super_admin_override,
        override_note=excluded.override_note,
        override_by=excluded.override_by,
        override_at=excluded.override_at,
        is_demonetized=case when p_enabled then false else private.archived_channel_monetization_status.is_demonetized end,
        demonetized_at=case when p_enabled then null else private.archived_channel_monetization_status.demonetized_at end,
        demonetized_by=case when p_enabled then null else private.archived_channel_monetization_status.demonetized_by end,
        demonetization_note=case when p_enabled then null else private.archived_channel_monetization_status.demonetization_note end,
        updated_at=pg_catalog.now();

  insert into private.admin_audit_logs(actor_user_id,action,details)
  values(v_actor,'channel.monetization.override.' || case when p_enabled then 'enabled' else 'disabled' end,
    jsonb_build_object('channel_id',p_channel_id,'user_id',v_user,
      'admin_note',nullif(btrim(coalesce(p_admin_note,'')),'')));

  return jsonb_build_object('success',true,'channel_id',p_channel_id,
    'override_enabled',p_enabled,'is_demonetized',case when p_enabled then false else null end);
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_my_channel_monetization_progress(p_channel_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_user uuid := auth.uid();
  v_subscribers integer := 0;
  v_watch_seconds bigint := 0;
  v_shorts_views bigint := 0;
  v_original_videos integer := 0;
  v_owner_streak integer := 0;
  v_invites integer := 0;
  v_qualified_friends integer := 0;
  v_friends_days integer := 0;
  v_shorts_fast_track boolean := false;
  v_guidelines_clear boolean := false;
  v_active_strike boolean := false;
  v_strike_expires_at timestamptz := null;
  v_reuse_blocked boolean := false;
  v_reuse_status text := 'not_checked';
  v_reuse_scan_complete boolean := false;
  v_override boolean := false;
  v_demonetized boolean := false;
  v_applied boolean := false;
  v_eligible boolean := false;
  v_requirements jsonb;
  v_actual jsonb;
begin
  if v_user is null then
    raise exception 'Authentication required' using errcode='42501';
  end if;
  if p_channel_id is null or not exists (
    select 1 from public.channels c where c.id=p_channel_id and c.user_id=v_user
  ) then
    raise exception 'Channel not found or not owned by current user' using errcode='42501';
  end if;

  update private.monetization_referrals r
     set status='qualified',
         reviewed_at=pg_catalog.now(),
         review_note='Automatically qualified after at least 5 distinct days of eligible public video uploads within 90 days of referral.'
   where r.referrer_id=v_user
     and r.status='pending'
     and r.referred_at>=pg_catalog.now()-interval '90 days'
     and r.invitee_id<>r.referrer_id
     and (
       select count(distinct (v.created_at at time zone 'UTC')::date)
       from public.videos v
       join public.channels c on c.id=v.channel_id and c.user_id=v.user_id
       where v.user_id=r.invitee_id
         and v.created_at>=r.referred_at
         and v.created_at<r.referred_at+interval '90 days'
         and v.status='approved'
         and v.moderation_status='clear'
         and v.copyright_status='clear'
         and v.visibility='public'
         and not v.is_live
     )>=5;

  select count(distinct cs.subscriber_channel_id)::integer
    into v_subscribers
  from public.channel_subscriptions cs
  join public.channels subscriber_channel
    on subscriber_channel.id=cs.subscriber_channel_id
  where cs.channel_id=p_channel_id
    and subscriber_channel.user_id<>v_user;

  select coalesce(sum(ws.watch_seconds),0)::bigint
    into v_watch_seconds
  from private.video_watch_sessions ws
  join public.videos v on v.id=ws.video_id
  where ws.channel_id=p_channel_id
    and ws.created_at>=pg_catalog.now()-interval '90 days'
    and v.status='approved'
    and v.moderation_status='clear'
    and v.copyright_status='clear'
    and v.visibility='public'
    and not v.is_live;

  select count(*)::bigint into v_shorts_views
  from private.video_view_events e
  join public.videos v on v.id=e.video_id
  where v.channel_id=p_channel_id
    and v.is_short=true
    and v.is_live=false
    and v.status='approved'
    and v.moderation_status='clear'
    and v.copyright_status='clear'
    and v.visibility='public'
    and e.viewer_id<>v_user
    and e.view_date >= (pg_catalog.timezone('UTC',pg_catalog.now())::date-29);

  v_shorts_fast_track := v_shorts_views>=100000;

  select count(distinct v.id)::integer into v_original_videos
  from public.videos v
  where v.channel_id=p_channel_id
    and v.user_id=v_user
    and v.status='approved'
    and v.moderation_status='clear'
    and v.copyright_status='clear'
    and v.visibility='public'
    and not v.is_live
    and exists (
      select 1 from public.copyright_declarations d
      where d.video_id=v.id
        and d.user_id=v_user
        and d.content_type='video'
        and d.ownership_type='original'
        and d.review_status='retained'
    );

  -- Count only the active consecutive run. Today is still in progress;
  -- a fully missed calendar day breaks the run and resets progress to zero.
  with anchor as (
    select case
      when exists (
        select 1 from public.videos v
        where v.channel_id=p_channel_id and v.user_id=v_user
          and v.status='approved' and v.moderation_status='clear'
          and v.copyright_status='clear' and v.visibility='public'
          and not v.is_live
          and (v.created_at at time zone 'UTC')::date=pg_catalog.timezone('UTC',pg_catalog.now())::date
      ) then pg_catalog.timezone('UTC',pg_catalog.now())::date
      else pg_catalog.timezone('UTC',pg_catalog.now())::date-1
    end as end_day
  )
  select greatest(0,coalesce((
    select min(g.n)::integer
    from pg_catalog.generate_series(0,9) as g(n)
    cross join anchor a
    where not exists (
      select 1 from public.videos v
      where v.channel_id=p_channel_id
        and v.user_id=v_user
        and v.status='approved'
        and v.moderation_status='clear'
        and v.copyright_status='clear'
        and v.visibility='public'
        and not v.is_live
        and (v.created_at at time zone 'UTC')::date=a.end_day-g.n
    )
  ),10)) into v_owner_streak;

  select count(distinct r.invitee_id)::integer into v_invites
  from private.monetization_referrals r
  where r.referrer_id=v_user
    and r.status in ('pending','qualified')
    and r.referred_at>=pg_catalog.now()-interval '90 days'
    and r.invitee_id<>v_user;

  select count(*)::integer into v_qualified_friends
  from private.monetization_referrals r
  where r.referrer_id=v_user
    and r.status in ('pending','qualified')
    and r.referred_at>=pg_catalog.now()-interval '90 days'
    and r.invitee_id<>v_user
    and (
      select count(distinct (v.created_at at time zone 'UTC')::date)
      from public.videos v
      join public.channels c on c.id=v.channel_id and c.user_id=v.user_id
      where v.user_id=r.invitee_id
        and v.created_at>=r.referred_at
        and v.created_at<r.referred_at+interval '90 days'
        and v.status='approved'
        and v.moderation_status='clear'
        and v.copyright_status='clear'
        and v.visibility='public'
        and not v.is_live
    )>=5;

  select coalesce(min(friend_days),0)::integer into v_friends_days
  from (
    select r.invitee_id,
           least(5,count(distinct (v.created_at at time zone 'UTC')::date))::integer as friend_days
    from private.monetization_referrals r
    left join public.videos v
      on v.user_id=r.invitee_id
     and v.created_at>=r.referred_at
     and v.created_at<r.referred_at+interval '90 days'
     and v.status='approved'
     and v.moderation_status='clear'
     and v.copyright_status='clear'
     and v.visibility='public'
     and not v.is_live
     and exists(select 1 from public.channels c where c.id=v.channel_id and c.user_id=v.user_id)
    where r.referrer_id=v_user
      and r.status in ('pending','qualified')
      and r.referred_at>=pg_catalog.now()-interval '90 days'
      and r.invitee_id<>v_user
    group by r.invitee_id
  ) friend_progress;

  v_active_strike := exists (
    select 1 from public.user_enforcement_actions ea
    where ea.user_id=v_user
      and (ea.channel_id=p_channel_id or ea.channel_id is null)
      and ea.status='active' and ea.revoked_at is null
      and (ea.expires_at is null or ea.expires_at>pg_catalog.now())
      and ea.action_type in ('strike','permanent_restriction','suspension')
  );

  select case when pg_catalog.bool_or(ea.expires_at is null) then null
              else pg_catalog.min(ea.expires_at) end
    into v_strike_expires_at
  from public.user_enforcement_actions ea
  where ea.user_id=v_user
    and (ea.channel_id=p_channel_id or ea.channel_id is null)
    and ea.action_type='strike' and ea.status='active'
    and ea.revoked_at is null
    and (ea.expires_at is null or ea.expires_at>pg_catalog.now());

  v_guidelines_clear := not exists (
    select 1 from public.policy_violations pv
    where pv.channel_id=p_channel_id
      and pv.severity in ('high','critical')
      and pv.detection_status='confirmed'
      and pv.review_status in ('blocked','removed')
  ) and not v_active_strike;

  v_reuse_scan_complete := not exists (
    select 1 from public.videos v
    where v.channel_id=p_channel_id and v.status='approved'
      and v.visibility='public' and not v.is_live
      and v.content_sha256 is null
      and not exists (
        select 1 from private.monetization_reuse_reviews rr
        where rr.video_id=v.id and rr.status in ('unable_to_check','cleared')
      )
  );

  select case
    when exists(select 1 from private.monetization_reuse_reviews rr where rr.channel_id=p_channel_id and rr.status='confirmed') then 'confirmed'
    when exists(select 1 from private.monetization_reuse_reviews rr where rr.channel_id=p_channel_id and rr.status='suspected') then 'suspected'
    when exists(select 1 from private.monetization_reuse_reviews rr where rr.channel_id=p_channel_id and rr.status='unable_to_check') then 'unable_to_check'
    when v_reuse_scan_complete then 'internal_clear_external_limited'
    else 'not_checked'
  end into v_reuse_status;
  v_reuse_blocked := v_reuse_status in ('suspected','confirmed','unable_to_check');

  select coalesce(s.is_super_admin_override,false),
         coalesce(s.is_demonetized,false)
    into v_override,v_demonetized
  from private.archived_channel_monetization_status s
  where s.channel_id=p_channel_id and s.user_id=v_user;

  select exists (
    select 1 from private.archived_channel_monetization_applications a
    where a.channel_id=p_channel_id and a.user_id=v_user
      and a.closed_at is null
      and a.status in ('pending_review','approved')
  ) into v_applied;

  v_requirements := pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('id','upload_streak','title','10 consecutive upload days','current',v_owner_streak,'target',10,'unit','days','percent',least(100,floor(v_owner_streak*100.0/10))::integer,'completed',v_owner_streak>=10,'detail','At least one approved public video on each of 10 consecutive days.'),
    pg_catalog.jsonb_build_object('id','subscribers','title','50 subscribers','current',v_subscribers,'target',50,'unit','subscribers','percent',least(100,floor(v_subscribers*100.0/50))::integer,'completed',v_subscribers>=50,'detail','External channel subscribers only; channels owned by the same account are excluded.'),
    pg_catalog.jsonb_build_object('id','watch_time','title','100 watch hours in the last 90 days','current',round(v_watch_seconds/3600.0,2),'target',100,'unit','hours','percent',least(100,floor(v_watch_seconds*100.0/360000))::integer,'completed',v_watch_seconds>=360000,'detail','Verified playback heartbeats from eligible public videos in the last 90 days.'),
    pg_catalog.jsonb_build_object('id','shorts_views','title','100,000 Shorts views in the last 30 days','current',v_shorts_views,'target',100000,'unit','views','percent',least(100,floor(v_shorts_views*100.0/100000))::integer,'completed',v_shorts_views>=100000,'detail','100,000 authenticated unique viewer-video-day views in the rolling last 30 days unlock the Shorts fast-track.'),
    pg_catalog.jsonb_build_object('id','original_videos','title','10 original public videos','current',v_original_videos,'target',10,'unit','videos','percent',least(100,floor(v_original_videos*100.0/10))::integer,'completed',v_original_videos>=10,'detail','Approved public videos with an original-content declaration retained by review.'),
    pg_catalog.jsonb_build_object('id','community_guidelines','title','Follow Community Guidelines','current',case when v_guidelines_clear then 1 else 0 end,'target',1,'unit','clear','percent',case when v_guidelines_clear then 100 else 0 end,'completed',v_guidelines_clear,'detail','No confirmed high or critical policy violation or active serious enforcement on this channel.'),
    pg_catalog.jsonb_build_object('id','invite_friends','title','Invite 10 friends','current',v_invites,'target',10,'unit','friends','percent',least(100,floor(v_invites*100.0/10))::integer,'completed',v_invites>=10,'detail','Unique accounts that claimed your official invitation within the last 90 days.'),
    pg_catalog.jsonb_build_object('id','friends_upload_days','title','Each invited friend uploads on 5 days','current',v_qualified_friends,'target',10,'unit','friends','percent',least(100,floor(v_qualified_friends*100.0/10))::integer,'completed',v_qualified_friends>=10,'detail','Each of 10 invited friends must publish eligible videos on 5 distinct days to their own channel within 90 days of referral.')
  );

  select coalesce(bool_and(
      (item->>'completed')::boolean
      or (v_shorts_fast_track and item->>'id' in ('subscribers','watch_time'))
    ),false)
    into v_eligible
  from pg_catalog.jsonb_array_elements(v_requirements) item;

  v_eligible := v_eligible or coalesce(v_override,false);
  v_eligible := v_eligible and not v_active_strike and not v_reuse_blocked and v_reuse_scan_complete;

  v_actual := (
    select pg_catalog.jsonb_agg((item->>'completed')::boolean order by ord)
    from pg_catalog.jsonb_array_elements(v_requirements) with ordinality as x(item,ord)
  );

  return pg_catalog.jsonb_build_object(
    'channel_id',p_channel_id,
    'requirements',v_actual,
    'requirement_details',v_requirements,
    'actual_requirements',v_actual,
    'eligibility_complete',v_eligible,
    'can_apply',v_eligible and not v_applied and not v_active_strike and not v_reuse_blocked,
    'has_active_guideline_strike',v_active_strike,
    'strike_expires_at',v_strike_expires_at,
    'reused_content_status',v_reuse_status,
    'reused_content_blocked',v_reuse_blocked,
    'reused_content_scan_complete',v_reuse_scan_complete,
    'shorts_fast_track',v_shorts_fast_track,
    'shorts_fast_track_requirement',100000,
    'subscribers',v_subscribers,
    'watch_hours_90_days',round(v_watch_seconds/3600.0,2),
    'shorts_views_30_days',v_shorts_views,
    'original_public_videos',v_original_videos,
    'owner_video_days',least(10,v_owner_streak),
    'owner_video_days_required',10,
    'invited_friends_count',v_invites,
    'invited_friends_required',10,
    'friends_video_days',v_qualified_friends,
    'friends_video_days_required',10,
    'friend_upload_days_per_invitee',v_friends_days,
    'friend_upload_days_required',5,
    'qualified_invited_friends_count',v_qualified_friends,
    'admin_apply_override',coalesce(v_override,false),
    'is_demonetized',coalesce(v_demonetized,false),
    'application_already_submitted',coalesce(v_applied,false),
    'can_reapply_after_demonetization',coalesce(v_demonetized,false)
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.submit_channel_monetization_application(p_channel_id uuid, p_application jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_user uuid := auth.uid();
  v_progress jsonb;
  v_override boolean := false;
  v_key text;
  v_id uuid;
  v_payout_cipher bytea;
  v_payout jsonb;
  v_application jsonb;
begin
  if v_user is null then
    raise exception 'Authentication required' using errcode='42501';
  end if;
  if p_channel_id is null or jsonb_typeof(p_application) <> 'object' then
    raise exception 'Invalid application data';
  end if;
  if not exists(select 1 from public.channels c where c.id=p_channel_id and c.user_id=v_user) then
    raise exception 'Channel not found or not owned by current user' using errcode='42501';
  end if;

  if not exists (
    select 1 from private.platform_agreements a
    join private.user_agreement_acceptances x
      on x.agreement_type=a.agreement_type and x.agreement_version=a.version
    where a.is_published=true and a.agreement_type='terms_of_service'
      and x.user_id=v_user and x.channel_id is null
  ) then
    raise exception 'Accept the current MeoTube Terms of Service before applying.' using errcode='42501';
  end if;
  if not exists (
    select 1 from private.platform_agreements a
    join private.user_agreement_acceptances x
      on x.agreement_type=a.agreement_type and x.agreement_version=a.version
    where a.is_published=true and a.agreement_type='creator_agreement'
      and x.user_id=v_user and x.channel_id=p_channel_id
  ) then
    raise exception 'Accept the current MeoTube Creator Agreement for this channel before applying.' using errcode='42501';
  end if;
  if not exists (
    select 1 from private.platform_agreements a
    join private.user_agreement_acceptances x
      on x.agreement_type=a.agreement_type and x.agreement_version=a.version
    where a.is_published=true and a.agreement_type='monetization_agreement'
      and x.user_id=v_user and x.channel_id=p_channel_id
  ) then
    raise exception 'Accept the current MeoTube Monetization Agreement for this channel before applying.' using errcode='42501';
  end if;

  v_progress := public.get_my_channel_monetization_progress(p_channel_id);
  v_override := coalesce((v_progress->>'admin_apply_override')::boolean,false);
  if coalesce((v_progress->>'has_active_guideline_strike')::boolean,false) then
    raise exception 'An active Community Guidelines strike blocks monetization applications until it expires or is revoked.';
  end if;
  if coalesce((v_progress->>'reused_content_blocked')::boolean,false) then
    raise exception 'Potential reused content requires review before a monetization application can be submitted.';
  end if;
  if not coalesce((v_progress->>'eligibility_complete')::boolean,false) and not v_override then
    raise exception 'Monetization requirements are not complete';
  end if;
  if coalesce((v_progress->>'application_already_submitted')::boolean,false) then
    raise exception 'An application is already pending or approved';
  end if;

  select a.account_ciphertext into v_payout_cipher
  from private.channel_monetization_payout_accounts a
  where a.channel_id=p_channel_id and a.user_id=v_user;
  if v_payout_cipher is null then
    raise exception 'Add a bank account for this channel before applying for monetization.' using errcode='22023';
  end if;

  select decrypted_secret into v_key
  from vault.decrypted_secrets
  where name='meotube_channel_monetization_pii_key'
  limit 1;
  if v_key is null or length(v_key)<32 then
    raise exception 'Application encryption is not configured';
  end if;

  v_payout := extensions.pgp_sym_decrypt(v_payout_cipher,v_key)::jsonb;
  v_application := p_application || jsonb_build_object('channel_payout_account',v_payout);

  insert into private.archived_channel_monetization_applications
    (channel_id,user_id,application_ciphertext,status)
  values
    (p_channel_id,v_user,
     extensions.pgp_sym_encrypt(v_application::text,v_key),
     'pending_review')
  returning id into v_id;

  return jsonb_build_object('success',true,'application_id',v_id,'status','pending_review');
end;
$function$;
