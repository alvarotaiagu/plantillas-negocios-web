#!/usr/bin/env node
// Chequeo común de pintado: abre la web como la vería una persona y falla si algo
// se pisa, se tapa, se corta o se parte. Vale para todas las webs de WEBS NEGOCIOS;
// cada fallo nuevo que encuentre Álvaro a ojo se convierte aquí en una comprobación
// más (no en una línea del PLIEGO).
//
//   node scripts/comprobar-pintado.mjs ../<web>
//   opciones:
//     --paginas index.html,cookies.html   qué páginas abrir (por defecto, index.html;
//                            «todas» = cada .html de la web, hasta dos carpetas de hondo,
//                            sin src/, material/, scripts/, node_modules/ ni carpetas _ o .)
//                            Sin --paginas, avisa al final de las páginas que no ha mirado.
//     --anchos 390x844,320x640,1440x900,1280x720   tamaños (por defecto, esos cuatro)
//     --capturas <carpeta>   guarda una captura por pantalla (390 y 1440) para que las mire
//                            un revisor que no haya hecho la web
//     --ignorar <selector>   elementos que no cuentan (p. ej. el mando de maqueta)
//     --todo                 listar todos los fallos (por defecto, 25 por tipo)
//     --forzar               no esperar aunque haya otra prueba de Playwright en marcha
//
// Respeta las reglas de WEBS NEGOCIOS/CLAUDE.md: un solo navegador, cerrado en finally,
// escala 1, movimiento reducido y SIN 3D (--disable-3d-apis: la página cae a su plan B).
// El 3D lo sigue mirando Álvaro en su Chrome.
//
// Estados: una página puede pedir que se recorra también en otros estados con
//   <meta name="comprobar-pintado" content="?cargando">   (varios, separados por espacios)
// p. ej. el aviso de carga del 3D, que sin WebGL no saldría nunca (La Mazuga, 2026-12-11:
// el aviso quedaba debajo del botón Reservar de la portada y nadie lo veía).
//
// Sale con código 1 si hay fallos, 2 si hay otra prueba de Playwright en marcha.
//
// Qué comprueba, en cada pantalla del recorrido de arriba abajo:
//   tapado         un texto queda debajo de otro elemento que pinta (un botón fijo, un desplegable, algo
//                  que cuelga de la cabecera por debajo de su caja…).
//                  También el texto aria-hidden de una capa fija (un aviso, la hora): no lo leen los
//                  lectores de pantalla, pero se ve; el resto de comprobaciones lo siguen saltando.
//                  Y lo que tapa cuenta aunque lleve aria-hidden (se ve igual).
//   texto-encima   dos textos distintos se montan uno sobre otro
//   foto-encima    un texto y una foto de secciones distintas se montan
//   cortado        un texto queda cortado a medias por su caja o por el borde de la pantalla
//   partido        un botón o una etiqueta corta se parte en varias líneas
//   desborde       la página es más ancha que la pantalla
//   tactil         en el móvil, algo pulsable mide menos de 24 px (WCAG 2.5.8)
//   sin-clip       a <html> le falta overflow-x: clip (PLIEGO §6, Layout)

import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire('C:/Users/alvar/Desktop/WEBS NEGOCIOS/alvarotaiagu.github.io/');
const { chromium } = require('playwright');

const args = process.argv.slice(2);
const opcion = (nombre, porDefecto) => {
  const i = args.indexOf(nombre);
  if (i === -1) return porDefecto;
  const v = args[i + 1];
  args.splice(i, 2);
  return v;
};
const bandera = nombre => { const i = args.indexOf(nombre); if (i === -1) return false; args.splice(i, 1); return true; };

const pedidas = opcion('--paginas', 'index.html');
const anchos = opcion('--anchos', '390x844,320x640,1440x900,1280x720').split(',').map(s => {
  const [w, h] = s.split('x').map(Number);
  return { w, h, movil: w < 768, nombre: `${w}×${h}` };
});
const capturas = opcion('--capturas', null);
const ignorar = opcion('--ignorar', '');
const forzar = bandera('--forzar');
const todo = bandera('--todo');
if (!args[0]) { console.error('Uso: node scripts/comprobar-pintado.mjs ../<web> [opciones]'); process.exit(64); }
const RAIZ = path.resolve(args[0]);
// Las páginas de la web (Paula, 2026-12-11: con 10 páginas solo se miraba la portada y nadie
// lo notó; el comando del CLAUDE.md no pasa --paginas)
function htmlDeLaWeb(dir = RAIZ, rel = '', hondo = 0) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) {
      if (hondo < 2 && !/^[._]|^(src|material|scripts|node_modules|pruebas|partes)$/.test(e.name)) out.push(...htmlDeLaWeb(path.join(dir, e.name), rel + e.name + '/', hondo + 1));
    } else if (e.name.endsWith('.html')) out.push(rel + e.name);
  }
  return out.sort((a, b) => (a === 'index.html' ? -1 : b === 'index.html' ? 1 : a.localeCompare(b)));
}
const deLaWeb = htmlDeLaWeb();
const paginas = pedidas === 'todas' ? deLaWeb : pedidas.split(',').map(s => s.trim()).filter(Boolean);
const sinMirar = deLaWeb.filter(p => !paginas.includes(p));
if (!fs.existsSync(path.join(RAIZ, paginas[0]))) { console.error(`No encuentro ${paginas[0]} en ${RAIZ}`); process.exit(64); }
// las capturas, fuera de la web: dentro acabarían publicadas en GitHub Pages
if (capturas && (path.resolve(capturas) + path.sep).startsWith(RAIZ + path.sep)) {
  console.error('Las capturas van fuera de la carpeta de la web (p. ej. "$TEMP/capturas-<web>"): dentro se publicarían.');
  process.exit(64);
}

// --- una prueba a la vez (CLAUDE.md de WEBS NEGOCIOS) ---
if (!forzar && process.platform === 'win32') {
  let n = 0;
  try {
    n = Number(execFileSync('powershell.exe', ['-NoProfile', '-Command',
      "@(Get-CimInstance Win32_Process -Filter \"Name='chrome-headless-shell.exe'\").Count"], { encoding: 'utf8' }).trim()) || 0;
  } catch { /* si no se puede mirar, se sigue */ }
  if (n > 0) {
    console.error(`Hay otra prueba de Playwright en marcha (${n} procesos chrome-headless-shell). Espera a que acabe o usa --forzar.`);
    process.exit(2);
  }
}

// --- servidor estático ---
const TIPOS = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.avif': 'image/avif', '.woff2': 'font/woff2', '.woff': 'font/woff', '.mp4': 'video/mp4', '.webm': 'video/webm', '.bin': 'application/octet-stream', '.glb': 'model/gltf-binary', '.ico': 'image/x-icon' };
const servidor = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  let f = path.join(RAIZ, p);
  if (f.startsWith(RAIZ) && fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  if (!f.startsWith(RAIZ) || !fs.existsSync(f)) { res.writeHead(404); res.end('no'); return; }
  res.writeHead(200, { 'Content-Type': TIPOS[path.extname(f).toLowerCase()] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
await new Promise(ok => servidor.listen(0, '127.0.0.1', ok));
const BASE = `http://127.0.0.1:${servidor.address().port}/`;

// --- lo que se ejecuta dentro de la página en cada pantalla ---
function medirPantalla({ movil, ignorar }) {
  const W = innerWidth, H = innerHeight;
  const fallos = [];
  const ign = el => ignorar && el.closest(ignorar);
  const nombre = el => {
    const parte = e => e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') +
      (typeof e.className === 'string' && e.className.trim() ? '.' + e.className.trim().split(/\s+/).slice(0, 2).join('.') : '');
    const trozos = [];
    for (let e = el; e && e !== document.body && trozos.length < 3; e = e.parentElement) { trozos.unshift(parte(e)); if (e.id) break; }
    return trozos.join(' > ');
  };
  const texto = s => s.replace(/\s+/g, ' ').trim().slice(0, 50);
  const estilos = new Map();
  const cs = el => { let s = estilos.get(el); if (!s) { s = getComputedStyle(el); estilos.set(el, s); } return s; };
  // visible a la vista: sin visibility hidden, sin aria-hidden (salvo ariaOculta = false) y con opacidad acumulada suficiente
  const vistos = [new Map(), new Map()];
  const esVisible = (el, ariaOculta = true) => {
    const visto = vistos[ariaOculta ? 0 : 1];
    if (visto.has(el)) return visto.get(el);
    let v = true, op = 1;
    for (let e = el; e && e.nodeType === 1; e = e.parentElement) {
      const s = cs(e);
      if (s.visibility === 'hidden' || s.display === 'none' || (ariaOculta && e.getAttribute('aria-hidden') === 'true') || e.hidden) { v = false; break; }
      // texto solo para lectores de pantalla (sr-only / visual-oculto): recortado a 1 px
      if ((s.clip && s.clip !== 'auto') || /inset\(50%/.test(s.clipPath)) { v = false; break; }
      if (s.overflow !== 'visible') { const r = e.getBoundingClientRect(); if (r.width <= 2 || r.height <= 2) { v = false; break; } }
      op *= parseFloat(s.opacity);
      if (op < .2) { v = false; break; }
    }
    visto.set(el, v);
    return v;
  };
  // la parte de la pantalla donde se ve el elemento: su caja recortada por los antepasados con overflow
  const recortes = new Map();
  const recorte = el => {
    if (recortes.has(el)) return recortes.get(el);
    let r = { l: 0, t: -1e6, r: W, b: 1e6, scroll: false, tipo: 'pantalla' };
    for (let e = el.parentElement; e && e !== document.documentElement; e = e.parentElement) {
      const s = cs(e);
      const ox = s.overflowX, oy = s.overflowY;
      if (ox === 'visible' && oy === 'visible') continue;
      const c = e.getBoundingClientRect();
      const desplaza = /auto|scroll/.test(ox + oy);
      if (ox !== 'visible') { r.l = Math.max(r.l, c.left); r.r = Math.min(r.r, c.right); }
      if (oy !== 'visible') { r.t = Math.max(r.t, c.top); r.b = Math.min(r.b, c.bottom); }
      if (desplaza) r.scroll = true;
      if (s.position === 'fixed') break;
    }
    recortes.set(el, r);
    return r;
  };
  const corta = (a, b) => ({ l: Math.max(a.l, b.l), t: Math.max(a.t, b.t), r: Math.min(a.r, b.r), b: Math.min(a.b, b.b) });
  const area = r => Math.max(0, r.r - r.l) * Math.max(0, r.b - r.t);
  const caja = r => ({ l: r.left, t: r.top, r: r.right, b: r.bottom });
  // la sección de la página a la que pertenece un elemento: el antepasado que es hijo directo de main o de body
  const seccion = el => {
    let e = el;
    while (e.parentElement && e.parentElement !== document.body && e.parentElement.tagName !== 'MAIN') e = e.parentElement;
    return e;
  };
  // la opacidad de un color calculado: rgb()/rgba() y también oklch(), lab(), color()… (antes solo se leía rgb: un botón
  // con el fondo en oklch «no pintaba» y no tapaba nada; La Mazuga, 2026-12-11)
  const alfa = c => {
    if (!c || c === 'transparent') return 0;
    let m = c.match(/\/\s*([\d.]+)(%?)\s*\)$/);
    if (m) return parseFloat(m[1]) / (m[2] ? 100 : 1);
    m = c.match(/^rgba\(([^)]+)\)$/);
    if (m) { const p = m[1].split(/[\s,]+/).filter(Boolean); return p.length > 3 ? parseFloat(p[3]) : 1; }
    return 1;
  };
  const pinta = el => {
    if (/^(IMG|VIDEO|CANVAS|IFRAME|SVG|PICTURE|INPUT|SELECT|TEXTAREA|BUTTON)$/i.test(el.tagName)) return true;
    const s = cs(el);
    if (s.backgroundImage !== 'none') return true;
    if (alfa(s.backgroundColor) > .1) return true;
    if (s.backdropFilter && s.backdropFilter !== 'none') return true;
    return false;
  };

  // barras fijas o pegadas al borde de arriba (cabecera, índice pegado): el contenido pasa por debajo al
  // hacer scroll y eso es lo buscado. Lo que quede bajo una barra que pinta no se ve: no se mide.
  const barras = new Map();
  const barra = el => {
    if (barras.has(el)) return barras.get(el);
    let b = null;
    for (let e = el; e && e !== document.body; e = e.parentElement) {
      const s = cs(e);
      if (s.position === 'fixed' || s.position === 'sticky') {
        const r = e.getBoundingClientRect();
        if (r.top <= Math.max(4, H * .12) && r.height < H * .3 && r.width > W * .5) b = e;
        break;
      }
    }
    barras.set(el, b);
    return b;
  };
  // lo que va DENTRO de la caja de una barra no cuenta como tapar (el contenido pasa por debajo de la cabecera); lo que
  // cuelga de ella por debajo sí (La Mazuga, 2026-12-11: un aviso colgado de la cabecera pisaba los títulos al bajar)
  const enCajaDeBarra = e => {
    const b = barra(e);
    if (!b) return false;
    const r = e.getBoundingClientRect(), k = b.getBoundingClientRect();
    return r.top >= k.top - 1 && r.bottom <= k.bottom + 1;
  };
  const enFijo = el => { for (let e = el; e && e !== document.body; e = e.parentElement) if (cs(e).position === 'fixed') return true; return false; };
  const cubiertas = [];
  for (const e of document.querySelectorAll('body *')) {
    const s = cs(e);
    if ((s.position === 'fixed' || s.position === 'sticky') && barra(e) === e && esVisible(e) && pinta(e)) cubiertas.push(caja(e.getBoundingClientRect()));
  }

  // 1. las líneas de texto que se ven en esta pantalla
  const lineas = [];
  const paseo = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
    acceptNode: n => n.nodeValue.trim().length > 1 && n.parentElement && !/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|OPTION)$/.test(n.parentElement.tagName) ? 1 : 2,
  });
  const rango = document.createRange();
  for (let n; (n = paseo.nextNode());) {
    const el = n.parentElement;
    if (ign(el)) continue;
    // aria-hidden en una capa fija (un aviso, la hora): se ve, así que si algo lo tapa es un fallo; solo cuenta para «tapado»
    let soloTapado = false;
    if (!esVisible(el)) { if (!esVisible(el, false) || !enFijo(el)) continue; soloTapado = true; }
    rango.selectNodeContents(n);
    for (const rr of rango.getClientRects()) {
      if (rr.width < 3 || rr.height < 4 || rr.bottom < 0 || rr.top > H) continue;
      const r = caja(rr);
      const c = recorte(el);
      const vis = corta(r, c);
      const enBarra = barra(el);
      if (!enBarra && cubiertas.some(k => area(corta(vis, k)) > .5 * area(vis))) continue;   // debajo de la cabecera
      lineas.push({ el, n, r, vis, c, enBarra, soloTapado });
    }
  }

  // 2. cortado: una línea que se ve a medias (ni entera ni nada) por su caja o por el borde de la pantalla
  for (const L of lineas) {
    if (L.soloTapado) continue;
    if (L.c.scroll) continue;                                     // dentro de algo que se desplaza: se ve desplazándolo
    if (cs(L.el).textOverflow === 'ellipsis') continue;           // recorte buscado
    const total = area(L.r), seve = area(L.vis);
    if ((L.c.r - L.c.l) < 4 || (L.c.b - L.c.t) < 4) continue;     // texto solo para lectores de pantalla (sr-only)
    const parte = seve / total;
    if (parte > .05 && parte < .9 && total - seve > 20)
      fallos.push({ tipo: 'cortado', el: nombre(L.el), txt: texto(L.n.nodeValue), extra: `se ve el ${Math.round(parte * 100)} %` });
  }

  // 3. tapado: en tres puntos de la línea, ¿hay algo que pinta por encima del texto?
  for (const L of lineas) {
    if (area(L.vis) < 40) continue;
    const y = (L.vis.t + L.vis.b) / 2;
    if (y < 0 || y > H) continue;
    const xs = [L.vis.l + 3, (L.vis.l + L.vis.r) / 2, L.vis.r - 3];
    let tapa = null, veces = 0;
    // un texto con pointer-events: none (la hora, un aviso) no sale en elementsFromPoint y lo de debajo parecería
    // taparlo: mientras se mide, que se pueda «tocar»
    const sinPuntero = cs(L.el).pointerEvents === 'none', antes = L.el.style.pointerEvents;
    if (sinPuntero) L.el.style.pointerEvents = 'auto';
    try {
      for (const x of xs) {
        if (x < 0 || x > W) continue;
        for (const e of document.elementsFromPoint(x, y)) {
          if (e === L.el || L.el.contains(e) || e.contains(L.el)) break;   // llegamos al texto: lo de debajo no tapa
          // lo que tapa cuenta aunque lleve aria-hidden: los lectores no lo leen, pero se ve igual
          if (ign(e) || !esVisible(e, false) || !pinta(e) || enCajaDeBarra(e)) continue;
          tapa = e; veces++; break;
        }
      }
    } finally {
      if (sinPuntero) L.el.style.pointerEvents = antes;
    }
    if (tapa && veces >= 2) fallos.push({ tipo: 'tapado', el: nombre(L.el), txt: texto(L.n.nodeValue), extra: `lo tapa ${nombre(tapa)}` });
  }

  // 4. texto encima de texto (de elementos que no se contienen)
  const vistas = lineas.filter(L => area(L.vis) >= 30 && !L.enBarra && !L.soloTapado);
  const bloque = el => el.closest('h1, h2, h3, h4, h5, h6, p, a, button, label, li, dt, dd, figcaption, blockquote');
  for (let i = 0; i < vistas.length; i++) {
    for (let j = i + 1; j < vistas.length; j++) {
      const A = vistas[i], B = vistas[j];
      if (A.el === B.el || A.el.contains(B.el) || B.el.contains(A.el)) continue;
      if (bloque(A.el) && bloque(A.el) === bloque(B.el)) continue;   // composición de un mismo titular
      const comun = area(corta(A.vis, B.vis));
      if (comun > .25 * Math.min(area(A.vis), area(B.vis)))
        fallos.push({ tipo: 'texto-encima', el: nombre(A.el), txt: texto(A.n.nodeValue), extra: `encima de ${nombre(B.el)} «${texto(B.n.nodeValue)}»` });
    }
  }

  // 5. texto encima de una foto de OTRA sección (en la misma sección suele ser buscado: portada con foto de fondo)
  const fotos = [...document.querySelectorAll('main img, main video')].filter(m => {
    if (ign(m) || !esVisible(m)) return false;
    const r = m.getBoundingClientRect();
    return r.width >= 60 && r.height >= 60 && r.bottom > 0 && r.top < H;
  }).map(m => ({ m, vis: corta(caja(m.getBoundingClientRect()), recorte(m)), sec: seccion(m) }));
  for (const L of vistas) {
    const sec = seccion(L.el);
    for (const F of fotos) {
      if (F.sec === sec) continue;
      const comun = area(corta(L.vis, F.vis));
      if (comun > .15 * area(L.vis))
        fallos.push({ tipo: 'foto-encima', el: nombre(L.el), txt: texto(L.n.nodeValue), extra: `se monta con la foto ${nombre(F.m)} (otra sección)` });
    }
  }

  // 6. partido: botones y etiquetas cortas que ocupan más de una línea
  const cortos = document.querySelectorAll('button, [role="button"], a[class*="boton"], a[class*="btn"], a[class*="button"], nav a, label, summary, th, .chip, [class*="etiqueta"]');
  for (const el of cortos) {
    if (ign(el) || !esVisible(el)) continue;
    const r = el.getBoundingClientRect();
    if (!r.width || r.bottom < 0 || r.top > H) continue;
    const t = texto(el.textContent);
    if (!t || t.length > 40) continue;
    rango.selectNodeContents(el);
    const tops = new Set();
    for (const rr of rango.getClientRects()) if (rr.width > 2 && rr.height > 4) tops.add(Math.round(rr.top / 4));
    // dos líneas cuyo comienzo dista más de media línea
    const ys = [...tops].sort((a, b) => a - b);
    const alto = parseFloat(cs(el).lineHeight) || parseFloat(cs(el).fontSize) * 1.2;
    const lineasReales = ys.filter((y, i) => i === 0 || (y - ys[i - 1]) * 4 > alto * .6).length;
    // apilado a propósito (pestaña con etiqueta, nombre y detalle): cada trozo de texto cabe en SU línea. Un texto que
    // se parte dentro de su propia caja sí es un fallo (2026-12-14, Las Riberas: la pestaña «Deluxe» salía como falso positivo).
    if (lineasReales > 1) {
      const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let n, trozos = 0, partidoDentro = false;
      while ((n = tw.nextNode())) {
        if (!n.nodeValue.trim()) continue;
        trozos++;
        rango.selectNodeContents(n);
        const tt = new Set();
        for (const rr of rango.getClientRects()) if (rr.width > 2 && rr.height > 4) tt.add(Math.round(rr.top / 4));
        const yy = [...tt].sort((p, q) => p - q);
        if (yy.filter((y, i) => i === 0 || (y - yy[i - 1]) * 4 > alto * .6).length > 1) partidoDentro = true;
      }
      if (trozos >= 2 && !partidoDentro) continue;
    }
    if (lineasReales > 1) fallos.push({ tipo: 'partido', el: nombre(el), txt: t, extra: `en ${lineasReales} líneas` });
  }

  // 7. táctil: en el móvil, lo pulsable que mide menos de 24 px (salvo enlaces dentro de un párrafo)
  if (movil) {
    for (const el of document.querySelectorAll('a[href], button, input:not([type="hidden"]), select, textarea, summary, [role="button"], [tabindex]:not([tabindex="-1"])')) {
      if (ign(el) || !esVisible(el)) continue;
      const r = el.getBoundingClientRect();
      if (!r.width || r.bottom < 0 || r.top > H) continue;
      if (el.tagName === 'A' && cs(el).display === 'inline' && el.parentElement && texto(el.parentElement.textContent).length > texto(el.textContent).length + 10) continue;
      if (r.width < 24 || r.height < 24)
        fallos.push({ tipo: 'tactil', el: nombre(el), txt: texto(el.textContent || el.getAttribute('aria-label') || ''), extra: `${Math.round(r.width)}×${Math.round(r.height)} px` });
    }
  }

  return fallos;
}

// --- recorrido ---
const navegador = await chromium.launch({ args: ['--disable-3d-apis'] });
const todos = [];
const visto = new Set();
let pantallas = 0;
// las páginas y, detrás, los estados que cada una pide con <meta name="comprobar-pintado">
const cola = [...paginas];
try {
  if (capturas) fs.mkdirSync(capturas, { recursive: true });
  for (let i = 0; i < cola.length; i++) {
    const pagina = cola[i];
    for (const a of anchos) {
      const ctx = await navegador.newContext({
        viewport: { width: a.w, height: a.h }, deviceScaleFactor: 1, reducedMotion: 'reduce',
        isMobile: a.movil, hasTouch: a.movil,
      });
      // nada de fuera: la prueba no depende de la red
      await ctx.route(u => !u.href.startsWith(BASE), r => r.abort());
      const p = await ctx.newPage();
      const anota = (tipo, el, txt, extra, y) => {
        const clave = `${pagina}|${a.nombre}|${tipo}|${el}|${txt}`;
        if (visto.has(clave)) return;
        visto.add(clave);
        todos.push({ pagina, ancho: a.nombre, tipo, el, txt, extra, y });
      };
      await p.goto(BASE + pagina, { waitUntil: 'load' });
      if (a === anchos[0] && !pagina.includes('?')) {
        const estados = await p.evaluate(() => [...document.querySelectorAll('meta[name="comprobar-pintado"]')]
          .flatMap(m => (m.content || '').split(/[\s,]+/)).filter(s => s.startsWith('?')));
        for (const e of estados) if (!cola.includes(pagina + e)) cola.push(pagina + e);
      }
      await p.evaluate(() => document.fonts.ready);
      await p.waitForTimeout(300);

      // a <html> le falta overflow-x: clip → un elemento ancho ensancha toda la página en el móvil
      const clip = await p.evaluate(() => getComputedStyle(document.documentElement).overflowX);
      if (a.movil && !/clip|hidden/.test(clip)) anota('sin-clip', 'html', '', `overflow-x: ${clip}`, 0);

      // el aviso de cookies se cierra antes de medir: si no, «tapa» la primera pantalla
      await p.evaluate(() => {
        const botones = [...document.querySelectorAll('[class*="cookie"] button, [id*="cookie"] button, [class*="consent"] button')];
        const b = botones.find(b => /rechaz|solo (las )?necesarias|aceptar|entendido|cerrar|vale/i.test(b.textContent));
        if (b) b.click();
      });
      await p.waitForTimeout(150);
      for (let paso = 0, y = 0; ; paso++) {
        await p.evaluate(y => window.scrollTo(0, y), y);
        await p.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
        await p.waitForTimeout(150);
        const real = await p.evaluate(() => Math.round(scrollY));
        const ancho = await p.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: innerWidth }));
        if (ancho.sw > ancho.iw + 1) anota('desborde', 'html', '', `la página mide ${ancho.sw} px de ancho en ${ancho.iw}`, real);
        for (const f of await p.evaluate(medirPantalla, { movil: a.movil, ignorar })) anota(f.tipo, f.el, f.txt, f.extra, real);
        pantallas++;
        if (capturas && (a.w === 390 || a.w === 1440)) {
          const [archivo, estado] = pagina.split('?');
          // con la ruta, no solo el nombre: «fisioterapia/index.html» y «index.html» pisaban la
          // misma captura y el revisor solo veía la última página (Paula, 2026-12-11)
          const base = archivo.replace(/\.html$/, '').replace(/(^|\/)index$/, (m, s) => s ? '' : 'index').replace(/[\\/]+/g, '-') || 'index';
          const nom = `${base}${estado ? '-' + estado.replace(/[^\w-]+/g, '-') : ''}-${a.w}-${String(paso).padStart(2, '0')}.jpg`;
          await p.screenshot({ path: path.join(capturas, nom), type: 'jpeg', quality: 60 });
        }
        const alto = await p.evaluate(() => document.documentElement.scrollHeight);
        if (real + a.h >= alto - 2 || paso > 200) break;
        y = real + Math.round(a.h * .8);
      }
      await ctx.close();
    }
  }
} finally {
  await navegador.close();
  servidor.close();
}

// --- informe ---
const NOMBRES = { tapado: 'Tapado', 'texto-encima': 'Texto encima de texto', 'foto-encima': 'Texto encima de una foto de otra sección', cortado: 'Texto cortado', partido: 'Botón o etiqueta partida', desborde: 'Desborde horizontal', tactil: 'Zona táctil pequeña (móvil)', 'sin-clip': 'html sin overflow-x: clip' };
console.log(`Pintado de ${path.basename(RAIZ)}: ${cola.join(', ')} en ${anchos.map(a => a.nombre).join(', ')} · ${pantallas} pantallas, sin 3D`);
if (!todos.length) {
  console.log('  ✓ nada pisado, tapado, cortado ni partido');
} else {
  for (const tipo of Object.keys(NOMBRES)) {
    const de = todos.filter(f => f.tipo === tipo);
    if (!de.length) continue;
    console.log(`\n✗ ${NOMBRES[tipo]} (${de.length})`);
    for (const f of (todo ? de : de.slice(0, 25))) console.log(`  ${f.ancho} · y=${f.y}${cola.length > 1 ? ' · ' + f.pagina : ''} · ${f.el}${f.txt ? ' «' + f.txt + '»' : ''} — ${f.extra}`);
    if (!todo && de.length > 25) console.log(`  … y ${de.length - 25} más`);
  }
}
if (sinMirar.length) console.log(`\n⚠ Sin mirar: ${sinMirar.length} página${sinMirar.length === 1 ? '' : 's'} más de la web (${sinMirar.slice(0, 6).join(', ')}${sinMirar.length > 6 ? '…' : ''}). Para mirarlas todas: --paginas todas`);
if (capturas) console.log(`\nCapturas en ${capturas} (390 y 1440): para el revisor, no para quien hizo la web.`);
console.log('\nNo mira el 3D (WebGL) ni el contraste: eso sigue siendo de Álvaro y de scripts/paleta.mjs.');
process.exit(todos.length ? 1 : 0);
