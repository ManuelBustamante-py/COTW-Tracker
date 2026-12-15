# COTW Tracker · Goodnight Ranch

Mapa companion para **theHunter: Call of the Wild** (reserva Goodnight Ranch, Texas). Lee tu partida guardada y muestra **dónde está cada manada a cada hora**, con sus zonas para comer, beber y descansar, los trofeos de cada manada (incluidos los diamantes) y tu última posición. Funciona en el navegador, se puede instalar como app y permite **sesiones compartidas en vivo** para jugar en multijugador.

> Herramienta no oficial, sin relación con Expansive Worlds ni Avalanche Studios.

## Qué hace

- **Manadas por hora:** cada manada aparece en la zona exacta que le toca a la hora elegida. Si haces clic en una, ves su ficha con las coordenadas de cada zona del día y sus animales.
- **Área real de cada zona y zona siguiente:** cada zona se dibuja con su forma (casillas de 32 m, tal como las define el juego), no solo con su centro. La zona a la que irá cada manada en el tramo siguiente aparece en contorno punteado con una flecha, y la ficha y el reloj dicen cuánto falta para el cambio.
- **Trofeos:** muestra el mejor macho por especie, la distancia al diamante y cuántos diamantes hay en tu reserva.
- **Lectura automática** (Chrome y Edge): conectas una vez tu carpeta de partidas y la app la revisa cada pocos segundos. En **Brave** hay que activar antes `brave://flags/#file-system-access-api` (Enabled y reiniciar).
- **Reloj del juego:** pones la hora que ves en el juego (con el deslizador, al minuto, o escribiéndola exacta) y avanza sola a la velocidad del juego (1 hora = 15 minutos reales).
- **Overlay siempre encima** (Chrome y Edge): una ventana flotante con el mapa que queda encima del juego. El juego tiene que estar en modo ventana sin bordes.
- **Coordenadas:** usa la misma X/Z que el juego y que GamesOMG. Trae «Ir a coordenadas», medición de distancias y cuadrícula de 1 km. Con clic derecho (o pulsación larga) en cualquier punto del mapa copias sus coordenadas o navegas hacia él.
- **Navegar a un punto:** con clic derecho → «Navegar aquí», o con 🧭 en la ficha de una manada. El mapa traza una línea desde tu posición y un aviso (también en el overlay) da la distancia y el rumbo en grados, como la brújula del juego. Se actualiza cada vez que el juego guarda tu posición.
- **Llegan antes:** las manadas no esperan a la hora oficial para moverse a su zona siguiente. Con «Llegan antes» (1 h por defecto, ajustable) el mapa las muestra en la zona siguiente con esa anticipación.
- **Horarios comprobados con tu partida:** si cargas `found_need_zones_adf` (la lectura automática lo hace sola), la app compara la hora exacta de cada zona que descubriste en el juego con su horario y, si difiere, usa la del juego.
- **Reloj automático:** cada vez que el juego guarda tu posición también guarda la hora; la app ajusta el reloj a ella y sigue avanzando ×4 (se puede desactivar).
- **Manadas en camino y dónde cruzarlas:** entre una zona y la siguiente la manada no se teletransporta: sale con el tiempo justo para llegar a la hora prevista caminando en línea recta (ritmo ajustable: lento, normal o rápido). El mapa la dibuja en su posición estimada con una flecha hacia su destino, y la ficha da esa posición y el punto de su próximo trayecto más cercano a ti, con la hora a la que pasa por ahí.
- **Marcador en el mapa del juego** (Windows, opcional): `tools/marcador.bat` deja un programa pequeño escuchando F8. Copias un punto en la app, abres el mapa del juego y pulsas F8: el programa lee las coordenadas de la esquina inferior derecha del mapa (OCR de Windows) para calibrarse, mueve el mapa si hace falta y pone el marcador en ese punto, sin emitir pitidos. Ver «Marcador» más abajo.
- **Animales en vivo** (Windows, opcional): `tools/live_animals.bat` abre un panel local en `http://127.0.0.1:8765/` con un mapa interactivo, filtros y coordenadas precisas. En una sesión Supabase el anfitrión comparte los animales; cada invitado también puede ejecutar el lector para que los demás vean su posición en vivo bajo su nombre de cazador.
- **Cuándo llega la manada a donde estás:** si eliges una manada y estás en una de sus próximas zonas, la ficha dice cuánto falta en tiempo real para que llegue y a cuántos metros está ahora.
- **Sesiones compartidas** (Supabase): el anfitrión comparte un link, y todos ven sus manadas, la misma hora, la posición de cada jugador, sus marcas y el mapa de animales en vivo que publica el lector del anfitrión.
- **App instalable (PWA):** desde Chrome o Edge, con «Instalar app» en la barra de direcciones.

## Cómo se usa

1. **Carga tu partida.** Pulsa «Conectar carpeta de partidas» y elige:
   `Documentos\Avalanche Studios\COTW\Saves` (o `OneDrive\Documentos\...` si tus Documentos están en OneDrive).
   Si prefieres cargarlos a mano, los archivos son `animal_population_22` (manadas de Goodnight Ranch) y `playerinformation_adf` (tu posición).
2. **Elige la especie** y pon la hora del juego. Pulsa «⏱ Seguir la hora del juego» para que el reloj avance solo.
3. **Revisa las manadas:** los puntos con anillo dorado tienen un diamante. Haz clic en uno para ver su ficha y su recorrido.

**Cuándo se actualizan los datos:** el juego guarda tu posición a menudo, pero las manadas (`animal_population_22`) sobre todo al salir al menú. La app toma los cambios en cuanto el juego escribe los archivos.

**En multijugador cuentan las manadas del anfitrión,** no las tuyas. Usa una sesión compartida o carga el archivo del anfitrión.

## Marcador

Pone en el mapa del juego el punto que copiaste en la app.

1. Necesitas Python 3 (`py` o `python` en la consola). La primera vez, `tools/marcador.bat` crea `tools/.venv-marcador` e instala Pillow y el puente al OCR de Windows (`requirements-marcador.txt`).
2. Ejecuta `tools/marcador.bat` y deja la ventana abierta mientras juegas.
3. En la app copia un punto (📋 en la ficha, o clic derecho → «Copiar coordenadas»). En el juego abre el mapa y pulsa **F8**.

Opciones: `--tecla F9`, `--boton derecho` (si el juego pone el marcador con el otro botón), `--solo-mover` (no hace clic, solo deja el cursor sobre el punto: útil para la primera prueba). Ejemplo: `tools\marcador.bat --solo-mover`.

El programa solo actúa al pulsar la tecla: lee la pantalla y mueve el ratón. No lee la memoria del juego ni sus archivos.

## Animales en vivo

1. El anfitrión ejecuta una sola vez `tools/live_animals.bat` mientras el juego está abierto. El origen oficial `https://cotw-tracker.vercel.app` está permitido por defecto. Si usas otro dominio, agrégalo, por ejemplo: `tools\live_animals.bat --origin https://tu-app.example`. Si el lector ya estaba abierto, reinícialo para cargar la lista de orígenes actualizada.
2. Mantén abierta la consola y abre `http://127.0.0.1:8765/` para el panel local; `/api/live` entrega la lectura y `/api/follow` controla el seguimiento del portapapeles. En una sesión compartida, el anfitrión pulsa «Vista 2 · En vivo» y sus invitados ven esa misma lectura desde el link de sesión.
3. Filtra por especie o trofeo (animales con puntuación o potencial diamante), o busca por especie, ID, coordenada, peso o puntuación. El filtro «Criaturas abatidas» muestra los puntos rojos de todas las especies; «Actualizar» fuerza una lectura inmediata, además del sondeo automático cada 1,5 s. El lector combina la tabla activa con otros registros validados en la misma asignación de memoria, incluso fuera del tramo contiguo que se encontraba originalmente. El contador de Vista 2 representa registros detectados en memoria, no grupos de la partida. La Vista 1 muestra por separado las manadas y la suma de ejemplares guardados para que ambas cifras se puedan comparar sin confundirlas. Cada resultado muestra el peso en kg, la puntuación y la marca de diamante cuando alcanza el umbral de esa especie. El listado queda plegado hasta filtrar y muestra como máximo 100 resultados; el mapa mantiene todos los animales que coinciden.
   Selecciona un punto y copia sus coordenadas exactas. Para seguirlo sin mantener enfocada la pestaña, deja abierto `tools/live_animals.bat` y activa «Actualizar portapapeles cada 3 s»: el lector local escribe las coordenadas actuales del animal seleccionado, y puedes desactivar el control para detenerlo. El seguimiento también caduca tras 10 min sin contacto con la interfaz. Funciona con Vercel y no depende del permiso de portapapeles del navegador. Si el lector local no tiene ese ID de animal, el panel lo indicará.
   Tu posición aparece como un marcador coral independiente de los filtros, se puede centrar con ⌖ y muestra la distancia horizontal al animal seleccionado. Al seleccionar una manada en la Vista 1, la Vista 2 busca un ejemplar único que coincida por especie, peso y puntuación para mostrar su coordenada leída en memoria; si no hay una coincidencia única, conserva el rombo violeta como estimación de la ruta. El punto rojo se basa en el estado de abatido leído directamente de la memoria del juego. El mapa permite zoom y desplazamiento; los grupos numerados solo representan puntos cercanos, no manadas oficiales.
4. Con el mapa del juego abierto, ejecuta `tools/marcador.bat` y pulsa **F8** para colocar el marcador con las coordenadas que el lector mantiene en el portapapeles.

La app consulta el lector del anfitrión para transmitir los animales, y los lectores de invitados solo comparten la posición local de cada jugador mediante Supabase Realtime. El anfitrión usa el lector que ya ejecuta para el mapa; el BAT descargable de la sesión es solo para invitados y debe ejecutarse en sus propios PC. Ejecuta un solo lector por PC: ambos BAT usan el puerto 8765 y no deben iniciarse juntos en el mismo equipo. Al abrir la app publicada, permite el acceso de loopback para `https://cotw-tracker.vercel.app`: en Chrome/Brave 145+ activa **Apps en el dispositivo** (no basta **Red local**); recarga la página después. Los invitados no transmiten sus listas de animales. La vista del lector se actualiza cada 1,5 s; si se desconecta, el anfitrión comparte un estado vacío para retirar los marcadores antiguos.

La primera ejecución localiza la tabla de animales; después guarda una posición para arrancar más rápido. La posición del jugador solo se lee cuando el SHA-256 del ejecutable coincide con un build verificado; tras un parche no compatible, el panel indicará que no está disponible, sin recurrir a la posición guardada. El lector solo consulta memoria, no modifica procesos, partidas ni archivos del juego. Algunas regiones pueden tardar más al abrir la partida o tras cargar otra reserva. El origen oficial de Vercel ya está permitido; para que otra app publicada consulte el endpoint local, agrega su origen explícitamente, por ejemplo `tools\live_animals.bat --origin https://tu-app.example`.

## Desarrollo

```bash
npm install
cp .env.example .env   # opcional, para las sesiones compartidas
npm run dev            # http://localhost:5173
npm run build          # genera dist/
```

Estructura:

```
index.html            interfaz y estilos
vite.config.js        entradas de build para las vistas principal y en vivo
src/app.js            punto de entrada
src/main.js           mapa, manadas, reloj, trofeos y coordenadas
src/trophy_scores.js  umbrales de diamante compartidos por el mapa y el panel local
src/adf.js            lector del formato ADF del motor Apex (partidas del juego)
src/folder.js         lectura automática de la carpeta (File System Access API)
src/pip.js            overlay siempre encima (Document Picture-in-Picture)
src/session.js        sesiones compartidas (Supabase Realtime)
public/data/zones.json  zonas y áreas de Goodnight Ranch extraídas del juego
public/relief.jpg     mapa base: relieve, lagos y borde, generado con datos del juego
public/map.jpg        captura del mapa del juego
public/live_animals_guest.bat lanzador descargable para la posición en vivo de invitados
tools/                scripts en Python para regenerar los datos
tools/live_panel.html panel interactivo local para posiciones en vivo
tools/live_panel.js   mapa, filtros y copia de coordenadas del panel en vivo
src/live_movement.js seguimiento de caídas para marcar posibles presas abatidas
```

## Sesiones compartidas (Supabase)

Las sesiones usan **Supabase Realtime** (broadcast y presence). **No necesitan tablas ni la contraseña de la base de datos.**

Cada jugador escribe su nombre de cazador al entrar; ese texto es la etiqueta visible y no se compara automáticamente con el nombre del juego. El código de la sesión y el rol activo se guardan en el almacenamiento local del navegador y se restauran al recargar la misma app en ese navegador; «Salir» borra esa restauración. Esto no es una cuenta ni permite recuperar el rol desde otro navegador o dispositivo. El anfitrión mantiene abierto su único lector local, que publica animales y su posición. Cada invitado puede descargar el lector desde el botón de la sesión y ejecutarlo en su propio PC, donde está abierto el juego; no debe ejecutarlo en el mismo PC del anfitrión si este ya tiene el lector abierto. La primera ejecución descarga el paquete del repositorio e instala sus dependencias; el lector solo consulta la memoria del juego en modo lectura. Si no ejecuta el lector, puede usar «Estoy aquí» para poner su posición manualmente.

1. En Supabase, abre tu proyecto y entra en **Project Settings → API**. Copia la **Project URL** y la **publishable key** (o `anon`).
2. Ponlas en `.env` (local) y en las variables de entorno de Vercel:
   ```
   VITE_SUPABASE_URL=https://<tu-proyecto>.supabase.co
   VITE_SUPABASE_ANON_KEY=sb_publishable_...
   ```
3. En **Realtime → Settings**, deja permitido el acceso a canales públicos (es la opción por defecto).

La publishable key es pública: queda dentro de la página y no es un secreto. La contraseña de la base de datos **no se usa ni se debe subir** al repositorio.

## Despliegue gratis en Vercel

1. Importa el repositorio en [vercel.com](https://vercel.com) → **Add New → Project**.
2. Framework: **Vite** (se detecta solo). Build: `npm run build`. Output: `dist`.
3. Agrega las dos variables `VITE_SUPABASE_*` en **Settings → Environment Variables** y vuelve a desplegar.

También sirve Netlify o Cloudflare Pages con la misma configuración.

## Regenerar los datos tras un parche del juego

```bash
pip install numpy scipy pillow
python tools/cotw_extract.py --game "C:/Program Files (x86)/Steam/steamapps/common/theHunterCotW" --out public
```

El script lee los paquetes del juego (`archives_win64/*.tab/.arc`) y genera `public/data/zones.json` (las áreas de aparición y las zonas de comida, bebida y descanso de cada especie, más los ríos aproximados) y `public/relief.jpg`. Se probó con el parche 9.4 y reproduce exactamente los datos incluidos. Agrega `--skip-relief` para generar solo las zonas.

Los ríos reales no vienen como trazados en los archivos del juego. Se sacan de capturas de pantalla del mapa del juego (PNG, 1920×1080, con zoom, recorriendo la reserva): `python tools/rivers.py --captures CARPETA` alinea cada captura con los caminos del juego, arma un mosaico y traza el eje de cada río. Donde no hay capturas se mantienen los tramos aproximados. `cotw_extract.py` conserva los ríos al regenerar `zones.json`.

El mapa base sale de datos del juego (`tools/world.py`): el relieve del mapa de alturas, los caminos de `roads_texas.blo` (se guardan como vectores en `zones.json → roads`) y los lagos de `global_lakes.blo`, recortados con el agua azul de `public/map.jpg`. Requiere numpy, scipy y pillow.

### Cómo funciona por dentro

- La partida guarda cada manada con su área de aparición (`SpawnAreadId`), la lista ordenada de zonas que recorre en el día (`NeedZonePathGuids`) y sus animales (sexo, peso y puntaje).
- Los archivos del juego (`settings/hp_settings/hp_ai_textures/spawn_maps/reserve_22_<especie>.bmp_datac`) traen la ubicación de cada área y de cada zona. Las 894 manadas y sus 6.306 zonas de la partida de prueba coinciden al 100 %.
- El orden de las zonas sigue el horario de la especie desde las 00:00. Se comprobó con `found_need_zones_adf`, que guarda la hora y el tramo exactos de las zonas descubiertas.
- Las coordenadas X/Z son las del mundo del juego. La posición sobre la imagen está calibrada con los lagos y ríos del mapa (margen de unos 70 m).

### Limitaciones

- **Posición en vivo de los animales:** `live_animals.bat` solo está disponible en Windows y puede dejar de funcionar tras un parche del juego. Muestra registros validados de la tabla y de otras zonas de su asignación de memoria; no garantiza encontrar entidades que el juego ya retiró de memoria o que estén en otra estructura. Las posiciones sin coincidencia exacta con un ejemplar guardado siguen usando la ruta estimada de la partida.
- **Pelaje y Gran Uno:** la partida no los indica, así que la app no los muestra.
- **Hora del juego:** el juego la guarda solo cuando escribe tu posición; entre guardados la app la estima a ×4. Si no coincide con la del juego, escríbela tú.
- **Atajos de teclado globales:** una página web no puede registrarlos; el marcador (`tools/marcador.py`) es un programa aparte por eso.
- **Posición en camino:** es una estimación (línea recta y ritmo constante). Si la ves desviada, ajusta «Ritmo en ruta» y «Llegan antes».
- **Otras reservas:** por ahora solo Goodnight Ranch. Las demás se pueden agregar con el mismo método (otro `reserve_N` y su calibración).
