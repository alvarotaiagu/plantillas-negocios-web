#!/usr/bin/env node
// Regla «no repetir» del PLIEGO (§3 bis): cuenta qué piezas del kit común usan
// las últimas webs *-web de WEBS NEGOCIOS y avisa si la web nueva repite más de
// dos de las que dominan.
//
//   node scripts/repeticion.mjs                      solo el recuento
//   node scripts/repeticion.mjs ../mi-nueva-web      recuento + aviso para esa web
//   opciones: --carpeta <WEBS NEGOCIOS>  --ultimas 10
//
// Sale con código 1 si la web nueva repite más de dos piezas dominantes.
// Es una detección por texto (clases, CSS, fuentes): si una pieza sale mal
// detectada, se corrige aquí, no se discute a ojo.

import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join, resolve, basename, dirname, extname } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const opcion = (nombre, porDefecto) => {
  const i = args.indexOf(nombre);
  if (i === -1) return porDefecto;
  const v = args[i + 1];
  args.splice(i, 2);
  return v;
};
const aqui = dirname(fileURLToPath(import.meta.url));
const carpeta = resolve(opcion('--carpeta', join(aqui, '..', '..')));
const ultimas = Number(opcion('--ultimas', 10));
const nueva = args[0] ? resolve(args[0]) : null;

const UMBRAL_DOMINA = Math.ceil(ultimas / 2); // la usan al menos la mitad
const MAX_REPETIDAS = 2;

// ---------- lectura de una web ----------

const FUERA = new Set(['node_modules', 'pruebas', 'scripts', 'screenshots', 'capturas',
  'ref', 'referencias', 'vendor', 'lib', 'libs', 'img', 'fotos', 'marca', '.git']);

function ficheros(dir, prof = 0, out = []) {
  if (prof > 3) return out;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const ruta = join(dir, e.name);
    if (e.isDirectory()) {
      if (!FUERA.has(e.name)) ficheros(ruta, prof + 1, out);
    } else if (/\.(css|js)$/.test(e.name) && !/\.min\./.test(e.name)) {
      out.push(ruta);
    }
  }
  return out;
}

function leerWeb(dir) {
  const html = ['index.html', 'index.src.html']
    .map(f => join(dir, f)).filter(existsSync)
    .map(f => readFileSync(f, 'utf8')).join('\n');
  const css = [], js = [];
  for (const f of ficheros(dir)) (extname(f) === '.css' ? css : js).push(readFileSync(f, 'utf8'));
  // CSS dentro del HTML también cuenta
  for (const m of html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)) css.push(m[1]);
  return { html, css: css.join('\n'), js: js.join('\n') };
}

// ---------- color ----------

function hexARgb(h) {
  h = h.replace('#', '');
  if (h.length === 3 || h.length === 4) h = [...h.slice(0, 3)].map(c => c + c).join('');
  if (h.length !== 6 && h.length !== 8) return null;
  return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16) / 255);
}

function aOklch(valor) {
  valor = valor.trim();
  let rgb = null;
  let m;
  if ((m = valor.match(/^#([0-9a-f]{3,8})\b/i))) rgb = hexARgb(m[1]);
  else if ((m = valor.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i))) rgb = [m[1], m[2], m[3]].map(n => n / 255);
  else if ((m = valor.match(/^oklch\(\s*([\d.]+)(%?)\s+([\d.]+)\s+([\d.]+)/i))) {
    return { L: m[2] ? m[1] / 100 : +m[1], C: +m[3], h: +m[4] };
  }
  if (!rgb) return null;
  const lin = rgb.map(c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  const l = Math.cbrt(0.4122214708 * lin[0] + 0.5363325363 * lin[1] + 0.0514459929 * lin[2]);
  const mm = Math.cbrt(0.2119034982 * lin[0] + 0.6806995451 * lin[1] + 0.1073969566 * lin[2]);
  const s = Math.cbrt(0.0883024619 * lin[0] + 0.2817188376 * lin[1] + 0.6299787005 * lin[2]);
  const L = 0.2104542553 * l + 0.793617785 * mm - 0.0040720468 * s;
  const a = 1.9779984951 * l - 2.428592205 * mm + 0.4505937099 * s;
  const b = 0.0259040371 * l + 0.7827717662 * mm - 0.808675766 * s;
  return { L, C: Math.hypot(a, b), h: (Math.atan2(b, a) * 180 / Math.PI + 360) % 360 };
}

function tokens(css) {
  const t = {};
  for (const m of css.matchAll(/(--[\w-]+)\s*:\s*([^;}]+)/g)) if (!(m[1] in t)) t[m[1]] = m[2].trim();
  return t;
}

function resolver(valor, t, vueltas = 0) {
  const m = valor && valor.match(/var\(\s*(--[\w-]+)\s*(?:,\s*([^)]+))?\)/);
  if (!m || vueltas > 6) return valor;
  return resolver(t[m[1]] ?? m[2], t, vueltas + 1);
}

function fondoBody(css, t) {
  for (const m of css.matchAll(/(?:^|[},])\s*((?:html\s*,\s*)?body)\s*\{([^}]*)\}/g)) {
    const d = m[2].match(/background(?:-color)?\s*:\s*([^;]+)/);
    if (d) return resolver(d[1].trim(), t);
  }
  return null;
}

const NO_ACENTO = /ok|error|aviso|exito|alerta|peligro|ocupad|libre|disponib|sombra|linea|borde|foco/i;

function cremaYChillon(css) {
  const t = tokens(css);
  const fondo = fondoBody(css, t);
  const f = fondo && aOklch(fondo);
  const crema = !!f && f.L >= 0.9 && f.C >= 0.005 && f.C <= 0.06 && f.h >= 40 && f.h <= 110;
  if (!crema) return { si: false, nota: fondo ? `fondo ${fondo}` : 'fondo ?' };
  const chillones = Object.entries(t)
    .filter(([n]) => !NO_ACENTO.test(n))
    .map(([n, v]) => [n, aOklch(resolver(v, t) || '')])
    .filter(([, c]) => c && c.C >= 0.15 && c.L >= 0.45);
  return chillones.length
    ? { si: true, nota: `fondo ${fondo} + ${chillones[0][0]}` }
    : { si: false, nota: `crema ${fondo}, acento tranquilo` };
}

// ---------- fuentes ----------

const SERIFS = /serif|garamond|caslon|bodoni|didot|baskerville|playfair|cormorant|fraunces|newsreader|gloock|literata|spectral|lora\b|crimson|gilda|ibarra|petrona|castoro|marcellus|prata|italiana|abril|yeseva|rozha|cardo|fanwood|goudy|old standard|libre bodoni|young serif|instrument serif|dm serif|source serif|noto serif|merriweather|domine|vollkorn|alegreya(?! sans)|cormorant|bellefair|cinzel|forum|gelasio|halant|amiri|eczar|rufina|trirong|unna|zilla|aleo|roboto serif/i;

function familias(web) {
  const f = new Set();
  for (const m of web.html.matchAll(/family=([^:&"']+)/g)) f.add(decodeURIComponent(m[1]).replace(/\+/g, ' '));
  for (const m of web.css.matchAll(/@font-face\s*\{[^}]*font-family\s*:\s*['"]?([^;'"]+)/g)) f.add(m[1].trim());
  return [...f];
}

// ---------- piezas ----------

const PIEZAS = [
  {
    id: 'marquesina',
    ver: w => /\b(marquee|marquesina)\b/i.test(w.html + w.css + w.js),
  },
  {
    id: 'letra a letra',
    ver: w => /data-(partir|split|letras|chars?)\b/.test(w.html)
      || /SplitText|split-type|\bchar-reveal\b/.test(w.js)
      || /(^|[\s,{}])\.(char|chars|letra|letras)\b/m.test(w.css),
  },
  {
    id: 'cursor propio',
    ver: w => /cursor\s*:\s*none/i.test(w.css + w.js),
  },
  {
    id: 'cortina',
    ver: w => /\b(class|id)="(?:[^"]*\s)?(cortina|preloader|curtain|telon)(?=[\s"_-])/i.test(w.html),
  },
  {
    id: 'serif editorial',
    ver: w => familias(w).some(f => SERIFS.test(f) && !/sans/i.test(f)),
    nota: w => familias(w).filter(f => SERIFS.test(f) && !/sans/i.test(f)).join(', '),
  },
  {
    id: 'crema + acento chillón',
    ver: w => cremaYChillon(w.css).si,
    nota: w => cremaYChillon(w.css).nota,
  },
];

function analizar(dir) {
  const w = leerWeb(dir);
  const usa = {}, notas = {};
  for (const p of PIEZAS) {
    usa[p.id] = p.ver(w);
    if (p.nota) notas[p.id] = p.nota(w);
  }
  return { nombre: basename(dir), usa, notas };
}

// ---------- las últimas webs ----------

function fechaDe(dir) {
  try {
    const out = execFileSync('git', ['-C', dir, 'log', '--reverse', '--format=%ct'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const primera = out.split('\n')[0];
    // solo si la web es su propio repo, no una carpeta dentro de otro
    const raiz = execFileSync('git', ['-C', dir, 'rev-parse', '--show-toplevel'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    if (primera && resolve(raiz) === resolve(dir)) return Number(primera) * 1000;
  } catch { /* sin git */ }
  return statSync(join(dir, 'index.html')).birthtimeMs;
}

const webs = readdirSync(carpeta, { withFileTypes: true })
  .filter(e => e.isDirectory() && e.name.endsWith('-web'))
  .map(e => join(carpeta, e.name))
  .filter(d => existsSync(join(d, 'index.html')))
  .filter(d => !nueva || resolve(d) !== nueva)
  .map(d => ({ dir: d, fecha: fechaDe(d) }))
  .sort((a, b) => b.fecha - a.fecha)
  .slice(0, ultimas)
  .map(({ dir }) => analizar(dir));

// ---------- informe ----------

const marca = b => (b ? '■' : '·');
const ancho = Math.max(...webs.map(w => w.nombre.length), 10);
console.log(`\nÚltimas ${webs.length} webs *-web de ${carpeta}\n`);
console.log(' '.repeat(ancho + 2) + PIEZAS.map((p, i) => String(i + 1)).join('  '));
for (const w of webs) {
  console.log(w.nombre.padEnd(ancho + 2) + PIEZAS.map(p => marca(w.usa[p.id])).join('  '));
}
console.log('');
const cuenta = Object.fromEntries(PIEZAS.map(p => [p.id, webs.filter(w => w.usa[p.id]).length]));
const dominan = PIEZAS.filter(p => cuenta[p.id] >= UMBRAL_DOMINA).map(p => p.id);
PIEZAS.forEach((p, i) => {
  const d = dominan.includes(p.id) ? '  ← domina' : '';
  console.log(`  ${i + 1}. ${p.id.padEnd(24)} ${cuenta[p.id]}/${webs.length}${d}`);
});
console.log(`\nDominan (en ${UMBRAL_DOMINA} o más de ${webs.length}): ${dominan.join(', ') || 'ninguna'}`);

if (nueva) {
  if (!existsSync(join(nueva, 'index.html')) && !existsSync(join(nueva, 'index.src.html'))) {
    console.error(`\nNo encuentro index.html en ${nueva}`);
    process.exit(2);
  }
  const n = analizar(nueva);
  const usa = PIEZAS.filter(p => n.usa[p.id]).map(p => p.id);
  const repite = usa.filter(id => dominan.includes(id));
  console.log(`\n${n.nombre} usa: ${usa.join(', ') || 'ninguna del kit'}`);
  for (const [id, nota] of Object.entries(n.notas)) if (nota) console.log(`  (${id}: ${nota})`);
  if (repite.length > MAX_REPETIDAS) {
    console.log(`\n✗ AVISO: repite ${repite.length} piezas dominantes (${repite.join(', ')}). ` +
      `El tope es ${MAX_REPETIDAS}. Quita alguna o justifica en el README por qué el concepto la pide.`);
    process.exit(1);
  }
  console.log(`\n✓ Repite ${repite.length} de las dominantes (tope ${MAX_REPETIDAS}).`);
}
