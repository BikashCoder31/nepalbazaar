import { nepalDayIso } from '../dates/nepal-calendar';
import { getEffectiveBusinessSetting } from '../db/repositories/business-settings';
import { digestFormRequest } from '../forms/client-submission';
import { CategoryContractError } from './category-contracts';
import { offerGuard } from './offer-support';

const dayMs = 86_400_000;
const prefix = 'listing-ai:';

function dayKeys(now: number) {
  const day = nepalDayIso(now);
  return {
    requests: prefix + day + ':requests',
    errors: prefix + day + ':errors',
    expires: Date.parse(day + 'T00:00:00+05:45') + dayMs,
  };
}

async function limits(db: D1Database, now: number) {
  const [shop, total] = await Promise.all([
    getEffectiveBusinessSetting(db, 'seller_listing_ai_daily_shop_limit', now),
    getEffectiveBusinessSetting(db, 'seller_listing_ai_daily_limit', now),
  ]);
  return { shopLimit: shop.value, totalLimit: total.value };
}

export async function listingAiUsage(db: D1Database, now = Date.now()) {
  const keys = dayKeys(now);
  const [dailyLimits, counts] = await Promise.all([
    limits(db, now),
    db.prepare('SELECT `key` AS counter,request_count AS n FROM request_rate_limits WHERE `key` IN (?,?)')
      .bind(keys.requests, keys.errors).all<{ counter: string; n: number }>(),
  ]);
  const count = (key: string) => Number(counts.results.find(row => row.counter === key)?.n ?? 0);
  return { ...dailyLimits, requests: count(keys.requests), errors: count(keys.errors) };
}

const insert = 'INSERT INTO request_rate_limits (`key`,request_count,window_started_at,expires_at) VALUES (?,1,?,?)';
function increment(db: D1Database, key: string, now: number, expires: number) {
  const update = 'dialect' in db && db.dialect === 'mariadb'
    ? ' ON DUPLICATE KEY UPDATE request_count=request_count+1'
    : ' ON CONFLICT(`key`) DO UPDATE SET request_count=request_count+1';
  return db.prepare(insert + update).bind(key, now, expires);
}

// A single transaction reserves both budgets and a per-shop request ID.
// Concurrent retries, other shops and changes to the switch cannot reset the day.
// Count uncertain provider failures too, since they might still be billed.
export async function reserveListingAi(db: D1Database, sellerId: string, requestId: string, now: number,
  accessGuards: D1PreparedStatement[]) {
  const keys = dayKeys(now);
  const [daily, shopId, receipt] = await Promise.all([
    limits(db, now), digestFormRequest([sellerId]), digestFormRequest([sellerId, requestId]),
  ]);
  const shop = keys.requests + ':' + shopId;
  const once = prefix + 'once:' + receipt;
  try {
    await db.batch([
      db.prepare('DELETE FROM request_rate_limits WHERE expires_at<=? AND `key` LIKE ?').bind(now, prefix + '%'),
      db.prepare(insert).bind(once, now, keys.expires + dayMs),
      increment(db, keys.requests, now, keys.expires),
      increment(db, shop, now, keys.expires),
      ...offerGuard(db, `EXISTS(SELECT 1 FROM request_rate_limits WHERE \`key\`=? AND request_count<=?)
        AND EXISTS(SELECT 1 FROM request_rate_limits WHERE \`key\`=? AND request_count<=?)`,
      [keys.requests, daily.totalLimit, shop, daily.shopLimit]),
      ...accessGuards,
    ]);
  } catch (error) {
    if (await db.prepare('SELECT 1 FROM request_rate_limits WHERE `key`=?').bind(once).first()) {
      throw new CategoryContractError('You already asked for these suggestions. Keep writing by hand or ask again with new notes.');
    }
    if (await db.prepare(`SELECT 1 FROM request_rate_limits WHERE (\`key\`=? AND request_count>=?)
        OR (\`key\`=? AND request_count>=?)`).bind(keys.requests, daily.totalLimit, shop, daily.shopLimit).first()) {
      throw new CategoryContractError('Today’s AI limit is full. You can keep writing by hand or ask again tomorrow.', 429);
    }
    throw error;
  }
  return {
    async recordError() {
      await increment(db, keys.errors, now, keys.expires).run();
    },
  };
}
