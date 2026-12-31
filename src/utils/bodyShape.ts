/**
 * Body shape from four tape measurements: the arithmetic behind the public
 * body shape calculator (screens/GuideScreens.tsx, components/BodyShapeCalculator.tsx).
 *
 * Pure functions only: nothing here touches the network, storage or React,
 * so the page's promise that measurements never leave the device is kept by
 * construction, and the rules can be tested on their own.
 *
 * The shape names are the ones the body-types guide uses, and the same keys
 * as BodyType in models/personalStyleProfile.ts.
 */

export type BodyShape =
  | 'hourglass'
  | 'topHourglass'
  | 'bottomHourglass'
  | 'pear'
  | 'invertedTriangle'
  | 'rectangle'
  | 'apple'
  | 'diamond';

export type MeasurementUnit = 'in' | 'cm';
export type MeasurementField = 'shoulders' | 'bust' | 'waist' | 'hips';

export const MEASUREMENT_FIELDS: MeasurementField[] = ['shoulders', 'bust', 'waist', 'hips'];

/*
 * The thresholds below are the common convention used by published body
 * shape calculators and dressmaking guides. They are a styling shorthand,
 * not a medical or scientific standard, and say nothing about health.
 */

/** Upper body and hips count as "balanced" when within this fraction of each other. */
export const BALANCED_TOLERANCE = 0.05;
/** A lead smaller than this (but past BALANCED_TOLERANCE) is "slightly leading": the top/bottom hourglass band. */
export const SLIGHT_LEAD_MAX = 0.1;
/** The waist is "defined" when at least this much smaller than both the upper body and the hips. */
export const DEFINED_WAIST_MIN = 0.25;
/** The middle "carries more" when the waist is within this fraction of (or larger than) both the upper body and the hips. */
export const FULL_WAIST_TOLERANCE = 0.05;
/** Diamond: the waist is larger than both shoulders and hips by at least this fraction. */
export const DIAMOND_WAIST_LEAD = 0.05;

/** Plausible range for any one measurement, in centimetres (about 12 to 100 inches). */
export const MIN_CM = 30;
export const MAX_CM = 254;
export const CM_PER_INCH = 2.54;

/** Guards exact-threshold cases against floating-point noise, so inches and centimetres agree. */
const EPSILON = 1e-9;

export type Measurements = Record<MeasurementField, number>;

export interface BodyShapeResult {
  shape: BodyShape;
  /** The larger of shoulders and bust: what the hips and waist are compared against. */
  upper: number;
  upperSource: 'shoulders' | 'bust';
  /** (upper - hips) / smaller of the two: positive when the upper body leads, negative when the hips do. */
  upperVsHips: number;
  /** How much smaller the waist is than the smaller of upper body and hips, as a fraction (negative when larger). */
  waistDefinition: number;
  /** Plain sentences naming the measurements that decided the result. */
  reasons: string[];
}

export type FieldErrors = Partial<Record<MeasurementField, string>>;

export const toCm = (value: number, unit: MeasurementUnit) => (unit === 'in' ? value * CM_PER_INCH : value);

/** Reads what was typed: "36", "36.5", "36,5" and stray spaces are fine; anything else is NaN. */
export function parseMeasurement(text: string): number {
  const cleaned = text.trim().replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(cleaned)) return NaN;
  return Number(cleaned);
}

function rangeLabel(unit: MeasurementUnit) {
  return unit === 'in'
    ? `${Math.round(MIN_CM / CM_PER_INCH)} and ${Math.round(MAX_CM / CM_PER_INCH)} inches`
    : `${MIN_CM} and ${MAX_CM} cm`;
}

/** One message per field that cannot be used; an empty object means the set is usable. */
export function validateMeasurements(values: Record<MeasurementField, number>, unit: MeasurementUnit): FieldErrors {
  const errors: FieldErrors = {};
  for (const field of MEASUREMENT_FIELDS) {
    const value = values[field];
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      errors[field] = 'Enter a number.';
    } else if (value <= 0) {
      errors[field] = 'Enter a number above zero.';
    } else {
      const cm = toCm(value, unit);
      if (cm < MIN_CM - EPSILON || cm > MAX_CM + EPSILON) {
        errors[field] = `Enter a measurement between ${rangeLabel(unit)}. Check the unit is right.`;
      }
    }
  }
  return errors;
}

const percent = (fraction: number) => `${Math.round(Math.abs(fraction) * 100)}%`;

/**
 * The nearest shape for a set of measurements, or null when any of them is
 * unusable (see validateMeasurements). Only ratios matter, so the unit is
 * needed just to judge whether the numbers are plausible.
 *
 * Checked in this order:
 *  1. Middle carries more (waist within 5% of, or larger than, both upper
 *     body and hips): diamond when the waist is at least 5% larger than both
 *     shoulders and hips, otherwise apple.
 *  2. Defined waist (25%+ smaller than both upper body and hips): hourglass
 *     when upper body and hips are within 5%; top or bottom hourglass when
 *     one leads by 5 to 10%. A bigger lead falls through to rule 3.
 *  3. Hips 5%+ larger than the upper body: pear.
 *     Upper body 5%+ larger than hips: inverted triangle.
 *  4. Otherwise: rectangle.
 */
export function classifyBodyShape(values: Measurements, unit: MeasurementUnit = 'in'): BodyShapeResult | null {
  if (Object.keys(validateMeasurements(values, unit)).length > 0) return null;
  const { shoulders, bust, waist, hips } = values;

  const upperSource: 'shoulders' | 'bust' = shoulders >= bust ? 'shoulders' : 'bust';
  const upper = Math.max(shoulders, bust);
  const smaller = Math.min(upper, hips);
  const upperVsHips = (upper - hips) / smaller;
  const lead = Math.abs(upperVsHips);
  const waistDefinition = (smaller - waist) / smaller;

  const upperLeads = upperVsHips >= BALANCED_TOLERANCE - EPSILON;
  const hipsLead = -upperVsHips >= BALANCED_TOLERANCE - EPSILON;
  const balanced = !upperLeads && !hipsLead;
  const slightLead = !balanced && lead < SLIGHT_LEAD_MAX - EPSILON;
  const definedWaist = waistDefinition >= DEFINED_WAIST_MIN - EPSILON;
  const fullWaist =
    waist >= upper * (1 - FULL_WAIST_TOLERANCE) - EPSILON && waist >= hips * (1 - FULL_WAIST_TOLERANCE) - EPSILON;
  const waistLeadsAll =
    waist >= shoulders * (1 + DIAMOND_WAIST_LEAD) - EPSILON && waist >= hips * (1 + DIAMOND_WAIST_LEAD) - EPSILON;

  const upperName = upperSource === 'shoulders' ? 'shoulders' : 'bust';
  const balanceReason = balanced
    ? `Your ${upperName} and hips are within ${percent(BALANCED_TOLERANCE)} of each other (${percent(upperVsHips)} apart).`
    : upperLeads
      ? `Your ${upperName} ${upperSource === 'shoulders' ? 'measure' : 'measures'} ${percent(upperVsHips)} more than your hips.`
      : `Your hips measure ${percent(upperVsHips)} more than your ${upperName}.`;
  const smallerName = upper <= hips ? upperName : 'hips';
  const waistReason =
    waistDefinition >= 0
      ? `Your waist is ${percent(waistDefinition)} smaller than your ${smallerName}.`
      : `Your waist is ${percent(waistDefinition)} larger than your ${smallerName}.`;

  let shape: BodyShape;
  let reasons: string[];
  if (fullWaist) {
    shape = waistLeadsAll ? 'diamond' : 'apple';
    reasons = [
      waistLeadsAll
        ? 'Your waist is the largest of the measurements, ahead of both shoulders and hips.'
        : `Your waist is within ${percent(FULL_WAIST_TOLERANCE)} of, or larger than, both your ${upperName} and your hips.`,
      waistReason,
    ];
  } else if (definedWaist && (balanced || slightLead)) {
    shape = balanced ? 'hourglass' : upperLeads ? 'topHourglass' : 'bottomHourglass';
    reasons = [waistReason, balanceReason];
  } else if (hipsLead) {
    shape = 'pear';
    reasons = [balanceReason, waistReason];
  } else if (upperLeads) {
    shape = 'invertedTriangle';
    reasons = [balanceReason, waistReason];
  } else {
    shape = 'rectangle';
    reasons = [
      balanceReason,
      `${waistReason} That is less than the ${percent(DEFINED_WAIST_MIN)} this calculator treats as a defined waist.`,
    ];
  }
  if (shoulders !== bust) {
    reasons.push(`The larger of your shoulders and bust (${upperName}) was used as the upper-body measurement.`);
  }

  return { shape, upper, upperSource, upperVsHips, waistDefinition, reasons };
}

export interface ShapeInfo {
  label: string;
  /** One line, in the body-types guide's words. */
  summary: string;
  /** Dressing ideas, drawn from the body-types guide. */
  suggestions: string[];
}

const HOURGLASS_SUGGESTIONS = [
  'Belted styles keep the waist in the picture.',
  'Wrap dresses follow the line you already have.',
  'Fitted knits do the same job on an ordinary day.',
];

export const BODY_SHAPE_ORDER: BodyShape[] = [
  'hourglass',
  'topHourglass',
  'bottomHourglass',
  'pear',
  'invertedTriangle',
  'rectangle',
  'apple',
  'diamond',
];

export const BODY_SHAPES: Record<BodyShape, ShapeInfo> = {
  hourglass: {
    label: 'Hourglass',
    summary: 'Shoulders and hips balanced, waist defined.',
    suggestions: [...HOURGLASS_SUGGESTIONS, 'Boxy cuts tend to hide the waist, so try them on before buying.'],
  },
  topHourglass: {
    label: 'Top hourglass',
    summary: 'Curved, with a defined waist and the shoulders or bust slightly leading.',
    suggestions: [...HOURGLASS_SUGGESTIONS, 'A V-neck softens the shoulder line if you want more balance below it.'],
  },
  bottomHourglass: {
    label: 'Bottom hourglass',
    summary: 'Curved, with a defined waist and the hips slightly leading.',
    suggestions: [...HOURGLASS_SUGGESTIONS, 'Simple, straight-cut bottoms lengthen the line under a fitted top.'],
  },
  pear: {
    label: 'Pear',
    summary: 'Hips carry more than the shoulders and bust.',
    suggestions: [
      'Structured shoulders draw the eye up.',
      'Interesting necklines give the top half the detail.',
      'Keep bottoms simple: straight cuts lengthen rather than cling.',
      'Darker bottoms keep the emphasis on the top half.',
    ],
  },
  invertedTriangle: {
    label: 'Inverted triangle',
    summary: 'Shoulders or bust lead the hips.',
    suggestions: [
      'Keep the top half quiet and put volume and detail below.',
      'V-necks soften the shoulder line.',
      'Wide-leg trousers balance it.',
    ],
  },
  rectangle: {
    label: 'Rectangle',
    summary: 'Fairly straight through shoulders, waist and hips.',
    suggestions: [
      'To create curve, reach for peplums and belts.',
      'To lean into the line, column dresses look deliberate and sharp.',
      'Longline layers do the same over trousers.',
      'Either direction works: pick by mood, not by rule.',
    ],
  },
  apple: {
    label: 'Apple',
    summary: 'The middle carries more, and the legs lead.',
    suggestions: [
      'Structure at the shoulder frames the top half.',
      'Look for length through the torso.',
      'Put the legs on show: they are the feature that leads.',
      'Empire lines and open layers skim without tenting.',
    ],
  },
  diamond: {
    label: 'Diamond',
    summary: 'Fuller through the middle, with narrower shoulders and hips.',
    suggestions: [
      'Choose pieces that flow through the middle.',
      'Open jackets and vertical lines give definition at the edges.',
      'Pick sleeves and hems that end at your narrowest points.',
    ],
  },
};
