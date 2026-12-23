import { invalidateHomepageNavigation } from '../../catalog/home-navigation';
import { maximumProductGiftOccasions } from '../../products/gift-occasion-policy';
import {
  basicCategoryAuthorizationSql,
  basicCategoryChecksEnabled,
  initialBasicCategoryStatements,
} from '../../products/category-contracts';
import { categoryOrderSql, fallbackCategorySql, removedTaxonomySql, taxonomyRemovalAction, type TaxonomyKind } from '../../catalog/taxonomy';
import { buildFormAnswerInsert } from './form-answers';
import { staffMutationGuard } from './staff-mutation-guard';
import { digestFormRequest } from '../../forms/submission';
import type { FormAnswerSnapshot } from '../../forms/types';
import {formAnswerSourceSql} from '../../forms/answer-proof';
import { hasOccasionImageStorage, taxonomyImageStorage, taxonomyPlaceholderSql } from '../../catalog/taxonomy-image-storage';

export class CatalogManagementConflictError extends Error {}

function catalogBatchGuard(database: D1Database, predicate: string, values: readonly unknown[]): D1PreparedStatement[] {
  const id = crypto.randomUUID();
  return [database.prepare(`INSERT INTO operation_transaction_guards(id,valid)
    SELECT ?,CASE WHEN ${predicate} THEN 1 ELSE 0 END`).bind(id, ...values),
  database.prepare('DELETE FROM operation_transaction_guards WHERE id=?').bind(id)];
}

type StaffCatalogForm = { requestId: string; versionId: string; answers: FormAnswerSnapshot };

async function catalogReplay(database: D1Database, input: {
  requestId: string; actorId: string; action: string; subjectType: string;
  subjectId?: string; formId: 'staff.catalog' | 'staff.product-classification';
  versionId: string; digest: string;
}): Promise<string | null> {
  const rows = await database.prepare(`SELECT actor_id AS actorId,action,subject_type AS subjectType,
    subject_id AS subjectId,next_json AS nextJson FROM audit_logs WHERE request_id=? LIMIT 3`)
    .bind(input.requestId).all<{ actorId: string; action: string; subjectType: string; subjectId: string; nextJson: string | null }>();
  if (!rows.results.length) return null;
  const receipts=rows.results.filter(row=>row.action!=='form.core_answers'),nativeAnswers=rows.results.filter(row=>row.action==='form.core_answers'),row=receipts[0];
  if(!row||receipts.length!==1||nativeAnswers.length>1)throw new CatalogManagementConflictError('Request reference was already used for different catalogue details.');
  for(const native of nativeAnswers){let proof:unknown;try{proof=JSON.parse(native.nextJson??'');}catch{/* Invalid original metadata fails closed below. */}
    if(native.actorId!==input.actorId||native.subjectType!==input.subjectType||native.subjectId!==row.subjectId||!proof||typeof proof!=='object'||Array.isArray(proof)||!('formId'in proof)||proof.formId!==input.formId||!('requestId'in proof)||proof.requestId!==input.requestId||!('versionId'in proof)||proof.versionId!==input.versionId)throw new CatalogManagementConflictError('Request reference was already used for different catalogue details.');}
  const answer = await database.prepare(`SELECT actor_id AS actorId,subject_type AS subjectType,
    subject_id AS subjectId,config_version_id AS versionId FROM ${formAnswerSourceSql(database)} catalog_answer
    WHERE form_id=? AND request_id=? LIMIT 1`).bind(input.formId, input.requestId)
    .first<{ actorId: string; subjectType: string; subjectId: string; versionId: string }>();
  let recorded: unknown;
  try { recorded = JSON.parse(row.nextJson ?? ''); } catch { /* Invalid audit cannot replay. */ }
  if (row.actorId !== input.actorId || row.action !== input.action ||
    row.subjectType !== input.subjectType || input.subjectId && row.subjectId !== input.subjectId ||
    answer?.actorId !== input.actorId || answer.subjectType !== input.subjectType ||
    answer.subjectId !== row.subjectId || answer.versionId !== input.versionId ||
    !recorded || typeof recorded !== 'object' || !('catalogDigest' in recorded) ||
    recorded.catalogDigest !== input.digest)
    throw new CatalogManagementConflictError('Request reference was already used for different catalogue details.');
  return row.subjectId;
}

export interface ManagedTaxonomyRow {
  id: string;
  parentId?: string | null;
  slug: string;
  nameEn: string;
  nameNe: string | null;
  isActive: number;
  sortOrder: number;
  updatedAt?: number;
  usageCount: number;
  isFallback?: number;
  imageId?: string | null;
  imageIsPlaceholder?: number;
}

export async function listManagedTaxonomy(database: D1Database): Promise<{
  categories: readonly ManagedTaxonomyRow[];
  occasions: readonly ManagedTaxonomyRow[];
  occasionImagesAvailable: boolean;
}> {
  const categoriesQuery = database
      .prepare(
        `SELECT categories.id,categories.parent_id AS parentId, categories.slug, categories.name_en AS nameEn, categories.name_ne AS nameNe,
        categories.is_active AS isActive, categories.sort_order AS sortOrder, categories.updated_at AS updatedAt, COUNT(products.id) AS usageCount,
        CASE WHEN ${fallbackCategorySql('categories')} THEN 1 ELSE 0 END AS isFallback,
        category_image_assignments.media_id AS imageId,
        ${taxonomyPlaceholderSql('category', 'category_image_assignments.media_id')} AS imageIsPlaceholder
       FROM categories LEFT JOIN products ON products.category_id = categories.id
       LEFT JOIN category_image_assignments ON category_image_assignments.category_id=categories.id
       WHERE NOT ${removedTaxonomySql('category', 'categories.id')}
       GROUP BY categories.id ORDER BY ${categoryOrderSql('categories')}`,
      )
      .all<ManagedTaxonomyRow>();
  const occasionImagesAvailable = await hasOccasionImageStorage(database);
  const [categories, occasions] = await Promise.all([
    categoriesQuery,
    database
      .prepare(
        `SELECT occasions.id, occasions.slug, occasions.name_en AS nameEn, occasions.name_ne AS nameNe,
        occasions.is_active AS isActive, occasions.sort_order AS sortOrder, occasions.updated_at AS updatedAt, COUNT(product_occasions.product_id) AS usageCount,
        ${occasionImagesAvailable ? 'occasion_image_assignments.media_id' : 'NULL'} AS imageId,
        ${occasionImagesAvailable ? taxonomyPlaceholderSql('occasion', 'occasion_image_assignments.media_id') : '0'} AS imageIsPlaceholder
       FROM occasions LEFT JOIN product_occasions ON product_occasions.occasion_id = occasions.id
       ${occasionImagesAvailable ? 'LEFT JOIN occasion_image_assignments ON occasion_image_assignments.occasion_id=occasions.id' : ''}
       WHERE NOT ${removedTaxonomySql('occasion', 'occasions.id')}
       GROUP BY occasions.id ORDER BY occasions.sort_order, occasions.name_en`,
      )
      .all<ManagedTaxonomyRow>(),
  ]);
  return { categories: categories.results, occasions: occasions.results, occasionImagesAvailable };
}

function cleanTaxonomy(input: {
  slug: string;
  nameEn: string;
  nameNe?: string;
  isActive: boolean;
  sortOrder: number;
}) {
  const slug = input.slug.trim().toLowerCase();
  const nameEn = input.nameEn.trim();
  const nameNe = input.nameNe?.trim();
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 80)
    throw new CatalogManagementConflictError(
      'Use a lowercase URL slug with letters, numbers and hyphens.',
    );
  if (nameEn.length < 2 || nameEn.length > 100 || (nameNe?.length ?? 0) > 100)
    throw new CatalogManagementConflictError('Add a name of 2–100 characters.');
  if (
    !Number.isInteger(input.sortOrder) ||
    input.sortOrder < 0 ||
    input.sortOrder > 100_000
  )
    throw new CatalogManagementConflictError(
      'Sort order must be a non-negative whole number.',
    );
  return {
    slug,
    nameEn,
    nameNe,
    isActive: input.isActive ? 1 : 0,
    sortOrder: input.sortOrder,
  };
}

export async function saveTaxonomy(
  database: D1Database,
  options: {
    kind: TaxonomyKind;
    id?: string;
    expectedUpdatedAt?: number;
    actorId: string;
    input: {
      slug: string;
      nameEn: string;
      nameNe?: string;
      isActive: boolean;
      sortOrder: number;
      imageId?: string | null;
      expectedImageId?: string | null;
      parentId?: string | null;
      expectedParentId?: string | null;
    };
    requestId: string;
    now: number;
    form?: StaffCatalogForm;
  },
): Promise<string> {
  if (options.form && options.form.requestId !== options.requestId)
    throw new CatalogManagementConflictError('Form request reference does not match the catalogue action.');
  const authority = options.form
    ? await staffMutationGuard(database, options.actorId, 'catalog.manage', CatalogManagementConflictError) : null;
  const catalogDigest = options.form ? await digestFormRequest({ kind: options.kind,
    id: options.id, ...(options.expectedUpdatedAt === undefined ? {} : { expectedUpdatedAt: options.expectedUpdatedAt }), input: options.input, versionId: options.form.versionId,
    answers: options.form.answers }) : null;
  if (options.form) {
    const replay = await catalogReplay(database, { requestId: options.requestId,
      actorId: options.actorId, action: `catalog.${options.kind}.${options.id ? 'updated' : 'created'}`,
      subjectType: options.kind, subjectId: options.id, formId: 'staff.catalog',
      versionId: options.form.versionId, digest: catalogDigest! });
    if (replay) return replay;
  }
  const duplicate = await database
    .prepare(
      `SELECT subject_id AS id FROM audit_logs WHERE request_id = ? LIMIT 1`,
    )
    .bind(options.requestId)
    .first<{ id: string }>();
  if (duplicate) {
    if (!options.form) return duplicate.id;
    throw new CatalogManagementConflictError('Request reference was already used.');
  }
  const input = cleanTaxonomy(options.input);
  const parentChange=options.input.parentId!==undefined;
  if(parentChange&&(options.kind!=='category'||options.input.expectedParentId===undefined))throw new CatalogManagementConflictError('A category parent change requires its exact previous parent.');
  const parentAuthority=parentChange?await staffMutationGuard(database,options.actorId,'catalog.manage',CatalogManagementConflictError,'super_admin'):null;
  for(const parent of [options.input.parentId,options.input.expectedParentId])if(parent!==null&&parent!==undefined&&(typeof parent!=='string'||!/^[A-Za-z0-9_-]{1,160}$/.test(parent)))throw new CatalogManagementConflictError('Choose a supported category parent.');
  const { table, media, assignments, parent } = taxonomyImageStorage[options.kind];
  const label = options.kind === 'category' ? 'Category' : 'Occasion';
  const imageChange = options.input.imageId !== undefined &&
    (options.kind === 'category' || await hasOccasionImageStorage(database));
  if (imageChange && (!options.form || options.input.expectedImageId === undefined))
    throw new CatalogManagementConflictError(`${label} image changes require a validated catalogue form and current image baseline.`);
  for (const value of [options.input.imageId, options.input.expectedImageId]) {
    if (value !== undefined && value !== null && !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,99}$/.test(value))
      throw new CatalogManagementConflictError(`${label} image reference is invalid.`);
  }
  const id = options.id ?? crypto.randomUUID();
  const existing = options.id
    ? await database
        .prepare(`SELECT id FROM ${table} WHERE id = ?`)
        .bind(id)
        .first()
    : null;
  if (options.id && !existing)
    throw new CatalogManagementConflictError(
      `${options.kind === 'category' ? 'Category' : 'Occasion'} not found.`,
    );
  // The server supplies the fixed initial checks. Delegated staff cannot choose
  // policy fields, and a standing authorization change must abort a stale save.
  const newCategory = !existing && options.kind === 'category' && !!options.form;
  const delegated = newCategory && authority?.role === 'admin';
  const basicCategoryChecks = newCategory && (authority?.role === 'super_admin' ||
    (delegated && await basicCategoryChecksEnabled(database)));
  const canEditEntry = `id=? AND NOT ${removedTaxonomySql(options.kind, table + '.id')}`;
  if (existing && !await database.prepare(`SELECT 1 FROM ${table} WHERE ${canEditEntry}`).bind(id).first()) {
    throw new CatalogManagementConflictError(`This ${label.toLowerCase()} was removed from the catalogue.`);
  }
  if(existing){const previous=await database.prepare(`SELECT slug FROM ${table} WHERE id=?`).bind(id).first<{slug:string}>();if(previous?.slug!==input.slug)throw new CatalogManagementConflictError('Existing category and occasion URLs are retained. Rename the display label without changing its URL slug.');}
  const parentGuards:D1PreparedStatement[]=[];
  if(parentChange){
    const previous=existing?(await database.prepare('SELECT parent_id AS parentId FROM categories WHERE id=?').bind(id).first<{parentId:string|null}>())?.parentId??null:null;
    if(previous!==options.input.expectedParentId)throw new CatalogManagementConflictError('The category parent changed. Refresh before moving it.');
    if(existing)parentGuards.push(...catalogBatchGuard(database,"COALESCE((SELECT parent_id FROM categories WHERE id=?),'')=?",[id,previous??'']));
    const seen=new Set<string>([id]);let cursor=options.input.parentId??null;
    while(cursor){
      if(seen.has(cursor)||seen.size>100)throw new CatalogManagementConflictError('A category cannot contain itself or form a parent cycle.');seen.add(cursor);
      const availableParent = `id=? AND NOT ${removedTaxonomySql('category', 'categories.id')}`;
      const ancestor=await database.prepare(`SELECT parent_id AS parentId FROM categories WHERE ${availableParent}`).bind(cursor).first<{parentId:string|null}>();if(!ancestor)throw new CatalogManagementConflictError('The selected parent category is unavailable.');
      parentGuards.push(...catalogBatchGuard(database,`EXISTS(SELECT 1 FROM categories WHERE ${availableParent} AND COALESCE(parent_id,'')=?)`,[cursor,ancestor.parentId??'']));cursor=ancestor.parentId;
    }
  }
  let previousImageId: string | null = null;
  if (imageChange) {
    previousImageId = (await database.prepare(`SELECT media_id AS imageId FROM ${assignments} WHERE ${parent}=?`)
      .bind(id).first<{ imageId: string | null }>())?.imageId ?? null;
    if (previousImageId !== options.input.expectedImageId)
      throw new CatalogManagementConflictError(`The ${options.kind} image changed. Refresh the entry before saving.`);
    if (options.input.imageId !== null) {
      const permitted = await database.prepare(`SELECT id FROM ${media} WHERE id=?
        AND (${parent}=? OR (${parent} IS NULL AND created_by=?))`).bind(options.input.imageId!, id, options.actorId).first();
      if (!permitted) throw new CatalogManagementConflictError(`Choose your uploaded image or an image already belonging to this ${options.kind}.`);
    }
  }
  // MariaDB's upsert can also match the unique media key. Reject that path
  // instead of updating another entry; updated_by is canonically NOT NULL.
  const imageConflict = (database as D1Database & { dialect?: string }).dialect === 'mariadb'
    ? `ON DUPLICATE KEY UPDATE updated_by=CASE WHEN ${parent}=VALUES(${parent}) THEN VALUES(updated_by) ELSE NULL END,
        media_id=VALUES(media_id),updated_at=VALUES(updated_at)`
    : `ON CONFLICT(${parent}) DO UPDATE SET media_id=excluded.media_id,updated_by=excluded.updated_by,updated_at=excluded.updated_at`;
  try {
    await database.batch([
      ...(authority?.statements ?? []),
      ...(parentAuthority?.statements??[]),...parentGuards,
      ...(delegated ? catalogBatchGuard(database,
        basicCategoryChecks ? basicCategoryAuthorizationSql : `NOT (${basicCategoryAuthorizationSql})`, []) : []),
      ...(options.form && existing ? catalogBatchGuard(database,
        `EXISTS(SELECT 1 FROM ${table} WHERE ${canEditEntry})`, [id]) : []),
      // A photo-only edit also carries the previous display fields. Never overwrite a newer edit.
      ...(existing && options.expectedUpdatedAt !== undefined ? catalogBatchGuard(database,
        `EXISTS(SELECT 1 FROM ${table} WHERE id=? AND updated_at=?)`, [id, options.expectedUpdatedAt]) : []),
      ...(imageChange ? catalogBatchGuard(database,
        `COALESCE((SELECT media_id FROM ${assignments} WHERE ${parent}=?),'')=?`,
        [id, previousImageId ?? '']) : []),
      ...(imageChange && options.input.imageId !== null ? catalogBatchGuard(database,
        `EXISTS(SELECT 1 FROM ${media} WHERE id=? AND (${parent}=? OR (${parent} IS NULL AND created_by=?)))`,
        [options.input.imageId!, id, options.actorId]) : []),
      existing
        ? database
            .prepare(
              `UPDATE ${table} SET slug = ?, name_en = ?, name_ne = COALESCE(?, name_ne), is_active = ?, sort_order = ?, updated_at = ?${parentChange?',parent_id=?':''} WHERE id = ?`,
            )
            .bind(
              input.slug,
              input.nameEn,
              input.nameNe ?? null,
              input.isActive,
              input.sortOrder,
              options.now,
              ...(parentChange?[options.input.parentId!]:[]),
              id,
            )
        : options.kind === 'category'
          ? database
              .prepare(
                `INSERT INTO categories (id, parent_id, slug, name_en, name_ne, is_active, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              )
              .bind(
                id,
                options.input.parentId??null,
                input.slug,
                input.nameEn,
                input.nameNe ?? '',
                input.isActive,
                input.sortOrder,
                options.now,
                options.now,
              )
          : database
              .prepare(
                `INSERT INTO occasions (id, slug, name_en, name_ne, is_active, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
              )
              .bind(
                id,
                input.slug,
                input.nameEn,
                input.nameNe ?? '',
                input.isActive,
                input.sortOrder,
                options.now,
                options.now,
              ),
      ...(basicCategoryChecks ? initialBasicCategoryStatements(database, id, options.actorId,
        options.now, 'Apply the standard product checks when creating this category.') : []),
      ...(imageChange && options.input.imageId !== null ? [database.prepare(`UPDATE ${media} SET ${parent}=? WHERE id=? AND ${parent} IS NULL`)
        .bind(id, options.input.imageId!)] : []),
      ...(imageChange ? [database.prepare(`INSERT INTO ${assignments}(${parent},media_id,updated_by,updated_at)
        VALUES (?,?,?,?) ${imageConflict}`)
        .bind(id, options.input.imageId!, options.actorId, options.now)] : []),
      database
        .prepare(
          `INSERT INTO audit_logs (id, actor_id, action, subject_type, subject_id, reason, previous_json, next_json, request_id, ip_hash, created_at)
         VALUES (?, ?, ?, ?, ?, 'Staff managed bilingual catalogue taxonomy', ?, ?, ?, NULL, ?)`,
        )
        .bind(
          crypto.randomUUID(),
          options.actorId,
          `catalog.${options.kind}.${existing ? 'updated' : 'created'}`,
          options.kind,
          id,
          imageChange && existing ? JSON.stringify({ imageId: previousImageId }) : null,
          JSON.stringify({...input,...(parentChange?{parentId:options.input.parentId}:{}),
            ...(basicCategoryChecks ? {basicCategoryChecks: true} : {}),
            ...(options.form?{...(imageChange?{imageId:options.input.imageId}:{}),catalogDigest}:{})}),
          options.requestId,
          options.now,
        ),
      ...(options.form ? [buildFormAnswerInsert(database, { formId: 'staff.catalog',
        requestId: options.requestId, versionId: options.form.versionId,
        subjectType: options.kind, subjectId: id, actorId: options.actorId,
        answers: options.form.answers, now: options.now })] : []),
    ]);
  } catch (error) {
    if (delegated && error instanceof Error && /constraint/i.test(error.message) &&
        (await basicCategoryChecksEnabled(database)) !== basicCategoryChecks)
      throw new CatalogManagementConflictError('The category checks changed. Refresh the catalogue and save this category again.');
    if ((imageChange || options.expectedUpdatedAt !== undefined) && error instanceof Error && /constraint/i.test(error.message))
      throw new CatalogManagementConflictError(`${label} details or image changed. Refresh the entry before saving.`);
    if (error instanceof Error && error.message.includes('UNIQUE constraint'))
      throw new CatalogManagementConflictError('That slug is already in use.');
    throw error;
  }
  invalidateHomepageNavigation(database);
  return id;
}

export async function removeTaxonomy(
  database: D1Database,
  options: { kind: TaxonomyKind; id: string; expectedUpdatedAt?: number; actorId: string; requestId: string; now: number; form: StaffCatalogForm },
): Promise<string> {
  const { kind, id, actorId, requestId, now, form } = options;
  if (form.requestId !== requestId) {
    throw new CatalogManagementConflictError('Form request reference does not match the catalogue action.');
  }
  const authority = await staffMutationGuard(database, actorId, 'catalog.manage', CatalogManagementConflictError, 'super_admin');
  const digest = await digestFormRequest({ id, ...(options.expectedUpdatedAt === undefined ? {} : { expectedUpdatedAt: options.expectedUpdatedAt }), versionId: form.versionId, answers: form.answers });
  const receipt = {
    requestId, actorId, action: taxonomyRemovalAction(kind), subjectType: kind, subjectId: id,
    formId: 'staff.catalog' as const, versionId: form.versionId, digest,
  };
  const replay = await catalogReplay(database, receipt);
  if (replay) return replay;
  const { table } = taxonomyImageStorage[kind];
  const categoryRemovable = kind === 'category' ? `
    AND NOT ${fallbackCategorySql('entry')}
    AND NOT EXISTS(SELECT 1 FROM products p WHERE p.category_id=entry.id)
    AND NOT EXISTS(SELECT 1 FROM categories child WHERE child.parent_id=entry.id
      AND NOT ${removedTaxonomySql('category', 'child.id')})` : '';
  const available = `EXISTS(SELECT 1 FROM ${table} entry WHERE entry.id=?
    AND NOT ${removedTaxonomySql(kind, 'entry.id')}${categoryRemovable})`;
  const unavailable = kind === 'category'
    ? 'Only categories without products or subcategories can be removed. Keep Others as the fallback category.'
    : 'This gift occasion is no longer in the catalogue.';
  if (!await database.prepare(`SELECT 1 WHERE ${available}`).bind(id).first()) {
    throw new CatalogManagementConflictError(unavailable);
  }
  try {
    await database.batch([
      ...authority.statements,
      ...catalogBatchGuard(database, available, [id]),
      ...(options.expectedUpdatedAt === undefined ? [] : catalogBatchGuard(database,
        `EXISTS(SELECT 1 FROM ${table} WHERE id=? AND updated_at=?)`, [id, options.expectedUpdatedAt])),
      database.prepare(`UPDATE ${table} SET is_active=0, updated_at=? WHERE id=?`).bind(now, id),
      database.prepare(`INSERT INTO audit_logs
        (id, actor_id, action, subject_type, subject_id, reason, next_json, request_id, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(crypto.randomUUID(), actorId, receipt.action, kind, id,
          kind === 'category' ? 'Removed category from the catalogue' : 'Removed gift occasion from the catalogue',
          JSON.stringify({ catalogDigest: digest }), requestId, now),
      buildFormAnswerInsert(database, {
        formId: 'staff.catalog', requestId, versionId: form.versionId, subjectType: kind,
        subjectId: id, actorId, answers: form.answers, now,
      }),
    ]);
  } catch (error) {
    const replayAfterConflict = await catalogReplay(database, receipt);
    if (replayAfterConflict) return replayAfterConflict;
    if (options.expectedUpdatedAt !== undefined && !await database.prepare(`SELECT 1 FROM ${table} WHERE id=? AND updated_at=?`).bind(id, options.expectedUpdatedAt).first()) {
      throw new CatalogManagementConflictError('This entry changed. Refresh and check it before removing it.');
    }
    if (!await database.prepare(`SELECT 1 WHERE ${available}`).bind(id).first()) {
      throw new CatalogManagementConflictError(unavailable);
    }
    throw error;
  }
  invalidateHomepageNavigation(database);
  return id;
}

export async function classifyProduct(
  database: D1Database,
  options: {
    productId: string;
    categoryId: string;
    occasionIds: readonly string[];
    actorId: string;
    requestId: string;
    now: number;
    form?: StaffCatalogForm;
  },
): Promise<void> {
  if(await database.prepare('SELECT 1 FROM product_publication_links WHERE product_id=?').bind(options.productId).first())throw new CatalogManagementConflictError('Propose classification changes in the retained workspace for an exact candidate review.');
  if (options.form && options.form.requestId !== options.requestId)
    throw new CatalogManagementConflictError('Form request reference does not match classification.');
  const authority = options.form
    ? await staffMutationGuard(database, options.actorId, 'catalog.manage', CatalogManagementConflictError) : null;
  const catalogDigest = options.form ? await digestFormRequest({ productId: options.productId,
    categoryId: options.categoryId, occasionIds: options.occasionIds,
    versionId: options.form.versionId, answers: options.form.answers }) : null;
  if (options.form) {
    const replay = await catalogReplay(database, { requestId: options.requestId,
      actorId: options.actorId, action: 'catalog.product.classified', subjectType: 'product',
      subjectId: options.productId, formId: 'staff.product-classification',
      versionId: options.form.versionId, digest: catalogDigest! });
    if (replay) return;
  }
  if (
    await database
      .prepare(`SELECT id FROM audit_logs WHERE request_id = ? LIMIT 1`)
      .bind(options.requestId)
      .first()
  ) {
    if (!options.form) return;
    throw new CatalogManagementConflictError('Request reference was already used.');
  }
  const occasionIds = [...new Set(options.occasionIds)];
  if (occasionIds.length < 1 || occasionIds.length > maximumProductGiftOccasions)
    throw new CatalogManagementConflictError('Choose 1–4 active occasions.');
  const [product, category, occasionCount] = await Promise.all([
    database
      .prepare(`SELECT id FROM products WHERE id = ?`)
      .bind(options.productId)
      .first(),
    database
      .prepare(`SELECT id FROM categories WHERE id = ? AND is_active = 1`)
      .bind(options.categoryId)
      .first(),
    database
      .prepare(
        `SELECT COUNT(*) AS count FROM occasions WHERE is_active = 1 AND id IN (${occasionIds.map(() => '?').join(',')})`,
      )
      .bind(...occasionIds)
      .first<{ count: number }>(),
  ]);
  if (!product || !category || occasionCount?.count !== occasionIds.length)
    throw new CatalogManagementConflictError(
      'Product, category or occasion selection is invalid.',
    );
  const statements: D1PreparedStatement[] = [
    ...catalogBatchGuard(database,'NOT EXISTS(SELECT 1 FROM product_publication_links WHERE product_id=?)',[options.productId]),
    ...(authority?.statements ?? []),
    ...(options.form ? catalogBatchGuard(database,
      `EXISTS(SELECT 1 FROM products WHERE id=?)
       AND EXISTS(SELECT 1 FROM categories WHERE id=? AND is_active=1)
       AND (SELECT COUNT(*) FROM occasions WHERE is_active=1 AND id IN (${occasionIds.map(() => '?').join(',')}))=?`,
      [options.productId, options.categoryId, ...occasionIds, occasionIds.length]) : []),
    database
      .prepare(
        `UPDATE products SET category_id = ?, updated_at = ? WHERE id = ?`,
      )
      .bind(options.categoryId, options.now, options.productId),
    database
      .prepare(`DELETE FROM product_occasions WHERE product_id = ?`)
      .bind(options.productId),
  ];
  for (const occasionId of occasionIds)
    statements.push(
      database
        .prepare(
          `INSERT INTO product_occasions (product_id, occasion_id, created_at) VALUES (?, ?, ?)`,
        )
        .bind(options.productId, occasionId, options.now),
    );
  statements.push(
    database
      .prepare(
        `INSERT INTO audit_logs (id, actor_id, action, subject_type, subject_id, reason, previous_json, next_json, request_id, ip_hash, created_at)
     VALUES (?, ?, 'catalog.product.classified', 'product', ?, 'Staff updated product category and gift occasions', NULL, ?, ?, NULL, ?)`,
      )
      .bind(
        crypto.randomUUID(),
        options.actorId,
        options.productId,
        JSON.stringify({ categoryId: options.categoryId, occasionIds, ...(options.form ? { catalogDigest } : {}) }),
        options.requestId,
        options.now,
      ),
  );
  if (options.form) statements.push(buildFormAnswerInsert(database, {
    formId: 'staff.product-classification', requestId: options.requestId,
    versionId: options.form.versionId, subjectType: 'product', subjectId: options.productId,
    actorId: options.actorId, answers: options.form.answers, now: options.now,
  }));
  await database.batch(statements);
}
