import { compressImageFileToWebP } from '../engine/imageCompress';
import { CharacterProject, ExpressionTargetImage } from '../types/studio';
import {
  deleteExpressionImageFromFirestore,
  loadExpressionImageFromFirestore,
  registerExpressionImageHydrationListener,
  saveExpressionImageToFirestore,
} from './firestoreDb';
import {
  deleteExpressionImageFromLocalDb,
  getExpressionImageFromLocalDb,
  saveExpressionImageToLocalDb,
} from './projectDb';

const memoryCache = new Map<string, string | null>();
const listeners = new Set<() => void>();

function notifyListeners(): void {
  listeners.forEach((cb) => cb());
}

// Keep memory cache in sync when Firestore loads a project with expression images
registerExpressionImageHydrationListener((images) => {
  let changed = false;
  for (const [id, dataUrl] of Object.entries(images)) {
    if (memoryCache.get(id) !== dataUrl) {
      memoryCache.set(id, dataUrl);
      changed = true;
    }
  }
  if (changed) notifyListeners();
});

export function subscribeExpressionImages(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getCachedExpressionImage(imageId?: string): string | null | undefined {
  if (!imageId) return null;
  return memoryCache.get(imageId);
}

export function generateExpressionImageId(poseId: string, exprId: string): string {
  const safePose = poseId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const safeExpr = exprId.replace(/[^a-zA-Z0-9_-]/g, '_');
  return `${safePose}__${safeExpr}__${Date.now()}`;
}

/**
 * Compresses an uploaded target image to WebP (max 720px, q=0.82),
 * stores it in IndexedDB `expressionImages` and syncs to Firestore if configured.
 */
export async function saveExpressionTargetImage(
  poseId: string,
  exprId: string,
  file: File,
  projectId?: string
): Promise<ExpressionTargetImage> {
  const dataUrl = await compressImageFileToWebP(file, 720, 0.82);
  const imageId = generateExpressionImageId(poseId, exprId);

  memoryCache.set(imageId, dataUrl);
  await saveExpressionImageToLocalDb(imageId, dataUrl);
  notifyListeners();

  if (projectId) {
    void saveExpressionImageToFirestore(projectId, imageId, dataUrl).catch(() => {
      // Non-fatal; project autosave will also sync referenced images
    });
  }

  return {
    imageId,
    fileName: file.name,
    registration: { scale: 1, offsetX: 0, offsetY: 0 },
    uploadedAt: Date.now(),
  };
}

/**
 * Loads an expression target image data URL from memory cache, IndexedDB, or Firestore fallback.
 */
export async function loadExpressionImage(
  imageId: string,
  projectId?: string
): Promise<string | null> {
  if (!imageId) return null;
  if (memoryCache.has(imageId)) {
    return memoryCache.get(imageId) ?? null;
  }

  const local = await getExpressionImageFromLocalDb(imageId);
  if (local) {
    memoryCache.set(imageId, local);
    notifyListeners();
    return local;
  }

  if (projectId) {
    try {
      const remote = await loadExpressionImageFromFirestore(projectId, imageId);
      if (remote) {
        memoryCache.set(imageId, remote);
        await saveExpressionImageToLocalDb(imageId, remote);
        notifyListeners();
        return remote;
      }
    } catch {
      // Ignore offline/unconfigured Firestore
    }
  }

  memoryCache.set(imageId, null);
  return null;
}

/**
 * Deletes an expression target image from memory cache, IndexedDB, and Firestore (if configured).
 */
export async function deleteExpressionTargetImage(
  imageId: string,
  projectId?: string
): Promise<void> {
  if (!imageId) return;
  memoryCache.delete(imageId);
  await deleteExpressionImageFromLocalDb(imageId);
  notifyListeners();

  if (projectId) {
    void deleteExpressionImageFromFirestore(projectId, imageId).catch(() => {
      // Non-fatal
    });
  }
}

/**
 * Restores a map of { imageId: dataUrl } (e.g. from JSON import) into IndexedDB and memory cache.
 */
export async function importExpressionImages(
  images: Record<string, string>
): Promise<number> {
  const entries = Object.entries(images).filter(
    ([id, url]) => typeof id === 'string' && id.length > 0 && typeof url === 'string' && url.startsWith('data:image/')
  );
  if (entries.length === 0) return 0;

  await Promise.all(
    entries.map(async ([id, dataUrl]) => {
      memoryCache.set(id, dataUrl);
      await saveExpressionImageToLocalDb(id, dataUrl);
    })
  );
  notifyListeners();
  return entries.length;
}

/**
 * Collects all referenced expression target images for a CharacterProject as { imageId: dataUrl }.
 */
export async function exportExpressionImagesForProject(
  project: CharacterProject
): Promise<Record<string, string>> {
  const ids = new Set<string>();
  for (const pose of project.poses) {
    for (const expr of pose.emotionExpressions ?? []) {
      const imageId = expr.targetImage?.imageId;
      if (imageId) ids.add(imageId);
    }
  }
  const result: Record<string, string> = {};
  await Promise.all(
    Array.from(ids).map(async (imageId) => {
      const dataUrl = await loadExpressionImage(imageId, project.id);
      if (dataUrl) {
        result[imageId] = dataUrl;
      }
    })
  );
  return result;
}
