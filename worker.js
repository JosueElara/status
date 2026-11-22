// Elara Status — monitor y página de estado de Elara Academy.
// Un Worker con cron revisa cada servicio, guarda el historial en un solo valor del KV
// y sirve la página (/) y su JSON (/api/estado). Sustituye a Upptime, cuyo monitor en
// GitHub Actions dejó de funcionar (node_libcurl no carga en Node 24) y que GitHub desactiva por inactividad.
import { LOGO_BLANCO, FAVICON } from './assets.js';

const GRUPOS = [
  { id: 'productos', nombre: 'Productos', desc: 'Lo que usan docentes y alumnos.' },
  { id: 'servidores', nombre: 'Servidores', desc: 'Los servicios que hay detrás de cada producto.' },
];

// `esperado`: códigos HTTP que cuentan como "funciona". Los servidores se revisan en su /health.
const SERVICIOS = [
  { id: 'sitio', grupo: 'productos', nombre: 'Sitio y precios', desc: 'elara.academy', url: 'https://elara.academy/' },
  { id: 'cuenta', grupo: 'productos', nombre: 'Cuenta e inicio de sesión', desc: 'account.elara.li', url: 'https://account.elara.li/' },
  { id: 'app', grupo: 'productos', nombre: 'Elara App', desc: 'app.elara.li', url: 'https://app.elara.li/' },
  { id: 'pagos', grupo: 'productos', nombre: 'Pagos', desc: 'checkout.elara.li', url: 'https://checkout.elara.li/' },
  { id: 'rubra', grupo: 'productos', nombre: 'Rubra', desc: 'rubra.elara.li', url: 'https://rubra.elara.li/' },
  { id: 'notebook', grupo: 'productos', nombre: 'Notebook', desc: 'notebook.elara.li', url: 'https://notebook.elara.li/' },
  { id: 'play', grupo: 'productos', nombre: 'Elara Play', desc: 'play.elara.li', url: 'https://play.elara.li/' },
  { id: 'merk', grupo: 'productos', nombre: 'Merk', desc: 'merk.kids', url: 'https://merk.kids/' },
  { id: 'labs', grupo: 'productos', nombre: 'Labs', desc: 'labs.elara.li', url: 'https://labs.elara.li/' },
  { id: 'docs', grupo: 'productos', nombre: 'Docs', desc: 'docs.elara.li', url: 'https://docs.elara.li/' },
  { id: 'design', grupo: 'productos', nombre: 'Design', desc: 'design.elara.li', url: 'https://design.elara.li/' },
  { id: 'share', grupo: 'productos', nombre: 'Share', desc: 'share.elara.li', url: 'https://share.elara.li/' },
  { id: 'enlaces', grupo: 'servidores', nombre: 'Enlaces cortos y pagos', desc: 'elara.li', url: 'https://elara.li/api/geo' },
  { id: 'jano', grupo: 'servidores', nombre: 'Inicio de sesión', desc: 'jano.elara.li', url: 'https://jano.elara.li/health' },
  { id: 'plutus', grupo: 'servidores', nombre: 'Suscripciones y pagos', desc: 'plutus.elara.li', url: 'https://plutus.elara.li/health' },
  { id: 'eris', grupo: 'servidores', nombre: 'Juegos de Elara Play', desc: 'eris.elara.li', url: 'https://eris.elara.li/health' },
  { id: 'ares', grupo: 'servidores', nombre: 'Rubra: calificación', desc: 'ares.elara.li', url: 'https://ares.elara.li/health' },
  { id: 'appapi', grupo: 'servidores', nombre: 'Elara App: datos', desc: 'app-api.elara.li', url: 'https://app-api.elara.li/health' },
  { id: 'nyx', grupo: 'servidores', nombre: 'Notebook: datos', desc: 'nyx.elara.li', url: 'https://nyx.elara.li/health' },
].map((s) => ({ esperado: [200], ...s }));

const TIMEOUT_MS = 8000;
const LENTO_MS = 3000; // responde, pero tarda: se marca "lento", no "caído"
const RECIENTES = 288; // 24 h a una revisión cada 5 min
const DIAS = 90;
const OBSOLETO_MS = 15 * 60 * 1000;

async function revisar(s) {
  const t0 = Date.now();
  try {
    const r = await fetch(s.url, {
      redirect: 'manual',
      headers: { 'user-agent': 'ElaraStatus/1.0 (+https://status.elara.li)' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    r.body?.cancel();
    return { id: s.id, ok: s.esperado.includes(r.status), codigo: r.status, ms: Date.now() - t0 };
  } catch {
    return { id: s.id, ok: false, codigo: 0, ms: Date.now() - t0 };
  }
}

async function correr(env) {
  const d = (await env.ESTADO.get('datos', 'json')) || { servicios: {}, dias: {}, incidentes: [], actualizado: null };
  const ahora = new Date();
  const iso = ahora.toISOString();
  const dia = iso.slice(0, 10);
  const resultados = await Promise.all(SERVICIOS.map(revisar));
  d.dias[dia] ||= {};
  for (const r of resultados) {
    const s = (d.servicios[r.id] ||= { fallos: 0, recientes: [] });
    const antes = s.estado;
    s.fallos = r.ok ? 0 : s.fallos + 1;
    s.codigo = r.codigo;
    s.ms = r.ms;
    // 1 fallo = "revisando" (degradado); 2 seguidos = caído; responde pero lento = degradado.
    s.estado = !r.ok ? (s.fallos >= 2 ? 'caido' : 'degradado') : r.ms > LENTO_MS ? 'degradado' : 'ok';
    s.recientes.push([Math.floor(ahora.getTime() / 1000), r.ms, r.ok ? 1 : 0]);
    if (s.recientes.length > RECIENTES) s.recientes.shift();
    const c = (d.dias[dia][r.id] ||= [0, 0]);
    c[0] += 1;
    if (!r.ok) c[1] += 1;
    // Incidente: se abre al pasar a caído y se cierra al volver a ok.
    const abierto = d.incidentes.find((i) => i.id === r.id && !i.fin);
    if (s.estado === 'caido' && !abierto) d.incidentes.unshift({ id: r.id, inicio: iso, fin: null });
    if (s.estado === 'ok' && abierto) abierto.fin = iso;
    if (antes === undefined) s.desde = iso;
    else if (antes !== s.estado) s.desde = iso;
  }
  for (const k of Object.keys(d.dias)) if (k < new Date(ahora - DIAS * 864e5).toISOString().slice(0, 10)) delete d.dias[k];
  d.incidentes = d.incidentes.slice(0, 30);
  d.actualizado = iso;
  await env.ESTADO.put('datos', JSON.stringify(d));
  return d;
}

function publico(d) {
  const hoy = new Date();
  const dias = [...Array(DIAS)].map((_, i) => new Date(hoy - (DIAS - 1 - i) * 864e5).toISOString().slice(0, 10));
  const nombre = Object.fromEntries(SERVICIOS.map((s) => [s.id, s.nombre]));
  return {
    actualizado: d.actualizado,
    grupos: GRUPOS.map((g) => ({
      ...g,
      servicios: SERVICIOS.filter((s) => s.grupo === g.id).map((s) => {
        const e = d.servicios[s.id] || {};
        const por = dias.map((x) => d.dias[x]?.[s.id] || null);
        const ult = por.slice(-30).filter(Boolean);
        const checks = ult.reduce((a, c) => a + c[0], 0);
        const fallas = ult.reduce((a, c) => a + c[1], 0);
        return {
          id: s.id, nombre: s.nombre, desc: s.desc,
          estado: e.estado || 'desconocido', ms: e.ms ?? null, desde: e.desde || null,
          uptime30: checks ? Math.round(((checks - fallas) / checks) * 10000) / 100 : null,
          dias: por.map((c, i) => (c ? [dias[i], c[0], c[1]] : [dias[i], 0, 0])),
        };
      }),
    })),
    incidentes: d.incidentes.map((i) => ({ ...i, nombre: nombre[i.id] || i.id })),
  };
}

const json = (o, extra = {}) => new Response(JSON.stringify(o), { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra } });

async function datos(env, ctx) {
  const d = await env.ESTADO.get('datos', 'json');
  // Primera vez (o cron atrasado): revisa en el momento para no mostrar una página vacía.
  if (!d || Date.now() - Date.parse(d.actualizado) > OBSOLETO_MS) return correr(env);
  return d;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === '/favicon.svg') return new Response(FAVICON, { headers: { 'content-type': 'image/svg+xml', 'cache-control': 'public, max-age=86400' } });
    if (url.pathname === '/api/estado') return json(publico(await datos(env, ctx)), { 'access-control-allow-origin': '*' });
    if (url.pathname !== '/') return new Response('No encontrado', { status: 404 });
    const inicial = JSON.stringify(publico(await datos(env, ctx))).replace(/</g, '\\u003c');
    return new Response(pagina(inicial), { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=30' } });
  },
  scheduled(_event, env, ctx) {
    ctx.waitUntil(correr(env));
  },
};

function pagina(inicial) {
  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>Estado · Elara Academy</title>
<meta name="description" content="Estado en tiempo real de los productos y servidores de Elara Academy." />
<meta name="theme-color" content="#6D28D9" />
<link rel="icon" type="image/svg+xml" href="/favicon.svg" />
<link href="https://fonts.googleapis.com/css2?family=Nunito:wght@400;600;700;800;900&display=swap" rel="stylesheet" />
<script>try{var t=localStorage.getItem('tema');if(t?t==='dark':matchMedia('(prefers-color-scheme:dark)').matches)document.documentElement.dataset.theme='dark'}catch(e){}</script>
<style>
*,*::before,*::after{box-sizing:border-box;margin:0;padding:0}
:root{--v:#6D28D9;--ink:#1E1B4B;--o:#F97316;--lav:#EDE9FE;--lavf:#F5F3FF;--durazno:#FED7AA;--bg:#fff;--surf:#fff;--surf2:#F5F3FF;--line:#EDE9FE;--txt:#1E1B4B;--txt2:#4A4270;--hero:#6D28D9;--logo1:#DDD6FE;
--ok:#15803D;--okbg:#DCFCE7;--warn:#B45309;--warnbg:#FEF3C7;--bad:#B91C1C;--badbg:#FEE2E2;--c-ok:#22C55E;--c-warn:#F59E0B;--c-bad:#EF4444;--c-none:#E4DAFF;--r:.875rem}
:root[data-theme=dark]{--bg:#121C2A;--surf:#1A2638;--surf2:#162133;--line:#27364D;--txt:#F5F3FF;--txt2:#B8B0DD;--hero:#2B1573;--logo1:#A78BFA;
--ok:#4ADE80;--okbg:#14301F;--warn:#FBBF24;--warnbg:#3A2C0B;--bad:#F87171;--badbg:#3F1717;--c-none:#2A3A54}
html{scroll-behavior:smooth}
body{font-family:Nunito,system-ui,sans-serif;background:var(--bg);color:var(--txt);line-height:1.5;-webkit-font-smoothing:antialiased}
a{color:inherit}
.hero{background:var(--hero);color:#fff;position:relative;overflow:hidden;padding:0 1.25rem 4.5rem}
.fr{position:absolute;height:44px;transform:skewX(-27deg);border-radius:8px;pointer-events:none}
nav{position:relative;max-width:68rem;margin:0 auto;display:flex;align-items:center;justify-content:space-between;gap:1rem;padding:1.1rem 0}
.marca{display:flex;align-items:center;gap:.6rem;text-decoration:none;font-weight:900;font-size:1.35rem;letter-spacing:-.02em}
.marca svg{width:34px;height:34px}.marca b{color:var(--logo1)}.marca i{font-style:normal;color:var(--o)}
.acc{display:flex;gap:.5rem}
.btn{font:inherit;font-weight:800;font-size:.85rem;color:#fff;background:transparent;border:2px solid rgba(255,255,255,.55);border-radius:var(--r);padding:.45rem .9rem;text-decoration:none;cursor:pointer}
.btn:hover{background:rgba(255,255,255,.12)}
.cab{position:relative;max-width:68rem;margin:3rem auto 0}
.ceja{display:flex;align-items:center;gap:.7rem;font-weight:900;font-size:.8rem;letter-spacing:.18em;text-transform:uppercase;color:var(--durazno);margin-bottom:.9rem}
.ceja::before{content:"";width:34px;height:11px;background:var(--o);border-radius:4px;transform:skewX(-27deg)}
h1{font-weight:900;font-size:clamp(2.4rem,7vw,4.6rem);line-height:1.02;letter-spacing:-.045em;max-width:16ch}
h1 span{color:var(--durazno)}
.chip{display:inline-block;margin-top:1.4rem;background:#fff;color:var(--v);font-weight:800;padding:.55rem 1.4rem .55rem 1.1rem;border-radius:10px;transform:skewX(-14deg)}
.chip span{display:inline-block;transform:skewX(14deg)}
main{max-width:68rem;margin:-2.5rem auto 0;padding:0 1.25rem 3rem;position:relative}
.grupo{background:var(--surf);border:2px solid var(--line);border-radius:1.1rem;margin-bottom:1.5rem;overflow:hidden}
.grupo>header{padding:1.1rem 1.4rem;background:var(--surf2);border-bottom:2px solid var(--line)}
.grupo h2{font-weight:900;font-size:1.25rem;letter-spacing:-.02em}
.grupo header p{color:var(--txt2);font-size:.9rem;font-weight:600}
.fila{display:grid;grid-template-columns:minmax(0,1.05fr) minmax(0,1.7fr) 9.5rem;gap:1.2rem;align-items:center;padding:1rem 1.4rem;border-top:1px solid var(--line)}
.fila:first-of-type{border-top:0}
.nom{font-weight:800}.nom small{display:block;color:var(--txt2);font-weight:600;font-size:.8rem}
.barra{display:flex;gap:2px;height:30px}
.barra i{flex:1;border-radius:3px;background:var(--c-none)}
.barra .ok{background:var(--c-ok)}.barra .warn{background:var(--c-warn)}.barra .bad{background:var(--c-bad)}
.leyenda{display:flex;justify-content:space-between;color:var(--txt2);font-size:.72rem;font-weight:700;margin-top:.25rem}
.est{justify-self:end;text-align:right}
.badge{display:inline-flex;align-items:center;gap:.4rem;font-weight:800;font-size:.8rem;padding:.25rem .7rem;border-radius:999px}
.badge::before{content:"";width:8px;height:8px;border-radius:50%;background:currentColor}
.badge.ok{color:var(--ok);background:var(--okbg)}.badge.degradado{color:var(--warn);background:var(--warnbg)}.badge.caido{color:var(--bad);background:var(--badbg)}.badge.desconocido{color:var(--txt2);background:var(--lav)}
.est small{display:block;color:var(--txt2);font-weight:700;font-size:.75rem;margin-top:.25rem}
.inc{padding:1.1rem 1.4rem;border-top:1px solid var(--line)}.inc:first-of-type{border-top:0}
.inc b{font-weight:800}.inc span{color:var(--txt2);font-weight:600;font-size:.9rem}
.vacio{padding:1.4rem;color:var(--txt2);font-weight:700}
footer{max-width:68rem;margin:0 auto;padding:0 1.25rem 2.5rem;color:var(--txt2);font-size:.85rem;font-weight:600;display:flex;flex-wrap:wrap;justify-content:space-between;gap:.6rem}
footer a{color:var(--v);font-weight:800;text-decoration:none}:root[data-theme=dark] footer a{color:var(--logo1)}
@media(max-width:46rem){.fila{grid-template-columns:1fr auto;gap:.6rem 1rem}.fila .barra-w{grid-column:1/-1;order:3}.barra i:nth-child(-n+60){display:none}.hero{padding-bottom:4rem}}
@media(prefers-reduced-motion:no-preference){.grupo{animation:sube .4s ease both}@keyframes sube{from{opacity:0;transform:translateY(8px)}}}
</style>
</head>
<body>
<header class="hero">
  <i class="fr" style="width:300px;top:70px;right:6%;background:#fff;opacity:.08"></i>
  <i class="fr" style="width:200px;top:140px;right:-30px;background:var(--o);opacity:.25"></i>
  <i class="fr" style="width:260px;bottom:60px;left:-50px;background:#fff;opacity:.07"></i>
  <nav>
    <a class="marca" href="https://elara.li" aria-label="Elara Academy">${LOGO_BLANCO.replace('<svg ', '<svg aria-hidden="true" ')}<span><b>Elara</b><i>Academy</i></span></a>
    <div class="acc"><a class="btn" href="https://elara.li">Sitio</a><button class="btn" id="tema" type="button" aria-label="Cambiar tema">◐</button></div>
  </nav>
  <div class="cab">
    <div class="ceja">Estado de los servicios</div>
    <h1 id="titulo">Revisando…</h1>
    <div class="chip"><span id="actualizado">&nbsp;</span></div>
  </div>
</header>
<main id="contenido" aria-live="polite"></main>
<footer><span>Se revisa cada 5 minutos desde la red de Cloudflare. Un fallo aislado se muestra como "revisando"; dos seguidos, como caído.</span><a href="https://elara.li">elara.li</a></footer>
<script type="application/json" id="inicial">${inicial}</script>
<script>
(function(){
var E={ok:'Funciona',degradado:'Revisando',caido:'Caído',desconocido:'Sin datos'};
function esc(s){return String(s).replace(/[&<>"]/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]})}
function hace(iso){if(!iso)return '—';var m=Math.round((Date.now()-Date.parse(iso))/60000);return m<1?'hace un momento':m<60?'hace '+m+' min':m<1440?'hace '+Math.round(m/60)+' h':'hace '+Math.round(m/1440)+' d'}
function dur(a,b){var m=Math.max(1,Math.round((Date.parse(b)-Date.parse(a))/60000));return m<60?m+' min':m<1440?Math.round(m/60)+' h':Math.round(m/1440)+' d'}
function fecha(iso){return new Date(iso).toLocaleString('es-MX',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})}
function celda(c){var f=c[0],n=c[1],x=c[2];if(!n)return '<i title="'+f+' · sin datos"></i>';var u=(n-x)/n;var k=u>=.999?'ok':u>=.95?'warn':'bad';return '<i class="'+k+'" title="'+f+' · '+(Math.round(u*1000)/10)+'%"></i>'}
function pinta(d){
  var todos=[].concat.apply([],d.grupos.map(function(g){return g.servicios}));
  var caidos=todos.filter(function(s){return s.estado==='caido'}).length,lentos=todos.filter(function(s){return s.estado==='degradado'}).length;
  document.getElementById('titulo').innerHTML=caidos?'Hay servicios <span>con problemas.</span>':lentos?'Algunos servicios <span>van lentos.</span>':'Todo <span>funciona.</span>';
  document.getElementById('actualizado').textContent='Última revisión '+hace(d.actualizado);
  var h=d.grupos.map(function(g){
    return '<section class="grupo"><header><h2>'+esc(g.nombre)+'</h2><p>'+esc(g.desc)+'</p></header>'+g.servicios.map(function(s){
      return '<div class="fila"><div class="nom">'+esc(s.nombre)+'<small>'+esc(s.desc)+'</small></div>'
        +'<div class="barra-w"><div class="barra" role="img" aria-label="Historial de 90 días">'+s.dias.map(celda).join('')+'</div><div class="leyenda"><span>Hace 90 días</span><span>'+(s.uptime30==null?'Sin datos':s.uptime30+' % en 30 días')+'</span><span>Hoy</span></div></div>'
        +'<div class="est"><span class="badge '+s.estado+'">'+E[s.estado]+'</span><small>'+(s.ms!=null?s.ms+' ms':'')+'</small></div></div>';
    }).join('')+'</section>';
  }).join('');
  h+='<section class="grupo"><header><h2>Incidentes recientes</h2><p>Interrupciones detectadas por el monitor.</p></header>'+(d.incidentes.length?d.incidentes.slice(0,10).map(function(i){
    return '<div class="inc"><b>'+esc(i.nombre)+'</b> <span>· '+fecha(i.inicio)+' · '+(i.fin?'resuelto tras '+dur(i.inicio,i.fin):'sigue en curso')+'</span></div>';
  }).join(''):'<p class="vacio">Sin incidentes registrados.</p>')+'</section>';
  document.getElementById('contenido').innerHTML=h;
}
pinta(JSON.parse(document.getElementById('inicial').textContent));
setInterval(function(){fetch('/api/estado').then(function(r){return r.json()}).then(pinta).catch(function(){})},60000);
document.getElementById('tema').addEventListener('click',function(){var d=document.documentElement,o=d.dataset.theme!=='dark';d.dataset.theme=o?'dark':'light';try{localStorage.setItem('tema',d.dataset.theme)}catch(e){}});
})();
</script>
</body>
</html>`;
}
