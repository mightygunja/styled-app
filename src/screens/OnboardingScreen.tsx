/**
 * First-run survey.
 *
 * The previous version asked five questions and threw the answers away -
 * component state, one archetype string for the reveal, then discarded.
 * Nothing reached the recommendation engines, so a brand-new user got the
 * same blind suggestions as an empty profile.
 *
 * Every question here now writes into the same PersonalStyleProfile that
 * buildProfileMatchContext feeds to Shop, Explore and the daily outfits:
 *
 *   body type   -> bodyAnalysis (silhouettes, per-category guidance, keywords)
 *   style words -> styleArchetypes
 *   occasions   -> lifestyleWeights
 *   price mix   -> priceMix (the proportions Shop, the starter looks and
 *                  the trend rails are dealt out in - services/priceMix.ts)
 *   never-wears -> avoidRules (a strong steer in every matcher - respected by
 *                  default, crossable only by a named, current trend)
 *
 * That is the point of asking at all: recommendations are personal from
 * minute one, before a single closet item exists. Nothing is asked that the
 * engine does not consume.
 */

import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ImageBackground,
  ScrollView,
  Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import Button from '../components/Button';
import { useAuth } from '../contexts/AuthContext';
import { markTourPending } from '../tour/Tour';
import { markFirst } from '../services/firstVisitService';
import { getCurrentUserId } from '../services/api';
import { styleProfileService } from '../services/firestore';
import {
  BODY_TYPES,
  WOMENS_BODY_TYPES,
  MENS_BODY_TYPES,
  BODY_TYPE_GUIDES,
  STYLE_ARCHETYPES,
  buildBodyAnalysisResult,
  BodyType,
  PersonalStyleProfile,
  WardrobeFocus,
} from '../models/personalStyleProfile';
import { PRICE_MIX_OPTIONS, PriceMix, priceBandExamples } from '../services/priceMix';
import { colors, fonts, radius, type as textType, spacing } from '../theme/designSystem';

type Step = 'welcome' | 'focus' | 'body' | 'words' | 'occasion' | 'budget' | 'never' | 'reveal';
const SURVEY_STEPS: Step[] = ['focus', 'body', 'words', 'occasion', 'budget', 'never'];
/** Where Back goes from each step. Answers are kept in state, so going back loses nothing. */
const PREVIOUS_STEP: Partial<Record<Step, Step>> = {
  focus: 'welcome',
  body: 'focus',
  words: 'body',
  occasion: 'words',
  budget: 'occasion',
  never: 'budget',
  reveal: 'never',
};

/**
 * The first question, because every later question depends on it: which
 * body types to offer, which hard-line options make sense, and which
 * department every recommendation and outbound link should live in.
 */
const FOCUS_OPTIONS: Array<{ key: WardrobeFocus; label: string; line: string }> = [
  { key: 'womens', label: 'Womenswear', line: 'Dresses and skirts included — the full range' },
  { key: 'mens', label: 'Menswear', line: 'Tailoring, denim, knits — menswear cuts and sizing' },
  { key: 'all', label: 'A bit of both', line: 'Show everything; I dress across the aisle' },
];

/** Short, neutral shape descriptors. Factual, not flattering or apologetic. */
const BODY_DESCRIPTORS: Record<BodyType, string> = {
  hourglass: 'Shoulders and hips balanced, waist defined',
  topHourglass: 'Curved, shoulders slightly leading the hips',
  bottomHourglass: 'Curved, hips slightly leading the shoulders',
  pear: 'Hips carry more than shoulders',
  invertedTriangle: 'Shoulders lead, hips narrow',
  rectangle: 'Fairly straight through shoulders, waist and hips',
  apple: 'Middle carries more, legs lead',
  diamond: 'Narrow shoulders and hips, fuller middle',
  mTrapezoid: 'Shoulders broader than the waist, even taper',
  mRectangle: 'Shoulders, chest and waist about the same width',
  mTriangle: 'Waist and hips carry more than the shoulders',
  mOval: 'Middle is the fullest point',
  mInvertedTriangle: 'Broad shoulders and chest, narrow waist',
};

const OCCASIONS = [
  { label: 'Work', line: 'Office days do the heavy lifting', weights: { work: 0.55, casual: 0.2, social: 0.15, travel: 0.1 } },
  { label: 'Social', line: 'Dinners, dates, being seen', weights: { work: 0.15, casual: 0.25, social: 0.45, travel: 0.15 } },
  { label: 'Travel', line: 'Packing and going', weights: { work: 0.15, casual: 0.25, social: 0.15, travel: 0.45 } },
  { label: 'A bit of everything', line: 'No one context dominates', weights: { work: 0.25, casual: 0.35, social: 0.25, travel: 0.15 } },
];

/**
 * Never-wear options, per wardrobe focus. The label is what the user reads;
 * `rule` is the lowercase substring the matchers weigh against product text,
 * so it has to be a word that actually appears in product names and tags.
 */
const WOMENS_NEVER_OPTIONS: Array<{ label: string; rule: string }> = [
  { label: 'Heels', rule: 'heel' },
  { label: 'Skirts', rule: 'skirt' },
  { label: 'Dresses', rule: 'dress' },
  { label: 'Shorts', rule: 'shorts' },
  { label: 'Sleeveless', rule: 'sleeveless' },
  { label: 'Crop tops', rule: 'crop' },
  { label: 'Skinny fits', rule: 'skinny' },
  { label: 'Oversized fits', rule: 'oversized' },
  { label: 'Leather', rule: 'leather' },
  { label: 'Animal print', rule: 'animal print' },
];

const MENS_NEVER_OPTIONS: Array<{ label: string; rule: string }> = [
  { label: 'Shorts', rule: 'shorts' },
  { label: 'Sleeveless', rule: 'sleeveless' },
  { label: 'Skinny fits', rule: 'skinny' },
  { label: 'Oversized fits', rule: 'oversized' },
  { label: 'Turtlenecks', rule: 'turtleneck' },
  { label: 'Loafers', rule: 'loafer' },
  { label: 'Leather', rule: 'leather' },
  { label: 'Animal print', rule: 'animal print' },
];

function neverOptionsFor(focus: WardrobeFocus | null): Array<{ label: string; rule: string }> {
  if (focus === 'mens') return MENS_NEVER_OPTIONS;
  if (focus === 'womens') return WOMENS_NEVER_OPTIONS;
  const seen = new Set<string>();
  return [...WOMENS_NEVER_OPTIONS, ...MENS_NEVER_OPTIONS].filter(o => {
    if (seen.has(o.rule)) return false;
    seen.add(o.rule);
    return true;
  });
}

function bodyTypesFor(focus: WardrobeFocus | null): readonly BodyType[] {
  if (focus === 'mens') return MENS_BODY_TYPES;
  if (focus === 'womens') return WOMENS_BODY_TYPES;
  return BODY_TYPES;
}

const MAX_WORDS = 3;

export default function OnboardingScreen() {
  const { user, isNewUser, clearIsNewUser } = useAuth();
  const navigation = useNavigation();
  // First-run renders this as the whole stack (nothing to go back to);
  // existing users arrive as a pushed modal from the Home prompt. That one
  // bit decides the closing copy and whether completion pops or swaps stacks.
  const presentedAsRoute = navigation.canGoBack();
  const [step, setStep] = useState<Step>('welcome');
  const [focus, setFocus] = useState<WardrobeFocus | null>(null);
  const [bodyType, setBodyType] = useState<BodyType | null>(null);
  const [words, setWords] = useState<string[]>([]);
  const [occasionIndex, setOccasionIndex] = useState<number | null>(null);
  const [priceMix, setPriceMix] = useState<PriceMix | null>(null);
  const [nevers, setNevers] = useState<string[]>([]);
  const [finishing, setFinishing] = useState(false);

  // Each question reached goes on a new member's first-visit trail
  // (firstVisitTrail.ts): which one they stopped at is the thing nobody
  // could see. Only that it was reached - never the answer.
  useEffect(() => {
    markFirst(`survey_${step}`);
  }, [step]);

  // The save fires on entering the reveal so it is usually done before the
  // CTA is tapped; the CTA awaits it so a slow write cannot lose the answers.
  const savePromise = useRef<Promise<void> | null>(null);

  const firstName = (user?.displayName || 'there').split(' ')[0];

  const buildProfile = (): PersonalStyleProfile => ({
    lifestyleWeights: OCCASIONS[occasionIndex ?? 3].weights,
    styleArchetypes: words,
    avoidRules: nevers,
    wardrobeFocus: focus ?? 'all',
    // Colours are absent, not invented - they arrive when the user does the
    // colour analysis. The engines treat a missing palette as "no signal".
    colorProfile: { primary: [], secondary: [], stretch: [] },
    fitPreferences: bodyType
      ? {
          highlight: BODY_TYPE_GUIDES[bodyType].highlight,
          downplay: BODY_TYPE_GUIDES[bodyType].downplay,
        }
      : {},
    guidanceLevel: 'guided',
    ...(priceMix ? { priceMix } : {}),
    ...(bodyType ? { bodyAnalysis: buildBodyAnalysisResult(bodyType, 'quiz') } : {}),
  });

  // saveStyleProfile replaces the whole field, and /survey is reachable by an
  // existing user on web. Merge over what is saved so a retake keeps the
  // colour analysis and any builder edits the survey does not ask about.
  const saveProfile = async () => {
    const userId = getCurrentUserId();
    const existing = await styleProfileService.getStyleProfile(userId);
    const answers = buildProfile();
    const existingColors = existing?.colorProfile;
    const hasColors = !!existingColors && (
      (existingColors.primary?.length ?? 0) +
      (existingColors.secondary?.length ?? 0) +
      (existingColors.stretch?.length ?? 0)
    ) > 0;
    const merged: PersonalStyleProfile = existing
      ? {
          ...existing,
          ...answers,
          colorProfile: hasColors ? existingColors! : answers.colorProfile,
          fitPreferences: { ...(existing.fitPreferences || {}), ...answers.fitPreferences },
        }
      : answers;
    await styleProfileService.saveStyleProfile(userId, merged);
    markFirst('survey_saved');
  };

  const startSave = () => {
    savePromise.current = saveProfile()
      .catch(error => {
        console.error('Error saving onboarding profile:', error);
        // Rethrow so the CTA's await can retry rather than silently losing
        // everything the user just told us.
        throw error;
      });
  };

  const handleFinishSurvey = () => {
    setStep('reveal');
    startSave();
  };

  const handleComplete = async () => {
    setFinishing(true);
    try {
      await (savePromise.current ?? Promise.resolve());
    } catch {
      // One retry, awaited. If Firestore is down twice, proceeding without
      // the profile beats trapping the user on the reveal screen.
      try {
        await saveProfile();
      } catch (error) {
        console.error('Onboarding profile save failed twice, continuing:', error);
        // Still not trapping the user, but not pretending either: the reveal
        // just said the stylist knows their answers.
        Alert.alert(
          "We couldn't save your answers",
          'Check your connection. You can retake the style survey from Home.'
        );
      }
    } finally {
      setFinishing(false);
      if (presentedAsRoute) {
        navigation.goBack();
      } else if (isNewUser) {
        // First run only: the walkthrough opens once the tabs are on screen.
        await markTourPending(user?.uid);
        clearIsNewUser();
      } else {
        // Web edge case: an existing user cold-loads /survey, so this screen
        // is the entire stack and there is no isNewUser flag whose clearing
        // would swap the navigator. Reset to the tabs explicitly.
        (navigation as any).reset({ index: 0, routes: [{ name: 'MainTabs' }] });
      }
    }
  };

  const toggleWord = (key: string) => {
    setWords(current =>
      current.includes(key)
        ? current.filter(w => w !== key)
        : current.length >= MAX_WORDS
          ? current
          : [...current, key]
    );
  };

  const toggleNever = (rule: string) => {
    setNevers(current =>
      current.includes(rule) ? current.filter(r => r !== rule) : [...current, rule]
    );
  };

  /* ---------------- shared chrome ---------------- */

  // The survey only ever moved forward: a mis-tap on the department question
  // was locked in, and an existing user who opened the modal had no way out
  // past the welcome step. Back returns to the previous step with every
  // answer intact; Close is offered only when there is a route to return to.
  // Nothing is written until the reveal, so closing earlier saves nothing.
  const stepHeader = (current: Step) => {
    const previous = PREVIOUS_STEP[current];
    return (
      <View style={styles.stepHeader}>
        {previous ? (
          <TouchableOpacity
            style={styles.stepHeaderBack}
            onPress={() => setStep(previous)}
            disabled={finishing}
            accessibilityRole="button"
            accessibilityLabel="Back to the previous question"
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Ionicons name="chevron-back" size={16} color={colors.inkMuted} />
            <Text style={styles.stepHeaderBackText}>Back</Text>
          </TouchableOpacity>
        ) : (
          <View />
        )}
        {presentedAsRoute && current !== 'reveal' && (
          <TouchableOpacity
            onPress={() => navigation.goBack()}
            accessibilityRole="button"
            accessibilityLabel="Close the survey"
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Ionicons name="close" size={22} color={colors.inkMuted} />
          </TouchableOpacity>
        )}
      </View>
    );
  };

  const progress = (current: Step) => {
    const index = SURVEY_STEPS.indexOf(current);
    return (
      <View style={styles.progressWrap}>
        <View style={styles.progressTrack}>
          <View
            style={[styles.progressFill, { width: `${((index + 1) / SURVEY_STEPS.length) * 100}%` }]}
          />
        </View>
        <Text style={styles.progressLabel}>
          {String(index + 1).padStart(2, '0')} / {String(SURVEY_STEPS.length).padStart(2, '0')}
        </Text>
      </View>
    );
  };

  /* ---------------- steps ---------------- */

  if (step === 'welcome') {
    return (
      <SafeAreaView style={styles.container}>
        <ImageBackground
          // The herringbone texture, not a stock photo - the same cloth the
          // login stage and app icon are made of.
          source={require('../../assets/textures/tailored.png')}
          style={styles.heroBg}
          // react-native-web sizes the image layer to the PNG's intrinsic
          // 560x762 unless told otherwise, leaving a bare strip beside the
          // texture on any container wider than the asset (desktop web).
          imageStyle={{ width: '100%', height: '100%' }}
          resizeMode="cover"
        >
          <View style={styles.heroContent}>
            <Text style={styles.chapterLabel}>33 TRENDS · CHAPTER ONE</Text>
            <Text style={styles.heroTitle}>
              Meet your <Text style={styles.heroTitleAccent}>stylist</Text>.
            </Text>
            <Text style={styles.heroSubtitle}>
              Five questions, so your stylist knows where you're starting from. Then we bring you
              what's actually moving in fashion — and show you how to wear it as you.
            </Text>
          </View>
        </ImageBackground>
        <View style={styles.footer}>
          <Text style={styles.timeLabel}>UNDER TWO MINUTES</Text>
          <Button
            title={`Hi, ${firstName} — let's begin`}
            variant="primary"
            fullWidth
            onPress={() => setStep('focus')}
          />
          {presentedAsRoute && (
            <TouchableOpacity style={styles.notNow} onPress={() => navigation.goBack()}>
              <Text style={styles.notNowText}>Not now</Text>
            </TouchableOpacity>
          )}
        </View>
      </SafeAreaView>
    );
  }

  if (step === 'focus') {
    return (
      <SafeAreaView style={styles.container}>
        <ScrollView contentContainerStyle={styles.surveyContent}>
          {stepHeader('focus')}
          {progress('focus')}
          <Text style={styles.eyebrow}>YOUR WARDROBE</Text>
          <Text style={styles.question}>Whose wardrobe are we dressing?</Text>
          <Text style={styles.questionNote}>
            This decides which cuts, sizes and pieces you'll ever be shown — every
            recommendation and every shopping link stays in your department.
          </Text>
          {FOCUS_OPTIONS.map(option => (
            <TouchableOpacity
              key={option.key}
              style={[styles.option, focus === option.key && styles.optionActive]}
              onPress={() => {
                setFocus(option.key);
                // A change of department invalidates a previously chosen build.
                setBodyType(null);
                // Reachable now that Back exists: hard lines picked under the
                // other department must not be saved invisibly.
                setNevers(current =>
                  current.filter(rule => neverOptionsFor(option.key).some(o => o.rule === rule))
                );
              }}
              activeOpacity={0.85}
            >
              <Text style={[styles.optionTitle, focus === option.key && styles.optionTitleActive]}>
                {option.label}
              </Text>
              <Text style={styles.optionLine}>{option.line}</Text>
            </TouchableOpacity>
          ))}
          <View style={styles.stepFooter}>
            <Button
              title="Continue"
              variant="primary"
              fullWidth
              disabled={focus === null}
              onPress={() => setStep('body')}
            />
          </View>
        </ScrollView>
      </SafeAreaView>
    );
  }

  if (step === 'body') {
    return (
      <SafeAreaView style={styles.container}>
        <ScrollView contentContainerStyle={styles.surveyContent}>
          {stepHeader('body')}
          {progress('body')}
          <Text style={styles.eyebrow}>FIT</Text>
          <Text style={styles.question}>How are you built?</Text>
          <Text style={styles.questionNote}>
            This sets which cuts and silhouettes get recommended. Skip it and nothing is assumed.
          </Text>
          <View style={styles.optionGrid}>
            {bodyTypesFor(focus).map(type => (
              <TouchableOpacity
                key={type}
                style={[styles.option, styles.optionHalf, bodyType === type && styles.optionActive]}
                onPress={() => setBodyType(current => (current === type ? null : type))}
                activeOpacity={0.85}
              >
                <Text style={[styles.optionTitle, bodyType === type && styles.optionTitleActive]}>
                  {BODY_TYPE_GUIDES[type].label}
                </Text>
                <Text style={styles.optionLine}>{BODY_DESCRIPTORS[type]}</Text>
              </TouchableOpacity>
            ))}
          </View>
          <View style={styles.stepFooter}>
            <Button
              title={bodyType ? 'Continue' : 'Skip for now'}
              // Outline, not the filled camel pill: a filled tan button in the
              // Continue slot read as a washed-out Continue. Picking a build
              // now swaps an outline for the solid rust action.
              variant={bodyType ? 'primary' : 'outline'}
              fullWidth
              onPress={() => setStep('words')}
            />
          </View>
        </ScrollView>
      </SafeAreaView>
    );
  }

  if (step === 'words') {
    return (
      <SafeAreaView style={styles.container}>
        <ScrollView contentContainerStyle={styles.surveyContent}>
          {stepHeader('words')}
          {progress('words')}
          <Text style={styles.eyebrow}>TASTE</Text>
          <Text style={styles.question}>Which words sound like your style?</Text>
          <Text style={styles.questionNote}>Pick up to three.</Text>
          <View style={styles.chipWrap}>
            {Object.entries(STYLE_ARCHETYPES).map(([key, archetype]) => {
              const active = words.includes(key);
              return (
                <TouchableOpacity
                  key={key}
                  style={[styles.chip, active && styles.chipActive]}
                  onPress={() => toggleWord(key)}
                  activeOpacity={0.85}
                >
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>
                    {archetype.name}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
          {words.length > 0 && (
            <Text style={styles.selectionEcho}>
              {words
                .map(w => STYLE_ARCHETYPES[w as keyof typeof STYLE_ARCHETYPES]?.description)
                .filter(Boolean)
                .join(' · ')}
            </Text>
          )}
          <View style={styles.stepFooter}>
            <Button
              title="Continue"
              variant="primary"
              fullWidth
              disabled={words.length === 0}
              onPress={() => setStep('occasion')}
            />
          </View>
        </ScrollView>
      </SafeAreaView>
    );
  }

  if (step === 'occasion') {
    return (
      <SafeAreaView style={styles.container}>
        <ScrollView contentContainerStyle={styles.surveyContent}>
          {stepHeader('occasion')}
          {progress('occasion')}
          <Text style={styles.eyebrow}>YOUR WEEK</Text>
          <Text style={styles.question}>Where does your closet work hardest?</Text>
          <Text style={styles.questionNote}>This weights what your daily looks lean toward.</Text>
          {OCCASIONS.map((occasion, index) => (
            <TouchableOpacity
              key={occasion.label}
              style={[styles.option, occasionIndex === index && styles.optionActive]}
              onPress={() => setOccasionIndex(index)}
              activeOpacity={0.85}
            >
              <Text
                style={[styles.optionTitle, occasionIndex === index && styles.optionTitleActive]}
              >
                {occasion.label}
              </Text>
              <Text style={styles.optionLine}>{occasion.line}</Text>
            </TouchableOpacity>
          ))}
          <View style={styles.stepFooter}>
            <Button
              title="Continue"
              variant="primary"
              fullWidth
              disabled={occasionIndex === null}
              onPress={() => setStep('budget')}
            />
          </View>
        </ScrollView>
      </SafeAreaView>
    );
  }

  if (step === 'budget') {
    return (
      <SafeAreaView style={styles.container}>
        <ScrollView contentContainerStyle={styles.surveyContent}>
          {stepHeader('budget')}
          {progress('budget')}
          <Text style={styles.eyebrow}>PRICES</Text>
          <Text style={styles.question}>What mix of prices suits you?</Text>
          <Text style={styles.questionNote}>
            The shop and your first looks are dealt out in this mix. Nothing is hidden, and you can
            change it in the shop at any time. {priceBandExamples()}
          </Text>
          {PRICE_MIX_OPTIONS.map(option => (
            <TouchableOpacity
              key={option.key}
              style={[styles.option, priceMix === option.key && styles.optionActive]}
              onPress={() => setPriceMix(option.key)}
              activeOpacity={0.85}
              accessibilityRole="button"
              accessibilityState={{ selected: priceMix === option.key }}
            >
              <Text style={[styles.optionTitle, priceMix === option.key && styles.optionTitleActive]}>
                {option.label}
              </Text>
              <Text style={styles.optionLine}>{option.line}</Text>
            </TouchableOpacity>
          ))}
          <View style={styles.stepFooter}>
            <Button
              title="Continue"
              variant="primary"
              fullWidth
              disabled={priceMix === null}
              onPress={() => setStep('never')}
            />
          </View>
        </ScrollView>
      </SafeAreaView>
    );
  }

  if (step === 'never') {
    return (
      <SafeAreaView style={styles.container}>
        <ScrollView contentContainerStyle={styles.surveyContent}>
          {stepHeader('never')}
          {progress('never')}
          <Text style={styles.eyebrow}>HARD LINES</Text>
          <Text style={styles.question}>Anything you simply don't wear?</Text>
          <Text style={styles.questionNote}>
            We steer around these by default. Only a genuinely current trend can ask for an
            exception — and it will always say so.
          </Text>
          <View style={styles.chipWrap}>
            {neverOptionsFor(focus).map(option => {
              const active = nevers.includes(option.rule);
              return (
                <TouchableOpacity
                  key={option.rule}
                  style={[styles.chip, active && styles.chipActive]}
                  onPress={() => toggleNever(option.rule)}
                  activeOpacity={0.85}
                >
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>
                    {option.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
          <View style={styles.stepFooter}>
            <Button
              title={nevers.length > 0 ? 'Finish' : 'Nothing off-limits — finish'}
              variant="primary"
              fullWidth
              onPress={handleFinishSurvey}
            />
          </View>
        </ScrollView>
      </SafeAreaView>
    );
  }

  /* ---------------- reveal ---------------- */

  const wordNames = words
    .map(w => STYLE_ARCHETYPES[w as keyof typeof STYLE_ARCHETYPES]?.name)
    .filter(Boolean);

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView contentContainerStyle={styles.surveyContent}>
        {stepHeader('reveal')}
        <Text style={styles.eyebrow}>YOUR STYLIST NOW KNOWS</Text>
        <Text style={styles.revealTitle}>
          {wordNames.length > 0 ? wordNames.join(' · ') : 'Your starting point'}
        </Text>

        <View style={styles.revealList}>
          {focus && (
            <View style={styles.revealRow}>
              <Text style={styles.revealKey}>DRESSING</Text>
              <Text style={[styles.revealValue, styles.revealValueCaps]}>
                {FOCUS_OPTIONS.find(o => o.key === focus)?.label ?? 'Everything'}
              </Text>
            </View>
          )}
          {bodyType && (
            <View style={styles.revealRow}>
              <Text style={styles.revealKey}>CUTS</Text>
              <Text style={[styles.revealValue, styles.revealValueCaps]}>
                {BODY_TYPE_GUIDES[bodyType].recommendedSilhouettes.slice(0, 3).join(', ')}
              </Text>
            </View>
          )}
          {occasionIndex !== null && (
            <View style={styles.revealRow}>
              <Text style={styles.revealKey}>LEANS</Text>
              <Text style={[styles.revealValue, styles.revealValueCaps]}>{OCCASIONS[occasionIndex].label}</Text>
            </View>
          )}
          {priceMix && (
            <View style={styles.revealRow}>
              <Text style={styles.revealKey}>PRICES</Text>
              <Text style={[styles.revealValue, styles.revealValueCaps]}>
                {PRICE_MIX_OPTIONS.find(o => o.key === priceMix)?.label}
              </Text>
            </View>
          )}
          {nevers.length > 0 && (
            <View style={styles.revealRow}>
              <Text style={styles.revealKey}>NEVER</Text>
              <Text style={styles.revealValue}>
                {nevers.length} {nevers.length === 1 ? 'hard line' : 'hard lines'} — steered
                around by default; only a real trend can ask for an exception
              </Text>
            </View>
          )}
        </View>

        <Text style={styles.revealBody}>
          Every recommendation starts from these answers — including which trends we bring you from
          Copenhagen to Seoul, and how far we stretch you. The closet makes it sharper, your hard
          lines are respected by default — crossed only when a trend truly earns it, and always
          said out loud — and colour analysis lives in your Style Profile when you want to go
          deeper.
        </Text>

        <View style={styles.stepFooter}>
          <Button
            title={
              finishing
                ? 'One moment…'
                : presentedAsRoute
                  ? 'Done — style me sharper'
                  // Completion lands on Home (whose first-run block offers
                  // "Add your first pieces"), so the label promises only that.
                  : 'Take me in'
            }
            variant="primary"
            fullWidth
            disabled={finishing}
            onPress={handleComplete}
          />
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bone },

  heroBg: { flex: 1, justifyContent: 'flex-end' },
  heroContent: { padding: spacing.page, paddingBottom: spacing.section },
  chapterLabel: {
    fontFamily: fonts.sansSemiBold,
    fontSize: 10,
    letterSpacing: 1.6,
    color: colors.camel,
    marginBottom: 14,
  },
  heroTitle: { fontFamily: fonts.serif, fontSize: 34, lineHeight: 40, color: colors.bone },
  heroTitleAccent: { fontFamily: fonts.serifItalic, color: colors.camel },
  heroSubtitle: {
    fontFamily: fonts.sans,
    fontSize: 15,
    lineHeight: 22,
    color: colors.bone,
    opacity: 0.85,
    marginTop: 12,
  },
  footer: { padding: spacing.page, paddingTop: spacing.lg },
  timeLabel: { ...textType.eyebrow, marginBottom: 12, textAlign: 'center' },
  notNow: { alignItems: 'center', paddingVertical: 14 },
  notNowText: { fontFamily: fonts.sansMedium, fontSize: 14, color: colors.inkMuted },

  surveyContent: { padding: spacing.page, paddingBottom: 48, flexGrow: 1 },
  stepHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 24,
    marginBottom: spacing.md,
  },
  stepHeaderBack: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  stepHeaderBackText: { fontFamily: fonts.sansMedium, fontSize: 14, color: colors.inkMuted },
  progressWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: spacing.section,
  },
  progressTrack: { flex: 1, height: 2, backgroundColor: colors.hair },
  progressFill: { height: 2, backgroundColor: colors.ink },
  progressLabel: { ...textType.microLabel, fontSize: 9, color: colors.inkFaint },

  eyebrow: { ...textType.eyebrow, marginBottom: 10 },
  // A survey question is a form label with good manners, not a headline.
  // The old 30px serif read as shouting on desktop web - the smaller scale
  // with the same face keeps the editorial voice at a professional volume.
  question: { fontFamily: fonts.serif, fontSize: 24, lineHeight: 30, color: colors.ink },
  questionNote: {
    ...textType.body,
    fontSize: 13,
    lineHeight: 19,
    color: colors.inkMuted,
    marginTop: 6,
    marginBottom: spacing.lg,
  },

  option: {
    backgroundColor: colors.card,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.hair,
    paddingHorizontal: spacing.md,
    paddingVertical: 12,
    marginBottom: 10,
  },
  // Long option lists (body types especially) run two-up so the whole
  // question fits on a screen and the continue button stays in reach -
  // the old single column pushed it far below the fold.
  optionGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
  },
  optionHalf: { width: '48.6%' },
  optionActive: { borderColor: colors.ink, backgroundColor: colors.sand },
  optionTitle: { fontFamily: fonts.sansMedium, fontSize: 14, color: colors.ink },
  optionTitleActive: { fontFamily: fonts.sansSemiBold },
  optionLine: { ...textType.body, fontSize: 11.5, lineHeight: 16, color: colors.inkMuted, marginTop: 3 },

  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    backgroundColor: colors.card,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.hair,
    paddingHorizontal: 16,
    paddingVertical: 11,
  },
  chipActive: { backgroundColor: colors.ink, borderColor: colors.ink },
  chipText: { fontFamily: fonts.sans, fontSize: 14, color: colors.ink },
  chipTextActive: { fontFamily: fonts.sansMedium, color: colors.white },
  selectionEcho: { ...textType.meta, fontSize: 12, lineHeight: 18, marginTop: spacing.md },

  // Anchored under a hairline so the action reads as part of the form, not
  // an afterthought floating below it.
  stepFooter: {
    marginTop: 'auto',
    paddingTop: spacing.lg,
    borderTopWidth: 1,
    borderTopColor: colors.hair,
  },

  revealTitle: { fontFamily: fonts.serif, fontSize: 26, lineHeight: 32, color: colors.ink },
  revealList: { marginTop: spacing.lg },
  revealRow: {
    flexDirection: 'row',
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.hair,
  },
  revealKey: {
    ...textType.microLabel,
    fontSize: 9,
    color: colors.tobacco,
    width: 56,
    marginTop: 3,
  },
  revealValue: {
    flex: 1,
    ...textType.body,
    fontSize: 14,
    color: colors.ink,
  },
  // Short list values only; a sentence would be title-cased word by word.
  revealValueCaps: { textTransform: 'capitalize' },
  revealBody: { ...textType.body, color: colors.inkMuted, marginTop: spacing.lg, lineHeight: 22 },
});
