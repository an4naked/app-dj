'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const inv = (ch, ...a) => ipcRenderer.invoke(ch, ...a);

contextBridge.exposeInMainWorld('adrDesktop', {
  version: () => inv('app:version'),
  openExternal: url => inv('app:openExternal', url),
  audioAdvanced: on => inv('audio:advanced', !!on),
  connect: {
    status: () => inv('connect:status'),
    login: (provider, creds) => inv('connect:login', provider, creds),
    logout: provider => inv('connect:logout', provider),
    playlists: provider => inv('connect:playlists', provider),
    tracks: (provider, id) => inv('connect:tracks', provider, id),
    search: q => inv('connect:search', q)
  }
});
