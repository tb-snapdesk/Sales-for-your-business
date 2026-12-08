import { getStore } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET() {
  const store = getStore();
  return Response.json({ visitors: await store.listVisitors(), mode: store.mode });
}
