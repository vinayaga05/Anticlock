export function knownZone(zone: string) {
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

export function scheduleTime(startsAt: Date | string, timezone: string) {
  const time = typeof startsAt === 'string' ? new Date(startsAt) : startsAt;
  if (!Number.isFinite(time.getTime()) || !knownZone(timezone))
    return 'Unknown time';
  return new Intl.DateTimeFormat(undefined, {
    timeZone: timezone,
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(time);
}
