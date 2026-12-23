# Einkaufsroute Lahr

Einkaufsliste rein, kürzester Weg durch den Markt raus. Persönliche Web-App für EDEKA Kohler in Lahr.

- Tippen mit Vorschlägen („Nu“ → Nudeln) oder ganze Liste einfügen
- Kürzeste Route vom Eingang zur Kasse (Held-Karp bis 13 Stopps, sonst Nearest-Neighbour + 2-opt), Tiefkühl optional zuletzt
- Im Markt Stopp für Stopp: Richtungshinweis (links/rechts/geradeaus/umdrehen), Abhaken, Überspringen, „Ich bin hier“ mit Neuplanung
- Lernt: unbekannte Artikel einmal zuordnen, dann merkt sich die App das (nur auf dem Gerät)
- Optional: CSV-Export vom Markt (Artikel, EAN, Regal) importieren für Regalnummern und Barcode-Scan (Android/Chrome)
- Teilen per Link und QR-Code, installierbar als App (PWA), offline nutzbar
- Kein Backend, keine Cookies, kein Tracking, keine externen Dienste

## Lokal starten

```bash
python3 -m http.server 8000
# http://localhost:8000
```

## Tests

```bash
node --test tests/*.test.mjs
```

## Deploy (GitHub Pages)

Öffentliches Repo, Pages aus `main` / root. `.nojekyll` liegt bei. Nach Änderungen `VERSION` in `sw.js` hochzählen, damit Handys die neue Version laden.

## Daten pflegen

- `data/lahr-kohler.json`: Marktplan (Raster 36 × 62, ca. 1 m pro Feld), Hindernisse, Bereiche mit Standpunkt (`anchor`), Abteilung → Bereich
- `data/departments.json`: Abteilungen mit Suchbegriffen
- `VERIFY.md`: was noch im Markt zu prüfen ist

## Weiteren Markt hinzufügen

Neue JSON-Datei im Format von `data/lahr-kohler.json` anlegen und in `js/app.js` (`boot`) laden.

## Lizenzen

Code: MIT. Schriften Inter und Space Grotesk: SIL Open Font License (siehe `fonts/`). QR-Code: qrcode-generator von Kazuhiko Arase, MIT.
