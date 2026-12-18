import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EyeOff, Flag } from 'lucide-react';
import { AuditModal } from './components/AuditModal';
import { BomModal } from './components/BomModal';
import { ConfirmModal } from './components/ConfirmModal';
import { FloorPlanCanvas } from './components/FloorPlanCanvas';
import { GuideModal } from './components/GuideModal';
import { HeaderBar } from './components/HeaderBar';
import { PaletteSidebar } from './components/PaletteSidebar';
import { PropertiesPanel } from './components/PropertiesPanel';
import { getScenarioById } from './data/scenarios';
import {
  CableCategory,
  CableLink,
  CanvasElement,
  elementFloor,
  ElementType,
  getPaletteDef,
  MAX_FLOORS,
  INITIAL_CABLES,
  INITIAL_ELEMENTS,
  INITIAL_TRAY_PATHS,
  isOnFloor,
  Point,
  ScenarioId,
  snapValue,
  TargetSpeed,
  ToolMode,
  TrayPath,
} from './types/cabling';
import {
  BomPriceKey,
  computeBom,
  DEFAULT_UNIT_PRICES,
  UnitPriceCatalog,
} from './utils/bom';
import {
  AuditIssue,
  evaluateCableTia568,
  getAllTraySegments,
  NetworkAuditReport,
  riserOf,
  runNetworkAudit,
} from './utils/pathing';
import { routeViaTrays } from './utils/distanceMap';
import { buildReportHtml } from './utils/report';
import {
  FloorBackground,
  FloorBackgrounds,
  loadBackgrounds,
  sanitizeBackgrounds,
  saveBackgrounds,
} from './utils/background';
import {
  readMapFromCurrentUrl,
  syncMapToBrowserUrl,
} from './utils/shareMap';

const STORAGE_KEY = 'netcad_structured_cabling_v4';

interface WorkspaceSnapshot {
  elements: CanvasElement[];
  trayPaths: TrayPath[];
  cables: CableLink[];
}

interface SavedWorkspace extends WorkspaceSnapshot {
  scenarioId: ScenarioId;
  floorCount?: number;
}

/** Plantas necesarias: las guardadas o, como mínimo, hasta la planta más alta usada. */
function resolveFloorCount(
  saved: number | undefined,
  elements: CanvasElement[],
  trayPaths: TrayPath[]
): number {
  const used =
    Math.max(
      0,
      ...elements.map((e) => elementFloor(e)),
      ...trayPaths.map((t) => t.floor ?? 0)
    ) + 1;
  const requested = typeof saved === 'number' && Number.isFinite(saved) ? Math.round(saved) : 1;
  return Math.min(MAX_FLOORS, Math.max(1, requested, used));
}

const MAX_HISTORY = 40;

/**
 * Loads initial workspace from `?map=base64...` URL query parameter if present,
 * falling back to localStorage, and finally to the default demo floor plan.
 */
function loadInitialWorkspace(): SavedWorkspace & {
  initialPan: { x: number; y: number };
  initialZoom: number;
} {
  const fromUrl = readMapFromCurrentUrl();
  if (fromUrl) {
    const sc = getScenarioById(fromUrl.scenarioId ?? 'demo');
    return {
      scenarioId: fromUrl.scenarioId ?? 'demo',
      floorCount: fromUrl.floorCount ?? sc.floorCount,
      elements: fromUrl.elements,
      trayPaths: fromUrl.trayPaths,
      cables: fromUrl.cables,
      initialPan: sc.initialPan,
      initialZoom: sc.initialZoom,
    };
  }

  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<SavedWorkspace>;
      if (
        Array.isArray(parsed.elements) &&
        Array.isArray(parsed.trayPaths) &&
        Array.isArray(parsed.cables)
      ) {
        const sc = getScenarioById(parsed.scenarioId ?? 'demo');
        return {
          scenarioId: parsed.scenarioId ?? 'demo',
          floorCount: parsed.floorCount,
          elements: parsed.elements,
          trayPaths: parsed.trayPaths,
          cables: parsed.cables,
          initialPan: sc.initialPan,
          initialZoom: sc.initialZoom,
        };
      }
    }
  } catch {
    // Fallback to default architectural demo
  }

  return {
    scenarioId: 'demo',
    elements: INITIAL_ELEMENTS,
    trayPaths: INITIAL_TRAY_PATHS,
    cables: INITIAL_CABLES,
    initialPan: { x: 40, y: 40 },
    initialZoom: 1,
  };
}

function nextElementCode(elements: CanvasElement[], type: ElementType): string {
  const def = getPaletteDef(type);
  const existing = elements.filter((el) => el.type === type);
  let num = existing.length + 1;
  const usedCodes = new Set(elements.map((e) => e.code));
  while (usedCodes.has(`${def.prefix}-${String(num).padStart(2, '0')}`)) {
    num += 1;
  }
  return `${def.prefix}-${String(num).padStart(2, '0')}`;
}

function nextTrayCode(trayPaths: TrayPath[], elements: CanvasElement[]): string {
  const used = new Set([
    ...trayPaths.map((t) => t.code),
    ...elements.map((e) => e.code),
  ]);
  let num = trayPaths.length + 1;
  while (used.has(`CAN-${String(num).padStart(2, '0')}`)) {
    num += 1;
  }
  return `CAN-${String(num).padStart(2, '0')}`;
}

export default function App() {
  const initial = useMemo(() => loadInitialWorkspace(), []);

  const [activeScenarioId, setActiveScenarioId] = useState<ScenarioId>(
    initial.scenarioId
  );
  const [elements, setElements] = useState<CanvasElement[]>(initial.elements);
  const [trayPaths, setTrayPaths] = useState<TrayPath[]>(initial.trayPaths);
  const [cables, setCables] = useState<CableLink[]>(initial.cables);
  const [floorCount, setFloorCount] = useState<number>(() =>
    resolveFloorCount(initial.floorCount, initial.elements, initial.trayPaths)
  );
  const [activeFloor, setActiveFloor] = useState(0);

  // Si se deshace o se importa un plano con más plantas, el edificio crece para mostrarlas
  useEffect(() => {
    setFloorCount((prev) => resolveFloorCount(prev, elements, trayPaths));
  }, [elements, trayPaths]);

  useEffect(() => {
    if (activeFloor > floorCount - 1) setActiveFloor(floorCount - 1);
  }, [activeFloor, floorCount]);

  const [selectedId, setSelectedId] = useState<string | null>(
    initial.elements.find((e) => e.type === 'rack_mdf')?.id ?? null
  );
  const [selectedTrayId, setSelectedTrayId] = useState<string | null>(null);
  const [selectedCableId, setSelectedCableId] = useState<string | null>(null);

  const [toolMode, setToolMode] = useState<ToolMode>('select');
  const [activeCableCategory, setActiveCableCategory] =
    useState<CableCategory>('Cat6');
  const [activeTargetSpeed, setActiveTargetSpeed] =
    useState<TargetSpeed>('10G');
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [pan, setPan] = useState(initial.initialPan);
  const [zoom, setZoom] = useState(initial.initialZoom);

  const [auditReport, setAuditReport] = useState<NetworkAuditReport | null>(null);
  // Modo examen («sin pistas»): se activa en un reto o con ?examen=1 en el enlace
  const [examMode, setExamMode] = useState(
    () => typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('examen') === '1'
  );
  const [bomOpen, setBomOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [unitPrices, setUnitPrices] = useState<UnitPriceCatalog>(
    DEFAULT_UNIT_PRICES
  );

  // Undo / Redo history stack
  const [historyPast, setHistoryPast] = useState<WorkspaceSnapshot[]>([]);
  const [historyFuture, setHistoryFuture] = useState<WorkspaceSnapshot[]>([]);
  const currentSnapshotRef = useRef<WorkspaceSnapshot>({
    elements: initial.elements,
    trayPaths: initial.trayPaths,
    cables: initial.cables,
  });

  useEffect(() => {
    currentSnapshotRef.current = { elements, trayPaths, cables };
  }, [elements, trayPaths, cables]);

  const pushHistorySnapshot = useCallback(() => {
    const snap = currentSnapshotRef.current;
    setHistoryPast((prev) => [...prev.slice(-(MAX_HISTORY - 1)), snap]);
    setHistoryFuture([]);
  }, []);

  const handleUndo = useCallback(() => {
    setHistoryPast((prev) => {
      if (prev.length === 0) return prev;
      const target = prev[prev.length - 1];
      const current = currentSnapshotRef.current;
      setHistoryFuture((fut) => [current, ...fut.slice(0, MAX_HISTORY - 1)]);
      setElements(target.elements);
      setTrayPaths(target.trayPaths);
      setCables(target.cables);
      setSelectedId(null);
      setSelectedTrayId(null);
      setSelectedCableId(null);
      return prev.slice(0, -1);
    });
  }, []);

  const handleRedo = useCallback(() => {
    setHistoryFuture((fut) => {
      if (fut.length === 0) return fut;
      const [next, ...rest] = fut;
      const current = currentSnapshotRef.current;
      setHistoryPast((prev) => [...prev.slice(-(MAX_HISTORY - 1)), current]);
      setElements(next.elements);
      setTrayPaths(next.trayPaths);
      setCables(next.cables);
      setSelectedId(null);
      setSelectedTrayId(null);
      setSelectedCableId(null);
      return rest;
    });
  }, []);

  // Clean confirmation / notice modal state
  const [confirmState, setConfirmState] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    hideCancel?: boolean;
    variant: 'danger' | 'warning';
    onConfirm: () => void;
  } | null>(null);

  const activeScenario = useMemo(
    () => getScenarioById(activeScenarioId),
    [activeScenarioId]
  );

  // Live audit summary for HeaderBar counter and CTF verification
  const liveAuditSummary = useMemo(
    () => runNetworkAudit(elements, trayPaths, cables),
    [elements, trayPaths, cables]
  );

  // Live Bill of Materials & Budget summary
  const bomSummary = useMemo(
    () => computeBom(elements, trayPaths, cables, unitPrices),
    [elements, trayPaths, cables, unitPrices]
  );

  // Scenario / CTF evaluation when applicable
  const scenarioEvaluation = useMemo(() => {
    if (!activeScenario.evaluate) return null;
    return activeScenario.evaluate(elements, cables, liveAuditSummary, bomSummary);
  }, [activeScenario, bomSummary, cables, elements, liveAuditSummary]);

  // Planos de fondo por planta: aparte del dibujo (no van en el enlace ni en el historial)
  const [backgrounds, setBackgrounds] = useState<FloorBackgrounds>(() => loadBackgrounds());
  const [backgroundNotSaved, setBackgroundNotSaved] = useState(false);
  useEffect(() => {
    setBackgroundNotSaved(!saveBackgrounds(backgrounds));
  }, [backgrounds]);
  const handleSetBackground = useCallback((floor: number, bg: FloorBackground | null) => {
    setBackgrounds((prev) => {
      const next = { ...prev };
      if (bg) next[floor] = bg;
      else delete next[floor];
      return next;
    });
  }, []);

  // Persist workspace to localStorage and sync ?map=base64... in browser URL
  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          scenarioId: activeScenarioId,
          floorCount,
          elements,
          trayPaths,
          cables,
        })
      );
    } catch {
      // Ignore storage quota errors
    }

    const timer = window.setTimeout(() => {
      syncMapToBrowserUrl({
        v: floorCount > 1 ? 2 : 1,
        scenarioId: activeScenarioId,
        ...(floorCount > 1 ? { floorCount } : {}),
        elements,
        trayPaths,
        cables,
      });
    }, 350);

    return () => window.clearTimeout(timer);
  }, [activeScenarioId, cables, elements, floorCount, trayPaths]);

  const applyScenario = useCallback((id: ScenarioId) => {
    const sc = getScenarioById(id);
    setActiveScenarioId(sc.id);
    setElements(sc.elements);
    setTrayPaths(sc.trayPaths);
    setCables(sc.cables);
    setFloorCount(resolveFloorCount(sc.floorCount, sc.elements, sc.trayPaths));
    setActiveFloor(0);
    setHistoryPast([]);
    setHistoryFuture([]);
    setSelectedId(sc.elements.find((e) => e.type === 'rack_mdf')?.id ?? null);
    setSelectedTrayId(null);
    setSelectedCableId(null);
    setPan(sc.initialPan);
    setZoom(sc.initialZoom);
    setToolMode('select');
  }, []);

  const handleSelectScenario = useCallback(
    (id: ScenarioId) => {
      if (id === activeScenarioId) return;
      const target = getScenarioById(id);
      if (elements.length > 0 || cables.length > 0) {
        setConfirmState({
          title: `Cargar ${target.shortTitle}`,
          message:
            'Al cambiar de escenario se reemplazará el diseño actual del lienzo. Puedes copiar primero tu enlace compartido si deseas conservar el progreso actual.',
          confirmLabel: 'Cargar escenario',
          variant: 'warning',
          onConfirm: () => {
            applyScenario(id);
            setConfirmState(null);
          },
        });
      } else {
        applyScenario(id);
      }
    },
    [activeScenarioId, applyScenario, cables.length, elements.length]
  );

  const createElementAt = useCallback(
    (type: ElementType, x: number, y: number) => {
      pushHistorySnapshot();
      const def = getPaletteDef(type);
      const id = `el-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setElements((prev) => {
        const code = nextElementCode(prev, type);
        const newEl: CanvasElement = {
          id,
          type,
          code,
          name: `${def.shortLabel} ${code.split('-')[1] ?? ''}`.trim(),
          x: snapValue(x, snapEnabled),
          y: snapValue(y, snapEnabled),
          width: def.defaultWidth,
          height: def.defaultHeight,
          rotation: 0,
          ports: def.defaultPorts,
          rackUnits: def.defaultRackUnits,
          ...(type === 'riser' ? {} : { floor: activeFloor }),
        };
        return [...prev, newEl];
      });
      setSelectedCableId(null);
      setSelectedTrayId(null);
      setSelectedId(id);
      setToolMode('select');
    },
    [activeFloor, pushHistorySnapshot, snapEnabled]
  );

  const handleQuickAdd = useCallback(
    (type: ElementType) => {
      const offset = (elements.length % 5) * 20;
      const worldCenterX = (420 - pan.x) / zoom + offset;
      const worldCenterY = (280 - pan.y) / zoom + offset;
      createElementAt(type, worldCenterX, worldCenterY);
    },
    [createElementAt, elements.length, pan.x, pan.y, zoom]
  );

  const handleMoveElement = useCallback((id: string, x: number, y: number) => {
    setElements((prev) =>
      prev.map((el) => (el.id === id ? { ...el, x, y } : el))
    );
  }, []);

  const handleResizeElement = useCallback((id: string, width: number) => {
    setElements((prev) =>
      prev.map((el) => (el.id === id ? { ...el, width } : el))
    );
  }, []);

  const handleUpdateElement = useCallback(
    (id: string, patch: Partial<CanvasElement>) => {
      pushHistorySnapshot();
      setElements((prev) =>
        prev.map((el) => (el.id === id ? { ...el, ...patch } : el))
      );
    },
    [pushHistorySnapshot]
  );

  const handleDuplicateElement = useCallback(
    (id: string) => {
      pushHistorySnapshot();
      const newId = `el-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setElements((prev) => {
        const source = prev.find((e) => e.id === id);
        if (!source) return prev;
        const code = nextElementCode(prev, source.type);
        const copy: CanvasElement = {
          ...source,
          id: newId,
          code,
          name: `${source.name} (Copia)`,
          x: source.x + 40,
          y: source.y + 40,
        };
        return [...prev, copy];
      });
      setSelectedId(newId);
      setSelectedTrayId(null);
      setSelectedCableId(null);
    },
    [pushHistorySnapshot]
  );

  const handleDeleteElement = useCallback(
    (id: string) => {
      pushHistorySnapshot();
      setElements((prev) => prev.filter((el) => el.id !== id));
      setCables((prev) =>
        prev.filter(
          (cab) => cab.fromId !== id && cab.toId !== id && cab.viaRiserId !== id
        )
      );
      setSelectedId((prev) => (prev === id ? null : prev));
    },
    [pushHistorySnapshot]
  );

  const handleCreateTrayPath = useCallback(
    (points: Point[]) => {
      pushHistorySnapshot();
      const id = `tray-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setTrayPaths((prev) => {
        const code = nextTrayCode(prev, elements);
        const newTray: TrayPath = {
          id,
          code,
          name: `Canaleta ${code.split('-')[1] ?? ''}`.trim(),
          points,
          widthPx: 20,
          floor: activeFloor,
        };
        return [...prev, newTray];
      });
      setSelectedId(null);
      setSelectedCableId(null);
      setSelectedTrayId(id);
    },
    [activeFloor, elements, pushHistorySnapshot]
  );

  const handleUpdateTray = useCallback(
    (id: string, patch: Partial<TrayPath>) => {
      pushHistorySnapshot();
      setTrayPaths((prev) =>
        prev.map((tp) => (tp.id === id ? { ...tp, ...patch } : tp))
      );
    },
    [pushHistorySnapshot]
  );

  const handleDeleteTray = useCallback(
    (id: string) => {
      pushHistorySnapshot();
      setTrayPaths((prev) => prev.filter((tp) => tp.id !== id));
      setSelectedTrayId((prev) => (prev === id ? null : prev));
    },
    [pushHistorySnapshot]
  );

  const handleCreateCable = useCallback(
    (
      fromId: string,
      toId: string,
      waypoints: Point[],
      snappedToTrayIds: string[],
      riserLeg?: { riserId: string; waypointsAfter: Point[] }
    ) => {
      pushHistorySnapshot();
      const id = `cab-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const newLink: CableLink = {
        id,
        fromId,
        toId,
        category: activeCableCategory,
        targetSpeed: activeTargetSpeed,
        patchCordWaM: 3,
        patchCordTrM: 2,
        waypoints,
        snappedToTrayIds,
        ...(riserLeg
          ? { viaRiserId: riserLeg.riserId, waypointsAfter: riserLeg.waypointsAfter }
          : {}),
      };
      setCables((prev) => [...prev, newLink]);
      setSelectedId(null);
      setSelectedTrayId(null);
      setSelectedCableId(id);
    },
    [activeCableCategory, activeTargetSpeed, pushHistorySnapshot]
  );

  const handleUpdateCable = useCallback(
    (id: string, patch: Partial<CableLink>) => {
      pushHistorySnapshot();
      setCables((prev) =>
        prev.map((c) => (c.id === id ? { ...c, ...patch } : c))
      );
    },
    [pushHistorySnapshot]
  );

  /** Edición en vivo de vértices (el historial se guarda al empezar a arrastrar). */
  const handleSetTrayPoints = useCallback((id: string, points: Point[]) => {
    setTrayPaths((prev) => prev.map((tp) => (tp.id === id ? { ...tp, points } : tp)));
  }, []);

  const handleSetCableWaypoints = useCallback(
    (id: string, patch: Pick<CableLink, 'waypoints'> | Pick<CableLink, 'waypointsAfter'>) => {
      setCables((prev) => prev.map((c) => (c.id === id ? { ...c, ...patch } : c)));
    },
    []
  );

  /** Vuelve a trazar un cable por el camino más corto por canaleta (cada planta por su red). */
  const handleRouteCableViaTrays = useCallback(
    (id: string): { beforeM: number; afterM: number; changed: boolean } | null => {
      const cab = cables.find((c) => c.id === id);
      const elementMap = new Map(elements.map((e) => [e.id, e]));
      const from = cab ? elementMap.get(cab.fromId) : undefined;
      const to = cab ? elementMap.get(cab.toId) : undefined;
      if (!cab || !from || !to) return null;
      const segsOn = (floor: number) =>
        getAllTraySegments(
          trayPaths.filter((t) => (t.floor ?? 0) === floor),
          elements.filter((e) => isOnFloor(e, floor))
        );
      const riser = riserOf(cab, elementMap);
      const fromFloor = elementFloor(from);
      const toFloor = elementFloor(to);
      let patch: Partial<CableLink>;
      if (fromFloor !== toFloor && riser) {
        const lower = routeViaTrays(from, riser, segsOn(fromFloor));
        const upper = routeViaTrays(riser, to, segsOn(toFloor));
        if (!lower && !upper) return null;
        patch = {
          waypoints: lower?.waypoints ?? [],
          waypointsAfter: upper?.waypoints ?? [],
          snappedToTrayIds: [...(lower?.trayIds ?? []), ...(upper?.trayIds ?? [])],
        };
      } else {
        const route = routeViaTrays(from, to, segsOn(fromFloor));
        if (!route) return null;
        patch = { waypoints: route.waypoints, snappedToTrayIds: route.trayIds };
      }
      const beforeM = evaluateCableTia568(cab, from, to, riser).permanentLinkM;
      const afterM = evaluateCableTia568({ ...cab, ...patch }, from, to, riser).permanentLinkM;
      const same = (a?: Point[], b?: Point[]) => JSON.stringify(a ?? []) === JSON.stringify(b ?? []);
      const changed =
        !same(cab.waypoints, patch.waypoints) ||
        (patch.waypointsAfter !== undefined && !same(cab.waypointsAfter, patch.waypointsAfter));
      if (changed) {
        pushHistorySnapshot();
        setCables((prev) => prev.map((c) => (c.id === id ? { ...c, ...patch } : c)));
      }
      return { beforeM, afterM, changed };
    },
    [cables, elements, pushHistorySnapshot, trayPaths]
  );

  const handleDeleteCable = useCallback(
    (id: string) => {
      pushHistorySnapshot();
      setCables((prev) => prev.filter((c) => c.id !== id));
      setSelectedCableId((prev) => (prev === id ? null : prev));
    },
    [pushHistorySnapshot]
  );

  const handleRequestClearCanvas = useCallback(() => {
    setConfirmState({
      title: 'Vaciar plano de planta',
      message:
        'Se eliminarán todos los nodos, canaletas y cables del lienzo actual. Esta acción actualizará el proyecto local.',
      confirmLabel: 'Vaciar lienzo',
      variant: 'danger',
      onConfirm: () => {
        pushHistorySnapshot();
        setElements([]);
        setTrayPaths([]);
        setCables([]);
        setFloorCount(1);
        setActiveFloor(0);
        setSelectedId(null);
        setSelectedTrayId(null);
        setSelectedCableId(null);
        setConfirmState(null);
      },
    });
  }, [pushHistorySnapshot]);

  const handleShareLink = useCallback(async () => {
    const shareUrl = syncMapToBrowserUrl({
      v: floorCount > 1 ? 2 : 1,
      scenarioId: activeScenarioId,
      ...(floorCount > 1 ? { floorCount } : {}),
      elements,
      trayPaths,
      cables,
    });
    try {
      await navigator.clipboard.writeText(shareUrl);
    } catch {
      // Browser URL is still updated even if clipboard permission is blocked
    }
  }, [activeScenarioId, cables, elements, floorCount, trayPaths]);

  const handleExportJson = useCallback(() => {
    const payload = {
      schema: 'netcad-structured-cabling-v4',
      scenarioId: activeScenarioId,
      exportedAt: new Date().toISOString(),
      scale: '40px = 1m',
      floorCount,
      elements,
      trayPaths,
      cables,
      auditSummary: liveAuditSummary,
      bomSummary,
      ...(Object.keys(backgrounds).length > 0 ? { backgrounds } : {}),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `plano-${activeScenarioId}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }, [activeScenarioId, backgrounds, bomSummary, cables, elements, floorCount, liveAuditSummary, trayPaths]);

  const hideHints = examMode && activeScenarioId !== 'demo';

  // El enlace compartido lleva ?examen=1 mientras el modo examen está activo
  useEffect(() => {
    const url = new URL(window.location.href);
    if (hideHints) url.searchParams.set('examen', '1');
    else url.searchParams.delete('examen');
    if (url.toString() !== window.location.href) window.history.replaceState(null, '', url.toString());
  }, [hideHints]);

  /** Memoria técnica: página aparte para imprimir o guardar como PDF. */
  const handleOpenReport = useCallback(() => {
    const html = buildReportHtml({
      scenarioTitle: activeScenario.id === 'demo' ? 'Plano libre' : activeScenario.title,
      scenarioEval: scenarioEvaluation,
      floorCount,
      elements,
      trayPaths,
      cables,
      audit: liveAuditSummary,
      bom: bomSummary,
      backgrounds,
      hideHints,
    });
    const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
    const win = window.open(url, '_blank');
    if (!win) {
      // Ventanas emergentes bloqueadas: se descarga la página
      const a = document.createElement('a');
      a.href = url;
      a.download = 'memoria-tecnica-netcad.html';
      a.click();
    }
    window.setTimeout(() => URL.revokeObjectURL(url), 120_000);
  }, [
    activeScenario,
    backgrounds,
    bomSummary,
    cables,
    elements,
    floorCount,
    hideHints,
    liveAuditSummary,
    scenarioEvaluation,
    trayPaths,
  ]);

  const handleImportJson = useCallback(
    async (file: File) => {
      try {
        const text = await file.text();
        const parsed = JSON.parse(text) as Partial<SavedWorkspace>;
        if (
          !parsed ||
          !Array.isArray(parsed.elements) ||
          !Array.isArray(parsed.trayPaths) ||
          !Array.isArray(parsed.cables)
        ) {
          throw new Error('Estructura de archivo no válida');
        }
        pushHistorySnapshot();
        if (parsed.scenarioId) {
          setActiveScenarioId(parsed.scenarioId);
        }
        setElements(parsed.elements);
        setTrayPaths(parsed.trayPaths);
        setCables(parsed.cables);
        setFloorCount(
          resolveFloorCount(parsed.floorCount, parsed.elements, parsed.trayPaths)
        );
        const importedBgs = sanitizeBackgrounds((parsed as { backgrounds?: unknown }).backgrounds);
        if (Object.keys(importedBgs).length > 0) setBackgrounds(importedBgs);
        setActiveFloor(0);
        setSelectedId(null);
        setSelectedTrayId(null);
        setSelectedCableId(null);
      } catch {
        setConfirmState({
          title: 'Error al importar plano JSON',
          message:
            'El archivo seleccionado no corresponde a un proyecto válido de NetCAD (debe contener listas válidas de elements, trayPaths y cables).',
          confirmLabel: 'Aceptar',
          hideCancel: true,
          variant: 'danger',
          onConfirm: () => setConfirmState(null),
        });
      }
    },
    [pushHistorySnapshot]
  );

  const handleRunAudit = useCallback(() => {
    // Comprobar = fin del examen: se ven la auditoría y todas las pistas
    setExamMode(false);
    setAuditReport(runNetworkAudit(elements, trayPaths, cables));
  }, [cables, elements, trayPaths]);

  const handleInspectIssue = useCallback(
    (issue: AuditIssue) => {
      setAuditReport(null);
      setToolMode('select');
      if (issue.targetType === 'cable' && issue.targetId) {
        const cab = cables.find((c) => c.id === issue.targetId);
        const from = cab ? elements.find((e) => e.id === cab.fromId) : undefined;
        if (from) setActiveFloor(elementFloor(from));
        setSelectedId(null);
        setSelectedTrayId(null);
        setSelectedCableId(issue.targetId);
      } else if (issue.targetType === 'element' && issue.targetId) {
        const el = elements.find((e) => e.id === issue.targetId);
        if (el && el.type !== 'riser') setActiveFloor(elementFloor(el));
        setSelectedCableId(null);
        setSelectedTrayId(null);
        setSelectedId(issue.targetId);
      } else if (issue.targetType === 'tray' && issue.targetId) {
        const tp = trayPaths.find((t) => t.id === issue.targetId);
        if (tp) setActiveFloor(tp.floor ?? 0);
        setSelectedCableId(null);
        setSelectedId(null);
        setSelectedTrayId(issue.targetId);
      } else if (issue.ruleCode === 'TIA-569-TR-PLANTA') {
        const floor = Number(issue.id.replace('topo-floor-tr-', ''));
        if (Number.isFinite(floor)) setActiveFloor(floor);
      }
    },
    [cables, elements, trayPaths]
  );

  const handleChangeFloor = useCallback(
    (floor: number) => {
      setActiveFloor(floor);
      // Lo seleccionado en otra planta deja de estar a la vista (el patinillo está en todas)
      setSelectedId((prev) => {
        const el = prev ? elements.find((e) => e.id === prev) : undefined;
        return el && (el.type === 'riser' || elementFloor(el) === floor) ? prev : null;
      });
      setSelectedTrayId((prev) => {
        const tp = prev ? trayPaths.find((t) => t.id === prev) : undefined;
        return tp && (tp.floor ?? 0) === floor ? prev : null;
      });
    },
    [elements, trayPaths]
  );

  const handleAddFloor = useCallback(() => {
    if (floorCount >= MAX_FLOORS) return;
    setFloorCount(floorCount + 1);
    handleChangeFloor(floorCount);
  }, [floorCount, handleChangeFloor]);

  const topFloorIsEmpty = useMemo(() => {
    const top = floorCount - 1;
    return (
      top > 0 &&
      !elements.some((e) => e.type !== 'riser' && elementFloor(e) === top) &&
      !trayPaths.some((t) => (t.floor ?? 0) === top)
    );
  }, [elements, floorCount, trayPaths]);

  const handleRemoveTopFloor = useCallback(() => {
    if (!topFloorIsEmpty) return;
    const top = floorCount - 1;
    setFloorCount(top);
    if (activeFloor >= top) handleChangeFloor(top - 1);
  }, [activeFloor, floorCount, handleChangeFloor, topFloorIsEmpty]);

  // Keyboard Shortcuts for CAD workflow
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInput =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT';
      if (isInput) return;

      if (e.key === 'v' || e.key === 'V') {
        setToolMode('select');
      } else if (e.key === 't' || e.key === 'T') {
        setToolMode('tray_draw');
      } else if (e.key === 'c' || e.key === 'C') {
        setToolMode('cable');
      } else if (e.key === 'h' || e.key === 'H') {
        setToolMode('pan');
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedId) {
          e.preventDefault();
          handleDeleteElement(selectedId);
        } else if (selectedTrayId) {
          e.preventDefault();
          handleDeleteTray(selectedTrayId);
        } else if (selectedCableId) {
          e.preventDefault();
          handleDeleteCable(selectedCableId);
        }
      } else if (e.key === 'Escape') {
        setConfirmState(null);
        setAuditReport(null);
        setBomOpen(false);
        setGuideOpen(false);
        setSelectedId(null);
        setSelectedTrayId(null);
        setSelectedCableId(null);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          handleRedo();
        } else {
          handleUndo();
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') {
        if (selectedId) {
          e.preventDefault();
          handleDuplicateElement(selectedId);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    handleDeleteCable,
    handleDeleteElement,
    handleDeleteTray,
    handleDuplicateElement,
    handleRedo,
    handleUndo,
    selectedCableId,
    selectedId,
    selectedTrayId,
  ]);

  const selectedElement = useMemo(
    () => elements.find((e) => e.id === selectedId) ?? null,
    [elements, selectedId]
  );

  const selectedTray = useMemo(
    () => trayPaths.find((t) => t.id === selectedTrayId) ?? null,
    [trayPaths, selectedTrayId]
  );

  const selectedCable = useMemo(
    () => cables.find((c) => c.id === selectedCableId) ?? null,
    [cables, selectedCableId]
  );

  return (
    <div id="netcad-app" className="h-screen w-screen flex flex-col bg-slate-950 text-slate-100 overflow-hidden">
      <HeaderBar
        activeScenarioId={activeScenarioId}
        onSelectScenario={handleSelectScenario}
        onClearCanvas={handleRequestClearCanvas}
        onExportJson={handleExportJson}
        onImportJson={handleImportJson}
        onShareLink={handleShareLink}
        onRunAudit={handleRunAudit}
        onOpenBom={() => setBomOpen(true)}
        onOpenGuide={() => setGuideOpen(true)}
        onOpenReport={handleOpenReport}
        elementCount={elements.length + trayPaths.length}
        issueCount={hideHints ? null : liveAuditSummary.issues.length}
        bomTotalEur={bomSummary.subtotalMaterial}
      />

      {/* Active Challenge / CTF Mission Strip (shown when an Academy Scenario is active) */}
      {activeScenarioId !== 'demo' && (
        <div className="bg-slate-950 border-b border-slate-800 px-4 py-1.5 flex items-center justify-between gap-4 text-xs shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Flag className="w-3.5 h-3.5 text-sky-400 shrink-0" />
            <span className="font-semibold text-slate-100 whitespace-nowrap">
              {activeScenario.difficulty}:
            </span>
            <span className="text-slate-300 truncate">{activeScenario.objective}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            id="netcad-exam-toggle"
            onClick={() => setExamMode((v) => !v)}
            aria-pressed={hideHints}
            className={`px-2.5 py-1 text-[11px] font-medium rounded border transition-colors whitespace-nowrap flex items-center gap-1.5 cursor-pointer ${
              hideHints
                ? 'bg-violet-600/30 border-violet-400 text-violet-100'
                : 'bg-slate-900 border-slate-700 text-slate-300 hover:text-white hover:bg-slate-800'
            }`}
            title={
              hideHints
                ? 'Modo examen activo: los fallos no se marcan hasta pulsar «Comprobar reto». Pulsa para ver las pistas.'
                : 'Modo examen: oculta cables en rojo, avisos, llenado y contador de auditoría hasta pulsar «Comprobar reto»'
            }
          >
            <EyeOff className="w-3.5 h-3.5" />
            {hideHints ? 'Modo examen' : 'Sin pistas'}
          </button>
          <button
            type="button"
            onClick={handleRunAudit}
            className={`px-2.5 py-1 text-[11px] font-medium rounded border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              !hideHints && scenarioEvaluation?.passed
                ? 'bg-emerald-600/25 border-emerald-500 text-emerald-200 hover:bg-emerald-600/35'
                : 'bg-sky-600/20 border-sky-500/60 text-sky-200 hover:bg-sky-600/30'
            }`}
          >
            {!hideHints && scenarioEvaluation?.passed
              ? `Flag desbloqueada: ${scenarioEvaluation.flag}`
              : 'Comprobar Reto'}
          </button>
          </div>
        </div>
      )}

      <div id="netcad-workspace" className="flex-1 flex min-h-0 overflow-hidden">
        <PaletteSidebar onQuickAdd={handleQuickAdd} />

        <FloorPlanCanvas
          elements={elements}
          trayPaths={trayPaths}
          cables={cables}
          activeFloor={activeFloor}
          floorCount={floorCount}
          canRemoveTopFloor={topFloorIsEmpty}
          onChangeFloor={handleChangeFloor}
          onAddFloor={handleAddFloor}
          onRemoveTopFloor={handleRemoveTopFloor}
          selectedId={selectedId}
          selectedTrayId={selectedTrayId}
          selectedCableId={selectedCableId}
          toolMode={toolMode}
          activeCableCategory={activeCableCategory}
          activeTargetSpeed={activeTargetSpeed}
          snapEnabled={snapEnabled}
          pan={pan}
          zoom={zoom}
          onPanChange={setPan}
          onZoomChange={setZoom}
          onToolModeChange={setToolMode}
          onCableCategoryChange={setActiveCableCategory}
          onTargetSpeedChange={setActiveTargetSpeed}
          onToggleSnap={() => setSnapEnabled((s) => !s)}
          onSelectElement={(id) => {
            setSelectedId(id);
            if (id) {
              setSelectedTrayId(null);
              setSelectedCableId(null);
            }
          }}
          onSelectTray={(id) => {
            setSelectedTrayId(id);
            if (id) {
              setSelectedId(null);
              setSelectedCableId(null);
            }
          }}
          onSelectCable={(id) => {
            setSelectedCableId(id);
            if (id) {
              setSelectedId(null);
              setSelectedTrayId(null);
            }
          }}
          onDropNewElement={createElementAt}
          onMoveElement={handleMoveElement}
          onResizeElement={handleResizeElement}
          onCreateTrayPath={handleCreateTrayPath}
          onCreateCable={handleCreateCable}
          onResetView={() => {
            setPan(activeScenario.initialPan);
            setZoom(activeScenario.initialZoom);
          }}
          canUndo={historyPast.length > 0}
          canRedo={historyFuture.length > 0}
          onUndo={handleUndo}
          onRedo={handleRedo}
          onBeginDragHistory={pushHistorySnapshot}
          background={backgrounds[activeFloor] ?? null}
          backgroundNotSaved={backgroundNotSaved}
          onSetBackground={(bg) => handleSetBackground(activeFloor, bg)}
          onSetTrayPoints={handleSetTrayPoints}
          onSetCableWaypoints={handleSetCableWaypoints}
          hideHints={hideHints}
        />

        <PropertiesPanel
          hideHints={hideHints}
          elements={elements}
          trayPaths={trayPaths}
          cables={cables}
          floorCount={floorCount}
          selectedElement={selectedElement}
          selectedTray={selectedTray}
          selectedCable={selectedCable}
          onUpdateElement={handleUpdateElement}
          onDuplicateElement={handleDuplicateElement}
          onDeleteElement={handleDeleteElement}
          onUpdateTray={handleUpdateTray}
          onDeleteTray={handleDeleteTray}
          onUpdateCable={handleUpdateCable}
          onRouteCableViaTrays={handleRouteCableViaTrays}
          onDeleteCable={handleDeleteCable}
          onRunAudit={handleRunAudit}
          onOpenBom={() => setBomOpen(true)}
          bomTotalEur={bomSummary.subtotalMaterial}
        />
      </div>

      <AuditModal
        report={auditReport}
        scenario={activeScenario}
        scenarioEval={scenarioEvaluation}
        onClose={() => setAuditReport(null)}
        onRerun={handleRunAudit}
        onInspectIssue={handleInspectIssue}
      />

      <BomModal
        open={bomOpen}
        summary={bomSummary}
        prices={unitPrices}
        onUpdatePrice={(key: BomPriceKey, val: number) =>
          setUnitPrices((prev) => ({ ...prev, [key]: val }))
        }
        onResetPrices={() => setUnitPrices(DEFAULT_UNIT_PRICES)}
        onClose={() => setBomOpen(false)}
      />

      <GuideModal open={guideOpen} onClose={() => setGuideOpen(false)} />

      <ConfirmModal
        open={confirmState !== null}
        title={confirmState?.title ?? ''}
        message={confirmState?.message ?? ''}
        confirmLabel={confirmState?.confirmLabel}
        hideCancel={confirmState?.hideCancel}
        variant={confirmState?.variant}
        onConfirm={() => confirmState?.onConfirm()}
        onCancel={() => setConfirmState(null)}
      />
    </div>
  );
}
