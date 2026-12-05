/**
 * The first-run guide, as data.
 *
 * The owner's call (2026-12-05): a new member is to be led by the hand
 * through the real app - not shown a slideshow about it. So this is not a
 * tour that points at things and says "Next". At each step the screen is
 * dimmed, ONE real control is lit with a ring and an arrow, a short card
 * says what to do, and the member does it: the tap goes through to the real
 * control, the real thing happens, and the guide moves on only when it has.
 *
 * In about two minutes a new member has: picked what today is and seen the
 * look for it, added a first piece to their closet with a photo, asked the
 * stylist a question, and opened the trend report.
 *
 * Three kinds of step:
 *   'do'   - the lit control is live. The step ends when the app reports
 *            that the thing was done (`done`, a signal - see tourSignal in
 *            Tour.tsx), never on a timer and never on a guess.
 *   'show' - the lit control is explained, not used; the card has a button.
 *   'look' - nothing is dimmed and nothing is lit: a small card sits at the
 *            edge of the screen while the member reads or scrolls the real
 *            page, with a button for when they are ready.
 * A step with no target and kind 'show' is a plain centred card (the
 * welcome).
 *
 * Nobody can be trapped: every card can end the guide; a step that asks for
 * a photo can be put off ("Not now"); a lit control that cannot be found on
 * screen turns the step into a small card that blocks nothing; and any 'do'
 * step that has waited a while offers a way past it.
 *
 * Kept as plain data with no app imports so scripts/auditTour.ts can check
 * every step against the app.
 */

export type TourTab = 'Home' | 'Closet' | 'StyleProfile' | 'StylistChat' | 'More';

/** Where the guide can take the member itself, when a step is skipped past. */
export type TourGo = { tab: TourTab } | { screen: 'TrendInsights' };

export interface TourStep {
  id: string;
  kind: 'do' | 'show' | 'look';
  /** Which of the guide's parts this belongs to (1-based); 0 for the welcome and the finish. */
  part: number;
  /** The registered control to light (see tourRef / TourTarget). Null lights nothing. */
  target: string | null;
  title: string;
  /** One or two short sentences. For a 'do' step it says what to tap. */
  body: string;
  /** The card's button, on 'show' and 'look' steps. */
  cta?: string;
  /** 'do' steps: the signal that says the thing was done. */
  done?: string;
  /**
   * 'do' steps: a signal that means the member backed out (closed the
   * screen the step lives on), and the step to return to.
   */
  back?: { on: string; to: string };
  /**
   * A way past this step without doing it. `always` shows it from the start
   * ("Not now" on the steps that ask for a photo); otherwise it appears only
   * after the step has waited a while. `to` names the step to jump to
   * (default: the next one); `go` is where the guide takes the member first.
   */
  skip?: { label: string; always?: boolean; to?: string; go?: TourGo };
  /**
   * A screen that is presented over everything (a native modal) draws its
   * own copy of the overlay; a step that lives there names it.
   */
  host?: 'AddClosetItem';
  /** 'look' steps: which edge the card sits at, clear of what is being read. */
  dock?: 'top' | 'bottom';
}

/** The guide's parts, in order. A card shows "2 OF 4 · YOUR FIRST PIECE". */
export const TOUR_PARTS = ["TODAY'S LOOK", 'YOUR FIRST PIECE', 'YOUR STYLIST', "WHAT'S TRENDING"] as const;

/**
 * Every control the guide can light, by id. A `tab.<Route>` id is registered
 * by the tab bar for each tab; the rest are marked where they are drawn.
 */
export const TOUR_TARGET_IDS = [
  'home.occasions',
  'home.shop',
  'closet.add',
  'closet.first',
  'add.photo',
  'add.save',
  'chat.ask',
  'more.trends',
  'tab.Home',
  'tab.Closet',
  'tab.StyleProfile',
  'tab.StylistChat',
  'tab.More',
] as const;

export type TourTargetId = (typeof TOUR_TARGET_IDS)[number];

const TOUR_TABS: readonly string[] = ['Home', 'Closet', 'StyleProfile', 'StylistChat', 'More'];

/** The screen a control is drawn on: 'tabs' for the tab bar, which every tab shows. */
export function tourTargetScreen(target: string): string {
  if (target.startsWith('tab.')) return 'tabs';
  if (target.startsWith('home.')) return 'Home';
  if (target.startsWith('closet.')) return 'Closet';
  if (target.startsWith('add.')) return 'AddClosetItem';
  if (target.startsWith('chat.')) return 'StylistChat';
  if (target.startsWith('more.')) return 'More';
  return '';
}

/**
 * Whether a control can be seen while `route` is the screen in front. A tab
 * that is not showing keeps its controls mounted - and measurable - behind
 * the one that is, so "it has a size" is not enough: lighting it would put a
 * ring around an empty patch of some other screen.
 */
export function tourTargetShowing(target: string, route: string | undefined): boolean {
  if (!route) return false;
  const screen = tourTargetScreen(target);
  return screen === 'tabs' ? TOUR_TABS.includes(route) : screen === route;
}

/**
 * Every signal the app sends the guide. `at:<Route>` is sent by the
 * navigator whenever the screen in front changes; the rest are sent from
 * the handler where the thing actually happens.
 */
export const TOUR_SIGNALS = [
  'home.occasion',
  'add.photo',
  'add.saved',
  'add.closed',
  'chat.asked',
  'at:Closet',
  'at:AddClosetItem',
  'at:StylistChat',
  'at:More',
  'at:TrendInsights',
] as const;

export type TourSignal = (typeof TOUR_SIGNALS)[number];

export const TOUR_STEPS: TourStep[] = [
  {
    id: 'welcome',
    kind: 'show',
    part: 0,
    target: null,
    title: 'Let me show you around',
    body: 'I point, you tap. Four things, about two minutes: today’s look, your first piece, your stylist, and what is trending.',
    cta: 'Start',
  },

  // ---- 1. Today's look
  {
    id: 'today',
    kind: 'do',
    part: 1,
    target: 'home.occasions',
    title: 'What is today?',
    body: 'Tap what you are dressing for. The look below is rebuilt for it.',
    done: 'home.occasion',
    skip: { label: 'Skip this step' },
  },
  {
    id: 'look',
    kind: 'look',
    part: 1,
    target: null,
    // At the top, so the look itself - further down the page - stays in view.
    dock: 'top',
    title: 'Today’s look',
    body: 'Scroll down: a full outfit for today. With an empty closet it is made of pieces to shop; add your clothes and it is made of yours.',
    cta: 'Next',
  },
  {
    id: 'shop',
    kind: 'show',
    part: 1,
    target: 'home.shop',
    title: 'Shop, ranked for you',
    body: 'The shop is ranked for you: each piece is scored against your closet and your taste, with how many new outfits it unlocks.',
    cta: 'Next',
  },

  // ---- 2. Your first piece
  {
    id: 'closet',
    kind: 'do',
    part: 2,
    target: 'tab.Closet',
    title: 'Now, your own clothes',
    body: 'Everything gets better once the app knows what you own. Tap Closet.',
    done: 'at:Closet',
    skip: { label: 'Skip this step', go: { tab: 'Closet' } },
  },
  {
    id: 'add',
    kind: 'do',
    part: 2,
    target: 'closet.add',
    title: 'Add a piece',
    body: 'Tap + ADD. One piece is enough for now - anything you wear a lot.',
    done: 'at:AddClosetItem',
    skip: { label: 'Not now', always: true, to: 'chat' },
  },
  {
    id: 'photo',
    kind: 'do',
    part: 2,
    target: 'add.photo',
    host: 'AddClosetItem',
    title: 'Take its picture',
    body: 'Tap here, take a photo or pick one you have, then tap Use photo. Laid flat or on a hanger works best.',
    done: 'add.photo',
    back: { on: 'add.closed', to: 'add' },
    skip: { label: 'Not now', always: true, to: 'chat', go: { tab: 'Closet' } },
  },
  {
    id: 'save',
    kind: 'do',
    part: 2,
    target: 'add.save',
    host: 'AddClosetItem',
    title: 'Save it',
    body: 'That is all it needs: the colour and the kind of piece are worked out from the photo. Tap Save to closet.',
    done: 'add.saved',
    back: { on: 'add.closed', to: 'add' },
    skip: { label: 'Not now', always: true, to: 'chat', go: { tab: 'Closet' } },
  },
  {
    id: 'added',
    kind: 'show',
    part: 2,
    target: 'closet.first',
    title: 'It is in your closet',
    body: 'Saved and tagged for you. Five pieces is enough for outfits made from your own clothes.',
    cta: 'Next',
  },

  // ---- 3. Your stylist
  {
    id: 'chat',
    kind: 'do',
    part: 3,
    target: 'tab.StylistChat',
    title: 'Ask your stylist',
    body: 'It knows your closet, your survey answers and the weather. Tap Chat.',
    done: 'at:StylistChat',
    skip: { label: 'Skip this step', go: { tab: 'StylistChat' } },
  },
  {
    id: 'ask',
    kind: 'do',
    part: 3,
    target: 'chat.ask',
    title: 'Ask it something',
    body: 'Tap a question, or type your own and send it: what to wear tonight, what to buy next.',
    done: 'chat.asked',
    skip: { label: 'Skip this step', to: 'more' },
  },
  {
    id: 'answer',
    kind: 'look',
    part: 3,
    target: null,
    dock: 'top',
    title: 'Your stylist is answering',
    body: 'Give it a moment, then read the answer and ask a follow-up if you like. Tap Next when you are ready for the last stop.',
    cta: 'Next',
  },

  // ---- 4. What's trending
  {
    id: 'more',
    kind: 'do',
    part: 4,
    target: 'tab.More',
    title: 'One last stop',
    body: 'What is moving in fashion, fitted to you. Tap More.',
    done: 'at:More',
    skip: { label: 'Skip this step', go: { tab: 'More' } },
  },
  {
    id: 'trends',
    kind: 'do',
    part: 4,
    target: 'more.trends',
    title: 'The Trend Report',
    body: 'What is moving where you live, and the way in from your own closet. Tap it.',
    done: 'at:TrendInsights',
    skip: { label: 'Skip this step', go: { screen: 'TrendInsights' } },
  },

  {
    // The finish blocks nothing: the report that was just opened stays readable.
    id: 'done',
    kind: 'look',
    part: 0,
    target: null,
    dock: 'bottom',
    title: 'You are set',
    body: 'This is your trend report - have a read. Add a few more pieces when you can. You can take this guide again from Settings.',
    cta: 'Done',
  },
];

/** The step with this id, or -1. */
export function tourStepIndex(id: string): number {
  return TOUR_STEPS.findIndex(step => step.id === id);
}
