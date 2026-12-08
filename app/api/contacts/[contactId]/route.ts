import { NextRequest, NextResponse } from "next/server";
import { cleanContact, getStore } from "@/lib/db";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ contactId: string }> };

export async function PATCH(req: NextRequest, ctx: Ctx) {
  const { contactId } = await ctx.params;
  const input = cleanContact((await req.json().catch(() => ({}))) as Record<string, unknown>);
  const contact = await getStore().updateContact(contactId, input);
  if (!contact) return NextResponse.json({ error: "Contact introuvable" }, { status: 404 });
  return NextResponse.json({ contact });
}

export async function DELETE(_req: NextRequest, ctx: Ctx) {
  const { contactId } = await ctx.params;
  const ok = await getStore().deleteContact(contactId);
  return ok ? NextResponse.json({ ok }) : NextResponse.json({ error: "Contact introuvable" }, { status: 404 });
}
