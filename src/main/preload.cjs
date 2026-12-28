const {contextBridge, ipcRenderer} = require('electron')

contextBridge.exposeInMainWorld('desktop', {
  env: () => ipcRenderer.invoke('env'),
  listScreens: () => ipcRenderer.invoke('screen:list'),
  chooseScreen: choice => ipcRenderer.invoke('screen:choose', choice),
  onUpdate: handler => ipcRenderer.on('update:ready', (_event, version) => handler(version)),
  installUpdate: () => ipcRenderer.invoke('update:install'),
  setCallActive: active => ipcRenderer.invoke('call:active', active)
})
