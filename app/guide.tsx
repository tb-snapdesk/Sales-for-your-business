"use client";

import { useEffect, useState } from "react";

/**
 * « Comment lire le Radar » : la marche à suivre pour un commercial qui découvre l'outil.
 * Ouvert par défaut la première fois, puis replié (le choix est gardé dans le navigateur).
 */
export default function Guide() {
  const [open, setOpen] = useState(false);
  useEffect(() => { setOpen(localStorage.getItem("radar_guide_seen") !== "1"); }, []);
  const toggle = () => {
    localStorage.setItem("radar_guide_seen", "1");
    setOpen((o) => !o);
  };

  return (
    <section className={`guide ${open ? "open" : ""}`}>
      <button className="guide-head" onClick={toggle} aria-expanded={open}>
        <span><b>Comment lire le Radar</b> <span className="muted">· 1 minute pour comprendre</span></span>
        <span className="guide-toggle">{open ? "Masquer" : "Afficher"}</span>
      </button>
      {open && (
        <div className="guide-body">
          <ol className="guide-steps">
            <li>
              <b>Le Radar repère les entreprises qui visitent snapdesk.co</b>, même quand elles ne remplissent pas le formulaire.
              Chaque carte = un visiteur ; la page qu&apos;il a vue et sa fréquence disent s&apos;il cherche des bureaux.
            </li>
            <li>
              <b>Le tableau classe tout seul les visiteurs</b> de gauche à droite : <i>Nouveaux</i> → <i>Intéressés</i> → <i>Chauds</i>.
              Commencez toujours par la colonne <b>Chauds</b>. Glissez une carte dans <i>Déjà contactés</i> dès que vous l&apos;avez prise en charge.
            </li>
            <li>
              <b>Regardez l&apos;étiquette de preuve avant d&apos;appeler :</b>
              <span className="guide-legend">
                <span className="proof proof-certain">✓ Confirmée</span> on est sûr que c&apos;est cette entreprise (formulaire, e-mail cliqué, cookie HubSpot) ;
                <span className="proof proof-probable">? Probable</span> nom donné par Leadfeeder ou Snitcher, très souvent juste ;
                <span className="proof proof-a_verifier">⚠ À vérifier</span> réseau partagé (4G, coworking) : à confirmer avant d&apos;appeler.
              </span>
            </li>
            <li>
              <b>Cliquez sur une carte</b> pour voir les pages consultées, les contacts connus et le bouton <i>Qui appeler</i>.
              Les entreprises confirmées et absentes de HubSpot partent dans <a href="/snaplead">Snap Lead</a> pour les séquences d&apos;e-mails.
            </li>
          </ol>
          <p className="small muted">Le Radar lit HubSpot sans jamais y écrire. Tout ce que vous ajoutez (notes, contacts, colonnes) reste dans le Radar.</p>
        </div>
      )}
    </section>
  );
}
