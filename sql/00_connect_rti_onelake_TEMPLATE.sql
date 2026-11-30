-- PARTICIPANTS: RTI -> OneLake -> Snowflake, using prepared connections.
-- Organizers have already configured consent, shortcuts, source ReadAll,
-- a read-only external volume, Delta catalog, warehouse and participant role.
-- Replace G01 and the database/schema/warehouse with your team's supplied names.
-- Do not create integrations, grant roles, upload CSVs or run 01/02 during the lab.
USE WAREHOUSE COMPUTE_WH;
USE DATABASE RETAIL_CROSS_LAB_KIT_V2;
USE SCHEMA KIT;
ALTER SESSION SET TIMEZONE = 'UTC';
SELECT CURRENT_ACCOUNT(), CURRENT_ROLE(), CURRENT_WAREHOUSE();

CREATE ICEBERG TABLE RETAIL_EVENTS_ONELAKE
  EXTERNAL_VOLUME = 'RETAIL_G01_ONELAKE_VOLUME'
  CATALOG = 'RETAIL_G01_DELTA_CATALOG'
  BASE_LOCATION = 'snowflake_live/RetailEvents/'
  AUTO_REFRESH = TRUE;

CREATE ICEBERG TABLE RETAIL_CATALOG_ONELAKE
  EXTERNAL_VOLUME = 'RETAIL_G01_ONELAKE_VOLUME'
  CATALOG = 'RETAIL_G01_DELTA_CATALOG'
  BASE_LOCATION = 'snowflake_live/RetailCatalog/'
  AUTO_REFRESH = TRUE;

CREATE ICEBERG TABLE RETAIL_STOCK_ONELAKE
  EXTERNAL_VOLUME = 'RETAIL_G01_ONELAKE_VOLUME'
  CATALOG = 'RETAIL_G01_DELTA_CATALOG'
  BASE_LOCATION = 'snowflake_live/RetailStock/'
  AUTO_REFRESH = TRUE;

SELECT COUNT(*) FROM RETAIL_EVENTS_ONELAKE;
SELECT COUNT(*) FROM RETAIL_CATALOG_ONELAKE;
SELECT COUNT(*) FROM RETAIL_STOCK_ONELAKE;
DESCRIBE TABLE RETAIL_EVENTS_ONELAKE;

-- If a table already exists, inspect its bindings with the organizer.
-- Never replace another team's objects. For a correctly bound existing table:
-- ALTER ICEBERG TABLE RETAIL_EVENTS_ONELAKE REFRESH;
-- Next: map the observed column names in 03, select the real run in 04,
-- then execute 05 -> 07 -> 06. Keep freshness/window checks unchanged.
