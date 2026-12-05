# Vogelatlas Costa Rica

Eigenständige Web-App (unabhängig von der Ausgaben-App in `../public`): Vögel Costa Ricas mit Lebensraum,
Karte der Beobachtungsorte, bester Reisezeit, Abhak-Liste und Beispielfotos.

## Funktionen

- **Vögel**: 133 Arten mit deutschem/englischem/lateinischem Namen, Familie, Habitaten, Tageszeit, Tipp, Monatsbalken.
  Filter nach Lebensraum, Ort, Monat, Status (gesehen/offen), Endemiten, Suche.
  Sortierung „Beste Chance“ = Häufigkeit am Ort × Wahrscheinlichkeit im gewählten Monat.
- **Karte**: 24 Orte (Monteverde, Tortuguero, Carara, Osa …). Ohne Auswahl zeigt die Zahl pro Ort, wie viele Arten im
  gewählten Monat eine gute Chance haben. Mit „Auf der Karte zeigen“ siehst du, wo und wie wahrscheinlich *eine* Art vorkommt.
  Tipp auf einen Ort: Artenliste mit Häkchen.
- **Meine Liste**: angekreuzte Arten mit Datum, Ort und Notiz; Fortschritt nach Lebensraum/Familie;
  Export/Import (JSON) und Kopieren als Text. Gespeichert wird im Browser (localStorage).
- **Bilder**: Je Art ein Foto aus Wikipedia (Abfrage über den lateinischen Namen), im Detail bis zu 6 weitere aus Wikimedia
  Commons mit Urheber und Lizenz. Alles wird erst im Browser geladen und danach vom Service Worker für Offline-Nutzung
  gespeichert („Fotos für Offline vorladen“ in *Meine Liste*).
- **Offline**: Service Worker hält App, Fotos und besuchte Kartenkacheln vor. Ohne Kacheln zeigt die Karte einen
  schematischen Umriss mit allen Orten.

## Dateien

| Datei | Inhalt |
|---|---|
| `data.js` | **Alle Daten**: Habitate, Orte (Koordinaten), Arten. Hier ergänzen oder korrigieren. |
| `app.js` | Logik (Filter, Karte, Detailblatt, Listen, Foto-Abruf) |
| `style.css`, `index.html` | Oberfläche (mobil zuerst) |
| `sw.js`, `manifest.webmanifest`, `icon*` | Offline/Installierbar |
| `vendor/leaflet/` | Leaflet 1.9.4 (BSD-2), lokal eingebunden |

Kein Build-Schritt. Lokal starten: `python3 -m http.server -d vogelatlas 8000` → http://localhost:8000
(für den Service Worker ist `localhost` oder HTTPS nötig). Bei Änderungen an den App-Dateien `APP` in `sw.js` hochzählen.

## Datenformat (`data.js`)

```js
B("quetzal", "Quetzal", "Resplendent Quetzal", "Pharomachrus mocinno", "Trogone",
  "nw hp",              // Habitate
  "sg3 mv2 tp2 cm1",    // Orte mit Häufigkeit 1 (mit Glück) bis 3 (Standardort)
  "223332111112",       // Jan..Dez: 0 nicht da · 1 selten · 2 gut möglich · 3 beste Zeit
  "früh (6–9 Uhr)", "Tipptext", "h")   // Flags: e Endemit · z Zugvogel · s selten · h Highlight · n nachtaktiv
```

## Grenzen

- Die Angaben sind aus Feldführer-/eBird-Wissen von Hand zusammengestellt und als **Planungshilfe** gedacht, nicht
  als wissenschaftliche Verbreitungskarte. Monate und Häufigkeiten bitte vor Ort mit Guides/eBird gegenprüfen.
- Deutsche Namen sind nur dort eingetragen, wo sie gängig sind; sonst steht der englische Name vorn.
- Fotos kommen live von Wikipedia/Commons. Trifft der lateinische Name keinen Artikel mit Bild, bleibt ein Platzhalter.
- Die Foto-Abfragen wurden in der Entwicklungsumgebung nur mit nachgebauten API-Antworten getestet (der Zugriff auf
  Wikipedia war dort gesperrt) – bitte einmal online ausprobieren.
