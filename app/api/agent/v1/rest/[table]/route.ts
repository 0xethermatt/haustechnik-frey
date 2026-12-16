import { NextRequest, NextResponse } from 'next/server'
import { agentJson, authorizeAgent, forwardToDatabase, readJsonBody } from '@/lib/ops/agent/handler'
import { buildQuery, hasRowFilter, isAgentTable, isReadonlyTable } from '@/lib/ops/agent/proxy'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Ctx = { params: { table: string } }

export async function GET(req: NextRequest, { params }: Ctx) {
  const auth = await authorizeAgent(req)
  if (auth instanceof NextResponse) return auth
  if (!isAgentTable(params.table)) return agentJson({ error: 'Unbekannte Tabelle.' }, 404)
  return forwardToDatabase(auth.token, params.table, buildQuery(req.nextUrl.searchParams), 'GET')
}

export async function POST(req: NextRequest, { params }: Ctx) {
  const auth = await authorizeAgent(req)
  if (auth instanceof NextResponse) return auth
  if (!isAgentTable(params.table)) return agentJson({ error: 'Unbekannte Tabelle.' }, 404)
  if (isReadonlyTable(params.table)) return agentJson({ error: 'Tabelle ist schreibgeschützt.' }, 403)
  const parsed = await readJsonBody(req)
  if (!parsed.ok) return parsed.res
  return forwardToDatabase(auth.token, params.table, new URLSearchParams(), 'POST', parsed.body)
}

export async function PATCH(req: NextRequest, { params }: Ctx) {
  const auth = await authorizeAgent(req)
  if (auth instanceof NextResponse) return auth
  if (!isAgentTable(params.table)) return agentJson({ error: 'Unbekannte Tabelle.' }, 404)
  if (isReadonlyTable(params.table)) return agentJson({ error: 'Tabelle ist schreibgeschützt.' }, 403)
  const query = buildQuery(req.nextUrl.searchParams)
  if (!hasRowFilter(query)) return agentJson({ error: 'Änderungen brauchen einen Filter (z. B. id).' }, 400)
  const parsed = await readJsonBody(req)
  if (!parsed.ok) return parsed.res
  if (Array.isArray(parsed.body)) return agentJson({ error: 'Ein Objekt mit den zu ändernden Feldern senden.' }, 400)
  query.delete('limit')
  return forwardToDatabase(auth.token, params.table, query, 'PATCH', parsed.body)
}
