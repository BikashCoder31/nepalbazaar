import {captureDatabaseHealthScope,type DatabaseHealthBindings} from './health-context';
import { localInvoiceDatabase } from '../staging/local-invoice-database';
import { localPricingDatabase } from '../staging/local-pricing-database';
export interface HastaBazaarBindings {
  HASTABAZAAR_VARIANT_PRICING?: string;
  HASTABAZAAR_LOCAL_INVOICE_TEST?: string;
  DB: D1Database;
  MEDIA: R2Bucket;
}

export function requireDatabase(
  bindings: Partial<HastaBazaarBindings>&DatabaseHealthBindings,
): D1Database {
  if (!bindings.DB) {
    throw new Error('The DB binding is not available.');
  }

  const database = localInvoiceDatabase(localPricingDatabase(bindings.DB, bindings), bindings);
  captureDatabaseHealthScope(database,bindings);
  return database;
}

export function requireMediaBucket(
  bindings: Partial<HastaBazaarBindings>,
): R2Bucket {
  if (!bindings.MEDIA) {
    throw new Error('The MEDIA binding is not available.');
  }

  return bindings.MEDIA;
}
