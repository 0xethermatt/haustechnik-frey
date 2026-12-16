# MCP-Zugang für ChatGPT Business (nur lesend)

ChatGPT verbindet sich als benutzerdefinierte App (MCP) mit der Betriebsplattform und liest Kunden, Aufträge,
Arbeitsberichte, Material und Zeiten. Es wird nichts verändert.

- **MCP-Serveradresse:** `https://haustechnik-frey.de/api/mcp`
- **Anmeldung:** OAuth 2.1 mit PKCE. Der Anmeldeserver ist Supabase Auth, die Zustimmungsseite liegt unter `/intern/oauth/consent`.
- **Rechte:** Jede Person meldet sich mit dem eigenen Konto an. Es gelten ihre Rolle und die Zeilenrechte der Datenbank
  (Mitarbeiter sehen nur eigene und zugewiesene Aufträge und Berichte, das Büro sieht alles).

## Wie es funktioniert
1. ChatGPT ruft `/api/mcp` ohne Token auf und bekommt `401` mit Verweis auf `/.well-known/oauth-protected-resource/api/mcp`.
2. Dort steht der Anmeldeserver (`https://<projekt>.supabase.co/auth/v1`). ChatGPT registriert sich dort selbst (dynamische Client-Registrierung).
3. Die Person meldet sich in der Plattform an und bestätigt auf der Seite „Zugriff erlauben?“.
4. ChatGPT erhält ein Token und ruft damit `POST /api/mcp` auf (Streamable HTTP, zustandslos, JSON-Antworten).
5. Der Server prüft das Token bei Supabase und fragt die Daten über die bestehende REST-Schicht (`lib/ops/agent`) mit **diesem Token** ab.
   Die Datenbankregeln (RLS) entscheiden, was sichtbar ist. Es gibt keinen Generalschlüssel.

## Werkzeuge (alle nur lesend)
`kunden_suchen`, `kunde_abrufen`, `auftraege_suchen`, `auftrag_abrufen`, `arbeitsberichte_suchen`, `arbeitsbericht_abrufen`,
`material_suchen`, `zeiteintraege_suchen`, `arbeitstage_suchen`, `mitarbeiter_liste`.
Höchstens 100 Treffer pro Abfrage, 90 Anfragen pro Minute und Benutzer.

## Einrichtung

### A) Supabase (einmalig, im Dashboard des Projekts)
1. **Authentication → OAuth Server** öffnen (Beta-Funktion).
2. **Enable the Supabase OAuth Server** einschalten.
3. **Site URL** prüfen: `https://haustechnik-frey.de/intern` (so steht sie bereits für die Anmeldung).
4. **Authorization Path:** `/oauth/consent`
5. **Allow Dynamic OAuth Apps** einschalten (ChatGPT registriert sich selbst).
6. Speichern.

Kein SQL-Update, kein Neustart und keine neuen Vercel-Variablen nötig. Zugangsdaten stehen nicht im Quellcode.

### B) Vercel
Nichts zu tun, sobald dieser Stand ausgeliefert ist. Optional:
- `MCP_PUBLIC_URL` – nur setzen, wenn die öffentliche Adresse von der automatisch erkannten abweicht (z. B. `https://haustechnik-frey.de`).
- `MCP_ALLOWED_ORIGINS` – weitere erlaubte Browser-Origins, kommagetrennt (Standard: ChatGPT und die eigene Domain).

Falls Vercels Sicherheitscheck („Security Checkpoint“) ChatGPT blockiert (Antwort `403` mit HTML-Seite):
Vercel → Project → **Firewall** → Regel anlegen, die `/api/mcp` und `/.well-known/*` durchlässt (Bypass bzw. Allow).

### C) ChatGPT Business
Die Bezeichnungen können je nach Version leicht abweichen.
1. Ein **Workspace-Admin** öffnet **Einstellungen → Workspace-Einstellungen → Apps / Connectors → Erweitert** und aktiviert den **Entwicklermodus**
   (benutzerdefinierte MCP-Apps).
2. **Erstellen / Neue App** wählen und eintragen:
   - **Name:** Frey Betriebsplattform
   - **Beschreibung:** Liest Kunden, Aufträge, Arbeitsberichte, Material und Zeiten (nur lesend)
   - **MCP-Server-URL:** `https://haustechnik-frey.de/api/mcp`
   - **Authentifizierung:** **OAuth**
   - **Client-ID / Client-Secret:** leer lassen (dynamische Registrierung). Unter „Erweiterte OAuth-Einstellungen“ erscheinen die erkannten Adressen von Supabase.
   - Hinweis zum Vertrauen bestätigen und **Erstellen**.
3. **Verbinden** wählen. Es öffnet sich die Plattform: anmelden, dann **Erlauben**.
4. Im Chat die App über das **+**-Menü bzw. im Entwicklermodus auswählen und fragen, z. B. „Welche Arbeitsberichte sind noch eingereicht?“.
5. Soll die App für das Team verfügbar sein, veröffentlicht der Admin sie im Workspace. Jede Person verbindet sich dann mit dem eigenen Konto.

## Testen
- Ohne Anmeldung: `curl -i -X POST https://haustechnik-frey.de/api/mcp` → `401` und Header `www-authenticate: Bearer … resource_metadata="…"`.
- Metadaten: `https://haustechnik-frey.de/.well-known/oauth-protected-resource/api/mcp` → JSON mit `authorization_servers`.
- Komplett (lokal, Supabase mit OAuth-Server und `npm run dev` laufen): `npm run test:mcp` – registriert einen Client, meldet an,
  erteilt die Zustimmung, holt das Token und ruft alle Werkzeuge mit dem offiziellen MCP-Client ab.
- Unit-Tests: `tests/unit/mcp.test.ts`.

## Sicherheit
- Das Zugriffstoken ist ein normales Supabase-Token der Person (1 Stunde gültig, mit Refresh-Token). Der MCP-Server bietet nur lesende
  Werkzeuge an; das Token selbst würde die Supabase-Schnittstelle technisch auch für Schreibzugriffe akzeptieren. Deshalb: Zugriff nur
  für Konten erlauben, die ChatGPT nutzen sollen, und Tokens nicht weitergeben.
- Die Zustimmungsseite zeigt Anwendung und Rückkehradresse und ist gegen Einbettung geschützt (`frame-ancestors 'none'`).
- Ein deaktiviertes Konto bzw. eines ohne Rolle wird abgewiesen (nach spätestens 1 Minute, wegen Zwischenspeicher).
- Anfragen aus fremden Browser-Origins werden abgelehnt.
- Inhalte aus der Datenbank (Notizen, Beschreibungen) sind unvertrauenswürdige Daten für das Modell. Der Zugang ist deshalb nur lesend.
- Datenschutz: Kundendaten und Arbeitszeiten gehen an ChatGPT. Business-Tarif mit Auftragsverarbeitungsvertrag, Training mit den Daten aus.

## Zugriff entziehen
- Eine Person: Konto unter **Zugänge** deaktivieren, dann wirkt es nach spätestens 1 Minute.
- Eine App: Supabase → **Authentication → OAuth Apps** → App löschen bzw. Zustimmungen widerrufen.
- Alles: **OAuth Server** in Supabase ausschalten.

## Fehlersuche
| Meldung | Ursache |
|---|---|
| ChatGPT: „Server unterstützt kein OAuth / keine Registrierung“ | **Allow Dynamic OAuth Apps** in Supabase ist aus. |
| Zustimmungsseite: „Anfrage abgelaufen oder ungültig“ | Verbindung in ChatGPT neu starten. Die Anfrage gilt nur kurz. |
| `403` mit „Security Checkpoint“ | Vercel-Firewall, siehe B). |
| `403` „kein Zugriff auf die Betriebsplattform“ | Konto inaktiv oder ohne Rolle. |
| Nach Anmeldung geht es auf die Startseite statt zur Zustimmung | Konto hat noch das Startpasswort: erst eigenes Passwort setzen, dann Verbindung neu starten. |
| Leere Listen | Die Rolle sieht diese Daten nicht (z. B. Mitarbeiter ohne Zuweisung). |
