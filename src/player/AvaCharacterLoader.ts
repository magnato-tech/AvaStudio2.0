import { CharacterProject } from '../types/studio';
import {
  FirebaseStoredConfig,
  loadPublishedCharacterFromFirestore,
  loadPublishedManifestFromFirestore,
  PublishedCharacterManifest,
} from '../storage/firestoreDb';

const CACHE_DB_NAME = 'ava_player_cache_db';
const CACHE_STORE = 'published_characters';

export interface CachedPublishedCharacter {
  manifest: PublishedCharacterManifest;
  project: CharacterProject;
}

export interface LoadCharacterResult {
  project: CharacterProject;
  source: 'firestore-fresh' | 'indexeddb-cache' | 'fallback';
  publishedVersion: number | null;
}

function openCacheDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB utilgjengelig'));
      return;
    }
    const req = indexedDB.open(CACHE_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(CACHE_STORE)) {
        db.createObjectStore(CACHE_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function readCached(characterId: string): Promise<CachedPublishedCharacter | null> {
  try {
    const db = await openCacheDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(CACHE_STORE, 'readonly');
      const req = tx.objectStore(CACHE_STORE).get(characterId);
      req.onsuccess = () => resolve((req.result as CachedPublishedCharacter | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

async function writeCached(
  characterId: string,
  entry: CachedPublishedCharacter
): Promise<void> {
  try {
    const db = await openCacheDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(CACHE_STORE, 'readwrite');
      const req = tx.objectStore(CACHE_STORE).put(entry, characterId);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch {
    // Non-fatal
  }
}

/**
 * Loads a published Ava character using the 1-read manifest strategy:
 * 1. Reads ONLY the 1 KB manifest doc (`ava_published_characters/{characterId}`)
 * 2. If `publishedVersion` matches local IndexedDB cache -> 0 extra Firestore reads!
 * 3. If newer -> downloads updated poses & transitions and updates IndexedDB cache.
 * 4. If offline or unpublished -> falls back cleanly to local cache or `fallbackProject`.
 */
export async function loadPublishedCharacterWithCache(
  characterId: string,
  opts?: {
    firebaseConfig?: FirebaseStoredConfig;
    fallbackProject?: CharacterProject;
  }
): Promise<LoadCharacterResult | null> {
  const cached = await readCached(characterId);

  try {
    const manifest = await loadPublishedManifestFromFirestore(characterId, opts?.firebaseConfig);
    if (manifest) {
      if (cached && cached.manifest.publishedVersion === manifest.publishedVersion) {
        return {
          project: cached.project,
          source: 'indexeddb-cache',
          publishedVersion: manifest.publishedVersion,
        };
      }

      const fresh = await loadPublishedCharacterFromFirestore(characterId, opts?.firebaseConfig);
      if (fresh) {
        await writeCached(characterId, fresh);
        return {
          project: fresh.project,
          source: 'firestore-fresh',
          publishedVersion: fresh.manifest.publishedVersion,
        };
      }
    }
  } catch {
    // Offline or permission error -> fall back cleanly below
  }

  if (cached) {
    return {
      project: cached.project,
      source: 'indexeddb-cache',
      publishedVersion: cached.manifest.publishedVersion,
    };
  }

  if (opts?.fallbackProject) {
    return {
      project: opts.fallbackProject,
      source: 'fallback',
      publishedVersion: null,
    };
  }

  return null;
}
