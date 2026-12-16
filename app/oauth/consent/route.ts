import { NextResponse } from 'next/server'

/** Supabase hängt den Zustimmungspfad ggf. ohne /intern an die Site URL – hier auf die echte Seite weiterleiten. */
export function GET(req: Request) {
  const url = new URL(req.url)
  return NextResponse.redirect(new URL(`/intern/oauth/consent${url.search}`, url.origin), 307)
}
