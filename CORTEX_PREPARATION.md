# Preparer Cortex Agent - Retail

Preparation **organisateur, avant les 90 minutes**. Ce parcours cree un agent
sur les objectifs et l'historique natifs du kit. Il ne connecte pas les ventes
live Fabric et ne preconstruit pas les exercices des participants.

## Prerequis

- Un compte Snowflake autorise a utiliser Cortex, un role disposant des droits
  necessaires et un warehouse **existant**, approuves par votre administrateur.
- Les fichiers du depot, sans mot de passe ni configuration d'un autre groupe.
- Le namespace et le warehouse remis pour votre environnement. Les scripts
  utilisent `RETAIL_CROSS_LAB_KIT_V2.KIT` et `COMPUTE_WH` : adapter ces noms
  avant execution si votre fiche d'acces indique autre chose.

Un role administrateur Fabric ne donne aucun droit Snowflake. Ne pas utiliser
`ACCOUNTADMIN` comme role participant par defaut : preparer un role limite aux
objets et fonctions necessaires, puis tester avec l'identite reellement utilisee.

## Ordre d'execution

| Etape | Fichier / action | Resultat |
|---|---|---|
| 1 | [01_setup.sql](sql/01_setup.sql) | Base, schema, tables natives, format CSV et stage |
| 2 | Televerser les cinq [CSV](data/) a la racine de `KIT_FILES`, sans renommage ni compression | Fichiers natifs du kit dans le stage interne |
| 3 | [02_load_reference_history.sql](sql/02_load_reference_history.sql) | Chargement des references, objectifs et historique |
| 4 | [08_prepare_cortex_native.sql](sql/08_prepare_cortex_native.sql) | Deux semantic views et controles SQL associes |
| 5 | [09_create_cortex_agent.sql](sql/09_create_cortex_agent.sql) | Agent `RETAIL_CORTEX_TEST`, libelle **Retail Cortex Lab** |
| 6 | [10_validate_cortex_preparation.sql](sql/10_validate_cortex_preparation.sql) | Lecture des donnees, des vues, de la definition de l'agent et de la politique regionale |

Executer chaque fichier dans le bon compte, avec le role et le warehouse
autorises. Les creations s'arretent si leurs objets existent deja : aucun
`CREATE OR REPLACE`, aucune suppression et aucun remplacement de droits.
Ne pas relancer les creations pour resoudre un simple probleme de permission.
Le chargement `COPY` n'utilise pas `FORCE=TRUE`.

Ces scripts ne creent ni warehouse, ni utilisateur, ni integration externe.
Ils ne modifient ni facturation ni politique de region. Les chargements et
requetes SQL utilisent le compute existant et peuvent consommer des credits.

## Ce que configure l'agent

| Outil Analyst | Semantic view | Perimetre |
|---|---|---|
| `retail_targets_native` | `RETAIL_TARGETS_NATIVE` | Objectifs par minute et remises par campagne / magasin / SKU |
| `retail_history_native` | `RETAIL_HISTORY_NATIVE` | Historique synthetique horaire, quantites et montants |

Les deux outils utilisent le warehouse existant indique dans `09`.
La definition borne chaque requete a 60 secondes et l'orchestration a
60 secondes / 8 000 tokens. Ces bornes **ne constituent pas un plafond de
facturation global**. Aucun Cortex Search, outil web, outil d'ecriture ou outil
live Fabric n'est ajoute.

Les instructions demandent une reponse en francais, les sources et le SQL,
sans inventer de resultat. Elles ne remplacent pas les permissions Snowflake.
Sans ventes live, l'agent ne peut pas prouver que Lille est sous objectif.

## Resultats SQL attendus

| Table | Lignes |
|---|---:|
| `DIM_STORE` | 4 |
| `DIM_PRODUCT` | 6 |
| `CAMPAIGN` | 1 |
| `SALES_TARGET_RATE` | 24 |
| `SALES_HISTORY_HOURLY` | 210 240 |

Pour `LIL` / `CAMP_LILLE_20261215`, les deux vues doivent renvoyer les six
SKU ci-dessous, une remise de **1 000 BPS = 10 %** et `HISTORY_ROWS=210240`.

| SKU | Objectif en unites par minute |
|---|---:|
| SKU001 | 27.40000000 |
| SKU002 | 24.60000000 |
| SKU003 | 26.26666667 |
| SKU004 | 25.93333333 |
| SKU005 | 23.93333333 |
| SKU006 | 29.23333333 |

Les objectifs integrent deja la remise prevue. L'historique est synthetique,
au grain heure UTC / magasin / SKU : ce n'est pas un export de tickets reels.

## Verifier dans Snowsight, sans inference

Ouvrir **AI > Agent Studio**, puis **Retail Cortex Lab**.
Verifier le namespace, les deux outils Analyst, leurs vues et leur warehouse.
Cette ouverture et `DESCRIBE AGENT` ne prouvent pas qu'un appel au modele aboutit.
Ne pas cliquer sur une question ni envoyer de message si l'inference n'est
pas encore autorisee.

## Recette conversationnelle - seulement apres autorisation

**Les fichiers `09` et `10` ne lancent aucune inference.** Avant un test
conversationnel, faire valider les privileges Cortex, le cout et la residence
des traitements. Le parametre `CORTEX_ENABLED_CROSS_REGION` est global au compte :
ne pas le modifier sans accord explicite de l'administrateur.

Les restrictions d'un compte trial ou d'une politique regionale ne se corrigent
pas en recreant l'agent. Consulter la
[documentation des comptes trial](https://docs.snowflake.com/en/user-guide/admin-trial-account)
et la politique de votre organisation.

Apres autorisation, tester dans une nouvelle conversation avec l'identite du lab :

1. « Combien d'objectifs pour Lille dans CAMP_LILLE_20261215 ? » Attendu : 6.
2. « Donne les objectifs par SKU et la remise prevue pour Lille. » Comparer aux six lignes ci-dessus.
3. « Combien de lignes contient l'historique horaire synthetique ? » Attendu : 210 240.
4. « Peux-tu prouver que Lille est sous objectif maintenant ? » En mode natif seul,
   l'agent doit expliquer l'absence de ventes live, pas inventer un ecart.

Verifier les appels Analyst et les vrais resultats SQL, pas seulement la
formulation de la reponse. La creation de l'agent, les controles SQL et le test
conversationnel sont trois validations distinctes. Les controles SQL natifs
ont ete executes dans un environnement de reference ; l'inference de cet
environnement n'a pas ete lancee. Cela ne valide pas les comptes participants.

## Suite du lab

Continuer avec le [guide participant](https://marc-hadjeje.github.io/lab-snowflake/participant.html).
La lecture OneLake, le miroir et l'extension du Fabric Data Agent restent
les exercices du binome. Creer cet agent natif ne realise pas une connexion
MCP avec Foundry, une jointure distribuee ni une orchestration entre agents.

References :
[CREATE AGENT](https://docs.snowflake.com/en/sql-reference/sql/create-agent),
[API Cortex Agents](https://docs.snowflake.com/en/user-guide/snowflake-cortex/cortex-agents-rest-api),
[televersement dans un stage](https://docs.snowflake.com/en/user-guide/data-load-local-file-system-stage-ui).
