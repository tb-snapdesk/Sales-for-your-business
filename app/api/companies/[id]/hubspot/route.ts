import { NextRequest, NextResponse } from "next/server";
import { getStore } from "@/lib/db";
import { hubspot, hubspotErrorMessage } from "@/lib/hubspot-server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** Ce que HubSpot sait de cette entreprise (lecture seule) : fiche liée avec ses contacts, ou fiches candidates. */
export async function GET(_req: NextRequest, ctx: Ctx) {
  const { id } = await ctx.params;
  const hs = hubspot();
  if (!hs) return NextResponse.json({ state: "not_configured" });
  const data = await getStore().getCompany(id);
  if (!data) return NextResponse.json({ error: "introuvable" }, { status: 404 });
  const { company, pageviews } = data;

  try {
    // Visiteurs reconnus grâce au cookie hubspotutk (uniquement s'ils ont accepté les cookies)
    const utks = [...new Set(pageviews.map((p) => p.hubspotutk).filter((u): u is string => !!u))].slice(0, 5);
    const visitors = (await Promise.all(utks.map((u) => hs.contactByUtk(u)))).filter((v) => v !== null);

    if (company.hubspotId) {
      const linked = await hs.getCompany(company.hubspotId);
      if (linked) {
        const contacts = await hs.companyContacts(linked.id);
        return NextResponse.json({ state: "linked", mode: hs.mode, company: linked, contacts, visitors });
      }
      // Fiche supprimée dans HubSpot : on oublie le lien (dans le Radar uniquement)
      await getStore().updateCompany(id, { hubspotId: null });
    }
    const candidates = await hs.searchCompanies(company.domain, company.name);
    return NextResponse.json({ state: "unlinked", mode: hs.mode, candidates, visitors });
  } catch (e) {
    return NextResponse.json({ state: "error", error: hubspotErrorMessage(e) });
  }
}

/**
 * Lier / délier une fiche HubSpot. Le lien est enregistré uniquement dans le Radar :
 * rien n'est écrit dans HubSpot.
 */
export async function POST(req: NextRequest, ctx: Ctx) {
  const { id } = await ctx.params;
  const hs = hubspot();
  if (!hs) return NextResponse.json({ error: "HubSpot n'est pas configuré (HUBSPOT_TOKEN)." }, { status: 400 });
  const store = getStore();
  if (!(await store.getCompany(id))) return NextResponse.json({ error: "introuvable" }, { status: 404 });
  const body = (await req.json().catch(() => ({}))) as { action?: string; hubspotId?: string };

  try {
    if (body.action === "unlink") {
      await store.updateCompany(id, { hubspotId: null });
      return NextResponse.json({ ok: true });
    }
    if (body.action === "link" && body.hubspotId) {
      const target = await hs.getCompany(body.hubspotId);
      if (!target) return NextResponse.json({ error: "Fiche HubSpot introuvable." }, { status: 404 });
      await store.updateCompany(id, { hubspotId: target.id });
      return NextResponse.json({ ok: true });
    }
    return NextResponse.json({ error: "action inconnue" }, { status: 400 });
  } catch (e) {
    return NextResponse.json({ error: hubspotErrorMessage(e) }, { status: 502 });
  }
}
