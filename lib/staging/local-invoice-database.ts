// Issued by the checked development launcher only. Bind the capability to a
// local database view so an unmarked connection can never use test numbering.
type Bindings = {
  HASTABAZAAR_RUNTIME_ENV?: string;
  HASTABAZAAR_LOCAL_INVOICE_TEST?: string;
  NODE_ENV?: string;
  APP_ORIGIN?: string;
};

const originals = new WeakMap<D1Database, D1Database>();
const views = new WeakMap<D1Database, D1Database>();

export function localInvoiceDatabase(connection: D1Database, bindings: Bindings): D1Database {
  const db = originals.get(connection) ?? connection;
  if (bindings.HASTABAZAAR_LOCAL_INVOICE_TEST !== 'on' ||
      bindings.HASTABAZAAR_RUNTIME_ENV !== 'local_staging' ||
      bindings.APP_ORIGIN !== 'http://localhost:3018' ||
      bindings.NODE_ENV === 'production' || process.env.NODE_ENV === 'production' ||
      ('dialect' in db && db.dialect === 'mariadb')) return db;
  const prior = views.get(db);
  if (prior) return prior;
  const view = new Proxy(db, {get(target, property) {
    const value = Reflect.get(target, property, target);
    return typeof value === 'function' ? value.bind(target) : value;
  }});
  originals.set(view, db);
  views.set(db, view);
  return view;
}

const localReadViews = new WeakSet<D1Database>();

// Request-local read caches wrap an already checked connection. Carry its
// numbering mode only to the new view, never to the underlying connection.
export function invoiceAwareReadView(source: D1Database, handler: ProxyHandler<D1Database>) {
  const view = new Proxy(source, handler);
  if (usesLocalInvoiceNumbers(source)) localReadViews.add(view);
  return view;
}

export function usesLocalInvoiceNumbers(db: D1Database) {
  return originals.has(db) || localReadViews.has(db);
}
