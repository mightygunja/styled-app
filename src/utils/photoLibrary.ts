import * as ImagePicker from 'expo-image-picker';

/**
 * Opens the system photo picker as the direct result of a tap.
 *
 * Two rules live here so no screen has to remember them (both were broken on
 * the closet's photo dialog until 2026-12-09, and on three more screens):
 *
 *  - No permission is asked for. The system picker runs outside the app and
 *    hands back only the photos the member chooses, so it needs none. Asking
 *    anyway meant one "Don't Allow" locked a member out of adding photos.
 *  - Nothing is awaited before the picker is launched. A browser (Safari
 *    above all) opens a file chooser only while it still counts as the
 *    result of the tap; anything awaited first can make it silently not open.
 *    So call this straight from onPress, before any other await.
 *
 * A second tap inside a second is ignored, so a double tap cannot ask for
 * two pickers at once. It is a time window, not a "busy" flag, on purpose:
 * older browsers never report that a file chooser was cancelled, and a flag
 * would leave the button dead for the rest of the visit.
 */
let lastOpened = 0;

export function openPhotoLibrary(options: ImagePicker.ImagePickerOptions): Promise<ImagePicker.ImagePickerResult> {
  const now = Date.now();
  if (now - lastOpened < 1000) return Promise.resolve({ canceled: true, assets: null });
  lastOpened = now;
  return ImagePicker.launchImageLibraryAsync(options);
}
