"""Rebuild a dedicated EMPTY test database, then run auth/RLS/settlement assertions."""
import os, subprocess
from pathlib import Path
url = os.environ.get('TEST_DATABASE_URL')
if not url:
    raise SystemExit('Set TEST_DATABASE_URL to a dedicated empty PostgreSQL database')
def execute(sql):
    result = subprocess.run(['psql', url, '-v', 'ON_ERROR_STOP=1', '-At'], input=sql, text=True, capture_output=True)
    if result.returncode:
        raise SystemExit(result.stderr)
    return result.stdout
count = execute("SELECT count(*) FROM information_schema.tables WHERE table_schema='public';").strip()
if count != '0':
    raise SystemExit('Refusing to run: test database must be empty')
bootstrap = Path('tests/review-bootstrap.sql').read_text()
# Supabase roles may already be present in a local installation.
bootstrap = bootstrap.replace('CREATE ROLE anon;', "DO $$ BEGIN CREATE ROLE anon; EXCEPTION WHEN duplicate_object THEN NULL; END $$;")
bootstrap = bootstrap.replace('CREATE ROLE authenticated;', "DO $$ BEGIN CREATE ROLE authenticated; EXCEPTION WHEN duplicate_object THEN NULL; END $$;")
bootstrap = bootstrap.replace('CREATE ROLE service_role BYPASSRLS;', "DO $$ BEGIN CREATE ROLE service_role BYPASSRLS; EXCEPTION WHEN duplicate_object THEN NULL; END $$;")
execute(bootstrap)
for migration in sorted(Path('supabase/migrations').glob('*.sql')):
    execute(migration.read_text())
print('All ordered migrations rebuilt successfully')
execute(Path('tests/review-security.sql').read_text())
print('OTP, ownership and atomic payment settlement assertions passed')

# Concurrent duplicate deliveries and different references share the same wallet.
from concurrent.futures import ThreadPoolExecutor
execute("INSERT INTO auth.users(id,email) VALUES('00000000-0000-0000-0000-000000000003','concurrency@example.test'); INSERT INTO public.profiles(id,email,country_code) VALUES('00000000-0000-0000-0000-000000000003','concurrency@example.test','NG');")
def fund(index):
    reference = 'parallel-' + str(index % 8)
    execute("SELECT public.finalize_paystack_wallet_funding('00000000-0000-0000-0000-000000000003','" + reference + "','" + reference + "',1,'NGN');")
with ThreadPoolExecutor(max_workers=8) as workers:
    list(workers.map(fund, range(32)))
assert execute("SELECT balance FROM wallets WHERE user_id='00000000-0000-0000-0000-000000000003';").strip() == '8.00'
assert execute("SELECT count(*) FROM transactions WHERE metadata->>'payment_reference' LIKE 'parallel-%';").strip() == '8'
print('32 concurrent funding deliveries produced exactly 8 credits')

execute(Path('tests/withdrawal-security.sql').read_text())
print('Withdrawal holds, bank write denial and reversal assertions passed')

execute(Path('tests/review-service-guards.sql').read_text())
print('Email lookup, rate limits and delivery claim assertions passed')

execute(Path('tests/signup-location.sql').read_text())
print('Signup location persistence assertions passed')
execute(Path('tests/guest-ticket-tracking.sql').read_text())
print('Guest tracking defaults and privacy assertions passed')

execute(Path('tests/video-moderation.sql').read_text())
print('Video moderation visibility, queue and admin assertions passed')

execute(Path('tests/business-storefront.sql').read_text())
execute(Path('tests/menu-photo-import.sql').read_text())
execute(Path('tests/video-moderation-dashboard.sql').read_text())
print('Dashboard review: watch link, approve, reject and file clean-up assertions passed')
execute(Path('tests/notifications.sql').read_text())
print('Notifications: social, messages, sales, reservations, event updates, preferences and delivery assertions passed')
execute(Path('tests/floor-plans.sql').read_text())
print('Floor plans: floors, buildings, colours, shapes and availability block assertions passed')
execute(Path('tests/seating-maps.sql').read_text())
print('Seating maps: shared plans, section prices, chosen seats through checkout and seats on tickets assertions passed')
execute(Path('tests/video-moderation-pause.sql').read_text())
print('Video moderation pause assertions passed')
execute(Path('tests/country-currency.sql').read_text())
print('Country currency defaults assertions passed')
execute(Path('tests/country-currency-upgrade.sql').read_text().replace('\\ir ../supabase/migrations/20261215105000_profile_location_sync.sql', Path('supabase/migrations/20261215105000_profile_location_sync.sql').read_text()).replace('\\ir ../supabase/migrations/20261215110000_country_currency.sql', Path('supabase/migrations/20261215110000_country_currency.sql').read_text()))
print('Existing country currency repair and funded-wallet preservation assertions passed')
execute(Path('tests/profile-location-sync.sql').read_text())
print('Profile country and city sync assertions passed')
execute(Path('tests/dine-in.sql').read_text())
print('Dine-in tabs: table QR, staff acceptance, rounds, kitchen screen, bill with tip assertions passed')
execute(Path('tests/business-analytics.sql').read_text().replace('\\set ON_ERROR_STOP on\n', ''))
print('Business analytics figures, privacy, view tracking and export assertions passed')
