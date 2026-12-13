-- Country and city chosen at sign-up always reach public.profiles.
--
-- The sign-up form stores the country and city in the account's sign-up data (auth metadata), and
-- hydrate_signup_profile_location copies them when the profile row is created. Profiles created
-- another way, before that trigger existed, or before the data was there, kept empty fields.
-- This fills empty profile fields from the sign-up data now, and whenever that data changes.
-- It never overwrites a city or country the user has set or edited.
-- (Runs before 20261215110000_country_currency.sql, so countries found here also get their currency.)

create or replace function public.fill_profile_location(profile_key uuid default null) returns integer
language plpgsql security definer set search_path = pg_catalog, public, auth as $$
declare changed integer;
begin
  update public.profiles p
     set country = coalesce(nullif(btrim(p.country), ''), nullif(btrim(u.raw_user_meta_data->>'country'), '')),
         country_code = upper(coalesce(nullif(btrim(p.country_code), ''), nullif(btrim(u.raw_user_meta_data->>'country_code'), ''))),
         location_city = coalesce(nullif(btrim(p.location_city), ''), nullif(left(btrim(u.raw_user_meta_data->>'location_city'), 120), ''))
    from auth.users u
   where u.id = p.id
     and (profile_key is null or p.id = profile_key)
     and ((nullif(btrim(p.country), '') is null and nullif(btrim(u.raw_user_meta_data->>'country'), '') is not null)
       or (nullif(btrim(p.country_code), '') is null and nullif(btrim(u.raw_user_meta_data->>'country_code'), '') is not null)
       or (nullif(btrim(p.location_city), '') is null and nullif(btrim(u.raw_user_meta_data->>'location_city'), '') is not null));
  get diagnostics changed = row_count;
  return changed;
end $$;
revoke all on function public.fill_profile_location(uuid) from public, anon, authenticated;

create or replace function public.sync_profile_location_from_auth() returns trigger
language plpgsql security definer set search_path = pg_catalog, public, auth as $$
begin
  perform public.fill_profile_location(new.id);
  return null;
end $$;
revoke all on function public.sync_profile_location_from_auth() from public, anon, authenticated;
drop trigger if exists sync_profile_location_from_auth on auth.users;
create trigger sync_profile_location_from_auth after insert or update of raw_user_meta_data on auth.users
  for each row execute function public.sync_profile_location_from_auth();

-- Existing accounts.
do $$
declare n integer := public.fill_profile_location(null);
begin
  raise notice 'Profiles given their sign-up country or city: %', n;
end $$;
