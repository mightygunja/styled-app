/**
 * The first-visit trail: what a new member did in their first days, in the
 * order they did it.
 *
 * Admin > Members could say what a member ENDED UP with - survey done or
 * not, how many pieces, how many shop taps - but not how they got there or
 * where they stopped. Fifty of the first fifty-seven accounts finished the
 * survey and never added a piece of clothing, and nothing recorded whether
 * they ever opened the Closet, skipped the guide, or reached the add screen
 * and gave up there.
 *
 * So, for the first FIRST_VISIT_WINDOW_MS of an account's life only, the
 * app notes the FIRST time the member reaches each screen and each step of
 * setting up (firstVisitService.ts writes it; this file is the pure part:
 * what a step is called, and how a trail is read). One timestamp per step,
 * never a count, never what was typed or chosen, and nothing at all once
 * the window has closed.
 *
 * No React, no Firebase: scripts/auditFirstVisit.ts runs this file directly.
 */

/** How long after an account is created its steps are noted. */
export const FIRST_VISIT_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;

/** The most steps one account can have noted - a backstop, far above what the app has. */
export const FIRST_VISIT_MAX_STEPS = 80;

/** Whether an account is still young enough for its steps to be noted. */
export function inFirstVisitWindow(createdAt: number | null | undefined, now: number): boolean {
  if (!createdAt || !Number.isFinite(createdAt)) return false;
  const age = now - createdAt;
  // A device clock a little behind the server's is still "just created".
  return age > -60 * 60 * 1000 && age < FIRST_VISIT_WINDOW_MS;
}

/**
 * A step's name as it is stored: letters, digits and underscores, at most
 * 48 long. Null when nothing usable is left.
 */
export function stepKey(raw: unknown): string | null {
  const key = String(raw ?? '')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48)
    .replace(/_+$/, '');
  return key.length >= 2 ? key : null;
}

/**
 * The step a guide signal stands for (see tourSignal in tour/Tour.tsx):
 * `at:Closet` is the Closet screen coming to the front, everything else is
 * something the member did ("add.photo": a photo was chosen).
 */
export function stepForSignal(signal: string): string | null {
  if (signal.startsWith('at:')) return stepKey(`screen_${signal.slice(3)}`);
  return stepKey(`did_${signal}`);
}

/** The screen a stored step is, or null when the step is not a screen. */
export function screenOfStep(key: string): string | null {
  return key.startsWith('screen_') ? key.slice('screen_'.length) : null;
}

const SCREEN_NAMES: Record<string, string> = {
  Home: 'Trends (Home)',
  Closet: 'Closet',
  Style: 'Style tab',
  Chat: 'Chat tab',
  More: 'More',
  Shop: 'Shop',
  AddClosetItem: 'Add-a-piece screen',
  ClosetItemDetail: 'A piece in the closet',
  StylistChat: 'Stylist chat',
  StylingAssistant: 'Stylist chat',
  TrendInsights: 'Trend report',
  ProductDetail: 'A product page',
  ProfileSurvey: 'Style survey',
  Onboarding: 'Style survey',
  Settings: 'Settings',
  Community: 'Community',
};

const SURVEY_STEPS: Record<string, string> = {
  welcome: 'welcome',
  focus: 'menswear or womenswear',
  body: 'body type',
  words: 'style words',
  occasion: 'occasions',
  budget: 'price mix',
  never: 'never-wear list',
  reveal: 'the reveal',
};

const DONE_NAMES: Record<string, string> = {
  did_home_filter: 'Tapped a filter on Trends',
  did_closet_look: "Switched to Today's look / My closet",
  did_add_photo: 'Chose a photo of a piece',
  did_add_saved: 'Saved a piece to the closet',
  did_add_closed: 'Closed the add-a-piece screen',
  did_chat_asked: 'Asked the stylist a question',
  survey_saved: 'Survey answers saved',
  guide_finished: 'Guide: finished',
  guide_closed: 'Guide: closed early',
};

const spaced = (name: string) => name.replace(/_/g, ' ').replace(/([a-z0-9])([A-Z])/g, '$1 $2');

/** A screen's route name in words ("AddClosetItem" -> "Add-a-piece screen"). */
export function screenName(route: string): string {
  return SCREEN_NAMES[route] ?? spaced(route);
}

/** A stored step in words, for the admin page. Never throws on a step it has not met. */
export function stepLabel(key: string): string {
  if (DONE_NAMES[key]) return DONE_NAMES[key];
  const screen = screenOfStep(key);
  if (screen) return `Opened ${screenName(screen)}`;
  if (key.startsWith('survey_')) {
    const step = key.slice('survey_'.length);
    return `Survey: ${SURVEY_STEPS[step] ?? spaced(step)}`;
  }
  if (key.startsWith('guide_step_')) return `Guide: step "${spaced(key.slice('guide_step_'.length))}"`;
  if (key.startsWith('add_failed_')) return `Saving a piece FAILED (while ${spaced(key.slice('add_failed_'.length))})`;
  if (key.startsWith('did_')) return spaced(key.slice('did_'.length));
  return spaced(key);
}

export interface TrailEntry {
  key: string;
  label: string;
  /** When it first happened (ms). */
  at: number;
  /** How long after the account was created; null when that is not known. */
  sinceJoining: number | null;
}

/** A member's steps in the order they first happened. */
export function trailOf(
  firstSteps: Record<string, number | null | undefined> | null | undefined,
  createdAt: number | null | undefined
): TrailEntry[] {
  return Object.entries(firstSteps ?? {})
    .filter((entry): entry is [string, number] => typeof entry[1] === 'number' && Number.isFinite(entry[1]))
    .sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]))
    .map(([key, at]) => ({
      key,
      label: stepLabel(key),
      at,
      sinceJoining: createdAt ? Math.max(0, at - createdAt) : null,
    }));
}

/** "+40 s", "+3 min", "+2 h", "+3 d": how long after joining. */
export function sinceJoiningLabel(ms: number | null): string {
  if (ms === null) return '';
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `+${seconds} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `+${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `+${hours} h`;
  return `+${Math.round(hours / 24)} d`;
}

/**
 * The stages every new member is meant to pass, in order, each with the
 * steps that prove it was reached. A member is "at" the last stage they
 * reached; the page shows it as where they got to.
 */
export const STAGES: Array<{ id: string; label: string; reached: (keys: Set<string>) => boolean }> = [
  {
    id: 'survey',
    label: 'Started the survey',
    reached: keys => Array.from(keys).some(key => key.startsWith('survey_')) || keys.has('screen_ProfileSurvey'),
  },
  { id: 'surveyDone', label: 'Finished the survey', reached: keys => keys.has('survey_saved') || keys.has('survey_reveal') },
  { id: 'home', label: 'Saw Trends (Home)', reached: keys => keys.has('screen_Home') },
  { id: 'closet', label: 'Opened the Closet', reached: keys => keys.has('screen_Closet') },
  { id: 'add', label: 'Opened the add-a-piece screen', reached: keys => keys.has('screen_AddClosetItem') },
  { id: 'photo', label: 'Chose a photo', reached: keys => keys.has('did_add_photo') },
  { id: 'saved', label: 'Saved a piece', reached: keys => keys.has('did_add_saved') },
];

/** The furthest stage reached (its index in STAGES), or -1 for none. */
export function furthestStage(firstSteps: Record<string, unknown> | null | undefined): number {
  const keys = new Set(Object.keys(firstSteps ?? {}));
  let furthest = -1;
  STAGES.forEach((stage, index) => {
    if (stage.reached(keys)) furthest = index;
  });
  return furthest;
}

/** How the guide went for a member: never shown, how far it got, and how it ended. */
export function guideOutcome(
  firstSteps: Record<string, unknown> | null | undefined,
  stepIds: string[]
): { shown: boolean; reached: number; of: number; lastStep: string | null; ended: 'finished' | 'closed' | 'left' | null } {
  const keys = new Set(Object.keys(firstSteps ?? {}));
  let reached = 0;
  let lastStep: string | null = null;
  stepIds.forEach((id, index) => {
    if (keys.has(`guide_step_${id}`)) {
      reached = index + 1;
      lastStep = id;
    }
  });
  const shown = reached > 0;
  const ended = !shown ? null : keys.has('guide_finished') ? 'finished' : keys.has('guide_closed') ? 'closed' : 'left';
  return { shown, reached, of: stepIds.length, lastStep, ended };
}

/** Whether saving a piece ever failed for this member, and at which step. */
export function saveFailures(firstSteps: Record<string, unknown> | null | undefined): string[] {
  return Object.keys(firstSteps ?? {})
    .filter(key => key.startsWith('add_failed_'))
    .map(key => key.slice('add_failed_'.length));
}

/** Of the members with a trail, how many reached each stage. */
export function stageCounts(
  members: Array<{ firstSteps?: Record<string, unknown> | null }>
): { tracked: number; counts: number[] } {
  const tracked = members.filter(member => Object.keys(member.firstSteps ?? {}).length > 0);
  return {
    tracked: tracked.length,
    counts: STAGES.map(stage => tracked.filter(member => stage.reached(new Set(Object.keys(member.firstSteps ?? {})))).length),
  };
}
