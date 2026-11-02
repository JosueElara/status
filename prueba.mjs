// Comprobación de la máquina de estados: node prueba.mjs
import assert from 'node:assert/strict';
import worker from './worker.js';

const kv = { v: null, get: async () => (kv.v ? JSON.parse(kv.v) : null), put: async (_k, s) => { kv.v = s; } };
const env = { ESTADO: kv };
const realFetch = globalThis.fetch;
let caido = true;
globalThis.fetch = async (u) => (u.includes('jano') && caido ? Promise.reject(new Error('x')) : new Response('', { status: 200 }));
const estado = async () => (await worker.fetch(new Request('https://s/api/estado'), env, {})).json();
const jano = (d) => d.grupos[1].servicios.find((s) => s.id === 'jano');
const correr = () => worker.scheduled({}, env, { waitUntil: (p) => p });

await correr(); await new Promise((r) => setTimeout(r, 50));
let d = await estado();
assert.equal(jano(d).estado, 'degradado', '1 fallo = revisando'); // la primera lectura ya corrió una revisión
await correr(); await new Promise((r) => setTimeout(r, 50));
d = await estado();
assert.equal(jano(d).estado, 'caido', '2 fallos seguidos = caído');
assert.equal(d.incidentes.length, 1);
assert.equal(d.incidentes[0].fin, null);
caido = false;
await correr(); await new Promise((r) => setTimeout(r, 50));
d = await estado();
assert.equal(jano(d).estado, 'ok');
assert.ok(d.incidentes[0].fin, 'el incidente se cierra al recuperarse');
globalThis.fetch = realFetch;
console.log('ok');
