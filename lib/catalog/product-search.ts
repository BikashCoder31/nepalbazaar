import { publicProfileFieldSql } from '../sellers/public-profile-sql';
import { currentProductMediaOrder, currentProductMediaSql } from '../products/publication-media';

const escapeLike = (text: string) => text.replace(/[\\%_]/g, '\\$&');
const mariaDb = (db: D1Database) => (db as D1Database & { dialect?: string }).dialect === 'mariadb';

/** Use the seller's current option identity, including IDs with dots, never a guessed SKU or size. */
export function colourSelectionSql(db: D1Database, source: 'search_offer' | 'display_offer', axis: string) {
  return mariaDb(db)
    ? `JSON_UNQUOTE(JSON_EXTRACT(${source}.offer_json,CONCAT('$.selection."',${axis},'"')))`
    : `json_extract(${source}.offer_json,'$.selection."' || ${axis} || '"')`;
}

/** Extract only labels attached to a current, included offer. A version may also
 * carry unused values, so a match on the matrix JSON alone is never enough. */
function colourMatches(db: D1Database) {
  const maria = mariaDb(db);
  const axes = maria
    ? `CROSS JOIN JSON_TABLE(v.matrix_json,'$.axes[*]' COLUMNS(
         axisId VARCHAR(160) PATH '$.id', axisLabel VARCHAR(160) PATH '$.label',
         NESTED PATH '$.values[*]' COLUMNS(valueId VARCHAR(160) PATH '$.id', valueLabel VARCHAR(160) PATH '$.label')
       )) choices`
    : `CROSS JOIN json_each(v.matrix_json,'$.axes') axis
       CROSS JOIN json_each(axis.value,'$.values') choices`;
  const axisId = maria ? 'choices.axisId' : "json_extract(axis.value,'$.id')";
  const axisLabel = maria ? 'choices.axisLabel' : "json_extract(axis.value,'$.label')";
  const valueId = maria ? 'choices.valueId' : "json_extract(choices.value,'$.id')";
  const valueLabel = maria ? 'choices.valueLabel' : "json_extract(choices.value,'$.label')";
  const padded = (sql: string) => maria ? `CONCAT(' ',${sql},' ')` : `(' ' || ${sql} || ' ')`;
  const label = padded(`REPLACE(LOWER(TRIM(${valueLabel})),'-',' ')`);
  const axisName = padded(`LOWER(TRIM(${axisLabel}))`);
  const selected = colourSelectionSql(db, 'search_offer', axisId);
  return `matched_colours AS (
    SELECT h.product_id, MIN(${axisId}) AS axisId, MIN(${valueId}) AS valueId, MIN(${valueLabel}) AS label,
      MIN(TRIM(REPLACE(needle.words,${label},' '))) AS remainder
    FROM product_offer_heads h
    JOIN product_offer_versions v ON v.id=h.current_version_id AND v.product_id=h.product_id
    CROSS JOIN (SELECT ? AS words) needle
    ${axes}
    WHERE h.inventory_mapped=1
      AND (INSTR(${axisName},' colour ')>0 OR INSTR(${axisName},' color ')>0)
      AND INSTR(needle.words,${label})>0
      AND EXISTS(SELECT 1 FROM product_offer_current search_offer
        WHERE search_offer.product_id=h.product_id AND search_offer.version_id=h.current_version_id
          AND ${maria ? 'BINARY ' : ''}${selected}=${valueId})
    GROUP BY h.product_id HAVING COUNT(*)=1
  )`;
}

const craftWords = [
  ['bag', 'purse', 'tote', 'handbag'], ['wool', 'woolen', 'woollen'], ['lamp', 'lantern'],
  ['cup', 'mug'], ['basket', 'hamper'], ['cushion', 'pillow'], ['scarf', 'shawl'],
  ['earring', 'earring stud'], ['ceramic', 'pottery'], ['jewelry', 'jewellery'],
  ['bowl'], ['tea'], ['tray'], ['serving'], ['cotton'], ['silver'], ['necklace'], ['bracelet'],
  ['wood', 'wooden'], ['felt'], ['handmade', 'handcrafted'], ['paper'], ['leather'], ['carpet', 'rug'],
];
const dictionary = new Map(craftWords.flatMap(group => group.map(word => [word, group] as const)));

// Bound spelling suggestions to the small English catalogue vocabulary. Never
// compute edit distances on product rows, or change seller names in storage.
function near(a: string, b: string) {
  if (Math.abs(a.length - b.length) > 1 || Math.min(a.length, b.length) < 4) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (a.length !== b.length)
    return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
  return a.slice(i + 1) === b.slice(i + 1) ||
    (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
}

function alternatives(raw: string) {
  if (!/^[a-z]{3,}$/.test(raw)) return [raw];
  const word = dictionary.has(raw) ? raw : raw.replace(/ies$/, 'y').replace(/(ch|sh|x|ss)es$/, '$1').replace(/([^s])s$/, '$1');
  const direct = dictionary.get(word);
  const related = direct ?? [...dictionary].find(([term]) => near(word,term))?.[1] ?? [];
  return [...new Set([raw, word, ...related])];
}

export function productSearch(db: D1Database, raw = '') {
  const query = raw.trim().slice(0, 100).replace(/\s+/g, ' ').replace(/hand[ -]?bag/gi, 'handbag');
  const tokens = query.toLowerCase().replaceAll('-', ' ').split(/\s+/).filter(Boolean);
  const distinct = [...new Set(tokens)];
  const choices = distinct.flatMap((token, position) =>
    alternatives(token).map((word, index) => ({position, word, direct: Number(!index || word + 's' === token || word + 'es' === token || word.replace(/y$/, 'ies') === token)})));
  const field = (sql: string) => `REPLACE(REPLACE(LOWER(COALESCE(${sql},'')),'hand bag','handbag'),'hand-bag','handbag')`;
  const pattern = '%' + escapeLike(query) + '%';
  const names = ['products.name_en', 'products.name_ne'].map(field);
  const fields = [...names, ...['products.description_en', 'products.description_ne',
    'products.producer', 'products.materials', publicProfileFieldSql('publicName')].map(field)];
  const colours = query.length >= 2 && !/[\\%_]/.test(query);
  const terms = mariaDb(db) ? `SELECT idx,word,direct FROM JSON_TABLE(?, '$[*]' COLUMNS(
    idx INT PATH '$.position', word VARCHAR(100) PATH '$.word', direct INT PATH '$.direct')) AS words_table`
    : `SELECT json_extract(value,'$.position') AS idx, json_extract(value,'$.word') AS word,
       json_extract(value,'$.direct') AS direct FROM json_each(?)`;
  // One bound input gives singular, plural and alternate words the same query
  // shape. Every distinct input word must match, in any order.
  function matches(columns: string[], direct = false) {
    const tests = columns.map(column => `INSTR(${column},term.word)>0`);
    if (colours) tests.push('INSTR(LOWER(REPLACE(colour.label,\'-\',\' \')),term.word)>0');
    const matching = `FROM search_terms term WHERE ${direct ? 'term.direct=1 AND ' : ''}(${tests.join(' OR ')})`;
    // Suggestions, page results and ranking all use this check. With just
    // one word the first matching spelling is enough, even for a synonym.
    if (distinct.length === 1) return `EXISTS(SELECT 1 ${matching})`;
    return `(SELECT COUNT(DISTINCT term.idx) ${matching})
      = (SELECT COUNT(DISTINCT idx) FROM search_terms)`;
  }
  const titleRank = `CASE WHEN ${names.map(name => `${name}=LOWER(?)`).join(' OR ')} THEN 0
    WHEN ${names.map(name => `INSTR(${name},LOWER(?))=1`).join(' OR ')} THEN 1
    WHEN ${names.map(name => `INSTR(${name},LOWER(?))>0`).join(' OR ')} THEN 2
    WHEN ${matches(names, true)} THEN 3 WHEN ${matches(fields, true)} THEN 4
    WHEN ${matches(names)} THEN 5 ELSE 6 END`;
  return {
    query, colours, pattern, field,
    cte: query ? `search_terms AS (${terms})` + (colours ? ', ' + colourMatches(db) : '') : '',
    cteBindings: query ? [JSON.stringify(choices), ...(colours ? [' ' + query.toLowerCase().replaceAll('-', ' ') + ' '] : [])] : [],
    join: colours ? 'LEFT JOIN matched_colours colour ON colour.product_id=products.id' : '',
    predicate: '(' + matches(fields) + ')', exact: matches(fields, true),
    bindings: [] as string[], titleRank, rankBindings: Array<string>(6).fill(query),
  };
}

/** A movie may be first in the gallery. Only current, displayable photos belong in cards. */
export function searchPhotoSql(db: D1Database, colour = false) {
  const media = mariaDb(db) ? "JSON_UNQUOTE(JSON_EXTRACT(search_offer.offer_json,'$.mediaId'))"
    : "json_extract(search_offer.offer_json,'$.mediaId')";
  const match = colour ? `AND (colour.valueId IS NULL OR EXISTS(
    SELECT 1 FROM product_offer_current search_offer
    JOIN product_offer_heads h ON h.product_id=search_offer.product_id AND h.current_version_id=search_offer.version_id
    WHERE search_offer.product_id=products.id AND ${media}=product_media.id
      AND ${colourSelectionSql(db,'search_offer','colour.axisId')}=colour.valueId))` : '';
  return `(SELECT product_media.id FROM product_media WHERE product_media.product_id=products.id
    AND product_media.mime_type IN ('image/jpeg','image/png','image/webp') AND ${currentProductMediaSql()}
    ${match} ORDER BY ${currentProductMediaOrder()},product_media.id LIMIT 1)`;
}

export function productSearchHref(slug: string, colourId?: string | null) {
  const path = '/products/' + encodeURIComponent(slug);
  return colourId ? path + '?' + new URLSearchParams({ colour: colourId }) : path;
}
