import { NextRequest } from 'next/server'
import { handleMcpPost, methodNotAllowed } from '@/lib/ops/mcp/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** MCP über Streamable HTTP (zustandslos, JSON-Antworten). Nur POST; ein SSE-Stream wird nicht angeboten. */
export function POST(req: NextRequest) {
  return handleMcpPost(req)
}
export const GET = methodNotAllowed
export const DELETE = methodNotAllowed
