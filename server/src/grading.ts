/** The one place the grading scale is defined. Clients display whatever the API returns. */
export const PASS_MARK = 50;

const BANDS = [
  { min: 75, name: 'Distinction' },
  { min: 60, name: 'Merit' },
  { min: 50, name: 'Credit' },
  { min: 0, name: 'Below pass' },
] as const;

export const BAND_NAMES = BANDS.map((b) => b.name);
export const bandFor = (score: number) => BANDS.find((b) => score >= b.min)!.name;
export const average = (scores: number[]) =>
  scores.length ? Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 10) / 10 : null;
