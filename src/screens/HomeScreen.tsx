/**
 * Home: the member's week in trends.
 *
 * The owner's direction (2026-12-10): Home leads with what is moving in
 * fashion, chosen for this member - their survey answers, their department,
 * where they live, today's weather, and the ranking the Trend Report already
 * uses - shown with colour and photography instead of a closet look. The
 * look built from their own clothes lives in the Closet tab now
 * (components/TodaysLook.tsx); Home keeps one card that opens it.
 *
 * What is on the screen, top to bottom:
 *   - the brand wordmark, Shop and Community;
 *   - where and in what weather the list was ranked for;
 *   - four ways to cut the list: for you, rising, near you, under $100;
 *   - the lead trend as a full block: its photo, three of its pieces, the
 *     way to all of them;
 *   - the next four as compact rows, one colour each;
 *   - today's look from the closet, or the way to add a first piece.
 *
 * Nothing here is ranked or illustrated by hand. The order is
 * trendRemixService's, the same list the Trend Report shows; each trend's
 * pieces are the member's own rail (real products from the live feed when
 * it has them, the curated pieces otherwise); and each trend's photo is the
 * member's best piece whose photo meets the photo rules
 * (services/trendCover.ts). A trend with no such photo is shown without one.
 */

import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  RefreshControl,
  ActivityIndicator,
} from 'react-native';
// react-native-safe-area-context, not the core SafeAreaView, which is
// deprecated and warns on every render.
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation, useFocusEffect } from '@react-navigation/native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { RootStackParamList } from '../navigation/types';
import { Item } from '../types';
import { Product } from '../models/product';
import { closetAPI, getCurrentUserId } from '../services/api';
import { invalidateUserDataCaches } from '../services/firestore';
import { WardrobeFocus } from '../models/personalStyleProfile';
import { buildProfileMatchContext, saveWardrobeFocus, ProfileMatchContext } from '../services/profileMatchContext';
import { homePrompts, profileKnowledge } from '../services/profilePrompts';
import { openAtStore } from '../services/openAtStore';
import { getCurrentWeather, CurrentWeather } from '../services/weatherService';
import { getStyleLocation } from '../services/styleLocationService';
import { LocaleProfile, resolveLocaleProfile } from '../services/localeProfile';
import { trendRemixService, TrendRemix } from '../services/trendRemixService';
import { piecesForTrend } from '../services/trendLooks';
import { trendAnchors } from '../services/trendSeeds';
import { liveTrendPieces } from '../services/affiliateNetwork';
import { composeLiveRail, mergeRail } from '../services/trendLiveRail';
import { scoreAndRankProducts } from '../services/marketplaceMatchingService';
import { arrangeByPriceMix } from '../services/priceMix';
import { isStandIn } from '../services/shopShelf';
import { chooseCovers, TrendCover } from '../services/trendCover';
import { toLookItems, todaysLookTeaser, LookTeaser } from '../services/todaysLook';
import { shopperSignals } from '../services/shopperSignals';
import { TourTarget, tourRef, tourSignal } from '../tour/Tour';
import Toast from '../components/Toast';
import Chip from '../components/Chip';
import BrandWordmark from '../components/BrandWordmark';
import PiecePhoto from '../components/PiecePhoto';
import { useToast } from '../hooks/useToast';
import { useProfileRevisionReload } from '../hooks/useProfileRevisionReload';
import { colors, fonts, radius, type as textType } from '../theme/designSystem';
import { trendBlockColors } from '../theme/trendColors';
import { useIsDesktopWeb } from '../theme/responsive';
import { ratingPrompt } from '../services/ratingPrompt';

type NavigationProp = NativeStackNavigationProp<RootStackParamList>;

/** "Not now" on the survey prompt is permanent. An offer that nags is not an offer. */
const PROFILE_PROMPT_DISMISSED_KEY = 'profilePrompt:dismissed';

/** How many trends Home shows at once. The Trend Report has the rest. */
const SHOWN = 5;
/** Pieces kept per trend: the lead block shows three, "under $100" may need to look further. */
const RAIL_LIMIT = 10;
/** Trends whose pieces are looked up live: enough to cover every filter's first five. */
const LIVE_TRENDS = 8;
/** Key pieces per trend looked up live (the Trend Report asks for the same two, so the answer is shared). */
const LIVE_PIECES_PER_TREND = 2;
/** Times Home asks again for trend pieces the server had not reached yet. */
const LIVE_RAIL_ROUNDS = 4;
/** The price line of the "Under $100" filter. */
const UNDER = 100;

type TrendFilter = 'foryou' | 'rising' | 'near' | 'under';

const FILTERS: Array<{ key: TrendFilter; label: string }> = [
  { key: 'foryou', label: 'For you' },
  { key: 'rising', label: 'Rising' },
  { key: 'near', label: 'Near you' },
  { key: 'under', label: `Under $${UNDER}` },
];

const COUNT_WORDS = ['no', 'one', 'two', 'three', 'four', 'five'];

/** "Naperville · 34° and cold" - only ever from a real reading. */
function placeLine(weather: CurrentWeather): string {
  const sky: Record<CurrentWeather['condition'], string> = {
    sunny: 'sunny',
    cloudy: 'cloudy',
    rainy: 'raining',
    snowy: 'snowing',
    cold: 'cold',
    hot: 'hot',
  };
  const reading = `${weather.temperature}° and ${sky[weather.condition]}`;
  return weather.city ? `${weather.city} · ${reading}` : reading;
}

/** What one trend block draws, worked out once per render pass. */
interface TrendCard {
  remix: TrendRemix;
  /** The member's pieces for the trend under the current filter. */
  rail: Product[];
  cover: TrendCover | null;
  color: string;
  /** The one line under the trend's name: why it is on this member's list. */
  why: string;
}

/**
 * Why each trend is on the list, one line per trend. What the member already
 * owns of it comes first. After that: how it fits their style, then where it
 * is strong, then the trend's own summary - skipping any line an earlier
 * trend on the screen has already used, so five trends do not all say the
 * same sentence (in one city, every trend can share the same place note).
 */
function whyLines(remixes: TrendRemix[]): string[] {
  const said = new Set<string>();
  return remixes.map(remix => {
    const owned = remix.anchors.length;
    if (owned > 0) return `You already own ${owned === 1 ? 'a piece' : `${COUNT_WORDS[owned] ?? owned} pieces`} of it`;
    const options = [remix.matchReasons[0], remix.localeNote, remix.gapLine, remix.trend.summary].filter(
      (line): line is string => !!line
    );
    const line = options.find(option => !said.has(option)) ?? options[0] ?? '';
    said.add(line);
    return line;
  });
}

export default function HomeScreen() {
  const navigation = useNavigation<NavigationProp>();
  const isDesktop = useIsDesktopWeb();
  const [loading, setLoading] = useState(true);
  // The shell (wordmark, heading, filters) is released as soon as the closet
  // and the weather land; the ranked list fills in under it.
  const [ranking, setRanking] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  // Null until a real reading lands - the heading says nothing about weather
  // rather than asserting invented conditions.
  const [weather, setWeather] = useState<CurrentWeather | null>(null);
  const [remixes, setRemixes] = useState<TrendRemix[]>([]);
  // Real products for each trend's key pieces, by trend id. Empty until the
  // live feed answers (and whenever it is off): the curated pieces show then.
  const [liveRails, setLiveRails] = useState<Map<string, Product[]>>(new Map());
  const [localeProfile, setLocaleProfile] = useState<LocaleProfile | undefined>(undefined);
  const [profile, setProfile] = useState<ProfileMatchContext | undefined>(undefined);
  const [closetItems, setClosetItems] = useState<Item[]>([]);
  const [filter, setFilter] = useState<TrendFilter>('foryou');
  // Today's look, for the card at the foot of the list. `undefined` while it
  // is being composed, `null` when the closet cannot make one yet.
  const [teaser, setTeaser] = useState<LookTeaser | null | undefined>(undefined);
  const [showProfilePrompt, setShowProfilePrompt] = useState(false);
  // Accounts from before the wardrobe-focus question exists see everything
  // mixed. Rather than guessing, Home asks once - one tap, saved to the
  // profile, and every surface filters to their department from then on.
  const [needsWardrobeFocus, setNeedsWardrobeFocus] = useState(false);
  // The department this account is SAVED as, shown in plain words under the
  // heading with a one-tap "Change". It decides every piece on every
  // screen, and it used to be invisible: an account saved as Womenswear (or
  // Both) showed women's pieces with nothing on screen saying why, and the
  // only way to change it was the eight-step profile editor.
  const [savedFocus, setSavedFocus] = useState<'womens' | 'mens' | 'all' | undefined>(undefined);
  const [savingFocus, setSavingFocus] = useState(false);
  const { toast, showToast, hideToast } = useToast();
  // Guards the live-rail lookups against landing over a newer load.
  const loadIdRef = useRef(0);

  const dismissProfilePrompt = () => {
    setShowProfilePrompt(false);
    AsyncStorage.setItem(PROFILE_PROMPT_DISMISSED_KEY, '1').catch(() => {});
  };

  /**
   * One tap answers the department question for a pre-existing profile:
   * read-modify-write the saved profile, then rebuild the whole screen so
   * trends and pieces immediately filter to their department.
   */
  const chooseWardrobeFocus = async (focus: WardrobeFocus) => {
    if (savingFocus) return;
    setSavingFocus(true);
    try {
      if (!focus) return;
      await saveWardrobeFocus(getCurrentUserId(), focus);
      setSavedFocus(focus);
      setNeedsWardrobeFocus(false);
      await loadHome();
    } catch (error) {
      console.error('Could not save wardrobe focus:', error);
      showToast('Could not save that — try again', 'error');
    } finally {
      setSavingFocus(false);
    }
  };

  // Home coming into view is the quiet moment the rating prompt waits for:
  // the day is counted, and - only when the member has been around for days
  // and several things have gone right - Apple's rating sheet is requested.
  // A pause first, so it never lands on the arrival itself.
  useFocusEffect(
    useCallback(() => {
      const timer = setTimeout(() => {
        ratingPrompt.onHome();
      }, 2500);
      return () => clearTimeout(timer);
    }, [])
  );

  // Coming back from the survey modal: if a profile now exists, the offer has
  // been taken and the card should not still be sitting there. Checked only
  // while the prompt is visible, so this costs nothing in the normal case.
  useFocusEffect(
    useCallback(() => {
      if (!showProfilePrompt) return;
      buildProfileMatchContext(getCurrentUserId())
        .then(context => {
          // A profile now exists (the offer was taken), or it could not be
          // re-read (no evidence left to keep asking on).
          if (context) setShowProfilePrompt(false);
        })
        .catch(() => {});
    }, [showProfilePrompt])
  );

  const loadHome = async () => {
    setLoadFailed(false);
    try {
      const [weatherResult, itemsResponse, matchContext, override] = await Promise.all([
        getCurrentWeather(),
        closetAPI.getItems(getCurrentUserId()),
        // The onboarding survey's answers - archetypes, avoid rules, the
        // department. They decide which trends are shown and how each ranks.
        buildProfileMatchContext(getCurrentUserId()).catch(() => undefined),
        // The place the member set by hand on the Trend Report, if they did.
        getStyleLocation().catch(() => null),
      ]);
      setWeather(weatherResult);

      const items: Item[] = toLookItems(itemsResponse.data || []);
      setClosetItems(items);
      setProfile(matchContext);

      // Everything the shell needs is now in hand. Release the screen here
      // instead of at the end of the function; the ranked list fills in
      // behind an already-usable page.
      setLoading(false);
      // What Home may ask, decided in one place (profilePrompts.ts): the
      // survey only for a confirmed-new, empty account; the one-tap
      // department question only when it is confirmed unanswered; nothing
      // at all when the profile could not be read. An account that has taken
      // the survey, or already has clothes in its closet, is never offered
      // the survey here. The closet count is real - a closet that could not
      // be confirmed fails the load above instead of arriving empty.
      AsyncStorage.getItem(PROFILE_PROMPT_DISMISSED_KEY)
        .then(dismissed => !!dismissed)
        // The flag could not be read: do not risk re-offering what was declined.
        .catch(() => true)
        .then(surveyDismissed => {
          const prompts = homePrompts({
            profile: profileKnowledge(matchContext),
            hasWardrobeFocus: !!matchContext?.wardrobeFocus,
            closetCount: items.length,
            surveyDismissed,
          });
          setShowProfilePrompt(prompts.survey);
          setNeedsWardrobeFocus(prompts.department);
          // Shown only when the profile was really read - never a guess.
          setSavedFocus(profileKnowledge(matchContext) === 'has' ? matchContext?.wardrobeFocus : undefined);
        });

      // The place: the weather fix carries the resolved city; the override,
      // when set, is the same place without needing a weather round trip.
      // Read exactly as the Trend Report reads it, so the two screens rank
      // the same list the same way.
      const city = weatherResult?.city ?? override?.city;
      const country = weatherResult?.country ?? override?.country;
      const region = weatherResult?.region ?? override?.region;
      const latitude = weatherResult?.latitude ?? override?.latitude;
      const resolvedProfile = city || country ? resolveLocaleProfile({ city, region, country, latitude }) : undefined;
      setLocaleProfile(resolvedProfile);
      const locale = {
        city,
        region,
        country,
        latitude,
        temperature: weatherResult?.temperature,
        condition: weatherResult?.condition,
        profile: resolvedProfile,
      };

      // Today's look for the card below the list: composed on the device
      // from the closet, and not waited for - the trends are the page.
      setTeaser(undefined);
      todaysLookTeaser(items, matchContext, weatherResult)
        .then(setTeaser)
        .catch(() => setTeaser(null));

      const ranked = await trendRemixService.loadTrendRemixes(items, matchContext, locale);
      const loadId = ++loadIdRef.current;
      setRemixes(ranked);
      setRanking(false);

      // Real products for each trend's own key pieces, in this member's
      // department, ranked against their profile and closet. The list is
      // already on screen; each trend's pieces are swapped in as they arrive.
      const railTrends = ranked.slice(0, LIVE_TRENDS);
      const piecesByTrend = new Map(
        railTrends.map(
          remix => [remix.trend.id, trendAnchors(remix.trend, matchContext?.wardrobeFocus, LIVE_PIECES_PER_TREND)] as const
        )
      );
      const allPieces = Array.from(new Set(Array.from(piecesByTrend.values()).flat()));
      const found: Record<string, Product[]> = {};
      const fillRails = async (round: number): Promise<void> => {
        const missing = allPieces.filter(piece => !(piece in found));
        if (missing.length === 0 || round > LIVE_RAIL_ROUNDS) return;
        // The first request takes what the server already holds, at once.
        const answer = await liveTrendPieces(missing, matchContext?.wardrobeFocus, { quick: round === 1 });
        if (loadIdRef.current !== loadId) return;
        const before = Object.keys(found).length;
        Object.assign(found, answer);
        const rails = new Map<string, Product[]>();
        railTrends.forEach(remix => {
          const perPiece = (piecesByTrend.get(remix.trend.id) || []).map(piece => ({
            piece,
            // Best match first, then dealt out in the member's mix of prices.
            products: arrangeByPriceMix(
              scoreAndRankProducts(found[piece] || [], matchContext, items, { trends: [remix.trend] }).map(
                matched => matched.product
              ),
              product => product,
              matchContext?.priceMix
            ),
          }));
          const rail = composeLiveRail(perPiece, RAIL_LIMIT);
          if (rail.length > 0) rails.set(remix.trend.id, rail);
        });
        setLiveRails(rails);
        // Pieces nobody has asked for before are found a few at a time; the
        // server answers with what it reached. Ask again for the rest, as
        // long as each answer brings something new.
        if (Object.keys(found).length > before) await fillRails(round + 1);
      };
      fillRails(1).catch(() => {});
    } catch (error) {
      console.error('Error loading Home:', error);
      setLoadFailed(true);
    } finally {
      setLoading(false);
      setRanking(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    loadHome();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleRefresh = () => {
    setRefreshing(true);
    // Pulling to refresh asks for what is on the server now, not the shared copy.
    invalidateUserDataCaches();
    loadHome();
  };

  // Home loads once and stays mounted as a tab, so a profile saved in the
  // builder (new archetypes, avoid rules, department) left the list ranked
  // for the old one. Rebuilt on the next focus - and only when the profile
  // actually changed. The department prompt above saves and reloads by
  // itself, so its own write is not answered twice.
  useProfileRevisionReload(() => {
    if (!savingFocus) handleRefresh();
  });

  // Today's look is composed from the closet, and the closet changes on
  // another tab. Coming back to Home re-reads it (from the shared session
  // copy - no network unless something changed) so the card is never a look
  // made of a closet that has since grown.
  const closetSignatureRef = useRef<string | null>(null);
  useFocusEffect(
    useCallback(() => {
      if (loading) return;
      let cancelled = false;
      closetAPI
        .getItems(getCurrentUserId())
        .then(response => {
          if (cancelled) return;
          const items = toLookItems(response.data || []);
          const signature = items.map(item => item.id).sort().join(',');
          const before = closetSignatureRef.current;
          closetSignatureRef.current = signature;
          if (before !== null && before !== signature) loadHome();
        })
        .catch(() => {});
      return () => {
        cancelled = true;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [loading])
  );

  const focus = profile?.wardrobeFocus;

  // The curated pieces for every ranked trend: pure matching over the
  // catalogue, memoised so it runs once per list, not on every render.
  const curatedRails = useMemo(() => {
    const byTrend = new Map<string, Product[]>();
    remixes.forEach(remix =>
      byTrend.set(remix.trend.id, piecesForTrend(remix.trend, focus, { limit: RAIL_LIMIT, locale: localeProfile }))
    );
    return byTrend;
  }, [remixes, focus, localeProfile]);

  // The five blocks on screen: which trends, each one's pieces, its photo
  // and its colour.
  const cards: TrendCard[] = useMemo(() => {
    // Real products for the trend's pieces when there are enough of them;
    // otherwise whatever is real first, then the curated pieces.
    const railOf = (remix: TrendRemix) =>
      mergeRail(liveRails.get(remix.trend.id) ?? [], curatedRails.get(remix.trend.id) ?? [], RAIL_LIMIT);
    const under = (rail: Product[]) => rail.filter(product => product.price > 0 && product.price < UNDER);

    const chosen = remixes
      .filter(remix => {
        if (filter === 'rising') return remix.trend.stage === 'rising' || remix.trend.stage === 'emerging';
        // Trends that come from the style capitals the member's own place
        // takes its cues from (localeProfile.ts) - not ones only now arriving
        // from somewhere else. With no place known, nothing qualifies and the
        // screen says so.
        if (filter === 'near') {
          const origin = remix.trend.region.toLowerCase();
          return (
            !remix.introduced &&
            (localeProfile?.capitals ?? []).some(capital => origin.includes(capital.toLowerCase()))
          );
        }
        if (filter === 'under') return under(railOf(remix)).length >= 2;
        return true;
      })
      .slice(0, SHOWN);

    const rails = chosen.map(remix => (filter === 'under' ? under(railOf(remix)) : railOf(remix)));

    // The photo is chosen from the member's own ranking of the trend's
    // pieces. The curated pieces are ranked first and the live ones after,
    // so the photo is settled on first paint and does not change under the
    // reader when the live feed answers.
    const ranked = chosen.map((remix, index) => {
      const rank = (pieces: Product[]) =>
        scoreAndRankProducts(pieces, profile, closetItems, { trends: [remix.trend] }).map(matched => matched.product);
      const curated = curatedRails.get(remix.trend.id) ?? [];
      const shown = rails[index];
      const inFilter = (pieces: Product[]) => (filter === 'under' ? under(pieces) : pieces);
      return [...rank(inFilter(curated)), ...rank(shown.filter(product => !curated.includes(product)))];
    });
    const covers = chooseCovers(ranked);
    const blockColors = trendBlockColors(chosen.map(remix => remix.trend));
    const why = whyLines(chosen);

    return chosen.map((remix, index) => ({
      remix,
      rail: rails[index],
      cover: covers[index],
      color: blockColors[index],
      why: why[index],
    }));
  }, [remixes, liveRails, curatedRails, filter, profile, closetItems, localeProfile]);

  if (loading) {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={colors.ink} />
        </View>
      </SafeAreaView>
    );
  }

  const handleFilterPress = (key: TrendFilter) => {
    setFilter(key);
    // The first-run guide's "your week in trends" step ends here (no-op otherwise).
    tourSignal('home.filter');
  };

  // One tap, straight to the store (openAtStore.ts). If the store cannot be
  // opened - the piece has sold out, or the browser refused the new tab -
  // the product page opens instead, which can say why. Never a dead tap.
  const shopPiece = (productId: string, reason: string) => {
    openAtStore(productId, { surface: 'home', reason }).then(opened => {
      if (!opened) navigation.navigate('ProductDetail', { productId, surface: 'shop' });
    });
  };

  // A tap on a trend counts as leaning into it, which is the signal that
  // widens how adventurous future picks get. It opens the Trend Report at
  // that trend: the full story, the way in from the closet, every piece.
  const openTrend = (remix: TrendRemix) => {
    shopperSignals.recordTrendTap(remix.trend.id).catch(() => {});
    navigation.navigate('TrendInsights', { trendId: remix.trend.id });
  };

  /** Every piece of the trend: the Shop on that trend, ranked for the member. */
  const shopTrend = (remix: TrendRemix) => {
    shopperSignals.recordTrendTap(remix.trend.id).catch(() => {});
    navigation.navigate('Shop', { trendId: remix.trend.id, trendName: remix.trend.name });
  };

  const openTodaysLook = () => navigation.navigate('MainTabs', { screen: 'Closet', params: { view: 'look' } });

  const trendMeta = (remix: TrendRemix) => `${remix.trend.stage.toUpperCase()} · ${remix.trend.region.toUpperCase()}`;

  const lead = cards[0];
  const rest = cards.slice(1);

  // The lead trend is drawn from three parts - its photo, its heading and its
  // pieces - arranged for the screen: stacked on a phone; on a wide screen the
  // photo stands at the left and the heading and pieces fill the column
  // beside it, so the block is one composed spread with no empty quarter.
  const leadHeading = lead ? (
    <>
      <View style={[styles.leadHeadRow, isDesktop && styles.leadHeadRowWide]}>
        <Text style={[styles.leadRank, isDesktop && styles.leadRankWide]}>01</Text>
        <View style={styles.leadPill}>
          <Text style={styles.leadPillText}>{trendMeta(lead.remix)}</Text>
        </View>
      </View>
      <Text style={[styles.leadName, isDesktop && styles.leadNameWide]}>{lead.remix.trend.name}</Text>
      <Text style={[styles.leadWhy, isDesktop && styles.leadWhyWide]} numberOfLines={3}>
        {lead.why}
      </Text>
    </>
  ) : null;

  const leadPieces = lead ? (
    <>
      {lead.rail.length > 0 && (
        <View style={[styles.leadPieces, isDesktop && styles.leadPiecesWide]}>
          {lead.rail.slice(0, 3).map(product => (
            <TouchableOpacity
              key={product.id}
              style={isDesktop ? styles.leadPieceWide : styles.leadPiece}
              activeOpacity={0.85}
              accessibilityRole="link"
              accessibilityLabel={`${lead.remix.trend.name}: shop ${product.name} at its store`}
              onPress={() => shopPiece(product.id, `trend: ${lead.remix.trend.name}`)}
            >
              <PiecePhoto product={product} style={styles.leadPiecePhoto} />
              <Text style={styles.leadPieceName} numberOfLines={1}>
                {product.name}
              </Text>
              <Text style={styles.leadPieceMeta} numberOfLines={1}>
                {/* A real product says where it is sold; a curated stand-in
                    has no one store to name. */}
                {[!isStandIn(product) && product.retailer, product.price > 0 && `$${Math.round(product.price)}`]
                  .filter(Boolean)
                  .join(' · ')}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      )}
      <TouchableOpacity
        style={[styles.leadAction, isDesktop && styles.leadActionWide]}
        activeOpacity={0.85}
        accessibilityRole="button"
        accessibilityLabel={`See all the pieces for ${lead.remix.trend.name}`}
        onPress={() => shopTrend(lead.remix)}
      >
        <Text style={[styles.leadActionText, { color: lead.color }]}>See all pieces</Text>
        <Ionicons name="arrow-forward" size={16} color={lead.color} />
      </TouchableOpacity>
    </>
  ) : null;

  const leadBlock = !lead ? null : isDesktop ? (
    <View style={[styles.leadBlock, styles.leadBlockWide, { backgroundColor: lead.color }]}>
      {lead.cover && (
        <TouchableOpacity
          style={styles.leadPhotoColumnWide}
          activeOpacity={0.9}
          accessibilityRole="button"
          accessibilityLabel={`Open the trend: ${lead.remix.trend.name}`}
          onPress={() => openTrend(lead.remix)}
        >
          <PiecePhoto product={lead.cover.product} style={styles.leadPhotoWide} />
        </TouchableOpacity>
      )}
      <View style={styles.leadSideWide}>
        <TouchableOpacity
          activeOpacity={0.9}
          accessibilityRole="button"
          accessibilityLabel={`Open the trend: ${lead.remix.trend.name}`}
          onPress={() => openTrend(lead.remix)}
        >
          {leadHeading}
        </TouchableOpacity>
        <View>{leadPieces}</View>
      </View>
    </View>
  ) : (
    <View style={[styles.leadBlock, { backgroundColor: lead.color }]}>
      <TouchableOpacity
        activeOpacity={0.9}
        accessibilityRole="button"
        accessibilityLabel={`Open the trend: ${lead.remix.trend.name}`}
        onPress={() => openTrend(lead.remix)}
      >
        {lead.cover && <PiecePhoto product={lead.cover.product} style={styles.leadPhoto} />}
        {leadHeading}
      </TouchableOpacity>
      {leadPieces}
    </View>
  );

  const rowBlocks = rest.map((card, index) => (
    <TouchableOpacity
      key={card.remix.trend.id}
      style={[styles.rowBlock, { backgroundColor: card.color }, isDesktop && styles.rowBlockWide]}
      activeOpacity={0.9}
      accessibilityRole="button"
      accessibilityLabel={`Open the trend: ${card.remix.trend.name}`}
      onPress={() => openTrend(card.remix)}
    >
      <View
        style={[
          styles.rowText,
          isDesktop && styles.rowTextWide,
          !!card.cover && (isDesktop ? styles.rowTextBesidePhotoWide : styles.rowTextBesidePhoto),
        ]}
      >
        <Text style={styles.rowRank}>{String(index + 2).padStart(2, '0')}</Text>
        <Text style={styles.rowMeta}>{trendMeta(card.remix)}</Text>
        <Text style={[styles.rowName, isDesktop && styles.rowNameWide]} numberOfLines={2}>
          {card.remix.trend.name}
        </Text>
        <Text style={[styles.rowWhy, isDesktop && styles.rowWhyWide]} numberOfLines={2}>
          {card.why}
        </Text>
      </View>
      {card.cover && (
        <PiecePhoto product={card.cover.product} style={[styles.rowPhoto, isDesktop && styles.rowPhotoWide]} />
      )}
    </TouchableOpacity>
  ));

  // What a filter says when nothing on the list fits it.
  const emptyLine: Record<TrendFilter, string> = {
    foryou: 'The trend list could not be loaded. Pull down to try again.',
    rising: 'Nothing on your list is on the way up this week: every trend here has already arrived.',
    near: weather?.city
      ? `Nothing on your list started in the cities ${weather.city} takes its cues from.`
      : 'I do not know where you are, so I cannot say what is strong near you.',
    under: `No trend on your list has pieces under $${UNDER} right now.`,
  };

  // Today's look, from the closet - or the way to start one.
  const closetCount = closetItems.length;
  const lookCard = (
    <View style={[styles.lookCard, isDesktop && styles.lookCardWide]}>
      {teaser ? (
        <>
          <Text style={styles.lookEyebrow}>TODAY'S LOOK · FROM YOUR CLOSET</Text>
          <Text style={styles.lookTitle}>{teaser.title}</Text>
          <View style={styles.lookThumbs}>
            {teaser.items
              .filter(item => !!item.imageUrl)
              .slice(0, 4)
              .map(item => (
                <PiecePhoto
                  key={item.id}
                  // The member's own photo of their own piece: shown whole.
                  product={{ imageUrl: item.imageUrl as string, category: 'tops', photoShows: 'alone' }}
                  style={styles.lookThumb}
                />
              ))}
          </View>
          <TouchableOpacity
            style={styles.lookButton}
            activeOpacity={0.85}
            accessibilityRole="button"
            accessibilityLabel="Open today's look in your closet"
            onPress={openTodaysLook}
          >
            <Text style={styles.lookButtonText}>Open in Closet</Text>
          </TouchableOpacity>
        </>
      ) : teaser === undefined ? (
        <>
          <Text style={styles.lookEyebrow}>TODAY'S LOOK · FROM YOUR CLOSET</Text>
          <View style={styles.lookComposing}>
            <ActivityIndicator size="small" color={colors.bone} />
            <Text style={styles.lookLine}>Composing today's look...</Text>
          </View>
        </>
      ) : (
        <>
          <Text style={styles.lookEyebrow}>YOUR CLOSET</Text>
          <Text style={styles.lookTitle}>
            {closetCount === 0 ? 'Add your clothes, and I dress you from them' : 'A few more pieces, and I can dress you'}
          </Text>
          <Text style={styles.lookLine}>
            {closetCount === 0
              ? 'Photograph a few pieces. From then on there is an outfit here every day, made of what you own, and every trend above shows what you already have of it.'
              : 'A look needs three tops, bottoms or dresses to choose between. Add what you wear most and today’s look appears here.'}
          </Text>
          <TouchableOpacity
            style={styles.lookButton}
            activeOpacity={0.85}
            accessibilityRole="button"
            accessibilityLabel="Add pieces to your closet"
            onPress={() => navigation.navigate('AddClosetItem')}
          >
            <Text style={styles.lookButtonText}>{closetCount === 0 ? 'Add your first pieces' : 'Add pieces'}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.lookLink}
            accessibilityRole="button"
            accessibilityLabel="Open your closet"
            onPress={openTodaysLook}
          >
            <Text style={styles.lookLinkText}>Open Closet</Text>
          </TouchableOpacity>
        </>
      )}
    </View>
  );

  const shortcuts = (
    <>
      <TouchableOpacity
        ref={tourRef('home.shop')}
        style={styles.menuButton}
        onPress={() => navigation.navigate('Shop')}
        accessibilityRole="button"
        accessibilityLabel="Shop"
      >
        <View style={styles.menuIconSlot}>
          <Ionicons name="bag-outline" size={20} color={colors.ink} />
        </View>
        <Text style={styles.menuButtonLabel}>SHOP</Text>
      </TouchableOpacity>
      <TouchableOpacity
        style={styles.menuButton}
        onPress={() => navigation.navigate('SocialFeed')}
        accessibilityRole="button"
        accessibilityLabel="Community feed"
      >
        <View style={styles.menuIconSlot}>
          <Ionicons name="people-outline" size={20} color={colors.ink} />
        </View>
        <Text style={styles.menuButtonLabel}>COMMUNITY</Text>
      </TouchableOpacity>
    </>
  );

  const today = new Date();
  const dateLabel = today.toLocaleDateString('en-US', { weekday: 'long', day: 'numeric', month: 'long' }).toUpperCase();
  // While the list is still being ranked the heading promises the usual five.
  const trendCount = remixes.length === 0 ? SHOWN : Math.min(SHOWN, remixes.length);
  const countWord = COUNT_WORDS[trendCount];

  return (
    <SafeAreaView style={styles.container}>
      {/* On desktop the site header carries the brand and the shortcuts move
          into the heading row, so this bar would be an empty strip with two
          orphaned icons — drop it entirely. */}
      {!isDesktop && (
        <View style={styles.header}>
          {/* The wordmark component, not a letterspaced string - same lockup as
              the app icon and splash, so the brand is one drawing everywhere.
              Left-aligned like a masthead. */}
          <BrandWordmark variant="header" />
          <View style={styles.headerRightRow}>{shortcuts}</View>
        </View>
      )}

      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={Boolean(refreshing)} onRefresh={handleRefresh} />}
      >
        <View style={[styles.hero, isDesktop && styles.heroWide]}>
          <View style={styles.heroTopRow}>
            {/* Only a real reading earns a weather line - no invented 72°. */}
            <Text style={styles.placeLabel}>{weather ? placeLine(weather).toUpperCase() : dateLabel}</Text>
            {isDesktop && <View style={styles.heroTopRight}>{shortcuts}</View>}
          </View>
          <Text style={[styles.heroTitle, isDesktop && styles.heroTitleWide]}>
            Your week in{' '}
            <Text style={styles.heroTitleAccent}>{trendCount === 1 ? 'one trend' : `${countWord} trends`}</Text>
          </Text>
          {savedFocus && !needsWardrobeFocus && (
            <View style={styles.departmentRow}>
              <Text style={styles.departmentLabel}>
                SHOWING{' '}
                {savedFocus === 'womens' ? 'WOMENSWEAR' : savedFocus === 'mens' ? 'MENSWEAR' : 'WOMENSWEAR AND MENSWEAR'}
              </Text>
              <TouchableOpacity
                onPress={() => setNeedsWardrobeFocus(true)}
                accessibilityRole="button"
                accessibilityLabel="Change whose wardrobe is shown"
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              >
                <Text style={styles.departmentChange}>Change</Text>
              </TouchableOpacity>
            </View>
          )}
        </View>

        {/* One-tap department question for accounts whose profile predates
            it. Until answered, every surface mixes menswear and womenswear
            - which reads as the app not knowing them. */}
        {needsWardrobeFocus && (
          <View style={styles.focusPrompt}>
            <Text style={styles.focusPromptEyebrow}>ONE QUICK QUESTION</Text>
            <Text style={styles.focusPromptTitle}>Whose wardrobe are we dressing?</Text>
            <Text style={styles.focusPromptLine}>
              Every look, trend and shopping pick stays in the department you choose. "Both" shows
              womenswear and menswear together.
            </Text>
            <View style={styles.focusPromptActions}>
              {(
                [
                  { key: 'womens', label: 'Womenswear' },
                  { key: 'mens', label: 'Menswear' },
                  { key: 'all', label: 'Both' },
                ] as Array<{ key: WardrobeFocus; label: string }>
              ).map(option => (
                <TouchableOpacity
                  key={option.key}
                  style={[styles.focusOption, savingFocus && { opacity: 0.5 }]}
                  disabled={savingFocus}
                  accessibilityRole="button"
                  accessibilityLabel={`Dress me in ${option.label}`}
                  onPress={() => chooseWardrobeFocus(option.key)}
                >
                  <Text style={styles.focusOptionText}>{option.label}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>
        )}

        {/* One-time offer of the survey to an account that skipped it at
            sign-up. Only renders when the server confirms there is no
            style profile AND the closet is empty, and "Not now" dismisses
            it permanently - a prompt that nags stops being an offer. */}
        {showProfilePrompt && (
          <View style={styles.profilePrompt}>
            <Text style={styles.profilePromptEyebrow}>TWO MINUTES</Text>
            <Text style={styles.profilePromptTitle}>Help your stylist know you</Text>
            <Text style={styles.profilePromptLine}>
              Five questions — your wardrobe, your build, your taste, your hard nos — and every recommendation
              sharpens from today.
            </Text>
            <View style={styles.profilePromptActions}>
              <TouchableOpacity
                style={styles.profilePromptButton}
                onPress={() => navigation.navigate('ProfileSurvey')}
              >
                <Text style={styles.profilePromptButtonText}>Take the survey</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.profilePromptDismiss} onPress={dismissProfilePrompt}>
                <Text style={styles.profilePromptDismissText}>Not now</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}

        {/* One block the walkthrough can put a ring around; it adds no
            spacing of its own. */}
        <TourTarget id="home.filters">
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={styles.chipRow}
            contentContainerStyle={styles.chipRowContent}
          >
            {FILTERS.map(option => (
              <Chip
                key={option.key}
                label={option.label}
                active={filter === option.key}
                onPress={() => handleFilterPress(option.key)}
                style={filter === option.key ? styles.chipActive : styles.chipIdle}
              />
            ))}
          </ScrollView>
        </TourTarget>

        {ranking && cards.length === 0 ? (
          // Still ranking. The shell is already on screen, so this stands in
          // for the list alone.
          <View style={styles.rankingCard}>
            <ActivityIndicator size="small" color={colors.ink} />
            <Text style={styles.rankingLine}>Ranking this week's trends for you...</Text>
          </View>
        ) : cards.length === 0 ? (
          loadFailed || filter === 'foryou' ? (
            <TouchableOpacity
              style={styles.emptyCard}
              accessibilityRole="button"
              accessibilityLabel="Retry loading this week's trends"
              onPress={handleRefresh}
            >
              <Text style={styles.emptyText}>
                I couldn't load this week's trends — check your connection and tap here to try again.
              </Text>
            </TouchableOpacity>
          ) : (
            <View style={styles.emptyCard}>
              <Text style={styles.emptyText}>{emptyLine[filter]}</Text>
              <TouchableOpacity
                style={styles.emptyAction}
                accessibilityRole="button"
                accessibilityLabel="Show the trends ranked for you"
                onPress={() => setFilter('foryou')}
              >
                <Text style={styles.emptyActionText}>Show my five</Text>
              </TouchableOpacity>
            </View>
          )
        ) : (
          <>
            {leadBlock}
            <View style={isDesktop ? styles.rowsWide : undefined}>{rowBlocks}</View>
            <TouchableOpacity
              style={styles.reportLink}
              accessibilityRole="button"
              accessibilityLabel="Open the full trend report"
              onPress={() => navigation.navigate('TrendInsights')}
            >
              <Text style={styles.reportLinkText}>The full trend report</Text>
              <Ionicons name="arrow-forward" size={15} color={colors.rust} />
            </TouchableOpacity>
          </>
        )}

        {lookCard}
      </ScrollView>

      <Toast visible={toast.visible} message={toast.message} type={toast.type} onHide={hideToast} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.bone,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderBottomColor: colors.hair,
    backgroundColor: colors.bone,
  },
  // Wide enough for the caption beneath the icon.
  menuButton: {
    minWidth: 52,
    height: 44,
    justifyContent: 'center',
    alignItems: 'center',
  },
  // Both icons sit in the same fixed-height slot so the captions share a
  // baseline.
  menuIconSlot: {
    height: 24,
    justifyContent: 'center',
    alignItems: 'center',
  },
  menuButtonLabel: {
    fontFamily: fonts.sansSemiBold,
    fontSize: 7,
    letterSpacing: 1,
    color: colors.inkMuted,
    marginTop: 2,
  },
  headerRightRow: {
    flexDirection: 'row',
  },
  content: {
    // Clears the floating tab bar.
    paddingBottom: 48,
  },
  loadingContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },

  // ---- Heading ----
  hero: {
    paddingHorizontal: 20,
    paddingTop: 22,
    paddingBottom: 4,
  },
  heroTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  heroTopRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  placeLabel: {
    ...textType.eyebrow,
    flexShrink: 1,
  },
  heroTitle: {
    fontFamily: fonts.serif,
    fontSize: 34,
    lineHeight: 38,
    color: colors.ink,
  },
  heroWide: {
    paddingTop: 36,
  },
  heroTitleWide: {
    fontSize: 52,
    lineHeight: 58,
  },
  heroTitleAccent: {
    fontFamily: fonts.serifItalic,
    color: colors.rust,
  },
  departmentRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 12 },
  departmentLabel: { ...textType.eyebrow, fontSize: 10, color: colors.camel },
  departmentChange: {
    fontFamily: fonts.sansMedium,
    fontSize: 12,
    color: colors.rust,
    textDecorationLine: 'underline',
  },

  // ---- The two prompts Home may show (profilePrompts.ts) ----
  profilePrompt: {
    marginHorizontal: 20,
    marginTop: 18,
    backgroundColor: colors.paper,
    borderRadius: radius.md,
    padding: 20,
  },
  profilePromptEyebrow: { ...textType.eyebrow, marginBottom: 10 },
  profilePromptTitle: { fontFamily: fonts.serif, fontSize: 22, lineHeight: 26, color: colors.ink },
  profilePromptLine: {
    ...textType.body,
    fontSize: 13,
    lineHeight: 19,
    color: colors.inkMuted,
    marginTop: 8,
  },
  profilePromptActions: { flexDirection: 'row', alignItems: 'center', gap: 18, marginTop: 16 },
  profilePromptButton: {
    backgroundColor: colors.rust,
    borderRadius: radius.full,
    paddingHorizontal: 18,
    paddingVertical: 12,
  },
  profilePromptButtonText: { fontFamily: fonts.sansMedium, fontSize: 13, color: colors.white },
  profilePromptDismiss: { paddingVertical: 12 },
  profilePromptDismissText: { fontFamily: fonts.sansMedium, fontSize: 13, color: colors.inkMuted },
  focusPrompt: {
    marginHorizontal: 20,
    marginTop: 18,
    padding: 20,
    backgroundColor: colors.paper,
    borderRadius: radius.md,
    borderLeftWidth: 2,
    borderLeftColor: colors.camel,
  },
  focusPromptEyebrow: { ...textType.eyebrow, fontSize: 9, color: colors.camel, marginBottom: 8 },
  focusPromptTitle: { fontFamily: fonts.serif, fontSize: 21, lineHeight: 26, color: colors.ink },
  focusPromptLine: {
    ...textType.body,
    fontSize: 13,
    lineHeight: 19,
    color: colors.inkMuted,
    marginTop: 6,
    marginBottom: 14,
  },
  focusPromptActions: { flexDirection: 'row', gap: 10 },
  focusOption: {
    flex: 1,
    backgroundColor: colors.rust,
    borderRadius: radius.full,
    paddingVertical: 12,
    alignItems: 'center',
  },
  focusOptionText: { fontFamily: fonts.sansMedium, fontSize: 13, color: colors.white },

  // ---- Filters ----
  chipRow: {
    marginTop: 18,
  },
  chipRowContent: {
    paddingHorizontal: 20,
  },
  chipActive: {
    marginRight: 8,
  },
  // Sand chips on the bone ground, as on the board the owner chose.
  chipIdle: {
    marginRight: 8,
    backgroundColor: colors.sand,
    borderColor: colors.sand,
  },

  // ---- The lead trend ----
  leadBlock: {
    marginHorizontal: 20,
    marginTop: 18,
    borderRadius: 20,
    padding: 16,
  },
  // ---- The lead trend on a wide screen: photo left, everything else beside it ----
  leadBlockWide: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: 40,
    padding: 28,
  },
  // The photo takes the height of the column beside it, never less than a
  // good portrait's worth, so the two columns always end on the same line.
  leadPhotoColumnWide: {
    width: 400,
    minHeight: 520,
  },
  leadPhotoWide: {
    flex: 1,
    borderRadius: 14,
  },
  leadSideWide: {
    flex: 1,
    justifyContent: 'space-between',
    gap: 32,
    paddingVertical: 4,
  },
  leadHeadRowWide: {
    justifyContent: 'flex-start',
    gap: 20,
  },
  leadRankWide: {
    fontSize: 88,
    lineHeight: 92,
  },
  leadNameWide: {
    fontSize: 48,
    lineHeight: 54,
    marginTop: 6,
  },
  leadWhyWide: {
    fontSize: 17,
    lineHeight: 26,
    marginTop: 12,
    maxWidth: 540,
  },
  leadPiecesWide: {
    gap: 16,
    marginTop: 0,
  },
  leadPieceWide: {
    width: 156,
  },
  leadActionWide: {
    alignSelf: 'flex-start',
    paddingHorizontal: 32,
    marginTop: 22,
  },
  // Four by five: close to the shape of the photos it holds, so a photo of
  // a person loses little and a photo of a product sits in it whole.
  leadPhoto: {
    width: '100%',
    aspectRatio: 4 / 5,
    borderRadius: 14,
    marginBottom: 14,
  },
  leadHeadRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  leadRank: {
    fontFamily: fonts.serif,
    fontSize: 56,
    lineHeight: 60,
    color: colors.white,
  },
  leadPill: {
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.55)',
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  leadPillText: {
    fontFamily: fonts.sansSemiBold,
    fontSize: 10,
    letterSpacing: 1.6,
    color: colors.white,
  },
  leadName: {
    fontFamily: fonts.serif,
    fontSize: 30,
    lineHeight: 34,
    color: colors.white,
    marginTop: 2,
  },
  leadWhy: {
    ...textType.body,
    fontSize: 14,
    lineHeight: 20,
    color: 'rgba(255, 255, 255, 0.86)',
    marginTop: 8,
  },
  leadPieces: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 16,
  },
  leadPiece: {
    flex: 1,
  },
  // A 2:3 frame: the shape of most of the photos it holds, so most fill it
  // exactly and none is cropped.
  leadPiecePhoto: {
    width: '100%',
    aspectRatio: 2 / 3,
    borderRadius: 12,
  },
  leadPieceName: {
    fontFamily: fonts.sansMedium,
    fontSize: 11,
    color: colors.white,
    marginTop: 7,
  },
  leadPieceMeta: {
    fontFamily: fonts.sans,
    fontSize: 11,
    color: 'rgba(255, 255, 255, 0.78)',
    marginTop: 1,
  },
  leadAction: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: 16,
    backgroundColor: colors.bone,
    borderRadius: radius.full,
    paddingVertical: 14,
  },
  leadActionText: {
    fontFamily: fonts.sansSemiBold,
    fontSize: 15,
  },

  // ---- Trends two to five ----
  // Two to a line on a wide screen, the same gap across as down.
  rowsWide: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginHorizontal: 20,
    marginTop: 16,
    gap: 16,
  },
  rowBlock: {
    marginHorizontal: 20,
    marginTop: 12,
    borderRadius: 20,
    minHeight: 172,
    overflow: 'hidden',
    justifyContent: 'center',
  },
  rowBlockWide: {
    marginHorizontal: 0,
    marginTop: 0,
    minHeight: 220,
    flexBasis: '48%',
    flexGrow: 1,
  },
  rowTextWide: {
    paddingVertical: 24,
    paddingHorizontal: 28,
  },
  rowTextBesidePhotoWide: {
    marginRight: 210,
  },
  rowNameWide: {
    fontSize: 28,
    lineHeight: 33,
  },
  rowWhyWide: {
    fontSize: 14,
    lineHeight: 20,
    marginTop: 8,
  },
  rowPhotoWide: {
    width: 210,
  },
  rowText: {
    paddingVertical: 16,
    paddingHorizontal: 18,
  },
  rowTextBesidePhoto: {
    marginRight: 140,
  },
  rowRank: {
    fontFamily: fonts.serif,
    fontSize: 30,
    lineHeight: 34,
    color: colors.white,
  },
  rowMeta: {
    fontFamily: fonts.sansSemiBold,
    fontSize: 9,
    letterSpacing: 1.5,
    color: 'rgba(255, 255, 255, 0.82)',
    marginTop: 4,
  },
  rowName: {
    fontFamily: fonts.serif,
    fontSize: 22,
    lineHeight: 26,
    color: colors.white,
    marginTop: 4,
  },
  rowWhy: {
    ...textType.body,
    fontSize: 12,
    lineHeight: 17,
    color: 'rgba(255, 255, 255, 0.84)',
    marginTop: 6,
  },
  rowPhoto: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    width: 140,
  },

  reportLink: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 8,
    marginHorizontal: 20,
    marginTop: 18,
    paddingVertical: 8,
  },
  reportLinkText: {
    fontFamily: fonts.sansSemiBold,
    fontSize: 13,
    color: colors.rust,
  },

  // ---- Waiting and empty ----
  rankingCard: {
    marginHorizontal: 20,
    marginTop: 18,
    paddingVertical: 48,
    borderRadius: 20,
    backgroundColor: colors.sand,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  rankingLine: { ...textType.body, color: colors.inkMuted },
  emptyCard: {
    marginHorizontal: 20,
    marginTop: 18,
    padding: 20,
    borderRadius: 20,
    backgroundColor: colors.sand,
  },
  emptyText: {
    ...textType.body,
    color: colors.inkMuted,
  },
  emptyAction: {
    alignSelf: 'flex-start',
    marginTop: 14,
    borderRadius: radius.full,
    backgroundColor: colors.rust,
    paddingHorizontal: 18,
    paddingVertical: 11,
  },
  emptyActionText: { fontFamily: fonts.sansMedium, fontSize: 13, color: colors.white },

  // ---- Today's look: the brand's dark brown ----
  lookCard: {
    marginHorizontal: 20,
    marginTop: 22,
    borderRadius: 20,
    padding: 20,
    backgroundColor: colors.espresso,
  },
  lookCardWide: {
    marginTop: 16,
    padding: 32,
  },
  lookEyebrow: {
    fontFamily: fonts.sansSemiBold,
    fontSize: 10,
    letterSpacing: 1.6,
    color: colors.sand,
  },
  lookTitle: {
    fontFamily: fonts.serif,
    fontSize: 24,
    lineHeight: 28,
    color: colors.white,
    marginTop: 8,
  },
  lookLine: {
    ...textType.body,
    fontSize: 13,
    lineHeight: 19,
    color: 'rgba(255, 255, 255, 0.82)',
    marginTop: 8,
  },
  lookComposing: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 18,
  },
  lookThumbs: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 14,
  },
  lookThumb: {
    width: 68,
    height: 86,
    borderRadius: 10,
    backgroundColor: colors.paper,
  },
  lookButton: {
    alignSelf: 'flex-start',
    marginTop: 16,
    backgroundColor: colors.bone,
    borderRadius: radius.full,
    paddingHorizontal: 20,
    paddingVertical: 14,
  },
  lookButtonText: {
    fontFamily: fonts.sansSemiBold,
    fontSize: 15,
    color: colors.espresso,
  },
  lookLink: {
    alignSelf: 'flex-start',
    marginTop: 6,
    paddingVertical: 10,
  },
  lookLinkText: {
    fontFamily: fonts.sansMedium,
    fontSize: 13,
    color: colors.sand,
    textDecorationLine: 'underline',
  },
});
