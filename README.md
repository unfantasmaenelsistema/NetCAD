<div align="center">
  <a href="https://www.unfantasmaenelsistema.com/" target="_blank" rel="noopener noreferrer">
    <img src="public/assets/logo.png" alt="Logo Un Fantasma en el Sistema" width="88" />
  </a>
  <h1>NetCAD · Simulador de Cableado Estructurado</h1>
  <p>
    <strong>Entorno CAD educativo 100% cliente (Zero-Backend) para diseño de planos de red, trazado ortogonal, auditoría normativa ANSI/TIA-568, presupuesto BOM y retos CTF.</strong>
  </p>
  <p>
    <a href="https://www.unfantasmaenelsistema.com/"><img src="https://img.shields.io/badge/Academia-unfantasmaenelsistema.com-0284C7?style=flat-square" alt="Web Oficial" /></a>
    <img src="https://img.shields.io/badge/TIA%2FEIA--568-Compliant-10B981?style=flat-square" alt="TIA/EIA-568" />
    <a href="https://unfantasmaenelsistema.github.io/NetCAD/"><img src="https://img.shields.io/badge/Probar-en%20el%20navegador-0F172A?style=flat-square&logo=github" alt="Probar en GitHub Pages" /></a>
    <img src="https://img.shields.io/badge/License-MIT-334155?style=flat-square" alt="Licencia MIT" />
  </p>
</div>

---

## Descripción General

**NetCAD · Cableado Estructurado** es un simulador interactivo de arquitectura de redes orientado a estudiantes de FP, certificaciones de redes, ingenieros de sistemas y academias técnicas. Permite diseñar planos de planta sobre una cuadrícula milimetrada real (`1 celda = 1.00 m`), dibujar canaletas ortogonales a 90°, tender enlaces de cobre o fibra óptica con ajuste magnético (*snap*), validar automáticamente el cumplimiento de la norma **ANSI/TIA-568** y generar una **Lista de Materiales (BOM)** exportable a CSV sin depender de ningún servidor.

Desarrollado para funcionar íntegramente en el navegador y desplegarse de forma estática en **GitHub Pages**.

**▶ Pruébalo ya:** https://unfantasmaenelsistema.github.io/NetCAD/

---

## Capturas de Pantalla

> Capturas reales de la aplicación, tomadas sobre la compilación de producción.

### 1. Editor CAD con varias plantas y etiquetas TIA-606
> Escenario 4 resuelto, Planta 1: el Rack IDF junto al patinillo, la canaleta del pasillo y las tomas con su etiqueta TIA-606 (`1A-A01`…). A la derecha, el panel del armario con su capacidad de puertos y qué hay en cada uno.

![Editor CAD en la Planta 1 con el IDF seleccionado y las etiquetas TIA-606](docs/screenshots/01-editor-cad.png)

### 2. Auditoría normativa TIA/EIA-568 y TIA-569
> El Escenario 4 sin resolver: las tomas de la Planta 1 bajan en cobre hasta el MDF de la planta baja. La auditoría marca el cableado horizontal entre plantas y la atenuación de Cat6 a 10 Gbps, con la recomendación para cada fallo.

![Auditoría del Escenario 4 con el cableado horizontal entre plantas](docs/screenshots/02-auditoria-tia568.png)

### 3. Reto CTF superado
> Con el IDF en la Planta 1, el troncal de fibra por el patinillo y las tomas recableadas, la lista de comprobación queda completa y aparece la flag.

![Escenario 4 resuelto con la flag desbloqueada](docs/screenshots/03-ctf-flag.png)

### 4. Lista de materiales (BOM) y presupuesto
> Bobinas de 305 m con un 10 % de margen, fibra por metros, patch panels, rosetas, canaleta, latiguillos, sellado cortafuegos del patinillo, armarios e IVA (21 %), con precios editables y exportación a CSV.

![Lista de materiales con precios editables, IVA y exportación CSV](docs/screenshots/04-bom-presupuesto.png)

### 5. Versión móvil
> En pantallas estrechas el plano queda arriba y la paleta y las propiedades pasan debajo, sin desbordes laterales.

<img src="docs/screenshots/05-movil.png" alt="NetCAD en un móvil" width="300" />

### 6. Mapa de distancias al armario
> Escenario 3: desde el MDF, la nave pasa de verde (≤ 55 m, Cat6 a 10 Gbps) a ámbar (≤ 90 m) y a rojo (> 90 m). Los puestos del fondo quedan en rojo: hace falta un IDF más cerca. Abajo, la distancia exacta bajo el cursor.

![Mapa de distancias del Escenario 3 en verde, ámbar y rojo](docs/screenshots/06-mapa-distancias.png)

### 7. Llenado de canaletas (TIA-569)
> La canaleta de la planta baja del Escenario 4 cambiada a minicanal de 20×10 mm: con 6 cables llega al 105,7 % y se marca en rojo en el plano y en el panel, con los límites del 40 % y el 50 %.

![Canaleta seleccionada con el llenado por encima del 50 %](docs/screenshots/07-llenado-canaleta.png)

### 8. Modo examen
> El mismo plano con «Sin pistas»: ningún cable en rojo, sin contador en la auditoría y, en el panel, solo las medidas. Las incidencias aparecen al pulsar «Comprobar reto».

![Escenario 4 en modo examen con un cable seleccionado](docs/screenshots/08-modo-examen.png)

### 9. Informe para entregar
> Memoria técnica lista para imprimir o guardar como PDF: proyecto y autor/a editables, resumen, comprobación del reto, plano de cada planta con etiquetas y escala, y después las tablas de enlaces, canaletas, puertos, auditoría y presupuesto.

<img src="docs/screenshots/09-informe.png" alt="Memoria técnica de cableado generada por NetCAD" width="600" />

---

## Funcionalidades Principales

### Diseño CAD y Topología (Fase 1)
- **Paleta de Elementos**: Racks `MDF` (42U / 48 puertos) e `IDF` (24U / 24 puertos), Puestos de Trabajo (`PC`), Tomas/Rosetas `RJ45`, Puntos de Consolidación (`CP`), Canaletas y Muros estructurales.
- **Drag & Drop y Edición Precisa**: Arrastra componentes al lienzo con ajuste opcional a la rejilla, rota en pasos de 90°, redimensiona muros/canaletas e inspecciona coordenadas métricas `X/Y` y ocupación de puertos en el Rack.
- **Edificios de varias plantas**: Hasta 6 plantas con selector en el plano. Cada elemento y canaleta pertenece a una planta; el **Patinillo** (paso vertical) aparece en todas en la misma posición. Para cablear entre plantas se pasa por el patinillo y se cambia de planta sin soltar el cable; su longitud suma el tramo de cada planta más la altura entre plantas (3,5 m por defecto, editable en el patinillo).
- **Mapa de distancias al armario**: Capa que colorea cada metro de la planta según la longitud de cable hasta el armario más cercano por canaleta (verde ≤ 55 m, ámbar ≤ 90 m, rojo > 90 m), con la distancia exacta bajo el cursor. Sirve para decidir dónde poner el armario antes de cablear.
- **Plano real de fondo** (botón «Fondo»): carga una imagen del plano del edificio (PNG, JPG o WebP), ajusta su opacidad y **calibra la escala** marcando dos puntos de una cota conocida y escribiendo cuántos metros hay entre ellos. Se guarda por planta en el navegador y en el JSON (no en el enlace `?map=`, que sería enorme).
- **Edición de vértices**: arrastra el extremo o un tramo de una canaleta seleccionada (se mantiene ortogonal) y los puntos de paso de un cable seleccionado (se pegan a la canaleta si los acercas); doble clic en un punto de paso lo quita. «Trazar por canaleta» recalcula el recorrido más corto del cable por las bandejas.
- **Historial y Exportación Vectorial**: Deshacer / Rehacer (`Ctrl+Z` / `Ctrl+Y`) y exportación del plano completo a **SVG vectorial**, además de guardar/cargar topologías en **JSON**.

### Motor de Trazado y Categorías de Medios (Fase 2)
- **Herramienta de Canaletas 90° (`T`)**: Dibujo poligonal estrictamente ortogonal con acotación en tiempo real por segmento.
- **Tendido Inteligente con Snap (`C`)**: Al acercar el cursor a una canaleta existente, el cable se acopla magnéticamente (`Snap`) siguiendo automáticamente las esquinas de la bandeja.
- **Tipos de Medios Diferenciados**:
  - `Cat5e` (Gris · hasta 1 Gbps)
  - `Cat6` (Azul · 10 Gbps hasta 55 m / 1 Gbps hasta 90 m)
  - `Cat6a` (Amarillo/Ámbar · 10 Gbps hasta 90 m de enlace permanente / 100 m canal)
  - `Fibra Óptica OM3/OM4` (Aguamarina · Backbone 10 Gbps hasta 300–400 m)

### Motor Educativo ANSI/TIA-568 y Guía Técnica (Fase 3 + Mejoras)
- **Regla de los 90 Metros (Enlace Permanente)**: Cualquier enlace horizontal en cobre que supere los `90.0 m` parpadea en rojo en el plano y muestra la alerta `¡Violación de Norma: Enlace Permanente > 90m!`. Si el enlace pasa por un **Punto de Consolidación**, se suma el recorrido completo `Rack → CP → Toma` (regla `TIA-568-PERM-90`): dos tramos de 60 m y 40 m ya no pasan por separado.
- **Distancia mínima del Punto de Consolidación**: El CP debe estar al menos a `15 m` del cuarto de telecomunicaciones; si no, la auditoría avisa (`TIA-568-CP-15`).
- **Cálculo de Canal Completo (≤ 100 m)**: Campos configurables para latiguillos (*Patch Cords*) en Área de Trabajo (`WA`) y Cuarto de Telecomunicaciones (`TR`), comprobando `Enlace + WA + TR ≤ 100 m`.
- **Reglas entre plantas**: un cable que cambia de planta sin pasar por un patinillo es un error (`TIA-569-RISER`); el cableado horizontal no puede cambiar de planta, solo el troncal entre armarios (`TIA-568-HORIZ-PLANTA`); y cada planta con puestos necesita su armario (`TIA-569-TR-PLANTA`).
- **Llenado de canaletas (TIA-569)**: cada canaleta tiene sección (20×10 a 300×100 mm). NetCAD suma la sección de los cables (Cat6 ≈ 6,2 mm, Cat6a ≈ 7,6 mm) en el tramo más cargado: aviso por encima del 40 % (`TIA-569-LLENADO-40`) y error por encima del 50 % (`TIA-569-LLENADO-50`).
- **Puertos del armario**: capacidad editable (24 a 144 puertos en armarios, 6/12/24 en puntos de consolidación, 1/2/4 en tomas); más enlaces que puertos es un error (`CAP-PUERTOS`).
- **Etiquetado TIA-606** (botón «TIA-606»): identificador de cada armario (`0A` = planta 0, armario A), puerto del panel en cada enlace horizontal (`0A-A01`, panel B a partir del puerto 25) y troncales `0A/1A-01`. El punto de consolidación pasa la etiqueta a la toma, y el panel del armario lista qué hay en cada puerto.
- **Alertas de Velocidad y Atenuación**: Detecta intentos de `10GBASE-T` sobre `Cat5e` y atenuación de `Cat6` a `10 Gbps` por encima de `55 m`.
- **Guía Técnica Integrada (`Guía TIA-568`)**: Diagrama visual Enlace Permanente vs. Canal Completo, tabla interactiva de código de colores **T568A / T568B** (pines 1–8) y referencia rápida de categorías y atajos.

### Logística y Presupuesto BOM (Fase 4)
- Conteo dinámico de bobinas de `305 m` o metros de fibra con **+10% de margen de desperdicio y caídas**, rosetas RJ45, Patch Panels de 24/48 puertos, metros de canaleta y latiguillos.
- Precios unitarios editables en tiempo real con desglose de Base Imponible, IVA (21%) y Total.
- Exportación directa a **CSV** (`UTF-8` con BOM para Excel) generada 100% en cliente mediante `Blob`.

### Modo Academia (CTF) y Persistencia sin Backend (Fase 5)
- **Persistencia en URL (`?map=base64...`)**: Cada cambio serializa la topología en JSON codificado en Base64 UTF-8 dentro de la barra de direcciones para compartir ejercicios o entregar soluciones con un clic.
- **5 Escenarios Integrados**:
  1. **Plano Libre (Demo)**: Oficina con rack MDF, punto de consolidación, roseta y dos puestos, para diseñar libremente.
  2. **Escenario 1 (Fácil)**: Conectar los 5 PCs al rack `MDF-01` sin errores TIA-568 y con la base imponible ≤ 1.000 €.
  3. **Escenario 2 (CTF)**: Plano pre-dibujado con un fallo normativo y otro de categoría ocultos; la Flag aparece al corregir ambos.
  4. **Escenario 3 (CTF Backbone)**: Ala remota a más de 100 m: hay que instalar un Rack `IDF`, unirlo al `MDF-01` con fibra `OM3/OM4` y llevar cada puesto al MDF o al IDF.
  5. **Escenario 4 (CTF Dos Plantas)**: Edificio de 70 m con un único patinillo. Las tomas de la Planta 1 bajan en cobre hasta el MDF de la planta baja: hay que poner un `IDF` en la Planta 1, unirlo al MDF con fibra por el patinillo y recablear las tomas a ese IDF. Dónde se coloque el IDF importa: lejos del patinillo, las tomas del otro extremo superan los 55 m de Cat6 a 10 Gbps.
- **Modo examen** (botón «Sin pistas» en la franja del reto): oculta los cables en rojo, los avisos del plano y del panel, el llenado y el contador de la auditoría hasta pulsar «Comprobar reto». Las medidas siguen visibles: decidir si cumplen es el ejercicio. El enlace compartido lleva `&examen=1`, así que el docente puede repartir el reto ya en modo examen.
- **Informe para entregar** (botón «Informe»): memoria técnica imprimible o en PDF con portada editable (proyecto y autor/a), resumen, plano de cada planta con etiquetas TIA-606 y escala, tabla de enlaces, canaletas con su llenado, puertos de cada armario, auditoría y presupuesto con IVA. En modo examen sale sin estados ni auditoría.
- **Comprobaciones de verdad**: Un puesto solo cuenta si llega al rack siguiendo los cables (directamente o por rosetas y puntos de consolidación); unir PCs entre sí no vale. En el Escenario 3 la fibra tiene que ir de `MDF` a `IDF`: un tramo de fibra cualquiera no es un troncal.

<details>
<summary><strong>Soluciones y Flags CTF (solo para docentes)</strong></summary>

- **Escenario 1 (Fácil)**: `CTF{5PC_BUDG3T_0K}`: conectar los 5 PCs al `MDF-01` por la canaleta central, sin errores ni advertencias, con la base imponible ≤ 1.000 €.
- **Escenario 2 (CTF Error Oculto)**: `CTF{TIA568_RUL3S}`: acortar el enlace de `TO-03` (el desvío perimetral supera los 90 m de enlace permanente) y cambiar a `Cat6a` el enlace `10G` de `TO-02`, que va en `Cat5e`.
- **Escenario 3 (CTF Backbone IDF)**: `CTF{IDF_B4CKB0N3_10G}`: instalar un `IDF` en el Ala Este, unirlo al `MDF-01` con **fibra OM3/OM4** y conectar los puestos lejanos al `IDF` y los cercanos al `MDF`, sin errores ni advertencias.
- **Escenario 4 (CTF Dos Plantas)**: `CTF{UN_TR_P0R_PL4NT4}`: poner un `IDF` en la Planta 1 cerca del patinillo `PV-01` (p. ej. en `31,5 m, 4 m`), trazar la **fibra** `MDF-01 → PV-01 → IDF`, borrar los cuatro cables que bajan de la Planta 1 y conectar `TO-11…TO-14` al IDF por la canaleta de la Planta 1, sin errores ni advertencias.

</details>

---

## Atajos de Teclado CAD

| Atajo | Acción |
| :--- | :--- |
| `V` | Herramienta Seleccionar / Mover |
| `T` | Dibujar Canaleta ortogonal 90° |
| `C` | Trazar Cable UTP / Fibra |
| `H` o `Espacio` | Desplazar lienzo (*Pan*) |
| `Ctrl + Z` / `Ctrl + Y` | Deshacer / Rehacer cambios |
| `Ctrl + D` | Duplicar elemento seleccionado |
| `Supr` / `Backspace` | Eliminar nodo, canaleta o cable seleccionado |
| `Esc` | Cancelar trazo activo o cerrar modal |

---

## Instalación Local y Desarrollo

Requisitos previos: **[Bun](https://bun.sh/)** (el proyecto usa `bun.lock`).

```bash
# 1. Clonar el repositorio
git clone https://github.com/unfantasmaenelsistema/NetCAD.git
cd NetCAD

# 2. Instalar dependencias
bun install

# 3. Iniciar servidor de desarrollo (http://localhost:3000)
bun run dev

# 4. Verificar tipos TypeScript y compilar para producción (carpeta dist/)
bun run lint
bun run build
```

---

## Despliegue en GitHub Pages

El proyecto usa `base: './'` en `vite.config.ts` y el flujo `.github/workflows/deploy.yml`: cada `push` a `main` instala con Bun (`bun install --frozen-lockfile`), comprueba los tipos, compila `dist/` y lo publica en https://unfantasmaenelsistema.github.io/NetCAD/ (en **Settings → Pages**, la fuente es **GitHub Actions**).

---

## Novedades: varias plantas y mapa de distancias

- **Plantas y patinillo**: selector de plantas abajo a la derecha (botón «+ Planta» si solo hay una), elemento **Patinillo** en la paleta y cables entre plantas que suben por él, con su tramo vertical en la longitud, la auditoría y el presupuesto (más una partida de sellado cortafuegos por forjado).
- **Tres reglas nuevas**: `TIA-569-RISER`, `TIA-568-HORIZ-PLANTA` y `TIA-569-TR-PLANTA`.
- **Escenario 4 (CTF Dos Plantas)**: una sola canalización vertical y una planta sin armario.
- Los enlaces `?map=` y los JSON antiguos siguen cargando (todo va a la planta baja); los nuevos guardan `floorCount`.
- **Mapa de distancias** (botón «Distancias»): colorea la planta según los metros de cable hasta el armario más cercano siguiendo las canaletas. Verde hasta 55 m (Cat6 a 10 Gbps), ámbar hasta 90 m (enlace permanente) y rojo por encima. La barra de abajo da la distancia exacta bajo el cursor. Mueve el armario y el mapa se recalcula al momento.
- **Arreglos**: el plano ya no da un salto al empezar un cable o una canaleta (los botones «Cancelar ruta» y «Terminar» flotan sobre el plano) y el zoom con la rueda ya no da error en la consola.

## Novedades: herramientas de proyecto

- **Llenado de canaletas** con sección por canaleta y reglas del 40 % y 50 %.
- **Puertos del armario** y regla `CAP-PUERTOS`.
- **Etiquetado TIA-606** en el plano, en el panel del armario y en cada cable.
- **Edición de vértices** de canaletas y cables, y «Trazar por canaleta».
- **Plano real de fondo** con calibración de escala a dos puntos.
- **Informe para entregar** (imprimir o guardar como PDF).
- **Modo examen** («Sin pistas») para que los fallos no se vean hasta comprobar el reto.

## Novedades de la versión 2

- **Despliegue reparado**: el workflow usaba la caché de npm sin `package-lock.json` y fallaba siempre; ahora instala con Bun y publica en GitHub Pages.
- **Regla de los 90 m a través del Punto de Consolidación**: se suma `Rack → CP → Toma` en vez de medir cada tramo por separado.
- **Aviso de CP a menos de 15 m** del cuarto de telecomunicaciones.
- **Retos sin atajos**: los escenarios comprueban que cada puesto llega de verdad al rack (no vale encadenar PCs) y el Escenario 3 exige el troncal de fibra `MDF ↔ IDF`.
- **Versión móvil**: cabecera y barra de herramientas se reparten en varias filas y el plano queda arriba, sin desbordes.
- **Limpieza**: fuera las dependencias y ficheros que no se usaban, y las capturas son reales (PNG).
- Corregidos en este README la flag y el presupuesto del Escenario 1, y las URL de ejemplo.
- **Escenario 2 sin atajo**: el desvío perimetral de `TO-03` medía 82,5 m y no saltaba la regla de los 90 m, así que bastaba con corregir el Cat5e. Ahora mide 92,5 m (canal 97,5 m) y cada punto de la lista de comprobación se marca con su propio fallo.

---

## Autoría y Licencia

Proyecto creado para la academia online [**Un Fantasma en el Sistema**](https://www.unfantasmaenelsistema.com/).  
Distribuido bajo licencia **MIT** — consulta el archivo [`LICENSE`](LICENSE) para más información.
