import { headers } from "next/headers";
import Link from "next/link";
import { getStore } from "@/lib/db";
import CopyBlock from "./copy-block";

export const dynamic = "force-dynamic";
export const metadata = { title: "Installer le tag · Radar prospects" };

function ago(iso: string | null): string {
  if (!iso) return "jamais";
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 1) return "à l'instant";
  if (m < 60) return `il y a ${m} min`;
  const h = Math.round(m / 60);
  return h < 24 ? `il y a ${h} h` : `il y a ${Math.round(h / 24)} j`;
}

export default async function Installation() {
  const h = await headers();
  const host = h.get("x-forwarded-host") || h.get("host") || "VOTRE-RADAR.vercel.app";
  const proto = h.get("x-forwarded-proto") || (host.startsWith("localhost") ? "http" : "https");
  // Adresse stable à mettre dans le tag : RADAR_PUBLIC_URL si définie, sinon le domaine de production
  // fourni par Vercel. Surtout pas l'adresse d'un déploiement précis (souvent protégée et figée).
  const prodHost = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  const base = (process.env.RADAR_PUBLIC_URL || (prodHost ? `https://${prodHost}` : `${proto}://${host}`)).replace(/\/$/, "");
  const onOtherHost = !!prodHost && !process.env.RADAR_PUBLIC_URL && host !== prodHost;
  const stats = await getStore().stats();
  const live = stats.lastHit && Date.now() - new Date(stats.lastHit).getTime() < 24 * 3_600_000;
  const origins = process.env.ALLOWED_ORIGINS || "";

  return (
    <div className="app install">
      <header className="top">
        <div>
          <h1>Installer le tag sur le site</h1>
          <p className="muted">Comme GetQuanty : un script qui se déclenche à l&apos;ouverture de chaque page.</p>
        </div>
        <Link href="/" className="back">← Retour au Radar</Link>
      </header>

      <section className={`status-box ${live ? "ok" : "wait"}`}>
        <div className="status-dot" />
        <div>
          <strong>{live ? "Le tag fonctionne" : "Aucune visite reçue depuis 24 h"}</strong>
          <div className="muted small">
            Dernière visite reçue : {ago(stats.lastHit)} · aujourd&apos;hui : {stats.hitsToday} · 7 derniers jours : {stats.hitsWeek}
          </div>
          <div className="muted small">
            Domaines autorisés à envoyer des visites : {origins ? origins : "tous (ALLOWED_ORIGINS vide)"}
          </div>
        </div>
      </section>

      <section className="card warn-card">
        <h2>Avant d&apos;installer</h2>
        <ul className="muted small steps">
          <li>
            Le tag doit pointer vers l&apos;adresse de production du Radar : <b>{base}</b>.
            {onOtherHost && <> Vous consultez actuellement une autre adresse ({host}) : ne l&apos;utilisez pas dans le tag.</>}
          </li>
          <li>
            Le tag et la réception des visites doivent être <b>publics</b>. Dans Vercel, Settings → Deployment Protection,
            la « Vercel Authentication » ne doit pas protéger le domaine de production. Le tableau de bord reste protégé
            par DASHBOARD_PASSWORD.
          </li>
        </ul>
      </section>

      <section className="card">
        <h2>Option A : un seul script (site avec le bandeau cookies HubSpot)</h2>
        <p className="muted">
          À coller dans le &lt;head&gt; de toutes les pages, ou dans HubSpot : Paramètres → Site web → Pages → HTML d&apos;en-tête.
          Le tag lit lui-même le choix du visiteur dans le bandeau HubSpot.
        </p>
        <CopyBlock code={`<script async src="${base}/tag.js"></script>`} />
      </section>

      <section className="card">
        <h2>Option B : deux scripts, comme GetQuanty (Google Tag Manager ou autre bandeau)</h2>
        <p className="muted">Même principe que les deux scripts envoyés par GetQuanty.</p>
        <h3>1. Sur toutes les pages, avant acceptation des cookies</h3>
        <p className="muted small">Aucun cookie : seule l&apos;entreprise est déduite de l&apos;adresse IP, qui n&apos;est pas conservée.</p>
        <CopyBlock code={`<script async src="${base}/tag.js?notrack=1"></script>`} />
        <h3>2. Sur toutes les pages, après acceptation des cookies</h3>
        <p className="muted small">
          Ajoute un identifiant visiteur (13 mois max) pour suivre le parcours et reconnaître un contact HubSpot.
          Si les deux scripts se chargent sur la même page, la visite n&apos;est comptée qu&apos;une fois.
        </p>
        <CopyBlock code={`<script async src="${base}/tag.js?consent=1"></script>`} />
        <h3>Avec Google Tag Manager</h3>
        <ol className="muted small steps">
          <li>Balises → Nouvelle → <b>HTML personnalisé</b> → coller le script 1 → déclencheur <b>All Pages</b>.</li>
          <li>Nouvelle balise HTML personnalisé → coller le script 2 → déclencheur : l&apos;événement de consentement de votre bandeau (ex. « cookie_consent_analytics »).</li>
          <li>Prévisualiser, vérifier ci-dessus que « Dernière visite reçue » passe à « à l&apos;instant », puis Publier.</li>
        </ol>
      </section>

      <section className="card">
        <h2>Tester</h2>
        <p className="muted small">
          Ouvrez <a href="/demo.html" target="_blank">la page de test</a>, puis revenez ici : la dernière visite doit être « à l&apos;instant ».
          Elle n&apos;apparaît dans la liste des entreprises que si votre connexion appartient à une entreprise identifiable
          (cochez « Afficher FAI / non identifiés » pour la voir depuis une box Orange, SFR ou Free).
        </p>
      </section>
    </div>
  );
}
