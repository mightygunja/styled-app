import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Pressable,
  Image,
  ScrollView,
  TextInput,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { readImageAsBase64 } from '../utils/imageData';
import { useNavigation } from '@react-navigation/native';
import { getCurrentUserId, closetAPI } from '../services/api';
import { ClosetSaveError, ClosetSaveStage, ClosetPhotoPrep } from '../services/firebaseApi';
import PhotoUploadModal from '../components/PhotoUploadModal';
import ClosetBatchGrid from '../components/ClosetBatchGrid';
import { useClosetBatch } from '../hooks/useClosetBatch';
import SuccessAnimation from '../components/SuccessAnimation';
import Button from '../components/Button';
import { useWardrobeFocus } from '../hooks/useWardrobeFocus';
import { categoryOffered } from '../services/departmentFit';
import { colors, radius, fonts } from '../theme/designSystem';
import { ratingPrompt } from '../services/ratingPrompt';
import { TourOverlay, TourTarget, tourRef, tourSignal } from '../tour/Tour';
import { markFirst } from '../services/firstVisitService';

const CATEGORIES = [
  { id: 'tops', label: 'Tops' },
  { id: 'bottoms', label: 'Bottoms' },
  { id: 'dresses', label: 'Dresses' },
  { id: 'outerwear', label: 'Outerwear' },
  { id: 'shoes', label: 'Shoes' },
  { id: 'accessories', label: 'Accessories' },
  { id: 'bags', label: 'Bags' },
];

// Swatches represent the garment's actual colour, so these are real hues -
// the design-system palette is for chrome, not for tagging clothes.
const COLORS = [
  { id: 'black', label: 'Black', hex: '#1A1A1A' },
  { id: 'white', label: 'White', hex: '#FFFFFF' },
  { id: 'gray', label: 'Gray', hex: '#9CA3AF' },
  { id: 'red', label: 'Red', hex: '#DC2626' },
  { id: 'blue', label: 'Blue', hex: '#2563EB' },
  { id: 'green', label: 'Green', hex: '#16A34A' },
  { id: 'yellow', label: 'Yellow', hex: '#EAB308' },
  { id: 'pink', label: 'Pink', hex: '#EC4899' },
  { id: 'purple', label: 'Purple', hex: '#7C3AED' },
  { id: 'brown', label: 'Brown', hex: '#8B5A2B' },
];

export default function AddClosetItemScreen() {
  const navigation = useNavigation();
  const wardrobeFocus = useWardrobeFocus();
  const [imageUri, setImageUri] = useState<string | null>(null);
  const [category, setCategory] = useState<string>('');
  const [color, setColor] = useState<string>('');
  const [brand, setBrand] = useState<string>('');
  const [price, setPrice] = useState<string>('');
  const [notes, setNotes] = useState<string>('');
  const [uploading, setUploading] = useState(false);
  // Which step of a save is running, and what (if anything) went wrong.
  const [stage, setStage] = useState<SaveStage | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [showPhotoModal, setShowPhotoModal] = useState(false);
  const [showSuccess, setShowSuccess] = useState(false);
  const [successMessage, setSuccessMessage] = useState('Item added to closet');

  // Several pieces at once: every photo chosen or taken is a tile, each is
  // uploaded and tagged on its own, and one Save writes them all. With one
  // photo the screen is the single-piece form it has always been.
  const batch = useClosetBatch();
  const batchMode = batch.tiles.length > 0;
  const [selectedTile, setSelectedTile] = useState<string | null>(null);
  const offeredCategories = CATEGORIES.filter(cat => categoryOffered(cat.id, wardrobeFocus));
  const busy = uploading || batch.saving;

  // The upload and the tagging start when the photo is chosen, not when Save
  // is tapped: they take several seconds and need nothing from the form, so
  // by the time the member reaches Save they are usually finished.
  const prep = useRef<ClosetPhotoPrep | null>(null);
  const startPrep = (uri: string): ClosetPhotoPrep => {
    // A photo that was replaced is not left behind in storage.
    prep.current?.discard();
    const next = closetAPI.preparePhoto(readImageAsBase64(uri).then(base64 => `data:image/jpeg;base64,${base64}`));
    prep.current = next;
    return next;
  };

  const handlePhotosSelected = (uris: string[]) => {
    // A single photo already on the form gives way to the batch.
    prep.current?.discard();
    prep.current = null;
    setImageUri(null);
    const leftOut = batch.add(uris);
    setProblem(
      leftOut
        ? `That is the most that can be added in one go: the last ${leftOut} ${leftOut === 1 ? 'photo was' : 'photos were'} left out.`
        : null
    );
    // The first-run guide's "take its picture" step ends here (no-op otherwise).
    tourSignal('add.photo');
  };

  const handlePhotoSelected = (uri: string) => {
    // "Add more" inside a batch: one more tile.
    if (batchMode) {
      handlePhotosSelected([uri]);
      return;
    }
    setImageUri(uri);
    setProblem(null);
    startPrep(uri);
    // The first-run guide's "take its picture" step ends here (no-op otherwise).
    tourSignal('add.photo');
  };

  // Leaving this screen without saving takes the guide back to "+ ADD". After
  // a save the guide has already moved on, so this is then ignored.
  useEffect(() => () => tourSignal('add.closed'), []);

  // A photo uploaded ahead of a save that never came is removed on the way
  // out (one that was saved is kept: the save holds it).
  useEffect(() => () => prep.current?.discard(), []);

  const saveBatch = async () => {
    if (batch.saving) return;
    setProblem(null);
    setSelectedTile(null);
    const result = await batch.save();
    // Pieces added: counted toward the rating prompt (ratingPolicy.ts).
    if (result.saved) ratingPrompt.goodMoment();
    // On a new member's first-visit trail: a batch that did not all save.
    if (result.left) markFirst('add_failed_batch');
    if (!result.left) {
      setSuccessMessage(result.total === 1 ? 'Item added to closet' : `${result.total} pieces added to closet`);
      setShowSuccess(true);
      return;
    }
    const need = result.left === 1 ? 'photo still needs' : 'photos still need';
    setProblem(
      result.saved
        ? `${result.saved} added. The marked ${need} a look, then tap Save again.`
        : `The marked ${need} a look, then tap Save again.`
    );
  };

  const handleSave = async () => {
    if (batchMode) {
      await saveBatch();
      return;
    }
    if (uploading) return;
    if (!imageUri) {
      setProblem('Add a photo first: tap the box above.');
      return;
    }

    setProblem(null);
    setStage('reading');
    setUploading(true);
    // Which step is running, for the catch below (state would be stale there).
    let at: SaveStage = 'reading';

    try {
      // Already under way since the photo was chosen; started here only if
      // an earlier attempt failed before the photo was uploaded.
      const work = prep.current ?? startPrep(imageUri);

      const itemData: any = {
        userId: getCurrentUserId(),
        tags: [],
        seasons: [],
      };

      if (category) itemData.category = category;
      if (color) itemData.color = color;
      if (brand) itemData.brand = brand;
      if (notes) itemData.notes = notes;
      if (price && !isNaN(parseFloat(price))) itemData.price = parseFloat(price);

      await closetAPI.createItem(
        itemData,
        next => {
          at = next;
          setStage(next);
        },
        work
      );

      // Show success animation
      setShowSuccess(true);
      // A piece added: counted toward the rating prompt (ratingPolicy.ts).
      ratingPrompt.goodMoment();
    } catch (error) {
      console.error('Error saving item:', error);
      // Said on the screen, next to the button, in words that name the step
      // and what to do - not a bare "failed", and not a dialog that can be
      // dismissed and forgotten. The photo and every choice stay as they are.
      setProblem(saveProblem(error, at));
      // The next Save picks up at the step that failed, not from the top:
      // a photo that never uploaded is sent again, an upload that worked is
      // reused, and failed tagging is tried once more in the meantime.
      const failedAt: SaveStage = error instanceof ClosetSaveError ? error.stage : at;
      // On a new member's first-visit trail: a save that failed, and at which step.
      markFirst(`add_failed_${failedAt}`);
      if (failedAt === 'reading' || failedAt === 'upload') prep.current = null;
      else if (failedAt === 'tagging') prep.current?.retag();
    } finally {
      setUploading(false);
      setStage(null);
    }
  };

  return (
    <SafeAreaView style={styles.container}>
      {/* The header is pinned, and the primary Save lives in a footer that
          never scrolls. Both used to sit inside the ScrollView, so after
          filling in the form the only Save control had scrolled off the top
          (TestFlight feedback, build 13). */}
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          accessibilityRole="button"
          accessibilityLabel="Cancel adding this item"
        >
          <Text style={styles.cancelButton}>Cancel</Text>
        </TouchableOpacity>
        <Text style={styles.title}>{batchMode ? 'Add Items' : 'Add Item'}</Text>
        <TouchableOpacity
          onPress={handleSave}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel="Save this item"
        >
          <Text style={[styles.saveButton, busy && styles.saveButtonDisabled]}>
            {busy ? 'Saving...' : 'Save'}
          </Text>
        </TouchableOpacity>
      </View>

      <KeyboardAvoidingView
        style={styles.content}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
      <ScrollView
        style={styles.content}
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
      >

        {batchMode ? (
          <View style={styles.batchSection}>
          <ClosetBatchGrid
            tiles={batch.tiles}
            selectedId={selectedTile}
            onSelect={setSelectedTile}
            onRemove={id => {
              if (id === selectedTile) setSelectedTile(null);
              // What the footer said about "the marked photos" may no longer hold.
              setProblem(null);
              batch.remove(id);
            }}
            onAddMore={() => setShowPhotoModal(true)}
            onCategory={(id, chosen) => {
              setProblem(null);
              batch.setCategory(id, chosen);
            }}
            categories={offeredCategories}
            busy={batch.saving}
          />
          </View>
        ) : (
          <>
        {/* Image Section */}
        <View style={styles.imageSection}>
          {imageUri ? (
            <View style={styles.imageContainer}>
              <Image source={{ uri: imageUri }} style={styles.image} resizeMode="cover" />
              <TouchableOpacity style={styles.changeImageButton} onPress={() => !uploading && setShowPhotoModal(true)}>
                <Text style={styles.changeImageText}>Change Photo</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <Pressable
              ref={tourRef('add.photo')}
              style={({ pressed }) => [styles.imagePlaceholder, pressed && styles.imagePlaceholderPressed]}
              onPress={() => setShowPhotoModal(true)}
              accessibilityRole="button"
              accessibilityLabel="Add a photo of your item"
            >
              <Ionicons name="camera-outline" size={30} color={colors.rust} style={styles.imagePlaceholderIcon} />
              <Text style={styles.imagePlaceholderText}>Add a photo of your item</Text>
              <Text style={styles.imagePlaceholderSubtext}>Tap to get started</Text>
            </Pressable>
          )}
        </View>

        {/* Category Selection */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Category (AI will detect if not selected)</Text>
          <View style={styles.optionsGrid}>
            {CATEGORIES.filter(cat => categoryOffered(cat.id, wardrobeFocus)).map((cat) => (
              <TouchableOpacity
                key={cat.id}
                style={[
                  styles.optionCard,
                  category === cat.id && styles.optionCardSelected,
                ]}
                onPress={() =>setCategory(cat.id)}
              >
                <Text style={[
                  styles.optionLabel,
                  category === cat.id && styles.optionLabelSelected,
                ]}>
                  {cat.label}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>

        {/* Color Selection */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Primary Color (AI will detect if not selected)</Text>
          <View style={styles.colorGrid}>
            {COLORS.map((col) => (
              <TouchableOpacity
                key={col.id}
                style={[
                  styles.colorOption,
                  { backgroundColor: col.hex },
                  col.hex === colors.white && styles.colorOptionWhite,
                  color === col.id && styles.colorOptionSelected,
                ]}
                onPress={() =>setColor(col.id)}
              >
                {color === col.id && (
                  <Ionicons
                    name="checkmark"
                    size={24}
                    color={col.hex === colors.white ? colors.ink : colors.white}
                    style={styles.colorCheckmark}
                  />
                )}
              </TouchableOpacity>
            ))}
          </View>
        </View>

        {/* Brand Input */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Brand (Optional)</Text>
          <TextInput
            style={styles.input}
            placeholder="e.g., Zara, H&M, Nike"
            value={brand}
            onChangeText={setBrand}
            placeholderTextColor={colors.inkFaint}
          />
        </View>

        {/* Price Input */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Purchase Price (Optional)</Text>
          <TextInput
            style={styles.input}
            placeholder="e.g., 45.00"
            value={price}
            onChangeText={setPrice}
            keyboardType="decimal-pad"
            placeholderTextColor={colors.inkFaint}
          />
        </View>

        {/* Notes Input */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Notes (Optional)</Text>
          <TextInput
            style={[styles.input, styles.textArea]}
            placeholder="Add any notes about this item..."
            value={notes}
            onChangeText={setNotes}
            multiline
            numberOfLines={4}
            placeholderTextColor={colors.inkFaint}
          />
        </View>
          </>
        )}

      </ScrollView>

      <View style={styles.footer}>
        {/* One line above the button says where things stand: what is
            needed, what is happening right now, or what went wrong. It used
            to be a spinner at the bottom of the scrolling form, usually off
            the screen, so a ten-second save looked like nothing at all. */}
        {problem ? (
          <Text style={styles.footerProblem} accessibilityRole="alert">
            {problem}
          </Text>
        ) : uploading ? (
          <Text style={styles.footerStatus} accessibilityLiveRegion="polite">
            {STAGE_LINES[stage ?? 'reading']}
          </Text>
        ) : batch.saving ? (
          <Text style={styles.footerStatus} accessibilityLiveRegion="polite">
            {`Adding your pieces… ${batch.progress?.done ?? 0} of ${batch.progress?.total ?? batch.tiles.length}`}
          </Text>
        ) : batchMode ? (
          <Text style={styles.footerHint}>{batchHint(batch.tiles)}</Text>
        ) : !imageUri ? (
          <Text style={styles.footerHint}>Add a photo first — everything else is optional.</Text>
        ) : null}
        {/* One block the first-run guide can put a ring around; it adds no spacing. */}
        <TourTarget id="add.save">
        <Button
          title={busy ? 'Saving…' : batchMode ? `Save ${batch.tiles.length} to closet` : 'Save to closet'}
          variant="primary"
          size="large"
          fullWidth
          loading={busy}
          disabled={!imageUri && !batchMode}
          onPress={handleSave}
        />
        </TourTarget>
      </View>
      </KeyboardAvoidingView>

      <PhotoUploadModal
        visible={showPhotoModal}
        onClose={() =>setShowPhotoModal(false)}
        onPhotoSelected={handlePhotoSelected}
        multiple
        onPhotosSelected={handlePhotosSelected}
      />

      <SuccessAnimation
        visible={showSuccess}
        message={successMessage}
        // Long enough to register; the piece is already saved, so every
        // extra moment here is the member waiting for nothing.
        duration={1000}
        onComplete={() => {
          setShowSuccess(false);
          navigation.goBack();
          // The piece is saved and the closet is back in front: the guide moves on.
          tourSignal('add.saved');
        }}
      />
      {/* This screen is presented over everything, so the guide's overlay at
          the app root sits underneath it: the steps that happen here are
          drawn by this copy instead. */}
      <TourOverlay host="AddClosetItem" />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.card,
  },
  content: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 20,
    borderBottomWidth: 1,
    borderBottomColor: colors.hair,
  },
  title: {
    fontSize: 18,
    fontFamily: fonts.sansSemiBold,
    color: colors.ink,
  },
  cancelButton: {
    fontFamily: fonts.sans,
    fontSize: 16,
    color: colors.inkMuted,
  },
  saveButton: {
    fontSize: 16,
    fontFamily: fonts.sansSemiBold,
    color: colors.rust,
  },
  scrollContent: { paddingBottom: 24 },
  batchSection: {
    padding: 20,
  },
  footer: {
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 16,
    borderTopWidth: 1,
    borderTopColor: colors.hair,
    backgroundColor: colors.card,
  },
  footerHint: {
    fontFamily: fonts.sans,
    fontSize: 12,
    color: colors.inkMuted,
    textAlign: 'center',
    marginBottom: 10,
  },
  footerStatus: {
    fontFamily: fonts.sansMedium,
    fontSize: 13,
    color: colors.ink,
    textAlign: 'center',
    marginBottom: 10,
  },
  footerProblem: {
    fontFamily: fonts.sansMedium,
    fontSize: 13,
    lineHeight: 18,
    color: colors.rust,
    textAlign: 'center',
    marginBottom: 10,
  },
  // Stays rust while saving - a near-invisible grey reads as a broken control.
  saveButtonDisabled: {
    opacity: 0.5,
  },
  imageSection: {
    padding: 20,
  },
  imageContainer: {
    position: 'relative',
  },
  image: {
    borderRadius: radius.sm,
    width: '100%',
    aspectRatio: 0.75,
    backgroundColor: colors.paper,
  },
  changeImageButton: {
    borderRadius: radius.full,
    position: 'absolute',
    bottom: 16,
    left: 16,
    right: 16,
    backgroundColor: 'rgba(0, 0, 0, 0.7)',
    padding: 12,
    alignItems: 'center',
  },
  changeImageText: {
    color: colors.white,
    fontSize: 14,
    fontFamily: fonts.sansSemiBold,
  },
  imagePlaceholder: {
    borderRadius: radius.md,
    aspectRatio: 0.75,
    backgroundColor: colors.paper,
    borderWidth: 2,
    borderColor: colors.hair,
    borderStyle: 'dashed',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 32,
  },
  imagePlaceholderText: {
    fontFamily: fonts.sans,
    fontSize: 16,
    color: colors.inkMuted,
    marginBottom: 8,
    textAlign: 'center',
  },
  imagePlaceholderSubtext: {
    fontFamily: fonts.sans,
    fontSize: 14,
    color: colors.inkFaint,
    textAlign: 'center',
  },
  section: {
    padding: 20,
    paddingTop: 0,
  },
  sectionTitle: {
    fontSize: 16,
    fontFamily: fonts.sansSemiBold,
    color: colors.ink,
    marginBottom: 12,
  },
  optionsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  optionCard: {
    borderRadius: radius.md,
    width: '30%',
    flexGrow: 1,
    // A lone card on the last row must not stretch across the whole form.
    maxWidth: '32%',
    paddingVertical: 18,
    backgroundColor: colors.paper,
    borderWidth: 2,
    borderColor: colors.hair,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 12,
  },
  optionCardSelected: {
    backgroundColor: colors.sand,
    borderColor: colors.ink,
  },
  optionLabel: {
    fontSize: 12,
    fontFamily: fonts.sansSemiBold,
    color: colors.inkMuted,
    textAlign: 'center',
  },
  optionLabelSelected: {
    color: colors.ink,
  },
  colorGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  colorOption: {
    width: 56,
    height: 56,
    borderRadius: radius.full,
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 3,
    borderColor: 'transparent',
  },
  colorOptionWhite: {
    borderColor: colors.hair,
  },
  colorOptionSelected: {
    borderColor: colors.ink,
    borderWidth: 4,
  },
  colorCheckmark: {
    textShadowColor: 'rgba(0, 0, 0, 0.5)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 2,
  },
  input: {
    borderRadius: radius.md,
    backgroundColor: colors.paper,
    borderWidth: 1,
    borderColor: colors.hair,
    padding: 12,
    fontFamily: fonts.sans,
    fontSize: 16,
    color: colors.ink,
  },
  textArea: {
    height: 100,
    textAlignVertical: 'top',
  },
  // Under the finger: the box visibly answers the tap.
  imagePlaceholderPressed: {
    backgroundColor: '#EFE7DB',
    borderColor: colors.rust,
    transform: [{ scale: 0.99 }],
  },
  imagePlaceholderIcon: {
    marginBottom: 10,
  },
});

type SaveStage = ClosetSaveStage;

/** What the footer says under a batch before Save is tapped. */
function batchHint(tiles: Array<{ state: string }>): string {
  const waiting = tiles.filter(tile => tile.state === 'working').length;
  const marked = tiles.filter(tile => ['needs-category', 'upload-failed', 'save-failed'].includes(tile.state)).length;
  if (marked) return marked === 1 ? 'One photo needs a look: tap it.' : `${marked} photos need a look: tap them.`;
  if (waiting) return `Getting ${waiting === 1 ? 'the last one' : `${waiting} of them`} ready - you can tap Save now.`;
  return 'All set. One tap saves them all.';
}

/** What the footer says at each step of a save. */
const STAGE_LINES: Record<SaveStage, string> = {
  reading: 'Getting the photo ready…',
  upload: 'Uploading the photo…',
  tagging: 'Working out the colour and category… a few seconds',
  saving: 'Adding it to your closet…',
};

/** What went wrong, in words the member can act on. */
function saveProblem(error: unknown, stage: SaveStage): string {
  const failedAt: SaveStage = error instanceof ClosetSaveError ? error.stage : stage;
  switch (failedAt) {
    case 'reading':
      return "Couldn't read that photo. Tap Change Photo and pick it again.";
    case 'upload':
      return "Couldn't upload the photo. Check your connection, then tap Save again - nothing you chose is lost.";
    case 'tagging':
      return "Couldn't work out what this piece is. Pick a category above, then tap Save again.";
    default:
      return "Couldn't add it to your closet. Check your connection, then tap Save again.";
  }
}
