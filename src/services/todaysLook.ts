/**
 * Today's look - the parts shared by the two places that show it.
 *
 * The look built from the member's own clothes used to be Home's main
 * content. Home now leads with trends (owner's call, 2026-12-10), and the
 * look lives in the Closet tab (components/TodaysLook.tsx), with a small
 * card on Home that opens it. Both read the closet the same way, so the
 * reading is done here once: which fields a garment carries into the outfit
 * engine, which pieces are wearable given the member's avoid rules, and how
 * an engine outfit becomes the shape the screens draw.
 */

import { Item } from '../types';
import { FashionTrend, itemMatchesTrend } from '../models/fashionTrend';
import { OutfitRecommendation, OccasionType } from './recommendationEngine';
import { dailyOutfitService, DailyOutfit, OccasionKey } from './dailyOutfitService';
import { ProfileMatchContext } from './profileMatchContext';
import { profileSignature } from './profileEvents';
import { getPublishedTrends } from './trendService';
import { CurrentWeather } from './weatherService';

export const OCCASION_OPTIONS: { label: string; value: OccasionType }[] = [
  { label: 'Work', value: 'work' },
  { label: 'Date', value: 'date' },
  { label: 'Weekend', value: 'casual' },
  { label: 'Travel', value: 'travel' },
  { label: 'Event', value: 'party' },
];

/** A closet row as the outfit engine reads it. */
export function toLookItems(rows: any[]): Item[] {
  return (rows || []).map((item: any) => ({
    id: item.id,
    name: item.name || 'Item',
    imageUrl: item.imageUrl,
    category: item.category,
    color: item.color,
    brand: item.brand,
    price: item.price || 0,
    wornCount: item.wornCount,
    lastWornDate: item.lastWornDate,
    purchaseDate: item.purchaseDate,
    createdAt: item.createdAt,
    tags: item.tags,
    seasons: item.seasons,
    style: item.style,
    occasion: item.occasion,
    // Carried through so formality can be read off real garment
    // attributes rather than inferred from keyword regexes.
    subcategory: item.subcategory,
    pattern: item.pattern,
    fabricTexture: item.fabricTexture,
    fitType: item.fitType,
    // Lets a piece chosen on the revive list lead today's outfits.
    reviveUntil: item.reviveUntil,
  }));
}

/**
 * The pieces today's looks may be built from.
 *
 * Avoid rules are a strong preference for owned clothes, not a veto: "I
 * don't wear skirts" still steers the daily looks away from the one skirt
 * in the closet - unless that piece anchors a genuinely current trend, in
 * which case trend seeps through and the look can invite a rethink.
 */
export async function wearableItems(items: Item[], avoidRules: string[]): Promise<Item[]> {
  if (avoidRules.length === 0) return items;
  // Only consulted to decide whether a garment the member asked to avoid
  // nonetheless anchors a live trend. With no avoid rules nothing reads it.
  let activeTrends: FashionTrend[] = [];
  try {
    activeTrends = await getPublishedTrends();
  } catch {}
  const anchorsCurrentTrend = (item: Item) =>
    activeTrends.some(t => {
      if (t.stage === 'fading') return false;
      const match = itemMatchesTrend(t, item);
      return match === 'garment' || match === 'silhouette';
    });
  return items.filter(item => {
    const haystack = [item.name, item.subcategory, item.category, ...(item.tags || [])].join(' ').toLowerCase();
    const hitsRule = avoidRules.some(rule => haystack.includes(rule.toLowerCase()));
    return !hitsRule || anchorsCurrentTrend(item);
  });
}

/** How many tops, bottoms and dresses there are: under three, no look can be composed. */
export function coreCount(items: Item[]): number {
  return items.filter(i => ['tops', 'bottoms', 'dresses'].includes((i.category || '').toLowerCase())).length;
}

/** The fewest core pieces a closet needs before looks are built from it. */
export const CORE_PIECES_NEEDED = 3;

/**
 * Adapts the day's looks to the shape the screens render.
 *
 * The old recommendationEngine produced four "variants" that all called the
 * same deterministic item picker with the same arguments, so they were the
 * same garments under different headlines - which is why swapping cycled the
 * same clothes. dailyOutfitService scores pairs jointly and diversifies the
 * set, so the looks are actually different from one another.
 */
export function toRecommendations(
  outfits: DailyOutfit[],
  items: Item[],
  occasionValue: OccasionType
): OutfitRecommendation[] {
  const ownsShoes = items.some(i => (i.category || '').toLowerCase() === 'shoes');

  return outfits.map(outfit => ({
    id: outfit.id,
    title: outfit.title,
    description: outfit.note,
    occasion: occasionValue,
    items: outfit.items,
    suitabilityScore: Math.round(Math.max(0, Math.min(100, outfit.score))),
    // The model's sentence leads; the countable pairing reasons back it up.
    reasoning: [outfit.note, ...outfit.reasons].filter(Boolean),
    weatherSuitable: true,
    styleMatch: 0,
    missingPieces:
      !ownsShoes && !outfit.items.some(i => (i.category || '').toLowerCase() === 'shoes') ? ['shoes'] : [],
    tags: [occasionValue],
  }));
}

export interface LookTeaser {
  title: string;
  items: Item[];
}

/**
 * The first look for the first occasion, for Home's small card. Null when
 * the closet cannot make a look yet - Home then offers the way to add
 * pieces instead of a look made of somebody else's clothes.
 *
 * Composed on the device from the same cached pools the Closet tab uses, so
 * the card and the full view show the same outfit.
 */
export async function todaysLookTeaser(
  items: Item[],
  matchContext: ProfileMatchContext | undefined,
  weather: CurrentWeather | null
): Promise<LookTeaser | null> {
  const wearable = await wearableItems(items, matchContext?.avoidRules ?? []);
  if (coreCount(wearable) < CORE_PIECES_NEEDED) return null;
  const loaded = await dailyOutfitService.loadOutfitPools(wearable, {
    weather: weather ? { condition: weather.condition, temperature: weather.temperature } : undefined,
    profileSignature: profileSignature(matchContext),
  });
  const key: OccasionKey = 'work';
  const outfits = dailyOutfitService.composeOutfits(loaded.pools[key] || [], key, loaded.copy[key]);
  const first = outfits[0];
  if (!first || first.items.length === 0) return null;
  return { title: first.title, items: first.items };
}
