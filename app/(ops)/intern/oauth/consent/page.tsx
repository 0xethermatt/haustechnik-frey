import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { AuthCard } from '@/components/ops/auth-card'
import { SubmitButton } from '@/components/ops/submit-button'
import { getSessionContext } from '@/lib/ops/auth'
import { APP_ROLE_LABELS } from '@/lib/ops/domain/labels'
import { createClient } from '@/lib/ops/supabase/server'
import { decideAuthorization } from './actions'

export const metadata: Metadata = { title: 'Zugriff erlauben' }
export const dynamic = 'force-dynamic'

const ID = /^[A-Za-z0-9_-]{8,200}$/

const SCOPE_LABELS: Record<string, string> = {
  openid: 'Ihre Anmeldung bestätigen',
  email: 'Ihre E-Mail-Adresse sehen',
  profile: 'Ihren Namen sehen',
  offline_access: 'Verbunden bleiben, ohne erneut zu fragen',
}

function Notice({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <AuthCard title={title}>
      <p className="text-sm text-gray-600">{children}</p>
    </AuthCard>
  )
}

export default async function ConsentPage({ searchParams }: { searchParams: { authorization_id?: string; fehler?: string } }) {
  const id = searchParams.authorization_id ?? ''
  if (searchParams.fehler) return <Notice title="Das hat nicht geklappt">Die Anfrage ist abgelaufen oder ungültig. Bitte die Verbindung in ChatGPT erneut starten.</Notice>
  if (!ID.test(id)) return <Notice title="Ungültige Anfrage">Es fehlt die Autorisierungs-ID. Bitte die Verbindung in ChatGPT erneut starten.</Notice>

  const ctx = await getSessionContext()
  if (!ctx) redirect(`/intern/login?next=${encodeURIComponent(`/intern/oauth/consent?authorization_id=${id}`)}`)
  if (ctx.roles.length === 0) return <Notice title="Kein Zugriff">Dieses Konto hat keine Rolle in der Betriebsplattform.</Notice>

  const supabase = createClient()
  const { data, error } = await supabase.auth.oauth.getAuthorizationDetails(id)
  if (error || !data) return <Notice title="Das hat nicht geklappt">Die Anfrage ist abgelaufen oder ungültig. Bitte die Verbindung in ChatGPT erneut starten.</Notice>
  if (!('authorization_id' in data)) redirect(data.redirect_url)

  const scopes = data.scope.split(/\s+/).filter(Boolean)
  const roles = ctx.roles.map((r) => APP_ROLE_LABELS[r]).join(' · ')
  let redirectHost = data.redirect_uri
  try {
    redirectHost = new URL(data.redirect_uri).host
  } catch {
    // Anzeige bleibt der Rohwert
  }

  return (
    <AuthCard title="Zugriff erlauben?" description={`${data.client.name} möchte auf die Betriebsplattform zugreifen.`}>
      <div className="space-y-4 text-sm text-gray-700">
        <div className="rounded-xl bg-gray-50 p-3">
          <p>
            Angemeldet als <strong>{ctx.profile.display_name || ctx.email}</strong>
          </p>
          <p className="text-gray-500">Rolle: {roles}</p>
        </div>
        <div>
          <p className="font-semibold text-[#2D1140]">Die Anwendung darf</p>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            <li>Kunden, Aufträge, Arbeitsberichte, Material und Zeiten lesen, so weit Ihre Rolle es erlaubt</li>
            {scopes.map((s) => (SCOPE_LABELS[s] ? <li key={s}>{SCOPE_LABELS[s]}</li> : null))}
          </ul>
          <p className="mt-2 text-gray-500">Es werden nur lesende Abfragen angeboten. Daten werden nicht verändert.</p>
        </div>
        <p className="text-xs text-gray-500">
          Anwendung: {data.client.name} · Rückkehr zu: {redirectHost}
        </p>
        <form action={decideAuthorization} className="flex gap-3">
          <input type="hidden" name="authorization_id" value={id} />
          <SubmitButton name="decision" value="deny" variant="outline" className="flex-1" size="lg">
            Ablehnen
          </SubmitButton>
          <SubmitButton name="decision" value="approve" variant="brand" className="flex-1" size="lg" pendingLabel="Einen Moment …">
            Erlauben
          </SubmitButton>
        </form>
      </div>
    </AuthCard>
  )
}
