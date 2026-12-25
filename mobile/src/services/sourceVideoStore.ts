import { Platform } from 'react-native';
import { File, Paths } from 'expo-file-system';

export interface StoredSourceVideo {
  uri: string;
  mimeType?: string | null;
  fileName?: string | null;
  savedAt: string;
}

const INDEX_FILENAME = 'toorex-source-videos-v1.json';
const MAX_STORED_ENTRIES = 25;

const memoryStore = new Map<string, StoredSourceVideo>();
let diskLoaded = false;

async function ensureLoadedFromDisk(): Promise<void> {
  if (diskLoaded || Platform.OS === 'web') {
    diskLoaded = true;
    return;
  }
  diskLoaded = true;
  try {
    const file = new File(Paths.document, INDEX_FILENAME);
    if (!file.exists) return;
    const raw = await file.text();
    const parsed = JSON.parse(raw) as Record<string, StoredSourceVideo>;
    if (parsed && typeof parsed === 'object') {
      for (const [scriptId, entry] of Object.entries(parsed)) {
        if (entry && typeof entry.uri === 'string' && entry.uri.trim()) {
          memoryStore.set(scriptId, entry);
        }
      }
    }
  } catch {
    // Ignore corrupted or unavailable index file
  }
}

async function persistToDisk(): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    const entries = Array.from(memoryStore.entries())
      .sort((a, b) => b[1].savedAt.localeCompare(a[1].savedAt))
      .slice(0, MAX_STORED_ENTRIES);
    memoryStore.clear();
    for (const [k, v] of entries) {
      memoryStore.set(k, v);
    }
    const obj: Record<string, StoredSourceVideo> = {};
    for (const [k, v] of entries) {
      obj[k] = v;
    }
    const file = new File(Paths.document, INDEX_FILENAME);
    file.write(JSON.stringify(obj));
  } catch {
    // Best-effort persistence only
  }
}

/**
 * Remembers the local URI of the user's uploaded source video for a generated script
 * so tapping "Tạo Video" / "Create Video" can reuse it directly in 1 tap.
 */
export async function saveSourceVideoForScript(
  scriptId: string,
  video: { uri: string; mimeType?: string | null; fileName?: string | null }
): Promise<void> {
  if (!scriptId || !video.uri.trim()) return;
  await ensureLoadedFromDisk();
  memoryStore.set(scriptId, {
    uri: video.uri.trim(),
    mimeType: video.mimeType ?? null,
    fileName: video.fileName ?? null,
    savedAt: new Date().toISOString()
  });
  await persistToDisk();
}

/**
 * Returns the remembered source video if it is still accessible on the device.
 * Returns `null` when missing or purged by the OS, signalling the UI to let the user re-pick.
 */
export async function getAvailableSourceVideo(
  scriptId: string
): Promise<StoredSourceVideo | null> {
  if (!scriptId) return null;
  await ensureLoadedFromDisk();
  const entry = memoryStore.get(scriptId);
  if (!entry || !entry.uri) return null;

  if (Platform.OS === 'web') {
    return entry;
  }

  try {
    const file = new File(entry.uri);
    if (file.exists) {
      return entry;
    }
  } catch {
    // If URI cannot be inspected as a local File, fall back to re-picking safely
  }

  memoryStore.delete(scriptId);
  await persistToDisk();
  return null;
}

export async function removeSourceVideoForScript(
  scriptId: string
): Promise<void> {
  if (!scriptId) return;
  await ensureLoadedFromDisk();
  if (memoryStore.delete(scriptId)) {
    await persistToDisk();
  }
}
