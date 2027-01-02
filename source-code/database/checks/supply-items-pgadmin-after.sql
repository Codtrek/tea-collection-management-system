-- #192 PR 1, migration SupplyItems1798730154117: run AFTER it, in pgAdmin's Query Tool.
-- Read-only: one SELECT, counts and md5 fingerprints only (no names, no prices).
-- Rows 1-17 must equal the same rows of supply-items-pgadmin-before.sql (nothing else changed).
-- "supply_items: rows" = before's "item names: distinct per factory"; "supply_items: per
-- factory" = before's "item names: per factory"; "supply_items: md5 of the sorted list" =
-- before's "item names: md5 of the sorted list"; "supply_items: Beneficiary" = before's
-- "item names: beneficiary". The rows marked "must be 0" must be 0.
WITH names AS (
  SELECT factory_id, item FROM fertilizer_batches
  UNION ALL SELECT factory_id, item FROM fertilizer_item_prices
  UNION ALL SELECT factory_id, item FROM fertilizer_requests
)
SELECT check_name, value FROM (
  SELECT   1 AS n, 'factories' AS check_name, (SELECT count(*) FROM factories)::text AS value
UNION ALL
  SELECT   2 AS n, 'fertilizer_batches: rows' AS check_name, (SELECT count(*) FROM fertilizer_batches)::text AS value
UNION ALL
  SELECT   3 AS n, 'fertilizer_batches: md5 of every row' AS check_name, (SELECT md5(coalesce(string_agg(t::text, '|' ORDER BY t.id), '')) FROM fertilizer_batches t)::text AS value
UNION ALL
  SELECT   4 AS n, 'fertilizer_item_prices: rows' AS check_name, (SELECT count(*) FROM fertilizer_item_prices)::text AS value
UNION ALL
  SELECT   5 AS n, 'fertilizer_item_prices: md5 of every row (prices included)' AS check_name, (SELECT md5(coalesce(string_agg(t::text, '|' ORDER BY t.id), '')) FROM fertilizer_item_prices t)::text AS value
UNION ALL
  SELECT   6 AS n, 'fertilizer_requests: rows' AS check_name, (SELECT count(*) FROM fertilizer_requests)::text AS value
UNION ALL
  SELECT   7 AS n, 'fertilizer_requests: md5 of every row (rates and amounts included)' AS check_name, (SELECT md5(coalesce(string_agg(t::text, '|' ORDER BY t.id), '')) FROM fertilizer_requests t)::text AS value
UNION ALL
  SELECT   8 AS n, 'fertilizer_allocations: rows' AS check_name, (SELECT count(*) FROM fertilizer_allocations)::text AS value
UNION ALL
  SELECT   9 AS n, 'fertilizer_allocations: md5 of every row' AS check_name, (SELECT md5(coalesce(string_agg(t::text, '|' ORDER BY t.id), '')) FROM fertilizer_allocations t)::text AS value
UNION ALL
  SELECT  10 AS n, 'stock_movements: rows' AS check_name, (SELECT count(*) FROM stock_movements)::text AS value
UNION ALL
  SELECT  11 AS n, 'stock_movements: md5 of every row' AS check_name, (SELECT md5(coalesce(string_agg(t::text, '|' ORDER BY t.id), '')) FROM stock_movements t)::text AS value
UNION ALL
  SELECT  12 AS n, 'fertilizer_charges: rows' AS check_name, (SELECT count(*) FROM fertilizer_charges)::text AS value
UNION ALL
  SELECT  13 AS n, 'fertilizer_charges: md5 of every row (amounts included)' AS check_name, (SELECT md5(coalesce(string_agg(t::text, '|' ORDER BY t.id), '')) FROM fertilizer_charges t)::text AS value
UNION ALL
  SELECT  14 AS n, 'item names: distinct per factory (= supply_items rows after)' AS check_name, (SELECT count(*) FROM (SELECT DISTINCT factory_id, lower(btrim(item)) FROM names) d)::text AS value
UNION ALL
  SELECT  15 AS n, 'item names: per factory, factory id:count' AS check_name, (SELECT coalesce(string_agg(factory_id::text || ':' || n::text, ', ' ORDER BY factory_id), '') FROM (SELECT factory_id, count(DISTINCT lower(btrim(item))) AS n FROM names GROUP BY factory_id) p)::text AS value
UNION ALL
  SELECT  16 AS n, 'item names: md5 of the sorted list (= the supply_items list md5 after)' AS check_name, (SELECT md5(coalesce(string_agg(factory_id::text || '/' || k, '|' ORDER BY factory_id, k), '')) FROM (SELECT DISTINCT factory_id, lower(btrim(item)) AS k FROM names) d)::text AS value
UNION ALL
  SELECT  17 AS n, 'item names: beneficiary (= Beneficiary items after)' AS check_name, (SELECT count(*) FROM (SELECT DISTINCT factory_id, lower(btrim(item)) FROM fertilizer_batches WHERE category = 'Beneficiary') d)::text AS value
UNION ALL
  SELECT  18 AS n, 'supply_items: rows' AS check_name, (SELECT count(*) FROM supply_items)::text AS value
UNION ALL
  SELECT  19 AS n, 'supply_items: per factory, factory id:count' AS check_name, (SELECT coalesce(string_agg(factory_id::text || ':' || n::text, ', ' ORDER BY factory_id), '') FROM (SELECT factory_id, count(*) AS n FROM supply_items GROUP BY factory_id) p)::text AS value
UNION ALL
  SELECT  20 AS n, 'supply_items: md5 of the sorted list' AS check_name, (SELECT md5(coalesce(string_agg(factory_id::text || '/' || lower(btrim(name)), '|' ORDER BY factory_id, lower(btrim(name))), '')) FROM supply_items)::text AS value
UNION ALL
  SELECT  21 AS n, 'supply_items: Fertilizer' AS check_name, (SELECT count(*) FROM supply_items WHERE kind = 'Fertilizer')::text AS value
UNION ALL
  SELECT  22 AS n, 'supply_items: Beneficiary' AS check_name, (SELECT count(*) FROM supply_items WHERE kind = 'Beneficiary')::text AS value
UNION ALL
  SELECT  23 AS n, 'supply_items: Beneficiary with category Rice / Other' AS check_name, (SELECT count(*) FILTER (WHERE category = 'Rice')::text || ' / ' || count(*) FILTER (WHERE category = 'Other')::text FROM supply_items WHERE kind = 'Beneficiary')::text AS value
UNION ALL
  SELECT  24 AS n, 'supply_items: not added by the migration (must be 0 right after it)' AS check_name, (SELECT count(*) FROM supply_items WHERE created_by <> 'migration')::text AS value
UNION ALL
  SELECT  25 AS n, 'supply_items: inactive (must be 0)' AS check_name, (SELECT count(*) FROM supply_items WHERE NOT active)::text AS value
UNION ALL
  SELECT  26 AS n, 'names without an item (must be 0)' AS check_name, (SELECT count(*) FROM (SELECT DISTINCT factory_id, item FROM names) u WHERE NOT EXISTS (SELECT 1 FROM supply_items s WHERE s.factory_id = u.factory_id AND s.name = u.item))::text AS value
) c ORDER BY n;
