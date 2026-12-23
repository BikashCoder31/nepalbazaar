// Only explicit internal clock literals are candidates. In particular, leave
// unrelated integers, SQL strings, quoted identifiers and comments alone.
const tokens = /'(?:''|\\.|[^'\\])*'|"(?:""|\\.|[^"\\])*"|`(?:``|[^`])*`|--(?=\s)[^\r\n]*|#[^\r\n]*|\/\*hb-ms\*\/(\d+)(?![\w.])|\/\*[\s\S]*?\*\/|\?/g;

export function bindCatalogueClock<T>(sql: string, bindings: T[]) {
  if (!sql.includes('/*hb-ms*/') || !/^\s*(?:SELECT|WITH)\b/i.test(sql)) {
    return { sql, bindings };
  }
  const values: (T | number)[] = [];
  let slot = 0;
  const text = sql.replace(tokens, (token: string, clock: string | undefined) => {
    if (clock !== undefined) {
      const ms = Number(clock);
      if (!Number.isSafeInteger(ms)) throw new RangeError('Invalid catalogue observation time.');
      values.push(ms);
      // mysql2 sends JS numbers as doubles. Keep the comparison integral.
      return 'CAST(? AS SIGNED)';
    }
    if (token === '?') {
      if (slot === bindings.length) throw new Error('Missing catalogue binding.');
      values.push(bindings[slot++]);
    }
    return token;
  });
  if (slot !== bindings.length) throw new Error('Unexpected catalogue binding.');
  return { sql: text, bindings: values };
}
