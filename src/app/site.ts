import { type Lang, type LocalizedText, pick, type SiteConfig } from '../shared';
import legal from './legal.json';

/** privacy section of the compiler, wording approved by the owner 2026-12-04 (docs/compile-datenschutz-entwurf.md) */
const privacyAddendum: LocalizedText = {
  de:
    '<h4>Online-Compiler (nur diese Seite)</h4>' +
    '<p><strong>Bauauftrag:</strong> Wenn Sie „Firmware bauen“ wählen, sendet Ihr Browser die Konfiguration an unseren Server wled-api.myhome-control.de (Hoster: Alfahosting GmbH, Halle (Saale)). Zur Konfiguration gehören die gewählte Software und Version, die Basis-Umgebung, Optionen, Usermods, Hacks und, falls eingetragen, Angaben wie WLAN-Name und -Passwort. Dabei wird Ihre IP-Adresse technisch übermittelt; an GitHub geben wir sie nicht weiter. Unser Server gibt die Konfiguration als Bauauftrag an GitHub Inc., USA (GitHub Actions) weiter. Rechtsgrundlage ist die Ausführung des von Ihnen gewünschten Dienstes (Art. 6 Abs. 1 lit. b DSGVO).</p>' +
    '<p><strong>Öffentlicher Modus:</strong> Der Bau läuft in einem öffentlichen GitHub-Repository. Die erzeugte Firmware, das Bauprotokoll und die übergebene Konfiguration sind dort <strong>für jeden einsehbar</strong>. Geben Sie deshalb keine persönlichen oder geheimen Daten ein (z. B. ein WLAN-Passwort). Die Ergebnisse werden nach 30 Tagen automatisch aus dem Repository entfernt, spätestens eine Woche danach auch aus dessen Verlauf. Die Protokolle der Bauaufträge bei GitHub werden nach 1 Tag gelöscht.</p>' +
    '<p><strong>Privater Modus (mit Ticket):</strong> Der Bau läuft in einem nicht öffentlichen Repository. Zur Prüfung Ihres Tickets sendet Ihr Browser die Ticketdaten aus dem Link an unseren Server. Fortschritt und Ergebnisse ruft die Seite ebenfalls über unseren Server ab; sie sind nur mit dem Ihnen angezeigten Link erreichbar. Für Löschung und Protokolle gelten dieselben Fristen wie im öffentlichen Modus. Für den Kauf des Tickets gilt die <a href="https://shop.myhome-control.de/Information/Datenschutz/" target="_blank" rel="noopener">Datenschutzerklärung unseres Shops</a>.</p>' +
    '<p><strong>Direkte Anfragen an GitHub:</strong> Ihr Browser ruft direkt Server von GitHub auf (api.github.com, raw.githubusercontent.com):</p>' +
    '<ul><li>um die verfügbaren Versionen und die Einstellungen der gewählten Version anzuzeigen;</li><li>um im öffentlichen Modus den Fortschritt und die Ergebnisse zu laden.</li></ul>' +
    '<p>Dabei erhält GitHub Ihre IP-Adresse (Rechtsgrundlage Art. 6 Abs. 1 lit. b DSGVO; zur Übermittlung in die USA siehe oben).</p>' +
    '<p><strong>Zuletzt gebaut:</strong> Wenn Sie einen Build starten, speichert die Seite Datum, Board, Version und die Links zum Ergebnis im Local Storage Ihres Browsers, damit Sie Ihre Builds später wiederfinden. Die Daten werden nicht übertragen; Sie können die Liste auf der Seite oder in Ihrem Browser jederzeit löschen.</p>',
  en:
    '<h4>Online compiler (this site only)</h4>' +
    '<p><strong>Build job:</strong> When you choose "Build firmware", your browser sends the configuration to our server wled-api.myhome-control.de (host: Alfahosting GmbH, Halle (Saale), Germany). The configuration consists of the selected software and version, base environment, options, usermods, hacks and, if entered, data such as Wi-Fi name and password. Your IP address is transmitted for technical reasons; we do not pass it on to GitHub. Our server forwards the configuration as a build job to GitHub Inc., USA (GitHub Actions). Legal basis: performance of the service you requested (Art. 6(1)(b) GDPR).</p>' +
    '<p><strong>Public mode:</strong> The build runs in a public GitHub repository. The firmware, the build log and the submitted configuration are <strong>visible to anyone</strong> there. Therefore do not enter personal or secret data (e.g. a Wi-Fi password). Results are removed from the repository automatically after 30 days and from its history at most one week later. The logs of the build jobs at GitHub are deleted after 1 day.</p>' +
    '<p><strong>Private mode (with ticket):</strong> The build runs in a non-public repository. To validate your ticket, your browser sends the ticket data from the link to our server. The page also loads progress and results through our server; they can only be reached with the link shown to you. Deletion and logs follow the same periods as in public mode. The <a href="https://shop.myhome-control.de/en/Information/Data-privacy/" target="_blank" rel="noopener">privacy policy of our shop</a> applies to the ticket purchase.</p>' +
    '<p><strong>Direct requests to GitHub:</strong> Your browser contacts GitHub servers directly (api.github.com, raw.githubusercontent.com):</p>' +
    '<ul><li>to list the available versions and the settings of the selected version;</li><li>in public mode, to load progress and results.</li></ul>' +
    '<p>GitHub receives your IP address (legal basis Art. 6(1)(b) GDPR; for the transfer to the USA see above).</p>' +
    "<p><strong>Recently built:</strong> When you start a build, the page stores date, board, version and the links to the result in your browser's local storage so you can find your builds later. The data is not transmitted; you can clear the list on the page or in your browser at any time.</p>",
};

export const site: SiteConfig = {
  tool: 'compile',
  title: { de: 'WLED online compiler', en: 'WLED online compiler' },
  languages: ['de', 'en'],
  // flashing over USB (ESP Web Tools, CMP-04); compile section approved by the owner 2026-12-04
  // (docs/compile-datenschutz-entwurf.md, hard rule 3: wording only changes with approval)
  legal: { webSerial: true, privacyAddendum },
  counter: true,
};

/** disclaimer below the page (docs/rechtstexte-pruefung.md 4.2, hard rule 3: wording only changes with approval) */
export const legalTexts = legal;

/**
 * Disclaimer as HTML for the page. Links open in a new tab so the settings on the page are not lost
 * (owner 2026-12-06); added here and not in legal.json, so the approved wording and its hash stay unchanged.
 */
export const disclaimerHtml = (lang: Lang): string =>
  pick(legalTexts.disclaimer, lang).replace(/<a (?![^>]*\starget=)/g, '<a target="_blank" rel="noopener" ');

/** legacy colour sequence of the title "WLED online compiler" (one per letter); "darkmagemnta" corrected (G-35) */
export const titleColors = [
  'red',
  'orange',
  'darkblue',
  'lightpink',
  'mediumblue',
  'brown',
  'hotpink',
  'lightcoral',
  'red',
  'seagreen',
  'crimson',
  'darkgreen',
  'darkmagenta',
  'darkblue',
  'red',
  'darksalmon',
  'lightpink',
  'red',
] as const;
