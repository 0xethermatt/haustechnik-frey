import { createHash } from 'node:crypto'
import { supabaseAnonKey, supabaseUrl } from '@/lib/ops/supabase/env'

export interface McpUser {
  token: string
  userId: string
  email: string | null
  roles: string[]
}

export type McpAuthResult = { ok: true; user: McpUser } | { ok: false; status: 401 | 403 | 502 }

const cache = new Map<string, { user: McpUser; until: number }>()
const TTL_MS = 60_000

/**
 * Prüft ein von Supabase Auth ausgestelltes Zugriffstoken (OAuth 2.1) und das Benutzerprofil.
 * Alle Datenabfragen laufen anschließend mit genau diesem Token: Rollen, Zeilenrechte und Prüfregeln der Datenbank gelten.
 */
export async function verifyMcpToken(token: string): Promise<McpAuthResult> {
  const key = createHash('sha256').update(token).digest('hex')
  const hit = cache.get(key)
  if (hit && hit.until > Date.now()) return { ok: true, user: hit.user }

  const headers = { apikey: supabaseAnonKey(), Authorization: `Bearer ${token}` }
  let userRes: Response
  try {
    userRes = await fetch(`${supabaseUrl()}/auth/v1/user`, { headers, cache: 'no-store' })
  } catch {
    return { ok: false, status: 502 }
  }
  if (userRes.status === 401 || userRes.status === 403) return { ok: false, status: 401 }
  if (!userRes.ok) return { ok: false, status: 502 }
  const authUser = (await userRes.json()) as { id?: string; email?: string }
  if (!authUser.id) return { ok: false, status: 401 }

  let profileRes: Response
  try {
    profileRes = await fetch(
      `${supabaseUrl()}/rest/v1/benutzerprofile?select=roles,is_active&id=eq.${encodeURIComponent(authUser.id)}`,
      { headers, cache: 'no-store' },
    )
  } catch {
    return { ok: false, status: 502 }
  }
  if (!profileRes.ok) return { ok: false, status: 403 }
  const [profile] = (await profileRes.json()) as { roles: string[]; is_active: boolean }[]
  if (!profile || !profile.is_active || profile.roles.length === 0) return { ok: false, status: 403 }

  const user: McpUser = { token, userId: authUser.id, email: authUser.email ?? null, roles: profile.roles }
  if (cache.size > 200) cache.clear()
  cache.set(key, { user, until: Date.now() + TTL_MS })
  return { ok: true, user }
}
