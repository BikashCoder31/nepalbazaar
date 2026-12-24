import { publicProductVisibility } from '../products/eligibility';
import { productSearch, productSearchHref, searchPhotoSql } from './product-search';
import { publicProductName } from '../products/truthful-presentation';
import { publicProfileFieldSql } from '../sellers/public-profile-sql';

export type SearchSuggestion = {
  kind: 'product' | 'category' | 'maker';
  label: string;
  href: string;
  imageId?: string | null;
};

type SuggestionRow = {
  kind: SearchSuggestion['kind'];
  destination: string;
  title: string;
  imageId: string | null;
  colourId: string | null;
  colourName: string | null;
};

/** Rank product, category and maker suggestions from one visible set, with one
 * round trip and photo lookups for at most the five shortlisted products. */
export async function readSearchSuggestions(db: D1Database, raw: string): Promise<SearchSuggestion[]> {
  const search = productSearch(db, raw);
  if (search.query.length < 2) return [];

  const maria = (db as D1Database & { dialect?: string }).dialect === 'mariadb';
  const { results } = await db.prepare(`WITH ${search.cte ? search.cte + ',' : ''}
    visible AS ${maria ? '' : 'MATERIALIZED'} (
      SELECT products.id, products.slug, products.name_en AS title, products.published_at,
        categories.name_en AS categoryName, categories.slug AS categorySlug,
        seller_profiles.id AS makerId, ${publicProfileFieldSql('publicName')} AS makerName,
        ${search.colours ? 'colour.axisId, colour.valueId, colour.label' : 'NULL AS axisId, NULL AS valueId, NULL AS label'},
        ${search.predicate} AS productMatch,
        (${search.field('categories.name_en')} LIKE ? ESCAPE '\\' OR ${search.field('categories.name_ne')} LIKE ? ESCAPE '\\') AS categoryMatch,
        ${search.titleRank} AS titleRank
      FROM products JOIN categories ON categories.id=products.category_id
      JOIN seller_profiles ON seller_profiles.id=products.seller_id
      ${search.join}
      WHERE products.status='published' AND ${publicProductVisibility()}
    ), product_picks AS (
      SELECT * FROM visible WHERE productMatch ORDER BY titleRank, published_at DESC, id LIMIT 5
    ), category_picks AS (
      SELECT DISTINCT categoryName, categorySlug FROM visible WHERE productMatch OR categoryMatch
      ORDER BY categoryName, categorySlug LIMIT 3
    ), maker_picks AS (
      SELECT DISTINCT makerName, makerId FROM visible WHERE productMatch AND makerName IS NOT NULL
      ORDER BY makerName, makerId LIMIT 3
    )
    SELECT 'product' AS kind, colour.slug AS destination, colour.title, ${searchPhotoSql(db, search.colours)} AS imageId,
      colour.valueId AS colourId, colour.label AS colourName, 0 AS section, colour.titleRank AS titleRank,
      colour.published_at AS publishedAt, colour.id AS tieBreak
    FROM product_picks colour JOIN products ON products.id=colour.id
    UNION ALL SELECT 'category',categorySlug,categoryName,NULL,NULL,NULL,1,0,0,categorySlug FROM category_picks
    UNION ALL SELECT 'maker',makerId,makerName,NULL,NULL,NULL,2,0,0,makerId FROM maker_picks
    ORDER BY section, titleRank, publishedAt DESC, tieBreak, title`)
    .bind(...search.cteBindings, ...search.bindings, search.pattern, search.pattern, ...search.rankBindings)
    .all<SuggestionRow>();

  return results.map(({ kind, destination, title, imageId, colourId, colourName }) => {
    if (kind === 'product') return {
      kind, label: publicProductName(title) + (colourName ? ' · ' + colourName : ''),
      href: productSearchHref(destination, colourId), imageId,
    };
    return {
      kind, label: title, href: kind === 'category'
        ? '/shop?' + new URLSearchParams({ category: destination }) : '/makers/' + encodeURIComponent(destination),
    };
  });
}
