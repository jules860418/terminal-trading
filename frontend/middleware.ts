import { NextRequest, NextResponse } from "next/server";

/** Protection par mot de passe quand le terminal est en ligne.
 *  Active seulement si APP_PASSWORD est défini (jamais en local avec start.bat).
 *  Le navigateur demande identifiant + mot de passe une fois, puis s'en souvient. */
export function middleware(req: NextRequest) {
  const password = process.env.APP_PASSWORD;
  if (!password) return NextResponse.next();
  const user = process.env.APP_USER || "jules";
  const header = req.headers.get("authorization") || "";
  if (header.startsWith("Basic ")) {
    try {
      const decoded = atob(header.slice(6));
      const i = decoded.indexOf(":");
      if (i >= 0 && decoded.slice(0, i) === user && decoded.slice(i + 1) === password) return NextResponse.next();
    } catch {}
  }
  return new NextResponse("Accès protégé", {
    status: 401,
    headers: { "WWW-Authenticate": 'Basic realm="Terminal Trading", charset="UTF-8"' },
  });
}

// /api/health reste public : l'hébergeur l'utilise pour vérifier que le site tourne (ne renvoie que "ok").
export const config = { matcher: "/((?!api/health$).*)" };
