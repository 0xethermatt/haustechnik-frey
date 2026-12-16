import { AGENT_RPCS, AGENT_TABLES, MAX_LIMIT } from './config'

export function agentOpenApi(serverUrl: string) {
  const bearer = [{ bearerAuth: [] }]
  return {
    openapi: '3.1.0',
    info: {
      title: 'Frey Haustechnik – Betriebsplattform',
      version: '1.0.0',
      description:
        'Lesen und Bearbeiten der Betriebsdaten (Kunden, Aufträge, Arbeitsberichte, Zeiten). Es gelten dieselben Rechte wie für das Büro. ' +
        'Löschen, Benutzer- und Rechteverwaltung sind nicht möglich. Alle Änderungen stehen im Änderungsprotokoll unter dem Agent-Benutzer. ' +
        'Spalten- und Statuswerte sind deutsch bzw. englisch wie in der Datenbank (z. B. auftraege.status, arbeitsberichte.status). ' +
        'Berichte werden nur über die Funktionen arbeitsbericht_speichern (p: JSON) und arbeitsbericht_pruefen (approve | request_correction) geändert.',
    },
    servers: [{ url: serverUrl }],
    components: { securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer' } } },
    security: bearer,
    paths: {
      '/api/agent/v1/rest/{table}': {
        get: {
          operationId: 'listRows',
          summary: 'Zeilen lesen (gefiltert, sortiert)',
          parameters: [
            { name: 'table', in: 'path', required: true, schema: { type: 'string', enum: [...AGENT_TABLES] } },
            { name: 'select', in: 'query', schema: { type: 'string' }, description: 'Spalten, z. B. "id,title,status,kunden(last_name,company_name)". Standard: *' },
            { name: 'where', in: 'query', schema: { type: 'string' }, description: 'Filter, z. B. "status=eq.in_bearbeitung&start_date=gte.2026-12-01". Operatoren: eq, neq, gt, gte, lt, lte, like, ilike, in, is.' },
            { name: 'id', in: 'query', schema: { type: 'string' }, description: 'Kurzform für id=eq.<uuid>' },
            { name: 'order', in: 'query', schema: { type: 'string' }, description: 'z. B. "created_at.desc"' },
            { name: 'limit', in: 'query', schema: { type: 'integer', maximum: MAX_LIMIT } },
            { name: 'offset', in: 'query', schema: { type: 'integer' } },
          ],
          responses: { '200': { description: 'Liste von Zeilen' } },
        },
        post: {
          operationId: 'createRows',
          summary: 'Zeile(n) anlegen (Objekt oder Liste, höchstens 50)',
          parameters: [{ name: 'table', in: 'path', required: true, schema: { type: 'string', enum: [...AGENT_TABLES] } }],
          requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', additionalProperties: true } } } },
          responses: { '201': { description: 'Angelegte Zeile(n)' } },
        },
        patch: {
          operationId: 'updateRows',
          summary: 'Zeile ändern – Filter (id oder where) ist Pflicht',
          parameters: [
            { name: 'table', in: 'path', required: true, schema: { type: 'string', enum: [...AGENT_TABLES] } },
            { name: 'id', in: 'query', schema: { type: 'string' } },
            { name: 'where', in: 'query', schema: { type: 'string' } },
          ],
          requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', additionalProperties: true } } } },
          responses: { '200': { description: 'Geänderte Zeile(n)' } },
        },
      },
      '/api/agent/v1/rpc/{name}': {
        post: {
          operationId: 'callFunction',
          summary: 'Datenbankfunktion aufrufen (Berichte speichern/prüfen, Dublettenprüfung, Suche)',
          parameters: [{ name: 'name', in: 'path', required: true, schema: { type: 'string', enum: [...AGENT_RPCS] } }],
          requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', additionalProperties: true } } } },
          responses: { '200': { description: 'Ergebnis der Funktion' } },
        },
      },
    },
  }
}
