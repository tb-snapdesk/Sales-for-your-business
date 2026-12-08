export const dynamic = "force-dynamic";

export default function RecapPage() {
  return (
    <div className="app install">
      <header className="top">
        <div>
          <h1>Récapitulatif e-mail</h1>
          <p className="muted">Envoyé chaque matin par Claude depuis Gmail : visites des dernières 24 heures.</p>
        </div>
        <div className="top-right"><a href="/" className="nav-link">← Retour au Radar</a></div>
      </header>
      <section className="card">
        <h2>Aperçu de l&apos;e-mail de demain matin (contenu actuel)</h2>
        <iframe src="/api/digest" style={{ width: "100%", height: 800, border: 0, background: "#fff" }} title="Aperçu du récapitulatif" />
      </section>
    </div>
  );
}
