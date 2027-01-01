-- Admin-managed strike revocation for Community Guidelines and Copyright strikes.
-- Revocations preserve enforcement history and never restore removed content.

create or replace function public.admin_list_active_strikes()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_result jsonb;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  if not (
    private.is_super_admin()
    or private.has_admin_permission('guidelines.manage')
    or private.has_admin_permission('copyright.manage')
  ) then
    raise exception 'Strike management permission required';
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', a.id,
        'category', a.enforcement_category,
        'user_id', a.user_id,
        'channel_id', a.channel_id,
        'channel_name', c.channel_name,
        'reason', a.reason,
        'created_at', a.created_at,
        'expires_at', a.expires_at,
        'issued_by', a.issued_by
      )
      order by a.created_at desc
    ),
    '[]'::jsonb
  )
  into v_result
  from public.user_enforcement_actions a
  left join public.channels c on c.id = a.channel_id
  where a.action_type = 'strike'
    and a.status = 'active'
    and (
      private.is_super_admin()
      or (
        a.enforcement_category = 'community_guidelines'
        and private.has_admin_permission('guidelines.manage')
      )
      or (
        a.enforcement_category = 'copyright'
        and private.has_admin_permission('copyright.manage')
      )
    );

  return v_result;
end;
$function$;

create or replace function public.admin_revoke_enforcement_strike(
  p_strike_id uuid,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_action public.user_enforcement_actions%rowtype;
  v_active_count integer := 0;
  v_suspension_restored boolean := false;
  v_deletion_cancelled boolean := false;
  v_category text;
  v_queue_status text;
  v_updated boolean := false;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  if p_strike_id is null then
    raise exception 'Strike ID is required';
  end if;

  if p_reason is null or pg_catalog.length(pg_catalog.btrim(p_reason)) < 5
     or pg_catalog.length(pg_catalog.btrim(p_reason)) > 1000 then
    raise exception 'A reason between 5 and 1000 characters is required';
  end if;

  select *
    into v_action
  from public.user_enforcement_actions a
  where a.id = p_strike_id
    and a.action_type = 'strike'
  for update;

  if not found then
    raise exception 'Strike record not found';
  end if;

  if v_action.status <> 'active' then
    raise exception 'Only an active strike can be revoked';
  end if;

  v_category := coalesce(v_action.enforcement_category, 'community_guidelines');

  if not (
    private.is_super_admin()
    or (
      v_category = 'community_guidelines'
      and private.has_admin_permission('guidelines.manage')
    )
    or (
      v_category = 'copyright'
      and private.has_admin_permission('copyright.manage')
    )
  ) then
    raise exception 'You do not have permission to revoke this strike category';
  end if;

  if v_action.channel_id is not null then
    perform 1
    from public.channels c
    where c.id = v_action.channel_id
      and c.user_id = v_action.user_id
    for update;
  end if;

  update public.user_enforcement_actions
     set status = 'revoked',
         revoked_by = auth.uid(),
         revoked_at = pg_catalog.now()
   where id = p_strike_id
     and status = 'active';

  v_updated := found;
  if not v_updated then
    raise exception 'Strike state changed before revocation completed';
  end if;

  if v_action.channel_id is not null then
    select count(*)::integer
      into v_active_count
    from public.user_enforcement_actions a
    where a.channel_id = v_action.channel_id
      and a.user_id = v_action.user_id
      and a.action_type = 'strike'
      and a.status = 'active'
      and a.created_at >= pg_catalog.now() - interval '75 days'
      and a.created_at <= pg_catalog.now();

    if v_active_count < 3 then
      select q.status
        into v_queue_status
      from private.channel_enforcement_deletion_queue q
      where q.channel_id = v_action.channel_id
      for update;

      if found and v_queue_status = 'pending' then
        update private.channel_moderation_state m
           set moderation_status = 'active',
               reason = left(
                 'Automatic three-strike suspension revoked by an administrator. ' ||
                 pg_catalog.btrim(p_reason),
                 1000
               ),
               updated_by = auth.uid(),
               updated_at = pg_catalog.now()
         where m.channel_id = v_action.channel_id
           and m.moderation_status = 'suspended'
           and m.reason like 'Automatic suspension: 3 or more active strikes within a rolling 75-day period.%';

        v_suspension_restored := found;

        if v_suspension_restored then
          update private.channel_enforcement_deletion_queue
             set status = 'cancelled',
                 claimed_at = null,
                 last_error = left(
                   'Cancelled after an administrator revoked a strike: ' ||
                   pg_catalog.btrim(p_reason),
                   1000
                 )
           where channel_id = v_action.channel_id
             and status = 'pending';
          v_deletion_cancelled := found;
        end if;
      end if;
    end if;
  end if;

  insert into private.admin_audit_logs(
    actor_user_id,
    target_user_id,
    action,
    details
  )
  values (
    auth.uid(),
    v_action.user_id,
    'enforcement.strike_revoked',
    jsonb_build_object(
      'strike_id', p_strike_id,
      'category', v_category,
      'channel_id', v_action.channel_id,
      'reason', pg_catalog.btrim(p_reason),
      'active_strikes_in_window_after_revocation', v_active_count,
      'automatic_suspension_restored', v_suspension_restored,
      'pending_deletion_cancelled', v_deletion_cancelled,
      'revoked_at', pg_catalog.now()
    )
  );

  return jsonb_build_object(
    'success', true,
    'message', 'Strike revoked successfully.',
    'strike_id', p_strike_id,
    'category', v_category,
    'automatic_suspension_restored', v_suspension_restored,
    'pending_deletion_cancelled', v_deletion_cancelled
  );
end;
$function$;

revoke all on function public.admin_list_active_strikes() from public, anon;
revoke all on function public.admin_revoke_enforcement_strike(uuid, text) from public, anon;
grant execute on function public.admin_list_active_strikes() to authenticated;
grant execute on function public.admin_revoke_enforcement_strike(uuid, text) to authenticated;
