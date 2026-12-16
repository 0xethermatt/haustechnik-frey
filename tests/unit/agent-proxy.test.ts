import { describe, expect, it } from 'vitest'
import { buildQuery, hasRowFilter, isAgentRpc, isAgentTable, isReadonlyTable, parseBasicAuth } from '@/lib/ops/agent/proxy'

describe('Agent-Schnittstelle', () => {
  it('erlaubt nur freigegebene Tabellen und Funktionen', () => {
    expect(isAgentTable('kunden')).toBe(true)
    for (const t of ['benutzerprofile', 'users', 'auth.users', 'kunden;drop']) expect(isAgentTable(t)).toBe(false)
    expect(isAgentRpc('arbeitsbericht_pruefen')).toBe(true)
    for (const f of ['auftrag_loeschen', 'arbeitsbericht_loeschen', 'zugang_setzen', 'neuen_benutzer_anlegen']) expect(isAgentRpc(f)).toBe(false)
    expect(isReadonlyTable('aenderungsprotokoll')).toBe(true)
  })

  it('liest Basic-Auth und lehnt Unbrauchbares ab', () => {
    const enc = (v: string) => `Basic ${Buffer.from(v).toString('base64')}`
    expect(parseBasicAuth(enc('Agent@Frey.de:pa:ss'))).toEqual({ email: 'agent@frey.de', password: 'pa:ss' })
    expect(parseBasicAuth('Bearer Agent@Frey.de:pa:ss')).toEqual({ email: 'agent@frey.de', password: 'pa:ss' })
    for (const h of [null, 'Bearer abc', 'Token a:b', enc('nur-name'), enc('name:'), enc(':pw')]) expect(parseBasicAuth(h)).toBeNull()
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
