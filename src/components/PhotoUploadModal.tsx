import React, { useState, useRef, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Pressable,
  Image,
  ScrollView,
  ActivityIndicator,
  Linking,
  Platform,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import { manipulateAsync, FlipType, SaveFormat } from 'expo-image-manipulator';
import AnimatedModal from './AnimatedModal';
import { colors, fonts, radius } from '../theme/designSystem';
import { fitForCloset, CLOSET_BATCH_MAX } from '../utils/closetPhoto';

interface PhotoUploadModalProps {
  visible: boolean;
  onClose: () => void;
  onPhotoSelected: (uri: string) => void;
  /**
   * Several photos in one go: the library lets more than one be chosen, and
   * after a camera shot there is a "Take another". Off unless asked for -
   * most screens that use this dialog want exactly one photo.
   */
  multiple?: boolean;
  /** Called instead of onPhotoSelected when more than one photo comes back. */
  onPhotosSelected?: (uris: string[]) => void;
}

/**
 * What the editor can genuinely do to a photo, on every platform.
 *
 * This used to be a row of colour "filters" (Bright, Vivid, Cool, Warm, B&W)
 * that did nothing: tapping one never changed the preview, and "Use photo"
 * only resized the file - a tester reported "Filters do not work" on build
 * 13, correctly. They are gone rather than faked, for two reasons. Nothing
 * in the app can apply a colour matrix natively without a new native
 * dependency, and - more importantly - a colour filter would make the
 * closet wrong: the garment's real colour is what the AI tags and what
 * every outfit pairing is scored on (the first photo tip is "natural light,
 * or the colour will read wrong").
 *
 * What a garment photo actually needs is straightening: shots taken
 * sideways, or mirrored by a front camera. Each adjustment below is applied
 * to the file immediately, so the preview is always exactly what is saved.
 */
type Adjustment = 'rotate-left' | 'rotate-right' | 'flip';

const ADJUSTMENTS: Array<{ id: Adjustment; label: string }> = [
  { id: 'rotate-left', label: 'Rotate left' },
  { id: 'rotate-right', label: 'Rotate right' },
  { id: 'flip', label: 'Mirror' },
];

const GUIDANCE_TIPS = [
  'Natural light, or the colour will read wrong',
  'Centre the item and keep the camera level',
  'Plain background — clutter confuses the tagging',
  'Make sure the item is clean and uncreased',
];

export default function PhotoUploadModal({
  visible,
  onClose,
  onPhotoSelected,
  multiple = false,
  onPhotosSelected,
}: PhotoUploadModalProps) {
  const [step, setStep] = useState<'choose' | 'edit'>('choose');
  const [imageUri, setImageUri] = useState<string | null>(null);
  // The untouched pick, so Reset can undo every adjustment.
  const [originalUri, setOriginalUri] = useState<string | null>(null);
  const [processing, setProcessing] = useState(false);
  // Photos already taken or chosen in this visit to the dialog and kept,
  // while another is added (only when `multiple`).
  const [kept, setKept] = useState<string[]>([]);
  // Where the photo on screen came from, so "another" opens the same thing.
  const [source, setSource] = useState<'camera' | 'library'>('library');
  // Why the last tap on Take photo / Choose from library produced nothing.
  // iOS never re-prompts after one denial, so a silent return left both
  // buttons permanently dead with no route to Settings.
  const [accessProblem, setAccessProblem] = useState<
    { message: string; canOpenSettings: boolean } | null
  >(null);

  // When the picker was last opened. Two taps in quick succession must not
  // open it twice (the second copy sat behind the first and swallowed the
  // photo that was chosen).
  const lastLaunch = useRef(0);

  useEffect(() => {
    if (!visible) {
      // Reset state when modal closes
      setTimeout(() => {
        setStep('choose');
        setImageUri(null);
        setOriginalUri(null);
        setKept([]);
        setAccessProblem(null);
      }, 300);
    }
  }, [visible]);

  const reportDenied = (what: 'camera' | 'photo library') => {
    setAccessProblem(
      Platform.OS === 'web'
        ? {
            message: `Your browser blocked access to the ${what}. Allow it in the browser's site settings, then try again.`,
            canOpenSettings: false,
          }
        : {
            message: `33 Trends doesn't have access to your ${what}. Turn it on in Settings to add a photo.`,
            canOpenSettings: true,
          }
    );
  };

  const reportPickerError = (error: unknown) => {
    console.error('Error picking photo:', error);
    setAccessProblem({
      message: "Couldn't open that. Please try again.",
      canOpenSettings: false,
    });
  };

  const openSettings = () => {
    Linking.openSettings().catch(error => console.error('Error opening settings:', error));
  };

  /**
   * Opens the system photo picker - at once, inside the tap itself.
   *
   * No permission is asked for first, on purpose. The system picker runs
   * outside the app and hands back only the photo that was chosen, so it
   * needs none; asking anyway meant a member who had once tapped "Don't
   * Allow" was told the app had no access and could never add a photo.
   * And on the web a browser only opens a file chooser as the direct
   * result of a tap: anything awaited first (Safari is strictest) and the
   * tap no longer counts, so nothing opened at all.
   */
  const pickFromLibrary = async (keepCurrent = false) => {
    // "Choose another": the photo on screen is kept, but only once the
    // picker has really returned one - cancelling changes nothing.
    const previous = keepCurrent ? imageUri : null;
    try {
      setAccessProblem(null);
      const result = await ImagePicker.launchImageLibraryAsync(
        multiple
          ? {
              mediaTypes: ImagePicker.MediaTypeOptions.Images,
              // The system's own multi-select. It cannot be combined with
              // the crop step, which a batch has no use for anyway.
              allowsMultipleSelection: true,
              selectionLimit: CLOSET_BATCH_MAX,
              quality: 0.8,
            }
          : {
              mediaTypes: ImagePicker.MediaTypeOptions.Images,
              allowsEditing: true,
              aspect: [3, 4],
              quality: 0.8,
            }
      );

      if (result.canceled || !result.assets[0]) return;
      const picked = result.assets.map(asset => asset.uri);
      const before = previous ? [...kept, previous] : kept;
      // Several chosen at once: nothing to confirm one by one.
      if (picked.length > 1) {
        finish([...before, ...picked]);
        return;
      }
      setKept(before);
      setSource('library');
      setImageUri(picked[0]);
      setOriginalUri(picked[0]);
      setStep('edit');
    } catch (error) {
      reportPickerError(error);
    }
  };

  const takePhoto = async (keepCurrent = false) => {
    const previous = keepCurrent ? imageUri : null;
    try {
      setAccessProblem(null);
      // The camera does need permission in the app. In a browser it is the
      // browser's own capture sheet, which asks for itself - and, as above,
      // must be opened inside the tap with nothing awaited first.
      if (Platform.OS !== 'web') {
        const { status } = await ImagePicker.requestCameraPermissionsAsync();

        if (status !== 'granted') {
          reportDenied('camera');
          return;
        }
      }

      const result = await ImagePicker.launchCameraAsync({
        allowsEditing: true,
        aspect: [3, 4],
        quality: 0.8,
      });

      if (!result.canceled && result.assets[0]) {
        if (previous) setKept(list => [...list, previous]);
        setSource('camera');
        setImageUri(result.assets[0].uri);
        setOriginalUri(result.assets[0].uri);
        setStep('edit');
      }
    } catch (error) {
      reportPickerError(error);
    }
  };

  /**
   * Applies one adjustment to the file itself and swaps the preview to the
   * result - what the user sees is what will be saved. A failure leaves the
   * photo as it was rather than losing it.
   */
  const applyAdjustment = async (adjustment: Adjustment) => {
    if (!imageUri || processing) return;
    setProcessing(true);
    try {
      const action =
        adjustment === 'rotate-left'
          ? { rotate: -90 }
          : adjustment === 'rotate-right'
            ? { rotate: 90 }
            : { flip: FlipType.Horizontal };
      const result = await manipulateAsync(imageUri, [action], {
        compress: 0.95,
        format: SaveFormat.JPEG,
      });
      setImageUri(result.uri);
    } catch (error) {
      console.error('Error adjusting photo:', error);
    } finally {
      setProcessing(false);
    }
  };

  const resetAdjustments = () => {
    if (originalUri) setImageUri(originalUri);
  };

  /**
   * Hands the photos back and closes. One photo goes back downsized, as it
   * always has; several go back as they are and are downsized one by one
   * where they are shown, so the dialog never sits on twenty resizes.
   */
  const finish = async (uris: string[]) => {
    if (!uris.length) return;
    if (uris.length > 1 && onPhotosSelected) {
      onPhotosSelected(uris);
      onClose();
      return;
    }
    setProcessing(true);
    try {
      // Never fails: the photo comes back as it stands if it cannot be resized.
      onPhotoSelected(await fitForCloset(uris[0]));
      onClose();
    } finally {
      setProcessing(false);
    }
  };

  const usePhoto = () => {
    if (imageUri) void finish([...kept, imageUri]);
  };

  const handleRetake = () => {
    setStep('choose');
    setImageUri(null);
    setOriginalUri(null);
  };

  const adjusted = !!imageUri && !!originalUri && imageUri !== originalUri;

  /**
   * Runs a button's action the moment it is tapped.
   *
   * This used to start a spring animation and run the action only when the
   * spring came to rest. The spring was attached to nothing on screen, so
   * the button showed no response, and it took the best part of a second
   * to settle: the button looked dead, people tapped again, the second tap
   * cut the first spring short and both actions then fired. On the web the
   * delay also meant the browser no longer treated the picker as the
   * result of a tap and refused to open it.
   */
  const launch = (action: () => void) => {
    const now = Date.now();
    if (now - lastLaunch.current < 1000) return;
    lastLaunch.current = now;
    action();
  };

  return (
    <AnimatedModal visible={visible} onClose={onClose}>
      <View style={styles.modalContent}>
        {step === 'choose' ? (
          <>
            <View style={styles.header}>
              <Text style={styles.title}>Add a photo</Text>
              <TouchableOpacity
                onPress={onClose}
                style={styles.closeButton}
                accessibilityRole="button"
                accessibilityLabel="Close"
              >
                <Ionicons name="close" size={18} color={colors.inkMuted} />
              </TouchableOpacity>
            </View>

            <View style={styles.guidanceSection}>
              <Text style={styles.guidanceTitle}>WHAT WORKS</Text>
              {GUIDANCE_TIPS.map((tip, index) => (
                <Text key={index} style={styles.guidanceTip}>
                  {tip}
                </Text>
              ))}
            </View>

            {accessProblem && (
              <View style={styles.accessNotice} accessibilityRole="alert">
                <Text style={styles.accessNoticeText}>{accessProblem.message}</Text>
                {accessProblem.canOpenSettings && (
                  <TouchableOpacity
                    onPress={openSettings}
                    accessibilityRole="button"
                    accessibilityLabel="Open Settings"
                    style={styles.accessNoticeAction}
                  >
                    <Text style={styles.accessNoticeActionText}>Open Settings</Text>
                  </TouchableOpacity>
                )}
              </View>
            )}

            <View style={styles.actionButtons}>
              {/* Pressable, so the button visibly sinks and darkens under
                  the finger - the old 85% fade was too faint to see. */}
              <Pressable
                style={({ pressed }) => [styles.actionButton, pressed && styles.actionButtonPressed]}
                onPress={() => launch(takePhoto)}
                accessibilityRole="button"
                accessibilityLabel="Take a photo"
              >
                <Text style={styles.actionButtonText}>Take photo</Text>
              </Pressable>

              <Pressable
                style={({ pressed }) => [styles.actionButtonSecondary, pressed && styles.actionButtonSecondaryPressed]}
                onPress={() => launch(pickFromLibrary)}
                accessibilityRole="button"
                accessibilityLabel="Choose a photo from your library"
              >
                <Text style={styles.actionButtonSecondaryText}>Choose from library</Text>
              </Pressable>

              {multiple && kept.length === 0 && (
                <Text style={styles.multipleNote}>
                  Adding several pieces? Choose them all at once from your library, or take one photo after another.
                </Text>
              )}
              {kept.length > 0 && (
                <Pressable
                  style={({ pressed }) => [styles.actionButtonSecondary, pressed && styles.actionButtonSecondaryPressed]}
                  onPress={() => finish(kept)}
                  accessibilityRole="button"
                  accessibilityLabel={`Use the ${kept.length} ${kept.length === 1 ? 'photo' : 'photos'} so far`}
                >
                  <Text style={styles.actionButtonSecondaryText}>
                    {kept.length === 1 ? 'Use the 1 photo so far' : `Use the ${kept.length} photos so far`}
                  </Text>
                </Pressable>
              )}
            </View>
          </>
        ) : (
          <>
            {/* Title left, action right. The previous header put "← Retake"
                on the left of a space-between row with a 32pt spacer on the
                right, so the title was never actually centred. */}
            <View style={styles.header}>
              <Text style={styles.title}>{kept.length ? `Photo ${kept.length + 1}` : 'Edit photo'}</Text>
              <TouchableOpacity onPress={handleRetake} style={styles.backButton}>
                <Text style={styles.backText}>Retake</Text>
              </TouchableOpacity>
            </View>

            {/* The preview and filters scroll; the action button does not, so
                it stays reachable on short screens. Without this the button
                was pushed off the bottom of the dialog. */}
            <ScrollView
              style={styles.editScroll}
              contentContainerStyle={styles.editScrollContent}
              showsVerticalScrollIndicator={false}
            >
              <View style={styles.imagePreview}>
                {imageUri && (
                  <Image
                    source={{ uri: imageUri }}
                    style={styles.previewImage}
                    resizeMode="cover"
                  />
                )}
              </View>

              <Text style={styles.filtersTitle}>STRAIGHTEN</Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.filtersScroll}
                style={styles.filtersRow}
              >
                {ADJUSTMENTS.map(adjustment => (
                  <TouchableOpacity
                    key={adjustment.id}
                    style={[styles.filterButton, processing && styles.filterButtonBusy]}
                    disabled={processing}
                    accessibilityRole="button"
                    accessibilityLabel={`${adjustment.label} the photo`}
                    onPress={() => applyAdjustment(adjustment.id)}
                  >
                    <Text style={styles.filterLabel}>{adjustment.label}</Text>
                  </TouchableOpacity>
                ))}
                {adjusted && (
                  <TouchableOpacity
                    style={[styles.filterButton, styles.filterButtonActive]}
                    disabled={processing}
                    accessibilityRole="button"
                    accessibilityLabel="Undo every adjustment"
                    onPress={resetAdjustments}
                  >
                    <Text style={[styles.filterLabel, styles.filterLabelActive]}>Reset</Text>
                  </TouchableOpacity>
                )}
              </ScrollView>
              <Text style={styles.colourNote}>
                Colour is left exactly as shot, so the piece is tagged and paired in its real shade.
              </Text>
            </ScrollView>

            {/* Side by side, so "another" costs no height and the
                straighten row above stays in view. */}
            <View style={styles.editActions}>
            {multiple && (
              <Pressable
                style={({ pressed }) => [
                  styles.actionButtonSecondary,
                  styles.editAction,
                  pressed && styles.actionButtonSecondaryPressed,
                ]}
                onPress={() => launch(() => (source === 'camera' ? takePhoto(true) : pickFromLibrary(true)))}
                disabled={processing}
                accessibilityRole="button"
                accessibilityLabel={source === 'camera' ? 'Keep this photo and take another' : 'Keep this photo and choose another'}
              >
                <Text style={styles.actionButtonSecondaryText}>
                  {source === 'camera' ? 'Take another' : 'Choose another'}
                </Text>
              </Pressable>
            )}

            <Pressable
              style={({ pressed }) => [
                styles.doneButton,
                styles.editAction,
                pressed && styles.actionButtonPressed,
                processing && styles.doneButtonDisabled,
              ]}
              onPress={usePhoto}
              disabled={processing}
              accessibilityRole="button"
              accessibilityLabel="Use this photo"
            >
              {processing ? (
                <ActivityIndicator color={colors.white} />
              ) : (
                <Text style={styles.doneButtonText}>{kept.length ? `Use ${kept.length + 1} photos` : 'Use photo'}</Text>
              )}
            </Pressable>
            </View>
          </>
        )}
      </View>
    </AnimatedModal>
  );
}

/**
 * All horizontal insets are zero here on purpose.
 *
 * This content renders inside AnimatedModal, which is a CENTRED dialog with
 * `padding: 20` and `maxWidth: '90%'` - not a full-bleed bottom sheet. The
 * previous styles assumed the sheet: children were sized `width - 48` and
 * inset a further 24, which on a 390pt screen made the preview 342pt wide
 * inside a 311pt container. It overflowed by 31pt, and the fixed-height
 * preview pushed the "Use photo" button past the parent's 80% height cap.
 */
const styles = StyleSheet.create({
  modalContent: {
    // No width, no margins, no radius - the parent supplies all three.
    width: '100%',
    // The parent also caps the height (80% of the screen). Without these the
    // content ignored that cap: on a short, wide window the preview alone is
    // taller than the dialog, the scroll area never shrank, and "Use photo"
    // was pushed off the bottom of the screen where nothing could reach it.
    flexShrink: 1,
    minHeight: 0,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 20,
  },
  title: {
    fontFamily: fonts.serif,
    fontSize: 24,
    color: colors.ink,
  },
  closeButton: {
    width: 32,
    height: 32,
    borderRadius: radius.full,
    backgroundColor: colors.paper,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backButton: {
    paddingVertical: 6,
  },
  backText: {
    fontFamily: fonts.sansMedium,
    fontSize: 14,
    color: colors.tobacco,
  },

  guidanceSection: {
    borderRadius: radius.md,
    backgroundColor: colors.paper,
    padding: 16,
    marginBottom: 20,
  },
  guidanceTitle: {
    fontFamily: fonts.sansSemiBold,
    fontSize: 10,
    letterSpacing: 1.6,
    color: colors.tobacco,
    marginBottom: 10,
  },
  guidanceTip: {
    fontFamily: fonts.sans,
    fontSize: 14,
    color: colors.inkMuted,
    marginBottom: 6,
    lineHeight: 20,
  },

  accessNotice: {
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.rust,
    backgroundColor: colors.card,
    padding: 14,
    marginBottom: 16,
  },
  accessNoticeText: {
    fontFamily: fonts.sans,
    fontSize: 13,
    lineHeight: 19,
    color: colors.ink,
  },
  accessNoticeAction: {
    alignSelf: 'flex-start',
    paddingTop: 10,
  },
  accessNoticeActionText: {
    fontFamily: fonts.sansSemiBold,
    fontSize: 13,
    color: colors.rust,
  },

  actionButtons: { gap: 10 },
  multipleNote: {
    fontFamily: fonts.sans,
    fontSize: 12,
    lineHeight: 17,
    color: colors.inkMuted,
    textAlign: 'center',
    marginTop: 2,
  },
  // The edit step's buttons: one row, each taking an equal share (a lone
  // "Use photo" takes it all, exactly as before).
  editActions: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: 10,
    marginTop: 4,
  },
  editAction: {
    flex: 1,
    marginTop: 0,
    justifyContent: 'center',
  },
  // Rust, to match "Use photo" on the next step - one primary colour per modal.
  actionButton: {
    borderRadius: radius.full,
    backgroundColor: colors.rust,
    paddingVertical: 16,
    alignItems: 'center',
  },
  // Under the finger: clearly darker and slightly smaller.
  actionButtonPressed: {
    backgroundColor: '#6F3A27',
    transform: [{ scale: 0.97 }],
  },
  actionButtonSecondaryPressed: {
    backgroundColor: colors.paper,
    borderColor: colors.ink,
    transform: [{ scale: 0.97 }],
  },
  actionButtonText: {
    fontFamily: fonts.sansMedium,
    fontSize: 15,
    color: colors.white,
  },
  actionButtonSecondary: {
    borderRadius: radius.full,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.hair,
    paddingVertical: 16,
    alignItems: 'center',
  },
  actionButtonSecondaryText: {
    fontFamily: fonts.sansMedium,
    fontSize: 15,
    color: colors.ink,
  },

  // flexShrink, not flexGrow. React Native defaults flexShrink to 0, so
  // without this the ScrollView refuses to shrink below its content height
  // and overflows the parent's 80% cap rather than scrolling inside it.
  editScroll: { flexShrink: 1 },
  editScrollContent: { paddingBottom: 16 },

  // Percentage width plus aspectRatio, so the preview fits whatever the
  // parent gives it instead of assuming the screen width.
  imagePreview: {
    borderRadius: radius.sm,
    width: '100%',
    aspectRatio: 3 / 4,
    backgroundColor: colors.paper,
    marginBottom: 20,
    overflow: 'hidden',
  },
  previewImage: {
    borderRadius: radius.sm, width: '100%', height: '100%' },

  filtersTitle: {
    fontFamily: fonts.sansSemiBold,
    fontSize: 10,
    letterSpacing: 1.6,
    color: colors.tobacco,
    marginBottom: 10,
  },
  filtersRow: { marginHorizontal: -20 },
  filtersScroll: { paddingHorizontal: 20, gap: 8 },
  filterButton: {
    borderRadius: radius.full,
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.hair,
  },
  filterButtonActive: {
    backgroundColor: colors.ink,
    borderColor: colors.ink,
  },
  filterButtonBusy: { opacity: 0.5 },
  colourNote: {
    fontFamily: fonts.sans,
    fontSize: 12,
    lineHeight: 17,
    color: colors.inkMuted,
    marginTop: 12,
  },
  filterLabel: {
    fontFamily: fonts.sans,
    fontSize: 13,
    color: colors.inkMuted,
  },
  filterLabelActive: {
    fontFamily: fonts.sansMedium,
    color: colors.white,
  },

  doneButton: {
    borderRadius: radius.full,
    backgroundColor: colors.rust,
    paddingVertical: 16,
    alignItems: 'center',
    marginTop: 4,
  },
  // Stays brown while working - a grey pill reads as a broken button.
  doneButtonDisabled: { opacity: 0.55 },
  doneButtonText: {
    fontFamily: fonts.sansMedium,
    fontSize: 15,
    color: colors.white,
  },
});
