# Elara Status

Página de estado de Elara Academy: <https://status.elara.li>

Un Worker de Cloudflare (`worker.js`) revisa cada 5 minutos los productos de Elara (cada uno en varias direcciones internas, que no se publican),
guarda el historial en un valor del KV `ESTADO` y sirve la página (`/`) y su JSON (`/api/estado`).

- **Agregar o quitar un servicio:** editar `SERVICIOS` en `worker.js` y desplegar con `npx wrangler deploy`.
- **Probar la lógica de caídas:** `node prueba.mjs`.
- **Dominio:** `status.elara.li` es un dominio personalizado del Worker `elara-status`.

Sustituye a Upptime, cuyo monitor en GitHub Actions dejó de funcionar (`node_libcurl` no carga en Node 24).
