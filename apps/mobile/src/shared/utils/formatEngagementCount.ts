const compactUnits = [
  { value: 1_000_000_000_000_000, suffix: 'Q' },
  { value: 1_000_000_000_000, suffix: 'T' },
  { value: 1_000_000_000, suffix: 'B' },
  { value: 1_000_000, suffix: 'M' },
  { value: 1_000, suffix: 'K' },
];

export function formatEngagementCount(count: number) {
  if (!Number.isFinite(count) || count < 0) return '0';
  const index = compactUnits.findIndex(unit => count >= unit.value);
  if (index === -1) return String(Math.floor(count));
  const unit = compactUnits[index];
  // Compact Intl notation is unavailable in some Hermes builds on iOS.
  const rounded = Math.round(count / (unit.value / 10)) / 10;
  if (rounded === 1_000 && index > 0) return `1${compactUnits[index - 1].suffix}`;
  return `${rounded}${unit.suffix}`;
}
