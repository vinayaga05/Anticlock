const inr = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
});
const localDate = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium',
  timeStyle: 'short',
});

export function formatPaise(paise: number | null | undefined) {
  return paise == null ? '—' : inr.format(paise / 100);
}

export function parseRupees(value: string) {
  const normalized = value.trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) return null;
  const [rupees, fraction = ''] = normalized.split('.');
  const paise = Number(rupees) * 100 + Number(fraction.padEnd(2, '0'));
  return Number.isSafeInteger(paise) ? paise : null;
}

export function formatLocalDate(value: string | null | undefined) {
  if (!value) return '—';
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? localDate.format(timestamp) : '—';
}

export function localDateInputValue(date: Date) {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 19);
}
