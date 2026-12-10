import { NextRequest, NextResponse } from "next/server";
import { cleanPatch, companyProof, getStore } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const data = await getStore().getCompany(id);
  if (!data) return NextResponse.json({ error: "introuvable" }, { status: 404 });
  return NextResponse.json({ ...data, ...(data.company.isIsp ? {} : await companyProof(id)) });
}

/** Statut, commercial, notes… : enregistrés uniquement dans le Radar (jamais dans HubSpot). */
export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const company = await getStore().updateCompany(id, cleanPatch(body));
  if (!company) return NextResponse.json({ error: "introuvable" }, { status: 404 });
  return NextResponse.json({ company });
}
