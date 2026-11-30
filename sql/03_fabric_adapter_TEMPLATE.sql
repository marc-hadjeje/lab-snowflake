-- REQUIRED ADAPTER: select the real Snowflake Iceberg table reading Fabric/OneLake.
-- Replace YOUR_DATABASE.YOUR_SCHEMA.YOUR_ICEBERG_TABLE and verify column names.
-- This file deliberately fails until the real data source exists.
-- No bundled replay or empty fallback is used.
USE DATABASE RETAIL_CROSS_LAB_KIT_V2;
USE SCHEMA KIT;
ALTER SESSION SET TIMEZONE = 'UTC';

-- Example for Eventhouse PascalCase columns. Adapt to DESCRIBE TABLE output.
-- Preserve the raw payload, including RunId, ScenarioVersion and reason.
-- Timestamp is Fabric's calibrated clock; SourceTimestamp is NOT the analysis clock.
CREATE VIEW V_FABRIC_EVENTS AS
SELECT OBJECT_CONSTRUCT_KEEP_NULL(
  'eventId', "EventId", 'timestamp', "Timestamp", 'eventType', "EventType",
  'storeId', "StoreId", 'channel', "Channel", 'currency', "Currency",
  'receiptId', "ReceiptId", 'runId', "RunId", 'scenario', "Scenario",
  'scenarioVersion', "ScenarioVersion", 'reason', "Reason",
  'grossCents', "GrossCents", 'discountCents', "DiscountCents",
  'lineItems', PARSE_JSON(TO_VARCHAR("LineItems"))
) AS RAW
FROM YOUR_DATABASE.YOUR_SCHEMA.YOUR_ICEBERG_TABLE;

-- If your table already has a lowercase raw JSON/VARIANT payload, replace the
-- above SELECT with SELECT <actual_payload_column> AS RAW FROM <actual_table>.
-- Required fields match simulation.ts; fail on bad JSON instead of discarding it.
-- First build the bridge with 00_connect_rti_onelake_TEMPLATE.sql and the guide.
-- Organizers prepare Fabric/Entra authorization before the participant exercise.
-- This adapter does not configure the connection or validate another team's access.
--
-- Discover the current scenario in the actual remote data; do not invent a RunId:
SELECT RAW:runId::VARCHAR AS RUN_ID, RAW:scenarioVersion::NUMBER AS SCENARIO_VERSION,
  MIN(RAW:timestamp::TIMESTAMP_TZ) AS FIRST_EVENT_UTC,
  MAX(RAW:timestamp::TIMESTAMP_TZ) AS LAST_EVENT_UTC,
  COUNT(*) AS ROWS_READ
FROM V_FABRIC_EVENTS
WHERE RAW:scenario::VARCHAR = 'lille_campaign'
GROUP BY RUN_ID, SCENARIO_VERSION ORDER BY LAST_EVENT_UTC DESC;
