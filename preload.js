// The only bridge between the page and Windows. The page never gets Node - just these calls.
const { contextBridge, ipcRenderer, webFrame } = require('electron');

contextBridge.exposeInMainWorld('desktop', {
  isDesktop: true,
  loadData: () => ipcRenderer.invoke('data:load'),
  saveData: (json) => ipcRenderer.invoke('data:save', json),
  dataPath: () => ipcRenderer.invoke('data:path'),
  setAutostart: (on) => ipcRenderer.invoke('app:set-autostart', on),
  isStore: () => ipcRenderer.invoke('app:is-store'),
  voiceTyping: () => ipcRenderer.invoke('app:voice-typing'),
  setShortcut: (acc) => ipcRenderer.invoke('app:set-shortcut', acc),
  setGlobalKeys: (id, accel) => ipcRenderer.invoke('keys:global', id, accel),
  pauseGlobalKeys: (on) => ipcRenderer.send('keys:pause', !!on),
  version: () => ipcRenderer.invoke('app:version'),
  updateReady: () => ipcRenderer.invoke('app:update-ready'),
  installUpdate: () => ipcRenderer.invoke('app:install-update'),
  // The update as one movement (renderer/js/updateshow.js, main.js "The update bridge").
  updatePrepare: (pack) => ipcRenderer.invoke('update:prepare', pack),
  updateGo: () => ipcRenderer.invoke('update:go'),
  updateWelcome: () => ipcRenderer.invoke('update:welcome'),
  bridgeDone: () => ipcRenderer.send('update:bridge-done'),
  pickFile: (filters) => ipcRenderer.invoke('app:pick-file', filters),
  saveBook: () => ipcRenderer.invoke('book:save-epub'),
  pickBookFile: () => ipcRenderer.invoke('book:pick-file'),
  pickImage: () => ipcRenderer.invoke('app:pick-image'),
  paste: () => ipcRenderer.send('app:paste'),
  notionBlocks: multi => ipcRenderer.invoke('notion:blocks', multi),
  pickMedia: () => ipcRenderer.invoke('app:pick-media'),
  deviceId: () => ipcRenderer.invoke('device:id'),
  helloAvailable: () => ipcRenderer.invoke('hello:available'),
  helloVerify: (msg) => ipcRenderer.invoke('hello:verify', msg),
  pickMediaMulti: () => ipcRenderer.invoke('app:pick-media-multi'),
  exportMedia: (uris) => ipcRenderer.invoke('app:export-media', uris),
  blockerConfig: (rules) => ipcRenderer.invoke('blocker:config', rules),
  blockerPrograms: () => ipcRenderer.invoke('blocker:programs'),
  translate: (text, to) => ipcRenderer.invoke('app:translate', text, to),
  saveMedia: (bytes, ext) => ipcRenderer.invoke('app:save-media', bytes, ext),
  r2Put: (url, bytes, type) => ipcRenderer.invoke('r2:put', url, bytes, type),
  dreamDownload: (url, idToken) => ipcRenderer.invoke('dream:download', url, idToken),
  chatDownload: (url, idToken) => ipcRenderer.invoke('chat:download', url, idToken),
  themeDownload: (url, idToken) => ipcRenderer.invoke('theme:download', url, idToken),
  profileDownload: (url, idToken) => ipcRenderer.invoke('profile:download', url, idToken),
  quietHours: on => ipcRenderer.invoke('focus:quiet', on),
  grayFilter: on => ipcRenderer.invoke('gray:filter', on),
  webImageSearch: (q, minSide) => ipcRenderer.invoke('web:image-search', q, minSide),
  webImageSave: (url) => ipcRenderer.invoke('web:image-save', url),
  webImageThumb: (urls) => ipcRenderer.invoke('web:image-thumb', urls),
  placeSearch: (q) => ipcRenderer.invoke('web:place-search', q),
  setTrayTitle: (title) => ipcRenderer.send('app:tray-title', title),
  setProgress: (p) => ipcRenderer.send('app:progress', p),
  setChrome: (bg, ink) => ipcRenderer.send('app:chrome', bg, ink),
  show: () => ipcRenderer.send('app:show'),
  setZoom: (factor) => webFrame.setZoomFactor(factor),
  snapshot: (op, json) => ipcRenderer.invoke('data:snapshot', op, json),
  openExternal: (url) => ipcRenderer.send('app:open-external', url),
  // Evolution's photo folder (main.js "Evolution"); names are always evo_<millis>.jpg
  evo: {
    list: () => ipcRenderer.invoke('evo:list'),
    save: (name, bytes, thumb) => ipcRenderer.invoke('evo:save', name, bytes, thumb),
    remove: (name) => ipcRenderer.invoke('evo:delete', name),
    read: (name) => ipcRenderer.invoke('evo:read', name),
    bytesUsed: () => ipcRenderer.invoke('evo:bytes'),
    exportAll: () => ipcRenderer.invoke('evo:export-all'),
    saveFilm: (bytes) => ipcRenderer.invoke('evo:save-film', bytes),
    download: (url, idToken) => ipcRenderer.invoke('evo:download', url, idToken)
  },
  googleSignIn: () => ipcRenderer.invoke('auth:google'),
  cancelSignIn: () => ipcRenderer.invoke('auth:cancel'),
  // The app window's side of the island (island-bridge.js)
  islandState: (snap) => ipcRenderer.send('island:state', snap),
  islandEnable: (on) => ipcRenderer.send('island:enable', !!on),
  onIslandCommand: (fn) => ipcRenderer.on('island:cmd', async (_e, id, name, arg) => {
    let out = null;
    try { out = await fn(name, arg); } catch (e) { out = { error: String(e && e.message || e) }; }
    ipcRenderer.send('island:reply', id, out);
  }),
  // The island window's own calls (island.js)
  island: {
    cmd: (name, arg) => ipcRenderer.invoke('island:cmd', name, arg),
    interactive: (on) => ipcRenderer.send('island:interactive', !!on),
    focus: () => ipcRenderer.send('island:focus'),
    release: () => ipcRenderer.send('island:release'),
    keys: (on) => ipcRenderer.send('island:keys', !!on),
    openApp: (page) => ipcRenderer.send('island:open-app', page),
    anchor: () => ipcRenderer.invoke('island:anchor'),
    dragStart: (cx, cy) => ipcRenderer.send('island:drag-start', cx, cy),
    dragEnd: () => ipcRenderer.invoke('island:drag-end'),
    settle: () => ipcRenderer.invoke('island:settle'),
    glass: (on) => ipcRenderer.send('island:glass', !!on),
    behindNow: () => ipcRenderer.send('island:behind-now'),
    on: (channel, fn) => {
      if (!['island:state', 'island:cursor', 'island:summon', 'island:key', 'island:behind'].includes(channel)) return;
      ipcRenderer.on(channel, (_e, ...args) => fn(...args));
    }
  },
  on: (channel, fn) => {
    if (!['navigate', 'quick-capture', 'resume', 'blocked', 'update-ready', 'update-busy', 'update-start'].includes(channel)) return;
    ipcRenderer.on(channel, (_e, ...args) => fn(...args));
  }
});
