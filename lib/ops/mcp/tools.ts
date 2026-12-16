import { z } from 'zod'
import { queryDatabase } from '@/lib/ops/agent/handler'
import { buildQuery, isAgentRpc, isAgentTable } from '@/lib/ops/agent/proxy'
import type { McpUser } from './auth'

const uuid = z.uuid()
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Datum im Format JJJJ-MM-TT')
const limit = z.number().int().min(1).max(100).default(25).describe('Anzahl Treffer (1–100, Standard 25)')
const offset = z.number().int().min(0).max(100_000).default(0).describe('Treffer überspringen (Seitenweise Abfrage)')
const search = z.string().trim().min(1).max(100)

const JOB_STATUS = ['geplant', 'in_bearbeitung', 'abgeschlossen', 'abrechnungsbereit', 'abgerechnet'] as const
const JOB_CATEGORY = ['kundendienst', 'wartung', 'reparatur', 'sanitaer', 'heizung', 'waermepumpe', 'badsanierung', 'lueftung', 'solar', 'sonstiges'] as const
const REPORT_STATUS = ['entwurf', 'eingereicht', 'freigegeben', 'korrektur_erforderlich'] as const
const TIME_TYPE = ['kundenarbeit', 'fahrzeit', 'materialbeschaffung', 'lager', 'intern', 'pause'] as const

const CUSTOMER_COLUMNS = 'id,customer_number,first_name,last_name,company_name,billing_street,billing_postal_code,billing_city,phone,email,archived_at'
const JOB_COLUMNS =
  'id,job_number,title,description,category,status,start_date,completion_date,notes,customer_id,service_location_id,archived_at,' +
  'kunden(id,customer_number,first_name,last_name,company_name,billing_city)'
const REPORT_COLUMNS =
  'id,report_number,job_id,report_date,status,internal_notes,submitted_at,reviewed_at,review_comment,version,' +
  'auftraege(job_number,title,kunden(customer_number,first_name,last_name,company_name))'

type Params = Record<string, string | string[]>

/** Entfernt Zeichen, die in Filterausdrücken Sonderbedeutung haben. Jedes Wort muss vorkommen. */
export function searchWords(input: string): string[] {
  return input
    .replace(/[^\p{L}\p{N} .\-_/@+]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 0)
    .slice(0, 5)
}

function where(parts: Params): URLSearchParams {
  const q = new URLSearchParams()
  for (const [k, v] of Object.entries(parts)) {
    for (const value of Array.isArray(v) ? v : [v]) q.append(k, value)
  }
  return q
}

function addSearch(parts: Params, column: string, text: string | undefined) {
  if (!text) return
  const words = searchWords(text)
  if (words.length === 0) return
  const filters = (parts[column] ? ([] as string[]).concat(parts[column]) : []) as string[]
  for (const w of words) filters.push(`ilike.*${w}*`)
  parts[column] = filters
}

function range(parts: Params, column: string, from?: string, to?: string) {
  const filters: string[] = []
  if (from) filters.push(`gte.${from}`)
  if (to) filters.push(`lte.${to}`)
  if (filters.length) parts[column] = filters
}

export interface ToolContext {
  user: McpUser
}

export interface ToolResult {
  [key: string]: unknown
}

async function read(ctx: ToolContext, table: string, query: URLSearchParams): Promise<unknown[]> {
  if (!isAgentTable(table)) throw new ToolError('Tabelle nicht freigegeben.')
  const res = await queryDatabase(ctx.user.token, table, buildQuery(query), 'GET')
  return parseRows(res.status, res.body)
}

async function rpc(ctx: ToolContext, name: string, args: Record<string, unknown>): Promise<unknown[]> {
  if (!isAgentRpc(name)) throw new ToolError('Funktion nicht freigegeben.')
  const res = await queryDatabase(ctx.user.token, `rpc/${name}`, new URLSearchParams(), 'POST', args)
  return parseRows(res.status, res.body)
}

export class ToolError extends Error {}

function parseRows(status: number, body: string): unknown[] {
  if (status >= 200 && status < 300) {
    const parsed: unknown = body ? JSON.parse(body) : []
    return Array.isArray(parsed) ? parsed : [parsed]
  }
  if (status === 401 || status === 403) throw new ToolError('Keine Berechtigung für diese Abfrage.')
  let message = 'Die Datenbank hat die Abfrage abgelehnt.'
  try {
    const err = JSON.parse(body) as { message?: string; details?: string }
    if (err.details && /[äöüß ]/.test(err.details)) message = err.details
    else if (err.message && status < 500) message = `Abfrage fehlgeschlagen (${err.message}).`
  } catch {
    // Antwort nicht lesbar – Standardtext
  }
  throw new ToolError(message)
}

function page(rows: unknown[], lim: number, off: number): ToolResult {
  return { anzahl: rows.length, offset: off, moegliche_weitere_treffer: rows.length === lim, daten: rows }
}

export interface ToolDefinition {
  name: string
  title: string
  description: string
  input: z.ZodObject
  run: (args: never, ctx: ToolContext) => Promise<ToolResult>
}

function defineTool<S extends z.ZodObject>(def: {
  name: string
  title: string
  description: string
  input: S
  run: (args: z.infer<S>, ctx: ToolContext) => Promise<ToolResult>
}): ToolDefinition {
  return def as unknown as ToolDefinition
}

export const TOOLS: ToolDefinition[] = [
  defineTool({
    name: 'kunden_suchen',
    title: 'Kunden suchen',
    description:
      'Sucht Kunden nach Name, Firma, Ort, Straße, Telefon oder Kundennummer (alle Suchwörter müssen vorkommen). Ohne Suchtext: alphabetische Liste. Liefert Kontaktdaten und Einsatzorte.',
    input: z.strictObject({
      suche: search.optional().describe('Suchtext, z. B. "Müller Langenau"'),
      mit_archivierten: z.boolean().default(false).describe('Auch archivierte Kunden einbeziehen'),
      limit,
      offset,
    }),
    async run(a, ctx) {
      const p: Params = {
        select: `${CUSTOMER_COLUMNS},einsatzorte(id,label,street,postal_code,city,archived_at)`,
        order: 'last_name.asc.nullslast,company_name.asc',
        limit: String(a.limit),
        offset: String(a.offset),
      }
      if (!a.mit_archivierten) p.archived_at = 'is.null'
      addSearch(p, 'search_text', a.suche)
      return page(await read(ctx, 'kunden', where(p)), a.limit, a.offset)
    },
  }),
  defineTool({
    name: 'kunde_abrufen',
    title: 'Kunde mit Aufträgen abrufen',
    description: 'Ein Kunde mit allen Stammdaten, Notiz, Einsatzorten und seinen Aufträgen (soweit für den Benutzer sichtbar).',
    input: z.strictObject({ id: uuid.describe('Kunden-ID') }),
    async run(a, ctx) {
      const rows = await read(
        ctx,
        'kunden',
        where({
          select: `${CUSTOMER_COLUMNS},notes,einsatzorte(id,label,street,postal_code,city,archived_at),auftraege(id,job_number,title,status,category,start_date,completion_date)`,
          id: `eq.${a.id}`,
        }),
      )
      if (rows.length === 0) throw new ToolError('Kunde nicht gefunden oder keine Berechtigung.')
      return { kunde: rows[0] }
    },
  }),
  defineTool({
    name: 'auftraege_suchen',
    title: 'Aufträge suchen',
    description:
      'Sucht Aufträge (Baustellen) nach Titel, Status, Kategorie, Kunde und Startdatum. Für die Suche nach Kundennamen zuerst kunden_suchen aufrufen und die Kunden-ID verwenden.',
    input: z.strictObject({
      suche: search.optional().describe('Suchtext im Auftragstitel'),
      status: z.enum(JOB_STATUS).optional(),
      kategorie: z.enum(JOB_CATEGORY).optional(),
      kunde_id: uuid.optional(),
      start_ab: date.optional().describe('Startdatum ab (inklusive)'),
      start_bis: date.optional().describe('Startdatum bis (inklusive)'),
      mit_archivierten: z.boolean().default(false),
      limit,
      offset,
    }),
    async run(a, ctx) {
      const p: Params = { select: JOB_COLUMNS, order: 'start_date.desc,job_number.desc', limit: String(a.limit), offset: String(a.offset) }
      if (a.status) p.status = `eq.${a.status}`
      if (a.kategorie) p.category = `eq.${a.kategorie}`
      if (a.kunde_id) p.customer_id = `eq.${a.kunde_id}`
      if (!a.mit_archivierten) p.archived_at = 'is.null'
      range(p, 'start_date', a.start_ab, a.start_bis)
      addSearch(p, 'title', a.suche)
      return page(await read(ctx, 'auftraege', where(p)), a.limit, a.offset)
    },
  }),
  defineTool({
    name: 'auftrag_abrufen',
    title: 'Auftrag mit Berichten abrufen',
    description: 'Ein Auftrag mit Kunde, zugewiesenen Mitarbeitern und der Liste seiner Arbeitsberichte.',
    input: z.strictObject({ id: uuid.describe('Auftrags-ID') }),
    async run(a, ctx) {
      const rows = await read(
        ctx,
        'auftraege',
        where({
          select: `${JOB_COLUMNS},auftragszuweisungen(mitarbeiter(id,first_name,last_name)),arbeitsberichte(id,report_number,report_date,status)`,
          id: `eq.${a.id}`,
        }),
      )
      if (rows.length === 0) throw new ToolError('Auftrag nicht gefunden oder keine Berechtigung.')
      return { auftrag: rows[0] }
    },
  }),
  defineTool({
    name: 'arbeitsberichte_suchen',
    title: 'Arbeitsberichte suchen',
    description: 'Sucht Arbeitsberichte nach Status, Auftrag und Berichtsdatum. Liefert Kopfdaten mit Auftrag und Kunde.',
    input: z.strictObject({
      status: z.enum(REPORT_STATUS).optional(),
      auftrag_id: uuid.optional(),
      datum_ab: date.optional(),
      datum_bis: date.optional(),
      limit,
      offset,
    }),
    async run(a, ctx) {
      const p: Params = { select: REPORT_COLUMNS, order: 'report_date.desc,report_number.desc', limit: String(a.limit), offset: String(a.offset) }
      if (a.status) p.status = `eq.${a.status}`
      if (a.auftrag_id) p.job_id = `eq.${a.auftrag_id}`
      range(p, 'report_date', a.datum_ab, a.datum_bis)
      return page(await read(ctx, 'arbeitsberichte', where(p)), a.limit, a.offset)
    },
  }),
  defineTool({
    name: 'arbeitsbericht_abrufen',
    title: 'Arbeitsbericht vollständig abrufen',
    description: 'Ein Arbeitsbericht mit ausgeführten Tätigkeiten, Materialpositionen und den Arbeitszeiten aller Beteiligten.',
    input: z.strictObject({ id: uuid.describe('Berichts-ID') }),
    async run(a, ctx) {
      const reports = await read(ctx, 'arbeitsberichte', where({ select: REPORT_COLUMNS, id: `eq.${a.id}` }))
      if (reports.length === 0) throw new ToolError('Bericht nicht gefunden oder keine Berechtigung.')
      const [taetigkeiten, material, zeiten] = await Promise.all([
        read(ctx, 'arbeitsbericht_taetigkeiten', where({ select: 'id,position,description', work_report_id: `eq.${a.id}`, order: 'position.asc' })),
        read(
          ctx,
          'arbeitsbericht_material',
          where({
            select: 'id,position,description,quantity,unit,manufacturer,article_number,supplier_article_number,supplier_reference',
            work_report_id: `eq.${a.id}`,
            order: 'position.asc',
          }),
        ),
        read(ctx, 'arbeitsbericht_zeiteintraege', where({ select: 'employee_id,time_entry_id', work_report_id: `eq.${a.id}` })),
      ])
      const links = zeiten as { employee_id: string; time_entry_id: string }[]
      let arbeitszeiten: unknown[] = []
      if (links.length > 0) {
        arbeitszeiten = await read(
          ctx,
          'zeiteintraege',
          where({
            select: 'id,employee_id,entry_date,started_at,ended_at,break_minutes,duration_minutes,billable,mitarbeiter(first_name,last_name)',
            id: `in.(${links.map((l) => l.time_entry_id).join(',')})`,
          }),
        )
      }
      return { bericht: reports[0], taetigkeiten, material, arbeitszeiten }
    },
  }),
  defineTool({
    name: 'material_suchen',
    title: 'Materialpositionen suchen',
    description: 'Sucht Materialpositionen aus Arbeitsberichten nach Bezeichnung, Hersteller, Artikelnummer, Auftrag, Bericht oder Berichtsdatum.',
    input: z.strictObject({
      suche: search.optional().describe('Suchtext in der Materialbezeichnung'),
      auftrag_id: uuid.optional(),
      bericht_id: uuid.optional(),
      datum_ab: date.optional().describe('Berichtsdatum ab'),
      datum_bis: date.optional().describe('Berichtsdatum bis'),
      limit,
      offset,
    }),
    async run(a, ctx) {
      const p: Params = {
        select:
          'id,description,quantity,unit,manufacturer,article_number,work_report_id,' +
          'arbeitsberichte!inner(report_number,report_date,status,job_id,auftraege(job_number,title))',
        order: 'work_report_id.asc,position.asc',
        limit: String(a.limit),
        offset: String(a.offset),
      }
      if (a.bericht_id) p.work_report_id = `eq.${a.bericht_id}`
      if (a.auftrag_id) p['arbeitsberichte.job_id'] = `eq.${a.auftrag_id}`
      const dates: string[] = []
      if (a.datum_ab) dates.push(`gte.${a.datum_ab}`)
      if (a.datum_bis) dates.push(`lte.${a.datum_bis}`)
      if (dates.length) p['arbeitsberichte.report_date'] = dates
      addSearch(p, 'description', a.suche)
      return page(await read(ctx, 'arbeitsbericht_material', where(p)), a.limit, a.offset)
    },
  }),
  defineTool({
    name: 'zeiteintraege_suchen',
    title: 'Zeiterfassung (Zeiteinträge) suchen',
    description:
      'Zeiteinträge (Arbeitszeit pro Mitarbeiter, Tag und Auftrag, in Minuten). Filter nach Mitarbeiter, Auftrag, Art und Zeitraum. Liefert zusätzlich die Summe der Minuten dieser Trefferseite.',
    input: z.strictObject({
      mitarbeiter_id: uuid.optional().describe('Mitarbeiter-ID (siehe mitarbeiter_liste)'),
      auftrag_id: uuid.optional(),
      art: z.enum(TIME_TYPE).optional(),
      datum_ab: date.optional(),
      datum_bis: date.optional(),
      limit,
      offset,
    }),
    async run(a, ctx) {
      const p: Params = {
        select:
          'id,employee_id,entry_date,entry_type,job_id,started_at,ended_at,break_minutes,duration_minutes,billable,note,' +
          'mitarbeiter(first_name,last_name),auftraege(job_number,title)',
        order: 'entry_date.desc,created_at.desc',
        limit: String(a.limit),
        offset: String(a.offset),
      }
      if (a.mitarbeiter_id) p.employee_id = `eq.${a.mitarbeiter_id}`
      if (a.auftrag_id) p.job_id = `eq.${a.auftrag_id}`
      if (a.art) p.entry_type = `eq.${a.art}`
      range(p, 'entry_date', a.datum_ab, a.datum_bis)
      const rows = await read(ctx, 'zeiteintraege', where(p))
      const summe = (rows as { duration_minutes?: number }[]).reduce((s, r) => s + (r.duration_minutes ?? 0), 0)
      return { ...page(rows, a.limit, a.offset), summe_minuten_dieser_seite: summe }
    },
  }),
  defineTool({
    name: 'arbeitstage_suchen',
    title: 'Arbeitstage (Anwesenheit) suchen',
    description: 'Arbeitstage mit Beginn, Ende, Pause und Dauer pro Mitarbeiter – die Grundlage des Stundenzettels.',
    input: z.strictObject({
      mitarbeiter_id: uuid.optional(),
      datum_ab: date.optional(),
      datum_bis: date.optional(),
      limit,
      offset,
    }),
    async run(a, ctx) {
      const p: Params = {
        select: 'id,employee_id,work_date,start_time,end_time,break_minutes,duration_minutes,berufsschule,note,mitarbeiter(first_name,last_name)',
        order: 'work_date.desc',
        limit: String(a.limit),
        offset: String(a.offset),
      }
      if (a.mitarbeiter_id) p.employee_id = `eq.${a.mitarbeiter_id}`
      range(p, 'work_date', a.datum_ab, a.datum_bis)
      return page(await read(ctx, 'arbeitstage', where(p)), a.limit, a.offset)
    },
  }),
  defineTool({
    name: 'mitarbeiter_liste',
    title: 'Mitarbeiter-Verzeichnis',
    description: 'Namen und IDs der Mitarbeiter (ohne Vertragsdaten), um andere Abfragen nach Mitarbeiter zu filtern.',
    input: z.strictObject({}),
    async run(_a, ctx) {
      const rows = await rpc(ctx, 'mitarbeiter_verzeichnis', {})
      return { anzahl: rows.length, daten: rows }
    },
  }),
]

export const TOOL_INDEX = new Map(TOOLS.map((t) => [t.name, t]))

export function toolListing() {
  return TOOLS.map((t) => {
    const schema = z.toJSONSchema(t.input) as Record<string, unknown>
    delete schema.$schema
    return {
      name: t.name,
      title: t.title,
      description: t.description,
      inputSchema: schema,
      annotations: { title: t.title, readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    }
  })
}
