import { Image } from 'react-native';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';

/**
 * Width a photo is kept at. 1200 is past what a phone shows a piece at and
 * what the tagging model looks at; the 1600 used before made every upload
 * about twice the size for nothing anyone could see, and the upload is the
 * part of a save that a slow connection stretches.
 */
export const CLOSET_PHOTO_WIDTH = 1200;

/** How many pieces can be added in one go. */
export const CLOSET_BATCH_MAX = 20;

function imageSize(uri: string): Promise<{ width: number; height: number } | null> {
  return new Promise(resolve => {
    Image.getSize(
      uri,
      (width, height) => resolve({ width, height }),
      () => resolve(null)
    );
  });
}

/**
 * The photo, downsized when it is wider than it is ever shown. Never
 * upscales, and never fails: if the resize cannot be done the file is handed
 * back as it stands - a photo is never lost to an optimisation.
 */
export async function fitForCloset(uri: string): Promise<string> {
  try {
    const size = await imageSize(uri);
    if (size && size.width > CLOSET_PHOTO_WIDTH) {
      const result = await manipulateAsync(uri, [{ resize: { width: CLOSET_PHOTO_WIDTH } }], {
        compress: 0.8,
        format: SaveFormat.JPEG,
      });
      return result.uri;
    }
  } catch (error) {
    console.error('Error preparing photo:', error);
  }
  return uri;
}
