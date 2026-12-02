# Despliegue y Creación en Floot (`floot.com`) — ST Remesas Ultra v7

Este repositorio ya está construido con la misma arquitectura full-stack (**React 19 + TypeScript + Tailwind CSS + Vite + Express `server.ts`**) que utiliza **Floot** internamente, además de contar con un motor híbrido 100% autónomo publicado en **GitHub Pages**:

- **Sitio público activo:** https://stokertransfer1126-design.github.io/st.remesas.marquetas/
- **Base Maestra consolidada (CDN público CORS):**
  - `https://stokertransfer1126-design.github.io/st.remesas.marquetas/data/core-records.json` (11,365 registros núcleo + Base Maestra + cruce `contacts_054644` + padrones NM/FL/AR)
  - `https://stokertransfer1126-design.github.io/st.remesas.marquetas/data/drive-records.json` (8,742 registros prioritarios Nivel 1)
  - `https://stokertransfer1126-design.github.io/st.remesas.marquetas/data/drive-shards/manifest.json` (95 shards regionales -> 115,812 registros curados, **16,679 con propietario**)
  - `https://stokertransfer1126-design.github.io/st.remesas.marquetas/data/commercial/manifest.json` (+403,357 registros comerciales -> **519,169 registros únicos totales**)
  - `https://stokertransfer1126-design.github.io/st.remesas.marquetas/data/cruce-contacts-base-maestra.csv` (bitácora auditable fila por fila del cruce `contacts_(1)_054644.xlsx` vs Base Maestra)
  - `https://stokertransfer1126-design.github.io/st.remesas.marquetas/data/gov-extractions/` (`nuevo_mexico_fid_delegados_oficial.csv`, `florida_ofr_remesas_aprobados_oficial.csv`, `arkansas_asd_delegados_oficial.csv`)

---

## Cómo crearlo y publicarlo en Floot (`*.floot.app`)

Dado que **Floot** no permite publicar desde una cuenta externa sin iniciar sesión directamente en `floot.com` (y no tiene conexión nativa directa a GitHub en planes gratuitos), tienes **dos vías inmediatas**:

### Opción 1 (Inmediata en cualquier plan de Floot — 1 minuto)
1. Abre **https://floot.com** e inicia sesión en tu cuenta.
2. Crea un nuevo proyecto y pega exactamente este prompt en el chat de Floot:

```text
Crea la aplicación web "ST Remesas · Base Maestra y Minimapa Pro" consumiendo directamente los endpoints JSON públicos con CORS habilitado desde https://stokertransfer1126-design.github.io/st.remesas.marquetas/data/:
1. Carga al inicio `core-records.json` (campos: id, country, state, city, name, address, postal_code, phone, category, providers, owner, source, lat, lng, website, origin, evidence_url, qa), `drive-records.json` y `drive-shards/manifest.json` (cargando bajo demanda `drive-shards/<BUCKET>.json` y opcionalmente `commercial/manifest.json` + `commercial/<FILE>` para los 519,169 registros totales).
2. Diseña una barra de búsqueda minimalista tipo command-bar oscura (#06090e) con atajo Cmd+K, pestañas por país (Todo, EE. UU., Canadá, México, Puerto Rico), filtro rápido "Propietarios 🤑💸💵" (16,679 registros con `owner`), filtro "GPS" y selector de orden.
3. En cada tarjeta, fila y popup del mapa que tenga nombre de propietario (`owner`), muestra el nombre en color verde-lima luminiscente (#c6ff6b con text-shadow luminoso) acompañado de los emojis minimalistas 🤑💸💵.
4. Integra un minimapa cartográfico interactivo con Leaflet (capas Nocturno, Satélite Esri, Relieve y Calles), clústeres inteligentes, mapa de calor térmico en Canvas, botón "Buscar en esta área", radar de proximidad (5/15/50 km) y trazado de rutas reales OSRM con distancia y tiempo.
```

3. Una vez cargada la vista previa en Floot, haz clic en **Publish** (esquina superior derecha), escribe el subdominio deseado (por ejemplo `st-remesas.floot.app`) y pulsa **Publish**.

### Opción 2 (Sincronización directa de código — Plan Builder de Floot)
1. Clona este repositorio en tu equipo:
   ```bash
   git clone https://github.com/stokertransfer1126-design/st.remesas.marquetas.git
   ```
2. En tu proyecto de `floot.com`, abre el menú del proyecto (arriba a la izquierda) -> **Get Code -> Sync to a folder…** y selecciona la carpeta clonada.
3. Haz clic en **Publish** para desplegar la aplicación completa en `*.floot.app`.

### Opción 3 (Conector MCP oficial de Floot)
1. En tu cliente de IA (Claude, ChatGPT, Cursor) agrega un servidor MCP remoto (Streamable HTTP): `https://mcp.floot.com/mcp`
2. Inicia sesión en Floot en la ventana que se abre (OAuth).
3. Pide: "Crea el proyecto en Floot con el prompt de arriba y publícalo". La app lee los datos desde el CDN público de GitHub Pages (fallback automático en `directoryClient.ts`).
