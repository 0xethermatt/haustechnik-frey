export const AGENT_TABLES = [
  'kunden',
  'einsatzorte',
  'auftraege',
  'auftragszuweisungen',
  'auftragsfotos',
  'arbeitsberichte',
  'arbeitsbericht_taetigkeiten',
  'arbeitsbericht_material',
  'arbeitsbericht_zeiteintraege',
  'zeiteintraege',
  'arbeitstage',
  'fehlzeiten',
  'mitarbeiter',
  'katalogartikel',
  'aenderungsprotokoll',
] as const

/** Nur lesen (Änderungsprotokoll ist ohnehin unveränderlich). */
export const AGENT_READONLY_TABLES: readonly string[] = ['aenderungsprotokoll']

/** Bewusst ohne Löschfunktionen, Benutzer- und Rechteverwaltung. */
export const AGENT_RPCS = [
  'arbeitsbericht_speichern',
  'arbeitsbericht_pruefen',
  'arbeitsbericht_entwurf_loeschen',
  'kunden_dubletten_finden',
  'kunden_suchen',
  'auftraege_suchen',
  'auftrag_loeschvorschau',
  'mitarbeiter_verzeichnis',
  'mitarbeiter_erfassung_umschalten',
] as const

export const MAX_LIMIT = 500
export const DEFAULT_LIMIT = 100
export const MAX_BATCH = 50
