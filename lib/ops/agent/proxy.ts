import { timingSafeEqual } from 'node:crypto'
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

export function keysMatch(provided: string | null, expected: string | undefined): boolean {
  if (!provided || !expected || expected.length < 32) return false
  const a = Buffer.from(provided)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

export function bearerToken(header: string | null): string | null {
  const match = /^Bearer\s+(.+)$/i.exec(header ?? '')
  return match ? match[1].trim() : null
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
