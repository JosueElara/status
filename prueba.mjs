// Comprobación del Worker: node prueba.mjs
import assert from 'node:assert/strict';
import worker from './worker.js';

const esperarTrabajos = [];
const kv = { v: null, get: async () => (kv.v ? JSON.parse(kv.v) : null), put: async (_k, s) => { kv.v = s; } };
const env = { ESTADO: kv };
const realFetch = globalThis.fetch;

// Respuestas simuladas por dirección (por defecto 200). null = sin respuesta.
const JANO = 'https://jano.elara.li/health';
const CUENTA_PAGINA = 'https://account.elara.li/';
const RUBRA_PAGINA = 'https://rubra.elara.li/';
const codigo = { [RUBRA_PAGINA]: 308, [JANO]: null }; // el 308 que antes marcaba "Caído"; Cuenta sin respuesta
const pedidas = [];
globalThis.fetch = async (u) => {
  const url = String(u);
  pedidas.push(url);
  const c = url in codigo ? codigo[url] : 200;
  if (c === null) throw new Error('sin respuesta');
  return new Response(null, { status: c });
};

const correr = async () => {
  worker.scheduled({}, env, { waitUntil: (p) => esperarTrabajos.push(p) });
  await Promise.all(esperarTrabajos.splice(0));
};
const estado = async () => (await worker.fetch(new Request('https://s/api/estado'), env, {})).json();
const pagina = async () => (await worker.fetch(new Request('https://s/'), env, {})).text();
const cuenta = (d) => d.grupos[0].servicios.find((s) => s.id === 'cuenta');

// Historial viejo y falso de Rubra, más datos de Sitio que deben conservarse y un servicio retirado.
const hoy = new Date().toISOString().slice(0, 10);
const ayer = new Date(Date.now() - 864e5).toISOString().slice(0, 10);
kv.v = JSON.stringify({
  actualizado: new Date().toISOString(),
  servicios: {
    rubra: { estado: 'caido', fallos: 9, codigo: 308, ms: 120, desde: '2026-11-01T00:00:00.000Z' },
    notebook: { estado: 'caido', fallos: 3, codigo: 0, ms: 0 },
  },
  dias: {
    [ayer]: { sitio: [288, 1], rubra: [288, 265], notebook: [288, 40] },
    [hoy]: { rubra: [10, 9] },
  },
  incidentes: [
    { id: 'rubra', inicio: '2026-11-20T00:00:00.000Z', fin: null },
    { id: 'notebook', inicio: '2026-11-27T00:00:00.000Z', fin: null },
  ],
});

// 1) Primera revisión: Cuenta falla en su /health (1 fallo = revisando); Rubra con 308 en su página sale bien.
await correr();
let d = await estado();
assert.equal(cuenta(d).estado, 'degradado', '1 fallo = revisando');
assert.ok(pedidas.includes(JANO), 'Cuenta revisa su /health');
assert.ok(!pedidas.some((u) => u.startsWith(RUBRA_PAGINA)), 'Rubra no revisa su página');
const rubra = d.grupos[0].servicios.find((s) => s.id === 'rubra');
assert.equal(rubra.estado, 'ok', 'Rubra sale bien con solo ares/health');
assert.equal(rubra.uptime30, 100, 'el historial falso de Rubra se descartó');

// 2) Segunda revisión seguida con el /health caído: caído y se abre el incidente de Cuenta.
await correr();
d = await estado();
assert.equal(cuenta(d).estado, 'caido', '2 fallos seguidos = caído');
assert.equal(d.incidentes.length, 1, 'ni Rubra ni Notebook antiguos aparecen');
assert.equal(d.incidentes[0].nombre, 'Cuenta e inicio de sesión');
assert.equal(d.incidentes[0].fin, null);

// 3) Funciona solo si todas las direcciones responden: la página principal de Cuenta con 500 no cuenta.
codigo[JANO] = 200;
codigo[CUENTA_PAGINA] = 500;
await correr();
d = await estado();
assert.notEqual(cuenta(d).estado, 'ok', 'la página sola no basta');

// 4) Todo responde otra vez: ok y el incidente se cierra.
codigo[CUENTA_PAGINA] = 200;
await correr();
d = await estado();
assert.equal(cuenta(d).estado, 'ok');
assert.ok(d.incidentes[0].fin, 'el incidente se cierra al recuperarse');

// 5) Forma pública: una sola lista, nombres y ids de productos, sin servidores.
assert.equal(d.grupos.length, 1);
assert.deepEqual(d.grupos[0].servicios.map((s) => s.nombre), ['Sitio y precios', 'Cuenta e inicio de sesión', 'Elara App', 'Rubra', 'Elara Play', 'Pagos', 'Labs']);
assert.deepEqual(d.grupos[0].servicios.map((s) => s.id), ['sitio', 'cuenta', 'app', 'rubra', 'play', 'pagos', 'labs']);
assert.ok(d.incidentes.every((i) => i.nombre !== 'Rubra' && i.nombre !== 'Notebook'));

// 6) El KV de servicios que siguen vigentes no se toca: Sitio conserva su historial de ayer.
assert.deepEqual(JSON.parse(kv.v).dias[ayer].sitio, [288, 1]);

// 7) Ninguna dirección, dominio ni nombre interno en la página ni en el JSON.
const PROHIBIDO = [/elara\.li/, /elara\.academy/, /merk\.kids/, /\/health/, /\b(ares|jano|plutus|eris|nyx|app-api|appapi|notebook|design|share|docs|merk)\b/i];
const fugas = (texto) => PROHIBIDO.filter((re) => re.test(texto)).map(String);
// Lo único permitido: los enlaces de navegación al sitio principal (marca, botón Sitio y pie).
const html = await pagina();
const htmlSinNav = html.replaceAll('href="https://elara.li"', '').replace(/>elara\.li<\/a>/g, '></a>');
assert.deepEqual(fugas(htmlSinNav), [], 'la página no debe exponer direcciones ni nombres internos');
assert.deepEqual(fugas(JSON.stringify(d)), [], '/api/estado no debe exponer direcciones ni nombres internos');
// El propio barrido debe detectar una fuga de verdad.
assert.notDeepEqual(fugas('{"u":"https://jano.elara.li/health"}'), []);
assert.notDeepEqual(fugas('<a href="https://elara.li">x</a> ares'), []);

globalThis.fetch = realFetch;
console.log('ok');
