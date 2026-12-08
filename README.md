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
                              │  - garde l'IP 30 jours │
                              │    puis l'efface       │      ┌────────────────────┐
                              │  - stocke la visite ──────────▶ Postgres (Neon)    │
                              └────────────────────────┘      └─────────┬──────────┘
                                                                        │
                              Tableau de bord (/)  ◀────────────────────┘
                              score, statut, notes, parcours, liens HubSpot / Pappers / LinkedIn
```

1. **Le tag** (`public/tag.js`) se déclenche à l'ouverture de chaque page et envoie l'URL, le titre et la provenance.
2. **Le serveur** récupère l'adresse IP de la requête et interroge les registres publics (RDAP du RIPE, qui renvoie
   vers l'ARIN, l'APNIC… si besoin) pour savoir à quelle organisation appartient cette IP.
   Si l'IP ne donne rien (box, 4G, VPN) mais que le visiteur a accepté les cookies et qu'il est déjà un contact
   HubSpot, la visite est rattachée à l'entreprise de ce contact, sinon au domaine de son e-mail pro, sinon à la
   personne elle-même ; le contact (nom, e-mail, fonction) est ajouté à la fiche dans le Radar. HubSpot est seulement lu.
   L'IP est conservée 30 jours (visible dans la fiche, derrière le mot de passe) puis effacée automatiquement.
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
  en déduit l'entreprise et garde l'IP 30 jours maximum. Chaque jour de visite compte comme une visite.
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

La page **/installation** du Radar donne les codes prêts à copier, avec la bonne adresse, et indique
si des visites arrivent (« Dernière visite reçue »).

![Installation](docs/apercu-installation.png)

- **Option A, un seul script.** Pour un site avec le bandeau cookies HubSpot : le tag lit lui-même le choix du visiteur.
  ```html
  <script async src="https://VOTRE-RADAR/tag.js"></script>
  ```
- **Option B, deux scripts, comme GetQuanty.** Pour Google Tag Manager ou un autre bandeau :
  ```html
  <!-- 1. Toutes les pages, AVANT acceptation des cookies (aucun cookie) -->
  <script async src="https://VOTRE-RADAR/tag.js?notrack=1"></script>
  <!-- 2. Toutes les pages, APRÈS acceptation des cookies -->
  <script async src="https://VOTRE-RADAR/tag.js?consent=1"></script>
  ```
  Si les deux se chargent sur la même page, la visite n'est comptée qu'une fois, avec l'identifiant visiteur.

Les visites dont l'IP ne peut pas être identifiée sont enregistrées sous « Non identifié », masqué comme
les FAI. Les robots (dont les navigateurs automatisés) sont écartés.

## Étape 2 : HubSpot en lecture seule

![Aperçu HubSpot](docs/apercu-hubspot.png)

**Règle : le Radar ne fait que lire HubSpot. Il n'y écrit jamais rien.** Tout ce qu'on crée ou modifie
(statuts, notes, commercial, lien avec une fiche HubSpot) est enregistré uniquement dans la base du Radar.
Dans le code, un verrou (`assertReadOnly` dans `lib/hubspot.ts`) refuse toute requête vers HubSpot
qui n'est pas une lecture. Le jeton HubSpot n'a d'ailleurs que des droits de lecture.

Dans la fiche d'une entreprise, le bloc **HubSpot** :

- **Repère les entreprises déjà connues** (recherche par domaine puis par nom) et affiche le cycle de vie
  (Lead, Opportunité, Client…), le responsable, le nombre d'affaires et la date du dernier contact.
  Un avertissement apparaît si l'entreprise est **déjà cliente**.
- **Lier** l'entreprise du Radar à sa fiche HubSpot. Le lien est enregistré dans le Radar seulement,
  et on peut le retirer.
- Affiche les **contacts HubSpot rattachés** à l'entreprise (fonction, e-mail, téléphone).
- **Visiteurs reconnus** : si un visiteur qui a accepté les cookies est déjà un contact HubSpot, son nom s'affiche
  (via le cookie `hubspotutk` et l'ancienne API contacts v1 de HubSpot).

### Mise en place

1. Dans HubSpot : *Paramètres → Intégrations → Applications privées → Créer une application privée*,
   avec **uniquement ces droits de lecture** (onglet *Scopes*) :
   - `crm.objects.companies.read`
   - `crm.objects.contacts.read`
   - `crm.objects.owners.read`
2. Copier le jeton et le coller **directement dans Vercel** (*Settings → Environment Variables*) sous le nom
   `HUBSPOT_TOKEN`.
3. Redéployer. Le bloc HubSpot apparaît dans les fiches. En cas de droit manquant, le message d'erreur
   indique lequel.

## Étape 3 : contacts et suivi des échanges (dans le Radar)

![Contacts et suivi](docs/apercu-contacts.png)

Tout est enregistré **dans la base du Radar**, jamais dans HubSpot.

- **Contacts** : dans chaque fiche entreprise, ajouter, modifier ou supprimer les interlocuteurs (nom, fonction,
  e-mail, téléphone, LinkedIn, notes). Le bouton **Copier dans le Radar** reprend un contact HubSpot :
  HubSpot est lu, la copie est enregistrée dans le Radar. Les doublons (même e-mail ou même fiche HubSpot) sont refusés.
- **Suivi** : noter chaque échange (appel, e-mail, LinkedIn, rendez-vous ou visite, note) avec le contact concerné.
  Avec une date, l'élément devient une **relance à faire** : on la coche quand elle est faite.
- **Dans la liste** : colonne « Relance » (orange aujourd'hui, rouge en retard), nombre de contacts sous le nom,
  et la carte « Relances à faire » filtre les entreprises à relancer.

## Étape 4 : aller plus loin gratuitement

- **Vue « Visiteurs »** : une ligne par navigateur (cookie accepté) ou par adresse IP, avec ses visites, ses pages clés,
  la campagne ou le site d'où il vient et son IP. Les anonymes y apparaissent aussi.
- **Historique rattaché après coup** : dès qu'un visiteur est reconnu (formulaire rempli, clic dans un e-mail HubSpot),
  ses visites passées restées anonymes passent sous son entreprise, et ses visites suivantes aussi, quelle que soit sa connexion.
- **Données publiques de l'entreprise** (API « Recherche d'entreprises » de l'État, gratuite) : SIREN, effectif, activité,
  siège et dirigeants déclarés, avec un bouton pour ajouter un dirigeant aux contacts du Radar.
- Rien n'est supprimé automatiquement, sauf l'adresse IP au bout de 30 jours (`IP_RETENTION_DAYS`).

## Récapitulatif e-mail quotidien

Chaque matin à 9 h (heure de Paris), un e-mail récapitule les visites des dernières 24 heures : entreprises et
personnes identifiées, visiteurs anonymes à surveiller (pages clés, retours), relances du jour, avec des liens vers les fiches.
La page **/recap** du Radar montre l'aperçu et permet d'envoyer un essai.

Mise en place (Vercel → Settings → Environment Variables) : `RESEND_API_KEY` (compte gratuit sur resend.com, domaine
snapdesk.co vérifié), `CRON_SECRET` (chaîne au hasard), et si besoin `DIGEST_TO` / `DIGEST_FROM`.

## Feuille de route

| Étape | Contenu | Outils |
|---|---|---|
| **1. Fait** | Tag, collecte, identification IP gratuite (RDAP), score, tableau de bord avec statuts et notes | Vercel + Neon |
| **2. Fait** | HubSpot en lecture seule : repérer les entreprises connues, contacts, visiteurs reconnus, lien enregistré dans le Radar | API HubSpot (application privée, lecture) |
| **3. Fait** | Contacts et suivi des échanges / relances, dans le Radar | Neon |
| 4 | Meilleur taux d'identification : brancher une base IP → entreprise payante (IPinfo, Snitcher, Breeze Intelligence de HubSpot…) et enrichir avec le SIREN (API Pappers / INSEE Sirene) | `lib/enrich.ts` |
| 5 | Alertes : e-mail ou Teams quand une entreprise dépasse un score ou visite la page tarifs | Vercel Cron / Azure Functions |
| 6 | Intégration au site de l'entreprise (domaine dédié, SSO Microsoft) | Azure (si besoin) |

## Structure du code

```
public/tag.js                  tag à installer sur le site
app/api/collect/route.ts       réception des visites
app/api/companies/…            liste, fiche et mise à jour des entreprises
app/dashboard.tsx              interface
lib/enrich.ts                  IP → entreprise (RDAP) + filtre FAI / robots
lib/score.ts                   calcul du score d'intérêt
lib/db.ts                      stockage Postgres ou mémoire (démo)
lib/hubspot.ts                 lecture HubSpot + verrou anti-écriture (et faux HubSpot pour la démo)
app/hubspot-panel.tsx          bloc HubSpot de la fiche entreprise
proxy.ts                       mot de passe du tableau de bord
```
