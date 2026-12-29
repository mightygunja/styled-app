import React from 'react';
import { Pressable, StyleProp, StyleSheet, Text, View, ViewStyle } from 'react-native';
import { colors, fonts, radius } from '../theme/designSystem';
import { haptics } from '../utils/haptics';

interface ChipProps {
  label: string;
  active?: boolean;
  onPress?: () => void;
  style?: StyleProp<ViewStyle>;
}

/**
 * A pill that is either chosen or not.
 *
 * Built from the plainest parts there are - React Native's own Pressable
 * around a plain View - on purpose. It used to be a gesture-handler
 * touchable wrapped in a Reanimated component, with the chosen/not-chosen
 * colours on that same animated element. On the iPhone app, in the row of
 * occasions above today's look, tapping one pill lit a different one: the
 * colours were being changed by React at the very moment two animation
 * systems were also writing to that element, and the screen was left
 * showing the previous answer. A plain View is only ever written to by
 * React, so what is lit is always what was chosen; and Pressable is the
 * touchable a ScrollView knows how to share a finger with.
 *
 * `style` from the caller is split: where the pill sits (margins, flex,
 * alignSelf) goes on the touchable, anything about its look goes on the pill.
 */
export default function Chip({ label, active = false, onPress, style }: ChipProps) {
  const { outer, inner } = splitStyle(style);

  const handlePress = () => {
    haptics.select();
    onPress?.();
  };

  return (
    <Pressable
      onPress={handlePress}
      disabled={!onPress}
      // The pill is about 34pt tall; this brings the target up to a finger's
      // size without reaching into the pill next to it (they sit 8 apart).
      hitSlop={CHIP_HIT_SLOP}
      accessibilityRole="button"
      accessibilityState={{ selected: active, disabled: !onPress }}
      style={({ pressed }) => [styles.touch, outer, pressed && styles.pressed]}
    >
      <View style={[styles.chip, active && styles.chipActive, inner]}>
        <Text style={[styles.label, active && styles.labelActive]}>{label.toUpperCase()}</Text>
      </View>
    </Pressable>
  );
}

export const CHIP_HIT_SLOP = { top: 6, bottom: 6, left: 3, right: 3 };

/** Whether a style belongs to where the pill sits, not to how it looks. */
export function isPlacementStyle(key: string): boolean {
  return /^(margin|flex|alignSelf$|position$|top$|bottom$|left$|right$|zIndex$)/.test(key);
}

function splitStyle(style: StyleProp<ViewStyle> | undefined): { outer: ViewStyle; inner: ViewStyle } {
  const outer: Record<string, unknown> = {};
  const inner: Record<string, unknown> = {};
  Object.entries((StyleSheet.flatten(style) || {}) as Record<string, unknown>).forEach(([key, value]) => {
    (isPlacementStyle(key) ? outer : inner)[key] = value;
  });
  return { outer: outer as ViewStyle, inner: inner as ViewStyle };
}

const styles = StyleSheet.create({
  touch: {
    flexShrink: 0,
    alignSelf: 'flex-start',
  },
  pressed: {
    opacity: 0.7,
  },
  chip: {
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.hair,
    backgroundColor: 'transparent',
    paddingVertical: 8,
    paddingHorizontal: 16,
    justifyContent: 'center',
    alignItems: 'center',
  },
  chipActive: {
    backgroundColor: colors.ink,
    borderColor: colors.ink,
  },
  label: {
    fontFamily: fonts.sansMedium,
    fontSize: 11,
    lineHeight: 16,
    letterSpacing: 1.4,
    color: colors.ink,
  },
  labelActive: {
    color: colors.bone,
  },
});
