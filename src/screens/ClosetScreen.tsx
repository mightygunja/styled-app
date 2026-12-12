import React, { useState, useEffect, useRef } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, Image, RefreshControl, TextInput, Animated, FlatList, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation, useFocusEffect, useRoute, RouteProp } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { RootStackParamList, MainTabParamList } from '../navigation/types';
import { getCurrentUserId, closetAPI } from '../services/api';
import ClosetStats from '../components/ClosetStats';
import { fadeIn } from '../utils/animations';
import { ClosetGridSkeleton } from '../components/ClosetItemSkeleton';
import { tourRef, tourSignal } from '../tour/Tour';
import TodaysLook from '../components/TodaysLook';
import { invalidateUserDataCaches } from '../services/firestore';
import { useWardrobeFocus } from '../hooks/useWardrobeFocus';
import { categoryOffered } from '../services/departmentFit';
import { colors, radius, fonts, type as textType } from '../theme/designSystem';
import { useGridColumns, padToColumns, isGridSpacer, gridItemWidth, useIsDesktopWeb } from '../theme/responsive';

type NavigationProp = NativeStackNavigationProp<RootStackParamList>;

interface ClosetItem {
  id: string;
  imageUrl: string;
  category: string;
  color: string;
  brand?: string;
  price?: number;
  wornCount: number;
  isFavorite: boolean;
}

const CATEGORIES = [
  { id: 'all', label: 'All' },
  { id: 'tops', label: 'Tops' },
  { id: 'bottoms', label: 'Bottoms' },
  { id: 'dresses', label: 'Dresses' },
  { id: 'outerwear', label: 'Outerwear' },
  { id: 'shoes', label: 'Shoes' },
  { id: 'accessories', label: 'Accessories' },
  { id: 'bags', label: 'Bags' },
];

/**
 * The Closet tab has two views of the same clothes: today's look, built
 * from them, and the pieces themselves. The look used to be Home's main
 * content; it moved here when Home became trend-led (owner's call,
 * 2026-12-10), so the recommendation and the wardrobe it is made from - and
 * the way to add to it - are one tab.
 */
type ClosetView = 'look' | 'pieces';

export default function ClosetScreen() {
  const navigation = useNavigation<NavigationProp>();
  const route = useRoute<RouteProp<MainTabParamList, 'Closet'>>();
  // The tab opens on today's look: it is what the closet is for. A piece
  // just added switches to the pieces, so the member sees it land.
  const [view, setView] = useState<ClosetView>('look');
  // null until the closet has been read once, so the first read is not
  // mistaken for "pieces were added".
  const knownCountRef = useRef<number | null>(null);
  const gridColumns = useGridColumns();
  const isDesktop = useIsDesktopWeb();
  const [items, setItems] = useState<ClosetItem[]>([]);
  const [loading, setLoading] = useState(true);
  // A failed fetch is not an empty closet - it gets its own retry state.
  const [loadError, setLoadError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [showStats, setShowStats] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<'date' | 'worn' | 'category'>('date');

  const fadeAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    fetchClosetItems();
  }, []);

  useFocusEffect(
    React.useCallback(() => {
      fetchClosetItems();
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])
  );

  const fetchClosetItems = async () => {
    try {
      // Fetch the full closet once - category switching below is a pure client-side
      // filter over `items`, so tapping a tab never needs another round trip.
      const response = await closetAPI.getItems(getCurrentUserId());
      const loaded = (response.data as any[]) || [];
      setItems(loaded as any);
      setLoadError(false);
      // Came back with more pieces than before: show them.
      if (knownCountRef.current !== null && loaded.length > knownCountRef.current) setView('pieces');
      knownCountRef.current = loaded.length;
      if (!refreshing) fadeIn(fadeAnim, 300).start();
    } catch (error) {
      console.error('Error fetching closet items:', error);
      setLoadError(true);
      // The list fades in on success only; without this the retry block
      // would sit at opacity 0.
      fadeAnim.setValue(1);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  const handleRefresh = () => {
    setRefreshing(true);
    // Pulling to refresh asks for what is on the server now, not the shared copy.
    invalidateUserDataCaches();
    fetchClosetItems();
  };

  const handleRetry = () => {
    setLoading(true);
    fetchClosetItems();
  };

  // Home's "Open in Closet" (and any link) can name the view to open on. The
  // request is used once and cleared, so a later visit to the tab is not
  // dragged back to it.
  const requestedView = route.params?.view;
  useEffect(() => {
    if (!requestedView) return;
    setView(requestedView);
    (navigation as any).setParams({ view: undefined });
  }, [requestedView, navigation]);

  const showLook = () => {
    setView('look');
    // The first-run guide's "today's look" step ends here (no-op otherwise).
    tourSignal('closet.look');
  };

  // Changes when the closet's contents do, so today's look is rebuilt with a
  // piece that was just added (see TodaysLook's closetKey).
  const closetKey = items.map(item => item.id).sort().join(',');

  const wardrobeFocus = useWardrobeFocus();
  const handleAddItem = () =>navigation.navigate('AddClosetItem');
  const handleItemPress = (item: ClosetItem) =>navigation.navigate('ClosetItemDetail', { closetItemId: item.id });

  let filteredItems = selectedCategory === 'all' ? items : items.filter(item =>item.category === selectedCategory);

  if (searchQuery.trim()) {
    const query = searchQuery.toLowerCase();
    filteredItems = filteredItems.filter(item =>item.category?.toLowerCase().includes(query) ||
      item.brand?.toLowerCase().includes(query) ||
      item.color?.toLowerCase().includes(query)
    );
  }

  filteredItems = [...filteredItems].sort((a, b) => {
    switch (sortBy) {
      case 'worn':
        return (b.wornCount || 0) - (a.wornCount || 0);
      case 'category':
        return (a.category || '').localeCompare(b.category || '');
      default:
        return 0;
    }
  });

  const itemsByCategory = items.reduce((acc, item) => {
    // One item saved without a category must not take the whole tab down.
    const key = item.category || 'uncategorised';
    acc[key] = (acc[key] || 0) + 1;
    return acc;
  }, {} as Record<string, number>);

  const mostWornItems = [...items]
    .sort((a, b) => (b.wornCount || 0) - (a.wornCount || 0))
    .slice(0, 3)
    .map(item => ({ name: item.brand || item.category || 'Uncategorised', wornCount: item.wornCount || 0 }));

  const leastWornItems = [...items]
    .sort((a, b) => (a.wornCount || 0) - (b.wornCount || 0))
    .slice(0, 3)
    .map(item => ({ name: item.brand || item.category || 'Uncategorised', wornCount: item.wornCount || 0 }));

  const totalWears = items.reduce((sum, item) =>sum + (item.wornCount || 0), 0);
  const avgWearsPerPiece = items.length >0 ? (totalWears / items.length).toFixed(1) : '0';

  const sortLabel = sortBy === 'date' ? 'NEWEST' : sortBy === 'worn' ? 'MOST WORN' : 'CATEGORY';
  const cycleSort = () => setSortBy(sortBy === 'date' ? 'worn' : sortBy === 'worn' ? 'category' : 'date');

  /**
   * The head of the My closet view: the tools for the closet, the search and
   * the category tabs. It is the first thing IN the list, not a fixed band
   * above it, so on a phone the pieces get the whole screen once the member
   * starts to scroll. (All of this used to sit in the screen's fixed header,
   * above both views: seven rows before the first piece.)
   */
  const piecesHeader = (inList: boolean) => (
    <View style={inList ? styles.piecesHeaderInList : undefined}>
      {/* wornCount is a lifetime counter, so the copy claims no more than that. */}
      {items.length > 0 && (
        <Text style={styles.insightLine}>
          Worn on average <Text style={styles.insightAccent}>{avgWearsPerPiece}×</Text> per piece so far.
        </Text>
      )}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.headerActionScroll}
          contentContainerStyle={styles.headerActionRow}
        >
          {[
            { icon: 'stats-chart-outline' as const, label: 'Analytics', onPress: () =>navigation.navigate('ClosetAnalytics') },
            { icon: 'sparkles-outline' as const, label: 'Outfit Builder', onPress: () =>navigation.navigate('SmartOutfitBuilder') },
            { icon: 'folder-outline' as const, label: 'Organize', onPress: () =>navigation.navigate('ClosetOrganization') },
            { icon: 'bag-handle-outline' as const, label: 'In-Store Check', onPress: () =>navigation.navigate('InStoreCheck') },
            { icon: 'storefront-outline' as const, label: 'Shop', onPress: () =>navigation.navigate('Shop') },
            { icon: 'leaf-outline' as const, label: 'Sustainability', onPress: () =>navigation.navigate('Sustainability') },
          ].map(action => (
            <TouchableOpacity
              key={action.label}
              style={styles.actionChip}
              onPress={action.onPress}
              activeOpacity={0.8}
            >
              <Ionicons name={action.icon} size={15} color={colors.ink} />
              <Text style={styles.actionChipText}>{action.label}</Text>
            </TouchableOpacity>
          ))}
          <TouchableOpacity
            style={[styles.actionChip, showStats && styles.actionChipActive]}
            onPress={() =>setShowStats(!showStats)}
            activeOpacity={0.8}
          >
            <Ionicons name={showStats ? 'chevron-up' : 'chevron-down'} size={15} color={showStats ? colors.card : colors.ink} />
            <Text style={[styles.actionChipText, showStats && styles.actionChipTextActive]}>Stats</Text>
          </TouchableOpacity>
        </ScrollView>
      <View style={styles.searchRow}>
        <TextInput
          style={styles.searchInput}
          placeholder="Search by category, brand, or color..."
          placeholderTextColor={colors.inkFaint}
          value={searchQuery}
          onChangeText={setSearchQuery}
          clearButtonMode="while-editing"
        />
        {/* One control for the order instead of a row of three chips. */}
        <TouchableOpacity
          style={styles.sortCycle}
          onPress={cycleSort}
          activeOpacity={0.8}
          accessibilityRole="button"
          accessibilityLabel={`Sorted by ${sortLabel.toLowerCase()}. Tap to change the order.`}
        >
          <Ionicons name="swap-vertical" size={14} color={colors.ink} />
          <Text style={styles.sortCycleText}>{sortLabel}</Text>
        </TouchableOpacity>
      </View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.categoryScroll}
        contentContainerStyle={styles.categoryContainer}
      >
        {CATEGORIES.filter(category =>
          categoryOffered(category.id, wardrobeFocus, items.some(item => item.category === 'dresses'))
        ).map(category => (
          <TouchableOpacity
            key={category.id}
            style={[styles.categoryTab, selectedCategory === category.id && styles.categoryTabActive]}
            onPress={() =>setSelectedCategory(category.id)}
          >
            <Text style={[styles.categoryText, selectedCategory === category.id && styles.categoryTextActive]}>
              {category.label.toUpperCase()}
            </Text>
          </TouchableOpacity>
        ))}
      </ScrollView>
      {showStats && items.length > 0 ? (
        <View style={styles.statsContainer}>
          <ClosetStats
            totalItems={items.length}
            itemsByCategory={itemsByCategory}
            mostWornItems={mostWornItems}
            leastWornItems={leastWornItems}
          />
        </View>
      ) : null}
    </View>
  );

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <View style={styles.headerTop}>
          <View>
            <Text style={styles.sectionLabel}>YOUR CLOSET</Text>
            <Text style={styles.title}>
              <Text style={styles.titleAccent}>{loadError && items.length === 0 ? '–' : items.length}</Text> pieces
            </Text>
          </View>
          <TouchableOpacity
            ref={tourRef('closet.add')}
            style={styles.addButton}
            onPress={handleAddItem}
            activeOpacity={0.8}
          >
            <Text style={styles.addButtonText}>+ ADD</Text>
          </TouchableOpacity>
        </View>
        {/* The two views of the closet. */}
        <View style={[styles.viewSwitch, isDesktop && styles.viewSwitchWide]} accessibilityRole="tablist">
          <TouchableOpacity
            ref={tourRef('closet.look')}
            style={[styles.viewTab, view === 'look' && styles.viewTabActive]}
            onPress={showLook}
            activeOpacity={0.85}
            accessibilityRole="tab"
            accessibilityState={{ selected: view === 'look' }}
            accessibilityLabel="Today's look, from your closet"
          >
            <Text style={[styles.viewTabText, view === 'look' && styles.viewTabTextActive]}>TODAY'S LOOK</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.viewTab, view === 'pieces' && styles.viewTabActive]}
            onPress={() => setView('pieces')}
            activeOpacity={0.85}
            accessibilityRole="tab"
            accessibilityState={{ selected: view === 'pieces' }}
            accessibilityLabel="My closet: the pieces you own"
          >
            <Text style={[styles.viewTabText, view === 'pieces' && styles.viewTabTextActive]}>MY CLOSET</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Today's look stays mounted behind the pieces, so going back to it is
          instant and keeps the occasion, the look and any swaps as they were.
          It waits for the closet to be read once, so it is built one time. */}
      {loading ? (
        view === 'look' && (
          <View style={styles.lookWaiting}>
            <ActivityIndicator size="large" color={colors.ink} />
          </View>
        )
      ) : (
        <View style={[styles.lookView, view !== 'look' && styles.hiddenView]}>
          <TodaysLook closetKey={closetKey} />
        </View>
      )}

      <View style={[styles.piecesView, view !== 'pieces' && styles.hiddenView]}>
      {loading ? (
        <ScrollView style={styles.content}>
          {piecesHeader(false)}
          <ClosetGridSkeleton count={6} />
        </ScrollView>
      ) : (
        <Animated.FlatList
          // numColumns can't change on a mounted list, so the key remounts it
          // when a browser resize crosses a breakpoint.
          key={`closet-grid-${gridColumns}`}
          style={[styles.content, { opacity: fadeAnim }]}
          data={padToColumns(filteredItems, gridColumns)}
          keyExtractor={(item: ClosetItem) =>item.id}
          numColumns={gridColumns}
          columnWrapperStyle={styles.gridRow}
          contentContainerStyle={styles.gridContent}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={handleRefresh} />}
          removeClippedSubviews
          initialNumToRender={8}
          maxToRenderPerBatch={8}
          windowSize={7}
          ListHeaderComponent={piecesHeader(true)}
          ListEmptyComponent={
            loadError ? (
              <TouchableOpacity
                style={styles.placeholder}
                onPress={handleRetry}
                activeOpacity={0.8}
                accessibilityRole="button"
                accessibilityLabel="Retry loading your closet"
              >
                <Ionicons name="cloud-offline-outline" size={26} color={colors.inkFaint} />
                <Text style={[styles.placeholderText, styles.placeholderErrorText]}>
                  Couldn't load your closet
                </Text>
                <Text style={styles.placeholderSubtext}>Tap to retry.</Text>
              </TouchableOpacity>
            ) : searchQuery.trim() ? (
              // A search with no hits is not an empty closet.
              <TouchableOpacity
                style={styles.placeholder}
                onPress={() => setSearchQuery('')}
                activeOpacity={0.8}
                accessibilityRole="button"
                accessibilityLabel="Clear search"
              >
                <Text style={styles.placeholderText}>
                  Nothing matches "{searchQuery.trim()}"
                </Text>
                <Text style={styles.placeholderSubtext}>Tap to clear the search.</Text>
              </TouchableOpacity>
            ) : (
            <View style={styles.placeholder}>
              <Text style={styles.placeholderText}>
                {selectedCategory === 'all' ? 'Your closet is empty' : `No ${selectedCategory} yet`}
              </Text>
              <Text style={styles.placeholderSubtext}>Tap + Add to add your first item</Text>
            </View>
            )
          }
          renderItem={({ item, index }: { item: ClosetItem; index: number }) => {
            if (isGridSpacer(item)) return <View style={{ width: gridItemWidth(gridColumns) }} />;
            // Only once it has actually been worn - a never-worn piece has no per-wear cost.
            const costPerWear = item.price && item.wornCount > 0
              ? (item.price / item.wornCount).toFixed(2)
              : undefined;
            return (
              <TouchableOpacity
                // The first piece is what the first-run guide points at once it has been added.
                ref={index === 0 ? tourRef('closet.first') : undefined}
                style={[styles.gridItem, { width: gridItemWidth(gridColumns) }]}
                onPress={() =>handleItemPress(item)}
                activeOpacity={0.85}
              >
                <View style={styles.gridImageWrap}>
                  {item.imageUrl ? (
                    <Image source={{ uri: item.imageUrl }} style={styles.itemImage} resizeMode="cover" />
                  ) : (
                    // Receipt-imported items arrive without a photo; the tile
                    // says so and tapping through to the item lets you add one.
                    <View style={styles.photoNeeded}>
                      <Ionicons name="camera-outline" size={22} color={colors.inkFaint} />
                      <Text style={styles.photoNeededText}>Add photo</Text>
                    </View>
                  )}
                  {item.wornCount >0 && (
                    <View style={styles.wornBadge}>
                      <Text style={styles.wornBadgeText}>{item.wornCount}×</Text>
                    </View>
                  )}
                </View>
                <Text style={styles.itemName} numberOfLines={1}>
                  {item.brand || item.category || 'Uncategorised'}
                </Text>
                <View style={styles.itemMetaRow}>
                  <Text style={styles.itemMeta} numberOfLines={1}>
                    {(item.category || 'uncategorised').toUpperCase()}
                  </Text>
                  {costPerWear && <Text style={styles.itemCostPerWear}>${costPerWear}/wear</Text>}
                </View>
              </TouchableOpacity>
            );
          }}
        />
      )}
      </View>

      {/* The round add button belongs to the pieces. Over today's look it only
          covered the photos; "+ ADD" in the header is there in both views. */}
      {view === 'pieces' && (
        <TouchableOpacity
          style={styles.fab}
          onPress={handleAddItem}
          activeOpacity={0.85}
          accessibilityRole="button"
          accessibilityLabel="Add an item to your closet"
        >
          <Ionicons name="add" size={28} color={colors.bone} />
        </TouchableOpacity>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.bone,
  },
  // The fixed part of the screen: the count, "+ ADD" and the switch. Nothing else.
  header: {
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.hair,
  },
  headerTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-end',
  },
  sectionLabel: {
    ...textType.eyebrow,
    marginBottom: 6,
  },
  title: {
    fontFamily: fonts.sans,
    fontSize: 28,
    color: colors.ink,
  },
  titleAccent: {
    fontFamily: fonts.serifItalic,
    color: colors.camel,
    fontSize: 30,
  },
  addButton: {
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.ink,
    paddingVertical: 8,
    paddingHorizontal: 14,
  },
  addButtonText: {
    fontFamily: fonts.sansSemiBold,
    fontSize: 10,
    letterSpacing: 1.4,
    color: colors.ink,
  },
  insightLine: {
    ...textType.body,
    fontSize: 13,
    color: colors.inkMuted,
    marginTop: 14,
    paddingHorizontal: 20,
  },
  insightAccent: {
    fontFamily: fonts.sansSemiBold,
    color: colors.ink,
  },
  headerActionScroll: {
    marginTop: 12,
    flexGrow: 0,
  },
  headerActionRow: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 20,
  },
  actionChip: {
    borderRadius: radius.full,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 36,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: colors.hair,
  },
  actionChipActive: {
    backgroundColor: colors.ink,
    borderColor: colors.ink,
  },
  actionChipText: {
    fontFamily: fonts.sansSemiBold,
    fontSize: 11,
    letterSpacing: 0.4,
    color: colors.ink,
  },
  actionChipTextActive: {
    color: colors.card,
  },
  // The switch between the two views: one capsule, the chosen half filled.
  viewSwitch: {
    flexDirection: 'row',
    marginTop: 14,
    padding: 3,
    borderRadius: radius.full,
    backgroundColor: colors.sand,
  },
  // On a wide screen the switch is a control, not a banner across the page.
  viewSwitchWide: {
    alignSelf: 'flex-start',
    width: 440,
  },
  viewTab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    borderRadius: radius.full,
  },
  viewTabActive: {
    backgroundColor: colors.espresso,
  },
  viewTabText: {
    fontFamily: fonts.sansSemiBold,
    fontSize: 11,
    letterSpacing: 1.4,
    color: colors.tobacco,
  },
  viewTabTextActive: {
    color: colors.bone,
  },
  lookView: {
    flex: 1,
  },
  lookWaiting: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  piecesView: {
    flex: 1,
  },
  hiddenView: {
    display: 'none',
  },
  statsContainer: {
    paddingHorizontal: 16,
    paddingTop: 16,
    borderBottomWidth: 1,
    borderBottomColor: colors.hair,
  },
  // Inside the list the head runs edge to edge: it cancels the grid's own
  // padding (gridContent) and puts the same gap back under itself.
  piecesHeaderInList: {
    marginHorizontal: -16,
    marginTop: -16,
    marginBottom: 16,
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 20,
    paddingTop: 14,
    paddingBottom: 4,
  },
  searchInput: {
    flex: 1,
    borderRadius: radius.md,
    backgroundColor: colors.card,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontFamily: fonts.sans,
    fontSize: 14,
    borderWidth: 1,
    borderColor: colors.hair,
    color: colors.ink,
  },
  sortCycle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 44,
    paddingHorizontal: 14,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.hair,
    backgroundColor: colors.card,
  },
  sortCycleText: {
    fontFamily: fonts.sansSemiBold,
    fontSize: 10,
    letterSpacing: 1.2,
    color: colors.ink,
  },
  categoryScroll: {
    flexGrow: 0,
    borderBottomWidth: 1,
    borderBottomColor: colors.hair,
  },
  categoryContainer: {
    paddingHorizontal: 20,
    paddingVertical: 12,
    gap: 8,
    alignItems: 'center',
  },
  categoryTab: {
    paddingHorizontal: 6,
    paddingVertical: 4,
    marginRight: 16,
    borderBottomWidth: 2,
    borderBottomColor: 'transparent',
  },
  categoryTabActive: {
    borderBottomColor: colors.ink,
  },
  categoryText: {
    fontFamily: fonts.sansMedium,
    fontSize: 11,
    letterSpacing: 1.2,
    color: colors.inkFaint,
  },
  categoryTextActive: {
    color: colors.ink,
  },
  content: {
    flex: 1,
  },
  placeholder: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingTop: 100,
    paddingHorizontal: 40,
  },
  placeholderText: {
    fontFamily: fonts.serif,
    fontSize: 18,
    color: colors.ink,
    textAlign: 'center',
    marginBottom: 8,
  },
  placeholderErrorText: {
    marginTop: 10,
  },
  placeholderSubtext: {
    ...textType.meta,
    textAlign: 'center',
  },
  gridContent: {
    padding: 16,
    // Clears the floating add button so it never covers the last row.
    paddingBottom: 96,
  },
  gridRow: {
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  gridItem: {
    width: '48%',
  },
  gridImageWrap: {
    borderRadius: radius.sm,
    aspectRatio: 0.85,
    backgroundColor: colors.paper,
    position: 'relative',
  },
  itemImage: {
    borderRadius: radius.sm,
    width: '100%',
    height: '100%',
  },
  photoNeeded: {
    borderRadius: radius.md,
    width: '100%',
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.hair,
    borderStyle: 'dashed',
  },
  photoNeededText: {
    fontFamily: fonts.sansMedium,
    fontSize: 11,
    color: colors.inkFaint,
    marginTop: 6,
  },
  wornBadge: {
    borderRadius: radius.full,
    position: 'absolute',
    top: 8,
    right: 8,
    backgroundColor: colors.card,
    paddingHorizontal: 6,
    paddingVertical: 3,
  },
  wornBadgeText: {
    fontFamily: fonts.sansMedium,
    fontSize: 10,
    color: colors.ink,
  },
  itemName: {
    fontFamily: fonts.sans,
    fontSize: 13,
    color: colors.ink,
    marginTop: 8,
  },
  itemMetaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 2,
  },
  itemMeta: {
    fontFamily: fonts.sans,
    fontSize: 10,
    letterSpacing: 0.8,
    color: colors.inkFaint,
    flex: 1,
  },
  itemCostPerWear: {
    fontFamily: fonts.sans,
    fontSize: 10,
    color: colors.tobacco,
  },
  fab: {
    position: 'absolute',
    bottom: 24,
    right: 24,
    width: 56,
    height: 56,
    borderRadius: radius.full,
    // The tab's primary action, so it carries the action colour.
    backgroundColor: colors.rust,
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: colors.ink,
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.25,
    shadowRadius: 16,
    elevation: 8,
  },
});
