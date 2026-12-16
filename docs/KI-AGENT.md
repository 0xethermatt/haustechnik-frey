# KI-Agent-Zugang (GPT / andere Agenten)

Der Agent arbeitet über `/api/agent/v1/…` als eigener Benutzer **„KI-Agent“ mit Büro-Rolle**. Es gelten die Zeilenrechte und
Prüfregeln der Datenbank wie für das Büro. Jede Änderung steht im Änderungsprotokoll unter diesem Benutzer.

**Möglich:** Lesen und Ändern von Kunden, Einsatzorten, Aufträgen, Zuweisungen, Berichten (über Funktionen), Zeiten,
Arbeitstagen, Fehlzeiten, Mitarbeitern (lesen), Katalog. Das Änderungsprotokoll ist nur lesbar.
**Nicht möglich:** Löschen, Benutzer- und Rechteverwaltung, Backup/Konfiguration.

## Einrichtung (einmalig)
1. In der Plattform unter **Benutzer** einen Benutzer „KI-Agent“ mit Rolle **Büro** anlegen (eigene Adresse, z. B. `agent@…`).
   Passwort über den Einladungslink setzen (lang, zufällig).
2. In Vercel (Project → Settings → Environment Variables, Production) drei Werte setzen und neu deployen:
   - `AGENT_EMAIL` – E-Mail des Agent-Benutzers
   - `AGENT_PASSWORD` – dessen Passwort
   - `AGENT_API_KEY` – zufälliger Schlüssel, mindestens 32 Zeichen (z. B. `openssl rand -hex 32`)
3. Im Custom GPT unter **Actions**: Schema von `https://<domain>/api/agent/v1/openapi.json` importieren,
   Authentifizierung **API-Schlüssel → Bearer** mit `AGENT_API_KEY`.

Ohne diese Variablen antwortet die Schnittstelle mit 503 (ausgeschaltet).

## Sperren / Schlüssel tauschen
- Sofort sperren: `AGENT_API_KEY` in Vercel löschen oder ändern und neu deployen, oder den Benutzer unter **Benutzer** deaktivieren.
- Neuen Schlüssel im GPT eintragen.

## Aufrufe
- `GET /api/agent/v1/rest/{tabelle}?select=…&where=status=eq.offen&order=…&limit=…`
- `POST /api/agent/v1/rest/{tabelle}` (Objekt oder Liste, höchstens 50)
- `PATCH /api/agent/v1/rest/{tabelle}?id=<uuid>` (Filter ist Pflicht)
- `POST /api/agent/v1/rpc/{funktion}` – `arbeitsbericht_speichern`, `arbeitsbericht_pruefen`, `kunden_dubletten_finden`, `kunden_suchen`, `auftraege_suchen` u. a.

## Datenschutz
Kundendaten und Arbeitszeiten gehen an den Anbieter des Agenten. Vorher AVV abschließen und Training mit den Daten ausschalten.
