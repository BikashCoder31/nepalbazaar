/** Report only known engine codes. Driver messages may include SQL, values or contact details. */
export function logDatabaseFailure(operation: string, error: unknown) {
  let cause = error;
  let code = 'unknown';
  for (let depth = 0; depth < 4 && cause instanceof Error; depth++) {
    const driverCode = 'code' in cause ? String(cause.code) : '';
    if (/^(ER_[A-Z_]+|SQLITE_[A-Z_]+|ETIMEDOUT|ECONNRESET|ECONNREFUSED)$/.test(driverCode)) code = driverCode;
    if (/expression tree is too large/i.test(cause.message)) { code = 'SQLITE_EXPRESSION_DEPTH'; break; }
    if (/no such column/i.test(cause.message)) { code = 'SQLITE_MISSING_COLUMN'; break; }
    if (/no such table/i.test(cause.message)) { code = 'SQLITE_MISSING_TABLE'; break; }
    cause = cause.cause;
  }
  console.error('Database operation failed', { operation, code });
}
