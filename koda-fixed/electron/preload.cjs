'use strict'
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('koda', {
  init: () => ipcRenderer.invoke('koda:init'),
  send: (text) => ipcRenderer.invoke('koda:send', { text }),
  slash: (cmd, arg) => ipcRenderer.invoke('koda:slash', { cmd, arg }),
  confirmResponse: (id, approved) =>
    ipcRenderer.invoke('koda:confirm-response', { id, approved }),
  exit: () => ipcRenderer.invoke('koda:exit'),
  on: (channel, fn) => {
    const allowed = ['system', 'tool:confirm', 'app:closing']
    if (allowed.includes(channel)) {
      ipcRenderer.on(channel, (_e, ...args) => fn(...args))
    }
  },
  off: (channel, fn) => ipcRenderer.removeListener(channel, fn),
})
