import {
  assertDisposableStagingContext,
  resolveDisposableStagingPaths,
  readAndVerifyStagingMarker,
} from './guards.mjs';
import {
  checkLocalData,
  createLocalEnvironment,
  readLocalCheckout,
  verifyLocalEnvironmentFiles,
} from '../start-local.mjs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  localTestIdentity,
  localTestRoles,
} from '../../lib/auth/local-test-access.ts';
import { setTimeout as sleep } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { writeFileSync, existsSync, readFileSync, lstatSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { getRegisteredSellerTerms } from '../../lib/db/repositories/marketplace-settings.ts';
import { getManagedMakerApplicationTerms } from '../../lib/db/repositories/managed-maker-details.ts';
import { MANAGED_SUPPLIER_AGREEMENT_VERSION } from '../../lib/sellers/managed-identity.ts';
import { readOptionalRegistration } from '../../lib/sellers/registration-intake.ts';
import { registrationAddressIssue } from '../../lib/sellers/registration-address.ts';
import { compileProductPublication } from '../../lib/products/publication-contract.ts';
import { parseCategoryContract } from '../../lib/products/category-contracts.ts';
import { getDeliveryRates } from '../../lib/db/repositories/delivery-rates.ts';
import {
  getDeliveryEstimate,
  parseCheckoutInput,
} from '../../lib/checkout/validation.ts';
import { getCheckoutPolicyContext } from '../../lib/checkout/policy-context.ts';
import { quoteCustomerServiceFee } from '../../lib/db/repositories/customer-service-fees.ts';
import { serialize } from 'node:v8';
import { prepareCategoryImage } from '../../lib/catalog/category-image-upload.ts';
import { retainProductDetailAnswers } from '../../lib/products/category-contracts.ts';
import { optionalRegistrationInput } from '../../lib/sellers/registration-intake.ts';
import {
  sellerDocumentsForApplication,
  validateSellerDocument,
} from '../../lib/sellers/application.ts';
import { validateSellerDocumentContent } from '../../lib/documents/document-content.ts';
import { localResetNamespace } from './local-reset-mailbox.mjs';

const root = resolve(fileURLToPath(new URL('../../', import.meta.url)));
export function seedEnvironment(source) {
  const environment = createLocalEnvironment(source);
  assertDisposableStagingContext(environment);
  resolveDisposableStagingPaths(root, environment);
  return environment;
}

export const accounts = [
  ['kiln', 'Sample Kiln', 'Ira Tamang', 'Bagmati', 'Bhaktapur', 'Bhaktapur'],
  ['loom', 'Loom Courtyard', 'Nima Gurung', 'Gandaki', 'Kaski', 'Pokhara'],
  ['paper', 'Paper Grove', 'Lila Maharjan', 'Bagmati', 'Lalitpur', 'Lalitpur'],
  [
    'willow',
    'Willow Workshop',
    'Rina Tharu',
    'Bagmati',
    'Chitwan',
    'Bharatpur',
  ],
  ['wool', 'Wool Meadow', 'Dipa Rai', 'Koshi', 'Morang', 'Biratnagar'],
  ['copper', 'Copper Garden', 'Kiran Sah', 'Madhesh', 'Parsa', 'Birgunj'],
  ['buyer-one', '', 'Mina Joshi', 'Bagmati', 'Kathmandu', 'Kathmandu'],
  ['buyer-two', '', 'Amar Gurung', 'Gandaki', 'Kaski', 'Pokhara'],
].map(([key, shop, name, province, district, municipality], i) => {
  const city = [...new Set([municipality, district, province])].join(', ');
  const pickupAddress = 'Sample Lane, Ward 2, ' + city;
  return {
    key,
    shop: shop ? 'LT ' + shop : '',
    name,
    province,
    district,
    municipality,
    pickupAddress,
    returnAddress: i === 1 ? 'Example Lane, Ward 3, ' + city : pickupAddress,
    managed: i === 3 || i === 4,
    phone: String(9800068101 + i),
    email: 'lt-' + key + '@local.hastabazaar.test',
  };
});

const inventory = [
  [
    'Pottery & clay',
    'Fired clay',
    'Hand wash gently.',
    'River tea bowl:399|Mist glazed cup:400|Lotus incense dish:150|Meadow serving platter:1250|Pearl bud vase:620',
  ],
  [
    'Dhaka & textiles',
    'Woven cotton',
    'Wash cold and dry flat.',
    'Diamond Dhaka scarf:1500|Striped coin pouch:350|Marigold table runner:2100|Everyday shoulder bag:1850|Chevron cushion cover:900',
  ],
  [
    'Lokta paper',
    'Handmade Lokta paper',
    'Keep dry and away from flame.',
    'Mountain greeting card:200|Fern pocket journal:380|Leaf print gift wrap:150|Indigo stationery set:650|Folded paper lantern:950',
  ],
  [
    'Singing bowls & metalwork',
    'Polished metal',
    'Clean with a soft dry cloth.',
    'Hand-hammered singing bowl:12000|Temple brass bell:1800|Scalloped copper tray:3400|Brass incense holder:750',
  ],
  [
    'Jewellery',
    'Mixed beads and metal',
    'Store dry and wipe after wear.',
    'Glass bead bracelet:400|Crescent pendant:1250|Stamped leaf earrings:980|Woven bead necklace:2500',
  ],
  [
    'Woodcraft',
    'Carved wood',
    'Wipe clean without soaking.',
    'Floral carved frame:2000|Wooden coaster pair:550|Carved keepsake box:3800|Oval serving board:1900',
  ],
  [
    'Felt & wool',
    'Felted wool',
    'Spot clean and air dry.',
    'Hearth felt slippers:1600|Rainbow wool garland:850|Felt bird key ring:190|Round wool basket:1350|Daisy felt brooch:320',
  ],
  [
    'Home décor',
    'Cotton and natural fibres',
    'Dust lightly and keep dry.',
    'Ridge wall hanging:2900|Woven drum lampshade:4200|Cloud decorative mobile:1450|Embroidered cloth panel:3100',
  ],
];
export const categories = inventory.map(([name]) => name);
export const occasions = [
  'Birthday',
  'Dashain & Tihar',
  'Wedding',
  'Thank you',
  'Housewarming',
];
export const products = inventory
  .flatMap(([category, material, care, items]) =>
    items.split('|').map((item) => {
      const [name, price] = item.split(':');
      return { category, material, care, name, price: Number(price) };
    }),
  )
  .map((item, index) => {
    const n = index + 1,
      key = 'LT-' + String(n).padStart(3, '0');
    const madeToOrder = [24, 33].includes(n);
    return {
      ...item,
      key,
      n,
      madeToOrder,
      shop: index % 3,
      occasion: occasions[index % 5],
      skus: [1, 6, 28].includes(n) ? [key + '-A', key + '-B'] : [key],
      returnable: ![11, 22, 24, 33].includes(n),
      description:
        item.name +
        '. ' +
        item.material +
        '. ' +
        item.care +
        (madeToOrder ? ' Made to order in seven days.' : '') +
        '\nLocal test item.',
      state:
        {
          5: 'sold-out',
          10: 'paused',
          15: 'review',
          23: 'review',
          32: 'rejected',
        }[n] ?? 'available',
    };
  });

export function retryDelay(header, now = Date.now()) {
  const delay = /^\d+$/.test(header)
    ? Number(header) * 1000
    : Date.parse(header) - now;
  if (!Number.isSafeInteger(delay)) return 3601000;
  return Math.max(0, delay) + 1000;
}

function checkRoles(db) {
  for (const role of localTestRoles) {
    const { userId, email } = localTestIdentity(role);
    const requiredRole = ['buyer', 'rider'].includes(role) ? 'customer' : role;
    const valid = db
      .prepare(`SELECT 1 FROM users u JOIN user_roles r ON r.user_id=u.id
      WHERE u.id=? AND u.auth_subject=? AND u.email=? AND u.status='active' AND r.role=?`)
      .get(userId, userId, email, requiredRole);
    const riderReady =
      role !== 'rider' ||
      db
        .prepare(
          "SELECT 1 FROM rider_profiles WHERE user_id=? AND status='approved'",
        )
        .get(userId);
    if (!valid || !riderReady)
      throw new Error(
        'Missing local ' +
          role +
          '. Run the approved identity seed separately first. No migrations are run here.',
      );
  }
}

/** Each actor has a separate cookie jar. No redirects or response bodies in error logs. */
export function localClient(send = (url, opts) => fetch(url, opts)) {
  const origin = 'http://localhost:3018';
  const cookies = new Map();
  return async function request(
    path,
    data = null,
    method = data ? 'POST' : 'GET',
  ) {
    const url = new URL(path, origin);
    if (url.origin !== origin || url.username || url.password)
      throw new Error('Local URL required');
    const headers = new Headers({
      origin,
      cookie: [...cookies.values()].join('; '),
    });
    if (request.actor) headers.set('X-Hastabazaar-Actor', request.actor);
    let body = data;
    if (
      data &&
      !(data instanceof FormData || data instanceof URLSearchParams)
    ) {
      headers.set('content-type', 'application/json');
      body = JSON.stringify(data);
    }
    for (;;) {
      const response = await send(url, {
        method,
        headers,
        body,
        redirect: 'manual',
        signal: AbortSignal.timeout(90000),
      });
      const target = response.headers.get('location');
      const redirect = target && new URL(target, origin);
      if (redirect && redirect.origin !== origin)
        throw new Error('Off-site redirect refused');
      if (
        response.status === 429 ||
        (response.status === 303 &&
          redirect?.searchParams.get('error') === 'rate')
      ) {
        await response.body?.cancel();
        const wait = retryDelay(response.headers.get('retry-after'));
        console.log(
          new Date().toISOString(),
          url.pathname,
          'rate limited. Waiting',
          wait,
          'ms.',
        );
        for (let left = wait; left > 0; left -= 86400000)
          await sleep(Math.min(left, 86400000));
        continue;
      }
      if (
        (!response.ok && response.status !== 303) ||
        redirect?.searchParams.has('error')
      ) {
        // Never echo content from identity or contact routes.
        let detail = '';
        if (!/^\/api\/(auth|account|seller-registrations)/.test(url.pathname)) {
          const parsed = await response.json().catch(() => null);
          if (
            typeof parsed?.error === 'string' &&
            /^[a-z ,.'-]{1,220}$/i.test(parsed.error)
          )
            detail = parsed.error;
        }
        throw new Error(
          method +
            ' ' +
            url.pathname +
            ' rejected (HTTP ' +
            response.status +
            '). ' +
            detail,
        );
      }
      for (const header of response.headers.getSetCookie()) {
        const pair = header.split(';')[0];
        cookies.set(pair.split('=')[0], pair);
      }
      if (response.status === 303) return redirect?.pathname;
      return response.headers.get('content-type')?.includes('application/json')
        ? response.json()
        : response.text();
    }
  };
}

async function checkStaff() {
  const staff = {};
  for (const role of ['admin', 'super_admin']) {
    const request = localClient();
    const dest = await request(
      '/api/local-testing/session',
      new URLSearchParams({ role }),
    );
    if (dest !== '/admin')
      throw new Error(role + ' could not start a local Operations session');
    request.actor = localTestIdentity(role).userId;
    const page = await request('/admin');
    if (
      !page.includes('Operations') ||
      (role === 'super_admin' &&
        !page.includes('Local only: 2-step check is off'))
    )
      throw new Error(
        role + ' did not pass the approved local staff access check',
      );
    const probe = await request(
      '/api/admin/category-contracts?categoryId=hastabazaar-category-others',
    );
    if (!probe || typeof probe !== 'object' || probe.error)
      throw new Error(role + ' could not inspect catalog requirements');
    staff[role] = request;
  }
  return staff;
}

async function main() {
  const env = seedEnvironment(process.env);
  await readAndVerifyStagingMarker(resolveDisposableStagingPaths(root, env));
  await readLocalCheckout(root, process.cwd());
  await verifyLocalEnvironmentFiles(root);
  const { databasePath } = await checkLocalData(root, env);
  const db = new DatabaseSync(databasePath, { readOnly: true });
  try {
    checkRoles(db);
    let baseline;
    try {
      if (process.argv.length > 2) {
        assert.ok(process.argv.length === 4 && process.argv[2] === '--baseline-copy', 'Expected --baseline-copy and the S0 SQLite copy.');
        const path = resolve(process.argv[3]);
        assert.ok(!path.startsWith(root + '/'), 'A separate S0 copy is required.');
        assert.equal(hash(readFileSync(path)), '91523e97b64591ce34d6870ade95b4e3bac7cf1e67e294ba01af7fdc252215c2');
        assert.equal(hash(readFileSync(path + '-wal')), '5ef8247f5c8c9425022448d58186dbb19b9678acfaece215475611bb7301203a');
        baseline = new DatabaseSync(path, { readOnly: true });
      }
      await seed(db, baseline);
    } finally {
      baseline?.close();
    }
  } finally {
    db.close();
  }
}

const reason =
  'Reviewed the fictional local test fixture and its placeholder evidence.';
const passwordFile = 'local-test-accounts.local.md';
const hash = (value) => createHash('sha256').update(value).digest('hex');
const slug = (name) =>
  'lt-' +
  name
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-');
function multipart(fields) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  return form;
}

// Only shared read models run here. All mutations go through the localhost client.
export function readModels(db) {
  const prepare = (sql, params = []) => {
    const statement = db.prepare(sql);
    return {
      bind: (...args) => prepare(sql, args),
      first: async () => statement.get(...params) ?? null,
      all: async () => ({ results: statement.all(...params) }),
    };
  };
  return { prepare };
}
function formFields(db, id) {
  const row = db
    .prepare(
      "SELECT MAX(version) AS version FROM form_config_versions WHERE form_id=? AND status='published'",
    )
    .get(id);
  assert.ok(row?.version, 'Missing published form ' + id);
  return { formVersion: row.version, customAnswers: [] };
}

function fixturePasswords() {
  execFileSync('git', ['check-ignore', '-q', '--', passwordFile], {
    cwd: root,
  });
  const path = resolve(root, passwordFile);
  if (existsSync(path)) {
    const stat = lstatSync(path);
    assert.ok(
      stat.isFile() && (stat.mode & 0o077) === 0,
      'Expected private credentials file',
    );
    const saved = new Map();
    for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
      const match =
        /^\| (lt-[a-z-]+@local\.hastabazaar\.test) \| ([^ |]+) \|$/.exec(line);
      if (match) saved.set(match[1], match[2]);
    }
    return accounts.map((a) => {
      const password = saved.get(a.email);
      assert.ok(password, 'Missing saved credentials for ' + a.key);
      return password;
    });
  }
  const passwords = accounts.map(
    () => randomBytes(30).toString('base64url') + '!7aB',
  );
  const lines = accounts.map(
    (a, i) => '| ' + a.email + ' | ' + passwords[i] + ' |',
  );
  writeFileSync(
    resolve(root, passwordFile),
    [
      '# Fictional localhost credentials',
      '',
      '| Account | Password |',
      '|---|---|',
      ...lines,
      '',
    ].join('\n'),
    { flag: 'wx', mode: 0o600 },
  );
  return passwords;
}

async function image(label, key) {
  const shade = ['#334661', '#873e4b', '#36675b', '#805127'][
    parseInt(hash(key)[0], 16) % 4
  ];
  const safe = label.replaceAll('&', '&amp;');
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1200">' +
    '<rect width="1200" height="1200" fill="' +
    shade +
    '"/>' +
    '<rect x="50" y="50" width="1100" height="1100" rx="32" stroke="#f3dfbf" stroke-width="5" fill="none"/>' +
    '<g fill="#fff8eb" text-anchor="middle" font-family="sans-serif">' +
    '<text x="600" y="490" font-size="38">LOCAL TEST · PLACEHOLDER</text>' +
    '<text x="600" y="615" font-size="55">' +
    safe +
    '</text>' +
    '<text x="600" y="725" font-size="28">' +
    key +
    '</text></g></svg>';
  return new File(
    [await sharp(Buffer.from(svg)).png().toBuffer()],
    key + '.png',
    { type: 'image/png' },
  );
}
const contract = {
  recommendedGroups: [],
  publicationRules: [],
  eligibilityRequirements: [],
  labels: {},
  orderingRules: [
    {
      field: 'preparationDays',
      reason: 'State the preparation time before accepting orders.',
    },
  ],
};
async function uploadTaxonomyImage(staff, kind, name) {
  const key = slug(name);
  const url = '/api/admin/catalog/' + kind + '-media';
  const { media } = await staff(
    url,
    multipart({ requestId: key + '-media', file: await image(name, key) }),
  );
  assert.ok(
    media.id &&
      media.width === 1200 &&
      media.height === 1200 &&
      media.sizeBytes > 0,
    'Missing normalized ' + kind + ' image',
  );
  return media;
}

async function taxonomy(db, staff, check) {
  const ids = {};
  const verified = new Map();
  for (const [kind, name] of [
    ['category', categories[0]],
    ['occasion', occasions[0]],
  ]) {
    const media = await uploadTaxonomyImage(staff, kind, name);
    const { mime_type, width, height } = db
      .prepare(
        'SELECT mime_type,width,height FROM ' + kind + '_media WHERE id=?',
      )
      .get(media.id);
    assert.equal(mime_type, 'image/webp');
    assert.equal(width, media.width);
    assert.equal(height, media.height);
    verified.set(name, media);
    check();
    console.log(
      'Verified live ' + kind + ' upload',
      slug(name),
      width + 'x' + height,
      mime_type,
    );
  }
  for (const [kind, entries] of [
    ['category', categories],
    ['occasion', occasions],
  ]) {
    for (const [sortOrder, nameEn] of entries.entries()) {
      const key = slug(nameEn);
      const media =
        verified.get(nameEn) ??
        (await uploadTaxonomyImage(staff, kind, nameEn));
      const { id } = await staff('/api/admin/catalog', {
        kind,
        nameEn,
        slug: key,
        isActive: true,
        sortOrder,
        idempotencyKey: key + '-create',
        imageId: media.id,
        expectedImageId: null,
        ...formFields(db, 'staff.catalog'),
      });
      assert.ok(id);
      ids[nameEn] = id;
      if (kind === 'category')
        await staff('/api/admin/category-contracts', {
          categoryId: id,
          contract,
          reason,
          requestId: key + '-requirements',
          expectedRevision: null,
        });
      console.log('Created', kind, key);
    }
  }
  return ids;
}

export async function authenticateApplicant(
  request,
  a,
  password,
  exists,
  formVersion,
) {
  const route = exists ? '/api/auth/login' : '/api/auth/register';
  const target = await request(
    route,
    new URLSearchParams({
      email: a.email,
      password,
      return_to: '/account',
      formVersion: String(formVersion),
      requestId: exists ? randomUUID() : 'LT-register-' + a.key,
      ...(exists ? {} : { display_name: a.name, confirm_password: password }),
    }),
  );
  assert.ok(
    target === '/auth/continue' || target === '/account',
    'Unexpected account sign-in destination',
  );
}

async function setVerifiedPassword(db, a, password) {
  const request = localClient(), requestId = randomUUID();
  const start = await request('/api/auth/password-reset/request', new URLSearchParams({
    email: a.email, return_to: '/account', requestId,
    formVersion: String(formFields(db, 'identity.password-reset-request').formVersion),
  }));
  assert.equal(start, '/forgot-password/reset', 'Local reset delivery is unavailable.');
  const state = resolveDisposableStagingPaths(root, seedEnvironment(process.env)).state;
  let code;
  try {
    code = execFileSync(process.execPath, [
      resolve(root, 'node_modules/wrangler/bin/wrangler.js'), 'kv', 'key', 'get', requestId,
      '--local', '--persist-to', state, '--namespace-id', localResetNamespace,
    ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 45000,
      env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } }).trim();
  } catch {
    throw new Error('Could not read the private local reset mailbox.');
  }
  assert.ok(/^\d{6}$/.test(code), 'Local reset message missing.');
  const done = await request('/api/auth/password-reset/complete', new URLSearchParams({
    code, password, confirm_password: password, requestId: randomUUID(), return_to: '/account',
    formVersion: String(formFields(db, 'identity.password-reset-complete').formVersion),
  }));
  assert.equal(done, '/login', 'Verified password setup did not complete.');
}

async function accountSession(db, a, password, exists) {
  const request = localClient();
  const needsReset = exists && db.prepare(`SELECT 1 FROM users u JOIN account_email_verifications v
    ON v.user_id=u.id AND v.email=lower(u.email) WHERE u.email=?
    AND NOT EXISTS (SELECT 1 FROM user_credentials c WHERE c.user_id=u.id)`).get(a.email);
  if (needsReset) await setVerifiedPassword(db, a, password);
  await authenticateApplicant(
    request,
    a,
    password,
    exists,
    formFields(db, exists ? 'identity.login-password' : 'identity.register')
      .formVersion,
  );
  const row = db.prepare('SELECT id FROM users WHERE email=?').get(a.email);
  assert.ok(row, 'Local registration was not recorded.');
  const route = '/api/account/contact-verification';
  request.actor = row.id;
  const current = await request(route);
  assert.ok(
    current.captureAvailable && current.email === a.email,
    'Expected fictional local capture account.',
  );
  if (!current.phone) await request(route, { phone: a.phone }, 'PATCH');
  else assert.equal(current.phone.replace(/^\+?977/, ''), a.phone);
  if (current.emailVerified) return { request, id: row.id, ...a };
  const { token } = await request(route, {
    action: 'request',
    channel: 'email',
  });
  const { captures } = await request(route + '/capture');
  const capture = captures.find(
    (c) => c.channel === 'email' && c.contact === a.email,
  );
  assert.ok(capture && token, 'Local email capture failed.');
  await request(route, {
    action: 'verify',
    channel: 'email',
    token,
    code: capture.code,
  });
  // Mailbox proof retires the unverified registration credential and rotates sessions.
  await setVerifiedPassword(db, a, password);
  await authenticateApplicant(request, a, password, true, formFields(db, 'identity.login-password').formVersion);
  return { request, id: row.id, ...a };
}

export function registration(a, terms, formVersion) {
  const {
    province,
    district,
    municipality,
    pickupAddress,
    returnAddress,
    phone,
    email,
  } = a;
  const pan = '90000' + phone.slice(-4);
  const route = a.managed
    ? {
        managedAgreementAccepted: 'yes',
        managedAgreementContext: terms.managed.context,
        managedAgreementVersion: terms.managed.version,
        personalPan: pan,
        governmentIdType: 'citizenship',
      }
    : {
        acceptedTerms: 'yes',
        sellerAgreementContext: terms.registered.context,
        registrationAuthority: 'Sample Local Office',
        registrationNumber: 'LT-' + a.key,
        taxStatus: 'business_pan_only',
        taxRegistrationNumber: pan,
      };
  const form = multipart({
    requestId: 'LT-seller-' + a.key,
    formVersion,
    province,
    district,
    municipality,
    pickupAddress,
    returnAddress,
    ward: '2',
    locality: 'Sample Lane',
    publicCity: municipality,
    phone,
    phoneCountry: 'NP',
    email,
    hasBusinessTaxRegistration: a.managed ? 'no' : 'yes',
    applicantType: a.managed ? 'individual' : 'company',
    tradingName: a.shop,
    legalName: a.managed ? a.name : a.shop,
    representativeName: a.name,
    applicationAcknowledgement: 'yes',
    ...route,
  });
  const answers = readOptionalRegistration(form);
  assert.ok(
    !registrationAddressIssue((k) => answers[k]?.[0] ?? ''),
    'Incomplete ' + a.key + ' address',
  );
  return form;
}

async function seller(db, staff, a, terms, approve) {
  const key = 'LT-' + a.key,
    owner = a.request;
  await owner('/api/seller-applications/start', {});
  const email = await owner('/api/seller-registrations/email', {
    action: 'request',
    email: a.email,
  });
  assert.ok(email.verified);
  const form = registration(
    a,
    terms,
    formFields(db, 'seller.application').formVersion,
  );
  const files = a.managed
    ? ['representativeIdentity', 'personalPanCertificate']
    : ['representativeIdentity', 'businessRegistration', 'panCertificate'];
  for (const field of files)
    form.set(field, await image(a.shop, key + '-' + field));
  await owner('/api/seller-registrations', form);
  const sellerId = db
    .prepare('SELECT id FROM seller_profiles WHERE user_id=?')
    .get(a.id)?.id;
  assert.ok(sellerId);
  a.sellerId = sellerId;
  assert.equal(
    db
      .prepare(
        'SELECT count(*) AS n FROM seller_operational_addresses WHERE seller_id=?',
      )
      .get(sellerId).n,
    3,
  );
  if (!approve) return;
  const review = (action) =>
    staff('/api/admin/seller-applications/' + sellerId + '/review', {
      action,
      reason,
      requestId: key + '-' + action,
      ...formFields(db, 'staff.seller-review-action'),
    });
  await review('start_review');
  const docs = db
    .prepare('SELECT id,kind FROM seller_documents WHERE seller_id=?')
    .all(sellerId);
  assert.equal(docs.length, files.length);
  for (const doc of docs)
    await staff('/api/admin/seller-documents/' + doc.id + '/verify', {
      sellerId,
      decision: 'verify',
      reason,
      expectedReviewId: null,
      commandId: key + '-' + doc.kind,
    });
  await review('approve');
  await owner('/api/seller/agreements', {
    accepted: true,
    language: 'en',
    termsContext: terms.registered.context,
  });
  const url = '/api/seller/public-profile';
  const before = await owner(url);
  const base = { sellerId, ownerId: a.id, baseVersion: before.state.version };
  await owner(url, {
    ...base,
    action: 'save_draft',
    requestId: key + '-profile',
    expectedDraftRevision: before.draft?.revision ?? null,
    values: {
      publicName: a.shop,
      publicCity: a.municipality,
      about:
        'Small batches of handmade gifts and homewares from ' +
        a.municipality +
        '. Local test shop.',
      specialties: 'Handmade gifts',
      craftExperience: [],
      socialLinks: {},
      media: [],
    },
  });
  const saved = await owner(url);
  await owner(url, {
    ...base,
    action: 'submit',
    requestId: key + '-submit',
    draftRevision: saved.draft.revision,
    ...formFields(db, 'seller.maker-profile'),
  });
  const { candidate } = await owner(url);
  await staff('/api/admin/sellers/' + sellerId + '/public-profile', {
    action: 'approve_publish',
    candidateId: candidate.id,
    expectedVersion: candidate.version,
    requestId: key + '-publish',
    reason,
  });
}

export function snapshot(p, categoryId, occasionId, mediaIds = []) {
  const options = p.skus.length === 2;
  const size = p.n === 28;
  const values = (size ? ['Small', 'Large'] : ['Indigo', 'Terracotta']).map(
    (label) => ({ id: label.toLowerCase(), label }),
  );
  const axis = size ? 'size' : 'colour';
  const quantity = p.state === 'sold-out' ? 0 : 30;
  return {
    categoryId,
    mediaIds,
    packedWeightGrams: 500,
    formContext: null,
    answers: {
      nameEn: p.name,
      descriptionEn: p.description,
      condition: 'new',
      unitContents: p.name,
      price: String(p.price),
      packQuantity: p.n === 25 ? '2' : '1',
      occasionIds: [occasionId],
      materials: p.material,
      careInstructions: p.care,
      countryOfOrigin: 'Nepal',
      warrantyOffered: 'no',
      madeToOrder: p.madeToOrder ? 'yes' : 'no',
      preparationDays: p.madeToOrder ? '7' : '2',
      returnEligible: p.returnable ? 'yes' : 'no',
      inventoryQuantity: String(quantity),
    },
    offers: {
      axes: options
        ? [{ id: axis, label: size ? 'Size' : 'Colour', values }]
        : [],
      offers: p.skus.map((sku, i) => ({
        id: sku,
        sku,
        price: String(p.price),
        compareAt: '',
        mediaId: mediaIds[i] ?? null,
        stockFamilyKey: sku,
        baseUnit: 'piece',
        unitsPerOffer: '1',
        selection: options ? { [axis]: values[i].id } : {},
        included: true,
        browseOnly: false,
        stockIntent: String(quantity),
      })),
    },
    privateReview: {
      note: 'Fictional local test catalog.',
      licenceReference: '',
    },
  };
}

export async function validatePlan(db) {
  const read = readModels(db);
  const terms = {
    registered: await getRegisteredSellerTerms(read),
    managed: await getManagedMakerApplicationTerms(
      read,
      Date.now(),
      MANAGED_SUPPLIER_AGREEMENT_VERSION,
    ),
  };
  for (const a of accounts.filter((a) => a.shop))
    registration(a, terms, formFields(db, 'seller.application').formVersion);
  for (const p of products) {
    const categoryId = slug(p.category),
      mediaIds = ['front', 'side', 'detail', 'back'];
    compileProductPublication({
      category: {
        categoryId,
        versionId: 'preflight',
        status: 'available',
        contract: parseCategoryContract(contract),
      },
      snapshot: snapshot(p, categoryId, slug(p.occasion), mediaIds),
      media: mediaIds.map((id) => ({
        id,
        state: 'ready',
        mimeType: 'image/png',
      })),
      confirmedEligibility: [],
    });
  }
  return terms;
}

async function product(staff, owner, p, ids) {
  const url = '/api/seller/product-intakes/workspace';
  const draft = (mediaIds = []) =>
    snapshot(p, ids[p.category], ids[p.occasion], mediaIds);
  const saved = await owner(url, {
    ...draft(),
    action: 'save',
    draftId: null,
    requestId: p.key + '-draft',
    expectedRevision: null,
  });
  const draftId = saved.id,
    media = [];
  for (const view of ['front', 'side', 'detail', 'back']) {
    const requestId = p.key + '-' + view;
    const upload = await owner(
      '/api/seller/product-intakes/media',
      multipart({ draftId, requestId, file: await image(p.name, requestId) }),
    );
    assert.ok(upload.id);
    media.push(upload.id);
  }
  const complete = await owner(url, {
    ...draft(media),
    action: 'save',
    draftId,
    requestId: p.key + '-attach',
    expectedRevision: String(saved.revision),
  });
  const work = await owner(url + '?draftId=' + draftId);
  assert.ok(work.guidance.orderingFactsReady, 'Incomplete product ' + p.key);
  const { caseId } = await owner(url, {
    action: 'send',
    draftId,
    requestId: p.key + '-send',
    expectedRevision: String(complete.revision),
    versionId: complete.versionId,
    intent: 'review',
    note: '',
  });
  const review = '/api/admin/product-publications';
  const current = await staff(review + '?caseId=' + caseId);
  const productId = current.productId;
  if (p.state === 'review') return { productId };
  const reject = p.state === 'rejected';
  await staff(review, {
    action: reject ? 'reject' : 'approve_and_publish',
    caseId,
    requestId: p.key + '-decision',
    expectedRevision: String(current.revision),
    expectedCaseRevision: String(current.caseRevision),
    versionId: current.candidate.versionId,
    reason: reject
      ? 'Clarify the brooch backing material before listing.'
      : reason,
    checks: reject
      ? null
      : { sameItem: true, accurateCover: true, eligibilityEvidence: [] },
  });
  if (reject) return { productId };
  const availability = '/api/seller/product-availability',
    get = () => owner(availability + '?productId=' + productId);
  const state = await get();
  assert.equal(state.offers.length, p.skus.length);
  for (const offer of state.offers) {
    assert.ok(p.skus.includes(offer.offer.sku));
    const base = { productId, offerId: offer.offerId, reason };
    const stock = await owner(availability, {
      ...base,
      action: 'confirm_stock',
      requestId: offer.offer.sku + '-stock',
      expectedRevision: offer.revision === null ? null : String(offer.revision),
      available: p.state === 'sold-out' ? 0 : 30,
      independentStockConfirmed: true,
    });
    if (p.state === 'paused')
      await owner(availability, {
        ...base,
        action: 'pause_offer',
        requestId: p.key + '-pause',
        expectedRevision: String(stock.revision),
        paused: true,
        publicVersionId: state.publicVersionId,
      });
  }
  const updated = await get();
  assert.equal(
    updated.canOrder,
    p.state === 'available',
    p.key + ' orderability mismatch',
  );
  return {
    productId,
    publicVersionId: updated.publicVersionId,
    pricePaisa: p.price * 100,
    offerId: updated.offers[0].offerId,
    versionId: updated.offers[0].versionId,
  };
}

async function retainedProduct(db, owner, p) {
  const rows = db.prepare(`SELECT v.product_id AS id, v.matrix_json AS matrix, d.action
    FROM product_offer_versions v JOIN product_publication_candidates c ON c.offer_version_id=v.id
    JOIN products item ON item.id=v.product_id LEFT JOIN product_publication_decisions d ON d.version_id=c.id
    WHERE item.seller_id=? AND EXISTS (SELECT 1 FROM json_each(v.matrix_json,'$.offers') opt
    WHERE json_extract(opt.value,'$.sku')=?)`).all(owner.sellerId, p.skus[0]);
  assert.equal(rows.length, 1, 'Cannot verify saved ' + p.key);
  const stored = rows[0];
  const bySku = (left, right) => left.localeCompare(right);
  assert.deepEqual(JSON.parse(stored.matrix).offers.map((offer) => offer.sku).sort(bySku), [...p.skus].sort(bySku));
  assert.equal(stored.action, p.state === 'review' ? null : p.state === 'rejected' ? 'reject' : 'approve_and_publish');
  if (!stored.action || stored.action === 'reject') return { productId: stored.id };
  const state = await owner.request('/api/seller/product-availability?productId=' + stored.id);
  assert.equal(state.canOrder, p.state === 'available', 'Saved orderability differs for ' + p.key);
  const offer = state.offers.find((o) => o.offer.sku === p.skus[0]);
  assert.ok(offer?.confirmedAt && state.publicVersionId);
  return { productId: stored.id, publicVersionId: state.publicVersionId, pricePaisa: p.price * 100,
    offerId: offer.offerId, versionId: offer.versionId };
}

// Stable UUIDs satisfy the checkout form and survive a full replay.
export function requestKey(label) {
  const hex = hash('LT-local-catalog-v1/' + label);
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    '4' + hex.slice(13, 16),
    'a' + hex.slice(17, 20),
    hex.slice(20, 32),
  ].join('-');
}
const courierName = 'LT Sample Courier';
export const orders = [
  [1, [3]],
  [2, [16]],
  [5, [7]],
  [6, [8]],
  [7, [1]],
  [8, [12]],
  [9, [2]],
  [10, [1, 2]],
  [11, [4]],
].map(([n, items]) => ({ n, items, key: 'LT-O' + String(n).padStart(2, '0') }));
function address(a, area = a) {
  const { municipality, district, province } = area;
  return {
    recipientName: a.name,
    phone: a.phone,
    province,
    district,
    municipality,
    ward: '2',
    locality: 'Sample Lane',
    landmark: 'Example Court',
  };
}
export async function checkoutInput(db, buyer, key, items) {
  const read = readModels(db);
  const rates = await getDeliveryRates(read);
  const { snapshot: serviceFee } = await quoteCustomerServiceFee(
    read,
    Date.now(),
  );
  const lines = items.map(
    ({
      id,
      sellerId,
      pricePaisa,
      quantity,
      offerId,
      offerVersionId,
      publicVersionId,
      revision,
    }) => ({
      id,
      sellerId,
      pricePaisa,
      quantity,
      offerId,
      offerVersionId,
      publicVersionId,
      revision,
    }),
  );
  const deliveryPaisa = getDeliveryEstimate(
    buyer.district,
    items.map((t) => t.preparationDays ?? 2),
    rates,
    new Set(lines.map((t) => t.sellerId)).size,
  ).chargePaisa;
  const payablePaisa = lines.reduce(
    (total, line) => total + line.pricePaisa * line.quantity,
    deliveryPaisa + serviceFee.chargedPaisa,
  );
  const input = {
    paymentMethod: 'cod',
    deliveryFor: 'self',
    customerEmail: buyer.email,
    customerPhone: buyer.phone,
    locale: 'en-NP',
    address: address(buyer),
    termsAccepted: true,
    idempotencyKey: requestKey(key),
    useWallet: false,
    deliveryRateVersion: rates.version,
    ...formFields(db, 'commerce.checkout'),
    reviewedQuote: {
      lines,
      deliveryPaisa,
      payablePaisa,
      serviceFee,
      policyContext: await getCheckoutPolicyContext(),
      walletPaisa: 0,
      referralPaisa: 0,
      promoPaisa: 0,
      referralCampaign: null,
    },
  };
  const checked = parseCheckoutInput(input);
  assert.ok(checked.value, checked.errors.join(' '));
  return input;
}

async function prepareBuyer(db, staff, people, listings) {
  const buyer = people[6];
  for (const area of [buyer, people[7]])
    await buyer.request('/api/account/addresses', {
      address: {
        label: 'Sample ' + area.municipality,
        isDefault: area === buyer,
        ...address(buyer, area),
      },
      idempotencyKey: requestKey(area.key + '-address'),
      ...formFields(db, 'account.address'),
    });
  for (const n of [1, 2, 6, 28])
    await buyer.request(
      '/api/account/wishlist',
      { productId: listings[n].productId, saved: true },
      'PUT',
    );
  await staff('/api/admin/delivery-partners', {
    id: 'LT-sample-courier',
    name: courierName,
    status: 'in_use',
    bookingMode: 'manual',
    collectsCod: true,
    trackingPattern: '',
    makeDefault: false,
    expectedRevision: null,
    requestId: 'LT-create-courier',
  });
}

async function parcels(db, staff, people, id, items, { key, n }) {
  const url = '/api/admin/orders/' + id + '/parcels';
  await staff(url, { action: 'setup', requestId: key + '-setup' });
  const jobs = db
    .prepare('SELECT id,seller_id FROM shipping_jobs WHERE order_id=?')
    .all(id);
  assert.equal(jobs.length, n === 10 ? 2 : 1);
  if (n === 10) return;
  const [job] = jobs,
    owner = people.find((p) => p.sellerId === job.seller_id);
  for (const action of ['start_packing', 'ready_for_pickup'])
    await owner.request('/api/seller/orders/' + id + '/fulfillment', {
      action,
      itemIds: items.map((t) => t.id),
      requestId: key + '-' + action,
      note: 'Local test parcel.',
      ...(action === 'ready_for_pickup'
        ? { packedParcelWeightGrams: 550 }
        : {}),
    });
  if (n === 5) return;
  const current = () =>
    db
      .prepare(
        'SELECT version,cod_due_paisa FROM shipping_parcels WHERE shipping_job_id=?',
      )
      .get(job.id);
  const operate = (action, details = {}) =>
    staff(url, {
      action,
      note: reason,
      jobId: job.id,
      requestId: key + '-' + action,
      version: current().version,
      ...formFields(db, 'staff.parcel-control'),
      ...details,
    });
  await operate('assign', {
    method: 'courier',
    courierName,
    trackingCode: key + '-parcel',
  });
  await operate('dispatch');
  if (n === 6) return;
  await operate('collect', {
    reference: key + '-receipt',
    amountPaisa: current().cod_due_paisa,
  });
  await operate('deliver');
}

async function order(db, staff, people, listings, plan) {
  const { key, n } = plan,
    buyer = people[n === 11 ? 7 : 6],
    request = buyer.request;
  const retained = db.prepare(`SELECT o.order_number AS orderNumber,o.status,o.customer_id AS buyerId
    FROM payments p JOIN orders o ON o.id=p.order_id WHERE p.idempotency_key=?`).get(requestKey(key));
  let orderNumber = retained?.orderNumber;
  if (retained) {
    assert.equal(retained.buyerId, buyer.id);
    const expectedStatus = { 1:'confirmed', 2:'confirmed', 5:'ready_for_pickup', 6:'dispatched',
      7:'delivered', 8:'cancelled', 9:'delivered', 10:'confirmed', 11:'delivered' };
    assert.equal(retained.status, expectedStatus[n], 'Check saved order phase for ' + key);
  } else {
    let cart;
    for (const index of plan.items)
      cart = await request('/api/cart', {
        ...listings[index], quantity: 1, requestId: requestKey(key + '-cart-' + index),
      });
    assert.equal(cart.items.length, plan.items.length);
    const input = await checkoutInput(db, buyer, key, cart.items);
    ({ orderNumber } = await request('/api/checkout', input));
  }
  const { id } = db
    .prepare('SELECT id FROM orders WHERE order_number=? AND customer_id=?')
    .get(orderNumber, buyer.id);
  const items = db
    .prepare('SELECT id,seller_id,product_id FROM order_items WHERE order_id=?')
    .all(id);
  const [item] = items;
  assert.equal(items.length, plan.items.length);
  assert.deepEqual(items.map((i) => i.product_id).sort(), plan.items.map((i) => listings[i].productId).sort());
  const held = db
    .prepare('SELECT 1 FROM first_cod_reviews WHERE order_id=?')
    .get(id);
  assert.equal(Boolean(held), n === 2, 'Unexpected COD hold for ' + key);
  if (n === 8 && !retained) {
    const url = '/orders/' + orderNumber + '/cancel';
    const details = {
      sellerIds: [item.seller_id],
      reason: 'I ordered the wrong journal. Local test cancellation.',
      ...formFields(db, 'commerce.order-cancellation'),
    };
    const { fingerprint } = await request(url, {
      ...details,
      action: 'preview',
    });
    const result = await request(url, {
      ...details,
      action: 'confirm',
      fingerprint,
      requestId: requestKey(key + '-cancel'),
    });
    assert.equal(result.status, 'cancelled');
  }
  if (!retained && [5, 6, 7, 9, 10, 11].includes(n))
    await parcels(db, staff, people, id, items, plan);
  if (n === 7 && !db.prepare('SELECT 1 FROM product_reviews WHERE order_item_id=? AND customer_id=?').get(item.id,buyer.id))
    await request('/api/products/' + item.product_id + '/reviews', {
      orderItemId: item.id,
      rating: 5,
      title: 'A lovely tea bowl',
      body: 'The glaze is smooth and the bowl arrived carefully wrapped. Local test review.',
      idempotencyKey: requestKey(key + '-review'),
      ...formFields(db, 'account.review'),
    });
  if (n === 9 && !db.prepare('SELECT 1 FROM return_requests WHERE order_item_id=?').get(item.id))
    await request(
      '/orders/' + orderNumber + '/returns',
      multipart({
        orderItemId: item.id,
        quantity: 1,
        reason: 'change_of_mind',
        requestedResolution: 'refund',
        locale: 'en-NP',
        detail:
          'I no longer need this unopened gift. Local test return request.',
        originalSealIntact: 'yes',
        idempotencyKey: requestKey(key + '-return'),
        formVersion: formFields(db, 'commerce.return-request').formVersion,
        customAnswers: '[]',
        evidence: await image('Return evidence', key),
      }),
    );
  return !retained;
}

export const expected = {
  users: 8,
  seller_profiles: 6,
  seller_participation_profiles: 6,
  seller_operational_addresses: 18,
  seller_public_profile_revisions: 3,
  categories: 8,
  category_media: 8,
  category_image_assignments: 8,
  category_template_versions: 8,
  occasions: 5,
  occasion_media: 5,
  occasion_image_assignments: 5,
  occasion_discovery: 0,
  products: 36,
  product_intake_cases: 36,
  product_publication_candidates: 36,
  product_offer_versions: 36,
  product_intake_media: 144,
  product_publication_decisions: 34,
  product_occasions: 33,
  product_offer_identities: 39,
  product_offer_current: 36,
  offer_stock: 36,
  // Two explicit primary-buyer addresses and the second buyer's checkout address.
  addresses: 3,
  wishlist_items: 4,
  orders: 9,
  order_items: 10,
  first_cod_reviews: 1,
  product_reviews: 1,
  return_requests: 1,
  delivery_partners: 1,
  shipping_jobs: 7,
  shipping_parcels: 7,
  parcel_cash_records: 3,
  delivery_assignments: 0,
  ncm_bookings: 0,
  manual_payment_windows: 0,
  fonepay_checkout_intents: 0,
};
const operational = new Set([
  'user_sessions',
  'file_health_observations',
  'form_health_observations',
]);
const quoted = (k) => '"' + k.replaceAll('"', '""') + '"';

// Retain rowid and typed column values, including blobs and exact SQLite integers.
// A multiset also handles WITHOUT ROWID tables, whose columns include the key.
export function protectRows(db, resume, baseline) {
  const counts = { ...expected };
  if (baseline) {
    // The separately approved rider was created between S0 and the catalog seed.
    counts.users++;
    resume = undefined;
  }
  if (resume) {
    counts.users -= resume.people.size;
    for (const k of ['seller_profiles', 'seller_participation_profiles'])
      counts[k] -= resume.shops.size;
    counts.seller_public_profile_revisions -= resume.publishedShops;
    counts.seller_operational_addresses -= 3 * resume.shops.size;
    for (const k of [
      'categories',
      'category_media',
      'category_image_assignments',
      'category_template_versions',
    ])
      counts[k] -= categories.length;
    for (const k of [
      'occasions',
      'occasion_media',
      'occasion_image_assignments',
    ])
      counts[k] -= occasions.length;
  }
  const tables = db
    .prepare('PRAGMA main.table_list')
    .all()
    .filter((t) => t.type === 'table' && t.name !== 'sqlite_schema');
  const checks = tables
    .filter((t) => !operational.has(t.name))
    .map(({ name, wr }) => {
      let cols = name === 'request_rate_limits' ? 'key' : '*';
      // Only the resumed applicant can acquire a phone during this run.
      if (name === 'users' && resume?.people.size) {
        const columns = db
          .prepare('PRAGMA table_info(users)')
          .all()
          .map((c) => c.name);
        cols = columns
          .map((c) =>
            ['phone', 'updated_at'].includes(c)
              ? 'CASE WHEN id IN (' +
                [...resume.people].map(() => '?').join(',') +
                ') THEN NULL ELSE ' +
                quoted(c) +
                ' END'
              : quoted(c),
          )
          .join(',');
      }
      const params = name === 'users' && resume ? [...resume.people, ...resume.people] : [];
      let filter = name === '_cf_METADATA' ? ' WHERE key<>2' : '';
      if (resume?.reset.size) {
        const owners = [...resume.reset], marks = owners.map(() => '?').join(',');
        if (name === 'account_contact_challenges' || name === 'user_credentials') {
          // The real password-reset and first-mailbox flows retire these fixture rows.
          filter = ' WHERE user_id NOT IN (' + marks + ')';
          params.push(...owners);
        } else if (name === 'account_email_verifications') {
          cols = 'user_id,email,CASE WHEN user_id IN (' + marks + ') THEN NULL ELSE verified_at END';
          params.push(...owners);
        }
      }
      const sql = 'SELECT ' +
          (wr ? '' : 'rowid,') +
          cols +
          ' FROM ' +
          quoted(name) +
          filter;
      const queryFor = (database) => {
        const query = database.prepare(sql);
        query.setReadBigInts(true);
        query.setReturnArrays(true);
        return query;
      };
      const query = queryFor(db);
      const scan = (statement) => new Set(statement.all(...params).map((row) => hash(serialize(row))));
      const before = scan(baseline ? queryFor(baseline) : query);
      return (final) => {
        if (!before.size && !final && expected[name] !== 0) return;
        const now = scan(query);
        for (const row of before)
          assert.ok(now.has(row), 'Original row changed or missing in ' + name);
        if (name in expected && (final || expected[name] === 0))
          assert.equal(
            now.size - before.size,
            counts[name],
            'Unexpected additions in ' + name,
          );
      };
    });
  for (const k of Object.keys(expected))
    assert.ok(
      tables.some((t) => t.name === k),
      'Missing table ' + k,
    );
  return (final = false) => checks.forEach((check) => check(final));
}

// Verify the retained image assignments, policy and creation receipts before resuming.
export function savedStart(db) {
  const ids = {};
  assert.ok(
    existsSync(resolve(root, passwordFile)),
    'Expected existing fixture credentials',
  );
  for (const { kind, names, table } of [
    { kind: 'category', names: categories, table: 'categories' },
    { kind: 'occasion', names: occasions, table: 'occasions' },
  ]) {
    for (const [sortOrder, name] of names.entries()) {
      const key = slug(name);
      const entry = db
        .prepare(`SELECT t.id FROM ${table} t
        JOIN ${kind}_image_assignments a ON a.${kind}_id=t.id
        JOIN ${kind}_media m ON m.id=a.media_id AND m.${kind}_id=t.id
        JOIN audit_logs l ON l.subject_id=t.id AND l.request_id=? AND l.actor_id=m.created_by
        WHERE t.slug=? AND t.name_en=? AND t.is_active=1 AND t.sort_order=?
          AND m.created_by='local-test-super-admin' AND m.request_id=?
          AND m.mime_type='image/webp' AND m.width=1200 AND m.height=1200`)
        .get(key + '-create', key, name, sortOrder, key + '-media');
      assert.ok(entry, 'Could not verify saved ' + key);
      if (kind === 'category') {
        const version = db
          .prepare(
            'SELECT v.contract_json FROM category_template_states s JOIN category_template_versions v ON v.id=s.version_id AND v.category_id=s.category_id WHERE s.category_id=?',
          )
          .get(entry.id);
        assert.deepEqual(JSON.parse(version.contract_json), contract);
      }
      ids[name] = entry.id;
    }
  }
  const people = new Set(), reset = new Set(), shops = new Map();
  let publishedShops = 0;
  for (const a of accounts) {
    const u = db
      .prepare('SELECT id FROM users WHERE lower(email)=?')
      .get(a.email);
    if (!u) continue;
    assert.ok(
      db
        .prepare(
          "SELECT 1 FROM form_answer_sets WHERE form_id='identity.register' AND request_id=? AND subject_id=? AND actor_id=?",
        )
        .get('LT-register-' + a.key, u.id, u.id),
      'Registration receipt missing',
    );
    if (!db.prepare('SELECT 1 FROM user_credentials WHERE user_id=?').get(u.id) ||
      !db.prepare('SELECT 1 FROM account_email_verifications WHERE user_id=? AND email=?').get(u.id, a.email))
      reset.add(u.id);
    const shop = db.prepare('SELECT id FROM seller_profiles WHERE user_id=?').get(u.id);
    if (shop) {
      const published = accounts.indexOf(a) < 3;
      if (published) publishedShops++;
      const retained = db.prepare(`SELECT 1 FROM seller_profiles s JOIN form_answer_sets f ON f.subject_id=s.id
        WHERE s.id=? AND s.user_id=? AND s.trading_name=? AND s.status=?
        AND f.actor_id=s.user_id AND f.form_id='seller.application' AND f.request_id=?
        AND (?=0 OR EXISTS (SELECT 1 FROM seller_public_profile_states st JOIN seller_public_profile_revisions v
          ON v.id=st.current_revision_id AND v.seller_id=st.seller_id WHERE st.seller_id=s.id
          AND v.status='published' AND v.reviewed_by='local-test-super-admin' AND v.operation_request_id=?))`)
        .get(shop.id, u.id, a.shop, published ? 'approved' : 'submitted', 'LT-seller-' + a.key, Number(published), 'LT-' + a.key + '-publish');
      assert.ok(retained, 'Cannot verify the saved seller application and published profile.');
      shops.set(u.id, shop.id);
    }
    people.add(u.id);
  }
  const orderStage = !!db.prepare('SELECT 1 FROM delivery_partners WHERE id=?').get('LT-sample-courier');
  if (orderStage) assert.ok(shops.size === 6 && people.size === 8 && !reset.size, 'Expected the complete saved set of fixture accounts.');
  if (!orderStage) assert.ok(!db.prepare("SELECT 1 FROM product_offer_versions v,json_each(v.matrix_json,'$.offers') o WHERE json_extract(o.value,'$.sku') LIKE 'LT-%'").get(), 'Review partial catalog before resuming.');
  return { complete: false, resume: { ids, people, reset, shops, publishedShops, orderStage } };
}

function replay(db) {
  const one = (sql, ...args) => db.prepare(sql).get(...args);
  const checks = [];
  for (const a of accounts) {
    const u = one('SELECT id FROM users WHERE lower(email)=?', a.email);
    if (!u)
      assert.ok(
        !one('SELECT 1 FROM users WHERE phone LIKE ?', '%' + a.phone),
        'Phone collision',
      );
    checks.push(!!u);
    if (a.shop)
      checks.push(
        !!one(
          'SELECT 1 FROM seller_profiles WHERE user_id=? AND trading_name=?',
          u?.id ?? '',
          a.shop,
        ),
      );
  }
  for (const [table, entries] of [
    ['categories', categories],
    ['occasions', occasions],
  ]) {
    for (const name of entries)
      checks.push(
        !!one('SELECT 1 FROM ' + table + ' WHERE slug=?', slug(name)),
      );
  }
  for (const p of products)
    for (const sku of p.skus) {
      checks.push(
        !!one(
          "SELECT 1 FROM product_offer_versions v,json_each(v.matrix_json,'$.offers') o WHERE json_extract(o.value,'$.sku')=?",
          sku,
        ),
      );
    }
  for (const o of orders)
    checks.push(
      !!one(
        'SELECT 1 FROM payments WHERE idempotency_key=?',
        requestKey(o.key),
      ),
    );
  for (const [n, table] of [
    [7, 'product_reviews'],
    [9, 'return_requests'],
  ]) {
    checks.push(
      !!one(
        'SELECT 1 FROM ' +
          table +
          ' t JOIN order_items i ON i.id=t.order_item_id JOIN payments p ON p.order_id=i.order_id WHERE p.idempotency_key=?',
        requestKey(orders.find((o) => o.n === n).key),
      ),
    );
  }
  checks.push(
    !!one('SELECT 1 FROM delivery_partners WHERE id=?', 'LT-sample-courier'),
  );
  if (checks.every(Boolean)) return { complete: true };
  if (checks.some(Boolean)) return savedStart(db);

  assert.ok(
    !checks.some(Boolean),
    'Incomplete or conflicting LT fixtures. Review before retrying.',
  );
  assert.ok(
    !existsSync(resolve(root, passwordFile)),
    'Existing password file must be preserved.',
  );
  return { complete: false };
}

export async function preflight(db) {
  const terms = await validatePlan(db);
  const file = await image('Test image', 'LT-sample');
  await prepareCategoryImage(file);
  assert.ok(
    !validateSellerDocument(file) &&
      !(await validateSellerDocumentContent(file)),
  );
  for (const p of products)
    retainProductDetailAnswers(
      snapshot(p, slug(p.category), slug(p.occasion)).answers,
    );
  for (const a of accounts.filter((a) => a.shop)) {
    const input = optionalRegistrationInput(
      readOptionalRegistration(
        registration(
          a,
          terms,
          formFields(db, 'seller.application').formVersion,
        ),
      ),
      a.email,
    );
    const names = sellerDocumentsForApplication(input).map((d) => d.field);
    for (const key of a.managed
      ? ['representativeIdentity', 'personalPanCertificate']
      : ['representativeIdentity', 'businessRegistration', 'panCertificate'])
      assert.ok(names.includes(key), 'Unsupported seller evidence ' + key);
  }
  for (const o of orders)
    await checkoutInput(
      db,
      accounts[o.n === 11 ? 7 : 6],
      o.key,
      o.items.map((n) => ({
        id: 'line' + n,
        sellerId: 'shop' + products[n - 1].shop,
        pricePaisa: products[n - 1].price * 100,
        quantity: 1,
        offerId: products[n - 1].skus[0],
        offerVersionId: 'offer-version',
        publicVersionId: 'public-version',
        revision: 1,
      })),
    );
  return terms;
}

async function seed(db, baseline) {
  const { complete, resume } = replay(db);
  if (complete) {
    const count = db.prepare('SELECT COUNT(*) AS n FROM addresses a JOIN users u ON u.id=a.user_id WHERE u.email=?');
    assert.equal(count.get(accounts[6].email).n, 2);
    assert.equal(count.get(accounts[7].email).n, 1);
    if (baseline) protectRows(db, undefined, baseline)(true);
    console.log(
      'Created 0. Skipped 8 accounts, 13 categories and occasions, 36 products and 9 orders.',
    );
    return;
  }
  if (resume?.orderStage) assert.ok(baseline, 'Order-stage recovery requires the verified S0 baseline copy.');
  const check = protectRows(db, resume, baseline),
    terms = await preflight(db);
  const { super_admin: staff } = await checkStaff();
  check();
  const ids = resume?.ids ?? (await taxonomy(db, staff, check));
  check();
  const passwords = fixturePasswords(),
    people = [],
    listings = {};
  for (const [i, a] of accounts.entries()) {
    const exists = Boolean(
      db.prepare('SELECT 1 FROM users WHERE email=?').get(a.email),
    );
    const person = await accountSession(db, a, passwords[i], exists);
    people.push(person);
    if (resume?.shops.has(person.id)) person.sellerId = resume.shops.get(person.id);
    else if (a.shop) await seller(db, staff, person, terms, i < 3);
    check();
    console.log(exists ? 'Reused' : 'Created', a.key);
  }
  for (const p of products) {
    listings[p.n] = resume?.orderStage ? await retainedProduct(db, people[p.shop], p) : await product(staff, people[p.shop].request, p, ids);
    check();
    console.log(resume?.orderStage ? 'Reused' : 'Created', p.key, p.state);
  }
  if (resume?.orderStage) {
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM addresses WHERE user_id=?').get(people[6].id).n, 2);
    const byProductId = (left, right) => left.localeCompare(right);
    const saved = db.prepare('SELECT product_id FROM wishlist_items WHERE user_id=?').all(people[6].id);
    assert.deepEqual(
      saved.map((row) => row.product_id).sort(byProductId),
      [1, 2, 6, 28].map((n) => listings[n].productId).sort(byProductId),
    );
  } else await prepareBuyer(db, staff, people, listings);
  let newOrders = 0;
  for (const plan of orders) {
    const created = await order(db, staff, people, listings, plan);
    if (created) newOrders++;
    check();
    console.log(created ? 'Created' : 'Reused', plan.key);
  }
  check(true);
  assert.ok(replay(db).complete);
  const newAccounts = accounts.length - (resume?.people.size ?? 0);
  const newTaxonomy = resume ? 0 : categories.length + occasions.length;
  const newProducts = resume?.orderStage ? 0 : products.length;
  console.log(`Created ${newAccounts} accounts, ${newTaxonomy} categories and occasions, ${newProducts} products and ${newOrders} orders.`);
  console.log(`Reused ${accounts.length - newAccounts} accounts, ${categories.length + occasions.length - newTaxonomy} categories and occasions, ${products.length - newProducts} products and ${orders.length - newOrders} orders.`);
}

if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
)
  await main();
