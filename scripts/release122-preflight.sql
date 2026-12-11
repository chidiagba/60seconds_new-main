-- Read-only release checks. Never print voucher codes or personal data.
BEGIN READ ONLY;
SELECT count(*) AS duplicate_voucher_code_groups FROM (
 SELECT lower(trim(code)) FROM public.vouchers
 WHERE nullif(trim(code),'') IS NOT NULL GROUP BY lower(trim(code)) HAVING count(*) > 1
) duplicates;
SELECT t.tgname AS trigger_name, c.relname AS table_name, p.proname AS function_name
FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_proc p ON p.oid=t.tgfoid
WHERE NOT t.tgisinternal AND c.relnamespace='public'::regnamespace
AND (p.proname ILIKE '%push%' OR t.tgname ILIKE '%push%') ORDER BY c.relname,t.tgname;
-- Migration history is checked separately with `supabase migration list`.
ROLLBACK;
