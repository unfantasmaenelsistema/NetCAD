import { CABLE_SPECS, CableLink, CanvasElement, elementFloor } from '../types/cabling';

/**
 * Puertos ocupados y etiquetado ANSI/TIA-606.
 *
 * Identificadores (formato de la clase 2 de TIA-606):
 *  - Espacio de telecomunicaciones (armario): `fs`, planta + letra. «0A» es el primer armario
 *    de la planta baja, «1A» el de la planta 1.
 *  - Enlace horizontal: `fs-an`, armario + panel + puerto. «0A-A01» es el puerto 1 del primer
 *    patch panel (24 puertos por panel: A, B, C...) del armario 0A. La toma lleva la misma
 *    etiqueta que su puerto, en los dos extremos del cable.
 *  - Troncal entre armarios: `fs1/fs2-n`, «0A/1A-01».
 */

const isRack = (e?: CanvasElement) => e?.type === 'rack_mdf' || e?.type === 'rack_idf';
const isCopper = (c: CableLink) => !CABLE_SPECS[c.category]?.isFiber;
export const PANEL_PORTS = 24;

export interface PortUsage {
  used: number;
  capacity: number;
  /** Qué se cuenta, para explicarlo en pantalla. */
  basis: string;
}

/** Puertos RJ45 que usa un armario, CP o toma (null si el elemento no tiene puertos). */
export function portUsage(
  el: CanvasElement,
  cables: CableLink[],
  elementMap: Map<string, CanvasElement>
): PortUsage | null {
  if (el.ports === undefined) return null;
  const mine = cables.filter((c) => (c.fromId === el.id || c.toId === el.id) && isCopper(c));
  const other = (c: CableLink) => elementMap.get(c.fromId === el.id ? c.toId : c.fromId);
  if (isRack(el)) {
    // El troncal de cobre entre armarios también ocupa un puerto del panel
    return { used: mine.length, capacity: el.ports, basis: 'cables de cobre que terminan en el patch panel' };
  }
  if (el.type === 'consolidation_point') {
    const feeds = mine.filter((c) => isRack(other(c))).length;
    const drops = mine.length - feeds;
    return { used: Math.max(feeds, drops), capacity: el.ports, basis: 'enlaces que pasan por el CP' };
  }
  if (el.type === 'outlet') {
    // El latiguillo al PC entra por el mismo conector que el cable horizontal
    const horizontal = mine.filter((c) => other(c)?.type !== 'workstation').length;
    return { used: horizontal, capacity: el.ports, basis: 'cables horizontales que llegan a la toma' };
  }
  return null;
}

export interface RackPort {
  label: string;
  cableId: string;
  otherId: string;
}

export interface Tia606Plan {
  /** Armario → identificador de espacio («0A»). */
  spaceId: Map<string, string>;
  /** Cable → etiqueta (horizontal, troncal o latiguillo). */
  cableLabel: Map<string, string>;
  /** Toma, CP o PC → etiquetas de los enlaces que le llegan. */
  elementLabels: Map<string, string[]>;
  /** Armario → puertos del patch panel en uso. */
  rackPorts: Map<string, RackPort[]>;
}

const pad2 = (n: number) => String(n).padStart(2, '0');
const letter = (i: number) => {
  let s = '';
  let n = i;
  do {
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return s;
};

export function buildTia606Plan(elements: CanvasElement[], cables: CableLink[]): Tia606Plan {
  const elementMap = new Map(elements.map((e) => [e.id, e]));
  const spaceId = new Map<string, string>();
  const cableLabel = new Map<string, string>();
  const elementLabels = new Map<string, string[]>();
  const rackPorts = new Map<string, RackPort[]>();
  const addLabel = (id: string, label: string) =>
    elementLabels.set(id, [...(elementLabels.get(id) ?? []), label]);

  const racks = elements
    .filter(isRack)
    .sort((a, b) => elementFloor(a) - elementFloor(b) || a.code.localeCompare(b.code, 'es'));
  const perFloor = new Map<number, number>();
  for (const r of racks) {
    const f = elementFloor(r);
    const i = perFloor.get(f) ?? 0;
    perFloor.set(f, i + 1);
    spaceId.set(r.id, `${f}${letter(i)}`);
  }

  // Troncales entre armarios
  const backboneCount = new Map<string, number>();
  for (const c of cables) {
    const a = elementMap.get(c.fromId);
    const b = elementMap.get(c.toId);
    if (!isRack(a) || !isRack(b)) continue;
    const pair = [spaceId.get(a!.id)!, spaceId.get(b!.id)!].sort().join('/');
    const n = (backboneCount.get(pair) ?? 0) + 1;
    backboneCount.set(pair, n);
    cableLabel.set(c.id, `${pair}-${pad2(n)}`);
  }

  // Puertos del patch panel: enlaces de cobre de cada armario, en orden de creación
  for (const r of racks) {
    const ports: RackPort[] = [];
    for (const c of cables) {
      if ((c.fromId !== r.id && c.toId !== r.id) || !isCopper(c)) continue;
      const otherId = c.fromId === r.id ? c.toId : c.fromId;
      const n = ports.length;
      const label = `${spaceId.get(r.id)}-${letter(Math.floor(n / PANEL_PORTS))}${pad2((n % PANEL_PORTS) + 1)}`;
      ports.push({ label, cableId: c.id, otherId });
      if (!cableLabel.has(c.id)) {
        cableLabel.set(c.id, label);
        addLabel(otherId, label);
      }
    }
    rackPorts.set(r.id, ports);
  }

  // Tras un CP, cada tramo hacia la toma hereda la etiqueta de un enlace del armario
  for (const cp of elements.filter((e) => e.type === 'consolidation_point')) {
    const inherited = [...(elementLabels.get(cp.id) ?? [])];
    for (const c of cables) {
      if (c.fromId !== cp.id && c.toId !== cp.id) continue;
      const otherId = c.fromId === cp.id ? c.toId : c.fromId;
      const other = elementMap.get(otherId);
      if (!other || isRack(other) || other.type === 'consolidation_point') continue;
      const label = inherited.shift();
      if (!label) continue;
      cableLabel.set(c.id, label);
      addLabel(otherId, label);
    }
  }

  // Latiguillos toma → PC: llevan la etiqueta de la toma
  for (const to of elements.filter((e) => e.type === 'outlet')) {
    const jacks = [...(elementLabels.get(to.id) ?? [])];
    for (const c of cables) {
      if (c.fromId !== to.id && c.toId !== to.id) continue;
      const otherId = c.fromId === to.id ? c.toId : c.fromId;
      if (elementMap.get(otherId)?.type !== 'workstation' || cableLabel.has(c.id)) continue;
      const label = jacks.shift();
      if (!label) continue;
      cableLabel.set(c.id, label);
      addLabel(otherId, label);
    }
  }

  return { spaceId, cableLabel, elementLabels, rackPorts };
}
