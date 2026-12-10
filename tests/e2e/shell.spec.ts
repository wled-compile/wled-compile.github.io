import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { mockNetwork } from './mocks';

// GitHub and the backend are answered from fixtures in every test (tests/e2e/mocks.ts)
test.beforeEach(async ({ page }) => {
  await mockNetwork(page);
});

for (const lang of ['de', 'en'] as const) {
  for (const theme of ['light', 'dark'] as const) {
    test(`shell ${lang} ${theme}: no serious accessibility violations, stable look`, async ({ page }) => {
      await page.addInitScript((t) => localStorage.setItem('wled-theme', t), theme);
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.goto(`/?lang=${lang}`);
      await expect(page.getByRole('heading', { level: 1, name: 'WLED online compiler' })).toBeVisible();
      await expect(page.locator('#env')).toBeEnabled();
      await expect(page.locator('html')).toHaveAttribute('data-bs-theme', theme);
      const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
      const serious = axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
      expect(serious.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
      await expect(page).toHaveScreenshot(`shell-${lang}-${theme}.png`, { fullPage: true, animations: 'disabled', timeout: 20_000 });
    });
  }
}

test('no horizontal scrolling (G-06)', async ({ page }) => {
  await page.goto('/?lang=de');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test('language choice is remembered (G-11)', async ({ page }) => {
  await page.goto('/?lang=en');
  await page.getByLabel('Language').selectOption('de');
  await expect(page.getByRole('navigation', { name: 'Werkzeuge' })).toBeVisible();
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('lang', 'de');
});

test('theme choice is applied before first paint and remembered (G-07)', async ({ page }) => {
  await page.goto('/?lang=en');
  await page.getByLabel('Appearance').selectOption('dark');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-bs-theme', 'dark');
});

test('no request to the visitor counter or external hosts except GitHub (G-23, G-24, CMP-30)', async ({ page }) => {
  const external: string[] = [];
  page.on('request', (r) => {
    const host = new URL(r.url()).hostname;
    if (!['localhost', 'api.github.com', 'raw.githubusercontent.com'].includes(host)) external.push(r.url());
  });
  await page.goto('/?lang=de');
  await page.waitForLoadState('networkidle');
  expect(external).toEqual([]);
});
