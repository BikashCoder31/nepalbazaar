import { staffReadGuard } from '@/lib/db/repositories/staff-mutation-guard';
import type { SellerApplicationDetail } from '@/lib/db/repositories/seller-applications';
import { publicCatalogueInventory } from '@/lib/products/public-catalogue-query';
import { readSellerOrders, recordPageSize } from './seller-record-data';

const pageNumber = (raw?: string) => raw && /^[1-9]\d{0,4}$/.test(raw) ? Number(raw) : 1;

type Listing = {
  id: string; name: string; sku: string | null; status: string; price: number;
  qty: number; pending: number; hidden: number; paused: number;
  edited: number; stockAt: number | null; visibilityAt: number | null;
};
type Address = {
  purpose: string; locality: string; province: string; district: string;
  municipality: string; ward: string | null; updatedAt: number;
};

// The caller also checks application evidence, the reviewer’s role and independent access.
// No drafts, private bank data, file keys or other sellers’ order lines enter this projection.
export async function readOverviewData(db: D1Database, seller: SellerApplicationDetail, actorId: string,
  query: { productsPage?: string; ordersPage?: string }, cancellationSchema: boolean | Promise<boolean>) {
  if (seller.userId === actorId) throw new Error('A different Super Admin must check this seller.');
  const authorize = () => staffReadGuard(db, actorId, ['seller.application.review'], Error, 'super_admin');
  await authorize();
  const productPage = pageNumber(query.productsPage);
  const orderPage = pageNumber(query.ordersPage);
  const { stock, pendingCounts } = publicCatalogueInventory(db);
  const id = seller.id;
  const productsWhere = "p.seller_id=? AND p.status<>'draft' AND NOT EXISTS(SELECT 1 FROM product_deletions d WHERE d.product_id=p.id)";
  const [products, totals, orders, addresses, owner] = await Promise.all([
    db.prepare(`SELECT p.id,p.name_en AS name,p.sku,p.status,p.price_paisa AS price,p.updated_at AS edited,
      (${stock('p')}) AS qty,(${pendingCounts('p')}) AS pending,
      CASE WHEN a.owner_withdrawn=1 OR a.staff_withdrawn=1 THEN 1 ELSE 0 END AS hidden,
      COALESCE(a.owner_paused,0) AS paused,a.updated_at AS visibilityAt,
      (SELECT MAX(s.updated_at) FROM product_offer_current c JOIN offer_stock s ON s.offer_id=c.offer_id
       WHERE c.product_id=p.id) AS stockAt
      FROM products p LEFT JOIN product_availability_states a ON a.product_id=p.id
      WHERE ${productsWhere} ORDER BY p.updated_at DESC,p.id DESC LIMIT ? OFFSET ?`)
      .bind(id,recordPageSize,(productPage-1)*recordPageSize).all<Listing>(),
    db.prepare(`SELECT (SELECT COUNT(*) FROM products p WHERE ${productsWhere}) AS products,
      (SELECT COUNT(DISTINCT i.order_id) FROM order_items i JOIN orders o ON o.id=i.order_id
        WHERE i.seller_id=? AND (o.customer_id IS NULL OR o.customer_id<>?)) AS orders`)
      .bind(id,id,actorId).first<{products:number;orders:number}>(),
    readSellerOrders(db,id,actorId,orderPage,cancellationSchema),
    db.prepare(`SELECT purpose,locality,ward,municipality,district,province,updated_at AS updatedAt
      FROM seller_operational_addresses WHERE seller_id=? AND purpose IN ('pickup','returns') ORDER BY purpose`)
      .bind(id).all<Address>(),
    db.prepare(`SELECT u.display_name AS name,u.email,u.status FROM seller_profiles s
      JOIN users u ON u.id=s.user_id WHERE s.id=? AND s.user_id=? AND s.updated_at=?`)
      .bind(id,seller.userId,seller.updatedAt).first<{name:string;email:string;status:string}>(),
  ]);
  await authorize();
  if (!owner || !totals) throw new Error('The shop changed. Open its overview again.');
  return { owner, addresses: addresses.results, products: products.results.map(p=>({
    ...p, at: Math.max(p.edited,p.stockAt ?? 0,p.visibilityAt ?? 0),
  })), totals, productPage, orderPage, orders:orders.slice(0,recordPageSize) };
}
