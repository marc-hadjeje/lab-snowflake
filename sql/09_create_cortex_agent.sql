-- ORGANIZER ONLY, BEFORE THE LAB, after 01 + 02 + 08.
-- Select the approved account/role. Adapt the namespace and existing warehouse.
-- Stops if the agent already exists: no replacement or permission changes.
-- Creates an agent definition only. Does NOT run inference or change regions.
USE DATABASE RETAIL_CROSS_LAB_KIT_V2;
USE SCHEMA KIT;

CREATE AGENT RETAIL_CORTEX_TEST
  COMMENT = 'Retail lab: native synthetic targets and history; no live Fabric sales'
  PROFILE = '{"display_name":"Retail Cortex Lab"}'
  FROM SPECIFICATION
$$
orchestration:
  budget:
    seconds: 60
    tokens: 8000
  tool_not_accessible: reject
instructions:
  response: >-
    Reponds en francais, avec les sources, unites et SQL reellement executes.
    Les donnees sont synthetiques, jamais des donnees client reelles.
    Distingue faits, hypotheses et limites. Aucun acces aux ventes live Fabric :
    ne conclus pas que Lille est sous objectif ni a une cause sans ces ventes.
    Les objectifs sont des rythmes par minute, pas des objectifs journaliers.
    1000 points de base = 10 %. Les montants sont en centimes EUR TTC.
  orchestration: >-
    Lecture seule. Utilise retail_targets_native pour les objectifs et remises,
    retail_history_native pour l'historique horaire synthetique.
    LIL=Lille, campagne CAMP_LILLE_20261215.
    Verifie les chiffres par un outil Analyst. N'invente aucun outil de ventes
    live ni de jointure entre plateformes. Pour les objectifs par SKU,
    interroge les six SKU, units_per_minute_total et discount_bps_max.
    Borne les sorties de detail a 20 lignes.
tools:
  - tool_spec:
      type: cortex_analyst_text_to_sql
      name: retail_targets_native
      description: Objectifs synthetiques par minute et remise prevue. Pas de ventes live.
  - tool_spec:
      type: cortex_analyst_text_to_sql
      name: retail_history_native
      description: Historique synthetique horaire, quantites et centimes EUR. Pas de ventes live.
tool_resources:
  retail_targets_native:
    semantic_view: RETAIL_CROSS_LAB_KIT_V2.KIT.RETAIL_TARGETS_NATIVE
    execution_environment:
      type: warehouse
      warehouse: COMPUTE_WH
      query_timeout: 60
  retail_history_native:
    semantic_view: RETAIL_CROSS_LAB_KIT_V2.KIT.RETAIL_HISTORY_NATIVE
    execution_environment:
      type: warehouse
      warehouse: COMPUTE_WH
      query_timeout: 60
$$;
