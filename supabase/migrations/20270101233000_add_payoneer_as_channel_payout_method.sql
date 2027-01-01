create or replace function public.save_my_channel_payout_account(p_channel_id uuid, p_account jsonb)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_user uuid := auth.uid();
  v_key text;
  v_cipher bytea;
  v_account jsonb;
  v_method text;
begin
  if v_user is null then
    raise exception 'Authentication required' using errcode='42501';
  end if;
  if p_channel_id is null or not exists (
    select 1 from public.channels c where c.id=p_channel_id and c.user_id=v_user
  ) then
    raise exception 'Channel not found or not owned by current user' using errcode='42501';
  end if;
  if jsonb_typeof(p_account) <> 'object' then
    raise exception 'Invalid payout account details' using errcode='22023';
  end if;

  v_method := pg_catalog.lower(pg_catalog.btrim(coalesce(p_account->>'payout_method','')));
  if v_method not in ('bank','payoneer') then
    raise exception 'Select Bank Account or Payoneer Account.' using errcode='22023';
  end if;

  v_account := jsonb_build_object(
    'payout_method',v_method,
    'account_holder_name',pg_catalog.left(pg_catalog.btrim(coalesce(p_account->>'account_holder_name','')),120),
    'payoneer_email',pg_catalog.left(pg_catalog.btrim(coalesce(p_account->>'payoneer_email','')),254),
    'bank_name',pg_catalog.left(pg_catalog.btrim(coalesce(p_account->>'bank_name','')),120),
    'country',pg_catalog.left(pg_catalog.btrim(coalesce(p_account->>'country','')),80),
    'currency',pg_catalog.left(pg_catalog.btrim(coalesce(p_account->>'currency','')),12),
    'account_number',pg_catalog.left(pg_catalog.btrim(coalesce(p_account->>'account_number','')),64),
    'iban',pg_catalog.left(pg_catalog.btrim(coalesce(p_account->>'iban','')),64),
    'swift_bic',pg_catalog.left(pg_catalog.btrim(coalesce(p_account->>'swift_bic','')),20),
    'branch_code',pg_catalog.left(pg_catalog.btrim(coalesce(p_account->>'branch_code','')),32)
  );

  if v_account->>'account_holder_name'='' then
    raise exception 'Enter the account holder name.' using errcode='22023';
  end if;

  if v_method='bank' and (
    v_account->>'bank_name'='' or v_account->>'country'='' or v_account->>'currency'=''
    or ((v_account->>'account_number'='') and (v_account->>'iban'=''))
  ) then
    raise exception 'Please provide bank name, country, currency and account number or IBAN.' using errcode='22023';
  end if;

  if v_method='payoneer' and (v_account->>'payoneer_email' !~* '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$') then
    raise exception 'Enter a valid Payoneer registered email.' using errcode='22023';
  end if;

  select decrypted_secret into v_key
  from vault.decrypted_secrets
  where name='meotube_channel_monetization_pii_key'
  limit 1;
  if v_key is null or length(v_key)<32 then
    raise exception 'Payout account encryption is not configured' using errcode='55000';
  end if;

  v_cipher := extensions.pgp_sym_encrypt(v_account::text,v_key);
  insert into private.channel_monetization_payout_accounts(channel_id,user_id,account_ciphertext,updated_at)
  values(p_channel_id,v_user,v_cipher,pg_catalog.now())
  on conflict(channel_id) do update
    set user_id=excluded.user_id,
        account_ciphertext=excluded.account_ciphertext,
        updated_at=pg_catalog.now();

  return jsonb_build_object(
    'success',true,
    'configured',true,
    'payout_method',v_method,
    'account_holder_name',v_account->>'account_holder_name',
    'updated_at',pg_catalog.now()
  );
end;
$function$;