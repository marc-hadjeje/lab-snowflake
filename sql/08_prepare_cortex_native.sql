-- ORGANIZER ONLY, BEFORE THE LAB, after 01 + 02.
-- Native CSV tables only: no dependency on 00, 03, 04 or 05.
-- This file creates semantic definitions, not an agent or any live source.
-- Adapt the namespace once for the group. Stop if a view already exists.
-- Definition checked against Snowflake CREATE SEMANTIC VIEW documentation;
-- compilation, tool execution and participant access must be tested in Snowflake.
USE DATABASE RETAIL_CROSS_LAB_KIT_V2;
USE SCHEMA KIT;

CREATE SEMANTIC VIEW RETAIL_TARGETS_NATIVE
  TABLES (
    t AS SALES_TARGET_RATE PRIMARY KEY (CAMPAIGN_ID, STORE_ID, SKU),
    s AS DIM_STORE PRIMARY KEY (STORE_ID),
    p AS DIM_PRODUCT PRIMARY KEY (SKU),
    c AS CAMPAIGN PRIMARY KEY (CAMPAIGN_ID)
  )
  RELATIONSHIPS (
    t_store AS t (STORE_ID) REFERENCES s (STORE_ID),
    t_product AS t (SKU) REFERENCES p (SKU),
    t_campaign AS t (CAMPAIGN_ID) REFERENCES c (CAMPAIGN_ID)
  )
  FACTS (
    t.units_per_minute AS t.TARGET_UNITS_PER_MINUTE,
    t.discount_bps AS t.PLANNED_DISCOUNT_BPS,
    t.list_gross_cents AS t.UNIT_LIST_GROSS_CENTS
  )
  DIMENSIONS (
    t.campaign_id AS t.CAMPAIGN_ID,
    t.store_id AS t.STORE_ID,
    t.sku AS t.SKU,
    t.currency AS t.CURRENCY,
    s.store_name AS s.STORE_NAME,
    p.product_name AS p.PRODUCT_NAME,
    c.campaign_name AS c.CAMPAIGN_NAME
  )
  METRICS (
    t.target_count AS COUNT(t.SKU),
    -- Do not shadow physical column names with aggregate metric names.
    t.units_per_minute_total AS SUM(t.units_per_minute),
    t.discount_bps_max AS MAX(t.discount_bps),
    t.target_gross_cents_per_minute AS
      SUM(t.units_per_minute * t.list_gross_cents *
        (1 - t.discount_bps / 10000.0))
  )
  COMMENT = 'Native synthetic targets only. LIL=Lille. Rates per minute, EUR cents TTC after planned discount. Not actual live sales.';

CREATE SEMANTIC VIEW RETAIL_HISTORY_NATIVE
  TABLES (
    h AS SALES_HISTORY_HOURLY,
    s AS DIM_STORE PRIMARY KEY (STORE_ID),
    p AS DIM_PRODUCT PRIMARY KEY (SKU)
  )
  RELATIONSHIPS (
    h_store AS h (STORE_ID) REFERENCES s (STORE_ID),
    h_product AS h (SKU) REFERENCES p (SKU)
  )
  DIMENSIONS (
    h.hour_start_utc AS h.HOUR_START_UTC,
    h.store_id AS h.STORE_ID,
    h.sku AS h.SKU,
    h.currency AS h.CURRENCY,
    s.store_name AS s.STORE_NAME,
    p.product_name AS p.PRODUCT_NAME
  )
  METRICS (
    h.history_rows AS COUNT(h.SKU),
    h.historical_quantity AS SUM(h.QUANTITY),
    h.historical_gross_cents AS SUM(h.GROSS_CENTS)
  )
  COMMENT = 'Synthetic hourly history. Grain hour UTC/store/SKU. Not live Fabric sales. Compare equal durations; no causal claim.';

-- Compile/query the semantic view, not only the underlying native table.
-- Expected: LIL, 6.
SELECT * FROM SEMANTIC_VIEW(
  RETAIL_TARGETS_NATIVE
  DIMENSIONS t.store_id
  METRICS t.target_count
) WHERE store_id = 'LIL';

-- Expected: the same six rates and discounts as the native data oracle below.
SELECT * FROM SEMANTIC_VIEW(
  RETAIL_TARGETS_NATIVE
  DIMENSIONS t.campaign_id, t.store_id, t.sku
  METRICS t.units_per_minute_total, t.discount_bps_max
) WHERE store_id = 'LIL' AND campaign_id = 'CAMP_LILLE_20261215'
ORDER BY sku;

-- Expected: 210240; this tests the history semantic view, not only its source.
SELECT * FROM SEMANTIC_VIEW(
  RETAIL_HISTORY_NATIVE
  METRICS h.history_rows
);

-- Native data oracle for the organizer's Cortex questions.
-- Expected: 6 rows, all PLANNED_DISCOUNT_BPS=1000 (10%).
SELECT SKU, TARGET_UNITS_PER_MINUTE, PLANNED_DISCOUNT_BPS
FROM SALES_TARGET_RATE
WHERE STORE_ID = 'LIL' AND CAMPAIGN_ID = 'CAMP_LILLE_20261215'
ORDER BY SKU;

-- Expected: 210240 rows; 2025-12-15 00:00 UTC -> 2026-12-14 23:00 UTC.
SELECT COUNT(*) AS HISTORY_ROWS,
  MIN(HOUR_START_UTC) AS FIRST_HOUR, MAX(HOUR_START_UTC) AS LAST_HOUR
FROM SALES_HISTORY_HOURLY;
