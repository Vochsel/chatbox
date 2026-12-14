import { createVideoPlayer, type VideoPlayer, type VideoThumbnail } from "expo-video";
import { useEffect, useReducer } from "react";

// Still frames for video bubbles and the composer tray, made once per video
// and kept in a small cache. Each still needs a native player for a moment,
// so at most two are made at a time and each player is released straight
// after: a chat full of videos never holds a player per bubble (Android has
// only a handful of hardware decoders).

type Entry = {
  thumb?: VideoThumbnail;
  failedAt?: number;
  waiters: Set<() => void>;
};

const MAX_ENTRIES = 60;
const CONCURRENCY = 2;
const RETRY_AFTER_MS = 60_000;
const READY_TIMEOUT_MS = 20_000;

const cache = new Map<string, Entry>();
const queue: string[] = [];
let running = 0;

function ready(player: VideoPlayer): Promise<void> {
  if (player.status === "readyToPlay") return Promise.resolve();
  return new Promise((resolve, reject) => {
    const done = (error?: Error) => {
      clearTimeout(timer);
      sub.remove();
      if (error) reject(error);
      else resolve();
    };
    const timer = setTimeout(() => done(new Error("The video took too long to load")), READY_TIMEOUT_MS);
    const sub = player.addListener("statusChange", ({ status, error }) => {
      if (status === "readyToPlay") done();
      else if (status === "error") done(new Error(error?.message ?? "The video could not be loaded"));
    });
  });
}

async function makeStill(uri: string): Promise<VideoThumbnail> {
  const player = createVideoPlayer(uri);
  try {
    player.muted = true;
    await ready(player);
    const [thumb] = await player.generateThumbnailsAsync([0], { maxWidth: 640, maxHeight: 640 });
    if (!thumb) throw new Error("No frame");
    return thumb;
  } finally {
    player.release();
  }
}

function evict() {
  for (const [uri, entry] of cache) {
    if (cache.size <= MAX_ENTRIES) return;
    if (!entry.waiters.size && (entry.thumb || entry.failedAt)) cache.delete(uri);
  }
}

function pump() {
  while (running < CONCURRENCY && queue.length) {
    const uri = queue.shift()!;
    const entry = cache.get(uri);
    if (!entry || entry.thumb) continue;
    // Nobody is showing it any more (it scrolled away): ask again when it returns.
    if (!entry.waiters.size) {
      cache.delete(uri);
      continue;
    }
    running++;
    makeStill(uri)
      .then(
        (thumb) => {
          entry.thumb = thumb;
        },
        () => {
          entry.failedAt = Date.now();
        },
      )
      .finally(() => {
        running--;
        for (const wake of [...entry.waiters]) wake();
        evict();
        pump();
      });
  }
}

/** A still frame of the video at `uri`, or null while it is being made (or if it can't be). */
export function useVideoPoster(uri: string | undefined): VideoThumbnail | null {
  const [, wake] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!uri) return;
    let entry = cache.get(uri);
    if (entry?.failedAt && Date.now() - entry.failedAt > RETRY_AFTER_MS) {
      cache.delete(uri);
      entry = undefined;
    }
    if (entry) {
      // Keep recently shown stills at the end, so they're the last to go.
      cache.delete(uri);
      cache.set(uri, entry);
      if (entry.thumb || entry.failedAt) return;
      entry.waiters.add(wake);
      return () => void entry.waiters.delete(wake);
    }
    const fresh: Entry = { waiters: new Set([wake]) };
    cache.set(uri, fresh);
    queue.push(uri);
    evict();
    pump();
    return () => void fresh.waiters.delete(wake);
  }, [uri]);
  return uri ? (cache.get(uri)?.thumb ?? null) : null;
}
