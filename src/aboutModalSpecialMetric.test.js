import { getAboutModalSpecialMetric } from './aboutModalMetrics.js';

describe('getAboutModalSpecialMetric', () => {
  it('uses the latest pnb_YYYY, not pnb_total', () => {
    const m = getAboutModalSpecialMetric({ pnb_2024: 12, pnb_2025: 14, pnb_total: 12 });
    expect(m?.key).toBe('pnb');
    expect(m?.valueText).toMatch(/14/);
    expect(m?.year).toBe(2025);
  });

  it('returns null when PNB is absent', () => {
    expect(getAboutModalSpecialMetric({})).toBe(null);
    expect(getAboutModalSpecialMetric(null)).toBe(null);
  });
});
