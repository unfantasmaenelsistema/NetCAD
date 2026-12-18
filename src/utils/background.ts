import { PIXELS_PER_METER, Point } from '../types/cabling';

/** Plano de fondo de una planta (imagen de un edificio real sobre la que se dibuja). */
export interface FloorBackground {
  dataUrl: string;
  name: string;
  /** Esquina superior izquierda y tamaño en px de mundo (40 px = 1 m). */
  x: number;
  y: number;
  width: number;
  height: number;
  opacity: number;
}

export type FloorBackgrounds = Record<number, FloorBackground>;

export const BACKGROUND_STORAGE_KEY = 'netcad_backgrounds_v1';
const MAX_SIDE_PX = 2400;
/** Ancho inicial: 30 m, hasta que se calibre la escala. */
const INITIAL_WIDTH_M = 30;

export function loadBackgrounds(): FloorBackgrounds {
  try {
    const raw = localStorage.getItem(BACKGROUND_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return sanitizeBackgrounds(parsed);
  } catch {
    return {};
  }
}

/** true si se pudo guardar (una imagen muy grande puede no caber en el navegador). */
export function saveBackgrounds(bgs: FloorBackgrounds): boolean {
  try {
    if (Object.keys(bgs).length === 0) localStorage.removeItem(BACKGROUND_STORAGE_KEY);
    else localStorage.setItem(BACKGROUND_STORAGE_KEY, JSON.stringify(bgs));
    return true;
  } catch {
    return false;
  }
}

export function sanitizeBackgrounds(value: unknown): FloorBackgrounds {
  if (!value || typeof value !== 'object') return {};
  const out: FloorBackgrounds = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    const f = Number(k);
    const b = v as Partial<FloorBackground>;
    if (
      !Number.isInteger(f) ||
      typeof b?.dataUrl !== 'string' ||
      !/^data:image\/(png|jpeg|webp|gif);base64,/.test(b.dataUrl) ||
      ![b.x, b.y, b.width, b.height].every((n) => typeof n === 'number' && Number.isFinite(n)) ||
      (b.width ?? 0) <= 0 ||
      (b.height ?? 0) <= 0
    ) {
      continue;
    }
    out[f] = {
      dataUrl: b.dataUrl,
      name: typeof b.name === 'string' ? b.name.slice(0, 120) : 'plano',
      x: b.x!,
      y: b.y!,
      width: b.width!,
      height: b.height!,
      opacity: typeof b.opacity === 'number' ? Math.min(1, Math.max(0.1, b.opacity)) : 0.5,
    };
  }
  return out;
}

/** Lee una imagen, la reduce a 2400 px de lado como mucho y la deja lista para el plano. */
export async function readBackgroundFile(file: File, at: Point): Promise<FloorBackground> {
  if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) {
    throw new Error('Formato no admitido: usa PNG, JPG o WebP.');
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('No se pudo leer la imagen.'));
      el.src = url;
    });
    const scale = Math.min(1, MAX_SIDE_PX / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('El navegador no permite procesar la imagen.');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
    const width = INITIAL_WIDTH_M * PIXELS_PER_METER;
    return {
      dataUrl,
      name: file.name,
      x: Math.round(at.x),
      y: Math.round(at.y),
      width,
      height: Math.round((width * h) / w),
      opacity: 0.5,
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Escala el fondo para que la distancia entre `a` y `b` (marcados sobre la imagen) mida
 * `realM` metros. El punto `a` se queda donde está.
 */
export function calibrateBackground(
  bg: FloorBackground,
  a: Point,
  b: Point,
  realM: number
): FloorBackground {
  const distPx = Math.hypot(b.x - a.x, b.y - a.y);
  if (distPx < 1 || !(realM > 0)) return bg;
  const f = (realM * PIXELS_PER_METER) / distPx;
  return {
    ...bg,
    x: a.x - (a.x - bg.x) * f,
    y: a.y - (a.y - bg.y) * f,
    width: bg.width * f,
    height: bg.height * f,
  };
}
