// Must load before anything renders: gives Alert.alert a working web implementation.
import './src/utils/webAlert';
import React, { useEffect } from 'react';
import { View, Platform } from 'react-native';
import GestureRoot from './src/components/GestureRoot';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import * as SplashScreen from 'expo-splash-screen';
import { useFonts } from 'expo-font';
import AppNavigator from './src/navigation/AppNavigator';
import { AuthProvider } from './src/contexts/AuthContext';
import { affiliateImpressions } from './src/services/affiliateImpressions';
import { fontAssets, colors } from './src/theme/designSystem';

SplashScreen.preventAutoHideAsync().catch(() => {});

/**
 * How long the launch picture (the mirror) stays up, at least. The owner's
 * call (2026-12-02): it was gone in about a second - as soon as the fonts
 * had loaded - and it is worth being seen. Counted from the moment the app
 * starts, so a slow start is not made slower: if loading already took three
 * seconds, the picture goes at once. Only a cold start shows it; coming back
 * to the app from the background does not.
 */
export const SPLASH_MIN_MS = 3000;
const launchedAt = Date.now();

// Web layout lives in the navigators, not here: a full-bleed top nav bar on
// desktop with per-surface content widths (see AppNavigator's screenLayout
// frames and src/theme/responsive.ts) — a real web app, not a phone column.

export default function App() {
  const [fontsLoaded, fontError] = useFonts(fontAssets);

  useEffect(() => {
    if (!fontsLoaded && !fontError) return;
    // The web has no launch picture to hold, so nothing is waited for there.
    const stillOwed = Platform.OS === 'web' ? 0 : Math.max(0, SPLASH_MIN_MS - (Date.now() - launchedAt));
    const timer = setTimeout(() => {
      SplashScreen.hideAsync().catch(() => {});
    }, stillOwed);
    return () => clearTimeout(timer);
  }, [fontsLoaded, fontError]);

  // Impression counts buffer locally and flush on a threshold; without this a
  // user who browses a little and closes the app would never flush at all, and
  // tap-through would be measured against a denominator missing those views.
  useEffect(() => {
    affiliateImpressions.flush().catch(() => {});
  }, []);

  // Web: once the app itself is on the page, drop the pre-rendered page's
  // frozen stylesheet (scripts/prerender/merge.mjs puts it in the <head> so
  // the static markup is styled before the bundle loads). It sits after the
  // app's own stylesheet, so its base rules for a view - "display: flex",
  // "background-color: transparent", "padding: 0" and the rest - beat any
  // style the app has gained since the snapshot was taken. Entering through
  // the landing page then showed a hidden view (display: none lost) and
  // dropped new background colours. The static markup it styled is replaced
  // by the app's first render, so nothing still needs it.
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    document.getElementById('prerender-css')?.remove();
  }, []);

  // Web: hide native scrollbars. Screens scroll inside centred columns, so
  // the browser would paint its scrollbar at the column edge — a bar floating
  // mid-page. Scrolling itself is untouched (wheel, trackpad, keys, touch);
  // the gutters forward wheel events too (see ContentFrame in AppNavigator).
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    const style = document.createElement('style');
    style.textContent = `
      * { scrollbar-width: none; -ms-overflow-style: none; }
      *::-webkit-scrollbar { width: 0; height: 0; display: none; }
    `;
    document.head.appendChild(style);
    return () => {
      document.head.removeChild(style);
    };
  }, []);

  // Native keeps the gate: the splash screen covers the wait, so holding here
  // costs nothing visible and avoids a flash of system text.
  //
  // Web deliberately does not. Blocking on useFonts meant six .ttf faces
  // (~370KB over 11 requests) had to finish before ANYTHING painted, so the
  // first seconds were an empty bone rectangle. Rendering immediately shows
  // real content straight away; the faces swap in when they arrive.
  if (!fontsLoaded && !fontError && Platform.OS !== 'web') {
    return <View style={{ flex: 1, backgroundColor: colors.bone }} />;
  }

  return (
    <GestureRoot style={{ flex: 1 }}>
      <SafeAreaProvider>
        <AuthProvider>
          <AppNavigator />
        </AuthProvider>
      </SafeAreaProvider>
    </GestureRoot>
  );
}
