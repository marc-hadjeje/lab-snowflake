# Simulateur Retail

Moteur de ventes synthetiques, serveur Node.js, interface React FR/EN et
presentations du workshop. Cette copie publie le code applicatif, pas les
identifiants, ressources Azure ni scripts d'administration de l'environnement
de demonstration. Elle ne modifie pas l'application hebergee.

## Prerequis

- Node.js 24 ou superieur.
- pnpm pour l'interface, avec le fichier `frontend/pnpm-lock.yaml`.
- Python 3 et Azure CLI pour envoyer des evenements a Fabric en mode local.
- Un environnement Fabric autorise et configure : workspace `wks_retail_live`,
  Eventhouse, base KQL, Eventstream `RetailLiveEvents` et leurs schemas attendus.

## Demarrage local

Depuis la racine du depot :

```powershell
cd simulator
Copy-Item deployment.example.json deployment.public.json
Copy-Item .env.example .env
pnpm --dir frontend install --frozen-lockfile
npm run build
node --env-file=.env server.ts
```

Ouvrir **http://127.0.0.1:5190/**. Les fichiers d'exemple ne pointent vers
aucune ressource du lab d'origine. Ne demarrer la generation vers Fabric
qu'apres avoir configure vos propres destinations et identites.

Le serveur permet d'ouvrir l'interface avec le manifeste d'exemple, mais ne
simule pas une ingestion reussie. Sans configuration valide, l'envoi echoue
explicitement, les lignes restent dans l'outbox et la generation est suspendue
si cette file atteint sa limite.

En developpement, lancer `pnpm --dir frontend dev` dans un second terminal :
l'interface sur le port 5191 transmet `/api` au serveur du port 5190.

## Configuration Fabric

Renseigner `deployment.public.json` avec les identifiants de votre tenant,
workspace, Eventhouse, base, Eventstream et leurs endpoints. Conserver
`syntheticDataOnly: true`. Les liens de dashboards, rapports et Data Agent
peuvent rester `null` tant qu'ils ne sont pas configures.

Definir dans `.env` l'UPN de l'operateur autorise (`RETAIL_USER_UPN`) et
l'identifiant de capacite attendu (`RETAIL_CAPACITY_ID`). Ouvrir une session
Azure CLI avec cet utilisateur dans le tenant du manifeste. Le worker verifie
le tenant, l'utilisateur et les ressources avant publication.

Le chemin par defaut est `EventstreamToEventhouse`. Le worker local Windows
attend un fichier `runtime/eventstream-credential.dpapi`, chiffre pour
l'utilisateur Windows courant. Pour le preparer a partir de votre propre
connexion source, utiliser la fonction `protect_connection` du module
`eventstream_transport.py` avec un dictionnaire contenant
`fullyQualifiedNamespace`, `eventHubName` et `connectionString`.
Ne jamais committer la connexion ou ce fichier. Le transport local Eventstream
utilise Windows DPAPI ; ce n'est pas un mode multiplateforme.

Les tables attendues sont `RetailEvents`, `RetailCatalog` et `RetailStock`.
La creation des ressources, le schema et le routage Eventstream vers ces tables
restent a configurer dans votre environnement. Ce depot n'est pas un script
de provisionnement de bout en bout.

Les modules cloud sont fournis, mais un hebergement Azure exige en plus
EasyAuth/Entra, une identite managee, les roles appropries et toutes les variables
protegees enumerees dans `.env.example`. `RETAIL_WORKSPACE_ID` et
`RETAIL_CAPACITY_ID` verrouillent la destination attendue ; aucune valeur propre
a l'environnement d'origine n'est publiee dans cette configuration.

## Scenario Campagne Lille

Selectionner **Campagne Lille** dans l'interface. La remise nationale de 10 %
est appliquee aux nouveaux articles. Les lignes candidates generees pour LIL,
SKU001 et SKU004, sont ecartees avec une probabilite de 80 %. Les ventes
manuelles explicites ne sont pas reduites. Les autres scenarios restent
disponibles. L'activation n'est pas automatique.

Le kit SQL a la racine du depot lit les ventes reelles de ce flux. Il ne
rejoue pas un fichier de ventes et ne garantit pas un montant d'ecart.

## Controles

```powershell
npm test
pnpm --dir frontend lint
npm run build
```

Les tests du moteur, de l'outbox, de l'authentification et du transport cloud
utilisent des valeurs fictives ou des reponses simulees. Ils ne contactent
pas de compte Fabric.

## Presentations

Les versions FR et EN sont dans `frontend/public/labs/` et sont copiees dans
le build. On peut les ouvrir directement comme fichiers HTML ou via les chemins
`/labs/Track-1-Retail-Fabric-Snowflake.html` et
`/labs/Track-1-Retail-Fabric-Snowflake-EN.html` du serveur local.
