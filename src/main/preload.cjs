const {contextBridge, ipcRenderer} = require('electron')

contextBridge.exposeInMainWorld('desktop', {
  env: () => ipcRenderer.invoke('env'),
  listScreens: () => ipcRenderer.invoke('screen:list'),
  chooseScreen: choice => ipcRenderer.invoke('screen:choose', choice),
  setCallActive: active => ipcRenderer.invoke('call:active', active)
})
