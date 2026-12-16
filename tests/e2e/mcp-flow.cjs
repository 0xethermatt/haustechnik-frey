const crypto = require('crypto')
const { chromium } = require('playwright')
// Prüft den kompletten Ablauf wie ChatGPT: Client-Registrierung (DCR), Anmeldung, Zustimmung, Token, MCP-Abfragen.
// Voraussetzung: lokales Supabase mit aktiviertem OAuth-Server (supabase/config.jsonc) und `npm run dev` auf Port 3000.
// Aufruf: npm run test:mcp   (optional E2E_EMAIL / E2E_PASSWORD, E2E_BASE_URL, E2E_SUPABASE_URL)
const REPO = process.cwd()
const SB = process.env.E2E_SUPABASE_URL || 'http://127.0.0.1:54321'
const APP = process.env.E2E_BASE_URL || 'http://localhost:3000'
const REDIRECT = 'http://localhost:9999/callback'
let fails = 0
const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if (!c) fails++ }
const b64 = (b) => b.toString('base64url')

;(async () => {
  const email = process.env.E2E_EMAIL || 'sabine.frey@frey-demo.test', password = process.env.E2E_PASSWORD || 'Frey-Demo-2026!'
  // 1) Dynamische Client-Registrierung
  const reg = await fetch(`${SB}/auth/v1/oauth/clients/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_name: 'ChatGPT (Test)', redirect_uris: [REDIRECT], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' }) })
  const client = await reg.json()
  ok(reg.status < 300 && client.client_id, `Client-Registrierung (DCR) ${reg.status}`)
  // 2) Autorisierung mit PKCE
  const verifier = b64(crypto.randomBytes(32)), challenge = b64(crypto.createHash('sha256').update(verifier).digest())
  const state = b64(crypto.randomBytes(8))
  const url = `${SB}/auth/v1/oauth/authorize?` + new URLSearchParams({ response_type: 'code', client_id: client.client_id, redirect_uri: REDIRECT, scope: process.env.SCOPE ?? 'openid profile email', code_challenge: challenge, code_challenge_method: 'S256', state, resource: `${APP}/api/mcp` })
  const browser = await chromium.launch()
  const page = await (await browser.newContext()).newPage()
  let code = null
  await page.route('http://localhost:9999/**', (route) => { const u = new URL(route.request().url()); code = u.searchParams.get('code'); ok(u.searchParams.get('state') === state, 'state stimmt'); route.fulfill({ status: 200, body: 'ok' }) })
  await page.goto(url)
  await page.waitForURL(/\/intern\/login/, { timeout: 20000 })
  ok(decodeURIComponent(page.url()).includes('/intern/oauth/consent?authorization_id='), 'Nicht angemeldet: Login mit Rücksprung zur Zustimmung')
  await page.getByLabel('E-Mail').fill(email); await page.getByLabel('Passwort').fill(password)
  await page.getByRole('button', { name: 'Anmelden' }).click()
  await page.getByRole('heading', { name: 'Zugriff erlauben?' }).waitFor({ timeout: 20000 })
  ok(await page.getByText('ChatGPT (Test)').first().isVisible(), 'Zustimmungsseite zeigt die Anwendung')
  await page.screenshot({ path: '/tmp/mcp-consent.png' })
  await page.getByRole('button', { name: 'Erlauben' }).click()
  await page.waitForTimeout(2500)
  ok(!!code, 'Autorisierungscode erhalten')
  await browser.close()
  // 3) Token
  const tok = await fetch(`${SB}/auth/v1/oauth/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT, client_id: client.client_id, code_verifier: verifier }) })
  const t = await tok.json()
  ok(tok.status === 200 && t.access_token, `Token-Austausch ${tok.status} (Refresh-Token: ${!!t.refresh_token})`)
  // 4) MCP mit dem offiziellen SDK-Client
  const { Client } = await import(`${REPO}/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js`)
  const { StreamableHTTPClientTransport } = await import(`${REPO}/node_modules/@modelcontextprotocol/sdk/dist/esm/client/streamableHttp.js`)
  const transport = new StreamableHTTPClientTransport(new URL(`${APP}/api/mcp`), { requestInit: { headers: { Authorization: `Bearer ${t.access_token}` } } })
  const mcp = new Client({ name: 'test', version: '1.0.0' })
  await mcp.connect(transport)
  ok(true, 'MCP initialize erfolgreich: ' + JSON.stringify(mcp.getServerVersion()))
  const tools = await mcp.listTools()
  ok(tools.tools.length >= 8 && tools.tools.every((x) => x.annotations?.readOnlyHint === true), `Werkzeuge: ${tools.tools.map((x) => x.name).join(', ')}`)
  const call = async (name, args) => { const r = await mcp.callTool({ name, arguments: args }); return { err: r.isError, data: r.structuredContent, text: r.content?.[0]?.text } }
  let r = await call('kunden_suchen', { suche: 'Müller', limit: 3 }); ok(!r.err && r.data.anzahl >= 1, `kunden_suchen: ${r.data?.anzahl} Treffer`)
  const kid = r.data.daten[0].id
  r = await call('kunde_abrufen', { id: kid }); ok(!r.err && r.data.kunde.id === kid, 'kunde_abrufen')
  r = await call('auftraege_suchen', { limit: 5 }); ok(!r.err && r.data.anzahl >= 1, `auftraege_suchen: ${r.data?.anzahl}`)
  const jid = r.data.daten[0].id
  r = await call('auftrag_abrufen', { id: jid }); ok(!r.err && r.data.auftrag.id === jid, 'auftrag_abrufen')
  r = await call('arbeitsberichte_suchen', { status: 'eingereicht', limit: 5 }); ok(!r.err, `arbeitsberichte_suchen: ${r.data?.anzahl}`)
  const rep = (await call('arbeitsberichte_suchen', { limit: 5 })).data.daten[0]
  r = await call('arbeitsbericht_abrufen', { id: rep.id }); ok(!r.err && r.data.bericht.id === rep.id, `arbeitsbericht_abrufen: ${r.data?.taetigkeiten?.length} Tätigkeiten, ${r.data?.material?.length} Material, ${r.data?.arbeitszeiten?.length} Zeiten`)
  r = await call('material_suchen', { limit: 5 }); ok(!r.err, `material_suchen: ${r.data?.anzahl}`)
  r = await call('zeiteintraege_suchen', { limit: 5, datum_ab: '2026-01-01' }); ok(!r.err, `zeiteintraege_suchen: ${r.data?.anzahl}, Summe ${r.data?.summe_minuten_dieser_seite}`)
  r = await call('arbeitstage_suchen', { limit: 5 }); ok(!r.err, `arbeitstage_suchen: ${r.data?.anzahl}`)
  r = await call('mitarbeiter_liste', {}); ok(!r.err && r.data.anzahl >= 1, `mitarbeiter_liste: ${r.data?.anzahl}`)
  r = await call('kunden_suchen', { suche: "x'),or=(id.neq.0" , limit: 3 }); ok(!r.err, 'Sonderzeichen in der Suche werden neutralisiert')
  r = await call('kunden_suchen', { limit: 500 }); ok(r.err && /Ungültige Eingabe/.test(r.text), 'Eingabevalidierung (limit 500) abgelehnt')
  r = await call('kunde_abrufen', { id: '00000000-0000-4000-8000-000000000000' }); ok(r.err, 'Unbekannte ID: sauberer Fehler')
  await mcp.close()
  process.exit(fails ? 1 : 0)
})().catch((e) => { console.error('FEHLER', e); process.exit(2) })
