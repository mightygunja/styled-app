/**
 * One trend's own public page: /trending/<slug>.
 *
 * The public trend report lists everything moving on one page; this is the
 * page for a single trend - what it is, how to wear it, the way in, where it
 * is worn, what to look for, and the pieces that carry it - readable and
 * shoppable without an account. It exists because one trend is what a person
 * searches for, and because the list writes itself: every trend on the
 * current list has a page here with nobody typing it (services/trendPage.ts
 * derives the address and the words; scripts/prerender captures the pages).
 *
 * A trend that has left the list has no page any more. Its address then
 * says so, points at what is moving now, and asks search engines not to keep
 * it (a "noindex"), rather than showing an empty page as if it were one.
 */

import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, ActivityIndicator, Platform } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation, useRoute } from '@react-navigation/native';
import BrandWordmark from '../components/BrandWordmark';
import BackButton from '../components/BackButton';
import PublicPieces, { PublicFocus } from '../components/PublicPieces';
import PublicFooter from '../components/PublicFooter';
import SiteLink from '../components/SiteLink';
import { useLivePieces } from '../hooks/useLivePieces';
import { useAuth } from '../contexts/AuthContext';
import { getPublishedTrends } from '../services/trendService';
import { trendAnchors } from '../services/trendSeeds';
import { composeLiveRail, mergeRail } from '../services/trendLiveRail';
import { piecesForTrend, trendForFocus, trendsForPublic } from '../services/trendLooks';
import {
  lookForLines,
  stageLine,
  trendAddresses,
  trendAtSlug,
  trendPageDescription,
  trendPageTitle,
  whereLine,
} from '../services/trendPage';
import { FashionTrend } from '../models/fashionTrend';
import { curatedCatalogNotice } from '../services/affiliateNetwork';
import { colors, fonts, type as textType, spacing, radius } from '../theme/designSystem';

/** Key pieces looked up live for the rail, as on the trend report. */
const LIVE_PIECES = 3;
const RAIL = 9;

const STAGE_LABEL: Record<FashionTrend['stage'], string> = {
  emerging: 'Emerging',
  rising: 'Rising',
  peak: 'At its peak',
  fading: 'Fading',
};

/** A real <h1>/<h2> on the web, so the page has an outline a crawler can read. */
function Heading({ level, style, children }: { level: 1 | 2; style: any; children: React.ReactNode }) {
  const web = Platform.OS === 'web' ? ({ role: 'heading', 'aria-level': level } as any) : { accessibilityRole: 'header' as const };
  return <Text {...web} style={style}>{children}</Text>;
}

/** What a search engine reads about this page. Web only; put back when the page is left. */
function usePageMeta(description: string | null, missing: boolean) {
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    const set = (selector: string, value: string) => document.querySelector(selector)?.setAttribute('content', value);
    if (description) {
      set('meta[name="description"]', description);
      set('meta[property="og:description"]', description);
    }
    const robots = document.querySelector('meta[name="robots"]');
    const before = robots?.getAttribute('content') || 'index, follow';
    if (missing) robots?.setAttribute('content', 'noindex, follow');
    return () => {
      robots?.setAttribute('content', before);
    };
  }, [description, missing]);
}

export default function TrendPublicPageScreen() {
  const navigation = useNavigation<any>();
  const route = useRoute<any>();
  const slug: string | undefined = route.params?.slug;
  const { user, isNewUser } = useAuth();
  const [trends, setTrends] = useState<FashionTrend[] | null>(null);
  const [focus, setFocus] = useState<PublicFocus>('womens');

  useEffect(() => {
    let cancelled = false;
    getPublishedTrends()
      // The same trends the public report lists: a trend with no pieces to
      // show has no page, exactly as it has no place on a member's list.
      .then(list => { if (!cancelled) setTrends(trendsForPublic(list)); })
      .catch(() => { if (!cancelled) setTrends([]); });
    return () => { cancelled = true; };
  }, []);

  const found = useMemo(() => (trends ? trendAtSlug(trends, slug) : null), [trends, slug]);
  // The page is titled and described from the trend as published, not from
  // the department the reader has switched to: one address, one description.
  const title = found ? trendPageTitle(found) : null;
  useEffect(() => {
    if (title) navigation.setOptions({ title });
    else if (trends) navigation.setOptions({ title: 'This trend has moved on' });
  }, [navigation, title, trends]);
  usePageMeta(found ? trendPageDescription(found) : null, !!trends && !found);

  const trend = useMemo(() => (found ? trendForFocus(found, focus) : null), [found, focus]);
  const anchors = useMemo(() => (found ? trendAnchors(found, focus, LIVE_PIECES) : []), [found, focus]);
  const live = useLivePieces(anchors, focus);
  const others = useMemo(
    () => (trends ? trendAddresses(trends).filter(entry => entry.trend.id !== found?.id) : []),
    [trends, found]
  );

  const notice = curatedCatalogNotice();
  const back = () => {
    if (navigation.canGoBack()) navigation.goBack();
    else navigation.navigate('Trending');
  };

  let body: React.ReactNode;
  if (trends === null) {
    body = <ActivityIndicator color={colors.rust} style={{ marginTop: spacing.section }} />;
  } else if (!trend || !found) {
    body = (
      <>
        <Text style={styles.eyebrow}>THE TREND REPORT</Text>
        <Heading level={1} style={styles.title}>This trend has moved on</Heading>
        <Text style={styles.intro}>
          It is no longer on the current list. The report changes as fashion does: here is what is
          moving now.
        </Text>
      </>
    );
  } else {
    const liveRail = composeLiveRail(anchors.map(piece => ({ piece, products: live[piece] || [] })), RAIL);
    const curatedWomen = piecesForTrend(found, 'womens', { limit: RAIL });
    const curatedMen = piecesForTrend(found, 'mens', { limit: RAIL });
    const women = focus === 'womens' ? mergeRail(liveRail, curatedWomen, RAIL) : curatedWomen;
    const men = focus === 'mens' ? mergeRail(liveRail, curatedMen, RAIL) : curatedMen;
    const where = whereLine(found);
    const lookFor = lookForLines(found);
    body = (
      <>
        <Text style={styles.eyebrow}>
          THE TREND REPORT · {STAGE_LABEL[found.stage].toUpperCase()} · {found.region.toUpperCase()}
        </Text>
        <Heading level={1} style={styles.title}>{found.name}</Heading>
        <Text style={styles.intro}>{trend.summary}</Text>

        {!!trend.stylingNote && (
          <View style={styles.block}>
            <Heading level={2} style={styles.label}>HOW TO WEAR IT</Heading>
            <Text style={styles.body}>{trend.stylingNote}</Text>
          </View>
        )}

        {!!trend.entryPiece && (
          <View style={styles.block}>
            <Heading level={2} style={styles.label}>THE EASIEST WAY IN</Heading>
            <Text style={styles.body}>Start with {trend.entryPiece}.</Text>
          </View>
        )}

        <View style={styles.block}>
          <Heading level={2} style={styles.label}>WHERE IT IS NOW</Heading>
          <Text style={styles.body}>{stageLine(found.stage)}{where ? ` ${where}` : ''}</Text>
        </View>

        {lookFor.length > 0 && (
          <View style={styles.block}>
            <Heading level={2} style={styles.label}>WHAT TO LOOK FOR</Heading>
            {lookFor.map(line => (
              <Text key={line.label} style={styles.body}>
                <Text style={styles.bodyStrong}>{line.label}: </Text>
                {line.words}.
              </Text>
            ))}
          </View>
        )}

        <PublicPieces
          eyebrow="PIECES THAT CARRY IT"
          title=""
          women={women}
          men={men}
          focus={focus}
          onFocusChange={setFocus}
          toggle
          disclosure={false}
        />
        {!!notice && <Text style={styles.disclosure}>{notice}</Text>}
      </>
    );
  }

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <View style={styles.headerBar}>
        <BackButton onPress={back} style={styles.back} />
      </View>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <BrandWordmark variant="header" />
        {body}

        {trends !== null && others.length > 0 && (
          <View style={styles.more}>
            <Heading level={2} style={styles.label}>ALSO MOVING NOW</Heading>
            <View style={styles.moreRow}>
              {others.map(entry => (
                <SiteLink key={entry.slug} screen="TrendPage" params={{ slug: entry.slug }} style={styles.moreLink}>
                  {entry.trend.name}
                </SiteLink>
              ))}
            </View>
            <SiteLink screen="Trending" style={styles.allLink}>The whole trend report</SiteLink>
          </View>
        )}

        {trends !== null && !user && (
          <View style={styles.cta}>
            <Text style={styles.ctaLabel}>SEE IT AGAINST YOUR CLOSET</Text>
            <Text style={styles.ctaTitle}>
              {found ? 'Do you already own this one?' : 'Which trends do you already own?'}
            </Text>
            <Text style={styles.ctaLine}>
              Photograph your closet and the report tells you which trends you can wear tonight from
              what is hanging there, and the single piece that would unlock the rest. Free — every feature.
            </Text>
            <SiteLink screen="Signup" style={styles.ctaLink}>Create a free account</SiteLink>
          </View>
        )}
        {trends !== null && !!user && !isNewUser && (
          <SiteLink screen="TrendInsights" style={styles.allLink}>Open your personal trend report</SiteLink>
        )}
        <PublicFooter />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bone },
  content: {
    paddingHorizontal: spacing.page,
    paddingTop: spacing.md,
    paddingBottom: 64,
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
  },
  headerBar: {
    paddingHorizontal: spacing.page,
    paddingTop: spacing.sm,
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
  },
  back: { paddingHorizontal: 0, marginBottom: 0 },
  eyebrow: { ...textType.eyebrow, marginTop: spacing.lg },
  title: { fontFamily: fonts.serif, fontSize: 34, lineHeight: 40, color: colors.ink, marginTop: 8 },
  intro: { fontFamily: fonts.serifItalic, fontSize: 17, lineHeight: 27, color: colors.inkMuted, marginTop: spacing.md },
  block: { marginTop: spacing.lg, borderTopWidth: 1, borderTopColor: colors.hair, paddingTop: spacing.md },
  label: { ...textType.eyebrow, marginBottom: 8 },
  body: { ...textType.body, color: colors.ink, marginTop: 4 },
  bodyStrong: { fontFamily: fonts.sansSemiBold, color: colors.ink },
  disclosure: { fontFamily: fonts.sans, fontSize: 11, lineHeight: 16, color: colors.inkFaint, marginTop: spacing.md },
  more: { marginTop: spacing.section, borderTopWidth: 1, borderTopColor: colors.hair, paddingTop: spacing.lg },
  moreRow: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 18, rowGap: 10, marginTop: 4 },
  moreLink: { fontFamily: fonts.serif, fontSize: 16, lineHeight: 22, color: colors.ink, textDecorationLine: 'underline' },
  allLink: { fontFamily: fonts.sansMedium, fontSize: 14, color: colors.rust, marginTop: spacing.md },
  cta: {
    borderRadius: radius.md,
    marginTop: spacing.section,
    backgroundColor: colors.paper,
    borderWidth: 1,
    borderColor: colors.hair,
    padding: spacing.lg,
  },
  ctaLabel: { ...textType.eyebrow, marginBottom: 8 },
  ctaTitle: { fontFamily: fonts.serif, fontSize: 20, lineHeight: 26, color: colors.ink },
  ctaLine: { ...textType.body, fontSize: 13, lineHeight: 20, color: colors.inkMuted, marginTop: 8, marginBottom: spacing.md },
  ctaLink: {
    alignSelf: 'stretch',
    textAlign: 'center',
    borderRadius: radius.full,
    backgroundColor: colors.rust,
    paddingVertical: 15,
    fontFamily: fonts.sansMedium,
    fontSize: 14,
    letterSpacing: 0.4,
    color: colors.white,
    overflow: 'hidden',
  },
});
