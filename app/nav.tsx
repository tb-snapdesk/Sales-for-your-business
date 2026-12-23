"use client";

import { usePathname } from "next/navigation";

/** Barre commune à toutes les pages : les outils du quotidien à gauche, les réglages à droite. */
const MAIN = [
  { href: "/", label: "Radar", hint: "Qui visite le site en ce moment" },
  { href: "/snaplead", label: "Snap Lead", hint: "Les e-mails sûrs à mettre en séquence" },
  { href: "/apollo", label: "Recherche Apollo", hint: "Trouver les décideurs d'une entreprise" },
  { href: "/liens", label: "Liens e-mails", hint: "Liens suivis à mettre dans vos e-mails" },
];
const SETTINGS = [
  { href: "/recap", label: "Récap e-mail" },
  { href: "/base-ip", label: "Base IP" },
  { href: "/installation", label: "Installer le tag" },
];

export default function Nav({ demo = false }: { demo?: boolean }) {
  const path = usePathname();
  const on = (href: string) => (href === "/" ? path === "/" : path.startsWith(href));
  return (
    <nav className="nav">
      <a href="/" className="brand">
        <span className="brand-mark">snapdesk</span>
        <span className="brand-sub">Radar prospects</span>
      </a>
      <div className="nav-main">
        {MAIN.map((l) => (
          <a key={l.href} href={l.href} title={l.hint} className={on(l.href) ? "on" : ""}>{l.label}</a>
        ))}
      </div>
      <div className="nav-side">
        {SETTINGS.map((l) => (
          <a key={l.href} href={l.href} className={on(l.href) ? "on" : ""}>{l.label}</a>
        ))}
        {demo && <span className="pill pill-warn" title="Aucune base configurée : données fictives en mémoire">Mode démo</span>}
      </div>
    </nav>
  );
}
