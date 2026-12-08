# Radar prospects

Outil interne inspiré de GetQuanty : savoir **quelles entreprises visitent le site**, ce qu'elles regardent,
et suivre leur prise de contact (sont-elles en recherche de bureau ?).

![Aperçu](docs/apercu-tableau-de-bord.png)

## Comment ça marche

```
Site snapdesk.co                      Vercel (ce projet)                        Registres publics
┌──────────────┐  page vue    ┌────────────────────────┐   IP → organisation  ┌────────────────┐
│  <script     │ ───────────▶ │ /api/collect           │ ───────────────────▶ │ RDAP / WHOIS   │
│   tag.js>    │  (beacon)    │  - filtre les robots   │ ◀─────────────────── │ (RIPE, ARIN…)  │
└──────────────┘              │  - identifie l'IP      │                      └────────────────┘
                              │  - n'enregistre PAS    │
                              │    l'IP                │      ┌────────────────────┐
                              │  - stocke la visite ──────────▶ Postgres (Neon)    │
                              └────────────────────────┘      └─────────┬──────────┘
                                                                        │
                              Tableau de bord (/)  ◀────────────────────┘
                              score, statut, notes, parcours, liens HubSpot / Pappers / LinkedIn
```

1. **Le tag** (`public/tag.js`) se déclenche à l'ouverture de chaque page et envoie l'URL, le titre et la provenance.
2. **Le serveur** récupère l'adresse IP de la requête et interroge les registres publics (RDAP) pour savoir
   à quelle organisation appartient cette IP. L'IP n'est jamais stockée, seulement l'entreprise trouvée.
3. Les FAI grand public (Orange, SFR, Free…), opérateurs mobiles, hébergeurs et VPN sont reconnus
   et masqués par défaut : ce ne sont pas des prospects identifiables.
4. **Le tableau de bord** classe les entreprises par score d'intérêt (pages vues, pages clés comme tarifs / contact / espaces,
   visites répétées, récence) et permet de suivre le statut : Nouveau → À contacter → Contacté → En recherche de bureau / Pas intéressé.

### Ce qu'il faut savoir sur la fiabilité

- L'identification par IP marche bien pour les **organisations qui ont leurs propres adresses IP** :
  grands comptes, ETI, administrations, universités, certains cabinets.
- Une **PME derrière une box Orange/SFR/Free ou un salarié en télétravail** apparaît seulement comme « Orange ».
  On ne peut pas savoir de quelle entreprise il s'agit avec des données publiques gratuites.
  C'est la même limite pour tous les outils du marché ; GetQuanty et ses concurrents la compensent avec
  des bases privées payantes (étape 3).
- On n'identifie **pas des personnes**, seulement des entreprises. Pour trouver le bon interlocuteur, la fiche
  propose des liens vers HubSpot, Pappers (dirigeants) et LinkedIn.

### RGPD / cookies (à valider avec la personne en charge du RGPD)

- **Sans consentement** : aucun cookie, aucun stockage dans le navigateur. Une requête par page ; le serveur
  en déduit l'entreprise et oublie l'IP. Chaque jour de visite compte comme une visite.
- **Avec consentement « analytics »** (lu automatiquement dans le bandeau cookies HubSpot) : un identifiant
  visiteur (cookie 13 mois maximum, comme le recommande la CNIL), un identifiant de session, et le cookie
  HubSpot `hubspotutk` pour relier la visite à un contact HubSpot connu.
- À ajouter dans la politique de confidentialité du site : finalité (prospection B2B), base légale
  (intérêt légitime pour la partie sans cookie, consentement pour les cookies), durée de conservation.

## Installation

### En local

```bash
npm install
```

```bash
npm run dev
```

- Tableau de bord : http://localhost:3000 (sans base de données, il affiche des **données fictives**, mode démo)
- Page de test du tag : http://localhost:3000/demo.html

### Mise en ligne sur Vercel (gratuit)

1. Importer ce dépôt GitHub dans Vercel (*Add New → Project*).
2. Dans le projet Vercel : *Storage → Create Database → Neon (Postgres)*, offre gratuite.
   Vercel ajoute tout seul la variable `DATABASE_URL`. Les tables se créent au premier passage.
3. *Settings → Environment Variables* : renseigner les variables de `.env.example`, au minimum
   `DASHBOARD_PASSWORD` (protège le tableau de bord) et `ALLOWED_ORIGINS` (domaines du site).
4. Redéployer.

### Installer le tag sur le site

Coller dans le `<head>` de toutes les pages (ou via Google Tag Manager, ou dans
*HubSpot → Paramètres → Site web → Pages → HTML d'en-tête* si le site est sur HubSpot) :

```html
<script async src="https://VOTRE-PROJET.vercel.app/tag.js"></script>
```

Si le site n'utilise pas le bandeau cookies HubSpot, ajouter `data-consent="manual"` et appeler
`radar('consent', true)` quand le visiteur accepte les cookies.

## Étape 2 : lien avec HubSpot

![Aperçu HubSpot](docs/apercu-hubspot.png)

Dans la fiche d'une entreprise, le bloc **HubSpot** :

- **Repère les entreprises déjà connues** (recherche par domaine puis par nom) et affiche le cycle de vie
  (Lead, Opportunité, Client…), le responsable, le nombre d'affaires et la date du dernier contact.
  Un avertissement apparaît si l'entreprise est **déjà cliente**.
- **Lier** à une fiche existante, ou **Créer dans HubSpot** en un clic. La création vérifie d'abord le domaine
  pour éviter les doublons. Rien n'est créé automatiquement.
- Affiche les **contacts HubSpot rattachés** à l'entreprise (fonction, e-mail, téléphone).
- **Visiteurs reconnus** : si un visiteur qui a accepté les cookies est déjà un contact HubSpot, son nom s'affiche
  (via le cookie `hubspotutk` et l'ancienne API contacts v1 de HubSpot).
- Pour une entreprise liée, chaque **changement de statut, de notes ou de commercial** est ajouté
  comme note sur l'entreprise dans HubSpot.
- **Champs « Radar » dans HubSpot**, créés automatiquement au premier envoi (groupe « Radar prospects ») :
  Score, Statut, Visites, Pages vues, Pages clés vues, Dernière visite, lien vers la fiche.
  Ils sont mis à jour à chaque action et chaque jour à 6 h (tâche planifiée Vercel, `vercel.json`).
  On peut s'en servir dans des listes et workflows HubSpot (ex. « Radar - Score > 60 et pas de contact depuis 30 jours »).

Le Radar envoie ses informations vers HubSpot, mais ne lit pas encore les changements faits dans HubSpot :
le statut se gère dans le Radar.

### Mise en place

1. Dans HubSpot : *Paramètres → Intégrations → Applications privées → Créer une application privée*,
   avec ces droits (onglet *Scopes*) :
   - `crm.objects.companies.read` et `crm.objects.companies.write`
   - `crm.objects.contacts.read` (et `crm.objects.contacts.write` si HubSpot le demande pour les notes)
   - `crm.objects.owners.read`
   - `crm.schemas.companies.read` et `crm.schemas.companies.write` (création des champs Radar)
2. Copier le jeton et le coller **directement dans Vercel** (*Settings → Environment Variables*) sous le nom
   `HUBSPOT_TOKEN`. Ajouter aussi `APP_URL` (adresse du Radar) et `CRON_SECRET` (un long texte aléatoire).
3. Redéployer. Le bloc HubSpot apparaît dans les fiches. En cas de droit manquant, le message d'erreur
   indique lequel.

## Feuille de route

| Étape | Contenu | Outils |
|---|---|---|
| **1. Fait** | Tag, collecte, identification IP gratuite (RDAP), score, tableau de bord avec statuts et notes | Vercel + Neon |
| **2. Fait** | Lien HubSpot : repérer les entreprises connues, créer ou lier en un clic, contacts, visiteurs reconnus, notes, champs Radar | API HubSpot (application privée) |
| 3 | Meilleur taux d'identification : brancher une base IP → entreprise payante (IPinfo, Snitcher, Breeze Intelligence de HubSpot…) et enrichir avec le SIREN (API Pappers / INSEE Sirene) | `lib/enrich.ts` |
| 4 | Alertes : e-mail ou Teams quand une entreprise dépasse un score ou visite la page tarifs | Vercel Cron / Azure Functions |
| 5 | Intégration au site de l'entreprise (domaine dédié, SSO Microsoft) | Azure (si besoin) |

## Structure du code

```
public/tag.js                  tag à installer sur le site
app/api/collect/route.ts       réception des visites
app/api/companies/…            liste, fiche et mise à jour des entreprises
app/dashboard.tsx              interface
lib/enrich.ts                  IP → entreprise (RDAP) + filtre FAI / robots
lib/score.ts                   calcul du score d'intérêt
lib/db.ts                      stockage Postgres ou mémoire (démo)
lib/hubspot.ts                 API HubSpot (et faux HubSpot pour la démo)
app/hubspot-panel.tsx          bloc HubSpot de la fiche entreprise
app/api/hubspot/sync           mise à jour quotidienne des champs Radar
proxy.ts                       mot de passe du tableau de bord
```
