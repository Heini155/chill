# CHILL

Minimalistischer statischer PWA-Musikplayer für lokal mit ACE Music V1 Flash generierte Musik. HTML, CSS und JavaScript ohne Laufzeitabhängigkeiten. Die Dateien werden direkt über HTML5-Audio vom Server abgespielt.

## Lokal starten

```bash
python3 -m http.server 8000
```

[http://localhost:8000](http://localhost:8000) öffnen. Localhost erlaubt Service Worker ohne HTTPS. Der Python-Standardserver unterstützt je nach Version keine HTTP-Range-Requests. GitHub Pages unterstützt Bereichsanfragen für die Audiowiedergabe.

## Aufbau

- `index.html`, `style.css`, `player.js` – Oberfläche und natives Audioelement mit Media Session, Sleep-Timer und lokaler Sitzungswiederherstellung.
- `queue.js` – Shuffle per Fisher-Yates, Warteschlange und Vor-/Zurück-Verlauf (bis zu 5.000 vergangene Titel). Manuelle Titelauswahl und Umschalten des Shuffle-Modus ändern die Reihenfolge. Repeat wiederholt den aktuellen Titel, ansonsten spielt die Sammlung endlos.
- `music/`, `playlist.json` – unveränderte MP3-Dateien und statischer Katalog; Dateipfade werden URL-kodiert.
- `manifest.webmanifest`, `icons/`, `sw.js` – installierbare App und Cache der Anwendungsdateien.
- `scripts/update_playlist.py` – reproduzierbarer Katalog aus den relativen Dateipfaden. IDs bleiben bei unveränderten Dateinamen stabil; Umbenennen erzeugt eine neue ID.

## Musik hinzufügen

MP3-Dateien nach `music/` kopieren, auch Unterordner werden erfasst. Dann:

```bash
python3 scripts/update_playlist.py
```

Optional liest das vorhandene `ffprobe` Titel, Interpret und Dauer. Ohne ffprobe wird der Dateiname verwendet. Die Musik wird nicht bearbeitet. Bei lokaler Entwicklung nach Änderungen am Katalog oder App-Shell die Cache-Version in `sw.js` erhöhen oder den Service Worker in den Browser-Entwicklerwerkzeugen entfernen; das Deployment erzeugt automatisch eine neue Version aus dem Inhalt.

## GitHub Pages und DNS

1. Repository auf GitHub veröffentlichen. Bei GitHub Free muss es öffentlich sein.
2. Unter **Settings → Pages → Build and deployment** als Source **GitHub Actions** wählen.
3. Unter **Custom domain** `chill.soehl.de` speichern.
4. Im DNS von `soehl.de` einen CNAME für `chill` auf `Heini155.github.io.` einrichten.
5. Nach erfolgreicher DNS-Prüfung **Enforce HTTPS** aktivieren.

Der Workflow läuft bei Push auf `main` und auf manuelle Anforderung. Er erzeugt die Playlist erneut, prüft die Größe und veröffentlicht ausschließlich die benötigten statischen Dateien. Die CNAME-Datei dokumentiert die Zieladresse; bei Actions muss die Domain zusätzlich in den Pages-Einstellungen gesetzt werden.

## Installation und Aktualisierung

Android/Chromium: Browser-Menü → App installieren. iOS: Safari → Teilen → Zum Home-Bildschirm. Desktop: Installationsoption des jeweiligen Browsers verwenden, sofern verfügbar.

Der Service Worker speichert nur Anwendung, Icons und Playlist. MP3- und Range-Anfragen gehen direkt an den Server. Eine neue App-Version wird nach vollständigem Download der Anwendungsdateien über „App aktualisieren“ angeboten. Offline ist die Oberfläche verfügbar; Musik benötigt eine Verbindung, außer für den bereits temporär vorgeladenen nächsten Titel.

## Größe und Grenzen

Stand der initialen Sammlung: 58 Titel, 573.648.960 Byte (547,07 MiB), etwa 3,98 Stunden; größte Datei 14.305.920 Byte (13,64 MiB).
GitHub Pages erlaubt maximal 1 GB veröffentlichte Website, empfiehlt höchstens 1 GB für das Quellrepository und hat ein weiches Bandbreitenlimit von 100 GB pro Monat. GitHub blockiert einzelne Git-Dateien über 100 MiB. Bei ungefähr 574 MB pro vollständigem Durchlauf entsprechen 100 GB etwa 174 vollständigen Durchläufen ohne weitere Übertragungen.

- [GitHub Pages Limits](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits)
- [GitHub Large Files](https://docs.github.com/en/repositories/working-with-files/managing-large-files/about-large-files-on-github)
- [Custom Domain](https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site/managing-a-custom-domain-for-your-github-pages-site)

## Browser-Einschränkungen

- Autoplay erfordert meist eine Benutzerinteraktion; die Sitzung wird pausiert wiederhergestellt.
- Ein einzelnes natives Audioelement ermöglicht die bestmögliche Unterstützung von Hintergrundwiedergabe und Sperrbildschirm. Betriebssystem und Browser können Wiedergabe oder JavaScript dennoch unterbrechen. Die Media Session API wird je nach Browser unterstützt. Bei ausgeblendeter App hält eine native Audio-Schleife die Wiedergabe am Titelende aktiv. Sobald JavaScript den Rücksprung erkennt, beginnt der nächste Titel. Wenn Android die Seitenausführung vollständig anhält, kann der aktuelle Titel bis zur Fortsetzung erneut laufen.
- Crossfade bleibt bei 0 Sekunden, da parallele Audioelemente bzw. Web Audio auf Mobilgeräten die Hintergrundwiedergabe beeinträchtigen können. Es gibt keine Signalverarbeitung. Während der Wiedergabe wird jeweils der nächste Titel (bis 32 MiB) temporär im Arbeitsspeicher vorgeladen. Bei aktivem Datensparmodus, sofern vom Browser gemeldet, entfällt dies. Beim Wechsel ohne vorgeladene Datei wird weiterhin direkt gestreamt. Die MP3-Dateien werden nicht im Service-Worker-Cache gespeichert.
- Der Schalter **Always on** hält über die Screen Wake Lock API das Display wach, solange die App sichtbar ist und das System es erlaubt. Er ist beim Öffnen deaktiviert und wird durch den Sleep-Timer ausgeschaltet. Ist die App erneut sichtbar, wird eine zuvor aktivierte Sperre erneut angefordert.
- Der Sleep-Timer verwendet eine absolute Endzeit und prüft diese auch bei Audioposition- und Sichtbarkeitsänderungen. Bei vollständiger Suspendierung kann er erst beim nächsten Browser-Ereignis reagieren. Lautstärkefade und Lautstärkeregler funktionieren nur bei programmatisch regelbarer Medienlautstärke.
- LocalStorage speichert Einstellungen und Sitzung im jeweiligen Browser. Bei gesperrtem oder vollem Speicher funktioniert die Wiedergabe ohne Persistenz.

## Lizenz und Datenschutz

**Player-Quellcode:** Die Lizenzfreigabe durch den Rechteinhaber steht noch aus. Bis dahin gelten die gesetzlichen Urheberrechte.

**Musik:** Separate Nutzungsbedingungen des Rechteinhabers und gegebenenfalls des verwendeten Generierungsmodells gelten. Die Musik erhält durch dieses Repository keine Open-Source- oder Creative-Commons-Lizenz.

Die App nutzt keine Werbung, Cookies oder Tracking. GitHub Pages verarbeitet bei HTTP-Anfragen gegebenenfalls eigene technische Zugriffsprotokolle.
