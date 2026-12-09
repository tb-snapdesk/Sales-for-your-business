"use client";

import { useCallback, useEffect, useState } from "react";

type Stats = {
  ranges: number; networks: number; typed: number; listed: number; rdap: number;
  meta: Record<string, string>; lists: { source: string; kind: string; n: number }[];
} | null;
type Measure = { layer: string; identified: boolean; visits: number }[];

const n = (x: number) => x.toLocaleString("fr-FR");
const ago = (iso?: string) => {
  if (!iso) return "jamais";
  const d = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  return d === 0 ? "aujourd'hui" : d === 1 ? "hier" : `il y a ${d} jours`;
};

export default function IpBase() {
  const [data, setData] = useState<{ stats: Stats; measure: Measure; parts: number } | null>(null);
  const [busy, setBusy] = useState("");
  const [log, setLog] = useState<string[]>([]);
  const [ip, setIp] = useState("");
  const [test, setTest] = useState<Record<string, unknown> | null>(null);

  const load = useCallback(() => fetch("/api/ipbase", { cache: "no-store" }).then((r) => r.json()).then(setData), []);
  useEffect(() => { load(); }, [load]);

  const post = async (body: Record<string, unknown>) => {
    const res = await fetch("/api/ipbase", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(d.error || `Erreur ${res.status}`);
    return d;
  };

  const refresh = async () => {
    setBusy("refresh");
    const out: string[] = [];
    const step = async (label: string, fn: () => Promise<string>) => {
      try { out.push(`${label} : ${await fn()}`); } catch (e) { out.push(`${label} : ${(e as Error).message}`); }
      setLog([...out]);
    };
    await step("Listes serveurs, VPN, Tor", async () => {
      const d = await post({ what: "lists" });
      return Object.entries(d.report).map(([k, v]) => `${k} ${typeof v === "number" ? n(v) : v}`).join(", ");
    });
    await step("Types de réseaux (PeeringDB)", async () => `${n((await post({ what: "peeringdb" })).networks)} réseaux`);
    let rows = 0;
    await step("Plages IP (iptoasn)", async () => {
      for (let p = 0; p < (data?.parts ?? 4); p++) rows += (await post({ what: "asn", part: p })).rows;
      return `${n(rows)} plages`;
    });
    setBusy("");
    load();
  };

  const runTest = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy("test");
    const r = await fetch(`/api/ipbase?ip=${encodeURIComponent(ip.trim())}`).then((x) => x.json());
    setTest(r);
    setBusy("");
  };

  const s = data?.stats;
  const total = (data?.measure ?? []).reduce((a, m) => a + m.visits, 0);
  const found = (data?.measure ?? []).filter((m) => m.identified).reduce((a, m) => a + m.visits, 0);
  const stale = s?.meta.iptoasn_updated && Date.now() - new Date(s.meta.iptoasn_updated).getTime() > 35 * 86_400_000;

  return (
    <div className="ipbase">
      <section className="kpis">
        <div className="kpi"><span className="kpi-v">{s ? n(s.ranges) : "–"}</span><span className="kpi-l">Plages IP connues</span></div>
        <div className="kpi"><span className="kpi-v">{s ? n(s.networks) : "–"}</span><span className="kpi-l">Réseaux ({s ? n(s.typed) : "–"} typés par PeeringDB)</span></div>
        <div className="kpi"><span className="kpi-v">{s ? n(s.listed) : "–"}</span><span className="kpi-l">Serveurs, VPN et sorties Tor</span></div>
        <div className="kpi"><span className="kpi-v">{s ? n(s.rdap) : "–"}</span><span className="kpi-l">Plages déjà vues au registre RIPE (cache)</span></div>
      </section>

      <h3>Taux d&apos;identification, 7 derniers jours</h3>
      {total === 0 ? (
        <p className="muted">Pas encore de mesure : elle commence avec les visites reçues après la mise en ligne de la base.</p>
      ) : (
        <>
          <p><b>{Math.round((found / total) * 100)} %</b> des pages vues rattachées à une entreprise ({n(found)} sur {n(total)}).</p>
          <table className="table">
            <thead><tr><th>Comment la visite a été traitée</th><th className="num">Pages vues</th><th className="num">Part</th></tr></thead>
            <tbody>
              {data!.measure.map((m) => (
                <tr key={m.layer}>
                  <td>{m.identified ? "✓ " : ""}{m.layer}</td>
                  <td className="num">{n(m.visits)}</td>
                  <td className="num">{Math.round((m.visits / total) * 100)} %</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      <h3>Tester une adresse IP</h3>
      <form className="ip-test" onSubmit={runTest}>
        <input placeholder="ex. 193.252.1.1" value={ip} onChange={(e) => setIp(e.target.value)} />
        <button className="primary" disabled={!ip.trim() || busy === "test"}>{busy === "test" ? "…" : "Tester"}</button>
      </form>
      {test && <TestResult r={test} />}

      <h3>Sources et mise à jour</h3>
      <table className="table">
        <thead><tr><th>Source</th><th>Apporte</th><th>Mise à jour</th></tr></thead>
        <tbody>
          <tr><td><a href="https://iptoasn.com" target="_blank" rel="noreferrer">iptoasn.com</a></td><td>Réseau et propriétaire de chaque plage IP (domaine public)</td><td>{ago(s?.meta.iptoasn_updated)}</td></tr>
          <tr><td><a href="https://www.peeringdb.com" target="_blank" rel="noreferrer">PeeringDB</a></td><td>Type de réseau : opérateur, hébergeur, entreprise, école</td><td>{ago(s?.meta.peeringdb_updated)}</td></tr>
          {(s?.lists ?? []).map((l) => (
            <tr key={l.source}><td>{l.source}</td><td>{l.kind === "cloud" ? "Serveurs cloud" : l.kind === "tor" ? "Sorties Tor" : "VPN"} : {n(l.n)} plages</td><td>{ago(s?.meta.lists_updated)}</td></tr>
          ))}
          <tr><td>Registre RIPE (RDAP)</td><td>Titulaire de la plage, interrogé à la première visite puis gardé 30 jours</td><td>en continu</td></tr>
        </tbody>
      </table>
      {stale && <p className="warn">La base a plus d&apos;un mois : pensez à la mettre à jour.</p>}
      <p>
        <button className="primary" disabled={busy === "refresh"} onClick={refresh}>
          {busy === "refresh" ? "Mise à jour en cours…" : "Mettre à jour la base (1 à 2 min)"}
        </button>{" "}
        <span className="muted small">À faire une fois par mois. PeeringDB limite les téléchargements : en cas de refus, réessayez une heure plus tard.</span>
      </p>
      {log.length > 0 && <ul className="small">{log.map((l) => <li key={l}>{l}</li>)}</ul>}
    </div>
  );
}

function TestResult({ r }: { r: Record<string, unknown> }) {
  if (r.error) return <p className="error">{String(r.error)}</p>;
  const net = r.net as { category: string; asn: number | null; asName: string | null; list: string | null; listSource: string | null } | null;
  const res = r.result as { name: string; isIsp: boolean; source: string; domain: string | null } | null;
  const learned = r.learned as { name: string } | null;
  return (
    <ol className="cascade">
      <li><b>Nature du réseau</b> : {net ? <>{labelOf(net.category)}{net.asName && ` · ${net.asName}`}{net.asn && ` (AS${net.asn})`}{net.list && ` · dans la liste ${net.listSource}`}</> : "absent de la base"}</li>
      <li><b>IP apprise</b> : {learned ? learned.name : "non"}</li>
      <li><b>Registre RIPE</b> : {net && ["mobile", "hebergeur", "vpn"].includes(net.category) ? "inutile (aucune entreprise derrière ce type de réseau)" : r.cached ? "déjà en cache" : "interrogé maintenant"}</li>
      <li><b>Résultat</b> : {res ? <>{res.isIsp ? <>non identifiable : {res.name}</> : <b>{res.name}</b>} · source : {res.source}{res.domain && ` · ${res.domain}`}</> : "aucun"}</li>
    </ol>
  );
}

function labelOf(c: string): string {
  return ({ fai: "Opérateur (box, fibre)", mobile: "Réseau mobile (4G/5G)", hebergeur: "Hébergeur / cloud", vpn: "VPN / Tor",
    entreprise: "Réseau d'entreprise", education: "École / recherche", public: "Administration", inconnu: "Inconnu" } as Record<string, string>)[c] ?? c;
}
