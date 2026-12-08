import { NextRequest, NextResponse } from "next/server";
import { getStore } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const includeIsp = req.nextUrl.searchParams.get("isp") === "1";
  const store = getStore();
  const companies = await store.listCompanies({ includeIsp });
  return NextResponse.json({ mode: store.mode, companies });
}
