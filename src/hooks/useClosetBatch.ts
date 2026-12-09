/**
 * Adding several pieces to the closet in one go.
 *
 * A member photographing a wardrobe used to add it one piece at a time: open
 * the dialog, pick a photo, confirm it, save, and start again - six or seven
 * taps a piece. Here every photo chosen (or taken) becomes a tile, each tile
 * is uploaded and tagged on its own as soon as it appears, and one Save
 * writes them all.
 *
 * Each tile uses the same early-start work as a single piece
 * (closetAPI.preparePhoto), so the rules are the same too: a piece is saved
 * with what the tagging found or with the category the member set by hand,
 * an upload that is removed or abandoned is taken back out of storage, and a
 * failure keeps the photo on screen with what to do about it.
 */

import { useEffect, useRef, useState } from 'react';
import { closetAPI, getCurrentUserId } from '../services/api';
import { ClosetPhotoPrep, ClosetSaveError } from '../services/firebaseApi';
import { readImageAsBase64 } from '../utils/imageData';
import { fitForCloset, CLOSET_BATCH_MAX } from '../utils/closetPhoto';
import { limiter } from '../utils/limiter';

export type BatchTileState =
  | 'working' // being resized, uploaded or tagged
  | 'ready' // tagged, or given a category by hand
  | 'needs-category' // the tagging failed and nothing says what it is
  | 'upload-failed'
  | 'save-failed'
  | 'saving'
  | 'saved';

export interface BatchTile {
  id: string;
  /** The photo as picked. */
  uri: string;
  /** The downsized copy, once made: what the tile shows and what is uploaded. */
  preview?: string;
  state: BatchTileState;
  /** What the tagging found, e.g. "Blouse · white". */
  found?: string;
  /** The category the member set by hand; it wins over the tagging. */
  category?: string;
}

export interface BatchSaveResult {
  /** Pieces added by this Save. */
  saved: number;
  /** Photos still on screen that could not be added. */
  left: number;
  /** Pieces added since the screen was opened. */
  total: number;
}

const capital = (text: string) => (text ? text.charAt(0).toUpperCase() + text.slice(1) : text);

/** "Blouse · white" from what the tagging returned. */
function describe(tags: any): string {
  const what = String(tags?.subcategory || tags?.category || '').trim();
  const colour = String(tags?.color || '').trim();
  return [capital(what), colour.toLowerCase()].filter(Boolean).join(' · ') || 'Tagged';
}

export function useClosetBatch() {
  const [tiles, setTiles] = useState<BatchTile[]>([]);
  const [saving, setSaving] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);

  // The latest tiles, for code that runs after an await.
  const latest = useRef<BatchTile[]>([]);
  latest.current = tiles;

  const preps = useRef(new Map<string, ClosetPhotoPrep>()).current;
  const pipelines = useRef(new Map<string, Promise<void>>()).current;
  // Tiles the member removed (or the whole screen, once closed).
  const gone = useRef(new Set<string>()).current;
  // Resizing is the phone's own work and heavy on memory: two at a time.
  // Upload plus tagging is waiting on the network: four at a time.
  const resizeTurn = useRef(limiter(2)).current;
  const networkTurn = useRef(limiter(4)).current;
  const counter = useRef(0);
  const added = useRef(0);
  const mounted = useRef(true);
  const busy = useRef(false);

  const patch = (id: string, change: Partial<BatchTile>) => {
    if (!mounted.current) return;
    setTiles(list =>
      list.map(tile => {
        if (tile.id !== id) return tile;
        const next = { ...tile, ...change };
        // A category set by hand while the tagging was still running (or
        // after it failed) is all a piece needs.
        if (next.state === 'needs-category' && next.category) next.state = 'ready';
        return next;
      })
    );
  };

  /** Resize, upload and tag one photo. Settles when there is nothing left to wait for. */
  const start = (id: string, uri: string) => {
    const fitted = resizeTurn(() => fitForCloset(uri));
    void fitted.then(preview => patch(id, { preview }));
    const work = networkTurn(async () => {
      const photo = await fitted;
      if (gone.has(id)) return;
      const prep = closetAPI.preparePhoto(readImageAsBase64(photo).then(base64 => `data:image/jpeg;base64,${base64}`));
      preps.set(id, prep);
      const uploaded = await prep.upload;
      if (gone.has(id)) {
        prep.discard();
        return;
      }
      if (!uploaded.ok) {
        patch(id, { state: 'upload-failed' });
        return;
      }
      const tagged = await prep.tagging;
      if (gone.has(id)) return;
      patch(id, tagged.ok ? { state: 'ready', found: describe(tagged.value) } : { state: 'needs-category' });
    }).catch(error => {
      console.error('Could not prepare a photo:', error);
      patch(id, { state: 'upload-failed' });
    });
    pipelines.set(id, work);
  };

  /** Adds photos as tiles. Returns how many were left out because the batch is full. */
  const add = (uris: string[]): number => {
    const room = Math.max(0, CLOSET_BATCH_MAX - latest.current.length);
    const fresh: BatchTile[] = uris.slice(0, room).map(uri => ({ id: `photo-${(counter.current += 1)}`, uri, state: 'working' }));
    if (fresh.length) {
      // Kept in step at once, so a second add in the same moment counts these.
      latest.current = [...latest.current, ...fresh];
      setTiles(list => [...list, ...fresh]);
      fresh.forEach(tile => start(tile.id, tile.uri));
    }
    return uris.length - fresh.length;
  };

  const remove = (id: string) => {
    gone.add(id);
    // Taken back out of storage (unless a save has it, which cannot happen
    // here: tiles cannot be removed while saving).
    preps.get(id)?.discard();
    setTiles(list => list.filter(tile => tile.id !== id));
  };

  const setCategory = (id: string, category: string) => {
    setTiles(list =>
      list.map(tile =>
        tile.id === id ? { ...tile, category, state: tile.state === 'needs-category' ? 'ready' : tile.state } : tile
      )
    );
  };

  /** Writes every photo that is not yet in the closet. One tap, however many there are. */
  const save = async (): Promise<BatchSaveResult> => {
    if (busy.current) return { saved: 0, left: 0, total: added.current };
    busy.current = true;
    const todo = latest.current.filter(tile => tile.state !== 'saved');
    setSaving(true);
    let done = 0;
    setProgress({ done, total: todo.length });

    const results = await Promise.all(
      todo.map(async tile => {
        // A photo that never uploaded is sent again rather than given up on.
        if (tile.state === 'upload-failed') {
          patch(tile.id, { state: 'working' });
          start(tile.id, tile.uri);
        }
        await pipelines.get(tile.id);
        const prep = preps.get(tile.id);
        // The category as it stands now, not as it was when Save was tapped.
        const now = latest.current.find(candidate => candidate.id === tile.id);
        if (!prep || !now || gone.has(tile.id)) return false;

        patch(tile.id, { state: 'saving' });
        try {
          const data: any = { userId: getCurrentUserId(), tags: [], seasons: [] };
          if (now.category) data.category = now.category;
          await closetAPI.createItem(data, undefined, prep);
          added.current += 1;
          done += 1;
          if (mounted.current) setProgress({ done, total: todo.length });
          patch(tile.id, { state: 'saved' });
          return true;
        } catch (error) {
          const stage = error instanceof ClosetSaveError ? error.stage : 'saving';
          if (stage === 'tagging') {
            // Tried again in the meantime; the member can also just pick.
            prep.retag();
            patch(tile.id, { state: 'needs-category' });
          } else if (stage === 'reading' || stage === 'upload') {
            patch(tile.id, { state: 'upload-failed' });
          } else {
            patch(tile.id, { state: 'save-failed' });
          }
          return false;
        }
      })
    );

    const saved = results.filter(Boolean).length;
    const left = todo.length - saved;
    busy.current = false;
    if (mounted.current) {
      setSaving(false);
      setProgress(null);
      // What was added leaves the screen; what was not stays, marked.
      if (left) setTiles(list => list.filter(tile => tile.state !== 'saved'));
    }
    return { saved, left, total: added.current };
  };

  // Closing the screen: photos uploaded ahead of a save that never came are
  // removed again. (A saved piece's upload is held by its save and stays.)
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      latest.current.forEach(tile => gone.add(tile.id));
      preps.forEach(prep => prep.discard());
    };
  }, []);

  return { tiles, saving, progress, add, remove, setCategory, save };
}
