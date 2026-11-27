USE DATABASE RETAIL_CROSS_LAB_KIT_V2;
USE SCHEMA KIT;
ALTER SESSION SET TIMEZONE = 'UTC';
-- In the simulator select "Campagne Lille", then start/continue generation.
-- Wait until ScenarioChanged and sales are actually visible through OneLake.
-- This inserts ONLY when no run is configured. A restart/new scenario requires
-- a deliberate UPDATE of the single config row using freshly observed IDs.
INSERT INTO LAB_RUN
  (CONFIG_ID, CAMPAIGN_ID, RUN_ID, SCENARIO_VERSION, START_UTC,
   MAX_LAG_SECONDS, MIN_WINDOW_SECONDS, ALLOW_PREWORK_TEST)
SELECT 1, 'CAMP_LILLE_20261215', RAW:runId::VARCHAR,
  RAW:scenarioVersion::NUMBER, DATEADD(SECOND, 60, RAW:timestamp::TIMESTAMP_TZ),
  120, 300, FALSE
FROM V_FABRIC_EVENTS
WHERE RAW:eventType::VARCHAR = 'ScenarioChanged'
  AND RAW:scenario::VARCHAR = 'lille_campaign'
  AND NOT EXISTS (SELECT 1 FROM LAB_RUN)
QUALIFY ROW_NUMBER() OVER (ORDER BY RAW:timestamp::TIMESTAMP_TZ DESC) = 1;
SELECT * FROM LAB_RUN;
-- Before 15 December, explicitly enable PREWORK TEST mode:
-- UPDATE LAB_RUN SET ALLOW_PREWORK_TEST = TRUE WHERE CONFIG_ID = 1;
-- For the workshop set it back to FALSE and select the new observed run/version.
-- START_UTC is observed ScenarioChanged + 60 seconds to let old carts settle.
-- Wait for that real time; never force event timestamps to the workshop date.
