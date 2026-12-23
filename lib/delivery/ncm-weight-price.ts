import { isPackedWeightGrams, packedWeightMaxGrams } from '../shipping/packed-weight';

export type NcmWeightTariff = Readonly<{
  includedGrams: number;
  extraBpsPerKg: number;
  maxGrams: number;
}>;

const badTariff = 'Hastabazaar needs to check the delivery price settings. Please contact us before you pay.';

// The rate endpoint returns the route price only. Keep the merchant's door
// tariff on the server and do not send the settings or raw errors to a buyer.
export function ncmWeightTariff(runtime: unknown): NcmWeightTariff | null {
  const value = (runtime as { HB_NCM_WEIGHT_TARIFF?: unknown } | null)?.HB_NCM_WEIGHT_TARIFF
    ?? process.env.HB_NCM_WEIGHT_TARIFF;
  if (value === undefined) return null; // Existing installations use route pricing.
  if (typeof value !== 'string' || value.length > 512) throw new Error(badTariff);
  let decoded: unknown;
  try {
    decoded = JSON.parse(value);
  } catch {
    throw new Error(badTariff);
  }
  if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded) ||
      Object.keys(decoded).sort().join(',') !== 'extraBpsPerKg,includedGrams,maxGrams')
    throw new Error(badTariff);
  const { includedGrams, extraBpsPerKg, maxGrams } = decoded as NcmWeightTariff;
  if (!isPackedWeightGrams(includedGrams) || !isPackedWeightGrams(maxGrams) ||
      includedGrams > maxGrams || !Number.isSafeInteger(extraBpsPerKg) || extraBpsPerKg <= 0)
    throw new Error(badTariff);
  return { includedGrams, extraBpsPerKg, maxGrams };
}

export function ncmParcelPrice(basePaisa: number, grams: number, tariff: NcmWeightTariff): number {
  if (!Number.isSafeInteger(basePaisa) || basePaisa <= 0 || !isPackedWeightGrams(grams) ||
      grams > tariff.maxGrams || tariff.maxGrams > packedWeightMaxGrams)
    throw new Error('Check the route price and packed weight with Nepal Can Move.');
  const extraGrams = Math.max(0, grams - tariff.includedGrams);
  // The calculator drops fractions of a paisa only at the end. Never round
  // individual items, started kilograms, or the extra price per gram.
  const extra = BigInt(basePaisa) * BigInt(extraGrams) * BigInt(tariff.extraBpsPerKg)
    / BigInt(1_000 * 10_000);
  const total = Number(BigInt(basePaisa) + extra);
  if (!Number.isSafeInteger(total)) throw new Error('Check the delivery price with Nepal Can Move.');
  return total;
}
