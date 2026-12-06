# WebDJ

Mezclador DJ con vídeos de YouTube y controladores MIDI, empaquetado como aplicación de escritorio para Windows (Electron).

## Descargar
Ve a **Releases** y descarga `WebDJ-Setup-<versión>.exe`.

## Publicar una versión nueva
Crea una etiqueta (por ejemplo `v1.0.0`) o un Release nuevo con esa etiqueta. GitHub Actions compila el instalador en Windows y lo adjunta al Release automáticamente. También puedes lanzarlo a mano desde la pestaña **Actions → Build Windows installer → Run workflow** y descargar el `.exe` como artefacto.

## Desarrollo
    npm install
    npm start

## Compilar el instalador en local (Windows)
    npm run dist
El resultado queda en `dist/`.
