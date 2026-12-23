import Nav from "@/app/nav";
import SnapLead from "./snap-lead";

export const dynamic = "force-dynamic";
export const metadata = { title: "Snap Lead · Snapdesk" };

export default function SnapLeadPage() {
  return (
    <div className="app">
      <Nav />
      <SnapLead />
    </div>
  );
}
