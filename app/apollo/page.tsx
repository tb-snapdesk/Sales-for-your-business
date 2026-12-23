import Nav from "@/app/nav";
import ApolloSearch from "./apollo-search";

export const dynamic = "force-dynamic";

export default function ApolloPage() {
  return (
    <div className="app install">
      <Nav />
      <header className="top">
        <div>
          <h1>Recherche Apollo</h1>
          <p className="muted">
            Uniquement quand vous le décidez : trouver les décideurs des entreprises qui ont visité le site.
            La recherche est gratuite ; seuls les e-mails que vous choisissez de révéler consomment des crédits Apollo.
          </p>
        </div>
      </header>
      <ApolloSearch />
    </div>
  );
}
