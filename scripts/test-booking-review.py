"""Run against an already migrated, disposable LOCAL database only."""
import os
import subprocess
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urlparse

url = os.environ.get('TEST_DATABASE_URL', '')
if urlparse(url).hostname not in ('127.0.0.1', 'localhost'):
    raise SystemExit('TEST_DATABASE_URL must target a disposable local database')

def query(sql):
    return subprocess.run(['psql', url, '-X', '-At', '-v', 'ON_ERROR_STOP=1'], input=sql, text=True, capture_output=True)

result = subprocess.run(['psql', url, '-X', '-f', 'tests/document-review-booking.sql'], capture_output=True, text=True)
if result.returncode:
    raise SystemExit(result.stderr)
print('Missing end dates, durations, event timezone, legacy holds, invalid slots, expired capacity and RPC permissions passed')
setup = query("""
insert into auth.users(id,email) values('de710000-0000-0000-0000-000000000001','booking-race@example.test');
insert into profiles(id,email,user_type,country_code) values('de710000-0000-0000-0000-000000000001','booking-race@example.test','business','CH');
insert into events(id,user_id,business_id,event_name,start_date,end_date,currency,is_public,status,timezone)
values('de710000-0000-0000-0000-000000000002','de710000-0000-0000-0000-000000000001','de710000-0000-0000-0000-000000000001','Concurrent test',date_trunc('day',now())+interval '1 day',date_trunc('day',now())+interval '3 days','CHF',true,'published','UTC');
insert into event_tables(id,event_id,name,seats,seat_price,whole_table) values('de710000-0000-0000-0000-000000000003','de710000-0000-0000-0000-000000000002','Race table',4,10,true);
""")
if setup.returncode:
    raise SystemExit(setup.stderr)

def reserve(index):
    return query("select id from reserve_event_order('de710000-0000-0000-0000-000000000002','guest%d@example.test','[]',jsonb_build_array(jsonb_build_object('id','de710000-0000-0000-0000-000000000003','quantity',1,'startsAt',date_trunc('day',now())+interval '1 day 12 hours')));" % index)

with ThreadPoolExecutor(max_workers=8) as workers:
    results = list(workers.map(reserve, range(8)))
assert sum(result.returncode == 0 for result in results) == 1, [result.stderr for result in results]
assert all(result.returncode == 0 or 'This table must be booked as one whole table' in result.stderr for result in results)
count = query("select count(*) from event_table_bookings where table_id='de710000-0000-0000-0000-000000000003' and state='held';")
assert count.stdout.strip() == '1', count
print('Eight concurrent reservations produced exactly one hold; seven requests were rejected without overselling')
