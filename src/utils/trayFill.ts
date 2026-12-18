import {
  CableCategory,
  CableLink,
  CanvasElement,
  elementFloor,
  Point,
  TrayPath,
} from '../types/cabling';
import { getCableFloorPoints, getCableRoute, riserOf } from './pathing';

/**
 * Llenado de canaletas (TIA-569): suma de la sección de los cables que comparten un tramo
 * frente a la sección útil de la canaleta. Se mide en el punto más cargado de cada canaleta.
 */

export interface TraySizeDef {
  id: string;
  label: string;
  widthMm: number;
  heightMm: number;
}

export const TRAY_SIZES: TraySizeDef[] = [
  { id: '20x10', label: 'Minicanal 20×10 mm', widthMm: 20, heightMm: 10 },
  { id: '40x25', label: 'Canaleta 40×25 mm', widthMm: 40, heightMm: 25 },
  { id: '60x40', label: 'Canaleta 60×40 mm', widthMm: 60, heightMm: 40 },
  { id: '100x60', label: 'Canaleta 100×60 mm', widthMm: 100, heightMm: 60 },
  { id: '200x60', label: 'Bandeja de rejilla 200×60 mm', widthMm: 200, heightMm: 60 },
  { id: '300x100', label: 'Bandeja de rejilla 300×100 mm', widthMm: 300, heightMm: 100 },
];

export const DEFAULT_TRAY_SIZE = '60x40';

/** Diámetros exteriores típicos (mm). Cada fabricante da el suyo en la ficha técnica. */
export const CABLE_DIAMETER_MM: Record<CableCategory, number> = {
  Cat5e: 5.3,
  Cat6: 6.2,
  Cat6a: 7.6,
  OM3_OM4: 6.0,
};

export const FILL_WARNING_PCT = 40;
export const FILL_MAX_PCT = 50;

export function traySizeOf(id?: string): TraySizeDef {
  return TRAY_SIZES.find((s) => s.id === id) ?? TRAY_SIZES.find((s) => s.id === DEFAULT_TRAY_SIZE)!;
}

export function cableAreaMm2(category: CableCategory): number {
  const d = CABLE_DIAMETER_MM[category] ?? CABLE_DIAMETER_MM.Cat6;
  return (Math.PI * d * d) / 4;
}

export type FillStatus = 'ok' | 'warning' | 'error';

export interface TrayFillResult {
  trayId: string;
  trayCode: string;
  floor: number;
  /** true si la canaleta es un bloque de la paleta (CanvasElement) y no un trazado. */
  isElement: boolean;
  size: TraySizeDef;
  /** Cables que pasan por el punto más cargado. */
  cableIds: string[];
  /** Todos los cables que recorren algún tramo de la canaleta. */
  allCableIds: string[];
  areaMm2: number;
  fillPct: number;
  status: FillStatus;
}

interface TrayGeom {
  id: string;
  code: string;
  floor: number;
  isElement: boolean;
  sizeId?: string;
  halfWidthPx: number;
  segments: { a: Point; b: Point }[];
}

function trayGeometries(elements: CanvasElement[], trayPaths: TrayPath[]): TrayGeom[] {
  const out: TrayGeom[] = trayPaths.map((tp) => ({
    id: tp.id,
    code: tp.code,
    floor: tp.floor ?? 0,
    isElement: false,
    sizeId: tp.traySize,
    halfWidthPx: (tp.widthPx ?? 20) / 2,
    segments: tp.points.slice(0, -1).map((p, i) => ({ a: p, b: tp.points[i + 1] })),
  }));
  for (const el of elements) {
    if (el.type !== 'tray') continue;
    const rad = (el.rotation * Math.PI) / 180;
    const hw = el.width / 2;
    out.push({
      id: el.id,
      code: el.code,
      floor: elementFloor(el),
      isElement: true,
      sizeId: el.traySize,
      halfWidthPx: el.height / 2,
      segments: [
        {
          a: { x: el.x - hw * Math.cos(rad), y: el.y - hw * Math.sin(rad) },
          b: { x: el.x + hw * Math.cos(rad), y: el.y + hw * Math.sin(rad) },
        },
      ],
    });
  }
  return out;
}

export function statusForFill(pct: number): FillStatus {
  return pct > FILL_MAX_PCT ? 'error' : pct > FILL_WARNING_PCT ? 'warning' : 'ok';
}

export function computeTrayFill(
  elements: CanvasElement[],
  trayPaths: TrayPath[],
  cables: CableLink[]
): Map<string, TrayFillResult> {
  const elementMap = new Map(elements.map((e) => [e.id, e]));

  // Tramos de cada cable por planta
  const cableSegs: { cable: CableLink; floor: number; a: Point; b: Point }[] = [];
  for (const cable of cables) {
    const from = elementMap.get(cable.fromId);
    const to = elementMap.get(cable.toId);
    if (!from || !to) continue;
    const route = getCableRoute(cable, from, to, riserOf(cable, elementMap));
    const floors = route.crossesFloors ? [route.fromFloor, route.toFloor] : [route.fromFloor];
    for (const f of floors) {
      const pts = getCableFloorPoints(route, f);
      if (!pts) continue;
      for (let i = 0; i < pts.length - 1; i++) cableSegs.push({ cable, floor: f, a: pts[i], b: pts[i + 1] });
    }
  }

  const result = new Map<string, TrayFillResult>();
  for (const tray of trayGeometries(elements, trayPaths)) {
    const size = traySizeOf(tray.sizeId);
    const trayArea = size.widthMm * size.heightMm;
    const tol = Math.max(tray.halfWidthPx, 6) + 2;
    let best = { area: 0, ids: [] as string[] };
    const all = new Set<string>();

    for (const seg of tray.segments) {
      const L = Math.hypot(seg.b.x - seg.a.x, seg.b.y - seg.a.y);
      if (L < 1) continue;
      const ux = (seg.b.x - seg.a.x) / L;
      const uy = (seg.b.y - seg.a.y) / L;
      // Intervalos [t0, t1] de cada cable a lo largo del tramo
      const intervals = new Map<string, { cable: CableLink; spans: [number, number][] }>();
      for (const cs of cableSegs) {
        if (cs.floor !== tray.floor) continue;
        const dx = cs.b.x - cs.a.x;
        const dy = cs.b.y - cs.a.y;
        const len = Math.hypot(dx, dy);
        if (len < 1) continue;
        if (Math.abs(ux * dy - uy * dx) / len > 0.05) continue; // no es paralelo
        const perpA = Math.abs((cs.a.x - seg.a.x) * uy - (cs.a.y - seg.a.y) * ux);
        if (perpA > tol) continue;
        let t0 = (cs.a.x - seg.a.x) * ux + (cs.a.y - seg.a.y) * uy;
        let t1 = (cs.b.x - seg.a.x) * ux + (cs.b.y - seg.a.y) * uy;
        if (t0 > t1) [t0, t1] = [t1, t0];
        t0 = Math.max(0, t0);
        t1 = Math.min(L, t1);
        if (t1 - t0 < 2) continue;
        const entry = intervals.get(cs.cable.id) ?? { cable: cs.cable, spans: [] };
        entry.spans.push([t0, t1]);
        intervals.set(cs.cable.id, entry);
      }

      // Barrido: punto del tramo con más sección de cable
      const events: { t: number; d: number; id: string; area: number }[] = [];
      for (const [id, { cable, spans }] of intervals) {
        all.add(id);
        spans.sort((m, n) => m[0] - n[0]);
        const merged: [number, number][] = [];
        for (const s of spans) {
          const last = merged[merged.length - 1];
          if (last && s[0] <= last[1]) last[1] = Math.max(last[1], s[1]);
          else merged.push([...s]);
        }
        const area = cableAreaMm2(cable.category);
        for (const [s0, s1] of merged) {
          events.push({ t: s0, d: 1, id, area });
          events.push({ t: s1, d: -1, id, area });
        }
      }
      events.sort((m, n) => m.t - n.t || m.d - n.d);
      const open = new Map<string, number>();
      let cur = 0;
      for (const ev of events) {
        if (ev.d > 0) {
          open.set(ev.id, ev.area);
          cur += ev.area;
          if (cur > best.area + 1e-9) best = { area: cur, ids: [...open.keys()] };
        } else if (open.has(ev.id)) {
          open.delete(ev.id);
          cur -= ev.area;
        }
      }
    }

    const fillPct = Number(((best.area / trayArea) * 100).toFixed(1));
    result.set(tray.id, {
      trayId: tray.id,
      trayCode: tray.code,
      floor: tray.floor,
      isElement: tray.isElement,
      size,
      cableIds: best.ids,
      allCableIds: [...all],
      areaMm2: Number(best.area.toFixed(1)),
      fillPct,
      status: statusForFill(fillPct),
    });
  }
  return result;
}

/** Cuántos cables de una categoría caben en una canaleta sin pasar del 40 %. */
export function cablesThatFit(size: TraySizeDef, category: CableCategory): number {
  return Math.floor((size.widthMm * size.heightMm * FILL_WARNING_PCT) / 100 / cableAreaMm2(category));
}
