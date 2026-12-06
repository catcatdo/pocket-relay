const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('pocketRelay', {
  capturePlatform: process.platform,
  getHermesShare: () => ipcRenderer.invoke('pocket:hermes-status'),
  shareWithHermes: messages => ipcRenderer.invoke('pocket:hermes-share', messages),
  revokeHermesShare: () => ipcRenderer.invoke('pocket:hermes-revoke'),
  getCaptureState: () => ipcRenderer.invoke('pocket:capture-state'),
  setCaptureEnabled: enabled => ipcRenderer.invoke('pocket:enable-capture', enabled === true),
  onImport(callback) {
    if (typeof callback !== 'function') throw new TypeError('An import callback is required');
    const listener = (_event, payload) => {
      if (typeof payload?.text === 'string' && typeof payload?.name === 'string') {
        callback({ text: payload.text, name: payload.name, sourceId: payload.sourceId,
          kind: payload.kind, partial: payload.partial === true, background: payload.background === true });
      }
    };
    ipcRenderer.on('pocket:deliver-import', listener);
    ipcRenderer.send('pocket:ready-for-import');
    return () => ipcRenderer.removeListener('pocket:deliver-import', listener);
  }
});
