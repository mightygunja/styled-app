/**
 * The photo that stands for a trend, and how any piece's photo is framed.
 *
 * The owner's rules (2026-12-10):
 *   - the photo comes from the member's own ranked pieces for the trend -
 *     their department, their place, their taste - never a hand-picked
 *     stock image;
 *   - neutral background; front or side view, never the back; one person at
 *     most; the kinds mixed across the screen (a person wearing it, a
 *     product, an accessory) rather than five of one kind;
 *   - a product photo is never cropped: the whole product shows.
 *
 * Whether a photo meets the first group of rules cannot be read off a URL,
 * so only two kinds of photo are ever used as a cover:
 *   - a catalogue or seed photo that was looked at and listed in
 *     data/photoTags.ts;
 *   - a live store listing whose own feed says the photo is the product by
 *     itself (a retailer's product shot: plain ground, whole product).
 * A trend none of whose pieces has such a photo is shown without one.
 *
 * Pure - no Firebase, no React Native - so it can be audited directly.
 */

import { Product } from '../models/product';
import { PHOTO_TAGS, PhotoTag } from '../data/photoTags';

export type CoverKind = 'lifestyle' | 'product' | 'accessory';

/** The Unsplash id inside a stock-photo URL, or null for any other URL. */
function stockPhotoId(url: string | undefined): string | null {
  const match = /^https:\/\/images\.unsplash\.com\/photo-([0-9a-f-]+)/i.exec(url || '');
  return match ? match[1] : null;
}

/** What is known about this piece's photo from having looked at it, or null. */
export function photoTagFor(product: Pick<Product, 'imageUrl'>): PhotoTag | null {
  const id = stockPhotoId(product.imageUrl);
  return id ? PHOTO_TAGS[id] ?? null : null;
}

const FINISHING = new Set(['shoes', 'bags', 'accessories']);

/** The kind of cover this piece's photo would make, or null when it may not be one. */
export function coverKindOf(product: Pick<Product, 'imageUrl' | 'category' | 'photoShows'>): CoverKind | null {
  const tag = photoTagFor(product);
  if (tag) {
    if (tag.shows === 'worn') return 'lifestyle';
    return FINISHING.has(product.category) ? 'accessory' : 'product';
  }
  // A stock photo nobody has looked at is not used, whatever it shows.
  if (stockPhotoId(product.imageUrl)) return null;
  // A store's own photo of the product by itself.
  if (product.photoShows === 'alone') return FINISHING.has(product.category) ? 'accessory' : 'product';
  return null;
}

export interface PhotoFit {
  /**
   * 'whole': the entire photo is shown inside the frame, never cropped; any
   *          part of the frame the photo does not reach is filled with `ground`.
   * 'fill':  the photo fills the frame and is cropped to it, centred on
   *          `focusY`. Only for a photo known to be of a person wearing the
   *          piece - a photo of a product is never cropped.
   */
  mode: 'whole' | 'fill';
  ground: string;
  /** Width / height, when known. */
  ratio?: number;
  /** Where the piece sits in the photo, top (0) to bottom (1). */
  focusY: number;
}

/** A retailer's product shot sits on white far more often than on anything else. */
const STORE_GROUND = '#FFFFFF';
/** The app's sand: the frame for a photo nothing is known about. */
const UNKNOWN_GROUND = '#F2EBE3';

/** Where on a standing figure each kind of piece is. */
function focusFor(category: string): number {
  // Trousers, skirts and shoes: keep everything down to the floor, and let
  // the frame's top edge fall where it falls.
  if (category === 'shoes' || category === 'bottoms') return 1;
  // A dress runs the length of the figure: lose a little from both ends.
  if (category === 'dresses') return 0.45;
  if (category === 'bags' || category === 'accessories') return 0.4;
  // Tops and outerwear: keep the head and shoulders in.
  return 0.15;
}

/**
 * How this piece's photo should be laid into a frame. The default is the
 * safe one: when nothing says the photo is of a person, the whole photo is
 * shown.
 */
export function photoFit(product: Pick<Product, 'imageUrl' | 'category' | 'photoShows'>): PhotoFit {
  const tag = photoTagFor(product);
  if (tag?.shows === 'worn') {
    return { mode: 'fill', ground: tag.ground, ratio: tag.ratio, focusY: focusFor(product.category) };
  }
  if (tag) return { mode: 'whole', ground: tag.ground, ratio: tag.ratio, focusY: 0.5 };
  if (!stockPhotoId(product.imageUrl)) return { mode: 'whole', ground: STORE_GROUND, focusY: 0.5 };
  return { mode: 'whole', ground: UNKNOWN_GROUND, focusY: 0.5 };
}

export interface TrendCover {
  product: Product;
  kind: CoverKind;
}

/** No more than this many covers of one kind on a five-trend screen. */
const KIND_CAP = 2;

/**
 * One cover per trend, or null where no piece of the trend has a photo that
 * may be one.
 *
 * `ranked[i]` is trend i's pieces for this member, best match first. The
 * choice walks that order, so the cover is the member's own best piece
 * that meets the photo rules - subject to two things that make the screen
 * read as a spread rather than a catalogue page:
 *   - the lead trend takes a person wearing the piece when it has one;
 *   - no kind of photo is used more than twice, and no photo twice.
 */
export function chooseCovers(ranked: Product[][]): Array<TrendCover | null> {
  const used = new Set<string>();
  const counts: Record<CoverKind, number> = { lifestyle: 0, product: 0, accessory: 0 };
  return ranked.map((pieces, index) => {
    const candidates = pieces
      .map(product => ({ product, kind: coverKindOf(product) }))
      .filter((c): c is TrendCover => c.kind !== null && !used.has(c.product.imageUrl));
    if (candidates.length === 0) return null;
    const pick =
      (index === 0 ? candidates.find(c => c.kind === 'lifestyle') : undefined) ??
      candidates.find(c => counts[c.kind] < KIND_CAP) ??
      candidates[0];
    used.add(pick.product.imageUrl);
    counts[pick.kind] += 1;
    return pick;
  });
}
