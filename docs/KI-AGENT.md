# KI-Agent-Zugang (GPT / andere Agenten)

Der Agent arbeitet über `/api/agent/v1/…` (Basic-Auth) als eigener Benutzer **„KI-Agent“ mit Büro-Rolle**. Es gelten die Zeilenrechte und
Prüfregeln der Datenbank wie für das Büro. Jede Änderung steht im Änderungsprotokoll unter diesem Benutzer.

**Möglich:** Lesen und Ändern von Kunden, Einsatzorten, Aufträgen, Zuweisungen, Berichten (über Funktionen), Zeiten,
Arbeitstagen, Fehlzeiten, Mitarbeitern (lesen), Katalog. Das Änderungsprotokoll ist nur lesbar.
**Nicht möglich:** Löschen, Benutzer- und Rechteverwaltung, Backup/Konfiguration.

## Einrichtung (einmalig, ca. 5 Minuten, kein Deploy nötig)
1. In der Plattform unter **Benutzer** einen Benutzer anlegen: Name **„KI-Agent“** (genau so), Rolle **Büro**, eigene E-Mail-Adresse.
   Den Einladungslink öffnen und ein langes, zufälliges Passwort setzen.
2. Im Custom GPT unter **Actions**: Schema von `https://<domain>/api/agent/v1/openapi.json` importieren,
   Authentifizierung **API-Schlüssel → Auth Type „Bearer“**, als Schlüssel `email:passwort` eintragen (E-Mail und Passwort des Agent-Benutzers, mit Doppelpunkt, ohne Leerzeichen).
   (Alternativ „Basic“ mit dem base64-Wert von `email:passwort`.)

Nur Konten mit dem Namen „KI-Agent“ und der Rolle Büro werden akzeptiert; normale Konten funktionieren an der Schnittstelle nicht.

## Sperren / Passwort tauschen
- Sofort sperren: Benutzer „KI-Agent“ unter **Benutzer** deaktivieren (wirkt nach spätestens 5 Minuten).
- Passwort tauschen: „Passwort vergessen“ für den Agent-Benutzer und das neue Passwort im GPT eintragen.

## Aufrufe
- `GET /api/agent/v1/rest/{tabelle}?select=…&where=status=eq.offen&order=…&limit=…`
- `POST /api/agent/v1/rest/{tabelle}` (Objekt oder Liste, höchstens 50)
- `PATCH /api/agent/v1/rest/{tabelle}?id=<uuid>` (Filter ist Pflicht)
- `POST /api/agent/v1/rpc/{funktion}` – `arbeitsbericht_speichern`, `arbeitsbericht_pruefen`, `kunden_dubletten_finden`, `kunden_suchen`, `auftraege_suchen` u. a.

## Datenschutz
Kundendaten und Arbeitszeiten gehen an den Anbieter des Agenten. Vorher AVV abschließen und Training mit den Daten ausschalten.
