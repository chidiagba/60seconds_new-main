-- Every business's prices default to the currency of the country it chose at sign-up.
--
-- Until now the database filled in USD whenever an offer, event or profile was saved without a
-- currency, and the app only knew about 50 countries, so businesses in Ghana, Côte d'Ivoire,
-- Cameroon and elsewhere got USD on their menus, QR page and events.
--
-- 1. currency_for_country(): every country's currency (same list as utils/country-currency.ts).
-- 2. New profiles, menu items, events, tables and vouchers without a currency take the business's.
-- 3. Existing accounts still on the USD default are moved to their country's currency, with their
--    menu, open events, tables and vouchers, when it is safe: their wallet has no money or history
--    in USD and nothing has been paid on the offers that change. Accounts that cannot be moved
--    safely are listed in public.currency_fix_report for a manual decision.

create or replace function public.currency_for_country(country text) returns text
language sql immutable set search_path = public as $$
  select c.currency from (values
    ('AD','EUR'), ('AE','AED'), ('AF','AFN'), ('AG','XCD'), ('AI','XCD'), ('AL','ALL'), ('AM','AMD'), ('AO','AOA'),
    ('AR','ARS'), ('AS','USD'), ('AT','EUR'), ('AU','AUD'), ('AW','AWG'), ('AX','EUR'), ('AZ','AZN'), ('BA','BAM'),
    ('BB','BBD'), ('BD','BDT'), ('BE','EUR'), ('BF','XOF'), ('BG','EUR'), ('BH','BHD'), ('BI','BIF'), ('BJ','XOF'),
    ('BL','EUR'), ('BM','BMD'), ('BN','BND'), ('BO','BOB'), ('BQ','USD'), ('BR','BRL'), ('BS','BSD'), ('BT','BTN'),
    ('BV','NOK'), ('BW','BWP'), ('BY','BYN'), ('BZ','BZD'), ('CA','CAD'), ('CC','AUD'), ('CD','CDF'), ('CF','XAF'),
    ('CG','XAF'), ('CH','CHF'), ('CI','XOF'), ('CK','NZD'), ('CL','CLP'), ('CM','XAF'), ('CN','CNY'), ('CO','COP'),
    ('CR','CRC'), ('CU','CUP'), ('CV','CVE'), ('CW','XCG'), ('CX','AUD'), ('CY','EUR'), ('CZ','CZK'), ('DE','EUR'),
    ('DJ','DJF'), ('DK','DKK'), ('DM','XCD'), ('DO','DOP'), ('DZ','DZD'), ('EC','USD'), ('EE','EUR'), ('EG','EGP'),
    ('EH','MAD'), ('ER','ERN'), ('ES','EUR'), ('ET','ETB'), ('FI','EUR'), ('FJ','FJD'), ('FK','FKP'), ('FM','USD'),
    ('FO','DKK'), ('FR','EUR'), ('GA','XAF'), ('GB','GBP'), ('GD','XCD'), ('GE','GEL'), ('GF','EUR'), ('GG','GBP'),
    ('GH','GHS'), ('GI','GIP'), ('GL','DKK'), ('GM','GMD'), ('GN','GNF'), ('GP','EUR'), ('GQ','XAF'), ('GR','EUR'),
    ('GS','GBP'), ('GT','GTQ'), ('GU','USD'), ('GW','XOF'), ('GY','GYD'), ('HK','HKD'), ('HM','AUD'), ('HN','HNL'),
    ('HR','EUR'), ('HT','HTG'), ('HU','HUF'), ('ID','IDR'), ('IE','EUR'), ('IL','ILS'), ('IM','GBP'), ('IN','INR'),
    ('IO','USD'), ('IQ','IQD'), ('IR','IRR'), ('IS','ISK'), ('IT','EUR'), ('JE','GBP'), ('JM','JMD'), ('JO','JOD'),
    ('JP','JPY'), ('KE','KES'), ('KG','KGS'), ('KH','KHR'), ('KI','AUD'), ('KM','KMF'), ('KN','XCD'), ('KP','KPW'),
    ('KR','KRW'), ('KW','KWD'), ('KY','KYD'), ('KZ','KZT'), ('LA','LAK'), ('LB','LBP'), ('LC','XCD'), ('LI','CHF'),
    ('LK','LKR'), ('LR','LRD'), ('LS','LSL'), ('LT','EUR'), ('LU','EUR'), ('LV','EUR'), ('LY','LYD'), ('MA','MAD'),
    ('MC','EUR'), ('MD','MDL'), ('ME','EUR'), ('MF','EUR'), ('MG','MGA'), ('MH','USD'), ('MK','MKD'), ('ML','XOF'),
    ('MM','MMK'), ('MN','MNT'), ('MO','MOP'), ('MP','USD'), ('MQ','EUR'), ('MR','MRU'), ('MS','XCD'), ('MT','EUR'),
    ('MU','MUR'), ('MV','MVR'), ('MW','MWK'), ('MX','MXN'), ('MY','MYR'), ('MZ','MZN'), ('NA','NAD'), ('NC','XPF'),
    ('NE','XOF'), ('NF','AUD'), ('NG','NGN'), ('NI','NIO'), ('NL','EUR'), ('NO','NOK'), ('NP','NPR'), ('NR','AUD'),
    ('NU','NZD'), ('NZ','NZD'), ('OM','OMR'), ('PA','USD'), ('PE','PEN'), ('PF','XPF'), ('PG','PGK'), ('PH','PHP'),
    ('PK','PKR'), ('PL','PLN'), ('PM','EUR'), ('PN','NZD'), ('PR','USD'), ('PS','ILS'), ('PT','EUR'), ('PW','USD'),
    ('PY','PYG'), ('QA','QAR'), ('RE','EUR'), ('RO','RON'), ('RS','RSD'), ('RU','RUB'), ('RW','RWF'), ('SA','SAR'),
    ('SB','SBD'), ('SC','SCR'), ('SD','SDG'), ('SE','SEK'), ('SG','SGD'), ('SH','SHP'), ('SI','EUR'), ('SJ','NOK'),
    ('SK','EUR'), ('SL','SLE'), ('SM','EUR'), ('SN','XOF'), ('SO','SOS'), ('SR','SRD'), ('SS','SSP'), ('ST','STN'),
    ('SV','USD'), ('SX','XCG'), ('SY','SYP'), ('SZ','SZL'), ('TC','USD'), ('TD','XAF'), ('TF','EUR'), ('TG','XOF'),
    ('TH','THB'), ('TJ','TJS'), ('TK','NZD'), ('TL','USD'), ('TM','TMT'), ('TN','TND'), ('TO','TOP'), ('TR','TRY'),
    ('TT','TTD'), ('TV','AUD'), ('TW','TWD'), ('TZ','TZS'), ('UA','UAH'), ('UG','UGX'), ('UM','USD'), ('US','USD'),
    ('UY','UYU'), ('UZ','UZS'), ('VA','EUR'), ('VC','XCD'), ('VE','VES'), ('VG','USD'), ('VI','USD'), ('VN','VND'),
    ('VU','VUV'), ('WF','XPF'), ('WS','WST'), ('XK','EUR'), ('YE','YER'), ('YT','EUR'), ('ZA','ZAR'), ('ZM','ZMW'),
    ('ZW','USD')
  ) as c(code, currency)
  where c.code = upper(btrim(coalesce(country, '')));
$$;
grant execute on function public.currency_for_country(text) to anon, authenticated, service_role;

/** The currency a business's offers use: its profile currency, or its country's, or USD. */
create or replace function public.business_currency(owner uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select upper(nullif(btrim(p.currency), '')) from public.profiles p where p.id = owner),
    (select public.currency_for_country(p.country_code) from public.profiles p where p.id = owner),
    'USD');
$$;
revoke all on function public.business_currency(uuid) from public, anon;
grant execute on function public.business_currency(uuid) to authenticated, service_role;

-- ------------------------------------------------------------------ new accounts
-- Runs after hydrate_signup_profile_location (triggers fire in name order), so the country is known.
create or replace function public.profile_country_currency() returns trigger
language plpgsql set search_path = public as $$
declare local_currency text := public.currency_for_country(new.country_code);
begin
  if local_currency is not null and (nullif(btrim(new.currency), '') is null
      or (upper(new.currency) = 'USD' and local_currency <> 'USD')) then
    new.currency := local_currency;
  end if;
  new.currency := upper(coalesce(nullif(btrim(new.currency), ''), 'USD'));
  return new;
end $$;
drop trigger if exists zz_profile_country_currency on public.profiles;
create trigger zz_profile_country_currency before insert on public.profiles
  for each row execute function public.profile_country_currency();
revoke all on function public.profile_country_currency() from public, anon, authenticated;

-- ------------------------------------------------------------------ offers without a currency
alter table public.products alter column currency drop default;
alter table public.events alter column currency drop default;
alter table public.venue_tables alter column currency drop default;
alter table public.vouchers alter column currency drop default;

create or replace function public.default_offer_currency() returns trigger
language plpgsql security definer set search_path = public as $$
declare owner uuid; from_event text;
begin
  if nullif(btrim(new.currency), '') is not null then
    new.currency := upper(btrim(new.currency));
    return new;
  end if;
  case tg_table_name
    when 'products' then
      if new.event_id is not null then
        select upper(nullif(btrim(currency), '')) into from_event from public.events where id = new.event_id;
      end if;
      owner := new.business_id;
    when 'events' then owner := coalesce(new.business_id, new.user_id);
    when 'venue_tables' then owner := new.venue_id;
    when 'vouchers' then owner := coalesce(new.business_id, new.creator_id);
  end case;
  new.currency := coalesce(from_event, public.business_currency(owner));
  return new;
end $$;
revoke all on function public.default_offer_currency() from public, anon, authenticated;
drop trigger if exists aa_default_offer_currency on public.products;
create trigger aa_default_offer_currency before insert or update of currency on public.products for each row execute function public.default_offer_currency();
drop trigger if exists aa_default_offer_currency on public.events;
create trigger aa_default_offer_currency before insert or update of currency on public.events for each row execute function public.default_offer_currency();
drop trigger if exists aa_default_offer_currency on public.venue_tables;
create trigger aa_default_offer_currency before insert or update of currency on public.venue_tables for each row execute function public.default_offer_currency();
drop trigger if exists aa_default_offer_currency on public.vouchers;
create trigger aa_default_offer_currency before insert or update of currency on public.vouchers for each row execute function public.default_offer_currency();

-- ------------------------------------------------------------------ existing accounts
create table if not exists public.currency_fix_report (
  profile_id uuid primary key references public.profiles(id) on delete cascade,
  business_name text,
  country_code text,
  from_currency text,
  to_currency text,
  outcome text not null,
  details text,
  checked_at timestamptz not null default now()
);
alter table public.currency_fix_report enable row level security;
comment on table public.currency_fix_report is
  'Accounts whose currency was still the USD default although their country uses another currency. '
  'outcome = moved: switched to the country currency. outcome = needs review: the wallet already holds '
  'USD money or history, so nothing was changed; decide with the business.';

do $$
declare p record; target text; w public.wallets; moved_events integer; kept_events integer;
begin
  for p in
    select pr.id, pr.business_name, pr.country_code, upper(pr.currency) as currency, public.currency_for_country(pr.country_code) as target
      from public.profiles pr
     where upper(coalesce(pr.currency, 'USD')) = 'USD'
       and public.currency_for_country(pr.country_code) is not null
       and public.currency_for_country(pr.country_code) <> 'USD'
  loop
    target := p.target;
    select * into w from public.wallets where user_id = p.id;
    if w.id is not null and upper(w.currency) <> target and (
         coalesce(w.balance, 0) <> 0
         or exists (select 1 from public.transactions t where t.wallet_id = w.id)
         or exists (select 1 from public.orders o where o.business_id = p.id and upper(o.currency) = upper(w.currency)
                     and (o.payment_status = 'paid' or (o.payment_status = 'pending' and o.created_at > now() - interval '2 days')))) then
      insert into public.currency_fix_report (profile_id, business_name, country_code, from_currency, to_currency, outcome, details)
      values (p.id, p.business_name, p.country_code, p.currency, target, 'needs review',
              'Wallet already has ' || upper(w.currency) || ' money, sales or a checkout in progress; offers left in ' || upper(w.currency) || ' so payouts keep working.')
      on conflict (profile_id) do update set outcome = excluded.outcome, details = excluded.details, checked_at = now();
      continue;
    end if;

    update public.profiles set currency = target where id = p.id;
    if w.id is not null then update public.wallets set currency = target, updated_at = now() where id = w.id; end if;
    -- Permanent menu and QR offers.
    update public.products set currency = target
     where business_id = p.id and event_id is null and upper(coalesce(currency, 'USD')) = 'USD';
    -- Events and their offers, unless something was already paid for in USD.
    with open_events as (
      select e.id from public.events e
       where (e.business_id = p.id or e.user_id = p.id) and upper(coalesce(e.currency, 'USD')) = 'USD'
         and not exists (select 1 from public.orders o where o.event_id = e.id and o.payment_status = 'paid')
    ), moved as (
      update public.events e set currency = target from open_events oe where e.id = oe.id returning e.id
    ), offers as (
      update public.products pr set currency = target from moved m
       where pr.event_id = m.id and upper(coalesce(pr.currency, 'USD')) = 'USD' returning pr.id
    ) select count(*) into moved_events from moved;
    select count(*) into kept_events from public.events e
     where (e.business_id = p.id or e.user_id = p.id) and upper(coalesce(e.currency, 'USD')) = 'USD';
    update public.venue_tables set currency = target
     where venue_id = p.id and upper(currency) = 'USD'
       and not exists (select 1 from public.table_reservations r where r.table_id = venue_tables.id and r.order_id is not null);
    update public.vouchers set currency = target
     where coalesce(business_id, creator_id) = p.id and upper(coalesce(currency, 'USD')) = 'USD' and coalesce(usage_count, 0) = 0;
    insert into public.currency_fix_report (profile_id, business_name, country_code, from_currency, to_currency, outcome, details)
    values (p.id, p.business_name, p.country_code, p.currency, target, 'moved',
            moved_events || ' event(s) moved' || case when kept_events > 0 then '; ' || kept_events || ' event(s) with paid USD orders kept in USD' else '' end)
    on conflict (profile_id) do update set outcome = excluded.outcome, details = excluded.details, checked_at = now();
  end loop;
end $$;
