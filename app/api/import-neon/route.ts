import { NextRequest, NextResponse } from "next/server";
import { importConfigured, importIpBaseStep, previewImport, previewIpBase, runImport } from "@/lib/import-neon";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const page = (body: string) =>
  new NextResponse(
    `<!doctype html><meta charset="utf-8"><title>Récupérer l'historique Neon</title>
<body style="font-family:system-ui;max-width:680px;margin:40px auto;padding:0 16px">
<h1>Récupérer l'historique Neon</h1>${body}</body>`,
    { headers: { "content-type": "text/html; charset=utf-8" } },
  );

const table = (p: Record<string, { neon: number; supabase: number }>) =>
  `<table border="1" cellpadding="6" style="border-collapse:collapse"><tr><th>Table</th><th>Neon</th><th>Supabase</th></tr>${Object.entries(p)
    .map(([t, v]) => `<tr><td>${t}</td><td>${v.neon}</td><td>${v.supabase}</td></tr>`)
    .join("")}</table>`;

/** Page de contrôle : lignes dans chaque base et boutons de copie. */
export async function GET() {
  if (!importConfigured()) return page(`<p>Il faut DATABASE_URL (Neon) et SUPABASE_DATABASE_URL dans Vercel.</p>`);
  try {
    const [p, ip] = await Promise.all([previewImport(), previewIpBase()]);
    return page(`<p>Copie tout Neon dans Supabase. Rien n'est effacé, ni dans Neon ni dans Supabase. Relancer ne crée pas de doublon.</p>
<h2>1. Radar (entreprises, visites, contacts, kanban)</h2>${table(p)}
<p><button id="go" style="font-size:16px;padding:8px 16px">Copier le Radar</button></p>
<h2>2. Base d'adresses IP et réglages</h2>${table(ip)}
<p><button id="goip" style="font-size:16px;padding:8px 16px">Copier la base IP</button></p><pre id="out"></pre>
<script>
go.onclick=async()=>{go.disabled=true;out.textContent="Copie en cours…";const r=await fetch(location.href,{method:"POST"});out.textContent=JSON.stringify(await r.json(),null,2);setTimeout(()=>location.reload(),4000)};
goip.onclick=async()=>{goip.disabled=true;let s={step:0,after:null},total=0;
 while(true){out.textContent="Copie en cours… "+total+" lignes"+(s.table?" ("+s.table+")":"");
  const r=await fetch(location.href+"?ip=1",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(s)});
  const j=await r.json(); if(j.error){out.textContent="Erreur : "+j.error+" (reclique pour reprendre)";goip.disabled=false;return}
  total+=j.copied; s={step:j.step,after:j.after,table:j.table}; if(j.done)break}
 out.textContent="Terminé : "+total+" lignes copiées.";setTimeout(()=>location.reload(),4000)};
</script>`);
  } catch (e) {
    return page(`<p>Erreur : ${(e as Error).message.replace(/</g, "&lt;")}</p>`);
  }
}

export async function POST(req: NextRequest) {
  if (!importConfigured()) return NextResponse.json({ error: "DATABASE_URL (Neon) ou SUPABASE_DATABASE_URL manquante." }, { status: 503 });
  try {
    if (req.nextUrl.searchParams.get("ip")) {
      const b = await req.json().catch(() => ({}));
      return NextResponse.json(await importIpBaseStep(Number(b.step) || 0, typeof b.after === "string" ? b.after : null));
    }
    return NextResponse.json({ ok: true, ajoutes: await runImport() });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
