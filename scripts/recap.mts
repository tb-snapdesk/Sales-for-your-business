/**
 * Prépare le récapitulatif quotidien à partir de la base du Radar (DATABASE_URL) et l'écrit dans
 * recap.json : { subject, html, to, counts }. Utilisé par la tâche planifiée Claude, qui l'envoie depuis Gmail.
 *   npm run recap
 */
import { writeFileSync } from "node:fs";
import { buildDigest, recipients } from "../lib/digest";

process.env.RADAR_PUBLIC_URL ||= "https://salesprojectsk.vercel.app";

if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL manquante : récupérez-la avec `neon env pull` (voir README).");
  process.exit(1);
}
const d = await buildDigest();
const out = { subject: d.subject, html: d.html, to: recipients(), counts: d.counts };
writeFileSync(process.env.RECAP_OUT || "recap.json", JSON.stringify(out));
console.log(JSON.stringify({ subject: out.subject, to: out.to, counts: out.counts }));
