/**
 * One deep colour per trend.
 *
 * Home shows the week's trends as blocks of colour (owner's direction,
 * 2026-12-10: "vibrancy and colours that pop", on the app's own bone ground
 * with its own typefaces). A trend's colour comes from the trend itself
 * where it names one - Burgundy Everything is burgundy, the suede moment is
 * suede brown - and otherwise from the rest of the palette, so that no two
 * blocks on the screen share a colour.
 *
 * Every colour is dark enough to carry white text (contrast 4.5:1 or
 * better against #FFFFFF) and sits beside the brand's rust and tobacco
 * without fighting them.
 */

import { FashionTrend } from '../models/fashionTrend';

export const TREND_PALETTE = {
  burgundy: '#7B1E2E',
  suede: '#8A4516',
  forest: '#1F5A43',
  slate: '#2F3B4C',
  ember: '#B8340F',
  plum: '#5B2A52',
  teal: '#1D5560',
  olive: '#55561F',
  rose: '#9A3557',
  cocoa: '#5A3A2A',
} as const;

type PaletteKey = keyof typeof TREND_PALETTE;

/** Colour words a trend may name, and the block colour each one earns. */
const WORDS: Array<[RegExp, PaletteKey]> = [
  [/burgundy|oxblood|wine|bordeaux|maroon|merlot|cherry/, 'burgundy'],
  [/suede|tan|camel|cognac|caramel|tobacco|rust|terracotta|toffee/, 'suede'],
  [/forest|green|emerald|moss|sage|hunter/, 'forest'],
  [/navy|indigo|denim|blue|slate|charcoal|grey|gray/, 'slate'],
  [/red|orange|tomato|coral|scarlet|poppy/, 'ember'],
  [/plum|purple|violet|aubergine|lilac/, 'plum'],
  [/teal|turquoise|aqua|petrol/, 'teal'],
  [/olive|khaki|army|mustard|ochre/, 'olive'],
  [/pink|rose|blush|fuchsia|magenta/, 'rose'],
  [/brown|chocolate|espresso|mocha|coffee/, 'cocoa'],
];

/** The order colours are handed out in when a trend does not name its own. */
const ORDER: PaletteKey[] = ['burgundy', 'suede', 'forest', 'slate', 'ember', 'plum', 'teal', 'olive', 'rose', 'cocoa'];

/** The colour one piece of text names, or null. */
function colorIn(text: string): PaletteKey | null {
  const hit = WORDS.find(([pattern]) => pattern.test(text.toLowerCase()));
  return hit ? hit[1] : null;
}

/**
 * A colour for each trend, in the order given, no colour used twice (until
 * the palette runs out, which a five-trend screen never reaches).
 *
 * Three passes, so the strongest claim wins whatever the rank:
 *   1. a trend whose NAME is a colour takes it ("Burgundy everything" is
 *      burgundy even when a higher-ranked trend lists burgundy among its
 *      colours);
 *   2. then each remaining trend takes the first colour it lists, if free;
 *   3. the rest take what is left, in palette order.
 * The same list in the same order always gives the same colours.
 */
export function trendBlockColors(trends: Array<Pick<FashionTrend, 'id' | 'name' | 'keyColors'>>): string[] {
  const taken = new Set<PaletteKey>();
  const chosen: Array<PaletteKey | null> = trends.map(() => null);
  const claim = (index: number, key: PaletteKey | null) => {
    if (chosen[index] || !key || taken.has(key)) return;
    taken.add(key);
    chosen[index] = key;
  };
  trends.forEach((trend, index) => claim(index, colorIn(trend.name)));
  trends.forEach((trend, index) => {
    for (const listed of (trend.keyColors || []).slice(0, 2)) claim(index, colorIn(listed));
  });
  trends.forEach((_, index) => claim(index, ORDER.find(key => !taken.has(key)) ?? ORDER[index % ORDER.length]));
  return chosen.map(key => TREND_PALETTE[key as PaletteKey]);
}
