import { invoiceAwareReadView } from '../staging/local-invoice-database';

// The bell verifies each source before counting or showing it. Group independent SELECTs from
// one small window of this request into one round trip, without keeping results for later reads.
export function notificationReads(db:D1Database) {
  type Pending = {statement:D1PreparedStatement; resolve:(value:D1Result)=>void; reject:(error:unknown)=>void};
  let waiting:Pending[] = [];
  let scheduled=false;
  const raw = new WeakMap<D1PreparedStatement,D1PreparedStatement>();

  async function flush() {
    const requests = waiting;
    waiting = [];
    try {
      const results = await db.batch(requests.map(request => request.statement));
      if (results.length !== requests.length || results.some(row => !row.success || !Array.isArray(row.results)))
        throw new Error('The current notification checks were incomplete.');
      requests.forEach((request,index) => request.resolve(results[index]));
    } catch (error) {
      requests.forEach(request => request.reject(error));
    } finally {
      // A second source check can arrive while the first batch owns the
      // connection. Keep it grouped, but never open a nested transaction.
      if (waiting.length) queueMicrotask(flush);
      else scheduled=false;
    }
  }
  function read(statement:D1PreparedStatement) {
    return new Promise<D1Result>((resolve,reject) => {
      waiting.push({statement,resolve,reject});
      if (!scheduled) {
        scheduled=true;
        queueMicrotask(flush);
      }
    });
  }
  function wrap(statement:D1PreparedStatement):D1PreparedStatement {
    const view = new Proxy(statement,{get(target,key) {
      if (key === 'bind') return (...values:unknown[]) => wrap(target.bind(...values));
      if (key === 'all') return () => read(target);
      if (key === 'first') return async (column?:string) => {
        if (column !== undefined) return target.first(column);
        return (await read(target)).results[0] ?? null;
      };
      const value = Reflect.get(target,key,target);
      return typeof value === 'function' ? value.bind(target) : value;
    }});
    raw.set(view,statement);
    return view;
  }
  return invoiceAwareReadView(db,{get(target,key) {
    if (key === 'prepare') return (sql:string) => /^\s*SELECT\b/i.test(sql) ? wrap(target.prepare(sql)) : target.prepare(sql);
    if (key === 'batch') return (statements:D1PreparedStatement[]) => target.batch(statements.map(item => raw.get(item) ?? item));
    const value = Reflect.get(target,key,target);
    return typeof value === 'function' ? value.bind(target) : value;
  }});
}
