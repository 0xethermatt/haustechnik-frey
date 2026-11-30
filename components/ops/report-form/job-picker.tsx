'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Check, ChevronRight, Loader2, MapPin, Plus, Search, UserPlus } from 'lucide-react'
import { toast } from 'sonner'
import { Sheet, SheetContent } from '@/components/ui/sheet'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Field } from '@/components/ui/field'
import { Badge } from '@/components/ui/badge'
import { INTERNAL_KINDS, INTERNAL_KIND_LABELS } from '@/lib/ops/domain/internal-work'
import { JOB_STATUS_LABELS } from '@/lib/ops/domain/labels'
import { displayCustomerName, parseCustomerName } from '@/lib/ops/domain/customer-name'
import type { JobStatus } from '@/lib/ops/domain/types'
import type { JobOption } from '@/lib/ops/data/common'
import { cn, customerName, formatAddress, formatJobNumber } from '@/lib/ops/utils'
import { createCustomer, searchCustomers, type CustomerHit } from '@/app/(ops)/intern/(app)/kunden/actions'
import { joinJob, quickCreateJob, searchJobsAnywhere, type JobSearchHit } from '@/app/(ops)/intern/(app)/auftraege/actions'

type Step = 'pick' | 'location' | 'new'

/** Neue Baustellen bekommen automatisch diesen Titel; das Büro kann ihn später ändern. */
const DEFAULT_JOB_TITLE = 'Kundendienst'

function useDebounced<T>(value: T, ms = 300) {
  const [v, setV] = useState(value)
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms)
    return () => clearTimeout(t)
  }, [value, ms])
  return v
}

export function JobSummary({ job }: { job: JobOption }) {
  return (
    <div className="min-w-0">
      <div className="truncate font-medium">{job.customer ? customerName(job.customer) : 'Kunde'}</div>
      <div className="truncate text-sm text-muted-foreground">
        {job.title} · {formatJobNumber(job.job_number)}
      </div>
      {job.location ? (
        <div className="mt-0.5 flex items-center gap-1 truncate text-xs text-muted-foreground">
          <MapPin className="h-3 w-3 shrink-0" /> {formatAddress(job.location)}
        </div>
      ) : null}
    </div>
  )
}

/**
 * Ein Feld, ein Tipp: Zuletzt bearbeitete und für heute geplante Baustellen stehen oben, beim Tippen erscheint
 * eine einzige Liste (Baustellen und Kunden). Passt nichts, legt „neu anlegen“ Kunde und Baustelle in einem Schritt an.
 */
export function JobPicker({
  jobs,
  value,
  onChange,
  error,
  disabled,
  showSchool = false,
  recentJobIds = [],
  plannedJobIds = [],
  autoOpen = false,
}: {
  jobs: JobOption[]
  value: string | null
  onChange: (job: JobOption) => void
  error?: string
  disabled?: boolean
  /** Azubis: zusätzlich „Schule“ bei „Arbeit ohne Kunde“ */
  showSchool?: boolean
  recentJobIds?: string[]
  plannedJobIds?: string[]
  /** Fenster beim Öffnen der Seite gleich aufklappen (neuer Bericht ohne Baustelle) */
  autoOpen?: boolean
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [step, setStep] = useState<Step>('pick')
  const [query, setQuery] = useState('')
  const [extraJobs, setExtraJobs] = useState<JobOption[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const [pendingCustomer, setPendingCustomer] = useState<CustomerHit | null>(null)

  const allJobs = useMemo(() => [...extraJobs, ...jobs.filter((j) => !extraJobs.some((e) => e.id === j.id))], [jobs, extraJobs])
  const selected = allJobs.find((j) => j.id === value) ?? null
  const trimmed = query.trim()
  const searching = trimmed.length >= 2

  const openSheet = () => {
    setStep('pick')
    setQuery('')
    setPendingCustomer(null)
    setOpen(true)
  }
  const autoOpened = useRef(false)
  useEffect(() => {
    if (autoOpen && !value && !disabled && !autoOpened.current) {
      autoOpened.current = true
      openSheet()
    }
    // nur beim ersten Anzeigen
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const select = (job: JobOption) => {
    onChange(job)
    setOpen(false)
  }

  // ---- Listen ohne Suchbegriff
  const recent = useMemo(() => recentJobIds.map((id) => allJobs.find((j) => j.id === id)).filter((j): j is JobOption => !!j), [recentJobIds, allJobs])
  const planned = useMemo(
    () => plannedJobIds.filter((id) => !recentJobIds.includes(id)).map((id) => allJobs.find((j) => j.id === id)).filter((j): j is JobOption => !!j),
    [plannedJobIds, recentJobIds, allJobs],
  )
  const others = useMemo(
    () => allJobs.filter((j) => !recentJobIds.includes(j.id) && !plannedJobIds.includes(j.id)).slice(0, 8),
    [allJobs, recentJobIds, plannedJobIds],
  )

  // ---- Suche: lokale Liste (alle Wörter müssen vorkommen) + Server (auch nicht zugewiesene Baustellen, Kunden)
  const filtered = useMemo(() => {
    const words = trimmed.toLowerCase().split(/\s+/).filter(Boolean)
    if (!words.length) return []
    return allJobs
      .filter((j) => {
        const haystack = [j.title, j.customer ? customerName(j.customer) : '', j.location?.city ?? '', j.location?.street ?? '', String(j.job_number), `a-${j.job_number}`]
          .join(' ')
          .toLowerCase()
        return words.every((w) => haystack.includes(w))
      })
      .slice(0, 30)
  }, [allJobs, trimmed])

  const debounced = useDebounced(query, 250)
  const [serverJobs, setServerJobs] = useState<JobSearchHit[]>([])
  const [serverCustomers, setServerCustomers] = useState<CustomerHit[]>([])
  const [loading, setLoading] = useState(false)
  useEffect(() => {
    let cancelled = false
    if (debounced.trim().length < 2) {
      setServerJobs([])
      setServerCustomers([])
      setLoading(false)
      return
    }
    setLoading(true)
    Promise.all([searchJobsAnywhere(debounced), searchCustomers(debounced)])
      .then(([j, c]) => {
        if (cancelled) return
        setServerJobs(j.ok ? j.data : [])
        setServerCustomers(c.ok ? c.data : [])
      })
      .catch(() => {
        if (!cancelled) {
          setServerJobs([])
          setServerCustomers([])
        }
      })
      .finally(() => !cancelled && setLoading(false))
    return () => {
      cancelled = true
    }
  }, [debounced])

  const extraJobHits = useMemo(() => (searching ? serverJobs.filter((h) => !filtered.some((j) => j.id === h.id)) : []), [serverJobs, filtered, searching])
  const customersWithoutJob = useMemo(() => {
    if (!searching) return []
    const shown = new Set([...filtered, ...extraJobHits].map((j) => j.customer?.id).filter(Boolean))
    return serverCustomers.filter((c) => !shown.has(c.id))
  }, [serverCustomers, filtered, extraJobHits, searching])
  const hitCount = filtered.length + extraJobHits.length + customersWithoutJob.length

  // ---- Aktionen
  const chooseServerJob = async (hit: JobSearchHit) => {
    setBusy(hit.id)
    try {
      if (!hit.assigned) {
        const res = await joinJob(hit.id)
        if (!res.ok) return void toast.error(res.error)
      }
      const { assigned: _assigned, ...job } = hit
      void _assigned
      setExtraJobs((prev) => [job, ...prev.filter((e) => e.id !== job.id)])
      select(job)
    } catch {
      toast.error('Keine Verbindung. Bitte erneut versuchen.')
    } finally {
      setBusy(null)
    }
  }

  /** Baustelle für einen vorhandenen Kunden anlegen und auswählen – ohne weitere Eingaben. */
  const createJobFor = async (customer: CustomerHit, locationId: string | null) => {
    setBusy(customer.id)
    try {
      const res = await quickCreateJob({ customer_id: customer.id, service_location_id: locationId, title: DEFAULT_JOB_TITLE, category: 'kundendienst' })
      if (!res.ok) return void toast.error(res.error)
      setExtraJobs((prev) => [res.data, ...prev])
      select(res.data)
      toast.success(`Baustelle ${formatJobNumber(res.data.job_number)} angelegt`)
    } catch {
      toast.error('Keine Verbindung. Bitte erneut versuchen.')
    } finally {
      setBusy(null)
    }
  }

  const chooseCustomer = (customer: CustomerHit) => {
    if (customer.locations.length > 1) {
      setPendingCustomer(customer)
      setStep('location')
      return
    }
    void createJobFor(customer, customer.locations[0]?.id ?? null)
  }

  return (
    <>
      {selected ? (
        <button
          type="button"
          disabled={disabled}
          onClick={openSheet}
          className="flex w-full items-center gap-3 rounded-xl border bg-background p-3 text-left active:bg-accent disabled:opacity-60"
        >
          <JobSummary job={selected} />
          {!disabled ? <span className="ml-auto shrink-0 text-sm font-medium text-primary">Ändern</span> : null}
        </button>
      ) : (
        <button
          type="button"
          onClick={openSheet}
          className={cn(
            'flex h-14 w-full items-center gap-3 rounded-xl border border-dashed bg-background px-4 text-left text-muted-foreground active:bg-accent',
            error && 'border-destructive text-destructive',
          )}
        >
          <Search className="h-5 w-5" />
          <span className="flex-1">Baustelle oder Kunde wählen</span>
          <ChevronRight className="h-5 w-5" />
        </button>
      )}
      {error ? <p className="mt-1.5 text-sm text-destructive">{error}</p> : null}

      <Sheet open={open} onOpenChange={(o) => busy === null && setOpen(o)}>
        <SheetContent title={step === 'new' ? 'Neu anlegen' : step === 'location' ? 'Welcher Ort?' : 'Wo warst du?'} className="md:max-w-xl">
          {step === 'pick' ? (
            <div className="space-y-4">
              <div className="relative">
                {loading ? (
                  <Loader2 className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-muted-foreground" />
                ) : (
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                )}
                <Input
                  autoFocus
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Name, Ort oder Baustelle …"
                  className="pl-9"
                  aria-label="Baustellen und Kunden durchsuchen"
                  autoComplete="off"
                />
              </div>

              {!searching ? (
                <>
                  <JobSection title="Zuletzt" jobs={recent} value={value} onPick={select} />
                  <JobSection title="Heute geplant" jobs={planned} value={value} onPick={select} />
                  <JobSection title={recent.length || planned.length ? 'Weitere Baustellen' : 'Meine Baustellen'} jobs={others} value={value} onPick={select} />
                  <div>
                    <div className="mb-1.5 text-xs font-medium text-muted-foreground">Arbeit ohne Kunde</div>
                    <div className={cn('grid gap-1.5', showSchool ? 'grid-cols-3' : 'grid-cols-4')}>
                      {showSchool ? (
                        <button
                          type="button"
                          onClick={() => router.push('/intern/berichte/neu?art=schule')}
                          className="h-10 rounded-lg border border-primary/40 bg-primary/5 text-sm font-medium text-primary active:bg-accent"
                        >
                          Schule
                        </button>
                      ) : null}
                      {INTERNAL_KINDS.map((k) => (
                        <button
                          key={k}
                          type="button"
                          onClick={() => router.push(`/intern/berichte/neu?art=${k}`)}
                          className="h-10 rounded-lg border bg-background text-sm font-medium active:bg-accent"
                        >
                          {INTERNAL_KIND_LABELS[k]}
                        </button>
                      ))}
                    </div>
                  </div>
                  <p className="text-center text-xs text-muted-foreground">Nicht dabei? Name oder Ort eintippen.</p>
                </>
              ) : (
                <>
                  <ul className="divide-y rounded-xl border empty:hidden">
                    {filtered.map((job) => (
                      <JobRow key={job.id} job={job} selected={job.id === value} onClick={() => select(job)} />
                    ))}
                    {extraJobHits.map((hit) => (
                      <JobRow key={hit.id} job={hit} busy={busy === hit.id} disabled={busy !== null} badge={hit.assigned ? undefined : 'Übernehmen'} onClick={() => chooseServerJob(hit)} />
                    ))}
                    {customersWithoutJob.length > 0 ? (
                      <li className="bg-muted/40 px-3 py-1.5 text-xs font-medium text-muted-foreground">Kunden ohne offene Baustelle</li>
                    ) : null}
                    {customersWithoutJob.map((c) => (
                      <li key={c.id}>
                        <button
                          type="button"
                          disabled={busy !== null}
                          onClick={() => chooseCustomer(c)}
                          className="flex w-full items-center gap-3 p-3 text-left active:bg-accent disabled:opacity-60"
                        >
                          <div className="min-w-0">
                            <div className="truncate font-medium">{c.name}</div>
                            <div className="truncate text-sm text-muted-foreground">{c.place || 'Ohne Adresse'}</div>
                          </div>
                          {busy === c.id ? (
                            <Loader2 className="ml-auto h-4 w-4 animate-spin" />
                          ) : (
                            <Badge variant="secondary" className="ml-auto shrink-0">
                              Neue Baustelle
                            </Badge>
                          )}
                        </button>
                      </li>
                    ))}
                  </ul>
                  {!loading && hitCount === 0 ? <p className="py-2 text-center text-sm text-muted-foreground">Nichts gefunden zu „{trimmed}“.</p> : null}
                  <Button type="button" variant={hitCount === 0 ? 'default' : 'outline'} size="lg" className="w-full" disabled={busy !== null} onClick={() => setStep('new')}>
                    <UserPlus /> „{trimmed}“ neu anlegen
                  </Button>
                </>
              )}
            </div>
          ) : null}

          {step === 'location' && pendingCustomer ? (
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground">
                <span className="font-medium text-foreground">{pendingCustomer.name}</span> hat mehrere Einsatzorte. Wo arbeitest du?
              </p>
              <ul className="space-y-2">
                {pendingCustomer.locations.map((l) => (
                  <li key={l.id}>
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => createJobFor(pendingCustomer, l.id)}
                      className="flex w-full items-center gap-2 rounded-xl border p-3 text-left text-sm active:bg-accent disabled:opacity-60"
                    >
                      <MapPin className="h-4 w-4 shrink-0 text-muted-foreground" />
                      <span className="min-w-0 flex-1">
                        {l.label ? <span className="font-medium">{l.label}: </span> : null}
                        {formatAddress(l)}
                      </span>
                      {busy === pendingCustomer.id ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                    </button>
                  </li>
                ))}
              </ul>
              <Button type="button" variant="ghost" className="w-full" onClick={() => setStep('pick')}>
                Zurück
              </Button>
            </div>
          ) : null}

          {step === 'new' ? (
            <NewSite
              initialName={trimmed}
              onBack={() => setStep('pick')}
              onUseExisting={(c) => chooseCustomer(c)}
              onCreated={(customer) => createJobFor(customer, customer.locations[0]?.id ?? null)}
            />
          ) : null}
        </SheetContent>
      </Sheet>
    </>
  )
}

function JobSection({ title, jobs, value, onPick }: { title: string; jobs: JobOption[]; value: string | null; onPick: (job: JobOption) => void }) {
  if (!jobs.length) return null
  return (
    <section>
      <div className="mb-1.5 text-xs font-medium text-muted-foreground">{title}</div>
      <ul className="divide-y rounded-xl border">
        {jobs.map((job) => (
          <JobRow key={job.id} job={job} selected={job.id === value} onClick={() => onPick(job)} />
        ))}
      </ul>
    </section>
  )
}

function JobRow({
  job,
  selected,
  onClick,
  badge,
  busy,
  disabled,
}: {
  job: JobOption
  selected?: boolean
  onClick: () => void
  badge?: string
  busy?: boolean
  disabled?: boolean
}) {
  return (
    <li>
      <button type="button" disabled={disabled} onClick={onClick} className="flex w-full items-center gap-3 p-3 text-left active:bg-accent disabled:opacity-60">
        <JobSummary job={job} />
        <div className="ml-auto flex shrink-0 flex-col items-end gap-1">
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : selected ? <Check className="h-4 w-4 text-primary" /> : badge ? <Badge variant="secondary">{badge}</Badge> : null}
          <Badge variant="muted">{JOB_STATUS_LABELS[job.status as JobStatus]}</Badge>
        </div>
      </button>
    </li>
  )
}

/** Ein kurzes Formular: Name (und optional Ort). Alles Weitere ergänzt das Büro. */
function NewSite({
  initialName,
  onBack,
  onUseExisting,
  onCreated,
}: {
  initialName: string
  onBack: () => void
  onUseExisting: (c: CustomerHit) => void
  onCreated: (c: CustomerHit) => void
}) {
  const [name, setName] = useState(initialName)
  const [city, setCity] = useState('')
  const [error, setError] = useState<string>()
  const [saving, setSaving] = useState(false)
  const [similar, setSimilar] = useState<CustomerHit[]>([])
  const debounced = useDebounced(name, 350)

  useEffect(() => {
    let cancelled = false
    if (debounced.trim().length < 2) {
      setSimilar([])
      return
    }
    searchCustomers(debounced)
      .then((res) => !cancelled && setSimilar(res.ok ? res.data.slice(0, 3) : []))
      .catch(() => !cancelled && setSimilar([]))
    return () => {
      cancelled = true
    }
  }, [debounced])

  const submit = async () => {
    const parsed = parseCustomerName(name)
    if (!parsed.last_name && !parsed.company_name) return void setError('Bitte einen Namen eingeben.')
    setSaving(true)
    setError(undefined)
    try {
      const res = await createCustomer({
        customer: { ...parsed, billing_city: city.trim() || null },
        service_location: null,
        service_location_same_as_billing: false,
        service_location_if_complete: true,
      })
      if (!res.ok) {
        setError(res.fieldErrors?.['customer.last_name'] ?? res.error)
        return
      }
      onCreated({ id: res.data.id, customer_number: 0, name: displayCustomerName(parsed), place: city.trim(), limited: false, locations: [] })
    } catch {
      setError('Keine Verbindung. Bitte erneut versuchen.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <Field label="Name oder Firma" htmlFor="ns-name" error={error}>
        <Input id="ns-name" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="z. B. Karl Benz oder Rahnbau GmbH" autoComplete="off" />
      </Field>
      <Field label="Ort" htmlFor="ns-city" optional>
        <Input id="ns-city" value={city} onChange={(e) => setCity(e.target.value)} autoComplete="off" />
      </Field>

      {similar.length > 0 ? (
        <div className="space-y-2 rounded-xl border border-warning/40 bg-warning/5 p-3">
          <p className="text-sm font-medium text-warning">Gibt es den schon? Antippen zum Verwenden:</p>
          {similar.map((c) => (
            <button
              key={c.id}
              type="button"
              disabled={saving}
              onClick={() => onUseExisting(c)}
              className="flex w-full items-center justify-between gap-2 rounded-lg bg-background p-2.5 text-left text-sm active:bg-accent"
            >
              <span className="min-w-0">
                <span className="block truncate font-medium">{c.name}</span>
                <span className="block truncate text-xs text-muted-foreground">{c.place || 'Ohne Adresse'}</span>
              </span>
              <span className="shrink-0 text-xs font-medium text-primary">Verwenden</span>
            </button>
          ))}
        </div>
      ) : null}

      <p className="text-xs text-muted-foreground">Adresse, Telefon und Auftragsdetails ergänzt das Büro später.</p>
      <Button type="submit" size="lg" className="w-full" disabled={saving}>
        {saving ? <Loader2 className="animate-spin" /> : <Plus />} Weiter
      </Button>
      <Button type="button" variant="ghost" className="w-full" onClick={onBack} disabled={saving}>
        Zurück
      </Button>
    </form>
  )
}
