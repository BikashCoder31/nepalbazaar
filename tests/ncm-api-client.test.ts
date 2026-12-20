import assert from 'node:assert/strict';
import test from 'node:test';
import { createNcmClient, NcmApiError, ncmApiConfiguration } from '../lib/shipping/nepal-can-move';

const local = { HASTABAZAAR_RUNTIME_ENV: 'test', NCM_API_BASE_URL: 'http://127.0.0.1:3120', NCM_API_TOKEN: 'fixture-only' };
const config = () => ncmApiConfiguration(local)!;

void test('local runtime never selects a production origin even with a token', () => {
  assert.equal(ncmApiConfiguration({ ...local, NCM_API_BASE_URL: 'https://merchant.invalid' }), null);
  assert.equal(ncmApiConfiguration({ ...local, HASTABAZAAR_RUNTIME_ENV: 'local_staging', NCM_API_BASE_URL: 'https://merchant.invalid' }), null);
  assert.ok(config());
  assert.equal(ncmApiConfiguration({ ...local, HASTABAZAAR_RUNTIME_ENV: 'production' }), null);
});

void test('branch coverage reads live and older NCM field names without importing unrelated data', async () => {
  const client = createNcmClient(config(), async url => {
    assert.ok(url instanceof URL);
    assert.equal(url.href, local.NCM_API_BASE_URL + '/api/v2/branches');
    return Response.json([
      {name: 'TINKUNE', district_name: ' KATHMANDU ', areas_covered: 'Baneswor, Tinkune, ', phone: 'unused'},
      {branch: 'LAKESIDE', district: 'Kaski', covered_areas: ['Lakeside', '  ']},
      {name: 'EMPTY', district_name: 'KASKI', areas_covered: null},
    ]);
  });
  assert.deepEqual(await client.branches(), [
    {name: 'TINKUNE', district: 'KATHMANDU', areas: ['Baneswor', 'Tinkune']},
    {name: 'LAKESIDE', district: 'Kaski', areas: ['Lakeside']},
    {name: 'EMPTY', district: 'KASKI', areas: []},
  ]);
});

void test('the staff directory keeps only branch details and handles older rows and missing coverage', async () => {
  const client = createNcmClient(config(), async () => Response.json([
    { name: 'NORTH', branch_code:'NR1', municipality_name:'Hill Town', region:'Koshi',
      phone:'01-0000000', secondary_phone:'01-0000001 / 01-0000002', district_name:'Hills',
      areas_covered:'None', private_note:'internal', assigned:true },
    { name:'SOUTH', code:'SR1', municipality:'Plain', province:'Madhesh', phone2:'None', areas_covered:['Main Road'] },
  ]));
  assert.deepEqual(await client.branches(), [
    { name:'NORTH', code:'NR1', municipality:'Hill Town', region:'Koshi', district:'Hills',
      phone:'01-0000000', secondaryPhone:'01-0000001 / 01-0000002', areas:[] },
    { name:'SOUTH', code:'SR1', municipality:'Plain', region:'Madhesh', district:'', areas:['Main Road'] },
  ]);
});

void test('courier amounts cannot come from a different order', async () => {
  const lookup = (fields: Record<string, unknown>) => createNcmClient(config(), async () =>
    Response.json({cod_charge: 500, delivery_charge: 70, ...fields})).orderDetails('42');
  assert.equal((await lookup({orderid:42})).cod_charge, 500);
  assert.equal((await lookup({order_id:'42'})).delivery_charge, 70);
  assert.equal((await lookup({})).delivery_charge, 70);
  for (const wrong of [{orderid:43}, {orderid:null}, {order_id:'-1'}, {orderid:42, order_id:43}])
    await assert.rejects(lookup(wrong), /different order number/);
});

void test('assigned branches and quote use the documented method, auth and query', async () => {
  const client = createNcmClient(config(), async (url, options) => {
    assert.ok(url instanceof URL);
    const address = url;
    assert.equal(options?.method, 'GET');
    assert.equal(new Headers(options.headers).get('authorization'), 'Token fixture-only');
    assert.equal(options.redirect, 'error');
    assert.ok(options.signal);
    if (address.pathname === '/api/v2/vendor/assigned-branches') return Response.json(['KATHMANDU']);
    assert.equal(address.pathname, '/api/v1/shipping-rate');
    assert.deepEqual(Object.fromEntries(address.searchParams), {
      creation: 'KATHMANDU', destination: 'TIN KUNE', type: 'D2B',
    });
    return Response.json({ charge: '130.25' });
  });
  assert.deepEqual(await client.assignedBranches(), ['KATHMANDU']);
  assert.equal(await client.shippingRate('KATHMANDU', 'TIN KUNE', 'Door2Branch'), 13_025);
});

const parcel = {
  name: 'Test Receiver', phone: '9800000000', address: 'Fixture street',
  fbranch: 'KATHMANDU', branch: 'TINKUNE', cod_charge: '133.25',
  vref_id: 'HB123456789012345678', delivery_type: 'Door2Door' as const, weight: 0.34,
};

void test('create sends the exact reviewed payload once and returns the provider number', async () => {
  let calls = 0;
  const client = createNcmClient(config(), async (url, options) => {
    calls += 1;
    assert.ok(url instanceof URL);
    assert.equal(url.pathname, '/api/v1/order/create');
    assert.equal(options?.method, 'POST');
    assert.equal(typeof options.body, 'string');
    assert.deepEqual(JSON.parse(options.body as string), parcel);
    return Response.json({ Message: 'Order Successfully Created', orderid: 747 });
  });
  assert.equal((await client.createOrder(parcel)).trackingCode, '747');
  assert.equal(calls, 1);
});

void test('a validation error shows useful fields without disclosing the token', async () => {
  const client = createNcmClient(config(), async () => Response.json({
    Error: { phone: ['Use a Nepali number.'], address: 'Remove fixture-only', unknown: 'fixture-only' },
  }, { status: 400 }));
  await assert.rejects(() => client.createOrder(parcel), (error: unknown) => {
    assert.ok(error instanceof NcmApiError);
    assert.equal(error.kind, 'rejected');
    assert.deepEqual(error.fields, { phone: 'Use a Nepali number.', address: 'Remove [redacted]' });
    return true;
  });
});

void test('a broken response or network timeout never retries a create', async () => {
  for (const reject of [true, false]) {
    let calls = 0;
    const client = createNcmClient(config(), async () => {
      calls += 1;
      if (reject) throw new Error('internal network detail');
      return new Response('invalid JSON');
    });
    await assert.rejects(() => client.createOrder(parcel), { kind: 'uncertain' });
    assert.equal(calls, 1);
  }
});

void test('successful provider responses cannot reflect credentials into client values', async () => {
  const client = createNcmClient(config(), async () => Response.json(['KATHMANDU', 'Token fixture-only']));
  await assert.rejects(() => client.assignedBranches(), (error: unknown) => {
    assert.ok(error instanceof NcmApiError);
    assert.equal(error.kind, 'uncertain');
    assert.doesNotMatch(error.message, /fixture-only/);
    return true;
  });
});

void test('NCM pickup accepts only a 201 with a valid ticket and never retries or echoes private data', async () => {
  const message = 'Phone: 9800000000, No. of Packets: 1, Address: Fictional Lane';
  let sent = 0;
  for (const [status, body] of [[201,{ticket:123}],[200,{ticket:123}],[201,{ticket:0}],
    [201,{ticket:123,echo:'fixture-only'}],[201,{orderid:123}],[500,{}]] as const) {
    const client = createNcmClient(config(), async (url,options) => {
      sent++;
      assert.ok(url instanceof URL);
      assert.equal(url.href,local.NCM_API_BASE_URL+'/api/v2/vendor/ticket/create/new');
      assert.equal(options?.method,'POST');
      assert.equal(options?.redirect,'error');
      assert.equal(new Headers(options?.headers).get('authorization'),'Token fixture-only');
      assert.ok(typeof options?.body==='string');
      assert.deepEqual(JSON.parse(options.body),{ticket_type:'Pickup',branch:'TINKUNE',message});
      return Response.json(body,{status});
    });
    const before=sent;
    if (!before) assert.equal(await client.requestPickup('TINKUNE',message),'123');
    else await assert.rejects(client.requestPickup('TINKUNE',message),{kind:'uncertain'});
    assert.equal(sent,before+1);
    await assert.rejects(client.requestPickup('TINKUNE','A'.repeat(501)),{kind:'rejected'});
    assert.equal(sent,before+1);
  }
});
