// Composable predicates also run on SQLite, where the marked integer is
// already a complete expression. MariaDB binds it when it has the entire
// read, including placeholders before, between and after these predicates.
export function catalogueClock(ms: number): string {
  if (!Number.isSafeInteger(ms) || ms < 0) throw new RangeError('Invalid catalogue observation time.');
  return `/*hb-ms*/${ms}`;
}
