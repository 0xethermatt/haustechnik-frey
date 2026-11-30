import type { Metadata } from 'next'
import { requireSession } from '@/lib/ops/auth'
import { createClient } from '@/lib/ops/supabase/server'
import { loadDirectory, loadJobOptions } from '@/lib/ops/data/common'
import { PageHeader } from '@/components/ops/page-header'
import { ReportForm } from '@/components/ops/report-form/report-form'
import { newReportState } from '@/lib/ops/report-form-state'
import { InternalEntryForm } from '@/components/ops/internal-entry-form'
import { INTERNAL_KIND_TITLES, isInternalKind } from '@/lib/ops/domain/internal-work'
import { EmptyState } from '@/components/ops/page-header'
import { addDays, berlinToday, isoWeekday } from '@/lib/ops/domain/dates'
import { holidayName } from '@/lib/ops/domain/holidays'
import { loadWorkDays } from '@/lib/ops/data/time'
import { SchoolDaysForm } from '@/components/ops/school-days-form'

export const metadata: Metadata = { title: 'Neuer Arbeitsbericht' }

export default async function NewReportPage({ searchParams }: { searchParams: { auftrag?: string; art?: string } }) {
  const ctx = await requireSession()
  if (searchParams.art === 'schule') {
    const supabase = createClient()
    const isApprentice = ctx.employee?.employment_role === 'auszubildender'
    const today = berlinToday()
    const workDays = ctx.employee && isApprentice ? await loadWorkDays(supabase, { from: addDays(today, -20), to: today, employeeIds: [ctx.employee.id] }) : []
    const days = Array.from({ length: 21 }, (_, i) => addDays(today, -i))
      .filter((d) => isoWeekday(d) <= 5)
      .map((date) => {
        const wd = workDays.find((w) => w.work_date === date)
        return { date, isSchool: !!wd?.berufsschule, hasOtherWorkDay: !!wd && !wd.berufsschule, holiday: holidayName(date) }
      })
    return (
      <>
        <PageHeader title="Berufsschule" description="Berufsschultage eintragen, auch nachträglich" back={{ href: '/intern', label: 'Zurück' }} />
        {ctx.employee && isApprentice ? (
          <SchoolDaysForm employeeId={ctx.employee.id} days={days} today={today} />
        ) : (
          <div className="p-4">
            <EmptyState title="Nur für Auszubildende" description="Die Berufsschule kann nur bei Mitarbeitern mit der Beschäftigungsart „Auszubildender“ erfasst werden." />
          </div>
        )}
      </>
    )
  }
  if (isInternalKind(searchParams.art)) {
    return (
      <>
        <PageHeader title={INTERNAL_KIND_TITLES[searchParams.art]} description="Arbeit ohne Kunde, zählt zur Arbeitszeit" back={{ href: '/intern', label: 'Zurück' }} />
        {ctx.employee ? (
          <InternalEntryForm employeeId={ctx.employee.id} today={berlinToday()} initialKind={searchParams.art} />
        ) : (
          <div className="p-4">
            <EmptyState title="Kein Mitarbeiterdatensatz" description="Diese Erfassung ist nur für Mitarbeiter mit verknüpftem Mitarbeiterdatensatz möglich." />
          </div>
        )}
      </>
    )
  }
  const supabase = createClient()
  const [jobs, directory] = await Promise.all([loadJobOptions(supabase), loadDirectory(supabase)])
  const jobId = searchParams.auftrag && jobs.some((j) => j.id === searchParams.auftrag) ? searchParams.auftrag : null

  // „Zuletzt“: Baustellen der letzten 7 Tage (eigene Zeiten bzw. selbst geschriebene Berichte), „Heute geplant“: zugewiesen mit Beginn heute
  const today = berlinToday()
  const since = addDays(today, -7)
  const employeeId = ctx.employee?.id ?? null
  const recentRows = employeeId
    ? (await supabase.from('zeiteintraege').select('job_id, entry_date').eq('employee_id', employeeId).gte('entry_date', since).not('job_id', 'is', null).order('entry_date', { ascending: false }).limit(60)).data?.map((r) => r.job_id as string)
    : (await supabase.from('arbeitsberichte').select('job_id, report_date').eq('created_by', ctx.userId).gte('report_date', since).order('report_date', { ascending: false }).limit(30)).data?.map((r) => r.job_id as string)
  const recentJobIds = [...new Set(recentRows ?? [])].filter((id) => jobs.some((j) => j.id === id)).slice(0, 5)
  const assignedIds = employeeId
    ? new Set(((await supabase.from('auftragszuweisungen').select('job_id').eq('employee_id', employeeId)).data ?? []).map((a) => a.job_id as string))
    : new Set<string>()
  const plannedJobIds = jobs.filter((j) => j.start_date === today && assignedIds.has(j.id)).map((j) => j.id)

  return (
    <>
      <PageHeader title="Neuer Arbeitsbericht" back={{ href: '/intern', label: 'Zurück' }} />
      <ReportForm
        initial={{
          id: crypto.randomUUID(),
          isNew: true,
          version: null,
          status: 'entwurf',
          reviewComment: null,
          state: newReportState({ jobId, employeeId: ctx.employee?.id ?? null }),
        }}
        jobs={jobs}
        employees={directory.list}
        currentEmployeeId={ctx.employee?.id ?? null}
        isOffice={ctx.isOffice}
        canEdit
        recentJobIds={recentJobIds}
        plannedJobIds={plannedJobIds}
      />
    </>
  )
}
