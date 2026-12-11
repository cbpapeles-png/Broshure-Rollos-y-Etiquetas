/*
 * Visor de catálogos Flipbook
 * PDF.js (renderizado) + StPageFlip (efecto de pasar páginas)
 */
import * as pdfjsLib from "../vendor/pdfjs/pdf.min.mjs";

const CFG = Object.assign(
  {
    pdfUrl: "",
    title: "",
    showCover: true,
    allowUpload: true,
    allowDownload: false,
    spineShadow: true,
    flipTime: 900,
    maxZoom: 4,
    pageOrder: "",
  },
  window.FLIPBOOK_CONFIG || {}
);

const VENDOR = new URL("../vendor/pdfjs/", import.meta.url).href;
pdfjsLib.GlobalWorkerOptions.workerSrc = VENDOR + "pdf.worker.min.mjs";

/* ---------------- Elementos ---------------- */
const $ = (id) => document.getElementById(id);
const app = $("app");
const stage = $("stage");
const zoomLayer = $("zoomLayer");
const bookHost = $("bookHost");
const panLayer = $("panLayer");
const loaderText = $("loaderText");
const progressBar = $("progressBar");
const pageInput = $("pageInput");
const pageTotal = $("pageTotal");
const zoomValue = $("zoomValue");
const fileInput = $("fileInput");

const isTouch = window.matchMedia("(hover: none)").matches || navigator.maxTouchPoints > 1;
// Límite de píxeles por página (los móviles tienen menos memoria para canvas)
const MAX_CANVAS_AREA = isTouch ? 14_000_000 : 34_000_000;

/* ---------------- Estado ---------------- */
let doc = null;
let pageFlip = null;
let slots = [];               // hojas del libro (incluye hoja en blanco de relleno si hace falta)
let pageRatio = 612 / 792;    // ancho / alto de la página
let layout = { landscape: true, pageW: 0, pageH: 0, bookW: 0 };
let docToken = 0;
let zoom = 1, tx = 0, ty = 0;
let renderZoom = 1;           // zoom con el que se pide la resolución de las páginas visibles
let rendering = false;
let currentRenderTask = null;
let sourceUrl = null;
let totalShown = 0;           // número de páginas que ve el lector (según pageOrder)

if (CFG.spineShadow) app.classList.add("spine-on");

/* ==========================================================
   Carga del PDF
   ========================================================== */
function setProgress(p) {
  progressBar.style.width = Math.max(0, Math.min(100, p)) + "%";
}

function showLoading(text) {
  $("message").hidden = true;
  app.classList.add("is-loading");
  loaderText.textContent = text || "Cargando catálogo…";
  setProgress(4);
}

function hideLoading() {
  app.classList.remove("is-loading");
}

function showMessage(text, withUpload) {
  app.classList.remove("is-loading");
  $("messageText").textContent = text;
  $("messageUpload").hidden = !(withUpload && !$("btnUpload").hidden);
  $("message").hidden = false;
}

async function openPdf(source, label) {
  const token = ++docToken;
  showLoading();
  resetZoom(false);

  if (currentRenderTask) { try { currentRenderTask.cancel(); } catch (_) {} }
  if (doc) { try { await doc.destroy(); } catch (_) {} doc = null; }

  const params = {
    cMapUrl: VENDOR + "cmaps/",
    cMapPacked: true,
    standardFontDataUrl: VENDOR + "standard_fonts/",
    wasmUrl: VENDOR + "wasm/",
    iccUrl: VENDOR + "iccs/",
    isEvalSupported: false,
    enableXfa: false,
    // Carga progresiva: solo se descargan las partes del PDF que se van necesitando
    disableAutoFetch: true,
    disableStream: true,
    rangeChunkSize: 262144,
  };
  if (source.url) params.url = source.url;
  else params.data = source.data;

  const task = pdfjsLib.getDocument(params);
  task.onProgress = ({ loaded, total }) => {
    if (token !== docToken || !total) return;
    setProgress(8 + 42 * (loaded / total));
  };

  let pdf;
  try {
    pdf = await task.promise;
  } catch (err) {
    if (token !== docToken) return;
    console.error(err);
    const missing = err && /Missing|Response/i.test(err.name || "");
    showMessage(
      missing
        ? "No se encontró el catálogo solicitado."
        : "No fue posible abrir el catálogo. Verifique que el archivo sea un PDF válido.",
      true
    );
    return;
  }
  if (token !== docToken) { pdf.destroy(); return; }
  doc = pdf;
  setProgress(55);

  // Proporción de la página (se toma de la primera página)
  const order = pageOrderFor(doc.numPages);
  const first = await doc.getPage(order[0]);
  const vp = first.getViewport({ scale: 1 });
  pageRatio = vp.width / vp.height;

  // Título
  let title = CFG.title;
  if (!title || source.data) {
    try {
      const meta = await doc.getMetadata();
      title = (meta && meta.info && meta.info.Title) || label || title || "Catálogo";
    } catch (_) { title = label || "Catálogo"; }
    if (source.data && label) title = label.replace(/\.pdf$/i, "");
  }
  document.title = title;
  $("docTitle").textContent = title;

  // Descarga (desactivada por defecto)
  const dl = $("btnDownload");
  dl.hidden = !(CFG.allowDownload && source.url);
  if (!dl.hidden) dl.href = source.url;

  buildBook(order, readStartPage());

  // Mostrar el libro cuando las páginas visibles estén listas (o tras un tiempo máximo)
  await Promise.race([waitForVisibleRendered(token), sleep(6000)]);
  if (token !== docToken) return;
  setProgress(100);
  hideLoading();
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

function waitForVisibleRendered(token) {
  return new Promise((resolve) => {
    const check = () => {
      if (token !== docToken) return resolve();
      const vis = visibleSlots();
      const done = vis.length && vis.every((i) => slots[i].pdfPage == null || slots[i].renderedPx > 0);
      if (done) resolve(); else setTimeout(check, 60);
    };
    check();
  });
}

/* ==========================================================
   Construcción del libro
   ========================================================== */
// Orden de páginas del PDF a mostrar, p. ej. "29,2-28". Vacío = todas en orden.
// Solo se aplica al catálogo configurado, no a PDF abiertos desde el equipo.
let applyOrder = true;
function pageOrderFor(numPages) {
  const all = Array.from({ length: numPages }, (_, k) => k + 1);
  if (!applyOrder || !CFG.pageOrder) return all;
  const out = [];
  for (const part of String(CFG.pageOrder).split(",")) {
    const m = part.trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/);
    if (!m) continue;
    const a = +m[1], b = m[2] ? +m[2] : a;
    const step = a <= b ? 1 : -1;
    for (let p = a; step > 0 ? p <= b : p >= b; p += step) if (p >= 1 && p <= numPages) out.push(p);
  }
  return out.length ? out : all;
}

function makeSlots(order) {
  const list = order.map((p, k) => ({ pdfPage: p, num: k + 1 }));
  // Para que la contraportada quede sola, el total de hojas debe ser par:
  // si no lo es, se inserta una hoja en blanco antes de la contraportada.
  if (CFG.showCover && list.length > 2 && list.length % 2 === 1) {
    list.splice(list.length - 1, 0, { pdfPage: null, num: null });
  }
  return list;
}

function slotSide(i, n) {
  if (CFG.showCover) {
    if (i === 0 || (i === n - 1 && n % 2 === 0)) return "cover";
    return i % 2 === 1 ? "left" : "right";
  }
  return i % 2 === 0 ? "left" : "right";
}

function buildBook(order, startNum) {
  if (pageFlip) { try { pageFlip.destroy(); } catch (_) {} pageFlip = null; }
  bookHost.innerHTML = "";
  totalShown = order.length;
  pageTotal.textContent = totalShown;

  slots = makeSlots(order);
  const n = slots.length;

  const els = slots.map((slot, i) => {
    const el = document.createElement("div");
    el.className = "page page--" + slotSide(i, n);
    el.dataset.density = "soft";
    const inner = document.createElement("div");
    inner.className = "page-inner";
    const spinner = document.createElement("div");
    spinner.className = "page-spinner";
    const spine = document.createElement("div");
    spine.className = "page-spine";
    inner.append(spinner, spine);
    el.appendChild(inner);
    if (slot.pdfPage == null) el.classList.add("page--blank", "is-rendered");
    Object.assign(slot, { el, inner, spine, canvas: null, renderedPx: 0, linksDone: false });
    return el;
  });

  const book = document.createElement("div");
  book.className = "book";
  bookHost.appendChild(book);

  computeLayout();
  bookHost.style.width = layout.bookW + "px";

  let startIndex = 0;
  if (startNum > 1) {
    const idx = slots.findIndex((s) => s.num === startNum);
    if (idx > 0) startIndex = idx;
  }

  const baseW = 600;
  pageFlip = new St.PageFlip(book, {
    width: baseW,
    height: Math.round(baseW / pageRatio),
    size: "stretch",
    minWidth: layout.landscape ? layout.pageW - 1 : layout.bookW + 1,
    maxWidth: 20000,
    minHeight: 50,
    maxHeight: 40000,
    autoSize: true,
    showCover: CFG.showCover,
    usePortrait: true,
    drawShadow: true,
    maxShadowOpacity: 0.5,
    flippingTime: CFG.flipTime,
    mobileScrollSupport: false,
    showPageCorners: !isTouch,
    swipeDistance: 30,
    clickEventForward: true,
    useMouseEvents: true,
    startPage: startIndex,
  });

  pageFlip.on("flip", onPageChange);
  pageFlip.on("changeOrientation", () => { applyLayout(); onPageChange(); });
  pageFlip.on("changeState", (e) => {
    if (e.data === "flipping" || e.data === "user_fold") {
      if (zoom > 1 && !pinch) resetZoom(true);
      scheduleRender();
    }
  });
  pageFlip.on("init", () => { applyLayout(); onPageChange(); });

  pageFlip.loadFromHTML(els);
  applyLayout();
  onPageChange();
}

/* ==========================================================
   Distribución responsive
   ========================================================== */
function computeLayout() {
  const r = stage.getBoundingClientRect();
  const padX = r.width < 600 ? 10 : 34;
  const padY = r.height < 500 ? 8 : 22;
  const aw = Math.max(100, r.width - padX * 2);
  const ah = Math.max(100, r.height - padY * 2);

  const spreadPageW = Math.min(aw / 2, ah * pageRatio);
  const singlePageW = Math.min(aw, ah * pageRatio);
  // Doble página cuando cada página conserva al menos ~72% del tamaño que tendría sola
  const landscape = spreadPageW >= singlePageW * 0.72;
  const pageW = Math.floor(landscape ? spreadPageW : singlePageW);

  layout = { landscape, pageW, pageH: pageW / pageRatio, bookW: landscape ? pageW * 2 : pageW };
  return layout;
}

function applyLayout() {
  computeLayout();
  bookHost.style.width = layout.bookW + "px";
  if (!pageFlip) return;
  const book = bookHost.querySelector(".book");
  if (book) { book.style.minWidth = "0"; book.style.minHeight = "0"; }
  const s = pageFlip.getSettings();
  // StPageFlip decide entre una o dos páginas según minWidth: se ajusta para forzar nuestra decisión
  s.minWidth = layout.landscape ? layout.pageW - 1 : layout.bookW + 1;
  try { pageFlip.update(); } catch (_) {}
  bookHost.classList.toggle("is-landscape", pageFlip.getOrientation() === "landscape");
  if (zoom > 1) { clampPan(); applyTransform(false); }
  scheduleRender();
}

let resizeRaf = 0;
function onResize() {
  cancelAnimationFrame(resizeRaf);
  resizeRaf = requestAnimationFrame(applyLayout);
}
window.addEventListener("resize", onResize);
if ("ResizeObserver" in window) new ResizeObserver(onResize).observe(stage);

/* ==========================================================
   Páginas visibles, indicador y navegación
   ========================================================== */
function currentIndex() {
  return pageFlip ? pageFlip.getCurrentPageIndex() : 0;
}

function visibleSlots() {
  if (!pageFlip || !slots.length) return [];
  const n = slots.length;
  const i = Math.max(0, Math.min(n - 1, currentIndex()));
  if (pageFlip.getOrientation() === "portrait") return [i];
  if (CFG.showCover) {
    if (i === 0) return [0];
    if (i === n - 1 && n % 2 === 0) return [n - 1];
    const left = i % 2 === 1 ? i : i - 1;
    return [left, left + 1].filter((x) => x < n);
  }
  const left = i - (i % 2);
  return [left, left + 1].filter((x) => x < n);
}

function visiblePdfPages() {
  return visibleSlots().map((i) => slots[i].num).filter((p) => p != null);
}

function onPageChange() {
  if (!pageFlip || !doc) return;
  const pages = visiblePdfPages();
  if (pages.length) {
    const label = pages.length > 1 ? pages[0] + "–" + pages[pages.length - 1] : String(pages[0]);
    if (document.activeElement !== pageInput) pageInput.value = label;
    const url = new URL(location.href);
    url.hash = "p=" + pages[0];
    history.replaceState(null, "", url);
  }
  const vis = visibleSlots();
  const atStart = vis.includes(0);
  const atEnd = vis.includes(slots.length - 1);
  for (const id of ["btnPrev", "btnFirst", "sidePrev"]) $(id).disabled = atStart;
  for (const id of ["btnNext", "btnLast", "sideNext"]) $(id).disabled = atEnd;
  scheduleRender();
}

function readStartPage() {
  const m = /p=(\d+)/.exec(location.hash);
  return m ? parseInt(m[1], 10) : 1;
}

function goNext() {
  if (!pageFlip) return;
  if (zoom > 1) resetZoom(true);
  pageFlip.flipNext("top");
}
function goPrev() {
  if (!pageFlip) return;
  if (zoom > 1) resetZoom(true);
  pageFlip.flipPrev("top");
}
// Ir a una página según la numeración que ve el lector
function goToPdfPage(p) {
  if (!pageFlip || !doc) return;
  p = Math.max(1, Math.min(totalShown, p | 0));
  goToSlot(slots.findIndex((s) => s.num === p));
}
function goToSlot(idx) {
  if (!pageFlip || idx < 0) return;
  if (zoom > 1) resetZoom(false);
  const cur = currentIndex();
  if (Math.abs(idx - cur) <= 2) pageFlip.flip(idx, "top");
  else { pageFlip.turnToPage(idx); onPageChange(); }
}

$("btnNext").addEventListener("click", goNext);
$("btnPrev").addEventListener("click", goPrev);
$("sideNext").addEventListener("click", goNext);
$("sidePrev").addEventListener("click", goPrev);
$("btnFirst").addEventListener("click", () => goToPdfPage(1));
$("btnLast").addEventListener("click", () => goToPdfPage(totalShown));

pageInput.addEventListener("focus", () => pageInput.select());
pageInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") { e.preventDefault(); pageInput.blur(); }
  e.stopPropagation();
});
pageInput.addEventListener("blur", () => {
  const n = parseInt(pageInput.value, 10);
  if (!isNaN(n)) goToPdfPage(n);
  onPageChange();
});

/* ==========================================================
   Renderizado progresivo de páginas
   ========================================================== */
function renderDpr() {
  return Math.min(Math.max(window.devicePixelRatio || 1, 1.5), 2.5);
}

function targetPx(isVisible) {
  const base = layout.pageW * renderDpr();
  const z = isVisible ? renderZoom : 1;
  const maxW = Math.sqrt(MAX_CANVAS_AREA * pageRatio);
  return Math.round(Math.min(base * z, Math.max(base, maxW)));
}

// Orden de prioridad: visibles, luego vecinas hacia adelante y hacia atrás
function priorityList() {
  const vis = visibleSlots();
  if (!vis.length) return [];
  const n = slots.length;
  const lo = vis[0], hi = vis[vis.length - 1];
  const list = vis.map((i) => ({ i, visible: true }));
  const reach = isTouch ? 4 : 6;
  for (let d = 1; d <= reach; d++) {
    if (hi + d < n) list.push({ i: hi + d, visible: false });
    if (lo - d >= 0) list.push({ i: lo - d, visible: false });
  }
  return list;
}

function nextJob() {
  for (const { i, visible } of priorityList()) {
    const s = slots[i];
    if (s.pdfPage == null) continue;
    const t = targetPx(visible);
    if (s.renderedPx < t * 0.9) return { slot: s, px: t };
    if (!visible && s.renderedPx > t * 1.8) return { slot: s, px: t }; // liberar memoria de páginas ampliadas
  }
  return null;
}

function evictFarPages() {
  const keep = new Set(priorityList().map((x) => x.i));
  slots.forEach((s, i) => {
    if (s.canvas && !keep.has(i)) {
      const vis = visibleSlots();
      const dist = Math.min(...vis.map((v) => Math.abs(v - i)));
      if (dist > (isTouch ? 6 : 10)) releaseSlot(s);
    }
  });
}

function releaseSlot(s) {
  if (!s.canvas) return;
  s.canvas.width = 0; s.canvas.height = 0;
  s.canvas.remove();
  s.canvas = null;
  s.renderedPx = 0;
  s.el.classList.remove("is-rendered");
}

let renderTimer = 0;
function scheduleRender() {
  clearTimeout(renderTimer);
  renderTimer = setTimeout(() => {
    evictFarPages();
    if (!rendering) processQueue();
  }, 30);
}

async function processQueue() {
  rendering = true;
  const token = docToken;
  try {
    for (;;) {
      if (token !== docToken || !doc) break;
      const job = nextJob();
      if (!job) break;
      await renderSlot(job.slot, job.px, token);
    }
  } finally {
    rendering = false;
  }
}

async function renderSlot(slot, px, token) {
  let page;
  try {
    page = await doc.getPage(slot.pdfPage);
  } catch (e) { slot.renderedPx = px; return; }
  if (token !== docToken) return;

  const vp1 = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: px / vp1.width });
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);

  const task = page.render({ canvas, viewport, background: "#ffffff" });
  currentRenderTask = task;
  try {
    await task.promise;
  } catch (e) {
    canvas.width = 0; canvas.height = 0;
    if (e && e.name === "RenderingCancelledException") return;
    console.warn("Error al renderizar la página", slot.pdfPage, e);
    slot.renderedPx = px; // no reintentar en bucle
    return;
  } finally {
    if (currentRenderTask === task) currentRenderTask = null;
  }
  if (token !== docToken) { canvas.width = 0; canvas.height = 0; return; }

  const old = slot.canvas;
  slot.inner.insertBefore(canvas, slot.spine);
  slot.canvas = canvas;
  slot.renderedPx = canvas.width;
  slot.el.classList.add("is-rendered");
  if (old) { old.remove(); old.width = 0; old.height = 0; }

  if (!slot.linksDone) {
    slot.linksDone = true;
    addLinks(page, slot, vp1).catch(() => {});
  }
  page.cleanup();
}

// Enlaces internos y externos del PDF (si el documento los tiene)
async function addLinks(page, slot, vp1) {
  const annots = await page.getAnnotations({ intent: "display" });
  const links = annots.filter((a) => a.subtype === "Link" && (a.url || a.dest));
  if (!links.length) return;
  const layer = document.createElement("div");
  layer.className = "page-links";
  for (const a of links) {
    const [x1, y1, x2, y2] = pdfjsLib.Util.normalizeRect(vp1.convertToViewportRectangle(a.rect));
    const el = document.createElement("a");
    el.style.left = (x1 / vp1.width) * 100 + "%";
    el.style.top = (y1 / vp1.height) * 100 + "%";
    el.style.width = ((x2 - x1) / vp1.width) * 100 + "%";
    el.style.height = ((y2 - y1) / vp1.height) * 100 + "%";
    if (a.url) {
      el.href = a.url;
      el.target = "_blank";
      el.rel = "noopener noreferrer";
    } else {
      el.href = "#";
      el.addEventListener("click", async (ev) => {
        ev.preventDefault();
        try {
          const dest = typeof a.dest === "string" ? await doc.getDestination(a.dest) : a.dest;
          if (!dest) return;
          const idx = typeof dest[0] === "object" ? await doc.getPageIndex(dest[0]) : dest[0];
          goToSlot(slots.findIndex((s) => s.pdfPage === idx + 1));
        } catch (_) {}
      });
    }
    layer.appendChild(el);
  }
  slot.inner.appendChild(layer);
}

/* ==========================================================
   Zoom y desplazamiento
   ========================================================== */
function bookRectInStage() {
  return {
    x: bookHost.offsetLeft,
    y: bookHost.offsetTop,
    w: bookHost.offsetWidth,
    h: bookHost.offsetHeight,
  };
}

function clampPan() {
  const W = stage.clientWidth, H = stage.clientHeight;
  const b = bookRectInStage();
  const m = 24;
  const sw = b.w * zoom, sh = b.h * zoom;
  if (sw <= W) tx = (W - sw) / 2 - b.x * zoom;
  else tx = Math.min(-b.x * zoom + m, Math.max(W - (b.x + b.w) * zoom - m, tx));
  if (sh <= H) ty = (H - sh) / 2 - b.y * zoom;
  else ty = Math.min(-b.y * zoom + m, Math.max(H - (b.y + b.h) * zoom - m, ty));
}

function applyTransform(animate) {
  zoomLayer.classList.toggle("is-animating", !!animate);
  zoomLayer.style.transform = zoom === 1 ? "" : `translate(${tx}px, ${ty}px) scale(${zoom})`;
  app.classList.toggle("is-zoomed", zoom > 1);
  zoomValue.textContent = Math.round(zoom * 100) + "%";
  $("btnZoomOut").disabled = zoom <= 1;
  $("btnZoomIn").disabled = zoom >= CFG.maxZoom;
}

let zoomRenderTimer = 0;
function setZoom(z, cx, cy, animate) {
  z = Math.max(1, Math.min(CFG.maxZoom, z));
  if (cx == null) { cx = stage.clientWidth / 2; cy = stage.clientHeight / 2; }
  tx = cx - ((cx - tx) * z) / zoom;
  ty = cy - ((cy - ty) * z) / zoom;
  zoom = z;
  if (zoom < 1.01) { zoom = 1; tx = 0; ty = 0; }
  if (zoom > 1) clampPan();
  applyTransform(animate);
  // Re-renderizar en alta resolución cuando el zoom se estabiliza
  clearTimeout(zoomRenderTimer);
  zoomRenderTimer = setTimeout(() => {
    renderZoom = zoom;
    scheduleRender();
  }, 220);
}

function resetZoom(animate) { setZoom(1, null, null, animate); }

$("btnZoomIn").addEventListener("click", () => setZoom(zoom * 1.5, null, null, true));
$("btnZoomOut").addEventListener("click", () => setZoom(zoom / 1.5, null, null, true));
zoomValue.addEventListener("click", () => resetZoom(true));

// Rueda del ratón / gesto de pellizco en trackpad
stage.addEventListener("wheel", (e) => {
  if (!pageFlip) return;
  e.preventDefault();
  const r = stage.getBoundingClientRect();
  const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
  const factor = Math.exp(-delta * (e.ctrlKey ? 0.012 : 0.0025));
  setZoom(zoom * factor, e.clientX - r.left, e.clientY - r.top, false);
}, { passive: false });

// Arrastrar para desplazarse cuando hay zoom
const pointers = new Map();
let lastTap = 0;
panLayer.addEventListener("pointerdown", (e) => {
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  panLayer.setPointerCapture(e.pointerId);
  panLayer.classList.add("is-dragging");
  const now = Date.now();
  if (pointers.size === 1 && now - lastTap < 300) resetZoom(true); // doble toque/clic: restablecer
  lastTap = now;
});
panLayer.addEventListener("pointermove", (e) => {
  const p = pointers.get(e.pointerId);
  if (!p || pointers.size !== 1 || pinch) return;
  tx += e.clientX - p.x;
  ty += e.clientY - p.y;
  p.x = e.clientX; p.y = e.clientY;
  clampPan();
  applyTransform(false);
});
const endPointer = (e) => {
  pointers.delete(e.pointerId);
  if (!pointers.size) panLayer.classList.remove("is-dragging");
};
panLayer.addEventListener("pointerup", endPointer);
panLayer.addEventListener("pointercancel", endPointer);

// Pellizcar para hacer zoom (pantallas táctiles)
let pinch = null;
const touchDist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
// El primer dedo ya pudo iniciar un gesto de pasar página: se cancela para que el pellizco no pase la hoja
function abortFlipTouch() {
  try {
    const ui = pageFlip.getUI();
    if (ui) ui.touchPoint = null;
    if (pageFlip.isUserTouch) {
      pageFlip.isUserTouch = false;
      if (pageFlip.isUserMove) pageFlip.getFlipController().stopMove();
    }
  } catch (_) {}
}
stage.addEventListener("touchstart", (e) => {
  if (e.touches.length === 2 && pageFlip) {
    abortFlipTouch();
    const r = stage.getBoundingClientRect();
    pinch = {
      d: touchDist(e.touches),
      z: zoom,
      cx: (e.touches[0].clientX + e.touches[1].clientX) / 2 - r.left,
      cy: (e.touches[0].clientY + e.touches[1].clientY) / 2 - r.top,
    };
    e.stopPropagation();
    e.preventDefault();
  }
}, { capture: true, passive: false });
stage.addEventListener("touchmove", (e) => {
  if (!pinch) return;
  e.stopPropagation();
  e.preventDefault();
  if (e.touches.length < 2) return;
  const r = stage.getBoundingClientRect();
  const cx = (e.touches[0].clientX + e.touches[1].clientX) / 2 - r.left;
  const cy = (e.touches[0].clientY + e.touches[1].clientY) / 2 - r.top;
  // desplazamiento del punto medio + escala
  tx += cx - pinch.cx; ty += cy - pinch.cy;
  pinch.cx = cx; pinch.cy = cy;
  setZoom((pinch.z * touchDist(e.touches)) / pinch.d, cx, cy, false);
}, { capture: true, passive: false });
const endPinch = (e) => {
  if (!pinch) return;
  e.stopPropagation();
  if (e.touches.length < 2) pinch = null;
};
stage.addEventListener("touchend", endPinch, { capture: true });
stage.addEventListener("touchcancel", endPinch, { capture: true });

/* ==========================================================
   Pantalla completa
   ========================================================== */
const fsElement = () => document.fullscreenElement || document.webkitFullscreenElement;

function toggleFullscreen() {
  if (app.classList.contains("pseudo-fullscreen")) {
    app.classList.remove("pseudo-fullscreen", "is-fullscreen");
    onResize();
    return;
  }
  if (fsElement()) {
    (document.exitFullscreen || document.webkitExitFullscreen).call(document);
    return;
  }
  const el = document.documentElement;
  const req = el.requestFullscreen || el.webkitRequestFullscreen;
  const pseudo = () => { app.classList.add("pseudo-fullscreen", "is-fullscreen"); onResize(); };
  if (!req) return pseudo();
  try {
    const r = req.call(el);
    if (r && r.catch) r.catch(pseudo);
  } catch (_) { pseudo(); }
}
const onFsChange = () => { app.classList.toggle("is-fullscreen", !!fsElement()); onResize(); };
document.addEventListener("fullscreenchange", onFsChange);
document.addEventListener("webkitfullscreenchange", onFsChange);
$("btnFullscreen").addEventListener("click", toggleFullscreen);

/* ==========================================================
   Teclado
   ========================================================== */
document.addEventListener("keydown", (e) => {
  if (e.target && /input|textarea/i.test(e.target.tagName)) return;
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  switch (e.key) {
    case "ArrowRight": case "PageDown": case " ": e.preventDefault(); goNext(); break;
    case "ArrowLeft": case "PageUp": e.preventDefault(); goPrev(); break;
    case "Home": e.preventDefault(); goToPdfPage(1); break;
    case "End": e.preventDefault(); goToPdfPage(totalShown); break;
    case "+": case "=": setZoom(zoom * 1.5, null, null, true); break;
    case "-": case "_": setZoom(zoom / 1.5, null, null, true); break;
    case "0": case "Escape": resetZoom(true); break;
    case "f": case "F": toggleFullscreen(); break;
  }
});

/* ==========================================================
   Abrir un PDF local (opcional)
   ========================================================== */
async function openFile(file) {
  if (!file) return;
  if (!/pdf$/i.test(file.type) && !/\.pdf$/i.test(file.name)) {
    showMessage("El archivo seleccionado no es un PDF.", true);
    return;
  }
  sourceUrl = null;
  const data = new Uint8Array(await file.arrayBuffer());
  history.replaceState(null, "", location.pathname + location.search);
  applyOrder = false;
  openPdf({ data }, file.name);
}

if (CFG.allowUpload || new URLSearchParams(location.search).has("subir")) {
  $("btnUpload").hidden = false;
  $("btnUpload").addEventListener("click", () => fileInput.click());
  $("messageUpload").addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", () => {
    openFile(fileInput.files[0]);
    fileInput.value = "";
  });
  let dragDepth = 0;
  window.addEventListener("dragenter", (e) => {
    if (!e.dataTransfer || ![...e.dataTransfer.types].includes("Files")) return;
    e.preventDefault(); dragDepth++; app.classList.add("is-dragover");
  });
  window.addEventListener("dragover", (e) => { if (app.classList.contains("is-dragover")) e.preventDefault(); });
  window.addEventListener("dragleave", () => { if (--dragDepth <= 0) { dragDepth = 0; app.classList.remove("is-dragover"); } });
  window.addEventListener("drop", (e) => {
    if (!app.classList.contains("is-dragover")) return;
    e.preventDefault(); dragDepth = 0; app.classList.remove("is-dragover");
    openFile(e.dataTransfer.files[0]);
  });
}

/* ==========================================================
   Inicio
   ========================================================== */
function resolvePdfUrl() {
  const q = new URLSearchParams(location.search).get("pdf");
  if (q) applyOrder = false;
  const candidate = q || CFG.pdfUrl;
  if (!candidate) return null;
  try {
    const u = new URL(candidate, location.href);
    // Solo se permiten PDF alojados en este mismo sitio
    if (u.origin !== location.origin) return null;
    return u.href;
  } catch (_) { return null; }
}

applyTransform(false);
sourceUrl = resolvePdfUrl();
if (sourceUrl) {
  if (!CFG.title) document.title = "Catálogo";
  openPdf({ url: sourceUrl });
} else {
  showMessage("Abra un catálogo en PDF para visualizarlo.", true);
}
