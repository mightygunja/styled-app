/**
 * A piece's photo in a frame, framed by what the photo is.
 *
 * A photo of a product is never cropped (owner's rule, 2026-12-10): the
 * whole photo is shown, and whatever part of the frame it does not reach is
 * filled with the photo's own background colour, so no edge shows. Only a
 * photo known to be of a person wearing the piece fills its frame, cropped
 * around where the piece is. See services/trendCover.ts for the rule.
 */

import React, { useState } from 'react';
import { Image, LayoutChangeEvent, StyleProp, StyleSheet, View, ViewStyle } from 'react-native';
import { Product } from '../models/product';
import { photoFit } from '../services/trendCover';

interface Props {
  product: Pick<Product, 'imageUrl' | 'category' | 'photoShows'>;
  /** Sizes the frame. The photo is laid inside it. */
  style?: StyleProp<ViewStyle>;
}

export default function PiecePhoto({ product, style }: Props) {
  const fit = photoFit(product);
  const [frame, setFrame] = useState<{ width: number; height: number } | null>(null);
  const onLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    if (!frame || Math.abs(frame.width - width) > 0.5 || Math.abs(frame.height - height) > 0.5) {
      setFrame({ width, height });
    }
  };

  let photo: React.ReactNode = null;
  if (fit.mode === 'whole' || !fit.ratio) {
    photo = <Image source={{ uri: product.imageUrl }} style={StyleSheet.absoluteFill} resizeMode="contain" />;
  } else if (frame && frame.width > 0 && frame.height > 0) {
    // The photo at the frame's full width; if that is not tall enough, at
    // its full height instead. Whichever way it overflows, it is slid so the
    // piece stays in view.
    const atWidth = frame.width / fit.ratio;
    const tall = atWidth >= frame.height;
    const width = tall ? frame.width : frame.height * fit.ratio;
    const height = tall ? atWidth : frame.height;
    const top = tall ? -(height - frame.height) * fit.focusY : 0;
    const left = tall ? 0 : -(width - frame.width) / 2;
    photo = (
      <Image
        source={{ uri: product.imageUrl }}
        style={{ position: 'absolute', top, left, width, height }}
        resizeMode="cover"
      />
    );
  }

  return (
    <View style={[styles.frame, { backgroundColor: fit.ground }, style]} onLayout={onLayout}>
      {photo}
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    overflow: 'hidden',
  },
});
