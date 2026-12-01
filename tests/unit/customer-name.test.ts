import { describe, expect, it } from 'vitest'
import { displayCustomerName, parseCustomerName } from '@/lib/ops/domain/customer-name'

describe('Kundenname aus einem Feld', () => {
  it('Nachname allein', () => {
    expect(parseCustomerName('Benz')).toEqual({ first_name: null, last_name: 'Benz', company_name: null })
  })
  it('Vor- und Nachname', () => {
    expect(parseCustomerName('  Karl   Benz ')).toEqual({ first_name: 'Karl', last_name: 'Benz', company_name: null })
    expect(parseCustomerName('Hans Peter Müller')).toEqual({ first_name: 'Hans Peter', last_name: 'Müller', company_name: null })
  })
  it('Namenszusätze gehören zum Nachnamen', () => {
    expect(parseCustomerName('Hans von Stein')).toEqual({ first_name: 'Hans', last_name: 'von Stein', company_name: null })
    expect(parseCustomerName('Anna van der Berg')).toEqual({ first_name: 'Anna', last_name: 'van der Berg', company_name: null })
  })
  it('Firmen werden erkannt', () => {
    for (const name of ['Rahnbau GmbH', 'Wohnbau Donautal', 'Bäckerei Hofmann', 'Zahnarztpraxis Dr. Krause', 'Hotel Adler', 'Müller & Söhne KG', 'Kita 3'])
      expect(parseCustomerName(name)).toEqual({ first_name: null, last_name: null, company_name: name })
  })
  it('leere Eingabe und Anzeige', () => {
    expect(parseCustomerName('   ')).toEqual({ first_name: null, last_name: null, company_name: null })
    expect(displayCustomerName(parseCustomerName('Karl Benz'))).toBe('Karl Benz')
    expect(displayCustomerName(parseCustomerName('Rahnbau GmbH'))).toBe('Rahnbau GmbH')
  })
})
