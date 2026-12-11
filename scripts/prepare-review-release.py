"""Generate the reviewed release transaction; never connect or deploy by itself."""
import re,sys
from pathlib import Path
files=[Path('supabase/migrations/20261205090000_video_content_moderation.sql')]+sorted(Path('supabase/migrations').glob('20261208*.sql'))
old=['20260908120000','20261004110000','20261004120000','20261004135000','20261004140000']
output=Path(sys.argv[1] if len(sys.argv)>1 else '/tmp/60s-reviewed-release.sql')
sql="""-- Reviewed reconciliation + moderation + booking/performance release.
-- Rehearse against a staging schema before applying. No legacy wallet backfill.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='120s';
DO $gate$ BEGIN
 IF (SELECT count(*) FROM supabase_migrations.schema_migrations WHERE version IN ('20261111080000','20261111090000','20261111100000','20261121100000'))<>4 THEN RAISE EXCEPTION 'Unexpected production baseline'; END IF;
 IF EXISTS(SELECT 1 FROM public.guest_checkouts WHERE provider='stripe' AND state IN ('paid','reserved')) THEN RAISE EXCEPTION 'Audit legacy Stripe guest destinations before applying'; END IF;
 IF EXISTS(SELECT 1 FROM public.orders o WHERE status='open' AND EXISTS(SELECT 1 FROM public.ticket_receipts r WHERE r.order_id=o.id AND r.redeemed_at IS NOT NULL) AND EXISTS(SELECT 1 FROM public.ticket_receipts r WHERE r.order_id=o.id AND r.is_active)) THEN RAISE EXCEPTION 'Legacy fulfillment backfill requires review'; END IF;
 IF EXISTS(SELECT 1 FROM public.vouchers WHERE name IS NULL OR title IS NULL OR discount_value IS NULL OR discount_type NOT IN ('percentage','fixed')) THEN RAISE EXCEPTION 'Voucher normalization baseline incomplete'; END IF;
END $gate$;
"""
for p in files:
 version,name=p.stem.split('_',1)
 sql+=f"\nDO $gate$ BEGIN IF EXISTS(SELECT 1 FROM supabase_migrations.schema_migrations WHERE version='{version}') THEN RAISE EXCEPTION 'Release migration already applied: {version}'; END IF; END $gate$;\n"
 body=re.sub(r'(?im)^\s*(begin|commit);[ \t]*$','',p.read_text())
 sql+='\n-- SOURCE '+p.name+'\n'+body+'\n'
 sql+=f"INSERT INTO supabase_migrations.schema_migrations(version,name) VALUES('{version}','{name}');\n"
sql+='''
-- Four old definitions are superseded by the verified November baseline.
-- Missing push enqueuers/normalized index are restored by the new reconciliation.
DO $gate$ BEGIN
 IF to_regclass('public.vouchers_code_normalized_unique') IS NULL OR to_regclass('public.voucher_redemptions') IS NULL OR to_regclass('public.push_outbox') IS NULL THEN RAISE EXCEPTION 'Reconciliation objects incomplete'; END IF;
 IF (SELECT count(*) FROM pg_trigger WHERE tgname IN ('enqueue_message_push','enqueue_follower_push','enqueue_group_message_push') AND NOT tgisinternal)<>3 THEN RAISE EXCEPTION 'Push trigger reconciliation incomplete'; END IF;
 IF pg_get_functiondef('public.redeem_paid_voucher(uuid)'::regprocedure) NOT LIKE '%Voucher usage is finalized with the order%' THEN RAISE EXCEPTION 'Modern voucher guard missing'; END IF;
END $gate$;
'''
for version in old:
 p=next(Path('supabase/migrations').glob(version+'_*'))
 name=p.stem.split('_',1)[1]
 sql+=f"INSERT INTO supabase_migrations.schema_migrations(version,name) VALUES('{version}','{name}') ON CONFLICT(version) DO NOTHING;\n"
sql+="NOTIFY pgrst, 'reload schema';\nCOMMIT;\n"
output.write_text(sql);print(str(output))
