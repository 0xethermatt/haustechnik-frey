'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { requireSession } from '@/lib/ops/auth'
import { createClient } from '@/lib/ops/supabase/server'
import { fail, fromDbError, invalid, ok, type ActionResult } from '@/lib/ops/actions'
import { jobCategories, jobSchema, jobStatusSchema } from '@/lib/ops/validation/schemas'
import { berlinToday } from '@/lib/ops/domain/dates'
import type { JobOption } from '@/lib/ops/data/common'
import { PHOTO_BUCKET } from '@/lib/ops/data/photos'
import { DOCUMENT_BUCKET } from '@/lib/ops/data/documents'

const quickJobSchema = z.object({
  customer_id: z.uuid('Bitte einen Kunden wählen.'),
  service_location_id: z.uuid().nullable(),
  title: z.string().trim().min(1, 'Bitte beschreiben, was zu tun ist.').max(200),
  category: z.enum(jobCategories),
})

/** Schnellanlage eines Auftrags aus dem Arbeitsbericht heraus. */
export async function quickCreateJob(input: unknown): Promise<ActionResult<JobOption>> {
  const ctx = await requireSession()
  const parsed = quickJobSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const supabase = createClient()
  const { data, error } = await supabase
    .from('auftraege')
    .insert({
      ...parsed.data,
      status: 'in_bearbeitung',
      start_date: berlinToday(),
      created_by: ctx.userId,
    })
    .select('id')
    .single()
  if (error) return fromDbError(error)
  // Separat nachladen: Die automatische Zuweisung (Trigger) macht den Kunden für
  // Mitarbeiter erst nach dem INSERT-Statement sichtbar.
  const { data: job, error: loadError } = await supabase
    .from('auftraege')
    .select(
      'id, job_number, title, status, category, start_date, customer:kunden(id, customer_number, first_name, last_name, company_name), location:einsatzorte(street, postal_code, city)',
    )
    .eq('id', data.id)
    .single()
  if (loadError) return fromDbError(loadError)
  revalidatePath('/intern/auftraege')
  return ok(job as unknown as JobOption)
}

export async function createJob(input: unknown): Promise<ActionResult<{ id: string }>> {
  const ctx = await requireSession()
  if (!ctx.isOffice) return fail('Nur das Büro kann Aufträge vollständig anlegen.', { code: 'FORBIDDEN' })
  const parsed = jobSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const { assigned_employee_ids, ...job } = parsed.data
  const supabase = createClient()
  const { data, error } = await supabase
    .from('auftraege')
    .insert({ ...job, created_by: ctx.userId })
    .select('id')
    .single()
  if (error) return fromDbError(error)
  if (assigned_employee_ids.length) {
    const res = await supabase
      .from('auftragszuweisungen')
      .upsert(assigned_employee_ids.map((employee_id) => ({ job_id: data.id, employee_id })), { ignoreDuplicates: true })
    if (res.error) return fromDbError(res.error)
  }
  revalidatePath('/intern/auftraege')
  return ok({ id: data.id })
}

export async function updateJob(id: string, input: unknown): Promise<ActionResult<null>> {
  const ctx = await requireSession()
  if (!ctx.isOffice) return fail('Keine Berechtigung.', { code: 'FORBIDDEN' })
  const parsed = jobSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const { assigned_employee_ids, ...job } = parsed.data
  const supabase = createClient()
  const { error } = await supabase.from('auftraege').update(job).eq('id', id)
  if (error) return fromDbError(error)

  const { data: current } = await supabase.from('auftragszuweisungen').select('employee_id').eq('job_id', id)
  const existing = new Set((current ?? []).map((a) => a.employee_id))
  const wanted = new Set(assigned_employee_ids)
  const toRemove = [...existing].filter((e) => !wanted.has(e))
  const toAdd = [...wanted].filter((e) => !existing.has(e))
  if (toRemove.length) {
    const res = await supabase.from('auftragszuweisungen').delete().eq('job_id', id).in('employee_id', toRemove)
    if (res.error) return fromDbError(res.error)
  }
  if (toAdd.length) {
    const res = await supabase.from('auftragszuweisungen').insert(toAdd.map((employee_id) => ({ job_id: id, employee_id })))
    if (res.error) return fromDbError(res.error)
  }
  revalidatePath(`/intern/auftraege/${id}`)
  revalidatePath('/intern/auftraege')
  return ok(null)
}

export async function setJobStatus(input: unknown): Promise<ActionResult<null>> {
  const ctx = await requireSession()
  if (!ctx.isOffice) return fail('Keine Berechtigung.', { code: 'FORBIDDEN' })
  const parsed = jobStatusSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const supabase = createClient()
  const patch: Record<string, unknown> = { status: parsed.data.status }
  if (['abgeschlossen', 'abrechnungsbereit', 'abgerechnet'].includes(parsed.data.status)) {
    const { data: job } = await supabase.from('auftraege').select('completion_date, start_date').eq('id', parsed.data.job_id).single()
    if (job && !job.completion_date) patch.completion_date = berlinToday() < job.start_date ? job.start_date : berlinToday()
  }
  const { error } = await supabase.from('auftraege').update(patch).eq('id', parsed.data.job_id)
  if (error) return fromDbError(error)
  revalidatePath('/intern', 'layout')
  return ok(null)
}

export async function setJobArchived(id: string, archived: boolean): Promise<ActionResult<null>> {
  const ctx = await requireSession()
  if (!ctx.isOffice) return fail('Keine Berechtigung.', { code: 'FORBIDDEN' })
  const supabase = createClient()
  const { error } = await supabase.from('auftraege').update({ archived_at: archived ? new Date().toISOString() : null }).eq('id', id)
  if (error) return fromDbError(error)
  revalidatePath('/intern', 'layout')
  return ok(null)
}

export interface JobDeletePreview {
  allowed: boolean
  reason: 'BILLED' | 'HAS_CONTENT' | 'FORBIDDEN' | 'NOT_FOUND' | null
  reports: number
  time_entries: number
  people: number
  photos: number
  documents: number
}

/** Was würde beim Löschen verschwinden, und darf der Benutzer es? (Prüfung in der Datenbank) */
export async function getJobDeletePreview(jobId: string): Promise<ActionResult<JobDeletePreview>> {
  await requireSession()
  const supabase = createClient()
  const { data, error } = await supabase.rpc('auftrag_loeschvorschau', { p_job_id: jobId })
  if (error) return fromDbError(error)
  return ok(data as unknown as JobDeletePreview)
}

/** Auftrag komplett löschen (inkl. Berichte, Zeiten, Fotos). Rechte und Sperren prüft die Datenbankfunktion. */
export async function deleteJob(jobId: string): Promise<ActionResult<{ reports: number; time_entries: number; photos: number; documents: number }>> {
  await requireSession()
  const supabase = createClient()
  const { data, error } = await supabase.rpc('auftrag_loeschen', { p_job_id: jobId })
  if (error) return fromDbError(error)
  const res = data as unknown as JobDeletePreview & { photo_paths?: string[]; document_paths?: string[] }
  if (res.photo_paths?.length) {
    const removed = await supabase.storage.from(PHOTO_BUCKET).remove(res.photo_paths)
    if (removed.error) console.error('[auftrag_loeschen] Fotodateien nicht entfernt:', removed.error.message)
  }
  if (res.document_paths?.length) {
    const removed = await supabase.storage.from(DOCUMENT_BUCKET).remove(res.document_paths)
    if (removed.error) console.error('[auftrag_loeschen] Dokumentdateien nicht entfernt:', removed.error.message)
  }
  revalidatePath('/intern', 'layout')
  return ok({ reports: res.reports, time_entries: res.time_entries, photos: res.photos, documents: res.documents ?? 0 })
}

export interface JobSearchHit extends JobOption {
  /** false = Auftrag ist dem Benutzer noch nicht zugewiesen (wird beim Auswählen übernommen) */
  assigned: boolean
}

/** Sucht offene Aufträge für alle Mitarbeiter (nur Titel, Kunde, Ort). Ohne SQL-Update leer. */
export async function searchJobsAnywhere(query: string): Promise<ActionResult<JobSearchHit[]>> {
  await requireSession()
  const q = query.trim().slice(0, 100)
  if (q.length < 2) return ok([])
  const supabase = createClient()
  const { data, error } = await supabase.rpc('auftraege_suchen', { p_query: q })
  if (error) return ok([])
  type Row = {
    id: string; job_number: number; title: string; status: string; category: string; start_date: string
    customer_id: string; customer_number: number; first_name: string | null; last_name: string | null; company_name: string | null
    street: string | null; postal_code: string | null; city: string | null; assigned: boolean
  }
  return ok(
    ((data ?? []) as unknown as Row[]).map((r) => ({
      id: r.id,
      job_number: r.job_number,
      title: r.title,
      status: r.status,
      category: r.category,
      start_date: r.start_date,
      customer: { id: r.customer_id, customer_number: r.customer_number, first_name: r.first_name, last_name: r.last_name, company_name: r.company_name },
      location: r.street && r.postal_code && r.city ? { street: r.street, postal_code: r.postal_code, city: r.city } : null,
      assigned: r.assigned,
    })),
  )
}

/** Übernimmt einen offenen Auftrag (Zuweisung), damit der Mitarbeiter dort Berichte schreiben kann. */
export async function joinJob(jobId: string): Promise<ActionResult<null>> {
  await requireSession()
  const supabase = createClient()
  const { error } = await supabase.rpc('auftrag_beitreten', { p_job_id: jobId })
  if (error) return fromDbError(error)
  revalidatePath('/intern', 'layout')
  return ok(null)
}
