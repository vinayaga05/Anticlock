/** Convert a reviewed UTC instant only after the platform's zone has been verified. */
export function nativeScheduleFields(instant: string, reviewedZone: string, observedZone: string) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(instant)) throw new Error('Use an explicit UTC instant.');
  const date = new Date(instant);
  if (!Number.isFinite(date.getTime()) || date.toISOString() !== (instant.includes('.') ? instant : instant.replace('Z', '.000Z'))) {
    throw new Error('Invalid schedule instant.');
  }
  if (date.getUTCSeconds() !== 0 || date.getUTCMilliseconds() !== 0) throw new Error('Platform schedules require whole minutes.');
  let reviewed: string, observed: string;
  try {
    reviewed = new Intl.DateTimeFormat('en', {timeZone:reviewedZone}).resolvedOptions().timeZone;
    observed = new Intl.DateTimeFormat('en', {timeZone:observedZone}).resolvedOptions().timeZone;
  } catch { throw new Error('Invalid time zone.'); }
  if (reviewed !== observed) throw new Error('Platform time zone does not match the reviewed schedule.');
  const formatter = new Intl.DateTimeFormat('en-GB', {timeZone:reviewed, day:'2-digit', month:'short', year:'numeric',
    hour:'2-digit', minute:'2-digit', hourCycle:'h23'});
  // A repeated local clock time cannot uniquely identify the reviewed instant.
  const wallTime=formatter.format(date);
  for (let minutes=-1560; minutes<=1560; minutes++) {
    if (minutes !== 0 && formatter.format(new Date(date.getTime()+minutes*60_000)) === wallTime)
      throw new Error('Ambiguous local schedule time. Choose another time.');
  }
  const parts = formatter.formatToParts(date);
  const value = (type: Intl.DateTimeFormatPartTypes) => {
    const part=parts.find((item)=>item.type === type)?.value;
    if (!part) throw new Error('Unable to format platform schedule.');
    return part;
  };
  return { date: `${value('day')} ${value('month')} ${value('year')}`, time: `${value('hour')}:${value('minute')}`, zone:reviewed };
}
