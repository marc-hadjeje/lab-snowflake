-- PARTICIPANTS: build RTI -> OneLake -> Snowflake DURING the lab.
-- Run one numbered step at a time, never Run All.
-- Organizers prepare the source, shortcuts, application permissions,
-- warehouse and lab configuration role, NOT this catalog/volume/tables.
-- Replace G01, the namespace/warehouse and the three GUID placeholders
-- with the team's access sheet. LAKEHOUSE_ID is NOT the KQL database ID.
-- No OR REPLACE: stop if an object exists; never alter another team's objects.

-- STEP 1: activate the supplied configuration role in Snowsight.
USE WAREHOUSE COMPUTE_WH;
USE DATABASE RETAIL_CROSS_LAB_KIT_V2;
USE SCHEMA KIT;
ALTER SESSION SET TIMEZONE = 'UTC';
SELECT CURRENT_ACCOUNT(), CURRENT_ROLE(), CURRENT_WAREHOUSE();

-- STEP 2: create the group's Delta catalog and READ-ONLY OneLake volume.
CREATE CATALOG INTEGRATION RETAIL_G01_DELTA_CATALOG
  CATALOG_SOURCE = OBJECT_STORE
  TABLE_FORMAT = DELTA
  ENABLED = TRUE;

CREATE EXTERNAL VOLUME RETAIL_G01_ONELAKE_VOLUME
  STORAGE_LOCATIONS = ((
    NAME = 'retail-g01-onelake'
    STORAGE_PROVIDER = 'AZURE'
    STORAGE_BASE_URL = 'azure://onelake.dfs.fabric.microsoft.com/<WORKSPACE_ID>/<LAKEHOUSE_ID>/Tables/'
    AZURE_TENANT_ID = '<TENANT_ID>'
  ))
  ALLOW_WRITES = FALSE;

-- STEP 3: STOP and check the Snowflake application with the Microsoft SE.
DESC EXTERNAL VOLUME RETAIL_G01_ONELAKE_VOLUME;
-- AZURE_MULTI_TENANT_APP_NAME must match the application's prepared identity.
-- It needs Viewer + scoped Lakehouse read + source KQL database ReadAll.
-- If consent/access is missing, ask the organizer. Do not consent as an agent,
-- elevate it to Contributor, or publish AZURE_CONSENT_URL / credentials.

-- STEP 4: register the three OneLake Delta tables as Snowflake Iceberg tables.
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

-- STEP 5: prove real reads, then compare the same EventId/amounts in Fabric.
SELECT COUNT(*) FROM RETAIL_EVENTS_ONELAKE;
SELECT COUNT(*) FROM RETAIL_CATALOG_ONELAKE;
SELECT COUNT(*) FROM RETAIL_STOCK_ONELAKE;
DESCRIBE TABLE RETAIL_EVENTS_ONELAKE;
SELECT * FROM RETAIL_EVENTS_ONELAKE LIMIT 10;

-- If a table already exists, inspect its bindings with the organizer.
-- Never replace another team's objects. For a correctly bound existing table:
-- ALTER ICEBERG TABLE RETAIL_EVENTS_ONELAKE REFRESH;
-- ORGANIZER / ADVANCED (not a required participant step):
-- map the observed column names in 03, select the real run in 04,
-- then execute 05 -> 07 -> 06 and give the team the shared period/status.
-- Keep freshness/window checks unchanged (120s maximum lag, 300s minimum window).
