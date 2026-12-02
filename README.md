# Lab Snowflake - Microsoft Fabric x Snowflake

Code et ressources du workshop Retail du **15 decembre 2026**, directement
dans ce depot, sans archive ZIP.

## Demarrer ici

- [Accueil - les deux guides](https://marc-hadjeje.github.io/lab-snowflake/).
- [Avant le lab - preparation du SE Snowflake](https://marc-hadjeje.github.io/lab-snowflake/preparation-snowflake.html) :
  comprendre le MCD, charger les CSV, creer/tester Cortex et preparer les acces.
- [Pendant le lab - guide du binome, 90 minutes](https://marc-hadjeje.github.io/lab-snowflake/participant.html) :
  connecter les donnees dans les deux sens, puis passer des agregats aux tickets.
- [Guide participant HTML - copie hors ligne](GUIDE-Track1-Retail.html) :
  enregistrer le fichier puis l'ouvrir dans un navigateur.
- [Presentation existante du lab](https://retail-simulator-swc-412553.azurewebsites.net/labs/Track-1-Retail-Fabric-Snowflake.html)
  (distincte du nouveau tutoriel, non refondue ici).
- [Donnees synthetiques](data/) et [scripts SQL Snowflake](sql/).
- [Preparation Cortex reproductible](CORTEX_PREPARATION.md) : creation SQL de
  l'agent, controles sans inference et recette conversationnelle separee.
- [Second scenario - Power BI, puis Foundry](https://marc-hadjeje.github.io/lab-snowflake/participant.html#agents) :
  lecture des agregats, puis recherche des tickets, **25 minutes incluses dans les 90**.
  [Preparation organisateur](https://marc-hadjeje.github.io/lab-snowflake/preparation-snowflake.html#foundry).

Pour recuperer les fichiers directement :

```powershell
git clone https://github.com/marc-hadjeje/lab-snowflake.git
cd lab-snowflake
```

**Assets Fabric deja disponibles dans l'environnement de prerequis.**
Le [simulateur est deja heberge](https://retail-simulator-swc-412553.azurewebsites.net/#raw) ;
son acces reste reserve aux comptes autorises. Ce depot ne fournit aucun
secret ni acces automatique et ne demande pas de redeployer ces environnements.

## Consigne

> A partir des assets Fabric et des donnees Snowflake deja prepares,
> construisez le pont data pour rendre les ventes live accessibles dans
> Snowflake et les rapprocher des objectifs. Repliquez deux tables natives
> Snowflake dans Fabric, ajoutez le miroir au Data Agent existant et comparez
> les reponses. Lisez ensuite le rapport Power BI prepare, puis utilisez Foundry
> pour passer de l'agent Fabric agrege a l'agent Snowflake detaille.
> L'ecriture native Snowflake dans OneLake reste un bonus.

Question : **Ou Lille se situe-t-il par rapport a ses objectifs, et quelles ventes peut-on examiner ?**
Verifier d'abord si Lille est effectivement sous son objectif. La reponse depend
des ventes reellement recues, jamais d'un montant impose dans un fichier.

Organisation : **equipes mixtes, un SE Microsoft + un SE Snowflake**.
Le binome construit les ponts et la reponse ensemble. A la restitution,
le SE Snowflake presente Fabric et le SE Microsoft presente Snowflake.

**Point de depart du parcours participant :** les assets Fabric sont prepares
et les references, l'historique, les objectifs et la campagne sont deja charges
dans Snowflake. Le binome ne cree pas les environnements, ne redeploie pas le
simulateur et ne charge pas les CSV. Il travaille sur les deux tuyauteries :
lecture Fabric -> Snowflake, mirroring des objectifs Snowflake -> Fabric,
puis ajout de cette source au Fabric Data Agent. Dans le second scenario,
il consulte le rapport agrege et interroge les deux specialistes deja
connectes dans Foundry.
Aucune administration d'identite pendant les **90 minutes**.

## Scenario 2 - passer des agregats aux tickets

**Scenario cible en preparation, pas encore une recette validee.**
Les nouvelles captures et preuves d'execution seront ajoutees apres
deploiement et essais reels. Microsoft 365 sera traite plus tard.

1. **Power BI montre les agregats.** Le binome lit le rapport prepare :
   une page compare les magasins ; la seconde montre les produits de Lille.
   Il repere les deux produits les plus en retard sur leur objectif, s'il y en a.
2. **L'agent Fabric chiffre les ecarts.** Depuis Foundry, il retrouve les SKU,
   quantites, objectifs et ecarts du modele Power BI, sur la meme journee
   ou le meme mois. Le modele contient des agregats journaliers, regroupables
   par mois, jamais les tickets.
   Ce modele ne contient aucun ticket.
3. **L'agent Snowflake retrouve le detail.** Dans la meme conversation,
   le binome demande cinq tickets correspondants, avec produits, quantites
   et remises, sur les memes magasin, produits et periode.
4. **L'Agent Orchestrateur coordonne les deux.** Heberge dans Foundry,
   il combine les deux demandes dans une nouvelle conversation :
   Fabric identifie et chiffre les ecarts, puis Snowflake retrouve
   les tickets. Le binome verifie les sources et la trace des deux appels.

L'acces aux donnees passe par les agents natifs des deux solutions :
le **Fabric Data Agent** pour les agregats et le **Cortex Agent Snowflake**
pour les tickets. L'Agent Orchestrateur appelle ces agents, pas directement
les sources de donnees.

Les deux agents utilisent les memes bornes UTC. Les objectifs couvrent
exactement la meme duree que les ventes ; un mois partiel est signale,
jamais presente comme un mois complet.

**Tout est prepare avant le lab par les organisateurs :** modele agrege,
rapport a deux pages, agent Fabric dedie, agent Snowflake de detail,
routeur Foundry et connexions. Les binomes lisent les rapports et interrogent
les agents ; ils ne les creent pas. Les tickets constituent un echantillon,
pas une explication causale de l'ecart.

## Repartition simple

| Fabric : ventes du simulateur en temps reel | Snowflake : contexte prepare |
|---|---|
| Vrais evenements synthetiques `SaleCompleted` | 12 mois d'historique synthetique horaire |
| Memes PAR, LYO, LIL, WEB et SKU001 a SKU006 | Referentiels magasins et produits identiques |
| Prix, quantites, remises, heure UTC, RunId | Objectifs par minute et brief de campagne |
| Eventstream -> Eventhouse -> OneLake, rapport et dashboard prets | Catalogue/volume RTI et tables a creer pendant le lab, Cortex Agent pret |

**Aucune vente de rejeu n'est fournie.** Les CSV ne remplacent pas le flux
temps reel. Le kit ne provisionne pas automatiquement les plateformes ou agents :
les organisateurs les preparent et les testent avant le lab. Les participants
construisent la connexion RTI dans Snowflake (catalogue, volume et tables),
creent le miroir des objectifs et l'ajoutent a l'agent. Le bonus natif OneLake
est distinct du parcours principal : il n'est pas une seconde methode obligatoire.

## Ce que contient le depot

- `docs/index.html` : accueil des deux guides publies sur GitHub Pages.
- `docs/preparation-snowflake.html` : installation du kit et recette avant atelier.
- `docs/participant.html` : article tutoriel du binome, en defilement normal.
- `GUIDE-Track1-Retail.html` : copie HTML identique ; texte et commandes lisibles
  hors ligne, captures documentaires chargees depuis le site publie.
- `data/` : cinq CSV, dont 210 240 lignes d'historique horaire.
- `sql/00_connect_rti_onelake_TEMPLATE.sql` : six etapes pendant le lab :
  contexte, creation catalogue/volume de lecture, controle d'identite, tables
  Iceberg, vraies lectures, puis raccordement au contrat metier.
- `sql/00b_native_snowflake_onelake_TEMPLATE.sql` : bonus hors 90 minutes, table Iceberg native dans
  une base deja preparee, INSERT/UPDATE et comparaison des valeurs dans Fabric.
- `sql/01` a `07` : creation, chargement, contrat d'adaptation Fabric, selection
  du run reel, analyses et controles.
- `sql/08_prepare_cortex_native.sql` : **avant le lab**, deux semantic views
  sur les seules tables natives pour les outils Analyst de Cortex Agent.
- `sql/09_create_cortex_agent.sql` : definition de l'agent natif et de ses deux
  outils Analyst, sans appel au modele ni changement de politique regionale.
- `sql/10_validate_cortex_preparation.sql` : controles SQL et metadonnees sans inference.
- `CORTEX_PREPARATION.md` : ordre d'installation, resultats attendus et limites.
- `docs/assets/mcd-retail-snowflake.svg` et `.excalidraw` : MCD des cinq CSV,
  rendu et source editable, integres avant l'installation dans la preparation.
- `data_contract.json` : dates, grains et limites.
- `simulator_reference.json` : catalogue et calibration locale des rythmes.
- `data_manifest.json` : empreintes des fichiers.
- `generate_data.py` : regeneration locale, Python 3 standard, aucun acces cloud.
- `validate_data.py` : controles locaux, sans connexion.
- `CORTEX_INSTRUCTIONS.txt` : consigne de grounding proposee, pas un agent deploye.

## Avant le workshop - preparation par les organisateurs

Microsoft fournit les comptes et droits Fabric du lab, le Data Agent publie,
les sources autorisees et leur contrat. Tester avec les comptes participants.
L'acces administrateur seul ne prouve pas l'acces des participants.

**Cortex Agent doit etre cree, configure et teste AVANT le lab par le SE Snowflake.**
Apres `01` et `02`, executer `08` (semantic views natives), puis `09`
(agent et deux outils Analyst sur le warehouse existant) et `10`
(controles sans inference). La [procedure Cortex](CORTEX_PREPARATION.md)
detaille l'adaptation des noms et les validations. La creation manuelle dans
Snowsight reste possible ; choisir une seule methode pour ne pas creer de doublon.
Tester ensuite objectifs et historique sous l'identite participante,
uniquement apres autorisation du cout et de la residence des traitements.
Le [pas-a-pas Cortex](https://marc-hadjeje.github.io/lab-snowflake/preparation-snowflake.html#cortex)
donne les menus, roles, noms, questions et resultats attendus.
Le script `08` ne cree ni agent ni objet externe RTI : il prepare uniquement
la reference native objectifs/historique. Il ne suffit pas pour le nouveau
specialiste de tickets, qui doit etre raccorde et teste avant l'atelier
sur une source detaillee preparee pour ce scenario. Ne pas fabriquer de
tables live vides ni utiliser l'historique horaire comme des tickets.
La reference payante a ete testee sur les objectifs via Foundry / OAuth :
deux reponses de donnees reussies sur trois appels Cortex, apres correction
des SELECT sur les cinq tables natives. L'historique est verifie en SQL,
pas encore par un nouvel appel conversationnel. Ces preuves organisateurs
ne valident pas les comptes participants.

Les organisateurs preparent le compte, le warehouse et la base Snowflake,
avec le contexte deja charge a l'arrivee des participants. Ils transmettent
les liens directs, schemas, noms des assets et acces necessaires. Les sources
Fabric, consentements, droits source ReadAll, role de configuration RTI,
connexion de mirroring partagee, dashboards et agents publies doivent etre prets.
Verifier aussi les droits de creation du miroir, d'edition/publication de l'agent
et de lecture des donnees sous les identites participantes.
**Le catalogue Delta, le volume RTI, les tables de lecture Snowflake, le miroir
Fabric et l'ajout de source a l'agent sont crees par le binome pendant le lab.**
Ne pas preconstruire ces exercices pour les groupes. En revanche, preparer
le projet Foundry, l'agent routeur, les parametres OAuth et les acces de chaque
groupe avant l'atelier, ainsi que le modele agrege, le rapport et les connexions
vers les deux specialistes. Le binome utilise ces elements deja prepares.
Seules la base native inverse et sa
connexion de metadonnees restent les prerequis du bonus OneLake.

Le [guide du SE Snowflake](https://marc-hadjeje.github.io/lab-snowflake/preparation-snowflake.html)
detaille le MCD, l'installation et la creation/test de Cortex avant le lab. Un fichier de consignes
ou un asset visible ne prouve pas une connexion fonctionnelle. Aucun secret
n'est inclus dans ce depot ; les noms et liens propres aux groupes sont remis
sur une fiche d'acces privee.

### Reference Foundry anterieure - pas une validation du nouveau scenario

Le routeur `retail-crosslab-router` **v8** utilise **Fabric IQ (OneLake Catalog)**
pour le Data Agent, pas un outil Fabric MCP generique ; Cortex reste expose
par le MCP Snowflake natif avec OAuth et un role dedie en lecture seule.
Le petit modele est **GPT-5 nano**, deploiement `gpt-5-nano-crosslab`,
**DataZoneStandard Europe, 5 000 tokens/minute** (allocation, pas budget).
Cortex conserve **ANY_REGION** : residence et facturation restent distinctes.

Un appel Fabric IQ natif v8 a reussi avec l'operateur organisateur. Le
**scenario croise natif v8 n'a pas ete rejoue** ; l'ancien exemple v7 en MCP
generique etait sous supervision. La preparation renvoie a une capture produit Microsoft explicitement
identifiee. Ces essais anterieurs ne valident pas encore le nouveau parcours
modele agrege / tickets detailles. Une capture de configuration n'est pas
une preuve d'execution.

Les acces prepares couvrent **40 participants et 5 organisateurs, 11 groupes,
11 workspaces Fabric et 11 projets Foundry**. Les groupes participants sont
Admin de leur workspace uniquement et Project Manager de leur projet ;
les organisateurs sont Admin des 11 workspaces. Aucun role administrateur
Entra n'est attribue aux participants. Le routeur n'est pas encore replique
dans les dix projets participants ; premieres connexions, MFA, consentements
et tests de refus restent a verifier. Les comptes, mots de passe et liens
prives ne sont pas publies.

<details>
<summary>Scripts de preparation des organisateurs - hors parcours participant</summary>

1. Choisir un role autorise et un warehouse existant dans Snowsight.
2. Executer `sql/01_setup.sql`. Il cree uniquement
   `RETAIL_CROSS_LAB_KIT_V2.KIT` et echoue si cette base existe deja :
   pas de `CREATE OR REPLACE`, de suppression ou de modification d'un ancien lab.
3. Dans Snowsight, ouvrir le stage interne `KIT_FILES` et televerser les cinq
   fichiers `data/*.csv` a sa racine, sans renommer ni compresser. Executer `02`.
4. Executer `08_prepare_cortex_native.sql`, puis `09_create_cortex_agent.sql`
   et `10_validate_cortex_preparation.sql`. Apres autorisation, tester l'agent
   sous l'identite participante. Attendu : 6 objectifs Lille/remise 10%,
   historique 210240 lignes. Les scripts ne lancent aucun appel au modele.

Cette preparation doit etre terminee avant le lab. Les fichiers CSV restent
dans le depot pour reproduire le contexte, pas pour le charger pendant l'atelier.

</details>

## Parcours du binome - 90 minutes

| Duree | Activite avec les assets prepares |
|---|---|
| 30 min | **1. Fabric : observer les ventes et comparer aux objectifs.** Lire les dashboards, repliquer les objectifs Snowflake par mirroring, ajouter le miroir au Data Agent et lui faire comparer les deux sources. |
| 25 min | **2. Lire les ventes Fabric dans Snowflake.** Creer catalogue, volume read-only et tables ; comparer un evenement. |
| 10 min | **3. Comparer les reponses de Fabric et Cortex.** Conserver la reponse Fabric de la partie 1 et interroger Cortex sur les references natives ; verifier les sources et les limites. |
| 15 min | **4. Orchestrer dans Foundry.** Configurer les connexions Fabric IQ natif et Cortex OAuth sur le routeur deja cree, puis verifier les appels, les sources et l'ecart signe. |
| 10 min | **5. Restituer.** Montrer les lectures, les sources et les reponses avec leurs limites. |

**Total : 90 minutes.** Les projets, agents routeurs, parametres OAuth et
acces sont prepares avant le chrono ; les connexions aux agents sont configurees pendant le lab.
Le scenario croise natif et les identites participantes restent a valider :
leur inscription au programme ne constitue pas une preuve de disponibilite.

Le [tutoriel du binome](https://marc-hadjeje.github.io/lab-snowflake/participant.html)
est un **article a lire en defilant**, avec sommaire, etapes numerotees,
SQL visible et resultat attendu apres chaque manipulation.
La premiere partie enchaine dashboards, mirroring des objectifs Snowflake et
comparaison par le Data Agent sur les ventes temps reel et les objectifs miroirs ;
la deuxieme passe dans Snowsight. Les commandes et messages aux agents sont copiables.
Une seule liste de parametres de groupe suffit : liens, noms reserves,
role/warehouse/namespace, trois identifiants OneLake et connexion de mirroring
partagee. Le tutoriel montre les ecrans, clics et commandes sur place ;
aucune feuille A/B/C a demander pour suivre le parcours.
Pas de `01`/`02`, chargement CSV, creation de compte/capacite ou deploiement
d'agent pendant le lab. La base miroir est en revanche creee dans l'exercice.
Le binome utilise le role de configuration fourni pour le
catalogue et le volume RTI ; l'organisateur garde les interventions Entra/droits.
L'animateur pilote **Campagne Lille** et le flux commun.

<details>
<summary>Reference technique organisateur : connexions et validation avancee</summary>

Les operations ci-dessous documentent les scripts complets, pas une seconde
liste de taches participant. Le [tutoriel](docs/participant.html) affiche
directement les commandes ; la [preparation](docs/preparation-snowflake.html)
est consacree a l'installation du kit et a Cortex avant le lab.

### Exercice RTI -> OneLake -> Snowflake

1. Activer dans Snowsight le role, warehouse et namespace de la fiche du groupe.
2. Ouvrir [00_connect_rti_onelake_TEMPLATE.sql](sql/00_connect_rti_onelake_TEMPLATE.sql).
   Remplacer `G01`, les noms fournis et les trois identifiants tenant/workspace/
   Lakehouse. Les raccourcis Fabric existent, pas la connexion Snowflake.
3. Executer le fichier etape par etape : creer le catalogue Delta puis le
   volume externe avec `ALLOW_WRITES=FALSE`. Executer `DESC EXTERNAL VOLUME`
   et verifier l'application avec le SE Microsoft.
4. Creer les trois tables Iceberg, les lire et decrire les colonnes.
   Comparer un EventId et ses montants avec Fabric. Le
   [pas-a-pas detaille](https://marc-hadjeje.github.io/lab-snowflake/participant.html#rti-snowflake-lab)
   donne les actions, le SQL et le resultat attendu de chaque etape.
5. **Organisateur / avance uniquement :** adapter `03` aux vrais noms de table et de colonnes, casse comprise ;
   selectionner le run/version effectivement observe dans `04`, puis `05 -> 07 -> 06`.
   Les noms PascalCase de `03` ne sont qu'un exemple de mapping.

Le debut d'analyse est l'heure du vrai `ScenarioChanged` + 60 secondes.
Avant le 15/12, activer explicitement `ALLOW_PREWORK_TEST=TRUE` comme indique
dans `04`, puis remettre `FALSE` pour le workshop. Verifier une seule ligne dans
`LAB_RUN`. Une nouvelle version de scenario implique une mise a jour volontaire
des identifiants observes. Garder les controles de fraicheur et de duree.

### Principal : Snowflake -> Fabric -> Data Agent

Dans Fabric, creer un **Mirrored Snowflake** avec la connexion fournie.
Desactiver **Mirror all data** et selectionner uniquement les tables natives
`KIT.SALES_TARGET_RATE` (24 lignes) et `KIT.DIM_PRODUCT` (6 lignes).
Ne jamais cocher les tables Iceberg `RETAIL_*_ONELAKE` de l'exercice RTI :
elles viennent deja de Fabric. Les autres references restent facultatives.

Verifier **Monitor replication**, **Running**, **Last refresh**, puis les
comptes de lignes via le SQL analytics endpoint. Les 2 a 5 minutes d'attente
sont indicatives. Mirroring utilise du staging et du compute Snowflake :
ne pas promettre gratuite, zero copie ou une latence garantie.

Dans l'agent existant : **Explorer -> + Data source -> base miroir -> Add**,
cocher les deux tables, conserver KQL et `RetailSales()`, tester la requete
sur les objectifs, puis **Publish** et retester dans la version publiee.
Une source ajoutee ne donne pas les droits de lecture aux autres utilisateurs.
Ne pas confondre cette source SQL prise en charge avec un dossier OneLake.

Prerequis organisateur : role Snowflake autorise (`CREATE STREAM`, SELECT,
SHOW/DESCRIBE), warehouse, reseau et capacite existants, connexion partagee
et droits d'edition/publication de l'agent. Si `PREVENT_UNLOAD_TO_INLINE_URL=TRUE`,
preparer une storage integration autorisee ; ne pas contourner la politique.

Procedure fondee sur les documentations officielles
[Snowflake Mirroring](https://learn.microsoft.com/en-us/fabric/mirroring/snowflake-tutorial)
et [sources Data Agent](https://learn.microsoft.com/en-us/fabric/data-science/data-agent-add-datasources).
**Le chemin mirroring + agent n'est pas declare deploye ou valide dans les
environnements du lab par cette mise a jour documentaire.**

### Bonus hors 90 minutes : Snowflake -> OneLake natif

Ouvrir la **base native deja preparee** et executer
[00b_native_snowflake_onelake_TEMPLATE.sql](sql/00b_native_snowflake_onelake_TEMPLATE.sql) :
creer `RETAIL_PROBE`, inserer trois lignes, les relire dans le SQL analytics
endpoint de l'element Fabric **Snowflake database**. **Facultatif :** effectuer l'UPDATE et
l'insertion supplementaire ; comparer exactement les quatre lignes et les
montants. La sonde synthetique est distincte des ventes du run metier.

</details>

## Annexe organisateurs - hors des 90 minutes

<details>
<summary>Droits OneLake/ReadAll, diagnostic SELECT et preparation de l'integration native</summary>

Le role de configuration du lab n'est pas celui de l'agent. Il dispose des
privileges de creation du catalogue/volume pour l'exercice ; le consentement
et les autorisations Entra restent geres par les organisateurs.
Les agents n'ont que les droits de lecture necessaires et l'usage du
warehouse/base/schema retenus. Utiliser des namespaces distincts par equipe,
sans remplacer les objets existants.

### Autoriser les raccourcis et leur source

Le [pas-a-pas complet dans le guide en ligne](https://marc-hadjeje.github.io/lab-snowflake/participant.html#rti-snowflake-access)
est aussi disponible dans le [guide hors ligne](GUIDE-Track1-Retail.html#rti-snowflake-access).
Le chemin retenu est **Eventhouse -> disponibilite OneLake -> raccourcis
Lakehouse -> tables Iceberg Snowflake**, sans pipeline de copie supplementaire.

**Deux autorisations distinctes sont necessaires :** lire le schema de raccourcis
du Lakehouse ET lire leur cible dans la KQL Database. Le role workspace
**Viewer** donne ici `Read, ReadData`, mais pas `ReadAll` sur la source RTI.
Un catalogue produits lisible ne prouve donc pas que les evenements le sont.

Avec le compte organisateur **Admin du workspace**, sur la **KQL Database
source**, et non seulement sur le Lakehouse :

1. Ouvrir **Manage permissions -> Direct access** et attendre le chargement
   de la liste. Si elle reste vide, recharger cette page avant de conclure
   que l'application n'y figure pas.
2. Identifier l'application Snowflake du volume externe, d'apres
   `AZURE_MULTI_TENANT_APP_NAME` retourne par `DESC EXTERNAL VOLUME`.
   Elle doit avoir ete autorisee dans le bon tenant et ajoutee comme Viewer
   au workspace du lab.
3. Sur **la ligne de cette application**, ouvrir **More options -> Add ReadAll**.
   Ne pas utiliser un lien de partage a toute l'organisation et ne pas
   promouvoir l'application en Contributor.
4. Recharger la page : conserver **Workspace Viewer** et verifier `ReadAll`,
   sans `Write` ni `Reshare`. Dans notre test, Fabric a aussi ajoute
   `SubscribeOneLakeEvents` avec `ReadAll`.
5. Relancer la creation ou le rafraichissement des tables Iceberg dans
   Snowflake, puis lire les vraies tables RTI avec le role technique.
   Comparer les EventIds et les montants pour le meme run/version.

`ReadAll` porte sur toute la KQL Database : utiliser une base dediee au lab.
Un `403` / `091003` sur le chemin de cette base n'est pas corrige par un droit
sur le seul raccourci. La cible de latence minimale configurable du mirroring
est de cinq minutes, pas une garantie de fraicheur a 120 secondes.
Les controles du kit doivent continuer a bloquer une conclusion trop ancienne.
Le test inverse **Snowflake -> OneLake** ne valide pas ce chemin RTI.

**Apercu Snowsight refuse malgre une lecture technique reussie ?** Le role
Snowflake qui a cree les tables et le role actif dans votre navigateur peuvent
etre differents. Le droit Fabric `ReadAll` ne donne pas `SELECT` dans Snowflake,
et il ne faut pas supposer que `ACCOUNTADMIN` herite du role technique.
Le proprietaire des tables ou un administrateur autorise accorde la lecture
au role Snowflake existant prevu pour l'utilisateur. Remplacer
`YOUR_SNOWFLAKE_READ_ROLE` ci-dessous par ce role, puis relancer l'apercu :

```sql
GRANT SELECT ON TABLE RETAIL_CROSS_LAB_KIT_V2.KIT.RETAIL_EVENTS_ONELAKE TO ROLE YOUR_SNOWFLAKE_READ_ROLE;
GRANT SELECT ON TABLE RETAIL_CROSS_LAB_KIT_V2.KIT.RETAIL_CATALOG_ONELAKE TO ROLE YOUR_SNOWFLAKE_READ_ROLE;
GRANT SELECT ON TABLE RETAIL_CROSS_LAB_KIT_V2.KIT.RETAIL_STOCK_ONELAKE TO ROLE YOUR_SNOWFLAKE_READ_ROLE;
```

Le role lecteur doit aussi avoir `USAGE` sur la base, le schema et le warehouse
fournis. Verifier `CURRENT_ROLE()` dans la feuille SQL et le role selectionne
dans Snowsight. Ne pas attribuer `ACCOUNTADMIN` au compte technique pour corriger
ce probleme. Pour le diagnostic, distinguer l'erreur Snowflake `SELECT` de
l'erreur OneLake HTTP `403`.

### Preparation du bonus natif : creer la base Snowflake dans OneLake avant le lab

L'autre sens fait aussi l'objet d'un
[exercice simple dans le guide](https://marc-hadjeje.github.io/lab-snowflake/participant.html#snowflake-onelake-native),
avec [le SQL participant](sql/00b_native_snowflake_onelake_TEMPLATE.sql).
Il faut un vrai element Fabric **Snowflake database** (`SnowflakeDatabase`),
pas seulement un volume externe ou un raccourci dans un Lakehouse.

1. Utiliser le workspace Fabric **d'ecriture distinct du workspace RTI** fourni
   pour l'equipe, la connexion Snowflake de metadonnees et les roles dedies.
2. Dans Snowsight : **Ingestion -> Add data -> Microsoft OneLake**.
   Renseigner le tenant Fabric et faire valider le consentement par
   l'administrateur autorise. Relever le nom de l'application Snowflake.
3. Dans Fabric : **Settings -> Manage connections and gateways -> New -> Cloud
   -> Snowflake**. Utiliser le compte de metadonnees fourni par canal securise,
   son role et le warehouse existant. Partager cette connexion a l'application
   Snowflake via **Manage users**, puis relever le GUID de connexion.
4. Accorder a cette application **Contributor uniquement dans le workspace
   d'ecriture isole**, comme requis par l'integration native. Ne pas modifier
   ses droits Viewer/ReadAll dans le workspace source RTI.
5. Revenir a l'assistant OneLake dans Snowflake. Renseigner workspace ID,
   connexion ID et nouveau nom, par exemple `RETAIL_G01_ONELAKE_NATIVE`.
   Attendre **Fabric item and database successfully created**, puis terminer
   **Create volume**. Verifier la base Snowflake ET l'element natif dans Fabric.
6. Pretester avec le role participant une table `CATALOG='SNOWFLAKE'` et trois
   lignes relues dans le SQL analytics endpoint Fabric. Reserver un nom de sonde
   de pretest distinct de `RETAIL_PROBE`, qui sera cree par le binome.
7. Modifier une ligne, en inserer une quatrieme, puis comparer exactement
   les quatre lignes et montants depuis les deux moteurs.
   Verifier aussi les fichiers Parquet et metadonnees Iceberg sous
   `<workspace>/<item>/SnowflakeVolume`.

Cette sonde synthetique de test ne represente pas des ventes RTI. Elle valide
le sens **Snowflake -> OneLake**, distinct du premier exercice de lecture.
Une simple base Snowflake creee sans element natif Fabric n'est pas une preuve.
Ne pas creer de nouveau warehouse/capacite ni modifier les volumes existants.

</details>

## Comment la correlation fonctionne

- **Magasin** : `storeId = 'LIL'` dans le flux et `STORE_ID = 'LIL'` dans le kit.
- **Produit** : `lineItems[].sku` rejoint `SKU001` a `SKU006`.
- **Periode** : `RunId + ScenarioVersion + [START_UTC, AS_OF_UTC)`.
- **Montants** : centimes EUR, TTC apres remise ; ne pas melanger HT et TTC.
- **Grain** : une ligne par `EventId + index de lineItems`, apres deduplication
  des evenements. Ne pas multiplier le montant du ticket par son nombre de lignes.
- **Campagne** : le flux ne contient pas de CampaignId natif. `LAB_RUN` associe
  explicitement une campagne a un run/version observe. Les 24 objectifs en
  definissent les couples site/produit. Pas de jointure sur le nom "Lille".

L'historique est deja agrege par heure/site/produit. On l'agrege ou on en derive
un rythme avant de le comparer au flux ; on ne le joint pas directement a chaque
ligne de ticket, ce qui multiplierait les ventes.

## Pourquoi le mode Campagne Lille repond a la question

Il applique -10% aux nouveaux articles sur tous les sites, comme une promotion.
Uniquement pour les ventes magasins generees a Lille, 80% des lignes candidates
SKU001 (casque) et SKU004 (sac) sont supprimees AVANT creation du ticket :
ce sont des ventes qui n'ont pas eu lieu, pas des montants modifies apres coup.
Les autres produits et magasins ne sont pas volontairement penalises.
Pas de rupture de stock ni d'incident de paiement ajoute.

L'analyse doit lire les ventes reellement arrivees dans Fabric, calculer
l'ecart avec l'objectif sur la meme duree, puis montrer la contribution
reelle de chaque produit et verifier la remise. Le montant exact varie.
Si les donnees ne confirment pas la question, l'agent doit le dire.
La regle de generation est une explication de laboratoire, pas une cause
commerciale decouverte chez un vrai client.

## Temps reel, dates et objectifs

- Workshop : **mardi 15 decembre 2026**. Historique :
  **15/12/2025 inclus au 15/12/2026 exclu**, soit jusqu'au 14/12 inclus.
- Cet historique est synthetique et peut donc contenir des dates futures
  par rapport au jour de preparation du kit. Il n'est jamais presente
  comme un export reel des ventes passees.
- Le simulateur envoie toujours l'heure reelle. Ne pas antidater ni forcer
  ses evenements au 15/12 pendant les tests.
- Le 15/12, 17h Paris = 16h UTC. Le calcul utilise UTC.
- Les objectifs sont des **rythmes de laboratoire par minute**, issus d'une
  calibration locale de 30 minutes du mode promotion, sans penalisation Lille.
  Ce sont des valeurs de planification synthetiques, pas des mesures cloud.
- Objectif ecoule = rythme par minute x secondes observees / 60 x prix remise.
  La remise de 10% est DEJA dans l'objectif : ne pas la compter une deuxieme fois
  comme cause de l'ecart a cet objectif.
- L'historique de reference utilise les 28 jours COMPLETS avant le jour du run,
  convertis en quantites sur la meme duree. Ce n'est pas un calcul causal.
- `AS_OF_UTC` est la derniere heure d'evenement visible, plafonnee a maintenant.
  Ce n'est pas une garantie de disponibilite instantanee d'Eventhouse dans OneLake.
- Retard maximal par defaut : 120 s ; duree minimale : 300 s. Afficher ces limites.
  Une fenetre trop courte, stale ou hors date n'autorise pas de conclusion.
- Un produit absent reste NULL : ne pas transformer une absence de donnees
  en zero vente. Verifier la couverture et rapprocher les EventIds/montants
  avec Eventhouse avant de conclure a une sous-performance.
- Au changement de scenario, d'anciens paniers web peuvent encore etre finalises
  avec leur remise precedente. La premiere minute est exclue de l'analyse.
  Les controles signalent toute remise inattendue dans la fenetre restante ;
  ne pas cacher ces ventes en les filtrant une par une.

## Regeneration / controles locaux - organisateurs

```powershell
python .\generate_data.py --workshop-date 2026-12-15
python .\validate_data.py
```

Le catalogue et la calibration fournis correspondent au simulateur inspecte
lors de la preparation. Si son catalogue, son rythme ou son tick changent,
recalibrer et regenerer plutot que modifier manuellement les CSV.

Le parcours suppose les assets et donnees prepares avant le workshop.
La publication du code et du guide ne certifie pas l'etat des comptes distants :
la preparation des organisateurs et la recette des ponts data/agentiques
doivent etre verifiees dans les environnements du lab.

References :
- https://learn.microsoft.com/en-us/fabric/real-time-intelligence/query-onelake-from-snowflake
- https://docs.snowflake.com/en/sql-reference/sql/copy-into-table
- https://docs.snowflake.com/en/sql-reference/functions/flatten
