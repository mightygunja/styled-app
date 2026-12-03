/**
 * A trend's own page on the open web: its address and the words around it.
 *
 * The public trend report (/trending) lists everything that is moving on one
 * page. Each trend also gets a page of its own at /trending/<slug> - the
 * thing a person actually searches for is one trend ("how to wear wide-leg
 * tailoring"), not a list - and because the trend list writes itself, so do
 * these pages: a new trend on the list is a new page, with no one typing.
 *
 * Everything here is derived from the trend as published. Nothing is
 * invented for the page: the stage and reach lines only put the trend's own
 * fields into a sentence.
 *
 * Pure: no React, no Firebase. scripts/auditTrendPages.ts runs it.
 */

import { FashionTrend, TrendReach, TrendStage } from '../models/fashionTrend';

/** The longest description a search result shows in full. */
export const DESCRIPTION_MAX = 158;

/**
 * The address of a trend: its name, lowercased, in plain letters.
 * "Wide-leg tailoring" -> "wide-leg-tailoring"; "Crème & café" -> "creme-cafe".
 * A name with no usable letters falls back to the trend's id so the page
 * still has an address.
 */
export function trendSlug(trend: Pick<FashionTrend, 'id' | 'name'>): string {
  const plain = (text: string) =>
    text
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/['’]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60)
      .replace(/-+$/g, '');
  return plain(trend.name) || plain(trend.id) || 'trend';
}

/**
 * Every trend on the list with its address. Two trends whose names come out
 * the same keep one address each: the first (the list is freshest first)
 * keeps the plain one, the next gets its id on the end.
 */
export function trendAddresses(trends: FashionTrend[]): Array<{ trend: FashionTrend; slug: string }> {
  const taken = new Set<string>();
  return trends.map(trend => {
    let slug = trendSlug(trend);
    if (taken.has(slug)) {
      const own = `${slug}-${trendSlug({ id: trend.id, name: trend.id })}`.slice(0, 80);
      slug = taken.has(own) ? `${own}-${taken.size}` : own;
    }
    taken.add(slug);
    return { trend, slug };
  });
}

/** The trend at an address, or null when nothing on the current list has it. */
export function trendAtSlug(trends: FashionTrend[], slug: string | undefined): FashionTrend | null {
  const wanted = String(slug || '').toLowerCase();
  if (!wanted) return null;
  return trendAddresses(trends).find(entry => entry.slug === wanted)?.trend ?? null;
}

/** The page's title, as a search result shows it (the site name is added by the navigator). */
export function trendPageTitle(trend: Pick<FashionTrend, 'name'>): string {
  return `${trend.name}: How to Wear It`;
}

/**
 * The page's description: the trend's own summary, cut at a sentence or a
 * word so it is never chopped mid-word.
 */
export function trendPageDescription(trend: Pick<FashionTrend, 'name' | 'summary'>): string {
  const full = `${trend.name}. ${trend.summary}`.replace(/\s+/g, ' ').trim();
  if (full.length <= DESCRIPTION_MAX) return full;
  const cut = full.slice(0, DESCRIPTION_MAX);
  const sentence = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
  if (sentence > 80) return cut.slice(0, sentence + 1);
  return `${cut.slice(0, cut.lastIndexOf(' ')).replace(/[,;:—-]+$/, '')}…`;
}

const STAGE_LINE: Record<TrendStage, string> = {
  emerging: 'Just starting: worn by the people who get there first, not yet everywhere.',
  rising: 'Rising: spreading quickly beyond where it began.',
  peak: 'At its peak: widely worn right now.',
  fading: 'Fading: still around, but past its high point.',
};

// 'regional' is the in-between and says nothing a reader can use next to a
// list of cities, so only the two ends are put into words.
const REACH_LINE: Record<TrendReach, string> = {
  local: 'So far it is a local signal.',
  regional: '',
  global: 'It reads everywhere.',
};

/** Where the trend is in its life, as a sentence. */
export function stageLine(stage: TrendStage): string {
  return STAGE_LINE[stage] || STAGE_LINE.rising;
}

/**
 * Where the trend is worn: its strongest place, the others it names, and how
 * far it has travelled - only what the trend itself records.
 */
export function whereLine(trend: Pick<FashionTrend, 'region' | 'regions' | 'reach'>): string {
  const region = (trend.region || '').trim();
  const others = (trend.regions || []).map(r => r.trim()).filter(r => r && r.toLowerCase() !== region.toLowerCase());
  const list = (names: string[]) =>
    names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  const parts: string[] = [];
  if (region && region.toLowerCase() !== 'global') parts.push(`Strongest in ${region}.`);
  if (others.length) parts.push(`Also worn in ${list(others.slice(0, 5))}.`);
  if (trend.reach) parts.push(REACH_LINE[trend.reach]);
  else if (region.toLowerCase() === 'global') parts.push(REACH_LINE.global);
  return parts.filter(Boolean).join(' ');
}

/** A list of the trend's own words, readable: "suede jacket, fringe bag". Empty when there are none. */
export function wordList(words: string[] | undefined, limit: number = 8): string {
  const seen = new Set<string>();
  const kept: string[] = [];
  (words || []).forEach(word => {
    const clean = String(word || '').trim().toLowerCase();
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    kept.push(clean);
  });
  // A bare word a longer entry already covers ("suede" beside "suede jacket") adds nothing.
  const distinct = kept.filter(word => !kept.some(other => other !== word && other.length > word.length && other.split(/[\s-]+/).includes(word)));
  return distinct.slice(0, limit).join(', ');
}

/** The "what to look for" lines of a trend page, skipping any the trend does not name. */
export function lookForLines(
  trend: Pick<FashionTrend, 'keyGarments' | 'keyAccessories' | 'silhouettes' | 'keyColors'>
): Array<{ label: string; words: string }> {
  return [
    { label: 'The pieces', words: wordList(trend.keyGarments) },
    { label: 'Shoes, bags and finishing', words: wordList(trend.keyAccessories) },
    { label: 'The cut', words: wordList(trend.silhouettes) },
    { label: 'The colours', words: wordList(trend.keyColors) },
  ].filter(line => line.words.length > 0);
}
