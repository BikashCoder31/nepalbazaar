/** Task clocks need a time; ordinary date-only financial history remains unchanged. */
export function sellerTaskTimestamp(value: number) {
  const timeZone = 'Asia/Kathmandu';
  const date = new Intl.DateTimeFormat('en-GB', {dateStyle: 'medium', timeZone}).format(value);
  const time = new Intl.DateTimeFormat('en-GB', {hour: 'numeric', minute: '2-digit', hour12: true, timeZone}).format(value);
  return `${date} at ${time} Nepal time`;
}
