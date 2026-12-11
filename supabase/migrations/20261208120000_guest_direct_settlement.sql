-- Connected Stripe destination charges are settled outside the app wallet.
-- Existing paid entries require a separate evidence-based reconciliation.
begin;
alter table public.guest_checkouts add column stripe_destination text;
create or replace function public.settle_verified_guest_payment(order_key uuid,provider text,reference text,paid_amount numeric,paid_currency text,transaction_key text)
returns public.orders language plpgsql security definer set search_path=public as $$
declare o orders; g guest_checkouts; w wallets; net numeric;
begin
 select * into o from orders where id=order_key for update;
 select * into g from guest_checkouts where order_id=order_key for update;
 if not found or g.state='released' or provider is distinct from g.provider or nullif(reference,'') is null
  or nullif(transaction_key,'') is null or paid_amount is distinct from o.total_amount or upper(paid_currency) is distinct from upper(o.currency) then raise exception 'Verified guest payment mismatch'; end if;
 if g.session_id is not null and g.session_id<>reference then raise exception 'Guest payment reference mismatch'; end if;
 if g.state='paid' then
  if not exists(select 1 from checkout_payment_evidence e where e.order_id=o.id and e.reference=settle_verified_guest_payment.reference) then raise exception 'Legacy guest purchase requires reconciliation'; end if;
  return o;
 end if;
 insert into checkout_payment_evidence(order_id,provider,reference,transaction_id,amount,currency) values(o.id,provider,reference,transaction_key,paid_amount,upper(paid_currency));
 update guest_checkouts set session_id=reference where order_id=o.id;
 update orders set payment_provider=provider,payment_method=provider,payment_reference=reference,payment_transaction_id=transaction_key where id=o.id;
 net:=round(o.total_amount/1.04,2);
 if g.stripe_destination is not null and provider<>'stripe' then raise exception 'Invalid direct settlement provider'; end if;
 if g.stripe_destination is null then
 insert into wallets(user_id,currency,is_active) values(o.business_id,o.currency,true) on conflict(user_id) do update set is_active=true returning * into w;
 if upper(w.currency)<>upper(o.currency) then raise exception 'Organizer wallet currency mismatch'; end if;
 update wallets set balance=coalesce(balance,0)+net,updated_at=now() where id=w.id;
 insert into transactions(wallet_id,amount,type,status,description,transaction_fee,metadata)
 values(w.id,net,'deposit','completed','Guest purchase',0,jsonb_build_object('entry','owner_credit','order_id',o.id,'payment_reference',reference,'payment_provider',provider,'payment_transaction_id',transaction_key,'gross_amount',o.total_amount,'net_amount',net,'currency',o.currency));
 end if;
 select * into o from finish_guest_order(o.id,true,reference);
 insert into payments(order_id,user_id,organizer_id,payment_provider,provider_reference,amount,currency,status,transaction_id,net_amount,processing_fee,paid_at,completed_at)
 values(o.id,o.user_id,o.business_id,provider,reference,o.total_amount,o.currency,'completed',transaction_key,net,o.total_amount-net,now(),now())
 on conflict(payment_provider,provider_reference) do update set status='completed',transaction_id=excluded.transaction_id,paid_at=now(),completed_at=now();
 return o;
end $$;
revoke all on function public.settle_verified_guest_payment(uuid,text,text,numeric,text,text) from public,anon,authenticated;
grant execute on function public.settle_verified_guest_payment(uuid,text,text,numeric,text,text) to service_role;

CREATE OR REPLACE FUNCTION public.ensure_paid_order_owner_ledger()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  order_json jsonb := to_jsonb(NEW);
  owner_id uuid;
  owner_wallet_id uuid;
  gross numeric;
  net numeric;
  fee numeric;
  resolved_currency text;
  provider text;
  enriched_items jsonb;
BEGIN
  -- Destination charges have already paid the seller outside the app wallet.
  IF EXISTS(SELECT 1 FROM public.guest_checkouts g WHERE g.order_id=NEW.id AND g.stripe_destination IS NOT NULL) THEN RETURN NEW; END IF;
  IF lower(COALESCE(order_json->>'payment_status', '')) NOT IN
       ('paid', 'completed', 'success', 'successful', 'succeeded', 'captured', 'approved')
     AND lower(COALESCE(order_json->>'status', '')) NOT IN
       ('paid', 'completed', 'success', 'successful', 'succeeded', 'captured', 'approved') THEN
    RETURN NEW;
  END IF;

  gross := COALESCE(NULLIF(order_json->>'total_amount', '')::numeric, 0);
  IF gross <= 0 THEN RETURN NEW; END IF;

  owner_id := NULLIF(order_json->>'business_id', '')::uuid;
  IF owner_id IS NULL THEN
    SELECT min(p.business_id::text)::uuid
      INTO owner_id
    FROM jsonb_array_elements(
      CASE WHEN jsonb_typeof(order_json->'items') = 'array'
        THEN order_json->'items' ELSE '[]'::jsonb END
    ) item(value)
    JOIN public.products p
      ON p.id::text = COALESCE(item.value->>'product_id', item.value->>'productId', item.value->>'id')
    HAVING count(DISTINCT p.business_id) = 1;
  END IF;
  IF owner_id IS NULL THEN RETURN NEW; END IF;

  SELECT COALESCE(jsonb_agg(
    item.value || jsonb_strip_nulls(jsonb_build_object(
      'product_id', p.id,
      'name', COALESCE(item.value->>'name', p.name),
      'type', p.type,
      'currency', p.currency,
      'quantity', COALESCE(NULLIF(item.value->>'quantity', '')::numeric, 1),
      'unit_price', COALESCE(
        NULLIF(item.value->>'unit_price', '')::numeric,
        NULLIF(item.value->>'unitPrice', '')::numeric,
        NULLIF(item.value->>'price', '')::numeric,
        p.price
      )
    )) ORDER BY ordinality
  ), '[]'::jsonb)
  INTO enriched_items
  FROM jsonb_array_elements(
    CASE WHEN jsonb_typeof(order_json->'items') = 'array'
      THEN order_json->'items' ELSE '[]'::jsonb END
  ) WITH ORDINALITY item(value, ordinality)
  LEFT JOIN public.products p
    ON p.id::text = COALESCE(item.value->>'product_id', item.value->>'productId', item.value->>'id');

  net := COALESCE(
    NULLIF(order_json#>>'{payment_metadata,net_amount}', '')::numeric,
    round((gross / 1.04)::numeric, 2)
  );
  fee := round(gross - net, 2);
  resolved_currency := upper(COALESCE(
    NULLIF(order_json->>'currency', ''),
    NULLIF(order_json#>>'{payment_metadata,currency}', ''),
    'NGN'
  ));
  provider := lower(COALESCE(
    NULLIF(order_json->>'payment_provider', ''),
    NULLIF(order_json->>'payment_method', ''),
    'paystack'
  ));

  INSERT INTO public.wallets (user_id, balance, currency, is_active, is_verified, updated_at)
  VALUES (owner_id, 0, resolved_currency, true, true, now())
  ON CONFLICT (user_id) DO UPDATE SET
    is_active = true,
    updated_at = now()
  RETURNING id INTO owner_wallet_id;

  IF NOT EXISTS (
    SELECT 1 FROM public.transactions tx
    WHERE tx.metadata->>'entry' = 'owner_credit'
      AND tx.metadata->>'order_id' = NEW.id::text
  ) THEN
    INSERT INTO public.transactions (
      id, wallet_id, amount, type, status, description, transaction_fee,
      metadata, created_at, updated_at
    ) VALUES (
      gen_random_uuid(), owner_wallet_id, net, 'deposit', 'completed',
      'Purchase payment received', 0,
      jsonb_strip_nulls(jsonb_build_object(
        'entry', 'owner_credit',
        'source', 'paid_order_ledger_trigger',
        'lifecycle_stage', CASE WHEN provider = 'paystack' THEN 'in_paystack_subaccount' ELSE 'received' END,
        'payment_provider', provider,
        'owner_id', owner_id,
        'buyer_id', NULLIF(order_json->>'user_id', '')::uuid,
        'order_id', NEW.id,
        'video_id', NULLIF(order_json->>'video_id', '')::uuid,
        'event_id', NULLIF(order_json->>'event_id', '')::uuid,
        'payment_reference', order_json->>'payment_reference',
        'payment_transaction_id', order_json->>'payment_transaction_id',
        'gross_amount', round(gross, 2),
        'platform_fee_amount', fee,
        'net_amount', net,
        'currency', resolved_currency,
        'items', enriched_items
      )),
      COALESCE(NEW.created_at, now()), now()
    );
  ELSE
    UPDATE public.transactions tx
    SET
      description = 'Purchase payment received',
      metadata = tx.metadata || jsonb_strip_nulls(jsonb_build_object(
        'buyer_id', NULLIF(order_json->>'user_id', '')::uuid,
        'gross_amount', round(gross, 2),
        'platform_fee_amount', fee,
        'net_amount', net,
        'currency', resolved_currency,
        'items', enriched_items
      )),
      updated_at = now()
    WHERE tx.metadata->>'entry' = 'owner_credit'
      AND tx.metadata->>'order_id' = NEW.id::text;
  END IF;

  RETURN NEW;
END;
$$;


commit;
