/**
 * Writes the first-visit trail (see firstVisitTrail.ts for what it is and
 * why): for an account's first two weeks, the first time the member reaches
 * each screen and each step of setting up, and the screen that was in front
 * when the app was last heard from.
 *
 * Like presence (presenceService.ts) it writes only to the member's own
 * users/{uid} document, in the background, and can never get in the way: no
 * call here is awaited by the app, and every failure is swallowed. A step is
 * written once - what has been written is remembered on the device and read
 * back from the server at the start of a session - and steps are gathered
 * for a moment so a burst of them is one write.
 *
 *   users/{uid}.firstSteps    { screen_Closet: <time>, did_add_photo: <time>, ... }
 *   users/{uid}.lastScreen    'Closet'
 *   users/{uid}.lastScreenAt  <time>
 */

import { AppState, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { doc, getDoc, setDoc, serverTimestamp } from 'firebase/firestore';
import { db } from '../config/firebase';
import {
  FIRST_VISIT_MAX_STEPS,
  inFirstVisitWindow,
  screenOfStep,
  stepForSignal,
  stepKey,
} from './firstVisitTrail';

/** Steps are gathered for this long, so a burst of them is one write. */
const GATHER_MS = 2500;
/** The screen in front is written at most this often while the member moves about. */
const SCREEN_EVERY_MS = 15000;
/** How long the start of a session waits to hear what the server already holds. */
const SEED_WAIT_MS = 4000;

const storageKey = (uid: string) => `firstVisit:v1:${uid}`;

interface Session {
  uid: string;
  createdAt: number;
  /** Steps already written, here or on another device. */
  known: Set<string>;
  /** Steps waiting to be written. */
  waiting: Set<string>;
  /** False until `known` has been read back; nothing is written before that. */
  seeded: boolean;
  screen: string | null;
  screenWritten: string | null;
  screenWrittenAt: number;
}

let session: Session | null = null;
/**
 * The screen in front, trail or no trail. A screen that was already showing
 * when the trail started (the app opened straight onto Home) is never
 * reported again, so the trail picks it up from here.
 */
let screenInFront: string | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let listening = false;

const within = <T,>(work: Promise<T>, ms: number): Promise<T | undefined> =>
  new Promise(resolve => {
    const giveUp = setTimeout(() => resolve(undefined), ms);
    work.then(
      value => {
        clearTimeout(giveUp);
        resolve(value);
      },
      () => {
        clearTimeout(giveUp);
        resolve(undefined);
      }
    );
  });

/** Writes what is waiting. `leaving`: the app is going out of view, so the screen is written whatever its age. */
function flush(leaving: boolean = false): void {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  const current = session;
  if (!current || !current.seeded) return;
  if (!inFirstVisitWindow(current.createdAt, Date.now())) {
    session = null;
    return;
  }

  const steps = Array.from(current.waiting).filter(key => !current.known.has(key));
  current.waiting.clear();

  const screenChanged = !!current.screen && current.screen !== current.screenWritten;
  const screenDue = Date.now() - current.screenWrittenAt >= SCREEN_EVERY_MS;
  const writeScreen = !!current.screen && (leaving || (screenChanged && (screenDue || steps.length > 0)));
  if (steps.length === 0 && !writeScreen) {
    // A screen that changed too soon after the last write: written when it is due.
    if (screenChanged) schedule(SCREEN_EVERY_MS - (Date.now() - current.screenWrittenAt));
    return;
  }

  const payload: Record<string, unknown> = {};
  if (steps.length > 0) {
    const firstSteps: Record<string, unknown> = {};
    steps.forEach(key => {
      firstSteps[key] = serverTimestamp();
    });
    payload.firstSteps = firstSteps;
  }
  if (writeScreen) {
    payload.lastScreen = current.screen;
    payload.lastScreenAt = serverTimestamp();
    current.screenWritten = current.screen;
    current.screenWrittenAt = Date.now();
  }
  // Remembered as written straight away: the write is queued by Firestore
  // even when the network is away, and a step must never be sent twice.
  steps.forEach(key => current.known.add(key));
  if (steps.length > 0) {
    AsyncStorage.setItem(storageKey(current.uid), JSON.stringify(Array.from(current.known))).catch(() => {});
  }
  setDoc(doc(db, 'users', current.uid), payload, { merge: true }).catch(() => {
    // The trail is a nicety; never surface a failure to the member.
  });
}

function schedule(ms: number = GATHER_MS): void {
  if (timer) return;
  timer = setTimeout(() => {
    timer = null;
    flush();
  }, Math.max(0, ms));
}

/** Going out of view is the last moment to say where the member was. */
function listenForLeaving(): void {
  if (listening) return;
  listening = true;
  try {
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') flush(true);
      });
    } else {
      AppState.addEventListener('change', state => {
        if (state !== 'active') flush(true);
      });
    }
  } catch {
    /* no such events here: the timed writes still happen */
  }
}

/**
 * Called whenever the signed-in account changes (AuthContext). Starts a
 * trail for an account still inside its first two weeks; for any other
 * account, and for nobody, there is no trail and every call below does
 * nothing.
 */
export function beginFirstVisit(
  user: { uid: string; metadata?: { creationTime?: string | null } } | null | undefined
): void {
  try {
    if (!user) {
      session = null;
      return;
    }
    if (session?.uid === user.uid) return;
    const createdAt = Date.parse(String(user.metadata?.creationTime ?? ''));
    if (!inFirstVisitWindow(createdAt, Date.now())) {
      session = null;
      return;
    }
    const started: Session = {
      uid: user.uid,
      createdAt,
      known: new Set(),
      waiting: new Set(),
      seeded: false,
      screen: null,
      screenWritten: null,
      screenWrittenAt: 0,
    };
    session = started;
    listenForLeaving();

    // What has been written before: on this device, and (a second device, a
    // cleared browser) on the server. Steps noted meanwhile wait for it.
    const onDevice = AsyncStorage.getItem(storageKey(user.uid))
      .then(raw => (raw ? (JSON.parse(raw) as string[]) : []))
      .catch(() => [] as string[]);
    const onServer = within(getDoc(doc(db, 'users', user.uid)), SEED_WAIT_MS).then(snapshot => {
      const data = snapshot?.exists() ? (snapshot.data() as any) : undefined;
      return Object.keys((data?.firstSteps as Record<string, unknown>) ?? {});
    });
    Promise.all([onDevice, onServer])
      .then(([device, server]) => {
        [...device, ...server].forEach(key => typeof key === 'string' && started.known.add(key));
      })
      .catch(() => {})
      .then(() => {
        started.seeded = true;
        if (session !== started) return;
        if (screenInFront) markFirst(`screen_${screenInFront}`);
        if (started.waiting.size > 0 || started.screen) schedule();
      });
  } catch {
    session = null;
  }
}

/** Notes that the member has reached `step`, the first time only. Safe to call from anywhere, always. */
export function markFirst(step: string): void {
  try {
    const key = stepKey(step);
    if (!key) return;
    const screen = screenOfStep(key);
    if (screen) screenInFront = screen;
    const current = session;
    if (!current) return;
    if (screen) current.screen = screen;
    const isNew = !current.known.has(key) && !current.waiting.has(key);
    if (isNew && current.known.size + current.waiting.size < FIRST_VISIT_MAX_STEPS) current.waiting.add(key);
    if (isNew || screen) schedule();
  } catch {
    /* never into the caller */
  }
}

/** The same, for a signal the app already sends the first-run guide (tourSignal). */
export function markFirstFromSignal(signal: string): void {
  const step = stepForSignal(signal);
  if (step) markFirst(step);
}
