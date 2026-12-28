const {contextBridge, ipcRenderer, webFrame, webUtils} = require('electron')

const on = channel => handler => ipcRenderer.on(channel, (_event, value) => handler(value))

const call = channel => (...args) => ipcRenderer.invoke(channel, ...args)

contextBridge.exposeInMainWorld('desktop', {
  env: () => ipcRenderer.invoke('env'),
  loadProfile: () => ipcRenderer.invoke('profile:load'),
  saveProfile: profile => ipcRenderer.invoke('profile:save', profile),
  files: {
    append: call('files:append'),
    read: call('files:read'),
    count: call('files:count'),
    remove: call('files:remove'),
    list: call('files:list'),
    save: call('files:save')
  },
  shares: {
    // Takes the file itself, not a path, so only files the user has picked can ever be offered.
    add: (id, file) => ipcRenderer.invoke('shares:add', id, webUtils.getPathForFile(file)),
    stop: call('shares:stop'),
    ready: call('shares:ready'),
    read: call('shares:read'),
    begin: call('shares:begin'),
    write: call('shares:write'),
    finish: call('shares:finish'),
    forget: call('shares:forget'),
    show: call('shares:show'),
    folder: call('shares:folder'),
    chooseFolder: call('shares:chooseFolder')
  },
  backup: {status: call('backup:status'), choose: call('backup:choose'), write: call('backup:write')},
  hotkeys: {set: call('hotkeys:set'), capture: call('hotkeys:capture'), cancel: call('hotkeys:cancel')},
  onHotkey: on('hotkey'),
  watch: {start: call('watch:start'), browser: call('watch:browser'), folder: call('watch:folder'), open: call('watch:open')},
  onWatchMessage: on('watch:message'),
  onWatchStatus: on('watch:status'),
  setTor: call('tor:set'),
  onTor: on('tor:status'),
  setBackground: change => ipcRenderer.invoke('background:set', change),
  zoom: percent => webFrame.setZoomFactor(percent / 100),
  notify: notice => ipcRenderer.invoke('notify', notice),
  onOpenTalk: on('talk:open'),
  onHidden: on('window:hidden'),
  onAwake: on('computer:awake'),
  listScreens: () => ipcRenderer.invoke('screen:list'),
  chooseScreen: choice => ipcRenderer.invoke('screen:choose', choice),
  onUpdate: on('update:status'),
  checkUpdate: call('update:check'),
  installUpdate: () => ipcRenderer.invoke('update:install'),
  setCallActive: active => ipcRenderer.invoke('call:active', active)
})
