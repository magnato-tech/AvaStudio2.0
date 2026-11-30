import { deleteApp, FirebaseApp, getApps, initializeApp } from 'firebase/app';
import { getAuth, signInAnonymously } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  Firestore,
  getDoc,
  getDocs,
  getFirestore,
  setDoc,
  writeBatch,
} from 'firebase/firestore';
import { BasePose, CharacterProject, PoseTransition, SavedVersion } from '../types/studio';
import {
  getExpressionImageFromLocalDb,
  saveExpressionImageToLocalDb,
} from './projectDb';

export interface FirebaseStoredConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket?: string;
  messagingSenderId?: string;
  appId?: string;
  collectionName?: string;
  useAnonymousAuth?: boolean;
}

export type FirestoreSyncStatus =
  | 'unconfigured'
  | 'connecting'
  | 'synced'
  | 'saving'
  | 'error';

export interface FirestoreSyncState {
  status: FirestoreSyncStatus;
  source: 'env' | 'local' | 'none';
  projectId: string;
  collectionName: string;
  lastSyncedAt: string | null;
  errorMessage: string | null;
}

const LOCAL_CONFIG_KEY = 'ava_studio_firebase_config_v1';
const DEFAULT_COLLECTION = 'ava_studio_projects';
const PUBLISHED_COLLECTION = 'ava_published_characters';
const EXPRESSION_IMAGES_SUBCOLLECTION = 'expression_images';
const APP_INSTANCE_NAME = 'ava-studio-firestore';

const syncedExpressionImageKeys = new Set<string>();
const expressionImageHydrationListeners = new Set<(images: Record<string, string>) => void>();

export function registerExpressionImageHydrationListener(
  listener: (images: Record<string, string>) => void
): () => void {
  expressionImageHydrationListeners.add(listener);
  return () => {
    expressionImageHydrationListeners.delete(listener);
  };
}

function stripTargetImagesFromPose(pose: BasePose): BasePose {
  if (!pose.emotionExpressions || pose.emotionExpressions.length === 0) {
    return pose;
  }
  return {
    ...pose,
    emotionExpressions: pose.emotionExpressions.map((expr) => {
      if (!expr.targetImage) return expr;
      const { targetImage: _ignored, ...rest } = expr;
      return rest;
    }),
  };
}

export interface PublishedCharacterManifest {
  id: string;
  name: string;
  schemaVersion: string;
  publishedVersion: number;
  publishedAt: string;
  defaultPoseId: string;
  poseIds: string[];
  transitionIds: string[];
}

let cachedApp: FirebaseApp | null = null;
let cachedDb: Firestore | null = null;
let cachedConfigKey = '';
let authAttemptedForKey = '';

function sanitizeConfig(raw: Partial<FirebaseStoredConfig>): FirebaseStoredConfig | null {
  const apiKey = (raw.apiKey ?? '').trim();
  const projectId = (raw.projectId ?? '').trim();
  const authDomain = (raw.authDomain ?? (projectId ? `${projectId}.firebaseapp.com` : '')).trim();
  if (!apiKey || !projectId) return null;
  return {
    apiKey,
    authDomain,
    projectId,
    storageBucket: (raw.storageBucket ?? '').trim() || undefined,
    messagingSenderId: (raw.messagingSenderId ?? '').trim() || undefined,
    appId: (raw.appId ?? '').trim() || undefined,
    collectionName: (raw.collectionName ?? DEFAULT_COLLECTION).trim() || DEFAULT_COLLECTION,
    useAnonymousAuth: raw.useAnonymousAuth ?? true,
  };
}

export function getEnvFirebaseConfig(): FirebaseStoredConfig | null {
  const env = import.meta.env;
  return sanitizeConfig({
    apiKey: env.VITE_FIREBASE_API_KEY,
    authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
    projectId: env.VITE_FIREBASE_PROJECT_ID,
    storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET,
    messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID,
    appId: env.VITE_FIREBASE_APP_ID,
    collectionName: env.VITE_FIREBASE_COLLECTION || DEFAULT_COLLECTION,
    useAnonymousAuth: env.VITE_FIREBASE_USE_ANON_AUTH !== 'false',
  });
}

export function getSavedLocalFirebaseConfig(): FirebaseStoredConfig | null {
  try {
    const raw = window.localStorage.getItem(LOCAL_CONFIG_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<FirebaseStoredConfig>;
    return sanitizeConfig(parsed);
  } catch {
    return null;
  }
}

export function getActiveFirebaseConfig(): {
  config: FirebaseStoredConfig | null;
  source: 'env' | 'local' | 'none';
} {
  const local = getSavedLocalFirebaseConfig();
  if (local) return { config: local, source: 'local' };
  const env = getEnvFirebaseConfig();
  if (env) return { config: env, source: 'env' };
  return { config: null, source: 'none' };
}

export function saveLocalFirebaseConfig(config: FirebaseStoredConfig): void {
  const clean = sanitizeConfig(config);
  if (!clean) {
    throw new Error('Firebase-konfigurasjon mangler apiKey eller projectId.');
  }
  window.localStorage.setItem(LOCAL_CONFIG_KEY, JSON.stringify(clean));
  resetCachedClient();
}

export function clearLocalFirebaseConfig(): void {
  window.localStorage.removeItem(LOCAL_CONFIG_KEY);
  resetCachedClient();
}

/**
 * Parses either raw JSON or a copied Firebase Console JS snippet:
 * `const firebaseConfig = { apiKey: "...", projectId: "..." };`
 */
export function parseFirebaseConfigSnippet(input: string): FirebaseStoredConfig | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  // Try direct JSON first
  try {
    const parsed = JSON.parse(trimmed) as Partial<FirebaseStoredConfig>;
    const clean = sanitizeConfig(parsed);
    if (clean) return clean;
  } catch {
    // Fall through to JS object snippet extraction
  }

  const extract = (key: string): string | undefined => {
    const re = new RegExp(`["']?${key}["']?\\s*:\\s*["']([^"']+)["']`);
    const match = trimmed.match(re);
    return match?.[1];
  };

  return sanitizeConfig({
    apiKey: extract('apiKey') ?? '',
    authDomain: extract('authDomain') ?? '',
    projectId: extract('projectId') ?? '',
    storageBucket: extract('storageBucket'),
    messagingSenderId: extract('messagingSenderId'),
    appId: extract('appId'),
    collectionName: extract('collectionName') ?? DEFAULT_COLLECTION,
    useAnonymousAuth: true,
  });
}

function resetCachedClient(): void {
  if (cachedApp) {
    const appToDelete = cachedApp;
    cachedApp = null;
    cachedDb = null;
    cachedConfigKey = '';
    authAttemptedForKey = '';
    void deleteApp(appToDelete).catch(() => {});
  }
}

async function getFirestoreClient(config: FirebaseStoredConfig): Promise<Firestore> {
  const configKey = JSON.stringify({
    apiKey: config.apiKey,
    authDomain: config.authDomain,
    projectId: config.projectId,
    appId: config.appId ?? '',
    useAnonymousAuth: config.useAnonymousAuth ?? true,
  });

  if (!cachedDb || cachedConfigKey !== configKey) {
    const existing = getApps().find((a) => a.name === APP_INSTANCE_NAME);
    if (existing) {
      await deleteApp(existing).catch(() => {});
    }
    cachedApp = initializeApp(
      {
        apiKey: config.apiKey,
        authDomain: config.authDomain,
        projectId: config.projectId,
        storageBucket: config.storageBucket,
        messagingSenderId: config.messagingSenderId,
        appId: config.appId,
      },
      APP_INSTANCE_NAME
    );
    cachedDb = getFirestore(cachedApp);
    cachedConfigKey = configKey;
    authAttemptedForKey = '';
  }

  if (config.useAnonymousAuth !== false && cachedApp && authAttemptedForKey !== configKey) {
    authAttemptedForKey = configKey;
    try {
      const auth = getAuth(cachedApp);
      if (!auth.currentUser) {
        await signInAnonymously(auth);
      }
    } catch {
      // Gracefully fall back to direct Firestore client if Anonymous Auth is disabled in Firebase Console
    }
  }

  return cachedDb;
}

/**
 * Recursively removes `undefined` fields since Firestore rejects undefined values.
 */
function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefined(item)) as unknown as T;
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefined(v);
      }
    }
    return out as T;
  }
  return value;
}

interface FirestoreProjectMetaDoc {
  id: string;
  name: string;
  schemaVersion: string;
  defaultPoseId?: string;
  activePoseId: string;
  updatedAt: string;
  poseIds: string[];
  transitionIds?: string[];
  versionIds: string[];
}

export function formatFirestoreError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes('permission-denied') || msg.includes('Missing or insufficient permissions')) {
    return 'Manglende Firestore-rettigheter (permission-denied). Sjekk Firestore Rules eller aktiver Anonym innlogging i Firebase Console.';
  }
  if (msg.includes('exceeds the maximum allowed size')) {
    return 'Et opplastet bilde er for stort for et enkelt Firestore-dokument (maks 1 MB). Bruk lokale asset-stier eller komprimer bildet.';
  }
  if (msg.includes('offline') || msg.includes('Failed to get document because the client is offline')) {
    return 'Klienten er frakoblet eller når ikke Firestore. Endringer lagres lokalt i IndexedDB.';
  }
  return msg;
}

/**
 * Loads the full CharacterProject (metadata + poses subcollection + versions subcollection) from Firestore.
 */
export async function loadProjectFromFirestore(
  projectId: string,
  overrideConfig?: FirebaseStoredConfig
): Promise<CharacterProject | null> {
  const config = overrideConfig ?? getActiveFirebaseConfig().config;
  if (!config) return null;

  const db = await getFirestoreClient(config);
  const colName = config.collectionName || DEFAULT_COLLECTION;
  const rootRef = doc(db, colName, projectId);
  const rootSnap = await getDoc(rootRef);
  if (!rootSnap.exists()) return null;

  const meta = rootSnap.data() as FirestoreProjectMetaDoc;

  const [posesSnap, transitionsSnap, versionsSnap, exprImagesSnap] = await Promise.all([
    getDocs(collection(db, colName, projectId, 'poses')),
    getDocs(collection(db, colName, projectId, 'transitions')),
    getDocs(collection(db, colName, projectId, 'versions')),
    getDocs(collection(db, colName, projectId, EXPRESSION_IMAGES_SUBCOLLECTION)).catch(() => null),
  ]);

  if (exprImagesSnap) {
    const hydrated: Record<string, string> = {};
    const savePromises: Promise<void>[] = [];
    exprImagesSnap.forEach((d) => {
      const data = d.data() as { imageId?: string; dataUrl?: string } | undefined;
      const id = data?.imageId || d.id;
      if (id && typeof data?.dataUrl === 'string' && data.dataUrl.length > 0) {
        hydrated[id] = data.dataUrl;
        syncedExpressionImageKeys.add(`${projectId}::${id}`);
        savePromises.push(saveExpressionImageToLocalDb(id, data.dataUrl));
      }
    });
    if (savePromises.length > 0) {
      await Promise.all(savePromises);
      expressionImageHydrationListeners.forEach((cb) => cb(hydrated));
    }
  }

  const poseMap = new Map<string, BasePose>();
  posesSnap.forEach((d) => {
    const data = d.data() as BasePose;
    if (data && data.id) poseMap.set(data.id, data);
  });

  const orderedPoses: BasePose[] = [];
  for (const pid of meta.poseIds ?? []) {
    const found = poseMap.get(pid);
    if (found) {
      orderedPoses.push(found);
      poseMap.delete(pid);
    }
  }
  poseMap.forEach((p) => orderedPoses.push(p));

  if (orderedPoses.length === 0) return null;

  const transitions: PoseTransition[] = [];
  transitionsSnap.forEach((d) => {
    const data = d.data() as PoseTransition;
    if (data && data.id) transitions.push(data);
  });

  const versions: SavedVersion[] = [];
  versionsSnap.forEach((d) => {
    const data = d.data() as SavedVersion;
    if (data && data.id) versions.push(data);
  });
  versions.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));

  return {
    schemaVersion: meta.schemaVersion,
    id: meta.id || projectId,
    name: meta.name || 'Ava',
    updatedAt: meta.updatedAt || new Date().toISOString(),
    defaultPoseId: meta.defaultPoseId || orderedPoses[0].id,
    activePoseId: meta.activePoseId || orderedPoses[0].id,
    poses: orderedPoses,
    transitions,
    versions,
  };
}

/**
 * Saves the full CharacterProject to Firestore split cleanly into:
 * - `{collection}/{projectId}` (metadata)
 * - `{collection}/{projectId}/poses/{poseId}` (base positions, elements, ArtMesh, retargeting, neutralBaseline, emotions/sequences)
 * - `{collection}/{projectId}/versions/{versionId}` (named version snapshots)
 */
export async function saveProjectToFirestore(
  project: CharacterProject,
  overrideConfig?: FirebaseStoredConfig
): Promise<string> {
  const config = overrideConfig ?? getActiveFirebaseConfig().config;
  if (!config) {
    throw new Error('Firestore er ikke konfigurert.');
  }

  const db = await getFirestoreClient(config);
  const colName = config.collectionName || DEFAULT_COLLECTION;
  const projectId = project.id || 'ava-character-01';
  const savedAt = project.updatedAt || new Date().toISOString();

  const metaDoc: FirestoreProjectMetaDoc = {
    id: projectId,
    name: project.name,
    schemaVersion: project.schemaVersion,
    defaultPoseId: project.defaultPoseId ?? project.poses[0]?.id,
    activePoseId: project.activePoseId,
    updatedAt: savedAt,
    poseIds: project.poses.map((p) => p.id),
    transitionIds: (project.transitions ?? []).map((t) => t.id),
    versionIds: project.versions.map((v) => v.id),
  };

  const batch = writeBatch(db);
  batch.set(doc(db, colName, projectId), stripUndefined(metaDoc));

  for (const pose of project.poses) {
    batch.set(doc(db, colName, projectId, 'poses', pose.id), stripUndefined(pose));
  }

  for (const tr of project.transitions ?? []) {
    batch.set(doc(db, colName, projectId, 'transitions', tr.id), stripUndefined(tr));
  }

  for (const version of project.versions) {
    batch.set(doc(db, colName, projectId, 'versions', version.id), stripUndefined(version));
  }

  await batch.commit();

  // Sync any referenced expression target images as separate documents under expression_images/{imageId}
  try {
    const referencedImageIds = new Set<string>();
    for (const pose of project.poses) {
      for (const expr of pose.emotionExpressions ?? []) {
        const imgId = expr.targetImage?.imageId;
        if (imgId) referencedImageIds.add(imgId);
      }
    }
    const uploads: Promise<void>[] = [];
    for (const imageId of referencedImageIds) {
      const syncKey = `${projectId}::${imageId}`;
      if (syncedExpressionImageKeys.has(syncKey)) continue;
      uploads.push(
        (async () => {
          const dataUrl = await getExpressionImageFromLocalDb(imageId);
          if (!dataUrl) return;
          await setDoc(
            doc(db, colName, projectId, EXPRESSION_IMAGES_SUBCOLLECTION, imageId),
            {
              imageId,
              dataUrl,
              updatedAt: savedAt,
            }
          );
          syncedExpressionImageKeys.add(syncKey);
        })()
      );
    }
    if (uploads.length > 0) {
      await Promise.all(uploads);
    }
  } catch {
    // Non-fatal if expression image sync fails; local IndexedDB still has the images
  }

  // Prune any deleted versions in Firestore in the background
  try {
    const existingVersions = await getDocs(collection(db, colName, projectId, 'versions'));
    const keepIds = new Set(project.versions.map((v) => v.id));
    const deletions: Promise<void>[] = [];
    existingVersions.forEach((snap) => {
      if (!keepIds.has(snap.id)) {
        deletions.push(deleteDoc(snap.ref));
      }
    });
    if (deletions.length > 0) {
      await Promise.all(deletions);
    }
  } catch {
    // Non-fatal if cleanup fails
  }

  return savedAt;
}

/**
 * Tests connection to Firestore by writing/reading metadata or checking connectivity.
 */
export async function testAndSaveToFirestore(
  project: CharacterProject,
  config: FirebaseStoredConfig
): Promise<{ loadedCloudProject: CharacterProject | null; savedAt: string }> {
  const existing = await loadProjectFromFirestore(project.id, config);
  if (existing && existing.updatedAt && existing.updatedAt > project.updatedAt) {
    return { loadedCloudProject: existing, savedAt: existing.updatedAt };
  }
  const savedAt = await saveProjectToFirestore(project, config);
  return { loadedCloudProject: null, savedAt };
}

/**
 * Deletes a single version document from Firestore if configured.
 */
export async function deleteVersionFromFirestore(
  projectId: string,
  versionId: string
): Promise<void> {
  const { config } = getActiveFirebaseConfig();
  if (!config) return;
  const db = await getFirestoreClient(config);
  const colName = config.collectionName || DEFAULT_COLLECTION;
  await deleteDoc(doc(db, colName, projectId, 'versions', versionId));
}

export async function saveSinglePoseToFirestore(
  projectId: string,
  pose: BasePose
): Promise<void> {
  const { config } = getActiveFirebaseConfig();
  if (!config) return;
  const db = await getFirestoreClient(config);
  const colName = config.collectionName || DEFAULT_COLLECTION;
  await setDoc(doc(db, colName, projectId, 'poses', pose.id), stripUndefined(pose));
}

export async function saveExpressionImageToFirestore(
  projectId: string,
  imageId: string,
  dataUrl: string,
  overrideConfig?: FirebaseStoredConfig
): Promise<void> {
  const config = overrideConfig ?? getActiveFirebaseConfig().config;
  if (!config || !projectId || !imageId || !dataUrl) return;
  const db = await getFirestoreClient(config);
  const colName = config.collectionName || DEFAULT_COLLECTION;
  await setDoc(doc(db, colName, projectId, EXPRESSION_IMAGES_SUBCOLLECTION, imageId), {
    imageId,
    dataUrl,
    updatedAt: new Date().toISOString(),
  });
  syncedExpressionImageKeys.add(`${projectId}::${imageId}`);
}

export async function deleteExpressionImageFromFirestore(
  projectId: string,
  imageId: string,
  overrideConfig?: FirebaseStoredConfig
): Promise<void> {
  const config = overrideConfig ?? getActiveFirebaseConfig().config;
  if (!config || !projectId || !imageId) return;
  const db = await getFirestoreClient(config);
  const colName = config.collectionName || DEFAULT_COLLECTION;
  await deleteDoc(doc(db, colName, projectId, EXPRESSION_IMAGES_SUBCOLLECTION, imageId));
  syncedExpressionImageKeys.delete(`${projectId}::${imageId}`);
}

export async function loadExpressionImageFromFirestore(
  projectId: string,
  imageId: string,
  overrideConfig?: FirebaseStoredConfig
): Promise<string | null> {
  const config = overrideConfig ?? getActiveFirebaseConfig().config;
  if (!config || !projectId || !imageId) return null;
  const db = await getFirestoreClient(config);
  const colName = config.collectionName || DEFAULT_COLLECTION;
  const snap = await getDoc(doc(db, colName, projectId, EXPRESSION_IMAGES_SUBCOLLECTION, imageId));
  if (!snap.exists()) return null;
  const data = snap.data() as { dataUrl?: string } | undefined;
  if (typeof data?.dataUrl === 'string' && data.dataUrl.length > 0) {
    syncedExpressionImageKeys.add(`${projectId}::${imageId}`);
    return data.dataUrl;
  }
  return null;
}

/**
 * Reads ONLY the 1 KB published manifest document for a character (1 Firestore read).
 */
export async function loadPublishedManifestFromFirestore(
  characterId: string,
  overrideConfig?: FirebaseStoredConfig
): Promise<PublishedCharacterManifest | null> {
  const config = overrideConfig ?? getActiveFirebaseConfig().config;
  if (!config) return null;
  const db = await getFirestoreClient(config);
  const snap = await getDoc(doc(db, PUBLISHED_COLLECTION, characterId));
  if (!snap.exists()) return null;
  return snap.data() as PublishedCharacterManifest;
}

/**
 * Loads the full published character (manifest + poses + transitions) from `ava_published_characters`.
 */
export async function loadPublishedCharacterFromFirestore(
  characterId: string,
  overrideConfig?: FirebaseStoredConfig
): Promise<{ manifest: PublishedCharacterManifest; project: CharacterProject } | null> {
  const config = overrideConfig ?? getActiveFirebaseConfig().config;
  if (!config) return null;

  const manifest = await loadPublishedManifestFromFirestore(characterId, config);
  if (!manifest) return null;

  const db = await getFirestoreClient(config);
  const [posesSnap, transitionsSnap] = await Promise.all([
    getDocs(collection(db, PUBLISHED_COLLECTION, characterId, 'poses')),
    getDocs(collection(db, PUBLISHED_COLLECTION, characterId, 'transitions')),
  ]);

  const poseMap = new Map<string, BasePose>();
  posesSnap.forEach((d) => {
    const data = d.data() as BasePose;
    if (data && data.id) poseMap.set(data.id, stripTargetImagesFromPose(data));
  });

  const orderedPoses: BasePose[] = [];
  for (const pid of manifest.poseIds ?? []) {
    const found = poseMap.get(pid);
    if (found) {
      orderedPoses.push(found);
      poseMap.delete(pid);
    }
  }
  poseMap.forEach((p) => orderedPoses.push(p));
  if (orderedPoses.length === 0) return null;

  const transitions: PoseTransition[] = [];
  transitionsSnap.forEach((d) => {
    const data = d.data() as PoseTransition;
    if (data && data.id) transitions.push(data);
  });

  return {
    manifest,
    project: {
      schemaVersion: manifest.schemaVersion,
      id: manifest.id,
      name: manifest.name,
      updatedAt: manifest.publishedAt,
      defaultPoseId: manifest.defaultPoseId || orderedPoses[0].id,
      activePoseId: manifest.defaultPoseId || orderedPoses[0].id,
      poses: orderedPoses,
      transitions,
      versions: [],
    },
  };
}

/**
 * Publishes a validated production snapshot of a CharacterProject to `ava_published_characters/{characterId}`,
 * incrementing `publishedVersion` so AvaChess clients detect the update via a single manifest read.
 */
export async function publishCharacterToFirestore(
  project: CharacterProject,
  overrideConfig?: FirebaseStoredConfig
): Promise<PublishedCharacterManifest> {
  const config = overrideConfig ?? getActiveFirebaseConfig().config;
  if (!config) {
    throw new Error('Firestore er ikke konfigurert.');
  }

  const db = await getFirestoreClient(config);
  const characterId = project.id || 'ava-character-01';
  const existing = await loadPublishedManifestFromFirestore(characterId, config).catch(() => null);
  const nextVersion = (existing?.publishedVersion ?? 0) + 1;
  const publishedAt = new Date().toISOString();

  const manifest: PublishedCharacterManifest = {
    id: characterId,
    name: project.name,
    schemaVersion: project.schemaVersion,
    publishedVersion: nextVersion,
    publishedAt,
    defaultPoseId: project.defaultPoseId ?? project.poses[0]?.id ?? 'pose_a_contact',
    poseIds: project.poses.map((p) => p.id),
    transitionIds: (project.transitions ?? []).map((t) => t.id),
  };

  const batch = writeBatch(db);
  batch.set(doc(db, PUBLISHED_COLLECTION, characterId), stripUndefined(manifest));

  for (const pose of project.poses) {
    batch.set(
      doc(db, PUBLISHED_COLLECTION, characterId, 'poses', pose.id),
      stripUndefined(stripTargetImagesFromPose(pose))
    );
  }

  for (const tr of project.transitions ?? []) {
    batch.set(
      doc(db, PUBLISHED_COLLECTION, characterId, 'transitions', tr.id),
      stripUndefined(tr)
    );
  }

  await batch.commit();
  return manifest;
}
