import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { pick } from '../../src/shared';
import { disclaimerHtml, legalTexts } from '../../src/app/site';

const h = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 16);

describe('compile disclaimer (CMP-36, docs/rechtstexte-pruefung.md 4.2)', () => {
  it('keeps the approved wording (hard rule 3): a change needs the owner and a new hash here', () => {
    expect({ de: h(legalTexts.disclaimer.de), en: h(legalTexts.disclaimer.en) }).toEqual({
      de: '374146a01513f54e',
      en: 'e83852328153bf9b',
    });
  });

  it('keeps mandatory liability, the legal reservation and the WLED license', () => {
    expect(legalTexts.disclaimer.de).toContain('Die gebaute Software ist Open-Source-Software');
    expect(legalTexts.disclaimer.de).toContain('Produkthaftungsgesetz');
    expect(legalTexts.disclaimer.en).toContain('To the extent permitted by applicable law');
    for (const text of Object.values(legalTexts.disclaimer)) expect(text).toContain('EUPL-1.2');
  });

  it('shows the English text for Russian and Ukrainian', () => {
    expect(pick(legalTexts.disclaimer, 'ru')).toBe(legalTexts.disclaimer.en);
    expect(pick(legalTexts.disclaimer, 'ua')).toBe(legalTexts.disclaimer.en);
  });
  it('opens the links of the disclaimer in a new tab without changing the approved text', () => {
    for (const lang of ['de', 'en'] as const) {
      const html = disclaimerHtml(lang);
      const links = html.match(/<a [^>]*>/g) ?? [];
      expect(links.length).toBeGreaterThan(0);
      for (const a of links) expect(a).toContain('target="_blank" rel="noopener"');
      expect(html.replaceAll('target="_blank" rel="noopener" ', '')).toBe(legalTexts.disclaimer[lang]);
    }
  });
});
