const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("ai", {
  call: (action, data) => ipcRenderer.invoke(`ai:${action}`, data),
  onDelta: callback => ipcRenderer.on("ai:delta", (_event, text) => callback(text)),
  onStep: callback => ipcRenderer.on("ai:step", (_event, name) => callback(name)),
  onConfirm: callback => ipcRenderer.on("ai:confirm", (_event, text) => callback(text))
});
