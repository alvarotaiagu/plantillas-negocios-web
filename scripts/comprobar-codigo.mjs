#!/usr/bin/env node
// Chequeo común sin navegador: lo que está prohibido en el código de una web porque
// ya costó un fallo y no se ve en Playwright. Es la versión que se cumple sola de las
// «Trampas ya pagadas» del PLIEGO (§6): cuando una trampa se pueda detectar leyendo
// el código, va aquí y no solo en el texto.
//
//   node scripts/comprobar-codigo.mjs ../<web>
//
// Sale con código 1 si encuentra algo. Para una excepción de verdad, la línea lleva
// el comentario `permitido: <motivo>` (/* permitido: … */ o // permitido: …),
// y el motivo se lee en la revisión.
//
// Reglas:
//   alto-de-pantalla  vh, svh, dvh o lvh en algo que ocupa sitio en la página (no en una
//                     capa position: fixed ni en la definición de una variable).
//                     En el iPhone, Chrome cambia esas unidades al esconder y sacar sus
//                     barras y la página da un tirón al revés al cambiar de sentido
//                     (La Cantera, 2026-12-10). Se usa var(--h1): 1 % del alto en px,
//                     puesto en <head> antes de pintar y rehecho solo al girar.
//   blur-por-fotograma  ctx.filter = 'blur(…)' o shadowBlur en un canvas (PLIEGO §6, Rendimiento).
//   once-scrolltrigger  ScrollTrigger con once: true: no dispara si el elemento ya está en
//                     pantalla al crearse (PLIEGO §6, GSAP). Lo de «una vez», con IntersectionObserver.

import fs from 'node:fs';
import path from 'node:path';

if (!process.argv[2]) { console.error('Uso: node scripts/comprobar-codigo.mjs ../<web>'); process.exit(64); }
const RAIZ = path.resolve(process.argv[2]);

// solo el código propio de la web: fuera librerías, referencias, pruebas y scripts de apoyo
const FUERA = /(^|[\\/])(node_modules|ref|pruebas|scripts|screenshots|capturas|vendor|lib|\.git|versiones)([\\/]|$)/;
const LIBRERIA = /(\.min\.(js|css)$)|three(\.module)?\.js$|gsap|lenis|leaflet/i;
const ficheros = [];
(function andar(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name);
    const rel = path.relative(RAIZ, f);
    if (FUERA.test(rel)) continue;
    if (e.isDirectory()) andar(f);
    else if (/\.(css|js|mjs|html)$/.test(e.name) && !LIBRERIA.test(e.name) && e.name !== 'verificar.mjs' && fs.statSync(f).size < 600_000) ficheros.push(f);
  }
})(RAIZ);

const fallos = [];
const permitido = linea => /permitido:\s*\S/.test(linea);
for (const f of ficheros) {
  const rel = path.relative(RAIZ, f).replaceAll('\\', '/');
  const ext = path.extname(f);
  const texto = fs.readFileSync(f, 'utf8');
  const lineas = texto.split(/\r?\n/);
  // bloques { … } del CSS (y del html, que lleva <style>): para saber si una altura está en algo fijo
  const bloques = [];
  if (ext === '.css' || ext === '.html') {
    const pila = [];
    for (let k = 0; k < texto.length; k++) {
      if (texto[k] === '{') pila.push(k);
      else if (texto[k] === '}' && pila.length) bloques.push([pila.pop(), k]);
    }
  }
  const bloqueDe = off => { let mejor = null; for (const b of bloques) if (b[0] < off && off < b[1] && (!mejor || b[0] > mejor[0])) mejor = b; return mejor; };
  let inicioLinea = 0;
  lineas.forEach((l, i) => {
    const off0 = inicioLinea;
    inicioLinea += l.length + (texto[inicioLinea + l.length] === '\r' ? 2 : 1);
    if (permitido(l)) return;
    const donde = `${rel}:${i + 1}`;
    // alto-de-pantalla: unidades de alto de pantalla en lo que ocupa sitio en la página
    // (en .css, en <style>/style="" del html y en cadenas del js). Lo fijo (position: fixed) no empuja
    // la página: ahí lvh/dvh están bien.
    const sinComentarios = l.replace(/\/\*.*?\*\//g, m => ' '.repeat(m.length)).replace(ext === '.css' ? /$^/ : /\/\/.*$/, '');
    for (const m of sinComentarios.matchAll(/(-?\d*\.?\d+)\s*(s|d|l)?vh\b/g)) {
      if (ext !== '.css' && ext !== '.html' && !/['"`][^'"`]*\d\s*(s|d|l)?vh/.test(sinComentarios)) continue;
      // la definición de una variable de alto (--h1: 1svh) es el sitio permitido
      // el atributo sizes de una imagen solo elige qué resolución bajar: no maqueta nada
      if (/\bsizes\s*=\s*["'][^"']*$/.test(sinComentarios.slice(0, m.index))) continue;
      const declaracion = sinComentarios.slice(0, m.index).split(/[;{]/).pop();
      if (/^\s*--[\w-]+\s*:/.test(declaracion)) continue;
      const b = bloqueDe(off0 + m.index);
      if (b && /position\s*:\s*fixed/.test(texto.slice(b[0], b[1]))) continue;
      fallos.push({ regla: 'alto-de-pantalla', donde, txt: l.trim().slice(0, 110), m: m[0] });
      break;
    }
    if (ext === '.js' || ext === '.mjs' || ext === '.html') {
      if (/\.filter\s*=\s*['"`][^'"`]*blur\(/.test(l) || /\bshadowBlur\s*=\s*(?!0\b)/.test(l))
        fallos.push({ regla: 'blur-por-fotograma', donde, txt: l.trim().slice(0, 110) });
      if (/\bonce\s*:\s*true\b/.test(l) && lineas.slice(Math.max(0, i - 12), i + 3).some(x => /scrollTrigger|ScrollTrigger/.test(x)))
        fallos.push({ regla: 'once-scrolltrigger', donde, txt: l.trim().slice(0, 110) });
    }
  });
}

const QUE = {
  'alto-de-pantalla': 'vh/svh/dvh/lvh en algo que ocupa sitio en la página: en el iPhone da tirones al esconder las barras. Usa calc(N * var(--h1)); en capas position: fixed, lvh/dvh sí valen.',
  'blur-por-fotograma': 'blur o shadowBlur en un canvas: se cachea como sprite y se pinta con drawImage (PLIEGO §6).',
  'once-scrolltrigger': 'ScrollTrigger con once: true no dispara si ya está a la vista: usa IntersectionObserver (PLIEGO §6).',
};
console.log(`Código de ${path.basename(RAIZ)}: ${ficheros.length} ficheros propios`);
if (!fallos.length) { console.log('  ✓ nada prohibido'); process.exit(0); }
for (const regla of Object.keys(QUE)) {
  const de = fallos.filter(f => f.regla === regla);
  if (!de.length) continue;
  console.log(`\n✗ ${regla} (${de.length}): ${QUE[regla]}`);
  for (const f of de) console.log(`  ${f.donde}  ${f.txt}`);
}
console.log('\nExcepción de verdad: añade en esa línea un comentario «permitido: <motivo>».');
process.exit(1);
