import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Code2,
  Copy,
  Lock,
  MousePointerClick,
  PenTool,
  Plus,
  Sparkles,
  Spline,
  Trash2,
  X,
} from 'lucide-react';
import {
  BasePose,
  DebugOverlayOptions,
  EyeSide,
  SceneElement,
  Vec2,
} from '../types/studio';
import { LoadedPoseAssets } from '../engine/sheetSlicer';
import { clamp } from '../engine/mathMesh';
import {
  checkElementTrianglesAtT,
  contourToSvgPath,
  createCustomSceneElement,
  createLashBoosterElement,
  evaluateElementPointMap,
  findNearestContourEdge,
  getSortedKeyforms,
  insertElementPointOnEdge,
  isOpenVectorElement,
  LASH_BOOSTER_MIN_Z,
  parseSvgPathToContour,
  removeElementPoint,
  simplifyFreehandStroke,
  transformSceneElement,
  triangulateElementContour,
} from '../engine/elementMesh';

export type ElementToolMode = 'point' | 'draw' | 'region' | 'pan';
export type DrawInputStyle = 'click' | 'freehand';
export type SvgPathMode = 'smooth' | 'polygon';

export interface ControlPoint {
  id: string;
  x: number;
  y: number;
  locked?: boolean;
}

/**
 * Generates an SVG `<path d="...">` attribute string from a list of normalized `(x, y)` control points.
 * Supports both smooth Catmull-Rom cubic Bézier (`M ... C ... Z`) and straight polyline (`M ... L ... Z`).
 */
export function generateSvgPathD(
  points: Vec2[],
  width: number,
  height: number,
  options: { closed?: boolean; mode?: SvgPathMode } = {}
): string {
  const { closed = true, mode = 'smooth' } = options;
  if (points.length === 0) return '';
  if (mode === 'smooth') {
    return contourToSvgPath(points, width, height, closed);
  }
  const fmt = (v: number) => Number(v.toFixed(2));
  const coords = points.map((p) => `${fmt(p.x * width)} ${fmt(p.y * height)}`);
  const [first, ...rest] = coords;
  const body = rest.map((c) => `L ${c}`).join(' ');
  return `M ${first}${body ? ` ${body}` : ''}${closed && points.length >= 2 ? ' Z' : ''}`;
}

export const pointsToSvgPath = generateSvgPathD;

export type ElementCategoryPreset = 'custom' | 'brow' | 'hair' | 'mouth' | 'skin' | 'lashBooster';

interface PresetSpec {
  id: ElementCategoryPreset;
  label: string;
  defaultName: string;
  protected: boolean;
  featherPx: number;
  textureSource: SceneElement['textureSource'];
  zOffset: number;
}

const ELEMENT_PRESETS: PresetSpec[] = [
  {
    id: 'custom',
    label: 'Fritt element',
    defaultName: 'Nytt element',
    protected: false,
    featherPx: 1.5,
    textureSource: 'poseReference',
    zOffset: 5,
  },
  {
    id: 'lashBooster',
    label: 'Lash Booster (vektor-vipper)',
    defaultName: 'Lash Booster',
    protected: true,
    featherPx: 0.6,
    textureSource: 'vectorLash',
    zOffset: 100,
  },
  {
    id: 'brow',
    label: 'Øyebryn',
    defaultName: 'Øyebryn',
    protected: false,
    featherPx: 1.4,
    textureSource: 'poseReference',
    zOffset: 5,
  },
  {
    id: 'hair',
    label: 'Hårlokk (forgrunn)',
    defaultName: 'Hårlokk (forgrunn)',
    protected: true,
    featherPx: 1.2,
    textureSource: 'poseReference',
    zOffset: 10,
  },
  {
    id: 'mouth',
    label: 'Munn / leppe',
    defaultName: 'Munn-element',
    protected: false,
    featherPx: 1.8,
    textureSource: 'poseReference',
    zOffset: 5,
  },
  {
    id: 'skin',
    label: 'Hudrekonstruksjon',
    defaultName: 'Hudlag (bak)',
    protected: true,
    featherPx: 2.5,
    textureSource: 'localSkinReconstruction',
    zOffset: -5,
  },
];

const LASH_COLOR_SWATCHES = [
  { hex: '#130A08', label: 'Espresso-sort' },
  { hex: '#09090B', label: 'Kullsort' },
  { hex: '#2B1810', label: 'Mørk brun' },
];

export interface ElementEditorProps {
  pose: BasePose;
  assets: LoadedPoseAssets;
  t: number;
  zoom: number;
  pan: Vec2;
  cropRect: { sx: number; sy: number; sw: number; sh: number };
  tool: ElementToolMode;
  regionScope: 'keyform' | 'all';
  selectedElement: SceneElement | null;
  activeKeyformId: string | null;
  selectedPointId: string | null;
  debug: DebugOverlayOptions;
  onChangeTool: (tool: ElementToolMode) => void;
  onChangeRegionScope: (scope: 'keyform' | 'all') => void;
  onChangePan: (updater: (prev: Vec2) => Vec2) => void;
  onChangeZoom: (updater: (prev: number) => number) => void;
  onChangeT: (t: number) => void;
  onStopPreview: () => void;
  onSelectElement: (elementId: string, keyformId?: string) => void;
  onSelectPoint: (pointId: string | null) => void;
  onCreateElement: (element: SceneElement) => void;
  onUpdateElement: (
    elementId: string,
    updater: (el: SceneElement) => SceneElement,
    recordHistory?: boolean
  ) => void;
  onScaleRegion: (sx: number, sy: number) => void;
  onNotify: (msg: string) => void;
}

/**
 * Interactive SVG-path ElementEditor overlaid pixel-perfectly over the Pose A render canvas.
 * Supports freehand and precision click contour drawing (SVG-path), unlimited control points,
 * direct edge point insertion/deletion, keyform vertex editing, and SVG path copy/import.
 */
export function ElementEditor({
  pose,
  assets,
  t,
  zoom,
  cropRect,
  tool,
  regionScope,
  selectedElement,
  activeKeyformId,
  selectedPointId,
  debug,
  onChangeTool,
  onChangeRegionScope,
  onChangePan,
  onChangeZoom,
  onChangeT,
  onStopPreview,
  onSelectElement,
  onSelectPoint,
  onCreateElement,
  onUpdateElement,
  onScaleRegion,
  onNotify,
}: ElementEditorProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);

  const [drawStyle, setDrawStyle] = useState<DrawInputStyle>('click');
  const [pathMode, setPathMode] = useState<SvgPathMode>('smooth');
  const [preset, setPreset] = useState<ElementCategoryPreset>('custom');
  const [newElementName, setNewElementName] = useState<string>('Nytt element');
  const [drawingPts, setDrawingPts] = useState<Vec2[]>([]);
  const [cursorNorm, setCursorNorm] = useState<Vec2 | null>(null);
  const [hoveredPointId, setHoveredPointId] = useState<string | null>(null);
  const [hoverEdgeInsert, setHoverEdgeInsert] = useState<{
    edgeIndex: number;
    pos: Vec2;
  } | null>(null);

  // Optional inline SVG path inspector / control-point list / importer drawer
  const [showSvgDrawer, setShowSvgDrawer] = useState<boolean>(false);
  const [svgImportText, setSvgImportText] = useState<string>('');

  // Dedicated Lash Booster state (vector eyelash layer locked strictly above eyelid ArtMesh)
  const [showLashBooster, setShowLashBooster] = useState<boolean>(false);
  const [lashBrushWidth, setLashBrushWidth] = useState<number>(8.5);
  const [lashOpacity, setLashOpacity] = useState<number>(0.95);
  const [lashColor, setLashColor] = useState<string>('#130A08');
  const [lashFollowEye, setLashFollowEye] = useState<EyeSide | 'none'>('right');

  const selectedIsLashBooster = selectedElement?.textureSource === 'vectorLash';
  const activeLashBrushWidth = selectedIsLashBooster
    ? selectedElement.vectorStyle?.strokeWidthPx ?? lashBrushWidth
    : lashBrushWidth;
  const activeLashOpacity = selectedIsLashBooster ? selectedElement.opacity : lashOpacity;
  const activeLashColor = selectedIsLashBooster
    ? selectedElement.vectorStyle?.strokeColor ?? lashColor
    : lashColor;
  const activeLashFollowEye = selectedIsLashBooster
    ? selectedElement.vectorStyle?.followEyeBlink ?? 'none'
    : lashFollowEye;

  const isDrawingLashBooster = tool === 'draw' && preset === 'lashBooster';

  const dragRef = useRef<{
    kind: 'none' | 'vertex' | 'drawingVertex' | 'pan' | 'region' | 'freehand';
    pointId?: string;
    drawingIndex?: number;
    lastClientX: number;
    lastClientY: number;
    recordedHistory: boolean;
    freehandStroke: Vec2[];
  }>({
    kind: 'none',
    lastClientX: 0,
    lastClientY: 0,
    recordedHistory: false,
    freehandStroke: [],
  });

  const w = assets.width;
  const h = assets.height;

  // Scale SVG stroke widths & handle radii inversely with zoom so vectors stay crisp at every magnification
  const unitScale = cropRect.sw / 640;

  const activeKeyform = useMemo(() => {
    if (!selectedElement) return null;
    const sorted = getSortedKeyforms(selectedElement);
    return (
      (activeKeyformId ? sorted.find((k) => k.id === activeKeyformId) : undefined) ??
      sorted[sorted.length - 1] ??
      sorted[0] ??
      null
    );
  }, [selectedElement, activeKeyformId]);

  const activeControlPoints = useMemo<ControlPoint[]>(() => {
    if (tool === 'draw') {
      return drawingPts.map((pt, idx) => ({
        id: `draw_${idx}`,
        x: pt.x,
        y: pt.y,
        locked: false,
      }));
    }
    if (!selectedElement) return [];
    const ptMap = evaluateElementPointMap(selectedElement, t);
    const snapToActiveKf = Boolean(activeKeyform && Math.abs(t - activeKeyform.t) < 0.025);
    return selectedElement.points
      .map((meta) => {
        const pos =
          snapToActiveKf && activeKeyform
            ? activeKeyform.positions[meta.id] ?? ptMap.get(meta.id)
            : ptMap.get(meta.id);
        return pos
          ? { id: meta.id, x: pos.x, y: pos.y, locked: meta.locked || selectedElement.locked }
          : null;
      })
      .filter((p): p is NonNullable<typeof p> => p !== null);
  }, [activeKeyform, drawingPts, selectedElement, t, tool]);

  const activeSvgPath = useMemo(() => {
    if (!selectedElement) return '';
    const ptMap = evaluateElementPointMap(selectedElement, t);
    const pts = selectedElement.points.map((p) => ptMap.get(p.id)!).filter(Boolean);
    const isClosed = !isOpenVectorElement(selectedElement);
    return generateSvgPathD(pts, w, h, { closed: isClosed, mode: pathMode });
  }, [pathMode, selectedElement, t, w, h]);

  const liveDrawingSvgPath = useMemo(() => {
    if (drawingPts.length === 0) return '';
    return generateSvgPathD(drawingPts, w, h, {
      closed: !isDrawingLashBooster && drawingPts.length >= 3,
      mode: pathMode,
    });
  }, [drawingPts, h, isDrawingLashBooster, pathMode, w]);

  const inspectedSvgPath = tool === 'draw' ? liveDrawingSvgPath : activeSvgPath;

  // Convert client pointer event into normalized [0..1] Pose A image space
  const clientToNorm = useCallback(
    (clientX: number, clientY: number): Vec2 | null => {
      const svg = svgRef.current;
      if (!svg) return null;
      const rect = svg.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      const u = (clientX - rect.left) / rect.width;
      const v = (clientY - rect.top) / rect.height;
      return {
        x: clamp((cropRect.sx + u * cropRect.sw) / w, 0.01, 0.99),
        y: clamp((cropRect.sy + v * cropRect.sh) / h, 0.01, 0.99),
      };
    },
    [cropRect.sh, cropRect.sw, cropRect.sx, cropRect.sy, h, w]
  );

  // Finalize an arbitrary contour (N >= 2 for Lash Booster vector stroke, N >= 3 for closed elements)
  const finalizeContour = useCallback(
    (rawContour: Vec2[]) => {
      const isLash = preset === 'lashBooster';
      const minPts = isLash ? 2 : 3;
      if (rawContour.length < minPts) {
        onNotify(
          isLash
            ? 'Tegn minst 2 kontrollpunkter for øyevippe-banen.'
            : 'Tegn minst 3 kontrollpunkter for å lukke konturen.'
        );
        return;
      }
      const spec = ELEMENT_PRESETS.find((p) => p.id === preset) ?? ELEMENT_PRESETS[0];
      const existing = pose.rig.elements ?? [];
      const maxZ = existing.reduce((m, e) => Math.max(m, e.zIndex), 0);
      const minZ = existing.reduce((m, e) => Math.min(m, e.zIndex), 10);
      const label = newElementName.trim() || `${spec.defaultName} ${existing.length + 1}`;

      let created: SceneElement;
      if (isLash) {
        const nextLashZ = Math.max(LASH_BOOSTER_MIN_Z, maxZ + 5);
        // Compute automatic vertical target displacement if linked to an eye's blink curve
        let targetContour = rawContour;
        if (lashFollowEye !== 'none') {
          const eye = lashFollowEye === 'right' ? pose.rig.rightEye : pose.rig.leftEye;
          const midId = eye.blink.upperLidIds[Math.floor(eye.blink.upperLidIds.length / 2)];
          const midPt = eye.blink.points.find((p) => p.id === midId);
          const dy = midPt ? midPt.target.y - midPt.start.y : 0.055;
          targetContour = rawContour.map((pt, idx) => {
            const u = rawContour.length > 1 ? idx / (rawContour.length - 1) : 0.5;
            const arch = 0.25 + 0.75 * Math.sin(u * Math.PI);
            return { x: pt.x, y: clamp(pt.y + dy * arch, 0.01, 0.99) };
          });
        }
        created = createLashBoosterElement({
          name: label,
          startContour: rawContour,
          targetContour,
          zIndex: nextLashZ,
          strokeWidthPx: lashBrushWidth,
          opacity: lashOpacity,
          strokeColor: lashColor,
          followEyeBlink: lashFollowEye,
          closedPath: false,
        });
      } else {
        const nextZ = spec.zOffset < 0 ? Math.max(1, minZ - 5) : maxZ + spec.zOffset;
        const base = createCustomSceneElement(label, rawContour, nextZ);
        created = {
          ...base,
          protected: spec.protected,
          featherPx: spec.featherPx,
          textureSource: spec.textureSource,
        };
      }

      onCreateElement(created);
      setDrawingPts([]);
      setCursorNorm(null);
      setNewElementName(`${spec.defaultName} ${existing.length + 2}`);
      onChangeTool('point');
      onNotify(
        isLash
          ? `Opprettet Lash Booster «${created.name}» låst på Z${created.zIndex} (over øyelokk-mesh).`
          : `Opprettet «${created.name}» med ${created.points.length} kontrollpunkter (SVG-path, Z${created.zIndex}).`
      );
    },
    [
      lashBrushWidth,
      lashColor,
      lashFollowEye,
      lashOpacity,
      newElementName,
      onChangeTool,
      onCreateElement,
      onNotify,
      pose.rig.elements,
      pose.rig.leftEye,
      pose.rig.rightEye,
      preset,
    ]
  );

  // One-click Lash Booster seeded directly from the active eye's open (0%) & closed (100%) upper eyelid curves
  const handleCreateLashBoosterFromEye = useCallback(
    (side: EyeSide) => {
      const eye = side === 'right' ? pose.rig.rightEye : pose.rig.leftEye;
      const startContour = eye.blink.upperLidIds
        .map((id) => eye.blink.points.find((p) => p.id === id)?.start)
        .filter((p): p is Vec2 => Boolean(p));
      const targetContour = eye.blink.upperLidIds
        .map((id) => eye.blink.points.find((p) => p.id === id)?.target)
        .filter((p): p is Vec2 => Boolean(p));
      if (startContour.length < 2) return;

      const existing = pose.rig.elements ?? [];
      const maxZ = existing.reduce((m, e) => Math.max(m, e.zIndex), 0);
      const nextZ = Math.max(LASH_BOOSTER_MIN_Z, maxZ + 5);
      const sideLabel = side === 'right' ? 'Lash Booster (venstre i bilde)' : 'Lash Booster (høyre i bilde)';

      const created = createLashBoosterElement({
        name: sideLabel,
        startContour,
        targetContour,
        zIndex: nextZ,
        strokeWidthPx: lashBrushWidth,
        opacity: lashOpacity,
        strokeColor: lashColor,
        followEyeBlink: side,
        closedPath: false,
      });

      onCreateElement(created);
      onChangeTool('point');
      onNotify(
        `La til «${sideLabel}» låst på Z${created.zIndex} over øyelokk-mesh (følger blunk automatisk).`
      );
    },
    [
      lashBrushWidth,
      lashColor,
      lashOpacity,
      onChangeTool,
      onCreateElement,
      onNotify,
      pose.rig.elements,
      pose.rig.leftEye,
      pose.rig.rightEye,
    ]
  );

  const handleStartDrawLashBooster = useCallback(() => {
    setPreset('lashBooster');
    setNewElementName('Lash Booster');
    setDrawStyle('freehand');
    setDrawingPts([]);
    onStopPreview();
    onChangeTool('draw');
    onNotify('Tegn øyevippe-bane fritt (eller bytt til Klikkpunkter). Låses automatisk på Z ≥ 100.');
  }, [onChangeTool, onNotify, onStopPreview]);

  // Keyboard shortcuts: Escape cancels drawing, Enter finishes contour, Backspace/Delete removes selected point
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;

      if (tool === 'draw') {
        const minPts = preset === 'lashBooster' ? 2 : 3;
        if (e.key === 'Escape') {
          setDrawingPts([]);
          setCursorNorm(null);
          onChangeTool('point');
        } else if (e.key === 'Enter' && drawingPts.length >= minPts) {
          e.preventDefault();
          finalizeContour(drawingPts);
        } else if ((e.key === 'Backspace' || e.key === 'Delete') && drawingPts.length > 0) {
          e.preventDefault();
          setDrawingPts((prev) => prev.slice(0, -1));
        }
        return;
      }

      if (
        tool === 'point' &&
        (e.key === 'Delete' || e.key === 'Backspace') &&
        selectedElement &&
        selectedPointId &&
        !selectedElement.locked
      ) {
        const nextEl = removeElementPoint(selectedElement, selectedPointId);
        if (nextEl.points.length !== selectedElement.points.length) {
          e.preventDefault();
          onUpdateElement(selectedElement.id, () => nextEl, true);
          onSelectPoint(null);
          onNotify(`Fjernet punkt (${nextEl.points.length} kontrollpunkter igjen).`);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    drawingPts,
    finalizeContour,
    onChangeTool,
    onNotify,
    onSelectPoint,
    onUpdateElement,
    preset,
    selectedElement,
    selectedPointId,
    tool,
  ]);

  // Reset in-progress drawing when leaving draw tool
  useEffect(() => {
    if (tool !== 'draw' && drawingPts.length > 0) {
      setDrawingPts([]);
      setCursorNorm(null);
    }
  }, [tool, drawingPts.length]);

  const updateVertexPos = useCallback(
    (pointId: string, pos: Vec2, recordHistory: boolean) => {
      if (!selectedElement || !activeKeyform || selectedElement.locked) return;
      onUpdateElement(
        selectedElement.id,
        (el) => {
          const meta = el.points.find((p) => p.id === pointId);
          if (!meta || meta.locked) return el;
          const syncAllKeyforms = el.driver.type === 'none';
          const nextKeyforms = el.keyforms.map((kf) =>
            syncAllKeyforms || kf.id === activeKeyform.id
              ? { ...kf, positions: { ...kf.positions, [pointId]: pos } }
              : kf
          );
          const startKf = nextKeyforms.find((k) => k.t <= 0.001) ?? nextKeyforms[0];
          const editedKf = nextKeyforms.find((k) => k.id === activeKeyform.id);
          const nextTriangles =
            isOpenVectorElement(el)
              ? []
              : syncAllKeyforms || (editedKf && editedKf.t <= 0.001)
                ? triangulateElementContour(
                    el.points.map((p) => p.id),
                    (startKf ?? editedKf)!.positions
                  )
                : el.triangles;
          return { ...el, keyforms: nextKeyforms, triangles: nextTriangles };
        },
        recordHistory
      );
    },
    [activeKeyform, onUpdateElement, selectedElement]
  );

  // Pointer Down on SVG surface
  const handleSvgPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    const svg = svgRef.current;
    if (!svg) return;
    svg.setPointerCapture(e.pointerId);

    if (tool === 'pan' || e.button === 1) {
      dragRef.current = {
        kind: 'pan',
        lastClientX: e.clientX,
        lastClientY: e.clientY,
        recordedHistory: false,
        freehandStroke: [],
      };
      return;
    }

    const pos = clientToNorm(e.clientX, e.clientY);
    if (!pos) return;

    if (tool === 'draw') {
      if (drawStyle === 'freehand') {
        dragRef.current = {
          kind: 'freehand',
          lastClientX: e.clientX,
          lastClientY: e.clientY,
          recordedHistory: false,
          freehandStroke: [pos],
        };
        setDrawingPts([pos]);
        return;
      }

      // Precision click-by-click mode: clicking near start point closes non-open contours
      const closeThreshold = 0.015 / Math.max(1, zoom * 0.6);
      if (
        !isDrawingLashBooster &&
        drawingPts.length >= 3 &&
        Math.hypot(drawingPts[0].x - pos.x, drawingPts[0].y - pos.y) < closeThreshold
      ) {
        finalizeContour(drawingPts);
      } else {
        setDrawingPts((prev) => [...prev, pos]);
      }
      return;
    }

    if (tool === 'region') {
      dragRef.current = {
        kind: 'region',
        lastClientX: e.clientX,
        lastClientY: e.clientY,
        recordedHistory: false,
        freehandStroke: [],
      };
      return;
    }

    // Point tool: if user clicked the edge-insertion preview (or Shift+clicked near contour), insert point!
    if (
      tool === 'point' &&
      selectedElement &&
      activeKeyform &&
      !selectedElement.locked &&
      (hoverEdgeInsert || e.shiftKey)
    ) {
      const pts = selectedElement.points
        .map((p) => activeKeyform.positions[p.id])
        .filter(Boolean);
      const isOpen = isOpenVectorElement(selectedElement);
      const hit = hoverEdgeInsert ?? (() => {
        const res = findNearestContourEdge(pts, pos, !isOpen);
        return res.distance < 0.025 / Math.max(1, zoom * 0.65)
          ? { edgeIndex: res.edgeIndex, pos }
          : null;
      })();

      if (hit) {
        const { element: nextEl, newPointId } = insertElementPointOnEdge(
          selectedElement,
          hit.edgeIndex,
          activeKeyform.id,
          hit.pos
        );
        onUpdateElement(selectedElement.id, () => nextEl, true);
        onSelectPoint(newPointId);
        setHoverEdgeInsert(null);
        onNotify(`La til kontrollpunkt (${nextEl.points.length} punkter totalt).`);
        return;
      }
    }

    // Empty space pan fallback
    dragRef.current = {
      kind: 'pan',
      lastClientX: e.clientX,
      lastClientY: e.clientY,
      recordedHistory: false,
      freehandStroke: [],
    };
  };

  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const svg = svgRef.current;
    if (!svg) return;
    const drag = dragRef.current;
    const pos = clientToNorm(e.clientX, e.clientY);

    if (drag.kind === 'pan') {
      const rect = svg.getBoundingClientRect();
      const dxNorm = (e.clientX - drag.lastClientX) / rect.width / zoom;
      const dyNorm = (e.clientY - drag.lastClientY) / rect.height / zoom;
      onChangePan((prev) => ({
        x: clamp(prev.x - dxNorm, 0.05, 0.95),
        y: clamp(prev.y - dyNorm, 0.05, 0.95),
      }));
      drag.lastClientX = e.clientX;
      drag.lastClientY = e.clientY;
      return;
    }

    if (drag.kind === 'freehand' && pos) {
      const last = drag.freehandStroke[drag.freehandStroke.length - 1];
      if (!last || Math.hypot(pos.x - last.x, pos.y - last.y) > 0.0028 / Math.max(1, zoom * 0.5)) {
        drag.freehandStroke.push(pos);
        setDrawingPts([...drag.freehandStroke]);
      }
      return;
    }

    if (drag.kind === 'region') {
      const rect = svg.getBoundingClientRect();
      const dx = (e.clientX - drag.lastClientX) / rect.width / zoom;
      const dy = (e.clientY - drag.lastClientY) / rect.height / zoom;
      drag.lastClientX = e.clientX;
      drag.lastClientY = e.clientY;
      const shouldRecord = !drag.recordedHistory;
      drag.recordedHistory = true;
      if (selectedElement && !selectedElement.locked) {
        const onlyKfId = regionScope === 'keyform' ? activeKeyform?.id : undefined;
        onUpdateElement(
          selectedElement.id,
          (el) => transformSceneElement(el, dx, dy, 1, 1, onlyKfId),
          shouldRecord
        );
      }
      return;
    }

    if (drag.kind === 'drawingVertex' && drag.drawingIndex !== undefined && pos) {
      const idx = drag.drawingIndex;
      setDrawingPts((prev) =>
        idx >= 0 && idx < prev.length ? prev.map((pt, i) => (i === idx ? pos : pt)) : prev
      );
      return;
    }

    if (drag.kind === 'vertex' && drag.pointId && pos) {
      const shouldRecord = !drag.recordedHistory;
      drag.recordedHistory = true;
      updateVertexPos(drag.pointId, pos, shouldRecord);
      return;
    }

    if (!pos) return;

    if (tool === 'draw') {
      setCursorNorm(pos);
      return;
    }

    // Hover edge insertion indicator when hovering directly on the selected element's contour edge (or holding Shift)
    if (
      tool === 'point' &&
      selectedElement &&
      activeKeyform &&
      !selectedElement.locked &&
      !hoveredPointId
    ) {
      const pts = selectedElement.points
        .map((p) => activeKeyform.positions[p.id])
        .filter(Boolean);
      const isOpen = isOpenVectorElement(selectedElement);
      const minPts = isOpen ? 2 : 3;
      if (pts.length >= minPts) {
        const nearestVertexDist = pts.reduce(
          (m, p) => Math.min(m, Math.hypot(p.x - pos.x, p.y - pos.y)),
          Infinity
        );
        const vertexExclusion = 0.015 / Math.max(1, zoom * 0.65);
        const edgeThreshold = (e.shiftKey ? 0.024 : 0.011) / Math.max(1, zoom * 0.65);
        const { edgeIndex, distance } = findNearestContourEdge(pts, pos, !isOpen);
        if (nearestVertexDist > vertexExclusion && distance < edgeThreshold) {
          const a = pts[edgeIndex];
          const b = pts[(edgeIndex + 1) % pts.length];
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const len2 = dx * dx + dy * dy;
          const ratio = len2 > 1e-10 ? clamp(((pos.x - a.x) * dx + (pos.y - a.y) * dy) / len2, 0.12, 0.88) : 0.5;
          setHoverEdgeInsert({
            edgeIndex,
            pos: { x: a.x + dx * ratio, y: a.y + dy * ratio },
          });
          return;
        }
      }
    }
    if (hoverEdgeInsert) setHoverEdgeInsert(null);
  };

  const handleSvgPointerUp = () => {
    const drag = dragRef.current;
    if (drag.kind === 'freehand') {
      const stroke = drag.freehandStroke;
      drag.kind = 'none';
      drag.freehandStroke = [];
      const minRaw = preset === 'lashBooster' ? 2 : 4;
      if (stroke.length >= minRaw) {
        const simplified = simplifyFreehandStroke(stroke, 0.0034 / Math.max(1, zoom * 0.45));
        finalizeContour(simplified);
      } else {
        setDrawingPts([]);
        onNotify(
          preset === 'lashBooster'
            ? 'Tegn et lengre øyevippe-strøk over øyelokket.'
            : 'Tegn en lengre sammenhengende lukket form med tegnepennen.'
        );
      }
      return;
    }
    drag.kind = 'none';
  };

  const handleWheel = (e: React.WheelEvent<SVGSVGElement>) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    onChangeZoom((z) => clamp(z * factor, 1, 7));
  };

  const handleCopySvgPath = async () => {
    if (!inspectedSvgPath) return;
    try {
      await navigator.clipboard.writeText(inspectedSvgPath);
      onNotify('Kopierte SVG-path (d) til utklippstavlen.');
    } catch {
      onNotify('Kunne ikke kopiere automatisk — marker teksten i feltet.');
    }
  };

  const handleCopyCoordinatesJson = async () => {
    if (activeControlPoints.length === 0) return;
    const coords = activeControlPoints.map((pt) => ({
      x: Number((pt.x * w).toFixed(2)),
      y: Number((pt.y * h).toFixed(2)),
    }));
    try {
      await navigator.clipboard.writeText(JSON.stringify(coords, null, 2));
      onNotify(`Kopierte ${coords.length} kontrollpunkter som JSON-koordinater.`);
    } catch {
      onNotify('Kunne ikke kopiere koordinater automatisk.');
    }
  };

  const handleAddControlPointManual = () => {
    if (tool === 'draw') {
      const last = drawingPts[drawingPts.length - 1];
      const nextPt: Vec2 = last
        ? { x: clamp(last.x + 0.03, 0.02, 0.98), y: clamp(last.y + 0.015, 0.02, 0.98) }
        : { x: 0.5, y: 0.5 };
      setDrawingPts((prev) => [...prev, nextPt]);
      return;
    }
    if (!selectedElement || !activeKeyform || selectedElement.locked) return;
    const selIdx = selectedPointId
      ? selectedElement.points.findIndex((p) => p.id === selectedPointId)
      : 0;
    const edgeIdx = selIdx >= 0 ? selIdx : 0;
    const { element: nextEl, newPointId } = insertElementPointOnEdge(
      selectedElement,
      edgeIdx,
      activeKeyform.id
    );
    onUpdateElement(selectedElement.id, () => nextEl, true);
    onSelectPoint(newPointId);
    onNotify(`La til kontrollpunkt (${nextEl.points.length} punkter totalt).`);
  };

  const handleMoveControlPointNumeric = (idx: number, pointId: string, axis: 'x' | 'y', pixelVal: number) => {
    if (!Number.isFinite(pixelVal)) return;
    const normVal = clamp(pixelVal / Math.max(1, axis === 'x' ? w : h), 0.01, 0.99);
    if (tool === 'draw') {
      setDrawingPts((prev) =>
        prev.map((pt, i) => (i === idx ? { ...pt, [axis]: normVal } : pt))
      );
      return;
    }
    if (!selectedElement || !activeKeyform || selectedElement.locked) return;
    const cur = activeKeyform.positions[pointId];
    if (!cur) return;
    onStopPreview();
    onChangeT(activeKeyform.t);
    updateVertexPos(pointId, { ...cur, [axis]: normVal }, true);
  };

  const handleRemoveControlPointManual = (idx: number, pointId: string) => {
    if (tool === 'draw') {
      setDrawingPts((prev) => prev.filter((_, i) => i !== idx));
      return;
    }
    if (!selectedElement || selectedElement.locked) return;
    const nextEl = removeElementPoint(selectedElement, pointId);
    if (nextEl.points.length !== selectedElement.points.length) {
      onUpdateElement(selectedElement.id, () => nextEl, true);
      if (selectedPointId === pointId) onSelectPoint(null);
      onNotify(`Fjernet punkt (${nextEl.points.length} punkter igjen).`);
    }
  };

  const handleImportSvgPath = () => {
    const parsed = parseSvgPathToContour(svgImportText, w, h);
    if (parsed.length < 3) {
      onNotify('Ugyldig SVG-path — lim inn en bane med minst 3 punkter (M/L/C/Q).');
      return;
    }
    finalizeContour(parsed);
    setSvgImportText('');
    setShowSvgDrawer(false);
  };

  // Elements sorted ascending by Z so higher-Z SVG outlines sit cleanly above lower-Z outlines
  const sortedElements = useMemo(
    () => [...(pose.rig.elements ?? [])].sort((a, b) => a.zIndex - b.zIndex),
    [pose.rig.elements]
  );

  // Live drawing preview path string
  const drawingPreviewPath = useMemo(() => {
    if (drawingPts.length === 0) return '';
    if (drawStyle === 'freehand') {
      return generateSvgPathD(drawingPts, w, h, { closed: false, mode: pathMode });
    }
    const pts = cursorNorm ? [...drawingPts, cursorNorm] : drawingPts;
    return generateSvgPathD(pts, w, h, { closed: false, mode: pathMode });
  }, [cursorNorm, drawStyle, drawingPts, h, pathMode, w]);

  return (
    <>
      {/* Pixel-aligned crisp SVG Vector Overlay */}
      <svg
        ref={svgRef}
        viewBox={`${cropRect.sx} ${cropRect.sy} ${cropRect.sw} ${cropRect.sh}`}
        preserveAspectRatio="none"
        onPointerDown={handleSvgPointerDown}
        onPointerMove={handleSvgPointerMove}
        onPointerUp={handleSvgPointerUp}
        onPointerCancel={handleSvgPointerUp}
        onWheel={handleWheel}
        className={`absolute inset-0 w-full h-full touch-none select-none ${
          tool === 'pan'
            ? 'cursor-grab active:cursor-grabbing'
            : tool === 'region'
              ? 'cursor-move'
              : tool === 'draw'
                ? 'cursor-crosshair'
                : hoverEdgeInsert
                  ? 'cursor-copy'
                  : hoveredPointId
                    ? 'cursor-pointer'
                    : 'cursor-default'
        }`}
      >
        {/* 1. Non-selected visible elements: subtle clickable dashed SVG contours */}
        {debug.elementsOverlay &&
          sortedElements.map((el) => {
            const isOpenLash = isOpenVectorElement(el);
            const minPts = isOpenLash ? 2 : 3;
            if (!el.visible || el.id === selectedElement?.id || el.points.length < minPts) return null;
            const ptMap = evaluateElementPointMap(el, t);
            const pts = el.points.map((p) => ptMap.get(p.id)!).filter(Boolean);
            if (pts.length < minPts) return null;
            const d = contourToSvgPath(pts, w, h, !isOpenLash);
            const strokeColor =
              el.textureSource === 'vectorLash'
                ? 'rgba(244, 114, 182, 0.85)'
                : el.protected
                  ? 'rgba(52, 211, 153, 0.78)'
                  : el.textureSource === 'localSkinReconstruction'
                    ? 'rgba(148, 163, 184, 0.45)'
                    : 'rgba(229, 154, 60, 0.45)';

            return (
              <path
                key={el.id}
                d={d}
                fill="transparent"
                stroke={strokeColor}
                strokeWidth={(el.textureSource === 'vectorLash' ? 2.0 : el.protected ? 1.6 : 1.2) * unitScale}
                strokeDasharray={
                  el.textureSource === 'localSkinReconstruction'
                    ? `${3 * unitScale} ${4 * unitScale}`
                    : `${5 * unitScale} ${4 * unitScale}`
                }
                pointerEvents={tool === 'point' ? (isOpenLash ? 'stroke' : 'visibleFill') : 'none'}
                onPointerDown={(ev) => {
                  if (tool !== 'point') return;
                  ev.stopPropagation();
                  const kfs = getSortedKeyforms(el);
                  const near = kfs.find((k) => Math.abs(k.t - t) < 0.08) ?? kfs[kfs.length - 1];
                  onSelectElement(el.id, near?.id);
                }}
              />
            );
          })}

        {/* 2. Active selected SceneElement: ArtMesh wireframe, topology alerts, smooth SVG-path, trajectories, vertices */}
        {selectedElement &&
          selectedElement.visible &&
          selectedElement.points.length >= (isOpenVectorElement(selectedElement) ? 2 : 3) && (() => {
          const el = selectedElement;
          const ptMap = evaluateElementPointMap(el, t);
          const triChecks = checkElementTrianglesAtT(el, t);
          const sortedKfs = getSortedKeyforms(el);
          const snapToActiveKf = Boolean(activeKeyform && Math.abs(t - activeKeyform.t) < 0.025);
          const accent =
            el.textureSource === 'vectorLash'
              ? '#F472B6'
              : el.protected
                ? '#34D399'
                : '#E59A3C';

          return (
            <g>
              {/* Wireframe & inverted triangle highlights */}
              {(debug.wireframe || debug.topologyAlerts) &&
                el.triangles.map((tri, idx) => {
                  const a = ptMap.get(tri.a);
                  const b = ptMap.get(tri.b);
                  const c = ptMap.get(tri.c);
                  if (!a || !b || !c) return null;
                  const chk = triChecks[idx];
                  const isInv = Boolean(chk?.inverted && debug.topologyAlerts);
                  if (!isInv && !debug.wireframe) return null;

                  const ptsStr = `${(a.x * w).toFixed(2)},${(a.y * h).toFixed(2)} ${(b.x * w).toFixed(2)},${(b.y * h).toFixed(2)} ${(c.x * w).toFixed(2)},${(c.y * h).toFixed(2)}`;
                  return (
                    <polygon
                      key={`${tri.a}_${tri.b}_${tri.c}_${idx}`}
                      points={ptsStr}
                      fill={isInv ? 'rgba(239, 68, 68, 0.38)' : 'none'}
                      stroke={
                        isInv
                          ? '#EF4444'
                          : el.protected
                            ? 'rgba(52, 211, 153, 0.45)'
                            : 'rgba(229, 154, 60, 0.45)'
                      }
                      strokeWidth={(isInv ? 2.0 : 1.0) * unitScale}
                      pointerEvents="none"
                    />
                  );
                })}

              {/* Authoritative smooth closed SVG-path contour */}
              <path
                d={activeSvgPath}
                fill="none"
                stroke={accent}
                strokeWidth={2.0 * unitScale}
                pointerEvents="none"
              />

              {/* Motion trajectories across all keyforms */}
              {debug.controlPoints &&
                sortedKfs.length >= 2 &&
                el.points.map((ptMeta) => {
                  const p0 = sortedKfs[0].positions[ptMeta.id];
                  const pLast = sortedKfs[sortedKfs.length - 1].positions[ptMeta.id];
                  if (!p0 || !pLast) return null;
                  if (Math.hypot(pLast.x - p0.x, pLast.y - p0.y) < 0.0005) return null;
                  const polyStr = sortedKfs
                    .map((kf) => {
                      const kp = kf.positions[ptMeta.id];
                      return kp ? `${(kp.x * w).toFixed(2)},${(kp.y * h).toFixed(2)}` : '';
                    })
                    .filter(Boolean)
                    .join(' ');
                  return (
                    <polyline
                      key={`traj_${ptMeta.id}`}
                      points={polyStr}
                      fill="none"
                      stroke="rgba(255, 255, 255, 0.28)"
                      strokeWidth={1.0 * unitScale}
                      pointerEvents="none"
                    />
                  );
                })}

              {/* Interactive '+' point insertion marker on contour edge */}
              {tool === 'point' && hoverEdgeInsert && !el.locked && (
                <g pointerEvents="none">
                  <circle
                    cx={hoverEdgeInsert.pos.x * w}
                    cy={hoverEdgeInsert.pos.y * h}
                    r={6.2 * unitScale}
                    fill="#38BDF8"
                    stroke="#0B0D11"
                    strokeWidth={1.6 * unitScale}
                  />
                  <line
                    x1={hoverEdgeInsert.pos.x * w - 3 * unitScale}
                    y1={hoverEdgeInsert.pos.y * h}
                    x2={hoverEdgeInsert.pos.x * w + 3 * unitScale}
                    y2={hoverEdgeInsert.pos.y * h}
                    stroke="#0B0D11"
                    strokeWidth={1.5 * unitScale}
                  />
                  <line
                    x1={hoverEdgeInsert.pos.x * w}
                    y1={hoverEdgeInsert.pos.y * h - 3 * unitScale}
                    x2={hoverEdgeInsert.pos.x * w}
                    y2={hoverEdgeInsert.pos.y * h + 3 * unitScale}
                    stroke="#0B0D11"
                    strokeWidth={1.5 * unitScale}
                  />
                </g>
              )}

              {/* Unlimited editable SVG vertex handles */}
              {debug.controlPoints &&
                el.points.map((ptMeta) => {
                  const pos =
                    snapToActiveKf && activeKeyform
                      ? activeKeyform.positions[ptMeta.id] ?? ptMap.get(ptMeta.id)
                      : ptMap.get(ptMeta.id);
                  if (!pos) return null;
                  const isSel = selectedPointId === ptMeta.id;
                  const isHov = hoveredPointId === ptMeta.id;
                  const r = (isSel ? 6.2 : isHov ? 5.2 : 4.2) * unitScale;

                  return (
                    <g
                      key={ptMeta.id}
                      onPointerEnter={() => setHoveredPointId(ptMeta.id)}
                      onPointerLeave={() =>
                        setHoveredPointId((prev) => (prev === ptMeta.id ? null : prev))
                      }
                      onPointerDown={(ev) => {
                        if (tool !== 'point') return;
                        ev.stopPropagation();
                        const svg = svgRef.current;
                        if (svg) svg.setPointerCapture(ev.pointerId);
                        onSelectPoint(ptMeta.id);
                        onStopPreview();
                        if (activeKeyform) onChangeT(activeKeyform.t);
                        if (!el.locked && !ptMeta.locked) {
                          dragRef.current = {
                            kind: 'vertex',
                            pointId: ptMeta.id,
                            lastClientX: ev.clientX,
                            lastClientY: ev.clientY,
                            recordedHistory: false,
                            freehandStroke: [],
                          };
                        }
                      }}
                      onDoubleClick={(ev) => {
                        if (tool !== 'point' || el.locked || ptMeta.locked) return;
                        ev.stopPropagation();
                        const nextEl = removeElementPoint(el, ptMeta.id);
                        if (nextEl.points.length !== el.points.length) {
                          onUpdateElement(el.id, () => nextEl, true);
                          onSelectPoint(null);
                          onNotify(`Fjernet punkt (${nextEl.points.length} punkter igjen).`);
                        }
                      }}
                      className={
                        el.locked || ptMeta.locked ? 'cursor-not-allowed' : 'cursor-grab'
                      }
                    >
                      {/* Generous invisible hit area */}
                      <circle
                        cx={pos.x * w}
                        cy={pos.y * h}
                        r={10 * unitScale}
                        fill="transparent"
                      />
                      {/* Outer contrast ring */}
                      <circle
                        cx={pos.x * w}
                        cy={pos.y * h}
                        r={r + 1.8 * unitScale}
                        fill={isSel ? '#FFFFFF' : 'rgba(11, 13, 17, 0.9)'}
                      />
                      {/* Inner handle dot */}
                      <circle
                        cx={pos.x * w}
                        cy={pos.y * h}
                        r={r}
                        fill={ptMeta.locked || el.locked ? '#64748B' : accent}
                      />
                    </g>
                  );
                })}
            </g>
          );
        })()}

        {/* 3. Live in-progress SVG contour drawing (supports unlimited points, both click & freehand!) */}
        {tool === 'draw' && drawingPts.length > 0 && (
          <g>
            {/* Live Lash Booster vector brush preview when drawing a vector eyelash layer */}
            {isDrawingLashBooster && (
              <path
                d={drawingPreviewPath}
                fill="none"
                stroke={lashColor}
                strokeOpacity={lashOpacity}
                strokeWidth={lashBrushWidth * (w / 1024)}
                strokeLinejoin="round"
                strokeLinecap="round"
                pointerEvents="none"
              />
            )}
            <path
              d={drawingPreviewPath}
              fill={!isDrawingLashBooster && drawingPts.length >= 3 ? 'rgba(56, 189, 248, 0.12)' : 'none'}
              stroke={isDrawingLashBooster ? '#F472B6' : '#38BDF8'}
              strokeWidth={(isDrawingLashBooster ? 1.5 : 2.1) * unitScale}
              strokeLinejoin="round"
              strokeLinecap="round"
              pointerEvents="none"
            />
            {!isDrawingLashBooster && drawStyle === 'click' && drawingPts.length >= 3 && (
              <line
                x1={drawingPts[drawingPts.length - 1].x * w}
                y1={drawingPts[drawingPts.length - 1].y * h}
                x2={drawingPts[0].x * w}
                y2={drawingPts[0].y * h}
                stroke="rgba(56, 189, 248, 0.55)"
                strokeWidth={1.5 * unitScale}
                strokeDasharray={`${4 * unitScale} ${4 * unitScale}`}
                pointerEvents="none"
              />
            )}
            {drawStyle === 'click' &&
              drawingPts.map((pt, idx) => (
                <g
                  key={`draw_${idx}`}
                  className={
                    !isDrawingLashBooster && idx === 0 && drawingPts.length >= 3
                      ? 'cursor-pointer'
                      : 'cursor-grab'
                  }
                  onPointerDown={(ev) => {
                    ev.stopPropagation();
                    if (!isDrawingLashBooster && idx === 0 && drawingPts.length >= 3 && !ev.altKey) {
                      finalizeContour(drawingPts);
                      return;
                    }
                    const svg = svgRef.current;
                    if (svg) svg.setPointerCapture(ev.pointerId);
                    dragRef.current = {
                      kind: 'drawingVertex',
                      drawingIndex: idx,
                      lastClientX: ev.clientX,
                      lastClientY: ev.clientY,
                      recordedHistory: false,
                      freehandStroke: [],
                    };
                  }}
                  onDoubleClick={(ev) => {
                    ev.stopPropagation();
                    setDrawingPts((prev) => prev.filter((_, i) => i !== idx));
                  }}
                >
                  <circle
                    cx={pt.x * w}
                    cy={pt.y * h}
                    r={10 * unitScale}
                    fill="transparent"
                  />
                  <circle
                    cx={pt.x * w}
                    cy={pt.y * h}
                    r={(idx === 0 ? 6.2 : 4.4) * unitScale}
                    fill={idx === 0 ? '#E59A3C' : '#38BDF8'}
                    stroke="#0B0D11"
                    strokeWidth={1.6 * unitScale}
                  />
                </g>
              ))}
          </g>
        )}
      </svg>

      {/* Floating Draw Contour Toolbar (top-left of viewport when in draw mode) */}
      {tool === 'draw' && (
        <div className="absolute top-3 left-3 right-3 z-20 flex flex-wrap items-center gap-2 bg-[#12151C]/95 border border-[#E59A3C]/50 rounded-md px-3 py-2 text-[12px] shadow-lg backdrop-blur-sm">
          {/* Click vs Freehand pen toggle */}
          <div className="flex items-center p-0.5 bg-[#0B0D11] border border-white/[0.08] rounded">
            <button
              type="button"
              onClick={() => {
                setDrawStyle('click');
                setDrawingPts([]);
              }}
              className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11.5px] rounded ${
                drawStyle === 'click'
                  ? 'bg-[#E59A3C] text-[#0B0D11] font-medium'
                  : 'text-[#8E97A8] hover:text-[#F1F4F8]'
              }`}
            >
              <MousePointerClick className="w-3 h-3" aria-hidden="true" />
              Klikkpunkter
            </button>
            <button
              type="button"
              onClick={() => {
                setDrawStyle('freehand');
                setDrawingPts([]);
              }}
              className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11.5px] rounded ${
                drawStyle === 'freehand'
                  ? 'bg-[#E59A3C] text-[#0B0D11] font-medium'
                  : 'text-[#8E97A8] hover:text-[#F1F4F8]'
              }`}
            >
              <PenTool className="w-3 h-3" aria-hidden="true" />
              Frihånd
            </button>
          </div>

          {/* Quick element category preset (sets sensible Z-order & feathering, 100% universal) */}
          <select
            value={preset}
            onChange={(e) => {
              const next = e.target.value as ElementCategoryPreset;
              setPreset(next);
              const spec = ELEMENT_PRESETS.find((p) => p.id === next);
              if (spec) setNewElementName(spec.defaultName);
            }}
            aria-label="Velg elementtype"
            className="px-2 py-1 text-[11.5px] bg-[#0B0D11] border border-white/[0.12] rounded text-[#F1F4F8] focus:outline-none focus:border-[#E59A3C]"
          >
            {ELEMENT_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>

          <input
            type="text"
            value={newElementName}
            onChange={(e) => setNewElementName(e.target.value)}
            placeholder="Navn på element..."
            aria-label="Navn på nytt element"
            className="w-32 px-2 py-1 text-[12px] bg-[#0B0D11] border border-white/[0.12] rounded text-[#F1F4F8] focus:outline-none focus:border-[#E59A3C]"
          />

          {drawStyle === 'click' ? (
            <>
              <span className="font-mono tabular-nums text-[#8E97A8]">
                {drawingPts.length} pkt
              </span>
              <button
                type="button"
                disabled={drawingPts.length < (isDrawingLashBooster ? 2 : 3)}
                onClick={() => finalizeContour(drawingPts)}
                className="inline-flex items-center gap-1 px-2.5 py-1 bg-[#E59A3C] hover:bg-[#EEA94F] disabled:opacity-40 text-[#0B0D11] font-semibold rounded"
              >
                <Check className="w-3.5 h-3.5" aria-hidden="true" />
                {isDrawingLashBooster ? 'Lagre Lash Booster' : 'Fullfør SVG-kontur'}
              </button>
              <button
                type="button"
                disabled={drawingPts.length === 0}
                onClick={() => setDrawingPts((prev) => prev.slice(0, -1))}
                className="px-2 py-1 bg-[#191D26] hover:bg-[#212633] disabled:opacity-40 text-[#F1F4F8] rounded"
              >
                Angre punkt
              </button>
              <button
                type="button"
                disabled={drawingPts.length === 0}
                onClick={() => setDrawingPts([])}
                className="px-2 py-1 bg-[#191D26] hover:bg-[#212633] disabled:opacity-40 text-[#8E97A8] hover:text-[#F1F4F8] rounded"
              >
                Tøm
              </button>
            </>
          ) : (
            <span className="text-[11.5px] text-[#8E97A8]">
              Hold inne og tegn rundt bryn, hår, munn eller annen detalj — slipp for å lukke.
            </span>
          )}

          <button
            type="button"
            onClick={() => {
              setDrawingPts([]);
              setCursorNorm(null);
              onChangeTool('point');
            }}
            className="ml-auto p-1 text-[#8E97A8] hover:text-[#F1F4F8]"
            aria-label="Avbryt tegning"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Region transform bar when in region tool */}
      {tool === 'region' && (
        <div className="absolute top-3 left-3 z-20 bg-[#12151C]/95 border border-white/[0.1] rounded-md px-3 py-2 flex flex-wrap items-center gap-2.5 text-[12px]">
          <span className="text-[#8E97A8]">Dra for å flytte · Skaler:</span>
          <div className="flex items-center p-0.5 bg-[#0B0D11] border border-white/[0.08] rounded">
            <button
              type="button"
              onClick={() => onChangeRegionScope('keyform')}
              className={`px-2 py-0.5 text-[11px] rounded ${
                regionScope === 'keyform'
                  ? 'bg-[#E59A3C] text-[#0B0D11] font-medium'
                  : 'text-[#8E97A8]'
              }`}
            >
              Kun aktiv form
            </button>
            <button
              type="button"
              onClick={() => onChangeRegionScope('all')}
              className={`px-2 py-0.5 text-[11px] rounded ${
                regionScope === 'all'
                  ? 'bg-[#E59A3C] text-[#0B0D11] font-medium'
                  : 'text-[#8E97A8]'
              }`}
            >
              Alle former
            </button>
          </div>
          <button
            type="button"
            onClick={() => onScaleRegion(0.96, 0.96)}
            className="px-2 py-0.5 bg-[#191D26] hover:bg-[#212633] rounded text-[#F1F4F8] font-mono"
          >
            -4 %
          </button>
          <button
            type="button"
            onClick={() => onScaleRegion(1.04, 1.04)}
            className="px-2 py-0.5 bg-[#191D26] hover:bg-[#212633] rounded text-[#F1F4F8] font-mono"
          >
            +4 %
          </button>
          <button
            type="button"
            onClick={() => onScaleRegion(1.04, 1)}
            className="px-2 py-0.5 bg-[#191D26] hover:bg-[#212633] rounded text-[#F1F4F8] font-mono"
          >
            Bredde +
          </button>
          <button
            type="button"
            onClick={() => onScaleRegion(1, 1.04)}
            className="px-2 py-0.5 bg-[#191D26] hover:bg-[#212633] rounded text-[#F1F4F8] font-mono"
          >
            Høyde +
          </button>
        </div>
      )}

      {/* Compact SVG-Path & Control Points Drawer (bottom-left of viewport) */}
      <div className="absolute bottom-3 left-3 z-20 flex flex-col items-start gap-2">
        {showSvgDrawer && (
          <div className="w-[372px] max-w-[calc(100vw-2rem)] bg-[#12151C]/98 border border-white/[0.12] rounded-md p-3 space-y-2.5 shadow-xl text-[11.5px]">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-[#F1F4F8] flex items-center gap-1.5 truncate">
                <Spline className="w-3.5 h-3.5 text-[#E59A3C] shrink-0" aria-hidden="true" />
                {tool === 'draw'
                  ? `Ny SVG-kontur (${drawingPts.length} pkt)`
                  : `SVG-path · ${selectedElement?.name ?? 'Element'}`}
              </span>
              <div className="flex items-center gap-1.5">
                <div className="flex items-center p-0.5 bg-[#0B0D11] border border-white/[0.08] rounded text-[10.5px]">
                  <button
                    type="button"
                    onClick={() => setPathMode('smooth')}
                    className={`px-1.5 py-0.5 rounded ${
                      pathMode === 'smooth'
                        ? 'bg-[#E59A3C] text-[#0B0D11] font-medium'
                        : 'text-[#8E97A8] hover:text-[#F1F4F8]'
                    }`}
                  >
                    Bézier (C)
                  </button>
                  <button
                    type="button"
                    onClick={() => setPathMode('polygon')}
                    className={`px-1.5 py-0.5 rounded ${
                      pathMode === 'polygon'
                        ? 'bg-[#E59A3C] text-[#0B0D11] font-medium'
                        : 'text-[#8E97A8] hover:text-[#F1F4F8]'
                    }`}
                  >
                    Polygon (L)
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setShowSvgDrawer(false)}
                  className="text-[#8E97A8] hover:text-[#F1F4F8]"
                  aria-label="Lukk SVG-panel"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>

            {/* Generated SVG `d` attribute */}
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2 text-[#8E97A8]">
                <span>Generert SVG `d`-attributt</span>
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    disabled={activeControlPoints.length === 0}
                    onClick={handleCopyCoordinatesJson}
                    className="inline-flex items-center gap-1 text-[#8E97A8] hover:text-[#F1F4F8] disabled:opacity-40"
                  >
                    <Copy className="w-3 h-3" aria-hidden="true" />
                    JSON
                  </button>
                  <button
                    type="button"
                    disabled={!inspectedSvgPath}
                    onClick={handleCopySvgPath}
                    className="inline-flex items-center gap-1 text-[#E59A3C] hover:underline disabled:opacity-40"
                  >
                    <Copy className="w-3 h-3" aria-hidden="true" />
                    Kopier d
                  </button>
                </div>
              </div>
              <textarea
                readOnly
                value={inspectedSvgPath || 'Tegn eller velg et element for å generere SVG d-bane...'}
                rows={2}
                className="w-full px-2 py-1 font-mono text-[10.5px] bg-[#0B0D11] border border-white/[0.08] rounded text-[#F1F4F8]/85 resize-none focus:outline-none"
              />
            </div>

            {/* Interactive (x, y) control point list: add, edit x/y, remove */}
            <div className="space-y-1.5 pt-1 border-t border-white/[0.08]">
              <div className="flex items-center justify-between">
                <span className="text-[#8E97A8]">
                  Kontrollpunkter (x, y) ·{' '}
                  <span className="font-mono tabular-nums text-[#F1F4F8]">
                    {activeControlPoints.length}
                  </span>
                </span>
                <button
                  type="button"
                  disabled={tool !== 'draw' && (!selectedElement || selectedElement.locked)}
                  onClick={handleAddControlPointManual}
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 bg-[#191D26] hover:bg-[#212633] disabled:opacity-40 text-[#F1F4F8] border border-white/[0.1] rounded text-[10.5px]"
                >
                  <Plus className="w-3 h-3 text-[#E59A3C]" aria-hidden="true" />
                  Legg til punkt
                </button>
              </div>
              <div className="max-h-32 overflow-y-auto space-y-1 pr-0.5">
                {activeControlPoints.length === 0 ? (
                  <p className="text-[10.5px] text-[#8E97A8] py-1">
                    Klikk på tegneflaten for å legge til kontrollpunkter.
                  </p>
                ) : (
                  activeControlPoints.map((pt, idx) => {
                    const isSel = tool !== 'draw' && selectedPointId === pt.id;
                    const canDelete =
                      tool === 'draw' ? true : !pt.locked && activeControlPoints.length > 3;
                    return (
                      <div
                        key={pt.id}
                        onClick={() => {
                          if (tool !== 'draw') onSelectPoint(pt.id);
                        }}
                        className={`flex items-center gap-1.5 px-1.5 py-1 rounded border font-mono text-[10.5px] ${
                          isSel
                            ? 'bg-[#E59A3C]/15 border-[#E59A3C]/50'
                            : 'bg-[#0B0D11] border-white/[0.06]'
                        }`}
                      >
                        <span className="w-6 text-[#8E97A8] tabular-nums">P{idx + 1}</span>
                        <label className="flex items-center gap-1 text-[#8E97A8]">
                          x
                          <input
                            type="number"
                            step={1}
                            disabled={Boolean(pt.locked)}
                            value={Math.round(pt.x * w)}
                            onChange={(e) =>
                              handleMoveControlPointNumeric(
                                idx,
                                pt.id,
                                'x',
                                parseFloat(e.target.value)
                              )
                            }
                            className="w-14 px-1 py-0.5 bg-[#12151C] border border-white/[0.1] rounded text-[#F1F4F8] tabular-nums focus:outline-none focus:border-[#E59A3C]"
                          />
                        </label>
                        <label className="flex items-center gap-1 text-[#8E97A8]">
                          y
                          <input
                            type="number"
                            step={1}
                            disabled={Boolean(pt.locked)}
                            value={Math.round(pt.y * h)}
                            onChange={(e) =>
                              handleMoveControlPointNumeric(
                                idx,
                                pt.id,
                                'y',
                                parseFloat(e.target.value)
                              )
                            }
                            className="w-14 px-1 py-0.5 bg-[#12151C] border border-white/[0.1] rounded text-[#F1F4F8] tabular-nums focus:outline-none focus:border-[#E59A3C]"
                          />
                        </label>
                        <button
                          type="button"
                          disabled={!canDelete}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleRemoveControlPointManual(idx, pt.id);
                          }}
                          aria-label={`Fjern punkt ${idx + 1}`}
                          className="ml-auto p-0.5 text-[#8E97A8] hover:text-red-400 disabled:opacity-25"
                        >
                          <Trash2 className="w-3 h-3" aria-hidden="true" />
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* Import SVG path */}
            <div className="space-y-1 pt-1 border-t border-white/[0.08]">
              <span className="text-[#8E97A8] block">
                Opprett nytt element fra SVG-path (`M ... L/C ... Z`)
              </span>
              <textarea
                value={svgImportText}
                onChange={(e) => setSvgImportText(e.target.value)}
                rows={2}
                placeholder="M 480 450 L 540 440 L 580 465 Z"
                className="w-full px-2 py-1 font-mono text-[10.5px] bg-[#0B0D11] border border-white/[0.1] rounded text-[#F1F4F8] resize-none focus:outline-none focus:border-[#E59A3C]"
              />
              <button
                type="button"
                disabled={!svgImportText.trim()}
                onClick={handleImportSvgPath}
                className="w-full inline-flex items-center justify-center gap-1 px-2.5 py-1.5 bg-[#191D26] hover:bg-[#212633] disabled:opacity-40 text-[#F1F4F8] border border-white/[0.1] rounded font-medium"
              >
                <Plus className="w-3.5 h-3.5 text-[#E59A3C]" aria-hidden="true" />
                Opprett element fra SVG-path
              </button>
            </div>
          </div>
        )}

        {/* Dedicated Lash Booster Floating Panel (vector eyelash layer locked Z >= 100 above eyelid mesh) */}
        {showLashBooster && (
          <div className="w-[372px] max-w-[calc(100vw-2rem)] bg-[#12151C]/98 border border-[#F472B6]/45 rounded-md p-3 space-y-3 shadow-xl text-[11.5px]">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-[#F1F4F8] flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-[#F472B6]" aria-hidden="true" />
                Lash Booster · Vektor-øyevipper
              </span>
              <div className="flex items-center gap-1.5">
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#F472B6]/15 border border-[#F472B6]/35 text-[#F472B6] font-mono text-[10px]">
                  <Lock className="w-2.5 h-2.5" aria-hidden="true" />
                  Z≥{LASH_BOOSTER_MIN_Z}
                </span>
                <button
                  type="button"
                  onClick={() => setShowLashBooster(false)}
                  className="text-[#8E97A8] hover:text-[#F1F4F8]"
                  aria-label="Lukk Lash Booster"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>

            <p className="text-[11px] text-[#8E97A8] leading-snug">
              Låser et dedikert vektor-øyevippelag over øyelokk-meshen (Z≥{LASH_BOOSTER_MIN_Z}) slik at vippene forblir skarpe og synlige gjennom hele blunket.
            </p>

            {/* Adjustable Brush Thickness & Opacity sliders (live-edits selected Lash Booster OR configures new one) */}
            <div className="space-y-2 pt-1 border-t border-white/[0.08]">
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-[#8E97A8]">Pensel-tykkelse</span>
                  <span className="font-mono tabular-nums text-[#F1F4F8]">
                    {activeLashBrushWidth.toFixed(1)} px
                  </span>
                </div>
                <input
                  type="range"
                  min={1.5}
                  max={18}
                  step={0.5}
                  value={activeLashBrushWidth}
                  onChange={(e) => {
                    const val = parseFloat(e.target.value);
                    setLashBrushWidth(val);
                    if (selectedIsLashBooster && selectedElement) {
                      onUpdateElement(
                        selectedElement.id,
                        (el) => ({
                          ...el,
                          zIndex: Math.max(LASH_BOOSTER_MIN_Z, el.zIndex),
                          zLockedAboveEyelid: true,
                          vectorStyle: {
                            strokeWidthPx: val,
                            strokeColor: el.vectorStyle?.strokeColor ?? lashColor,
                            closedPath: el.vectorStyle?.closedPath ?? false,
                            followEyeBlink: el.vectorStyle?.followEyeBlink ?? lashFollowEye,
                          },
                        }),
                        false
                      );
                    }
                  }}
                  className="studio-slider w-full"
                  aria-label="Lash Booster pensel-tykkelse"
                />
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-[#8E97A8]">Opasitet</span>
                  <span className="font-mono tabular-nums text-[#F1F4F8]">
                    {Math.round(activeLashOpacity * 100)} %
                  </span>
                </div>
                <input
                  type="range"
                  min={0.05}
                  max={1}
                  step={0.02}
                  value={activeLashOpacity}
                  onChange={(e) => {
                    const val = parseFloat(e.target.value);
                    setLashOpacity(val);
                    if (selectedIsLashBooster && selectedElement) {
                      onUpdateElement(
                        selectedElement.id,
                        (el) => ({ ...el, opacity: val }),
                        false
                      );
                    }
                  }}
                  className="studio-slider w-full"
                  aria-label="Lash Booster opasitet"
                />
              </div>

              <div className="flex items-center justify-between gap-2 pt-0.5">
                <span className="text-[#8E97A8]">Farge</span>
                <div className="flex items-center gap-1.5">
                  {LASH_COLOR_SWATCHES.map((sw) => {
                    const active = activeLashColor.toLowerCase() === sw.hex.toLowerCase();
                    return (
                      <button
                        key={sw.hex}
                        type="button"
                        title={sw.label}
                        onClick={() => {
                          setLashColor(sw.hex);
                          if (selectedIsLashBooster && selectedElement) {
                            onUpdateElement(
                              selectedElement.id,
                              (el) => ({
                                ...el,
                                vectorStyle: {
                                  strokeWidthPx: el.vectorStyle?.strokeWidthPx ?? lashBrushWidth,
                                  strokeColor: sw.hex,
                                  closedPath: el.vectorStyle?.closedPath ?? false,
                                  followEyeBlink: el.vectorStyle?.followEyeBlink ?? lashFollowEye,
                                },
                              }),
                              true
                            );
                          }
                        }}
                        className={`px-2 py-0.5 rounded text-[10.5px] border transition-colors ${
                          active
                            ? 'bg-[#F472B6]/20 border-[#F472B6] text-[#F1F4F8]'
                            : 'bg-[#0B0D11] border-white/[0.1] text-[#8E97A8] hover:text-[#F1F4F8]'
                        }`}
                      >
                        {sw.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <label className="flex items-center justify-between gap-2 pt-0.5">
                <span className="text-[#8E97A8] whitespace-nowrap">Følg blunk</span>
                <select
                  value={activeLashFollowEye}
                  onChange={(e) => {
                    const side = e.target.value as EyeSide | 'none';
                    setLashFollowEye(side);
                    if (selectedIsLashBooster && selectedElement) {
                      onUpdateElement(
                        selectedElement.id,
                        (el) => ({
                          ...el,
                          vectorStyle: {
                            strokeWidthPx: el.vectorStyle?.strokeWidthPx ?? lashBrushWidth,
                            strokeColor: el.vectorStyle?.strokeColor ?? lashColor,
                            closedPath: el.vectorStyle?.closedPath ?? false,
                            followEyeBlink: side,
                          },
                          driver:
                            side === 'right'
                              ? { type: 'blendshape', blendshapeKey: 'eyeBlinkRight' }
                              : side === 'left'
                                ? { type: 'blendshape', blendshapeKey: 'eyeBlinkLeft' }
                                : { type: 'none' },
                        }),
                        true
                      );
                    }
                  }}
                  className="px-2 py-1 text-[11px] bg-[#0B0D11] border border-white/[0.12] rounded text-[#F1F4F8] focus:outline-none focus:border-[#F472B6]"
                >
                  <option value="right">Høyre øye (venstre i bilde)</option>
                  <option value="left">Venstre øye (høyre i bilde)</option>
                  <option value="none">Ingen (statisk lag)</option>
                </select>
              </label>
            </div>

            {/* Creation Actions */}
            <div className="space-y-1.5 pt-2 border-t border-white/[0.08]">
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => handleCreateLashBoosterFromEye('right')}
                  className="px-2 py-1.5 bg-[#191D26] hover:bg-[#212633] text-[#F1F4F8] border border-white/[0.1] rounded text-[11px] font-medium text-center"
                >
                  + Venstre øye (i bilde)
                </button>
                <button
                  type="button"
                  onClick={() => handleCreateLashBoosterFromEye('left')}
                  className="px-2 py-1.5 bg-[#191D26] hover:bg-[#212633] text-[#F1F4F8] border border-white/[0.1] rounded text-[11px] font-medium text-center"
                >
                  + Høyre øye (i bilde)
                </button>
              </div>
              <button
                type="button"
                onClick={handleStartDrawLashBooster}
                className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 bg-[#F472B6] hover:bg-[#F9A8D4] text-[#0B0D11] rounded font-semibold"
              >
                <PenTool className="w-3.5 h-3.5" aria-hidden="true" />
                Tegn egen Lash Booster-bane
              </button>
            </div>
          </div>
        )}

        <div className="flex items-center gap-1.5 bg-[#12151C]/95 border border-white/[0.1] rounded-md px-2 py-1 text-[11px] text-[#8E97A8]">
          <button
            type="button"
            onClick={() => {
              setShowLashBooster((v) => !v);
              setShowSvgDrawer(false);
            }}
            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded transition-colors ${
              showLashBooster || selectedIsLashBooster
                ? 'bg-[#F472B6] text-[#0B0D11] font-medium'
                : 'text-[#F1F4F8] hover:text-[#F472B6]'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
            Lash Booster
          </button>
          <span className="text-white/15">|</span>
          <button
            type="button"
            onClick={() => {
              setShowSvgDrawer((v) => !v);
              setShowLashBooster(false);
            }}
            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded transition-colors ${
              showSvgDrawer ? 'bg-[#E59A3C] text-[#0B0D11] font-medium' : 'text-[#F1F4F8] hover:text-[#E59A3C]'
            }`}
          >
            <Code2 className="w-3.5 h-3.5" aria-hidden="true" />
            SVG-path ({activeControlPoints.length} pkt)
          </button>
          <span className="text-white/15">|</span>
          <span>
            {tool === 'draw'
              ? 'Klikk: + punkt · Dra punkt: flytt · Enter: fullfør'
              : 'Klikk på kant: + punkt · Dobbeltklikk punkt: fjern'}
          </span>
        </div>
      </div>
    </>
  );
}

export default ElementEditor;

