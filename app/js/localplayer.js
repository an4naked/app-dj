'use strict';
/* ADRmixer · reproductor de archivos locales con la misma interfaz que el reproductor de YouTube */
(function () {
  const ADR = window.ADR;
  class LocalPlayer {
    constructor(id) {
      this.id = id; this.s = -1; const a = this.a = new Audio(); a.preload = 'auto';
      a.addEventListener('playing', () => { this.s = 1; });
      a.addEventListener('pause', () => { if (!a.ended) this.s = 2; });
      a.addEventListener('ended', () => { this.s = 0; });
      a.addEventListener('loadeddata', () => { if (this.s !== 1) this.s = 5; });
      a.addEventListener('error', () => { this.s = -1; ADR.toast(`Deck ${id}: no se pudo reproducir el archivo`, 4000); });
      this.chain = new ADREngine.Chain({ deck: id, media: a, post: m => ADR.audio.handle(Object.assign({ __adr: 1, local: 1 }, m)) });
    }
    load(url) { this.a.src = url; this.a.load(); this.s = -1; }
    playVideo() { this.chain.resume(); this.a.play().catch(() => { /* */ }); }
    pauseVideo() { this.a.pause(); }
    seekTo(t) { try { this.a.currentTime = Math.max(0, t); } catch (e) { /* aún sin metadatos */ } }
    getCurrentTime() { return this.a.currentTime || 0; }
    getDuration() { return isFinite(this.a.duration) ? this.a.duration : 0; }
    getPlayerState() { return this.s; }
    setVolume() { /* el volumen lo gestiona la cadena de audio */ }
    setPlaybackRate(r) { this.a.playbackRate = r; }
    getPlaybackRate() { return this.a.playbackRate; }
    getVideoData() { return {}; }
  }
  ADR.LocalPlayer = LocalPlayer;
})();
