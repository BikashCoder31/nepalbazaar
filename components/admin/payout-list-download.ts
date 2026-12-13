// Lists are a snapshot of the rows already visible to staff. Bank instructions
// have a separate, server-authorized download with its own checks and audit.
export function payoutListAmount(paisa: number) {
  if (!Number.isSafeInteger(paisa)) throw new RangeError('Check the payment amount.');
  const value = BigInt(Math.abs(paisa));
  return (paisa < 0 ? '-' : '') + String(value / BigInt(100)) + '.' + String(value % BigInt(100)).padStart(2, '0');
}

export function downloadPayoutList(filename: string, rows: readonly (readonly string[])[]) {
  const cell = (value: string) => {
    const safe = /^\s*[=+@-]|^[\t\r\n]/u.test(value) ? "'" + value : value;
    return '"' + safe.replaceAll('"', '""') + '"';
  };
  const csv = rows.map(row => row.map(cell).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
