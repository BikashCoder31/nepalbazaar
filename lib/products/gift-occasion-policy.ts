export const maximumProductGiftOccasions = 4;
export type GiftOccasion = { id: string; nameEn: string; pending?: boolean };

export const giftOccasionNameKey = (name: string) => name.normalize('NFKC').trim()
  .toLocaleLowerCase('en').replace(/[’']/g, '').replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').trim();

export function productGiftOccasionIds(raw: string | readonly string[] | undefined) {
  return [...new Set((typeof raw === 'string' ? raw.split(',') : raw ?? [])
    .map(value => value.trim()).filter(Boolean))];
}

export function giftOccasionIssue(raw: string | readonly string[] | undefined) {
  const ids = productGiftOccasionIds(raw);
  if (ids.length > maximumProductGiftOccasions) return `Choose up to ${maximumProductGiftOccasions} gift occasions.`;
  if (ids.some(id => !/^[A-Za-z0-9_-]{1,160}$/.test(id))) return 'Choose valid gift occasions, or leave them empty.';
  return null;
}
