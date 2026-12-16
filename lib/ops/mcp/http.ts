import { NextRequest, NextResponse } from 'next/server'
import { supabaseUrl } from '@/lib/ops/supabase/env'
import { verifyMcpToken } from './auth'
import { RPC, handleRpc, messageSchema } from './protocol'

const hits = new Map<string, number[]>()

function limited(key: string, max: number): boolean {
  const now = Date.now()
  const recent = (hits.get(key) ?? []).filter((t) => now - t < 60_000)
  recent.push(now)
  hits.set(key, recent)
  if (hits.size > 500) hits.clear()
  return recent.length > max
}

export function publicOrigin(req: Request): string {
  const configured = process.env.MCP_PUBLIC_URL?.trim().replace(/\/+$/, '')
  return configured || new URL(req.url).origin
}

export const MCP_PATH = '/api/mcp'
export const resourceMetadataUrl = (origin: string) => `${origin}/.well-known/oauth-protected-resource${MCP_PATH}`

const noStore = { 'Cache-Control': 'no-store' }

function unauthorized(origin: string, description: string, status: 401 | 403 = 401) {
  const params = [`resource_metadata="${resourceMetadataUrl(origin)}"`]
  if (status === 401) params.unshift('realm="Frey Haustechnik"')
  return NextResponse.json(
    { error: status === 401 ? 'unauthorized' : 'forbidden', error_description: description },
    { status, headers: { ...noStore, 'WWW-Authenticate': `Bearer ${params.join(', ')}` } },
  )
}

/** Verhindert Aufrufe aus fremden Webseiten (DNS-Rebinding). Server-zu-Server-Aufrufe senden keinen Origin-Header. */
function originAllowed(req: NextRequest): boolean {
  const origin = req.headers.get('origin')
  if (!origin) return true
  const allowed = new Set(['https://chatgpt.com', 'https://chat.openai.com', publicOrigin(req)])
  for (const extra of (process.env.MCP_ALLOWED_ORIGINS ?? '').split(',')) if (extra.trim()) allowed.add(extra.trim())
  return allowed.has(origin)
}

export async function handleMcpPost(req: NextRequest): Promise<NextResponse> {
  const origin = publicOrigin(req)
  if (!originAllowed(req)) return NextResponse.json({ error: 'Origin nicht erlaubt.' }, { status: 403, headers: noStore })

  const match = /^Bearer\s+(.+)$/i.exec(req.headers.get('authorization') ?? '')
  if (!match) return unauthorized(origin, 'Anmeldung erforderlich.')
  const auth = await verifyMcpToken(match[1].trim())
  if (!auth.ok) {
    if (auth.status === 502) return NextResponse.json({ error: 'Anmeldedienst nicht erreichbar.' }, { status: 502, headers: noStore })
    return auth.status === 401
      ? unauthorized(origin, 'Token ungültig oder abgelaufen.')
      : unauthorized(origin, 'Dieses Konto hat keinen Zugriff auf die Betriebsplattform.', 403)
  }
  if (limited(auth.user.userId, 90)) return NextResponse.json({ error: 'Zu viele Anfragen.' }, { status: 429, headers: noStore })

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ jsonrpc: '2.0', id: null, error: { code: RPC.PARSE, message: 'Ungültiges JSON.' } }, { status: 400, headers: noStore })
  }
  const shape = messageSchema.safeParse(body)
  if (!shape.success) {
    return NextResponse.json({ jsonrpc: '2.0', id: null, error: { code: RPC.INVALID, message: 'Ungültige Anfrage.' } }, { status: 400, headers: noStore })
  }

  const ctx = { user: auth.user }
  if (Array.isArray(shape.data)) {
    const results = (await Promise.all(shape.data.map((m) => handleRpc(m, ctx)))).filter((r) => r !== null)
    return results.length === 0 ? new NextResponse(null, { status: 202, headers: noStore }) : NextResponse.json(results, { headers: noStore })
  }
  const result = await handleRpc(shape.data, ctx)
  return result === null ? new NextResponse(null, { status: 202, headers: noStore }) : NextResponse.json(result, { headers: noStore })
}

export function methodNotAllowed() {
  return new NextResponse(null, { status: 405, headers: { ...noStore, Allow: 'POST' } })
}

/** Metadaten für OAuth (RFC 9728): Der Anmeldeserver ist Supabase Auth. */
export function protectedResourceMetadata(origin: string) {
  return {
    resource: `${origin}${MCP_PATH}`,
    resource_name: 'Frey Haustechnik Betriebsplattform (nur lesend)',
    authorization_servers: [`${supabaseUrl()}/auth/v1`],
    bearer_methods_supported: ['header'],
    scopes_supported: ['openid', 'profile', 'email'],
  }
}
