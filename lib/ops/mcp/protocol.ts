import { z } from 'zod'
import { TOOL_INDEX, ToolError, toolListing, type ToolContext } from './tools'

export const SUPPORTED_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'] as const
export const SERVER_INFO = { name: 'frey-haustechnik-betrieb', title: 'Frey Haustechnik Betriebsplattform', version: '1.0.0' }

const INSTRUCTIONS =
  'Nur lesender Zugriff auf die Betriebsplattform von Frey Haustechnik (Kunden, Aufträge, Arbeitsberichte, Material, Zeiterfassung). ' +
  'Es gelten die Rechte des angemeldeten Benutzers. Zeiten sind in Minuten gespeichert; Daten im Format JJJJ-MM-TT. ' +
  'Für Abfragen nach Kunden zuerst kunden_suchen aufrufen und die ID weiterverwenden.'

export const RPC = { PARSE: -32700, INVALID: -32600, METHOD: -32601, PARAMS: -32602, INTERNAL: -32603 } as const

export interface RpcRequest {
  jsonrpc: '2.0'
  id?: string | number | null
  method?: string
  params?: Record<string, unknown>
  result?: unknown
  error?: unknown
}

type RpcResponse = { jsonrpc: '2.0'; id: string | number | null; result?: unknown; error?: { code: number; message: string } }

const fail = (id: RpcResponse['id'], code: number, message: string): RpcResponse => ({ jsonrpc: '2.0', id, error: { code, message } })

const MAX_TEXT = 60_000

export async function handleRpc(msg: unknown, ctx: ToolContext): Promise<RpcResponse | null> {
  if (typeof msg !== 'object' || msg === null || (msg as RpcRequest).jsonrpc !== '2.0') return fail(null, RPC.INVALID, 'Ungültige JSON-RPC-Nachricht.')
  const req = msg as RpcRequest
  const hasId = req.id !== undefined && req.id !== null
  // Antworten oder Benachrichtigungen des Clients: nichts zurückzusenden.
  if (!hasId && (req.method !== undefined || req.result !== undefined || req.error !== undefined)) return null
  if (!hasId) return fail(null, RPC.INVALID, 'Anfrage ohne ID.')
  const id = req.id as string | number
  if (typeof req.method !== 'string') return null

  switch (req.method) {
    case 'initialize': {
      const wanted = typeof req.params?.protocolVersion === 'string' ? req.params.protocolVersion : ''
      const protocolVersion = (SUPPORTED_VERSIONS as readonly string[]).includes(wanted) ? wanted : SUPPORTED_VERSIONS[0]
      return {
        jsonrpc: '2.0',
        id,
        result: { protocolVersion, capabilities: { tools: { listChanged: false } }, serverInfo: SERVER_INFO, instructions: INSTRUCTIONS },
      }
    }
    case 'ping':
      return { jsonrpc: '2.0', id, result: {} }
    case 'tools/list':
      return { jsonrpc: '2.0', id, result: { tools: toolListing() } }
    case 'tools/call': {
      const name = typeof req.params?.name === 'string' ? req.params.name : ''
      const tool = TOOL_INDEX.get(name)
      if (!tool) return fail(id, RPC.PARAMS, `Unbekanntes Werkzeug: ${name.slice(0, 60)}`)
      const parsed = tool.input.safeParse(req.params?.arguments ?? {})
      if (!parsed.success) {
        const detail = parsed.error.issues.map((i) => `${i.path.join('.') || 'Eingabe'}: ${i.message}`).join('; ')
        return { jsonrpc: '2.0', id, result: toolError(`Ungültige Eingabe – ${detail}`) }
      }
      try {
        const data = await tool.run(parsed.data as never, ctx)
        let text = JSON.stringify(data)
        if (text.length > MAX_TEXT) {
          text = JSON.stringify({ hinweis: 'Antwort zu groß. Bitte limit verkleinern oder Filter setzen.', anzahl: (data as { anzahl?: number }).anzahl ?? null })
          return { jsonrpc: '2.0', id, result: toolError(text) }
        }
        return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text }], structuredContent: data, isError: false } }
      } catch (e) {
        return { jsonrpc: '2.0', id, result: toolError(e instanceof ToolError ? e.message : 'Die Abfrage konnte nicht ausgeführt werden.') }
      }
    }
    default:
      return fail(id, RPC.METHOD, `Methode nicht unterstützt: ${req.method.slice(0, 60)}`)
  }
}

function toolError(message: string) {
  return { content: [{ type: 'text', text: message }], isError: true }
}

export const messageSchema = z.union([z.array(z.unknown()).min(1).max(20), z.record(z.string(), z.unknown())])
