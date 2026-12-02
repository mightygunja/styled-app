/**
 * The rating prompt, as it runs on a phone (see ratingPolicy.ts for when).
 *
 *   ratingPrompt.goodMoment()  - call where something went right for the member
 *   ratingPrompt.onHome()      - call when Home comes into view; counts the
 *                                day and, if the moment is right, requests
 *                                Apple's rating sheet
 *
 * Kept on the device (AsyncStorage), not in the account: it is about this
 * install, and Apple's own limit is per device too. Nothing here can throw
 * into a screen - a rating prompt is never worth a broken tap.
 *
 * The web has no rating sheet, so everything is a no-op there.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import * as StoreReview from 'expo-store-review';
import {
  RatingState,
  readRatingState,
  shouldAskForRating,
  withActiveDay,
  withAsk,
  withGoodMoment,
} from './ratingPolicy';

const STORAGE_KEY = '@styled_rating_prompt_v1';

async function load(now: number): Promise<RatingState> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    return readRatingState(raw ? JSON.parse(raw) : null, now);
  } catch {
    return readRatingState(null, now);
  }
}

async function save(state: RatingState): Promise<void> {
  try {
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // A count that could not be written is simply not counted.
  }
}

// One at a time: two quick saves must not both read the same count.
let queue: Promise<void> = Promise.resolve();
function inTurn(work: () => Promise<void>): Promise<void> {
  queue = queue.then(work, work).catch(() => {});
  return queue;
}

export const ratingPrompt = {
  /** Something went right: a look saved, an outfit built, a piece added. */
  goodMoment(): Promise<void> {
    if (Platform.OS === 'web') return Promise.resolve();
    return inTurn(async () => {
      const now = Date.now();
      await save(withGoodMoment(await load(now)));
    });
  },

  /**
   * Home has come into view. Counts today as a day of use and, when the
   * policy says so, requests the rating sheet. Whether the sheet actually
   * appears is Apple's decision; the request is recorded either way so the
   * app does not ask again for months.
   */
  onHome(): Promise<void> {
    if (Platform.OS === 'web') return Promise.resolve();
    return inTurn(async () => {
      const now = Date.now();
      const state = withActiveDay(await load(now), now);
      if (!shouldAskForRating(state, now)) {
        await save(state);
        return;
      }
      const available = (await StoreReview.isAvailableAsync().catch(() => false)) && (await StoreReview.hasAction().catch(() => false));
      if (!available) {
        await save(state);
        return;
      }
      await save(withAsk(state, now));
      await StoreReview.requestReview().catch(() => {});
    });
  },
};
