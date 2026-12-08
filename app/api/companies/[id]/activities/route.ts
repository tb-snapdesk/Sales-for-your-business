import { NextRequest, NextResponse } from "next/server";
import { cleanActivity, getStore } from "@/lib/db";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

/** Suivi des échanges et relances d'une entreprise (stockés dans le Radar uniquement). */
export async function GET(_req: NextRequest, ctx: Ctx) {
  const { id } = await ctx.params;
  return NextResponse.json({ activities: await getStore().listActivities(id) });
}

export async function POST(req: NextRequest, ctx: Ctx) {
  const { id } = await ctx.params;
  const store = getStore();
  if (!(await store.getCompany(id))) return NextResponse.json({ error: "Entreprise introuvable" }, { status: 404 });
  const input = cleanActivity((await req.json().catch(() => ({}))) as Record<string, unknown>);
  if (!input) return NextResponse.json({ error: "Indiquez un type et un texte, ou une date de relance." }, { status: 400 });
  const activity = await store.createActivity(id, input);
  return NextResponse.json({ activity }, { status: 201 });
}
