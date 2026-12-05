/**
 * Geometry for the walkthrough overlay: where the lit "hole" sits, the four
 * dimmed panels around it, and where the card goes so it never covers the
 * control it is describing and never leaves the screen.
 *
 * Pure arithmetic, so scripts/auditTour.ts can run it against phone, tablet
 * and desktop windows with targets in every corner.
 */

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Size {
  width: number;
  height: number;
}

/** Breathing room between a control and the ring around it. */
export const HOLE_PADDING = 6;
/** Gap between the hole and the card. */
export const CARD_GAP = 14;
/** The card never touches the window edge. */
export const EDGE = 16;
export const CARD_MAX_WIDTH = 340;

/** A control taller than this share of the window can never be wholly on screen. */
export const OVERSIZE = 0.8;
/** ...and is lit by the part that shows, when that is at least this share of the window. */
export const OVERSIZE_VISIBLE = 0.4;

/**
 * Whether a measured control can be highlighted: it has a size and sits
 * wholly inside the window. A control scrolled off-screen, hidden behind a
 * keyboard or not laid out yet is not - the card is then shown centred
 * instead of a ring around nothing.
 *
 * One exception: a control too tall to ever fit (the photo box on a wide
 * screen is taller than the window) is lit by the part that shows, as long
 * as that is a good share of the window. holeFor clips it to the window.
 */
export function isHighlightable(rect: Rect | null | undefined, window: Size): rect is Rect {
  if (!rect) return false;
  if (!(rect.width > 2 && rect.height > 2)) return false;
  const insideX = rect.x >= -1 && rect.x + rect.width <= window.width + 1;
  const insideY = rect.y >= -1 && rect.y + rect.height <= window.height + 1;
  if (insideX && insideY) return true;
  if (insideX && rect.height > window.height * OVERSIZE) {
    const showing = Math.min(window.height, rect.y + rect.height) - Math.max(0, rect.y);
    return showing >= window.height * OVERSIZE_VISIBLE;
  }
  return false;
}

/** The ring is drawn just outside the lit area, so the lit area stops short of the window edge. */
export const HOLE_INSET = 4;
/** Thickness of the ring. */
export const RING_WIDTH = 2;

/**
 * The lit area: the control plus padding, kept a few points inside the
 * window so the ring around a full-width control is never cut off.
 */
export function holeFor(target: Rect, window: Size): Rect {
  const x = Math.max(HOLE_INSET, target.x - HOLE_PADDING);
  const y = Math.max(HOLE_INSET, target.y - HOLE_PADDING);
  const right = Math.min(window.width - HOLE_INSET, target.x + target.width + HOLE_PADDING);
  const bottom = Math.min(window.height - HOLE_INSET, target.y + target.height + HOLE_PADDING);
  return { x, y, width: Math.max(0, right - x), height: Math.max(0, bottom - y) };
}

/**
 * Corner radius of the ring. The lit area itself is a plain rectangle (four
 * dim panels leave it clear - the one construction that renders identically
 * on every platform), so the ring keeps a small radius and sits just outside
 * it: the rectangle's corners then stay hidden under the ring's own.
 */
export const RING_RADIUS = 8;

/** The ring's frame: the lit area, grown by the ring's own thickness. */
export function ringFor(hole: Rect): Rect {
  return {
    x: hole.x - RING_WIDTH,
    y: hole.y - RING_WIDTH,
    width: hole.width + RING_WIDTH * 2,
    height: hole.height + RING_WIDTH * 2,
  };
}

/** The four dimmed panels that leave the hole clear: above, below, left, right. */
export function dimPanels(hole: Rect, window: Size): Rect[] {
  return [
    { x: 0, y: 0, width: window.width, height: hole.y },
    { x: 0, y: hole.y + hole.height, width: window.width, height: Math.max(0, window.height - hole.y - hole.height) },
    { x: 0, y: hole.y, width: hole.x, height: hole.height },
    { x: hole.x + hole.width, y: hole.y, width: Math.max(0, window.width - hole.x - hole.width), height: hole.height },
  ];
}

export interface CardPlacement {
  left: number;
  top: number;
  width: number;
  /** Which side of the hole the card sits on; 'center' when there is no hole. */
  side: 'above' | 'below' | 'center';
}

/**
 * Where the card goes. Below the control when there is more room below,
 * above otherwise, centred on it horizontally and then pulled inside the
 * window. With no hole, the middle of the window.
 */
export function placeCard(hole: Rect | null, window: Size, cardHeight: number, gap: number = CARD_GAP): CardPlacement {
  const width = Math.min(CARD_MAX_WIDTH, window.width - EDGE * 2);
  const clampLeft = (left: number) => Math.max(EDGE, Math.min(left, window.width - EDGE - width));
  const clampTop = (top: number) => Math.max(EDGE, Math.min(top, window.height - EDGE - cardHeight));

  if (!hole) {
    return { left: clampLeft((window.width - width) / 2), top: clampTop((window.height - cardHeight) / 2), width, side: 'center' };
  }

  const roomBelow = window.height - (hole.y + hole.height);
  const roomAbove = hole.y;
  const need = cardHeight + gap + EDGE;
  // No room on either side (the control fills the window): the card has to
  // sit on it, and the bottom is the better place - a big control says what
  // it is at its top and middle, and the screen's own header stays readable.
  if (roomBelow < need && roomAbove < need) {
    return {
      left: clampLeft(hole.x + hole.width / 2 - width / 2),
      top: clampTop(window.height),
      width,
      side: 'below',
    };
  }
  const below = roomBelow >= need || roomBelow >= roomAbove;
  const top = below ? hole.y + hole.height + gap : hole.y - gap - cardHeight;
  return {
    left: clampLeft(hole.x + hole.width / 2 - width / 2),
    top: clampTop(top),
    width,
    side: below ? 'below' : 'above',
  };
}

/** The arrow that points at a live control: its size, and the card gap that leaves room for it. */
export const POINTER_SIZE = 24;
export const POINTER_GAP = CARD_GAP + POINTER_SIZE + 8;

export interface PointerPlacement {
  left: number;
  top: number;
  /** Which way the arrow points: at a control above it, or below it. */
  direction: 'up' | 'down';
}

/**
 * Where the arrow goes: in the gap between the card and the lit control, on
 * the control's centre line, pointing at the control. Null when the card is
 * not beside the control (no control, or no room on either side).
 */
export function pointerFor(hole: Rect | null, card: CardPlacement, cardHeight: number, window: Size): PointerPlacement | null {
  if (!hole || card.side === 'center') return null;
  const left = Math.max(EDGE, Math.min(hole.x + hole.width / 2 - POINTER_SIZE / 2, window.width - EDGE - POINTER_SIZE));
  if (card.side === 'below') {
    const top = hole.y + hole.height + 6;
    return top + POINTER_SIZE <= card.top ? { left, top, direction: 'up' } : null;
  }
  const top = hole.y - 6 - POINTER_SIZE;
  return top >= card.top + cardHeight ? { left, top, direction: 'down' } : null;
}

/** Room kept clear at the bottom for the tab bar and the home indicator. */
export const DOCK_CLEAR_BOTTOM = 104;

/**
 * Where a card that blocks nothing sits: against the top or bottom edge,
 * inside the safe area, centred - clear of whatever is being read.
 */
export function dockCard(
  edge: 'top' | 'bottom',
  window: Size,
  cardHeight: number,
  inset: { top: number; bottom: number } = { top: 0, bottom: 0 }
): CardPlacement {
  const width = Math.min(CARD_MAX_WIDTH, window.width - EDGE * 2);
  const left = Math.max(EDGE, (window.width - width) / 2);
  const highest = EDGE + inset.top;
  const lowest = Math.max(highest, window.height - cardHeight - inset.bottom - DOCK_CLEAR_BOTTOM);
  return { left, top: edge === 'top' ? highest : lowest, width, side: 'center' };
}

export function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}
