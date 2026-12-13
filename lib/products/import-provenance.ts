// A fresh marketplace has no previously imported products.
// Individual seller submissions continue to use their own evidence.
type ImportRecord = { asin: string; name: string; aliases: string[]; country: string };
export const recordedImports: ImportRecord[] = [];
