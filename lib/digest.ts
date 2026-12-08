import { getStore } from "./db";
import type { VisitorRow } from "./types";

/**
 * Récapitulatif quotidien par e-mail : qui a visité le site depuis la veille.
 * Envoi via Resend (RESEND_API_KEY). Destinataires : DIGEST_TO (virgules).
 */

export const DEFAULT_TO = "tbrule@snapdesk.co,tmotti@snapdesk.co";
export const recipients = () =>
  (process.env.DIGEST_TO || DEFAULT_TO).split(",").map((s) => s.trim()).filter(Boolean);
const sender = () => process.env.DIGEST_FROM || "Radar prospects <radar@snapdesk.co>";

export function radarUrl(): string {
  const prod = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  return (process.env.RADAR_PUBLIC_URL || (prod ? `https://${prod}` : "http://localhost:3000")).replace(/\/$/, "");
}

/** Date du jour à Paris (AAAA-MM-JJ) et heure à Paris. */
export function parisNow(d = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hour12: false })
      .formatToParts(d).map((p) => [p.type, p.value]),
  );
  return { day: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) };
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const time = (iso: string) =>
  new Date(iso).toLocaleString("fr-FR", { timeZone: "Europe/Paris", weekday: "short", hour: "2-digit", minute: "2-digit" });

export async function buildDigest(now = new Date()) {
  const store = getStore();
  const since = new Date(now.getTime() - 24 * 3600 * 1000);
  const [visitors, companies] = await Promise.all([store.listVisitors(since), store.listCompanies({ includeIsp: false })]);
  const known = visitors.filter((v) => !v.isIsp);
  const anonymous = visitors.filter((v) => v.isIsp);
  const notableAnon = [...anonymous]
    .sort((a, b) => b.keyPageviews - a.keyPageviews || b.pageviews - a.pageviews)
    .filter((v) => v.keyPageviews > 0 || v.pageviews > 1)
    .slice(0, 10);
  const endOfDay = new Date(now); endOfDay.setHours(23, 59, 59, 999);
  const due = companies.filter((c) => c.nextFollowUp && new Date(c.nextFollowUp) <= endOfDay);
  const pages = visitors.reduce((n, v) => n + v.pageviews, 0);
  const base = radarUrl();

  const subject = visitors.length
    ? `Radar : ${known.length} entreprise${known.length > 1 ? "s" : ""} identifiée${known.length > 1 ? "s" : ""}, ${visitors.length} visiteur${visitors.length > 1 ? "s" : ""} en 24 h`
    : "Radar : aucune visite en 24 h";

  const row = (v: VisitorRow, title: string) => `
    <tr>
      <td style="padding:8px 10px;border-top:1px solid #eee">
        <a href="${base}/?c=${encodeURIComponent(v.companyId)}" style="color:#1d4ed8;font-weight:600;text-decoration:none">${esc(title)}</a>
        <div style="color:#64748b;font-size:12px">${esc([v.city, v.source && `arrivé par ${v.source}`].filter(Boolean).join(" · "))}</div>
      </td>
      <td style="padding:8px 10px;border-top:1px solid #eee;text-align:right;white-space:nowrap">${v.pageviews} page${v.pageviews > 1 ? "s" : ""}${v.keyPageviews ? `<div style="color:#b45309;font-size:12px">${v.keyPageviews} clé${v.keyPageviews > 1 ? "s" : ""}</div>` : ""}</td>
      <td style="padding:8px 10px;border-top:1px solid #eee;color:#64748b;font-size:12px;white-space:nowrap">${time(v.lastSeen)}<div>${esc(v.lastPath)}</div></td>
    </tr>`;
  const table = (rows: string) => `<table style="width:100%;border-collapse:collapse;font-size:14px">${rows}</table>`;
  const h2 = (t: string) => `<h2 style="font-size:16px;margin:24px 0 8px">${t}</h2>`;

  const html = `<div style="font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#111827;max-width:680px">
    <p style="font-size:15px">Bonjour,<br>voici les visites de snapdesk.co des dernières 24 heures :
      <b>${visitors.length}</b> visiteur${visitors.length > 1 ? "s" : ""}, <b>${pages}</b> page${pages > 1 ? "s" : ""} vue${pages > 1 ? "s" : ""}.</p>
    ${h2(`Entreprises et personnes identifiées (${known.length})`)}
    ${known.length
      ? table(known.map((v) => row(v, v.people.length ? `${v.companyName} : ${v.people.slice(0, 3).join(", ")}` : v.companyName)).join(""))
      : `<p style="color:#64748b">Aucune hier. Les visiteurs se font connaître en remplissant un formulaire ou en cliquant dans un e-mail HubSpot.</p>`}
    ${notableAnon.length ? h2(`Visiteurs anonymes à surveiller (${notableAnon.length} sur ${anonymous.length})`) + table(notableAnon.map((v) => row(v, `Anonyme via ${v.companyName}`)).join("")) : ""}
    ${due.length ? h2(`Relances à faire aujourd'hui (${due.length})`) + `<ul>${due.map((c) => `<li><a href="${base}/?c=${encodeURIComponent(c.id)}" style="color:#1d4ed8">${esc(c.name)}</a></li>`).join("")}</ul>` : ""}
    <p style="margin-top:28px"><a href="${base}" style="background:#1d4ed8;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none">Ouvrir le Radar</a></p>
    <p style="color:#94a3b8;font-size:12px;margin-top:24px">Récapitulatif automatique envoyé chaque matin à 9 h par le Radar prospects.</p>
  </div>`;

  return { subject, html, counts: { visitors: visitors.length, known: known.length, anonymous: anonymous.length, pages, due: due.length } };
}

export async function sendDigest(to = recipients(), now = new Date()) {
  const key = process.env.RESEND_API_KEY;
  if (!key) throw new Error("RESEND_API_KEY manquante dans Vercel : impossible d'envoyer l'e-mail.");
  const d = await buildDigest(now);
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({ from: sender(), to, subject: d.subject, html: d.html }),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(`Envoi refusé par Resend (${res.status}) : ${(body as { message?: string }).message ?? "erreur inconnue"}`);
  }
  return d.counts;
}
