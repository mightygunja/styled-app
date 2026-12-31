import React from 'react';
import { Text, View, ActivityIndicator, Platform } from 'react-native';
import { TourNavigator, TourOverlay, TourProvider, tourSignal } from '../tour/Tour';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { NavigationContainer, createNavigationContainerRef } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { RootStackParamList, MainTabParamList } from './types';

/**
 * Lazy screen loader. React Navigation takes `component={X}`, so wrapping the
 * Suspense boundary INSIDE a stable component keeps every existing
 * <Stack.Screen> registration untouched - only the import line changes.
 *
 * Must stay module-scope: a component identity created during render would
 * remount the screen on every parent render.
 */
// Every lazily-loaded screen's loader, so they can be fetched ahead of need.
const screenLoaders: Array<() => Promise<unknown>> = [];
let screensPreloaded = false;

/**
 * Loads the code for every lazy screen in the background, one at a time, a
 * couple of seconds after the signed-in app is on screen.
 *
 * Each screen is its own chunk on the web, fetched the first time it is
 * opened - so the first visit to Shop, the Trend Report, a closet item and
 * so on showed a blank page for the length of a network request. Fetching
 * them while the user is reading Home means the code is already there when
 * they tap. Sequential and spaced out so it never competes with the screen
 * they are actually using; a failed fetch is simply retried on demand.
 */
function preloadScreens(): void {
  if (screensPreloaded) return;
  screensPreloaded = true;
  let index = 0;
  const next = () => {
    const loader = screenLoaders[index++];
    if (!loader) return;
    const again = () => setTimeout(next, 120);
    loader().then(again, again);
  };
  setTimeout(next, 2500);
}

function lazyScreen(loader: () => Promise<{ default: React.ComponentType<any> }>) {
  screenLoaders.push(loader);
  const Lazy = React.lazy(loader);
  return function LazyScreen(props: any) {
    return (
      <React.Suspense
        fallback={<View style={{ flex: 1, backgroundColor: colors.bone }} />}
      >
        <Lazy {...props} />
      </React.Suspense>
    );
  };
}

import HomeScreen from '../screens/HomeScreen';
import ClosetScreen from '../screens/ClosetScreen';
const LookDetailScreen = lazyScreen(() => import('../screens/LookDetailScreen'));
const PaletteDetailScreen = lazyScreen(() => import('../screens/PaletteDetailScreen'));
const AddClosetItemScreen = lazyScreen(() => import('../screens/AddClosetItemScreen'));
const ClosetItemDetailScreen = lazyScreen(() => import('../screens/ClosetItemDetailScreen'));
const SimilarItemsScreen = lazyScreen(() => import('../screens/SimilarItemsScreen'));
const FavoritesScreen = lazyScreen(() => import('../screens/FavoritesScreen'));
const OutfitBuilderScreen = lazyScreen(() => import('../screens/OutfitBuilderScreen'));
const SavedOutfitsScreen = lazyScreen(() => import('../screens/SavedOutfitsScreen'));
const OutfitPlannerScreen = lazyScreen(() => import('../screens/OutfitPlannerScreen'));
const PackingListScreen = lazyScreen(() => import('../screens/PackingListScreen'));
const ResaleScreen = lazyScreen(() => import('../screens/ResaleScreen'));
const TryOnScreen = lazyScreen(() => import('../screens/TryOnScreen'));
const ReceiptImportScreen = lazyScreen(() => import('../screens/ReceiptImportScreen'));
const ClosetSharingScreen = lazyScreen(() => import('../screens/ClosetSharingScreen'));
const EditsScreen = lazyScreen(() => import('../screens/EditsScreen'));
const EditDetailScreen = lazyScreen(() => import('../screens/EditDetailScreen'));
const EditReviewScreen = lazyScreen(() => import('../screens/EditReviewScreen'));
const StylistAvailabilityScreen = lazyScreen(() => import('../screens/StylistAvailabilityScreen'));
const StylistApplicationScreen = lazyScreen(() => import('../screens/StylistApplicationScreen'));
const StylistApplicationsAdminScreen = lazyScreen(() => import('../screens/StylistApplicationsAdminScreen'));
const AdminScreen = lazyScreen(() => import('../screens/AdminScreen'));
const AdminMembersScreen = lazyScreen(() => import('../screens/AdminMembersScreen'));
const AdminReportsScreen = lazyScreen(() => import('../screens/AdminReportsScreen'));
const BlockedMembersScreen = lazyScreen(() => import('../screens/BlockedMembersScreen'));
const AffiliateAnalyticsScreen = lazyScreen(() => import('../screens/AffiliateAnalyticsScreen'));
const TrendDeskAdminScreen = lazyScreen(() => import('../screens/TrendDeskAdminScreen'));
const SmartOutfitBuilderScreen = lazyScreen(() => import('../screens/SmartOutfitBuilderScreen'));
const ClosetAnalyticsScreen = lazyScreen(() => import('../screens/ClosetAnalyticsScreen'));
const StylistMarketplaceScreen = lazyScreen(() => import('../screens/StylistMarketplaceScreen'));
const StylistDetailScreen = lazyScreen(() => import('../screens/StylistDetailScreen'));
const VideoCallScreen = lazyScreen(() => import('../screens/VideoCallScreen'));
const SessionNotesScreen = lazyScreen(() => import('../screens/SessionNotesScreen'));
const MySessionsScreen = lazyScreen(() => import('../screens/MySessionsScreen'));
const BeforeAfterPhotosScreen = lazyScreen(() => import('../screens/BeforeAfterPhotosScreen'));
const SubmitReviewScreen = lazyScreen(() => import('../screens/SubmitReviewScreen'));
const StylistDashboardScreen = lazyScreen(() => import('../screens/StylistDashboardScreen'));
const UserProfileScreen = lazyScreen(() => import('../screens/UserProfileScreen'));
const EditProfileScreen = lazyScreen(() => import('../screens/EditProfileScreen'));
const FollowersScreen = lazyScreen(() => import('../screens/FollowersScreen'));
const FollowingScreen = lazyScreen(() => import('../screens/FollowingScreen'));
const SocialFeedScreen = lazyScreen(() => import('../screens/SocialFeedScreen'));
const CreatePostScreen = lazyScreen(() => import('../screens/CreatePostScreen'));
const PostDetailScreen = lazyScreen(() => import('../screens/PostDetailScreen'));
const MessagesScreen = lazyScreen(() => import('../screens/MessagesScreen'));
const ChatScreen = lazyScreen(() => import('../screens/ChatScreen'));
const NotificationsScreen = lazyScreen(() => import('../screens/NotificationsScreen'));
const ExploreScreen = lazyScreen(() => import('../screens/ExploreScreen'));
const ChallengesScreen = lazyScreen(() => import('../screens/ChallengesScreen'));
const ChallengeDetailScreen = lazyScreen(() => import('../screens/ChallengeDetailScreen'));
const GroupsScreen = lazyScreen(() => import('../screens/GroupsScreen'));
const GroupDetailScreen = lazyScreen(() => import('../screens/GroupDetailScreen'));
const EventDetailScreen = lazyScreen(() => import('../screens/EventDetailScreen'));
const StyleAnalysisScreen = lazyScreen(() => import('../screens/StyleAnalysisScreen'));
const SmartRecommendationsScreen = lazyScreen(() => import('../screens/SmartRecommendationsScreen'));
import StylingAssistantScreen from '../screens/StylingAssistantScreen';
const SmartSearchScreen = lazyScreen(() => import('../screens/SmartSearchScreen'));
const TrendInsightsScreen = lazyScreen(() => import('../screens/TrendInsightsScreen'));
const ClosetOrganizationScreen = lazyScreen(() => import('../screens/ClosetOrganizationScreen'));
const SustainabilityScreen = lazyScreen(() => import('../screens/SustainabilityScreen'));

const CarbonCalculatorScreen = lazyScreen(() => import('../screens/CarbonCalculatorScreen'));
const SettingsScreen = lazyScreen(() => import('../screens/SettingsScreen'));
import MoreScreen from '../screens/MoreScreen';
const RecommendationsScreen = lazyScreen(() => import('../screens/RecommendationsScreen'));
const StyleProfileBuilderScreen = lazyScreen(() => import('../screens/StyleProfileBuilderScreen'));
const ColorAnalysisScreen = lazyScreen(() => import('../screens/ColorAnalysisScreen'));
const BodyAnalysisScreen = lazyScreen(() => import('../screens/BodyAnalysisScreen'));
const InStoreCheckScreen = lazyScreen(() => import('../screens/InStoreCheckScreen'));
const ShopScreen = lazyScreen(() => import('../screens/ShopScreen'));
const ProductDetailScreen = lazyScreen(() => import('../screens/ProductDetailScreen'));
const WishlistScreen = lazyScreen(() => import('../screens/WishlistScreen'));
import StyleProfileScreen from '../screens/StyleProfileScreen';
const AccountScreen = lazyScreen(() => import('../screens/AccountScreen'));
const OnboardingScreen = lazyScreen(() => import('../screens/OnboardingScreen'));
import IntroScreen, { INTRO_SEEN_KEY } from '../screens/IntroScreen';
import LoginScreen from '../screens/LoginScreen';
import SignupScreen from '../screens/SignupScreen';
import { AboutScreen, PrivacyScreen, TermsScreen } from '../screens/PublicPagesScreens';
import TrendsPublicScreen from '../screens/TrendsPublicScreen';
import TrendPublicPageScreen from '../screens/TrendPublicPageScreen';
import PressScreen from '../screens/PressScreen';
import { GUIDES } from '../data/guides';
import {
  GuideCapsuleScreen,
  GuideNothingToWearScreen,
  GuideCostPerWearScreen,
  GuideColorSeasonsScreen,
  GuideBodyTypesScreen,
  GuideBodyShapeCalculatorScreen,
  GuideWardrobeGapsScreen,
  GuideWeddingGuestScreen,
  GuideClosetOrganizationScreen,
  GuideWorkWardrobeScreen,
  GuideSustainableScreen,
  GuideWhatsInStyleScreen,
  GuideWearTrendsScreen,
  GuideTrendBudgetScreen,
  GuideCityStyleScreen,
  GuideFabricScreen,
  GuideWinterLayeringScreen,
  GuideHolidayPartyScreen,
  GuideInterviewScreen,
} from '../screens/GuideScreens';
import { useAuth } from '../contexts/AuthContext';
import { colors } from '../theme/designSystem';
import FloatingTabBar from './FloatingTabBar';
import { useIsDesktopWeb } from '../theme/responsive';

const Stack = createNativeStackNavigator<RootStackParamList>();
const Tab = createBottomTabNavigator<MainTabParamList>();

/**
 * Desktop web content widths, per surface. Grids earn the full width;
 * column screens get a reading width so a phone-first layout never
 * stretches across a monitor. Native and mobile web are untouched.
 */
const TAB_CONTENT_WIDTH: Record<string, number> = {
  Home: 1180,
  Closet: 1240,
  StyleProfile: 800,
  StylistChat: 860,
  More: 800,
};

const STACK_CONTENT_WIDTH: Record<string, number> = {
  Intro: 560,
  Shop: 1240,
  Explore: 1240,
  Wishlist: 1240,
  Signup: 560,
  Onboarding: 640,
  ProfileSurvey: 640,
  SocialFeed: 720,
  PostDetail: 720,
};

const STACK_CONTENT_DEFAULT = 880;

function ContentFrame({ maxWidth, children }: { maxWidth: number; children: React.ReactNode }) {
  const isDesktop = useIsDesktopWeb();
  const frameRef = React.useRef<View>(null);

  // The screen scrolls inside the centred column, so a wheel over the side
  // gutters would hit dead space. Forward those wheel events to the first
  // scrollable descendant — the whole window then behaves like one page.
  React.useEffect(() => {
    if (!isDesktop) return;
    const node = frameRef.current as unknown as HTMLElement | null;
    if (!node || typeof node.addEventListener !== 'function') return;

    const findScroller = (): HTMLElement | null => {
      for (const el of Array.from(node.querySelectorAll<HTMLElement>('*'))) {
        const overflowY = getComputedStyle(el).overflowY;
        if ((overflowY === 'auto' || overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 1) {
          return el;
        }
      }
      return null;
    };

    const onWheel = (event: WheelEvent) => {
      const scroller = findScroller();
      if (!scroller) return;
      // Inside the column the browser already handles it natively.
      if (scroller.contains(event.target as Node)) return;
      scroller.scrollTop += event.deltaY;
      event.preventDefault();
    };

    node.addEventListener('wheel', onWheel, { passive: false });
    return () => node.removeEventListener('wheel', onWheel);
  }, [isDesktop]);

  if (!isDesktop) return <>{children}</>;
  return (
    <View ref={frameRef} style={{ flex: 1, backgroundColor: colors.bone, alignItems: 'center' }}>
      <View style={{ flex: 1, width: '100%', maxWidth }}>{children}</View>
    </View>
  );
}

function MainTabs() {
  const isDesktop = useIsDesktopWeb();
  // The signed-in app is up: start fetching the other screens' code.
  React.useEffect(() => {
    preloadScreens();
  }, []);
  return (
    <Tab.Navigator
      screenOptions={{
        headerShown: false,
        // On desktop the bar is a site header, so the navigator must lay
        // content out below it rather than above it.
        tabBarPosition: isDesktop ? 'top' : 'bottom',
      }}
      screenLayout={({ route, children }) => (
        <ContentFrame maxWidth={TAB_CONTENT_WIDTH[route.name] ?? STACK_CONTENT_DEFAULT}>
          {children}
        </ContentFrame>
      )}
      tabBar={props => <FloatingTabBar {...props} />}
    >
      {/* The route keeps its name (links, the guide and the audits know it as
          Home); the tab says what is on it since Home became trend-led. */}
      <Tab.Screen name="Home" component={HomeScreen} options={{ tabBarLabel: 'Trends' }} />
      <Tab.Screen name="Closet" component={ClosetScreen} options={{ tabBarLabel: 'Closet' }} />
      <Tab.Screen name="StyleProfile" component={StyleProfileScreen} options={{ tabBarLabel: 'Style' }} />
      <Tab.Screen name="StylistChat" component={StylingAssistantScreen} options={{ tabBarLabel: 'Chat' }} />
      <Tab.Screen name="More" component={MoreScreen} options={{ tabBarLabel: 'More' }} />
    </Tab.Navigator>
  );
}

// Set true only for local testing to bypass the login gate. Must stay false in
// anything committed/shipped - also see DEV_FORCE_USER_ID in firebaseApi.ts and
// devSkipAuthChecks() in firestore.rules, which need to be reverted together.
const DEV_SKIP_AUTH = false;

/**
 * Screens reachable without an account: legal pages and the style guides.
 * Registered in every navigator branch so they cold-load logged-out,
 * logged-in and mid-onboarding - a crawler or reviewer never signs in.
 * The title feeds documentTitle, which is what search results display.
 */
const PUBLIC_SCREENS: Array<{ name: string; component: React.ComponentType<any>; title?: string }> = [
  { name: 'About', component: AboutScreen, title: 'About' },
  { name: 'Privacy', component: PrivacyScreen, title: 'Privacy' },
  { name: 'Terms', component: TermsScreen, title: 'Terms' },
  { name: 'Trending', component: TrendsPublicScreen, title: 'What’s in style now' },
  // One page per trend on the current list; the screen sets its own title once the trend is known.
  { name: 'TrendPage', component: TrendPublicPageScreen, title: 'The trend report' },
  { name: 'Press', component: PressScreen, title: 'Press' },
  { name: 'GuideCapsule', component: GuideCapsuleScreen, title: 'How to Build a Capsule Wardrobe' },
  { name: 'GuideNothingToWear', component: GuideNothingToWearScreen, title: 'Full Closet, Nothing to Wear? The Fix' },
  { name: 'GuideCostPerWear', component: GuideCostPerWearScreen, title: 'Cost Per Wear, Explained' },
  { name: 'GuideColorSeasons', component: GuideColorSeasonsScreen, title: 'Color Seasons, Plainly' },
  { name: 'GuideBodyTypes', component: GuideBodyTypesScreen, title: 'Dressing for Your Body Type' },
  { name: 'GuideBodyShapeCalculator', component: GuideBodyShapeCalculatorScreen, title: 'Body Shape Calculator' },
  { name: 'GuideWardrobeGaps', component: GuideWardrobeGapsScreen, title: 'What to Buy Next: Wardrobe Gaps' },
  { name: 'GuideWeddingGuest', component: GuideWeddingGuestScreen, title: 'What to Wear to a Wedding' },
  { name: 'GuideClosetOrganization', component: GuideClosetOrganizationScreen, title: 'How to Organize Your Closet' },
  { name: 'GuideWorkWardrobe', component: GuideWorkWardrobeScreen, title: 'Building a Work Wardrobe' },
  { name: 'GuideSustainable', component: GuideSustainableScreen, title: 'Sustainable Fashion, Practically' },
  { name: 'GuideWhatsInStyle', component: GuideWhatsInStyleScreen, title: "What's in Style Right Now" },
  { name: 'GuideWearTrends', component: GuideWearTrendsScreen, title: 'How to Wear a Trend Without Losing Your Style' },
  { name: 'GuideTrendBudget', component: GuideTrendBudgetScreen, title: 'Trying a Trend on a Budget' },
  { name: 'GuideCityStyle', component: GuideCityStyleScreen, title: 'Dressing for Your City' },
  { name: 'GuideFabric', component: GuideFabricScreen, title: 'Reading Fabric: Why Material Makes the Outfit' },
  { name: 'GuideWinterLayering', component: GuideWinterLayeringScreen, title: 'How to Layer for Winter' },
  { name: 'GuideHolidayParty', component: GuideHolidayPartyScreen, title: 'What to Wear to a Holiday Party' },
  { name: 'GuideInterview', component: GuideInterviewScreen, title: 'What to Wear to a Job Interview' },
];

const publicScreens = PUBLIC_SCREENS.map(screen => (
  <Stack.Screen
    key={screen.name}
    name={screen.name as any}
    component={screen.component}
    options={{ title: screen.title }}
  />
));

/**
 * URL map for the web build. On native the same config resolves
 * styledapp:// links (app.json scheme); web ignores prefixes. Paths follow
 * the content, not the code: the browser bar reads /closet/item/abc123, back
 * and forward work, and any URL cold-loads into the right screen because web
 * output is a single page.
 *
 * Screens without an entry still navigate normally, but their generated URL
 * cannot be parsed back - a refresh or shared link on one lands on Home. Only
 * screens whose params are not URL-serializable should be left out.
 */
const linking = {
  prefixes: ['styledapp://'],
  config: {
    screens: {
      MainTabs: {
        path: '',
        screens: {
          Home: '',
          Closet: 'closet',
          StyleProfile: 'style',
          StylistChat: 'stylist',
          More: 'more',
        },
      },
      Intro: 'intro',
      Login: 'login',
      Signup: 'signup',
      Onboarding: 'welcome',
      ProfileSurvey: 'survey',
      About: 'about',
      Privacy: 'privacy',
      Terms: 'terms',
      // The public trend page; /trends stays the signed-in report.
      Trending: 'trending',
      // One trend's own page (services/trendPage.ts gives each its address).
      TrendPage: 'trending/:slug',
      Press: 'press',
      ...Object.fromEntries(GUIDES.map(g => [g.route, g.path])),
      Shop: 'shop',
      ProductDetail: 'product/:productId',
      Wishlist: 'saved',
      Explore: 'explore',
      SocialFeed: 'feed',
      CreatePost: 'feed/new',
      PostDetail: 'post/:postId',
      UserProfile: 'profile/:userId',
      Followers: 'profile/:userId/followers',
      Following: 'profile/:userId/following',
      Messages: 'messages',
      Chat: 'messages/:conversationId',
      Notifications: 'notifications',
      Challenges: 'challenges',
      ChallengeDetail: 'challenges/:challengeId',
      Groups: 'groups',
      GroupDetail: 'groups/:groupId',
      EventDetail: 'events/:eventId',
      AddClosetItem: 'closet/add',
      ClosetItemDetail: 'closet/item/:closetItemId',
      // SimilarItems deliberately has no URL: its params carry a computed,
      // non-serializable match list, so a cold load from an address bar could
      // never reconstruct them.
      // /outfits/new is the builder every in-app entry point uses; the legacy
      // manual builder keeps a URL of its own but nothing links to it.
      SmartOutfitBuilder: 'outfits/new',
      OutfitBuilder: 'outfits/manual',
      SmartRecommendations: 'outfits/ideas',
      SavedOutfits: 'outfits',
      LookDetail: 'looks/:lookId',
      PaletteDetail: 'palettes/:paletteId',
      Recommendations: 'looks',
      ClosetAnalytics: 'closet/analytics',
      ClosetOrganization: 'closet/organize',
      ClosetSharing: 'closet/sharing',
      ReceiptImport: 'closet/import',
      TryOn: 'try-on',
      StyleAnalysis: 'style/analysis',
      Settings: 'settings',
      EditProfile: 'account/profile',
      OutfitPlanner: 'planner',
      PackingList: 'packing',
      SmartSearch: 'search',
      Favorites: 'favorites',
      StyleProfileBuilder: 'style/edit',
      ColorAnalysis: 'style/colors',
      BodyAnalysis: 'style/body',
      InStoreCheck: 'check',
      TrendInsights: 'trends',
      Edits: 'edits',
      EditDetail: 'edits/:editId',
      Sustainability: 'sustainability',
      CarbonCalculator: 'carbon',
      Resale: 'resale',
      StylistMarketplace: 'stylists',
      StylistDetail: 'stylists/:stylistId',
      MySessions: 'sessions',
      Account: 'account',
      Admin: 'admin',
      AffiliateAnalytics: 'admin/affiliate',
      AdminMembers: 'admin/members',
      AdminReports: 'admin/reports',
      BlockedMembers: 'settings/blocked',
      StylistApplicationsAdmin: 'admin/stylists',
      TrendDeskAdmin: 'admin/trends',
      StylistApplication: 'apply',
    },
  },
};

const navigationRef = createNavigationContainerRef();

// What the first-run walkthrough needs from navigation (see src/tour/Tour.tsx).
const tourNavigator: TourNavigator = {
  isReady: () => navigationRef.isReady(),
  routeNames: () => (navigationRef.isReady() ? ((navigationRef.getRootState() as any)?.routeNames ?? []) : []),
  currentRoute: () => (navigationRef.isReady() ? navigationRef.getCurrentRoute()?.name : undefined),
  navigate: (name, params) => {
    // pop: go BACK to the screen when it is already underneath (the tabs,
    // from Settings or the add-a-piece sheet). Without it this navigation
    // version stacks a second copy of the tabs on top instead.
    if (navigationRef.isReady()) (navigationRef as any).navigate(name, params, { pop: true });
  },
};

/**
 * Browser tab / history titles for routes that set no options.title. A route
 * missing here reads plain "33 Trends" rather than its code name.
 */
const ROUTE_TITLES: Record<string, string> = {
  Closet: 'Closet',
  StyleProfile: 'Style',
  StylistChat: 'Stylist',
  More: 'More',
  Intro: 'Welcome',
  Login: 'Sign in',
  Signup: 'Create account',
  Onboarding: 'Welcome',
  ProfileSurvey: 'Style survey',
  LookDetail: 'Look',
  PaletteDetail: 'Palette',
  AddClosetItem: 'Add to closet',
  ClosetItemDetail: 'Closet item',
  SimilarItems: 'Similar items',
  Favorites: 'Favorites',
  SavedOutfits: 'Saved outfits',
  OutfitBuilder: 'Outfit builder',
  SmartOutfitBuilder: 'Outfit builder',
  OutfitPlanner: 'Outfit planner',
  PackingList: 'Packing list',
  Resale: 'Resale',
  TryOn: 'Try on',
  ReceiptImport: 'Import receipts',
  ClosetSharing: 'Closet sharing',
  Edits: 'Edits',
  EditDetail: 'Edit',
  EditReview: 'Review edits',
  StylistAvailability: 'Availability',
  StylistApplication: 'Become a stylist',
  StylistApplicationsAdmin: 'Stylist applications',
  Admin: 'Admin',
  AffiliateAnalytics: 'Affiliate analytics',
  AdminMembers: 'Members',
  AdminReports: 'Reports',
  BlockedMembers: 'Blocked members',
  TrendDeskAdmin: 'Trend desk',
  ClosetAnalytics: 'Closet analytics',
  StylistMarketplace: 'Stylists',
  StylistDetail: 'Stylist',
  VideoCall: 'Video call',
  SessionNotes: 'Session notes',
  MySessions: 'My sessions',
  BeforeAfterPhotos: 'Before and after',
  SubmitReview: 'Write a review',
  StylistDashboard: 'Stylist dashboard',
  UserProfile: 'Profile',
  EditProfile: 'Edit profile',
  Followers: 'Followers',
  Following: 'Following',
  SocialFeed: 'Feed',
  CreatePost: 'New post',
  PostDetail: 'Post',
  Explore: 'Explore',
  Notifications: 'Notifications',
  Messages: 'Messages',
  Chat: 'Messages',
  Challenges: 'Challenges',
  ChallengeDetail: 'Challenge',
  Groups: 'Groups',
  GroupDetail: 'Group',
  EventDetail: 'Event',
  StyleAnalysis: 'Style analysis',
  SmartRecommendations: 'Outfit ideas',
  StylingAssistant: 'Stylist',
  SmartSearch: 'Search',
  TrendInsights: 'Trends',
  Trending: 'What’s in style now',
  TrendPage: 'The trend report',
  Press: 'Press',
  ClosetOrganization: 'Closet organization',
  Sustainability: 'Sustainability',
  CarbonCalculator: 'Carbon calculator',
  Settings: 'Settings',
  Recommendations: 'Looks for you',
  StyleProfileBuilder: 'Edit style profile',
  ColorAnalysis: 'Color analysis',
  BodyAnalysis: 'Body analysis',
  InStoreCheck: 'In-store check',
  Account: 'Account',
  Shop: 'Shop',
  ProductDetail: 'Product',
  Wishlist: 'Saved',
};

/**
 * Per-route SEO meta for the pages a crawler can actually read logged-out.
 * The static index.html carries the site-wide defaults; this swaps the
 * description and canonical as the SPA navigates, so /about and /privacy
 * present as themselves rather than as copies of the homepage.
 */
const ROUTE_SEO: Record<string, { path: string; description: string }> = {
  Login: {
    path: '/login',
    description:
      'Sign in to 33 Trends — daily outfit recommendations from the clothes you already own. Free, every feature.',
  },
  Signup: {
    path: '/signup',
    description:
      'Create a free 33 Trends account: photograph your closet, get daily outfits matched to your style, and learn to wear what’s trending from Copenhagen to Seoul.',
  },
  About: {
    path: '/about',
    description:
      'What 33 Trends is: an AI personal stylist that tracks what’s moving in fashion’s capitals and shows you how to wear it with the clothes you already own — funded by affiliate commission instead of subscriptions or ads.',
  },
  Privacy: {
    path: '/privacy',
    description:
      'The 33 Trends privacy policy: what we collect, how photos and style profiles are used, where data lives, and how to delete it.',
  },
  Terms: {
    path: '/terms',
    description:
      'The 33 Trends terms of service, including the affiliate disclosure and your rights over your own content.',
  },
  Press: {
    path: '/press',
    description:
      'Press kit for 33 Trends: a one-paragraph description, the facts, brand files and a contact for interviews and early access.',
  },
  Trending: {
    path: '/trending',
    description:
      'What’s in style right now: the trends currently moving through fashion’s capitals, what stage each is at, how to wear it, and the pieces that carry it.',
  },
  ...Object.fromEntries(
    GUIDES.map(g => [g.route, { path: `/${g.path}`, description: g.description }])
  ),
};

function syncSeoMeta() {
  if (Platform.OS !== 'web' || typeof document === 'undefined') return;
  const route = navigationRef.isReady() ? navigationRef.getCurrentRoute() : undefined;
  const routeName = route?.name;
  const seo = routeName ? ROUTE_SEO[routeName] : undefined;
  // A trend's own page: its address is its canonical. The description is
  // the trend's, set by the screen once the trend has loaded.
  const trendSlug = routeName === 'TrendPage' ? String((route?.params as any)?.slug || '') : '';
  const ownPath = trendSlug ? `/trending/${encodeURIComponent(trendSlug)}` : undefined;
  const description = document.querySelector('meta[name="description"]');
  const ogDescription = document.querySelector('meta[property="og:description"]');
  const canonical = document.querySelector('link[rel="canonical"]');
  const ogUrl = document.querySelector('meta[property="og:url"]');

  const url = `https://www.thirtythreetrends.com${ownPath ?? seo?.path ?? '/'}`;
  canonical?.setAttribute('href', url);
  ogUrl?.setAttribute('content', url);
  if (seo) {
    description?.setAttribute('content', seo.description);
    ogDescription?.setAttribute('content', seo.description);
  }
}

/**
 * Runs whenever the screen in front changes: keeps the page's SEO tags right
 * on the web, and tells the first-run guide which screen is now showing
 * (a guide step such as "tap Closet" ends when Closet really is in front).
 */
function onNavigationChange() {
  syncSeoMeta();
  const name = navigationRef.isReady() ? navigationRef.getCurrentRoute()?.name : undefined;
  if (name) tourSignal(`at:${name}`);
}

export default function AppNavigator() {
  const { user, loading, isNewUser } = useAuth();

  // Whether this install has seen the first-open introduction. Null while
  // the flag is being read; only the logged-out branch waits on it, and a
  // storage failure counts as "seen" so nobody gets trapped on the pitch.
  const [introSeen, setIntroSeen] = React.useState<boolean | null>(null);
  React.useEffect(() => {
    AsyncStorage.getItem(INTRO_SEEN_KEY)
      .then(value => setIntroSeen(prev => prev === true || !!value))
      .catch(() => setIntroSeen(true));
  }, []);
  // Anyone who has signed in is past the pitch: without this, signing out in
  // the same session would reopen the logged-out stack on Intro, because the
  // flag above is only read once. Set on the transition to logged-in, while
  // Intro is not mounted.
  React.useEffect(() => {
    if (user) setIntroSeen(true);
  }, [user]);

  if (loading || (!user && introSeen === null)) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bone }}>
        <ActivityIndicator size="large" color={colors.ink} />
      </View>
    );
  }

  return (
    // The walkthrough's provider wraps the navigator so any screen can mark a
    // control as highlightable; its overlay is drawn after the navigator so
    // it sits above every screen and the tab bar.
    <TourProvider uid={user?.uid ?? null} ready={!!user && !isNewUser} navigator={tourNavigator}>
    <View style={{ flex: 1 }}>
    <NavigationContainer
      ref={navigationRef}
      linking={linking}
      onReady={onNavigationChange}
      onStateChange={onNavigationChange}
      // Any goBack() with nothing beneath it - a hand-rolled header Cancel,
      // a "done, go back" after saving, a screen cold-loaded by URL - lands
      // on Home instead of silently doing nothing. BackButton handles its
      // own case; this catches the ~100 direct navigation.goBack() calls.
      onUnhandledAction={action => {
        if (action.type !== 'GO_BACK' || !navigationRef.isReady()) return;
        const names: string[] = (navigationRef.getRootState() as any)?.routeNames || [];
        const home = names.includes('MainTabs') ? 'MainTabs' : names.includes('Intro') ? 'Intro' : null;
        if (home) (navigationRef as any).navigate(home);
      }}
      documentTitle={{
        formatter: (options, route) => {
          const label = (options?.title as string) || (route?.name ? ROUTE_TITLES[route.name] : '') || '';
          return label ? `${label} · 33 Trends` : '33 Trends';
        },
      }}
    >
      <Stack.Navigator
        screenOptions={{
          headerShown: false,
          animation: 'slide_from_right',
          animationDuration: 300,
        }}
        screenLayout={({ route, children }) => {
          // MainTabs frames its own screens (the top bar must span the full
          // window); Login owns a split-pane landing layout on desktop.
          if (route.name === 'MainTabs' || route.name === 'Login') return <>{children}</>;
          return (
            <ContentFrame maxWidth={STACK_CONTENT_WIDTH[route.name] ?? STACK_CONTENT_DEFAULT}>
              {children}
            </ContentFrame>
          );
        }}
      >
        {user && isNewUser ? (
          <>
            <Stack.Screen name="Onboarding" component={OnboardingScreen} />
            {publicScreens}
          </>
        ) : user || DEV_SKIP_AUTH ? (
          <>
            <Stack.Screen name="MainTabs" component={MainTabs} />
            {/* Also reachable from inside the app, so existing accounts that
                predate the survey can take it from the Home prompt. The
                isNewUser branch above still owns the first-run flow. Named
                differently from that branch's "Onboarding" on purpose: if both
                branches used the same route name, finishing first-run would
                leave the user parked on this screen (React Navigation keeps
                the current route when its name survives the config swap)
                instead of resetting to MainTabs. */}
            <Stack.Screen
              name="ProfileSurvey"
              component={OnboardingScreen}
              options={{ presentation: 'modal' }}
            />
            <Stack.Screen name="LookDetail" component={LookDetailScreen} />
            <Stack.Screen name="PaletteDetail" component={PaletteDetailScreen} />
            <Stack.Screen name="AddClosetItem" component={AddClosetItemScreen} options={{ presentation: 'modal' }} />
            <Stack.Screen name="ClosetItemDetail" component={ClosetItemDetailScreen} />
            <Stack.Screen name="SimilarItems" component={SimilarItemsScreen} options={{ presentation: 'card' }} />
            <Stack.Screen name="Favorites" component={FavoritesScreen} />
            <Stack.Screen name="SavedOutfits" component={SavedOutfitsScreen} />
            <Stack.Screen name="OutfitBuilder" component={OutfitBuilderScreen} />
            <Stack.Screen name="OutfitPlanner" component={OutfitPlannerScreen} />
            <Stack.Screen name="PackingList" component={PackingListScreen} />
            <Stack.Screen name="Resale" component={ResaleScreen} />
            <Stack.Screen name="TryOn" component={TryOnScreen} />
            <Stack.Screen name="ReceiptImport" component={ReceiptImportScreen} />
            <Stack.Screen name="ClosetSharing" component={ClosetSharingScreen} />
            <Stack.Screen name="Edits" component={EditsScreen} />
            <Stack.Screen name="EditDetail" component={EditDetailScreen} />
            <Stack.Screen name="EditReview" component={EditReviewScreen} />
            <Stack.Screen name="StylistAvailability" component={StylistAvailabilityScreen} />
            <Stack.Screen name="StylistApplication" component={StylistApplicationScreen} />
            <Stack.Screen name="StylistApplicationsAdmin" component={StylistApplicationsAdminScreen} />
            <Stack.Screen name="Admin" component={AdminScreen} />
            <Stack.Screen name="AffiliateAnalytics" component={AffiliateAnalyticsScreen} />
            <Stack.Screen name="AdminMembers" component={AdminMembersScreen} />
            <Stack.Screen name="AdminReports" component={AdminReportsScreen} />
            <Stack.Screen name="BlockedMembers" component={BlockedMembersScreen} />
            <Stack.Screen name="TrendDeskAdmin" component={TrendDeskAdminScreen} />
            <Stack.Screen name="SmartOutfitBuilder" component={SmartOutfitBuilderScreen} />
            <Stack.Screen name="ClosetAnalytics" component={ClosetAnalyticsScreen} />
            <Stack.Screen name="StylistMarketplace" component={StylistMarketplaceScreen} />
            <Stack.Screen name="StylistDetail" component={StylistDetailScreen} />
            <Stack.Screen name="VideoCall" component={VideoCallScreen} />
            <Stack.Screen name="SessionNotes" component={SessionNotesScreen} />
            <Stack.Screen name="MySessions" component={MySessionsScreen} />
            <Stack.Screen name="BeforeAfterPhotos" component={BeforeAfterPhotosScreen} />
            <Stack.Screen name="SubmitReview" component={SubmitReviewScreen} />
            <Stack.Screen name="StylistDashboard" component={StylistDashboardScreen} />
            <Stack.Screen name="UserProfile" component={UserProfileScreen} />
            <Stack.Screen name="EditProfile" component={EditProfileScreen} />
            <Stack.Screen name="Followers" component={FollowersScreen} />
            <Stack.Screen name="Following" component={FollowingScreen} />
            <Stack.Screen name="SocialFeed" component={SocialFeedScreen} />
            <Stack.Screen name="CreatePost" component={CreatePostScreen} />
            <Stack.Screen name="PostDetail" component={PostDetailScreen} />
            <Stack.Screen name="Explore" component={ExploreScreen} />
            <Stack.Screen name="Notifications" component={NotificationsScreen} />
            <Stack.Screen name="Messages" component={MessagesScreen} />
            <Stack.Screen name="Chat" component={ChatScreen} />
            <Stack.Screen name="Challenges" component={ChallengesScreen} />
            <Stack.Screen name="ChallengeDetail" component={ChallengeDetailScreen} />
            <Stack.Screen name="Groups" component={GroupsScreen} />
            <Stack.Screen name="GroupDetail" component={GroupDetailScreen} />
            <Stack.Screen name="EventDetail" component={EventDetailScreen} />
            <Stack.Screen name="StyleAnalysis" component={StyleAnalysisScreen} />
            <Stack.Screen name="SmartRecommendations" component={SmartRecommendationsScreen} />
            <Stack.Screen name="StylingAssistant" component={StylingAssistantScreen} />
            <Stack.Screen name="SmartSearch" component={SmartSearchScreen} />
            <Stack.Screen name="TrendInsights" component={TrendInsightsScreen} />
            <Stack.Screen name="ClosetOrganization" component={ClosetOrganizationScreen} />
            <Stack.Screen name="Sustainability" component={SustainabilityScreen} />
            <Stack.Screen name="CarbonCalculator" component={CarbonCalculatorScreen} />
            <Stack.Screen name="Settings" component={SettingsScreen} />
            <Stack.Screen name="Recommendations" component={RecommendationsScreen} />
            <Stack.Screen name="StyleProfileBuilder" component={StyleProfileBuilderScreen} />
            <Stack.Screen name="ColorAnalysis" component={ColorAnalysisScreen} />
            <Stack.Screen name="BodyAnalysis" component={BodyAnalysisScreen} />
            <Stack.Screen name="InStoreCheck" component={InStoreCheckScreen} />
            <Stack.Screen name="Account" component={AccountScreen} />
            <Stack.Screen name="Shop" component={ShopScreen} />
            <Stack.Screen name="ProductDetail" component={ProductDetailScreen} />
            <Stack.Screen name="Wishlist" component={WishlistScreen} />
            {publicScreens}
          </>
        ) : (
          <>
            {/* First screen wins as the initial route: a fresh install opens
                on the introduction, every later launch goes straight to
                Login. Registered (not conditional-initialRouteName) so a
                deep link to /login still lands on Login directly. */}
            {!introSeen && <Stack.Screen name="Intro" component={IntroScreen} />}
            <Stack.Screen name="Login" component={LoginScreen} />
            <Stack.Screen name="Signup" component={SignupScreen} />
            {publicScreens}
          </>
        )}
      </Stack.Navigator>
    </NavigationContainer>
    <TourOverlay />
    </View>
    </TourProvider>
  );
}
