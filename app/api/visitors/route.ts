import { after } from "next/server";
import { getStore } from "@/lib/db";
import { leadfeederConfigured, syncLeadfeederIfStale } from "@/lib/leadfeeder";

export const dynamic = "force-dynamic";

export async function GET() {
  const store = getStore();
  // Leadfeeder branché : synchronisation en arrière-plan (au plus toutes les 30 min).
  if (leadfeederConfigured()) after(syncLeadfeederIfStale);
  return Response.json({ visitors: await store.listVisitors(), mode: store.mode, leadfeeder: leadfeederConfigured() });
}
