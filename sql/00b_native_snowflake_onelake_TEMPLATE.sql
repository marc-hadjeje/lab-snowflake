-- OPTIONAL BONUS, outside the 90-minute main lab:
-- Snowflake -> OneLake, using the prepared NATIVE integration.
-- Main lab: mirror only native KIT.SALES_TARGET_RATE + KIT.DIM_PRODUCT
-- into Fabric, then add that mirrored database to the existing Data Agent.
-- Do not mirror the Iceberg RTI tables imported from OneLake.
-- Organizers provide the existing native Snowflake database, Fabric item,
-- writable OneLake volume, metadata connection, warehouse and writer role.
-- Replace G01 and the warehouse with your team's supplied names.
-- Do not create a database/volume/connection or grant roles during the lab.
USE WAREHOUSE COMPUTE_WH;
USE DATABASE RETAIL_G01_ONELAKE_NATIVE;
USE SCHEMA PUBLIC;
SELECT CURRENT_ACCOUNT(), CURRENT_ROLE(), CURRENT_WAREHOUSE();

CREATE ICEBERG TABLE RETAIL_PROBE (
  ID INT, LABEL STRING, AMOUNT_CENTS NUMBER(18, 0)
)
CATALOG = 'SNOWFLAKE';

INSERT INTO RETAIL_PROBE VALUES
  (1, 'probe-1', 5990), (2, 'probe-2', 3490), (3, 'probe-3', 1990);
SELECT * FROM RETAIL_PROBE ORDER BY ID;

-- STOP: in Fabric open the prepared Snowflake database item's SQL analytics
-- endpoint and run: SELECT * FROM [PUBLIC].[RETAIL_PROBE] ORDER BY ID;
-- Compare all three rows, not just their count.

UPDATE RETAIL_PROBE SET AMOUNT_CENTS = 5290 WHERE ID = 1;
INSERT INTO RETAIL_PROBE VALUES (4, 'probe-4', 2490);
SELECT * FROM RETAIL_PROBE ORDER BY ID;
-- Read the Fabric endpoint again. Expected final rows:
-- 1/probe-1/5290, 2/probe-2/3490, 3/probe-3/1990, 4/probe-4/2490.
-- Allow snapshot propagation. This synthetic probe is not RTI sales data.
-- If RETAIL_PROBE exists, inspect with the organizer; never drop/replace it.
