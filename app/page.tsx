import Dashboard from "./dashboard";

export const dynamic = "force-dynamic";

export default function Page() {
  return <Dashboard hubspotPortalId={process.env.NEXT_PUBLIC_HUBSPOT_PORTAL_ID || ""} />;
}
