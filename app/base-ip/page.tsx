import Nav from "@/app/nav";
import IpBase from "./ip-base";

export const dynamic = "force-dynamic";

export default function BaseIpPage() {
  return (
    <div className="app install">
      <Nav />
      <header className="top">
        <div>
          <h1>Base IP</h1>
          <p className="muted">
            Ce que Snap Lead sait des adresses IP, à partir de sources publiques gratuites. Chaque visite passe par plusieurs
            étapes : nature du réseau (téléphone, serveur, VPN : on s&apos;arrête), IP déjà apprise, registre RIPE, DNS inverse.
          </p>
        </div>
      </header>
      <IpBase />
    </div>
  );
}
