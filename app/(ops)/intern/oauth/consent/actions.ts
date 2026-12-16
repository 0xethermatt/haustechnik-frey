'use server'

import { redirect } from 'next/navigation'
import { createClient } from '@/lib/ops/supabase/server'
import { getSessionContext } from '@/lib/ops/auth'

const ID = /^[A-Za-z0-9_-]{8,200}$/

export async function decideAuthorization(formData: FormData) {
  const id = String(formData.get('authorization_id') ?? '')
  const decision = formData.get('decision') === 'approve' ? 'approve' : 'deny'
  if (!ID.test(id)) redirect('/intern/oauth/consent?fehler=1')
  const ctx = await getSessionContext()
  if (!ctx || ctx.roles.length === 0) redirect(`/intern/login?next=${encodeURIComponent(`/intern/oauth/consent?authorization_id=${id}`)}`)

  const supabase = createClient()
  const res =
    decision === 'approve'
      ? await supabase.auth.oauth.approveAuthorization(id, { skipBrowserRedirect: true })
      : await supabase.auth.oauth.denyAuthorization(id, { skipBrowserRedirect: true })
  if (res.error || !res.data?.redirect_url) {
    console.error('[oauth-consent]', JSON.stringify({ decision, code: res.error?.code, status: res.error?.status }))
    redirect('/intern/oauth/consent?fehler=1')
  }
  redirect(res.data.redirect_url)
}
