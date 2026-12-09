/**
 * The photos of a batch add, as tiles: what each one is, where it stands,
 * and the one thing a member may need to do to it (remove it, or say what it
 * is). See hooks/useClosetBatch for what happens behind each tile.
 */

import React from 'react';
import { View, Text, StyleSheet, Pressable, Image, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { BatchTile } from '../hooks/useClosetBatch';
import { CLOSET_BATCH_MAX } from '../utils/closetPhoto';
import { colors, fonts, radius } from '../theme/designSystem';

interface ClosetBatchGridProps {
  tiles: BatchTile[];
  /** The tile whose category is being set, if any. */
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onRemove: (id: string) => void;
  onAddMore: () => void;
  onCategory: (id: string, category: string) => void;
  /** The categories offered to this member's department. */
  categories: Array<{ id: string; label: string }>;
  /** A save is running: nothing can be removed or added. */
  busy: boolean;
}

/** The line across the bottom of a tile. */
function statusLine(tile: BatchTile, categories: Array<{ id: string; label: string }>): string {
  const chosen = tile.category ? categories.find(c => c.id === tile.category)?.label || tile.category : null;
  switch (tile.state) {
    case 'saved':
      return 'Added';
    case 'saving':
      return 'Adding…';
    case 'upload-failed':
      return "Couldn't upload";
    case 'save-failed':
      return "Couldn't add";
    case 'needs-category':
      return 'Pick a category';
    case 'ready':
      return chosen ? `${chosen} (your pick)` : tile.found || 'Tagged';
    default:
      return chosen ? `${chosen} · getting ready…` : 'Getting ready…';
  }
}

export default function ClosetBatchGrid({
  tiles,
  selectedId,
  onSelect,
  onRemove,
  onAddMore,
  onCategory,
  categories,
  busy,
}: ClosetBatchGridProps) {
  const selected = tiles.find(tile => tile.id === selectedId) || null;

  return (
    <View>
      <Text style={styles.count}>
        {tiles.length} {tiles.length === 1 ? 'photo' : 'photos'}
      </Text>
      <Text style={styles.help}>
        Each piece is tagged for you. Tap a photo if you want to set its category yourself.
      </Text>

      <View style={styles.grid}>
        {tiles.map((tile, index) => {
          const attention = tile.state === 'needs-category' || tile.state === 'upload-failed' || tile.state === 'save-failed';
          const spinning = tile.state === 'working' || tile.state === 'saving';
          return (
            <Pressable
              key={tile.id}
              style={({ pressed }) => [
                styles.tile,
                tile.id === selectedId && styles.tileSelected,
                attention && styles.tileAttention,
                pressed && styles.tilePressed,
              ]}
              onPress={() => !busy && onSelect(tile.id === selectedId ? null : tile.id)}
              accessibilityRole="button"
              accessibilityLabel={`Photo ${index + 1}: ${statusLine(tile, categories)}`}
            >
              {tile.preview ? (
                <Image source={{ uri: tile.preview }} style={styles.photo} resizeMode="cover" resizeMethod="resize" />
              ) : (
                <View style={[styles.photo, styles.photoWaiting]} />
              )}
              <View style={[styles.status, attention && styles.statusAttention, tile.state === 'saved' && styles.statusSaved]}>
                {spinning && <ActivityIndicator size="small" color={colors.white} style={styles.statusSpinner} />}
                {tile.state === 'saved' && <Ionicons name="checkmark" size={14} color={colors.white} style={styles.statusSpinner} />}
                <Text style={styles.statusText} numberOfLines={1}>
                  {statusLine(tile, categories)}
                </Text>
              </View>
              {!busy && tile.state !== 'saved' && (
                <Pressable
                  style={({ pressed }) => [styles.remove, pressed && styles.removePressed]}
                  onPress={() => onRemove(tile.id)}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel={`Remove photo ${index + 1}`}
                >
                  <Ionicons name="close" size={14} color={colors.white} />
                </Pressable>
              )}
            </Pressable>
          );
        })}

        {!busy && tiles.length < CLOSET_BATCH_MAX && (
          <Pressable
            style={({ pressed }) => [styles.tile, styles.addMore, pressed && styles.addMorePressed]}
            onPress={onAddMore}
            accessibilityRole="button"
            accessibilityLabel="Add more photos"
          >
            <Ionicons name="add" size={26} color={colors.rust} />
            <Text style={styles.addMoreText}>Add more</Text>
          </Pressable>
        )}
      </View>

      {selected && !busy && selected.state !== 'saved' && (
        <View style={styles.picker}>
          <Text style={styles.pickerTitle}>Category for the selected photo</Text>
          <View style={styles.chips}>
            {categories.map(category => {
              const on = selected.category === category.id;
              return (
                <Pressable
                  key={category.id}
                  style={({ pressed }) => [styles.chip, on && styles.chipOn, pressed && styles.chipPressed]}
                  onPress={() => onCategory(selected.id, category.id)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: on }}
                >
                  <Text style={[styles.chipText, on && styles.chipTextOn]}>{category.label}</Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  count: {
    fontFamily: fonts.serif,
    fontSize: 24,
    color: colors.ink,
  },
  help: {
    fontFamily: fonts.sans,
    fontSize: 13,
    lineHeight: 19,
    color: colors.inkMuted,
    marginTop: 4,
    marginBottom: 16,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  tile: {
    // Two to a row on a phone; the gap is 12, so a little under half each.
    width: '47%',
    flexGrow: 1,
    maxWidth: '48.5%',
    aspectRatio: 0.75,
    borderRadius: radius.md,
    overflow: 'hidden',
    backgroundColor: colors.paper,
    borderWidth: 2,
    borderColor: colors.hair,
  },
  tileSelected: {
    borderColor: colors.ink,
  },
  tileAttention: {
    borderColor: colors.rust,
  },
  tilePressed: {
    opacity: 0.85,
  },
  photo: {
    width: '100%',
    height: '100%',
  },
  photoWaiting: {
    backgroundColor: colors.sand,
  },
  status: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 7,
    paddingHorizontal: 8,
    backgroundColor: 'rgba(26, 22, 18, 0.72)',
  },
  statusAttention: {
    backgroundColor: colors.rust,
  },
  statusSaved: {
    backgroundColor: 'rgba(26, 22, 18, 0.9)',
  },
  statusSpinner: {
    marginRight: 6,
    transform: [{ scale: 0.7 }],
  },
  statusText: {
    flexShrink: 1,
    fontFamily: fonts.sansSemiBold,
    fontSize: 12,
    color: colors.white,
  },
  remove: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 26,
    height: 26,
    borderRadius: radius.full,
    backgroundColor: 'rgba(26, 22, 18, 0.8)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  removePressed: {
    backgroundColor: colors.rust,
  },
  addMore: {
    borderStyle: 'dashed',
    alignItems: 'center',
    justifyContent: 'center',
  },
  addMorePressed: {
    backgroundColor: '#EFE7DB',
    borderColor: colors.rust,
  },
  addMoreText: {
    fontFamily: fonts.sansSemiBold,
    fontSize: 13,
    color: colors.inkMuted,
    marginTop: 4,
  },
  picker: {
    marginTop: 20,
  },
  pickerTitle: {
    fontFamily: fonts.sansSemiBold,
    fontSize: 14,
    color: colors.ink,
    marginBottom: 10,
  },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: radius.full,
    backgroundColor: colors.paper,
    borderWidth: 1.5,
    borderColor: colors.hair,
  },
  chipOn: {
    backgroundColor: colors.sand,
    borderColor: colors.ink,
  },
  chipPressed: {
    opacity: 0.8,
  },
  chipText: {
    fontFamily: fonts.sansSemiBold,
    fontSize: 13,
    color: colors.inkMuted,
  },
  chipTextOn: {
    color: colors.ink,
  },
});
