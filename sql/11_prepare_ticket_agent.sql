-- SE SNOWFLAKE ONLY: scenario 2, before the workshop.
-- Select the approved account and preparation role. Adapt the namespace,
-- warehouse and certified period consistently before running.
-- Prerequisites supplied before the workshop:
-- SCENARIO_TWO.RETAIL_EVENTS_ONELAKE: organizer's tested OneLake source;
-- KIT.DIM_STORE and KIT.DIM_PRODUCT: reference tables from steps 01/02.
-- Do NOT use a participant's future scenario-one connection for preparation.
-- This script creates the three source views, semantic view, agent and MCP.
-- Run each block in order; STOP at the first error.
-- No replacements, grants, account/region changes or inference calls.

USE DATABASE RETAIL_CROSS_LAB_KIT_V2;
USE SCHEMA SCENARIO_TWO;
USE WAREHOUSE COMPUTE_WH;
ALTER SESSION SET TIMEZONE = 'UTC';

SELECT CURRENT_ACCOUNT(), CURRENT_ROLE(), CURRENT_WAREHOUSE();
SELECT EVENTID, RECEIPTID, "TIMESTAMP", STOREID, LINEITEMS
FROM RETAIL_EVENTS_ONELAKE
WHERE RUNID = '064baae5-ab06-450c-a905-9fcbcbd2d880'
  AND SCENARIOVERSION = 1 AND EVENTTYPE = 'SaleCompleted'
  AND "TIMESTAMP" >= '2026-12-02 00:00:00 +00:00'::TIMESTAMP_TZ
  AND "TIMESTAMP" < '2026-12-03 00:00:00 +00:00'::TIMESTAMP_TZ
ORDER BY "TIMESTAMP", EVENTID
LIMIT 5;
-- STOP if this fails or returns no rows: the organizer's source is not ready.
-- Resolve that source with the Microsoft organizer before creating anything.

CREATE VIEW V_SALES_EVENTS AS
SELECT *
FROM RETAIL_CROSS_LAB_KIT_V2.SCENARIO_TWO.RETAIL_EVENTS_ONELAKE
WHERE RUNID = '064baae5-ab06-450c-a905-9fcbcbd2d880'
  AND SCENARIOVERSION = 1 AND EVENTTYPE = 'SaleCompleted'
  AND "TIMESTAMP" >= '2026-12-02 00:00:00 +00:00'::TIMESTAMP_TZ
  AND "TIMESTAMP" < '2026-12-03 00:00:00 +00:00'::TIMESTAMP_TZ
QUALIFY ROW_NUMBER() OVER (PARTITION BY EVENTID ORDER BY "TIMESTAMP") = 1;

CREATE VIEW V_SALES_DETAIL AS
SELECT TO_DATE(CONVERT_TIMEZONE('UTC', e."TIMESTAMP")) AS DAY_UTC,
       CONVERT_TIMEZONE('UTC', e."TIMESTAMP")::TIMESTAMP_NTZ AS EVENT_UTC,
       e.RUNID AS RUN_ID, e.SCENARIOVERSION AS SCENARIO_VERSION,
       e.EVENTID AS EVENT_ID, e.RECEIPTID AS RECEIPT_ID,
       l.INDEX AS LINE_INDEX, e.STOREID AS STORE_ID, e.CURRENCY,
       l.VALUE:sku::VARCHAR AS SKU,
       l.VALUE:quantity::NUMBER(18,0) AS QUANTITY,
       l.VALUE:grossCents::NUMBER(18,0) AS GROSS_CENTS,
       l.VALUE:netCents::NUMBER(18,0) AS NET_CENTS,
       l.VALUE:taxCents::NUMBER(18,0) AS TAX_CENTS,
       l.VALUE:discountCents::NUMBER(18,0) AS DISCOUNT_CENTS
FROM RETAIL_CROSS_LAB_KIT_V2.SCENARIO_TWO.V_SALES_EVENTS e,
     LATERAL FLATTEN(INPUT => PARSE_JSON(e.LINEITEMS)) l;

CREATE VIEW V_STORES AS
SELECT STORE_ID, STORE_NAME
FROM RETAIL_CROSS_LAB_KIT_V2.KIT.DIM_STORE;

CREATE VIEW V_PRODUCTS AS
SELECT SKU, PRODUCT_NAME
FROM RETAIL_CROSS_LAB_KIT_V2.KIT.DIM_PRODUCT;

SELECT EVENT_ID, LINE_INDEX, RECEIPT_ID, EVENT_UTC, DAY_UTC, STORE_ID, SKU,
       RUN_ID, SCENARIO_VERSION, CURRENCY, QUANTITY,
       GROSS_CENTS, NET_CENTS, TAX_CENTS, DISCOUNT_CENTS
FROM V_SALES_DETAIL
ORDER BY EVENT_UTC, EVENT_ID, LINE_INDEX
LIMIT 5;
SELECT STORE_ID, STORE_NAME FROM V_STORES ORDER BY STORE_ID;
SELECT SKU, PRODUCT_NAME FROM V_PRODUCTS ORDER BY SKU;

-- Reconcile these full-day totals with the report before creating the agent.
SELECT STORE_ID, SKU, SUM(QUANTITY) AS UNITS,
       SUM(GROSS_CENTS) / 100.0 AS GROSS_EUR
FROM V_SALES_DETAIL
WHERE STORE_ID = 'LIL' AND SKU IN ('SKU001', 'SKU004')
  AND DAY_UTC = '2026-12-02'::DATE
  AND RUN_ID = '064baae5-ab06-450c-a905-9fcbcbd2d880'
  AND SCENARIO_VERSION = 1
GROUP BY STORE_ID, SKU
ORDER BY SKU;
-- Reference dataset: SKU001 = 6521 / 351547.11 EUR;
-- SKU004 = 6340 / 398849.40 EUR. Stop if missing or different.

CREATE SEMANTIC VIEW RETAIL_TICKETS_DETAIL
  TABLES (
    d AS RETAIL_CROSS_LAB_KIT_V2.SCENARIO_TWO.V_SALES_DETAIL
      PRIMARY KEY (EVENT_ID, LINE_INDEX),
    s AS RETAIL_CROSS_LAB_KIT_V2.SCENARIO_TWO.V_STORES
      PRIMARY KEY (STORE_ID),
    p AS RETAIL_CROSS_LAB_KIT_V2.SCENARIO_TWO.V_PRODUCTS
      PRIMARY KEY (SKU)
  )
  RELATIONSHIPS (
    d_store AS d (STORE_ID) REFERENCES s (STORE_ID),
    d_product AS d (SKU) REFERENCES p (SKU)
  )
  FACTS (
    d.line_quantity AS d.QUANTITY,
    d.line_gross_cents AS d.GROSS_CENTS,
    d.line_net_cents AS d.NET_CENTS,
    d.line_tax_cents AS d.TAX_CENTS,
    d.line_discount_cents AS d.DISCOUNT_CENTS
  )
  DIMENSIONS (
    d.day_utc AS d.DAY_UTC,
    d.event_utc AS d.EVENT_UTC,
    d.run_id AS d.RUN_ID,
    d.scenario_version AS d.SCENARIO_VERSION,
    d.event_id AS d.EVENT_ID,
    d.receipt_id AS d.RECEIPT_ID,
    d.line_index AS d.LINE_INDEX,
    d.store_id AS d.STORE_ID,
    d.sku AS d.SKU,
    d.currency AS d.CURRENCY,
    s.store_name AS s.STORE_NAME,
    p.product_name AS p.PRODUCT_NAME
  )
  METRICS (
    d.observed_units AS SUM(d.line_quantity),
    d.gross_eur AS SUM(d.line_gross_cents) / 100.0,
    d.net_eur AS SUM(d.line_net_cents) / 100.0,
    d.tax_eur AS SUM(d.line_tax_cents) / 100.0,
    d.discount_eur AS SUM(d.line_discount_cents) / 100.0,
    d.sale_line_count AS COUNT(d.LINE_INDEX),
    d.receipt_count AS COUNT(DISTINCT d.RECEIPT_ID)
  )
  COMMENT = 'Synthetic retail ticket detail; scenario 2, separate from KIT'
  AI_SQL_GENERATION 'Certified synthetic receipt lines for 2026-12-02 UTC,
run 064baae5-ab06-450c-a905-9fcbcbd2d880, scenario version 1.
Always preserve requested store, SKU, UTC date, run and version.
For detail include event_id AND line_index; a receipt may repeat a SKU.
Include receipt_id, event_utc, store_id, sku, observed_units, gross_eur
and discount_eur. Order event_utc, event_id, line_index and LIMIT 20.
Receipt counts are COUNT DISTINCT receipt_id, not counts of lines.
Do not invent targets, stock data or causes.';

CREATE AGENT RETAIL_TICKET_ANALYST
  COMMENT = 'Synthetic retail tickets; scenario 2'
  PROFILE = '{"display_name":"Retail Ticket Analyst"}'
  FROM SPECIFICATION
$$
orchestration:
  budget:
    seconds: 90
    tokens: 8000
  tool_not_accessible: reject
instructions:
  response: >-
    Reponds en francais, cite tes sources et le SQL reellement execute.
    Donnees synthetiques, lecture seule. La periode certifiee va du
    2026-12-02 00:00 inclus au 2026-12-03 00:00 exclu UTC,
    run 064baae5-ab06-450c-a905-9fcbcbd2d880, version 1.
    Hors de ce perimetre, signale la limite, pas zero vente.
    Les montants gross_eur et discount_eur sont en euros, pas en centimes.
    Les objectifs sont dans Fabric : ne les recalcule pas.
  orchestration: >-
    Toute question de donnees utilise obligatoirement retail_ticket_lines.
    LIL=Lille Centre. Conserve exactement magasin, SKU, jour UTC, run et version.
    Retourne au plus 20 lignes avec receipt_id, event_id, line_index, event_utc,
    store_id, sku, observed_units, gross_eur et discount_eur, ordonnees par
    event_utc, event_id et line_index. La cle est event_id plus line_index :
    ne fusionne pas deux lignes du meme SKU. Compte les tickets DISTINCTS.
    Pour comparer a Power BI, calcule aussi les totaux de TOUT le perimetre
    filtre, separement de l'echantillon. N'invente aucune cause.
tools:
  - tool_spec:
      type: cortex_analyst_text_to_sql
      name: retail_ticket_lines
      description: Lignes de tickets synthetiques certifiees du 2 decembre 2026 UTC.
tool_resources:
  retail_ticket_lines:
    semantic_view: RETAIL_CROSS_LAB_KIT_V2.SCENARIO_TWO.RETAIL_TICKETS_DETAIL
    execution_environment:
      type: warehouse
      warehouse: COMPUTE_WH
      query_timeout: 60
$$;

CREATE MCP SERVER RETAIL_TICKET_MCP
  FROM SPECIFICATION
$$
tools:
  - title: "Retail ticket detail"
    name: "retail-ticket-detail"
    type: "CORTEX_AGENT_RUN"
    identifier: "RETAIL_CROSS_LAB_KIT_V2.SCENARIO_TWO.RETAIL_TICKET_ANALYST"
    description: "Read-only certified receipt lines. Preserve store, SKU, UTC day, run and version."
    annotations:
      readOnlyHint: true
      destructiveHint: false
      idempotentHint: false
      openWorldHint: false
$$;

SHOW AGENTS LIKE 'RETAIL_TICKET_ANALYST'
  IN SCHEMA RETAIL_CROSS_LAB_KIT_V2.SCENARIO_TWO;
SHOW MCP SERVERS LIKE 'RETAIL_TICKET_MCP'
  IN SCHEMA RETAIL_CROSS_LAB_KIT_V2.SCENARIO_TWO;
-- Creation is NOT a runtime test. Apply approved read-only permissions and
-- test the agent, its MCP endpoint and individual OAuth as described in
-- docs/preparation-snowflake.html#snowflake-ticket-agent.
