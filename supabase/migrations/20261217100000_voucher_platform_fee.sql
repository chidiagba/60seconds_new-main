-- Vouchers are the business's discount; the customer still pays the platform fee.
--
-- Before: a voucher was taken off the price including the 4% fee, so a 100% voucher made the whole
-- order free and the platform earned nothing, and the fee was recalculated as total / 1.04 after the
-- discount. Now:
-- * the discount applies to the business's price only (percentage of it, or a fixed amount up to it);
-- * the customer always pays the 4% fee on the full price;
-- * the order records that fee (platform_fee), which Stripe and Paystack already use for the split,
--   and the wallet credits the business with the total minus that fee.
-- Example: 10,000 ticket, 100% voucher → the customer pays 400 (the fee); the business gets 0.

CREATE OR REPLACE FUNCTION public.quote_order_checkout(requested_items jsonb, voucher_code text DEFAULT NULL::text, buyer_key uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare buyer uuid:=coalesce(auth.uid(),buyer_key); item jsonb; p products%rowtype; e events%rowtype;
 v vouchers%rowtype; owner_key uuid; owner_id uuid; curr text; digits integer; qty integer;
 base numeric:=0; gross numeric:=0; discount numeric:=0; lines jsonb:='[]'; held integer; used integer;
begin
 if buyer is null or (auth.uid() is not null and buyer_key is not null and buyer_key<>auth.uid()) then raise exception 'Authentication required'; end if;
 if auth.uid() is null and coalesce(auth.role(),'')<>'service_role' then raise exception 'Authentication required'; end if;
 if requested_items is null or jsonb_typeof(requested_items)<>'array' or jsonb_array_length(requested_items) not between 1 and 30 then raise exception 'Select 1 to 30 products'; end if;
 if exists(select 1 from jsonb_array_elements(requested_items) i where coalesce(i->>'quantity','') !~ '^[0-9]+$') then raise exception 'Invalid quantity'; end if;
 if nullif(trim(voucher_code),'') is not null then
   select * into v from vouchers where upper(trim(code))=upper(trim(voucher_code));
   if not found then raise exception 'Voucher not found'; end if;
   if not v.is_active then raise exception 'Voucher is inactive'; end if;
   -- Rebuilt schemas use DATE; production uses TIMESTAMPTZ. Preserve both meanings.
   if v.expiry_date is not null then
     if pg_typeof(v.expiry_date)='date'::regtype then
       if v.expiry_date::date < (now() at time zone 'UTC')::date then raise exception 'Voucher has expired'; end if;
     elsif v.expiry_date::timestamptz<=now() then raise exception 'Voucher has expired';
     end if;
   end if;
   if v.allowed_user_ids is not null and not buyer=any(v.allowed_user_ids) then raise exception 'Voucher is not valid for this customer'; end if;
   select count(*) into held from checkout_orders c where c.state='reserved' and c.quote->>'voucher_id'=v.id::text;
   if v.usage_limit is not null and coalesce(v.usage_count,0)+held>=v.usage_limit then raise exception 'Voucher usage limit reached'; end if;
   select count(*) into used from voucher_redemptions r where voucher_id=v.id and user_id=buyer;
   select count(*) into held from checkout_orders c where c.state='reserved' and c.user_id=buyer and c.quote->>'voucher_id'=v.id::text;
   if v.per_user_limit is not null and used+held>=v.per_user_limit then raise exception 'Voucher customer usage limit reached'; end if;
 end if;
 for item in select jsonb_build_object('id',value->>'productId','quantity',sum((value->>'quantity')::integer))
   from jsonb_array_elements(requested_items) group by value->>'productId' order by value->>'productId' loop
   qty:=(item->>'quantity')::integer;
   if qty not between 1 and 100 then raise exception 'Quantity must be between 1 and 100'; end if;
   select * into p from products where id=(item->>'id')::uuid;
   if not found or not coalesce(p.is_active,false) or p.price<0 then raise exception 'Product unavailable'; end if;
   select * into e from events where id=p.event_id;
   if p.event_id is not null and (e.id is null or e.status not in ('open','published') or coalesce(e.end_date,e.start_date)+interval '48 hours'<=now()) then raise exception 'Event is unavailable'; end if;
   owner_key:=coalesce(p.business_id,e.business_id,e.user_id);
   if owner_key is null or (owner_id is not null and owner_id<>owner_key) then raise exception 'Checkout requires one organizer'; end if;
   owner_id:=owner_key;
   if curr is not null and curr<>upper(coalesce(p.currency,e.currency)) then raise exception 'Mixed currencies are not supported'; end if;
   curr:=upper(coalesce(p.currency,e.currency));
   if curr is null or curr !~ '^[A-Z]{3}$' then raise exception 'Product currency is missing'; end if;
   digits:=case when curr in ('BIF','CLP','DJF','GNF','JPY','KMF','KRW','MGA','PYG','RWF','UGX','VND','VUV','XAF','XOF','XPF') then 0 else 2 end;
   if p.available_quantity is not null and p.available_quantity<qty then raise exception 'Insufficient product availability'; end if;
   if v.id is not null and (v.business_id<>owner_id or (v.product_id is not null and v.product_id<>p.id)
     or (v.event_id is not null and v.event_id is distinct from p.event_id)
     or (coalesce(cardinality(v.applicable_products),0)>0 and not p.id::text=any(v.applicable_products))
     or (coalesce(cardinality(v.applicable_categories),0)>0 and not p.type=any(v.applicable_categories))) then raise exception 'Voucher is not valid for these products or event'; end if;
   base:=base+round(p.price,digits)*qty;
   gross:=gross+round(p.price*1.04,digits)*qty;
   lines:=lines||jsonb_build_array(jsonb_build_object('product_id',p.id,'event_id',p.event_id,'name',p.name,'type',p.type,'quantity',qty,'base_price',p.price,'price',round(p.price*1.04,digits),'currency',curr));
 end loop;
 if v.id is not null then
   if gross<coalesce(v.min_purchase_amount,v.minimum_order_amount,0) then raise exception 'Voucher minimum purchase amount not reached'; end if;
   if (v.discount_type='fixed' or coalesce(v.min_purchase_amount,v.minimum_order_amount,0)>0 or v.max_discount_amount is not null) and upper(v.currency) is distinct from curr then raise exception 'Voucher currency does not match the purchase'; end if;
   -- The voucher is the business's discount: it reduces the business's price only. The 4% platform
   -- fee on the full price is always paid by the customer.
   discount:=case when v.discount_type='percentage' then round(base*v.discount_value/100,digits) else v.discount_value end;
   if v.max_discount_amount is not null then discount:=least(discount,v.max_discount_amount); end if;
   if discount is null or discount<0 then raise exception 'Invalid voucher discount'; end if;
   discount:=round(least(base,discount),digits);
 end if;
 return jsonb_build_object('items',lines,'business_id',owner_id,'currency',curr,'original_subtotal',base,
   'markup_amount',gross-base,'platform_fee',gross-base,'subtotal',gross,'discount_amount',discount,'total_amount',gross-discount,
   'voucher_id',v.id,'voucher_code',v.code,'voucher',case when v.id is null then null else to_jsonb(v) end);
end $function$;

CREATE OR REPLACE FUNCTION public.create_order_checkout(requested_items jsonb, voucher_code text, request_key text, provider text, buyer_key uuid DEFAULT NULL::uuid)
 RETURNS orders
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare buyer uuid:=coalesce(auth.uid(),buyer_key); q jsonb; c checkout_orders%rowtype; o orders%rowtype; item jsonb; p products%rowtype; e events%rowtype; qty integer; held integer; issued integer; order_key uuid:=gen_random_uuid(); ref text;
begin
 if buyer is null or (auth.uid() is not null and buyer_key is not null and buyer_key<>auth.uid()) or (auth.uid() is null and coalesce(auth.role(),'')<>'service_role') then raise exception 'Authentication required'; end if;
 if request_key is null or provider is null or length(request_key) not between 8 and 200 or provider not in ('paystack','stripe') then raise exception 'Invalid checkout request'; end if;
 perform pg_advisory_xact_lock(hashtextextended(buyer::text||request_key,0));
 select * into c from checkout_orders x where x.user_id=buyer and x.request_key=create_order_checkout.request_key;
 if found then
   if c.requested_items<>requested_items or coalesce(c.quote->>'voucher_code','')<>upper(trim(coalesce(voucher_code,''))) then raise exception 'Checkout request key was reused for different items'; end if;
   select * into o from orders where id=c.order_id;
   if c.state='released' or o.payment_status not in ('pending','paid') then raise exception 'Checkout ended; start a new checkout'; end if;
   if o.payment_provider<>'voucher' and o.payment_provider<>provider then raise exception 'Checkout payment provider cannot change'; end if;
   return o;
 end if;
 -- Serialize voucher reservations as well as successful redemptions.
 perform 1 from vouchers where upper(trim(code))=upper(trim(voucher_code)) for update;
 q:=quote_order_checkout(requested_items,voucher_code,buyer);
 if provider='paystack' and q->>'currency'<>'NGN' and (q->>'total_amount')::numeric>0 then raise exception 'Use Stripe for non-NGN purchases'; end if;
 -- Lock event capacity and product stock in a consistent order, then recheck stock.
 perform 1 from events where id in(select (i->>'event_id')::uuid from jsonb_array_elements(q->'items') i) order by id for update;
 perform 1 from products where id in(select (i->>'product_id')::uuid from jsonb_array_elements(q->'items') i) order by id for update;
 for item in select value from jsonb_array_elements(q->'items') loop
   qty:=(item->>'quantity')::integer;
   select * into p from products where id=(item->>'product_id')::uuid;
   if not p.is_active or (p.available_quantity is not null and p.available_quantity<qty) or p.price<>(item->>'base_price')::numeric or upper(p.currency)<>item->>'currency' or p.event_id is distinct from (item->>'event_id')::uuid or (p.business_id is not null and p.business_id::text<>q->>'business_id') then raise exception 'Product price or availability changed'; end if;
   update products set available_quantity=available_quantity-qty where id=p.id and available_quantity is not null;
 end loop;
 for e in select * from events where id in(select (i->>'event_id')::uuid from jsonb_array_elements(q->'items') i where i->>'type'='ticket') loop
   select coalesce(sum((i->>'quantity')::integer),0) into qty from jsonb_array_elements(q->'items') i where i->>'type'='ticket' and i->>'event_id'=e.id::text;
   select coalesce(sum((i->>'quantity')::integer),0) into held from checkout_orders x cross join lateral jsonb_array_elements(x.quote->'items') i where x.state='reserved' and i->>'type'='ticket' and i->>'event_id'=e.id::text;
   select count(*) into issued from ticket_receipts where event_id=e.id and receipt_kind='ticket';
   if e.max_attendees is not null and qty+held+issued>e.max_attendees then raise exception 'Event ticket capacity reached'; end if;
 end loop;
 insert into checkout_orders(order_id,user_id,request_key,requested_items,quote) values(order_key,buyer,request_key,requested_items,q);
 ref:=case when (q->>'total_amount')::numeric=0 then 'VOUCHER-' else upper(provider)||'-' end||order_key::text||'-'||gen_random_uuid()::text;
 insert into orders(id,user_id,business_id,event_id,items,subtotal,discount_amount,total_amount,platform_fee,currency,status,payment_status,payment_method,payment_provider,payment_reference,voucher_id,payment_metadata,expires_at)
 values(order_key,buyer,(q->>'business_id')::uuid,(q->'items'->0->>'event_id')::uuid,q->'items',(q->>'subtotal')::numeric,(q->>'discount_amount')::numeric,(q->>'total_amount')::numeric,
   coalesce((q->>'platform_fee')::numeric,round((q->>'total_amount')::numeric-(q->>'total_amount')::numeric/1.04,2)),q->>'currency','pending','pending',case when (q->>'total_amount')::numeric=0 then 'voucher' else provider end,
   case when (q->>'total_amount')::numeric=0 then 'voucher' else provider end,ref,(q->>'voucher_id')::uuid,q||jsonb_build_object('checkout_version','voucher_v2'),now()+interval '30 minutes') returning * into o;
 if o.total_amount=0 then
   update orders set status='completed',payment_status='paid' where id=o.id returning * into o;
 end if;
 return o;
end $function$;

CREATE OR REPLACE FUNCTION public.finalize_checkout_payment(order_key uuid, provider text, reference text, paid_amount numeric, paid_currency text, transaction_key text)
 RETURNS orders
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare o orders%rowtype; ow wallets%rowtype; bw wallets%rowtype; net numeric; fee numeric;
begin
 select * into o from orders where id=order_key for update;
 if not found or not exists(select 1 from checkout_orders where order_id=o.id) then raise exception 'Checkout order not found'; end if;
 if provider is distinct from o.payment_provider or reference is distinct from o.payment_reference or paid_amount is distinct from o.total_amount or upper(paid_currency) is distinct from upper(o.currency) or nullif(trim(transaction_key),'') is null then raise exception 'Verified payment does not match checkout'; end if;
 if o.payment_status='paid' then perform fulfill_checkout_order(o.id); return o; end if;
 if o.payment_status<>'pending' then raise exception 'Order requires payment reconciliation'; end if;
 insert into checkout_payment_evidence(order_id,provider,reference,transaction_id,amount,currency)
 values(o.id,provider,reference,transaction_key,paid_amount,upper(paid_currency));
 -- The platform keeps the fee recorded on the order (4% of the full price, also when a voucher applied).
 fee:=coalesce(o.platform_fee,round(o.total_amount-o.total_amount/1.04,2)); net:=o.total_amount-fee;
 insert into wallets(user_id,currency,is_active) values(o.business_id,o.currency,true) on conflict(user_id) do update set is_active=true returning * into ow;
 if upper(ow.currency)<>upper(o.currency) then raise exception 'Organizer wallet currency mismatch; payment reconciliation required'; end if;
 insert into wallets(user_id,currency,is_active) values(o.user_id,o.currency,true) on conflict(user_id) do update set is_active=true returning * into bw;
 update wallets set balance=coalesce(balance,0)+net,updated_at=now() where id=ow.id;
 insert into transactions(wallet_id,amount,type,status,description,transaction_fee,metadata) values
 (ow.id,net,'deposit','completed','Order payment received',0,jsonb_build_object('entry','owner_credit','payment_provider',provider,'payment_reference',reference,'payment_transaction_id',transaction_key,'order_id',o.id,'owner_id',o.business_id,'buyer_id',o.user_id,'currency',o.currency,'gross_amount',o.total_amount,'net_amount',net,'platform_fee_amount',fee)),
 (bw.id,-o.total_amount,'payment','completed','Order purchase',fee,jsonb_build_object('entry','buyer_debit','payment_provider',provider,'payment_reference',reference,'payment_transaction_id',transaction_key,'order_id',o.id,'currency',o.currency));
 insert into payments(order_id,user_id,organizer_id,payment_provider,provider_reference,gateway_reference,amount,currency,status,processing_fee,net_amount,transaction_id,paid_at,completed_at)
 values(o.id,o.user_id,o.business_id,provider,reference,reference,o.total_amount,o.currency,'completed',fee,net,transaction_key,now(),now())
 on conflict(payment_provider,provider_reference) do update set status='completed',transaction_id=excluded.transaction_id,paid_at=now(),completed_at=now();

 -- The paid-order ledger trigger reads this net amount instead of recalculating the fee after discounts.
 update orders set payment_status='paid',status='completed',payment_transaction_id=transaction_key,
   payment_metadata=coalesce(payment_metadata,'{}'::jsonb)||jsonb_build_object('net_amount',net),updated_at=now()
 where id=o.id returning * into o;
 return o;
end $function$;
