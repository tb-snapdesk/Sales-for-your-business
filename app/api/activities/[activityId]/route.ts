import { NextRequest, NextResponse } from "next/server";
import { getStore } from "@/lib/db";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ activityId: string }> };

/** Marquer une relance comme faite (ou non). */
export async function PATCH(req: NextRequest, ctx: Ctx) {
  const { activityId } = await ctx.params;
  const body = (await req.json().catch(() => ({}))) as { done?: unknown };
  const activity = await getStore().updateActivity(activityId, { done: typeof body.done === "boolean" ? body.done : undefined });
  if (!activity) return NextResponse.json({ error: "Élément introuvable" }, { status: 404 });
  return NextResponse.json({ activity });
}

export async function DELETE(_req: NextRequest, ctx: Ctx) {
  const { activityId } = await ctx.params;
  const ok = await getStore().deleteActivity(activityId);
  return ok ? NextResponse.json({ ok }) : NextResponse.json({ error: "Élément introuvable" }, { status: 404 });
}
