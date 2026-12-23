"use client";

/** Bandeau Snap Lead : un seul outil, une seule page, deux parties. */
export default function Nav({ demo = false }: { demo?: boolean }) {
  return (
    <nav className="nav">
      <a href="/" className="brand">
        <span className="brand-mark">Snap Lead</span>
        <span className="brand-sub">by snapdesk</span>
      </a>
      <div className="nav-main">
        <a href="/#visiteurs">1. Qui visite le site</a>
        <a href="/#adresses">2. À qui écrire</a>
      </div>
      {demo && <div className="nav-side"><span className="pill pill-warn" title="Aucune base configurée : données fictives en mémoire">Mode démo</span></div>}
    </nav>
  );
}
