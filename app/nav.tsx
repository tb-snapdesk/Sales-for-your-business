"use client";

type Tab = "visiteurs" | "ecrire" | "liens";

/** Barre de Snap Lead : le nom, deux onglets, la recherche. */
export default function Nav({ demo = false, tab, onTab, query, onQuery }: {
  demo?: boolean; tab?: Tab; onTab?: (t: Tab) => void; query?: string; onQuery?: (q: string) => void;
}) {
  const item = (id: Tab, label: string) =>
    onTab
      ? <button className={tab === id ? "on" : ""} onClick={() => onTab(id)}>{label}</button>
      : <a href={id === "visiteurs" ? "/" : `/?t=${id}`}>{label}</a>;
  return (
    <nav className="nav">
      <a href="/" className="brand"><span className="brand-mark">Snap Lead</span></a>
      <div className="nav-main">
        {item("visiteurs", "Visiteurs")}
        {item("ecrire", "À qui écrire")}
        {item("liens", "Liens de suivi")}
      </div>
      {onQuery && tab === "visiteurs" && (
        <input className="nav-search" type="search" placeholder="Rechercher…" value={query ?? ""} onChange={(e) => onQuery(e.target.value)} />
      )}
      {demo && <span className="pill pill-warn">Démo</span>}
    </nav>
  );
}
