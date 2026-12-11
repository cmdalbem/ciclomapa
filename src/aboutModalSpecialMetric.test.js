import { getAboutModalSpecialMetric } from './aboutModalMetrics.js';

describe('getAboutModalSpecialMetric', () => {
  it('returns PNB when present', () => {
    const m = getAboutModalSpecialMetric({ pnb_total: 12, pnb_year: 2024 });
    expect(m?.key).toBe('pnb');
    expect(m?.valueText).toMatch(/12/);
    expect(m?.year).toBe(2024);
  });

  it('returns null when PNB is absent', () => {
    expect(getAboutModalSpecialMetric({})).toBe(null);
    expect(getAboutModalSpecialMetric(null)).toBe(null);
  });
});
