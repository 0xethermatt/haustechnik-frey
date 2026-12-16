import { createHash } from 'node:crypto'
import { supabaseAnonKey, supabaseUrl } from '@/lib/ops/supabase/env'

/** Name, den der Agent-Benutzer in der Plattform tragen muss. Normale Konten können die Schnittstelle nicht nutzen. */
export const AGENT_DISPLAY_NAME = 'KI-Agent'

interface Cached {
  token: string
  expiresAt: number
}

const cache = new Map<string, Cached>()

export type AgentLogin = { ok: true; token: string } | { ok: false; reason: 'invalid' | 'not_agent' | 'unavailable' }

/** Meldet den Agent-Benutzer an (RLS gilt) und hält das Token kurz im Speicher. */
export async function agentLogin(email: string, password: string): Promise<AgentLogin> {
  const cacheKey = createHash('sha256').update(`${email}\n${password}`).digest('hex')
  const hit = cache.get(cacheKey)
  if (hit && hit.expiresAt - 60_000 > Date.now()) return { ok: true, token: hit.token }

  let res: Response
  try {
    res = await fetch(`${supabaseUrl()}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: { apikey: supabaseAnonKey(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
      cache: 'no-store',
    })
  } catch {
    return { ok: false, reason: 'unavailable' }
  }
  if (!res.ok) return { ok: false, reason: res.status === 400 || res.status === 401 ? 'invalid' : 'unavailable' }
  const body = (await res.json()) as { access_token: string; expires_in: number; user: { id: string } }

  const profileRes = await fetch(`${supabaseUrl()}/rest/v1/benutzerprofile?select=display_name,roles,is_active&id=eq.${encodeURIComponent(body.user.id)}`, {
    headers: { apikey: supabaseAnonKey(), Authorization: `Bearer ${body.access_token}` },
    cache: 'no-store',
  })
  const [profile] = profileRes.ok ? ((await profileRes.json()) as { display_name: string | null; roles: string[]; is_active: boolean }[]) : []
  if (!profile || !profile.is_active || profile.display_name?.trim() !== AGENT_DISPLAY_NAME || !profile.roles.includes('office')) {
    return { ok: false, reason: 'not_agent' }
  }

  if (cache.size > 20) cache.clear()
  cache.set(cacheKey, { token: body.access_token, expiresAt: Date.now() + Math.min(body.expires_in * 1000, 5 * 60_000) + 60_000 })
  return { ok: true, token: body.access_token }
}
