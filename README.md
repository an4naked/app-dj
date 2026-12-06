# ADRmixer

Mezclador DJ para Windows con vídeos de YouTube, controladores MIDI y playlists de YouTube Music (Electron).

## Descargar
En **Releases** descarga `ADRmixer-Setup-<versión>.exe`.

## Publicar una versión
Crea una etiqueta `v2.0.0` (o un Release con esa etiqueta): GitHub Actions compila el instalador en Windows y lo adjunta.
También puedes lanzar **Actions → Build ADRmixer installer → Run workflow** y bajar el `.exe` como artefacto.

## Desarrollo
    npm install
    npm start

## Compilar en local (Windows)
    npm run dist

## Estructura
- `main.js` proceso principal (servidor local fijo, permisos, IPC, inyección del puente de audio)
- `providers.js` inicio de sesión OAuth (PKCE) y lectura de playlists de YouTube; tokens cifrados con DPAPI
- `audio-bridge.js` cadena Web Audio (EQ, filtro, salidas, auriculares) que se inyecta en el reproductor
- `app/` interfaz (decks, mixer, biblioteca, MIDI, ajustes, temas y editor de disposición)
