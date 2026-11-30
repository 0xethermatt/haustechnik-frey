import { randomUUID } from 'node:crypto'
import { beforeAll, describe, expect, it } from 'vitest'
import { createTestDb, ids, seedBase, type Db } from './harness'

let db: Db
const benzCustomer = randomUUID()
const benzJob = randomUUID()

beforeAll(async () => {
  db = await createTestDb()
  await seedBase(db)
  await db.asAdmin()
  await db.query(`insert into public.kunden (id, first_name, last_name, billing_street, billing_postal_code, billing_city) values ($1, 'Karl', 'Benz', 'Mannheimer Str. 1', '68161', 'Mannheim')`, [benzCustomer])
  await db.query(`insert into public.auftraege (id, customer_id, title, category, status) values ($1, $2, 'Heizung erneuern', 'heizung', 'in_bearbeitung')`, [benzJob, benzCustomer])
})

const customers = async (q: string) => (await db.query<{ display_name: string }>('select * from public.kunden_suchen($1)', [q])).rows.map((r) => r.display_name)
const jobs = async (q: string) => (await db.query<{ title: string; assigned: boolean }>('select * from public.auftraege_suchen($1)', [q])).rows

describe('Suche für Mitarbeiter', () => {
  it('„Benz“ findet „Karl Benz“ auch ohne Zuweisung – bei Kunden und Aufträgen', async () => {
    await db.as(ids.geselleUser)
    expect(await customers('Benz')).toContain('Karl Benz')
    expect(await customers('benz')).toContain('Karl Benz')
    expect((await jobs('Benz')).map((j) => j.title)).toContain('Heizung erneuern')
    expect((await jobs('Benz'))[0].assigned).toBe(false)
  })

  it('mehrere Wörter, Ort, Auftragsnummer und Tippfehler', async () => {
    await db.as(ids.geselleUser)
    expect(await customers('karl mannheim')).toContain('Karl Benz')
    expect((await jobs('Mannheim')).length).toBeGreaterThan(0)
    expect(await customers('Bens')).toContain('Karl Benz')
    expect(await customers('Meier Benz')).not.toContain('Karl Benz')
    expect(await customers('K')).toEqual([])
  })

  it('liefert nur Name, Ort und Titel – Details bleiben bis zur Übernahme verborgen', async () => {
    await db.as(ids.geselleUser)
    expect((await db.query('select * from public.kunden where id = $1', [benzCustomer])).rows).toHaveLength(0)
    expect((await db.query('select * from public.auftraege where id = $1', [benzJob])).rows).toHaveLength(0)
  })

  it('Beitreten weist zu; danach sind Auftrag und Kunde sichtbar', async () => {
    await db.as(ids.geselleUser)
    await db.query('select public.auftrag_beitreten($1)', [benzJob])
    expect((await jobs('Benz'))[0].assigned).toBe(true)
    expect((await db.query('select * from public.auftraege where id = $1', [benzJob])).rows).toHaveLength(1)
    await db.query('select public.auftrag_beitreten($1)', [benzJob]) // zweimal ist unkritisch
  })

  it('abgerechnete oder archivierte Aufträge tauchen nicht auf und sind nicht übernehmbar; ohne Rolle nichts', async () => {
    await db.asAdmin()
    await db.query(`update public.auftraege set status = 'abgerechnet' where id = $1`, [benzJob])
    await db.as(ids.otherUser)
    expect((await jobs('Benz')).length).toBe(0)
    await expect(db.query('select public.auftrag_beitreten($1)', [benzJob])).rejects.toThrow(/LOCKED/)
    await db.as(ids.noRoleUser)
    expect(await customers('Benz')).toEqual([])
    await expect(db.query('select public.auftrag_beitreten($1)', [ids.jobA])).rejects.toThrow(/FORBIDDEN/)
  })
})
