import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BasePose,
  CharacterProject,
  PoseTransition,
  SavedVersion,
  WorkspaceTab,
} from './types/studio';
import {
  createDefaultProject,
  createNewPoseFromTemplate,
  ensureMultiPoseProject,
  SCHEMA_VERSION,
} from './engine/defaultProject';
import {
  createDefaultLucasProject,
  createLucasPoses,
  createNewCharacterProject,
} from './engine/lucasPresets';
import { triangulateElementContour } from './engine/elementMesh';
import { LoadedPoseAssets, loadPoseAssets, refreshIrisStamps } from './engine/sheetSlicer';
import {
  clearProjectLocalDb,
  loadWorkspaceFromLocalDb,
  saveWorkspaceToLocalDb,
} from './storage/projectDb';
import {
  clearLocalFirebaseConfig,
  FirebaseStoredConfig,
  FirestoreSyncState,
  formatFirestoreError,
  getActiveFirebaseConfig,
  loadProjectFromFirestore,
  publishCharacterToFirestore,
  saveLocalFirebaseConfig,
  saveProjectToFirestore,
} from './storage/firestoreDb';
import { exportExpressionImagesForProject } from './storage/expressionImageStore';
import { validateMeshTopology } from './engine/mathMesh';
import { TopBar } from './components/TopBar';
import { ReferenceWorkspace } from './components/ReferenceWorkspace';
import { ArtMeshEditor } from './components/ArtMeshEditor';
import { MicromimicryWorkspace } from './components/MicromimicryWorkspace';
import { PoseTransitionsWorkspace } from './components/PoseTransitionsWorkspace';
import { AvaPlayerSimulatorWorkspace } from './components/AvaPlayerSimulatorWorkspace';
import { VersionsWorkspace } from './components/VersionsWorkspace';

const MAX_HISTORY = 40;

const LEGACY_HAIR_LOCK_R_CONTOUR: Record<string, { x: number; y: number }> = {
  el_hair_lock_r_p0: { x: 0.372, y: 0.354 },
  el_hair_lock_r_p1: { x: 0.394, y: 0.338 },
  el_hair_lock_r_p2: { x: 0.428, y: 0.340 },
  el_hair_lock_r_p3: { x: 0.464, y: 0.340 },
  el_hair_lock_r_p4: { x: 0.484, y: 0.320 },
  el_hair_lock_r_p5: { x: 0.502, y: 0.336 },
  el_hair_lock_r_p6: { x: 0.498, y: 0.360 },
  el_hair_lock_r_p7: { x: 0.484, y: 0.374 },
  el_hair_lock_r_p8: { x: 0.464, y: 0.373 },
  el_hair_lock_r_p9: { x: 0.453, y: 0.364 },
  el_hair_lock_r_p10: { x: 0.459, y: 0.354 },
  el_hair_lock_r_p11: { x: 0.432, y: 0.356 },
  el_hair_lock_r_p12: { x: 0.402, y: 0.362 },
  el_hair_lock_r_p13: { x: 0.382, y: 0.373 },
};

/**
 * Ensures static foreground/background elements (driver.type === 'none', such as hair locks)
 * share the user's edited contour across ALL keyforms and poses, and re-triangulates cleanly.
 */
/**
 * One-time fix for Sofie Pose A brow rig (applied on load when the old contours are detected):
 * - brow contours only covered the upper half of the brow hair -> lower half stayed behind as a
 *   "double brow" when brows moved; lower edge points are moved down to the real brow bottom
 *   (also on the matching skin reconstruction layers).
 * - the hair lock over the viewer-left brow included forehead skin, hiding a raised brow.
 */
const BROW_FIX: Record<string, { probeIndex: number; probeY: number; shifts: Record<number, number> }> = {
  el_brow_r: { probeIndex: 7, probeY: 0.371, shifts: { 6: 0.007, 7: 0.007, 8: 0.007, 9: 0.007, 10: 0.005, 11: 0.003 } },
  el_brow_l: { probeIndex: 9, probeY: 0.37, shifts: { 5: 0.002, 6: 0.006, 7: 0.007, 8: 0.009, 9: 0.01 } },
};
const SKIN_FOR_BROW: Record<string, string> = { el_brow_r: 'el_skin_brow_r', el_brow_l: 'el_skin_brow_l' };
const HAIR_LOCK_R_FIX: Record<string, { x: number; y: number }> = {
  el_hair_lock_r_p9: { x: 0.471, y: 0.352 },
  el_hair_lock_r_p10: { x: 0.462, y: 0.343 },
  el_hair_lock_r_p11: { x: 0.432, y: 0.343 },
  el_hair_lock_r_p12: { x: 0.41, y: 0.355 },
};

function migrateBrowRig(proj: CharacterProject): { project: CharacterProject; changed: boolean } {
  let changed = false;
  const poses = proj.poses.map((pose) => {
    if (pose.id !== 'pose_a_contact' || !pose.rig.elements?.length) return pose;
    const els = pose.rig.elements;
    const toShift = new Map<string, Record<number, number>>();
    for (const [browId, fix] of Object.entries(BROW_FIX)) {
      const brow = els.find((e) => e.id === browId);
      const probePt = brow?.points[fix.probeIndex];
      const y = probePt ? brow!.keyforms[0]?.positions[probePt.id]?.y : undefined;
      if (y !== undefined && Math.abs(y - fix.probeY) < 0.0006) {
        toShift.set(browId, fix.shifts);
        toShift.set(SKIN_FOR_BROW[browId], fix.shifts);
      }
    }
    const hair = els.find((e) => e.id === 'el_hair_lock_r');
    const hairNeedsFix = Boolean(
      hair && Math.abs((hair.keyforms[0]?.positions['el_hair_lock_r_p11']?.y ?? 0) - 0.356) < 0.0006
    );
    if (toShift.size === 0 && !hairNeedsFix) return pose;
    changed = true;
    const nextEls = els.map((el) => {
      const sh = toShift.get(el.id);
      const isHair = el.id === 'el_hair_lock_r' && hairNeedsFix;
      if (!sh && !isHair) return el;
      const keyforms = el.keyforms.map((kf) => {
        const positions = structuredClone(kf.positions);
        el.points.forEach((pt, i) => {
          const cur = positions[pt.id];
          if (!cur) return;
          if (sh?.[i]) positions[pt.id] = { x: cur.x, y: Number((cur.y + sh[i]).toFixed(4)) };
          if (isHair && HAIR_LOCK_R_FIX[pt.id]) positions[pt.id] = { ...HAIR_LOCK_R_FIX[pt.id] };
        });
        return { ...kf, positions };
      });
      return {
        ...el,
        keyforms,
        triangles: triangulateElementContour(el.points.map((p) => p.id), keyforms[0].positions),
      };
    });
    return { ...pose, rig: { ...pose.rig, elements: nextEls } };
  });
  return changed ? { project: { ...proj, poses, updatedAt: new Date().toISOString() }, changed } : { project: proj, changed };
}

function syncStaticElementsAcrossProject(inputProj: CharacterProject): {
  project: CharacterProject;
  changed: boolean;
} {
  const migrated = migrateBrowRig(inputProj);
  const proj = migrated.project;
  let changed = migrated.changed;
  const nextPoses = proj.poses.map((pose) => {
    const elements = pose.rig.elements ?? [];
    let poseChanged = false;
    const nextElements = elements.map((el) => {
      if (el.driver.type !== 'none' || el.keyforms.length < 2) return el;

      // Check if any keyforms diverge
      const firstPos = el.keyforms[0].positions;
      const hasDivergence = el.keyforms.some((kf) =>
        el.points.some((pt) => {
          const a = firstPos[pt.id];
          const b = kf.positions[pt.id];
          if (!a || !b) return false;
          return Math.hypot(a.x - b.x, a.y - b.y) > 0.0002;
        })
      );
      if (!hasDivergence) return el;

      // Pick the keyform the user most recently edited (greatest deviation from legacy default, or target keyform)
      let chosenKf = el.keyforms[el.keyforms.length - 1];
      if (el.id === 'el_hair_lock_r') {
        let bestDist = -1;
        for (const kf of el.keyforms) {
          let dist = 0;
          for (const pt of el.points) {
            const p = kf.positions[pt.id];
            const ref = LEGACY_HAIR_LOCK_R_CONTOUR[pt.id];
            if (p && ref) dist += Math.hypot(p.x - ref.x, p.y - ref.y);
          }
          if (dist > bestDist) {
            bestDist = dist;
            chosenKf = kf;
          }
        }
      }

      poseChanged = true;
      changed = true;
      const syncedPositions = structuredClone(chosenKf.positions);
      const nextKeyforms = el.keyforms.map((kf) => ({
        ...kf,
        positions: structuredClone(syncedPositions),
      }));
      const nextTriangles =
        el.textureSource === 'vectorLash'
          ? []
          : triangulateElementContour(
              el.points.map((p) => p.id),
              syncedPositions
            );
      return {
        ...el,
        keyforms: nextKeyforms,
        triangles: nextTriangles,
      };
    });

    return poseChanged ? { ...pose, rig: { ...pose.rig, elements: nextElements } } : pose;
  });

  if (!changed) return { project: proj, changed: false };
  return {
    project: { ...proj, updatedAt: new Date().toISOString(), poses: nextPoses },
    changed: true,
  };
}

/**
 * Migrates stored Sofie or Lucas projects cleanly to the active SCHEMA_VERSION without losing user edits/custom poses.
 */
function migrateCharacterProject(ch: CharacterProject): {
  project: CharacterProject;
  changed: boolean;
} {
  if (ch.id === 'ava-character-01') {
    if (
      ch.schemaVersion === SCHEMA_VERSION ||
      ch.schemaVersion === '2.7.3' ||
      ch.schemaVersion === '2.7.2' ||
      ch.schemaVersion === '2.7.1' ||
      ch.schemaVersion === '2.7.0' ||
      ch.schemaVersion === '2.6.0' ||
      ch.schemaVersion === '2.5.0' ||
      ch.schemaVersion === '2.4.0' ||
      ch.schemaVersion === '2.3.0'
    ) {
      const upgraded = ensureMultiPoseProject(ch);
      const renamed = upgraded.name === 'Ava' ? { ...upgraded, name: 'Sofie' } : upgraded;
      const { project: synced, changed } = syncStaticElementsAcrossProject(renamed);
      return {
        project: synced,
        changed: changed || ch.schemaVersion !== SCHEMA_VERSION || ch.name === 'Ava',
      };
    }
    return { project: createDefaultProject(), changed: true };
  }

  if (ch.id === 'lucas-character-01' && ch.schemaVersion !== SCHEMA_VERSION) {
    if (ch.schemaVersion === '2.7.3') {
      return {
        project: {
          ...ch,
          schemaVersion: SCHEMA_VERSION,
          updatedAt: new Date().toISOString(),
        },
        changed: true,
      };
    }
    const freshPoses = createLucasPoses();
    const freshById = new Map(freshPoses.map((p) => [p.id, p]));
    const updatedPoses = ch.poses.map((p) => freshById.get(p.id) ?? p);
    for (const fp of freshPoses) {
      if (!updatedPoses.some((p) => p.id === fp.id)) {
        updatedPoses.push(fp);
      }
    }
    return {
      project: {
        ...ch,
        schemaVersion: SCHEMA_VERSION,
        updatedAt: new Date().toISOString(),
        poses: updatedPoses,
      },
      changed: true,
    };
  }

  return { project: ch, changed: false };
}

export default function App() {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('reference');
  const [characters, setCharacters] = useState<CharacterProject[]>(() => [
    createDefaultProject(),
    createDefaultLucasProject(),
  ]);
  const [activeCharacterId, setActiveCharacterId] = useState<string>('ava-character-01');
  const activeCharacterIdRef = useRef<string>(activeCharacterId);
  activeCharacterIdRef.current = activeCharacterId;
  const [hydrated, setHydrated] = useState(false);

  const project = useMemo(
    () => characters.find((c) => c.id === activeCharacterId) ?? characters[0],
    [characters, activeCharacterId]
  );

  // Drop-in active-character updater kept permanently stable via ref so memoized handlers never hit a stale closure
  const setProject = useCallback(
    (updater: CharacterProject | ((prev: CharacterProject) => CharacterProject)) => {
      const targetId = activeCharacterIdRef.current;
      setCharacters((prevChars) =>
        prevChars.map((ch) => {
          if (ch.id !== targetId) return ch;
          return typeof updater === 'function' ? updater(ch) : updater;
        })
      );
    },
    []
  );

  const [past, setPast] = useState<BasePose[]>([]);
  const [future, setFuture] = useState<BasePose[]>([]);
  const [expressionMeshRequest, setExpressionMeshRequest] = useState<
    { expressionId: string; nonce: number } | undefined
  >(undefined);

  const [assets, setAssets] = useState<LoadedPoseAssets | null>(null);
  const [assetError, setAssetError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const skipNextCloudSaveRef = useRef<boolean>(false);
  const [firestoreConfigVersion, setFirestoreConfigVersion] = useState<number>(0);
  const [publishedMap, setPublishedMap] = useState<
    Record<string, { version: number; publishedAt: string }>
  >({});

  const [firestoreSync, setFirestoreSync] = useState<FirestoreSyncState>(() => {
    const { config, source } = getActiveFirebaseConfig();
    return {
      status: config ? 'connecting' : 'unconfigured',
      source,
      projectId: config?.projectId ?? '',
      collectionName: config?.collectionName ?? 'ava_studio_projects',
      lastSyncedAt: null,
      errorMessage: null,
    };
  });

  const notify = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3200);
  }, []);

  const activePose = useMemo(
    () => project.poses.find((p) => p.id === project.activePoseId) ?? project.poses[0],
    [project.poses, project.activePoseId]
  );

  // Hydrate multi-character workspace from local IndexedDB first, then sync active character with Firestore if configured
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const savedWs = await loadWorkspaceFromLocalDb();
      let nextChars: CharacterProject[] = [
        createDefaultProject(),
        createDefaultLucasProject(),
      ];
      let nextActiveCharId = 'ava-character-01';

      if (!cancelled && savedWs && savedWs.characters.length > 0) {
        let needsSave = false;
        nextChars = savedWs.characters.map((ch) => {
          const res = migrateCharacterProject(ch);
          if (res.changed) needsSave = true;
          return res.project;
        });

        // Ensure Lucas is available alongside Sofie
        if (!nextChars.some((c) => c.id === 'lucas-character-01')) {
          nextChars.push(createDefaultLucasProject());
          needsSave = true;
        }

        nextActiveCharId = nextChars.some((c) => c.id === savedWs.activeCharacterId)
          ? savedWs.activeCharacterId
          : nextChars[0].id;

        skipNextCloudSaveRef.current = true;
        activeCharacterIdRef.current = nextActiveCharId;
        setCharacters(nextChars);
        setActiveCharacterId(nextActiveCharId);
        if (needsSave) {
          void saveWorkspaceToLocalDb({
            activeCharacterId: nextActiveCharId,
            characters: nextChars,
          });
        }
      }

      const activeLocal =
        nextChars.find((c) => c.id === nextActiveCharId) ?? nextChars[0];

      const { config, source } = getActiveFirebaseConfig();
      if (!cancelled && config) {
        setFirestoreSync({
          status: 'connecting',
          source,
          projectId: config.projectId,
          collectionName: config.collectionName || 'ava_studio_projects',
          lastSyncedAt: null,
          errorMessage: null,
        });
        try {
          const cloudProj = await loadProjectFromFirestore(activeLocal.id, config);
          if (cancelled) return;

          if (
            cloudProj &&
            Array.isArray(cloudProj.poses) &&
            cloudProj.poses.length > 0 &&
            (cloudProj.schemaVersion === SCHEMA_VERSION ||
              cloudProj.schemaVersion === '2.7.3' ||
              cloudProj.schemaVersion === '2.7.2' ||
              cloudProj.schemaVersion === '2.7.1' ||
              cloudProj.schemaVersion === '2.7.0' ||
              cloudProj.schemaVersion === '2.6.0' ||
              cloudProj.schemaVersion === '2.5.0' ||
              cloudProj.schemaVersion === '2.4.0' ||
              cloudProj.schemaVersion === '2.3.0')
          ) {
            const migratedCloud = migrateCharacterProject(cloudProj).project;
            const cloudIsNewer =
              (migratedCloud.updatedAt || '') > (activeLocal.updatedAt || '');

            if (cloudIsNewer) {
              skipNextCloudSaveRef.current = true;
              const updatedChars = nextChars.map((c) =>
                c.id === migratedCloud.id ? migratedCloud : c
              );
              setCharacters(updatedChars);
              void saveWorkspaceToLocalDb({
                activeCharacterId: nextActiveCharId,
                characters: updatedChars,
              });
              setFirestoreSync({
                status: 'synced',
                source,
                projectId: config.projectId,
                collectionName: config.collectionName || 'ava_studio_projects',
                lastSyncedAt: migratedCloud.updatedAt,
                errorMessage: null,
              });
            } else {
              const savedAt = await saveProjectToFirestore(activeLocal, config);
              if (!cancelled) {
                setFirestoreSync({
                  status: 'synced',
                  source,
                  projectId: config.projectId,
                  collectionName: config.collectionName || 'ava_studio_projects',
                  lastSyncedAt: savedAt,
                  errorMessage: null,
                });
              }
            }
          } else {
            const savedAt = await saveProjectToFirestore(activeLocal, config);
            if (!cancelled) {
              setFirestoreSync({
                status: 'synced',
                source,
                projectId: config.projectId,
                collectionName: config.collectionName || 'ava_studio_projects',
                lastSyncedAt: savedAt,
                errorMessage: null,
              });
            }
          }
        } catch (err) {
          if (!cancelled) {
            setFirestoreSync({
              status: 'error',
              source,
              projectId: config.projectId,
              collectionName: config.collectionName || 'ava_studio_projects',
              lastSyncedAt: null,
              errorMessage: formatFirestoreError(err),
            });
          }
        }
      }
    })().finally(() => {
      if (!cancelled) setHydrated(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Debounced local IndexedDB persistence for the full multi-character workspace
  useEffect(() => {
    if (!hydrated) return;
    const handle = window.setTimeout(() => {
      void saveWorkspaceToLocalDb({ activeCharacterId, characters });
    }, 350);
    return () => window.clearTimeout(handle);
  }, [characters, activeCharacterId, hydrated]);

  // Debounced automatic Firestore cloud persistence whenever project updates
  useEffect(() => {
    if (!hydrated) return;
    const { config, source } = getActiveFirebaseConfig();
    if (!config) return;

    if (skipNextCloudSaveRef.current) {
      skipNextCloudSaveRef.current = false;
      return;
    }

    let cancelled = false;
    setFirestoreSync((prev) => ({
      ...prev,
      status: 'saving',
      source,
      projectId: config.projectId,
      collectionName: config.collectionName || 'ava_studio_projects',
      errorMessage: null,
    }));

    const handle = window.setTimeout(() => {
      void saveProjectToFirestore(project, config)
        .then((savedAt) => {
          if (!cancelled) {
            setFirestoreSync({
              status: 'synced',
              source,
              projectId: config.projectId,
              collectionName: config.collectionName || 'ava_studio_projects',
              lastSyncedAt: savedAt,
              errorMessage: null,
            });
          }
        })
        .catch((err) => {
          if (!cancelled) {
            setFirestoreSync((prev) => ({
              ...prev,
              status: 'error',
              source,
              projectId: config.projectId,
              collectionName: config.collectionName || 'ava_studio_projects',
              errorMessage: formatFirestoreError(err),
            }));
          }
        });
    }, 1200);

    return () => {
      cancelled = true;
      window.clearTimeout(handle);
    };
  }, [project, hydrated, firestoreConfigVersion]);

  // Reload high-res Pose A reference & sliced 3x3 targets whenever image URLs, baseExpressionId, or registration change
  const assetKey = useMemo(
    () =>
      JSON.stringify({
        ref: activePose.referenceImageUrl,
        sheet: activePose.targetSheetUrl,
        baseExp: activePose.baseExpressionId,
        reg: activePose.sheetRegistration,
        customs: activePose.targetExpressions.map((e) => e.customImageUrl ?? ''),
      }),
    [
      activePose.referenceImageUrl,
      activePose.targetSheetUrl,
      activePose.baseExpressionId,
      activePose.sheetRegistration,
      activePose.targetExpressions,
    ]
  );

  useEffect(() => {
    let cancelled = false;
    setAssetError(null);
    setAssets((prev) => (prev && prev.sourceUrl === activePose.referenceImageUrl ? prev : null));
    loadPoseAssets(activePose)
      .then((loaded) => {
        if (!cancelled) setAssets(loaded);
      })
      .catch((err) => {
        if (!cancelled) {
          setAssetError(err instanceof Error ? err.message : 'Kunne ikke laste karakterbilder.');
        }
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assetKey]);

  // Refresh extracted iris stamps cleanly if user moves/scales eye region
  const irisKey = `${activePose.rig.rightEye.irisCenter.x.toFixed(4)},${activePose.rig.rightEye.irisCenter.y.toFixed(4)},${activePose.rig.rightEye.irisRadius.toFixed(4)}|${activePose.rig.leftEye.irisCenter.x.toFixed(4)},${activePose.rig.leftEye.irisCenter.y.toFixed(4)},${activePose.rig.leftEye.irisRadius.toFixed(4)}`;
  useEffect(() => {
    setAssets((prev) => (prev ? refreshIrisStamps(prev, activePose) : prev));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [irisKey]);

  const handleUpdatePose = useCallback(
    (updater: (prev: BasePose) => BasePose, recordHistory = false) => {
      setProject((prevProj) => {
        const currentPose =
          prevProj.poses.find((p) => p.id === prevProj.activePoseId) ?? prevProj.poses[0];
        if (recordHistory) {
          setPast((h) => [...h.slice(-(MAX_HISTORY - 1)), structuredClone(currentPose)]);
          setFuture([]);
        }
        const nextPose = updater(currentPose);
        return {
          ...prevProj,
          updatedAt: new Date().toISOString(),
          poses: prevProj.poses.map((p) => (p.id === currentPose.id ? nextPose : p)),
        };
      });
    },
    []
  );

  const handleUndo = useCallback(() => {
    setPast((prevPast) => {
      if (prevPast.length === 0) return prevPast;
      const previousPose = prevPast[prevPast.length - 1];
      setFuture((f) => [structuredClone(activePose), ...f.slice(0, MAX_HISTORY - 1)]);
      setProject((proj) => ({
        ...proj,
        updatedAt: new Date().toISOString(),
        poses: proj.poses.map((p) => (p.id === activePose.id ? previousPose : p)),
      }));
      return prevPast.slice(0, -1);
    });
  }, [activePose]);

  const handleRedo = useCallback(() => {
    setFuture((prevFuture) => {
      if (prevFuture.length === 0) return prevFuture;
      const nextPose = prevFuture[0];
      setPast((h) => [...h.slice(-(MAX_HISTORY - 1)), structuredClone(activePose)]);
      setProject((proj) => ({
        ...proj,
        updatedAt: new Date().toISOString(),
        poses: proj.poses.map((p) => (p.id === activePose.id ? nextPose : p)),
      }));
      return prevFuture.slice(1);
    });
  }, [activePose]);

  // Global keyboard shortcuts for Undo / Redo
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleUndo, handleRedo]);

  const handleExportPackage = useCallback(
    (options?: { includeTargetImages?: boolean }) => {
      void (async () => {
        const exportData: CharacterProject & { expressionImages?: Record<string, string> } =
          options?.includeTargetImages
            ? {
                ...project,
                expressionImages: await exportExpressionImagesForProject(project),
              }
            : project;
        const payload = JSON.stringify(exportData, null, 2);
        const blob = new Blob([payload], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        const safeName = (project.name || 'ava').toLowerCase().replace(/[^a-z0-9-_]+/g, '-');
        a.href = url;
        a.download = `${safeName}-ava-studio-v${project.schemaVersion}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        const imgCount = exportData.expressionImages
          ? Object.keys(exportData.expressionImages).length
          : 0;
        notify(
          imgCount > 0
            ? `Eksporterte karakterpakke med ${imgCount} målbilder (${a.download}).`
            : `Eksporterte validert karakterpakke (${a.download}).`
        );
      })();
    },
    [project, notify]
  );

  const handleOpenExpressionMesh = useCallback((expressionId: string) => {
    setExpressionMeshRequest((prev) => ({
      expressionId,
      nonce: (prev?.nonce ?? 0) + 1,
    }));
    setActiveTab('editor');
  }, []);

  const handleSaveVersion = useCallback(
    (name: string, note: string) => {
      const snapshot: SavedVersion = {
        id: `ver_${Date.now()}`,
        name,
        note,
        createdAt: new Date().toISOString(),
        poseSnapshot: structuredClone(activePose),
      };
      setProject((prev) => ({
        ...prev,
        updatedAt: snapshot.createdAt,
        versions: [snapshot, ...prev.versions],
      }));
      notify(`Lagret versjon «${name}».`);
    },
    [activePose, notify]
  );

  const handleRestoreVersion = useCallback(
    (version: SavedVersion) => {
      handleUpdatePose(() => structuredClone(version.poseSnapshot), true);
      notify(`Gjenopprettet versjon «${version.name}».`);
    },
    [handleUpdatePose, notify]
  );

  const handleDeleteVersion = useCallback(
    (versionId: string) => {
      setProject((prev) => ({
        ...prev,
        versions: prev.versions.filter((v) => v.id !== versionId),
      }));
      notify('Versjon fjernet fra lokal historikk.');
    },
    [notify]
  );

  const handleImportPackage = useCallback((pkg: CharacterProject) => {
    setPast([]);
    setFuture([]);
    setProject(pkg);
  }, []);

  const handleResetAll = useCallback(async () => {
    await clearProjectLocalDb();
    setPast([]);
    setFuture([]);
    const sofie = createDefaultProject();
    const lucas = createDefaultLucasProject();
    activeCharacterIdRef.current = sofie.id;
    setCharacters([sofie, lucas]);
    setActiveCharacterId(sofie.id);
    notify('Arbeidsområdet er tilbakestilt til standard Sofie og Lucas.');
  }, [notify]);

  const handleSelectCharacter = useCallback((characterId: string) => {
    setPast([]);
    setFuture([]);
    activeCharacterIdRef.current = characterId;
    setActiveCharacterId(characterId);
  }, []);

  const handleCreateCharacter = useCallback(() => {
    const nextNum = characters.length + 1;
    const created = createNewCharacterProject(`Karakter ${nextNum}`);
    activeCharacterIdRef.current = created.id;
    setCharacters((prev) => [...prev, created]);
    setActiveCharacterId(created.id);
    setPast([]);
    setFuture([]);
    setActiveTab('reference');
    notify(`Opprettet ny karakter «${created.name}». Last opp referansebilde under Poser.`);
  }, [characters.length, notify]);

  const handleSelectPose = useCallback((poseId: string) => {
    setPast([]);
    setFuture([]);
    setProject((prev) =>
      prev.poses.some((p) => p.id === poseId)
        ? { ...prev, activePoseId: poseId }
        : prev
    );
  }, []);

  const handleCreatePose = useCallback(() => {
    setProject((prev) => {
      const created = createNewPoseFromTemplate(prev.poses);
      return {
        ...prev,
        updatedAt: new Date().toISOString(),
        activePoseId: created.id,
        poses: [...prev.poses, created],
      };
    });
    setPast([]);
    setFuture([]);
    notify('Opprettet ny grunnposisjon i posebiblioteket.');
  }, [notify]);

  const handleDuplicatePose = useCallback(
    (poseId: string) => {
      setProject((prev) => {
        const src = prev.poses.find((p) => p.id === poseId);
        if (!src) return prev;
        const created = createNewPoseFromTemplate(prev.poses, src);
        created.label = `${src.label} (kopi)`;
        return {
          ...prev,
          updatedAt: new Date().toISOString(),
          activePoseId: created.id,
          poses: [...prev.poses, created],
        };
      });
      setPast([]);
      setFuture([]);
      notify('Dupliserte grunnposisjon.');
    },
    [notify]
  );

  const handleDeletePose = useCallback(
    (poseId: string) => {
      setProject((prev) => {
        if (prev.poses.length <= 1) return prev;
        const remaining = prev.poses.filter((p) => p.id !== poseId);
        const nextDefault =
          prev.defaultPoseId === poseId ? remaining[0].id : prev.defaultPoseId ?? remaining[0].id;
        const nextActive =
          prev.activePoseId === poseId ? nextDefault : prev.activePoseId;
        const nextTransitions = (prev.transitions ?? []).filter(
          (t) => t.fromPoseId !== poseId && t.toPoseId !== poseId
        );
        return {
          ...prev,
          updatedAt: new Date().toISOString(),
          defaultPoseId: nextDefault,
          activePoseId: nextActive,
          poses: remaining,
          transitions: nextTransitions,
        };
      });
      setPast([]);
      setFuture([]);
      notify('Fjernet grunnposisjon fra biblioteket.');
    },
    [notify]
  );

  const handleSetDefaultPose = useCallback(
    (poseId: string) => {
      setProject((prev) => {
        const target = prev.poses.find((p) => p.id === poseId);
        if (!target) return prev;
        return {
          ...prev,
          updatedAt: new Date().toISOString(),
          defaultPoseId: poseId,
        };
      });
      notify('Oppdaterte standard grunnposisjon for karakteren.');
    },
    [notify]
  );

  const handleUpdateTransitions = useCallback(
    (updater: (prev: PoseTransition[]) => PoseTransition[]) => {
      setProject((prev) => ({
        ...prev,
        updatedAt: new Date().toISOString(),
        transitions: updater(prev.transitions ?? []),
      }));
    },
    []
  );

  const handleSaveFirestoreConfig = useCallback(
    async (config: FirebaseStoredConfig) => {
      try {
        saveLocalFirebaseConfig(config);
        setFirestoreSync({
          status: 'connecting',
          source: 'local',
          projectId: config.projectId,
          collectionName: config.collectionName || 'ava_studio_projects',
          lastSyncedAt: null,
          errorMessage: null,
        });
        const savedAt = await saveProjectToFirestore(project, config);
        setFirestoreConfigVersion((v) => v + 1);
        setFirestoreSync({
          status: 'synced',
          source: 'local',
          projectId: config.projectId,
          collectionName: config.collectionName || 'ava_studio_projects',
          lastSyncedAt: savedAt,
          errorMessage: null,
        });
        notify(`Koblet til Firestore (${config.projectId}) og lagret alle konfigurasjoner.`);
      } catch (err) {
        const message = formatFirestoreError(err);
        setFirestoreSync({
          status: 'error',
          source: 'local',
          projectId: config.projectId,
          collectionName: config.collectionName || 'ava_studio_projects',
          lastSyncedAt: null,
          errorMessage: message,
        });
        notify(`Firestore-feil: ${message}`);
      }
    },
    [notify, project]
  );

  const handleDisconnectFirestore = useCallback(() => {
    clearLocalFirebaseConfig();
    const { config, source } = getActiveFirebaseConfig();
    setFirestoreConfigVersion((v) => v + 1);
    setFirestoreSync({
      status: config ? 'synced' : 'unconfigured',
      source,
      projectId: config?.projectId ?? '',
      collectionName: config?.collectionName ?? 'ava_studio_projects',
      lastSyncedAt: null,
      errorMessage: null,
    });
    notify(
      config
        ? `Lokal overstyring fjernet – bruker .env (${config.projectId}).`
        : 'Koblet fra Firestore. Endringer lagres fortsatt lokalt i IndexedDB.'
    );
  }, [notify]);

  const handleSyncToFirestoreNow = useCallback(async () => {
    const { config, source } = getActiveFirebaseConfig();
    if (!config) {
      notify('Legg inn Firebase-konfigurasjon før du lagrer til Firestore.');
      return;
    }
    setFirestoreSync((prev) => ({ ...prev, status: 'saving', errorMessage: null }));
    try {
      const savedAt = await saveProjectToFirestore(project, config);
      setFirestoreSync({
        status: 'synced',
        source,
        projectId: config.projectId,
        collectionName: config.collectionName || 'ava_studio_projects',
        lastSyncedAt: savedAt,
        errorMessage: null,
      });
      notify('Alle grunnposisjoner, elementer, mimikk og sekvenser er lagret i Firestore.');
    } catch (err) {
      const message = formatFirestoreError(err);
      setFirestoreSync((prev) => ({
        ...prev,
        status: 'error',
        errorMessage: message,
      }));
      notify(`Kunne ikke lagre til Firestore: ${message}`);
    }
  }, [notify, project]);

  const handlePullFromFirestoreNow = useCallback(async () => {
    const { config, source } = getActiveFirebaseConfig();
    if (!config) {
      notify('Firestore er ikke konfigurert ennå.');
      return;
    }
    setFirestoreSync((prev) => ({ ...prev, status: 'connecting', errorMessage: null }));
    try {
      const cloudProj = await loadProjectFromFirestore(project.id, config);
      if (!cloudProj) {
        setFirestoreSync((prev) => ({ ...prev, status: 'synced' }));
        notify('Fant ingen lagret skyversjon i Firestore ennå.');
        return;
      }
      const { project: synced } = syncStaticElementsAcrossProject(cloudProj);
      skipNextCloudSaveRef.current = true;
      setPast([]);
      setFuture([]);
      setProject(synced);
      setFirestoreSync({
        status: 'synced',
        source,
        projectId: config.projectId,
        collectionName: config.collectionName || 'ava_studio_projects',
        lastSyncedAt: synced.updatedAt,
        errorMessage: null,
      });
      notify('Hentet siste lagrede konfigurasjon fra Firestore.');
    } catch (err) {
      const message = formatFirestoreError(err);
      setFirestoreSync((prev) => ({
        ...prev,
        status: 'error',
        errorMessage: message,
      }));
      notify(`Kunne ikke hente fra Firestore: ${message}`);
    }
  }, [notify, project.id]);

  const handlePublishToAvaChess = useCallback(async () => {
    const { config } = getActiveFirebaseConfig();
    if (!config) {
      notify('Koble til Firestore først før publisering til AvaChess.');
      return;
    }
    // Validate eye mesh topology across all poses before publishing to production
    for (const p of project.poses) {
      const rRep = validateMeshTopology(
        p.rig.rightEye.blink.points,
        p.rig.rightEye.blink.triangles,
        p.rig.rightEye.blink.useMidKeyform
      );
      const lRep = validateMeshTopology(
        p.rig.leftEye.blink.points,
        p.rig.leftEye.blink.triangles,
        p.rig.leftEye.blink.useMidKeyform
      );
      if (!rRep.valid || !lRep.valid) {
        notify(`Publisering stoppet: «${p.label}» har trekantinversjon i øyelokk-mesh.`);
        return;
      }
    }
    setFirestoreSync((prev) => ({ ...prev, status: 'saving', errorMessage: null }));
    try {
      const manifest = await publishCharacterToFirestore(project, config);
      setPublishedMap((prev) => ({
        ...prev,
        [project.id]: {
          version: manifest.publishedVersion,
          publishedAt: manifest.publishedAt,
        },
      }));
      setFirestoreSync((prev) => ({
        ...prev,
        status: 'synced',
        lastSyncedAt: manifest.publishedAt,
        errorMessage: null,
      }));
      notify(
        `Publiserte «${project.name}» v${manifest.publishedVersion} til ava_published_characters for AvaChess!`
      );
    } catch (err) {
      const message = formatFirestoreError(err);
      setFirestoreSync((prev) => ({ ...prev, status: 'error', errorMessage: message }));
      notify(`Publisering feilet: ${message}`);
    }
  }, [notify, project]);

  return (
    <div className="h-screen w-screen flex flex-col bg-[#0B0D11] text-[#F1F4F8] overflow-hidden">
      <TopBar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        characters={characters}
        activeCharacterId={project.id}
        onSelectCharacter={handleSelectCharacter}
        onCreateCharacter={handleCreateCharacter}
        poses={project.poses}
        activePoseId={activePose.id}
        onSelectPose={handleSelectPose}
        onExportPackage={handleExportPackage}
        firestoreSync={firestoreSync}
      />

      {assetError && (
        <div
          role="alert"
          className="shrink-0 bg-[#EF4444]/15 border-b border-[#EF4444]/40 px-6 py-2 text-[12.5px] text-[#F1F4F8]"
        >
          {assetError}
        </div>
      )}

      <main className="flex-1 min-h-0 overflow-hidden">
        {activeTab === 'reference' && (
          <ReferenceWorkspace
            characterName={project.name}
            onChangeCharacterName={(name) =>
              setProject((prev) => ({ ...prev, name, updatedAt: new Date().toISOString() }))
            }
            poses={project.poses}
            defaultPoseId={project.defaultPoseId ?? project.poses[0]?.id ?? activePose.id}
            pose={activePose}
            assets={assets}
            onSelectPose={handleSelectPose}
            onCreatePose={handleCreatePose}
            onDuplicatePose={handleDuplicatePose}
            onDeletePose={handleDeletePose}
            onSetDefaultPose={handleSetDefaultPose}
            onUpdatePose={handleUpdatePose}
            onNotify={notify}
          />
        )}

        {activeTab === 'editor' && (
          <ArtMeshEditor
            pose={activePose}
            assets={assets}
            canUndo={past.length > 0}
            canRedo={future.length > 0}
            onUndo={handleUndo}
            onRedo={handleRedo}
            onUpdatePose={handleUpdatePose}
            expressionRequest={expressionMeshRequest}
            onNotify={notify}
          />
        )}

        {activeTab === 'micromimicry' && (
          <MicromimicryWorkspace
            projectId={project.id}
            pose={activePose}
            assets={assets}
            onUpdatePose={handleUpdatePose}
            onOpenExpressionMesh={handleOpenExpressionMesh}
            onNotify={notify}
          />
        )}

        {activeTab === 'transitions' && (
          <PoseTransitionsWorkspace
            poses={project.poses}
            transitions={project.transitions ?? []}
            onUpdateTransitions={handleUpdateTransitions}
            onSelectPose={(poseId) => {
              handleSelectPose(poseId);
              setActiveTab('reference');
            }}
            onNotify={notify}
          />
        )}

        {activeTab === 'player' && <AvaPlayerSimulatorWorkspace character={project} />}

        {activeTab === 'versions' && (
          <VersionsWorkspace
            project={project}
            firestoreSync={firestoreSync}
            onSaveFirestoreConfig={handleSaveFirestoreConfig}
            onDisconnectFirestore={handleDisconnectFirestore}
            onSyncToFirestoreNow={handleSyncToFirestoreNow}
            onPullFromFirestoreNow={handlePullFromFirestoreNow}
            onPublishToAvaChess={handlePublishToAvaChess}
            publishedInfo={publishedMap[project.id] ?? null}
            onSaveVersion={handleSaveVersion}
            onRestoreVersion={handleRestoreVersion}
            onDeleteVersion={handleDeleteVersion}
            onExportPackage={handleExportPackage}
            onImportPackage={handleImportPackage}
            onResetAll={handleResetAll}
            onNotify={notify}
          />
        )}
      </main>

      {/* Non-intrusive completion toast */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 right-5 z-50 bg-[#191D26] border border-[#E59A3C]/45 text-[#F1F4F8] px-4 py-2.5 rounded-md text-[12.5px] shadow-lg"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
