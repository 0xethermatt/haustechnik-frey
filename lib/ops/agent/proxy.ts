import { AGENT_READONLY_TABLES, AGENT_RPCS, AGENT_TABLES, DEFAULT_LIMIT, MAX_LIMIT } from './config'

export function isAgentTable(name: string): boolean {
  return (AGENT_TABLES as readonly string[]).includes(name)
}

export function isAgentRpc(name: string): boolean {
  return (AGENT_RPCS as readonly string[]).includes(name)
}

export function isReadonlyTable(name: string): boolean {
  return AGENT_READONLY_TABLES.includes(name)
}

/** Liest „Basic base64(E-Mail:Passwort)“ oder „Bearer E-Mail:Passwort“ (für Custom GPT Actions). */
export function parseBasicAuth(header: string | null): { email: string; password: string } | null {
  const match = /^(Basic|Bearer)\s+(.+)$/i.exec(header ?? '')
  if (!match) return null
  const raw = match[2].trim()
  const decoded = match[1].toLowerCase() === 'basic' ? Buffer.from(raw, 'base64').toString('utf8') : raw
  const i = decoded.indexOf(':')
  if (i < 1 || i === decoded.length - 1) return null
  return { email: decoded.slice(0, i).trim().toLowerCase(), password: decoded.slice(i + 1) }
}

const RESERVED = new Set(['select', 'order', 'limit', 'offset'])

/** Baut die PostgREST-Abfrage: freie Filter über „where“ (z. B. status=eq.offen&customer_id=eq.…), Limit gedeckelt. */
export function buildQuery(params: URLSearchParams): URLSearchParams {
  const out = new URLSearchParams()
  const add = (key: string, value: string) => {
    if (RESERVED.has(key)) {
      if (!out.has(key)) out.set(key, value)
    } else {
      out.append(key, value)
    }
  }
  for (const [key, value] of params) {
    if (key === 'where') {
      for (const [k, v] of new URLSearchParams(value)) add(k, v)
    } else if (key === 'id') {
      add('id', /^(eq|in)\./.test(value) ? value : `eq.${value}`)
    } else {
      add(key, value)
    }
  }
  const limit = Number.parseInt(out.get('limit') ?? '', 10)
  out.set('limit', String(Number.isFinite(limit) && limit > 0 ? Math.min(limit, MAX_LIMIT) : DEFAULT_LIMIT))
  return out
}

/** Änderungen nur gezielt: ohne Filter würde PATCH alle Zeilen treffen. */
export function hasRowFilter(query: URLSearchParams): boolean {
  for (const key of query.keys()) if (!RESERVED.has(key)) return true
  return false
}
