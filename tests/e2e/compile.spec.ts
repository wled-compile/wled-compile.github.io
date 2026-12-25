import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { LEGACY_MANIFEST, mockNetwork, type MockOptions } from './mocks';

/** functions of the compile page against the mocked GitHub and legacy backend (K5) */

async function open(page: Page, opts: MockOptions = {}, query = '?lang=de') {
  const log = await mockNetwork(page, opts);
  await page.goto(`/${query}`);
  await expect(page.locator('#env')).toBeEnabled();
  return log;
}

const envText = (page: Page) => page.getByTestId('env-text');
async function showPreview(page: Page) {
  const det = page.locator('#env-preview');
  if (!(await det.evaluate((d: HTMLDetailsElement) => d.open))) await det.locator('summary').click();
}

test('versions live from GitHub: recommended release, known branches on top, others below (CMP-12)', async ({ page }) => {
  await open(page);
  const ver = page.locator('#ver');
  await expect(ver).toHaveValue('release:v16.0.1');
  const featured = await ver.locator('optgroup').first().locator('option').allTextContents();
  expect(featured).toEqual(['16.0.1 (empfohlen)', '0.15.3', '0.14.4', 'main', '16_x']);
  await expect(ver.locator('optgroup').nth(1).locator('option')).toHaveText(['16.0.0-b1 (Vorabversion)', '0.15.2']);
  await ver.selectOption('branch:feature-x');
  await expect(page.getByTestId('ver-hint')).toContainText('Optionen können abweichen');
  await expect(page.locator('#env')).toHaveValue('esp32dev');
});

test('base environment resolved live: board, chip and included usermods (CMP-31, CMP-34)', async ({ page }) => {
  await open(page);
  const info = page.getByTestId('env-info');
  await info.locator('summary').click();
  await expect(info).toContainText('esp32dev');
  await expect(info).toContainText('ESP32');
  await expect(info).toContainText('Audio Reactive (audioreactive)');
});

test('leaving out a usermod of the base environment (D9)', async ({ page }) => {
  await open(page);
  await page.locator('details[data-sec=usermods] > summary').click();
  const ar = page.locator('#row-um-audioreactive-in');
  await expect(ar).toBeChecked();
  await ar.uncheck();
  await showPreview(page);
  await expect(envText(page)).toContainText('custom_usermods =');
  await expect(envText(page)).not.toContainText('audioreactive');
  await expect(page.getByTestId('changes')).toContainText('Ohne Audio Reactive');
});

test('preset V57 sets environment and values; env text as generated (CMP-16)', async ({ page }) => {
  await open(page);
  await page.locator('#preset').selectOption('abc-v57-16.0.1');
  await expect(page.locator('#env')).toHaveValue('esp32_eth');
  await expect(page.getByTestId('changes').locator('li')).toHaveCount(17);
  await showPreview(page);
  await expect(envText(page)).toContainText('extends = env:esp32_eth');
  await expect(envText(page)).toContainText('-D DATA_PINS=32');
  await expect(envText(page)).toContainText('board_build.flash_mode = qio');
});

test('WLED 16.1.0: recommended, 16.0.1 stays on top, presets V43/V57/V73, new Ethernet boards (CMP-12, CMP-16)', async ({ page }) => {
  await open(page, { release161: true });
  const ver = page.locator('#ver');
  await expect(ver).toHaveValue('release:v16.1.0');
  const featured = await ver.locator('optgroup').first().locator('option').allTextContents();
  expect(featured).toEqual(['16.1.0 (empfohlen)', '16.0.1', '0.15.3', '0.14.4', 'main', '16_x']);
  for (const [id, env, pin] of [
    ['abc-v43-16.1.0', 'esp32_eth', '16'],
    ['abc-v73-16.1.0', 'esp32dev', '16'],
    ['abc-v57-16.1.0', 'esp32_eth', '32'],
  ] as const) {
    await page.locator('#preset').selectOption(id);
    await expect(page.locator('#env')).toHaveValue(env);
    await expect(ver).toHaveValue('release:v16.1.0');
    await showPreview(page);
    await expect(envText(page)).toContainText(`extends = env:${env}`);
    await expect(envText(page)).toContainText(`-D DATA_PINS=${pin}`);
  }
  await page.getByLabel('Optionen und Usermods durchsuchen').fill('WLED_ETH_DEFAULT');
  await expect(page.locator('#row-opt-WLED_ETH_DEFAULT')).toContainText('DOMRAEM');
  // only in the dataset of 16.1
  await page.getByLabel('Optionen und Usermods durchsuchen').fill('PRESET_CSRF');
  await expect(page.locator('#row-opt-WLED_ENABLE_PRESET_CSRF_BLOCK')).toBeVisible();
});

test('search finds by define name and opens the area (CMP-10)', async ({ page }) => {
  await open(page);
  await page.getByLabel('Optionen und Usermods durchsuchen').fill('ALEXA');
  await expect(page.getByText(/\d+ Treffer/)).toBeVisible();
  await expect(page.locator('details[data-sec=interfaces]')).toHaveAttribute('open', '');
  await expect(page.locator('#row-opt-WLED_DISABLE_ALEXA')).toBeVisible();
});

test('warnings do not block: flash pin, dialog before building, build accepted (legacy endpoints, CMP-27, CMP-29)', async ({ page }) => {
  const log = await open(page, {}, '?lang=de&backend=legacy');
  await page.locator('#row-opt-DATA_PINS-in').fill('6');
  await expect(page.locator('#row-opt-DATA_PINS')).toContainText('mit dem Flash verbunden');
  await expect(page.getByTestId('warnings')).toBeVisible();
  await page.getByRole('button', { name: 'Firmware bauen' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Trotzdem bauen' }).click();
  await expect(page.getByTestId('build-state')).toHaveAttribute('data-state', 'running');
  expect(log.gate).toHaveLength(1);
  expect(log.gate[0]!.url).toContain(
    'https://wled-api.myhome-control.de/gate_post2.php?repo=api.github.com%2Frepos%2Fwled%2FWLED%2Fzipball%2Fv16.0.1',
  );
  expect(log.gate[0]!.body).toContain('[env:custom_build]\\nextends = env:esp32dev');
  expect(log.gate[0]!.body).toContain('-D DATA_PINS=6');
});

test('result: done after polling, flash and download; changes mark the build as outdated (CMP-30, CMP-35)', async ({ page }) => {
  await page.clock.install();
  const r: { result?: 'done' } = {};
  await open(page, { result: () => r.result }, '?lang=de&backend=legacy');
  await page.getByRole('button', { name: 'Firmware bauen' }).click();
  await expect(page.getByTestId('build-state')).toHaveAttribute('data-state', 'running');
  r.result = 'done';
  await page.clock.fastForward('00:31');
  await expect(page.getByTestId('build-state')).toHaveAttribute('data-state', 'done');
  await expect(page.getByRole('link', { name: 'wled.bin herunterladen' })).toHaveAttribute(
    'href',
    'https://raw.githubusercontent.com/wled-compile1/myrepo1/refs/heads/main/20261204/20261204102030AbCdEfGhIj/wled.bin',
  );
  await expect(page.getByTestId('stale')).toHaveCount(0);
  await page.locator('#row-opt-DATA_PINS-in').fill('16');
  await expect(page.getByTestId('stale')).toBeVisible();
  await page.locator('#row-opt-DATA_PINS-in').fill('');
  await expect(page.getByTestId('stale')).toHaveCount(0);
});

test('failed build shows the main error line; recently built survives a reload (CMP-22)', async ({ page }) => {
  await page.clock.install();
  const r: { result?: 'failed' } = {};
  await open(page, { result: () => r.result }, '?lang=de&backend=legacy');
  await page.getByRole('button', { name: 'Firmware bauen' }).click();
  await expect(page.getByTestId('recent').locator('li')).toHaveCount(1);
  const log = page.getByTestId('recent').getByRole('link', { name: 'Protokoll' });
  await expect(log).toHaveCount(0); // not there before the build has ended
  await page.reload();
  await expect(page.getByTestId('build-state')).toHaveAttribute('data-state', 'running');
  r.result = 'failed';
  await page.clock.fastForward('00:31');
  await expect(page.getByTestId('build-state')).toHaveAttribute('data-state', 'failed');
  await expect(page.getByTestId('build-state')).toContainText('error: #error "Max segments"');
  await expect(log).toBeVisible();
  await page.getByRole('button', { name: 'Liste löschen' }).click();
  await expect(page.getByText('Noch keine Builds in diesem Browser.')).toBeVisible();
});

test('nothing is stored before a build is started (CMP-22)', async ({ page }) => {
  await open(page);
  expect(await page.evaluate(() => localStorage.getItem('wled-compile:builds'))).toBeNull();
});

test('private mode: ticket checked, green band, build over cs-api with the ticket (CMP-18, CMP-32)', async ({ page }) => {
  const log = await open(page, { ticket: 'OK' }, '?lang=de&backend=legacy&login=kunde&startdate=2026-01-01&enddate=2027-03-31&pwd=abc');
  await expect(page.getByTestId('mode-private')).toContainText('gültig bis 31.03.2027');
  await expect(page.getByTestId('mode-public')).toHaveCount(0);
  await page.getByRole('button', { name: 'Firmware bauen (privat)' }).click();
  await expect(page.getByTestId('build-state')).toHaveAttribute('data-state', 'running');
  expect(log.gate[0]!.url).toMatch(/\/cs-api\/gate_post2\.php\?login=kunde&startdate=2026-01-01&enddate=2027-03-31&pwd=abc&repo=/);
});

test('expired ticket: message and public mode', async ({ page }) => {
  await open(page, { ticket: 'EXPIRED' }, '?lang=de&login=k&startdate=2025-01-01&enddate=2025-12-31&pwd=x');
  await expect(page.getByRole('alert').filter({ hasText: 'abgelaufen' })).toBeVisible();
  await expect(page.getByTestId('mode-public')).toBeVisible();
});

test('GitHub rate limit: notice, known branches still work (CMP-30)', async ({ page }) => {
  await mockNetwork(page, { rateLimit: true });
  await page.goto('/?lang=de');
  await expect(page.getByText(/Build-Server begrenzt die Abfragen/)).toBeVisible();
  await expect(page.locator('#ver')).toHaveValue('branch:main');
  await expect(page.locator('#env')).toBeEnabled();
});

test('loading a file of the legacy compiler lists what was not taken over (CMP-01)', async ({ page }) => {
  await open(page);
  await page.locator('input[type=file]').setInputFiles('tests/fixtures/legacy/predefined/abc_wled_v57_settings_release_16.0.1.json');
  await expect(page.getByTestId('load-msg')).toContainText('Nicht übernommen');
  await expect(page.getByTestId('load-msg')).toContainText('WLED_USE_PSRAM_JSON');
  await expect(page.locator('#env')).toHaveValue('esp32_eth');
});

for (const lang of ['de', 'en'] as const)
  test(`with warnings and a finished build: no serious accessibility violations (${lang})`, async ({ page }) => {
    await page.clock.install();
    await open(page, { v2: () => 'done' }, `?lang=${lang}`);
    await page.locator('#preset').selectOption('abc-v57-16.0.1');
    await expect(page.locator('#row-opt-DATA_PINS-in')).toHaveValue('32'); // the preset file has arrived
    await page.locator('#row-opt-DATA_PINS-in').fill('6');
    await expect(page.getByTestId('warnings')).toBeVisible();
    await page.locator('#build-panel .btn-primary').click();
    await page.getByRole('dialog').locator('.btn-warning').click();
    // the polling must have started before the clock jumps
    await expect(page.getByTestId('build-state')).toHaveAttribute('data-state', 'running');
    await page.clock.fastForward('00:31');
    await expect(page.getByTestId('build-state')).toHaveAttribute('data-state', 'done');
    await expect(page.locator('.modal-backdrop')).toHaveCount(0); // axe must not see the fading dialog
    const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
    const serious = axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    expect(serious.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
  });

test('backend v2 (default): JSON order, progress in steps, result with package (K6, CMP-03, CMP-07)', async ({ page }) => {
  await page.clock.install();
  const r: { stage: 'queued' | 'compile' | 'done' } = { stage: 'queued' };
  const manifests: string[] = [];
  page.on('request', (req) => req.url().endsWith('/build-info.json') && manifests.push(req.url()));
  const log = await open(page, { v2: () => r.stage }, '?lang=de');
  await page.getByRole('button', { name: 'Firmware bauen' }).click();
  await expect(page.getByTestId('build-state')).toHaveAttribute('data-state', 'running');
  expect(log.gate).toHaveLength(0);
  expect(JSON.parse(log.v2[0]!.body)).toMatchObject({
    source: 'wled',
    ref: { type: 'release', name: 'v16.0.1' },
    env: 'esp32dev',
    hacks: [],
  });
  await expect(page.locator('.steps .now')).toHaveText('Warteschlange');
  r.stage = 'compile';
  await page.clock.fastForward('00:31');
  await expect(page.locator('.steps .now')).toHaveText('Kompilieren');
  await expect(page.locator('.steps .done')).toHaveText(['Warteschlange', 'Vorbereiten', 'Quellen laden']);
  r.stage = 'done';
  await page.clock.fastForward('00:31');
  await expect(page.getByTestId('build-state')).toHaveAttribute('data-state', 'done');
  await expect(page.getByRole('link', { name: 'wled.bin herunterladen' })).toHaveAttribute(
    'href',
    'https://raw.githubusercontent.com/wled-compile1/myrepo1/refs/heads/main/20261204/20261204102030AbCdEfGhIj/wled.bin',
  );
  await expect.poll(() => manifests.length).toBeGreaterThan(0);
  await expect(page.getByText('Das Ergebnis-Paket ist unvollständig')).toHaveCount(0);
});

/** a finished v2 build in the list; the stubs of Web Serial and WebUSB count how often the port dialog is asked for */
async function openWithRecent(page: Page, v2: () => 'done' | 'queued', serial = true, patch: object = {}) {
  await page.addInitScript(
    ({ serial, patch }) => {
      const w = window as unknown as { ports: number };
      w.ports = 0;
      const requestPort = () => {
        w.ports++;
        return Promise.reject(new DOMException('none', 'NotFoundError'));
      };
      Object.defineProperty(Navigator.prototype, 'serial', { configurable: true, value: serial ? { requestPort } : undefined });
      // on Android ESP Web Tools asks over WebUSB instead
      Object.defineProperty(Navigator.prototype, 'usb', {
        configurable: true,
        value: { requestDevice: requestPort, getDevices: () => Promise.resolve([]) },
      });
      const rec = {
        date: '20261204',
        ident: '20261204102030AbCdEfGhIj',
        private: false,
        startedAt: Date.UTC(2026, 11, 4, 10, 20),
        source: 'wled',
        ref: { type: 'release', name: 'v16.0.1' },
        env: 'esp32dev',
        key: 'k',
        state: 'done',
        backend: 'v2',
      };
      localStorage.setItem('wled-compile:builds', JSON.stringify([{ ...rec, ...patch }]));
    },
    { serial, patch },
  );
  const infos: string[] = [];
  page.on('request', (r) => r.url().endsWith('/build-info.json') && infos.push(r.url()));
  await open(page, { v2 });
  return infos;
}
const ports = (page: Page) => page.evaluate(() => (window as unknown as { ports: number }).ports);

test('recently built: install opens the port dialog, nothing loaded before the click (CMP-37)', async ({ page }) => {
  const infos = await openWithRecent(page, () => 'done');
  const install = page.getByTestId('recent').getByRole('button', { name: /^Firmware installieren \(USB\): esp32dev/ });
  await expect(install).toBeVisible();
  expect(infos).toHaveLength(0);
  await install.click();
  await expect.poll(() => ports(page)).toBe(1);
  expect(infos).toHaveLength(1);
  const url = await page.locator('[data-testid=recent] esp-web-install-button').getAttribute('manifest');
  const m = await page.evaluate(async (u) => (await fetch(u!)).json() as Promise<{ builds: { parts: { path: string }[] }[] }>, url);
  expect(m.builds[0]!.parts.length).toBeGreaterThan(0);
  for (const p of m.builds[0]!.parts) expect(p.path).toContain('/20261204/20261204102030AbCdEfGhIj/');
});

test('recently built: slow connection asks for a second click (CMP-37)', async ({ page }) => {
  await openWithRecent(page, () => 'done');
  await page.evaluate(() => Object.defineProperty(navigator, 'userActivation', { value: { isActive: false } }));
  const install = page.getByTestId('recent').getByRole('button', { name: /^Firmware installieren/ });
  await install.click();
  await expect(page.getByTestId('recent')).toContainText('bitte noch einmal auf „Installieren“ klicken');
  expect(await ports(page)).toBe(0);
  await install.click();
  await expect.poll(() => ports(page)).toBe(1);
  await expect(page.getByTestId('recent')).not.toContainText('noch einmal');
});

test('recently built: entry of the legacy backend uses its manifest file (CMP-37)', async ({ page }) => {
  await openWithRecent(page, () => 'done', true, { backend: 'legacy' });
  await page.route('**/manifest_file.json', (r) =>
    r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, body: LEGACY_MANIFEST }),
  );
  await page
    .getByTestId('recent')
    .getByRole('button', { name: /^Firmware installieren/ })
    .click();
  await expect.poll(() => ports(page)).toBe(1);
  const url = await page.locator('[data-testid=recent] esp-web-install-button').getAttribute('manifest');
  const m = await page.evaluate(async (u) => (await fetch(u!)).json() as Promise<object>, url);
  expect(m).toMatchObject({
    new_install_prompt_erase: false,
    builds: [{ parts: [{ path: expect.stringMatching(/^https:.*\/20261204102030AbCdEfGhIj\/wled\.bin$/), offset: 65536 }] }],
  });
});

test('recently built: private result comes from the server (CMP-37)', async ({ page }) => {
  await openWithRecent(page, () => 'done', true, { private: true });
  const files: string[] = [];
  await page.route('**/cs-api/v2/file.php?**', (r) => {
    files.push(r.request().url());
    return r.fulfill({
      status: 200,
      headers: { 'access-control-allow-origin': '*' },
      body: readFileSync('tests/fixtures/v2/build-info-esp32.json', 'utf8'),
    });
  });
  await page
    .getByTestId('recent')
    .getByRole('button', { name: /^Firmware installieren/ })
    .click();
  await expect.poll(() => ports(page)).toBe(1);
  expect(files).toHaveLength(1);
});

test('recently built: result already deleted (CMP-37)', async ({ page }) => {
  await openWithRecent(page, () => 'queued');
  const install = page.getByTestId('recent').getByRole('button', { name: /^Firmware installieren/ });
  await install.click();
  await expect(page.getByTestId('recent')).toContainText('Ergebnisse werden nach 30 Tagen gelöscht');
  await expect(install).toBeDisabled();
  expect(await ports(page)).toBe(0);
});

test('recently built: no log link while there is no result after 30 minutes (CMP-22)', async ({ page }) => {
  await openWithRecent(page, () => 'queued', true, { state: 'timeout' });
  await expect(page.getByTestId('recent').getByRole('button', { name: 'Erneut prüfen' })).toBeVisible();
  await expect(page.getByTestId('recent').getByRole('link')).toHaveCount(0);
});

test('recently built: no install without Web Serial, download stays (CMP-37)', async ({ page }) => {
  await openWithRecent(page, () => 'done', false);
  await expect(page.getByTestId('recent').getByRole('link', { name: 'wled.bin' })).toBeVisible();
  await expect(page.getByTestId('recent').getByRole('button')).toHaveCount(0);
  await expect(page.getByText('Flashen über USB ist in diesem Browser nicht möglich')).toBeVisible();
});

test('public mode explains why the ticket costs money (CMP-32)', async ({ page }) => {
  await open(page);
  await expect(page.getByTestId('mode-public')).toContainText('Diese Kosten decken wir über den Ticketverkauf.');
});

// a silent fake port: ESP Web Tools finds no Improv and shows its plain dashboard; nothing is flashed
test('erase option decides what the real ESP Web Tools dialog does, in both places (CMP-38)', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'on Android ESP Web Tools uses WebUSB instead of the faked serial port');
  test.setTimeout(60_000);
  await openWithRecent(page, () => 'done');
  await page.evaluate(() => {
    const port = Object.assign(new EventTarget(), {
      readable: null as ReadableStream | null,
      writable: null as WritableStream | null,
      getInfo: () => ({}),
      setSignals: async () => {},
      getSignals: async () => ({}),
      async open() {
        this.readable = new ReadableStream();
        this.writable = new WritableStream();
      },
      async close() {
        this.readable = this.writable = null;
      },
    });
    Object.defineProperty(navigator, 'serial', {
      value: Object.assign(new EventTarget(), { requestPort: async () => port, getPorts: async () => [] }),
    });
  });
  const dialog = page.locator('ewt-install-dialog');
  /** opens the dialog, goes to the confirmation and returns whether it would erase */
  const wouldErase = async (button: Locator) => {
    await button.click();
    await dialog.getByText(/^Install WLED/).click({ timeout: 20_000 });
    await expect(dialog.getByText(/Do you want to install/)).toBeVisible();
    await expect(dialog.getByText(/erase the device/)).toHaveCount(0);
    const erase = await dialog.evaluate((d) => (d as unknown as { _installErase: boolean })._installErase);
    await expect(dialog.getByText('All data on the device will be erased.')).toHaveCount(erase ? 1 : 0);
    await dialog.evaluate((d) => d.remove());
    return erase;
  };
  const recent = page.locator('section[aria-labelledby=h-recent]');
  const fromList = recent.getByRole('button', { name: /^Firmware installieren/ });
  const option = recent.getByRole('checkbox', { name: 'USB-Installation: Flash vorher komplett löschen' });
  await expect(option).toBeChecked();
  await expect(option).toHaveAccessibleDescription(/gehen verloren/);
  expect(await wouldErase(fromList)).toBe(true);
  await option.uncheck();
  await expect(option).toHaveAccessibleDescription(/bleiben in der Regel erhalten/);
  expect(await wouldErase(fromList)).toBe(false);

  // the build panel shares the choice; its manifest is loaded in advance and must follow a change
  await page.locator('#build-panel .btn-primary').click();
  const panel = page.locator('#build-panel');
  await panel.getByRole('button', { name: 'Jetzt flashen (USB)' }).waitFor({ timeout: 40_000 });
  await expect(panel.getByRole('checkbox', { name: 'Flash vorher komplett löschen' })).not.toBeChecked();
  expect(await wouldErase(panel.getByRole('button', { name: 'Jetzt flashen (USB)' }))).toBe(false);
  await panel.getByRole('checkbox', { name: 'Flash vorher komplett löschen' }).check();
  expect(await wouldErase(panel.getByRole('button', { name: 'Jetzt flashen (USB)' }))).toBe(true);
});

// states with counters, warnings and build results, in both themes: texts must stay readable (TODO 107)
const STATES: Record<string, (page: Page) => Promise<void>> = {
  'changes and warnings': async (page) => {
    await open(page);
    await page.locator('#row-opt-DATA_PINS-in').fill('6');
    await expect(page.getByTestId('warnings')).toBeVisible();
    await page.evaluate(() => document.querySelectorAll('main details').forEach((d) => d.setAttribute('open', '')));
  },
  'warning dialog': async (page) => {
    await open(page);
    await page.locator('#row-opt-DATA_PINS-in').fill('6');
    await page.getByRole('button', { name: 'Firmware bauen' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
  },
  'problems of the environment': async (page) => {
    await mockNetwork(page);
    await page.route('https://raw.githubusercontent.com/**/platformio.ini', async (route) => {
      const ini = readFileSync('tests/fixtures/pio/wled-16.0.1/platformio.ini', 'utf8');
      await route.fulfill({
        status: 200,
        headers: { 'access-control-allow-origin': '*' },
        body: ini.replace(/(\[env:esp32dev\]\s+board = esp32dev\s+platform = )\S+/, '$1$${missing.platform}'),
      });
    });
    await page.goto('/?lang=de');
    await expect(page.locator('#env')).toBeEnabled();
    await page.getByTestId('env-info').locator('summary').click();
    await expect(page.locator('.envinfo .text-danger').first()).toBeVisible();
  },
  'build running': async (page) => {
    await page.clock.install();
    await open(page, { v2: () => 'compile' });
    await page.getByRole('button', { name: 'Firmware bauen' }).click();
    await expect(page.getByTestId('build-state')).toHaveAttribute('data-state', 'running');
    await page.clock.fastForward('00:31');
    await expect(page.locator('.steps .now')).toHaveText('Kompilieren');
  },
  'build failed': async (page) => {
    await page.clock.install();
    await open(page, { v2: () => 'failed' });
    await page.getByRole('button', { name: 'Firmware bauen' }).click();
    await expect(page.getByTestId('build-state')).toHaveAttribute('data-state', 'running');
    await page.clock.fastForward('00:31');
    await expect(page.getByTestId('build-state')).toHaveAttribute('data-state', 'failed');
  },
  'build outdated': async (page) => {
    await page.clock.install();
    await open(page, { v2: () => 'done' });
    await page.getByRole('button', { name: 'Firmware bauen' }).click();
    await expect(page.getByTestId('build-state')).toHaveAttribute('data-state', 'running');
    await page.clock.fastForward('00:31');
    await expect(page.getByTestId('build-state')).toHaveAttribute('data-state', 'done');
    await page.locator('#row-opt-DATA_PINS-in').fill('16');
    await expect(page.getByTestId('stale')).toBeVisible();
    await expect(page.locator('esp-web-install-button .btn-outline-success')).toBeVisible();
  },
  'recently built': async (page) => {
    await openWithRecent(page, () => 'done');
    await expect(page.getByTestId('recent').getByRole('button').first()).toBeVisible();
  },
  'private mode': async (page) => {
    await open(page, { ticket: 'OK' }, '?lang=de&login=k&startdate=2026-01-01&enddate=2026-12-31&pwd=x');
    await expect(page.locator('.mode-banner.private')).toBeVisible();
  },
  'ticket expired': async (page) => {
    await open(page, { ticket: 'EXPIRED' }, '?lang=de&login=k&startdate=2025-01-01&enddate=2025-12-31&pwd=x');
    await expect(page.getByRole('alert').filter({ hasText: 'abgelaufen' })).toBeVisible();
  },
};
for (const theme of ['light', 'dark'] as const) {
  for (const [name, show] of Object.entries(STATES)) {
    test(`readable ${theme}: ${name}`, async ({ page }, info) => {
      await page.addInitScript((t) => localStorage.setItem('wled-theme', t), theme);
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await show(page);
      await expect(page.locator('html')).toHaveAttribute('data-bs-theme', theme);
      // axe cannot judge text on a gradient: use its strongest tint for the whole row
      await page.addStyleTag({ content: '.opt.changed { background: rgba(var(--bs-primary-rgb), 0.08) !important; }' });
      await page.mouse.move(0, 0); // hover colours would hide a problem
      await page.screenshot({ fullPage: true, path: info.outputPath('page.png') });
      // only contrast: other rules depend on what the sticky search bar covers at the moment
      const axe = await new AxeBuilder({ page }).withRules(['color-contrast']).analyze();
      expect(axe.violations.flatMap((v) => v.nodes.map((n) => n.target.join(' ')))).toEqual([]);
    });
  }
}
