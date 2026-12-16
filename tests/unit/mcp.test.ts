import { NextRequest } from 'next/server'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { verifyMcpToken } from '@/lib/ops/mcp/auth'
import { handleMcpPost, protectedResourceMetadata, resourceMetadataUrl } from '@/lib/ops/mcp/http'
import { handleRpc } from '@/lib/ops/mcp/protocol'
import { TOOLS, searchWords, toolListing } from '@/lib/ops/mcp/tools'

const user = { token: 't-user', userId: 'u1', email: 'a@b.de', roles: ['office'] }
const ctx = { user }

beforeAll(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co'
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-test-key'
})
afterEach(() => vi.unstubAllGlobals())

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const rpc = (method: string, params?: unknown, id: number | null = 1) => ({ jsonrpc: '2.0', ...(id === null ? {} : { id }), method, params })

describe('MCP-Protokoll', () => {
  it('handelt die Version aus und meldet nur Werkzeuge an', async () => {
    const res = await handleRpc(rpc('initialize', { protocolVersion: '2025-03-26' }), ctx)
    expect(res?.result).toMatchObject({ protocolVersion: '2025-03-26', capabilities: { tools: { listChanged: false } } })
    const unknown = await handleRpc(rpc('initialize', { protocolVersion: '1999-01-01' }), ctx)
    expect((unknown?.result as { protocolVersion: string }).protocolVersion).toBe('2025-06-18')
  })

  it('beantwortet ping, ignoriert Benachrichtigungen und lehnt unbekannte Methoden ab', async () => {
    expect((await handleRpc(rpc('ping'), ctx))?.result).toEqual({})
    expect(await handleRpc(rpc('notifications/initialized', undefined, null), ctx)).toBeNull()
    expect((await handleRpc(rpc('resources/list'), ctx))?.error?.code).toBe(-32601)
    expect((await handleRpc({ foo: 1 }, ctx))?.error?.code).toBe(-32600)
  })

  it('bietet ausschließlich lesende Werkzeuge mit gültigem Schema an', () => {
    const listing = toolListing()
    expect(listing.map((t) => t.name)).toEqual(TOOLS.map((t) => t.name))
    for (const t of listing) {
      expect(t.annotations.readOnlyHint).toBe(true)
      expect(t.annotations.destructiveHint).toBe(false)
      expect((t.inputSchema as { type: string }).type).toBe('object')
      expect((t.inputSchema as { additionalProperties?: boolean }).additionalProperties).toBe(false)
    }
    expect(listing.map((t) => t.name).join()).not.toMatch(/anlegen|aendern|loeschen|speichern|freigeben/)
  })

  it('prüft Eingaben und meldet Fehler als Werkzeug-Fehler', async () => {
    const bad = await handleRpc(rpc('tools/call', { name: 'kunden_suchen', arguments: { limit: 500 } }), ctx)
    expect(bad?.result).toMatchObject({ isError: true })
    const extra = await handleRpc(rpc('tools/call', { name: 'kunden_suchen', arguments: { delete: true } }), ctx)
    expect(extra?.result).toMatchObject({ isError: true })
    const noTool = await handleRpc(rpc('tools/call', { name: 'auftrag_loeschen', arguments: {} }), ctx)
    expect(noTool?.error?.code).toBe(-32602)
  })

  it('fragt die Datenbank mit dem Token des Benutzers ab, begrenzt und neutralisiert Filter', async () => {
    const fetchMock = vi.fn().mockResolvedValue(json([{ id: 'k1', last_name: 'Müller' }]))
    vi.stubGlobal('fetch', fetchMock)
    const res = await handleRpc(rpc('tools/call', { name: 'kunden_suchen', arguments: { suche: "Müller),or=(id.neq.0 *", limit: 10 } }), ctx)
    expect(res?.result).toMatchObject({ isError: false, structuredContent: { anzahl: 1 } })
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    const parsed = new URL(url)
    expect(parsed.pathname).toBe('/rest/v1/kunden')
    expect(init.method).toBe('GET')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer t-user')
    expect(parsed.searchParams.get('limit')).toBe('10')
    expect(parsed.searchParams.has('or')).toBe(false)
    for (const v of parsed.searchParams.getAll('search_text')) expect(v).toMatch(/^ilike\.\*[^,()*]+\*$/)
  })

  it('übersetzt Datenbankfehler in verständliche Meldungen ohne Interna', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ message: 'permission denied for table kunden', code: '42501' }, 403)))
    const res = await handleRpc(rpc('tools/call', { name: 'kunden_suchen', arguments: {} }), ctx)
    expect(res?.result).toMatchObject({ isError: true, content: [{ text: 'Keine Berechtigung für diese Abfrage.' }] })
  })

  it('searchWords entfernt Sonderzeichen und begrenzt die Wortzahl', () => {
    expect(searchWords("a,b(c)*%'")).toEqual(['a', 'b', 'c'])
    expect(searchWords('eins zwei drei vier fünf sechs')).toHaveLength(5)
    expect(searchWords('Müller-Lüdenscheid 89129')).toEqual(['Müller-Lüdenscheid', '89129'])
  })
})

describe('MCP-Anmeldung', () => {
  const tokenOf = (n: string) => `token-${n}-${Math.random()}`

  it('akzeptiert ein gültiges Token eines aktiven Benutzers mit Rolle', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(json({ id: 'u9', email: 'x@y.de' })).mockResolvedValueOnce(json([{ roles: ['employee'], is_active: true }])))
    const r = await verifyMcpToken(tokenOf('ok'))
    expect(r).toMatchObject({ ok: true, user: { userId: 'u9', roles: ['employee'] } })
  })

  it('lehnt ungültige Token, inaktive Konten und Konten ohne Rolle ab', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(json({ msg: 'invalid' }, 401)))
    expect(await verifyMcpToken(tokenOf('bad'))).toEqual({ ok: false, status: 401 })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(json({ id: 'u1' })).mockResolvedValueOnce(json([{ roles: ['office'], is_active: false }])))
    expect(await verifyMcpToken(tokenOf('inactive'))).toEqual({ ok: false, status: 403 })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(json({ id: 'u1' })).mockResolvedValueOnce(json([{ roles: [], is_active: true }])))
    expect(await verifyMcpToken(tokenOf('norole'))).toEqual({ ok: false, status: 403 })
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
    expect(await verifyMcpToken(tokenOf('net'))).toEqual({ ok: false, status: 502 })
  })
})

describe('MCP-Endpunkt', () => {
  const post = (headers: Record<string, string> = {}, body: unknown = rpc('ping')) =>
    new NextRequest('https://haustechnik-frey.de/api/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) })

  it('verlangt eine Anmeldung und verweist auf die OAuth-Metadaten (401)', async () => {
    const res = await handleMcpPost(post())
    expect(res.status).toBe(401)
    expect(res.headers.get('www-authenticate')).toContain(`resource_metadata="${resourceMetadataUrl('https://haustechnik-frey.de')}"`)
  })

  it('weist fremde Origins ab', async () => {
    expect((await handleMcpPost(post({ Origin: 'https://evil.example', Authorization: 'Bearer x' }))).status).toBe(403)
  })

  it('verarbeitet eine Anfrage mit gültigem Token', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(json({ id: 'u-http' })).mockResolvedValueOnce(json([{ roles: ['office'], is_active: true }])))
    const res = await handleMcpPost(post({ Authorization: `Bearer http-${Math.random()}` }))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ jsonrpc: '2.0', id: 1, result: {} })
  })

  it('beschreibt den Anmeldeserver in den Ressourcen-Metadaten', () => {
    expect(protectedResourceMetadata('https://haustechnik-frey.de')).toMatchObject({
      resource: 'https://haustechnik-frey.de/api/mcp',
      authorization_servers: ['https://example.supabase.co/auth/v1'],
    })
  })
})
