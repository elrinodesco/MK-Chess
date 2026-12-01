# Voluntarios: ayudar a entrenar desde el navegador

Cualquiera puede ayudar abriendo **https://elrinodesco.github.io/MK-Chess/ayudar.html** y tocando
"Empezar a ayudar". No hace falta cuenta ni instalar nada.

## Cómo funciona

1. La página baja los pesos actuales del motor (`weights.txt`) y su versión (`data/elo.json`).
2. Juega partidas de entrenamiento en el navegador (WebAssembly), igual que las máquinas de
   GitHub: 5000 nodos por jugada, apertura al azar según una semilla.
3. Cada tanto manda un lote de partidas al receptor (un Cloudflare Worker con una base D1,
   código en `cloudflare/worker.js`).
4. En cada ronda, el entrenamiento (`entrenar.yml`, paso "Sumar las partidas de los voluntarios")
   baja los lotes nuevos y los **verifica**: vuelve a jugar 2 partidas al azar de cada lote con el
   programa nativo. Una partida queda totalmente determinada por (pesos, semilla, nodos), así que tiene
   que salir idéntica, posición por posición. Si alguna no coincide, se descarta el lote entero.
   También se descartan los lotes de una versión vieja del motor y las partidas repetidas.
5. Las partidas aceptadas se suman a las del entrenamiento y se cuentan aparte en
   `data/elo.json` (`partidas_voluntarios_total`).

`scripts/prueba_voluntario.js` (corre en "Pruebas") comprueba que el navegador y el programa nativo
juegan exactamente las mismas partidas, y que la verificación rechaza un lote alterado.

## Poner el receptor en Cloudflare (una sola vez)

Es gratis y no pide tarjeta. Los nombres de los menús pueden cambiar un poco.

1. Crear una cuenta en https://dash.cloudflare.com/sign-up y confirmar el mail.
2. Menú **Storage & databases → D1 SQL database → Create database**. Nombre: `mkchess`. Crear.
3. Menú **Workers & Pages → Create → Start with Hello World** (o "Create Worker").
   Nombre: `mkchess-voluntarios`. **Deploy**.
4. **Edit code**: borrar todo, pegar el contenido de
   https://raw.githubusercontent.com/elrinodesco/MK-Chess/main/cloudflare/worker.js y tocar **Deploy**.
5. En el worker: **Bindings → Add binding → D1 database**. Variable name: `DB`. Base: `mkchess`. Guardar.
6. Copiar la dirección del worker (algo como `https://mkchess-voluntarios.TU-USUARIO.workers.dev`)
   y ponerla en `site/voluntarios.json` → `"servidor"`.

Para revisar que anda: abrir `<dirección>/estado` tiene que mostrar `{"partidas_24h":0,...}`.

## Límites (plan gratis de Cloudflare)

- 100.000 escrituras por día en D1: cada lote es una escritura, alcanza para miles de voluntarios.
- Los lotes se borran solos a los 3 días.
- El entrenamiento toma hasta 100 lotes por ronda.
