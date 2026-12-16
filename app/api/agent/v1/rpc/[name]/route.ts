import { NextRequest } from 'next/server'
import { agentJson, authorizeAgent, forwardToDatabase, readJsonBody } from '@/lib/ops/agent/handler'
import { isAgentRpc } from '@/lib/ops/agent/proxy'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest, { params }: { params: { name: string } }) {
  const denied = authorizeAgent(req)
  if (denied) return denied
  if (!isAgentRpc(params.name)) return agentJson({ error: 'Unbekannte Funktion.' }, 404)
  const parsed = await readJsonBody(req)
  if (!parsed.ok) return parsed.res
  return forwardToDatabase(`rpc/${params.name}`, new URLSearchParams(), 'POST', parsed.body ?? {})
}
