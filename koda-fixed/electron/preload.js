import { contextBridge, ipcRenderer } from 'electron'

contextBridge.exposeInMainWorld('koda', {
  // Startup
  init: () => ipcRenderer.invoke('koda:init'),

  // Chat
  send: (text) => ipcRenderer.invoke('koda:send', { text }),

  // Slash commands
  slash: (cmd, arg) => ipcRenderer.invoke('koda:slash', { cmd, arg }),

  // Tool confirmation response (user clicked allow/deny)
  confirmResponse: (id, approved) =>
    ipcRenderer.invoke('koda:confirm-response', { id, approved }),

  // Exit / autodream
  exit: () => ipcRenderer.invoke('koda:exit'),

  // Event listeners (main → renderer)
  on: (channel, fn) => {
    const allowed = ['system', 'tool:confirm', 'app:closing']
    if (allowed.includes(channel)) {
      ipcRenderer.on(channel, (_e, ...args) => fn(...args))
    }
  },
  off: (channel, fn) => ipcRenderer.removeListener(channel, fn),
})
