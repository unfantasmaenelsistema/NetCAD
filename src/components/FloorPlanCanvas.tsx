import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  Cable,
  Check,
  Building2,
  Crosshair,
  Grid,
  Hand,
  Image as ImageIcon,
  ImageDown,
  Maximize2,
  Minus,
  MousePointer2,
  Plus,
  Redo2,
  Route,
  Ruler,
  Tag,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  CABLE_SPECS,
  CableCategory,
  CableLink,
  CanvasElement,
  DEFAULT_FLOOR_HEIGHT_M,
  elementFloor,
  ElementType,
  floorLabel,
  floorShortLabel,
  getPaletteDef,
  isOnFloor,
  MINOR_GRID_PX,
  PIXELS_PER_METER,
  Point,
  pxToMeters,
  snapValue,
  TargetSpeed,
  ToolMode,
  TrayPath,
} from '../types/cabling';
import {
  computePolylineMetrics,
  constrainOrthogonal,
  ensureOrthogonalPoints,
  evaluateCableTia568,
  findNearestTraySnap,
  getAllTraySegments,
  getCableFloorPoints,
  getCableRoute,
  getTrayIntermediateCorners,
  riserOf,
  TraySnapHit,
} from '../utils/pathing';
import { CanvasElementSymbol } from './CadSymbols';
import { buildDistanceField, distanceBand } from '../utils/distanceMap';
import { computeTrayFill } from '../utils/trayFill';
import { buildTia606Plan } from '../utils/labels606';
import { calibrateBackground, FloorBackground, readBackgroundFile } from '../utils/background';

const DISTANCE_COLORS = { ok: '#16A34A', limit: '#F59E0B', over: '#DC2626' } as const;

interface FloorPlanCanvasProps {
  elements: CanvasElement[];
  trayPaths: TrayPath[];
  cables: CableLink[];
  activeFloor: number;
  floorCount: number;
  canRemoveTopFloor: boolean;
  onChangeFloor: (floor: number) => void;
  onAddFloor: () => void;
  onRemoveTopFloor: () => void;
  selectedId: string | null;
  selectedTrayId: string | null;
  selectedCableId: string | null;
  toolMode: ToolMode;
  activeCableCategory: CableCategory;
  activeTargetSpeed: TargetSpeed;
  snapEnabled: boolean;
  pan: { x: number; y: number };
  zoom: number;
  onPanChange: (pan: { x: number; y: number }) => void;
  onZoomChange: (zoom: number) => void;
  onToolModeChange: (mode: ToolMode) => void;
  onCableCategoryChange: (cat: CableCategory) => void;
  onTargetSpeedChange: (speed: TargetSpeed) => void;
  onToggleSnap: () => void;
  onSelectElement: (id: string | null) => void;
  onSelectTray: (id: string | null) => void;
  onSelectCable: (id: string | null) => void;
  onDropNewElement: (type: ElementType, x: number, y: number) => void;
  onMoveElement: (id: string, x: number, y: number) => void;
  onResizeElement: (id: string, width: number) => void;
  onCreateTrayPath: (points: Point[]) => void;
  onCreateCable: (
    fromId: string,
    toId: string,
    waypoints: Point[],
    snappedToTrayIds: string[],
    riserLeg?: { riserId: string; waypointsAfter: Point[] }
  ) => void;
  onResetView: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onBeginDragHistory: () => void;
  /** Plano de fondo de la planta activa. */
  background: FloorBackground | null;
  backgroundNotSaved: boolean;
  onSetBackground: (bg: FloorBackground | null) => void;
  /** Edición en vivo de vértices (sin historial: se guarda con onBeginDragHistory). */
  onSetTrayPoints: (id: string, points: Point[]) => void;
  onSetCableWaypoints: (
    id: string,
    patch: Pick<CableLink, 'waypoints'> | Pick<CableLink, 'waypointsAfter'>
  ) => void;
  /** Modo examen: sin colores de fallo, avisos ni llenado hasta comprobar el reto. */
  hideHints?: boolean;
}

type DragInteraction =
  | {
      kind: 'element';
      id: string;
      offsetX: number;
      offsetY: number;
    }
  | {
      kind: 'resize';
      id: string;
      rotation: number;
      startWorldX: number;
      startWorldY: number;
      initialWidth: number;
    }
  | {
      /** Extremo de una canaleta: se alarga o acorta en la dirección de su tramo. */
      kind: 'trayEnd';
      trayId: string;
      index: number;
      points: Point[];
    }
  | {
      /** Tramo de canaleta: se desplaza en perpendicular (sigue siendo ortogonal). */
      kind: 'traySeg';
      trayId: string;
      segIndex: number;
      points: Point[];
    }
  | {
      kind: 'cableWp';
      cableId: string;
      field: 'waypoints' | 'waypointsAfter';
      index: number;
      points: Point[];
    }
  | {
      kind: 'bg';
      startWorld: Point;
      startX: number;
      startY: number;
    }
  | {
      kind: 'pan';
      startClientX: number;
      startClientY: number;
      initialPanX: number;
      initialPanY: number;
    };

interface CableDraftState {
  fromId: string;
  fromFloor: number;
  waypoints: Point[];
  snappedTrayIds: string[];
  lastSnap: TraySnapHit | null;
  /** Patinillo por el que sube el cable (a partir de ahí `waypoints` es el tramo nuevo). */
  riserId?: string;
  /** Tramo ya fijado en la planta de origen, del origen al patinillo. */
  preWaypoints?: Point[];
}

export const FloorPlanCanvas: React.FC<FloorPlanCanvasProps> = ({
  elements,
  trayPaths: allTrayPaths,
  cables,
  activeFloor,
  floorCount,
  canRemoveTopFloor,
  onChangeFloor,
  onAddFloor,
  onRemoveTopFloor,
  selectedId,
  selectedTrayId,
  selectedCableId,
  toolMode,
  activeCableCategory,
  activeTargetSpeed,
  snapEnabled,
  pan,
  zoom,
  onPanChange,
  onZoomChange,
  onToolModeChange,
  onCableCategoryChange,
  onTargetSpeedChange,
  onToggleSnap,
  onSelectElement,
  onSelectTray,
  onSelectCable,
  onDropNewElement,
  onMoveElement,
  onResizeElement,
  onCreateTrayPath,
  onCreateCable,
  onResetView,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onBeginDragHistory,
  background,
  backgroundNotSaved,
  onSetBackground,
  onSetTrayPoints,
  onSetCableWaypoints,
  hideHints = false,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [viewportSize, setViewportSize] = useState({ width: 900, height: 600 });
  const [cursorRawWorld, setCursorRawWorld] = useState<Point | null>(null);
  const [cursorWorld, setCursorWorld] = useState<Point | null>(null);
  const [dropPreview, setDropPreview] = useState<{
    type: ElementType;
    x: number;
    y: number;
  } | null>(null);
  const [dragState, setDragState] = useState<DragInteraction | null>(null);
  const [draftTrayPoints, setDraftTrayPoints] = useState<Point[]>([]);
  const [cableDraft, setCableDraft] = useState<CableDraftState | null>(null);
  const [hoveredCableId, setHoveredCableId] = useState<string | null>(null);
  const [spacePressed, setSpacePressed] = useState(false);
  const [showDistances, setShowDistances] = useState(false);
  const [show606, setShow606] = useState(false);
  // Plano de fondo: panel, modo (mover o calibrar) y los dos puntos de la calibración
  const [bgPanelOpen, setBgPanelOpen] = useState(false);
  const [bgMode, setBgMode] = useState<'none' | 'move' | 'calibrate'>('none');
  const [calibPts, setCalibPts] = useState<Point[]>([]);
  const [calibM, setCalibM] = useState('');
  const [bgError, setBgError] = useState<string | null>(null);
  const bgFileRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!background) {
      setBgMode('none');
      setCalibPts([]);
    }
  }, [background]);

  // Measure canvas container for architectural rulers
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      setViewportSize({ width: rect.width, height: rect.height });
    };
    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const elementMap = useMemo(() => {
    const map = new Map<string, CanvasElement>();
    elements.forEach((el) => map.set(el.id, el));
    return map;
  }, [elements]);

  // Solo se dibuja y se edita la planta activa (el patinillo aparece en todas)
  const floorElements = useMemo(
    () => elements.filter((el) => isOnFloor(el, activeFloor)),
    [activeFloor, elements]
  );
  const trayPaths = useMemo(
    () => allTrayPaths.filter((tp) => (tp.floor ?? 0) === activeFloor),
    [activeFloor, allTrayPaths]
  );

  const allTraySegments = useMemo(
    () => getAllTraySegments(trayPaths, floorElements),
    [trayPaths, floorElements]
  );

  // Etiquetas TIA-606 (solo se calculan con el botón activado)
  const tia606 = useMemo(
    () => (show606 ? buildTia606Plan(elements, cables) : null),
    [cables, elements, show606]
  );
  const tagOf = (el: CanvasElement): string | null => {
    if (!tia606) return null;
    const space = tia606.spaceId.get(el.id);
    if (space) return space;
    const labels = tia606.elementLabels.get(el.id);
    return labels && labels.length > 0 ? labels.join(' · ') : null;
  };

  // Llenado de cada canaleta (se marca en el plano si pasa del 40 %)
  const trayFill = useMemo(
    () => computeTrayFill(elements, allTrayPaths, cables),
    [allTrayPaths, cables, elements]
  );

  // Mapa de distancias al armario más cercano de la planta (por canaleta)
  const distanceField = useMemo(
    () => (showDistances ? buildDistanceField(floorElements, allTraySegments) : null),
    [allTraySegments, floorElements, showDistances]
  );
  const cursorDistance =
    distanceField && cursorWorld ? distanceField.distanceAt(cursorWorld) : null;

  // Puntos de paso editables del cable seleccionado en esta planta
  const editableCable = useMemo(() => {
    if (toolMode !== 'select' || !selectedCableId) return null;
    const cab = cables.find((c) => c.id === selectedCableId);
    const from = cab ? elementMap.get(cab.fromId) : undefined;
    const to = cab ? elementMap.get(cab.toId) : undefined;
    if (!cab || !from || !to) return null;
    const fromFloor = elementFloor(from);
    const toFloor = elementFloor(to);
    if (cab.viaRiserId && fromFloor !== toFloor) {
      if (activeFloor === fromFloor) return { cab, field: 'waypoints' as const, points: cab.waypoints };
      if (activeFloor === toFloor)
        return { cab, field: 'waypointsAfter' as const, points: cab.waypointsAfter ?? [] };
      return null;
    }
    return activeFloor === fromFloor ? { cab, field: 'waypoints' as const, points: cab.waypoints } : null;
  }, [activeFloor, cables, elementMap, selectedCableId, toolMode]);

  const activeTraySnap = useMemo(() => {
    if (toolMode !== 'cable' || !cursorRawWorld || allTraySegments.length === 0) {
      return null;
    }
    return findNearestTraySnap(cursorRawWorld, allTraySegments, 24 / Math.max(zoom, 0.35));
  }, [allTraySegments, cursorRawWorld, toolMode, zoom]);

  const finishTrayDraft = useCallback(() => {
    if (draftTrayPoints.length >= 2) {
      onCreateTrayPath(draftTrayPoints);
    }
    setDraftTrayPoints([]);
  }, [draftTrayPoints, onCreateTrayPath]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        document.activeElement?.tagName === 'INPUT' ||
        document.activeElement?.tagName === 'TEXTAREA' ||
        document.activeElement?.tagName === 'SELECT'
      ) {
        return;
      }

      if (e.code === 'Space') {
        setSpacePressed(true);
      } else if (e.key === 'Escape') {
        setDraftTrayPoints([]);
        setCableDraft(null);
      } else if (e.key === 'Enter' && toolMode === 'tray_draw') {
        if (draftTrayPoints.length >= 2) {
          e.preventDefault();
          finishTrayDraft();
        }
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        setSpacePressed(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
    };
  }, [draftTrayPoints.length, finishTrayDraft, toolMode]);

  useEffect(() => {
    if (toolMode !== 'cable') {
      setCableDraft(null);
    }
    if (toolMode !== 'tray_draw') {
      setDraftTrayPoints([]);
    }
  }, [toolMode]);

  // Al cambiar de planta: la canaleta en curso se descarta; el cable solo sigue si ya
  // ha entrado en el patinillo (si no, no tendría por dónde subir)
  useEffect(() => {
    setDraftTrayPoints([]);
    setCableDraft((prev) =>
      prev && !prev.riserId && prev.fromFloor !== activeFloor ? null : prev
    );
  }, [activeFloor]);

  const clientToWorld = useCallback(
    (clientX: number, clientY: number) => {
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect) return { x: 0, y: 0 };
      const sx = clientX - rect.left;
      const sy = clientY - rect.top;
      return {
        x: (sx - pan.x) / zoom,
        y: (sy - pan.y) / zoom,
      };
    },
    [pan.x, pan.y, zoom]
  );

  // Ruler ticks in meters (adaptive step at wide zoom-outs)
  const rulerTicks = useMemo(() => {
    const stepMeters = zoom < 0.3 ? 5 : zoom < 0.65 ? 2 : 1;
    const stepPx = stepMeters * PIXELS_PER_METER;

    const minWorldX = -pan.x / zoom;
    const maxWorldX = (viewportSize.width - pan.x) / zoom;
    const startX = Math.floor(minWorldX / stepPx) * stepPx;
    const xTicks: { screen: number; meters: number }[] = [];
    for (let wx = startX; wx <= maxWorldX; wx += stepPx) {
      xTicks.push({
        screen: wx * zoom + pan.x,
        meters: Math.round(wx / PIXELS_PER_METER),
      });
    }

    const minWorldY = -pan.y / zoom;
    const maxWorldY = (viewportSize.height - pan.y) / zoom;
    const startY = Math.floor(minWorldY / stepPx) * stepPx;
    const yTicks: { screen: number; meters: number }[] = [];
    for (let wy = startY; wy <= maxWorldY; wy += stepPx) {
      yTicks.push({
        screen: wy * zoom + pan.y,
        meters: Math.round(wy / PIXELS_PER_METER),
      });
    }

    return { xTicks, yTicks };
  }, [pan.x, pan.y, viewportSize.height, viewportSize.width, zoom]);

  // Drag & Drop from Left Palette
  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    const rawType =
      (e.dataTransfer.getData('application/x-netcad-element') as ElementType) ||
      (e.dataTransfer.getData('text/plain') as ElementType) ||
      'workstation';

    const world = clientToWorld(e.clientX, e.clientY);
    const sx = snapValue(world.x, snapEnabled);
    const sy = snapValue(world.y, snapEnabled);
    setCursorWorld({ x: sx, y: sy });
    setDropPreview({ type: rawType, x: sx, y: sy });
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    if (!containerRef.current?.contains(e.relatedTarget as Node)) {
      setDropPreview(null);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    const rawType = (e.dataTransfer.getData('application/x-netcad-element') ||
      e.dataTransfer.getData('text/plain')) as ElementType;
    setDropPreview(null);
    if (!rawType) return;

    const world = clientToWorld(e.clientX, e.clientY);
    const sx = snapValue(world.x, snapEnabled);
    const sy = snapValue(world.y, snapEnabled);
    onDropNewElement(rawType, sx, sy);
  };

  const liveTrayTarget = useMemo(() => {
    if (toolMode !== 'tray_draw' || !cursorWorld) return null;
    if (draftTrayPoints.length === 0) return cursorWorld;
    return constrainOrthogonal(
      draftTrayPoints[draftTrayPoints.length - 1],
      cursorWorld
    );
  }, [cursorWorld, draftTrayPoints, toolMode]);

  const cableStartEl = cableDraft ? elementMap.get(cableDraft.fromId) ?? null : null;
  const draftRiser = cableDraft?.riserId ? elementMap.get(cableDraft.riserId) ?? null : null;
  // Punto desde el que sigue el trazado: el patinillo si el cable ya ha subido por él
  const draftOrigin: Point | null = draftRiser
    ? { x: draftRiser.x, y: draftRiser.y }
    : cableStartEl
    ? { x: cableStartEl.x, y: cableStartEl.y }
    : null;
  // Tramo ya fijado en la planta de origen (origen → patinillo)
  const draftPreLegPoints = useMemo(() => {
    if (!cableDraft || !draftRiser || !cableStartEl) return null;
    return ensureOrthogonalPoints([
      { x: cableStartEl.x, y: cableStartEl.y },
      ...(cableDraft.preWaypoints ?? []),
      { x: draftRiser.x, y: draftRiser.y },
    ]);
  }, [cableDraft, cableStartEl, draftRiser]);
  const draftFixedM = useMemo(() => {
    if (!cableDraft || !draftRiser || !draftPreLegPoints) return 0;
    const vertical =
      Math.abs(activeFloor - cableDraft.fromFloor) *
      (draftRiser.floorHeightM ?? DEFAULT_FLOOR_HEIGHT_M);
    return computePolylineMetrics(draftPreLegPoints).totalM + vertical;
  }, [activeFloor, cableDraft, draftPreLegPoints, draftRiser]);

  const liveCablePreviewPoints = useMemo(() => {
    if (toolMode !== 'cable' || !cableDraft || !draftOrigin || !cursorWorld) {
      return null;
    }
    const anchor =
      cableDraft.waypoints.length > 0
        ? cableDraft.waypoints[cableDraft.waypoints.length - 1]
        : draftOrigin;

    let nextTarget: Point;
    let intermediateCorners: Point[] = [];

    if (activeTraySnap) {
      nextTarget = activeTraySnap.point;
      if (
        cableDraft.lastSnap?.trayPath &&
        activeTraySnap.trayPath &&
        cableDraft.lastSnap.trayId === activeTraySnap.trayId
      ) {
        intermediateCorners = getTrayIntermediateCorners(
          activeTraySnap.trayPath,
          cableDraft.lastSnap.segIndex,
          activeTraySnap.segIndex
        );
      }
    } else {
      nextTarget = constrainOrthogonal(anchor, cursorWorld);
    }

    return ensureOrthogonalPoints([
      draftOrigin,
      ...cableDraft.waypoints,
      ...intermediateCorners,
      nextTarget,
    ]);
  }, [activeTraySnap, cableDraft, cursorWorld, draftOrigin, toolMode]);

  const handleSvgPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    const isMiddleClick = e.button === 1;
    if (toolMode === 'pan' || spacePressed || isMiddleClick) {
      e.currentTarget.setPointerCapture(e.pointerId);
      setDragState({
        kind: 'pan',
        startClientX: e.clientX,
        startClientY: e.clientY,
        initialPanX: pan.x,
        initialPanY: pan.y,
      });
      return;
    }

    // Plano de fondo: marcar los puntos de la calibración o arrastrar la imagen
    if (background && bgMode === 'calibrate' && e.button === 0) {
      const p = clientToWorld(e.clientX, e.clientY);
      setCalibPts((prev) => (prev.length >= 2 ? [p] : [...prev, p]));
      return;
    }
    if (background && bgMode === 'move' && e.button === 0) {
      e.currentTarget.setPointerCapture(e.pointerId);
      setDragState({
        kind: 'bg',
        startWorld: clientToWorld(e.clientX, e.clientY),
        startX: background.x,
        startY: background.y,
      });
      return;
    }

    const rawWorld = clientToWorld(e.clientX, e.clientY);
    const snapped = {
      x: snapValue(rawWorld.x, snapEnabled),
      y: snapValue(rawWorld.y, snapEnabled),
    };

    if (toolMode === 'tray_draw' && e.button === 0) {
      if (draftTrayPoints.length === 0) {
        setDraftTrayPoints([snapped]);
      } else {
        const last = draftTrayPoints[draftTrayPoints.length - 1];
        const nextPt = constrainOrthogonal(last, snapped);
        if (nextPt.x !== last.x || nextPt.y !== last.y) {
          setDraftTrayPoints((prev) => [...prev, nextPt]);
        }
      }
      return;
    }

    if (toolMode === 'cable' && cableDraft && e.button === 0) {
      const anchor =
        cableDraft.waypoints.length > 0
          ? cableDraft.waypoints[cableDraft.waypoints.length - 1]
          : draftOrigin ?? snapped;

      const snapHit = findNearestTraySnap(
        rawWorld,
        allTraySegments,
        24 / Math.max(zoom, 0.35)
      );

      let addedPoints: Point[] = [];
      const nextSnappedIds = [...cableDraft.snappedTrayIds];

      if (snapHit) {
        if (!nextSnappedIds.includes(snapHit.trayId)) {
          nextSnappedIds.push(snapHit.trayId);
        }
        if (
          cableDraft.lastSnap?.trayPath &&
          snapHit.trayPath &&
          cableDraft.lastSnap.trayId === snapHit.trayId
        ) {
          addedPoints = [
            ...getTrayIntermediateCorners(
              snapHit.trayPath,
              cableDraft.lastSnap.segIndex,
              snapHit.segIndex
            ),
            snapHit.point,
          ];
        } else {
          if (anchor.x !== snapHit.point.x && anchor.y !== snapHit.point.y) {
            addedPoints = [{ x: snapHit.point.x, y: anchor.y }, snapHit.point];
          } else {
            addedPoints = [snapHit.point];
          }
        }
      } else {
        const nextPt = constrainOrthogonal(anchor, snapped);
        if (nextPt.x !== anchor.x || nextPt.y !== anchor.y) {
          addedPoints = [nextPt];
        }
      }

      if (addedPoints.length > 0) {
        setCableDraft({
          ...cableDraft,
          waypoints: [...cableDraft.waypoints, ...addedPoints],
          snappedTrayIds: nextSnappedIds,
          lastSnap: snapHit,
        });
      }
      return;
    }

    if (
      e.target === e.currentTarget ||
      (e.target as SVGElement | null)?.dataset?.bg === 'true'
    ) {
      onSelectElement(null);
      onSelectTray(null);
      onSelectCable(null);
    }
  };

  const handleSvgDoubleClick = () => {
    if (toolMode === 'tray_draw' && draftTrayPoints.length >= 2) {
      finishTrayDraft();
    }
  };

  const handleElementPointerDown = (
    e: React.PointerEvent<SVGGElement>,
    el: CanvasElement
  ) => {
    e.stopPropagation();

    if (toolMode === 'pan' || spacePressed || e.button === 1) {
      containerRef.current?.querySelector('svg')?.setPointerCapture(e.pointerId);
      setDragState({
        kind: 'pan',
        startClientX: e.clientX,
        startClientY: e.clientY,
        initialPanX: pan.x,
        initialPanY: pan.y,
      });
      return;
    }

    if (toolMode === 'tray_draw') {
      const rawWorld = clientToWorld(e.clientX, e.clientY);
      const snapped = {
        x: snapValue(rawWorld.x, snapEnabled),
        y: snapValue(rawWorld.y, snapEnabled),
      };
      if (draftTrayPoints.length === 0) {
        setDraftTrayPoints([snapped]);
      } else {
        const last = draftTrayPoints[draftTrayPoints.length - 1];
        const nextPt = constrainOrthogonal(last, snapped);
        if (nextPt.x !== last.x || nextPt.y !== last.y) {
          setDraftTrayPoints((prev) => [...prev, nextPt]);
        }
      }
      return;
    }

    if (toolMode === 'cable') {
      const def = getPaletteDef(el.type);
      if (el.type === 'riser') {
        // El cable entra en el patinillo: desde aquí se puede cambiar de planta
        if (cableDraft && !cableDraft.riserId) {
          setCableDraft({
            ...cableDraft,
            riserId: el.id,
            preWaypoints: cableDraft.waypoints,
            waypoints: [],
            lastSnap: null,
          });
        }
        return;
      }
      if (!def.canCable) {
        if (el.type === 'tray' && cableDraft) {
          const rawWorld = clientToWorld(e.clientX, e.clientY);
          const snapHit = findNearestTraySnap(
            rawWorld,
            allTraySegments,
            40 / Math.max(zoom, 0.35)
          );
          if (snapHit) {
            const anchor =
              cableDraft.waypoints.length > 0
                ? cableDraft.waypoints[cableDraft.waypoints.length - 1]
                : draftOrigin ?? snapHit.point;
            const elbow =
              anchor.x !== snapHit.point.x && anchor.y !== snapHit.point.y
                ? [{ x: snapHit.point.x, y: anchor.y }, snapHit.point]
                : [snapHit.point];
            setCableDraft({
              ...cableDraft,
              waypoints: [...cableDraft.waypoints, ...elbow],
              snappedTrayIds: cableDraft.snappedTrayIds.includes(snapHit.trayId)
                ? cableDraft.snappedTrayIds
                : [...cableDraft.snappedTrayIds, snapHit.trayId],
              lastSnap: snapHit,
            });
          }
        }
        return;
      }

      if (!cableDraft) {
        setCableDraft({
          fromId: el.id,
          fromFloor: elementFloor(el),
          waypoints: [],
          snappedTrayIds: [],
          lastSnap: null,
        });
        onSelectElement(el.id);
        onSelectTray(null);
        onSelectCable(null);
      } else if (cableDraft.fromId === el.id) {
        setCableDraft(null);
      } else if (cableDraft.riserId && draftRiser) {
        const pre = cableDraft.preWaypoints ?? [];
        if (elementFloor(el) === cableDraft.fromFloor) {
          // Ha pasado por el patinillo pero termina en la misma planta: es un cable normal
          onCreateCable(
            cableDraft.fromId,
            el.id,
            [...pre, { x: draftRiser.x, y: draftRiser.y }, ...cableDraft.waypoints],
            cableDraft.snappedTrayIds
          );
        } else {
          onCreateCable(cableDraft.fromId, el.id, pre, cableDraft.snappedTrayIds, {
            riserId: draftRiser.id,
            waypointsAfter: cableDraft.waypoints,
          });
        }
        setCableDraft(null);
      } else {
        onCreateCable(
          cableDraft.fromId,
          el.id,
          cableDraft.waypoints,
          cableDraft.snappedTrayIds
        );
        setCableDraft(null);
      }
      return;
    }

    onSelectCable(null);
    onSelectTray(null);
    onSelectElement(el.id);
    onBeginDragHistory();
    const world = clientToWorld(e.clientX, e.clientY);
    e.currentTarget.ownerSVGElement?.setPointerCapture(e.pointerId);
    setDragState({
      kind: 'element',
      id: el.id,
      offsetX: world.x - el.x,
      offsetY: world.y - el.y,
    });
  };

  const handleResizePointerDown = (
    e: React.PointerEvent<SVGCircleElement>,
    el: CanvasElement
  ) => {
    e.stopPropagation();
    onBeginDragHistory();
    const world = clientToWorld(e.clientX, e.clientY);
    e.currentTarget.ownerSVGElement?.setPointerCapture(e.pointerId);
    setDragState({
      kind: 'resize',
      id: el.id,
      rotation: el.rotation,
      startWorldX: world.x,
      startWorldY: world.y,
      initialWidth: el.width,
    });
  };

  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const rawWorld = clientToWorld(e.clientX, e.clientY);
    setCursorRawWorld(rawWorld);
    setCursorWorld({
      x: snapValue(rawWorld.x, snapEnabled),
      y: snapValue(rawWorld.y, snapEnabled),
    });

    if (!dragState) return;

    if (dragState.kind === 'pan') {
      const dx = e.clientX - dragState.startClientX;
      const dy = e.clientY - dragState.startClientY;
      onPanChange({
        x: dragState.initialPanX + dx,
        y: dragState.initialPanY + dy,
      });
    } else if (dragState.kind === 'element') {
      const nx = snapValue(rawWorld.x - dragState.offsetX, snapEnabled);
      const ny = snapValue(rawWorld.y - dragState.offsetY, snapEnabled);
      onMoveElement(dragState.id, nx, ny);
    } else if (dragState.kind === 'resize') {
      const rad = (dragState.rotation * Math.PI) / 180;
      const dx = rawWorld.x - dragState.startWorldX;
      const dy = rawWorld.y - dragState.startWorldY;
      const projectedDelta = dx * Math.cos(rad) + dy * Math.sin(rad);
      const nextWidth = Math.max(
        40,
        snapValue(dragState.initialWidth + projectedDelta * 2, snapEnabled)
      );
      onResizeElement(dragState.id, nextWidth);
    } else if (dragState.kind === 'bg') {
      if (!background) return;
      onSetBackground({
        ...background,
        x: Math.round(dragState.startX + rawWorld.x - dragState.startWorld.x),
        y: Math.round(dragState.startY + rawWorld.y - dragState.startWorld.y),
      });
    } else if (dragState.kind === 'trayEnd') {
      const pts = dragState.points.map((p) => ({ ...p }));
      const i = dragState.index;
      const j = i === 0 ? 1 : pts.length - 2;
      const horizontal = pts[i].y === pts[j].y;
      const next = horizontal
        ? { x: snapValue(rawWorld.x, snapEnabled), y: pts[i].y }
        : { x: pts[i].x, y: snapValue(rawWorld.y, snapEnabled) };
      if (next.x === pts[j].x && next.y === pts[j].y) return;
      pts[i] = next;
      onSetTrayPoints(dragState.trayId, pts);
    } else if (dragState.kind === 'traySeg') {
      const pts = dragState.points.map((p) => ({ ...p }));
      const k = dragState.segIndex;
      const horizontal = pts[k].y === pts[k + 1].y;
      if (horizontal) {
        const y = snapValue(rawWorld.y, snapEnabled);
        pts[k] = { ...pts[k], y };
        pts[k + 1] = { ...pts[k + 1], y };
      } else {
        const x = snapValue(rawWorld.x, snapEnabled);
        pts[k] = { ...pts[k], x };
        pts[k + 1] = { ...pts[k + 1], x };
      }
      onSetTrayPoints(dragState.trayId, pts);
    } else if (dragState.kind === 'cableWp') {
      const hit = findNearestTraySnap(rawWorld, allTraySegments, 14 / Math.max(zoom, 0.35));
      const p = hit
        ? hit.point
        : { x: snapValue(rawWorld.x, snapEnabled), y: snapValue(rawWorld.y, snapEnabled) };
      const pts = dragState.points.map((q, idx) => (idx === dragState.index ? p : q));
      onSetCableWaypoints(
        dragState.cableId,
        dragState.field === 'waypoints' ? { waypoints: pts } : { waypointsAfter: pts }
      );
    }
  };

  /** Quita puntos repetidos seguidos y los que quedan en mitad de una recta. */
  const cleanOrthogonal = (pts: Point[]): Point[] => {
    const out: Point[] = [];
    for (const p of pts) {
      const n = out.length;
      if (n > 0 && out[n - 1].x === p.x && out[n - 1].y === p.y) continue;
      if (n >= 2) {
        const a = out[n - 2];
        const b = out[n - 1];
        if ((a.x === b.x && b.x === p.x) || (a.y === b.y && b.y === p.y)) out.pop();
      }
      out.push({ ...p });
    }
    return out.length >= 2 ? out : pts;
  };

  const startTrayDrag = (
    e: React.PointerEvent<SVGElement>,
    tp: TrayPath,
    kind: 'trayEnd' | 'traySeg',
    index: number
  ) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    onBeginDragHistory();
    e.currentTarget.ownerSVGElement?.setPointerCapture(e.pointerId);
    if (kind === 'trayEnd') {
      setDragState({ kind, trayId: tp.id, index, points: tp.points.map((p) => ({ ...p })) });
      return;
    }
    // Si un vecino es paralelo al tramo, se duplica el vértice compartido para que al moverlo
    // aparezca un codo a 90° en vez de un tramo en diagonal
    const pts = tp.points.map((p) => ({ ...p }));
    let k = index;
    const isH = (a: Point, b: Point) => a.y === b.y;
    const segH = isH(pts[k], pts[k + 1]);
    if (k > 0 && isH(pts[k - 1], pts[k]) === segH) {
      pts.splice(k, 0, { ...pts[k] });
      k += 1;
    }
    if (k + 2 < pts.length && isH(pts[k + 1], pts[k + 2]) === segH) {
      pts.splice(k + 1, 0, { ...pts[k + 1] });
    }
    setDragState({ kind, trayId: tp.id, segIndex: k, points: pts });
  };

  // Doble pulsación sobre un punto de paso: se quita (el dblclick no llega al tirador porque
  // el lienzo captura el puntero al empezar a arrastrar)
  const lastWpTapRef = useRef<{ key: string; t: number } | null>(null);
  const startCableWpDrag = (
    e: React.PointerEvent<SVGElement>,
    cableId: string,
    field: 'waypoints' | 'waypointsAfter',
    index: number,
    points: Point[]
  ) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    const key = `${cableId}:${field}:${index}`;
    const now = performance.now();
    const last = lastWpTapRef.current;
    lastWpTapRef.current = { key, t: now };
    if (last && last.key === key && now - last.t < 400) {
      lastWpTapRef.current = null;
      onBeginDragHistory();
      const rest = points.filter((_, idx) => idx !== index);
      onSetCableWaypoints(cableId, field === 'waypoints' ? { waypoints: rest } : { waypointsAfter: rest });
      return;
    }
    onBeginDragHistory();
    e.currentTarget.ownerSVGElement?.setPointerCapture(e.pointerId);
    setDragState({ kind: 'cableWp', cableId, field, index, points: points.map((p) => ({ ...p })) });
  };

  const handleSvgPointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    if (dragState && (dragState.kind === 'trayEnd' || dragState.kind === 'traySeg')) {
      const tp = allTrayPaths.find((t) => t.id === dragState.trayId);
      if (tp) onSetTrayPoints(tp.id, cleanOrthogonal(tp.points));
    }
    if (dragState) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore if not captured
      }
      setDragState(null);
    }
  };

  // Zoom con la rueda: escucha nativa no pasiva (React registra onWheel como pasivo y
  // preventDefault fallaba). Pan y zoom van en refs para encadenar varios giros seguidos
  // sin esperar al siguiente render.
  const viewRef = useRef({ pan, zoom });
  viewRef.current = { pan, zoom };
  const onPanChangeRef = useRef(onPanChange);
  const onZoomChangeRef = useRef(onZoomChange);
  onPanChangeRef.current = onPanChange;
  onZoomChangeRef.current = onZoomChange;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const { pan: curPan, zoom: curZoom } = viewRef.current;
      const factor = e.deltaY < 0 ? 1.1 : 0.9;
      const nextZoom = Math.min(2.5, Math.max(0.15, Number((curZoom * factor).toFixed(2))));
      const pointerX = e.clientX - rect.left;
      const pointerY = e.clientY - rect.top;
      const worldX = (pointerX - curPan.x) / curZoom;
      const worldY = (pointerY - curPan.y) / curZoom;
      const nextPan = { x: pointerX - worldX * nextZoom, y: pointerY - worldY * nextZoom };
      viewRef.current = { pan: nextPan, zoom: nextZoom };
      onZoomChangeRef.current(nextZoom);
      onPanChangeRef.current(nextPan);
    };
    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => el.removeEventListener('wheel', handleWheel);
  }, []);

  const sortedElements = useMemo(() => {
    const order: Record<ElementType, number> = {
      wall: 0,
      tray: 1,
      consolidation_point: 2,
      riser: 2,
      outlet: 3,
      rack_mdf: 4,
      rack_idf: 4,
      workstation: 5,
    };
    return [...floorElements].sort((a, b) => order[a.type] - order[b.type]);
  }, [floorElements]);

  const cursorStyle =
    dragState?.kind === 'pan' || toolMode === 'pan' || spacePressed
      ? 'cursor-grab active:cursor-grabbing'
      : toolMode === 'cable' || toolMode === 'tray_draw'
      ? 'cursor-crosshair'
      : 'cursor-default';

  const activeSpec = CABLE_SPECS[activeCableCategory];

  const draftTrayMetrics = useMemo(() => {
    if (draftTrayPoints.length === 0) return null;
    const previewPts =
      liveTrayTarget &&
      (liveTrayTarget.x !== draftTrayPoints[draftTrayPoints.length - 1].x ||
        liveTrayTarget.y !== draftTrayPoints[draftTrayPoints.length - 1].y)
        ? [...draftTrayPoints, liveTrayTarget]
        : draftTrayPoints;
    return computePolylineMetrics(previewPts);
  }, [draftTrayPoints, liveTrayTarget]);

  const liveCableMetrics = useMemo(() => {
    if (!liveCablePreviewPoints) return null;
    const m = computePolylineMetrics(liveCablePreviewPoints);
    // Si el cable ya ha subido por el patinillo, el total incluye el tramo anterior y el vertical
    return { ...m, totalM: Number((m.totalM + draftFixedM).toFixed(2)) };
  }, [draftFixedM, liveCablePreviewPoints]);

  // Hovered cable educational tooltip data
  const hoveredCableTooltip = useMemo(() => {
    if (!hoveredCableId) return null;
    const cab = cables.find((c) => c.id === hoveredCableId);
    if (!cab) return null;
    const from = elementMap.get(cab.fromId);
    const to = elementMap.get(cab.toId);
    if (!from || !to) return null;
    const evaluation = evaluateCableTia568(cab, from, to, riserOf(cab, elementMap));
    return {
      code: `${from.code} → ${to.code}`,
      evaluation,
    };
  }, [cables, elementMap, hoveredCableId]);

  // Export clean vector blueprint SVG covering current floor plan
  const handleExportSvg = useCallback(() => {
    const svgEl = svgRef.current;
    if (!svgEl) return;

    const clone = svgEl.cloneNode(true) as SVGSVGElement;
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');

    let minX = 0;
    let minY = 0;
    let maxX = 1000;
    let maxY = 640;

    if (floorElements.length > 0 || trayPaths.length > 0) {
      minX = Infinity;
      minY = Infinity;
      maxX = -Infinity;
      maxY = -Infinity;
      floorElements.forEach((el) => {
        const halfW = el.width / 2 + 50;
        const halfH = el.height / 2 + 50;
        minX = Math.min(minX, el.x - halfW);
        minY = Math.min(minY, el.y - halfH);
        maxX = Math.max(maxX, el.x + halfW);
        maxY = Math.max(maxY, el.y + halfH);
      });
      trayPaths.forEach((tp) => {
        tp.points.forEach((pt) => {
          minX = Math.min(minX, pt.x - 50);
          minY = Math.min(minY, pt.y - 50);
          maxX = Math.max(maxX, pt.x + 50);
          maxY = Math.max(maxY, pt.y + 50);
        });
      });
    }

    const width = Math.max(400, Math.ceil(maxX - minX));
    const height = Math.max(300, Math.ceil(maxY - minY));
    clone.setAttribute('viewBox', `${Math.floor(minX)} ${Math.floor(minY)} ${width} ${height}`);
    clone.setAttribute('width', String(width));
    clone.setAttribute('height', String(height));

    // Reset world transform inside clone so exported SVG is at 1:1 world scale
    const worldGroup = clone.querySelector('g[data-world-root="true"]');
    if (worldGroup) {
      worldGroup.removeAttribute('transform');
    }
    clone.querySelectorAll('rect[data-bg="true"]').forEach((bg) => {
      bg.setAttribute('x', String(Math.floor(minX)));
      bg.setAttribute('y', String(Math.floor(minY)));
      bg.setAttribute('width', String(width));
      bg.setAttribute('height', String(height));
    });
    clone.querySelectorAll('pattern').forEach((pat) => {
      pat.removeAttribute('patternTransform');
    });

    const serializer = new XMLSerializer();
    const svgString = `<?xml version="1.0" encoding="UTF-8"?>\n${serializer.serializeToString(clone)}`;
    const blob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download =
      floorCount > 1
        ? `plano-cableado-estructurado-${floorShortLabel(activeFloor)}.svg`
        : 'plano-cableado-estructurado.svg';
    a.click();
    URL.revokeObjectURL(url);
  }, [activeFloor, floorCount, floorElements, trayPaths]);

  return (
    <main id="netcad-canvas" className="flex-1 relative flex flex-col bg-[#F3F5F8] overflow-hidden select-none">
      {/* Top CAD Toolbar */}
      <div id="netcad-toolbar" className="bg-slate-900/95 backdrop-blur-sm border-b border-slate-800 px-3 py-2 flex items-center justify-between gap-2.5 z-10 shrink-0 overflow-x-auto">
        {/* Tool Mode Switcher */}
        <div className="flex items-center gap-1 bg-slate-950 p-1 rounded-md border border-slate-800 shrink-0">
          <button
            type="button"
            onClick={() => onToolModeChange('select')}
            className={`px-2.5 py-1 text-xs font-medium rounded flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              toolMode === 'select'
                ? 'bg-sky-600 text-white'
                : 'text-slate-300 hover:text-white hover:bg-slate-800'
            }`}
            title="Seleccionar y mover elementos (Tecla V)"
          >
            <MousePointer2 className="w-3.5 h-3.5" />
            <span>Seleccionar</span>
          </button>

          <button
            type="button"
            onClick={() => onToolModeChange('tray_draw')}
            className={`px-2.5 py-1 text-xs font-medium rounded flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              toolMode === 'tray_draw'
                ? 'bg-amber-600 text-white'
                : 'text-slate-300 hover:text-white hover:bg-slate-800'
            }`}
            title="Dibujar canaletas ortogonales 90° (Tecla T)"
          >
            <Route className="w-3.5 h-3.5" />
            <span>Canaleta 90°</span>
          </button>

          <button
            type="button"
            onClick={() => onToolModeChange('cable')}
            className={`px-2.5 py-1 text-xs font-medium rounded flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              toolMode === 'cable'
                ? 'bg-emerald-600 text-white'
                : 'text-slate-300 hover:text-white hover:bg-slate-800'
            }`}
            title="Trazar cable UTP/Fibra con snap a canaletas (Tecla C)"
          >
            <Cable className="w-3.5 h-3.5" />
            <span>Cablear</span>
          </button>

          <button
            type="button"
            onClick={() => onToolModeChange('pan')}
            className={`px-2.5 py-1 text-xs font-medium rounded flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              toolMode === 'pan'
                ? 'bg-sky-600 text-white'
                : 'text-slate-300 hover:text-white hover:bg-slate-800'
            }`}
            title="Desplazar plano (Tecla H o Barra espaciadora)"
          >
            <Hand className="w-3.5 h-3.5" />
            <span>Desplazar</span>
          </button>
        </div>

        {/* Media + Speed Selectors */}
        <div className="flex items-center gap-2 shrink-0">
          <div className="flex items-center gap-2 bg-slate-950 border border-slate-800 rounded-md px-2.5 py-1 shrink-0">
            <span
              className="w-2.5 h-2.5 rounded-sm shrink-0 border border-white/20"
              style={{ backgroundColor: activeSpec.stroke }}
              aria-hidden="true"
            />
            <label htmlFor="toolbar-cable-type" className="text-xs text-slate-400 whitespace-nowrap">
              Medio:
            </label>
            <select
              id="toolbar-cable-type"
              value={activeCableCategory}
              onChange={(e) => {
                onCableCategoryChange(e.target.value as CableCategory);
                if (toolMode === 'select') {
                  onToolModeChange('cable');
                }
              }}
              className="bg-transparent text-xs font-medium text-slate-100 focus:outline-none cursor-pointer pr-1"
            >
              <option value="Cat5e" className="bg-slate-900 text-slate-100">
                Cat5e (1 Gbps)
              </option>
              <option value="Cat6" className="bg-slate-900 text-slate-100">
                Cat6 (10 Gbps ≤55m)
              </option>
              <option value="Cat6a" className="bg-slate-900 text-slate-100">
                Cat6a (10 Gbps ≤100m)
              </option>
              <option value="OM3_OM4" className="bg-slate-900 text-slate-100">
                Fibra (OM3/OM4)
              </option>
            </select>
          </div>

          <div className="flex items-center gap-1.5 bg-slate-950 border border-slate-800 rounded-md px-2 py-1 shrink-0">
            <label htmlFor="toolbar-speed" className="text-xs text-slate-400 whitespace-nowrap">
              Tasa:
            </label>
            <select
              id="toolbar-speed"
              value={activeTargetSpeed}
              onChange={(e) => onTargetSpeedChange(e.target.value as TargetSpeed)}
              className="bg-transparent text-xs font-mono font-medium text-slate-100 focus:outline-none cursor-pointer"
            >
              <option value="1G" className="bg-slate-900 text-slate-100">
                1 Gbps
              </option>
              <option value="10G" className="bg-slate-900 text-slate-100">
                10 Gbps
              </option>
            </select>
          </div>
        </div>

        {/* Grid Snap, History, Zoom & Vector Export Controls */}
        <div className="flex items-center gap-1.5 shrink-0">
          <div className="flex items-center bg-slate-950 border border-slate-800 rounded-md overflow-hidden">
            <button
              type="button"
              onClick={onUndo}
              disabled={!canUndo}
              title="Deshacer (Ctrl+Z)"
              aria-label="Deshacer"
              className="p-1.5 text-slate-300 hover:text-white hover:bg-slate-800 disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={onRedo}
              disabled={!canRedo}
              title="Rehacer (Ctrl+Y)"
              aria-label="Rehacer"
              className="p-1.5 text-slate-300 hover:text-white hover:bg-slate-800 disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer border-l border-slate-800"
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={onToggleSnap}
            className={`px-2.5 py-1 text-xs font-medium rounded border transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
              snapEnabled
                ? 'bg-slate-800 border-sky-500/60 text-sky-300'
                : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
            }`}
            title="Ajustar coordenadas a la cuadrícula (0.25 m)"
          >
            <Grid className="w-3.5 h-3.5" />
            <span>Rejilla</span>
          </button>

          <button
            type="button"
            onClick={() => setShowDistances((v) => !v)}
            aria-pressed={showDistances}
            className={`px-2.5 py-1 text-xs font-medium rounded border transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
              showDistances
                ? 'bg-slate-800 border-emerald-500/70 text-emerald-300'
                : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
            }`}
            title="Colorear el plano según los metros de cable hasta el armario más cercano de la planta (por canaleta)"
          >
            <Ruler className="w-3.5 h-3.5" />
            <span>Distancias</span>
          </button>

          <button
            type="button"
            onClick={() => setShow606((v) => !v)}
            aria-pressed={show606}
            className={`px-2.5 py-1 text-xs font-medium rounded border transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
              show606
                ? 'bg-slate-800 border-violet-500/70 text-violet-300'
                : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
            }`}
            title="Mostrar las etiquetas TIA-606 de armarios, tomas y puestos (planta+armario-panel+puerto)"
          >
            <Tag className="w-3.5 h-3.5" />
            <span>TIA-606</span>
          </button>

          <button
            type="button"
            onClick={() => setBgPanelOpen((v) => !v)}
            aria-pressed={bgPanelOpen}
            aria-expanded={bgPanelOpen}
            aria-controls="netcad-bg-panel"
            className={`px-2.5 py-1 text-xs font-medium rounded border transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
              bgPanelOpen || background
                ? 'bg-slate-800 border-amber-500/60 text-amber-200'
                : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
            }`}
            title="Cargar el plano real del edificio como fondo de esta planta y calibrar su escala"
          >
            <ImageIcon className="w-3.5 h-3.5" />
            <span>Fondo</span>
          </button>

          <div className="flex items-center bg-slate-950 border border-slate-800 rounded-md overflow-hidden">
            <button
              type="button"
              onClick={() => onZoomChange(Math.max(0.15, Number((zoom - 0.15).toFixed(2))))}
              aria-label="Alejar plano"
              className="p-1.5 text-slate-300 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <span className="px-2 text-xs font-mono tabular-nums text-slate-200 min-w-[3.25rem] text-center">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => onZoomChange(Math.min(2.5, Number((zoom + 0.15).toFixed(2))))}
              aria-label="Acercar plano"
              className="p-1.5 text-slate-300 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={onResetView}
            title="Encuadrar vista inicial (100%)"
            aria-label="Encuadrar vista inicial"
            className="p-1.5 bg-slate-950 border border-slate-800 rounded-md text-slate-300 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={handleExportSvg}
            title="Exportar plano vectorial en formato SVG"
            className="px-2 py-1 text-xs font-medium bg-slate-950 border border-slate-800 rounded-md text-slate-300 hover:text-white hover:bg-slate-800 transition-colors flex items-center gap-1 whitespace-nowrap cursor-pointer"
          >
            <ImageDown className="w-3.5 h-3.5 text-sky-400" />
            <span>SVG</span>
          </button>
        </div>
      </div>

      {/* Interactive Millimeter Grid Viewport with Rulers */}
      <div
        ref={containerRef}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={`flex-1 relative overflow-hidden ${cursorStyle}`}
      >
        {/* Top Architectural Meter Ruler */}
        <div
          aria-hidden="true"
          className="absolute top-0 left-6 right-0 h-6 bg-slate-200/90 border-b border-slate-300 pointer-events-none z-10 overflow-hidden"
        >
          {rulerTicks.xTicks.map((tick) => (
            <div
              key={`rx-${tick.meters}`}
              style={{ transform: `translateX(${tick.screen - 24}px)` }}
              className="absolute top-0 bottom-0 flex flex-col justify-end"
            >
              <span className="text-[9px] font-mono tabular-nums text-slate-600 pl-1 pb-0.5 leading-none">
                {tick.meters}m
              </span>
              <div className="w-px h-2 bg-slate-400" />
            </div>
          ))}
        </div>

        {/* Left Architectural Meter Ruler */}
        <div
          aria-hidden="true"
          className="absolute top-6 left-0 bottom-0 w-6 bg-slate-200/90 border-r border-slate-300 pointer-events-none z-10 overflow-hidden"
        >
          {rulerTicks.yTicks.map((tick) => (
            <div
              key={`ry-${tick.meters}`}
              style={{ transform: `translateY(${tick.screen - 24}px)` }}
              className="absolute left-0 right-0 flex items-center justify-end"
            >
              <span className="text-[9px] font-mono tabular-nums text-slate-600 pr-1 leading-none">
                {tick.meters}
              </span>
              <div className="h-px w-1.5 bg-slate-400" />
            </div>
          ))}
        </div>

        {/* Ruler Corner Block */}
        <div
          aria-hidden="true"
          className="absolute top-0 left-0 w-6 h-6 bg-slate-300 border-r border-b border-slate-400/70 z-20 flex items-center justify-center text-[9px] font-mono text-slate-700"
        >
          m
        </div>

        {/* Controles del trazado en curso: flotan sobre el plano para no ensanchar la barra
            (si la barra crece aparece su scroll y el plano baja a mitad de un trazado) */}
        <div className="absolute top-8 left-8 z-20 flex items-center gap-1.5">
          {toolMode === 'tray_draw' && draftTrayPoints.length > 0 && (
            <div className="flex items-center gap-1.5 shrink-0">
              {draftTrayPoints.length >= 2 && (
                <button
                  type="button"
                  onClick={finishTrayDraft}
                  className="px-2.5 py-1 text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white rounded flex items-center gap-1 whitespace-nowrap cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>Terminar</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setDraftTrayPoints([])}
                className="px-2 py-1 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 rounded flex items-center gap-1 whitespace-nowrap cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span>Cancelar</span>
              </button>
            </div>
          )}

          {toolMode === 'cable' && cableDraft && (
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setCableDraft(null)}
                className="px-2 py-1 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 rounded flex items-center gap-1 whitespace-nowrap cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span>Cancelar ruta</span>
              </button>
            </div>
          )}
        </div>

        {/* Main Interactive SVG Floor Plan */}
        <svg
          ref={svgRef}
          className="w-full h-full block"
          onPointerDown={handleSvgPointerDown}
          onDoubleClick={handleSvgDoubleClick}
          onPointerMove={handleSvgPointerMove}
          onPointerUp={handleSvgPointerUp}
          onPointerCancel={handleSvgPointerUp}
        >
          <defs>
            <pattern
              id="grid-minor"
              width={MINOR_GRID_PX}
              height={MINOR_GRID_PX}
              patternUnits="userSpaceOnUse"
              patternTransform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}
            >
              <path
                d={`M ${MINOR_GRID_PX} 0 L 0 0 0 ${MINOR_GRID_PX}`}
                fill="none"
                stroke="#E2E7EE"
                strokeWidth={0.75 / zoom}
              />
            </pattern>

            <pattern
              id="grid-major"
              width={PIXELS_PER_METER}
              height={PIXELS_PER_METER}
              patternUnits="userSpaceOnUse"
              patternTransform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}
            >
              <rect width={PIXELS_PER_METER} height={PIXELS_PER_METER} fill="url(#grid-minor)" />
              <path
                d={`M ${PIXELS_PER_METER} 0 L 0 0 0 ${PIXELS_PER_METER}`}
                fill="none"
                stroke="#C6D0DC"
                strokeWidth={1 / zoom}
              />
            </pattern>
          </defs>

          <rect data-bg="true" x="0" y="0" width="100%" height="100%" fill="#F3F5F8" />
          <rect
            data-bg="true"
            x="0"
            y="0"
            width="100%"
            height="100%"
            fill="url(#grid-major)"
          />

          {/* World Coordinate Space */}
          <g
            data-world-root="true"
            transform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}
            pointerEvents={background && bgMode !== 'none' ? 'none' : undefined}
          >
            {/* Plano real de fondo (debajo de todo) */}
            {background && (
              <image
                href={background.dataUrl}
                x={background.x}
                y={background.y}
                width={background.width}
                height={background.height}
                opacity={background.opacity}
                preserveAspectRatio="none"
                pointerEvents="none"
                data-floor-background="true"
              />
            )}
            {/* Mapa de distancias al armario (debajo de todo, no captura clics) */}
            {distanceField && distanceField.cells.length > 0 && (
              <g pointerEvents="none" opacity={0.3} data-distance-map="true">
                {distanceField.cells.map((c) => (
                  <rect
                    key={`${c.x},${c.y}`}
                    x={c.x}
                    y={c.y}
                    width={distanceField.cellPx}
                    height={distanceField.cellPx}
                    fill={DISTANCE_COLORS[distanceBand(c.m)]}
                  />
                ))}
              </g>
            )}

            {/* Origin Crosshair */}
            <line x1={-20} y1={0} x2={40} y2={0} stroke="#94A3B8" strokeWidth={1.2} />
            <line x1={0} y1={-20} x2={0} y2={40} stroke="#94A3B8" strokeWidth={1.2} />

            {/* Drawn Orthogonal Canaletas */}
            {trayPaths.map((tp) => {
              const isTraySelected = tp.id === selectedTrayId;
              const pointsStr = tp.points.map((p) => `${p.x},${p.y}`).join(' ');
              const metrics = computePolylineMetrics(tp.points);
              const fill = trayFill.get(tp.id);
              const fillColor = hideHints
                ? null
                : fill?.status === 'error' ? '#DC2626' : fill?.status === 'warning' ? '#F59E0B' : null;
              const longest = metrics.segments.reduce<(typeof metrics.segments)[number] | null>(
                (best, seg) => (!best || seg.lengthPx > best.lengthPx ? seg : best),
                null
              );

              return (
                <g
                  key={tp.id}
                  onClick={(e) => {
                    if (toolMode === 'cable' || toolMode === 'tray_draw') return;
                    e.stopPropagation();
                    onSelectTray(tp.id);
                    onSelectElement(null);
                    onSelectCable(null);
                  }}
                  className={toolMode === 'select' ? 'cursor-pointer' : undefined}
                >
                  <polyline
                    points={pointsStr}
                    fill="none"
                    stroke={isTraySelected ? '#0284C7' : fillColor ?? '#64748B'}
                    strokeWidth={tp.widthPx + (fillColor ? 6 : 4)}
                    strokeLinecap="square"
                    strokeLinejoin="miter"
                  />
                  <polyline
                    points={pointsStr}
                    fill="none"
                    stroke="#E2E8F0"
                    strokeWidth={tp.widthPx}
                    strokeLinecap="square"
                    strokeLinejoin="miter"
                  />
                  <polyline
                    points={pointsStr}
                    fill="none"
                    stroke="#94A3B8"
                    strokeWidth={1.5}
                    strokeDasharray="6 6"
                    strokeLinejoin="miter"
                  />


                  {metrics.segments.map((seg, idx) =>
                    seg.lengthM >= 0.75 ? (
                      <g key={idx} transform={`translate(${seg.mid.x}, ${seg.mid.y - 16})`}>
                        <rect
                          x={-24}
                          y={-8}
                          width={48}
                          height={14}
                          rx={2}
                          fill="#1E293B"
                          fillOpacity={0.85}
                        />
                        <text
                          x={0}
                          y={2}
                          textAnchor="middle"
                          fill="#F8FAFC"
                          fontSize="8"
                          fontWeight="500"
                          fontFamily="JetBrains Mono, monospace"
                        >
                          {seg.lengthM.toFixed(1)}m
                        </text>
                      </g>
                    ) : null
                  )}

                  {fillColor && fill && longest && (
                    <g
                      transform={`translate(${longest.mid.x}, ${longest.mid.y + tp.widthPx / 2 + 14})`}
                      pointerEvents="none"
                    >
                      <rect x={-34} y={-8} width={68} height={14} rx={2} fill={fillColor} />
                      <text
                        x={0}
                        y={2}
                        textAnchor="middle"
                        fill="#FFFFFF"
                        fontSize="8"
                        fontWeight="700"
                        fontFamily="JetBrains Mono, monospace"
                      >
                        Llenado {fill.fillPct.toFixed(0)}%
                      </text>
                    </g>
                  )}
                </g>
              );
            })}

            {/* Walls & Tray Blocks */}
            {sortedElements
              .filter((el) => el.type === 'wall' || el.type === 'tray')
              .map((el) => {
                const isSelected = el.id === selectedId;
                const def = getPaletteDef(el.type);
                const hw = el.width / 2;
                const hh = el.height / 2;

                return (
                  <g
                    key={el.id}
                    transform={`translate(${el.x}, ${el.y}) rotate(${el.rotation})`}
                    onPointerDown={(e) => handleElementPointerDown(e, el)}
                    className={toolMode === 'select' ? 'cursor-move' : undefined}
                  >
                    <CanvasElementSymbol
                      element={el}
                      isSelected={isSelected}
                      isCableSource={false}
                    />
                    {isSelected && (
                      <g pointerEvents="none">
                        <rect
                          x={-hw - 5}
                          y={-hh - 5}
                          width={el.width + 10}
                          height={el.height + 10}
                          fill="none"
                          stroke="#0284C7"
                          strokeWidth={1.25}
                          strokeDasharray="4 2"
                        />
                      </g>
                    )}
                    {isSelected && def.isResizable && (
                      <circle
                        cx={hw + 5}
                        cy={0}
                        r={5}
                        fill="#0284C7"
                        stroke="#FFFFFF"
                        strokeWidth={1.5}
                        className="cursor-ew-resize"
                        onPointerDown={(e) => handleResizePointerDown(e, el)}
                      />
                    )}
                  </g>
                );
              })}

            {/* Structured Cable Links with TIA-568 Validation & Red Violation Blink */}
            {cables.map((cable) => {
              const from = elementMap.get(cable.fromId);
              const to = elementMap.get(cable.toId);
              if (!from || !to) return null;

              const riser = riserOf(cable, elementMap);
              const route = getCableRoute(cable, from, to, riser);
              const polyPoints = getCableFloorPoints(route, activeFloor);
              if (!polyPoints) return null;
              const metrics = computePolylineMetrics(polyPoints);
              const evalRes = evaluateCableTia568(cable, from, to, riser);
              const spec = CABLE_SPECS[cable.category] ?? CABLE_SPECS.Cat6;
              const isCableSelected = cable.id === selectedCableId;
              const pointsStr = polyPoints.map((p) => `${p.x},${p.y}`).join(' ');

              // En modo examen el cable se dibuja siempre como si estuviera bien
              const isError = !hideHints && evalRes.status === 'error';
              const isWarning = !hideHints && evalRes.status === 'warning';
              const isViolation = !hideHints && evalRes.isPermanentLinkViolation;
              const strokeColor = isError ? '#DC2626' : spec.stroke;

              // Anchor warning badge at longest segment midpoint
              const anchorSeg =
                metrics.segments.reduce(
                  (best, s) => (s.lengthPx > best.lengthPx ? s : best),
                  metrics.segments[0]
                ) ?? null;

              return (
                <g
                  key={cable.id}
                  onMouseEnter={() => setHoveredCableId(cable.id)}
                  onMouseLeave={() =>
                    setHoveredCableId((prev) => (prev === cable.id ? null : prev))
                  }
                  onClick={(e) => {
                    if (toolMode === 'tray_draw' || toolMode === 'cable') return;
                    e.stopPropagation();
                    onSelectCable(cable.id);
                    onSelectElement(null);
                    onSelectTray(null);
                  }}
                  className="cursor-pointer"
                >
                  <title>
                    {hideHints ? `${from.code} → ${to.code} · modo examen` : evalRes.tooltipSummary}
                  </title>

                  {/* Hit Target */}
                  <polyline
                    points={pointsStr}
                    fill="none"
                    stroke="transparent"
                    strokeWidth={14}
                  />

                  {/* Selection Halo */}
                  {isCableSelected && (
                    <polyline
                      points={pointsStr}
                      fill="none"
                      stroke="#0F172A"
                      strokeOpacity={0.25}
                      strokeWidth={7}
                      strokeLinejoin="round"
                    />
                  )}

                  {/* Flashing Red Violation Halo for >90m Permanent Link or Critical Error */}
                  {isError && (
                    <polyline
                      points={pointsStr}
                      fill="none"
                      stroke="#EF4444"
                      strokeWidth={7}
                      strokeOpacity={0.45}
                      strokeLinejoin="round"
                      className="animate-cable-violation"
                    />
                  )}

                  {/* Actual Cable Trace */}
                  <polyline
                    points={pointsStr}
                    fill="none"
                    stroke={strokeColor}
                    strokeWidth={isCableSelected ? 3.2 : isError ? 3 : 2.4}
                    strokeDasharray={spec.dashed ? '7 3.5' : undefined}
                    strokeLinejoin="round"
                    className={isViolation ? 'animate-cable-violation' : undefined}
                  />

                  {/* Per-segment distance tags */}
                  {metrics.segments.map((seg, idx) =>
                    seg.lengthM >= 0.4 ? (
                      <g key={idx} transform={`translate(${seg.mid.x}, ${seg.mid.y})`}>
                        <rect
                          x={-23}
                          y={-8}
                          width={46}
                          height={15}
                          rx={3}
                          fill={isError ? '#FEF2F2' : '#FFFFFF'}
                          fillOpacity={0.96}
                          stroke={strokeColor}
                          strokeWidth={1}
                        />
                        <text
                          x={0}
                          y={2.5}
                          textAnchor="middle"
                          fill={isError ? '#B91C1C' : '#0F172A'}
                          fontSize="8.5"
                          fontWeight="600"
                          fontFamily="JetBrains Mono, monospace"
                        >
                          {seg.lengthM.toFixed(1)}m
                        </text>
                      </g>
                    ) : null
                  )}

                  {/* Explicit Normative Warning Banner on Canvas */}
                  {!hideHints && evalRes.primaryWarningText && anchorSeg && (
                    <g
                      transform={`translate(${anchorSeg.mid.x}, ${
                        anchorSeg.mid.y - 21
                      })`}
                      className={
                        evalRes.isPermanentLinkViolation
                          ? 'animate-cable-violation'
                          : undefined
                      }
                    >
                      <rect
                        x={-Math.min(145, evalRes.primaryWarningText.length * 3.1 + 16)}
                        y={-9}
                        width={Math.min(290, evalRes.primaryWarningText.length * 6.2 + 32)}
                        height={17}
                        rx={3}
                        fill={isError ? '#DC2626' : '#D97706'}
                        stroke="#FFFFFF"
                        strokeWidth={0.9}
                      />
                      <text
                        x={0}
                        y={2.5}
                        textAnchor="middle"
                        fill="#FFFFFF"
                        fontSize="8.5"
                        fontWeight="600"
                        fontFamily="DM Sans, sans-serif"
                      >
                        {isError ? '⚠ ' : '▲ '}
                        {evalRes.primaryWarningText}
                      </text>
                    </g>
                  )}

                  {/* Amber Warning Halo if non-critical attenuation warning */}
                  {isWarning && !isError && (
                    <polyline
                      points={pointsStr}
                      fill="none"
                      stroke="#F59E0B"
                      strokeOpacity={0.28}
                      strokeWidth={6}
                      strokeLinejoin="round"
                      pointerEvents="none"
                    />
                  )}
                </g>
              );
            })}

            {/* Etiqueta de cada patinillo: cuántos cables suben o bajan por él en esta planta */}
            {floorCount > 1 &&
              floorElements
                .filter((el) => el.type === 'riser')
                .map((riser) => {
                  const through = cables.filter((c) => {
                    if (c.viaRiserId !== riser.id) return false;
                    const from = elementMap.get(c.fromId);
                    const to = elementMap.get(c.toId);
                    if (!from || !to) return false;
                    const lo = Math.min(elementFloor(from), elementFloor(to));
                    const hi = Math.max(elementFloor(from), elementFloor(to));
                    return lo !== hi && activeFloor >= lo && activeFloor <= hi;
                  }).length;
                  const h = riser.floorHeightM ?? DEFAULT_FLOOR_HEIGHT_M;
                  const text = `↕ ${through} cable${through === 1 ? '' : 's'} · ${h.toFixed(1)} m/planta`;
                  return (
                    <g
                      key={`riser-badge-${riser.id}`}
                      transform={`translate(${riser.x}, ${riser.y - riser.height / 2 - 14})`}
                      pointerEvents="none"
                    >
                      <rect
                        x={-text.length * 2.6 - 6}
                        y={-8}
                        width={text.length * 5.2 + 12}
                        height={15}
                        rx={3}
                        fill="#312E81"
                        stroke="#FFFFFF"
                        strokeWidth={0.9}
                      />
                      <text
                        x={0}
                        y={2.5}
                        textAnchor="middle"
                        fill="#EEF2FF"
                        fontSize="8.5"
                        fontWeight="600"
                        fontFamily="JetBrains Mono, monospace"
                      >
                        {text}
                      </text>
                    </g>
                  );
                })}

            {/* Live Orthogonal Canaleta Draft Preview */}
            {toolMode === 'tray_draw' && draftTrayMetrics && draftTrayPoints.length > 0 && (
              <g pointerEvents="none">
                {(() => {
                  const previewPts = liveTrayTarget
                    ? [...draftTrayPoints, liveTrayTarget]
                    : draftTrayPoints;
                  const ptsStr = previewPts.map((p) => `${p.x},${p.y}`).join(' ');
                  return (
                    <>
                      <polyline
                        points={ptsStr}
                        fill="none"
                        stroke="#D97706"
                        strokeWidth={22}
                        strokeOpacity={0.22}
                        strokeLinejoin="miter"
                      />
                      <polyline
                        points={ptsStr}
                        fill="none"
                        stroke="#D97706"
                        strokeWidth={2.5}
                        strokeDasharray="6 3"
                        strokeLinejoin="miter"
                      />
                      {previewPts.map((pt, idx) => (
                        <circle
                          key={idx}
                          cx={pt.x}
                          cy={pt.y}
                          r={4}
                          fill="#FFFFFF"
                          stroke="#D97706"
                          strokeWidth={2}
                        />
                      ))}
                      {draftTrayMetrics.segments.map((seg, idx) =>
                        seg.lengthM >= 0.25 ? (
                          <g key={idx} transform={`translate(${seg.mid.x}, ${seg.mid.y - 14})`}>
                            <rect
                              x={-25}
                              y={-9}
                              width={50}
                              height={16}
                              rx={3}
                              fill="#0F172A"
                              stroke="#F59E0B"
                              strokeWidth={1}
                            />
                            <text
                              x={0}
                              y={2}
                              textAnchor="middle"
                              fill="#FDE68A"
                              fontSize="8.5"
                              fontWeight="600"
                              fontFamily="JetBrains Mono, monospace"
                            >
                              {seg.lengthM.toFixed(2)}m
                            </text>
                          </g>
                        ) : null
                      )}
                    </>
                  );
                })()}
              </g>
            )}

            {/* Tramo ya fijado hasta el patinillo (planta de origen) */}
            {toolMode === 'cable' &&
              cableDraft &&
              draftPreLegPoints &&
              activeFloor === cableDraft.fromFloor && (
                <polyline
                  points={draftPreLegPoints.map((p) => `${p.x},${p.y}`).join(' ')}
                  fill="none"
                  stroke={activeSpec.stroke}
                  strokeWidth={2.6}
                  strokeDasharray="6 3"
                  strokeLinejoin="round"
                  pointerEvents="none"
                />
              )}

            {/* Live Routed Cable Draft Preview */}
            {toolMode === 'cable' &&
              liveCablePreviewPoints &&
              liveCableMetrics && (
                <g pointerEvents="none">
                  <polyline
                    points={liveCablePreviewPoints.map((p) => `${p.x},${p.y}`).join(' ')}
                    fill="none"
                    stroke={
                      !activeSpec.isFiber && liveCableMetrics.totalM > 90
                        ? '#DC2626'
                        : activeSpec.stroke
                    }
                    strokeWidth={2.6}
                    strokeDasharray="6 3"
                    strokeLinejoin="round"
                  />
                  {liveCableMetrics.segments.map((seg, idx) =>
                    seg.lengthM >= 0.25 ? (
                      <g key={idx} transform={`translate(${seg.mid.x}, ${seg.mid.y})`}>
                        <rect
                          x={-24}
                          y={-8}
                          width={48}
                          height={15}
                          rx={3}
                          fill="#0F172A"
                          stroke={activeSpec.stroke}
                          strokeWidth={1}
                        />
                        <text
                          x={0}
                          y={2.5}
                          textAnchor="middle"
                          fill="#F8FAFC"
                          fontSize="8.5"
                          fontWeight="600"
                          fontFamily="JetBrains Mono, monospace"
                        >
                          {seg.lengthM.toFixed(1)}m
                        </text>
                      </g>
                    ) : null
                  )}
                </g>
              )}

            {/* Active Network Elements */}
            {sortedElements
              .filter((el) => el.type !== 'wall' && el.type !== 'tray')
              .map((el) => {
                const isSelected = el.id === selectedId;
                const isCableSource = el.id === cableDraft?.fromId;
                const def = getPaletteDef(el.type);
                const hw = el.width / 2;
                const hh = el.height / 2;

                return (
                  <g
                    key={el.id}
                    transform={`translate(${el.x}, ${el.y}) rotate(${el.rotation})`}
                    onPointerDown={(e) => handleElementPointerDown(e, el)}
                    className={
                      toolMode === 'cable' && def.canCable
                        ? 'cursor-crosshair'
                        : 'cursor-move'
                    }
                  >
                    <CanvasElementSymbol
                      element={el}
                      isSelected={isSelected}
                      isCableSource={isCableSource}
                    />

                    {(() => {
                      const tag = tagOf(el);
                      if (!tag) return null;
                      const w = tag.length * 5.3 + 12;
                      return (
                        <g
                          transform={`rotate(${-el.rotation}) translate(0, ${-Math.max(hw, hh) - 13})`}
                          pointerEvents="none"
                          data-tia606={tag}
                        >
                          <rect x={-w / 2} y={-8} width={w} height={14} rx={3} fill="#6D28D9" />
                          <text
                            x={0}
                            y={2}
                            textAnchor="middle"
                            fill="#FFFFFF"
                            fontSize="8.5"
                            fontWeight="700"
                            fontFamily="JetBrains Mono, monospace"
                          >
                            {tag}
                          </text>
                        </g>
                      );
                    })()}

                    {isSelected && (
                      <g pointerEvents="none">
                        <rect
                          x={-hw - 5}
                          y={-hh - 5}
                          width={el.width + 10}
                          height={el.height + 10}
                          fill="none"
                          stroke="#0284C7"
                          strokeWidth={1.25}
                          strokeDasharray="4 2"
                        />
                        {[
                          [-hw - 5, -hh - 5],
                          [hw + 5, -hh - 5],
                          [-hw - 5, hh + 5],
                          [hw + 5, hh + 5],
                        ].map(([gx, gy], idx) => (
                          <rect
                            key={idx}
                            x={gx - 2.5}
                            y={gy - 2.5}
                            width={5}
                            height={5}
                            fill="#FFFFFF"
                            stroke="#0284C7"
                            strokeWidth={1.25}
                          />
                        ))}
                      </g>
                    )}
                  </g>
                );
              })}

            {/* Tiradores de edición: canaleta seleccionada y puntos de paso del cable */}
            {toolMode === 'select' &&
              (() => {
                const tp = trayPaths.find((t) => t.id === selectedTrayId);
                if (!tp || tp.points.length < 2) return null;
                const hs = 5 / Math.max(zoom, 0.3);
                const last = tp.points.length - 1;
                return (
                  <g data-edit-handles="tray">
                    {tp.points.slice(0, -1).map((a, k) => {
                      const b = tp.points[k + 1];
                      const horizontal = a.y === b.y;
                      const len = Math.hypot(b.x - a.x, b.y - a.y);
                      if (len < hs * 6) return null;
                      const mx = (a.x + b.x) / 2;
                      const my = (a.y + b.y) / 2;
                      return (
                        <g
                          key={`seg-${k}`}
                          transform={`translate(${mx}, ${my})`}
                          onPointerDown={(e) => startTrayDrag(e, tp, 'traySeg', k)}
                          style={{ cursor: horizontal ? 'ns-resize' : 'ew-resize' }}
                          data-tray-seg={k}
                        >
                          <circle r={hs * 2.2} fill="transparent" />
                          <rect
                            x={horizontal ? -hs * 1.6 : -hs * 0.7}
                            y={horizontal ? -hs * 0.7 : -hs * 1.6}
                            width={horizontal ? hs * 3.2 : hs * 1.4}
                            height={horizontal ? hs * 1.4 : hs * 3.2}
                            rx={hs * 0.5}
                            fill="#0284C7"
                            stroke="#FFFFFF"
                            strokeWidth={hs * 0.3}
                          />
                        </g>
                      );
                    })}
                    {[0, last].map((i) => {
                      const j = i === 0 ? 1 : last - 1;
                      const horizontal = tp.points[i].y === tp.points[j].y;
                      return (
                        <g
                          key={`end-${i}`}
                          transform={`translate(${tp.points[i].x}, ${tp.points[i].y})`}
                          onPointerDown={(e) => startTrayDrag(e, tp, 'trayEnd', i)}
                          style={{ cursor: horizontal ? 'ew-resize' : 'ns-resize' }}
                          data-tray-end={i}
                        >
                          <circle r={hs * 2.2} fill="transparent" />
                          <rect
                            x={-hs}
                            y={-hs}
                            width={hs * 2}
                            height={hs * 2}
                            fill="#FFFFFF"
                            stroke="#0284C7"
                            strokeWidth={hs * 0.4}
                          />
                        </g>
                      );
                    })}
                  </g>
                );
              })()}

            {editableCable &&
              (() => {
                const hs = 5 / Math.max(zoom, 0.3);
                const { cab, field, points } = editableCable;
                return (
                  <g data-edit-handles="cable">
                    {points.map((p, i) => (
                      <g
                        key={i}
                        transform={`translate(${p.x}, ${p.y})`}
                        onPointerDown={(e) => startCableWpDrag(e, cab.id, field, i, points)}
                        onDoubleClick={(e) => e.stopPropagation()}
                        style={{ cursor: 'move' }}
                        data-cable-wp={i}
                      >
                        <circle r={hs * 2.2} fill="transparent" />
                        <circle r={hs * 1.1} fill="#FFFFFF" stroke="#0284C7" strokeWidth={hs * 0.45} />
                        <title>Arrastra para mover el punto de paso · doble clic para quitarlo</title>
                      </g>
                    ))}
                  </g>
                );
              })()}

            {/* Puntos de calibración del fondo */}
            {bgMode === 'calibrate' && calibPts.length > 0 && (
              <g pointerEvents="none" data-calibration="true">
                {calibPts.length === 2 && (
                  <line
                    x1={calibPts[0].x}
                    y1={calibPts[0].y}
                    x2={calibPts[1].x}
                    y2={calibPts[1].y}
                    stroke="#F59E0B"
                    strokeWidth={2 / Math.max(zoom, 0.3)}
                    strokeDasharray={`${6 / Math.max(zoom, 0.3)} ${4 / Math.max(zoom, 0.3)}`}
                  />
                )}
                {calibPts.map((p, i) => (
                  <g key={i} transform={`translate(${p.x}, ${p.y}) scale(${1 / Math.max(zoom, 0.3)})`}>
                    <circle r={6} fill="#F59E0B" stroke="#FFFFFF" strokeWidth={2} />
                    <text x={9} y={-8} fill="#B45309" fontSize="12" fontWeight="700">
                      {i === 0 ? 'A' : 'B'}
                    </text>
                  </g>
                ))}
              </g>
            )}

            {/* Magnetic Snap Indicator */}
            {toolMode === 'cable' && activeTraySnap && (
              <g
                transform={`translate(${activeTraySnap.point.x}, ${activeTraySnap.point.y})`}
                pointerEvents="none"
              >
                <circle
                  r={9}
                  fill="#10B981"
                  fillOpacity={0.22}
                  stroke="#059669"
                  strokeWidth={1.75}
                />
                <circle r={3} fill="#059669" />
                <g transform="translate(0, -18)">
                  <rect x={-54} y={-9} width={108} height={16} rx={3} fill="#065F46" />
                  <text
                    x={0}
                    y={2}
                    textAnchor="middle"
                    fill="#ECFDF5"
                    fontSize="8.5"
                    fontWeight="600"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    Snap · {activeTraySnap.trayCode}
                  </text>
                </g>
              </g>
            )}

            {/* Drag-and-Drop Ghost Preview */}
            {dropPreview && (
              <g
                transform={`translate(${dropPreview.x}, ${dropPreview.y})`}
                pointerEvents="none"
                opacity={0.75}
              >
                {(() => {
                  const def = getPaletteDef(dropPreview.type);
                  return (
                    <>
                      <rect
                        x={-def.defaultWidth / 2}
                        y={-def.defaultHeight / 2}
                        width={def.defaultWidth}
                        height={def.defaultHeight}
                        rx={3}
                        fill="#0284C7"
                        fillOpacity={0.14}
                        stroke="#0284C7"
                        strokeWidth={1.5}
                        strokeDasharray="4 3"
                      />
                      <text
                        x={0}
                        y={-def.defaultHeight / 2 - 8}
                        textAnchor="middle"
                        fill="#0369A1"
                        fontSize="10"
                        fontWeight="600"
                        fontFamily="JetBrains Mono, monospace"
                      >
                        {def.shortLabel} ({pxToMeters(dropPreview.x).toFixed(2)}m,{' '}
                        {pxToMeters(dropPreview.y).toFixed(2)}m)
                      </text>
                    </>
                  );
                })()}
              </g>
            )}
          </g>
        </svg>

        {/* Empty Canvas Helper Overlay */}
        {floorElements.filter((el) => el.type !== 'riser').length === 0 &&
          trayPaths.length === 0 && (
          <div className="absolute inset-0 pointer-events-none flex items-center justify-center p-6">
            <div className="bg-white/95 border border-slate-300 rounded-lg px-6 py-5 max-w-md text-center shadow-sm">
              <h3 className="font-display font-semibold text-sm text-slate-900 mb-1">
                {floorCount > 1 ? `${floorLabel(activeFloor)} vacía` : 'Plano de planta vacío'}
              </h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                Arrastra un <strong>Rack MDF/IDF</strong> y{' '}
                <strong>Puestos de Trabajo</strong> desde la izquierda, dibuja{' '}
                <strong>Canaletas 90°</strong> y traza los cables de red.
              </p>
            </div>
          </div>
        )}

        {/* Selector de plantas (de arriba abajo, como un edificio) */}
        {floorCount === 1 ? (
          <button
            id="netcad-floors"
            type="button"
            onClick={onAddFloor}
            title="Añadir una planta encima (edificio de varias plantas)"
            aria-label="Añadir planta"
            className="absolute bottom-3 right-3 z-20 bg-slate-900/92 border border-slate-700/80 rounded-md shadow-sm px-2.5 py-1.5 text-xs text-slate-200 hover:text-white hover:bg-slate-800 flex items-center gap-1.5 cursor-pointer"
          >
            <Building2 className="w-3.5 h-3.5 text-sky-400" aria-hidden="true" />
            <Plus className="w-3 h-3" aria-hidden="true" />
            <span>Planta</span>
          </button>
        ) : (
        <div
          id="netcad-floors"
          className="absolute bottom-3 right-3 z-20 bg-slate-900/92 border border-slate-700/80 rounded-md shadow-sm p-1 flex flex-col gap-0.5 text-xs"
          role="group"
          aria-label="Plantas del edificio"
        >
          <div className="flex items-center gap-1.5 px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-slate-400">
            <Building2 className="w-3 h-3" aria-hidden="true" />
            <span>Plantas</span>
          </div>
          {Array.from({ length: floorCount }, (_, i) => floorCount - 1 - i).map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => onChangeFloor(f)}
              aria-pressed={f === activeFloor}
              title={`Ver ${floorLabel(f)}`}
              className={`px-2.5 py-1 rounded text-left font-medium whitespace-nowrap transition-colors cursor-pointer ${
                f === activeFloor
                  ? 'bg-sky-600 text-white'
                  : 'text-slate-300 hover:text-white hover:bg-slate-800'
              }`}
            >
              <span className="font-mono">{floorShortLabel(f)}</span>
              <span className="ml-1.5">{floorLabel(f)}</span>
            </button>
          ))}
          <div className="flex items-center gap-0.5 pt-0.5 border-t border-slate-800 mt-0.5">
            <button
              type="button"
              onClick={onAddFloor}
              disabled={floorCount >= 6}
              title="Añadir una planta encima"
              aria-label="Añadir planta"
              className="flex-1 p-1 rounded text-slate-300 hover:text-white hover:bg-slate-800 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer flex items-center justify-center"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={onRemoveTopFloor}
              disabled={!canRemoveTopFloor}
              title={
                canRemoveTopFloor
                  ? 'Quitar la planta superior (está vacía)'
                  : 'Solo se puede quitar la planta superior si está vacía'
              }
              aria-label="Quitar planta superior"
              className="flex-1 p-1 rounded text-slate-300 hover:text-white hover:bg-slate-800 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer flex items-center justify-center"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
        )}

        {/* Educational Hover Tooltip for Cables & TIA-568 Alerts */}
        {!hideHints && hoveredCableTooltip && hoveredCableTooltip.evaluation.issues.length > 0 && (
          <div className="absolute top-9 right-4 max-w-sm bg-slate-900/95 border border-slate-700 rounded-md p-3 shadow-lg pointer-events-none z-20 space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-xs font-mono">
              <span className="text-slate-200 font-semibold">
                {hoveredCableTooltip.code}
              </span>
              <span className="text-slate-400">
                Canal: {hoveredCableTooltip.evaluation.channelM.toFixed(1)} m
              </span>
            </div>
            {hoveredCableTooltip.evaluation.issues.map((issue) => (
              <div key={issue.id} className="space-y-0.5 pt-1 border-t border-slate-800">
                <div
                  className={`text-xs font-semibold flex items-center gap-1.5 ${
                    issue.severity === 'error' ? 'text-red-400' : 'text-amber-400'
                  }`}
                >
                  {issue.severity === 'error' ? (
                    <AlertOctagon className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span>{issue.title}</span>
                </div>
                <p className="text-[11px] text-slate-300 leading-relaxed">
                  {issue.description}
                </p>
              </div>
            ))}
          </div>
        )}

        {/* Panel del plano de fondo */}
        {bgPanelOpen && (
          <div
            id="netcad-bg-panel"
            role="region"
            aria-label="Plano de fondo"
            className="absolute top-8 right-4 z-30 w-72 bg-slate-900/95 border border-slate-700 rounded-md shadow-lg p-3 space-y-2.5 text-xs text-slate-200"
          >
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-100">Plano de fondo · {floorLabel(activeFloor)}</span>
              <button
                type="button"
                onClick={() => {
                  setBgPanelOpen(false);
                  setBgMode('none');
                }}
                className="p-1 rounded hover:bg-slate-800 text-slate-400 cursor-pointer"
                aria-label="Cerrar el panel del plano de fondo"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <input
              ref={bgFileRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              className="hidden"
              aria-label="Elegir la imagen del plano"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (!file) return;
                try {
                  setBgError(null);
                  const origin = background ? { x: background.x, y: background.y } : { x: 0, y: 0 };
                  const bg = await readBackgroundFile(file, origin);
                  onSetBackground(bg);
                  setCalibPts([]);
                  setBgMode('calibrate');
                } catch (err) {
                  setBgError(err instanceof Error ? err.message : 'No se pudo cargar la imagen.');
                }
              }}
            />
            {!background ? (
              <>
                <p className="text-slate-400 leading-relaxed">
                  Carga una foto o captura del plano del edificio (PNG, JPG o WebP) y dibuja encima.
                  Después marca una medida conocida para ajustar la escala.
                </p>
                <button
                  type="button"
                  onClick={() => bgFileRef.current?.click()}
                  className="w-full px-3 py-1.5 font-medium text-amber-950 bg-amber-400 hover:bg-amber-300 rounded cursor-pointer"
                >
                  Cargar imagen…
                </button>
              </>
            ) : (
              <>
                <div className="text-slate-400 truncate" title={background.name}>
                  {background.name} · {pxToMeters(background.width).toFixed(1)} ×{' '}
                  {pxToMeters(background.height).toFixed(1)} m
                </div>
                <div>
                  <label htmlFor="bg-opacity" className="flex justify-between text-slate-400 mb-1">
                    <span>Opacidad</span>
                    <span className="font-mono">{Math.round(background.opacity * 100)} %</span>
                  </label>
                  <input
                    id="bg-opacity"
                    type="range"
                    min={10}
                    max={100}
                    step={5}
                    value={Math.round(background.opacity * 100)}
                    onChange={(e) =>
                      onSetBackground({ ...background, opacity: Number(e.target.value) / 100 })
                    }
                    className="w-full accent-amber-400"
                  />
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    aria-pressed={bgMode === 'calibrate'}
                    onClick={() => {
                      setCalibPts([]);
                      setBgMode((m) => (m === 'calibrate' ? 'none' : 'calibrate'));
                    }}
                    className={`px-2 py-1.5 rounded border cursor-pointer ${
                      bgMode === 'calibrate'
                        ? 'bg-amber-400 text-amber-950 border-amber-300'
                        : 'bg-slate-800 border-slate-700 hover:bg-slate-700'
                    }`}
                  >
                    Calibrar escala
                  </button>
                  <button
                    type="button"
                    aria-pressed={bgMode === 'move'}
                    onClick={() => setBgMode((m) => (m === 'move' ? 'none' : 'move'))}
                    className={`px-2 py-1.5 rounded border cursor-pointer ${
                      bgMode === 'move'
                        ? 'bg-amber-400 text-amber-950 border-amber-300'
                        : 'bg-slate-800 border-slate-700 hover:bg-slate-700'
                    }`}
                  >
                    Mover fondo
                  </button>
                </div>

                {bgMode === 'calibrate' && (
                  <div className="bg-slate-950 border border-amber-500/40 rounded p-2 space-y-1.5" role="status">
                    {calibPts.length < 2 ? (
                      <p className="text-amber-200 leading-relaxed">
                        Haz clic en el plano sobre los dos extremos de una medida que conozcas (una
                        pared, una puerta): punto {calibPts.length === 0 ? 'A' : 'B'}.
                      </p>
                    ) : (
                      <form
                        className="space-y-1.5"
                        onSubmit={(e) => {
                          e.preventDefault();
                          const m = parseFloat(calibM.replace(',', '.'));
                          if (!(m > 0)) return;
                          onSetBackground(calibrateBackground(background, calibPts[0], calibPts[1], m));
                          setCalibPts([]);
                          setBgMode('none');
                        }}
                      >
                        <label htmlFor="bg-calib-m" className="block text-amber-200">
                          ¿Cuántos metros hay de A a B? (ahora mide{' '}
                          {pxToMeters(
                            Math.hypot(calibPts[1].x - calibPts[0].x, calibPts[1].y - calibPts[0].y)
                          ).toFixed(2)}{' '}
                          m)
                        </label>
                        <div className="flex gap-1.5">
                          <input
                            id="bg-calib-m"
                            type="text"
                            inputMode="decimal"
                            value={calibM}
                            onChange={(e) => setCalibM(e.target.value)}
                            placeholder="p. ej. 12,5"
                            className="flex-1 min-w-0 bg-slate-900 border border-slate-700 rounded px-2 py-1 font-mono focus:outline-none focus:border-amber-400"
                          />
                          <button
                            type="submit"
                            className="px-2.5 py-1 font-medium text-amber-950 bg-amber-400 hover:bg-amber-300 rounded cursor-pointer"
                          >
                            Aplicar
                          </button>
                        </div>
                      </form>
                    )}
                  </div>
                )}
                {bgMode === 'move' && (
                  <p className="text-amber-200 leading-relaxed" role="status">
                    Arrastra en el plano para colocar la imagen. Vuelve a pulsar «Mover fondo» al
                    terminar.
                  </p>
                )}

                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => bgFileRef.current?.click()}
                    className="px-2 py-1.5 rounded border bg-slate-800 border-slate-700 hover:bg-slate-700 cursor-pointer"
                  >
                    Cambiar imagen
                  </button>
                  <button
                    type="button"
                    onClick={() => onSetBackground(null)}
                    className="px-2 py-1.5 rounded border bg-red-950/60 border-red-900/70 text-red-200 hover:bg-red-900/70 cursor-pointer"
                  >
                    Quitar fondo
                  </button>
                </div>
              </>
            )}
            {bgError && <p className="text-red-300">{bgError}</p>}
            {backgroundNotSaved && background && (
              <p className="text-amber-300 leading-relaxed">
                La imagen no cabe en el almacenamiento del navegador: se verá hasta que recargues.
                Exporta el proyecto a JSON para conservarla.
              </p>
            )}
            <p className="text-[11px] text-slate-500 leading-relaxed">
              El fondo se guarda en este navegador y en el JSON exportado, no en el enlace para
              compartir.
            </p>
          </div>
        )}

        {/* Leyenda del mapa de distancias */}
        {distanceField && (
          <div
            id="netcad-distance-legend"
            className="absolute bottom-14 left-9 z-20 max-w-[16rem] bg-slate-900/92 border border-slate-700/80 rounded-md shadow-sm px-3 py-2 text-xs text-slate-200 space-y-1.5 pointer-events-none"
          >
            <div className="font-semibold text-slate-100">
              Distancia al armario{floorCount > 1 ? ` · ${floorLabel(activeFloor)}` : ''}
            </div>
            {distanceField.mode === 'none' ? (
              <p className="text-amber-300 leading-relaxed">
                Esta planta no tiene armario: no hay desde dónde medir. El cableado horizontal
                termina en un armario de la misma planta.
              </p>
            ) : (
              <>
                <div className="flex items-center gap-3 font-mono tabular-nums">
                  {(
                    [
                      ['ok', '≤ 55 m'],
                      ['limit', '≤ 90 m'],
                      ['over', '> 90 m'],
                    ] as const
                  ).map(([band, label]) => (
                    <span key={band} className="flex items-center gap-1.5">
                      <span
                        className="w-3 h-3 rounded-sm"
                        style={{ backgroundColor: DISTANCE_COLORS[band], opacity: 0.75 }}
                      />
                      {label}
                    </span>
                  ))}
                </div>
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  {distanceField.mode === 'tray'
                    ? 'Desde el armario más cercano, por canaleta.'
                    : 'Sin canaletas: en ángulo recto desde el armario.'}{' '}
                  Verde: Cat6 a 10 Gbps. Ámbar: hasta 90 m. Mueve el armario y compara.
                </p>
              </>
            )}
          </div>
        )}

        {/* Bottom-Left Live Coordinate & Real-Time Path Distance HUD */}
        <div className="absolute bottom-3 left-9 flex items-center gap-2 pointer-events-none">
          <div className="bg-slate-900/92 text-slate-200 border border-slate-700/80 rounded-md px-3 py-1.5 flex items-center gap-2.5 text-xs font-mono tabular-nums shadow-sm">
            <Crosshair className="w-3.5 h-3.5 text-sky-400 shrink-0" />
            {cursorWorld ? (
              <span>
                X: {pxToMeters(cursorWorld.x).toFixed(2)} m · Y:{' '}
                {pxToMeters(cursorWorld.y).toFixed(2)} m
                {cursorDistance && (
                  <span
                    className={
                      distanceBand(cursorDistance.m) === 'over'
                        ? 'text-red-400 font-semibold'
                        : distanceBand(cursorDistance.m) === 'limit'
                        ? 'text-amber-300'
                        : 'text-emerald-300'
                    }
                  >
                    {' '}
                    · {cursorDistance.m.toFixed(1)} m a {cursorDistance.rackCode}
                  </span>
                )}
              </span>
            ) : (
              <span className="text-slate-400">1 celda = 1.00 m</span>
            )}
          </div>

          {toolMode === 'tray_draw' && (
            <div className="bg-amber-950/95 text-amber-100 border border-amber-700/80 rounded-md px-3 py-1.5 text-xs font-mono tabular-nums shadow-sm">
              {draftTrayPoints.length === 0
                ? 'Canaleta 90°: Clic para iniciar tramo'
                : `Total canaleta: ${(draftTrayMetrics?.totalM ?? 0).toFixed(2)} m · Doble clic o Enter`}
            </div>
          )}

          {toolMode === 'cable' && (
            <div className="bg-slate-900/95 text-slate-100 border border-slate-700 rounded-md px-3 py-1.5 text-xs font-mono tabular-nums shadow-sm flex items-center gap-2">
              <span
                className="w-2 h-2 rounded-full shrink-0"
                style={{ backgroundColor: activeSpec.stroke }}
              />
              {liveCableMetrics ? (
                <span
                  className={
                    !activeSpec.isFiber && liveCableMetrics.totalM > 90
                      ? 'text-red-400 font-semibold'
                      : undefined
                  }
                >
                  {activeSpec.shortLabel} ({activeTargetSpeed === '10G' ? '10G' : '1G'}):{' '}
                  {liveCableMetrics.totalM.toFixed(2)} m
                  {!activeSpec.isFiber && liveCableMetrics.totalM > 90
                    ? ' · ¡SUPERA 90m!'
                    : activeTraySnap
                    ? ` · Snap ${activeTraySnap.trayCode}`
                    : ''}
                  {draftRiser
                    ? ` · Por ${draftRiser.code}: cambia de planta y elige el destino`
                    : floorCount > 1
                    ? ' · Para otra planta, pasa por el patinillo'
                    : ''}
                </span>
              ) : (
                <span>
                  {activeSpec.shortLabel} ({activeTargetSpeed === '10G' ? '10G' : '1G'}): Clic
                  en origen
                </span>
              )}
            </div>
          )}
        </div>
      </div>
    </main>
  );
};
