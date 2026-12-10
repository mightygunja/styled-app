/**
 * First-run guide audit: the steps, what they point at, what moves them on,
 * and the overlay's geometry.
 *
 * The guide leads a new member through the real app: one control is lit, the
 * member taps it, and the guide moves on when the app reports that the thing
 * happened. So this fails when:
 *   - a step lights a control nothing registers, or waits for a signal that
 *     nothing sends (the member would be left staring at a card);
 *   - a step that asks the member to do something has no way past it;
 *   - a step that lives on the add-a-piece sheet could not find its way back
 *     if the sheet is closed, or the sheet does not draw its own overlay;
 *   - the lit control would not receive the tap;
 *   - a card's copy is too long to read at a glance, or does not say what to tap;
 *   - for any window size and any control position, the card leaves the
 *     window, covers the control it describes, the arrow lands on the card or
 *     the control, or the dimmed panels do not cover exactly everything else.
 *
 * Run:  npx tsx scripts/auditTour.ts
 */

import fs from 'fs';
import path from 'path';
import {
  CARD_GAP,
  DOCK_CLEAR_BOTTOM,
  EDGE,
  POINTER_GAP,
  POINTER_SIZE,
  Rect,
  Size,
  dimPanels,
  dockCard,
  holeFor,
  isHighlightable,
  overlaps,
  placeCard,
  pointerFor,
} from '../src/tour/tourLayout';
import {
  TOUR_PARTS,
  TOUR_SIGNALS,
  TOUR_STEPS,
  TOUR_TARGET_IDS,
  tourStepIndex,
  tourTargetScreen,
  tourTargetShowing,
} from '../src/tour/tourSteps';

let failures = 0;
let checks = 0;
const check = (ok: boolean, message: string) => {
  checks += 1;
  if (!ok) {
    failures += 1;
    console.log(`  FAIL  ${message}`);
  }
};

const read = (file: string) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const signals = TOUR_SIGNALS as readonly string[];
const targetIds = TOUR_TARGET_IDS as readonly string[];

// ---- 1. Steps ----
console.log('# Steps');
const first = TOUR_STEPS[0];
const last = TOUR_STEPS[TOUR_STEPS.length - 1];
check(new Set(TOUR_STEPS.map(s => s.id)).size === TOUR_STEPS.length, 'step ids are unique');
check(first.kind === 'show' && first.target === null && first.part === 0, 'the guide opens on a plain welcome card');
check(last.kind !== 'do' && last.part === 0 && !!last.cta, 'the guide closes on a card with a button, not on a task');
const numberWords = ['Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six'];
check(
  first.body.includes(`${numberWords[TOUR_PARTS.length]} things`),
  `the welcome card promises the real number of parts (${TOUR_PARTS.length})`
);
check(TOUR_STEPS.filter(s => s.kind === 'do').length >= 6, 'most of the guide is the member doing things, not reading about them');

TOUR_STEPS.forEach((step, index) => {
  const copy = `${step.title} ${step.body} ${step.cta ?? ''} ${step.skip?.label ?? ''}`;
  check(step.title.length > 0 && step.title.length <= 26, `${step.id}: title fits on one line (${step.title.length} chars)`);
  check(step.body.length >= 30 && step.body.length <= 150, `${step.id}: body is one or two short sentences (${step.body.length} chars)`);
  check(!/click/i.test(copy), `${step.id}: says "tap", not "click" - it is a phone first`);
  if (step.target !== null) check(targetIds.includes(step.target), `${step.id}: target "${step.target}" is a known control`);

  if (step.kind === 'do') {
    check(step.target !== null, `${step.id}: a task lights the control to tap`);
    check(/\bTap\b/.test(step.body), `${step.id}: the card says what to tap`);
    check(!!step.done && signals.includes(step.done), `${step.id}: ends on a signal the app sends (${step.done})`);
    check(!!step.skip && step.skip.label.length > 0 && step.skip.label.length <= 16, `${step.id}: has a way past it, so nobody is trapped`);
    check(!step.cta, `${step.id}: a task has no "Next" button - the tap on the real control is the button`);
    if (step.target?.startsWith('tab.')) {
      const tab = step.target.slice(4);
      check(step.done === `at:${tab}`, `${step.id}: lighting the ${tab} tab ends when ${tab} is in front`);
      check(
        !!step.skip?.go && 'tab' in step.skip.go && step.skip.go.tab === tab,
        `${step.id}: skipping it still takes the member to ${tab}, where the next step is`
      );
    }
  } else {
    check(!!step.cta && step.cta.length <= 20, `${step.id}: has a short button label`);
    check(!step.done && !step.back, `${step.id}: only a task waits for a signal`);
  }
  if (step.kind === 'look') {
    check(step.target === null && !!step.dock, `${step.id}: a "look" card lights nothing and sits at an edge`);
  }
  if (step.skip?.to) {
    check(tourStepIndex(step.skip.to) > index, `${step.id}: skipping jumps forward (to "${step.skip.to}")`);
  }
  if (step.back) {
    check(signals.includes(step.back.on), `${step.id}: its "backed out" signal is one the app sends (${step.back.on})`);
    const to = tourStepIndex(step.back.to);
    check(to >= 0 && to < index, `${step.id}: backing out returns to an earlier step ("${step.back.to}")`);
  }
});

// Parts run in order and every part has a step.
const parts = TOUR_STEPS.filter(s => s.part > 0).map(s => s.part);
check(parts.every((p, i) => i === 0 || p >= parts[i - 1]), 'the parts run in order');
check(
  TOUR_PARTS.every((_, i) => parts.includes(i + 1)) && parts.every(p => p <= TOUR_PARTS.length),
  'every part has steps, and every step belongs to a real part'
);
TOUR_PARTS.forEach(name => check(name.length <= 18 && name === name.toUpperCase(), `part "${name}" is a short label`));

// Steps on the add-a-piece sheet (a native modal, drawn by its own overlay).
const hosted = TOUR_STEPS.filter(s => s.host);
check(hosted.length >= 2 && hosted.every(s => s.host === 'AddClosetItem'), 'the photo and save steps live on the add-a-piece sheet');
hosted.forEach(step => {
  const index = tourStepIndex(step.id);
  check(!!step.back && step.back.on === 'add.closed', `${step.id}: closing the sheet takes the guide back, not into a dead end`);
  check(
    !!step.back && TOUR_STEPS[tourStepIndex(step.back.to)]?.done === 'at:AddClosetItem',
    `${step.id}: it goes back to the step that opens the sheet`
  );
  check(!!step.skip?.always && !!step.skip.go, `${step.id}: "Not now" is offered from the start and closes the sheet`);
  check(index > 0 && (TOUR_STEPS[index - 1].host === step.host || TOUR_STEPS[index - 1].done === 'at:AddClosetItem'), `${step.id}: is reached only once the sheet is open`);
});
const opener = TOUR_STEPS.find(s => s.done === 'at:AddClosetItem');
check(!!opener?.skip?.always, 'the step that asks for a photo can be put off from the start');

// ---- 2. The controls exist in the app ----
console.log('# Controls');
const navigatorSource = read('src/navigation/AppNavigator.tsx');
const tabNames = [...navigatorSource.matchAll(/<Tab\.Screen name="(\w+)"/g)].map(m => m[1]);
check(tabNames.length === 5, `the tab navigator has its five tabs (${tabNames.join(', ')})`);
const tabBar = read('src/navigation/FloatingTabBar.tsx');
check((tabBar.match(/ref=\{tourRef\(`tab\.\$\{route\.name\}`/g) || []).length === 2, 'both tab bar layouts (phone pill, desktop header) register every tab');

const sources: Record<string, string> = {
  'home.filters': 'src/screens/HomeScreen.tsx',
  'home.shop': 'src/screens/HomeScreen.tsx',
  'closet.add': 'src/screens/ClosetScreen.tsx',
  'closet.first': 'src/screens/ClosetScreen.tsx',
  'closet.look': 'src/screens/ClosetScreen.tsx',
  'add.photo': 'src/screens/AddClosetItemScreen.tsx',
  'add.save': 'src/screens/AddClosetItemScreen.tsx',
  'chat.ask': 'src/screens/StylingAssistantScreen.tsx',
  'more.trends': 'src/screens/MoreScreen.tsx',
};
TOUR_TARGET_IDS.forEach(id => {
  if (id.startsWith('tab.')) {
    check(tabNames.includes(id.slice(4)), `${id}: that tab exists`);
  } else {
    const file = sources[id];
    check(!!file && new RegExp(`(tourRef\\('${id}'\\)|TourTarget id="${id}")`).test(read(file)), `${id}: registered in ${file}`);
  }
});
TOUR_STEPS.forEach(step => {
  if (step.host && step.target) {
    check(sources[step.target] === 'src/screens/AddClosetItemScreen.tsx', `${step.id}: its control is on the sheet that draws it`);
    check(tourTargetScreen(step.target) === step.host, `${step.id}: its control is known to live on that sheet`);
  }
});

// A hidden tab keeps its controls mounted and measurable, so a control only
// counts while its own screen is the one in front.
const allRoutes = new Set([...navigatorSource.matchAll(/name(?:="|: ')(\w+)['"]/g)].map(m => m[1]));
TOUR_TARGET_IDS.forEach(id => {
  const screen = tourTargetScreen(id);
  check(screen === 'tabs' || allRoutes.has(screen), `${id}: lives on a real screen (${screen || 'none'})`);
  if (!id.startsWith('tab.')) check(read(sources[id]).length > 0 && sources[id].includes(screen === 'StylistChat' ? 'StylingAssistant' : screen), `${id}: that is the screen that registers it`);
});
check(tourTargetShowing('home.shop', 'Home') && !tourTargetShowing('home.shop', 'Closet'), 'a Home control is lit on Home, never over another tab');
check(tourTargetShowing('tab.Closet', 'More') && !tourTargetShowing('tab.Closet', 'AddClosetItem'), 'the tab bar is lit on any tab, never over a stacked screen');
check(!tourTargetShowing('closet.add', undefined), 'with no screen known, nothing is lit');
check(/tourTargetShowing\(step\.target, route\(\)\) \? measure\(step\.target\)/.test(read('src/tour/Tour.tsx')), 'the overlay asks that question before it measures a control');
check(/navRef\.current\.currentRoute\(\) === step\.done\.slice\(3\)/.test(read('src/tour/Tour.tsx')), 'a "go to this screen" step is passed over when that screen is already in front');
check(/index === 0 \? tourRef\('closet\.first'\)/.test(read('src/screens/ClosetScreen.tsx')), 'the closet marks its first piece (newest first), which is the one just added');
check(/step\?\.id === 'trends'/.test(read('src/screens/MoreScreen.tsx')) && /scrollToStyleSection/.test(read('src/screens/MoreScreen.tsx')), 'More scrolls the Trend Report row into view when the guide reaches it');
check(TOUR_STEPS.some(s => s.id === 'trends' && s.target === 'more.trends'), 'that step still exists under the id More listens for');

// ---- 3. The signals are really sent ----
console.log('# Signals');
const senders: Record<string, string> = {
  'home.filter': 'src/screens/HomeScreen.tsx',
  'closet.look': 'src/screens/ClosetScreen.tsx',
  'add.photo': 'src/screens/AddClosetItemScreen.tsx',
  'add.saved': 'src/screens/AddClosetItemScreen.tsx',
  'add.closed': 'src/screens/AddClosetItemScreen.tsx',
  'chat.asked': 'src/screens/StylingAssistantScreen.tsx',
};
const routeNames = new Set([...navigatorSource.matchAll(/name(?:="|: ')(\w+)['"]/g)].map(m => m[1]));
TOUR_SIGNALS.forEach(signal => {
  check(
    TOUR_STEPS.some(s => s.done === signal || s.back?.on === signal),
    `${signal}: a step listens for it`
  );
  if (signal.startsWith('at:')) {
    check(routeNames.has(signal.slice(3)), `${signal}: that screen exists in the navigator`);
  } else {
    const file = senders[signal];
    check(!!file && read(file).includes(`tourSignal('${signal}')`), `${signal}: sent from ${file}`);
  }
});
check(
  /function onNavigationChange\(\)[\s\S]{0,400}tourSignal\(`at:\$\{name\}`\)/.test(navigatorSource) &&
    /onReady=\{onNavigationChange\}/.test(navigatorSource) &&
    /onStateChange=\{onNavigationChange\}/.test(navigatorSource),
  'the navigator reports every screen change to the guide'
);
const addSource = read('src/screens/AddClosetItemScreen.tsx');
check(
  /navigation\.goBack\(\);[\s\S]{0,200}tourSignal\('add\.saved'\)/.test(addSource),
  '"saved" is reported only after the save succeeded and the sheet is closing'
);
check(/useEffect\(\(\) => \(\) => tourSignal\('add\.closed'\), \[\]\)/.test(addSource), '"closed" is reported when the sheet goes away, however it was closed');
const chatSource = read('src/screens/StylingAssistantScreen.tsx');
check(/if \(!messageText\) return;[\s\S]{0,200}tourSignal\('chat\.asked'\)/.test(chatSource), '"asked" is reported only for a real, non-empty question');

// ---- 4. Wiring ----
console.log('# Wiring');
const tourSource = read('src/tour/Tour.tsx');
check(/markTourPending\(user\?\.uid\)/.test(read('src/screens/OnboardingScreen.tsx')), 'finishing the first-run survey queues the guide');
check(/<TourOverlay \/>/.test(navigatorSource) && /<TourProvider /.test(navigatorSource), 'the navigator mounts the provider and the overlay');
check(/tour\.start/.test(read('src/screens/SettingsScreen.tsx')), 'Settings can replay the guide');
check(
  /name="AddClosetItem"[\s\S]{0,160}presentation: 'modal'/.test(navigatorSource) === /<TourOverlay host="AddClosetItem" \/>/.test(addSource) &&
    /<TourOverlay host="AddClosetItem" \/>/.test(addSource),
  'the add-a-piece sheet is presented over everything, so it draws its own copy of the overlay'
);
check(/navigate\(name, params, \{ pop: true \}\)/.test(navigatorSource), 'the guide goes back to the tabs rather than stacking a second copy of them');
check(/pointerEvents="box-none"/.test(tourSource), 'the overlay itself takes no taps, so the lit control can be pressed');
check(
  /isDo \? \([\s\S]{0,200}<View\s+pointerEvents="none"/.test(tourSource),
  'on a task the ring is only drawn - the tap falls through to the real control'
);
check(/step\.kind !== 'do'\) return;/.test(tourSource), 'a signal can only move a step that is waiting for one');
check(/tourSignal[\s\S]{0,400}catch/.test(tourSource), 'a signal can never throw into the app code that sent it');

// ---- 5. Overlay geometry ----
console.log('# Layout');
const windows: Size[] = [
  { width: 320, height: 568 }, // small phone
  { width: 390, height: 844 }, // phone
  { width: 430, height: 932 }, // large phone
  { width: 820, height: 1180 }, // tablet
  { width: 1440, height: 900 }, // desktop
];
const cardHeights = [150, 190, 240];
let cases = 0;
let pointed = 0;
for (const window of windows) {
  const sizes = [
    { width: 44, height: 44 }, // an icon button
    { width: 72, height: 48 }, // a tab
    { width: window.width - 40, height: 64 }, // a full-width row
    { width: window.width - 40, height: 96 }, // the chips block
    { width: Math.min(window.width - 40, 360), height: 300 }, // the photo box
  ];
  for (const size of sizes) {
    const xs = [0, (window.width - size.width) / 2, window.width - size.width];
    const ys = [0, 60, (window.height - size.height) / 2, window.height - size.height - 28, window.height - size.height];
    for (const x of xs) {
      for (const y of ys) {
        for (const cardHeight of cardHeights) {
          // A task leaves room for the arrow; an explained control does not need it.
          for (const gap of [CARD_GAP, POINTER_GAP]) {
            cases += 1;
            const target: Rect = { x, y, ...size };
            if (!isHighlightable(target, window)) {
              check(false, `a control fully inside a ${window.width}x${window.height} window must be highlightable`);
              continue;
            }
            const hole = holeFor(target, window);
            const card = placeCard(hole, window, cardHeight, gap);
            const cardRect: Rect = { x: card.left, y: card.top, width: card.width, height: cardHeight };
            const where = `${window.width}x${window.height}, control ${Math.round(x)},${Math.round(y)} ${Math.round(size.width)}x${size.height}, card ${cardHeight}, gap ${gap}`;

            const inside =
              cardRect.x >= EDGE - 0.5 &&
              cardRect.y >= EDGE - 0.5 &&
              cardRect.x + cardRect.width <= window.width - EDGE + 0.5 &&
              cardRect.y + cardRect.height <= window.height - EDGE + 0.5;
            if (!inside) check(false, `card leaves the window (${where})`);

            // The card must clear the control whenever either side has room for it.
            const room = Math.max(hole.y, window.height - hole.y - hole.height);
            const fits = room >= cardHeight + gap + EDGE;
            if (fits && overlaps(cardRect, hole)) check(false, `card covers the control it describes (${where})`);

            const panels = dimPanels(hole, window);
            if (panels.some(p => p.width < 0 || p.height < 0)) check(false, `a dim panel has negative size (${where})`);
            if (panels.some(p => p.width > 0 && p.height > 0 && overlaps(p, hole))) check(false, `a dim panel covers the lit control (${where})`);
            const dimArea = panels.reduce((sum, p) => sum + p.width * p.height, 0);
            const expected = window.width * window.height - hole.width * hole.height;
            if (Math.abs(dimArea - expected) > 1) check(false, `the dim panels do not cover exactly everything else (${where})`);

            if (gap === POINTER_GAP) {
              const pointer = pointerFor(hole, card, cardHeight, window);
              if (fits && !pointer) check(false, `there is room for the arrow but none is drawn (${where})`);
              if (pointer) {
                pointed += 1;
                const arrow: Rect = { x: pointer.left, y: pointer.top, width: POINTER_SIZE, height: POINTER_SIZE };
                if (overlaps(arrow, cardRect)) check(false, `the arrow sits on the card (${where})`);
                if (overlaps(arrow, hole)) check(false, `the arrow sits on the control it points at (${where})`);
                if (arrow.x < 0 || arrow.y < 0 || arrow.x + arrow.width > window.width || arrow.y + arrow.height > window.height) {
                  check(false, `the arrow leaves the window (${where})`);
                }
                const pointsAt = pointer.direction === 'up' ? arrow.y >= hole.y + hole.height : arrow.y + arrow.height <= hole.y;
                if (!pointsAt) check(false, `the arrow points away from the control (${where})`);
              }
            }
          }
        }
      }
    }
  }

  // A docked card blocks nothing: it stays inside the window and the safe
  // area, and at the bottom it clears the tab bar.
  for (const cardHeight of cardHeights) {
    for (const inset of [{ top: 0, bottom: 0 }, { top: 59, bottom: 34 }]) {
      const top = dockCard('top', window, cardHeight, inset);
      const bottom = dockCard('bottom', window, cardHeight, inset);
      const where = `${window.width}x${window.height}, card ${cardHeight}, inset ${inset.top}/${inset.bottom}`;
      if (top.top < EDGE + inset.top - 0.5) check(false, `a card docked at the top sits under the status bar (${where})`);
      if (bottom.top + cardHeight > window.height - inset.bottom - DOCK_CLEAR_BOTTOM + 0.5 && bottom.top > top.top) {
        check(false, `a card docked at the bottom covers the tab bar (${where})`);
      }
      for (const card of [top, bottom]) {
        if (card.left < EDGE - 0.5 || card.left + card.width > window.width - EDGE + 0.5) check(false, `a docked card leaves the window sideways (${where})`);
        if (card.top < 0) check(false, `a docked card leaves the window (${where})`);
      }
    }
  }
}
check(cases > 1000, `layout checked across ${cases} window / control / card combinations`);
check(pointed > 300, `the arrow was placed and checked in ${pointed} of them`);

const phone = { width: 390, height: 844 };
check(!isHighlightable(null, phone), 'no measurement is not highlightable');
check(!isHighlightable({ x: 10, y: 900, width: 100, height: 40 }, phone), 'a control scrolled below the window is not highlighted');
check(!isHighlightable({ x: 10, y: -80, width: 100, height: 40 }, phone), 'a control scrolled above the window is not highlighted');
check(!isHighlightable({ x: 10, y: 10, width: 0, height: 0 }, phone), 'a control with no size is not highlighted');
// A control taller than the window (the photo box on a wide screen).
const desktop = { width: 1280, height: 800 };
const tallBox = { x: 220, y: 83, width: 840, height: 1120 };
check(isHighlightable(tallBox, desktop), 'a control too tall for the window is lit by the part that shows');
check(!isHighlightable({ ...tallBox, y: 700 }, desktop), 'but not when only a sliver of it shows');
check(!isHighlightable({ x: 10, y: 700, width: 300, height: 300 }, desktop), 'a control that could fit, but is half off-screen, is not lit');
const tallHole = holeFor(tallBox, desktop);
check(tallHole.y + tallHole.height <= desktop.height && tallHole.height > 600, 'its lit area is clipped to the window');
const tallCard = placeCard(tallHole, desktop, 190, POINTER_GAP);
check(tallCard.top + 190 === desktop.height - EDGE, 'with no room beside it the card sits at the bottom, leaving the top and middle of the control clear');
check(tallCard.top > tallHole.y + tallHole.height / 2, 'so the middle of the control - where the tap goes - stays uncovered');
check(pointerFor(tallHole, tallCard, 190, desktop) === null, 'and no arrow is squeezed in');
const centred = placeCard(null, phone, 190);
check(centred.side === 'center' && Math.abs(centred.left + centred.width / 2 - phone.width / 2) < 1, 'with nothing to highlight the card is centred');
check(pointerFor(null, centred, 190, phone) === null, 'with nothing to point at there is no arrow');
const tabHole = { x: 20, y: 760, width: 70, height: 60 };
const tabCard = placeCard(tabHole, phone, 190, POINTER_GAP);
check(tabCard.side === 'above', 'a control at the bottom (the tab bar) gets its card above');
check(pointerFor(tabHole, tabCard, 190, phone)?.direction === 'down', 'and the arrow points down at it');
const topHole = { x: 20, y: 60, width: 350, height: 90 };
const topCard = placeCard(topHole, phone, 190, POINTER_GAP);
check(topCard.side === 'below', 'a control at the top gets its card below');
check(pointerFor(topHole, topCard, 190, phone)?.direction === 'up', 'and the arrow points up at it');

console.log(`\n${checks} checks.`);
if (failures) {
  console.log(`${failures} failure(s).`);
  process.exit(1);
}
console.log('OK - every task lights a real control, ends on a signal the app really sends, and can be put off; the card and arrow never leave the screen or cover what they point at.');
