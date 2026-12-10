import LinkMaker from "./link-maker";

export const dynamic = "force-dynamic";

export default function LiensPage() {
  return (
    <div className="app install">
      <header className="top">
        <div>
          <h1>Liens relais pour vos e-mails</h1>
          <p className="muted">
            Un bouton d&apos;e-mail qui ouvre une présentation HubSpot ne passe pas par le site : le Radar ne voit rien.
            Avec un lien relais, le clic passe d&apos;abord par le Radar, qui reconnaît la personne et apprend l&apos;adresse
            de son bureau, puis ouvre la présentation. Le destinataire ne voit aucune différence.
          </p>
        </div>
        <div className="top-right"><a href="/" className="nav-link">← Retour au Radar</a></div>
      </header>
      <LinkMaker />
    </div>
  );
}
