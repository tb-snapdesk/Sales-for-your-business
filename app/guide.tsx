"use client";

import { useEffect, useState } from "react";

/**
 * « Comment utiliser Snap Lead » : la marche à suivre pour un commercial qui découvre l'outil.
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
        <span><b>Comment utiliser Snap Lead</b> <span className="muted">· 1 minute pour comprendre</span></span>
        <span className="guide-toggle">{open ? "Masquer" : "Afficher"}</span>
      </button>
      {open && (
        <div className="guide-body">
          <ol className="guide-steps">
            <li>
              <b>Partie 1, Qui visite le site :</b> Snap Lead repère les entreprises qui regardent nos bureaux sur snapdesk.co, même sans remplir le formulaire.
              Le tableau les classe tout seul : <i>Nouveaux</i> → <i>Intéressés</i> → <i>Chauds</i>. Commencez par <b>Chauds</b>,
              cliquez sur une carte pour voir les pages vues et qui appeler, puis glissez-la dans <i>Déjà contactés</i>.
            </li>
            <li>
              <b>Avant d&apos;appeler, regardez l&apos;étiquette :</b>
              <span className="guide-legend">
                <span className="proof proof-certain">✓ Confirmée</span> on est sûr de l&apos;entreprise (formulaire, e-mail cliqué, cookie HubSpot) ;
                <span className="proof proof-probable">? Probable</span> nom donné par Leadfeeder ou Snitcher, souvent juste ;
                <span className="proof proof-a_verifier">⚠ À vérifier</span> réseau partagé (4G, coworking), à confirmer d&apos;abord.
              </span>
            </li>
            <li>
              <b>Partie 2, À qui écrire :</b> les personnes des entreprises confirmées qui ne sont pas dans HubSpot.
              Cochez-les, créez un package : un fichier CSV se télécharge pour votre outil de séquence.
            </li>
          </ol>
          <p className="small muted">Snap Lead lit HubSpot sans jamais y écrire. Tout ce que vous ajoutez (notes, contacts, colonnes) reste dans Snap Lead.</p>
        </div>
      )}
    </section>
  );
}
