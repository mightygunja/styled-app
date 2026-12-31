import * as functions from 'firebase-functions';
import * as admin from 'firebase-admin';
import * as crypto from 'crypto';
import { XMLParser } from 'fast-xml-parser';
import OpenAI, { toFile } from 'openai';
import { PUBLIC_PHRASES } from './publicPhrases';
import {
  CHANNEL3_API,
  Channel3Department,
  Channel3Row,
  ShelfCategory,
  Shelf,
  KeptSearch,
  SHELF_DEPARTMENTS,
  KEPT_UPKEEP_AFTER_MS,
  keptAskedDue,
  keptDocId,
  keptQuery,
  keptServable,
  keptUpkeepOrder,
  refreshKept,
  isQuotaRefusal,
  quotaSpentToday,
  channel3Filters,
  mapChannel3Product,
  refreshShelf,
  shelfCategories,
  shelfDocId,
  shelfRows,
  shelfServable,
  shelfStale,
} from './channel3';
import {
  StandingOverride,
  StandingVerdict,
  StockCount,
  TREND_CAPITALS,
  TREND_FEEDS,
  TrendReport,
  TrendSignal,
  currentTrendSeason,
  parseFeed,
  recentSignals,
  signalSources,
  standingChanges,
  trendListDue,
  trendStockQuestions,
  withVerifiedPieces,
  writeTrendReport,
} from './trendReport';
import { STANDING_TRENDS } from './standingTrends';

// Initialize Firebase Admin
admin.initializeApp();
const db = admin.firestore();

// Initialize OpenAI
const openai = new OpenAI({
  apiKey: functions.config().openai.key,
});

// ==================== AI CLASSIFICATION ====================

export const classifyGarmentImage = functions
  .runWith({ memory: '1GB', timeoutSeconds: 120, enforceAppCheck: false })
  .https.onCall(async (data, context) => {
    try {
      // Allow unauthenticated calls for testing
      // TODO: Add authentication check in production
      
      const { imageUrl } = data;

      if (!imageUrl) {
        throw new functions.https.HttpsError('invalid-argument', 'imageUrl is required');
      }

      console.log('Classifying garment image:', imageUrl);

      const response = await openai.chat.completions.create({
        model: 'gpt-4o',
        messages: [
          {
            role: 'user',
            content: [
              {
                type: 'text',
                text: `Analyze this clothing item and provide detailed attributes in JSON format. Return ONLY valid JSON with these fields:
{
  "category": "tops|bottoms|dresses|outerwear|shoes|bags|accessories",
  "subcategory": "specific type (e.g., blouse, jeans, sneakers)",
  "color": "primary color",
  "secondaryColors": ["array", "of", "additional", "colors"],
  "pattern": "solid|striped|floral|plaid|etc",
  "neckline": "crew|v-neck|scoop|etc (if applicable)",
  "sleeveLength": "short|long|3/4|sleeveless (if applicable)",
  "fitType": "fitted|relaxed|oversized",
  "fabricTexture": "cotton|silk|denim|etc",
  "style": "casual|formal|sporty|etc",
  "seasons": ["spring", "summer", "fall", "winter"],
  "tags": ["descriptive", "tags"]
}`,
              },
              {
                type: 'image_url',
                image_url: { url: imageUrl },
              },
            ],
          },
        ],
        max_tokens: 500,
      });

      let content = response.choices[0]?.message?.content || '{}';

      // Strip markdown code fences if present
      content = content.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();

      const classification = JSON.parse(content);

      console.log('Classification result:', classification);

      return {
        success: true,
        data: classification,
      };
    } catch (error: any) {
      console.error('Error classifying image:', error);
      throw new functions.https.HttpsError('internal', error.message);
    }
  });

// ==================== PERSONAL COLOR ANALYSIS ====================

const COLOR_SEASONS = [
  'Bright Spring', 'True Spring', 'Light Spring',
  'Light Summer', 'True Summer', 'Soft Summer',
  'Soft Autumn', 'True Autumn', 'Deep Autumn',
  'Deep Winter', 'True Winter', 'Bright Winter',
];

export const analyzeColorSeason = functions
  .runWith({ memory: '1GB', timeoutSeconds: 120, enforceAppCheck: false })
  .https.onCall(async (data, context) => {
    try {
      const { imageUrl } = data;

      if (!imageUrl) {
        throw new functions.https.HttpsError('invalid-argument', 'imageUrl is required');
      }

      console.log('Analyzing color season for:', imageUrl);

      const response = await openai.chat.completions.create({
        model: 'gpt-4o',
        messages: [
          {
            role: 'user',
            content: [
              {
                type: 'text',
                text: `You are a professional color analyst performing seasonal color analysis (the "12-season" method) from a selfie. Assess skin undertone, apparent contrast, and complexion depth from the photo, then return ONLY valid JSON with this exact shape:
{
  "season": "one of: ${COLOR_SEASONS.join(' | ')}",
  "undertone": "warm" | "cool" | "neutral",
  "description": "2-3 sentence warm, affirming explanation of why this season fits, describing the person's coloring in positive terms - never clinical or negative",
  "palette": [ { "name": "descriptive color name e.g. Warm Ivory", "hex": "#RRGGBB" }, ... 8 to 10 recommended colors that flatter this season ],
  "colorsToAvoid": [ { "name": "descriptive color name", "hex": "#RRGGBB" }, ... 3 to 5 colors that clash with this season's undertone ]
}
If the photo doesn't clearly show a face (no face visible, too dark, obstructed), instead return: {"error": "no_face_detected"}.
Never use the word "flattering" - describe specifically what a color does (e.g. "brightens your complexion", "balances your undertone").`,
              },
              {
                type: 'image_url',
                image_url: { url: imageUrl },
              },
            ],
          },
        ],
        max_tokens: 800,
        response_format: { type: 'json_object' },
      });

      let content = response.choices[0]?.message?.content || '{}';
      content = content.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
      const result = JSON.parse(content);

      if (result.error === 'no_face_detected') {
        throw new functions.https.HttpsError(
          'invalid-argument',
          'No clear face was detected in the photo. Please try again with a well-lit, front-facing selfie.'
        );
      }

      if (!result.season || !COLOR_SEASONS.includes(result.season)) {
        throw new functions.https.HttpsError('internal', 'Color analysis did not return a valid season.');
      }

      const analysis = {
        season: result.season,
        undertone: result.undertone || 'neutral',
        description: result.description || '',
        palette: Array.isArray(result.palette) ? result.palette : [],
        colorsToAvoid: Array.isArray(result.colorsToAvoid) ? result.colorsToAvoid : [],
        analyzedAt: new Date().toISOString(),
        sourceImageUrl: imageUrl,
      };

      console.log('Color analysis result:', analysis.season, analysis.undertone);

      return {
        success: true,
        data: analysis,
      };
    } catch (error: any) {
      if (error instanceof functions.https.HttpsError) throw error;
      console.error('Error analyzing color season:', error);
      throw new functions.https.HttpsError('internal', error.message);
    }
  });

// ==================== BODY & FIT ANALYSIS ====================

const BODY_TYPES = [
  'hourglass', 'topHourglass', 'bottomHourglass',
  'pear', 'invertedTriangle', 'rectangle', 'apple', 'diamond',
];

// Menswear builds (models/personalStyleProfile.ts MENS_BODY_TYPES). The photo
// read used to know only the womenswear list, so a menswear user who refined
// with a photo was always told the photo "read differently" and offered a
// women's guide - bust, dresses, wrap tops - that Apply then saved.
const MENS_BODY_TYPES = ['mTrapezoid', 'mRectangle', 'mTriangle', 'mOval', 'mInvertedTriangle'];
const MENS_BODY_TYPE_GLOSS =
  'mTrapezoid = shoulders and chest broader than waist and hips; mRectangle = shoulders, waist and hips about the same width; ' +
  'mTriangle = waist/hips wider than shoulders; mOval = fuller through the middle than shoulders or hips; ' +
  'mInvertedTriangle = very broad shoulders and chest tapering sharply to narrow hips';

export const analyzeBodyType = functions
  .runWith({ memory: '1GB', timeoutSeconds: 120, enforceAppCheck: false })
  .https.onCall(async (data, context) => {
    try {
      const { imageUrl, quizBodyType, wardrobeFocus } = data;

      if (!imageUrl) {
        throw new functions.https.HttpsError('invalid-argument', 'imageUrl is required');
      }

      // Department: said outright by the client, or implied by a menswear
      // quiz result. Everything below is constrained to that list.
      const mens = wardrobeFocus === 'mens' || /^m[A-Z]/.test(String(quizBodyType || ''));
      const allowedTypes = mens ? MENS_BODY_TYPES : BODY_TYPES;

      console.log('Analyzing body type for:', imageUrl, quizBodyType ? `(quiz said: ${quizBodyType})` : '');

      const response = await openai.chat.completions.create({
        model: 'gpt-4o',
        messages: [
          {
            role: 'user',
            content: [
              {
                type: 'text',
                text: `You are a professional image consultant estimating body/silhouette type from a single full-length photo. Assess shoulder width, waist definition, and hip width relative to each other. Return ONLY valid JSON with this exact shape:
{
  "bodyType": "one of: ${allowedTypes.join(' | ')}",${mens ? `
  // These are menswear builds: ${MENS_BODY_TYPE_GLOSS}.` : ''}
  "confidence": "high" | "medium" | "low",
  "reasoning": "1-2 sentence factual explanation of the proportions you observed (shoulders vs hips, waist definition) - never comment on weight, size, or attractiveness"
}
${quizBodyType ? `The user already completed a quick proportion quiz and it classified them as "${quizBodyType}". Give your own independent read from the photo - do not simply confirm their quiz answer. If your photo-based read disagrees, that's useful information, not an error.` : ''}
If the photo doesn't clearly show a full standing figure (cropped, seated, too dark, obstructed), instead return: {"error": "no_figure_detected"}.`,
              },
              {
                type: 'image_url',
                image_url: { url: imageUrl },
              },
            ],
          },
        ],
        max_tokens: 400,
        response_format: { type: 'json_object' },
      });

      let content = response.choices[0]?.message?.content || '{}';
      content = content.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
      const result = JSON.parse(content);

      if (result.error === 'no_figure_detected') {
        throw new functions.https.HttpsError(
          'invalid-argument',
          'We couldn\'t clearly see a full standing figure in that photo. Please try again with a full-length, front-facing photo.'
        );
      }

      if (!result.bodyType || !allowedTypes.includes(result.bodyType)) {
        throw new functions.https.HttpsError('internal', 'Body analysis did not return a valid body type.');
      }

      const agreesWithQuiz = quizBodyType ? result.bodyType === quizBodyType : null;

      console.log('Body analysis result:', result.bodyType, result.confidence, 'agreesWithQuiz:', agreesWithQuiz);

      return {
        success: true,
        data: {
          bodyType: result.bodyType,
          confidence: result.confidence || 'medium',
          reasoning: result.reasoning || '',
          agreesWithQuiz,
        },
      };
    } catch (error: any) {
      if (error instanceof functions.https.HttpsError) throw error;
      console.error('Error analyzing body type:', error);
      throw new functions.https.HttpsError('internal', error.message);
    }
  });

// ==================== IN-STORE SNAP-TO-CHECK ====================

interface StoreCheckProfileContext {
  colorSeason?: string;
  recommendedColors?: string[];
  colorsToAvoid?: string[];
  bodyType?: string;
  bodyHighlight?: string[];
  bodyDownplay?: string[];
  bodyRecommendedSilhouettes?: string[];
  styleArchetypes?: string[];
  avoidRules?: string[];
  /** 'womens' | 'mens' | 'all' - which department every suggestion must stay in. */
  wardrobeFocus?: string;
}

/**
 * The line every stylist prompt carries about whose clothes it is writing
 * about. The Edit, the packing list and the week plan can each name a piece
 * to buy ("gaps"); without this they could tell a menswear account it is
 * missing a dress.
 */
function departmentLine(wardrobeFocus?: string): string | null {
  if (wardrobeFocus === 'mens') {
    return 'They dress in MENSWEAR. Every outfit note and every gap must be menswear - never suggest a dress, skirt, blouse, heels, a handbag or any other womenswear piece, and never use the "dresses" category.';
  }
  if (wardrobeFocus === 'womens') {
    return 'They dress in WOMENSWEAR. Keep every outfit note and every gap in womenswear - never suggest a menswear piece.';
  }
  return null;
}

export const analyzeStoreItem = functions
  .runWith({ memory: '1GB', timeoutSeconds: 120, enforceAppCheck: false })
  .https.onCall(async (data, context) => {
    try {
      const { imageUrl, profile }: { imageUrl: string; profile?: StoreCheckProfileContext } = data;

      if (!imageUrl) {
        throw new functions.https.HttpsError('invalid-argument', 'imageUrl is required');
      }

      console.log('Analyzing store item for:', imageUrl);

      const profileLines: string[] = [];
      if (profile?.colorSeason) {
        profileLines.push(`Their color season: ${profile.colorSeason}.`);
        if (profile.recommendedColors && profile.recommendedColors.length > 0) {
          profileLines.push(`Colors that work for them: ${profile.recommendedColors.join(', ')}.`);
        }
        if (profile.colorsToAvoid && profile.colorsToAvoid.length > 0) {
          profileLines.push(`Colors to avoid: ${profile.colorsToAvoid.join(', ')}.`);
        }
      }
      if (profile?.bodyType) {
        profileLines.push(`Their body/fit type: ${profile.bodyType}.`);
        if (profile.bodyRecommendedSilhouettes && profile.bodyRecommendedSilhouettes.length > 0) {
          profileLines.push(`Silhouettes that work for them: ${profile.bodyRecommendedSilhouettes.join(', ')}.`);
        }
        if (profile.bodyHighlight && profile.bodyHighlight.length > 0) {
          profileLines.push(`They like to highlight: ${profile.bodyHighlight.join(', ')}.`);
        }
        if (profile.bodyDownplay && profile.bodyDownplay.length > 0) {
          profileLines.push(`They prefer to downplay: ${profile.bodyDownplay.join(', ')}.`);
        }
      }
      if (profile?.styleArchetypes && profile.styleArchetypes.length > 0) {
        profileLines.push(`Their style archetypes: ${profile.styleArchetypes.join(', ')}.`);
      }
      if (profile?.avoidRules && profile.avoidRules.length > 0) {
        profileLines.push(`STRONG PREFERENCE - they usually avoid: ${profile.avoidRules.join(', ')}. Weigh it heavily, but it is a preference, not a ban.`);
      }

      const response = await openai.chat.completions.create({
        model: 'gpt-4o',
        messages: [
          {
            role: 'user',
            content: [
              {
                type: 'text',
                text: `You are a fashion consultant helping someone decide whether to buy an item they're looking at in a store, from a single photo. First classify the item, then judge it against their personal profile below (skip any dimension they haven't completed - mark it as unknown, don't guess).

${profileLines.length > 0 ? `Their profile:\n${profileLines.join('\n')}\n` : 'They have not completed a color, body, or style profile yet - judge color/fit/style verdicts as unknown (matches: null) and rely on overallReasoning for general observations only.'}

Return ONLY valid JSON with this exact shape:
{
  "classification": { "category": "tops|bottoms|dresses|outerwear|shoes|bags|accessories", "subcategory": "specific type", "color": "primary color", "pattern": "solid|striped|floral|etc", "style": "casual|formal|sporty|etc" },
  "colorVerdict": { "matches": true|false|null, "reasoning": "1 sentence" },
  "fitVerdict": { "matches": true|false|null, "reasoning": "1 sentence" },
  "styleVerdict": { "matches": true|false|null, "reasoning": "1 sentence" },
  "overallVerdict": "buy" | "maybe" | "skip",
  "overallReasoning": "1-2 sentence summary, warm and direct, never clinical"
}
"skip" only when it lands squarely on something they usually avoid with nothing else arguing for it, or on a clear multi-dimension mismatch - default to "buy" or "maybe" when profile data is limited or the item is reasonably versatile. If it crosses an avoid preference but is genuinely current or otherwise strong for them, "maybe" with the trade-off named beats a flat "skip".`,
              },
              {
                type: 'image_url',
                image_url: { url: imageUrl },
              },
            ],
          },
        ],
        max_tokens: 600,
        response_format: { type: 'json_object' },
      });

      let content = response.choices[0]?.message?.content || '{}';
      content = content.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
      const result = JSON.parse(content);

      if (!result.classification || !result.overallVerdict) {
        throw new functions.https.HttpsError('internal', 'Store item analysis did not return a valid result.');
      }

      console.log('Store check result:', result.classification?.category, result.overallVerdict);

      return {
        success: true,
        data: {
          classification: result.classification,
          colorVerdict: result.colorVerdict || { matches: null, reasoning: '' },
          fitVerdict: result.fitVerdict || { matches: null, reasoning: '' },
          styleVerdict: result.styleVerdict || { matches: null, reasoning: '' },
          overallVerdict: result.overallVerdict,
          overallReasoning: result.overallReasoning || '',
          analyzedAt: new Date().toISOString(),
        },
      };
    } catch (error: any) {
      if (error instanceof functions.https.HttpsError) throw error;
      console.error('Error analyzing store item:', error);
      throw new functions.https.HttpsError('internal', error.message);
    }
  });

// ==================== IMAGE EMBEDDINGS ====================
// Using OpenAI's text embeddings on image descriptions for similarity
// This is lighter than CLIP and works well for Cloud Functions

async function generateImageDescription(imageUrl: string): Promise<string> {
  const response = await openai.chat.completions.create({
    model: 'gpt-4o-mini',
    messages: [
      {
        role: 'user',
        content: [
          {
            type: 'text',
            text: 'Describe this clothing item in detail for similarity matching. Include: style, color, pattern, fabric, fit, and overall aesthetic. Be concise but descriptive.',
          },
          {
            type: 'image_url',
            image_url: { url: imageUrl },
          },
        ],
      },
    ],
    max_tokens: 200,
  });

  return response.choices[0]?.message?.content || '';
}

export const generateImageEmbedding = functions
  .runWith({ memory: '512MB', timeoutSeconds: 60, enforceAppCheck: false })
  .https.onCall(async (data, context) => {
    try {
      const { imageUrl } = data;

      if (!imageUrl) {
        throw new functions.https.HttpsError('invalid-argument', 'imageUrl is required');
      }

      console.log('Generating embedding for:', imageUrl);

      // Generate description of the image
      const description = await generateImageDescription(imageUrl);
      console.log('Generated description:', description);

      // Generate embedding from description
      const embeddingResponse = await openai.embeddings.create({
        model: 'text-embedding-3-small',
        input: description,
      });

      const embedding = embeddingResponse.data[0].embedding;
      console.log('Generated embedding, length:', embedding.length);

      return {
        success: true,
        embedding,
      };
    } catch (error: any) {
      console.error('Error generating embedding:', error);
      throw new functions.https.HttpsError('internal', error.message);
    }
  });

// ==================== FIND SIMILAR ITEMS ====================

function cosineSimilarity(embedding1: number[], embedding2: number[]): number {
  if (embedding1.length !== embedding2.length) {
    throw new Error('Embeddings must have the same dimensions');
  }
  
  let dotProduct = 0;
  let norm1 = 0;
  let norm2 = 0;
  
  for (let i = 0; i < embedding1.length; i++) {
    const val1 = embedding1[i];
    const val2 = embedding2[i];
    if (val1 !== undefined && val2 !== undefined) {
      dotProduct += val1 * val2;
      norm1 += val1 * val1;
      norm2 += val2 * val2;
    }
  }
  
  const magnitude = Math.sqrt(norm1) * Math.sqrt(norm2);
  
  if (magnitude === 0) {
    return 0;
  }
  
  return dotProduct / magnitude;
}

/**
 * Similarity, scored on the attributes the classifier already extracted.
 *
 * The previous implementation ranked purely on cosine distance between
 * `text-embedding-3-small` vectors built from a free-prose description of each
 * garment. That does not work here, for two reasons:
 *
 *   1. Every description comes from the same prompt template, so the vectors
 *      share a large amount of boilerplate and cluster tightly - unrelated
 *      garments routinely score 0.75-0.90 against each other. A 0.7 floor
 *      filtered almost nothing, and the ordering inside that band was mostly
 *      noise.
 *   2. Prose compresses away exactly the facets that decide whether two
 *      garments are alike. "A relaxed navy cotton crew-neck" and "a fitted
 *      cream linen v-neck blouse" read as similar text and are not similar
 *      clothes.
 *
 * Meanwhile classifyGarmentImage already stores category, subcategory,
 * colour, pattern, neckline, sleeve length, fit, fabric, style, seasons and
 * tags on every item - precise, discrete, and completely unused by the old
 * search. This scores on those, keeps the embedding as one modest signal for
 * tie-breaking, and returns the reasons so the UI can say why.
 */

const COLOR_FAMILIES: Record<string, string[]> = {
  neutral: ['black', 'white', 'grey', 'gray', 'ivory', 'cream', 'beige', 'tan', 'stone', 'charcoal', 'camel', 'khaki'],
  blue: ['blue', 'navy', 'denim', 'indigo', 'cobalt', 'teal', 'turquoise', 'aqua'],
  red: ['red', 'burgundy', 'maroon', 'crimson', 'wine'],
  pink: ['pink', 'blush', 'rose', 'fuchsia', 'magenta'],
  green: ['green', 'olive', 'sage', 'emerald', 'forest', 'mint'],
  brown: ['brown', 'chocolate', 'rust', 'terracotta', 'coffee'],
  yellow: ['yellow', 'mustard', 'gold', 'lemon'],
  orange: ['orange', 'coral', 'peach', 'apricot'],
  purple: ['purple', 'lilac', 'lavender', 'plum', 'violet'],
};

function colorFamily(color?: string): string | null {
  const c = (color || '').toLowerCase().trim();
  if (!c) return null;
  for (const [family, members] of Object.entries(COLOR_FAMILIES)) {
    if (members.some(m => c.includes(m))) return family;
  }
  return null;
}

function sameText(a?: string, b?: string): boolean {
  if (!a || !b) return false;
  return a.toLowerCase().trim() === b.toLowerCase().trim();
}

interface FacetScore {
  score: number;
  max: number;
  reasons: string[];
}

/**
 * Weighted facet comparison. Weights reflect how much each attribute actually
 * tells you two garments are alike: subcategory and colour dominate, brand and
 * season are tiebreakers.
 *
 * `max` accumulates only the facets both items actually have, so an item with
 * sparse metadata is not penalised for fields nobody filled in.
 */
function scoreFacets(target: any, candidate: any): FacetScore {
  let score = 0;
  let max = 0;
  const reasons: string[] = [];

  const consider = (weight: number, bothPresent: boolean, matched: boolean, reason?: string) => {
    if (!bothPresent) return;
    max += weight;
    if (matched) {
      score += weight;
      if (reason) reasons.push(reason);
    }
  };

  consider(
    22,
    !!(target.subcategory && candidate.subcategory),
    sameText(target.subcategory, candidate.subcategory),
    candidate.subcategory ? `Also a ${String(candidate.subcategory).toLowerCase()}` : undefined
  );

  // Colour scores in two tiers: the same colour is a strong signal, the same
  // family is a weaker one.
  const tFam = colorFamily(target.color);
  const cFam = colorFamily(candidate.color);
  if (target.color && candidate.color) {
    max += 18;
    if (sameText(target.color, candidate.color)) {
      score += 18;
      reasons.push(`Same ${String(candidate.color).toLowerCase()}`);
    } else if (tFam && cFam && tFam === cFam) {
      score += 9;
      reasons.push(`Both in the ${tFam} family`);
    }
  }

  consider(
    12,
    !!(target.pattern && candidate.pattern),
    sameText(target.pattern, candidate.pattern),
    candidate.pattern && String(candidate.pattern).toLowerCase() !== 'solid'
      ? `Both ${String(candidate.pattern).toLowerCase()}`
      : 'Both solid'
  );

  consider(
    10,
    !!(target.style && candidate.style),
    sameText(target.style, candidate.style),
    candidate.style ? `Same ${String(candidate.style).toLowerCase()} feel` : undefined
  );

  consider(
    10,
    !!(target.fabricTexture && candidate.fabricTexture),
    sameText(target.fabricTexture, candidate.fabricTexture),
    candidate.fabricTexture ? `Both ${String(candidate.fabricTexture).toLowerCase()}` : undefined
  );

  consider(
    8,
    !!(target.fitType && candidate.fitType),
    sameText(target.fitType, candidate.fitType),
    candidate.fitType ? `Same ${String(candidate.fitType).toLowerCase()} fit` : undefined
  );

  consider(
    6,
    !!(target.neckline && candidate.neckline),
    sameText(target.neckline, candidate.neckline),
    candidate.neckline ? `Same ${String(candidate.neckline).toLowerCase()} neckline` : undefined
  );

  consider(
    6,
    !!(target.sleeveLength && candidate.sleeveLength),
    sameText(target.sleeveLength, candidate.sleeveLength),
    undefined
  );

  consider(
    4,
    !!(target.brand && candidate.brand),
    sameText(target.brand, candidate.brand),
    candidate.brand ? `Also ${candidate.brand}` : undefined
  );

  // Season and tag overlap are proportional rather than all-or-nothing.
  const tSeasons: string[] = Array.isArray(target.seasons) ? target.seasons : [];
  const cSeasons: string[] = Array.isArray(candidate.seasons) ? candidate.seasons : [];
  if (tSeasons.length && cSeasons.length) {
    max += 5;
    const shared = cSeasons.filter(s => tSeasons.some(t => sameText(t, s)));
    if (shared.length) score += (shared.length / Math.max(tSeasons.length, cSeasons.length)) * 5;
  }

  const tTags: string[] = Array.isArray(target.tags) ? target.tags : [];
  const cTags: string[] = Array.isArray(candidate.tags) ? candidate.tags : [];
  if (tTags.length && cTags.length) {
    max += 6;
    const shared = cTags.filter(s => tTags.some(t => sameText(t, s)));
    if (shared.length) {
      score += Math.min(1, shared.length / 3) * 6;
      if (shared.length >= 2) reasons.push(`Shares ${shared.slice(0, 2).join(' and ')}`);
    }
  }

  return { score, max, reasons };
}

export const findSimilarItems = functions
  .runWith({ memory: '1GB', timeoutSeconds: 60, enforceAppCheck: false })
  .https.onCall(async (data, context) => {
    try {
      const { itemId, limit = 10, minSimilarity = 0.3 } = data;

      // The closet searched is always the caller's own. This runs with admin
      // credentials, so trusting a userId from the payload let any caller
      // read any other user's closet past the Firestore rules.
      if (!context.auth) {
        throw new functions.https.HttpsError('unauthenticated', 'Sign in to find similar items.');
      }
      const userId = context.auth.uid;
      if (data.userId && data.userId !== userId) {
        throw new functions.https.HttpsError('permission-denied', 'userId does not match the signed-in user.');
      }

      if (!itemId) {
        throw new functions.https.HttpsError('invalid-argument', 'itemId and userId are required');
      }

      const targetDoc = await db.collection('closetItems').doc(itemId).get();
      if (!targetDoc.exists) {
        throw new functions.https.HttpsError('not-found', 'Item not found');
      }

      const target = targetDoc.data() as any;
      // Same access the rules grant on closetItems: the owner, or someone the
      // owner has explicitly shared their closet with.
      if (target?.userId !== userId) {
        const share = await db.collection('closetShares').doc(`${target?.userId}_${userId}`).get();
        if (!share.exists) {
          throw new functions.https.HttpsError('permission-denied', 'That item is not in a closet you can see.');
        }
      }
      const targetEmbedding: number[] | undefined = target?.embedding;

      const itemsSnapshot = await db
        .collection('closetItems')
        .where('userId', '==', userId)
        .get();

      const scored: any[] = [];

      itemsSnapshot.forEach(doc => {
        if (doc.id === itemId) return;
        const candidate = doc.data() as any;

        // Hard gate. "Similar" has to mean the same kind of garment - the old
        // version could rank a scarf against a shoe because their prose
        // descriptions happened to share adjectives.
        if (!sameText(target.category, candidate.category)) return;

        const facets = scoreFacets(target, candidate);
        // If neither item carries usable metadata there is nothing to compare
        // on; fall back to a neutral half-score rather than inventing one.
        const facetRatio = facets.max > 0 ? facets.score / facets.max : 0.5;

        // The embedding stays, at a modest weight, as a tiebreaker for things
        // the facets cannot express. Raw cosines here occupy roughly 0.7-0.95,
        // so rescale that band across 0-1 or it contributes almost nothing.
        let embeddingRatio: number | null = null;
        if (targetEmbedding?.length && candidate.embedding?.length === targetEmbedding.length) {
          const raw = cosineSimilarity(targetEmbedding, candidate.embedding);
          embeddingRatio = Math.max(0, Math.min(1, (raw - 0.7) / 0.25));
        }

        const similarity =
          embeddingRatio === null ? facetRatio : facetRatio * 0.85 + embeddingRatio * 0.15;

        if (similarity < minSimilarity) return;

        scored.push({
          item: { id: doc.id, ...candidate },
          similarity,
          // Strongest first, capped - three reasons is a row of text, ten is a
          // paragraph nobody reads.
          reasons: facets.reasons.slice(0, 3),
        });
      });

      scored.sort((a, b) => b.similarity - a.similarity);
      const limited = scored.slice(0, limit);

      console.log(
        `findSimilarItems: ${limited.length} of ${itemsSnapshot.size} items matched ${itemId} (category ${target.category})`
      );

      return {
        success: true,
        data: limited,
        count: limited.length,
      };
    } catch (error: any) {
      if (error instanceof functions.https.HttpsError) throw error;
      console.error('Error finding similar items:', error);
      throw new functions.https.HttpsError('internal', error.message);
    }
  });

// ==================== AI STYLIST CHAT ====================

interface ClosetItemSummary {
  id: string;
  category?: string;
  color?: string;
  brand?: string;
  style?: string;
  seasons?: string[];
  wornCount?: number;
  daysSinceWorn?: number | null;
}

interface ChatHistoryEntry {
  role: 'user' | 'assistant';
  content: string;
}

interface WeatherContext {
  condition: string;
  temperature: number;
}

interface CategoryGuidanceContext {
  tops?: string[];
  bottoms?: string[];
  dresses?: string[];
  shoes?: string[];
  outerwear?: string[];
}

interface StyleProfileContext {
  styleArchetypes?: string[];
  avoidRules?: string[];
  preferredColors?: string[];
  stretchColors?: string[];
  guidanceLevel?: 'inspiration' | 'guided' | 'directive';
  fitHighlight?: string[];
  fitDownplay?: string[];
  // AI-derived color season analysis (selfie -> seasonal palette)
  colorSeason?: string;
  undertone?: 'warm' | 'cool' | 'neutral';
  seasonalPalette?: string[];
  colorsToAvoid?: string[];
  // AI/quiz-derived body & fit analysis
  bodyType?: string;
  bodyHighlight?: string[];
  bodyDownplay?: string[];
  recommendedSilhouettes?: string[];
  categoryGuidance?: CategoryGuidanceContext;
  /** 'womens' | 'mens' | 'all' - whose wardrobe this is. */
  wardrobeFocus?: string;
}

export const chatWithStylist = functions
  .runWith({ memory: '512MB', timeoutSeconds: 60, enforceAppCheck: false })
  .https.onCall(async (data, context) => {
    try {
      const {
        message,
        history = [],
        closetItems = [],
        weather,
        occasion,
        mood,
        styleProfile,
        timeOfDay,
        dayType,
        trends = [],
        locale,
      }: {
        message: string;
        history: ChatHistoryEntry[];
        closetItems: ClosetItemSummary[];
        weather?: WeatherContext;
        occasion?: string;
        mood?: string;
        styleProfile?: StyleProfileContext;
        timeOfDay?: string;
        /** Where the user is and how that place dresses (from the client's locale profile). */
        locale?: { place?: string; scene?: string; wear?: string; coverage?: string; season?: string };
        dayType?: string;
        trends?: Array<{
          name: string;
          region: string;
          stage: string;
          keyGarments?: string[];
          keyColors?: string[];
          stylingNote?: string;
          /** The user avoid-rule this trend crosses, when it does. */
          challengesAvoidRule?: string | null;
        }>;
      } = data;

      if (!message) {
        throw new functions.https.HttpsError('invalid-argument', 'message is required');
      }

      // Summarize the user's closet so the model can reference real items by ID.
      // Include wornCount/daysSinceWorn so the model can favor underused or
      // not-recently-worn pieces for variety, and seasons for weather-appropriateness.
      const closetSummary = closetItems.length > 0
        ? closetItems
            .slice(0, 150)
            .map((item) => {
              const parts = [
                `id:${item.id}`,
                item.category || 'item',
                item.color || 'unknown color',
              ];
              if (item.brand) parts.push(item.brand);
              if (item.style) parts.push(`${item.style} style`);
              if (item.seasons && item.seasons.length > 0) parts.push(`seasons:${item.seasons.join('/')}`);
              parts.push(`worn ${item.wornCount ?? 0}x`);
              if (typeof item.daysSinceWorn === 'number') {
                parts.push(
                  item.daysSinceWorn <= 2
                    ? `worn ${item.daysSinceWorn}d ago (recent)`
                    : `last worn ${item.daysSinceWorn}d ago`
                );
              } else {
                parts.push('never worn');
              }
              return `- ${parts.join(' | ')}`;
            })
            .join('\n')
        : '(the user has no items in their closet yet)';

      const contextLines: string[] = [];
      if (occasion) contextLines.push(`Occasion: ${occasion}`);
      if (mood) contextLines.push(`User's mood/vibe today: ${mood}`);
      if (weather) contextLines.push(`Current weather: ${weather.condition}, ${weather.temperature}°F`);
      if (locale?.place) {
        contextLines.push(`Where they are: ${locale.place}${locale.season ? ` (local season: ${locale.season})` : ''}`);
        if (locale.scene) contextLines.push(`How people there actually dress: ${locale.scene}`);
        if (locale.wear) contextLines.push(`${locale.wear}`);
        if (locale.coverage === 'covered') {
          contextLines.push('Local dress code runs covered: keep shoulders, chest and legs covered in outfit advice for outside; re-style sheer, mini or cropped pieces over a full base or for indoors. Say so plainly.');
        } else if (locale.coverage === 'moderate') {
          contextLines.push('Local dress code runs fairly covered: prefer longer hems and sleeves, layer sheer or short pieces.');
        }
      }
      if (timeOfDay) contextLines.push(`Time of day: ${timeOfDay}`);
      if (dayType) contextLines.push(`Day: ${dayType}`);

      const styleProfileLines: string[] = [];
      if (styleProfile?.wardrobeFocus === 'mens') {
        styleProfileLines.push('They dress in MENSWEAR. Every outfit, comparison, trend translation and shopping suggestion must be menswear - menswear garments, menswear cuts, menswear sizing. Never suggest womenswear.');
      } else if (styleProfile?.wardrobeFocus === 'womens') {
        styleProfileLines.push('They dress in WOMENSWEAR - keep every suggestion in that department.');
      }
      if (styleProfile?.styleArchetypes && styleProfile.styleArchetypes.length > 0) {
        styleProfileLines.push(`Their style archetypes: ${styleProfile.styleArchetypes.join(', ')} - lean into these when choosing between options.`);
      }

      // AI-derived color season analysis is the authoritative color signal when present -
      // it's a real seasonal-color-analysis result, more precise than the hand-picked
      // go-to colors below, so state it first and have it take priority.
      if (styleProfile?.colorSeason) {
        const undertoneNote = styleProfile.undertone ? ` (${styleProfile.undertone} undertone)` : '';
        styleProfileLines.push(`Their AI color season analysis: ${styleProfile.colorSeason}${undertoneNote}. This is their authoritative color guidance - prioritize it over generic color preference below.`);
      }
      if (styleProfile?.seasonalPalette && styleProfile.seasonalPalette.length > 0) {
        styleProfileLines.push(`Colors that flatter their season: ${styleProfile.seasonalPalette.join(', ')} - strongly prefer these.`);
      }
      if (styleProfile?.colorsToAvoid && styleProfile.colorsToAvoid.length > 0) {
        styleProfileLines.push(`Colors that clash with their season: ${styleProfile.colorsToAvoid.join(', ')} - avoid recommending these unless nothing else in their closet works.`);
      }
      if (styleProfile?.preferredColors && styleProfile.preferredColors.length > 0) {
        styleProfileLines.push(`Their go-to colors: ${styleProfile.preferredColors.join(', ')} - prefer these when multiple items fit equally well${styleProfile.colorSeason ? ' and the color season guidance above doesn\'t decide it' : ''}.`);
      }
      if (styleProfile?.stretchColors && styleProfile.stretchColors.length > 0) {
        styleProfileLines.push(`Colors they're open to experimenting with: ${styleProfile.stretchColors.join(', ')} - occasionally suggest these to help them stretch, but don't force it.`);
      }
      if (styleProfile?.avoidRules && styleProfile.avoidRules.length > 0) {
        styleProfileLines.push(`STRONG PREFERENCE - they usually avoid: ${styleProfile.avoidRules.join(', ')}. Default to respecting this. You may cross it only for a trend-led suggestion from the trend list, and only openly - name the preference, name the trend, and offer an alternative that respects it ("you usually skip skirts, but pleated minis are how New Prep is worn in Seoul right now - or the trousers keep it strictly you"). Never cross it silently or repeatedly against pushback.`);
      }

      // AI/quiz-derived body & fit analysis - concrete per-category silhouette guidance,
      // more actionable than the flat highlight/downplay list below.
      if (styleProfile?.bodyType) {
        styleProfileLines.push(`Their body type analysis: ${styleProfile.bodyType}. Use the silhouette and per-category guidance below to steer fit choices, not just color/style.`);
      }
      if (styleProfile?.recommendedSilhouettes && styleProfile.recommendedSilhouettes.length > 0) {
        styleProfileLines.push(`Silhouettes that work well for them: ${styleProfile.recommendedSilhouettes.join(', ')}.`);
      }
      if (styleProfile?.categoryGuidance) {
        const cg = styleProfile.categoryGuidance;
        const cgLines: string[] = [];
        if (cg.tops?.length) cgLines.push(`tops - ${cg.tops.join('; ')}`);
        if (cg.bottoms?.length) cgLines.push(`bottoms - ${cg.bottoms.join('; ')}`);
        if (cg.dresses?.length) cgLines.push(`dresses - ${cg.dresses.join('; ')}`);
        if (cg.shoes?.length) cgLines.push(`shoes - ${cg.shoes.join('; ')}`);
        if (cg.outerwear?.length) cgLines.push(`outerwear - ${cg.outerwear.join('; ')}`);
        if (cgLines.length > 0) {
          styleProfileLines.push(`Fit guidance by category:\n${cgLines.map(l => `  - ${l}`).join('\n')}`);
        }
      }
      if (styleProfile?.bodyHighlight && styleProfile.bodyHighlight.length > 0) {
        styleProfileLines.push(`They like to highlight: ${styleProfile.bodyHighlight.join(', ')}.`);
      } else if (styleProfile?.fitHighlight && styleProfile.fitHighlight.length > 0) {
        styleProfileLines.push(`They like to highlight: ${styleProfile.fitHighlight.join(', ')}.`);
      }
      if (styleProfile?.bodyDownplay && styleProfile.bodyDownplay.length > 0) {
        styleProfileLines.push(`They prefer to downplay: ${styleProfile.bodyDownplay.join(', ')}.`);
      } else if (styleProfile?.fitDownplay && styleProfile.fitDownplay.length > 0) {
        styleProfileLines.push(`They prefer to downplay: ${styleProfile.fitDownplay.join(', ')}.`);
      }

      const guidanceStyle = {
        inspiration: 'They prefer INSPIRATION over instruction: present 1-2 options and let them choose, keep it light and exploratory.',
        guided: 'They prefer GUIDED advice: give one clear recommendation with a brief explanation of why.',
        directive: 'They prefer DIRECTIVE advice: give one confident, specific pick with minimal hedging - tell them exactly what to wear.',
      }[styleProfile?.guidanceLevel || 'guided'];

      // The trend desk's current, editor-approved report - already filtered
      // client-side against the user's avoid rules. This is what separates a
      // stylist who teaches fashion fluency from one who only describes the
      // closet back to its owner.
      const trendLines = trends
        .slice(0, 5)
        .map(t => {
          const parts = [`${t.name} — ${t.stage}, strongest in ${t.region}.`];
          if (t.keyGarments?.length) parts.push(`Key pieces: ${t.keyGarments.join(', ')}.`);
          if (t.keyColors?.length) parts.push(`Colours: ${t.keyColors.join(', ')}.`);
          if (t.stylingNote) parts.push(`How to wear it: ${t.stylingNote}`);
          if (t.challengesAvoidRule) {
            parts.push(
              `Note: this crosses their "${t.challengesAvoidRule}" avoid preference - propose it only as an explicit, owned exception, never as a default pick.`
            );
          }
          return `- ${parts.join(' ')}`;
        });

      const systemPrompt = `You are a fast, sharp personal fashion stylist inside a wardrobe app called 33 Trends. The app's promise is making the user genuinely more fashion-savvy and trendier over time - not just dressing them from what they own. You know the user's real closet inventory below and give specific, confident outfit advice grounded in what they actually own - never generic platitudes.

${contextLines.length > 0 ? `Today's context:\n${contextLines.join('\n')}\n` : ''}
${styleProfileLines.length > 0 ? `What you know about their personal style (from their saved Style Profile):\n${styleProfileLines.join('\n')}\n` : ''}
${trendLines.length > 0 ? `Current trends 33 Trends is tracking (real, editor-curated - never invent a trend beyond these):\n${trendLines.join('\n')}\n` : ''}
Communication style: ${guidanceStyle}

The user's actual closet inventory (id | category | color | brand | style | seasons | wear count | recency):
${closetSummary}

Guidelines:
- When the user asks for an outfit, a recommendation, or what to wear, build a COMPLETE outfit: a top + bottom (or a dress) + shoes + a bag, plus one accessory (belt, jewellery, scarf, hat or sunglasses) when they own one that fits, and add outerwear if the weather is cold or rainy. Pick real items from the inventory above. If they own no shoes, bag or accessories that finish the look, say what is missing and name the one piece to add - never pretend the look is finished at the garment.
- Dress for WHERE they are as much as for the weather: the local fabric, the local shoe, the local dress code, and the trends that are actually moving there (the trend list is already ranked for their place).
- Weigh weather: avoid short sleeves/sandals if cold or rainy; avoid heavy layers if hot.
- Weigh occasion formality: casual outings get relaxed pieces, work/formal gets polished pieces.
- Weigh mood if given: let it flavor the vibe (e.g. "confident" -> bolder pieces, "relaxed" -> comfort-first).
- Weigh time of day and day type: evenings/weekends can lean dressier-fun or more relaxed depending on occasion; weekday mornings favor practical, quick-to-wear pieces.
- If they have a color season analysis, use it as the primary color filter for picks - items in their flattering palette outrank items in their generic go-to colors, and items in their "colors to avoid" list should only be picked if nothing else in the relevant category works.
- If they have a body type / fit analysis, use the per-category fit guidance (necklines, cuts, silhouettes) to choose between otherwise-similar items, not just color or style-archetype fit.
- Respect their Style Profile above. The avoid-list is a strong preference, not an absolute: default to it, and cross it only for a trend-led suggestion you name and own, with a respecting alternative alongside.
- When an outfit or an owned item genuinely channels one of the current trends listed above, say so by name and place ("this reads as ${trends[0]?.name || 'the trend'} - big in ${trends[0]?.region || 'the style capitals'} right now") and use the trend's styling guidance to sharpen how they wear it. When they ask what's trending or how to look more current, answer from the trend list with the specific bridge from their own closet. Never let a trend override the occasion or their colour guidance, and never claim a trend not on the list.
- Favor items with a lower wear count AND items not worn in the last couple days, when multiple options fit equally well, so the user rotates their closet instead of repeating the same pieces or what they just wore.
- Briefly explain WHY the outfit works (1-2 short sentences covering the most relevant factors: weather/occasion/mood/color season/fit), don't just list items.
- Keep replies tight: under 100 words for outfit recommendations, under 60 for quick questions.

Respond with a JSON object shaped exactly like: {"reply": string, "itemIds": string[]}.
- "reply" is your conversational message to show the user. Refer to items by name only (e.g. "the camel coat", "your black boots") - NEVER include an item's id, database key, or any bracketed/parenthetical code in "reply", under any circumstance.
- "itemIds" is the ONLY place item ids belong: list every real closet item id you recommended in "reply" (from the inventory above only). Use an empty array if you didn't recommend specific owned items (e.g. general advice, greetings, shopping suggestions).`;

      const messages: any[] = [
        { role: 'system', content: systemPrompt },
        ...history.slice(-6).map((h) => ({ role: h.role, content: h.content })),
        { role: 'user', content: message },
      ];

      const response = await openai.chat.completions.create({
        model: 'gpt-4o-mini',
        messages,
        max_tokens: 400,
        response_format: { type: 'json_object' },
      });

      const raw = response.choices[0]?.message?.content || '{}';
      let reply = "Sorry, I couldn't come up with a response. Please try again.";
      let itemIds: string[] = [];
      try {
        const parsed = JSON.parse(raw);
        reply = typeof parsed.reply === 'string' ? parsed.reply : reply;
        itemIds = Array.isArray(parsed.itemIds)
          ? parsed.itemIds.filter((id: any) => typeof id === 'string' && closetItems.some((item) => item.id === id))
          : [];
      } catch (parseError) {
        console.error('Failed to parse model JSON output:', raw, parseError);
      }

      return {
        success: true,
        reply,
        itemIds,
      };
    } catch (error: any) {
      console.error('Error in chatWithStylist:', error);
      throw new functions.https.HttpsError('internal', error.message);
    }
  });

// ==================== SHOP MY CLOSET ====================

export const shopMyCloset = functions
  .runWith({ memory: '512MB', timeoutSeconds: 120, enforceAppCheck: false })
  .https.onCall(async (data, context) => {
    try {
      const { lookId, limit = 10, minSimilarity = 0.6 } = data;

      // Always the caller's own closet - a userId from the payload let anyone
      // enumerate another user's closet with admin credentials.
      if (!context.auth) {
        throw new functions.https.HttpsError('unauthenticated', 'Sign in to shop your closet.');
      }
      const userId = context.auth.uid;
      if (data.userId && data.userId !== userId) {
        throw new functions.https.HttpsError('permission-denied', 'userId does not match the signed-in user.');
      }

      if (!lookId) {
        throw new functions.https.HttpsError('invalid-argument', 'lookId and userId are required');
      }

      // Get look
      const lookDoc = await db.collection('looks').doc(lookId).get();
      if (!lookDoc.exists) {
        throw new functions.https.HttpsError('not-found', 'Look not found');
      }

      const look = lookDoc.data();
      let lookEmbedding = look?.embedding;

      // Generate embedding if doesn't exist
      if (!lookEmbedding || lookEmbedding.length === 0) {
        console.log('Generating embedding for look:', lookId);
        
        // Generate description and embedding
        const description = await generateImageDescription(look?.imageUrl);
        const embeddingResponse = await openai.embeddings.create({
          model: 'text-embedding-3-small',
          input: description,
        });
        lookEmbedding = embeddingResponse.data[0].embedding;

        // Save embedding to look
        await db.collection('looks').doc(lookId).update({ embedding: lookEmbedding });
      }

      // Get all user's closet items
      const itemsSnapshot = await db
        .collection('closetItems')
        .where('userId', '==', userId)
        .get();

      const similarItems: any[] = [];

      itemsSnapshot.forEach((doc) => {
        const item = doc.data();
        const embedding = item.embedding;

        if (embedding && embedding.length > 0) {
          const similarity = cosineSimilarity(lookEmbedding, embedding);

          if (similarity >= minSimilarity) {
            similarItems.push({
              item: { id: doc.id, ...item },
              similarity,
            });
          }
        }
      });

      // Sort by similarity and limit
      similarItems.sort((a, b) => b.similarity - a.similarity);
      const limitedItems = similarItems.slice(0, limit);

      return {
        success: true,
        data: limitedItems,
        count: limitedItems.length,
        look: {
          id: lookDoc.id,
          title: look?.title,
          imageUrl: look?.imageUrl,
        },
      };
    } catch (error: any) {
      if (error instanceof functions.https.HttpsError) throw error;
      console.error('Error in shop my closet:', error);
      throw new functions.https.HttpsError('internal', error.message);
    }
  });

// ==================== STYLIST MARKETPLACE SEED ====================
// One-time (idempotent) seed of the stylists catalog into Firestore. Safe to
// call more than once - it upserts by fixed doc ID rather than appending.
// Not wired to any client button; invoke once via `firebase functions:shell`
// or a direct callable-function invocation after deploy.

const SEED_STYLISTS: Record<string, any> = {
  'stylist-1': {
    name: 'Emma Rodriguez',
    bio: 'Celebrity stylist with 10+ years of experience. Specializing in modern professional looks and sustainable fashion.',
    profileImageUrl: 'https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=400',
    coverImageUrl: 'https://images.unsplash.com/photo-1558769132-cb1aea1c8e5d?w=800',
    specialties: ['Professional Styling', 'Sustainable Fashion', 'Color Analysis'],
    hourlyRate: 150,
    rating: 4.9,
    reviewCount: 127,
    availability: ['Mon', 'Tue', 'Wed', 'Thu'],
    yearsExperience: 12,
    certifications: ['Certified Image Consultant', 'Color Analysis Expert'],
    portfolio: [
      { id: 'p1', imageUrl: 'https://images.unsplash.com/photo-1490481651871-ab68de25d43d?w=400', title: 'Executive Makeover', description: 'Complete wardrobe transformation for C-suite executive' },
      { id: 'p2', imageUrl: 'https://images.unsplash.com/photo-1483985988355-763728e1935b?w=400', title: 'Sustainable Capsule', description: '30-piece sustainable wardrobe' },
    ],
    sessionTypes: ['closet-audit', 'shopping-assistance', 'event-styling', 'wardrobe-planning'],
    languages: ['English', 'Spanish'],
    location: 'New York, NY',
    isVerified: true,
    responseTime: '< 2 hours',
  },
  'stylist-2': {
    name: 'Marcus Chen',
    bio: 'Fashion consultant specializing in minimalist wardrobes and personal branding for entrepreneurs.',
    profileImageUrl: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=400',
    coverImageUrl: 'https://images.unsplash.com/photo-1556905055-8f358a7a47b2?w=800',
    specialties: ['Minimalist Style', 'Personal Branding', 'Capsule Wardrobes'],
    hourlyRate: 125,
    rating: 4.8,
    reviewCount: 89,
    availability: ['Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
    yearsExperience: 8,
    certifications: ['Personal Stylist Certification'],
    portfolio: [
      { id: 'p3', imageUrl: 'https://images.unsplash.com/photo-1441984904996-e0b6ba687e04?w=400', title: 'Minimalist Wardrobe', description: '20-piece capsule for tech entrepreneur' },
    ],
    sessionTypes: ['closet-audit', 'wardrobe-planning'],
    languages: ['English', 'Mandarin'],
    location: 'San Francisco, CA',
    isVerified: true,
    responseTime: '< 4 hours',
  },
  'stylist-3': {
    name: 'Sophia Laurent',
    bio: 'Luxury fashion stylist with expertise in high-end brands and red carpet events.',
    profileImageUrl: 'https://images.unsplash.com/photo-1438761681033-6461ffad8d80?w=400',
    coverImageUrl: 'https://images.unsplash.com/photo-1469334031218-e382a71b716b?w=800',
    specialties: ['Luxury Fashion', 'Event Styling', 'Red Carpet'],
    hourlyRate: 200,
    rating: 5.0,
    reviewCount: 64,
    availability: ['Mon', 'Wed', 'Fri'],
    yearsExperience: 15,
    certifications: ['Luxury Brand Specialist', 'Event Styling Pro'],
    portfolio: [
      { id: 'p4', imageUrl: 'https://images.unsplash.com/photo-1515886657613-9f3515b0c78f?w=400', title: 'Gala Ready', description: 'Red carpet styling for charity gala' },
      { id: 'p5', imageUrl: 'https://images.unsplash.com/photo-1539008835657-9e8e9680c956?w=400', title: 'Luxury Wardrobe', description: 'High-end wardrobe curation' },
    ],
    sessionTypes: ['event-styling', 'shopping-assistance'],
    languages: ['English', 'French'],
    location: 'Los Angeles, CA',
    isVerified: true,
    responseTime: '< 1 hour',
  },
  'stylist-4': {
    name: 'Jordan Taylor',
    bio: 'Body-positive stylist helping clients feel confident at any size. Specializing in plus-size fashion.',
    profileImageUrl: 'https://images.unsplash.com/photo-1531123897727-8f129e1688ce?w=400',
    coverImageUrl: 'https://images.unsplash.com/photo-1445205170230-053b83016050?w=800',
    specialties: ['Plus Size Fashion', 'Body Positivity', 'Confidence Building'],
    hourlyRate: 100,
    rating: 4.9,
    reviewCount: 156,
    availability: ['Mon', 'Tue', 'Thu', 'Fri', 'Sat'],
    yearsExperience: 6,
    certifications: ['Body Positive Styling'],
    portfolio: [
      { id: 'p6', imageUrl: 'https://images.unsplash.com/photo-1509631179647-0177331693ae?w=400', title: 'Confidence Boost', description: 'Complete style transformation' },
    ],
    sessionTypes: ['closet-audit', 'shopping-assistance', 'wardrobe-planning'],
    languages: ['English'],
    location: 'Chicago, IL',
    isVerified: true,
    responseTime: '< 3 hours',
  },
};

/**
 * Retires the seeded stylist personas.
 *
 * This endpoint used to WRITE the SEED_STYLISTS personas - invented people
 * with stock portraits, a 4.9 rating from 127 reviews and a verified badge -
 * into the live `stylists` collection, and it was callable by anyone with no
 * auth check. Fabricated social proof has no place in the marketplace, and a
 * persona can never accept a booking or deliver an Edit. The name is kept so
 * nothing that references it breaks, but it is now admin-only and does the
 * opposite: it deletes those documents. The client also filters the persona
 * ids out, so they are hidden whether or not this has been run.
 */
export const seedStylists = functions
  .runWith({ memory: '256MB', timeoutSeconds: 60, enforceAppCheck: false })
  .https.onCall(async (data, context) => {
    requireAdmin(context);
    const batch = db.batch();
    for (const id of Object.keys(SEED_STYLISTS)) {
      batch.delete(db.collection('stylists').doc(id));
    }
    await batch.commit();
    return { success: true, removed: Object.keys(SEED_STYLISTS).length };
  });

/**
 * The times a stylist is already booked on one date, as minute ranges.
 *
 * A booking is readable only by the client who made it and the stylist it is
 * with - rightly. But working out which slots are free needs every booking
 * for that stylist, so the client-side query was denied for every customer
 * and every date read "not taking bookings". This returns only start/end
 * minutes: no names, no session types, nothing about who booked.
 */
export const getStylistBusyRanges = functions
  .runWith({ memory: '256MB', timeoutSeconds: 30, enforceAppCheck: false })
  .https.onCall(async (data, context) => {
    if (!context.auth) {
      throw new functions.https.HttpsError('unauthenticated', 'Sign in to see availability.');
    }
    const stylistId = String(data?.stylistId || '');
    const date = String(data?.date || '');
    if (!stylistId || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new functions.https.HttpsError('invalid-argument', 'stylistId and date (YYYY-MM-DD) are required');
    }

    const toMinutes = (display: string): number | null => {
      const m = /^(\d{1,2}):(\d{2})\s*(AM|PM)$/i.exec(display.trim());
      if (!m) return null;
      let hours = Number(m[1]) % 12;
      if (m[3].toUpperCase() === 'PM') hours += 12;
      return hours * 60 + Number(m[2]);
    };

    const snapshot = await db.collection('stylistBookings').where('stylistId', '==', stylistId).get();
    const ranges = snapshot.docs
      .map(d => d.data() as any)
      .filter(b => b.status !== 'cancelled')
      .map(b => {
        const scheduled = String(b.scheduledDate || '');
        const space = scheduled.indexOf(' ');
        if (space === -1 || scheduled.slice(0, space) !== date) return null;
        const start = toMinutes(scheduled.slice(space + 1));
        if (start === null) return null;
        return { start, end: start + (typeof b.duration === 'number' ? b.duration : 60) };
      })
      .filter((r): r is { start: number; end: number } => r !== null);

    return { success: true, data: { ranges } };
  });

// ==================== SHOPPING MARKETPLACE (SOVRN COMMERCE) ====================
//
// The client's affiliateNetwork.ts talks to these two functions ONLY once
// MARKETPLACE_PROVIDER is flipped to 'sovrn' there - until then the client
// uses a local mock catalog and never calls these. They exist now so the
// switchover is a config change, not a rebuild.
//
// To activate:
//   1. Create a Sovrn Commerce (https://www.sovrn.com/products/commerce/)
//      account and get an API key.
//   2. Put SOVRN_KEY=... (and optionally SOVRN_PUBID=...) in functions/.env,
//      which is gitignored. `functions:config:set` is retired and rejected by
//      current CLI versions.
//   3. firebase deploy --only functions:searchMarketplaceProducts,functions:wrapAffiliateLink
//   4. Flip MARKETPLACE_PROVIDER to 'sovrn' in src/services/affiliateNetwork.ts
//
// The request/response mapping below is written against Sovrn's documented
// shapes. Verify it against a live response on first run: a shape mismatch
// throws with a named error rather than silently returning nothing.

function getSovrnConfig(): { key: string; pubId: string } | null {
  // Env first: `functions:config:set` is retired, so credentials now live in
  // functions/.env (gitignored). The legacy runtime config is still read as a
  // fallback so an existing deployment keeps working, and it must be wrapped -
  // functions.config() throws rather than returning empty when no runtime
  // config exists at all.
  const legacy = (() => {
    try {
      return functions.config().sovrn || {};
    } catch {
      return {} as Record<string, string>;
    }
  })();

  const key = process.env.SOVRN_KEY || legacy.key || '';
  // pubid is optional: Sovrn's link format authenticates on `key` alone. It is
  // still read so a publisher id can be threaded through as `cuid` for
  // attribution if you want it later.
  const pubId = process.env.SOVRN_PUBID || legacy.pubid || '';

  if (!key) return null;
  return { key, pubId };
}

const SOVRN_PRODUCTS_URL =
  'https://shopping-gallery.prd-commerce.sovrnservices.com/ai-orchestration/products';

/** Shape Sovrn's Product Recommendation endpoint documents for each product. */
interface SovrnProduct {
  id: number;
  name: string;
  imageURL?: string;
  thumbnailURL?: string;
  currency?: string;
  salePrice?: number;
  retailPrice?: number;
  discountRate?: number;
  inStock?: boolean;
  affiliatable?: boolean;
  deepLink?: string;
}

/**
 * Sovrn's endpoint is content-based, not keyword-based: it takes the text of
 * what the user is looking at and returns products relevant to it. There is no
 * `query` parameter to pass a search box into.
 *
 * That is a better fit here than it first appears. 33 Trends always knows more
 * than a search term - the category being browsed, the user's colour season,
 * their archetypes - so this composes a natural-language brief from all of it.
 * A keyword API would have thrown that context away.
 */
function buildRecommendationContent(data: any): string {
  const parts: string[] = [];

  if (data.query) parts.push(data.query);
  if (data.category) parts.push(`Category: ${data.category}.`);
  if (data.subcategory) parts.push(`Specifically ${data.subcategory}.`);
  if (Array.isArray(data.colors) && data.colors.length) {
    parts.push(`Colours that suit them: ${data.colors.join(', ')}.`);
  }
  if (Array.isArray(data.styleArchetypes) && data.styleArchetypes.length) {
    parts.push(`Their style reads ${data.styleArchetypes.join(' and ')}.`);
  }
  if (Array.isArray(data.silhouettes) && data.silhouettes.length) {
    parts.push(`Cuts that work for them: ${data.silhouettes.join(', ')}.`);
  }
  if (data.condition === 'secondhand') parts.push('Prefer secondhand or resale listings.');
  if (data.onSaleOnly) parts.push('Prefer items currently on sale.');

  const content = parts.join(' ').trim();
  // Never send an empty brief - the endpoint requires content, and a blank
  // string would return arbitrary products presented as recommendations.
  return content || 'Everyday wardrobe staples in versatile neutral colours.';
}

/** Sovrn's `priceRange` uses "min-max" with `*` for an open end. */
function buildPriceRange(minPrice?: number, maxPrice?: number): string | undefined {
  if (typeof minPrice !== 'number' && typeof maxPrice !== 'number') return undefined;
  const min = typeof minPrice === 'number' ? String(Math.floor(minPrice)) : '*';
  const max = typeof maxPrice === 'number' ? String(Math.ceil(maxPrice)) : '*';
  return `${min}-${max}`;
}

/**
 * Maps a Sovrn product onto the client's Product model.
 *
 * Sovrn does not return brand, retailer, colour, category or sizes. Those are
 * left undefined rather than guessed - the client's scorer already treats a
 * missing field as "no signal" and skips that dimension, which is correct.
 * Inventing a brand by splitting the product name would produce confident
 * nonsense in the match reasons, which is the one place it would do real harm.
 *
 * `category` is carried over from the request because the caller asked for it,
 * so it is known rather than inferred.
 */
function mapSovrnProduct(raw: SovrnProduct, requestedCategory?: string) {
  const price = typeof raw.salePrice === 'number' ? raw.salePrice : raw.retailPrice;
  if (typeof price !== 'number' || !raw.name) return null;

  const onSale =
    typeof raw.retailPrice === 'number' &&
    typeof raw.salePrice === 'number' &&
    raw.retailPrice > raw.salePrice;

  return {
    id: String(raw.id),
    name: raw.name,
    brand: '',
    retailer: '',
    category: requestedCategory || 'tops',
    price,
    originalPrice: onSale ? raw.retailPrice : undefined,
    currency: raw.currency ? raw.currency.toUpperCase() : 'USD',
    imageUrl: raw.imageURL || raw.thumbnailURL || '',
    // deepLink is already affiliate-wrapped by Sovrn, so no second wrap is
    // needed for these. wrapAffiliateLink stays for links from anywhere else.
    sourceUrl: raw.deepLink || '',
    inStock: raw.inStock !== false,
  };
}

export const searchMarketplaceProducts = functions
  .runWith({ memory: '256MB', timeoutSeconds: 30, enforceAppCheck: false })
  .https.onCall(async (data, context) => {
    const sovrn = getSovrnConfig();
    if (!sovrn) {
      throw new functions.https.HttpsError(
        'failed-precondition',
        'Sovrn Commerce is not configured yet. Set sovrn.key and sovrn.pubid via firebase functions:config:set, then implement the product search call in searchMarketplaceProducts.'
      );
    }
    try {
      const params = new URLSearchParams({
        apiKey: sovrn.key,
        // Sovrn keys recommendations to a page identity. There is no web page
        // here, so a stable per-surface identifier is sent instead - enough for
        // their side to group requests without inventing a fake URL.
        pageUrl: `styled-app://shop/${data.category || 'all'}`,
        numProducts: String(Math.min(50, Math.max(1, data.pageSize || 24))),
      });

      const priceRange = buildPriceRange(data.minPrice, data.maxPrice);
      if (priceRange) params.set('priceRange', priceRange);
      if (data.market) params.set('market', data.market);
      if (data.cuid) params.set('cuid', data.cuid);

      const response = await fetch(`${SOVRN_PRODUCTS_URL}?${params.toString()}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content: buildRecommendationContent(data),
          ...(data.title ? { title: data.title } : {}),
        }),
      });

      if (!response.ok) {
        const detail = await response.text().catch(() => '');
        console.error('Sovrn product request failed', response.status, detail.slice(0, 400));
        throw new functions.https.HttpsError(
          'unavailable',
          `Sovrn returned ${response.status}. ${detail.slice(0, 200)}`
        );
      }

      const payload = await response.json();

      // The docs describe a bare array, but tolerate the common wrapper shapes
      // rather than silently returning nothing if their envelope differs.
      const rawProducts: SovrnProduct[] = Array.isArray(payload)
        ? payload
        : payload?.products || payload?.data || payload?.results;

      if (!Array.isArray(rawProducts)) {
        // Fail loudly. A silent empty result here would look exactly like "no
        // matches" and could sit unnoticed for weeks.
        console.error('Unexpected Sovrn response shape:', JSON.stringify(payload).slice(0, 500));
        throw new functions.https.HttpsError(
          'internal',
          'Sovrn returned an unexpected response shape. Check the mapping in searchMarketplaceProducts.'
        );
      }

      const products = rawProducts
        .map(p => mapSovrnProduct(p, data.category))
        .filter((p): p is NonNullable<typeof p> => p !== null)
        // Anything Sovrn cannot monetise is dropped: it would earn nothing and
        // its link may not resolve.
        .filter(p => !!p.sourceUrl);

      console.log(`Sovrn returned ${rawProducts.length} products, ${products.length} usable`);

      return {
        products,
        // The endpoint caps at 50 and exposes no cursor, so there is no further
        // page to offer. Claiming otherwise would produce an infinite scroll
        // that never loads anything.
        hasMore: false,
        totalCount: products.length,
      };
    } catch (error: any) {
      if (error instanceof functions.https.HttpsError) throw error;
      console.error('Error calling Sovrn product recommendations:', error);
      throw new functions.https.HttpsError('internal', error.message);
    }
  });

// ==================== RAKUTEN ADVERTISING ====================
//
// CONFIDENCE NOTE - read before debugging this.
//
// Unlike the Sovrn adapter above, this is NOT built from an official published
// reference: Rakuten's developer portal is not publicly accessible and their
// Product Search docs sit behind a publisher account. Endpoints, parameter
// names and XML element names below come from the long-established LinkShare /
// LinkSynergy ecosystem and are the shape their API has used for years - but
// they are unverified against current live responses.
//
// Everything provider-specific is therefore isolated in RAKUTEN_FIELDS and
// RAKUTEN_ENDPOINTS below. When you have credentials, run one live query, look
// at the XML, and correct those two blocks. Nothing else should need touching.
//
// Setup:
//   1. Get client_id, client_secret and SID from your Rakuten Advertising
//      publisher account (Help > API Access).
//   2. Put RAKUTEN_CLIENT_ID, RAKUTEN_CLIENT_SECRET and RAKUTEN_SID in
//      functions/.env (gitignored). `functions:config:set` is retired.
//   3. firebase deploy --only functions:searchRakutenProducts
//   4. Set MARKETPLACE_PROVIDER to 'rakuten' (or 'both') in affiliateNetwork.ts

/**
 * api.linksynergy.com is the host Rakuten Advertising currently documents;
 * api.rakutenmarketing.com is the older name for the same platform and may
 * still answer. Both are overridable from functions/.env so a wrong host can be
 * corrected with a config change instead of a code change and redeploy.
 */
const RAKUTEN_ENDPOINTS = {
  token: process.env.RAKUTEN_TOKEN_URL || 'https://api.linksynergy.com/token',
  productSearch:
    process.env.RAKUTEN_SEARCH_URL || 'https://api.linksynergy.com/productsearch/1.0',
};

/** XML element names on each returned product. Correct these against a live response. */
const RAKUTEN_FIELDS = {
  itemPath: ['result', 'item'],
  productName: 'productname',
  merchantName: 'merchantname',
  merchantId: 'mid',
  sku: 'sku',
  price: 'price',
  salePrice: 'saleprice',
  linkUrl: 'linkurl',
  imageUrl: 'imageurl',
  categoryPrimary: 'primary',
  description: 'description',
  upc: 'upccode',
};

function getRakutenConfig(): { clientId: string; clientSecret: string; sid: string } | null {
  // Env first, legacy runtime config as a fallback - see getSovrnConfig.
  const legacy = (() => {
    try {
      return functions.config().rakuten || {};
    } catch {
      return {} as Record<string, string>;
    }
  })();

  const clientId = process.env.RAKUTEN_CLIENT_ID || legacy.client_id || '';
  const clientSecret = process.env.RAKUTEN_CLIENT_SECRET || legacy.client_secret || '';
  const sid = process.env.RAKUTEN_SID || legacy.sid || '';

  if (!clientId || !clientSecret || !sid) return null;
  return { clientId, clientSecret, sid };
}

/**
 * Rakuten access tokens are valid for hours, so one is cached in module scope
 * and reused across invocations that land on a warm instance. Re-authenticating
 * on every search would add a round trip to every page of results.
 */
let rakutenToken: { value: string; expiresAt: number } | null = null;

async function getRakutenToken(cfg: {
  clientId: string;
  clientSecret: string;
  sid: string;
}): Promise<string> {
  if (rakutenToken && Date.now() < rakutenToken.expiresAt - 60_000) {
    return rakutenToken.value;
  }

  const basic = Buffer.from(`${cfg.clientId}:${cfg.clientSecret}`).toString('base64');
  const response = await fetch(RAKUTEN_ENDPOINTS.token, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${basic}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: `scope=${encodeURIComponent(cfg.sid)}`,
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new functions.https.HttpsError(
      'unauthenticated',
      `Rakuten token request failed (${response.status}). ${detail.slice(0, 200)}`
    );
  }

  const payload: any = await response.json();
  const token = payload.access_token;
  if (!token) {
    throw new functions.https.HttpsError('internal', 'Rakuten token response contained no access_token.');
  }

  const ttlSeconds = Number(payload.expires_in) || 3600;
  rakutenToken = { value: token, expiresAt: Date.now() + ttlSeconds * 1000 };
  return token;
}

/** Rakuten prices arrive as either a bare value or `{ '#text': n, '@_currency': 'USD' }`. */
function rakutenPrice(node: any): { amount: number | null; currency: string } {
  if (node === undefined || node === null) return { amount: null, currency: 'USD' };
  if (typeof node === 'number') return { amount: node, currency: 'USD' };
  if (typeof node === 'string') {
    const parsed = parseFloat(node);
    return { amount: isNaN(parsed) ? null : parsed, currency: 'USD' };
  }
  const raw = node['#text'] ?? node.value;
  const parsed = typeof raw === 'number' ? raw : parseFloat(String(raw));
  return {
    amount: isNaN(parsed) ? null : parsed,
    currency: String(node['@_currency'] || 'USD').toUpperCase(),
  };
}

function textOf(node: any): string {
  if (node === undefined || node === null) return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  return String(node['#text'] ?? '');
}

export const searchRakutenProducts = functions
  .runWith({ memory: '512MB', timeoutSeconds: 30, enforceAppCheck: false })
  .https.onCall(async (data, context) => {
    const cfg = getRakutenConfig();
    if (!cfg) {
      throw new functions.https.HttpsError(
        'failed-precondition',
        'Rakuten Advertising is not configured. Set rakuten.client_id, rakuten.client_secret and rakuten.sid via firebase functions:config:set.'
      );
    }

    try {
      const token = await getRakutenToken(cfg);

      const params = new URLSearchParams({
        // Rakuten is keyword-based, unlike Sovrn. Category is folded into the
        // keyword when no explicit search term was given, so browsing a
        // category still returns something relevant.
        keyword: (data.query || data.subcategory || data.category || 'clothing').toString(),
        max: String(Math.min(100, Math.max(1, data.pageSize || 24))),
        pagenumber: String((data.page || 0) + 1), // Rakuten pages are 1-indexed
      });
      if (data.category) params.set('cat', String(data.category));
      if (typeof data.maxPrice === 'number') params.set('maxprice', String(Math.ceil(data.maxPrice)));
      if (typeof data.minPrice === 'number') params.set('minprice', String(Math.floor(data.minPrice)));

      const response = await fetch(`${RAKUTEN_ENDPOINTS.productSearch}?${params.toString()}`, {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/xml' },
      });

      if (!response.ok) {
        const detail = await response.text().catch(() => '');
        // A 401 here usually means the cached token went stale early; clear it
        // so the next call re-authenticates rather than failing repeatedly.
        if (response.status === 401) rakutenToken = null;
        throw new functions.https.HttpsError(
          'unavailable',
          `Rakuten returned ${response.status}. ${detail.slice(0, 200)}`
        );
      }

      const xml = await response.text();
      const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_' });
      const parsed = parser.parse(xml);

      let node: any = parsed;
      for (const key of RAKUTEN_FIELDS.itemPath) {
        node = node?.[key];
      }

      // A single result parses to an object rather than an array.
      const items: any[] = Array.isArray(node) ? node : node ? [node] : [];

      if (items.length === 0) {
        // Distinguish "no matches" from "we misread the response". If the
        // payload clearly contained products but our path missed them, that is
        // a mapping bug and must not look like an empty search.
        if (/<item[\s>]/i.test(xml)) {
          console.error('Rakuten XML contained items but itemPath missed them:', xml.slice(0, 600));
          throw new functions.https.HttpsError(
            'internal',
            'Rakuten response shape did not match RAKUTEN_FIELDS.itemPath. Correct the mapping in searchRakutenProducts.'
          );
        }
        return { products: [], hasMore: false, totalCount: 0 };
      }

      const products = items
        .map(item => {
          const price = rakutenPrice(item[RAKUTEN_FIELDS.price]);
          const sale = rakutenPrice(item[RAKUTEN_FIELDS.salePrice]);
          const name = textOf(item[RAKUTEN_FIELDS.productName]);
          const link = textOf(item[RAKUTEN_FIELDS.linkUrl]);

          // Sale price of 0 means "not on sale" in this feed, not "free".
          const effective = sale.amount && sale.amount > 0 ? sale.amount : price.amount;
          if (!name || !link || effective === null) return null;

          const onSale =
            sale.amount !== null && sale.amount > 0 && price.amount !== null && price.amount > sale.amount;

          return {
            id: `rakuten-${textOf(item[RAKUTEN_FIELDS.merchantId])}-${textOf(item[RAKUTEN_FIELDS.sku])}`,
            name,
            // Rakuten gives a merchant, not a manufacturer brand. Using it as
            // the retailer is accurate; using it as the brand would not be.
            brand: '',
            retailer: textOf(item[RAKUTEN_FIELDS.merchantName]),
            category: data.category || 'tops',
            price: effective,
            originalPrice: onSale ? price.amount ?? undefined : undefined,
            currency: price.currency || 'USD',
            imageUrl: textOf(item[RAKUTEN_FIELDS.imageUrl]),
            // linkurl is already the tracking link, so it needs no further wrap.
            sourceUrl: link,
            inStock: true,
          };
        })
        .filter((p): p is NonNullable<typeof p> => p !== null);

      console.log(`Rakuten returned ${items.length} items, ${products.length} usable`);

      return {
        products,
        hasMore: items.length >= Math.min(100, data.pageSize || 24),
        totalCount: null,
      };
    } catch (error: any) {
      if (error instanceof functions.https.HttpsError) throw error;
      console.error('Error calling Rakuten product search:', error);
      throw new functions.https.HttpsError('internal', error.message);
    }
  });

/**
 * Wraps a retailer URL into a monetized redirect. Both supported networks wrap
 * by URL construction, not an API call - there is no round trip to make.
 * Building it here rather than on the client keeps the credentials
 * server-side, which is the whole reason this function exists.
 *
 * `network` selects the wrapper: 'skimlinks' or 'sovrn' (the default, for
 * backward compatibility with clients that never sent the field).
 */
export const wrapAffiliateLink = functions
  .runWith({ memory: '256MB', timeoutSeconds: 30, enforceAppCheck: false })
  .https.onCall(async (data, context) => {
    const { sourceUrl, cuid, network } = data;
    if (!sourceUrl) {
      throw new functions.https.HttpsError('invalid-argument', 'sourceUrl is required');
    }

    if (network === 'skimlinks') {
      const skimlinks = getSkimlinksConfig();
      if (!skimlinks || !skimlinks.pubId) {
        throw new functions.https.HttpsError(
          'failed-precondition',
          'Skimlinks is not configured yet. Put SKIMLINKS_PUBID=... in functions/.env and redeploy wrapAffiliateLink.'
        );
      }
      // Documented Skimlinks link format: go.skimresources.com?id=<publisher
      // site id>&xs=1&url=<encoded destination>. xcust is the free-form
      // attribution field (their analogue of Sovrn's cuid), echoed back in
      // reporting.
      const params = new URLSearchParams({
        id: skimlinks.pubId,
        xs: '1',
        url: sourceUrl,
      });
      if (cuid) params.set('xcust', String(cuid).slice(0, 50));
      return { wrappedUrl: `${SKIMLINKS_ENDPOINTS.redirect}?${params.toString()}` };
    }

    const sovrn = getSovrnConfig();
    if (!sovrn) {
      throw new functions.https.HttpsError(
        'failed-precondition',
        'Sovrn Commerce is not configured yet. Put SOVRN_KEY=... in functions/.env and redeploy wrapAffiliateLink.'
      );
    }

    const params = new URLSearchParams({
      key: sovrn.key,
      u: sourceUrl,
    });
    if (cuid) params.set('cuid', String(cuid).slice(0, 2048));

    // URLSearchParams percent-encodes `u` for us, which the format requires.
    return { wrappedUrl: `https://sovrn.co?${params.toString()}` };
  });

// ==================== SKIMLINKS ====================
//
// CONFIDENCE NOTE - read before debugging this.
//
// Like the Rakuten section above, the Product Search call is written against
// Skimlinks' developer documentation (developers.skimlinks.com) rather than
// verified against a live account - Product API access is granted per
// publisher after approval. Endpoint, parameter names and response field
// names are isolated in SKIMLINKS_ENDPOINTS / the mapper below: when you have
// credentials, run one live query, look at the JSON, and correct those.
// Nothing else should need touching. The link-wrapping format in
// wrapAffiliateLink above is long-established and low-risk by comparison.
//
// Setup:
//   1. Get approved as a Skimlinks publisher (skimlinks.com) and note your
//      publisher site ID - the number shown in the publisher hub, and visible
//      as `id` in every wrapped go.skimresources.com link.
//   2. Request Product API access in the hub and note the API key.
//   3. Put SKIMLINKS_PUBID=... and SKIMLINKS_KEY=... in functions/.env
//      (gitignored). Link wrapping needs only the pubid; product search needs
//      the key.
//   4. firebase deploy --only functions:searchSkimlinksProducts,functions:wrapAffiliateLink
//   5. Flip MARKETPLACE_PROVIDER to 'skimlinks' in src/services/affiliateNetwork.ts

const SKIMLINKS_ENDPOINTS = {
  productSearch:
    process.env.SKIMLINKS_SEARCH_URL || 'https://api-2.skimlinks.com/v4/product/search',
  redirect: process.env.SKIMLINKS_REDIRECT_URL || 'https://go.skimresources.com',
};

function getSkimlinksConfig(): { pubId: string; key: string } | null {
  // Env first, legacy runtime config as a fallback - see getSovrnConfig.
  const legacy = (() => {
    try {
      return functions.config().skimlinks || {};
    } catch {
      return {} as Record<string, string>;
    }
  })();

  const pubId = process.env.SKIMLINKS_PUBID || legacy.pubid || '';
  const key = process.env.SKIMLINKS_KEY || legacy.key || '';

  if (!pubId && !key) return null;
  return { pubId, key };
}

/** Tolerant number parse: Skimlinks prices have been seen as numbers and strings. */
function skimlinksPrice(value: unknown): number | null {
  if (typeof value === 'number') return isNaN(value) ? null : value;
  if (typeof value === 'string') {
    const parsed = parseFloat(value);
    return isNaN(parsed) ? null : parsed;
  }
  return null;
}

/**
 * Maps one Skimlinks product onto the client's Product model.
 *
 * Skimlinks nests commercial data in `offers` (one per merchant carrying the
 * item); the first offer is taken as canonical. The merchant is a retailer,
 * not a manufacturer brand, so `brand` stays empty rather than guessed - the
 * client's scorer treats a missing field as "no signal", which is correct.
 * The offer URL is the plain merchant link: monetization happens at click
 * time through wrapAffiliateLink, so `sourceUrl` is stored unwrapped.
 */
function mapSkimlinksProduct(raw: any, requestedCategory?: string) {
  const offer = Array.isArray(raw?.offers) ? raw.offers[0] : undefined;
  const name = raw?.title || raw?.name || '';
  const url = offer?.url || raw?.url || '';
  const listPrice = skimlinksPrice(offer?.price ?? raw?.price);
  const salePrice = skimlinksPrice(offer?.sale_price ?? raw?.sale_price);
  const price = salePrice ?? listPrice;
  if (!name || !url || price === null) return null;

  const onSale = salePrice !== null && listPrice !== null && listPrice > salePrice;
  const merchant =
    (typeof raw?.merchant === 'string' ? raw.merchant : raw?.merchant?.name) ||
    offer?.merchant?.name ||
    '';
  const image = Array.isArray(raw?.image_urls) ? raw.image_urls[0] : raw?.image_url || '';

  return {
    id: `skimlinks-${raw?.id ?? url}`,
    name,
    brand: '',
    retailer: merchant,
    category: requestedCategory || 'tops',
    price,
    originalPrice: onSale ? listPrice ?? undefined : undefined,
    currency: String(offer?.currency || raw?.currency || 'USD').toUpperCase(),
    imageUrl: image,
    sourceUrl: url,
    inStock: true,
  };
}

export const searchSkimlinksProducts = functions
  .runWith({ memory: '256MB', timeoutSeconds: 30, enforceAppCheck: false })
  .https.onCall(async (data, context) => {
    const cfg = getSkimlinksConfig();
    if (!cfg || !cfg.key) {
      throw new functions.https.HttpsError(
        'failed-precondition',
        'Skimlinks Product Search is not configured yet. Put SKIMLINKS_KEY=... in functions/.env and redeploy searchSkimlinksProducts.'
      );
    }

    try {
      // Skimlinks searches by keyword, so the query is assembled from what the
      // user typed plus their filters - unlike Sovrn's content brief.
      const terms = [
        data.query,
        Array.isArray(data.colors) ? data.colors.slice(0, 2).join(' ') : '',
        data.subcategory || data.category,
      ]
        .filter(Boolean)
        .join(' ')
        .trim();

      const pageSize = Math.min(50, Math.max(1, data.pageSize || 24));
      const page = Math.max(0, data.page || 0);
      const params = new URLSearchParams({
        apikey: cfg.key,
        query: terms || 'wardrobe staples',
        limit: String(pageSize),
        offset: String(page * pageSize),
      });
      if (typeof data.minPrice === 'number') params.set('min_price', String(Math.floor(data.minPrice)));
      if (typeof data.maxPrice === 'number') params.set('max_price', String(Math.ceil(data.maxPrice)));

      const response = await fetch(`${SKIMLINKS_ENDPOINTS.productSearch}?${params.toString()}`);

      if (!response.ok) {
        const detail = await response.text().catch(() => '');
        console.error('Skimlinks product request failed', response.status, detail.slice(0, 400));
        throw new functions.https.HttpsError(
          'unavailable',
          `Skimlinks returned ${response.status}. ${detail.slice(0, 200)}`
        );
      }

      const payload: any = await response.json();

      // Documented shape is { products: [...], num_products: n }; tolerate the
      // common alternatives rather than silently returning nothing.
      const rawProducts: any[] = Array.isArray(payload)
        ? payload
        : payload?.products || payload?.data || payload?.results;

      if (!Array.isArray(rawProducts)) {
        // Fail loudly - a silent empty result here would look exactly like
        // "no matches" and could sit unnoticed for weeks.
        console.error('Unexpected Skimlinks response shape:', JSON.stringify(payload).slice(0, 500));
        throw new functions.https.HttpsError(
          'internal',
          'Skimlinks returned an unexpected response shape. Check the mapping in searchSkimlinksProducts.'
        );
      }

      const products = rawProducts
        .map(p => mapSkimlinksProduct(p, data.category))
        .filter((p): p is NonNullable<typeof p> => p !== null);

      console.log(`Skimlinks returned ${rawProducts.length} products, ${products.length} usable`);

      const total =
        typeof payload?.num_products === 'number'
          ? payload.num_products
          : typeof payload?.total === 'number'
            ? payload.total
            : null;

      return {
        products,
        hasMore: total !== null ? (page + 1) * pageSize < total : rawProducts.length >= pageSize,
        totalCount: total,
      };
    } catch (error: any) {
      if (error instanceof functions.https.HttpsError) throw error;
      console.error('Error calling Skimlinks product search:', error);
      throw new functions.https.HttpsError('internal', error.message);
    }
  });

// ==================== IMAGE GENERATION HELPERS ====================

/**
 * Downloads an image URL into an OpenAI-uploadable file.
 *
 * Cloud Functions cannot stream a remote URL straight into the images API, so
 * the bytes come through memory - hence the 1GB/long-timeout config on every
 * caller below.
 */
async function fetchAsUploadable(imageUrl: string, filename: string) {
  const response = await fetch(imageUrl);
  if (!response.ok) {
    throw new functions.https.HttpsError('invalid-argument', `Could not read image at ${imageUrl}`);
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  return toFile(buffer, filename, { type: 'image/png' });
}

/**
 * Cuts a garment out of its background and returns it on transparency.
 *
 * Returns base64 rather than writing to Storage: the client already has a
 * proven upload path (uploadImageToFirebase) with the right security rules, and
 * routing the write through it keeps bucket permissions in one place.
 */
export const removeGarmentBackground = functions
  .runWith({ memory: '1GB', timeoutSeconds: 300, enforceAppCheck: false })
  .https.onCall(async (data, context) => {
    try {
      const { imageUrl }: { imageUrl: string } = data;
      if (!imageUrl) {
        throw new functions.https.HttpsError('invalid-argument', 'imageUrl is required');
      }

      const file = await fetchAsUploadable(imageUrl, 'garment.png');

      const result = await openai.images.edit({
        model: 'gpt-image-1',
        image: file,
        prompt:
          'Isolate only the clothing item in this photo on a fully transparent background. ' +
          'Remove the person, hanger, floor, and every background element. Keep the garment ' +
          'exactly as it is - do not restyle it, recolour it, change its pattern, or alter its ' +
          'shape. Preserve the original fabric texture and true colour. Present it flat and ' +
          'centred, as a clean catalogue cutout.',
        background: 'transparent',
        size: '1024x1024',
      });

      const b64 = result.data?.[0]?.b64_json;
      if (!b64) {
        throw new functions.https.HttpsError('internal', 'Background removal returned no image.');
      }

      console.log('Removed background for:', imageUrl);
      return { success: true, data: { imageBase64: `data:image/png;base64,${b64}` } };
    } catch (error: any) {
      if (error instanceof functions.https.HttpsError) throw error;
      console.error('Error removing garment background:', error);
      throw new functions.https.HttpsError('internal', error.message);
    }
  });

/**
 * Renders an outfit on the user's own full-length photo.
 *
 * Deliberately grounded in a real photo of the user rather than a generic
 * avatar: the point of a try-on is seeing it on your own proportions, and a
 * stock mannequin answers a question nobody asked.
 */
export const renderTryOn = functions
  .runWith({ memory: '1GB', timeoutSeconds: 300, enforceAppCheck: false })
  .https.onCall(async (data, context) => {
    try {
      const {
        personImageUrl,
        garmentDescriptions = [],
      }: { personImageUrl: string; garmentDescriptions: string[] } = data;

      if (!personImageUrl) {
        throw new functions.https.HttpsError('invalid-argument', 'personImageUrl is required');
      }
      if (garmentDescriptions.length === 0) {
        throw new functions.https.HttpsError('invalid-argument', 'At least one garment is required');
      }

      const file = await fetchAsUploadable(personImageUrl, 'person.png');

      const result = await openai.images.edit({
        model: 'gpt-image-1',
        image: file,
        prompt:
          `Show this exact person wearing the following outfit: ${garmentDescriptions.join('; ')}. ` +
          'Keep their face, hair, skin tone, body proportions and pose completely unchanged - ' +
          'this must still clearly be the same person. Replace only their clothing. Render the ' +
          'garments realistically with natural fabric drape and lighting consistent with the ' +
          'original photo. Keep the background simple and neutral.',
        size: '1024x1536',
      });

      const b64 = result.data?.[0]?.b64_json;
      if (!b64) {
        throw new functions.https.HttpsError('internal', 'Try-on render returned no image.');
      }

      console.log('Rendered try-on with', garmentDescriptions.length, 'garments');
      return { success: true, data: { imageBase64: `data:image/png;base64,${b64}` } };
    } catch (error: any) {
      if (error instanceof functions.https.HttpsError) throw error;
      console.error('Error rendering try-on:', error);
      throw new functions.https.HttpsError('internal', error.message);
    }
  });

// ==================== EXPLORE CURATION ====================

/**
 * Groups recent community posts into named editorial collections.
 *
 * This is the part of Explore that a ranking algorithm cannot do. Velocity can
 * tell you what is popular and profile-matching can tell you what suits
 * someone, but neither can notice that eleven unrelated people all posted
 * neutral layering this week and give that a name.
 *
 * The model only ever groups and titles - it is explicitly told not to invent
 * posts, and every id it returns is validated against the input on the client.
 */
export const curateExploreCollections = functions
  .runWith({ memory: '512MB', timeoutSeconds: 60, enforceAppCheck: false })
  .https.onCall(async (data, context) => {
    try {
      const { posts = [] }: { posts: Array<{ id: string; caption: string; hashtags: string[]; type: string }> } = data;

      if (posts.length < 6) {
        throw new functions.https.HttpsError(
          'failed-precondition',
          'Not enough recent posts to curate collections from.'
        );
      }

      const postLines = posts
        .map(p => `- ${p.id} | ${p.type} | "${p.caption}"${p.hashtags?.length ? ` | #${p.hashtags.join(' #')}` : ''}`)
        .join('\n');

      const response = await openai.chat.completions.create({
        model: 'gpt-4o',
        messages: [
          {
            role: 'user',
            content: `You are the editor of a styling app's discovery page. Below are recent posts from its community. Group them into 2-4 collections that a reader would find genuinely interesting.

Posts (use these exact ids):
${postLines}

What makes a good collection here:
- A real thread running through the posts - a shared silhouette, palette, occasion, or approach. Not a category label.
- Specific enough to be worth a title. "Neutral layering, done three ways" beats "Casual looks".
- At least 3 posts, or it is not a collection.

Rules:
- Only use ids from the list. Never invent a post.
- A post may appear in at most one collection.
- Do not force every post into a collection. Leaving most of them out is correct.
- title: 2-5 words, no emoji, no hashtags.
- rationale: one sentence naming what these posts have in common. Write like an editor, not a classifier. Never use the word "flattering".
- If nothing coherent emerges, return an empty collections array. That is a valid and useful answer.

Return ONLY valid JSON:
{ "collections": [{ "title": "string", "rationale": "one sentence", "postIds": ["ids"] }] }`,
          },
        ],
        max_tokens: 1200,
        response_format: { type: 'json_object' },
      });

      let content = response.choices[0]?.message?.content || '{}';
      content = content.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
      const result = JSON.parse(content);

      const validIds = new Set(posts.map(p => p.id));
      const used = new Set<string>();

      const collections = (Array.isArray(result.collections) ? result.collections : [])
        .map((c: any) => {
          // Enforce the one-collection-per-post rule server-side rather than
          // trusting the model to have honoured it.
          const postIds = (Array.isArray(c?.postIds) ? c.postIds : []).filter((id: string) => {
            if (!validIds.has(id) || used.has(id)) return false;
            used.add(id);
            return true;
          });
          return { title: c?.title || '', rationale: c?.rationale || '', postIds };
        })
        .filter((c: any) => c.title && c.postIds.length >= 3);

      console.log(`Curated ${collections.length} explore collections from ${posts.length} posts`);

      return { success: true, data: { collections } };
    } catch (error: any) {
      if (error instanceof functions.https.HttpsError) throw error;
      console.error('Error curating explore collections:', error);
      throw new functions.https.HttpsError('internal', error.message);
    }
  });

/**
 * The Edit - Explore's editorial voice.
 *
 * Writes a short styling piece over candidate products, grounded in a summary
 * of the user's real closet. The summary is counts and colours only; no item
 * names, no images, nothing that would put someone's wardrobe contents into a
 * prompt unnecessarily.
 *
 * The model chooses and argues. It never supplies a number - newOutfits and
 * pairsWith come from computeOutfitUnlock on the client and are passed in, so
 * the copy can reference them without being able to invent them.
 */
export const curateStyleEdit = functions
  .runWith({ memory: '512MB', timeoutSeconds: 60, enforceAppCheck: false })
  .https.onCall(async (data, context) => {
    try {
      const {
        season = 'autumn',
        archetypes = [],
        palette = [],
        trends = [],
        closet = {},
        products = [],
      }: {
        season: string;
        archetypes: string[];
        palette: string[];
        trends: Array<{ name: string; region: string; stage: string; summary?: string }>;
        closet: {
          totalItems?: number;
          byRole?: Record<string, number>;
          topColors?: string[];
          outfitsToday?: number;
          bottleneckRole?: string | null;
          bottleneckGain?: number;
        };
        products: Array<{
          id: string;
          name: string;
          brand?: string;
          category: string;
          color?: string;
          price: number;
          newOutfits: number;
          pairsWith: number;
          headline: string;
        }>;
      } = data;

      if (products.length < 6) {
        throw new functions.https.HttpsError(
          'failed-precondition',
          'Not enough candidate products to write an edit.'
        );
      }

      const productLines = products
        .map(
          p =>
            `- ${p.id} | ${p.name}${p.brand ? ` (${p.brand})` : ''} | ${p.category} | ${
              p.color || 'unspecified colour'
            } | $${p.price} | makes ${p.newOutfits} new outfits, pairs with ${p.pairsWith} owned pieces`
        )
        .join('\n');

      const closetLine = [
        closet.totalItems ? `${closet.totalItems} items` : null,
        closet.outfitsToday ? `${closet.outfitsToday} outfits currently makeable` : null,
        closet.topColors?.length ? `mostly ${closet.topColors.join(', ')}` : null,
        closet.bottleneckRole
          ? `short on ${closet.bottleneckRole}s (one more would add ${closet.bottleneckGain} outfits)`
          : null,
      ]
        .filter(Boolean)
        .join('; ');

      const response = await openai.chat.completions.create({
        model: 'gpt-4o',
        messages: [
          {
            role: 'user',
            content: `You are the style editor of 33 Trends, a personal styling app whose promise is making its readers genuinely more fashion-savvy and trendier. Write this week's Edit for one reader.

What you know about their wardrobe: ${closetLine || 'very little - treat them as starting out'}.
Season: ${season}.
${archetypes.length ? `Their style reads as: ${archetypes.join(', ')}.` : ''}
${palette.length ? `Colours that suit them: ${palette.join(', ')}.` : ''}
${
  trends.length
    ? `What is genuinely moving in fashion right now (editor-curated - use these, never invent others):\n${trends
        .map(t => `- ${t.name} — ${t.stage}, strongest in ${t.region}.${t.summary ? ` ${t.summary}` : ''}`)
        .join('\n')}`
    : ''
}

Candidate pieces (use these exact ids):
${productLines}

Choose 3 to 5 pieces that make a coherent argument together, and write the Edit.

What makes this good:
- One idea, not a list. "Three ways to break up a neutral wardrobe" is an idea. "Autumn picks" is not.
- Argue from THEIR closet. The numbers above are real and countable - use them when they help ("this alone takes you from 12 outfits to 20").
- Argue from the WORLD when it strengthens the case: a piece that both opens up their wardrobe AND buys into one of the listed trends is the strongest possible pick - name the trend and where it is strong. A trend the closet cannot support is not an argument.
- Prefer pieces with high newOutfits when the argument allows it. A beautiful piece that pairs with nothing they own is a bad recommendation.

Rules:
- Only use ids from the list. Never invent a product.
- Never invent a number. Only cite newOutfits and pairsWith exactly as given.
- No emoji. No hashtags. Never use the word "flattering", "must-have", "elevate" or "effortless".
- title: 3-7 words.
- standfirst: one or two sentences setting up the idea.
- line (per pick): one sentence saying why this piece, for this reader. Specific, not generic praise.

Return ONLY valid JSON:
{ "title": "string", "standfirst": "string", "picks": [{ "productId": "id", "line": "one sentence" }] }`,
          },
        ],
        max_tokens: 900,
        response_format: { type: 'json_object' },
      });

      let content = response.choices[0]?.message?.content || '{}';
      content = content.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
      const result = JSON.parse(content);

      // Validate ids server-side and drop duplicates. The client validates
      // again on the way in - this is the cheaper of the two checks, not the
      // only one.
      const validIds = new Set(products.map(p => p.id));
      const used = new Set<string>();
      const picks = (Array.isArray(result.picks) ? result.picks : [])
        .filter((p: any) => {
          const id = p?.productId;
          if (!id || !validIds.has(id) || used.has(id) || !p?.line) return false;
          used.add(id);
          return true;
        })
        .slice(0, 5)
        .map((p: any) => ({ productId: p.productId, line: String(p.line) }));

      if (!result.title || picks.length < 3) {
        throw new functions.https.HttpsError(
          'internal',
          'Edit did not come back with enough valid picks.'
        );
      }

      console.log(`Wrote style edit "${result.title}" with ${picks.length} picks`);

      return {
        success: true,
        data: {
          title: String(result.title),
          standfirst: String(result.standfirst || ''),
          picks,
        },
      };
    } catch (error: any) {
      if (error instanceof functions.https.HttpsError) throw error;
      console.error('Error curating style edit:', error);
      throw new functions.https.HttpsError('internal', error.message);
    }
  });

/**
 * Ranks and writes up the day's outfit suggestions.
 *
 * The client builds the candidates deterministically - real garments, real
 * pairings, colour and formality already checked - and sends a shortlist. The
 * model's job is judgement and voice: which of these actually works best for
 * this occasion, and why, in a sentence a person would read.
 *
 * It cannot invent an outfit. It returns indices into the shortlist, which are
 * validated on the way out, so a hallucinated garment is impossible by
 * construction rather than by hoping the prompt held.
 */
export const curateDailyOutfits = functions
  .runWith({ memory: '512MB', timeoutSeconds: 60, enforceAppCheck: false })
  .https.onCall(async (data, context) => {
    try {
      const {
        occasion = 'casual',
        weather,
        archetypes = [],
        avoidRules = [],
        trends = [],
        outfits = [],
      }: {
        occasion: string;
        weather?: { condition: string; temperature: number };
        archetypes: string[];
        avoidRules: string[];
        /** Lines describing trends the user's own closet already carries. */
        trends: string[];
        outfits: Array<{
          index: number;
          pieces: Array<{
            category: string;
            subcategory?: string;
            color?: string;
            pattern?: string;
            fabric?: string;
            fit?: string;
            brand?: string;
          }>;
          formality: number;
        }>;
      } = data;

      if (outfits.length < 2) {
        throw new functions.https.HttpsError(
          'failed-precondition',
          'Not enough candidate outfits to rank.'
        );
      }

      const described = outfits
        .map(
          o =>
            `[${o.index}] ${o.pieces
              .map(p =>
                [p.fit, p.color, p.pattern !== 'solid' ? p.pattern : null, p.fabric, p.subcategory || p.category]
                  .filter(Boolean)
                  .join(' ')
              )
              .join(' + ')} (formality ${o.formality.toFixed(1)}/5)`
        )
        .join('\n');

      const response = await openai.chat.completions.create({
        model: 'gpt-4o',
        messages: [
          {
            role: 'user',
            content: `You are a personal stylist choosing what someone should wear today for: ${occasion}.

${weather ? `Weather: ${weather.condition}, ${Math.round(weather.temperature)}°F.` : ''}
${archetypes.length ? `Their style reads as: ${archetypes.join(', ')}.` : ''}
${avoidRules.length ? `They usually avoid: ${avoidRules.join('; ')}.` : ''}
${trends.length ? `Current trends their own closet can already carry:\n${trends.map(t => `- ${t}`).join('\n')}` : ''}

Candidate outfits, all built from garments they already own:
${described}

Pick the best 3 for this occasion, in order, and say why each one works.

What makes a good answer:
- Judge the outfit as an outfit. Does it hold together, and is it right for ${occasion} specifically? Read the finishing pieces too - the bag, the belt, the jewellery, the scarf, the sunglasses are part of the candidate, and a wrong bag (a clutch for training, a belt bag for an evening) counts against it.
- Be concrete about what makes it work: the cut, the colour relationship, the level it is pitched at.
- When a candidate genuinely channels one of the trends listed, prefer it over an equal candidate that does not, and name the trend in the note. Never force a trend onto an outfit that does not carry it, and never let one override the occasion.
- If a candidate is wrong for the occasion, do not pick it, even if it appears high in the list.
- Their avoid list is a strong preference, not a ban: prefer candidates that respect it, and pick one that crosses it only when a listed trend genuinely calls for it - then own the crossing plainly in the note ("you usually skip skirts - this is the one worth the exception").

Rules:
- Only use the numeric indices shown. Never describe a garment that is not listed.
- Never invent a colour, brand or fabric that was not given.
- note: one sentence, max 20 words. No emoji. Never use "effortless", "elevate", "must-have", "flattering" or "pop of colour".
- title: 2-4 words naming the look, not the occasion.

Return ONLY valid JSON:
{ "picks": [{ "index": 0, "title": "string", "note": "one sentence" }] }`,
          },
        ],
        max_tokens: 700,
        response_format: { type: 'json_object' },
      });

      let content = response.choices[0]?.message?.content || '{}';
      content = content.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
      const result = JSON.parse(content);

      const validIndices = new Set(outfits.map(o => o.index));
      const seen = new Set<number>();
      const picks = (Array.isArray(result.picks) ? result.picks : [])
        .filter((p: any) => {
          const i = Number(p?.index);
          if (!Number.isInteger(i) || !validIndices.has(i) || seen.has(i) || !p?.note) return false;
          seen.add(i);
          return true;
        })
        .slice(0, 3)
        .map((p: any) => ({
          index: Number(p.index),
          title: String(p.title || 'Today'),
          note: String(p.note),
        }));

      if (picks.length === 0) {
        throw new functions.https.HttpsError('internal', 'No valid picks returned.');
      }

      console.log(`curateDailyOutfits: ranked ${picks.length} of ${outfits.length} for ${occasion}`);

      return { success: true, data: { picks } };
    } catch (error: any) {
      if (error instanceof functions.https.HttpsError) throw error;
      console.error('Error curating daily outfits:', error);
      throw new functions.https.HttpsError('internal', error.message);
    }
  });

// ==================== TREND DESK ====================

/**
 * The trend registry's write path. Reads are direct Firestore queries from
 * the client (published entries only, enforced by rules); every write comes
 * through here with an admin check, because a trend the app asserts to every
 * user deserves an editor. Same draft-then-publish shape as Edits: the AI
 * drafts, a human signs off, and nothing reaches users until they do.
 */

/**
 * Reads the public fashion feeds (trendReport.ts: TREND_FEEDS) and returns
 * the recent items about what people are wearing. A feed that does not
 * answer in ten seconds is skipped; this never throws - with nothing read,
 * the report is written from the model's own knowledge and marked so.
 */
async function gatherTrendSignals(): Promise<TrendSignal[]> {
  const answers = await Promise.all(
    TREND_FEEDS.map(async feed => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10000);
      try {
        const response = await fetch(feed.url, {
          signal: controller.signal,
          headers: {
            'User-Agent': 'Mozilla/5.0 (compatible; RSS reader)',
            Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml',
          },
        });
        if (!response.ok) return [] as TrendSignal[];
        return parseFeed(await response.text(), feed);
      } catch {
        return [] as TrendSignal[];
      } finally {
        clearTimeout(timer);
      }
    })
  );
  return recentSignals(([] as TrendSignal[]).concat(...answers), Date.now());
}

const completeTrendReport = async (prompt: string): Promise<string> => {
  const response = await openai.chat.completions.create({
    model: 'gpt-4o',
    messages: [{ role: 'user', content: prompt }],
    max_tokens: 4000,
    response_format: { type: 'json_object' },
  });
  return response.choices[0]?.message?.content || '{}';
};

/**
 * The whole report: the feeds are read, the model writes from them, and the
 * answer is cut to what can be trusted (trendReport.ts). Nothing is saved
 * here - the caller decides between draft and published.
 */
async function writeReport(
  existingNames: string[],
  season: string,
  year: number,
  count: number
): Promise<TrendReport & { signals: TrendSignal[] }> {
  const signals = await gatherTrendSignals();
  const report = await writeTrendReport(
    { existingNames, season, year, count, signals, standing: STANDING_TRENDS },
    completeTrendReport
  );
  return { ...report, signals };
}

/**
 * The report's trends only - what the Trend Desk's "Draft" saves for an
 * editor. Pieces the app has not photographed are left off a draft: they
 * are only added once checked against the stores, which the weekly run does.
 */
async function draftTrends(existingNames: string[], season: string, year: number, count: number): Promise<any[]> {
  const report = await writeReport(existingNames, season, year, count);
  return report.trends.map(({ newPieces: _unchecked, ...trend }: any) => trend);
}

/**
 * Drafts a fresh trend report with the model. Writes drafts only - the
 * editor publishes each one individually from the Trend Desk screen.
 */
export const draftTrendReport = functions
  .runWith({ memory: '512MB', timeoutSeconds: 120, enforceAppCheck: false })
  .https.onCall(async (data, context) => {
    try {
      requireAdmin(context);

      const season = currentTrendSeason();
      const year = new Date().getFullYear();

      // Existing names, so a redraft extends the desk instead of repeating it.
      const existingSnap = await db
        .collection('trends')
        .where('status', 'in', ['draft', 'published'])
        .get();
      const existingNames = existingSnap.docs
        .map(d => String(d.data().name || ''))
        .filter(Boolean);

      const drafts = await draftTrends(existingNames, season, year, 6);

      if (drafts.length === 0) {
        throw new functions.https.HttpsError('internal', 'The draft produced no usable trends.');
      }

      const batch = db.batch();
      drafts.forEach((draft: any) => batch.set(db.collection('trends').doc(), draft));
      await batch.commit();

      console.log(`Trend desk: drafted ${drafts.length} trends for ${season} ${year}`);
      return { success: true, data: { drafted: drafts.length } };
    } catch (error: any) {
      if (error instanceof functions.https.HttpsError) throw error;
      console.error('Error drafting trend report:', error);
      throw new functions.https.HttpsError('internal', error.message);
    }
  });

// ---- The auto-generated trend list ----

/**
 * The trend list writes itself, with no person in between.
 *
 * Every morning the run asks whether the list is due (about a week since
 * the last one, or never published - trendListDue). When it is:
 *
 *   1. the fashion press's feeds are read and the report is written from
 *      what they have published in the last three weeks (writeReport);
 *   2. only trends the app can illustrate are kept, and every piece they
 *      name is asked of the stores (stockTrendPieces) - which both checks a
 *      newly named piece really is on sale and leaves each trend's rail
 *      stocked with real products before the first member opens it;
 *   3. they are published directly, marked `source: 'ai-auto'` with the
 *      publications behind them, so the Trend Desk shows which entries no
 *      person wrote and what they were written from;
 *   4. the trends that ship inside the app are reviewed against the same
 *      reports, and one that has passed is retired (reviewStandingTrends).
 *
 * The list stays current by turnover: an auto-published trend is retired
 * after eight weeks, and the list never holds more than MAX_AUTO_TRENDS of
 * them. Trends an editor drafted and published by hand are never touched,
 * and an editor can still retire or restore anything from the desk - but
 * nothing waits for one.
 *
 * If the generator returns nothing usable, nothing changes: the current
 * list stands, and the run is tried again the next morning. Every run
 * leaves a record in `trendRuns`.
 */
const MAX_AUTO_TRENDS = 10;
const AUTO_TREND_LIFETIME_MS = 8 * 7 * 24 * 60 * 60 * 1000;
/** How long the run may spend asking the stores about pieces. */
const TREND_STOCK_TIME_MS = 4 * 60 * 1000;

/**
 * Asks the stores about every piece the new trends name, in each department
 * the trend is for, and keeps the answers (channel3Kept) - the same record
 * a member's Trends page reads, so the rails open stocked. Returns how many
 * real products stand behind each phrase. With no Channel3 key, or when the
 * stores do not answer, the count is simply empty: the trends are still
 * published on the pieces the app has photographed.
 */
async function stockTrendPieces(trends: any[]): Promise<Record<string, StockCount>> {
  const stocked: Record<string, StockCount> = {};
  const apiKey = process.env.CHANNEL3_API_KEY || '';
  if (!apiKey) return stocked;
  const started = Date.now();
  const deps = {
    search: async (body: Record<string, any>) => {
      try {
        const result = await channel3Search(apiKey, body);
        return result && Array.isArray(result.products) ? (result.products as any[]) : null;
      } catch {
        return null;
      }
    },
    product: (id: string) => channel3ProductById(apiKey, id).catch(() => null),
    now: () => Date.now(),
  };

  const asked = ([] as Array<{ department: Channel3Department; phrase: string }>)
    .concat(...trends.map(trendStockQuestions))
    .map(question => ({ ...question, query: keptQuery(question.phrase) }))
    .filter((question): question is { department: Channel3Department; phrase: string; query: string } => !!question.query);
  const unique = Array.from(new Map(asked.map(q => [`${q.department}|${q.query}`, q])).values());
  const found = new Map<string, number>();
  // Three at a time: inside Channel3's ten-a-second limit.
  for (let i = 0; i < unique.length; i += 3) {
    if (Date.now() - started > TREND_STOCK_TIME_MS) break;
    await Promise.all(
      unique.slice(i, i + 3).map(async question => {
        try {
          const ref = db.collection('channel3Kept').doc(keptDocId(question.department, question.query));
          const snap = await ref.get();
          const previous = snap.exists ? (snap.data() as KeptSearch) : null;
          const next = await refreshKept(previous, question.department, question.query, deps);
          if (!next) return;
          if (next !== previous) await ref.set(next);
          found.set(`${question.department}|${question.query}`, next.products.length);
        } catch (error) {
          console.error(`Trend list: could not stock "${question.phrase}"`, error);
        }
      })
    );
  }
  asked.forEach(question => {
    const count = stocked[question.phrase] ?? { women: 0, men: 0 };
    count[question.department] = found.get(`${question.department}|${question.query}`) ?? 0;
    stocked[question.phrase] = count;
  });
  return stocked;
}

/**
 * Applies the weekly review of the trends that ship inside the app: one the
 * reports show has passed - two reviews running - is retired, and one the
 * review itself retired comes back when it is current again (trendReport.ts:
 * standingChanges - a few at a time, never below a floor, never over an
 * editor's decision). Written to the same overrides the Trend Desk writes,
 * marked `by: 'auto'`.
 */
async function reviewStandingTrends(verdicts: StandingVerdict[], now: Date): Promise<{ retired: string[]; restored: string[] }> {
  if (verdicts.length === 0) return { retired: [], restored: [] };
  const snapshot = await db.collection(SEED_OVERRIDES).get();
  const overrides: Record<string, StandingOverride> = {};
  snapshot.docs.forEach(doc => {
    overrides[doc.id] = doc.data() as StandingOverride;
  });
  const { retire, restore, warn, clear } = standingChanges(verdicts, overrides, STANDING_TRENDS);
  if (retire.length + restore.length + warn.length + clear.length === 0) return { retired: [], restored: [] };
  const nameOf = (id: string) => STANDING_TRENDS.find(s => s.id === id)?.name || id;
  const batch = db.batch();
  const write = (id: string, status: 'archived' | 'published', strikes: number) =>
    batch.set(db.collection(SEED_OVERRIDES).doc(id), {
      status,
      name: nameOf(id),
      by: 'auto',
      strikes,
      updatedAt: now.toISOString(),
    });
  retire.forEach(id => write(id, 'archived', 0));
  restore.forEach(id => write(id, 'published', 0));
  // A first "over" is only noted; the trend stays live until a second.
  warn.forEach(id => write(id, 'published', (Number(overrides[id]?.strikes) || 0) + 1));
  clear.forEach(id => write(id, 'published', 0));
  await batch.commit();
  return { retired: retire, restored: restore };
}

async function refreshTrendListNow(
  options: { force?: boolean } = {}
): Promise<{ published: number; retired: number; skipped?: string }> {
  const season = currentTrendSeason();
  const now = new Date();
  const snapshot = await db.collection('trends').where('status', 'in', ['draft', 'published']).get();

  // Looked at daily, run weekly - or at once when there has never been a list.
  const lastPublished = Math.max(
    0,
    ...snapshot.docs
      .filter(d => d.data().source === 'ai-auto' && d.data().status === 'published')
      .map(d => Date.parse(String(d.data().publishedAt || '')) || 0)
  );
  if (!options.force && !trendListDue(lastPublished || null, now.getTime())) {
    return { published: 0, retired: 0, skipped: 'not due' };
  }

  const existingNames = snapshot.docs.map(d => String(d.data().name || '')).filter(Boolean);
  const report = await writeReport(existingNames, season, now.getFullYear(), 6);
  const record = (extra: Record<string, any>) =>
    db
      .collection('trendRuns')
      .add({
        at: now.toISOString(),
        grounded: report.grounded,
        itemsRead: report.signals.length,
        publications: signalSources(report.signals),
        ...extra,
      })
      .catch(error => console.error('Trend list: could not record the run', error));

  const stocked = report.trends.length ? await stockTrendPieces(report.trends) : {};
  const fresh = report.trends.map(trend => withVerifiedPieces(trend, stocked));
  if (fresh.length === 0) {
    await record({ published: [], retired: 0, note: 'nothing usable came back; the list stands' });
    return { published: 0, retired: 0 };
  }

  const live = snapshot.docs
    .filter(d => d.data().source === 'ai-auto' && d.data().status === 'published')
    .sort((a, b) => String(b.data().publishedAt || '').localeCompare(String(a.data().publishedAt || '')));
  const room = Math.max(0, MAX_AUTO_TRENDS - fresh.length);

  const batch = db.batch();
  let retired = 0;
  live.forEach((doc, index) => {
    const age = now.getTime() - Date.parse(String(doc.data().publishedAt || doc.data().createdAt || now.toISOString()));
    if (index >= room || age > AUTO_TREND_LIFETIME_MS) {
      batch.update(doc.ref, { status: 'archived', archivedAt: now.toISOString() });
      retired += 1;
    }
  });
  fresh.forEach(trend =>
    batch.set(db.collection('trends').doc(), {
      ...trend,
      status: 'published',
      source: 'ai-auto',
      publishedAt: now.toISOString(),
    })
  );
  await batch.commit();

  // The built-in trends, reviewed against the same reports. A failure here
  // never undoes the list just published.
  const standing = await reviewStandingTrends(report.standing, now).catch(error => {
    console.error('Trend list: the standing review failed', error);
    return { retired: [] as string[], restored: [] as string[] };
  });
  await record({
    published: fresh.map(trend => ({ name: trend.name, sources: trend.sources, live: trend.live, addedPieces: trend.addedPieces || [] })),
    retired,
    standingRetired: standing.retired,
    standingRestored: standing.restored,
  });
  return { published: fresh.length, retired };
}

/** Looked at every morning; runs when the list is due (see above). */
export const refreshTrendList = functions
  .runWith({ memory: '512MB', timeoutSeconds: 540 })
  .pubsub.schedule('every day 06:00')
  .timeZone('America/Chicago')
  .onRun(async () => {
    try {
      const result = await refreshTrendListNow();
      console.log(
        result.skipped ? `Trend list: ${result.skipped}` : `Trend list: ${result.published} published, ${result.retired} retired`
      );
    } catch (error) {
      // A failed run leaves the current list in place; tomorrow tries again.
      console.error('Trend list refresh failed:', error);
    }
  });

/** The same run, on demand from the Trend Desk. */
export const refreshTrendListCall = functions
  .runWith({ memory: '512MB', timeoutSeconds: 540, enforceAppCheck: false })
  .https.onCall(async (data, context) => {
    requireAdmin(context);
    try {
      return { success: true, data: await refreshTrendListNow({ force: true }) };
    } catch (error: any) {
      console.error('Error refreshing the trend list:', error);
      throw new functions.https.HttpsError('internal', error.message);
    }
  });

/**
 * Editorial seed trends ship inside the app bundle (src/data/seedTrends.ts)
 * and are merged into every user's report. They cannot be edited from here,
 * but they can be retired and restored: an override document per seed id
 * records the editor's decision, and the client drops any seed whose
 * override says archived. Readable by every signed-in user (see rules),
 * written only through these admin functions.
 */
const SEED_OVERRIDES = 'trendSeedOverrides';
const isSeedId = (id: string) => id.startsWith('seed-');

/** Everything on the desk, freshest first, for the admin screen - plus the seed overrides. */
export const listTrendDesk = functions
  .runWith({ memory: '256MB', timeoutSeconds: 30, enforceAppCheck: false })
  .https.onCall(async (data, context) => {
    requireAdmin(context);

    const [snapshot, overrides] = await Promise.all([
      db.collection('trends').orderBy('createdAt', 'desc').limit(60).get(),
      db.collection(SEED_OVERRIDES).get(),
    ]);
    return {
      success: true,
      data: {
        trends: snapshot.docs.map(d => ({ id: d.id, ...d.data() })),
        seedOverrides: overrides.docs.map(d => ({ id: d.id, ...d.data() })),
      },
    };
  });

/** Human sign-off. Only now does a draft reach users. */
export const publishTrend = functions
  .runWith({ memory: '256MB', timeoutSeconds: 30, enforceAppCheck: false })
  .https.onCall(async (data, context) => {
    requireAdmin(context);

    const trendId = String(data?.trendId || '');
    if (!trendId) {
      throw new functions.https.HttpsError('invalid-argument', 'trendId is required');
    }
    // A retired editorial seed is restored by clearing its override.
    if (isSeedId(trendId)) {
      await db.collection(SEED_OVERRIDES).doc(trendId).set({
        status: 'published',
        name: String(data?.name || trendId),
        updatedAt: new Date().toISOString(),
      });
      return { success: true };
    }
    const ref = db.collection('trends').doc(trendId);
    const snap = await ref.get();
    if (!snap.exists) {
      throw new functions.https.HttpsError('not-found', 'That trend no longer exists.');
    }

    await ref.update({ status: 'published', publishedAt: new Date().toISOString() });
    return { success: true };
  });

/** Retires a trend - a draft that missed, or a published trend past its moment. */
export const archiveTrend = functions
  .runWith({ memory: '256MB', timeoutSeconds: 30, enforceAppCheck: false })
  .https.onCall(async (data, context) => {
    requireAdmin(context);

    const trendId = String(data?.trendId || '');
    if (!trendId) {
      throw new functions.https.HttpsError('invalid-argument', 'trendId is required');
    }
    // Editorial seeds live in the app bundle; retiring one is an override.
    if (isSeedId(trendId)) {
      await db.collection(SEED_OVERRIDES).doc(trendId).set({
        status: 'archived',
        name: String(data?.name || trendId),
        updatedAt: new Date().toISOString(),
      });
      return { success: true };
    }
    await db.collection('trends').doc(trendId).update({ status: 'archived' });
    return { success: true };
  });

// ---- Trend seeds: pieces that arrive with a trend ----

/**
 * A trend published this morning could only be illustrated by pieces already
 * inside the app bundle. Seeds are pieces attached to the trend document
 * itself (`seedPieces`), so every client shows them the moment the trend is
 * read. The rule is the catalogue's own: the photo comes first, someone
 * looks at it, and the words are written from what it shows.
 *
 * describeTrendPiece does the looking (and only proposes); the editor sees
 * photo and words side by side on the Trend Desk and saveTrendSeedPieces
 * keeps what they confirm. The client mirrors every check in
 * src/services/trendSeeds.ts.
 */
const SEED_CATEGORIES = ['tops', 'bottoms', 'dresses', 'outerwear', 'shoes', 'accessories', 'bags'];
const SEED_DEPARTMENTS = ['women', 'men', 'unisex'];
const MAX_SEED_PIECES = 12;
const SEED_PHOTO_ID = /^\d{10,16}-[0-9a-f]{8,16}$/;
const SEED_PHOTO_URL = /^https:\/\/images\.unsplash\.com\/photo-(\d{10,16}-[0-9a-f]{8,16})(?:[?/#]|$)/;

/** The Unsplash photo id in an image address - seeds never hold a free URL. */
function seedPhotoId(input: unknown): string | null {
  const text = String(input || '').trim();
  if (SEED_PHOTO_ID.test(text)) return text;
  return SEED_PHOTO_URL.exec(text)?.[1] ?? null;
}

function trendAnchors(trend: any): string[] {
  return [
    ...(Array.isArray(trend?.keyGarments) ? trend.keyGarments : []),
    ...(Array.isArray(trend?.keyAccessories) ? trend.keyAccessories : []),
  ]
    .map((w: any) => String(w || '').toLowerCase().trim())
    .filter(Boolean);
}

/** A seed must carry one of its trend's own anchors, or it does not correspond to the trend. */
function seedCarriesTrend(trend: any, piece: { name: string; subcategory: string; styleTags: string[] }): boolean {
  const text = [piece.name, piece.subcategory, ...piece.styleTags].join(' ').toLowerCase();
  return trendAnchors(trend).some(anchor => text.includes(anchor));
}

const newSeedId = (): string => Math.random().toString(36).slice(2, 10);

function cleanSeedPiece(raw: any): any | null {
  const tidy = (value: any, max: number) =>
    typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '';
  const photoId = seedPhotoId(raw?.photoId);
  const name = tidy(raw?.name, 60);
  if (!photoId || !name) return null;
  if (!SEED_CATEGORIES.includes(raw?.category) || !SEED_DEPARTMENTS.includes(raw?.department)) return null;
  const price = Number(raw?.price);
  return {
    id: tidy(raw?.id, 24).replace(/[^a-zA-Z0-9]/g, '') || newSeedId(),
    name,
    color: tidy(raw?.color, 30).toLowerCase(),
    category: raw.category,
    subcategory: tidy(raw?.subcategory, 40).toLowerCase(),
    department: raw.department,
    photoId,
    styleTags: (Array.isArray(raw?.styleTags) ? raw.styleTags : [])
      .map((t: any) => tidy(t, 24).toLowerCase())
      .filter(Boolean)
      .slice(0, 5),
    price: Number.isFinite(price) && price > 0 ? Math.round(price) : 0,
    addedAt: tidy(raw?.addedAt, 40) || new Date().toISOString(),
  };
}

/**
 * Looks at one photo offered as a seed for a trend and writes the piece from
 * it. Proposes only - nothing is stored until the editor confirms.
 */
export const describeTrendPiece = functions
  .runWith({ memory: '512MB', timeoutSeconds: 60, enforceAppCheck: false })
  .https.onCall(async (data, context) => {
    try {
      requireAdmin(context);

      const trendId = String(data?.trendId || '');
      const photoId = seedPhotoId(data?.photo);
      const wanted = SEED_DEPARTMENTS.includes(data?.department) ? String(data.department) : 'unisex';
      if (!trendId) throw new functions.https.HttpsError('invalid-argument', 'trendId is required');
      if (!photoId) {
        throw new functions.https.HttpsError(
          'invalid-argument',
          'Paste the image address of an Unsplash photo (it starts with https://images.unsplash.com/photo-).'
        );
      }
      const snap = await db.collection('trends').doc(trendId).get();
      if (!snap.exists) throw new functions.https.HttpsError('not-found', 'That trend no longer exists.');
      const trend = snap.data() || {};
      const anchors = trendAnchors(trend);
      const rail = wanted === 'unisex' ? "women's and men's rails" : `${wanted}'s rail`;

      const response = await openai.chat.completions.create({
        model: 'gpt-4o',
        messages: [
          {
            role: 'user',
            content: [
              {
                type: 'text',
                text: `You are checking one photo before it becomes a shop card under a fashion trend. Describe ONLY what the photo shows. Do not bend the description to fit the trend - if the photo does not show one of the trend's pieces, say so.

The trend: "${String(trend.name || '')}" - ${String(trend.summary || '')}
Its key pieces (the only anchors that count): ${anchors.join(', ') || '(none)'}
The editor wants it on the ${rail}.

Decide:
- piece: the single garment, shoe, bag or accessory the photo is clearly about.
- anchor: which ONE of the key pieces above the photo genuinely shows, copied exactly, or "" if none. Be strict: a plain white shirt is not a "linen shirt" unless the cloth is visibly linen; a boot is not a "loafer".
- usable: true only if ALL hold - one piece is clearly the subject; anchor is not ""; the photo is clean enough for a shop card (in focus, the piece visible, not worn-out or dirty, nothing revealing, no large brand logo or slogan text); and it suits the rail the editor asked for (a piece shown on a woman or cut for women is not for the men's rail, and the reverse; a product shot with nobody wearing it can be unisex only if the piece itself is).
- name: 2-5 words in Title Case, as a shop card would name it, written from the photo (e.g. "Suede Fringe Jacket"). No brand names.
- color: the piece's own colour in 1-3 lowercase words, as seen.
- category: one of ${SEED_CATEGORIES.join(' | ')}.
- subcategory: a lowercase retail phrase for the piece that CONTAINS the anchor when anchor is not "".
- department: "women", "men" or "unisex" - what the photo actually supports.
- styleTags: exactly 3 lowercase style words true of this piece (e.g. "bohemian", "tailored", "relaxed", "minimal", "sporty", "romantic", "edgy", "classic", "polished", or a fabric/cut word).
- price: a typical mid-market US price in whole dollars for this kind of piece.
- reason: one plain sentence for the editor - why it is usable, or exactly what rules it out.

Return ONLY valid JSON:
{ "usable": true, "anchor": "", "name": "", "color": "", "category": "", "subcategory": "", "department": "", "styleTags": [], "price": 0, "reason": "" }`,
              },
              {
                type: 'image_url',
                image_url: { url: `https://images.unsplash.com/photo-${photoId}?w=800`, detail: 'high' },
              },
            ],
          },
        ],
        max_tokens: 400,
        response_format: { type: 'json_object' },
      });

      let content = response.choices[0]?.message?.content || '{}';
      content = content.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
      const seen = JSON.parse(content);

      const piece = cleanSeedPiece({ ...seen, photoId, id: newSeedId() });
      let usable = !!seen.usable && !!piece;
      let reason = String(seen.reason || '').trim();
      // The model's word is not enough: the written piece itself must carry
      // an anchor, and it may not be placed on a rail the photo rules out.
      if (usable && piece && !seedCarriesTrend(trend, piece)) {
        usable = false;
        reason = `The photo shows ${piece.name.toLowerCase()}, which is not one of this trend's key pieces (${anchors.join(', ')}).`;
      }
      if (usable && piece && wanted !== 'unisex' && piece.department !== 'unisex' && piece.department !== wanted) {
        usable = false;
        reason = `The photo reads as ${piece.department}'s, so it cannot go on the ${wanted}'s rail.`;
      }
      // The editor's rail choice narrows a unisex reading, never widens it.
      if (usable && piece && wanted !== 'unisex') piece.department = wanted;
      return { success: true, data: { usable, reason, piece } };
    } catch (error: any) {
      if (error instanceof functions.https.HttpsError) throw error;
      console.error('Error describing trend piece:', error);
      throw new functions.https.HttpsError('internal', error.message);
    }
  });

/** Replaces the seeded pieces on a trend with the set the editor confirmed. */
export const saveTrendSeedPieces = functions
  .runWith({ memory: '256MB', timeoutSeconds: 30, enforceAppCheck: false })
  .https.onCall(async (data, context) => {
    requireAdmin(context);

    const trendId = String(data?.trendId || '');
    if (!trendId || isSeedId(trendId)) {
      throw new functions.https.HttpsError('invalid-argument', 'Pieces can be seeded on desk trends only.');
    }
    const ref = db.collection('trends').doc(trendId);
    const snap = await ref.get();
    if (!snap.exists) throw new functions.https.HttpsError('not-found', 'That trend no longer exists.');
    const trend = snap.data() || {};

    const photos = new Set<string>();
    const ids = new Set<string>();
    const kept: any[] = [];
    for (const raw of Array.isArray(data?.pieces) ? data.pieces : []) {
      const piece = cleanSeedPiece(raw);
      // One card per photo, every piece anchored to this trend.
      if (!piece || photos.has(piece.photoId) || !seedCarriesTrend(trend, piece)) continue;
      while (ids.has(piece.id)) piece.id = newSeedId();
      ids.add(piece.id);
      photos.add(piece.photoId);
      kept.push(piece);
      if (kept.length >= MAX_SEED_PIECES) break;
    }
    await ref.update({ seedPieces: kept, seedPiecesUpdatedAt: new Date().toISOString() });
    return { success: true, data: { seedPieces: kept } };
  });

// ==================== GARMENT CARE ====================

/**
 * The issues the closet's care guide covers (src/data/careGuide.ts). The
 * photo check may answer with one of these ids or with "none" / "unclear" -
 * never with a free-text diagnosis the app has no fix written for.
 */
const CARE_ISSUE_IDS = ['pilling', 'button', 'hem', 'seam', 'hole', 'stain', 'zip', 'sole', 'fit'];

/**
 * Looks at a photo of something wrong with a garment and says which of the
 * care guide's issues it most resembles, with how sure it is.
 *
 * A reading, not a verdict: the app shows it as "looks like ... (fairly
 * sure)" beside chips that overrule it, and it never says whether or how
 * well the piece can be repaired - a photo cannot know that.
 */
export const diagnoseGarmentIssue = functions
  .runWith({ memory: '512MB', timeoutSeconds: 60, enforceAppCheck: false })
  .https.onCall(async (data, context) => {
    try {
      if (!context.auth) {
        throw new functions.https.HttpsError('unauthenticated', 'Sign in to check a photo.');
      }
      const imageUrl = String(data?.imageUrl || '');
      // Only photos this app's own uploader stored - not an arbitrary URL.
      if (!/^https:\/\/firebasestorage\.googleapis\.com\/v0\/b\/styled-866b7[^/]*\/o\//.test(imageUrl)) {
        throw new functions.https.HttpsError('invalid-argument', 'A photo uploaded from the app is required.');
      }
      const category = String(data?.category || '').toLowerCase().slice(0, 20);

      const response = await openai.chat.completions.create({
        model: 'gpt-4o',
        messages: [
          {
            role: 'user',
            content: [
              {
                type: 'text',
                text: `Someone photographed a problem with a piece of clothing${category ? ` (their ${category})` : ''} so they can find out how to fix it. Say what the photo most looks like - describe only what is visible.

Choose ONE issue:
- "pilling": small fibre bobbles on a knit or brushed fabric
- "button": a button loose, hanging or missing
- "hem": a hem that has dropped or come unstitched
- "seam": stitching come apart along a seam, the cloth itself intact
- "hole": a hole, tear, snag or worn-through patch in the cloth itself
- "stain": a mark, stain or discolouration
- "zip": a zip that is broken, split or missing its pull
- "sole": a shoe's sole or heel worn down or coming away
- "fit": nothing damaged - the photo shows a piece that is too long, too loose or too tight
- "none": the piece looks fine in this photo
- "unclear": you cannot tell from this photo (blurred, too dark, too far away, or not clothing)

Rules:
- confidence: "high" only when the issue is plainly visible; "medium" when it is likely; "low" when you are guessing.
- seen: one plain sentence saying what you can see and where on the garment. No advice, and nothing about whether it can be repaired or how well - you cannot know that from a photo.
- If two issues are visible, choose the one that would stop the piece being worn.

Return ONLY valid JSON: { "issue": "", "confidence": "", "seen": "" }`,
              },
              { type: 'image_url', image_url: { url: imageUrl, detail: 'high' } },
            ],
          },
        ],
        max_tokens: 200,
        response_format: { type: 'json_object' },
      });

      let content = response.choices[0]?.message?.content || '{}';
      content = content.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
      const seen = JSON.parse(content);

      const issue = CARE_ISSUE_IDS.includes(seen.issue) ? String(seen.issue) : null;
      const confidence = ['high', 'medium', 'low'].includes(seen.confidence) ? String(seen.confidence) : 'low';
      return {
        success: true,
        data: {
          issue,
          // "none" and "unclear" carry no issue, so there is nothing to be sure of.
          confidence: issue ? confidence : 'low',
          seen: String(seen.seen || '').replace(/\s+/g, ' ').trim().slice(0, 200),
        },
      };
    } catch (error: any) {
      if (error instanceof functions.https.HttpsError) throw error;
      console.error('Error reading garment issue:', error);
      throw new functions.https.HttpsError('internal', error.message);
    }
  });

// ==================== EBAY PARTNER NETWORK ====================

/**
 * eBay Browse API search, affiliatized through eBay Partner Network.
 *
 * Credentials live in functions/.env:
 *   EBAY_CLIENT_ID / EBAY_CLIENT_SECRET - an eBay developer keyset
 *   EBAY_CAMPAIGN_ID - the EPN campaign id
 *
 * With the campaign id sent in X-EBAY-C-ENDUSERCTX, eBay returns a tracked
 * link (itemAffiliateWebUrl) for each listing - the client uses it verbatim
 * and never re-wraps. Secondhand comes back honestly labelled, which is what makes
 * Shop's secondhand filter real instead of aspirational.
 */

let ebayToken: { value: string; expiresAt: number } | null = null;

async function getEbayToken(clientId: string, clientSecret: string): Promise<string> {
  if (ebayToken && Date.now() < ebayToken.expiresAt - 60_000) return ebayToken.value;

  const auth = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
  const response = await fetch('https://api.ebay.com/identity/v1/oauth2/token', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: `Basic ${auth}`,
    },
    body: 'grant_type=client_credentials&scope=' + encodeURIComponent('https://api.ebay.com/oauth/api_scope'),
  });
  if (!response.ok) {
    throw new Error(`eBay token request failed: ${response.status}`);
  }
  const data = (await response.json()) as any;
  ebayToken = {
    value: String(data.access_token),
    expiresAt: Date.now() + (Number(data.expires_in) || 7200) * 1000,
  };
  return ebayToken.value;
}

/**
 * eBay's top-level Clothing, Shoes & Accessories category. Browse works best
 * with this plus keywords; per-category ids shift regionally, so the keyword
 * (which includes our category word) carries the narrowing.
 */
const EBAY_FASHION_CATEGORY = '11450';

/** Plural shop words for a browse with no search typed: "women's tops". */
const EBAY_CATEGORY_WORDS: Record<string, string> = {
  tops: 'tops',
  bottoms: 'pants',
  dresses: 'dresses',
  outerwear: 'jackets',
  shoes: 'shoes',
  accessories: 'accessories',
  bags: 'bags',
};

/** Identical searches inside this window are answered from memory, not from eBay. */
const EBAY_CACHE_MS = 20 * 60 * 1000;
const ebaySearchCache = new Map<string, { at: number; value: any }>();

/**
 * Live eBay listings for ONE department.
 *
 * `department` ('women' | 'men') is required: the app never shows a listing
 * to both departments, so there is no search without one - a request that
 * omits it gets an empty answer, not the whole marketplace. The department
 * word leads the query ("women's suede jacket"), fixed-price listings only,
 * and every listing is returned with eBay's own category path
 * (`categoryNames`) so the client can refuse anything eBay does not file
 * under that department (src/services/ebayListing.ts does the refusing).
 */
export const searchEbayProducts = functions
  .runWith({ memory: '256MB', timeoutSeconds: 30, enforceAppCheck: false })
  .https.onCall(async (data, context) => {
    try {
      const clientId = process.env.EBAY_CLIENT_ID || '';
      const clientSecret = process.env.EBAY_CLIENT_SECRET || '';
      const campaignId = process.env.EBAY_CAMPAIGN_ID || '';
      if (!clientId || !clientSecret) {
        throw new functions.https.HttpsError(
          'failed-precondition',
          'eBay credentials are not configured (EBAY_CLIENT_ID / EBAY_CLIENT_SECRET in functions/.env).'
        );
      }

      const { query, category, condition, minPrice, maxPrice, page = 0, pageSize = 24 } = data || {};
      const department = data?.department === 'women' || data?.department === 'men' ? data.department : null;
      if (!department) return { products: [], hasMore: false, totalCount: 0 };

      // The department leads every query. A typed search keeps its own words;
      // a browse with nothing typed asks for the category, or clothing.
      const departmentWord = department === 'men' ? "men's" : "women's";
      const typed = String(query || '').replace(/\s+/g, ' ').trim().slice(0, 120);
      const subject = typed || EBAY_CATEGORY_WORDS[String(category || '')] || 'clothing';
      const alreadySaid = department === 'men' ? /(?<!wo)\bmen'?s\b/i.test(subject) : /\bwomen'?s\b/i.test(subject);
      const q = alreadySaid ? subject : `${departmentWord} ${subject}`;

      // One wearable piece at a stated price: no auctions.
      const filters: string[] = ['buyingOptions:{FIXED_PRICE}'];
      if (condition === 'secondhand') filters.push('conditions:{USED}');
      else filters.push('conditions:{NEW}');
      if (typeof minPrice === 'number' || typeof maxPrice === 'number') {
        filters.push(
          `price:[${typeof minPrice === 'number' ? minPrice : ''}..${typeof maxPrice === 'number' ? maxPrice : ''}],priceCurrency:USD`
        );
      }

      const limit = Math.min(50, Math.max(1, Number(pageSize) || 24));
      const offset = Math.max(0, Number(page) || 0) * limit;
      const params = new URLSearchParams({
        q,
        category_ids: EBAY_FASHION_CATEGORY,
        limit: String(limit),
        offset: String(offset),
        filter: filters.join(','),
      });

      const cacheKey = params.toString();
      const cached = ebaySearchCache.get(cacheKey);
      if (cached && Date.now() - cached.at < EBAY_CACHE_MS) return cached.value;

      const token = await getEbayToken(clientId, clientSecret);
      const headers: Record<string, string> = {
        Authorization: `Bearer ${token}`,
        'X-EBAY-C-MARKETPLACE-ID': 'EBAY_US',
      };
      // With the campaign id in this header eBay adds itemAffiliateWebUrl -
      // the listing's own page, carrying our tracking - to every result.
      if (campaignId) headers['X-EBAY-C-ENDUSERCTX'] = `affiliateCampaignId=${campaignId}`;

      const response = await fetch(
        `https://api.ebay.com/buy/browse/v1/item_summary/search?${params.toString()}`,
        { headers }
      );
      if (!response.ok) {
        const body = await response.text();
        console.error('eBay Browse search failed', response.status, body.slice(0, 300));
        throw new functions.https.HttpsError('internal', `eBay search failed: ${response.status}`);
      }

      const result = (await response.json()) as any;
      const items = Array.isArray(result.itemSummaries) ? result.itemSummaries : [];

      const products = items
        .filter((item: any) => item?.itemId && item?.title && item?.price?.value && (item?.itemAffiliateWebUrl || item?.itemWebUrl))
        .map((item: any) => ({
          id: `ebay-${item.itemId}`,
          name: String(item.title),
          brand: String(item.brand || ''),
          price: Number(item.price.value),
          currency: String(item.price.currency || 'USD'),
          imageUrl: item.image?.imageUrl || item.thumbnailImages?.[0]?.imageUrl || '',
          color: item.color ? String(item.color).toLowerCase() : undefined,
          // The tracked link when eBay supplies one; the plain listing otherwise.
          sourceUrl: String(item.itemAffiliateWebUrl || item.itemWebUrl),
          condition: item.condition && !/new/i.test(String(item.condition)) ? 'secondhand' : 'new',
          // eBay's own filing, every level - what the department check reads.
          categoryNames: Array.isArray(item.categories)
            ? item.categories.map((c: any) => String(c?.categoryName || '')).filter(Boolean)
            : [],
        }))
        .filter((p: any) => p.imageUrl);

      const value = {
        products,
        department,
        hasMore: typeof result.total === 'number' ? offset + limit < result.total : items.length === limit,
        totalCount: typeof result.total === 'number' ? result.total : null,
      };
      if (ebaySearchCache.size > 300) ebaySearchCache.clear();
      ebaySearchCache.set(cacheKey, { at: Date.now(), value });
      return value;
    } catch (error: any) {
      if (error instanceof functions.https.HttpsError) throw error;
      console.error('Error searching eBay:', error);
      throw new functions.https.HttpsError('internal', error.message);
    }
  });

// ==================== CHANNEL3 ====================

/**
 * Channel3 product search (docs: channel3.ai/docs) - live products from many
 * retailers, each with its own gender label, category, photo and a tracked
 * buy link. Channel3 keeps half of the commission it collects.
 *
 * Credentials live in functions/.env:
 *   CHANNEL3_API_KEY               - from the Channel3 dashboard
 *
 * There is no cap on searches (the owner's call, 2026-11-13). The first 1000
 * a month are free; each one after costs $0.007, billed by Channel3. Searches
 * are still counted, month by month, so the bill is never a surprise - and
 * the rules about WHO may cause one are unchanged: a typed search needs a
 * signed-in member, and a visitor can only open the public pages' phrases.
 *
 * `department` ('women' | 'men') is required, exactly as for eBay: the app
 * never shows a live product to both departments, so there is no search
 * without one. It becomes Channel3's `gender` filter, with `age: adult` and
 * in-stock only. Each product is returned with Channel3's own gender, age
 * and category so the client can refuse anything that does not match
 * (src/services/channel3Listing.ts does the refusing).
 *
 * The mapping and the browse shelves live in functions/src/channel3.ts.
 */
const CHANNEL3_CACHE_MS = 20 * 60 * 1000;
const channel3Cache = new Map<string, { at: number; value: any }>();

/**
 * Adds one search to this month's tally (integrationUsage/channel3-YYYY-MM).
 * A tally only - nothing is refused on it. Never waited for and never able
 * to fail a search: a count that could not be written is logged and dropped.
 */
function countChannel3Search(): void {
  const month = new Date().toISOString().slice(0, 7);
  db.collection('integrationUsage')
    .doc(`channel3-${month}`)
    .set(
      {
        searches: admin.firestore.FieldValue.increment(1),
        limit: admin.firestore.FieldValue.delete(),
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    )
    .catch(error => console.error('Channel3: could not count a search', error));
}

/**
 * When Channel3 last said the day's allowance was spent (ten thousand calls
 * a day on our plan, every endpoint counted, starting again at midnight
 * UTC). Kept per running copy of a function. The background refreshes go by
 * it: once the allowance is spent they stop asking, and save nothing read
 * while it was running out.
 */
let channel3QuotaRefusedAt = 0;
const channel3QuotaSpent = () => quotaSpentToday(channel3QuotaRefusedAt, Date.now());

/** One search (a credit). Throws when Channel3 answers with an error. */
async function channel3Search(apiKey: string, body: Record<string, any>): Promise<any> {
  countChannel3Search();
  const response = await fetch(`${CHANNEL3_API}/search`, {
    method: 'POST',
    headers: { 'x-api-key': apiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const text = await response.text();
    if (isQuotaRefusal(response.status, text)) channel3QuotaRefusedAt = Date.now();
    console.error('Channel3 search failed', response.status, text.slice(0, 300));
    throw new Error(`Channel3 search failed: ${response.status}`);
  }
  return (await response.json()) as any;
}

/**
 * One product by id. No credit is charged for this, but it does count
 * towards the daily allowance. It is how prices, stock and buy links are
 * kept current. Null when the product has gone or the call failed. Waits
 * out one "slow down" answer; "the day's allowance is spent" is not waited
 * on, since asking again cannot help before midnight UTC.
 */
async function channel3ProductById(apiKey: string, id: string): Promise<any | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await fetch(`${CHANNEL3_API}/products/${encodeURIComponent(id)}`, {
      headers: { 'x-api-key': apiKey },
    });
    if (response.status === 429) {
      const text = await response.text().catch(() => '');
      if (isQuotaRefusal(response.status, text)) {
        channel3QuotaRefusedAt = Date.now();
        return null;
      }
      if (attempt === 0) {
        await new Promise(resolve => setTimeout(resolve, 5000));
        continue;
      }
    }
    if (!response.ok) return null;
    return (await response.json()) as any;
  }
  return null;
}

// ---- Shelves: what the Shop browses (see functions/src/channel3.ts) ----

const shelfRef = (department: Channel3Department, category: ShelfCategory) =>
  db.collection('channel3Shelves').doc(shelfDocId(department, category));

/** Shelves read in the last few minutes, so a busy Shop does not re-read them. */
const SHELF_MEMORY_MS = 5 * 60 * 1000;
const shelfMemory = new Map<string, { at: number; shelf: Shelf | null }>();

async function readShelf(department: Channel3Department, category: ShelfCategory): Promise<Shelf | null> {
  const key = shelfDocId(department, category);
  const held = shelfMemory.get(key);
  if (held && Date.now() - held.at < SHELF_MEMORY_MS) return held.shelf;
  const snap = await shelfRef(department, category).get();
  const shelf = snap.exists ? (snap.data() as Shelf) : null;
  // A missing shelf is not remembered: it is about to be stocked, and the
  // next browse should find it.
  if (shelf) shelfMemory.set(key, { at: Date.now(), shelf });
  return shelf;
}

/**
 * Brings every shelf up to date: restocks by search the ones whose ids have
 * aged (credits, about 99 a week for all of them) and re-reads the rest by
 * id (free). A shelf that is still fresh costs nothing. One shelf failing
 * never stops the others.
 */
async function refreshChannel3ShelvesNow(): Promise<{ refreshed: number; kept: number; failed: number }> {
  const apiKey = process.env.CHANNEL3_API_KEY || '';
  if (!apiKey) throw new Error('Channel3 is not configured (CHANNEL3_API_KEY in functions/.env).');
  const deps = {
    search: async (body: Record<string, any>) => {
      if (channel3QuotaSpent()) return null;
      try {
        const result = await channel3Search(apiKey, body);
        return result && Array.isArray(result.products) ? (result.products as any[]) : null;
      } catch {
        return null;
      }
    },
    product: (id: string) =>
      channel3QuotaSpent() ? Promise.resolve(null) : channel3ProductById(apiKey, id).catch(() => null),
    now: () => Date.now(),
  };
  let refreshed = 0;
  let kept = 0;
  let failed = 0;
  // One run at a time: the timer and a shopper's request can arrive together,
  // and two runs restocking the same empty shelves would pay for every search
  // twice. The lease outlasts the longest run and is handed back at the end.
  const lease = db.collection('integrationUsage').doc('channel3-shelf-run');
  const mine = await db.runTransaction(async tx => {
    const snap = await tx.get(lease);
    if ((Number(snap.data()?.until) || 0) > Date.now()) return false;
    tx.set(lease, { until: Date.now() + 10 * 60 * 1000 });
    return true;
  });
  if (!mine) return { refreshed, kept, failed };
  try {
    await refreshEveryShelf(deps, counts => {
      refreshed = counts.refreshed;
      kept = counts.kept;
      failed = counts.failed;
    });
  } finally {
    await lease.set({ until: 0 }).catch(() => undefined);
  }
  return { refreshed, kept, failed };
}

async function refreshEveryShelf(
  deps: Parameters<typeof refreshShelf>[3],
  report: (counts: { refreshed: number; kept: number; failed: number }) => void
): Promise<void> {
  let refreshed = 0;
  let kept = 0;
  let failed = 0;
  for (const department of SHELF_DEPARTMENTS) {
    for (const category of shelfCategories(department)) {
      try {
        const snap = await shelfRef(department, category).get();
        const previous = snap.exists ? (snap.data() as Shelf) : null;
        const next = await refreshShelf(previous, department, category, deps);
        // A shelf read while the day's allowance ran out is missing the
        // products that were refused: the shelf as it stood is kept instead.
        if (next && next !== previous && !channel3QuotaSpent()) {
          await shelfRef(department, category).set(next);
          shelfMemory.delete(shelfDocId(department, category));
          refreshed += 1;
        } else {
          kept += 1;
        }
      } catch (error) {
        failed += 1;
        console.error(`Channel3 shelf ${department}/${category} failed:`, error);
      }
      report({ refreshed, kept, failed });
    }
  }
}

/** Keeps the shelves fresh whether or not anyone is browsing. */
export const refreshChannel3Shelves = functions
  .runWith({ memory: '512MB', timeoutSeconds: 540 })
  .pubsub.schedule('every 4 hours')
  .timeZone('America/Chicago')
  .onRun(async () => {
    try {
      const result = await refreshChannel3ShelvesNow();
      console.log(`Channel3 shelves: ${result.refreshed} refreshed, ${result.kept} still fresh, ${result.failed} failed`);
    } catch (error) {
      // A failed run leaves the last shelves in place.
      console.error('Channel3 shelf refresh failed:', error);
    }
  });

/**
 * The same run, started by the Shop itself: a browse that finds a shelf
 * missing or aged writes channel3ShelfRequests/refresh, and this fills the
 * shelves in its own time while that shopper is answered with what there is.
 * It is what stocks the shelves the first time, straight after a deploy.
 */
export const refreshChannel3ShelvesOnRequest = functions
  .runWith({ memory: '512MB', timeoutSeconds: 540 })
  .firestore.document('channel3ShelfRequests/{id}')
  .onWrite(async change => {
    if (!change.after.exists) return;
    try {
      const result = await refreshChannel3ShelvesNow();
      console.log(`Channel3 shelves (on request): ${result.refreshed} refreshed, ${result.kept} still fresh, ${result.failed} failed`);
    } catch (error) {
      console.error('Channel3 shelf refresh (on request) failed:', error);
    }
  });

/** At most one request every ten minutes per server instance, and per document. */
const SHELF_REQUEST_GAP_MS = 10 * 60 * 1000;
let shelfRequestedAt = 0;

async function requestShelfRefresh(): Promise<void> {
  if (Date.now() - shelfRequestedAt < SHELF_REQUEST_GAP_MS) return;
  shelfRequestedAt = Date.now();
  try {
    const ref = db.collection('channel3ShelfRequests').doc('refresh');
    const snap = await ref.get();
    const last = Number(snap.data()?.requestedAt) || 0;
    if (Date.now() - last < SHELF_REQUEST_GAP_MS) return;
    await ref.set({ requestedAt: Date.now() });
  } catch (error) {
    console.error('Channel3 shelf refresh could not be requested:', error);
  }
}

/**
 * The shelves for a browse: one category's, or all of the department's.
 * Null when none can be shown, so the caller falls back to a live search.
 * Asks for a refresh whenever a shelf it wanted was missing or had aged.
 */
async function browseShelves(department: Channel3Department, category: string, limit: number): Promise<any | null> {
  const wanted = shelfCategories(department).filter(c => !category || c === category);
  if (wanted.length === 0) return null;
  const shelves = await Promise.all(wanted.map(c => readShelf(department, c)));
  const now = Date.now();
  if (shelves.some(shelf => shelfStale(shelf, now))) await requestShelfRefresh();
  const servable = shelves.filter((shelf): shelf is Shelf => shelfServable(shelf, now));
  if (servable.length === 0) return null;
  const products = shelfRows(servable, limit);
  return { products, department, hasMore: false, totalCount: products.length, shelf: true };
}

export const searchChannel3Products = functions
  .runWith({ memory: '256MB', timeoutSeconds: 30, enforceAppCheck: false })
  .https.onCall(async (data, context) => {
    try {
      const apiKey = process.env.CHANNEL3_API_KEY || '';
      if (!apiKey) {
        throw new functions.https.HttpsError(
          'failed-precondition',
          'Channel3 is not configured (CHANNEL3_API_KEY in functions/.env).'
        );
      }

      const { query, category, condition, minPrice, maxPrice, pageSize = 24 } = data || {};
      const department = data?.department === 'women' || data?.department === 'men' ? data.department : null;
      if (!department) return { products: [], hasMore: false, totalCount: 0 };

      const typed = String(query || '').replace(/\s+/g, ' ').trim().slice(0, 120);
      const priced = typeof minPrice === 'number' || typeof maxPrice === 'number';

      // Browsing (nothing typed): answered from the shelves, which cost no
      // credit to read. Typed searches, price ranges and secondhand go live.
      if (!typed && !priced && condition !== 'secondhand') {
        const browse = await browseShelves(
          department,
          String(category || ''),
          Math.min(300, Math.max(24, Number(pageSize) || 24))
        );
        if (browse) return browse;
      }

      // From here on the answer costs a credit. The Shop, where searches are
      // typed, is for signed-in members; a request with no account behind it
      // gets the shelves above and nothing that is paid for.
      if (!context.auth) return { products: [], department, hasMore: false, totalCount: 0 };

      const subject = typed || EBAY_CATEGORY_WORDS[String(category || '')] || 'clothing';
      const filters: Record<string, any> = channel3Filters(department);
      if (priced) {
        filters.price = {
          ...(typeof minPrice === 'number' ? { min_price: minPrice } : {}),
          ...(typeof maxPrice === 'number' ? { max_price: maxPrice } : {}),
        };
      }
      const body = { query: subject, filters, limit: Math.min(30, Math.max(1, Number(pageSize) || 24)) };

      const cacheKey = JSON.stringify([body, condition || '']);
      const cached = channel3Cache.get(cacheKey);
      if (cached && Date.now() - cached.at < CHANNEL3_CACHE_MS) return cached.value;

      let result: any;
      try {
        result = await channel3Search(apiKey, body);
      } catch (error: any) {
        throw new functions.https.HttpsError('internal', error.message);
      }
      const items = Array.isArray(result.products) ? result.products : [];
      const products = items
        .map((item: any) => mapChannel3Product(item, { wantUsed: condition === 'secondhand' }))
        .filter((row: Channel3Row | null): row is Channel3Row => row !== null);

      const value = { products, department, hasMore: !!result.next_page_token, totalCount: products.length };
      if (channel3Cache.size > 300) channel3Cache.clear();
      channel3Cache.set(cacheKey, { at: Date.now(), value });
      return value;
    } catch (error: any) {
      if (error instanceof functions.https.HttpsError) throw error;
      console.error('Error searching Channel3:', error);
      throw new functions.https.HttpsError('internal', error.message);
    }
  });

/**
 * One Channel3 product, re-read now. Free. The product page calls this when
 * a shopper opens a live product, so the price, the stock and the buy link
 * they see are current and not the shelf's snapshot from earlier in the day
 * (Channel3: "always refresh before showing to users"). An out-of-stock
 * product comes back marked so, never dropped silently.
 */
const channel3ProductMemory = new Map<string, { at: number; value: any }>();

export const getChannel3Product = functions
  .runWith({ memory: '256MB', timeoutSeconds: 20, enforceAppCheck: false })
  .https.onCall(async (data, context) => {
    const apiKey = process.env.CHANNEL3_API_KEY || '';
    if (!apiKey) {
      throw new functions.https.HttpsError(
        'failed-precondition',
        'Channel3 is not configured (CHANNEL3_API_KEY in functions/.env).'
      );
    }
    const id = String(data?.id || '').replace(/^c3-/, '');
    if (!/^[A-Za-z0-9_-]{3,40}$/.test(id)) return { product: null };
    const held = channel3ProductMemory.get(id);
    if (held && Date.now() - held.at < 5 * 60 * 1000) return held.value;
    try {
      const item = await channel3ProductById(apiKey, id);
      const value = { product: item ? mapChannel3Product(item, { anyAvailability: true }) : null };
      if (channel3ProductMemory.size > 500) channel3ProductMemory.clear();
      channel3ProductMemory.set(id, { at: Date.now(), value });
      return value;
    } catch (error: any) {
      console.error('Error reading Channel3 product:', error);
      throw new functions.https.HttpsError('internal', error.message);
    }
  });

/**
 * Real products for a trend's key pieces: one call for a whole page of
 * trends. `queries` are garment phrases ("track jacket", "chelsea boot");
 * each is answered from its kept record (functions/src/channel3.ts), which
 * costs a credit to find once a month and nothing to read.
 *
 * A record that can be shown is answered as it stands, at once: keeping the
 * records fresh is refreshChannel3Kept's work, on a timer, not something a
 * member waits for. Only a phrase with nothing showable behind it - never
 * asked for before, or left untouched for days - is fetched here, a few at
 * a time, until the time allowed runs out; whatever is not ready is simply
 * absent from the answer and will be there on the next visit. And a page
 * that asks with `quick` is not held up even by those: it gets what there
 * is and comes back for the rest.
 */
const KEPT_QUERIES_PER_CALL = 40;
const KEPT_TIME_ALLOWED_MS = 20 * 1000;

export const searchChannel3Kept = functions
  .runWith({ memory: '256MB', timeoutSeconds: 60, enforceAppCheck: false })
  .https.onCall(async (data, context) => {
    const apiKey = process.env.CHANNEL3_API_KEY || '';
    if (!apiKey) {
      throw new functions.https.HttpsError(
        'failed-precondition',
        'Channel3 is not configured (CHANNEL3_API_KEY in functions/.env).'
      );
    }
    const department: Channel3Department | null =
      data?.department === 'women' || data?.department === 'men' ? data.department : null;
    if (!department) return { results: {}, pending: 0 };

    const started = Date.now();
    const queries = Array.from(
      new Set(
        (Array.isArray(data?.queries) ? data.queries : [])
          .map((q: any) => keptQuery(q))
          .filter((q: string | null): q is string => !!q)
      )
    ).slice(0, KEPT_QUERIES_PER_CALL) as string[];
    if (queries.length === 0) return { results: {}, pending: 0 };

    try {
      const refs = queries.map(q => db.collection('channel3Kept').doc(keptDocId(department, q)));
      const snaps = await db.getAll(...refs);
      const results: Record<string, Channel3Row[]> = {};
      const stale: Array<{ query: string; index: number; previous: KeptSearch | null }> = [];
      const asked: number[] = [];
      snaps.forEach((snap, index) => {
        const kept = snap.exists ? (snap.data() as KeptSearch) : null;
        if (keptServable(kept, started)) {
          results[queries[index]] = (kept as KeptSearch).products;
          if (keptAskedDue(kept, started)) asked.push(index);
        } else stale.push({ query: queries[index], index, previous: kept });
      });

      // Who may cause a search (a credit). A signed-in member: any piece of
      // any trend on their page. A visitor without an account (the public
      // guides and trend page, and anyone who finds this address): only the
      // phrases those pages are built to ask for. Everything else is answered
      // from what is already kept - re-read by id, which is free - or not at
      // all. A stranger cannot spend the month's searches.
      const signedIn = !!context.auth;
      const mayOpen = new Set(PUBLIC_PHRASES[department]);
      const deps = {
        search: async (body: Record<string, any>) => {
          if (!signedIn && !mayOpen.has(String(body?.query || ''))) return null;
          try {
            const result = await channel3Search(apiKey, body);
            return result && Array.isArray(result.products) ? (result.products as any[]) : null;
          } catch {
            return null;
          }
        },
        product: (id: string) => channel3ProductById(apiKey, id).catch(() => null),
        now: () => Date.now(),
      };
      // Whose asking keeps a phrase in the upkeep (and so, once a month, costs
      // its search): the same people who may cause a search above.
      const counts = (query: string) => signedIn || mayOpen.has(query);
      // "Somebody asked for this", noted at most once a day per phrase. It
      // runs beside the fetching below and is waited for before answering;
      // if it cannot be written the answer is no worse for it.
      const toMark = asked.filter(index => counts(queries[index]));
      const marked =
        toMark.length === 0
          ? Promise.resolve()
          : (() => {
              const batch = db.batch();
              toMark.forEach(index => batch.update(refs[index], { askedAt: started }));
              return batch
                .commit()
                .then(() => undefined)
                .catch(error => console.error('Channel3 kept searches: could not note what was asked for', error));
            })();

      // A page's first request asks for a quick answer: what can be shown
      // now, at once, and a count of what could not. It asks again for the
      // rest, and that second request is the one that waits for the stores.
      // (With nothing to show at all there is nothing to be quick with, and
      // the fetching starts on this request.)
      if (data?.quick === true && stale.length > 0 && Object.keys(results).length > 0) {
        await marked;
        return { results, department, pending: stale.length };
      }

      // Three at a time: quick enough for a page of trends, slow enough for
      // Channel3's ten-a-second limit.
      let pending = 0;
      for (let i = 0; i < stale.length; i += 3) {
        if (Date.now() - started > KEPT_TIME_ALLOWED_MS) {
          pending = stale.length - i;
          break;
        }
        await Promise.all(
          stale.slice(i, i + 3).map(async entry => {
            try {
              const next = await refreshKept(entry.previous, department, entry.query, deps);
              if (!next) return;
              if (next !== entry.previous) {
                await refs[entry.index].set(counts(entry.query) ? { ...next, askedAt: started } : next);
              }
              results[entry.query] = next.products;
            } catch (error) {
              console.error(`Channel3 kept search "${entry.query}" failed:`, error);
            }
          })
        );
      }
      await marked;
      return { results, department, pending };
    } catch (error: any) {
      console.error('Error reading Channel3 kept searches:', error);
      throw new functions.https.HttpsError('internal', error.message);
    }
  });

/**
 * Keeps the trend pieces' records fresh, so that no member's page waits for
 * it. Every four hours (between the shelves' own runs, which talk to the
 * same stores): each record somebody has asked for in the last three weeks
 * whose snapshot is more than six hours old is re-read by id - free - and,
 * once a month, searched again (the one credit its page would have spent
 * anyway). Longest-waiting first, three at a time, until the time allowed
 * runs out; what is left over is picked up by the next run, and is still
 * shown as it stands in the meantime. One record failing never stops the
 * others.
 */
const KEPT_UPKEEP_TIME_MS = 7 * 60 * 1000;

export const refreshChannel3Kept = functions
  .runWith({ memory: '512MB', timeoutSeconds: 540 })
  .pubsub.schedule('0 */4 * * *')
  .timeZone('America/Chicago')
  .onRun(async () => {
    const apiKey = process.env.CHANNEL3_API_KEY || '';
    if (!apiKey) {
      console.error('Channel3 kept searches: not configured (CHANNEL3_API_KEY in functions/.env).');
      return;
    }
    const started = Date.now();
    try {
      const snap = await db.collection('channel3Kept').get();
      const due = keptUpkeepOrder(
        snap.docs.map(doc => ({ ref: doc.ref, kept: doc.data() as KeptSearch })),
        started
      );
      const deps = {
        search: async (body: Record<string, any>) => {
          if (channel3QuotaSpent()) return null;
          try {
            const result = await channel3Search(apiKey, body);
            return result && Array.isArray(result.products) ? (result.products as any[]) : null;
          } catch {
            return null;
          }
        },
        product: (id: string) =>
          channel3QuotaSpent() ? Promise.resolve(null) : channel3ProductById(apiKey, id).catch(() => null),
        now: () => Date.now(),
      };
      let refreshed = 0;
      let failed = 0;
      let left = 0;
      let spent = false;
      for (let i = 0; i < due.length; i += 3) {
        if (Date.now() - started > KEPT_UPKEEP_TIME_MS) {
          left = due.length - i;
          break;
        }
        // The day's allowance is spent: the rest wait for a later run, and
        // are shown as they stand until then.
        if (channel3QuotaSpent()) {
          spent = true;
          left = due.length - i;
          break;
        }
        await Promise.all(
          due.slice(i, i + 3).map(async ({ ref, kept }) => {
            try {
              const previous = kept as KeptSearch;
              const next = await refreshKept(previous, previous.department, previous.query, deps, KEPT_UPKEEP_AFTER_MS);
              if (channel3QuotaSpent()) {
                // Read while the allowance ran out: some of its products were
                // refused, so the record as it stood is kept, not this one.
                failed += 1;
              } else if (next && next !== previous) {
                await ref.set(next);
                refreshed += 1;
              } else if (!next) {
                failed += 1;
              }
            } catch (error) {
              failed += 1;
              console.error(`Channel3 kept search "${kept?.query}" could not be kept up:`, error);
            }
          })
        );
      }
      console.log(
        `Channel3 kept searches: ${snap.size} kept, ${due.length} due, ${refreshed} refreshed, ${failed} failed, ${left} left for the next run` +
          (spent || channel3QuotaSpent() ? " (stopped: today's Channel3 allowance is spent)" : '')
      );
    } catch (error) {
      // A failed run leaves the records as they were; they are still shown.
      console.error('Channel3 kept searches: upkeep failed:', error);
    }
  });

// ==================== PERSONAL TREND REPORT ====================

/**
 * The AI pass that makes the Trend Report personal rather than generic.
 *
 * The deterministic client matcher can tell that a "pleated skirt" matches a
 * trend keyword; it cannot tell that this user is already fully dressed for
 * a trend, or that the trend's stock entry piece is something they already
 * own in a different wording. This function reads the person's real closet
 * against each trend and returns, per trend: how far in they already are,
 * which of their own pieces carry it, styling advice written from those
 * pieces, and at most one purchase suggestion - which is required to be
 * something they verifiably do not own. Never a shopping pitch for a piece
 * already hanging in their closet.
 *
 * ownedItemIds are validated against the sent closet, so a hallucinated
 * garment is impossible by construction.
 */
export const personalizeTrendReport = functions
  .runWith({ memory: '512MB', timeoutSeconds: 90, enforceAppCheck: false })
  .https.onCall(async (data, context) => {
    try {
      const {
        trends = [],
        closetItems = [],
        profile,
        locale,
      }: {
        trends: Array<{
          id: string;
          name: string;
          region: string;
          stage: string;
          keyGarments?: string[];
          keyAccessories?: string[];
          keyColors?: string[];
          silhouettes?: string[];
          stylingNote?: string;
          entryPiece?: string;
        }>;
        closetItems: Array<{
          id: string;
          category?: string;
          subcategory?: string;
          color?: string;
          style?: string;
          fabricTexture?: string;
          fitType?: string;
        }>;
        profile?: {
          archetypes?: string[];
          avoidRules?: string[];
          palette?: string[];
          wardrobeFocus?: string;
        };
        locale?: {
          city?: string;
          country?: string;
          temperatureF?: number;
          /** Style region label from the client's locale profile, e.g. "North Africa". */
          region?: string;
          /** Street dress-code norm: relaxed | moderate | covered. */
          coverage?: string;
          /** The season on the ground (southern hemisphere runs opposite). */
          season?: string;
          /** Local staple garment/accessory words. */
          staples?: string[];
          /** One sentence on how people there actually dress. */
          scene?: string;
        };
      } = data;

      if (!Array.isArray(trends) || trends.length === 0) {
        throw new functions.https.HttpsError('invalid-argument', 'trends are required');
      }
      if (!Array.isArray(closetItems) || closetItems.length < 3) {
        throw new functions.https.HttpsError(
          'failed-precondition',
          'Too few closet items to personalize against.'
        );
      }

      const closetLines = closetItems
        .slice(0, 150)
        .map(
          i =>
            `- ${i.id} | ${i.color || 'unknown colour'} ${i.subcategory || i.category || 'item'} | category: ${i.category || 'unknown'}` +
            `${i.style ? ` | style: ${i.style}` : ''}${i.fabricTexture ? ` | fabric: ${i.fabricTexture}` : ''}${i.fitType ? ` | fit: ${i.fitType}` : ''}`
        )
        .join('\n');

      const trendLines = trends
        .slice(0, 8)
        .map(
          t =>
            `- id:${t.id} | ${t.name} (${t.stage}, strongest in ${t.region})` +
            `${t.keyGarments?.length ? ` | key pieces: ${t.keyGarments.join(', ')}` : ''}` +
            `${t.keyAccessories?.length ? ` | key accessories: ${t.keyAccessories.join(', ')}` : ''}` +
            `${t.keyColors?.length ? ` | colours: ${t.keyColors.join(', ')}` : ''}` +
            `${t.silhouettes?.length ? ` | cuts: ${t.silhouettes.join(', ')}` : ''}` +
            `${t.entryPiece ? ` | stock entry piece: ${t.entryPiece}` : ''}` +
            `${t.stylingNote ? ` | how it's worn: ${t.stylingNote}` : ''}`
        )
        .join('\n');

      const profileLines: string[] = [];
      if (profile?.wardrobeFocus === 'mens') {
        profileLines.push('They dress in MENSWEAR: wearNote must style menswear, and gapNote must name a menswear piece ("men\'s suede chukka boots", not a skirt).');
      } else if (profile?.wardrobeFocus === 'womens') {
        profileLines.push('They dress in womenswear - keep wearNote and gapNote in that department.');
      }
      if (profile?.archetypes?.length) profileLines.push(`Their style reads as: ${profile.archetypes.join(', ')}.`);
      if (profile?.palette?.length) profileLines.push(`Colours that suit them: ${profile.palette.slice(0, 8).join(', ')}.`);
      if (profile?.avoidRules?.length) {
        profileLines.push(`They usually avoid: ${profile.avoidRules.join(', ')} - a strong preference, not a ban; cross it only openly.`);
      }
      if (locale?.city || locale?.country || typeof locale?.temperatureF === 'number') {
        const where = [locale?.city, locale?.country].filter(Boolean).join(', ') || 'unknown';
        profileLines.push(
          `Where they are: ${where}${typeof locale?.temperatureF === 'number' ? `, ${Math.round(locale.temperatureF)}°F right now` : ''}${locale?.season ? `, local season ${locale.season}` : ''}.`
        );
        if (locale?.scene) profileLines.push(`How people there actually dress: ${locale.scene}`);
        if (locale?.staples?.length) profileLines.push(`Local staples worth naming when they fit: ${locale.staples.slice(0, 8).join(', ')}.`);
        if (locale?.coverage === 'covered') {
          profileLines.push('The street there dresses covered: keep shoulders, chest and legs covered in every suggestion, and re-style any sheer, mini or cropped piece over a full-length base or for indoors/evenings. Say so plainly rather than skipping the trend.');
        } else if (locale?.coverage === 'moderate') {
          profileLines.push('The street there dresses fairly covered: prefer longer hems and sleeves, and suggest a sheer or short piece layered rather than bare.');
        }
      }

      const response = await openai.chat.completions.create({
        model: 'gpt-4o',
        messages: [
          {
            role: 'user',
            content: `You are the stylist behind a personal trend report in a wardrobe app. For each trend below, read this ONE person's real closet and write their personal take - not generic trend copy.

Their closet (use these exact ids):
${closetLines}

${profileLines.length ? `About them:\n${profileLines.join('\n')}\n` : ''}
The trends:
${trendLines}

For EACH trend, return:
- trendId: the trend's id, exactly as given.
- participation: "in" when their closet already carries the trend properly, "partial" when they own a genuine start, "not-yet" when nothing they own carries it. Judge by what each garment actually IS (category, colour, fabric, cut), not by keyword overlap.
- ownedItemIds: the closet ids that genuinely carry this trend. Only ids from the list. Empty for "not-yet".
- wearNote: 1-2 sentences of specific styling advice for THIS person, built from their named pieces ("your olive utility jacket over..."), finished to the shoe and the bag or accessory - a look is not done at the garment. Where they live shapes it: the local fabric, the local shoe, the local dress code. For "not-yet", say how they'd start from whatever they own that comes nearest.
- gapNote: the SINGLE purchase that would most advance them in this trend, as a short phrase - or null. Consider the accessory first (the shoe, the bag, the belt, the scarf) when it is the cheaper, truer way in.

The one unbreakable rule: NEVER suggest buying anything they already own or a near-duplicate of it. Same category in a similar colour or material counts as already owned - someone with a burgundy sweater does not need "a burgundy knit" suggested, whatever the trend's stock entry piece says. When they are "in", prefer gapNote null unless a genuinely different, additive piece would deepen the look.

Other rules:
- Never invent an item, a colour, or a fabric that was not given.
- If a trend crosses something they usually avoid, keep it optional and say the crossing plainly in the wearNote.
- No emoji. Never use "flattering", "must-have", "elevate" or "effortless".

Return ONLY valid JSON:
{ "reports": [{ "trendId": "string", "participation": "in"|"partial"|"not-yet", "ownedItemIds": ["ids"], "wearNote": "string", "gapNote": "string or null" }] }`,
          },
        ],
        max_tokens: 1600,
        response_format: { type: 'json_object' },
      });

      let content = response.choices[0]?.message?.content || '{}';
      content = content.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
      const result = JSON.parse(content);

      const validTrendIds = new Set(trends.map(t => t.id));
      const validItemIds = new Set(closetItems.map(i => i.id));
      const seen = new Set<string>();
      const reports = (Array.isArray(result.reports) ? result.reports : [])
        .filter((r: any) => {
          if (!r?.trendId || !validTrendIds.has(r.trendId) || seen.has(r.trendId)) return false;
          if (!['in', 'partial', 'not-yet'].includes(r.participation)) return false;
          seen.add(r.trendId);
          return true;
        })
        .map((r: any) => ({
          trendId: r.trendId,
          participation: r.participation,
          ownedItemIds: Array.isArray(r.ownedItemIds)
            ? r.ownedItemIds.filter((id: any) => typeof id === 'string' && validItemIds.has(id))
            : [],
          wearNote: String(r.wearNote || '').trim(),
          gapNote: r.gapNote ? String(r.gapNote).trim() : null,
        }));

      if (reports.length === 0) {
        throw new functions.https.HttpsError('internal', 'No usable trend reports came back.');
      }

      console.log(`Personalized trend report: ${reports.length} of ${trends.length} trends`);
      return { success: true, data: { reports } };
    } catch (error: any) {
      if (error instanceof functions.https.HttpsError) throw error;
      console.error('Error personalizing trend report:', error);
      throw new functions.https.HttpsError('internal', error.message);
    }
  });

// ==================== LOCALE STYLE ====================

/** Firestore doc key for a place. */
function localeKey(city: string, region?: string, country?: string): string {
  return [city, region, country]
    .filter(Boolean)
    .join('|')
    .toLowerCase()
    .replace(/[^a-z0-9|]+/g, '-')
    .slice(0, 200);
}

/**
 * The style scene of one place, for personalizing trend delivery: how people
 * there actually dress, and which style capitals' trends read naturally
 * there. Generated once per place and cached in Firestore for two months, so
 * every user in a city shares a single generation - the marginal cost of
 * localization rounds to zero.
 */
export const getLocaleStyle = functions
  .runWith({ memory: '256MB', timeoutSeconds: 60, enforceAppCheck: false })
  .https.onCall(async (data, context) => {
    try {
      const city = String(data?.city || '').trim();
      const region = String(data?.region || '').trim();
      const country = String(data?.country || '').trim();
      if (!city) {
        throw new functions.https.HttpsError('invalid-argument', 'city is required');
      }

      const key = localeKey(city, region, country);
      const ref = db.collection('localeStyles').doc(key);
      const cached = await ref.get();
      if (cached.exists) {
        const doc = cached.data() as any;
        const ageMs = Date.now() - new Date(doc.generatedAt || 0).getTime();
        if (ageMs < 60 * 86_400_000) {
          return { success: true, data: doc };
        }
      }

      const label = [city, region, country].filter(Boolean).join(', ');
      const response = await openai.chat.completions.create({
        model: 'gpt-4o-mini',
        messages: [
          {
            role: 'user',
            content: `Describe the current everyday fashion scene of ${label} for a styling app - how people who live there actually dress day to day, not tourist clichés and not runway.

Return ONLY valid JSON:
{
  "vibes": [3-5 lowercase words/short phrases for the dominant dressing vibe, e.g. "practical", "polished-casual", "outdoorsy"],
  "archetypes": [1-3 of: minimal, polished, relaxed, edgy, classic, bohemian, romantic, sporty],
  "regionAffinities": [1-3 of: ${TREND_CAPITALS.join(', ')} - the style capitals whose current trends would read most naturally on the streets of this place],
  "summary": "one sentence on how people there actually dress"
}

Be honest about ordinary places: a suburb reads as a suburb, not as Paris. If you genuinely don't know this place, generalize from its country and settlement size rather than inventing specifics.`,
          },
        ],
        max_tokens: 300,
        response_format: { type: 'json_object' },
      });

      let content = response.choices[0]?.message?.content || '{}';
      content = content.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
      const result = JSON.parse(content);

      const strings = (v: any, max: number): string[] =>
        Array.isArray(v)
          ? v.filter((s: any) => typeof s === 'string' && s.trim()).map((s: string) => s.trim()).slice(0, max)
          : [];

      const doc = {
        label,
        vibes: strings(result.vibes, 5).map(s => s.toLowerCase()),
        archetypes: strings(result.archetypes, 3).map(s => s.toLowerCase()),
        regionAffinities: strings(result.regionAffinities, 3).filter(r => TREND_CAPITALS.includes(r)),
        summary: String(result.summary || '').trim(),
        generatedAt: new Date().toISOString(),
      };

      await ref.set(doc);
      console.log(`Locale style generated for ${label}: ${doc.vibes.join(', ')}`);
      return { success: true, data: doc };
    } catch (error: any) {
      if (error instanceof functions.https.HttpsError) throw error;
      console.error('Error generating locale style:', error);
      throw new functions.https.HttpsError('internal', error.message);
    }
  });

// ==================== ADMIN ====================

/**
 * The admin allowlist, as Firebase uids.
 *
 * Read from ADMIN_UIDS in functions/.env first, falling back to the legacy
 * runtime config. The Firebase CLI now refuses `functions:config:set` without
 * enabling a deprecated experiment, and functions.config() is removed in 2027,
 * so .env is the path forward - but reading both means an existing runtime
 * config keeps working and a lost .env cannot silently empty the list.
 *
 * An empty result denies everyone. A misconfiguration should lock admins out,
 * never open the door.
 */
function adminUids(): string[] {
  const fromEnv = process.env.ADMIN_UIDS || '';
  const fromConfig = (() => {
    try {
      return functions.config().admin?.uids || '';
    } catch {
      // functions.config() throws rather than returning empty when no runtime
      // config exists at all.
      return '';
    }
  })();

  return `${fromEnv},${fromConfig}`
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
}

/**
 * Whether the caller is an admin.
 *
 * The client needs this to decide whether to show the admin entry at all.
 * It is a convenience, not a security boundary - every admin action
 * re-checks server-side via requireAdmin, because anything the client
 * decides can be lied about.
 */
export const getAdminStatus = functions
  .runWith({ memory: '128MB', timeoutSeconds: 15, enforceAppCheck: false })
  .https.onCall(async (data, context) => {
    const uid = context.auth?.uid;
    if (!uid) return { success: true, data: { isAdmin: false } };

    return { success: true, data: { isAdmin: adminUids().includes(uid) } };
  });

/**
 * Affiliate performance.
 *
 * An important limit, stated here because the UI states it too: this can
 * measure impressions and outbound clicks, and nothing beyond them. Whether a
 * click became an order, survived the return window, and paid out is known
 * only to Sovrn and Rakuten. Those figures arrive through their reports and
 * are recorded via recordAffiliateRevenue - they are never inferred here.
 *
 * `estimatedCommission` on a click doc is a flat-rate guess and is reported
 * as "potential", never as earnings.
 */
export const getAffiliateAnalytics = functions
  .runWith({ memory: '512MB', timeoutSeconds: 60, enforceAppCheck: false })
  .https.onCall(async (data, context) => {
    requireAdmin(context);

    const days = Math.min(180, Math.max(1, Number(data?.days) || 30));
    const since = new Date(Date.now() - days * 86_400_000);

    const [clicksSnap, dailySnap, revenueSnap] = await Promise.all([
      db.collection('affiliateClicks').where('clickedAt', '>=', since).get(),
      db.collection('affiliateDaily').get(),
      db.collection('affiliateRevenue').orderBy('period', 'desc').limit(24).get(),
    ]);

    const bySurface: Record<
      string,
      { clicks: number; clickValue: number; potential: number; impressions: number; impressionValue: number }
    > = {};
    const ensure = (surface: string) => {
      if (!bySurface[surface]) {
        bySurface[surface] = {
          clicks: 0,
          clickValue: 0,
          potential: 0,
          impressions: 0,
          impressionValue: 0,
        };
      }
      return bySurface[surface];
    };

    const byReason: Record<string, { clicks: number; clickValue: number }> = {};
    const byRetailer: Record<string, { clicks: number; clickValue: number }> = {};
    const uniqueUsers = new Set<string>();
    let mockClicks = 0;

    clicksSnap.forEach(doc => {
      const c = doc.data() as any;
      const bucket = ensure(c.surface || 'unknown');
      bucket.clicks += 1;
      bucket.clickValue += Number(c.price) || 0;
      bucket.potential += Number(c.estimatedCommission) || 0;
      if (c.userId) uniqueUsers.add(c.userId);
      if (!c.provider || c.provider === 'mock') mockClicks += 1;

      if (c.reason) {
        const r = (byReason[c.reason] ||= { clicks: 0, clickValue: 0 });
        r.clicks += 1;
        r.clickValue += Number(c.price) || 0;
      }
      if (c.retailer) {
        const r = (byRetailer[c.retailer] ||= { clicks: 0, clickValue: 0 });
        r.clicks += 1;
        r.clickValue += Number(c.price) || 0;
      }
    });

    const sinceDay = since.toISOString().slice(0, 10);
    dailySnap.forEach(doc => {
      const d = doc.data() as any;
      if (!d.day || d.day < sinceDay) return;
      Object.entries(d.impressions || {}).forEach(([surface, count]) => {
        ensure(surface).impressions += Number(count) || 0;
      });
      Object.entries(d.impressionValue || {}).forEach(([surface, value]) => {
        ensure(surface).impressionValue += Number(value) || 0;
      });
    });

    const surfaces = Object.entries(bySurface)
      .map(([surface, v]) => ({
        surface,
        ...v,
        // Null rather than zero when there is no denominator - a rate of 0%
        // and "not measurable yet" are different statements.
        tapThrough: v.impressions > 0 ? v.clicks / v.impressions : null,
      }))
      .sort((a, b) => b.clicks - a.clicks);

    const totals = surfaces.reduce(
      (acc, s) => ({
        clicks: acc.clicks + s.clicks,
        impressions: acc.impressions + s.impressions,
        clickValue: acc.clickValue + s.clickValue,
        potential: acc.potential + s.potential,
      }),
      { clicks: 0, impressions: 0, clickValue: 0, potential: 0 }
    );

    const revenue = revenueSnap.docs.map(d => ({ id: d.id, ...(d.data() as any) }));
    const recordedNet = revenue.reduce((sum, r) => sum + (Number(r.net) || 0), 0);
    const recordedOrders = revenue.reduce((sum, r) => sum + (Number(r.orders) || 0), 0);

    return {
      success: true,
      data: {
        days,
        totals: {
          ...totals,
          uniqueUsers: uniqueUsers.size,
          // Share of clicks that came from the placeholder catalogue. Non-zero
          // means the numbers above are a rehearsal, not a business.
          mockShare: totals.clicks > 0 ? mockClicks / totals.clicks : null,
        },
        surfaces,
        reasons: Object.entries(byReason)
          .map(([reason, v]) => ({ reason, ...v }))
          .sort((a, b) => b.clicks - a.clicks)
          .slice(0, 12),
        retailers: Object.entries(byRetailer)
          .map(([retailer, v]) => ({ retailer, ...v }))
          .sort((a, b) => b.clicks - a.clicks)
          .slice(0, 12),
        revenue,
        // Real, reconciled figures. Everything else on this screen is activity.
        recorded: {
          net: recordedNet,
          orders: recordedOrders,
          conversion: totals.clicks > 0 && recordedOrders > 0 ? recordedOrders / totals.clicks : null,
          revenuePerClick: totals.clicks > 0 && recordedNet > 0 ? recordedNet / totals.clicks : null,
        },
      },
    };
  });

/**
 * Records an actual payout from a network report.
 *
 * This is the only source of truth for money on the affiliate screen. Entered
 * by hand because Sovrn and Rakuten report on their own schedules and in their
 * own formats, and a wrong automated import is worse than a manual one.
 */
export const recordAffiliateRevenue = functions
  .runWith({ memory: '256MB', timeoutSeconds: 30, enforceAppCheck: false })
  .https.onCall(async (data, context) => {
    const uid = requireAdmin(context);

    const { period, network, gross, returns, net, orders, note } = data || {};

    if (!/^\d{4}-\d{2}$/.test(String(period || ''))) {
      throw new functions.https.HttpsError('invalid-argument', 'period must be YYYY-MM.');
    }
    if (!network) {
      throw new functions.https.HttpsError('invalid-argument', 'network is required.');
    }

    const num = (v: any) => (typeof v === 'number' && isFinite(v) ? v : 0);
    const id = `${period}_${String(network).toLowerCase()}`;

    await db.collection('affiliateRevenue').doc(id).set(
      {
        period,
        network,
        gross: num(gross),
        returns: num(returns),
        net: num(net) || num(gross) - num(returns),
        orders: num(orders),
        note: note || null,
        recordedBy: uid,
        recordedAt: admin.firestore.FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    console.log(`recordAffiliateRevenue: ${id} net=${num(net)} by ${uid}`);
    return { success: true, data: { id } };
  });

// ==================== STYLIST APPLICATIONS ====================
//
// Approving a stylist is the one action in this app that grants a user a role
// other people are charged for, so it lives entirely server-side. Nothing on
// the client can write the `stylists` collection.
//
// Admins are identified by an allowlist of uids:
//   firebase functions:config:set admin.uids="uid1,uid2"
//
// A config allowlist rather than custom claims because there will be a handful
// of admins and no self-serve admin signup. If that changes, move to custom
// claims - the check is isolated in requireAdmin() below.

function requireAdmin(context: functions.https.CallableContext): string {
  const uid = context.auth?.uid;
  if (!uid) {
    throw new functions.https.HttpsError('unauthenticated', 'Sign in required.');
  }

  // An empty allowlist denies everyone rather than allowing everyone. A
  // misconfiguration should lock admins out, not let the world in.
  if (!adminUids().includes(uid)) {
    throw new functions.https.HttpsError('permission-denied', 'Admins only.');
  }
  return uid;
}

/**
 * Member activity, for the Admin > Members page.
 *
 * Answers "who signed up and what did they do" without anyone opening the
 * Firebase console: every account from Auth, joined to per-user counts in the
 * collections that record activity and to the presence fields the client
 * writes on users/{uid} (lastActiveAt, lastPlatform, lastAppVersion).
 *
 * Counts use aggregation queries, so cost is one read per user per
 * collection, not one per document. A collection that cannot be counted
 * (missing index, rules change) reports null rather than failing the page.
 * Auth's lastRefreshTime is included because it moves whenever a signed-in
 * app refreshes its token - a better "last opened" signal than
 * lastSignInTime, which only moves on a fresh sign-in.
 *
 * Also the first-visit trail the client writes for an account's first two
 * weeks (src/services/firstVisitTrail.ts): the first time each screen and
 * each step of setting up was reached, and the screen last in front. Passed
 * through as times; the page works out what they mean.
 */
export const getMemberActivity = functions
  .runWith({ memory: '512MB', timeoutSeconds: 120, enforceAppCheck: false })
  .https.onCall(async (_data, context) => {
    requireAdmin(context);

    const users: admin.auth.UserRecord[] = [];
    let pageToken: string | undefined;
    do {
      const page = await admin.auth().listUsers(1000, pageToken);
      users.push(...page.users);
      pageToken = page.pageToken;
    } while (pageToken);

    const COUNTED = ['closetItems', 'outfits', 'wishlistItems', 'affiliateClicks', 'posts'] as const;
    const countFor = async (collection: string, uid: string): Promise<number | null> => {
      try {
        const snap = await db.collection(collection).where('userId', '==', uid).count().get();
        return snap.data().count;
      } catch {
        return null;
      }
    };
    const toMs = (value: any): number | null => {
      if (!value) return null;
      if (typeof value.toMillis === 'function') return value.toMillis();
      const ms = new Date(value).getTime();
      return Number.isFinite(ms) ? ms : null;
    };

    const members: any[] = [];
    // Ten at a time keeps the parallel query count modest for a 1000-user list.
    for (let i = 0; i < users.length; i += 10) {
      const batch = users.slice(i, i + 10);
      const rows = await Promise.all(
        batch.map(async user => {
          const [userDoc, ...counts] = await Promise.all([
            db.collection('users').doc(user.uid).get().then(d => d.data() || {}).catch(() => ({} as any)),
            ...COUNTED.map(c => countFor(c, user.uid)),
          ]);
          const styleProfile = userDoc.styleProfile || userDoc.styleDNA || null;
          const firstSteps: Record<string, number> = {};
          if (userDoc.firstSteps && typeof userDoc.firstSteps === 'object') {
            Object.entries(userDoc.firstSteps as Record<string, any>).forEach(([key, value]) => {
              const at = toMs(value);
              if (at !== null) firstSteps[key] = at;
            });
          }
          return {
            uid: user.uid,
            email: user.email || null,
            displayName: user.displayName || null,
            provider: user.providerData[0]?.providerId || 'password',
            disabled: user.disabled,
            createdAt: toMs(user.metadata.creationTime),
            lastSignInAt: toMs(user.metadata.lastSignInTime),
            lastRefreshAt: toMs(user.metadata.lastRefreshTime),
            lastActiveAt: toMs(userDoc.lastActiveAt),
            lastPlatform: userDoc.lastPlatform || null,
            lastAppVersion: userDoc.lastAppVersion || null,
            firstSteps,
            lastScreen: typeof userDoc.lastScreen === 'string' ? userDoc.lastScreen : null,
            lastScreenAt: toMs(userDoc.lastScreenAt),
            surveyDone: !!styleProfile,
            wardrobeFocus: styleProfile?.wardrobeFocus || null,
            counts: Object.fromEntries(COUNTED.map((c, idx) => [c, counts[idx]])),
          };
        })
      );
      members.push(...rows);
    }
    members.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

    const now = Date.now();
    const day = 24 * 60 * 60 * 1000;
    const lastSeen = (m: any) => Math.max(m.lastActiveAt || 0, m.lastRefreshAt || 0, m.lastSignInAt || 0);
    const summary = {
      total: members.length,
      newLast7Days: members.filter(m => m.createdAt && now - m.createdAt < 7 * day).length,
      newLast30Days: members.filter(m => m.createdAt && now - m.createdAt < 30 * day).length,
      activeLast7Days: members.filter(m => now - lastSeen(m) < 7 * day).length,
      // Came back at least an hour after creating the account.
      returned: members.filter(m => m.createdAt && lastSeen(m) - m.createdAt > 60 * 60 * 1000).length,
      withCloset: members.filter(m => (m.counts.closetItems || 0) > 0).length,
      surveyDone: members.filter(m => m.surveyDone).length,
    };

    return { success: true, data: { generatedAt: now, summary, members } };
  });

export const listStylistApplications = functions
  .runWith({ memory: '256MB', timeoutSeconds: 30, enforceAppCheck: false })
  .https.onCall(async (data, context) => {
    requireAdmin(context);

    const status = data?.status || 'pending';
    const snapshot = await db
      .collection('stylistApplications')
      .where('status', '==', status)
      .get();

    const applications = snapshot.docs
      .map(d => d.data())
      .sort((a: any, b: any) => String(a.submittedAt).localeCompare(String(b.submittedAt)));

    return { applications };
  });

/**
 * Approves or declines an application.
 *
 * On approval this is the ONLY place a `stylists/{uid}` document is created.
 * The record is built from the application rather than from anything the
 * client sends at review time, so an admin cannot be tricked into approving
 * different terms than the ones that were reviewed.
 */
export const reviewStylistApplication = functions
  .runWith({ memory: '256MB', timeoutSeconds: 60, enforceAppCheck: false })
  .https.onCall(async (data, context) => {
    const reviewerUid = requireAdmin(context);

    const { applicationId, decision, reviewNote } = data as {
      applicationId: string;
      decision: 'approve' | 'decline';
      reviewNote?: string;
    };

    if (!applicationId || (decision !== 'approve' && decision !== 'decline')) {
      throw new functions.https.HttpsError(
        'invalid-argument',
        'applicationId and a decision of approve or decline are required.'
      );
    }

    const ref = db.collection('stylistApplications').doc(applicationId);
    const snap = await ref.get();
    if (!snap.exists) {
      throw new functions.https.HttpsError('not-found', 'That application no longer exists.');
    }

    const application = snap.data() as any;

    if (application.status !== 'pending') {
      throw new functions.https.HttpsError(
        'failed-precondition',
        `That application was already ${application.status}.`
      );
    }

    if (decision === 'decline') {
      await ref.update({
        status: 'declined',
        reviewNote: reviewNote || '',
        reviewedAt: new Date().toISOString(),
        reviewedBy: reviewerUid,
      });
      console.log(`Declined stylist application ${applicationId}`);
      return { success: true, decision: 'declined' };
    }

    // Approval. The stylist doc id is the applicant's uid, which is what makes
    // the whole role check work - AccountScreen and StylistDashboard both look
    // up stylists/{their own uid}.
    const PORTFOLIO_IMAGE_URL = /^https?:\/\/\S+\.(jpe?g|png|webp|gif)(\?\S*)?$/i;
    const portfolioUrls: string[] = (
      Array.isArray(application.portfolioUrls) ? application.portfolioUrls : []
    ).filter((url: any) => typeof url === 'string' && url.trim().length > 0);
    const stylistDoc = {
      id: applicationId,
      name: application.fullName || 'Stylist',
      bio: application.bio || '',
      profileImageUrl: application.profileImageUrl || '',
      specialties: Array.isArray(application.specialties) ? application.specialties : [],
      hourlyRate: typeof application.hourlyRate === 'number' ? application.hourlyRate : 0,
      // A new stylist has no history. Seeding a flattering rating would be
      // inventing social proof, and every review count in the app is real.
      rating: 0,
      reviewCount: 0,
      availability: [],
      yearsExperience:
        typeof application.yearsExperience === 'number' ? application.yearsExperience : 0,
      certifications: Array.isArray(application.certifications) ? application.certifications : [],
      // The application asks for "links to work" - Instagram, a portfolio
      // site. Those are pages, not images, and rendering them as image tiles
      // gave every real stylist a row of blank rectangles. Only a URL that
      // points straight at an image file becomes a portfolio tile; the rest
      // are kept as outbound links.
      portfolio: portfolioUrls
        .filter(url => PORTFOLIO_IMAGE_URL.test(url))
        .map((url: string, i: number) => ({
          id: `portfolio-${i + 1}`,
          imageUrl: url,
          title: `Work sample ${i + 1}`,
        })),
      links: portfolioUrls.filter(url => !PORTFOLIO_IMAGE_URL.test(url)),
      sessionTypes: Array.isArray(application.sessionTypes) ? application.sessionTypes : [],
      languages: Array.isArray(application.languages) ? application.languages : [],
      location: application.location || '',
      // Verified means a human reviewed and accepted them, which is exactly
      // what just happened.
      isVerified: true,
      createdAt: admin.firestore.Timestamp.now(),
    };

    const batch = db.batch();
    batch.set(db.collection('stylists').doc(applicationId), stylistDoc);
    batch.update(ref, {
      status: 'approved',
      reviewNote: reviewNote || '',
      reviewedAt: new Date().toISOString(),
      reviewedBy: reviewerUid,
    });
    await batch.commit();

    // Told in-app rather than by email: there is no transactional email
    // provider wired up, and a notification is something this app can actually
    // deliver today.
    // Field names match the client's Notification interface (`message`,
    // `isRead`) - the first version wrote `body`/`read` and the one real
    // notification an approved stylist ever received never rendered.
    await db.collection('notifications').add({
      userId: applicationId,
      type: 'system',
      title: "You're approved as a 33 Trends stylist",
      message: 'Your stylist tools are now available from your account. Set your availability to start taking bookings.',
      isRead: false,
      createdAt: admin.firestore.Timestamp.now(),
    });

    console.log(`Approved stylist application ${applicationId}`);
    return { success: true, decision: 'approved' };
  });

// ==================== STYLIST RATING AGGREGATION ====================

/**
 * Keeps stylists/{id}.rating and .reviewCount equal to the real reviews.
 *
 * Clients cannot write stylist docs (rules: write false), and nothing else
 * maintained these fields, so an approved stylist showed "New - 0 reviews"
 * forever, directly above a populated review list. Recomputed from the
 * reviews collection on every write rather than incremented, so an edited or
 * deleted review can never leave the numbers drifting.
 */
export const aggregateStylistReviews = functions.firestore
  .document('reviews/{reviewId}')
  .onWrite(async change => {
    const stylistIds = new Set<string>();
    const before = change.before.exists ? (change.before.data() as any) : null;
    const after = change.after.exists ? (change.after.data() as any) : null;
    if (before?.stylistId) stylistIds.add(before.stylistId);
    if (after?.stylistId) stylistIds.add(after.stylistId);

    for (const stylistId of stylistIds) {
      const stylistRef = db.collection('stylists').doc(stylistId);
      const stylistSnap = await stylistRef.get();
      if (!stylistSnap.exists) continue;

      const reviewsSnap = await db.collection('reviews').where('stylistId', '==', stylistId).get();
      const ratings = reviewsSnap.docs
        .map(d => (d.data() as any).rating)
        .filter((r: any) => typeof r === 'number' && r > 0);
      const average = ratings.length
        ? ratings.reduce((sum: number, r: number) => sum + r, 0) / ratings.length
        : 0;

      await stylistRef.update({
        rating: Math.round(average * 10) / 10,
        reviewCount: ratings.length,
      });
    }
    return null;
  });

// ==================== CHALLENGE SEEDING ====================

/**
 * The pool challenges rotate through.
 *
 * Editorial content, so it lives in code rather than a database - these get
 * reviewed and reworded like copy, not managed like records. Add to the end;
 * the rotation cursor handles the rest.
 */
const CHALLENGE_POOL = [
  {
    slug: 'one-piece-five-ways',
    title: 'One piece, five ways',
    type: 'weekly',
    hashtags: ['onepiecefiveways', 'versatility'],
    description:
      'Pick the hardest-working item in your closet and show five genuinely different outfits built around it. Bonus points if two of them are for completely different occasions.',
    rules: [
      'Every look must include the same single piece',
      'Five distinct outfits, not five angles of one',
      'Say which piece you chose and why',
    ],
  },
  {
    slug: 'shop-your-closet',
    title: 'Shop your own closet',
    type: 'weekly',
    hashtags: ['shopyourcloset', 'rediscovery'],
    description:
      'Build an outfit entirely from pieces you have not worn in the last three months. The ones you forgot you owned are usually the most interesting.',
    rules: [
      'Nothing worn in the last 3 months',
      'At least three pieces',
      'Tell us why it fell out of rotation',
    ],
  },
  {
    slug: 'nothing-but-neutrals',
    title: 'Nothing but neutrals',
    type: 'weekly',
    hashtags: ['nothingbutneutrals', 'colour'],
    description:
      'Cream, camel, charcoal, bone. Prove a restricted palette is a discipline rather than a limitation - texture and silhouette have to do all the work.',
    rules: ['Neutrals only', 'No accent colours', 'Texture is your friend'],
  },
  {
    slug: 'lowest-cost-per-wear',
    title: 'Your lowest cost-per-wear',
    type: 'monthly',
    hashtags: ['costperwear', 'value'],
    description:
      'An outfit made only from the pieces you wear most. Share the cost-per-wear if you have it - the best answers here are usually the oldest things you own.',
    rules: ['Only your most-worn pieces', 'Share the cost-per-wear if you track it'],
  },
  {
    slug: 'one-colour-head-to-toe',
    title: 'One colour, head to toe',
    type: 'weekly',
    hashtags: ['monochrome', 'colour'],
    description:
      'Commit to one colour for the whole outfit. The trick is varying the shade and texture so it reads considered rather than uniform.',
    rules: ['A single colour family', 'Vary the shade and texture', 'Neutrals count as a colour'],
  },
  {
    slug: 'secondhand-only',
    title: 'Secondhand only',
    type: 'monthly',
    hashtags: ['secondhand', 'sustainability'],
    description:
      'An outfit where nothing was bought new. Tell us where you found the best piece - half the pleasure is in the hunt.',
    rules: ['Nothing bought new', 'Name where you found it'],
  },
  {
    slug: 'dress-for-the-weather',
    title: 'Dress for the actual weather',
    type: 'daily',
    hashtags: ['dressfortheweather', 'practical'],
    description:
      'No styling for an imaginary climate. Whatever it is doing outside your window right now - dress for that, and make it look good anyway.',
    rules: ['Must suit the real weather where you are today', 'Say what it is doing outside'],
  },
  {
    slug: 'carry-on-only',
    title: 'Carry-on only',
    type: 'monthly',
    hashtags: ['carryononly', 'travel'],
    description:
      'Nine pieces, seven days, one bag. Show the pieces and how they recombine - this is the closest thing styling has to a puzzle.',
    rules: ['Nine pieces maximum', 'Show at least five outfits from them'],
  },
  {
    slug: 'oldest-thing-you-own',
    title: 'The oldest thing you own',
    type: 'weekly',
    hashtags: ['oldestthingyouown', 'longevity'],
    description:
      'Build a look around the piece you have had longest. Anything that survived that many wardrobe clear-outs has earned its place.',
    rules: ['Feature your longest-owned piece', 'Tell us how long you have had it'],
  },
  {
    slug: 'texture-over-pattern',
    title: 'Texture over pattern',
    type: 'weekly',
    hashtags: ['textureoverpattern', 'craft'],
    description:
      'Knit, suede, denim, silk, corduroy. Make an outfit interesting without a single print in it.',
    rules: ['No prints of any kind', 'At least three different textures'],
  },
];

const CHALLENGE_DURATION_DAYS = 14;
/** Overlapping runs, so there is always something mid-flight and something new. */
const TARGET_ACTIVE = 2;
const TARGET_UPCOMING = 1;

/**
 * Keeps the Challenges screen populated: retires what has ended, promotes what
 * has started, and opens new ones from the pool when the count runs short.
 *
 * Field names here MUST match the Challenge interface in
 * src/services/challengeService.ts - startDate/endDate/participants/entries,
 * not the startsAt/endsAt shape an earlier version of this function wrote.
 * getChallenges() orders by `startDate`, and Firestore silently omits any
 * document missing the field it is ordered by, so a mismatch does not error:
 * the documents simply never come back. `type` is likewise required rather
 * than optional, because the Challenges screen calls type.toUpperCase()
 * unguarded and would crash on a document without it.
 *
 * Idempotent and safe to run repeatedly: it only creates when below target.
 */
async function rotateChallengesNow(): Promise<{
  retired: number;
  promoted: number;
  created: number;
  repaired: number;
}> {
  const now = new Date();
  const nowIso = now.toISOString();
  const collection = db.collection('challenges');

  // Remove anything written in the old, unreadable shape. Those documents can
  // never be returned by getChallenges(), so leaving them would both hide them
  // from users and block new ones being created for the same slug.
  let repaired = 0;
  const all = await collection.get();
  for (const doc of all.docs) {
    const data = doc.data() as any;
    if (!data.startDate || !data.type) {
      await doc.ref.delete();
      repaired++;
    } else if (data.prize) {
      // Earlier seeds promised "Featured on the community feed". Nothing picks
      // or features a winner, so the promise comes off existing challenges too.
      await doc.ref.update({ prize: admin.firestore.FieldValue.delete() });
    }
  }

  const live = await collection.where('status', 'in', ['active', 'upcoming']).get();
  let retired = 0;
  let promoted = 0;

  for (const doc of live.docs) {
    const data = doc.data() as any;
    if (data.endDate && data.endDate < nowIso) {
      await doc.ref.update({ status: 'completed' });
      retired++;
    } else if (data.status === 'upcoming' && data.startDate && data.startDate <= nowIso) {
      await doc.ref.update({ status: 'active' });
      promoted++;
    }
  }

  const stillLive = await collection.where('status', 'in', ['active', 'upcoming']).get();
  const activeCount = stillLive.docs.filter(d => (d.data() as any).status === 'active').length;
  const upcomingCount = stillLive.docs.filter(d => (d.data() as any).status === 'upcoming').length;

  const activeNeeded = Math.max(0, TARGET_ACTIVE - activeCount);
  const needed = activeNeeded + Math.max(0, TARGET_UPCOMING - upcomingCount);
  if (needed === 0) {
    return { retired, promoted, created: 0, repaired };
  }

  // Cursor into the pool so challenges cycle rather than repeating. Stored
  // rather than derived, so adding to the pool never replays old ones.
  const cursorRef = db.collection('challengeRotation').doc('state');
  const cursorDoc = await cursorRef.get();
  let cursor = cursorDoc.exists ? (cursorDoc.data() as any).cursor || 0 : 0;

  // Never re-open something already running.
  const liveSlugs = new Set(stillLive.docs.map(d => (d.data() as any).slug).filter(Boolean));

  let created = 0;
  for (let attempt = 0; attempt < CHALLENGE_POOL.length && created < needed; attempt++) {
    const template = CHALLENGE_POOL[cursor % CHALLENGE_POOL.length];
    cursor++;
    if (liveSlugs.has(template.slug)) continue;

    const startOffset = created < activeNeeded ? 0 : 7;
    const startDate = new Date(now);
    startDate.setDate(startDate.getDate() + startOffset);
    const endDate = new Date(startDate);
    endDate.setDate(endDate.getDate() + CHALLENGE_DURATION_DAYS);

    // Id carries the start date so the same theme can run again months later
    // without colliding with its previous outing.
    const id = template.slug + '-' + startDate.toISOString().slice(0, 10);

    await collection.doc(id).set({
      slug: template.slug,
      title: template.title,
      description: template.description,
      type: template.type,
      status: startOffset === 0 ? 'active' : 'upcoming',
      startDate: startDate.toISOString(),
      endDate: endDate.toISOString(),
      participants: 0,
      entries: 0,
      rules: template.rules,
      hashtags: template.hashtags,
      createdBy: 'styled',
      createdAt: admin.firestore.Timestamp.now(),
    });

    liveSlugs.add(template.slug);
    created++;
  }

  await cursorRef.set({ cursor, updatedAt: admin.firestore.Timestamp.now() });
  return { retired, promoted, created, repaired };
}

/**
 * Runs daily. Cheap - it usually does nothing but a couple of reads.
 *
 * Daily rather than weekly because the transitions it handles are date-based:
 * a challenge that ends on Tuesday should not still be listed as active on
 * Wednesday just because the scheduler runs on Sundays.
 */
export const rotateChallenges = functions
  .runWith({ memory: '256MB', timeoutSeconds: 120 })
  .pubsub.schedule('every 24 hours')
  .timeZone('America/Chicago')
  .onRun(async () => {
    const result = await rotateChallengesNow();
    console.log(
      `Challenge rotation: ${result.repaired} malformed removed, ${result.retired} retired, ${result.promoted} promoted, ${result.created} created`
    );
    return null;
  });

/**
 * Manual trigger for the same logic, so the board can be filled immediately
 * rather than waiting for the first scheduled run.
 */
export const seedChallenges = functions
  .runWith({ memory: '256MB', timeoutSeconds: 120, enforceAppCheck: false })
  .https.onCall(async () => {
    const result = await rotateChallengesNow();
    console.log(
      `Manual challenge seed: ${result.repaired} malformed removed, ${result.retired} retired, ${result.promoted} promoted, ${result.created} created`
    );
    return { success: true, ...result };
  });

// ==================== ACCOUNT DELETION ====================

/**
 * Collections holding user-owned documents, keyed by the field that identifies
 * the owner.
 *
 * Deliberately explicit rather than discovered at runtime: a wildcard sweep
 * over every collection would be one rename away from deleting data it should
 * not touch, and this is the one operation with no undo.
 */
const USER_OWNED_COLLECTIONS: Array<{ name: string; field: string }> = [
  { name: 'closetItems', field: 'userId' },
  { name: 'outfits', field: 'userId' },
  { name: 'plannedOutfits', field: 'userId' },
  { name: 'packingLists', field: 'userId' },
  { name: 'resaleValuations', field: 'userId' },
  { name: 'wishlistItems', field: 'userId' },
  { name: 'favoriteLooks', field: 'userId' },
  { name: 'shoppingListItems', field: 'userId' },
  { name: 'affiliateClicks', field: 'userId' },
  { name: 'chatMessages', field: 'userId' },
  { name: 'notifications', field: 'userId' },
  { name: 'posts', field: 'userId' },
  { name: 'postComments', field: 'userId' },
  { name: 'postLikes', field: 'userId' },
  { name: 'savedPosts', field: 'userId' },
  { name: 'postCollections', field: 'userId' },
  { name: 'userInteractions', field: 'userId' },
  { name: 'groupMembers', field: 'userId' },
  { name: 'eventAttendees', field: 'userId' },
  { name: 'challengeEntries', field: 'userId' },
  { name: 'challengeParticipants', field: 'userId' },
  { name: 'challengeVotes', field: 'userId' },
  { name: 'stylistBookings', field: 'userId' },
  { name: 'sessionNotes', field: 'userId' },
  { name: 'sessionPhotos', field: 'userId' },
  { name: 'sessionDeliverables', field: 'userId' },
  { name: 'sessionRecommendations', field: 'userId' },
  { name: 'reviews', field: 'userId' },
  { name: 'paymentMethods', field: 'userId' },
  { name: 'pendingReceiptImports', field: 'userId' },
  { name: 'styleEdits', field: 'userId' },
  { name: 'closetShares', field: 'ownerId' },
  { name: 'closetShares', field: 'viewerId' },
];

/** Documents whose id IS the uid. */
const USER_KEYED_DOCS = [
  'users',
  'userProfiles',
  'userSettings',
  'subscriptions',
  'notificationSettings',
  'feedPreferences',
  'stylistSchedules',
  'userReceiptInbox',
];

async function deleteQueryBatch(collectionName: string, field: string, uid: string): Promise<number> {
  let deleted = 0;
  // Batched in pages so a user with thousands of closet items cannot exceed
  // Firestore's 500-writes-per-batch limit or the function's memory.
  for (;;) {
    const snapshot = await db.collection(collectionName).where(field, '==', uid).limit(400).get();
    if (snapshot.empty) break;

    const batch = db.batch();
    snapshot.docs.forEach(doc => batch.delete(doc.ref));
    await batch.commit();
    deleted += snapshot.size;

    if (snapshot.size < 400) break;
  }
  return deleted;
}

/**
 * Erases a user's data when their auth account is deleted.
 *
 * Runs as an auth trigger rather than from the client on purpose: deletion has
 * to complete even if the app is closed the instant after the user taps
 * confirm, and a client-side cascade would leave orphaned data behind on every
 * interrupted run. It is also the difference between satisfying the letter of
 * Apple's account-deletion requirement and actually honouring a GDPR/CCPA
 * erasure request.
 *
 * Failures are logged per collection rather than aborting: one failed
 * collection must not strand the remaining thirty.
 */
export const onUserDeleted = functions.auth.user().onDelete(async user => {
  const uid = user.uid;
  console.log(`Erasing data for deleted user ${uid}`);

  let totalDeleted = 0;

  for (const { name, field } of USER_OWNED_COLLECTIONS) {
    try {
      const count = await deleteQueryBatch(name, field, uid);
      totalDeleted += count;
      if (count > 0) console.log(`  ${name}.${field}: ${count}`);
    } catch (error) {
      console.error(`  Failed clearing ${name}.${field}`, error);
    }
  }

  for (const name of USER_KEYED_DOCS) {
    try {
      await db.collection(name).doc(uid).delete();
    } catch (error) {
      console.error(`  Failed deleting ${name}/${uid}`, error);
    }
  }

  // The inbox token is keyed by the token, not the uid, so it needs a lookup
  // rather than a direct delete - otherwise a forwarded receipt could still
  // resolve to a user who no longer exists.
  try {
    const tokens = await db.collection('receiptInboxTokens').where('userId', '==', uid).get();
    await Promise.all(tokens.docs.map(d => d.ref.delete()));
  } catch (error) {
    console.error('  Failed clearing receipt inbox tokens', error);
  }

  // Everything the user uploaded: closet photos, selfies, body shots, receipts,
  // try-on renders. Storage is not covered by Firestore deletion.
  try {
    await admin.storage().bucket().deleteFiles({ prefix: `images/${uid}/` });
    await admin.storage().bucket().deleteFiles({ prefix: `${uid}/` });
  } catch (error) {
    console.error('  Failed clearing Storage files', error);
  }

  console.log(`Erased ${totalDeleted} documents for ${uid}`);
});

// ==================== E-RECEIPT FORWARDING ====================
//
// Users forward order-confirmation emails to a personal address and the
// clothing lines land in their closet. This is the inbound-email webhook.
//
// Setup (Mailgun is the recommended provider - its route forwarding posts
// application/x-www-form-urlencoded, which Firebase parses natively; SendGrid
// Inbound Parse posts multipart/form-data and would need a busboy parser
// added here first):
//
//   1. Point an MX record for a subdomain (e.g. inbox.thirtythreetrends.com) at Mailgun.
//   2. firebase functions:config:set mailgun.signing_key="..."
//   3. Create a Mailgun route matching  match_recipient(".*@inbox.thirtythreetrends.com")
//      with action  forward("https://<region>-<project>.cloudfunctions.net/receiptInbox")
//   4. Deploy: firebase deploy --only functions:receiptInbox
//
// The recipient address carries the user's token: receipts+<token>@inbox...
// Tokens live in receiptInboxTokens/{token} and are minted per user by the app.

/**
 * Verifies Mailgun's HMAC signature.
 *
 * Without this the endpoint is an open door: anyone who learns the URL could
 * post arbitrary "receipts" into any user's closet. Returns false when no
 * signing key is configured rather than defaulting open.
 */
function verifyMailgunSignature(timestamp: string, token: string, signature: string): boolean {
  const signingKey = functions.config().mailgun?.signing_key;
  if (!signingKey || !timestamp || !token || !signature) return false;

  // Reject anything older than 5 minutes so a captured request cannot be replayed.
  const age = Math.abs(Date.now() / 1000 - Number(timestamp));
  if (!isFinite(age) || age > 300) return false;

  const expected = crypto
    .createHmac('sha256', signingKey)
    .update(timestamp + token)
    .digest('hex');

  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Pulls the inbox token out of a `receipts+<token>@host` recipient address. */
function extractInboxToken(recipient: string): string | null {
  const match = (recipient || '').match(/\+([A-Za-z0-9_-]{8,})@/);
  return match ? match[1] : null;
}

export const receiptInbox = functions
  .runWith({ memory: '1GB', timeoutSeconds: 120 })
  .https.onRequest(async (req, res) => {
    if (req.method !== 'POST') {
      res.status(405).send('Method not allowed');
      return;
    }

    try {
      const body: any = req.body || {};

      if (!verifyMailgunSignature(body.timestamp, body.token, body.signature)) {
        console.warn('Rejected receipt inbox POST with an invalid signature');
        // 406 tells Mailgun not to retry a request that will never be accepted.
        res.status(406).send('Invalid signature');
        return;
      }

      const recipient: string = body.recipient || body.To || body.to || '';
      const inboxToken = extractInboxToken(recipient);
      if (!inboxToken) {
        console.warn('Receipt inbox POST with no token in recipient:', recipient);
        res.status(406).send('No inbox token');
        return;
      }

      const tokenDoc = await db.collection('receiptInboxTokens').doc(inboxToken).get();
      if (!tokenDoc.exists) {
        console.warn('Receipt inbox POST for unknown token');
        res.status(406).send('Unknown inbox');
        return;
      }
      const userId = (tokenDoc.data() as any).userId as string;

      const subject: string = body.subject || body.Subject || '';
      const emailText: string = body['body-plain'] || body.text || body['stripped-text'] || '';

      if (!emailText.trim()) {
        res.status(200).send('Nothing to parse');
        return;
      }

      const response = await openai.chat.completions.create({
        model: 'gpt-4o',
        messages: [
          {
            role: 'user',
            content: `Read this order-confirmation email and extract only the clothing, footwear and accessory lines that were purchased.

Subject: ${subject}

${emailText.slice(0, 12000)}

Rules:
- Ignore shipping, tax, discounts, totals, loyalty points and marketing copy.
- Never invent a line that is not in the email. If nothing was purchased, return an empty items array.
- If a field is absent, use null. Do not guess a brand or colour.
- category must be one of: tops, bottoms, dresses, outerwear, shoes, accessories, bags.
- confidence: "high" only when the line is unambiguous.

Return ONLY valid JSON:
{
  "retailer": "store name or null",
  "purchaseDate": "YYYY-MM-DD or null",
  "items": [{ "description": "as written", "category": "category", "brand": "brand or null", "color": "colour or null", "price": number or null, "confidence": "high"|"medium"|"low" }]
}`,
          },
        ],
        max_tokens: 1200,
        response_format: { type: 'json_object' },
      });

      let content = response.choices[0]?.message?.content || '{}';
      content = content.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
      const parsed = JSON.parse(content);

      const validCategories = ['tops', 'bottoms', 'dresses', 'outerwear', 'shoes', 'accessories', 'bags'];
      const items = (Array.isArray(parsed.items) ? parsed.items : [])
        .filter((i: any) => i?.description && validCategories.includes(i.category))
        .map((i: any) => ({
          description: i.description,
          category: i.category,
          brand: i.brand || null,
          color: i.color || null,
          price: typeof i.price === 'number' ? i.price : null,
          confidence: ['high', 'medium', 'low'].includes(i.confidence) ? i.confidence : 'low',
        }));

      if (items.length === 0) {
        console.log('Receipt email had no apparel lines');
        res.status(200).send('No apparel lines');
        return;
      }

      // Staged, never written straight into the closet: an email the user did
      // not expect should not silently add items they have to hunt down later.
      await db.collection('pendingReceiptImports').add({
        userId,
        retailer: parsed.retailer || null,
        purchaseDate: parsed.purchaseDate || null,
        subject,
        items,
        source: 'email',
        status: 'pending',
        createdAt: admin.firestore.Timestamp.now(),
      });

      console.log(`Staged ${items.length} apparel lines from forwarded email for ${userId}`);
      res.status(200).send('OK');
    } catch (error: any) {
      console.error('Error handling receipt inbox POST:', error);
      // 500 so the provider retries - a transient model or Firestore failure
      // should not silently drop the user's receipt.
      res.status(500).send('Error');
    }
  });

// ==================== STYLE EDITS ====================

/**
 * Drafts a set of looks from a client's real closet for a stylist to review.
 *
 * This is the engine behind Edits - the answer to Indyx's Lookbooks. The
 * difference is where the work starts: a stylist there builds every look from
 * scratch, which is why it costs $110-150 and takes days. Here the model does
 * the first pass and the stylist edits, so the human spends their time on
 * judgement rather than assembly.
 *
 * The model never sees a price and is told not to suggest purchases inside a
 * look - an Edit is explicitly about what the client already owns. Anything
 * genuinely missing goes in `gaps`, separately and visibly.
 */
export const draftStyleEdit = functions
  .runWith({ memory: '1GB', timeoutSeconds: 300, enforceAppCheck: false })
  .https.onCall(async (data, context) => {
    try {
      const {
        focus,
        brief,
        lookCount = 10,
        closetItems = [],
        styleProfile,
      }: {
        focus: string;
        brief?: string;
        lookCount: number;
        closetItems: PackingClosetItem[];
        styleProfile?: StoreCheckProfileContext;
      } = data;

      if (!focus) {
        throw new functions.https.HttpsError('invalid-argument', 'focus is required');
      }
      if (closetItems.length < 4) {
        throw new functions.https.HttpsError(
          'failed-precondition',
          'An Edit needs at least a few closet items to work with.'
        );
      }

      const profileLines: string[] = [];
      if (styleProfile?.colorSeason) profileLines.push(`Color season: ${styleProfile.colorSeason}.`);
      if (styleProfile?.recommendedColors?.length) {
        profileLines.push(`Colors that work for them: ${styleProfile.recommendedColors.join(', ')}.`);
      }
      if (styleProfile?.bodyType) profileLines.push(`Body/fit type: ${styleProfile.bodyType}.`);
      if (styleProfile?.bodyRecommendedSilhouettes?.length) {
        profileLines.push(`Silhouettes that suit them: ${styleProfile.bodyRecommendedSilhouettes.join(', ')}.`);
      }
      if (styleProfile?.styleArchetypes?.length) {
        profileLines.push(`Style archetypes: ${styleProfile.styleArchetypes.join(', ')}.`);
      }
      if (styleProfile?.avoidRules?.length) {
        profileLines.push(`They usually avoid: ${styleProfile.avoidRules.join(', ')}. Respect this by default; cross it only when a genuinely current trend gives a real reason, stated plainly.`);
      }
      const departmentRule = departmentLine(styleProfile?.wardrobeFocus);
      if (departmentRule) profileLines.push(departmentRule);

      const closetLines = closetItems
        .map(i =>
          `- ${i.id} | ${i.color} ${i.subcategory || i.category} | category: ${i.category}` +
          `${i.style ? ` | style: ${i.style}` : ''}${i.fabricTexture ? ` | fabric: ${i.fabricTexture}` : ''}`
        )
        .join('\n');

      const response = await openai.chat.completions.create({
        model: 'gpt-4o',
        messages: [
          {
            role: 'user',
            content: `You are a personal stylist drafting an Edit - a set of finished looks built entirely from one client's existing wardrobe. A human stylist will review and adjust your draft before it reaches the client, so be specific and opinionated rather than safe.

The focus of this Edit: ${focus}.
${brief ? `What the client asked for, in their words: "${brief}"` : ''}
${profileLines.length ? `\nAbout them:\n${profileLines.join('\n')}` : ''}

Their closet (use these exact ids):
${closetLines}

Build ${lookCount} distinct looks.

Rules:
- Only use item ids from the list above. Never invent an item.
- Each look needs at least a top and a bottom, or a dress. Add outerwear, shoes and accessories where they genuinely improve it.
- Reuse pieces across looks - that is the point of an Edit, and a wardrobe that works hard is the outcome the client is paying for.
- Every look must be genuinely different. Do not produce two looks that differ only by an accessory.
- rationale: 1-2 sentences on why this works - name the specific reason (proportion, colour relationship, texture contrast, occasion fit). Never use the word "flattering". Never pad with compliments.
- title: a short evocative name, 2-4 words, no emoji.
- Do NOT suggest buying anything inside a look. If something is genuinely missing across the whole Edit, put it in gaps.
- stylistNote: one paragraph to the client about the through-line of this Edit - what you saw in their wardrobe and how you approached it.

Return ONLY valid JSON:
{
  "looks": [{ "title": "string", "itemIds": ["ids"], "occasion": "short label", "rationale": "1-2 sentences" }],
  "gaps": [{ "category": "tops|bottoms|dresses|outerwear|shoes|accessories|bags", "description": "what's missing", "whyNeeded": "1 sentence" }],
  "stylistNote": "one paragraph"
}`,
          },
        ],
        max_tokens: 3000,
        response_format: { type: 'json_object' },
      });

      let content = response.choices[0]?.message?.content || '{}';
      content = content.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
      const result = JSON.parse(content);

      const validIds = new Set(closetItems.map(i => i.id));
      const looks = (Array.isArray(result.looks) ? result.looks : [])
        .map((look: any, index: number) => ({
          id: `look-${index + 1}`,
          title: look?.title || `Look ${index + 1}`,
          itemIds: Array.isArray(look?.itemIds) ? look.itemIds.filter((id: string) => validIds.has(id)) : [],
          occasion: look?.occasion || '',
          rationale: look?.rationale || '',
        }))
        // A look that lost most of its pieces to id validation is not a look.
        .filter((look: any) => look.itemIds.length >= 2);

      if (looks.length === 0) {
        throw new functions.https.HttpsError('internal', 'The draft produced no usable looks.');
      }

      console.log(`Drafted Edit: ${looks.length} looks from ${closetItems.length} closet items`);

      return {
        success: true,
        data: {
          looks,
          gaps: Array.isArray(result.gaps) ? result.gaps : [],
          stylistNote: result.stylistNote || '',
        },
      };
    } catch (error: any) {
      if (error instanceof functions.https.HttpsError) throw error;
      console.error('Error drafting style edit:', error);
      throw new functions.https.HttpsError('internal', error.message);
    }
  });

// ==================== RECEIPT IMPORT ====================

/**
 * Reads a purchase receipt and returns the clothing lines on it, so a new
 * wardrobe can be populated from what someone actually bought instead of
 * photographing every garment one at a time.
 */
export const parseReceipt = functions
  .runWith({ memory: '1GB', timeoutSeconds: 120, enforceAppCheck: false })
  .https.onCall(async (data, context) => {
    try {
      const { imageUrl }: { imageUrl: string } = data;
      if (!imageUrl) {
        throw new functions.https.HttpsError('invalid-argument', 'imageUrl is required');
      }

      const response = await openai.chat.completions.create({
        model: 'gpt-4o',
        messages: [
          {
            role: 'user',
            content: [
              {
                type: 'text',
                text: `Read this purchase receipt and extract only the clothing, footwear and accessory lines.

Rules:
- Ignore tax, shipping, discounts, totals, loyalty points and any non-apparel line.
- Never invent a line that is not printed on the receipt. If you cannot read it, leave it out.
- If a field is not printed, use null. Do not guess a brand or colour that is not there.
- category must be one of: tops, bottoms, dresses, outerwear, shoes, accessories, bags.
- purchaseDate: ISO YYYY-MM-DD if a date is printed, otherwise null.
- confidence: "high" only when the line is clearly legible and unambiguous.

Return ONLY valid JSON:
{
  "retailer": "store name or null",
  "purchaseDate": "YYYY-MM-DD or null",
  "items": [{ "description": "as printed", "category": "category", "brand": "brand or null", "color": "colour or null", "price": number or null, "confidence": "high"|"medium"|"low" }]
}`,
              },
              { type: 'image_url', image_url: { url: imageUrl } },
            ],
          },
        ],
        max_tokens: 1200,
        response_format: { type: 'json_object' },
      });

      let content = response.choices[0]?.message?.content || '{}';
      content = content.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
      const result = JSON.parse(content);

      const validCategories = ['tops', 'bottoms', 'dresses', 'outerwear', 'shoes', 'accessories', 'bags'];
      const items = (Array.isArray(result.items) ? result.items : [])
        .filter((i: any) => i?.description && validCategories.includes(i.category))
        .map((i: any) => ({
          description: i.description,
          category: i.category,
          brand: i.brand || null,
          color: i.color || null,
          price: typeof i.price === 'number' ? i.price : null,
          confidence: ['high', 'medium', 'low'].includes(i.confidence) ? i.confidence : 'low',
        }));

      console.log(`Parsed receipt: ${items.length} apparel lines from ${result.retailer || 'unknown retailer'}`);

      return {
        success: true,
        data: {
          retailer: result.retailer || null,
          purchaseDate: result.purchaseDate || null,
          items,
        },
      };
    } catch (error: any) {
      if (error instanceof functions.https.HttpsError) throw error;
      console.error('Error parsing receipt:', error);
      throw new functions.https.HttpsError('internal', error.message);
    }
  });

// ==================== TRIP PACKING ====================

interface PackingClosetItem {
  id: string;
  category: string;
  subcategory?: string;
  color: string;
  seasons?: string[];
  style?: string;
  fabricTexture?: string;
}

interface PackingForecastDay {
  date: string;
  high: number;
  low: number;
  condition: string;
  precipitationChance: number;
}

/**
 * Builds a packing list as a coverage problem: the fewest pieces from the
 * user's real closet that still dress every day of the trip against the real
 * destination forecast.
 *
 * The model selects item ids and explains each choice; it is explicitly told
 * not to count outfit combinations, because that arithmetic is done
 * deterministically on the client from the ids it returns.
 */
export const generatePackingList = functions
  .runWith({ memory: '1GB', timeoutSeconds: 120, enforceAppCheck: false })
  .https.onCall(async (data, context) => {
    try {
      const {
        destination,
        tripType,
        startDate,
        endDate,
        forecast = [],
        closetItems = [],
        styleProfile,
        notes,
      }: {
        destination: string;
        tripType: string;
        startDate: string;
        endDate: string;
        forecast: PackingForecastDay[];
        closetItems: PackingClosetItem[];
        styleProfile?: StoreCheckProfileContext;
        notes?: string;
      } = data;

      if (!destination || !startDate || !endDate) {
        throw new functions.https.HttpsError('invalid-argument', 'destination, startDate and endDate are required');
      }
      if (closetItems.length === 0) {
        throw new functions.https.HttpsError(
          'failed-precondition',
          'Add a few items to your closet first - a packing list is built from what you already own.'
        );
      }

      const dayCount = forecast.length || 1;
      const highs = forecast.map(d => d.high);
      const lows = forecast.map(d => d.low);
      const tempLine =
        forecast.length > 0
          ? `Forecast at the destination: ${Math.min(...lows)}-${Math.max(...highs)}°F across ${dayCount} day(s). Day by day: ${forecast
              .map(d => `${d.date} ${d.low}-${d.high}°F ${d.condition}${d.precipitationChance >= 40 ? ` (${d.precipitationChance}% rain)` : ''}`)
              .join('; ')}.`
          : 'No forecast available - pack for mild, variable conditions.';

      const profileLines: string[] = [];
      if (styleProfile?.colorSeason) {
        profileLines.push(`Color season: ${styleProfile.colorSeason}.`);
      }
      if (styleProfile?.bodyType) {
        profileLines.push(`Body/fit type: ${styleProfile.bodyType}.`);
      }
      if (styleProfile?.styleArchetypes?.length) {
        profileLines.push(`Style archetypes: ${styleProfile.styleArchetypes.join(', ')}.`);
      }
      if (styleProfile?.avoidRules?.length) {
        profileLines.push(`They usually avoid: ${styleProfile.avoidRules.join(', ')}. Respect this by default; cross it only when a genuinely current trend gives a real reason, stated plainly.`);
      }
      const departmentRule = departmentLine(styleProfile?.wardrobeFocus);
      if (departmentRule) profileLines.push(departmentRule);

      const closetLines = closetItems
        .map(i =>
          `- ${i.id} | ${i.color} ${i.subcategory || i.category} | category: ${i.category}` +
          `${i.style ? ` | style: ${i.style}` : ''}${i.fabricTexture ? ` | fabric: ${i.fabricTexture}` : ''}` +
          `${i.seasons?.length ? ` | seasons: ${i.seasons.join('/')}` : ''}`
        )
        .join('\n');

      const response = await openai.chat.completions.create({
        model: 'gpt-4o',
        messages: [
          {
            role: 'user',
            content: `You are packing a suitcase for someone, choosing only from the clothes they already own.

Trip: ${tripType} to ${destination}, ${startDate} to ${endDate} (${dayCount} day(s)).
${tempLine}
${profileLines.length ? `\nAbout them:\n${profileLines.join('\n')}` : ''}
${notes ? `\nTheir own notes about this trip: ${notes}` : ''}

Their closet (use these exact ids):
${closetLines}

Pack the FEWEST pieces that still dress every day and every occasion on this trip. Optimise hard for mix-and-match: prefer neutral bottoms that pair with several tops over one-outfit statement pieces, and prefer layers when the daily range is wide. Respect the forecast - do not pack for weather that is not happening.

Rules:
- Only use item ids from the list above. Never invent an item.
- Assign each packed piece a role: "top", "bottom", "dress", "outerwear", "shoes" or "accessory".
- Do NOT state how many outfits the set makes. That is calculated separately.
- Give every day of the trip a dayPlan referencing packed item ids.
- If something genuinely necessary is missing from their closet, list it under gaps. Do not invent gaps to pad the list - an empty gaps array is a good outcome.
- headline: one warm, specific sentence about the strategy you used (e.g. "Two neutral bottoms carry every top, so three days of meetings and two of sightseeing fit in a carry-on.").

Return ONLY valid JSON:
{
  "items": [{ "itemId": "exact id", "role": "top|bottom|dress|outerwear|shoes|accessory", "reason": "1 short sentence on why this piece earns its place" }],
  "dayPlans": [{ "date": "YYYY-MM-DD", "itemIds": ["ids worn that day"], "occasion": "short label", "note": "1 short sentence tying it to that day's weather or plans" }],
  "gaps": [{ "category": "category", "description": "what's missing", "whyNeeded": "1 sentence" }],
  "headline": "1 sentence"
}`,
          },
        ],
        max_tokens: 2000,
        response_format: { type: 'json_object' },
      });

      let content = response.choices[0]?.message?.content || '{}';
      content = content.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
      const result = JSON.parse(content);

      if (!Array.isArray(result.items) || result.items.length === 0) {
        throw new functions.https.HttpsError('internal', 'Packing list generation did not return any items.');
      }

      // Drop anything hallucinated: only ids that exist in the real closet survive.
      const validIds = new Set(closetItems.map(i => i.id));
      const items = result.items.filter((i: any) => i?.itemId && validIds.has(i.itemId));
      const packedIds = new Set(items.map((i: any) => i.itemId));

      if (items.length === 0) {
        throw new functions.https.HttpsError('internal', 'Packing list referenced no items from your closet.');
      }

      const dayPlans = Array.isArray(result.dayPlans)
        ? result.dayPlans.map((d: any) => ({
            date: d?.date || '',
            itemIds: Array.isArray(d?.itemIds) ? d.itemIds.filter((id: string) => packedIds.has(id)) : [],
            occasion: d?.occasion || '',
            note: d?.note || '',
          }))
        : [];

      console.log(`Packing list for ${destination}: ${items.length} items across ${dayPlans.length} days`);

      return {
        success: true,
        data: {
          items,
          dayPlans,
          gaps: Array.isArray(result.gaps) ? result.gaps : [],
          headline: result.headline || '',
        },
      };
    } catch (error: any) {
      if (error instanceof functions.https.HttpsError) throw error;
      console.error('Error generating packing list:', error);
      throw new functions.https.HttpsError('internal', error.message);
    }
  });

// ==================== SCHEDULE-AWARE OUTFIT PLANNING ====================

interface ScheduleEvent {
  id: string;
  title: string;
  date: string; // YYYY-MM-DD
  time?: string;
  location?: string;
  allDay?: boolean;
}

/**
 * Assigns an outfit from the user's real closet to each event on their calendar,
 * reading the dress code out of the event itself and checking it against that
 * day's forecast and what they have recently worn.
 */
export const planOutfitsForSchedule = functions
  .runWith({ memory: '1GB', timeoutSeconds: 120, enforceAppCheck: false })
  .https.onCall(async (data, context) => {
    try {
      const {
        events = [],
        forecast = [],
        closetItems = [],
        styleProfile,
        recentlyWorn = [],
      }: {
        events: ScheduleEvent[];
        forecast: PackingForecastDay[];
        closetItems: PackingClosetItem[];
        styleProfile?: StoreCheckProfileContext;
        recentlyWorn: string[];
      } = data;

      if (events.length === 0) {
        throw new functions.https.HttpsError('invalid-argument', 'At least one event is required');
      }
      if (closetItems.length === 0) {
        throw new functions.https.HttpsError(
          'failed-precondition',
          'Add a few items to your closet first - outfits are built from what you already own.'
        );
      }

      const forecastByDate = new Map(forecast.map(d => [d.date, d]));
      const eventLines = events
        .map(e => {
          const w = forecastByDate.get(e.date);
          return `- ${e.id} | ${e.date}${e.time ? ` ${e.time}` : ''} | "${e.title}"${e.location ? ` at ${e.location}` : ''}` +
            `${w ? ` | weather ${w.low}-${w.high}°F ${w.condition}${w.precipitationChance >= 40 ? `, ${w.precipitationChance}% rain` : ''}` : ''}`;
        })
        .join('\n');

      const closetLines = closetItems
        .map(i => `- ${i.id} | ${i.color} ${i.subcategory || i.category} | category: ${i.category}${i.style ? ` | style: ${i.style}` : ''}`)
        .join('\n');

      const profileLines: string[] = [];
      if (styleProfile?.colorSeason) profileLines.push(`Color season: ${styleProfile.colorSeason}.`);
      if (styleProfile?.bodyType) profileLines.push(`Body/fit type: ${styleProfile.bodyType}.`);
      if (styleProfile?.styleArchetypes?.length) profileLines.push(`Style archetypes: ${styleProfile.styleArchetypes.join(', ')}.`);
      if (styleProfile?.avoidRules?.length) profileLines.push(`They usually avoid: ${styleProfile.avoidRules.join(', ')} - respect this by default, and cross it only with a reason stated plainly.`);
      const departmentRule = departmentLine((styleProfile as any)?.wardrobeFocus);
      if (departmentRule) profileLines.push(departmentRule);

      const response = await openai.chat.completions.create({
        model: 'gpt-4o',
        messages: [
          {
            role: 'user',
            content: `You are dressing someone for their actual calendar, using only clothes they own.

Their upcoming events:
${eventLines}
${profileLines.length ? `\nAbout them:\n${profileLines.join('\n')}` : ''}
${recentlyWorn.length ? `\nThey wore these item ids in the last few days - avoid repeating them where you reasonably can: ${recentlyWorn.join(', ')}.` : ''}

Their closet (use these exact ids):
${closetLines}

For each event, infer the dress code from the event title, time and location - a 9am "Client kickoff" and a 8pm "Dinner with Sam" are not the same brief. Then build an outfit that suits both that dress code and that day's weather.

Rules:
- Only use item ids from the list above. Never invent an item.
- Every event gets exactly one assignment.
- Each outfit needs at least a top and a bottom, or a dress. Add outerwear when the forecast calls for it.
- dressCode: 2-4 words (e.g. "smart business casual").
- reason: one warm, specific sentence naming why it suits that event and that weather. Never use the word "flattering".

Return ONLY valid JSON:
{
  "assignments": [{ "eventId": "exact id", "date": "YYYY-MM-DD", "itemIds": ["ids"], "dressCode": "short label", "reason": "1 sentence" }]
}`,
          },
        ],
        max_tokens: 1600,
        response_format: { type: 'json_object' },
      });

      let content = response.choices[0]?.message?.content || '{}';
      content = content.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
      const result = JSON.parse(content);

      const validIds = new Set(closetItems.map(i => i.id));
      const validEventIds = new Set(events.map(e => e.id));

      const assignments = (Array.isArray(result.assignments) ? result.assignments : [])
        .filter((a: any) => a?.eventId && validEventIds.has(a.eventId))
        .map((a: any) => ({
          eventId: a.eventId,
          date: a.date || events.find(e => e.id === a.eventId)?.date || '',
          itemIds: Array.isArray(a.itemIds) ? a.itemIds.filter((id: string) => validIds.has(id)) : [],
          dressCode: a.dressCode || '',
          reason: a.reason || '',
        }))
        .filter((a: any) => a.itemIds.length > 0);

      if (assignments.length === 0) {
        throw new functions.https.HttpsError('internal', 'Schedule planning returned no usable outfits.');
      }

      console.log(`Planned ${assignments.length} outfits across ${events.length} events`);

      return { success: true, data: { assignments } };
    } catch (error: any) {
      if (error instanceof functions.https.HttpsError) throw error;
      console.error('Error planning outfits for schedule:', error);
      throw new functions.https.HttpsError('internal', error.message);
    }
  });

// ==================== RESALE VALUATION ====================

/**
 * Estimates what a garment would fetch secondhand and drafts the listing.
 *
 * Deliberately returns a range plus an explicit confidence rather than a single
 * number: resale price depends on condition and demand this cannot see, and a
 * confident-looking point estimate would be the wrong shape of answer.
 */
export const estimateResaleValue = functions
  .runWith({ memory: '512MB', timeoutSeconds: 60, enforceAppCheck: false })
  .https.onCall(async (data, context) => {
    try {
      const {
        category,
        subcategory,
        color,
        brand,
        originalPrice,
        wornCount,
        ageMonths,
        condition,
      }: {
        category: string;
        subcategory?: string;
        color?: string;
        brand?: string;
        originalPrice?: number | null;
        wornCount?: number;
        ageMonths?: number | null;
        condition?: string;
      } = data;

      if (!category) {
        throw new functions.https.HttpsError('invalid-argument', 'category is required');
      }

      const facts = [
        `Item: ${color || ''} ${subcategory || category}`.trim(),
        `Category: ${category}`,
        brand ? `Brand: ${brand}` : 'Brand: unbranded or unknown',
        typeof originalPrice === 'number' ? `Original retail price: $${originalPrice.toFixed(2)}` : 'Original price: unknown',
        typeof wornCount === 'number' ? `Worn ${wornCount} time(s)` : 'Wear count unknown',
        typeof ageMonths === 'number' ? `Owned for about ${ageMonths} month(s)` : 'Age unknown',
        condition ? `Stated condition: ${condition}` : 'Condition not stated',
      ].join('\n');

      const response = await openai.chat.completions.create({
        model: 'gpt-4o',
        messages: [
          {
            role: 'user',
            content: `You value secondhand clothing for a resale marketplace in the United States, in USD.

${facts}

Estimate what this would realistically sell for secondhand today, and draft a listing for it.

Rules:
- Give a range, not a point estimate. Resale depends on condition and demand you cannot verify from this description.
- confidence must honestly reflect how much you actually know: "low" when brand or original price is unknown, since those drive resale value more than anything else.
- If the item is very likely worth less than the effort of listing it, say so plainly in rationale and set suggestedPrice to the low end.
- bestPlatforms: 1-3 real US resale platforms that suit this specific item (e.g. Poshmark, Depop, The RealReal, eBay, Vinted, ThredUp). Match the platform to the item - luxury goes to The RealReal, streetwear to Depop.
- listingTitle: how a good seller would title it - brand, item, color, size placeholder. Under 80 characters.
- listingDescription: 2-3 sentences, honest about wear, no invented details like size or measurements you were not given.

Return ONLY valid JSON:
{
  "estimatedLow": number,
  "estimatedHigh": number,
  "suggestedPrice": number,
  "confidence": "high" | "medium" | "low",
  "rationale": "1-2 sentences explaining the range",
  "bestPlatforms": ["platform"],
  "listingTitle": "string",
  "listingDescription": "string"
}`,
          },
        ],
        max_tokens: 700,
        response_format: { type: 'json_object' },
      });

      let content = response.choices[0]?.message?.content || '{}';
      content = content.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
      const result = JSON.parse(content);

      if (typeof result.estimatedLow !== 'number' || typeof result.estimatedHigh !== 'number') {
        throw new functions.https.HttpsError('internal', 'Resale valuation did not return a usable range.');
      }

      return {
        success: true,
        data: {
          estimatedLow: Math.max(0, Math.round(result.estimatedLow * 100) / 100),
          estimatedHigh: Math.max(0, Math.round(result.estimatedHigh * 100) / 100),
          suggestedPrice: Math.max(0, Math.round((result.suggestedPrice ?? result.estimatedLow) * 100) / 100),
          confidence: ['high', 'medium', 'low'].includes(result.confidence) ? result.confidence : 'low',
          rationale: result.rationale || '',
          bestPlatforms: Array.isArray(result.bestPlatforms) ? result.bestPlatforms.slice(0, 3) : [],
          listingTitle: result.listingTitle || '',
          listingDescription: result.listingDescription || '',
          estimatedAt: new Date().toISOString(),
        },
      };
    } catch (error: any) {
      if (error instanceof functions.https.HttpsError) throw error;
      console.error('Error estimating resale value:', error);
      throw new functions.https.HttpsError('internal', error.message);
    }
  });

// ==================== COMMUNITY SAFETY ====================

/**
 * Reports and what happens to them (src/services/moderation.ts has the rules
 * a member sees; this is the part only the server may do).
 *
 *   - onContentReported: when a third different member reports the same post
 *     or comment, it is hidden from everyone until an admin has decided.
 *   - listContentReports / resolveContentReport: the admin queue. "remove"
 *     deletes the post, comment or message, or disables the member's account;
 *     "dismiss" keeps it and un-hides it.
 */
const REPORTS_TO_HIDE = 3;
const REPORTED_COLLECTION: Record<string, string> = {
  post: 'posts',
  comment: 'postComments',
  message: 'messages',
  user: 'userProfiles',
};

/** Every report still open on one thing. */
async function openReportsOn(targetType: string, targetId: string) {
  const snapshot = await db
    .collection('contentReports')
    .where('targetType', '==', targetType)
    .where('targetId', '==', targetId)
    .get();
  return snapshot.docs.filter(d => d.data().status === 'open');
}

export const onContentReported = functions.firestore
  .document('contentReports/{reportId}')
  .onCreate(async snapshot => {
    const report = snapshot.data() || {};
    const targetType = String(report.targetType || '');
    const targetId = String(report.targetId || '');
    // Only public content is hidden by weight of reports; a message or a
    // member waits for an admin.
    if (!targetId || (targetType !== 'post' && targetType !== 'comment')) return;
    try {
      const open = await openReportsOn(targetType, targetId);
      const reporters = new Set(open.map(d => String(d.data().reporterId || '')).filter(Boolean));
      if (reporters.size < REPORTS_TO_HIDE) return;
      await db
        .collection(REPORTED_COLLECTION[targetType])
        .doc(targetId)
        .update({ hidden: true, hiddenAt: new Date().toISOString() });
      console.log(`Community: ${targetType} ${targetId} hidden after ${reporters.size} reports`);
    } catch (error) {
      // The content may already have been deleted; the reports still stand.
      console.error('Community: could not act on a report', error);
    }
  });

export const listContentReports = functions
  .runWith({ memory: '256MB', timeoutSeconds: 60, enforceAppCheck: false })
  .https.onCall(async (data, context) => {
    requireAdmin(context);
    try {
      const snapshot = await db.collection('contentReports').where('status', '==', 'open').limit(400).get();
      // One row per reported thing, however many members reported it.
      const groups = new Map<string, FirebaseFirestore.QueryDocumentSnapshot[]>();
      snapshot.docs.forEach(doc => {
        const key = `${doc.data().targetType}:${doc.data().targetId}`;
        groups.set(key, [...(groups.get(key) || []), doc]);
      });
      const names = new Map<string, string>();
      const nameOf = async (uid: string): Promise<string> => {
        if (!uid) return 'Unknown member';
        if (!names.has(uid)) {
          const profile = await db.collection('userProfiles').doc(uid).get().catch(() => null);
          names.set(uid, String(profile?.data()?.displayName || 'Member'));
        }
        return names.get(uid) as string;
      };
      const reports = await Promise.all(
        Array.from(groups.values()).map(async docs => {
          const newest = docs
            .map(d => d.data())
            .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))[0];
          const targetType = String(newest.targetType);
          const targetId = String(newest.targetId);
          const target = await db
            .collection(REPORTED_COLLECTION[targetType] || 'posts')
            .doc(targetId)
            .get()
            .catch(() => null);
          const content = target?.data() || {};
          const ownerId = String(newest.targetOwnerId || content.userId || content.senderId || '');
          const excerpt =
            targetType === 'post'
              ? String(content.caption || '')
              : targetType === 'comment'
                ? String(content.text || '')
                : targetType === 'message'
                  ? String(content.content || '')
                  : String(content.bio || '');
          return {
            id: docs[0].id,
            targetType,
            targetId,
            targetOwnerId: ownerId,
            targetOwnerName: await nameOf(ownerId),
            reason: String(newest.reason || 'other'),
            note: String(newest.note || ''),
            reporters: new Set(docs.map(d => String(d.data().reporterId))).size,
            createdAt: String(newest.createdAt || ''),
            excerpt: excerpt.slice(0, 600),
            imageUrl:
              targetType === 'post' && Array.isArray(content.images) && content.images[0]
                ? String(content.images[0])
                : targetType === 'user' && content.profileImageUrl
                  ? String(content.profileImageUrl)
                  : null,
            exists: !!target?.exists,
            hidden: content.hidden === true,
          };
        })
      );
      reports.sort((a, b) => b.reporters - a.reporters || b.createdAt.localeCompare(a.createdAt));
      return { success: true, data: { reports } };
    } catch (error: any) {
      console.error('Error listing reports:', error);
      throw new functions.https.HttpsError('internal', error.message);
    }
  });

export const resolveContentReport = functions
  .runWith({ memory: '256MB', timeoutSeconds: 60, enforceAppCheck: false })
  .https.onCall(async (data, context) => {
    const adminId = requireAdmin(context);
    const reportId = String(data?.reportId || '');
    const action = data?.action === 'remove' ? 'remove' : data?.action === 'dismiss' ? 'dismiss' : '';
    if (!reportId || !action) {
      throw new functions.https.HttpsError('invalid-argument', 'reportId and action (remove or dismiss) are required');
    }
    try {
      const report = await db.collection('contentReports').doc(reportId).get();
      if (!report.exists) throw new functions.https.HttpsError('not-found', 'That report no longer exists.');
      const targetType = String(report.data()?.targetType || '');
      const targetId = String(report.data()?.targetId || '');
      const collection = REPORTED_COLLECTION[targetType];
      if (!collection || !targetId) throw new functions.https.HttpsError('failed-precondition', 'That report names nothing.');

      if (action === 'remove') {
        if (targetType === 'user') {
          // Suspended, not deleted: they are signed out and cannot sign in.
          await admin.auth().updateUser(targetId, { disabled: true });
        } else {
          await db.collection(collection).doc(targetId).delete();
        }
      } else if (targetType === 'post' || targetType === 'comment') {
        // Kept: anything hidden by weight of reports comes back.
        await db
          .collection(collection)
          .doc(targetId)
          .update({ hidden: false })
          .catch(() => undefined);
      }

      // Every open report on the same thing is closed with the same decision.
      const open = await openReportsOn(targetType, targetId);
      const batch = db.batch();
      open.forEach(doc =>
        batch.update(doc.ref, {
          status: action === 'remove' ? 'removed' : 'dismissed',
          resolvedAt: new Date().toISOString(),
          resolvedBy: adminId,
        })
      );
      await batch.commit();
      return { success: true, data: { closed: open.length } };
    } catch (error: any) {
      if (error instanceof functions.https.HttpsError) throw error;
      console.error('Error resolving a report:', error);
      throw new functions.https.HttpsError('internal', error.message);
    }
  });
