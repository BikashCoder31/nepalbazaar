import { sign, type KeyObject } from 'node:crypto';

const base = 'https://thirdparty-merchantapi.fonepay.com/api/merchant/third-party/v2';
const referencePattern = /^[A-Za-z0-9]{1,30}$/;
const terminalPattern = /^[A-Za-z0-9]{1,16}$/;

type Credentials = { username: string; password: string; terminalId: string; privateKey: KeyObject };
type Transport = (url: string, init: RequestInit) => Promise<Response>;
type Order = { billId: string; referenceLabel: string; amountPaisa: number };
type FonepayStatus = { status: 'pending'; noRecord?: true } | { status: 'failed' } | { status: 'success'; traceId: string };
type FonepayErrorCode = 'configuration' | 'invalid_order' | 'unavailable' | 'duplicate_reference' | 'invalid_evidence';

export class FonepayCheckoutError extends Error {
  constructor(readonly code: FonepayErrorCode) {
    super('Fonepay checkout: ' + code);
  }
}

function responseObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new FonepayCheckoutError('invalid_evidence');
  return value as Record<string, unknown>;
}

function nprPaisa(value: unknown): number | null {
  if (typeof value !== 'string' || !/^\d{1,7}(?:\.\d{1,2})?$/.test(value)) return null;
  const [rupees, paisa = ''] = value.split('.');
  return Number(rupees) * 100 + Number(paisa.padEnd(2, '0'));
}

function validateOrder(order: Pick<Order, 'referenceLabel' | 'amountPaisa'>) {
  if (!referencePattern.test(order.referenceLabel) || !Number.isSafeInteger(order.amountPaisa) ||
      order.amountPaisa < 100 || order.amountPaisa > 999_999_900) throw new FonepayCheckoutError('invalid_order');
}

function qrFields(value: string): Map<string, string> {
  if (!value || value.length > 1024) throw new FonepayCheckoutError('invalid_evidence');
  const fields = new Map<string, string>();
  for (let index = 0; index < value.length;) {
    const header = value.slice(index, index + 4);
    const field = header.slice(0, 2);
    const length = Number(header.slice(2));
    if (!/^\d{4}$/.test(header) || !length || index + 4 + length > value.length || fields.has(field)) {
      throw new FonepayCheckoutError('invalid_evidence');
    }
    fields.set(field, value.slice(index + 4, index + 4 + length));
    index += 4 + length;
  }
  return fields;
}

function hasValidQrChecksum(qr: string, checksum: string | undefined) {
  if (!checksum || !/^[0-9a-f]{4}$/i.test(checksum) || qr.slice(-8, -4) !== '6304') return false;
  let crc = 0xffff;
  for (const byte of Buffer.from(qr.slice(0, -4), 'utf8')) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit++) crc = ((crc << 1) ^ (crc & 0x8000 ? 0x1021 : 0)) & 0xffff;
  }
  return crc === Number.parseInt(checksum, 16);
}

export function createFonepayCheckoutClient(credentials: Credentials, transport: Transport) {
  const { username, password, terminalId, privateKey } = credentials;
  if (!username || username.includes(':') || !password || !terminalPattern.test(terminalId) ||
      privateKey.type !== 'private' || privateKey.asymmetricKeyType !== 'rsa') throw new FonepayCheckoutError('configuration');
  let token: { value: string; expiresAt: number } | undefined;
  let signingIn: Promise<string> | undefined;

  async function request(endpoint: '/login' | '/generate-intent-qr' | '/banks/list' | '/thirdPartyDynamicQrGetStatus',
    headers: Record<string, string>, body?: Record<string, string | number>) {
    const payload = body && JSON.stringify(body);
    if (payload) {
      headers['content-type'] = 'application/json';
      headers.signature = Buffer.from(sign('RSA-SHA256', Buffer.from(payload, 'utf8'), privateKey)).toString('base64');
    }
    let response: Response;
    try {
      response = await transport(base + endpoint, { method: payload ? 'POST' : 'GET', headers, body: payload,
        redirect: 'error', signal: AbortSignal.timeout(8000), cache: 'no-store' });
    } catch {
      throw new FonepayCheckoutError('unavailable');
    }
    if (response.status === 401 && headers.authorization === `Bearer ${token?.value}`) token = undefined;
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new FonepayCheckoutError(endpoint === '/generate-intent-qr' && response.status === 409 ? 'duplicate_reference' : 'unavailable');
    }
    try { return responseObject(await response.json()); }
    catch { throw new FonepayCheckoutError('invalid_evidence'); }
  }

  async function signIn(): Promise<string> {
    const startedAt = Date.now();
    const authorization = 'Basic ' + Buffer.from(`${username}:${password}`, 'utf8').toString('base64');
    const response = await request('/login', { authorization }, { username, password });
    const { accessToken: rawToken, expiresIn, tokenType } = response;
    // The v2 guide includes "Bearer " in accessToken. Store only the token
    // so that both documented and bare responses produce exactly one prefix.
    const accessToken = typeof rawToken === 'string' && rawToken.startsWith('Bearer ')
      ? rawToken.slice(7) : rawToken;
    if (typeof accessToken !== 'string' || !/^[A-Za-z0-9._~+/=-]{1,8192}$/.test(accessToken) || tokenType !== 'Bearer' ||
        typeof expiresIn !== 'number' || !Number.isSafeInteger(expiresIn) || expiresIn < 1 || expiresIn > 86_400) {
      throw new FonepayCheckoutError('invalid_evidence');
    }
    token = { value: accessToken, expiresAt: startedAt + Math.max(0, expiresIn - 5) * 1000 };
    return token.value;
  }

  async function bearer(): Promise<string> {
    if (token && Date.now() < token.expiresAt) return 'Bearer ' + token.value;
    signingIn ??= signIn().finally(() => { signingIn = undefined; });
    return 'Bearer ' + await signingIn;
  }

  return {
    async authenticate(): Promise<void> { await bearer(); },

    async generateQr(order: Order): Promise<{ qrString: string; displayName: string }> {
      validateOrder(order);
      if (!order.billId.trim()) throw new FonepayCheckoutError('invalid_order');
      const response = await request('/generate-intent-qr', { authorization: await bearer() }, {
        amount: order.amountPaisa / 100, billId: order.billId, terminalId, paymentMode: 'QR',
        referenceLabel: order.referenceLabel, qrType: 'INTENT_QR',
      });
      const { qrString, qrDisplayName, fonepayPanNumber } = response;
      if (response.status !== 'Success' || response.prn !== order.referenceLabel || typeof qrString !== 'string' ||
          typeof qrDisplayName !== 'string' || !qrDisplayName.trim() || qrDisplayName.length > 160 ||
          (fonepayPanNumber !== undefined && fonepayPanNumber !== terminalId)) throw new FonepayCheckoutError('invalid_evidence');
      const fields = qrFields(qrString);
      const merchant = qrFields(fields.get('26') ?? '');
      if (fields.get('00') !== '01' || fields.get('01') !== '12' || fields.get('53') !== '524' || fields.get('58') !== 'NP' ||
          merchant.get('00') !== 'fonepay.com' || merchant.get('07') !== terminalId || !hasValidQrChecksum(qrString, fields.get('63')) ||
          nprPaisa(fields.get('54')) !== order.amountPaisa ||
          qrFields(fields.get('62') ?? '').get('05') !== order.referenceLabel) throw new FonepayCheckoutError('invalid_evidence');
      return { qrString, displayName: qrDisplayName };
    },

    async getStatus(order: Pick<Order, 'referenceLabel' | 'amountPaisa'>): Promise<FonepayStatus> {
      validateOrder(order);
      const response = await request('/thirdPartyDynamicQrGetStatus', { authorization: await bearer() }, {
        terminalId, referenceLabel: order.referenceLabel,
      });
      if (response.prn !== order.referenceLabel || response.merchantCode !== terminalId) throw new FonepayCheckoutError('invalid_evidence');
      const { paymentStatus, fonepayTraceId } = response;
      // Fonepay can echo the bill total before a scan. This is inconclusive:
      // keep the existing reference, without allowing capture or a new one.
      if (paymentStatus === 'timeout' && fonepayTraceId === null &&
          nprPaisa(response.requestedAmount) === order.amountPaisa &&
          nprPaisa(response.totalTransactionAmount) === order.amountPaisa &&
          typeof response.paymentMessage === 'string' && /^data\s+not\s+found[.!]?$/i.test(response.paymentMessage.trim())) {
        return { status: 'pending', noRecord: true };
      }
      // Only an unambiguous failure can unlock a replacement QR or a stock release.
      if (paymentStatus === 'failed' && (nprPaisa(response.requestedAmount)!==order.amountPaisa ||
          fonepayTraceId!=null || (response.totalTransactionAmount!=null && nprPaisa(response.totalTransactionAmount)!==0)))
        throw new FonepayCheckoutError('invalid_evidence');
      if (paymentStatus === 'pending' || paymentStatus === 'failed') return { status: paymentStatus };
      if (paymentStatus !== 'success' || nprPaisa(response.requestedAmount) !== order.amountPaisa ||
          nprPaisa(response.totalTransactionAmount) !== order.amountPaisa || typeof fonepayTraceId !== 'number' ||
          !Number.isSafeInteger(fonepayTraceId) || fonepayTraceId < 1) throw new FonepayCheckoutError('invalid_evidence');
      return { status: 'success', traceId: String(fonepayTraceId) };
    },

    async listBanks(): Promise<{ name: string; code: string; intentScheme?: string }[]> {
      const { bankDetails } = await request('/banks/list', { authorization: await bearer(), paymentMode: 'INTENT' });
      if (!Array.isArray(bankDetails)) throw new FonepayCheckoutError('invalid_evidence');
      return bankDetails.map(item => {
        const { bankName, bankCode, intentScheme } = responseObject(item);
        if (typeof bankName !== 'string' || !bankName.trim() || typeof bankCode !== 'string' ||
            !/^[A-Za-z0-9]{1,20}$/.test(bankCode) || typeof intentScheme !== 'string' ||
            !/^[a-zA-Z0-9]{1,64}:\/\/payment\/?$/.test(intentScheme)) {
          throw new FonepayCheckoutError('invalid_evidence');
        }
        // The live directory can use a different app identifier. Keep the
        // bank for QR checkout without forwarding an unverified app link.
        if (intentScheme !== `${bankCode}://payment` && intentScheme !== `${bankCode}://payment/`) {
          return { name: bankName, code: bankCode };
        }
        return { name: bankName, code: bankCode, intentScheme };
      });
    },
  };
}
