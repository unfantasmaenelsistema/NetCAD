import {
  CABLE_SPECS,
  CableLink,
  CanvasElement,
  elementFloor,
  floorLabel,
  isOnFloor,
  PIXELS_PER_METER,
  Point,
  TrayPath,
} from '../types/cabling';
import type { ScenarioEvaluation } from '../data/scenarios';
import { FloorBackgrounds } from './background';
import { BomSummary } from './bom';
import { buildTia606Plan, portUsage } from './labels606';
import {
  computePolylineMetrics,
  evaluateCableTia568,
  getCableFloorPoints,
  getCableRoute,
  NetworkAuditReport,
  riserOf,
} from './pathing';
import { computeTrayFill } from './trayFill';

/**
 * Memoria técnica imprimible: una página HTML autónoma (sin scripts) que el alumnado
 * guarda como PDF desde el diálogo de impresión del navegador.
 */

export interface ReportInput {
  scenarioTitle: string;
  scenarioEval: ScenarioEvaluation | null;
  floorCount: number;
  elements: CanvasElement[];
  trayPaths: TrayPath[];
  cables: CableLink[];
  audit: NetworkAuditReport;
  bom: BomSummary;
  backgrounds: FloorBackgrounds;
  generatedAt?: Date;
  /** Modo examen: el informe no incluye estados ni auditoría (no da las respuestas). */
  hideHints?: boolean;
}

const esc = (v: unknown) =>
  String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const m = (n: number) => `${n.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} m`;
const eur = (n: number) =>
  n.toLocaleString('es-ES', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2 });
const pts = (p: Point[]) => p.map((q) => `${q.x.toFixed(1)},${q.y.toFixed(1)}`).join(' ');

/** Plano esquemático de una planta en SVG (coordenadas del mundo, 40 px = 1 m). */
export function buildFloorSvg(input: ReportInput, floor: number): string {
  const { elements, trayPaths, cables, backgrounds } = input;
  const map = new Map(elements.map((e) => [e.id, e]));
  const els = elements.filter((e) => isOnFloor(e, floor));
  const trays = trayPaths.filter((t) => (t.floor ?? 0) === floor);
  const plan = buildTia606Plan(elements, cables);

  const cableShapes: { pts: Point[]; cable: CableLink; status: string }[] = [];
  for (const c of cables) {
    const from = map.get(c.fromId);
    const to = map.get(c.toId);
    if (!from || !to) continue;
    const riser = riserOf(c, map);
    const route = getCableRoute(c, from, to, riser);
    const p = getCableFloorPoints(route, floor);
    if (p)
      cableShapes.push({
        pts: p,
        cable: c,
        status: input.hideHints ? 'ok' : evaluateCableTia568(c, from, to, riser).status,
      });
  }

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
  for (const e of els) {
    const rot = ((e.rotation % 360) + 360) % 360;
    const r = Math.max(e.width, e.height) / 2;
    const upright = rot === 90 || rot === 270;
    const oblique = rot % 90 !== 0;
    const hw = oblique ? r : (upright ? e.height : e.width) / 2;
    const hh = oblique ? r : (upright ? e.width : e.height) / 2;
    grow(e.x - hw, e.y - hh);
    grow(e.x + hw, e.y + hh);
  }
  for (const t of trays) t.points.forEach((p) => grow(p.x, p.y));
  for (const s of cableShapes) s.pts.forEach((p) => grow(p.x, p.y));
  if (!Number.isFinite(minX)) return '<p class="muted">Planta vacía.</p>';
  // Texto legible al imprimir: crece con el tamaño del plano. Márgenes para las etiquetas
  // (a la derecha de cada equipo) y para la barra de escala (debajo del plano)
  const k = Math.max(1, Math.max(maxX - minX, maxY - minY) / 900);
  const fs = (n: number) => (n * k).toFixed(1);
  const pad = 30 * k;
  const contentBottom = maxY;
  minX -= pad;
  minY -= pad;
  maxX += pad + 130 * k;
  maxY += pad + 40 * k;
  const w = maxX - minX;
  const h = maxY - minY;

  const out: string[] = [];
  out.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${minX.toFixed(0)} ${minY.toFixed(0)} ${w.toFixed(0)} ${h.toFixed(0)}" class="plan" role="img" aria-label="Plano de ${esc(floorLabel(floor))}">`
  );
  out.push(`<rect x="${minX}" y="${minY}" width="${w}" height="${h}" fill="#fff"/>`);
  const bg = backgrounds[floor];
  if (bg) {
    out.push(
      `<image href="${esc(bg.dataUrl)}" x="${bg.x}" y="${bg.y}" width="${bg.width}" height="${bg.height}" opacity="${bg.opacity}" preserveAspectRatio="none"/>`
    );
  }

  // Muros y canaletas en bloque
  for (const e of els.filter((x) => x.type === 'wall' || x.type === 'tray')) {
    const fill = e.type === 'wall' ? '#475569' : '#E2E8F0';
    out.push(
      `<rect x="${-e.width / 2}" y="${-e.height / 2}" width="${e.width}" height="${e.height}" fill="${fill}" stroke="#64748B" stroke-width="1" transform="translate(${e.x} ${e.y}) rotate(${e.rotation})"/>`
    );
  }
  // Canaletas trazadas
  for (const t of trays) {
    out.push(
      `<polyline points="${pts(t.points)}" fill="none" stroke="#94A3B8" stroke-width="${(t.widthPx ?? 20) + 4}" stroke-linejoin="miter" stroke-linecap="square"/>`,
      `<polyline points="${pts(t.points)}" fill="none" stroke="#F1F5F9" stroke-width="${t.widthPx ?? 20}" stroke-linejoin="miter" stroke-linecap="square"/>`
    );
    const mid = t.points[0];
    out.push(
      `<text x="${mid.x}" y="${mid.y - (t.widthPx ?? 20) / 2 - 6 * k}" font-size="${fs(11)}" fill="#475569" font-family="monospace">${esc(t.code)}</text>`
    );
  }
  // Cables
  for (const s of cableShapes) {
    const spec = CABLE_SPECS[s.cable.category] ?? CABLE_SPECS.Cat6;
    const color = s.status === 'error' ? '#DC2626' : spec.stroke;
    out.push(
      `<polyline points="${pts(s.pts)}" fill="none" stroke="${color}" stroke-width="${(2.5 * k).toFixed(1)}" stroke-linejoin="round"${spec.dashed ? ` stroke-dasharray="${8 * k} ${5 * k}"` : ''}/>`
    );
  }
  // Equipos (las etiquetas van al final, encima de todo, con borde blanco para leerse)
  const labels: string[] = [];
  for (const e of els.filter((x) => x.type !== 'wall' && x.type !== 'tray')) {
    const hw = e.width / 2;
    const hh = e.height / 2;
    const style: Record<string, [string, string]> = {
      rack_mdf: ['#0F172A', '#0F172A'],
      rack_idf: ['#1E293B', '#0F172A'],
      workstation: ['#F8FAFC', '#334155'],
      outlet: ['#ECFDF5', '#059669'],
      consolidation_point: ['#FEF3C7', '#D97706'],
      riser: ['#E0E7FF', '#4F46E5'],
    };
    const [fill, stroke] = style[e.type] ?? ['#F1F5F9', '#334155'];
    out.push(
      `<rect x="${-hw}" y="${-hh}" width="${e.width}" height="${e.height}" rx="${e.type === 'outlet' ? 4 : 2}" fill="${fill}" stroke="${stroke}" stroke-width="2" transform="translate(${e.x} ${e.y}) rotate(${e.rotation})"/>`
    );
    // Etiquetas a la derecha del equipo (debajo se pisarían con la toma o el PC de al lado)
    const r = Math.max(hw, hh);
    const tx = e.x + r + 5 * k;
    // Una sola línea: código y etiqueta TIA-606 (el PC no la repite: es la de su toma)
    const tag =
      e.type === 'workstation'
        ? ''
        : plan.spaceId.get(e.id) ?? (plan.elementLabels.get(e.id) ?? []).join(' · ');
    labels.push(
      `<text x="${tx}" y="${e.y + 4 * k}" font-size="${fs(12)}" font-family="monospace" paint-order="stroke" stroke="#fff" stroke-width="${fs(3)}" stroke-linejoin="round"><tspan font-weight="700" fill="#0F172A">${esc(
        e.code
      )}</tspan>${tag ? `<tspan fill="#6D28D9" font-size="${fs(10.5)}"> ${esc(tag)}</tspan>` : ''}</text>`
    );
  }
  out.push(...labels);
  // Barra de escala: 5 m
  const sx = minX + pad;
  const sy = contentBottom + pad + 30 * k;
  const len = 5 * PIXELS_PER_METER;
  out.push(
    `<g font-family="sans-serif" font-size="${fs(11)}" fill="#0F172A"><rect x="${sx}" y="${sy - 6 * k}" width="${len}" height="${6 * k}" fill="#0F172A"/><rect x="${sx + len / 2}" y="${sy - 6 * k}" width="${len / 2}" height="${6 * k}" fill="#fff" stroke="#0F172A"/><text x="${sx}" y="${sy - 10 * k}">0</text><text x="${sx + len}" y="${sy - 10 * k}" text-anchor="end">5 m</text></g>`
  );
  out.push('</svg>');
  return out.join('');
}

export function buildReportHtml(input: ReportInput): string {
  const { elements, trayPaths, cables, audit, bom, floorCount, scenarioEval } = input;
  const map = new Map(elements.map((e) => [e.id, e]));
  const plan = buildTia606Plan(elements, cables);
  const fill = computeTrayFill(elements, trayPaths, cables);
  const date = (input.generatedAt ?? new Date()).toLocaleDateString('es-ES', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  const racks = elements.filter((e) => e.type === 'rack_mdf' || e.type === 'rack_idf');
  const count = (t: string) => elements.filter((e) => e.type === t).length;
  const errors = audit.issues.filter((i) => i.severity === 'error').length;
  const warnings = audit.issues.length - errors;

  const cableRows = cables
    .map((c) => {
      const from = map.get(c.fromId);
      const to = map.get(c.toId);
      if (!from || !to) return null;
      const ev = evaluateCableTia568(c, from, to, riserOf(c, map));
      const spec = CABLE_SPECS[c.category] ?? CABLE_SPECS.Cat6;
      return { c, from, to, ev, spec, label: plan.cableLabel.get(c.id) ?? '—' };
    })
    .filter((r): r is NonNullable<typeof r> => !!r)
    .sort((a, b) => a.label.localeCompare(b.label, 'es', { numeric: true }));

  const hide = !!input.hideHints;
  const statusCell = (s: string) =>
    hide
      ? '<td class="muted">—</td>'
      : s === 'error'
      ? '<td class="bad">Error</td>'
      : s === 'warning'
      ? '<td class="warn">Aviso</td>'
      : '<td class="ok">Conforme</td>';

  const floors = Array.from({ length: Math.max(1, floorCount) }, (_, f) => f);
  const html: string[] = [];
  html.push(`<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Memoria técnica de cableado · NetCAD</title>
<style>
  @page { size: A4; margin: 16mm 14mm; }
  * { box-sizing: border-box; }
  body { font-family: "Segoe UI", system-ui, sans-serif; color: #0f172a; margin: 0; background: #f1f5f9; line-height: 1.45; font-size: 10.5pt; }
  main { max-width: 190mm; margin: 0 auto; background: #fff; padding: 14mm 12mm; }
  h1 { font-size: 20pt; margin: 0 0 2mm; }
  h2 { font-size: 13pt; margin: 9mm 0 3mm; padding-bottom: 1.5mm; border-bottom: 2px solid #0f172a; }
  h3 { font-size: 11pt; margin: 5mm 0 2mm; }
  table { width: 100%; border-collapse: collapse; font-size: 9pt; }
  th, td { text-align: left; padding: 1.4mm 2mm; border-bottom: 1px solid #e2e8f0; vertical-align: top; }
  th { background: #f8fafc; font-weight: 600; }
  td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .mono { font-family: Consolas, "JetBrains Mono", monospace; }
  .ok { color: #047857; font-weight: 600; } .warn { color: #b45309; font-weight: 600; } .bad { color: #b91c1c; font-weight: 600; }
  .muted { color: #64748b; }
  .meta { display: grid; grid-template-columns: max-content 1fr; gap: 1mm 4mm; margin: 4mm 0; }
  .meta dt { color: #64748b; } .meta dd { margin: 0; }
  [contenteditable] { border-bottom: 1px dashed #94a3b8; min-width: 60mm; display: inline-block; outline: none; }
  [contenteditable]:empty::before { content: attr(data-placeholder); color: #94a3b8; }
  .cards { display: grid; grid-template-columns: repeat(4, 1fr); gap: 2.5mm; }
  .card { border: 1px solid #e2e8f0; border-radius: 2mm; padding: 2.5mm; }
  .card b { display: block; font-size: 13pt; }
  .card span { color: #64748b; font-size: 8.5pt; }
  .plan { width: 100%; height: auto; max-height: 220mm; border: 1px solid #cbd5e1; }
  .floor { break-inside: avoid; }
  .legend { font-size: 8.5pt; color: #475569; margin-top: 1.5mm; }
  .legend i { display: inline-block; width: 7mm; height: 0; border-top: 2.5px solid; vertical-align: middle; margin: 0 1.5mm 0 3mm; }
  .toolbar { position: sticky; top: 0; background: #0f172a; color: #fff; padding: 3mm; text-align: center; font-size: 10pt; }
  .toolbar button { font: inherit; font-weight: 600; padding: 2mm 5mm; border: 0; border-radius: 1.5mm; background: #38bdf8; color: #0f172a; cursor: pointer; margin-left: 3mm; }
  footer { margin-top: 10mm; font-size: 8.5pt; color: #64748b; text-align: center; }
  @media print {
    body { background: #fff; } main { padding: 0; max-width: none; }
    .toolbar { display: none; }
    [contenteditable] { border: 0; }
    h2 { break-after: avoid; } tr { break-inside: avoid; }
    .floor { break-before: page; }
  }
</style>
</head>
<body>
<div class="toolbar">Rellena el proyecto y tu nombre, y después <button type="button" onclick="window.print()">Imprimir o guardar como PDF</button></div>
<main>
<h1>Memoria técnica de cableado estructurado</h1>
<dl class="meta">
  <dt>Proyecto</dt><dd><span contenteditable="true" data-placeholder="Nombre del proyecto">${esc(input.scenarioTitle)}</span></dd>
  <dt>Autor/a</dt><dd><span contenteditable="true" data-placeholder="Tu nombre"></span></dd>
  <dt>Fecha</dt><dd>${esc(date)}</dd>
  <dt>Normas</dt><dd>ANSI/TIA-568 (cableado), TIA-569 (canalizaciones y espacios), TIA-606 (etiquetado)</dd>
</dl>`);

  // 1. Resumen
  html.push(`<h2>1. Resumen</h2>
<div class="cards">
  <div class="card"><b>${floors.length}</b><span>${floors.length === 1 ? 'planta' : 'plantas'}</span></div>
  <div class="card"><b>${racks.length}</b><span>armarios (MDF/IDF)</span></div>
  <div class="card"><b>${count('outlet')}</b><span>tomas RJ45</span></div>
  <div class="card"><b>${count('workstation')}</b><span>puestos de trabajo</span></div>
  <div class="card"><b>${cables.length}</b><span>cables</span></div>
  <div class="card"><b class="mono">${m(audit.totalCableMeters)}</b><span>de cable (enlace permanente)</span></div>
  <div class="card"><b class="mono">${m(bom.trayMeters)}</b><span>de canaleta</span></div>
  <div class="card"><b class="mono">${eur(bom.totalWithTax)}</b><span>presupuesto con IVA</span></div>
</div>
<p>Auditoría: ${
    hide
      ? '<span class="muted">pendiente (modo examen: se incluye al comprobar el reto).</span>'
      : errors === 0 && warnings === 0
      ? '<span class="ok">conforme, sin incidencias.</span>'
      : `<span class="${errors ? 'bad' : 'warn'}">${errors} ${errors === 1 ? 'error' : 'errores'} y ${warnings} ${
          warnings === 1 ? 'advertencia' : 'advertencias'
        }</span> (detalle en el apartado 6).`
  }</p>`);
  if (scenarioEval && !hide) {
    html.push(
      `<h3>Comprobación del reto</h3><table><tbody>${scenarioEval.checklist
        .map((c) => `<tr><td>${c.ok ? '<span class="ok">✔</span>' : '<span class="bad">✘</span>'}</td><td>${esc(c.label)}</td></tr>`)
        .join('')}</tbody></table><p>${
        scenarioEval.passed
          ? `<span class="ok">Reto superado.</span>${scenarioEval.flag ? ` Bandera: <span class="mono">${esc(scenarioEval.flag)}</span>` : ''}`
          : '<span class="warn">Reto sin superar todavía.</span>'
      }</p>`
    );
  }

  // 2. Planos
  html.push('<h2>2. Planos</h2>');
  floors.forEach((f) => {
    html.push(
      `<section class="floor"><h3>${esc(floorLabel(f))}</h3>${buildFloorSvg(input, f)}<div class="legend">Cables:${Object.values(
        CABLE_SPECS
      )
        .map((s) => `<i style="border-top-color:${s.stroke};${s.dashed ? 'border-top-style:dashed;' : ''}"></i>${esc(s.shortLabel)}`)
        .join('')}${hide ? '' : '<i style="border-top-color:#DC2626"></i>con error'} · En violeta, etiqueta TIA-606.</div></section>`
    );
  });

  // 3. Enlaces
  html.push(`<h2>3. Enlaces</h2>
<table><thead><tr><th>Etiqueta</th><th>Origen</th><th>Destino</th><th>Medio</th><th>Vel.</th><th class="num">Enlace perm.</th><th class="num">Canal</th><th>Estado</th></tr></thead><tbody>
${cableRows
  .map(
    (r) =>
      `<tr><td class="mono">${esc(r.label)}</td><td>${esc(r.from.code)}</td><td>${esc(r.to.code)}</td><td>${esc(
        r.spec.shortLabel
      )}</td><td>${r.ev.targetSpeed === '10G' ? '10G' : '1G'}</td><td class="num">${m(r.ev.permanentLinkM)}</td><td class="num">${m(
        r.ev.channelM
      )}</td>${statusCell(r.ev.status)}</tr>`
  )
  .join('\n')}
</tbody></table>`);

  // 4. Canaletas
  html.push(`<h2>4. Canaletas</h2>`);
  if (fill.size === 0) html.push('<p class="muted">Sin canaletas.</p>');
  else {
    html.push(
      `<table><thead><tr><th>Código</th><th>Planta</th><th>Sección</th><th class="num">Longitud</th><th class="num">Cables</th><th class="num">Llenado</th></tr></thead><tbody>${[
        ...fill.values(),
      ]
        .map((t) => {
          const tp = trayPaths.find((x) => x.id === t.trayId);
          const el = map.get(t.trayId);
          const len = tp ? computePolylineMetrics(tp.points).totalM : el ? el.width / PIXELS_PER_METER : 0;
          const cls = hide ? '' : t.status === 'error' ? 'bad' : t.status === 'warning' ? 'warn' : 'ok';
          return `<tr><td class="mono">${esc(t.trayCode)}</td><td>${esc(floorLabel(t.floor))}</td><td>${esc(
            t.size.label
          )}</td><td class="num">${m(len)}</td><td class="num">${t.allCableIds.length}</td><td class="num ${cls}">${
            hide ? '—' : `${t.fillPct.toLocaleString('es-ES')} %`
          }</td></tr>`;
        })
        .join('')}</tbody></table><p class="muted">Llenado en el tramo más cargado; límite del 40 % al instalar y 50 % como máximo (TIA-569).</p>`
    );
  }

  // 5. Armarios y puertos
  html.push(`<h2>5. Armarios y puertos (TIA-606)</h2>`);
  if (racks.length === 0) html.push('<p class="bad">No hay ningún armario.</p>');
  for (const r of [...racks].sort((a, b) => (plan.spaceId.get(a.id) ?? '').localeCompare(plan.spaceId.get(b.id) ?? ''))) {
    const usage = portUsage(r, cables, map);
    const ports = plan.rackPorts.get(r.id) ?? [];
    html.push(
      `<h3><span class="mono">${esc(plan.spaceId.get(r.id))}</span> · ${esc(r.code)} (${esc(r.name)}) · ${esc(
        floorLabel(elementFloor(r))
      )} · ${usage ? `${usage.used}/${usage.capacity} puertos` : ''}</h3>`
    );
    html.push(
      ports.length === 0
        ? '<p class="muted">Sin enlaces de cobre.</p>'
        : `<table><thead><tr><th>Puerto</th><th>Destino</th><th>Planta</th></tr></thead><tbody>${ports
            .map((p) => {
              const o = map.get(p.otherId);
              return `<tr><td class="mono">${esc(p.label)}</td><td>${esc(o?.code ?? '?')}</td><td>${esc(
                o ? floorLabel(elementFloor(o)) : ''
              )}</td></tr>`;
            })
            .join('')}</tbody></table>`
    );
  }

  // 6. Auditoría
  html.push(`<h2>6. Auditoría TIA-568/569</h2>`);
  html.push(
    hide
      ? '<p class="muted">Pendiente: modo examen activo. Comprueba el reto en NetCAD y vuelve a generar el informe.</p>'
      : audit.issues.length === 0
      ? '<p class="ok">Sin incidencias.</p>'
      : `<table><thead><tr><th>Tipo</th><th>Regla</th><th>Elemento</th><th>Incidencia y corrección</th></tr></thead><tbody>${audit.issues
          .map(
            (i) =>
              `<tr><td class="${i.severity === 'error' ? 'bad' : 'warn'}">${i.severity === 'error' ? 'Error' : 'Aviso'}</td><td class="mono">${esc(
                i.ruleCode
              )}</td><td>${esc(i.targetLabel)}</td><td><b>${esc(i.title)}</b><br>${esc(i.description)}<br><span class="muted">${esc(
                i.recommendation
              )}</span></td></tr>`
          )
          .join('')}</tbody></table>`
  );

  // 7. Presupuesto
  html.push(`<h2>7. Presupuesto de materiales</h2>
<table><thead><tr><th>Partida</th><th class="num">Cantidad</th><th class="num">Precio</th><th class="num">Importe</th></tr></thead><tbody>
${bom.items
  .map(
    (it) =>
      `<tr><td>${esc(it.description)}<br><span class="muted">${esc(it.detail)}</span></td><td class="num">${esc(
        it.quantity
      )} ${esc(it.unit)}</td><td class="num">${eur(it.unitPrice)}</td><td class="num">${eur(it.subtotal)}</td></tr>`
  )
  .join('\n')}
<tr><td colspan="3" class="num">Subtotal</td><td class="num">${eur(bom.subtotalMaterial)}</td></tr>
<tr><td colspan="3" class="num">IVA (21 %)</td><td class="num">${eur(bom.tax21)}</td></tr>
<tr><th colspan="3" class="num">Total</th><th class="num">${eur(bom.totalWithTax)}</th></tr>
</tbody></table>
<p class="muted">Precios orientativos editables en la lista de materiales de NetCAD. Cable con margen de holgura incluido.</p>
<footer>Generado con NetCAD · Simulador de cableado estructurado · unfantasmaenelsistema.com</footer>
</main>
</body>
</html>`);
  return html.join('\n');
}
