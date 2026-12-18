import { CanvasElement, PIXELS_PER_METER, Point } from '../types/cabling';
import { TraySegment } from './pathing';

/**
 * Mapa de distancias al armario: para cada punto de una planta, cuántos metros de cable
 * harían falta desde el armario (MDF/IDF) más cercano de esa misma planta.
 *
 * Con canaletas, el cable sale del armario hacia el punto más cercano de la canaleta, la
 * recorre (camino más corto por la red de bandejas) y baja en ortogonal hasta el punto. Sin
 * canaletas, se mide en ortogonal directamente desde el armario (como un cable sin snap).
 */

export type DistanceMode = 'tray' | 'direct' | 'none';

export interface DistanceCell {
  /** Esquina superior izquierda de la celda (px de mundo). */
  x: number;
  y: number;
  m: number;
}

export interface DistanceReading {
  m: number;
  rackCode: string;
}

export interface DistanceField {
  mode: DistanceMode;
  racks: CanvasElement[];
  cellPx: number;
  cells: DistanceCell[];
  distanceAt: (p: Point) => DistanceReading | null;
}

interface SubEdge {
  a: Point;
  b: Point;
  da: number;
  db: number;
  rackA: string;
  rackB: string;
}

const keyOf = (p: Point) => `${Math.round(p.x)},${Math.round(p.y)}`;
const manhattan = (p: Point, q: Point) => Math.abs(p.x - q.x) + Math.abs(p.y - q.y);

function projectOnSegment(p: Point, a: Point, b: Point): { point: Point; t: number; dist: number } {
  const vx = b.x - a.x;
  const vy = b.y - a.y;
  const lenSq = vx * vx + vy * vy;
  if (lenSq === 0) return { point: { ...a }, t: 0, dist: Math.hypot(p.x - a.x, p.y - a.y) };
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.y - a.y) * vy) / lenSq));
  const point = { x: a.x + t * vx, y: a.y + t * vy };
  return { point, t, dist: Math.hypot(p.x - point.x, p.y - point.y) };
}

/** Punto de cruce de dos tramos (null si no se cortan). */
function intersect(a1: Point, a2: Point, b1: Point, b2: Point): Point | null {
  const d = (a2.x - a1.x) * (b2.y - b1.y) - (a2.y - a1.y) * (b2.x - b1.x);
  if (Math.abs(d) < 1e-9) return null;
  const t = ((b1.x - a1.x) * (b2.y - b1.y) - (b1.y - a1.y) * (b2.x - b1.x)) / d;
  const u = ((b1.x - a1.x) * (a2.y - a1.y) - (b1.y - a1.y) * (a2.x - a1.x)) / d;
  if (t < -1e-6 || t > 1 + 1e-6 || u < -1e-6 || u > 1 + 1e-6) return null;
  return { x: a1.x + t * (a2.x - a1.x), y: a1.y + t * (a2.y - a1.y) };
}

interface TrayGraph {
  nodes: Map<string, Point>;
  adj: Map<string, { to: string; w: number; trayId: string }[]>;
  edges: { a: string; b: string; trayId: string }[];
}

/** Proyección más cercana de un punto sobre los tramos de canaleta. */
function nearestEntry(p: Point, segments: TraySegment[]) {
  let best: { point: Point; segIdx: number; dist: number } | null = null;
  segments.forEach((seg, i) => {
    const pr = projectOnSegment(p, seg.a, seg.b);
    if (!best || pr.dist < best.dist) best = { point: pr.point, segIdx: i, dist: pr.dist };
  });
  return best as { point: Point; segIdx: number; dist: number } | null;
}

/**
 * Grafo de la red de canaletas: cada tramo se parte en las uniones con otros tramos, en los
 * cruces y en los puntos extra (entradas de armarios o de los extremos de un cable).
 */
function buildTrayGraph(segments: TraySegment[], extra: { point: Point; segIdx: number }[]): TrayGraph {
  const TOL = 2;
  const pointsBySeg: Point[][] = segments.map((seg) => [seg.a, seg.b]);
  segments.forEach((seg, i) => {
    segments.forEach((other, j) => {
      if (i === j) return;
      for (const end of [other.a, other.b]) {
        const pr = projectOnSegment(end, seg.a, seg.b);
        if (pr.dist <= TOL) pointsBySeg[i].push(pr.point);
      }
      const x = intersect(seg.a, seg.b, other.a, other.b);
      if (x) pointsBySeg[i].push(x);
    });
  });
  extra.forEach((en) => pointsBySeg[en.segIdx].push(en.point));

  const nodes = new Map<string, Point>();
  const adj = new Map<string, { to: string; w: number; trayId: string }[]>();
  const edges: { a: string; b: string; trayId: string }[] = [];
  const addNode = (p: Point) => {
    const k = keyOf(p);
    if (!nodes.has(k)) {
      nodes.set(k, { x: Math.round(p.x), y: Math.round(p.y) });
      adj.set(k, []);
    }
    return k;
  };
  segments.forEach((seg, i) => {
    const vx = seg.b.x - seg.a.x;
    const vy = seg.b.y - seg.a.y;
    const lenSq = vx * vx + vy * vy || 1;
    const sorted = pointsBySeg[i]
      .map((p) => ({ p, t: ((p.x - seg.a.x) * vx + (p.y - seg.a.y) * vy) / lenSq }))
      .sort((m, n) => m.t - n.t);
    for (let k = 0; k < sorted.length - 1; k++) {
      const ka = addNode(sorted[k].p);
      const kb = addNode(sorted[k + 1].p);
      if (ka === kb) continue;
      const w = Math.hypot(nodes.get(kb)!.x - nodes.get(ka)!.x, nodes.get(kb)!.y - nodes.get(ka)!.y);
      adj.get(ka)!.push({ to: kb, w, trayId: seg.trayId });
      adj.get(kb)!.push({ to: ka, w, trayId: seg.trayId });
      edges.push({ a: ka, b: kb, trayId: seg.trayId });
    }
    if (sorted.length === 1) addNode(sorted[0].p);
  });
  return { nodes, adj, edges };
}

/** Dijkstra multiorigen (pocos nodos: basta con una búsqueda lineal del mínimo). */
function dijkstra(graph: TrayGraph, sources: { key: string; cost: number; owner: string }[]) {
  const dist = new Map<string, number>();
  const owner = new Map<string, string>();
  const prev = new Map<string, string>();
  for (const s of sources) {
    if (s.cost < (dist.get(s.key) ?? Infinity)) {
      dist.set(s.key, s.cost);
      owner.set(s.key, s.owner);
    }
  }
  const done = new Set<string>();
  for (;;) {
    let cur: string | null = null;
    let curD = Infinity;
    for (const [k, d] of dist) {
      if (!done.has(k) && d < curD) {
        cur = k;
        curD = d;
      }
    }
    if (cur === null) break;
    done.add(cur);
    for (const { to, w } of graph.adj.get(cur) ?? []) {
      if (curD + w < (dist.get(to) ?? Infinity)) {
        dist.set(to, curD + w);
        owner.set(to, owner.get(cur)!);
        prev.set(to, cur);
      }
    }
  }
  return { dist, owner, prev };
}

/** Distancias más cortas (px) por la red de canaletas desde la entrada de cada armario. */
function trayGraphDistances(racks: CanvasElement[], segments: TraySegment[]): SubEdge[] {
  const entries = racks.map((rack) => {
    const b = nearestEntry(rack, segments);
    return b ? { rack, point: b.point, segIdx: b.segIdx, cost: manhattan(rack, b.point) } : null;
  });
  const graph = buildTrayGraph(
    segments,
    entries.filter((e): e is NonNullable<typeof e> => !!e)
  );
  const { dist, owner } = dijkstra(
    graph,
    entries
      .filter((e): e is NonNullable<typeof e> => !!e)
      .map((en) => ({ key: keyOf(en.point), cost: en.cost, owner: en.rack.code }))
  );

  return graph.edges
    .filter(({ a, b }) => dist.has(a) || dist.has(b))
    .map(({ a, b }) => ({
      a: graph.nodes.get(a)!,
      b: graph.nodes.get(b)!,
      da: dist.get(a) ?? Infinity,
      db: dist.get(b) ?? Infinity,
      rackA: owner.get(a) ?? '',
      rackB: owner.get(b) ?? '',
    }));
}

export interface TrayRoute {
  /** Puntos de paso entre el origen y el destino (sin incluirlos). */
  waypoints: Point[];
  trayIds: string[];
  lengthPx: number;
}

/**
 * Camino más corto de `from` a `to` por las canaletas: entra a la canaleta por el punto más
 * cercano al origen, la recorre y baja en ángulo recto hasta el destino por donde salga más
 * corto. Es la misma medida que usa el mapa de distancias. null si no hay canaletas.
 */
export function routeViaTrays(from: Point, to: Point, segments: TraySegment[]): TrayRoute | null {
  const entry = nearestEntry(from, segments);
  if (!entry) return null;
  const graph = buildTrayGraph(segments, [{ point: entry.point, segIdx: entry.segIdx }]);
  const startKey = keyOf(entry.point);
  const { dist, prev } = dijkstra(graph, [
    { key: startKey, cost: manhattan(from, entry.point), owner: '' },
  ]);

  // A igual longitud, gana el camino con menos cable fuera de la canaleta
  let best: { total: number; off: number; via: string; exit: Point } | null = null;
  for (const e of graph.edges) {
    const A = graph.nodes.get(e.a)!;
    const B = graph.nodes.get(e.b)!;
    const pr = projectOnSegment(to, A, B);
    const exit = { x: Math.round(pr.point.x), y: Math.round(pr.point.y) };
    for (const [key, node] of [
      [e.a, A],
      [e.b, B],
    ] as const) {
      const d = dist.get(key);
      if (d === undefined) continue;
      const off = manhattan(exit, to);
      const total = d + Math.hypot(exit.x - node.x, exit.y - node.y) + off;
      if (
        !best ||
        total < best.total - 0.5 ||
        (Math.abs(total - best.total) <= 0.5 && off < best.off)
      ) {
        best = { total, off, via: key, exit };
      }
    }
  }
  if (!best) return null;

  // Reconstruir el camino de nodos y los tramos usados
  const path: string[] = [];
  for (let k: string | undefined = best.via; k !== undefined; k = prev.get(k)) path.unshift(k);
  const pts = path.map((k) => graph.nodes.get(k)!);
  const trayIds = new Set<string>();
  for (let i = 0; i < path.length - 1; i++) {
    const hop = graph.adj.get(path[i])!.find((n) => n.to === path[i + 1]);
    if (hop) trayIds.add(hop.trayId);
  }
  const lastNode = pts[pts.length - 1];
  if (best.exit.x !== lastNode.x || best.exit.y !== lastNode.y) {
    pts.push(best.exit);
    const owning = graph.edges.find((e) => {
      const pr = projectOnSegment(best!.exit, graph.nodes.get(e.a)!, graph.nodes.get(e.b)!);
      return pr.dist < 1 && (e.a === best!.via || e.b === best!.via);
    });
    if (owning) trayIds.add(owning.trayId);
  }

  // Quitar puntos alineados (en mitad de una recta) para dejar solo las esquinas
  const waypoints: Point[] = [];
  for (const p of pts) {
    const n = waypoints.length;
    if (n > 0 && waypoints[n - 1].x === p.x && waypoints[n - 1].y === p.y) continue;
    if (n >= 2) {
      const a = waypoints[n - 2];
      const b = waypoints[n - 1];
      if ((a.x === b.x && b.x === p.x) || (a.y === b.y && b.y === p.y)) waypoints.pop();
    }
    waypoints.push(p);
  }
  return { waypoints, trayIds: [...trayIds], lengthPx: best.total };
}

export function buildDistanceField(
  floorElements: CanvasElement[],
  segments: TraySegment[]
): DistanceField {
  const racks = floorElements.filter((e) => e.type === 'rack_mdf' || e.type === 'rack_idf');
  if (racks.length === 0) {
    return { mode: 'none', racks, cellPx: PIXELS_PER_METER, cells: [], distanceAt: () => null };
  }

  const subEdges = segments.length > 0 ? trayGraphDistances(racks, segments) : [];
  const mode: DistanceMode = subEdges.length > 0 ? 'tray' : 'direct';

  const distanceAt = (p: Point): DistanceReading | null => {
    let bestPx = Infinity;
    let bestRack = '';
    if (mode === 'tray') {
      for (const e of subEdges) {
        const pr = projectOnSegment(p, e.a, e.b);
        const viaA = e.da + Math.hypot(pr.point.x - e.a.x, pr.point.y - e.a.y);
        const viaB = e.db + Math.hypot(pr.point.x - e.b.x, pr.point.y - e.b.y);
        const along = Math.min(viaA, viaB);
        const total = along + manhattan(pr.point, p);
        if (total < bestPx) {
          bestPx = total;
          bestRack = viaA <= viaB ? e.rackA : e.rackB;
        }
      }
    } else {
      for (const r of racks) {
        const d = manhattan(r, p);
        if (d < bestPx) {
          bestPx = d;
          bestRack = r.code;
        }
      }
    }
    if (!Number.isFinite(bestPx)) return null;
    return { m: Number((bestPx / PIXELS_PER_METER).toFixed(2)), rackCode: bestRack };
  };

  // Zona a colorear: lo que ocupa la planta, con 1 m de margen
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const grow = (x: number, y: number) => {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  };
  for (const el of floorElements) {
    const rot = ((el.rotation % 360) + 360) % 360;
    const upright = rot === 90 || rot === 270;
    const oblique = rot % 90 !== 0;
    const r = Math.max(el.width, el.height) / 2;
    const hw = oblique ? r : (upright ? el.height : el.width) / 2;
    const hh = oblique ? r : (upright ? el.width : el.height) / 2;
    grow(el.x - hw, el.y - hh);
    grow(el.x + hw, el.y + hh);
  }
  for (const s of segments) {
    grow(s.a.x, s.a.y);
    grow(s.b.x, s.b.y);
  }
  let cellPx = PIXELS_PER_METER;
  const area = () => ((maxX - minX) / cellPx) * ((maxY - minY) / cellPx);
  while (area() > 6000) cellPx *= 2;
  const x0 = Math.floor((minX - PIXELS_PER_METER) / cellPx) * cellPx;
  const y0 = Math.floor((minY - PIXELS_PER_METER) / cellPx) * cellPx;
  const x1 = Math.ceil((maxX + PIXELS_PER_METER) / cellPx) * cellPx;
  const y1 = Math.ceil((maxY + PIXELS_PER_METER) / cellPx) * cellPx;

  const cells: DistanceCell[] = [];
  for (let y = y0; y < y1; y += cellPx) {
    for (let x = x0; x < x1; x += cellPx) {
      const reading = distanceAt({ x: x + cellPx / 2, y: y + cellPx / 2 });
      if (reading) cells.push({ x, y, m: reading.m });
    }
  }

  return { mode, racks, cellPx, cells, distanceAt };
}

/** Franjas del mapa: Cat6 a 10 Gbps (≤ 55 m), enlace permanente (≤ 90 m) y fuera de norma. */
export function distanceBand(m: number): 'ok' | 'limit' | 'over' {
  return m <= 55 ? 'ok' : m <= 90 ? 'limit' : 'over';
}
