# Gladys Möbius Angoulême

[English](README.md) · [Français](README.fr.md) · [Deutsch](README.de.md) · **Español**

[![Licencia: Apache-2.0](https://img.shields.io/badge/licencia-Apache--2.0-blue.svg)](LICENSE)
[![Última versión](https://img.shields.io/github/v/release/William-De71/gladys-mobius-angouleme?sort=semver)](https://github.com/William-De71/gladys-mobius-angouleme/releases)
[![CI](https://img.shields.io/github/actions/workflow/status/William-De71/gladys-mobius-angouleme/release.yml?branch=main&label=CI)](https://github.com/William-De71/gladys-mobius-angouleme/actions/workflows/release.yml)
[![Gladys](https://img.shields.io/badge/Gladys-%E2%89%A5%205.3.0-2f6fb5)](https://gladysassistant.com)

![Möbius Angoulême para Gladys Assistant](cover.jpg)

Integración externa de [Gladys Assistant](https://gladysassistant.com) para la **red Möbius**, los autobuses de Grand Angoulême explotados por la STGA (los BHNS A y B, las líneas 1 a 10, las lanzaderas, las líneas periurbanas, escolares y Studibus): las próximas salidas en tus paradas, corregidas en tiempo real, con su retraso, los servicios suprimidos y las paradas no servidas, con escenas y un widget de panel. Lee los datos abiertos oficiales de Möbius (GTFS y GTFS-RT, [transport.data.gouv.fr](https://transport.data.gouv.fr/datasets/horaires-theoriques-et-temps-reel-reseau-mobius)), sin cuenta que crear.

Documentación de usuario: [English](docs/en.md) · [Français](docs/fr.md) · [Deutsch](docs/de.md) · [Español](docs/es.md).

> Integración comunitaria, no afiliada ni respaldada por la STGA ni Grand Angoulême.

## Funciones

- **Un dispositivo por parada seguida** (tres en el formulario, hasta 10 más con el botón **Añadir una parada**), escrita por su nombre o un identificador de andén, y filtrada por **línea** y **dirección**: próxima salida, espera de las dos próximas salidas, retraso de la próxima.
- **Tiempo real**: la hora estimada y el retraso que Möbius da para aproximadamente la próxima hora, el horario teórico si no (indicado como tal), los servicios suprimidos y las paradas no servidas (desvíos); un autobús que ya ha pasado deja de anunciarse. Las previsiones claramente erróneas (servicio congelado, más de 10 min de adelanto) se descartan.
- **2 disparadores de escena**, **1 acción de escena** y **1 widget de panel** (abajo).
- **Una sola petición para todas las paradas seguidas**: el tiempo real de toda la red cada minuto por defecto (30 s a 5 min, cada 10 min de noche cuando nada se anuncia), el horario una vez al día, releído solo si cambió (guardado en `/data`).
- Botones de configuración: probar la conexión, buscar una parada (identificadores de andenes, líneas), añadir / quitar / listar paradas, diagnóstico.
- Cuatro idiomas en todas partes: inglés, francés, alemán, español.
- Sin avisos de tráfico: Möbius no publica avisos en sus datos abiertos (siguen en stga.fr); los desvíos se ven igualmente como paradas no servidas. El transporte a demanda (líneas TAD01 a TAD11, con reserva) no se ofrece.

## Funcionamiento

![Arquitectura: Gladys dialoga con el contenedor de la integración, que lee los datos abiertos de Möbius en internet (ilustración)](docs/assets/architecture.svg)

```mermaid
flowchart LR
  G[Gladys Assistant] <-->|REST /api/integration/v1/* + WebSocket| I[gladys-mobius-angouleme container]
  I -->|HTTPS| A[data.gouv.fr → static.data.gouv.fr<br/>GTFS zip]
  I -->|HTTPS| R[proxy.transport.data.gouv.fr<br/>trip updates]
  I --- D[(/data<br/>timetable zip, lines, stops, events seen)]
```

Al arrancar, la integración descarga el horario de la temporada (el zip GTFS, 1,6 MB, por su enlace estable en data.gouv.fr) y lo guarda en `/data`. Los días siguientes lo vuelve a pedir con `If-Modified-Since`: no se descarga nada mientras no cambie. Lee las líneas (`routes.txt`, en el orden de la red: los BHNS A y B, las líneas 1 a 10, las lanzaderas NAU, N1 y N2, las líneas 20 a 32, las escolares, los Studibus) y agrupa los andenes de un mismo nombre en un mismo lugar en una parada (`stops.txt`: «Angoulême Gare SNCF» reúne los andenes de ambos sentidos). Después resuelve lo que has escrito: «A» o «BHNS A» es la línea A (cuyo identificador de ruta es «174»), «gare sncf» la parada Angoulême Gare SNCF, «20119» la parada de ese andén. Del zip extrae las salidas de las paradas seguidas durante ocho días (`stop_times.txt` se descomprime como flujo y se lee línea a línea; las paradas con reserva del transporte a demanda se descartan). Con su propio temporizador, lee las actualizaciones de viajes de toda la red (una petición sea cual sea el número de paradas) y corrige cada salida de su viaje con la estimación del andén. Möbius envía los servicios de aproximadamente la próxima hora con una hora estimada y un retraso para cada andén, y las paradas no servidas (desvío, servicio acortado); una previsión congelada o una estimación adelantada más de 10 minutos se descarta y se mantiene el último retraso real. Cada lectura se compara con la anterior para lanzar los disparadores de escena.

```mermaid
sequenceDiagram
  participant U as User
  participant G as Gladys
  participant I as Integration
  participant A as Open data of Möbius
  I->>A: GTFS zip (once a day, If-Modified-Since)
  I->>G: discovered devices (stops)
  U->>G: creates "Möbius Angoulême Gare SNCF (A → La Couronne Gallands)"
  G->>I: device-created
  loop every minute
    I->>A: trip updates (whole network)
    A-->>I: GTFS-RT feed
    I->>G: states (next departure, waits, delay)
    I->>G: scene events (leaving soon, cancelled)
  end
  G->>I: widget-get / scene action
  I-->>G: content from the last reading (read again if older than 90 s)
```

### Transporte

Solo cloud (`"transports": ["cloud"]`): el catálogo muestra la insignia cloud. La integración solo contacta `data.gouv.fr` (horario) y `proxy.transport.data.gouv.fr` (tiempo real). No hay acceso local, así que no hay botón «Preferir la conexión local».

## Dispositivos y funciones

| Dispositivo       | Función                      | Categoría / tipo       | Valores                                                |
| ----------------- | ---------------------------- | ---------------------- | ------------------------------------------------------ |
| Möbius \<parada\> | Próximo paso                 | `text` / `text`        | «A → Ruelle Cité Scolaire · 3 min (+1 min de retraso)» |
| Möbius \<parada\> | Espera, espera del siguiente | `duration` / `integer` | 0 … 180 min                                            |
| Möbius \<parada\> | Retraso del próximo paso     | `duration` / `integer` | 0 … 120 min                                            |

Sin salida en las tres próximas horas, la parada da la primera salida de la mañana, con su día («A → Ruelle Cité Scolaire · mañana 05:40 (teórico)»); el retraso solo se publica para una salida seguida en tiempo real.

## Disparadores, acciones y widget

![El widget de las próximas salidas de una parada (ilustración generada, no una captura de pantalla)](docs/assets/widgets.es.png)

**Disparadores de escena** (una vez por transición; la primera lectura sirve de referencia y no dispara nada):

- **Salida en breve**: una salida de una parada seguida sale dentro de 2, 3, 5, 10, 15 o 20 minutos, sobre su estimación en tiempo real. Filtros: parada, minutos.
- **Salida suprimida**: un servicio de la próxima hora en una parada seguida se suprime o no la sirve. Filtro: parada.

**Acción de escena**: **próximas salidas** de una parada (línea, destino, espera, hora, tiempo real o no, retraso, la siguiente, una frase).

**Widget**: **Salidas en Angoulême** (una parada seguida, varias en una lista, o cualquier parada escrita en los ajustes).

Ejemplos:

- Cuando **el A hacia La Couronne sale de Angoulême Gare SNCF dentro de 10 minutos** → encender en verde la lámpara de la entrada.
- Cuando **se suprime una salida de tu parada** (por un desvío, por ejemplo) → enviar `{{triggerEvent.data.summary}}` a tu teléfono.
- Cada día laborable a las 7:30 → **leer las próximas salidas** de tu parada y hacer que el altavoz de la cocina diga el `summary`.

## Requisitos

- Gladys Assistant **5.3.0** o posterior (widgets y disparadores de escena de las integraciones externas, palabras clave y países del catálogo de Gladys 5.3). Las instancias más antiguas no pueden instalar la integración.
- Nada más: los datos abiertos de Möbius no piden cuenta.

## Instalación

- **Desde la tienda** de Gladys (Integraciones → Integraciones externas), en un clic, una vez indexada.
- **Desde la URL del repositorio**: `https://github.com/William-De71/gladys-mobius-angouleme`.
- **Modo desarrollador**: construye la imagen en local (`docker build -t gladys-mobius-angouleme .`) e instálala desde Gladys.

## Configuración

| Campo                   | Descripción                                                                                                             |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Parada (1 a 3)          | Un nombre tal como aparece en la parada («Angoulême Hôtel de Ville», «Gambetta») o un identificador de andén («20119»). |
| Línea                   | «A», «B», «1», «N1», «S1». Vacío: todas las líneas de la parada.                                                        |
| Dirección               | Palabras del destino: «Ruelle», «La Couronne \| Soyaux». Vacío: ambos.                                                  |
| Lectura del tiempo real | 30 s, 1 min (por defecto), 2 min o 5 min.                                                                               |
| Idioma de los textos    | Nombres de los dispositivos, resúmenes y salidas de las escenas.                                                        |

Botones: **Probar la conexión**, **Buscar una parada** (identificadores de andenes y líneas de cada parada encontrada), **Añadir una parada**, **Quitar una parada**, **Listar las paradas** (las paradas además de las tres del formulario, guardadas en la configuración de Gladys) y **Diagnóstico** (escribe las paradas, el horario guardado, las últimas salidas, errores y peticiones en la pestaña Registros).

## Uso

1. Escribe de una a tres paradas — más con **Añadir una parada** — (con su línea y su dirección si quieres) y guarda.
2. En la pestaña **Descubrir**, crea los dispositivos «Möbius …».
3. Añade el widget **Salidas en Angoulême** a un panel y construye escenas con los disparadores de arriba.

## Desarrollo

```bash
npm install
npm test                       # node --test, nunca toca la red
npm run lint && npm run format:check
npx github:GladysAssistant/integration-store . --skip-image-check
scripts/build-cover.sh         # cover.jpg desde docs/assets/cover.svg
docs/illustrations/render.sh   # docs/assets/widgets.<lang>.png
node .github/scripts/release.mjs next
```

En local, el SDK lee `GLADYS_HOST_API_URL`, `GLADYS_INTEGRATION_TOKEN` y `GLADYS_INTEGRATION_SELECTOR`; `MOBIUS_GTFS_URL` y `MOBIUS_TRIP_UPDATES_URL` dirigen la integración hacia otras fuentes (un simulador); `DEBUG=gladys-integration-sdk` muestra los registros del SDK y comprueba cada contenido de widget. Las pruebas usan datos abiertos reales de Möbius, reducidos (`test/fixtures/`, ODbL 1.0): el zip lo construye y los flujos los codifica `test/helpers/fixtures.js`. Las reglas del proyecto están en [CLAUDE.md](CLAUDE.md).

## Proceso de release

![Pipeline de release (ilustración)](docs/assets/release-pipeline.svg)

Cada fusión en `main` lanza la CI y luego calcula la versión según los [Conventional Commits](https://www.conventionalcommits.org/) desde la última etiqueta: `feat` → menor, `fix` / `perf` → parche, `!` o `BREAKING CHANGE` → mayor (una menor antes de 1.0.0); `docs`, `chore`, `ci`, `test`, `style`, `refactor`, `build` solos no publican nada. Se genera la sección del changelog, se sube la etiqueta, se construye la imagen multiarquitectura, luego `main` recibe el commit de release, se crea la GitHub Release y un último job comprueba la imagen pública, el validador de la tienda y el topic.

- El título del pull request se convierte en el commit squash y luego en la línea del changelog: escríbelo en inglés, para el usuario (`pr-title.yml` lo comprueba). No edites nunca `CHANGELOG.md` a mano.
- La 1.0.0 es una decisión: Actions → Release → Run workflow con `release-as: 1.0.0`. `dry-run` muestra la versión y las notas sin publicar nada.
- **Rama protegida**: unos rulesets exigen una pull request en `main` y bloquean las etiquetas `v*`; solo pasan el mantenedor y las deploy keys. La publicación hace push con la deploy key del entorno `release` (secreto `RELEASE_DEPLOY_KEY`, solo `main`): una ejecución lanzada desde otra rama nunca la obtiene. `build.yml` y `github-release.yml` no arrancan con una etiqueta: la publicación los llama, o lánzelos a mano (Actions → Run workflow, con `version` para la imagen) para terminar una publicación.
- Tras la primera release, haz público el paquete `ghcr.io` (Package settings → Change visibility); si no, Gladys no puede descargarlo.

## Solución de problemas

Consulta [docs/es.md](docs/es.md#solución-de-problemas). Informa de los problemas con las versiones de Gladys y de la integración, la parada afectada y las líneas del botón **Diagnóstico**.

## Contribuir

Issues y pull requests bienvenidos. Ejecuta `npm run format:check && npm run lint && npm test` antes de abrir un pull request, y mantén sin cambios todos los identificadores externos y claves guardadas (ver [CLAUDE.md](CLAUDE.md)).

## Seguridad

Consulta [SECURITY.md](SECURITY.md): informa de las vulnerabilidades en privado. La integración no necesita ningún secreto: solo lee datos abiertos públicos, y se ejecuta en solo lectura, con un usuario sin privilegios de root, en su contenedor.

## Capturas por venir

Las imágenes de arriba son ilustraciones, no capturas de pantalla. Las capturas reales irán en `docs/assets/screenshots/` (PNG, 1280 × 800): `configuration.png`, `discovery.png`, `device.png`, `scene.png`.

## Licencia

[Licencia Apache 2.0](LICENSE) — ver también [NOTICE](NOTICE). El horario y el tiempo real son datos abiertos de Möbius (STGA, Grand Angoulême) bajo la [Open Database License (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/1-0/): los widgets muestran la fuente y la hora de cada lectura, y el extracto reducido de `test/fixtures/` sigue bajo la ODbL. Gracias a la documentación y al SDK de Gladys, y a la STGA y a Grand Angoulême por publicar estos datos en tiempo real.
