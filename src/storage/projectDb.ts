import { CharacterProject } from '../types/studio';

const DB_NAME = 'ava_studio_2_local_db';
const DB_VERSION = 2;
const STORE_NAME = 'projects';
const EXPRESSION_IMAGES_STORE = 'expressionImages';
const ACTIVE_KEY = 'active_project';
const WORKSPACE_KEY = 'workspace_multi_char_v1';

export interface MultiCharacterWorkspace {
  activeCharacterId: string;
  characters: CharacterProject[];
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB ikke tilgjengelig i denne nettleseren.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
      if (!db.objectStoreNames.contains(EXPRESSION_IMAGES_STORE)) {
        db.createObjectStore(EXPRESSION_IMAGES_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Kunne ikke åpne lokal database.'));
  });
}

export async function loadProjectFromLocalDb(): Promise<CharacterProject | null> {
  try {
    const db = await openDb();
    return await new Promise<CharacterProject | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(ACTIVE_KEY);
      req.onsuccess = () => resolve((req.result as CharacterProject | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function saveProjectToLocalDb(project: CharacterProject): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.put(project, ACTIVE_KEY);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch {
    // Silent fallback if storage quota or private mode blocks IndexedDB
  }
}

export async function loadWorkspaceFromLocalDb(): Promise<MultiCharacterWorkspace | null> {
  try {
    const db = await openDb();
    const ws = await new Promise<MultiCharacterWorkspace | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(WORKSPACE_KEY);
      req.onsuccess = () =>
        resolve((req.result as MultiCharacterWorkspace | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
    if (ws && Array.isArray(ws.characters) && ws.characters.length > 0) {
      return ws;
    }
    // Seamless migration from legacy single-character key
    const legacy = await loadProjectFromLocalDb();
    if (legacy && Array.isArray(legacy.poses) && legacy.poses.length > 0) {
      return { activeCharacterId: legacy.id, characters: [legacy] };
    }
    return null;
  } catch {
    return null;
  }
}

export async function saveWorkspaceToLocalDb(workspace: MultiCharacterWorkspace): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.put(workspace, WORKSPACE_KEY);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch {
    // Silent fallback
  }
}

export async function clearProjectLocalDb(): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.delete(ACTIVE_KEY);
      store.delete(WORKSPACE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
}

export async function getExpressionImageFromLocalDb(imageId: string): Promise<string | null> {
  if (!imageId) return null;
  try {
    const db = await openDb();
    return await new Promise<string | null>((resolve, reject) => {
      const tx = db.transaction(EXPRESSION_IMAGES_STORE, 'readonly');
      const store = tx.objectStore(EXPRESSION_IMAGES_STORE);
      const req = store.get(imageId);
      req.onsuccess = () => resolve(typeof req.result === 'string' ? req.result : null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function saveExpressionImageToLocalDb(imageId: string, dataUrl: string): Promise<void> {
  if (!imageId || !dataUrl) return;
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(EXPRESSION_IMAGES_STORE, 'readwrite');
      const store = tx.objectStore(EXPRESSION_IMAGES_STORE);
      const req = store.put(dataUrl, imageId);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch {
    // Silent fallback if storage quota or private mode blocks IndexedDB
  }
}

export async function deleteExpressionImageFromLocalDb(imageId: string): Promise<void> {
  if (!imageId) return;
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(EXPRESSION_IMAGES_STORE, 'readwrite');
      const store = tx.objectStore(EXPRESSION_IMAGES_STORE);
      const req = store.delete(imageId);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch {
    // ignore
  }
}

export async function getAllExpressionImagesFromLocalDb(): Promise<Record<string, string>> {
  try {
    const db = await openDb();
    return await new Promise<Record<string, string>>((resolve, reject) => {
      const tx = db.transaction(EXPRESSION_IMAGES_STORE, 'readonly');
      const store = tx.objectStore(EXPRESSION_IMAGES_STORE);
      const result: Record<string, string> = {};
      const req = store.openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor) {
          if (typeof cursor.key === 'string' && typeof cursor.value === 'string') {
            result[cursor.key] = cursor.value;
          }
          cursor.continue();
        } else {
          resolve(result);
        }
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return {};
  }
}
