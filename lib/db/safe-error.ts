/** Report only known engine codes. Driver messages may include SQL, values or contact details. */
export function logDatabaseFailure(operation: string, error: unknown) {
  let cause = error;
  let code = 'unknown';
  for (let depth = 0; depth < 4 && cause instanceof Error; depth++) {
    const driverCode = 'code' in cause ? String(cause.code) : '';
    if (/^(ER_[A-Z_]+|SQLITE_[A-Z_]+|ETIMEDOUT|ECONNRESET|ECONNREFUSED)$/.test(driverCode)) code = driverCode;
    if (/expression tree is too large/i.test(cause.message)) { code = 'SQLITE_EXPRESSION_DEPTH'; break; }
    if (/too many terms in compound/i.test(cause.message)) { code = 'SQLITE_COMPOUND_LIMIT'; break; }
    if (/no such column/i.test(cause.message)) { code = 'SQLITE_MISSING_COLUMN'; break; }
    if (/no such table/i.test(cause.message)) { code = 'SQLITE_MISSING_TABLE'; break; }
    if (cause.message === 'An amount needs financial review.') { code = 'INVALID_AMOUNT'; break; }
    if (cause.message === 'Invalid source time') { code = 'INVALID_TIME'; break; }
    if (cause.message === 'Invalid record count') { code = 'INVALID_COUNT'; break; }
    cause = cause.cause;
  }
  console.error('Database operation failed', { operation, code });
}
