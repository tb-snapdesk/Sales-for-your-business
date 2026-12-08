"use client";

import { useState } from "react";

export default function RecapPage() {
  const [to, setTo] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const send = async () => {
    setBusy(true);
    setMsg(null);
    const res = await fetch("/api/digest", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(to.includes("@") ? { to } : {}),
    });
    const d = await res.json().catch(() => ({}));
    setBusy(false);
    setMsg(res.ok ? `E-mail d'essai envoyé à ${d.to.join(", ")}.` : d.error || "Erreur");
  };

  return (
    <div className="app install">
      <header className="top">
        <div>
          <h1>Récapitulatif e-mail</h1>
          <p className="muted">Envoyé automatiquement chaque matin à 9 h (heure de Paris) : visites des dernières 24 heures.</p>
        </div>
        <div className="top-right"><a href="/" className="nav-link">← Retour au Radar</a></div>
      </header>
      <section className="card">
        <div className="pub-search">
          <input value={to} onChange={(e) => setTo(e.target.value)} placeholder="Adresse pour un essai (vide = destinataires habituels)" />
          <button className="primary" disabled={busy} onClick={send}>{busy ? "Envoi…" : "Envoyer un essai maintenant"}</button>
        </div>
        {msg && <p className={msg.startsWith("E-mail") ? "info" : "error"}>{msg}</p>}
        <p className="muted small">L&apos;essai ne remplace pas l&apos;envoi automatique du lendemain matin.</p>
      </section>
      <section className="card">
        <h2>Aperçu</h2>
        <iframe src="/api/digest" style={{ width: "100%", height: 800, border: 0, background: "#fff" }} title="Aperçu du récapitulatif" />
      </section>
    </div>
  );
}
