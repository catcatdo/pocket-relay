const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('pocketRelay', {
  onImport(callback) {
    if (typeof callback !== 'function') throw new TypeError('An import callback is required');
    const listener = (_event, payload) => {
      if (typeof payload?.text === 'string' && typeof payload?.name === 'string') {
        callback({ text: payload.text, name: payload.name });
      }
    };
    ipcRenderer.on('pocket:deliver-import', listener);
    ipcRenderer.send('pocket:ready-for-import');
    return () => ipcRenderer.removeListener('pocket:deliver-import', listener);
  }
});
