/** Fixed amounts are whole rupees. The percentage is stored in hundredths of a percent. */
export type PriceAdditions = Readonly<{
  enabled: boolean;
  thresholdPaisa: number;
  lowAdditionPaisa: number;
  highAdditionPaisa: number;
  nonReturnableBps: number;
}>;

export const initialPriceAdditions: PriceAdditions = Object.freeze({
  enabled: true, thresholdPaisa: 40_000, lowAdditionPaisa: 4_000, highAdditionPaisa: 8_000, nonReturnableBps: 500,
});

export function validatePriceAdditions(input: unknown): PriceAdditions {
  if (!input || typeof input !== 'object' || Array.isArray(input)
    || Object.keys(input).some(key => !Object.hasOwn(initialPriceAdditions, key))) {
    throw new TypeError('Check the price settings and try again.');
  }
  const { enabled, thresholdPaisa, lowAdditionPaisa, highAdditionPaisa, nonReturnableBps } = input as PriceAdditions;
  if (typeof enabled !== 'boolean') throw new TypeError('Choose on or off.');
  for (const [label, amount, min] of [
    ['Price limit', thresholdPaisa, 1], ['Amount below the limit', lowAdditionPaisa, 0],
    ['Amount at or above the limit', highAdditionPaisa, 0],
  ] as const) {
    if (!Number.isSafeInteger(amount) || amount % 100 !== 0 || amount < min * 100 || amount > 100_000_000) {
      throw new RangeError(label + ' must be a whole number from ' + min + ' to 1,000,000 rupees.');
    }
  }
  if (!Number.isSafeInteger(nonReturnableBps) || nonReturnableBps < 0 || nonReturnableBps > 10000) {
    throw new RangeError('Enter a percentage from 0 to 100 with up to two decimal places.');
  }
  return { enabled, thresholdPaisa, lowAdditionPaisa, highAdditionPaisa, nonReturnableBps };
}

export type PricingMode = boolean | (PriceAdditions & { version: number });

export function additionFor(base: number, returnable: boolean, policy: PriceAdditions) {
  if (!policy.enabled) return 0;
  if (returnable) return base < policy.thresholdPaisa ? policy.lowAdditionPaisa : policy.highAdditionPaisa;
  // Half a rupee rounds up. Multiply before dividing so no fraction is lost.
  return Number((BigInt(base) * BigInt(policy.nonReturnableBps) + BigInt(500000)) / BigInt(1000000)) * 100;
}
