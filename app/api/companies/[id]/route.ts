import { NextRequest, NextResponse } from "next/server";
import { cleanPatch, getStore } from "@/lib/db";
import { STATUSES } from "@/lib/types";
import { hubspot, hubspotErrorMessage, pushRadar } from "@/lib/sync";

export const dynamic = "force-dynamic";

const label = (s: string) => STATUSES.find((x) => x.id === s)?.label ?? s;
const escape = (s: string) => s.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);

export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const data = await getStore().getCompany(id);
  if (!data) return NextResponse.json({ error: "introuvable" }, { status: 404 });
  return NextResponse.json(data);
}

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const store = getStore();
  const before = (await store.getCompany(id))?.company;
  if (!before) return NextResponse.json({ error: "introuvable" }, { status: 404 });

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const company = (await store.updateCompany(id, cleanPatch(body)))!;

  // Si l'entreprise est liée à HubSpot : mise à jour des champs Radar + note en cas de changement.
  let hubspotError: string | null = null;
  const hs = hubspot();
  if (hs && company.hubspotId) {
    try {
      await pushRadar(company, req);
      const lines: string[] = [];
      if (company.status !== before.status) lines.push(`Statut : ${label(before.status)} → <strong>${label(company.status)}</strong>`);
      if (company.notes.trim() && company.notes !== before.notes) lines.push(`Notes : ${escape(company.notes).replace(/\n/g, "<br>")}`);
      if (company.owner && company.owner !== before.owner) lines.push(`Suivi par : ${escape(company.owner)}`);
      if (lines.length) await hs.addNote(company.hubspotId, `<p><strong>Radar prospects</strong></p><p>${lines.join("<br>")}</p>`);
    } catch (e) {
      hubspotError = hubspotErrorMessage(e);
    }
  }
  return NextResponse.json({ company, hubspotError });
}
