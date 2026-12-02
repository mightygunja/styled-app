/**
 * When to ask a member to rate the app.
 *
 * The owner's call (2026-12-02): add the rating prompt. A new app with no
 * ratings is ranked below its rivals in App Store search however good its
 * words are, so ratings are the lever - but only an asked-at-the-right-time
 * rating is a good one. Apple's own sheet is used (it shows at most three
 * times a year per person, and Apple decides whether it shows at all), and
 * the app only requests it when all of this is true:
 *
 *   - the member has had the app for a few days and come back on several
 *     different days - never in a first session, never during the survey or
 *     the walkthrough;
 *   - several things have gone right since the last ask: a look saved, an
 *     outfit built, a piece added to the closet;
 *   - it has been months since the app last asked.
 *
 * Good moments are only COUNTED where they happen. The ask itself waits for
 * the next quiet arrival on Home, so it never lands on top of a success
 * message or in the middle of a task.
 *
 * Pure: no storage, no React Native. scripts/auditRatingPrompt.ts runs it.
 */

export interface RatingState {
  /** When this device first opened Home (ms). */
  firstSeenAt: number;
  /** The different days the app was used, as YYYY-MM-DD, newest last. */
  activeDays: string[];
  /** Things that have gone right since the last ask. */
  goodMoments: number;
  /** Every time the app has requested the sheet (ms). */
  askedAt: number[];
}

export const RATING_RULES = {
  /** Days since first use before the first ask. */
  minDaysSinceFirst: 3,
  /** Different days of use needed. */
  minActiveDays: 3,
  /** Good moments needed since the last ask. */
  minGoodMoments: 3,
  /** Days between asks. */
  minDaysBetweenAsks: 120,
  /** Asks this app will ever make on one device. Apple caps the sheet at three a year as well. */
  maxAsks: 3,
} as const;

const DAY_MS = 24 * 60 * 60 * 1000;
const DAYS_KEPT = 14;

export const NEW_RATING_STATE = (now: number): RatingState => ({ firstSeenAt: now, activeDays: [], goodMoments: 0, askedAt: [] });

/** The local calendar day of a moment. */
export function dayOf(now: number): string {
  const d = new Date(now);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

/** Stored state, made safe: anything missing or odd becomes its empty value. */
export function readRatingState(raw: unknown, now: number): RatingState {
  const value = (raw && typeof raw === 'object' ? raw : {}) as Partial<RatingState>;
  const numbers = (list: unknown): number[] =>
    Array.isArray(list) ? list.filter((n): n is number => typeof n === 'number' && Number.isFinite(n)) : [];
  return {
    firstSeenAt: typeof value.firstSeenAt === 'number' && value.firstSeenAt > 0 ? value.firstSeenAt : now,
    activeDays: Array.isArray(value.activeDays) ? value.activeDays.filter(d => typeof d === 'string').slice(-DAYS_KEPT) : [],
    goodMoments: typeof value.goodMoments === 'number' && value.goodMoments > 0 ? Math.floor(value.goodMoments) : 0,
    askedAt: numbers(value.askedAt),
  };
}

/** The state with today counted as a day of use. */
export function withActiveDay(state: RatingState, now: number): RatingState {
  const today = dayOf(now);
  if (state.activeDays.includes(today)) return state;
  return { ...state, activeDays: [...state.activeDays, today].slice(-DAYS_KEPT) };
}

/** The state with one more thing gone right. */
export function withGoodMoment(state: RatingState): RatingState {
  return { ...state, goodMoments: state.goodMoments + 1 };
}

/** The state after asking: the count starts again, so the next ask is earned afresh. */
export function withAsk(state: RatingState, now: number): RatingState {
  return { ...state, goodMoments: 0, askedAt: [...state.askedAt, now] };
}

/** Whether this is the moment to request Apple's rating sheet. */
export function shouldAskForRating(state: RatingState, now: number): boolean {
  if (state.askedAt.length >= RATING_RULES.maxAsks) return false;
  if (now - state.firstSeenAt < RATING_RULES.minDaysSinceFirst * DAY_MS) return false;
  if (state.activeDays.length < RATING_RULES.minActiveDays) return false;
  if (state.goodMoments < RATING_RULES.minGoodMoments) return false;
  const lastAsk = state.askedAt.length ? Math.max(...state.askedAt) : 0;
  if (lastAsk && now - lastAsk < RATING_RULES.minDaysBetweenAsks * DAY_MS) return false;
  return true;
}
