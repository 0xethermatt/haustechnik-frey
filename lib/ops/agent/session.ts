import { supabaseAnonKey, supabaseUrl } from '@/lib/ops/supabase/env'

interface Cached {
  token: string
  expiresAt: number
}

let cached: Cached | null = null

export function agentConfigured(): boolean {
  return (process.env.AGENT_API_KEY ?? '').length >= 32 && !!process.env.AGENT_EMAIL && !!process.env.AGENT_PASSWORD
}

/** Meldet den KI-Agent-Benutzer an (Büro-Rolle, RLS gilt) und hält das Token im Speicher. */
export async function agentAccessToken(): Promise<string> {
  if (cached && cached.expiresAt - 60_000 > Date.now()) return cached.token
  const res = await fetch(`${supabaseUrl()}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: supabaseAnonKey(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: process.env.AGENT_EMAIL, password: process.env.AGENT_PASSWORD }),
    cache: 'no-store',
  })
  if (!res.ok) {
    cached = null
    throw new Error('AGENT_LOGIN_FAILED')
  }
  const body = (await res.json()) as { access_token: string; expires_in: number }
  cached = { token: body.access_token, expiresAt: Date.now() + body.expires_in * 1000 }
  return cached.token
}
