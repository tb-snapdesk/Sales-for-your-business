import { NextRequest, NextResponse } from "next/server";

/**
 * Protège le tableau de bord par un mot de passe (DASHBOARD_PASSWORD).
 * Le tag (/tag.js) et la collecte (/api/collect) restent publics.
 */
export function proxy(req: NextRequest) {
  const password = process.env.DASHBOARD_PASSWORD;
  if (!password) return NextResponse.next();

  const auth = req.headers.get("authorization") || "";
  const [scheme, encoded] = auth.split(" ");
  if (scheme === "Basic" && encoded) {
    const decoded = atob(encoded);
    if (decoded.slice(decoded.indexOf(":") + 1) === password) return NextResponse.next();
  }
  return new NextResponse("Authentification requise", {
    status: 401,
    headers: { "WWW-Authenticate": 'Basic realm="Radar prospects"' },
  });
}

export const config = {
  matcher: ["/((?!r$|r\\?|api/collect|api/mailjet|tag\\.js|demo\\.html|_next/static|favicon).*)"],
};
