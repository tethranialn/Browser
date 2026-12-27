const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("ai", {
  call: (action, data) => ipcRenderer.invoke(`ai:${action}`, data),
  onConfirm: callback => ipcRenderer.on("ai:confirm", (_event, text) => callback(text))
});
