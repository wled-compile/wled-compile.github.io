# Eingefrorene `platformio.ini` für den Paritätstest des Parsers (CMP-34)

Prüft die **Logik** von `src/core/pioIni.ts` gegen PlatformIO, nicht einen Datenstand. Die Seite liest die `platformio.ini` immer live von GitHub.

| Ordner | Quelle | Commit |
|---|---|---|
| `wled-0.14.4` | wled/WLED v0.14.4 | 2f6f0d2f3e3ca7c016d7f507a9a5433564484de0 |
| `wled-0.15.3` | wled/WLED v0.15.3 | 58a84b653672b3611bc90cbf1b52bd1615132468 |
| `wled-16.0.1` | wled/WLED v16.0.1 | 29b389df1c1aaec6ff53aea742d17063b985906c |
| `wled-16.1.0` | wled/WLED v16.1.0 | 3104d5cc867b157d5836928af32085ca66786e32 |
| `wled-main` | wled/WLED main | 60154405281b581d3881a5fe595b1df810dc22fe |
| `mm-mdev` | MoonModules/WLED-MM mdev | 25a6073a61098deee4ed731c726f8e5a53db84bf |
| `wled-16.0.1-override` | 16.0.1 mit `platformio_override.sample.ini` als `platformio_override.ini` | PlatformIO bricht ab (`No option 'custom_usermods'`); der Parser meldet das und arbeitet weiter |
| `edge-cases` | von Hand | Tab-Zeilen, mehrfaches `extends`, `${this.…}`, `%%`, Kommentare, `:` als Trennzeichen, alte Optionsnamen, `extra_configs` |

`expected.json` ist die Ausgabe von `pio project config --json-output` mit PlatformIO Core 6.2.0. Entfernt sind die Verzeichnis-Optionen von `[platformio]`, weil sie absolute Pfade des Rechners enthalten.

## Neu erzeugen (von Hand, kein Automatismus)

Nur in einer isolierten PlatformIO-Umgebung, nie mit der globalen Installation (PowerShell):

```powershell
python -m venv $S\venv; & $S\venv\Scripts\python.exe -m pip install platformio==6.2.0
$env:PLATFORMIO_CORE_DIR = "$S\core"
cd tests\fixtures\pio\<ordner>; & $S\venv\Scripts\pio.exe project config --json-output > out.json
```

Danach `out.json` in `expected.json` übernehmen: Format `{ "generator": …, "config": <Ausgabe> }`, Verzeichnis-Optionen aus `[platformio]` entfernen.

Neue Konstrukte in `main` oder `mdev` kommen als weiterer Ordner dazu. `data/pio-options.json` stammt aus `platformio/project/options.py` derselben Version, auch die Vorgabewerte (`default`; `machineDefault` für Pfade und Werte, die vom Rechner abhängen).
