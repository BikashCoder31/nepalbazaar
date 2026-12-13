import { detailText, type ProductDetailAnswers } from './category-fields';
import { optionLabelKey } from './guided-offers';
import type { OfferAxis } from './offer-contracts';

export const handmadeColourNote = 'Each piece is made by hand, so its colour can vary slightly from the photo.';

const swatches = new Map([
  ['blue', '#4b718a'], ['green', '#7b8c68'], ['celadon', '#9cae8d'], ['white', '#f2eee5'], ['cream', '#e8dbc3'],
  ['brown', '#89644f'], ['red', '#a44245'], ['black', '#3c3839'], ['grey', '#848280'], ['gray', '#848280'],
  ['yellow', '#c39636'], ['amber', '#b17d36'], ['purple', '#81718e'], ['pink', '#bd8794'],
  ['indigo', '#3d4c78'], ['mustard', '#b4872d'],
]);

export function colourSwatch(label: string) {
  return label.toLowerCase().split(/\s+/).map(part=>swatches.get(part)).find(Boolean)??'#F6F1E8';
}

export function defaultNewProductCondition(answers: ProductDetailAnswers): ProductDetailAnswers {
  return detailText(answers, 'condition') ? answers : { ...answers, condition: 'new' };
}

export function colourWithoutHandmadeNote(colour: string) {
  return colour.split('\n').filter(line => line.trim() !== handmadeColourNote).join('\n');
}

export function withHandmadeColourNote(colour: string, checked: boolean) {
  const text = colourWithoutHandmadeNote(colour);
  return [text, checked ? handmadeColourNote : ''].filter(Boolean).join('\n');
}

export function detailOption(axes: readonly OfferAxis[], kind: 'colour' | 'size') {
  return axes.find(axis => {
    const label = optionLabelKey(axis.label);
    return kind === 'size' ? label !== 'pack size' && /\bsize\b/.test(label) : /\bcolou?r\b/.test(label);
  });
}

export function optionDetailNames(before: readonly OfferAxis[], after: readonly OfferAxis[], kind: 'colour' | 'size', saved: string) {
  const names = (axis?: OfferAxis) => axis?.values.map(choice=>choice.label.trim()).filter(Boolean).join(', ')??'';
  const currentAxis = detailOption(after,kind);
  if (!currentAxis) return saved;
  const old = names(detailOption(before,kind));
  const next = names(currentAxis);
  if (next === old) return saved;
  const lines = saved.split('\n');
  if (!next) return lines[0] === old ? lines.slice(1).join('\n') : saved;
  if (lines[0] === old || !lines[0]) lines[0] = next;
  else if (lines[0] !== next) lines.unshift(next);
  return lines.join('\n');
}

export const lengthUnits = {
  mm: { label: 'Millimetres', millimetres: 1 },
  cm: { label: 'Centimetres', millimetres: 10 },
  m: { label: 'Metres', millimetres: 1000 },
  in: { label: 'Inches', millimetres: 25.4 },
  ft: { label: 'Feet', millimetres: 304.8 },
} as const;
export type LengthUnit = keyof typeof lengthUnits;

export const sizeMeasurements = [
  { key: 'height', label: 'Height', unit: 'cm', example: '8' },
  { key: 'width', label: 'Width', unit: 'cm', example: '12' },
  { key: 'depth', label: 'Depth', unit: 'cm', example: '6' },
  { key: 'capacity', label: 'Holds', unit: 'ml', example: '150' },
] as const;
export type SizeMeasurementKey = typeof sizeMeasurements[number]['key'];
export type SizeMeasurements = Partial<Record<SizeMeasurementKey, string>> & { lengthUnit?: LengthUnit; notes?: string };

const measurementPattern = /^(Height|Width|Depth|Holds) ([0-9]+(?:\.[0-9]*)?|\.[0-9]+) (mm|cm|m|in|ft|ml)$/;
const measurementNumber = new Intl.NumberFormat('en', { useGrouping: false, maximumSignificantDigits: 10 });

function readMeasurement(text: string) {
  const match = measurementPattern.exec(text);
  const field = match && sizeMeasurements.find(({ label }) => label === match[1]);
  if (!match || !field || !Number.isFinite(Number(match[2]))) return null;
  const unit = match[3] as LengthUnit | 'ml';
  if ((field.key === 'capacity') !== (unit === 'ml')) return null;
  return { key: field.key, value: match[2], unit };
}

export function readSizeMeasurements(text: string): SizeMeasurements {
  const result: SizeMeasurements = {};
  const notes: string[] = [];
  for (const line of text.split('\n')) {
    const parts = line.split(' · ');
    let firstNote = 0;
    for (const part of parts) {
      const measurement = readMeasurement(part);
      if (!measurement || result[measurement.key] !== undefined) break;
      const { key, value, unit } = measurement;
      if (unit !== 'ml') {
        const savedUnit = result.lengthUnit ?? (result.height || result.width || result.depth ? 'cm' : undefined);
        if (savedUnit && unit !== savedUnit) break;
        if (unit !== 'cm') result.lengthUnit = unit;
      }
      result[key] = value;
      firstNote += 1;
    }
    const note = parts.slice(firstNote).join(' · ');
    if (note) notes.push(note);
  }
  if (notes.length) result.notes = notes.join('\n');
  return result;
}

export function writeSizeMeasurements(values: SizeMeasurements, noteSeparator = '\n') {
  const measures = sizeMeasurements.flatMap(field => values[field.key]
    ? [`${field.label} ${values[field.key]} ${field.key === 'capacity' ? 'ml' : values.lengthUnit ?? 'cm'}`] : []);
  return [measures.join(' · '), values.notes].filter(Boolean).join(noteSeparator);
}

export function convertSizeMeasurements(values: SizeMeasurements, unit: LengthUnit): SizeMeasurements {
  const from = values.lengthUnit ?? 'cm';
  if (unit === from) return values;
  const ratio = lengthUnits[from].millimetres / lengthUnits[unit].millimetres;
  const next = { ...values };
  if (unit === 'cm') delete next.lengthUnit;
  else next.lengthUnit = unit;
  for (const key of ['height', 'width', 'depth'] as const) {
    if (values[key]) next[key] = measurementNumber.format(Number(values[key]) * ratio);
  }
  return next;
}

export const measuringGuideLabel = 'How to measure';

export function sizeGuideEntry(guide: string, label: string) {
  const prefix = label + ': ';
  return guide.split('\n').find(line => line.startsWith(prefix))?.slice(prefix.length) ?? '';
}

export function renameSizeGuideEntries(before: readonly OfferAxis[], after: readonly OfferAxis[], guide: string) {
  const oldAxis = detailOption(before, 'size');
  const newAxis = detailOption(after, 'size');
  if (!guide || !oldAxis || newAxis?.id !== oldAxis.id) return guide;
  const labels = new Map(newAxis.values.map(value => [value.id, value.label]));
  const oldValues = oldAxis.values.toSorted((a, b) => b.label.length - a.label.length);
  return guide.split('\n').map(line => {
    const previous = oldValues.find(value => value.label !== measuringGuideLabel && line.startsWith(`${value.label}: `));
    const next = previous && labels.get(previous.id);
    if (!previous || !next || next === previous.label || next === measuringGuideLabel || sizeGuideEntry(guide, next)) return line;
    return next + line.slice(previous.label.length);
  }).join('\n');
}

export function updateSizeGuide(guide: string, label: string, value: string) {
  const prefix = label + ': ';
  const lines = guide ? guide.split('\n') : [];
  const index = lines.findIndex(line => line.startsWith(prefix));
  if (index === -1 && value) lines.push(prefix + value);
  else if (index !== -1) lines.splice(index, 1, ...(value ? [prefix + value] : []));
  return lines.join('\n');
}

export function buyerPreparationLabel(madeToOrder: boolean, days: number) {
  const duration = `${days} ${days === 1 ? 'day' : 'days'}`;
  return madeToOrder ? `Made for you after you order. Ready to send in about ${duration}`
    : days === 0 ? 'Ready to dispatch' : `Ready to dispatch in ${duration}`;
}
