import { NextRequest, NextResponse } from 'next/server'
import { supabaseAnonKey, supabaseUrl } from '@/lib/ops/supabase/env'
import { MAX_BATCH } from './config'
import { bearerToken, keysMatch } from './proxy'
import { agentAccessToken, agentConfigured } from './session'

const hits = new Map<string, number[]>()

function rateLimited(ip: string): boolean {
  const now = Date.now()
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < 60_000)
  recent.push(now)
  hits.set(ip, recent)
  return recent.length > 120
}

const json = (body: unknown, status: number) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } })

/** Prüft den API-Schlüssel; liefert eine Fehlerantwort oder null. */
export function authorizeAgent(req: NextRequest): NextResponse | null {
  if (!agentConfigured()) return json({ error: 'Agent-Zugang ist nicht eingerichtet.' }, 503)
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown'
  if (rateLimited(ip)) return json({ error: 'Zu viele Anfragen.' }, 429)
  if (!keysMatch(bearerToken(req.headers.get('authorization')), process.env.AGENT_API_KEY)) {
    return json({ error: 'Nicht autorisiert.' }, 401)
  }
  return null
}

export async function readJsonBody(req: NextRequest): Promise<{ ok: true; body: unknown } | { ok: false; res: NextResponse }> {
  try {
    const body = await req.json()
    if (Array.isArray(body) && body.length > MAX_BATCH) {
      return { ok: false, res: json({ error: `Höchstens ${MAX_BATCH} Einträge pro Anfrage.` }, 400) }
    }
    return { ok: true, body }
  } catch {
    return { ok: false, res: json({ error: 'Ungültiger JSON-Inhalt.' }, 400) }
  }
}

/** Reicht die Anfrage mit dem Agent-Token an die Datenbank weiter. Zeilenrechte und Prüfregeln gelten wie im Büro. */
export async function forwardToDatabase(path: string, query: URLSearchParams, method: 'GET' | 'POST' | 'PATCH', body?: unknown) {
  let token: string
  try {
    token = await agentAccessToken()
  } catch {
    return json({ error: 'Anmeldung des Agent-Benutzers fehlgeschlagen.' }, 502)
  }
  const qs = query.toString()
  const res = await fetch(`${supabaseUrl()}/rest/v1/${path}${qs ? `?${qs}` : ''}`, {
    method,
    headers: {
      apikey: supabaseAnonKey(),
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Prefer: 'return=representation',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store',
  })
  const text = await res.text()
  return new NextResponse(text || null, {
    status: res.status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  })
}

export { json as agentJson }
