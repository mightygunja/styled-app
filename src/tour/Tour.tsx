/**
 * The first-run guide: provider, lit controls, signals, and overlay.
 *
 * How it fits together
 *   - A control the guide can light is marked with tourRef(id) (or wrapped
 *     in <TourTarget id>). That only records a ref; it draws nothing and
 *     changes no layout.
 *   - The app tells the guide what has really happened with tourSignal(name)
 *     - a photo was chosen, a piece was saved, a question was asked, a
 *     screen came to the front. Outside a guide a signal does nothing.
 *   - <TourProvider> owns which step is showing. It starts the guide once
 *     for a brand-new account (flagged when the style survey finishes) and
 *     on request from Settings, and moves on when the step's signal arrives.
 *   - <TourOverlay> sits above the navigator. For the current step it
 *     measures the control on screen, dims everything else, puts a pulsing
 *     ring around it and an arrow pointing at it, and shows a short card.
 *
 * Whose tap is it
 *   On a 'do' step the lit area is open: the tap goes through to the real
 *   control and the real thing happens, which is the whole point - the
 *   member is led through the app by doing it. Everything else is dimmed
 *   and takes no taps, so there is only one thing to press. On a 'show'
 *   step the lit control is being explained, not used, so the overlay takes
 *   the tap and simply moves on. On a 'look' step nothing is dimmed at all.
 *
 * A screen presented over everything (the add-a-piece sheet is a native
 * modal, which sits above the app's root view) mounts its own
 * <TourOverlay host="..."> and the steps that live there name that host.
 *
 * It can never trap anyone: every card can end the guide; a control that is
 * missing or off-screen turns the step into a small card that blocks
 * nothing; a 'do' step that has waited a while offers a way past; signing
 * out ends it.
 */

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Platform,
  Pressable,
  StyleProp,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  ViewStyle,
  useWindowDimensions,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { markFirst, markFirstFromSignal } from '../services/firstVisitService';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, fonts, radius, shadow } from '../theme/designSystem';
import {
  CARD_GAP,
  CardPlacement,
  POINTER_GAP,
  POINTER_SIZE,
  RING_RADIUS,
  RING_WIDTH,
  Rect,
  dimPanels,
  dockCard,
  holeFor,
  isHighlightable,
  placeCard,
  pointerFor,
  ringFor,
} from './tourLayout';
import {
  TOUR_PARTS,
  TOUR_STEPS,
  TourGo,
  TourSignal,
  TourStep,
  TourTargetId,
  tourStepIndex,
  tourTargetShowing,
} from './tourSteps';

// ------------------------------------------------------------ target registry

/** The on-screen node for each control the guide can light, while it is mounted. */
const targets = new Map<string, any>();
const refCallbacks = new Map<string, (node: any) => void>();

/**
 * A ref for a control the guide can light:
 *
 *   <TouchableOpacity ref={tourRef('closet.add')} ...>
 *
 * It only remembers the node so the overlay can measure it - no wrapper, no
 * style, no layout change. The same callback is returned for the same id, so
 * React does not detach and reattach it on every render.
 */
export function tourRef(id: TourTargetId): (node: any) => void {
  let callback = refCallbacks.get(id);
  if (!callback) {
    callback = (node: any) => {
      if (node) targets.set(id, node);
      else targets.delete(id);
    };
    refCallbacks.set(id, callback);
  }
  return callback;
}

/**
 * For a group that has no single node to hang a ref on (a row of chips):
 * a plain block View around the children. Use tourRef wherever a control
 * can take a ref directly.
 */
export function TourTarget({
  id,
  style,
  children,
}: {
  id: TourTargetId;
  style?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}) {
  return (
    <View ref={tourRef(id)} collapsable={false} style={style}>
      {children}
    </View>
  );
}

function measure(id: string): Promise<Rect | null> {
  return measureNode(targets.get(id));
}

function measureNode(node: any): Promise<Rect | null> {
  return new Promise(resolve => {
    if (!node || typeof node.measureInWindow !== 'function') {
      resolve(null);
      return;
    }
    try {
      node.measureInWindow((x: number, y: number, width: number, height: number) => {
        resolve([x, y, width, height].every(n => typeof n === 'number' && isFinite(n)) ? { x, y, width, height } : null);
      });
    } catch {
      resolve(null);
    }
  });
}

// -------------------------------------------------------------------- signals

type SignalListener = (name: string) => void;
const signalListeners = new Set<SignalListener>();

/**
 * Tells the guide that something has really happened: call it from the
 * handler where it happens.
 *
 *   tourSignal('add.photo')   // a photo was chosen
 *
 * With no guide running this does nothing at all, so it is safe to call
 * from anywhere, and it can never throw into the caller.
 */
export function tourSignal(name: TourSignal | `at:${string}`): void {
  // The same reports make a new member's first-visit trail (firstVisitTrail.ts):
  // which screens they reached and what they did there. Does nothing for an
  // account past its first two weeks, and cannot throw.
  markFirstFromSignal(name);
  signalListeners.forEach(listener => {
    try {
      listener(name);
    } catch {
      /* the guide is a nicety; never break the thing that just happened */
    }
  });
}

// ---------------------------------------------------------------- persistence

const pendingKey = (uid: string) => `tour:v1:pending:${uid}`;
const doneKey = (uid: string) => `tour:v1:done:${uid}`;

/**
 * Called when a brand-new account finishes the style survey. The flag is
 * stored, not just held in memory, so closing the app on the survey's last
 * screen still gets the guide on the next open.
 */
export async function markTourPending(uid: string | null | undefined): Promise<void> {
  if (!uid) return;
  try {
    await AsyncStorage.setItem(pendingKey(uid), '1');
  } catch {
    /* the guide is a nicety; never block onboarding on it */
  }
}

async function takePending(uid: string): Promise<boolean> {
  try {
    const [pending, done] = await Promise.all([AsyncStorage.getItem(pendingKey(uid)), AsyncStorage.getItem(doneKey(uid))]);
    return !!pending && !done;
  } catch {
    return false;
  }
}

async function markDone(uid: string | null): Promise<void> {
  if (!uid) return;
  try {
    await AsyncStorage.multiSet([[doneKey(uid), new Date().toISOString()]]);
    await AsyncStorage.removeItem(pendingKey(uid));
  } catch {
    /* worst case the guide is offered once more */
  }
}

// -------------------------------------------------------------------- context

/** What the guide needs from navigation; AppNavigator supplies it from its container ref. */
export interface TourNavigator {
  isReady: () => boolean;
  /** Top-level route names currently registered (MainTabs only exists when signed in). */
  routeNames: () => string[];
  /** The name of the screen in front right now. */
  currentRoute: () => string | undefined;
  navigate: (name: string, params?: object) => void;
}

interface TourContextValue {
  /** The step on screen, or null when no guide is running. */
  step: TourStep | null;
  index: number;
  start: () => void;
  /** The card's button on a 'show' or 'look' step. */
  advance: () => void;
  /** The way past a 'do' step without doing it (its `skip`). */
  skipStep: () => void;
  /** Ends the guide. */
  end: () => void;
  /** The name of the screen in front right now. */
  route: () => string | undefined;
}

const TourContext = createContext<TourContextValue>({
  step: null,
  index: -1,
  start: () => undefined,
  advance: () => undefined,
  skipStep: () => undefined,
  end: () => undefined,
  route: () => undefined,
});

export const useTour = () => useContext(TourContext);

/** Runs `effect` each time the guide arrives at `stepId` - e.g. to scroll a row into view. */
export function useTourStepEffect(stepId: string, effect: () => void): void {
  const { step } = useTour();
  const active = step?.id === stepId;
  const latest = useRef(effect);
  latest.current = effect;
  useEffect(() => {
    if (active) latest.current();
  }, [active]);
}

export function TourProvider({
  uid,
  ready,
  navigator,
  children,
}: {
  /** The signed-in user's id, or null. */
  uid: string | null;
  /** True once that user is past the style survey and the main tabs are mounted. */
  ready: boolean;
  navigator: TourNavigator;
  children: React.ReactNode;
}) {
  const [index, setIndexState] = useState(-1);
  // Mirrored in a ref so a signal reads the live step without waiting for a render.
  const indexRef = useRef(-1);
  const setIndex = useCallback((next: number) => {
    indexRef.current = next;
    setIndexState(next);
  }, []);
  const navRef = useRef(navigator);
  navRef.current = navigator;

  const canRun = useCallback(() => {
    const nav = navRef.current;
    return nav.isReady() && nav.routeNames().includes('MainTabs');
  }, []);

  const go = useCallback((where: TourGo | undefined) => {
    if (!where) return;
    if ('tab' in where) navRef.current.navigate('MainTabs', { screen: where.tab });
    else navRef.current.navigate(where.screen);
  }, []);

  const start = useCallback(() => {
    if (!canRun()) return;
    navRef.current.navigate('MainTabs', { screen: 'Home' });
    setIndex(0);
  }, [canRun, setIndex]);

  const end = useCallback(() => {
    // Closed before its last step (first-visit trail).
    if (indexRef.current >= 0) markFirst('guide_closed');
    setIndex(-1);
    markDone(uid);
  }, [uid, setIndex]);

  /** Moves to a step; past the last one the guide is over. */
  const moveTo = useCallback(
    (next: number) => {
      if (!canRun()) {
        setIndex(-1);
        return;
      }
      if (next < 0 || next >= TOUR_STEPS.length) {
        // Walked through to the end (first-visit trail).
        if (next >= TOUR_STEPS.length) markFirst('guide_finished');
        setIndex(-1);
        markDone(uid);
        return;
      }
      setIndex(next);
    },
    [canRun, setIndex, uid]
  );

  // Each step the guide shows goes on the member's first-visit trail, so
  // the admin page can say how far it got with them.
  useEffect(() => {
    const step = TOUR_STEPS[index];
    if (step) markFirst(`guide_step_${step.id}`);
  }, [index]);

  const advance = useCallback(() => {
    const current = indexRef.current;
    if (current < 0) return;
    moveTo(current + 1);
  }, [moveTo]);

  const skipStep = useCallback(() => {
    const current = indexRef.current;
    const step = TOUR_STEPS[current];
    if (!step) return;
    // Decide where the guide lands BEFORE navigating: the navigation sends
    // its own "screen changed" signal, which must not move it a second time.
    const named = step.skip?.to ? tourStepIndex(step.skip.to) : -1;
    const next = named >= 0 ? named : current + 1;
    if (canRun()) go(step.skip?.go);
    moveTo(next);
  }, [canRun, go, moveTo]);

  // What the app reports: the current step's own signal moves the guide on;
  // its "backed out" signal takes it back to where that screen is opened.
  useEffect(() => {
    const listener: SignalListener = name => {
      const current = indexRef.current;
      const step = TOUR_STEPS[current];
      if (!step || step.kind !== 'do') return;
      if (step.done === name) {
        moveTo(current + 1);
      } else if (step.back && step.back.on === name) {
        const to = tourStepIndex(step.back.to);
        if (to >= 0) moveTo(to);
      }
    };
    signalListeners.add(listener);
    return () => {
      signalListeners.delete(listener);
    };
  }, [moveTo]);

  // A step that says "tap Closet" has nothing to wait for when Closet is
  // already in front (the member wandered there during a "look" step):
  // tapping the tab would change nothing, so no signal would ever come.
  useEffect(() => {
    const step = TOUR_STEPS[index];
    if (!step || step.kind !== 'do' || !step.done?.startsWith('at:')) return;
    if (navRef.current.currentRoute() === step.done.slice(3)) moveTo(index + 1);
  }, [index, moveTo]);

  // First run: a new account that has just finished the survey.
  useEffect(() => {
    if (!uid || !ready) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    takePending(uid).then(pending => {
      if (!pending || cancelled) return;
      // Let Home mount, load and fade in before anything is dimmed.
      timer = setTimeout(() => {
        if (!cancelled) start();
      }, 1400);
    });
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [uid, ready, start]);

  // Signing out, or being sent back to the survey, ends a guide in progress.
  useEffect(() => {
    if (!uid || !ready) setIndex(-1);
  }, [uid, ready, setIndex]);

  const route = useCallback(() => navRef.current.currentRoute(), []);

  const value = useMemo<TourContextValue>(
    () => ({ step: index >= 0 ? TOUR_STEPS[index] ?? null : null, index, start, advance, skipStep, end, route }),
    [index, start, advance, skipStep, end, route]
  );

  return <TourContext.Provider value={value}>{children}</TourContext.Provider>;
}

// -------------------------------------------------------------------- overlay

const DIM = 'rgba(28, 28, 28, 0.62)';
const NATIVE_DRIVER = Platform.OS !== 'web';
/** How often the lit control is re-measured, so the ring follows a scroll, a keyboard or a late layout. */
const MEASURE_EVERY_MS = 250;
/** How long a step waits for its control to appear before it stops dimming the screen. */
export const TARGET_WAIT_MS = 1500;
/** How long a 'do' step waits before it offers a way past. */
export const STUCK_AFTER_MS = 9000;

export function TourOverlay({ host }: { host?: TourStep['host'] }) {
  const { step: current, advance, skipStep, end, route } = useTour();
  // Each copy of the overlay draws only the steps that live where it is
  // mounted: the root one everything, a modal screen's copy its own steps.
  const step = current && (current.host ?? null) === (host ?? null) ? current : null;
  const windowSize = useWindowDimensions();
  const insets = useSafeAreaInsets();
  // The overlay's own frame. Controls are measured in window coordinates, so
  // they are converted into the overlay's: at the app root the two are the
  // same, but inside a modal sheet they are not.
  const rootRef = useRef<View | null>(null);
  const [frame, setFrame] = useState<Rect | null>(null);
  const window = frame ? { width: frame.width, height: frame.height } : windowSize;
  const [rect, setRect] = useState<Rect | null>(null);
  const [cardHeight, setCardHeight] = useState(190);
  /** The control has not appeared in time: stop dimming, block nothing. */
  const [missing, setMissing] = useState(false);
  /** The step has waited a while: offer the way past. */
  const [stuck, setStuck] = useState(false);
  const pulse = useRef(new Animated.Value(0)).current;
  const fade = useRef(new Animated.Value(0)).current;

  // Follow the current step's control.
  useEffect(() => {
    setRect(null);
    setMissing(false);
    setStuck(false);
    if (!step) return;
    let cancelled = false;
    const tick = async () => {
      // Only a control on the screen in front counts: a hidden tab's
      // controls are still mounted and still measure.
      const [target, root] = await Promise.all([
        step.target && tourTargetShowing(step.target, route()) ? measure(step.target) : Promise.resolve(null),
        measureNode(rootRef.current),
      ]);
      if (cancelled) return;
      if (root) {
        setFrame(previous =>
          previous &&
          Math.abs(previous.x - root.x) < 1 &&
          Math.abs(previous.y - root.y) < 1 &&
          Math.abs(previous.width - root.width) < 1 &&
          Math.abs(previous.height - root.height) < 1
            ? previous
            : root
        );
      }
      const measured = target && root ? { ...target, x: target.x - root.x, y: target.y - root.y } : target;
      setRect(previous => {
        if (!measured) return null;
        if (
          previous &&
          Math.abs(previous.x - measured.x) < 1 &&
          Math.abs(previous.y - measured.y) < 1 &&
          Math.abs(previous.width - measured.width) < 1 &&
          Math.abs(previous.height - measured.height) < 1
        ) {
          return previous;
        }
        return measured;
      });
    };
    tick();
    const interval = setInterval(tick, MEASURE_EVERY_MS);
    const waitTimer = step.target ? setTimeout(() => !cancelled && setMissing(true), TARGET_WAIT_MS) : undefined;
    const stuckTimer = step.kind === 'do' ? setTimeout(() => !cancelled && setStuck(true), STUCK_AFTER_MS) : undefined;
    return () => {
      cancelled = true;
      clearInterval(interval);
      if (waitTimer) clearTimeout(waitTimer);
      if (stuckTimer) clearTimeout(stuckTimer);
    };
  }, [step?.id, step?.target, step?.kind, route]);

  // The slow pulse on the ring, which the arrow rides.
  useEffect(() => {
    if (!step) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 900, easing: Easing.inOut(Easing.quad), useNativeDriver: NATIVE_DRIVER }),
        Animated.timing(pulse, { toValue: 0, duration: 900, easing: Easing.inOut(Easing.quad), useNativeDriver: NATIVE_DRIVER }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [step?.id, pulse, !!step]);

  // Each step fades in, so a jump between screens does not flash.
  useEffect(() => {
    if (!step) return;
    fade.setValue(0);
    Animated.timing(fade, { toValue: 1, duration: 260, useNativeDriver: NATIVE_DRIVER }).start();
  }, [step?.id, fade, !!step]);

  if (!step) return null;

  const isDo = step.kind === 'do';
  const lit = step.target && isHighlightable(rect, window) ? holeFor(rect, window) : null;
  const ring = lit ? ringFor(lit) : null;
  // What is drawn:
  //   spot  - the control is on screen: dim, ring, card beside it
  //   wait  - the control has not appeared yet: dim only, for a moment
  //   dock  - nothing dimmed, a small card at the edge ('look' steps, and a
  //           'do' step whose control never appeared, so nothing is blocked)
  //   card  - a centred card over a dimmed screen (welcome, finish, and a
  //           'show' step whose control never appeared)
  const mode: 'spot' | 'wait' | 'dock' | 'card' =
    step.kind === 'look'
      ? 'dock'
      : lit
        ? 'spot'
        : !step.target
          ? 'card'
          : !missing
            ? 'wait'
            : isDo
              ? 'dock'
              : 'card';

  const card: CardPlacement =
    mode === 'dock'
      ? dockCard(step.dock ?? 'bottom', window, cardHeight, host ? { top: 0, bottom: 0 } : insets)
      : placeCard(mode === 'spot' ? lit : null, window, cardHeight, isDo ? POINTER_GAP : CARD_GAP);
  const pointer = mode === 'spot' && isDo ? pointerFor(lit, card, cardHeight, window) : null;

  const isLast = TOUR_STEPS[TOUR_STEPS.length - 1].id === step.id;
  const partName = step.part > 0 ? TOUR_PARTS[step.part - 1] : null;
  // The way past a 'do' step: there from the start where the step says so,
  // after a wait otherwise, and always once its control could not be found.
  const showSkipStep = isDo && !!step.skip && (!!step.skip.always || stuck || mode === 'dock');

  return (
    <Animated.View
      ref={rootRef as any}
      style={[StyleSheet.absoluteFill, styles.root, { opacity: fade }]}
      // The overlay itself takes no taps - only what is drawn on it does. On
      // a 'do' step the lit area has nothing drawn over it that takes a tap,
      // so the tap reaches the real control underneath.
      pointerEvents="box-none"
      accessibilityViewIsModal={mode === 'card' || (mode === 'spot' && !isDo)}
    >
      {mode === 'spot' && lit && ring ? (
        <>
          {dimPanels(lit, window).map((panel, i) => (
            <View
              key={i}
              style={[styles.dim, { left: panel.x, top: panel.y, width: panel.width, height: panel.height }]}
            />
          ))}
          {/* The halo breathes outward; the ring itself stays crisp. */}
          <Animated.View
            pointerEvents="none"
            style={[
              styles.halo,
              {
                left: ring.x - 5,
                top: ring.y - 5,
                width: ring.width + 10,
                height: ring.height + 10,
                borderRadius: RING_RADIUS + 5,
                opacity: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.8, 0.1] }),
                // Grows by a fixed few points whatever the control's size - a
                // scale factor would throw a wide row's halo off the screen.
                transform: [
                  { scaleX: pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 1 + 12 / Math.max(40, ring.width)] }) },
                  { scaleY: pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 1 + 12 / Math.max(40, ring.height)] }) },
                ],
              },
            ]}
          />
          {isDo ? (
            // Live: the ring is only drawn; the tap falls through to the app.
            <View
              pointerEvents="none"
              testID="tour-ring"
              style={[
                styles.ring,
                { left: ring.x, top: ring.y, width: ring.width, height: ring.height, borderRadius: RING_RADIUS },
              ]}
            />
          ) : (
            // Explained, not used: the overlay takes the tap and moves on.
            <Pressable
              onPress={advance}
              accessibilityRole="button"
              accessibilityLabel={`${step.title}. ${step.cta ?? 'Next'}`}
              testID="tour-ring"
              style={[
                styles.ring,
                { left: ring.x, top: ring.y, width: ring.width, height: ring.height, borderRadius: RING_RADIUS },
              ]}
            />
          )}
          {pointer && (
            <Animated.View
              pointerEvents="none"
              testID="tour-pointer"
              style={[
                styles.pointer,
                {
                  left: pointer.left,
                  top: pointer.top,
                  // The arrow nods toward the control it points at.
                  transform: [
                    {
                      translateY: pulse.interpolate({
                        inputRange: [0, 1],
                        outputRange: pointer.direction === 'up' ? [5, -1] : [-5, 1],
                      }),
                    },
                  ],
                },
              ]}
            >
              <Ionicons name={pointer.direction === 'up' ? 'arrow-up' : 'arrow-down'} size={POINTER_SIZE} color={colors.bone} />
            </Animated.View>
          )}
        </>
      ) : mode === 'dock' ? null : (
        <View style={[StyleSheet.absoluteFill, styles.dim]} />
      )}

      {mode !== 'wait' && (
        <View
          style={[styles.card, mode === 'dock' && styles.cardDocked, { left: card.left, top: card.top, width: card.width }]}
          onLayout={event => {
            const height = Math.round(event.nativeEvent.layout.height);
            if (Math.abs(height - cardHeight) > 1) setCardHeight(height);
          }}
          accessibilityRole="alert"
          testID="tour-card"
        >
          {partName && (
            <>
              <View style={styles.progress}>
                {TOUR_PARTS.map((_, i) => (
                  <View key={i} style={[styles.progressBar, i < step.part && styles.progressBarOn]} />
                ))}
              </View>
              <Text style={styles.count}>
                {step.part} OF {TOUR_PARTS.length} · {partName}
              </Text>
            </>
          )}
          <Text style={styles.title}>{step.title}</Text>
          <Text style={styles.body}>{step.body}</Text>
          <View style={styles.actions}>
            {isLast ? (
              <View />
            ) : (
              <TouchableOpacity
                onPress={end}
                accessibilityRole="button"
                accessibilityLabel="End the guide"
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              >
                <Text style={styles.skip}>End guide</Text>
              </TouchableOpacity>
            )}
            {isDo ? (
              showSkipStep ? (
                <TouchableOpacity
                  onPress={skipStep}
                  accessibilityRole="button"
                  hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                >
                  <Text style={styles.skipStep}>{step.skip!.label}</Text>
                </TouchableOpacity>
              ) : (
                <View />
              )
            ) : (
              <TouchableOpacity
                style={styles.cta}
                onPress={isLast ? end : advance}
                accessibilityRole="button"
                activeOpacity={0.85}
              >
                <Text style={styles.ctaText}>{step.cta ?? 'Next'}</Text>
              </TouchableOpacity>
            )}
          </View>
        </View>
      )}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  root: { zIndex: 1000, elevation: 1000 },
  dim: { position: 'absolute', backgroundColor: DIM },
  halo: { position: 'absolute', borderWidth: 3, borderColor: colors.bone },
  ring: { position: 'absolute', borderWidth: RING_WIDTH, borderColor: colors.bone },
  pointer: { position: 'absolute', width: POINTER_SIZE, height: POINTER_SIZE, alignItems: 'center', justifyContent: 'center' },
  card: {
    position: 'absolute',
    borderRadius: radius.md,
    backgroundColor: colors.card,
    padding: 18,
    ...shadow.card,
  },
  // With nothing dimmed behind it, the card needs its own edge to stand off the page.
  cardDocked: { borderWidth: 1, borderColor: colors.tobacco },
  progress: { flexDirection: 'row', gap: 4, marginBottom: 10 },
  progressBar: { flex: 1, height: 3, borderRadius: 2, backgroundColor: colors.hair },
  progressBarOn: { backgroundColor: colors.rust },
  count: {
    fontFamily: fonts.sansSemiBold,
    fontSize: 9,
    letterSpacing: 1.6,
    color: colors.tobacco,
    marginBottom: 8,
  },
  title: { fontFamily: fonts.serif, fontSize: 21, lineHeight: 26, color: colors.ink },
  body: { fontFamily: fonts.sans, fontSize: 14, lineHeight: 20, color: colors.inkMuted, marginTop: 6 },
  actions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 16 },
  skip: { fontFamily: fonts.sansMedium, fontSize: 13, color: colors.inkFaint },
  skipStep: { fontFamily: fonts.sansMedium, fontSize: 13, color: colors.tobacco, textDecorationLine: 'underline' },
  cta: { borderRadius: radius.full, backgroundColor: colors.rust, paddingHorizontal: 18, paddingVertical: 10 },
  ctaText: { fontFamily: fonts.sansMedium, fontSize: 14, color: colors.bone },
});
