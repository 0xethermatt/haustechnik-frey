import { NextResponse } from 'next/server'
import { agentOpenApi } from '@/lib/ops/agent/openapi'

export const dynamic = 'force-dynamic'

/** Öffentlich lesbar, enthält nur die Beschreibung der Schnittstelle (keine Daten, keine Schlüssel). */
export function GET(req: Request) {
  const { origin } = new URL(req.url)
  return NextResponse.json(agentOpenApi(origin))
}
