import { describe, expect, it } from 'vitest'
import { bearerToken, buildQuery, hasRowFilter, isAgentRpc, isAgentTable, isReadonlyTable, keysMatch } from '@/lib/ops/agent/proxy'

const KEY = 'k'.repeat(40)

describe('Agent-Schnittstelle', () => {
  it('erlaubt nur freigegebene Tabellen und Funktionen', () => {
    expect(isAgentTable('kunden')).toBe(true)
    for (const t of ['benutzerprofile', 'users', 'auth.users', 'kunden;drop']) expect(isAgentTable(t)).toBe(false)
    expect(isAgentRpc('arbeitsbericht_pruefen')).toBe(true)
    for (const f of ['auftrag_loeschen', 'arbeitsbericht_loeschen', 'zugang_setzen', 'neuen_benutzer_anlegen']) expect(isAgentRpc(f)).toBe(false)
    expect(isReadonlyTable('aenderungsprotokoll')).toBe(true)
  })

  it('prüft den Schlüssel und lehnt zu kurze oder falsche ab', () => {
    expect(keysMatch(KEY, KEY)).toBe(true)
    expect(keysMatch(KEY + 'x', KEY)).toBe(false)
    expect(keysMatch(null, KEY)).toBe(false)
    expect(keysMatch('kurz', 'kurz')).toBe(false)
    expect(keysMatch('x', undefined)).toBe(false)
    expect(bearerToken(`Bearer ${KEY}`)).toBe(KEY)
    expect(bearerToken('Basic abc')).toBeNull()
  })

  it('baut Filter, begrenzt das Limit und erkennt fehlende Filter', () => {
    const q = buildQuery(new URLSearchParams({ where: 'status=eq.offen&city=ilike.*ulm*', limit: '99999', id: 'abc' }))
    expect(q.get('status')).toBe('eq.offen')
    expect(q.get('city')).toBe('ilike.*ulm*')
    expect(q.get('id')).toBe('eq.abc')
    expect(q.get('limit')).toBe('500')
    expect(buildQuery(new URLSearchParams()).get('limit')).toBe('100')
    expect(hasRowFilter(buildQuery(new URLSearchParams({ limit: '5' })))).toBe(false)
    expect(hasRowFilter(buildQuery(new URLSearchParams({ id: 'abc' })))).toBe(true)
  })
})
