# Freshy

**Freshy** est une application web progressive (PWA) anti-gaspillage alimentaire, pensée pour les foyers francophones. Elle aide à suivre ce qu'il y a dans le réfrigérateur, le congélateur et le placard, à repérer les produits qui périment bientôt, et à les cuisiner avant de les jeter.

## Le problème

On achète, on range, on oublie. Les produits dépassent leur date au fond du réfrigérateur et finissent à la poubelle, avec l'argent dépensé pour les acheter. Freshy rend ces dates visibles au bon moment : assez tôt pour agir, pas trop tôt pour être ignorées.

## Fonctionnalités

- **Inventaire par lieu de stockage** : réfrigérateur, congélateur, placard, avec catégories, quantités et unités.
- **Suivi des dates sérieux** : distinction DLC (date limite de consommation) et DDM (date de durabilité minimale), emballage ouvert ou abîmé, chaîne du froid rompue, et recommandations adaptées au niveau de risque.
- **Alertes d'expiration** : rappels à J-3, J-1 et le jour J, dans l'application et par notifications push Web.
- **Recettes anti-gaspi** : propositions à partir des produits qui périment en premier, avec préférences de cuisine (marocaine, méditerranéenne, internationale), régime, allergies strictement exclues, temps de préparation et nombre de personnes. Un moteur local fonctionne sans IA, et Gemini peut générer des recettes sur mesure côté serveur, avec une photo du plat proposé générée par IA via Cloudflare Workers AI gratuit, modèle FLUX.1 schnell, repli Gemini Image si configuré (mention « Photo générée par IA », chargée après l'affichage et mise en cache par recette).
- **Ajout par caméra** : scan du code-barres avec recherche du produit dans Open Food Facts (nom, catégorie, image), et lecture de la date de péremption sur l'étiquette par OCR local, dans le navigateur. Les informations préremplies restent toujours modifiables avant enregistrement.
- **Compte obligatoire** : connexion Google requise pour utiliser Freshy, synchronisation cloud entre appareils. Les produits éventuellement enregistrés localement sur l'appareil sont rattachés au compte à la première connexion.
- **Hors-ligne** : PWA installable, une session déjà connectée reste utilisable sans réseau, inventaire en cache consultable, modifications mises en file et synchronisées au retour du réseau.
- **Invite d'installation mobile** : sur téléphone, une bannière propose d'ajouter Freshy à l'écran d'accueil, invite native sur Android et Chrome, instructions Partager puis Sur l'écran d'accueil sur iOS. Fermeture ou refus : pas de réaffichage pendant 14 jours.

## Stack technique

| Partie | Technologie |
| --- | --- |
| Interface | React 19, TypeScript, Vite, Tailwind CSS |
| Serveur | Express, Node.js |
| Données et comptes | Firebase Authentication, Cloud Firestore |
| Recettes IA | Google Gemini pour le texte, Cloudflare Workers AI FLUX.1 schnell pour la photo du plat, appelés uniquement côté serveur |
| Notifications | Web Push (VAPID), planification par cron |
| PWA | vite-plugin-pwa, Workbox |
| Tests | Vitest |

## Démarrage

Prérequis : Node.js 20 ou plus récent, et un projet Firebase avec Authentication et Firestore activés.

```bash
git clone https://github.com/silvadori/Freshy.git
cd Freshy
npm install
cp .env.example .env
npm run dev
```

L'application démarre sur http://localhost:3000.

### Variables d'environnement

À renseigner dans `.env` (jamais commité) :

| Variable | Rôle |
| --- | --- |
| `GEMINI_API_KEY` | Clé API Google Gemini, utilisée côté serveur pour les recettes IA |
| `CLOUDFLARE_ACCOUNT_ID` / `CLOUDFLARE_API_TOKEN` | Compte et jeton Cloudflare Workers AI, utilisés côté serveur pour la photo du plat, plan gratuit 10 000 neurones par jour |
| `APP_URL` | URL publique de l'application déployée |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | Clés Web Push, à générer avec `npx web-push generate-vapid-keys` |
| `VAPID_SUBJECT` | Contact des notifications push, au format `mailto:...` |
| `CRON_SECRET` | Secret qui protège l'endpoint de vérification planifiée des expirations |

La configuration web Firebase se trouve dans `firebase-config.json` : projet dédié `freshy-23162`, base Firestore `(default)`, Authentication Google activée avec le domaine de production autorisé. La connexion Google se fait par redirection partout, bureau compris, et le handler Firebase est proxifié sur le domaine de Freshy par les rewrites `/__/auth/` de `vercel.json`, avec `authDomain` résolu sur le domaine courant par `src/lib/auth-domain.ts` : la popup vers firebaseapp.com échouait silencieusement dans les navigateurs modernes. Ce sont des identifiants publics de projet, pas des secrets : la protection réelle vient des règles Firestore (`firestore.rules`), qui refusent tout accès par défaut et vérifient le propriétaire de chaque document. Pensez aussi à restreindre la clé dans la console Google Cloud. Les règles se déploient dans la console Firebase, Firestore Database, Règles, en collant le contenu de `firestore.rules`, ou avec `firebase deploy --only firestore:rules`.

## Scripts

| Commande | Effet |
| --- | --- |
| `npm run dev` | Serveur de développement avec rechargement à chaud |
| `npm run build` | Build de production dans `dist/` |
| `npm start` | Lance le serveur en mode production |
| `npm test` | Lance la suite de tests Vitest |
| `npm run lint` | Vérification de types TypeScript |

## Structure du projet

```text
src/
  components/   Écrans et composants d'interface
  lib/          Logique métier : expiration, recettes, données, hors-ligne
  server/       Recettes IA, notifications push, planification
  middleware/   Authentification Firebase côté serveur
  types/        Modèle de données Freshy
tests/          Tests Vitest de la logique métier et de la sécurité
server.ts       Point d'entrée du serveur Express local ou auto-hébergé
api/            Fonction serverless Vercel qui sert les routes /api
vercel.json     Configuration Vercel : build, rewrites SPA, cron quotidien
firestore.rules Règles de sécurité Firestore
```

## Déploiement Vercel

Le projet se déploie sur Vercel : l'installation et le build utilisent bun (bun.lock), le front Vite est servi depuis `dist/`, les routes `/api/*` sont servies par la fonction serverless `api/index.mjs`, bundle esbuild ESM de la même application Express que le serveur local. Après toute modification du code serveur, régénérer le bundle avec `bun run build:api` et committer le fichier, et un cron Vercel quotidien appelle `/api/cron/check-expirations` à 08:00 UTC. Vercel authentifie cet appel avec l'en-tête `Authorization: Bearer $CRON_SECRET` dès que la variable `CRON_SECRET` est définie dans le projet.

Variables à définir dans Vercel (Production, Preview, Development) pour activer toutes les fonctions : `GEMINI_API_KEY` pour les recettes IA, `CLOUDFLARE_ACCOUNT_ID` et `CLOUDFLARE_API_TOKEN` pour la photo du plat gratuite, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` et `VAPID_SUBJECT` pour les notifications push, `CRON_SECRET` pour le cron. Sans elles, l'application démarre quand même : les recettes retombent sur le moteur local, la photo du plat retombe sur l'en-tête produits et le push est désactivé proprement.

Limite connue : l'état du scheduler push (abonnements et produits synchronisés) est stocké dans un fichier, éphémère en serverless. Les rappels push ne sont donc pas fiables en production tant que cet état n'est pas déplacé dans Firestore. Le cron quotidien est limité par le plan Hobby de Vercel.

## Sécurité

- Règles Firestore fermées par défaut, accès limité au propriétaire, e-mail vérifié exigé.
- Jeton Firebase validé côté serveur sur chaque endpoint protégé.
- Clés Gemini et Cloudflare jamais exposées au navigateur, entrées validées et bornées, limitation de débit sur les routes IA.
- Endpoints push validés, secret cron comparé en temps constant.

## État du projet

Prototype avancé en cours de finition. Les parcours principaux fonctionnent ; la documentation, l'intégration continue et le durcissement avant ouverture au public sont en cours.

## Auteur

Younes Adil, développeur web à Marrakech. Portfolio : https://younesadil.com
