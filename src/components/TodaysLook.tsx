/**
 * Today's look.
 *
 * A full outfit for today, built from the member's own clothes: pick what
 * the day is, page through the looks composed for it, swap any piece, save
 * the one you like. Until the closet can make a look, the looks are composed
 * from the shop and say so, and the way to add pieces leads.
 *
 * This was Home's main content until Home became trend-led (owner's call,
 * 2026-12-10). It lives in the Closet tab now, beside the pieces it is made
 * from, and Home keeps a small card that opens it.
 */

import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  RefreshControl,
  Animated,
  Image,
  ActivityIndicator,
  StyleProp,
  ViewStyle,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { RootStackParamList } from '../navigation/types';
import { Item } from '../types';
import { closetAPI, getCurrentUserId } from '../services/api';
import { outfitsService, invalidateUserDataCaches } from '../services/firestore';
import { OutfitRecommendation, OccasionType } from '../services/recommendationEngine';
import { dailyOutfitService, OccasionKey, OutfitPools, HOME_OCCASIONS } from '../services/dailyOutfitService';
import { buildProfileMatchContext } from '../services/profileMatchContext';
import { openAtStore } from '../services/openAtStore';
import { profileSignature } from '../services/profileEvents';
import { discoveryService } from '../services/discoveryService';
import { getCurrentWeather } from '../services/weatherService';
import { trendRemixService } from '../services/trendRemixService';
import {
  OCCASION_OPTIONS,
  CORE_PIECES_NEEDED,
  coreCount,
  toLookItems,
  toRecommendations,
  wearableItems,
} from '../services/todaysLook';
import Toast from './Toast';
import Chip from './Chip';
import Button from './Button';
import { fadeIn } from '../utils/animations';
import { useToast } from '../hooks/useToast';
import { useProfileRevisionReload } from '../hooks/useProfileRevisionReload';
import { colors, fonts, radius, type as textType } from '../theme/designSystem';
import { useIsDesktopWeb } from '../theme/responsive';
import { ratingPrompt } from '../services/ratingPrompt';

type NavigationProp = NativeStackNavigationProp<RootStackParamList>;

interface Props {
  /**
   * Changes whenever the closet's contents change (the Closet tab re-reads
   * them each time it comes into view). The looks are rebuilt when it does,
   * so a piece added a moment ago is already in today's look.
   */
  closetKey?: string;
}

/**
 * One piece's photo, shown whole. The frame is filled with the photo's own
 * kind of background - white for a store's product shot, paper for a
 * member's own photo - and the photo is fitted inside it, so nothing of the
 * piece is ever cut off, whatever shape the photo is.
 */
function WholePhoto({
  uri,
  ground,
  style,
}: {
  uri: string;
  ground: string;
  style: StyleProp<ViewStyle>;
}) {
  return (
    <View style={[style, styles.wholePhoto, { backgroundColor: ground }]}>
      <Image source={{ uri }} style={StyleSheet.absoluteFill} resizeMode="contain" />
    </View>
  );
}

export default function TodaysLook({ closetKey }: Props) {
  const navigation = useNavigation<NavigationProp>();
  const isDesktop = useIsDesktopWeb();
  const [loading, setLoading] = useState(true);
  // Composing is the slower half and is tracked apart: `loading` clears once
  // the closet and weather land, `curating` keeps only the look card busy.
  // The pools are composed on the device against an AsyncStorage cache keyed
  // by time slot and closet fingerprint; the model calls that remain (the
  // per-tab copy) are started but not awaited, so they never hold up a look.
  const [curating, setCurating] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [occasion, setOccasion] = useState<OccasionType>('work');
  // The occasion chosen right now, for work that finishes later: looks that
  // were still being built when a pill was tapped must be painted for the
  // pill that is lit, not for the one that was lit when the build began.
  const occasionRef = useRef<OccasionType>('work');
  const [recommendations, setRecommendations] = useState<OutfitRecommendation[]>([]);
  const [lookIndex, setLookIndex] = useState(0);
  // Which garment's swap tray is open, and the member's per-look edits. Edits
  // are keyed by the base look's id so cycling looks or tabs and coming back
  // keeps them, while a new slot's outfits start clean.
  const [swapTargetId, setSwapTargetId] = useState<string | null>(null);
  const [lookOverrides, setLookOverrides] = useState<Record<string, Item[]>>({});
  const swapTrayRef = useRef<View>(null);

  // The tray opens below the thumbnails, which on most screens is below the
  // fold at the moment of the tap - without this the only feedback for a
  // successful tap is off-screen and the feature reads as broken.
  useEffect(() => {
    if (!swapTargetId) return;
    const node = swapTrayRef.current as unknown as HTMLElement | null;
    if (node && typeof node.scrollIntoView === 'function') {
      node.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [swapTargetId]);
  const [savingLook, setSavingLook] = useState(false);
  const [starterMode, setStarterMode] = useState(false);
  // The width the look's board has to lay its pieces out in; 0 until measured.
  const [boardWidth, setBoardWidth] = useState(0);
  // Starter mode: a browsable rail of shop pieces matched to the survey
  // profile (and its department), so a closet with nothing in it yet still
  // has something to look at here.
  const [starterItems, setStarterItems] = useState<Item[]>([]);
  const { toast, showToast, hideToast } = useToast();

  // Every tab's outfits are built once per slot and held here, so switching
  // chips is a synchronous state update.
  const closetItemsRef = useRef<Item[]>([]);
  const poolsRef = useRef<OutfitPools | null>(null);

  const fadeAnim = useRef(new Animated.Value(0)).current;
  const [loadFailed, setLoadFailed] = useState(false);

  /** Paints one tab from the already-built pools. Pure lookup. */
  const showOccasion = (value: OccasionType, items: Item[]) => {
    const loaded = poolsRef.current;
    if (!loaded) return;
    const key = value as OccasionKey;
    const outfits = dailyOutfitService.composeOutfits(
      loaded.pools[key] || [],
      key,
      loaded.copy[key]
    );
    setRecommendations(toRecommendations(outfits, items, value));
  };

  const loadDressMeToday = async (occasionValue: OccasionType) => {
    setCurating(true);
    setLoadFailed(false);
    try {
      const [weatherResult, itemsResponse, matchContext] = await Promise.all([
        getCurrentWeather(),
        closetAPI.getItems(getCurrentUserId()),
        // The onboarding survey's answers - archetypes, avoid rules, body
        // guidance.
        buildProfileMatchContext(getCurrentUserId()).catch(() => undefined),
      ]);

      const items = toLookItems(itemsResponse.data || []);

      // The shell - the occasion chips - is usable from here; composing fills
      // in the look card behind it.
      setLoading(false);

      const avoidRules = matchContext?.avoidRules ?? [];
      const wearable = await wearableItems(items, avoidRules);
      closetItemsRef.current = wearable;

      // Which current trends this closet can already carry, for the wording
      // of each look. Deliberately NOT awaited: it is wanted only by the
      // per-tab copy fetch, which already runs in the background.
      const trendLinesPromise: Promise<string[]> = trendRemixService
        .loadTrendRemixes(
          wearable,
          matchContext,
          weatherResult
            ? {
                city: weatherResult.city,
                region: weatherResult.region,
                country: weatherResult.country,
                latitude: weatherResult.latitude,
                temperature: weatherResult.temperature,
                condition: weatherResult.condition,
              }
            : undefined
        )
        .then(remixes => trendRemixService.wearableTrendLines(remixes))
        .catch(() => [] as string[]);

      // Undefined when no real reading exists: the outfit engine then scores
      // on occasion and closet alone instead of dressing for invented weather.
      const weatherContext = weatherResult
        ? { condition: weatherResult.condition, temperature: weatherResult.temperature }
        : undefined;

      // Cold start: a closet that cannot make a single top-and-bottom pair
      // would leave this as a dead end. Compose looks from the shop instead -
      // same engine, same occasion tabs, ranked against the survey profile -
      // and say so plainly in the banner. The moment enough real pieces
      // exist, this branch stops being taken.
      if (coreCount(wearable) < CORE_PIECES_NEEDED) {
        const starterPools = await discoveryService.buildStarterPools(matchContext);
        poolsRef.current = { slot: -1, pools: starterPools, copy: {} };
        setStarterMode(true);
        // The browsable rail: every distinct piece the starter looks drew
        // from, already ranked against the survey profile and filtered to
        // the member's department.
        const seen = new Set<string>();
        const rail: Item[] = [];
        Object.values(starterPools)
          .flat()
          .forEach(candidate =>
            candidate.items.forEach(item => {
              if (!seen.has(item.id) && item.imageUrl) {
                seen.add(item.id);
                rail.push(item);
              }
            })
          );
        setStarterItems(rail.slice(0, 12));
        showOccasion(occasionRef.current, []);
        setLookIndex(0);
        fadeIn(fadeAnim, 300).start();
        return;
      }
      setStarterMode(false);
      setStarterItems([]);

      // The slot cache is per profile as well as per closet, so looks and
      // copy made for the old archetypes are not served after an edit.
      const profileKey = profileSignature(matchContext);
      const loaded = await dailyOutfitService.loadOutfitPools(wearable, {
        weather: weatherContext,
        profileSignature: profileKey,
      });
      poolsRef.current = loaded;
      showOccasion(occasionRef.current, wearable);
      setLookIndex(0);

      fadeIn(fadeAnim, 300).start();

      // Copy for every tab is fetched in the background, in parallel, and only
      // for tabs that do not already have it cached for this slot. The view
      // is already interactive; each tab's wording upgrades in place as it
      // arrives.
      const missing = HOME_OCCASIONS.filter(key => !loaded.copy[key]?.length);
      missing.forEach(key => {
        trendLinesPromise
          .then(trendLines =>
            dailyOutfitService.rankOccasion(loaded.pools[key], key, {
              slot: loaded.slot,
              weather: weatherContext,
              archetypes: matchContext?.styleArchetypes,
              avoidRules,
              profileSignature: profileKey,
              trendLines,
            })
          )
          .then(copy => {
            if (!copy || poolsRef.current !== loaded) return;
            loaded.copy[key] = copy;
            // Only repaint if the member is still looking at this tab.
            if (occasionRef.current === (key as OccasionType)) showOccasion(occasionRef.current, items);
          })
          .catch(() => undefined);
      });
    } catch (error) {
      console.error("Error loading today's looks:", error);
      // Everything below the chips lives inside an Animated.View that starts
      // at opacity 0 and is only faded in once the looks exist. A failed load
      // never reached that fade, leaving a permanently blank view.
      setLoadFailed(true);
      fadeIn(fadeAnim, 200).start();
    } finally {
      setLoading(false);
      setCurating(false);
      setRefreshing(false);
    }
  };

  // Built when the view opens, and again whenever the closet's contents
  // change - a piece added a moment ago belongs in today's look.
  useEffect(() => {
    loadDressMeToday(occasion);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [closetKey]);

  const handleRefresh = () => {
    setRefreshing(true);
    // Pulling to refresh asks for what is on the server now, not the shared copy.
    invalidateUserDataCaches();
    // A refresh rebuilds the pools; edits belonged to the outgoing looks.
    setLookOverrides({});
    setSwapTargetId(null);
    loadDressMeToday(occasion);
  };

  // This view stays mounted behind the profile builder, so a profile saved
  // there (new archetypes, avoid rules, department) left the looks built for
  // the old one. Rebuilt on the next focus - and only when the profile
  // actually changed.
  useProfileRevisionReload(() => {
    handleRefresh();
  });

  // Synchronous. No await, no network - the pools for every tab were built on
  // load, so this is a lookup and a setState.
  const handleOccasionPress = (value: OccasionType) => {
    occasionRef.current = value;
    setOccasion(value);
    if (!poolsRef.current) {
      // Tapped mid-initial-load; the full load will paint the right tab.
      return;
    }
    showOccasion(value, closetItemsRef.current);
    setLookIndex(0);
    setSwapTargetId(null);
  };

  // The look counter's arrows. Distinct from swapping a piece: this pages
  // through the three composed looks for the tab.
  const goToLook = (delta: number) => {
    if (recommendations.length === 0) return;
    setSwapTargetId(null);
    setLookIndex((lookIndex + delta + recommendations.length) % recommendations.length);
  };

  const handleSave = async () => {
    if (!look || savingLook) return;
    setSavingLook(true);
    try {
      // Saved looks display the occasion, so store the chip the user chose
      // ('Weekend'), not the engine's key ('casual').
      const occasionLabel =
        OCCASION_OPTIONS.find(option => option.value === look.occasion)?.label || look.occasion;
      await outfitsService.create(
        getCurrentUserId(),
        look.items.map(item => item.id),
        occasionLabel,
        look.title
      );
      showToast('Look saved!', 'success');
      // Something went right: counted toward the rating prompt (ratingPolicy.ts).
      ratingPrompt.goodMoment();
    } catch (error) {
      console.error('Error saving look:', error);
      showToast('Failed to save look', 'error');
    } finally {
      setSavingLook(false);
    }
  };

  // The rendered look is the engine's composition with the user's swaps laid
  // over it. Saving saves what is on screen, not what was first proposed.
  const baseLook = recommendations[lookIndex];
  const lookEdited = !!(baseLook && lookOverrides[baseLook.id]);
  const look = baseLook
    ? { ...baseLook, items: lookOverrides[baseLook.id] ?? baseLook.items }
    : undefined;

  const swapTarget = swapTargetId ? look?.items.find(i => i.id === swapTargetId) ?? null : null;
  // Alternates come from wherever the look itself came from: the wearable
  // closet normally, the starter catalogue pool in starter mode.
  const swapSource = starterMode
    ? (poolsRef.current?.pools[occasion as OccasionKey] || []).flatMap(c => c.items)
    : closetItemsRef.current;
  const alternates =
    swapTarget && look
      ? dailyOutfitService.rankAlternates(swapTarget, look.items, swapSource, occasion as OccasionKey)
      : [];

  const applySwap = (replacement: Item) => {
    if (!baseLook || !swapTarget) return;
    const items = (lookOverrides[baseLook.id] ?? baseLook.items).map(item =>
      item.id === swapTarget.id ? replacement : item
    );
    setLookOverrides(current => ({ ...current, [baseLook.id]: items }));
    setSwapTargetId(null);
  };

  if (loading) {
    return (
      <View style={styles.loadingContainer}>
        <ActivityIndicator size="large" color={colors.ink} />
      </View>
    );
  }

  // One tap, straight to the store (openAtStore.ts). If the store cannot be
  // opened - the piece has sold out, or the browser refused the new tab -
  // the product page opens instead, which can say why. Never a dead tap.
  const shopPiece = (productId: string, reason: 'starter look' | 'taste rail') => {
    openAtStore(productId, { surface: 'home', reason }).then(opened => {
      if (!opened) navigation.navigate('ProductDetail', { productId, surface: 'shop' });
    });
  };

  // The look is laid out as a board: every photo whole. (It used to be one
  // piece blown up across the card and cropped to fit, with the rest as
  // small cropped squares under it.) How many sit across is chosen so the
  // rows come out full:
  //   - on a phone, two across; three across for three or six pieces; and
  //     for five, the first two large with the other three under them;
  //   - on a wide screen, three across, or all four in one row.
  // A row that is still short of pieces is centred (see thumbRow).
  const pieceCount = Math.min(6, look?.items.length ?? 0);
  const wideBoard = boardWidth >= 560;
  const columnsAt = (index: number): number => {
    if (wideBoard) return pieceCount === 4 ? 4 : 3;
    if (pieceCount === 5) return index < 2 ? 2 : 3;
    return pieceCount === 3 || pieceCount === 6 ? 3 : 2;
  };
  const tileWidthAt = (index: number): number => {
    const columns = columnsAt(index);
    return boardWidth > 0
      ? Math.floor((boardWidth - BOARD_PADDING * 2 - BOARD_GAP * (columns - 1)) / columns)
      : 0;
  };
  // A store's product photo sits on white; a member's own photo on paper.
  const photoGround = starterMode ? colors.white : colors.paper;

  const lookImagesBlock = look ? (
    <View style={styles.lookCard}>
      {/* Every piece of the look, finishing pieces included: a look now
          arrives with its bag and its belt or jewellery, so the board wraps
          rather than truncating at four. */}
      <View style={styles.thumbRow} onLayout={event => setBoardWidth(event.nativeEvent.layout.width)}>
        {look.items.slice(0, 6).map((item, index) => {
          // Nothing when there is no real price (unpriced pieces used to read
          // "$0.00"). A cost-per-wear is labelled as one, and only when both
          // the price and the wear count are real; otherwise it is the price.
          const price = typeof item.price === 'number' && item.price > 0 ? item.price : null;
          const wears = typeof item.wornCount === 'number' && item.wornCount > 0 ? item.wornCount : null;
          const priceLabel =
            price === null
              ? null
              : wears !== null
                ? `$${(price / wears).toFixed(2)}/wear`
                : `$${price.toFixed(2)}`;
          const isSwapping = swapTargetId === item.id;
          const toggleSwap = () => setSwapTargetId(isSwapping ? null : item.id);
          return (
            <TouchableOpacity
              key={item.id}
              style={[styles.thumbCard, { width: tileWidthAt(index) || '30%' }, isSwapping && styles.thumbCardActive]}
              activeOpacity={0.85}
              // The role is what makes this real on web: without it the
              // element never enters the accessibility tree, so keyboard
              // activation and assistive tech treat it as decoration.
              // A starter look is made of shop products, so a tap on one
              // goes to its store; the badge in the corner swaps it. A look
              // from the member's own closet has nowhere to go, so the whole
              // tile swaps, as before.
              accessibilityRole={starterMode ? 'link' : 'button'}
              accessibilityLabel={
                starterMode
                  ? `Shop the ${item.name || item.category} at its store`
                  : `Swap the ${item.name || item.category}`
              }
              onPress={() => (starterMode ? shopPiece(item.id, 'starter look') : toggleSwap())}
            >
              {item.imageUrl ? (
                <WholePhoto uri={item.imageUrl} ground={photoGround} style={styles.thumbImage} />
              ) : (
                <View style={[styles.thumbImage, styles.thumbPlaceholder]}>
                  <Text style={styles.thumbPlaceholderText}>{item.category}</Text>
                </View>
              )}
              {starterMode ? (
                <TouchableOpacity
                  style={[styles.swapBadge, isSwapping && styles.swapBadgeActive]}
                  hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                  accessibilityRole="button"
                  accessibilityLabel={`Swap the ${item.name || item.category}`}
                  onPress={toggleSwap}
                >
                  <Ionicons name="swap-horizontal" size={12} color={isSwapping ? colors.bone : colors.ink} />
                </TouchableOpacity>
              ) : (
                <View style={[styles.swapBadge, isSwapping && styles.swapBadgeActive]}>
                  <Ionicons name="swap-horizontal" size={12} color={isSwapping ? colors.bone : colors.ink} />
                </View>
              )}
              <View style={styles.thumbMeta}>
                <Text style={styles.thumbName} numberOfLines={1}>{item.name}</Text>
                {!!priceLabel && <Text style={styles.thumbPrice}>{priceLabel}</Text>}
              </View>
            </TouchableOpacity>
          );
        })}
      </View>

      {swapTarget && (
        <View ref={swapTrayRef} style={styles.swapTray}>
          <View style={styles.swapTrayHeader}>
            <Text style={styles.swapTrayLabel}>
              SWAP THE {String(swapTarget.name || swapTarget.category).toUpperCase()}
            </Text>
            <TouchableOpacity onPress={() => setSwapTargetId(null)}>
              <Text style={styles.swapTrayClose}>CLOSE</Text>
            </TouchableOpacity>
          </View>
          {alternates.length === 0 ? (
            <Text style={styles.swapTrayEmpty}>
              Nothing else in {starterMode ? 'the catalogue' : 'your closet'} fills this slot —
              add more {(swapTarget.category || 'pieces').toLowerCase()} and I'll have options.
            </Text>
          ) : (
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              <View style={styles.swapTrayRow}>
                {alternates.slice(0, 12).map(alt => (
                  <TouchableOpacity
                    key={alt.id}
                    style={styles.swapOption}
                    activeOpacity={0.85}
                    accessibilityRole="button"
                    accessibilityLabel={`Swap in ${alt.name || alt.category}`}
                    onPress={() => applySwap(alt)}
                  >
                    {alt.imageUrl ? (
                      <WholePhoto uri={alt.imageUrl} ground={photoGround} style={styles.swapOptionImage} />
                    ) : (
                      <View style={[styles.swapOptionImage, styles.thumbPlaceholder]}>
                        <Text style={styles.thumbPlaceholderText}>{alt.category}</Text>
                      </View>
                    )}
                    <Text style={styles.swapOptionName} numberOfLines={1}>{alt.name}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </ScrollView>
          )}
        </View>
      )}
    </View>
  ) : null;

  const noteBlock = look ? (
    <View style={styles.noteCard}>
      <Text style={styles.noteQuote}>{look.reasoning[0] || look.description}</Text>
      {/* Once a piece is swapped the prose describes the original composition,
          so the label owns up to whose look this now is. */}
      <Text style={styles.noteLabel}>{lookEdited ? 'STYLIST NOTE · EDITED BY YOU' : 'STYLIST NOTE'}</Text>
    </View>
  ) : null;

  const gapBlock =
    look && look.missingPieces && look.missingPieces.length > 0 ? (
      <View style={styles.gapCard}>
        <Text style={styles.gapText}>
          This look is missing {look.missingPieces.join(' and ')} — add some to your closet to complete it.
        </Text>
      </View>
    ) : null;

  const actionBlock = look ? (
    <View style={styles.actionRow}>
      {starterMode ? (
        // Saving a look of catalogue products would write shop ids into the
        // user's outfits - these pieces are not owned yet. The primary action
        // is the honest one: go get them. There is no multi-product Shop
        // route, so the button opens the look's first piece (a catalogue
        // product, same ids the rail below opens) and says so - it used to
        // say "Shop this look" and open the generic Shop.
        look.items[0]?.id ? (
          <Button
            title="Shop the first piece"
            variant="primary"
            onPress={() =>
              navigation.navigate('ProductDetail', { productId: look.items[0].id, surface: 'shop' })
            }
            style={{ flex: 1 }}
          />
        ) : (
          <Button
            title="Browse the shop"
            variant="primary"
            onPress={() => navigation.navigate('Shop', undefined)}
            style={{ flex: 1 }}
          />
        )
      ) : (
        <Button
          title="Save this look"
          variant="primary"
          onPress={handleSave}
          loading={savingLook}
          style={{ flex: 1 }}
        />
      )}
    </View>
  ) : null;

  // A storefront of their taste: catalogue pieces ranked against the survey
  // profile, in their department, browsable before a single photo exists.
  const starterRailBlock =
    starterItems.length > 0 ? (
      <View style={styles.starterRail}>
        <Text style={styles.sectionLabel}>PIECES THAT MATCH YOUR TASTE</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.starterRailContent}>
          {starterItems.map(item => (
            <TouchableOpacity
              key={item.id}
              style={styles.starterRailCard}
              activeOpacity={0.85}
              accessibilityRole="link"
              accessibilityLabel={`Shop ${item.name} at its store`}
              onPress={() => shopPiece(item.id, 'taste rail')}
            >
              <WholePhoto uri={item.imageUrl} ground={colors.white} style={styles.starterRailImage} />
              <Text style={styles.starterRailName} numberOfLines={1}>{item.name}</Text>
              {!!item.price && <Text style={styles.starterRailPrice}>${item.price.toFixed(0)}</Text>}
            </TouchableOpacity>
          ))}
        </ScrollView>
      </View>
    ) : null;

  // The one thing a new account should actually do. Everything above it is
  // proof the app already knows them; this is how it gets personal.
  const addClosetBlock = (
    <View style={styles.addClosetCard}>
      <Text style={styles.addClosetEyebrow}>MAKE IT YOURS</Text>
      <Text style={styles.addClosetTitle}>Add your closet, and every look becomes yours</Text>
      <Text style={styles.addClosetLine}>
        Photograph a few pieces — the AI reads colour, cut and fabric, and from then on the looks,
        trends and shopping picks are built from clothes you actually own.
      </Text>
      <Button
        // "First" only when there are none yet.
        title={closetItemsRef.current.length === 0 ? 'Add your first pieces' : 'Add more pieces'}
        variant="primary"
        fullWidth
        onPress={() => navigation.navigate('AddClosetItem')}
      />
    </View>
  );

  const shopBannerBlock = (
    <TouchableOpacity
      style={styles.shopBanner}
      onPress={() =>
        navigation.navigate(
          'Shop',
          look?.missingPieces?.[0] ? { category: look.missingPieces[0] as any } : undefined
        )
      }
      activeOpacity={0.9}
    >
      <View style={styles.shopBannerCopy}>
        <Text style={styles.shopBannerLabel}>SHOP</Text>
        <Text style={styles.shopBannerTitle}>
          {look?.missingPieces && look.missingPieces.length > 0
            ? `Complete this look — shop ${look.missingPieces.join(' & ')}`
            : 'Shop pieces matched to your style'}
        </Text>
      </View>
      <View style={styles.shopBannerArrow}>
        <Ionicons name="arrow-forward" size={18} color={colors.bone} />
      </View>
    </TouchableOpacity>
  );

  return (
    <View style={styles.container}>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={Boolean(refreshing)} onRefresh={handleRefresh} />}
      >
        <Animated.View style={{ opacity: fadeAnim }}>
          <Text style={[styles.sectionLabel, styles.firstLabel]}>DRESSING FOR</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipRow} contentContainerStyle={styles.chipRowContent}>
            {OCCASION_OPTIONS.map(opt => (
              <Chip
                key={opt.value}
                label={opt.label}
                active={occasion === opt.value}
                onPress={() => handleOccasionPress(opt.value)}
                style={styles.chipSpacing}
              />
            ))}
          </ScrollView>

          <View style={styles.dressRow}>
            <Text style={styles.lookTitle} numberOfLines={2}>
              {look?.title || "Today's look"}
            </Text>
            {/* No spinner here any more - switching tabs is synchronous, so
                there is nothing to wait for. */}
            {recommendations.length > 0 ? (
              <View style={styles.lookPager}>
                {recommendations.length > 1 && (
                  <TouchableOpacity
                    style={styles.lookPagerArrow}
                    onPress={() => goToLook(-1)}
                    accessibilityRole="button"
                    accessibilityLabel="Previous look"
                  >
                    <Ionicons name="chevron-back" size={16} color={colors.ink} />
                  </TouchableOpacity>
                )}
                <Text style={styles.lookCounter}>
                  LOOK {String(lookIndex + 1).padStart(2, '0')} OF {String(recommendations.length).padStart(2, '0')}
                </Text>
                {recommendations.length > 1 && (
                  <TouchableOpacity
                    style={styles.lookPagerArrow}
                    onPress={() => goToLook(1)}
                    accessibilityRole="button"
                    accessibilityLabel="Next look"
                  >
                    <Ionicons name="chevron-forward" size={16} color={colors.ink} />
                  </TouchableOpacity>
                )}
              </View>
            ) : null}
          </View>

          {starterMode && look && (
            <View style={styles.starterBanner}>
              <Text style={styles.starterEyebrow}>STARTING YOU OFF</Text>
              <Text style={styles.starterLine}>
                {/* Said of the closet as it is: one with a few pieces in it is not "empty". */}
                {closetItemsRef.current.length === 0
                  ? 'Your closet is empty, so these looks are composed from the shop and matched to your style profile.'
                  : 'Your closet needs a few more tops, bottoms or dresses before I can build a look from it, so these looks are composed from the shop and matched to your style profile.'}{' '}
                Tap a piece to open it at its store. Add your own pieces and I dress you from your wardrobe
                instead.
              </Text>
            </View>
          )}

          {curating && !look ? (
            // Still composing. The shell is already on screen, so this stands
            // in for the look card alone. Kept distinct from the !look branch
            // below on purpose: that branch's copy talks about an empty closet
            // and no matching pieces, which would be a lie while the curation
            // calls are still in flight.
            <View style={styles.composingCard}>
              <ActivityIndicator size="small" color={colors.ink} />
              <Text style={styles.composingLine}>Composing today's looks...</Text>
            </View>
          ) : !look ? (
            // No composed look at all. Even here the screen must not be an
            // empty room: trends, taste-matched pieces and the closet CTA
            // carry it, with the plain empty card only as a last resort.
            <>
              {loadFailed ? (
                <TouchableOpacity
                  style={styles.emptyCard}
                  accessibilityRole="button"
                  accessibilityLabel="Retry loading today's looks"
                  onPress={() => loadDressMeToday(occasion)}
                >
                  <Text style={styles.emptyText}>
                    I couldn't load today's looks — check your connection and tap here to try again.
                  </Text>
                </TouchableOpacity>
              ) : (
                !starterRailBlock && (
                  <View style={styles.emptyCard}>
                    <Text style={styles.emptyText}>
                      I only have a few items to work with — add pieces to your closet and I can do a lot more for you.
                    </Text>
                  </View>
                )
              )}
              {addClosetBlock}
              {starterRailBlock}
              {shopBannerBlock}
            </>
          ) : isDesktop ? (
            // Desktop: the imagery holds the left column at editorial width;
            // the stylist's voice — note, gaps, actions, trend, shop — reads
            // as a rail beside it instead of a scroll below it. A starter
            // look is laid out the same way (one photo stretched across the
            // whole page is not a layout), with the call to add pieces in the
            // rail and the pieces to browse underneath.
            <>
              <View style={styles.lookSplit}>
                <View style={styles.lookSplitImages}>{lookImagesBlock}</View>
                <View style={styles.lookSplitAside}>
                  {noteBlock}
                  {gapBlock}
                  {actionBlock}
                  {starterMode ? addClosetBlock : shopBannerBlock}
                </View>
              </View>
              {starterMode && (
                <>
                  {starterRailBlock}
                  {shopBannerBlock}
                </>
              )}
            </>
          ) : (
            <>
              {lookImagesBlock}
              {noteBlock}
              {gapBlock}
              {actionBlock}
              {starterMode && (
                // Until the closet can make a look: the one real call to
                // action, then pieces in their taste.
                <>
                  {addClosetBlock}
                  {starterRailBlock}
                </>
              )}
              {shopBannerBlock}
            </>
          )}
        </Animated.View>
      </ScrollView>

      <Toast visible={toast.visible} message={toast.message} type={toast.type} onHide={hideToast} />
    </View>
  );
}

/** The look board's inner padding and the gap between its pieces. */
const BOARD_PADDING = 14;
const BOARD_GAP = 12;

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.bone,
  },
  content: {
    // Clears the floating tab bar.
    paddingBottom: 48,
  },
  wholePhoto: {
    overflow: 'hidden',
  },
  firstLabel: {
    marginTop: 16,
  },
  starterBanner: {
    marginHorizontal: 20,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: colors.hair,
    borderRadius: radius.md,
    padding: 14,
  },
  starterEyebrow: { ...textType.eyebrow, fontSize: 9, marginBottom: 6 },
  starterLine: { ...textType.body, fontSize: 12, lineHeight: 18, color: colors.inkMuted },
  loadingContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  composingCard: {
    marginHorizontal: 20,
    marginBottom: 16,
    paddingVertical: 34,
    borderWidth: 1,
    borderColor: colors.hair,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  composingLine: { ...textType.body, color: colors.inkMuted },
  // Desktop: imagery left, the stylist's rail right. The images column takes
  // the larger share - it is the product - and the rail holds everything the
  // stylist has to say about it at a fixed reading width.
  lookSplit: {
    flexDirection: 'row',
    gap: 28,
    alignItems: 'flex-start',
  },
  lookSplitImages: {
    flex: 1.35,
  },
  lookSplitAside: {
    flex: 1,
    gap: 0,
  },
  sectionLabel: {
    ...textType.eyebrow,
    paddingHorizontal: 20,
  },
  chipRow: {
    marginTop: 12,
  },
  chipRowContent: {
    paddingHorizontal: 20,
  },
  chipSpacing: {
    marginRight: 8,
  },
  dressRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
    marginTop: 24,
    paddingHorizontal: 20,
  },
  lookTitle: {
    flex: 1,
    fontFamily: fonts.serif,
    fontSize: 22,
    lineHeight: 27,
    color: colors.ink,
  },
  lookCounter: {
    ...textType.eyebrow,
  },
  lookPager: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  // 28pt squares around 16pt chevrons: enough finger, no visual weight.
  lookPagerArrow: {
    width: 28,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },

  // Selection needs to read at a glance: a full-strength ink frame against
  // everything else's hairlines, not an opacity nudge nobody notices.
  thumbCardActive: {
    borderWidth: 2,
    borderColor: colors.ink,
  },
  swapBadgeActive: {
    backgroundColor: colors.ink,
    borderColor: colors.ink,
  },
  // The swap affordance on every piece - a quiet chip, not a button, because
  // the whole thumb is the tap target.
  swapBadge: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 22,
    height: 22,
    borderRadius: radius.full,
    backgroundColor: colors.bone,
    borderWidth: 1,
    borderColor: colors.hair,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // The tray is inside the look's card, so it keeps the card's inner
  // margin: its label, its options and its last row all clear the border.
  swapTray: {
    borderTopWidth: 1,
    borderTopColor: colors.hair,
    paddingTop: 14,
    paddingBottom: BOARD_PADDING,
  },
  swapTrayHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
    marginBottom: 10,
    paddingHorizontal: BOARD_PADDING,
  },
  swapTrayLabel: {
    ...textType.eyebrow,
    flex: 1,
  },
  swapTrayClose: {
    ...textType.eyebrow,
    color: colors.camel,
  },
  swapTrayEmpty: {
    ...textType.body,
    fontSize: 13,
    lineHeight: 19,
    color: colors.inkMuted,
    paddingHorizontal: BOARD_PADDING,
  },
  swapTrayRow: {
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: BOARD_PADDING,
  },
  swapOption: {
    width: 96,
  },
  swapOptionImage: {
    width: '100%',
    aspectRatio: 3 / 4,
    borderRadius: radius.sm,
    backgroundColor: colors.paper,
  },
  swapOptionName: {
    fontFamily: fonts.sans,
    fontSize: 11,
    color: colors.ink,
    marginTop: 5,
  },
  lookCard: {
    marginHorizontal: 20,
    marginTop: 16,
    borderWidth: 1,
    borderColor: colors.hair,
    borderRadius: radius.md,
    // Clips the full-bleed hero image to the card's rounded corners.
    overflow: 'hidden',
    backgroundColor: colors.card,
  },
  thumbRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    padding: BOARD_PADDING,
    gap: BOARD_GAP,
  },
  // The width is set from the board's measured width (see columnsAt).
  thumbCard: {
    borderRadius: radius.sm,
  },
  // Three by four: the shape of most photos of clothes, so most fill it
  // exactly and the rest sit inside it whole.
  thumbImage: {
    width: '100%',
    aspectRatio: 3 / 4,
    borderRadius: radius.sm,
    backgroundColor: colors.paper,
  },
  thumbPlaceholder: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  thumbPlaceholderText: {
    fontFamily: fonts.serifItalic,
    fontSize: 12,
    color: colors.tobacco,
    textTransform: 'capitalize',
  },
  // The name on its own line, what it costs under it: side by side, the
  // price squeezed the name down to three letters.
  thumbMeta: {
    marginTop: 8,
    paddingHorizontal: 2,
  },
  thumbName: {
    fontFamily: fonts.sansMedium,
    fontSize: 11,
    lineHeight: 15,
    color: colors.ink,
  },
  thumbPrice: {
    fontFamily: fonts.sans,
    fontSize: 11,
    lineHeight: 15,
    color: colors.tobacco,
    marginTop: 1,
  },
  noteCard: {
    marginHorizontal: 20,
    marginTop: 16,
    paddingLeft: 16,
    borderLeftWidth: 1,
    borderLeftColor: colors.camel,
  },
  noteQuote: {
    ...textType.pullQuote,
    color: colors.ink,
  },
  noteLabel: {
    ...textType.eyebrow,
    marginTop: 8,
  },
  gapCard: {
    marginHorizontal: 20,
    marginTop: 12,
    padding: 12,
    borderRadius: radius.md,
    backgroundColor: colors.sand,
  },
  gapText: {
    ...textType.meta,
    color: colors.tobacco,
  },
  actionRow: {
    flexDirection: 'row',
    marginHorizontal: 20,
    marginTop: 20,
  },
  emptyCard: {
    marginHorizontal: 20,
    marginTop: 16,
    padding: 20,
    borderWidth: 1,
    borderColor: colors.hair,
    borderRadius: radius.md,
    backgroundColor: colors.card,
  },
  emptyText: {
    ...textType.body,
    color: colors.inkMuted,
  },

  starterRail: { marginTop: 28 },
  starterRailContent: { paddingHorizontal: 20, paddingTop: 12, gap: 12 },
  starterRailCard: { width: 128 },
  starterRailImage: { width: 128, height: 170, borderRadius: radius.sm, backgroundColor: colors.paper },
  starterRailName: {
    fontFamily: fonts.sans,
    fontSize: 11,
    color: colors.ink,
    marginTop: 6,
  },
  starterRailPrice: { fontFamily: fonts.sansSemiBold, fontSize: 11, color: colors.tobacco, marginTop: 1 },

  addClosetCard: {
    marginHorizontal: 20,
    marginTop: 28,
    padding: 20,
    backgroundColor: colors.paper,
    borderRadius: radius.md,
    borderLeftWidth: 2,
    borderLeftColor: colors.camel,
  },
  addClosetEyebrow: { ...textType.eyebrow, fontSize: 9, color: colors.camel, marginBottom: 8 },
  addClosetTitle: { fontFamily: fonts.serif, fontSize: 21, lineHeight: 26, color: colors.ink },
  addClosetLine: {
    ...textType.body,
    fontSize: 13,
    lineHeight: 19,
    color: colors.inkMuted,
    marginTop: 8,
    marginBottom: 16,
  },
  shopBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginHorizontal: 20,
    marginTop: 28,
    padding: 18,
    borderRadius: radius.md,
    backgroundColor: colors.ink,
  },
  shopBannerCopy: {
    flex: 1,
    paddingRight: 12,
  },
  shopBannerLabel: {
    fontFamily: fonts.sansSemiBold,
    fontSize: 10,
    letterSpacing: 2,
    color: colors.camel,
    marginBottom: 4,
  },
  shopBannerTitle: {
    fontFamily: fonts.serifMedium,
    fontSize: 17,
    color: colors.bone,
  },
  shopBannerArrow: {
    width: 36,
    height: 36,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.bone,
    justifyContent: 'center',
    alignItems: 'center',
  },
});
