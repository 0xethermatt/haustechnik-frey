import { NextResponse } from 'next/server'
import { protectedResourceMetadata, publicOrigin } from '@/lib/ops/mcp/http'

export const dynamic = 'force-dynamic'

export function GET(req: Request) {
  return NextResponse.json(protectedResourceMetadata(publicOrigin(req)), {
    headers: { 'Cache-Control': 'public, max-age=300', 'Access-Control-Allow-Origin': '*' },
  })
}
