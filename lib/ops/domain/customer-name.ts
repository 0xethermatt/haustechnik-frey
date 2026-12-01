/** Ein Namensfeld → Vorname/Nachname oder Firma. Für die Schnellanlage von Kunden. */

export interface ParsedCustomerName {
  first_name: string | null
  last_name: string | null
  company_name: string | null
}

const COMPANY_WORDS =
  /\b(gmbh|mbh|kg|ag|ohg|gbr|ug|e\.?\s?k\.?|e\.?\s?v\.?|co\.?|bau|firma|werkstatt|autohaus|apotheke|hotel|schule|kindergarten|gemeinde|stadt|gasthaus|restaurant|kirche|verein|kita)\b/i
/** Teile, die auch mitten in einem Wort eine Firma anzeigen („Zahnarztpraxis“, „Hausverwaltung“). */
const COMPANY_PARTS = /(praxis|verwaltung|bäckerei|metzgerei|stadtwerke|wohnbau|immobilien|sanitär|heizung)/i

const NAME_PARTICLES = new Set(['von', 'van', 'vom', 'de', 'der', 'den', 'zu', 'zur', 'zum', 'ter', 'ten', 'al', 'el', 'da', 'di'])

export function parseCustomerName(input: string): ParsedCustomerName {
  const text = input.trim().replace(/\s+/g, ' ')
  if (!text) return { first_name: null, last_name: null, company_name: null }
  if (COMPANY_WORDS.test(text) || COMPANY_PARTS.test(text) || /\d/.test(text)) return { first_name: null, last_name: null, company_name: text }
  const words = text.split(' ')
  if (words.length === 1) return { first_name: null, last_name: words[0], company_name: null }
  let lastStart = words.length - 1
  while (lastStart > 1 && NAME_PARTICLES.has(words[lastStart - 1].toLowerCase())) lastStart--
  return { first_name: words.slice(0, lastStart).join(' '), last_name: words.slice(lastStart).join(' '), company_name: null }
}

/** Anzeigename aus den geparsten Teilen. */
export function displayCustomerName(p: ParsedCustomerName): string {
  return p.company_name || [p.first_name, p.last_name].filter(Boolean).join(' ')
}
