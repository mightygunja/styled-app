import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Image,
  ScrollView,
  TextInput,
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { readImageAsBase64 } from '../utils/imageData';
import { useNavigation } from '@react-navigation/native';
import { getCurrentUserId, closetAPI } from '../services/api';
import PhotoUploadModal from '../components/PhotoUploadModal';
import SuccessAnimation from '../components/SuccessAnimation';
import Button from '../components/Button';
import { useWardrobeFocus } from '../hooks/useWardrobeFocus';
import { categoryOffered } from '../services/departmentFit';
import { colors, radius, fonts } from '../theme/designSystem';
import { ratingPrompt } from '../services/ratingPrompt';
import { TourOverlay, TourTarget, tourRef, tourSignal } from '../tour/Tour';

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
  const [showPhotoModal, setShowPhotoModal] = useState(false);
  const [showSuccess, setShowSuccess] = useState(false);

  const handlePhotoSelected = (uri: string) => {
    setImageUri(uri);
    // The first-run guide's "take its picture" step ends here (no-op otherwise).
    tourSignal('add.photo');
  };

  // Leaving this screen without saving takes the guide back to "+ ADD". After
  // a save the guide has already moved on, so this is then ignored.
  useEffect(() => () => tourSignal('add.closed'), []);

  const handleSave = async () => {
    if (!imageUri) {
      Alert.alert('Image required', 'Please select or take a photo of your item.');
      return;
    }

    setUploading(true);

    try {
      // Convert image to base64 with very small size
      console.log('Converting image to base64...');
      const base64 = await readImageAsBase64(imageUri);
      const base64Image = `data:image/jpeg;base64,${base64}`;
      
      console.log('Sending to API...');
      
      // Send to API - Firebase will upload to Storage
      const itemData: any = {
        userId: getCurrentUserId(),
        imageBase64: base64Image, // Firebase API expects imageBase64
        tags: [],
        seasons: [],
      };
      
      if (category) itemData.category = category;
      if (color) itemData.color = color;
      if (brand) itemData.brand = brand;
      if (notes) itemData.notes = notes;
      if (price && !isNaN(parseFloat(price))) itemData.price = parseFloat(price);
      
      const response = await closetAPI.createItem(itemData);

      console.log('Item saved:', response.data);
      
      // Show success animation
      setShowSuccess(true);
      // A piece added: counted toward the rating prompt (ratingPolicy.ts).
      ratingPrompt.goodMoment();
    } catch (error) {
      console.error('Error saving item:', error);
      Alert.alert('Error', 'Failed to save item. Please try again.');
    } finally {
      setUploading(false);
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
        <Text style={styles.title}>Add Item</Text>
        <TouchableOpacity
          onPress={handleSave}
          disabled={uploading}
          accessibilityRole="button"
          accessibilityLabel="Save this item"
        >
          <Text style={[styles.saveButton, uploading && styles.saveButtonDisabled]}>
            {uploading ? 'Saving...' : 'Save'}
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

        {/* Image Section */}
        <View style={styles.imageSection}>
          {imageUri ? (
            <View style={styles.imageContainer}>
              <Image source={{ uri: imageUri }} style={styles.image} resizeMode="cover" />
              <TouchableOpacity style={styles.changeImageButton} onPress={() =>setShowPhotoModal(true)}>
                <Text style={styles.changeImageText}>Change Photo</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <TouchableOpacity 
              ref={tourRef('add.photo')}
              style={styles.imagePlaceholder}
              onPress={() =>setShowPhotoModal(true)}
              activeOpacity={0.8}
            >
                            <Text style={styles.imagePlaceholderText}>Add a photo of your item</Text>
              <Text style={styles.imagePlaceholderSubtext}>Tap to get started</Text>
            </TouchableOpacity>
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

        {uploading && (
          <View style={styles.uploadingOverlay}>
            <ActivityIndicator size="large" color={colors.ink} />
            <Text style={styles.uploadingText}>Uploading your item...</Text>
          </View>
        )}
      </ScrollView>

      <View style={styles.footer}>
        {!imageUri && (
          <Text style={styles.footerHint}>Add a photo first — everything else is optional.</Text>
        )}
        {/* One block the first-run guide can put a ring around; it adds no spacing. */}
        <TourTarget id="add.save">
        <Button
          title={uploading ? 'Saving…' : 'Save to closet'}
          variant="primary"
          size="large"
          fullWidth
          loading={uploading}
          disabled={!imageUri}
          onPress={handleSave}
        />
        </TourTarget>
      </View>
      </KeyboardAvoidingView>
      
      <PhotoUploadModal
        visible={showPhotoModal}
        onClose={() =>setShowPhotoModal(false)}
        onPhotoSelected={handlePhotoSelected}
      />
      
      <SuccessAnimation
        visible={showSuccess}
        message="Item added to closet"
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
  uploadingOverlay: {
    padding: 40,
    alignItems: 'center',
  },
  uploadingText: {
    marginTop: 16,
    fontFamily: fonts.sans,
    fontSize: 16,
    color: colors.inkMuted,
  },
});
