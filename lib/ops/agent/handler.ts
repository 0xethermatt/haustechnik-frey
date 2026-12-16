import { NextRequest, NextResponse } from 'next/server'
import { supabaseAnonKey, supabaseUrl } from '@/lib/ops/supabase/env'
import { MAX_BATCH } from './config'
import { parseBasicAuth } from './proxy'
import { AGENT_DISPLAY_NAME, agentLogin } from './session'

const hits = new Map<string, number[]>()
const failures = new Map<string, number[]>()

function within(store: Map<string, number[]>, ip: string, max: number, record: boolean): boolean {
  const now = Date.now()
  const recent = (store.get(ip) ?? []).filter((t) => now - t < 60_000)
  if (record) recent.push(now)
  store.set(ip, recent)
  return recent.length > max
}

const json = (body: unknown, status: number) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } })

/** Anmeldung per Basic-Auth (E-Mail und Passwort des Benutzers „KI-Agent“). Liefert das Token oder eine Fehlerantwort. */
export async function authorizeAgent(req: NextRequest): Promise<{ token: string } | NextResponse> {
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown'
  if (within(hits, ip, 120, true) || within(failures, ip, 10, false)) return json({ error: 'Zu viele Anfragen.' }, 429)
  const credentials = parseBasicAuth(req.headers.get('authorization'))
  if (!credentials) return json({ error: 'Nicht autorisiert.' }, 401)
  const login = await agentLogin(credentials.email, credentials.password)
  if (login.ok) return { token: login.token }
  if (login.reason === 'unavailable') return json({ error: 'Anmeldung derzeit nicht möglich.' }, 502)
  within(failures, ip, 10, true)
  return login.reason === 'not_agent'
    ? json({ error: `Dieses Konto ist kein Agent-Zugang (Name „${AGENT_DISPLAY_NAME}“, Rolle Büro).` }, 403)
    : json({ error: 'Nicht autorisiert.' }, 401)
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

/** Ergebnis einer Datenbankabfrage mit dem Token eines Benutzers (RLS und Prüfregeln gelten). */
export interface DatabaseResult {
  status: number
  body: string
}

export async function queryDatabase(
  token: string,
  path: string,
  query: URLSearchParams,
  method: 'GET' | 'POST' | 'PATCH',
  body?: unknown,
): Promise<DatabaseResult> {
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
  return { status: res.status, body: await res.text() }
}

/** Reicht die Anfrage mit dem Agent-Token an die Datenbank weiter. Zeilenrechte und Prüfregeln gelten wie im Büro. */
export async function forwardToDatabase(token: string, path: string, query: URLSearchParams, method: 'GET' | 'POST' | 'PATCH', body?: unknown) {
  const res = await queryDatabase(token, path, query, method, body)
  return new NextResponse(res.body || null, {
    status: res.status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  })
}

export { json as agentJson }
