import { NextRequest, NextResponse } from "next/server";
import { getStore } from "@/lib/db";
import { STATUSES } from "@/lib/types";
import { hubspot, hubspotErrorMessage, pushRadar } from "@/lib/sync";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** État HubSpot d'une entreprise du Radar : liée (avec contacts) ou candidats possibles. */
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
      // Entreprise supprimée dans HubSpot : on oublie le lien
      await getStore().updateCompany(id, { hubspotId: null });
    }
    const candidates = await hs.searchCompanies(company.domain, company.name);
    return NextResponse.json({ state: "unlinked", mode: hs.mode, candidates, visitors });
  } catch (e) {
    return NextResponse.json({ state: "error", error: hubspotErrorMessage(e) });
  }
}

/** Actions : créer l'entreprise dans HubSpot, la lier à une fiche existante, ou délier. */
export async function POST(req: NextRequest, ctx: Ctx) {
  const { id } = await ctx.params;
  const hs = hubspot();
  if (!hs) return NextResponse.json({ error: "HubSpot n'est pas configuré (HUBSPOT_TOKEN)." }, { status: 400 });
  const store = getStore();
  const data = await store.getCompany(id);
  if (!data) return NextResponse.json({ error: "introuvable" }, { status: 404 });
  const body = (await req.json().catch(() => ({}))) as { action?: string; hubspotId?: string };
  const c = data.company;

  try {
    if (body.action === "unlink") {
      await store.updateCompany(id, { hubspotId: null });
      return NextResponse.json({ ok: true });
    }

    let hubspotId: string;
    let created = false;
    if (body.action === "link" && body.hubspotId) {
      const target = await hs.getCompany(body.hubspotId);
      if (!target) return NextResponse.json({ error: "Entreprise HubSpot introuvable." }, { status: 404 });
      hubspotId = target.id;
    } else if (body.action === "create") {
      // Pas de doublon : si le domaine existe déjà dans HubSpot, on lie au lieu de créer.
      const existing = c.domain ? (await hs.searchCompanies(c.domain, "")).find((x) => x.domain === c.domain) : undefined;
      if (existing) {
        hubspotId = existing.id;
      } else {
        hubspotId = (await hs.createCompany({ name: c.name, domain: c.domain, city: c.city, country: c.country })).id;
        created = true;
      }
    } else {
      return NextResponse.json({ error: "action inconnue" }, { status: 400 });
    }

    const updated = (await store.updateCompany(id, { hubspotId }))!;
    await pushRadar(updated, req);
    const label = STATUSES.find((s) => s.id === updated.status)?.label;
    await hs.addNote(
      hubspotId,
      `<p><strong>Radar prospects</strong> : ${created ? "entreprise créée" : "fiche liée"} depuis le Radar.</p>` +
        `<p>Score ${updated.score}/100 · ${updated.sessions} visite(s) · ${updated.pageviews} page(s) vue(s) · statut « ${label} ».</p>`,
    );
    return NextResponse.json({ ok: true, created, hubspotId });
  } catch (e) {
    return NextResponse.json({ error: hubspotErrorMessage(e) }, { status: 502 });
  }
}
