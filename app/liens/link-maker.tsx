"use client";

import { useEffect, useState } from "react";

const TOKEN = "{{contact.hs_object_id}}";
const OK = /(^|\.)(hubspotdocuments\.com|hubs\.ly|hubspot\.com|hs-sites\.com|snapdesk\.co)$/i;

export default function LinkMaker() {
  const [origin, setOrigin] = useState("");
  const [link, setLink] = useState("");
  const [copied, setCopied] = useState(false);
  useEffect(() => setOrigin(window.location.origin), []);

  const prefix = `${origin}/r?rk=${TOKEN}&to=`;
  const clean = link.trim();
  let host = "";
  try { host = new URL(clean).hostname; } catch { /* pas encore un lien */ }
  const valid = !!host && OK.test(host);
  const result = valid ? prefix + clean : "";
  const copy = async (text: string) => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <>
      <section className="card">
        <h2>1. Fabriquer un lien</h2>
        <p>Collez le lien de la présentation HubSpot (ou d&apos;une page de snapdesk.co) :</p>
        <input value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://app-na1.hubspotdocuments.com/documents/…" />
        {clean && !valid && <p className="error">Ce lien n&apos;est pas reconnu. Le relais accepte les liens HubSpot (hubspotdocuments.com, hubs.ly) et snapdesk.co.</p>}
        {result && (
          <>
            <p>Lien relais à mettre sur le bouton de l&apos;e-mail :</p>
            <pre className="code">{result}</pre>
            <button className="primary" onClick={() => copy(result)}>{copied ? "Copié ✓" : "Copier le lien relais"}</button>
          </>
        )}
      </section>

      <section className="card">
        <h2>2. Le faire à la main</h2>
        <p>La règle est toujours la même : on ajoute ce début <b>devant</b> le lien d&apos;origine, sans rien changer d&apos;autre.</p>
        <pre className="code">{prefix}</pre>
        <p className="muted">Exemple : <code>{prefix}https://hubs.ly/Q04bBjpC0</code></p>
      </section>

      <section className="card">
        <h2>3. À savoir</h2>
        <ul>
          <li><code>{TOKEN}</code> est remplacé par HubSpot à l&apos;envoi, par le numéro du destinataire. Il ne fonctionne donc que dans un e-mail envoyé depuis HubSpot (e-mail marketing, modèle, séquence), pas dans un e-mail écrit à la main ailleurs.</li>
          <li>Avant un envoi en nombre, envoyez-vous l&apos;e-mail et cliquez : la présentation doit s&apos;ouvrir, et vous devez apparaître dans Snap Lead en « Confirmée ».</li>
          <li>Snap Lead n&apos;apprend que les adresses de bureau (box). Un clic depuis un téléphone en 4G reconnaît la personne, sans rien apprendre de plus.</li>
          <li>Envoi depuis un autre outil que HubSpot : remplacez <code>rk={TOKEN}</code> par <code>em=</code> suivi du code « e-mail du destinataire » de cet outil. Pour Mailjet : <code>{`${origin}/r?em=[[EMAIL_TO]]&to=`}</code> puis le lien.</li>
          <li>Rien n&apos;est écrit dans HubSpot : Snap Lead y lit seulement l&apos;e-mail du contact.</li>
        </ul>
      </section>
    </>
  );
}
