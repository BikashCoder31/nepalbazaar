import { env } from 'cloudflare:workers';
import { requireStaffApi, StaffAuthorizationError } from '@/lib/auth/staff';
import { requireDatabase } from '@/lib/db/d1';
import { listPublishedProducts } from '@/lib/db/repositories/products';
import { homepageBannerProductLimit } from '@/lib/homepage/banner-campaign';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const headers = { 'Cache-Control': 'no-store' };
  try {
    await requireStaffApi('business_settings.manage');
    const params = new URL(request.url).searchParams;
    const query = params.get('q')?.trim().slice(0, 100);
    const ids = [...new Set(params.getAll('id'))];
    if (ids.length > homepageBannerProductLimit || ids.some(id => !/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(id))) {
      return Response.json({ error: 'Choose a valid product.' }, { status: 400, headers });
    }
    const database = requireDatabase(env as unknown as { DB?: D1Database });
    const products = await listPublishedProducts(database, ids.length ? { productIds: ids, limit: ids.length } : { query, limit: 20 });
    return Response.json({ products: products.map(({ id, nameEn, tradingName }) => ({ id, nameEn, tradingName })) }, { headers });
  } catch (error) {
    return Response.json({ error: 'Product search is unavailable.' }, {
      status: error instanceof StaffAuthorizationError ? error.status : 500, headers,
    });
  }
}
