const {contextBridge, ipcRenderer} = require('electron')

const on = channel => handler => ipcRenderer.on(channel, (_event, value) => handler(value))

contextBridge.exposeInMainWorld('desktop', {
  env: () => ipcRenderer.invoke('env'),
  loadProfile: () => ipcRenderer.invoke('profile:load'),
  saveProfile: profile => ipcRenderer.invoke('profile:save', profile),
  setBackground: change => ipcRenderer.invoke('background:set', change),
  notify: notice => ipcRenderer.invoke('notify', notice),
  onOpenTalk: on('talk:open'),
  onHidden: on('window:hidden'),
  onAwake: on('computer:awake'),
  listScreens: () => ipcRenderer.invoke('screen:list'),
  chooseScreen: choice => ipcRenderer.invoke('screen:choose', choice),
  onUpdate: on('update:ready'),
  installUpdate: () => ipcRenderer.invoke('update:install'),
  setCallActive: active => ipcRenderer.invoke('call:active', active)
})
