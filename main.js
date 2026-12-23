// Make Yourself for Windows - the main process.
//
// It owns everything that has to outlive the window: the tray icon, start-with-Windows, the
// single-instance lock, and the data file. The window itself is only a view - closing it hides
// it to the tray (like Claude or Discord), so reminders and a running Focus timer keep going.
const { app, BrowserWindow, Tray, Menu, ipcMain, nativeImage, shell, dialog, globalShortcut, powerMonitor } = require('electron');
const path = require('path');
const fs = require('fs');

const APP_ID = 'com.makeyourself.desktop';
const DATA_FILE = () => path.join(app.getPath('userData'), 'make-yourself-data.json');
const HIDDEN_ARG = '--hidden';
// The Microsoft Store (MSIX) copy. Windows gives it its own identity, runs its start-up through the
// package's StartupTask (build/appx-extensions.xml) and updates it itself.
const STORE = !!process.windowsStore;

let win = null;
let tray = null;
let quitting = false;
let trayTitle = '';

// Development only: MY_USERDATA points the app at a throwaway data folder, and MY_SHOTS makes
// it photograph every page into that folder and quit - how the UI is checked without a person.
// The installed copy takes no scripts from outside: MY_SHOTS runs "js:" steps inside the signed-in
// page, and a debugging port hands that same page to any program on the machine.
if (app.isPackaged) {
  delete process.env.MY_SHOTS;
  delete process.env.MY_ISLAND;
  if (app.commandLine.hasSwitch('remote-debugging-port') || app.commandLine.hasSwitch('remote-debugging-pipe')) app.exit(0);
}
// The app speaks English (as the phone is locked to it): Chromium's own pieces - date fields, the
// spelling menu - otherwise followed Windows and showed "dd.mm.rrrr" on a Polish laptop.
app.commandLine.appendSwitch('lang', 'en-GB');
if (process.env.MY_USERDATA) app.setPath('userData', process.env.MY_USERDATA);
// The development copy (npm start) keeps its own data folder, "Make Yourself DEV": its own data
// file, sign-in and single-instance lock, so it runs next to the installed app and a test never
// writes into the real streaks.
else if (!app.isPackaged) app.setPath('userData', path.join(app.getPath('appData'), 'Make Yourself DEV'));

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => showWindow());
}

// The development copy (electron.exe, whose icon is Electron's atom) gets its own id. Sharing the
// installed app's id made Windows group both under one taskbar button and remember the atom for it.
// The Store package already has an id from its manifest; overriding it breaks its notifications.
if (!STORE) app.setAppUserModelId(app.isPackaged ? APP_ID : APP_ID + '.dev');

// media://<name> serves the user's photos and recordings from userData/media to the page.
require('electron').protocol.registerSchemesAsPrivileged([
  { scheme: 'media', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }
]);

// ---------- Data file ----------
// One JSON document, written atomically (temp file + rename) so a crash or power cut mid-write
// can never leave half a file. A copy of the previous version is kept as .bak.
// WITH THE APP LOCK ON, THE FILE IS SEALED. A password on the window means little while the
// journal sits next to it as readable text, so once a lock password is set the data file and its
// snapshots are written through Windows' own data protection (safeStorage = DPAPI, the key is the
// Windows account). Another Windows user, or someone holding a copy of the folder, reads nothing.
// Without a lock the file stays plain JSON, as before - it can be copied to another machine.
// Photos and recordings in media/ are not sealed.
const SEALED = Buffer.from('MYSEALED1:');
function seal(json) {
  const { safeStorage } = require('electron');
  let locked = false;
  try { locked = !!(JSON.parse(json).lock || {}).hash; } catch (_) { /* written as it is */ }
  if (!locked || !safeStorage.isEncryptionAvailable()) return Buffer.from(json, 'utf8');
  return Buffer.concat([SEALED, safeStorage.encryptString(json)]);
}
function unseal(buf) {
  if (buf.length < SEALED.length || !buf.subarray(0, SEALED.length).equals(SEALED)) return buf.toString('utf8');
  return require('electron').safeStorage.decryptString(buf.subarray(SEALED.length));
}

function readData() {
  for (const file of [DATA_FILE(), DATA_FILE() + '.bak']) {
    try {
      if (fs.existsSync(file)) return JSON.parse(unseal(fs.readFileSync(file)));
    } catch (e) {
      console.error('Could not read', file, e.message);
      // A file this Windows account cannot open must not be overwritten by an empty start.
      try { if (!fs.existsSync(file + '.unreadable')) fs.copyFileSync(file, file + '.unreadable'); } catch (_) { /* nothing to keep */ }
    }
  }
  return null;
}

function writeData(json) {
  const file = DATA_FILE();
  const tmp = file + '.tmp';
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(tmp, seal(json));
  if (fs.existsSync(file)) fs.copyFileSync(file, file + '.bak');
  fs.renameSync(tmp, file);
}

// ---------- Window ----------
function createWindow(startHidden) {
  // Start large: most of the screen, so the app is not a small box in the middle.
  const work = require('electron').screen.getPrimaryDisplay().workAreaSize;
  // Right after "Update now" the new version opens exactly where the old one was, under the
  // update's bridge window (see "The update bridge").
  const was = readBridgeState() && bridgeAfter.bounds;
  win = new BrowserWindow({
    ...(was ? { x: was.x, y: was.y } : {}),
    width: was ? was.width : Math.max(1100, Math.min(1760, Math.round(work.width * 0.86))),
    height: was ? was.height : Math.max(720, Math.min(1100, Math.round(work.height * 0.9))),
    minWidth: 900,
    minHeight: 640,
    show: false,
    backgroundColor: '#000000',
    title: 'Make Yourself',
    accentColor: '#000000',   // Windows' own 1 px grey edge, painted like the ground
    icon: path.join(__dirname, 'build', app.isPackaged ? 'icon.ico' : 'icon-dev.ico'),
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#000000', symbolColor: '#ffffff', height: 36 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: true
    }
  });
  win.removeMenu();
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  // Show at once (black window, the page paints into it) - waiting for ready-to-show made a
  // double-click on the icon look like nothing happened for seconds.
  // After "Update now" it opens see-through under the update's bridge window, and becomes solid
  // when its page shows the bridge's picture (update:bridge-done): Windows' own opening animation
  // (a grey sheet) is never seen over the bridge.
  if (was) win.setOpacity(0);
  if (!startHidden) win.show();

  win.on('close', (e) => {
    if (!quitting && settings().closeToTray !== false) {
      e.preventDefault();
      win.hide();
    }
  });

  // Never full screen. A video's full-screen button or F11 turned the app into a game-style full-screen
  // window (2026-11-12, owner): the taskbar would not come up and other programs could not be opened over
  // it. The app always stays an ordinary window.
  win.on('enter-full-screen', () => win.setFullScreen(false));
  win.webContents.on('enter-html-full-screen', () => {
    win.webContents.executeJavaScript('document.fullscreenElement && document.exitFullscreen()').catch(() => {});
    win.setFullScreen(false);
  });
  win.webContents.on('before-input-event', (e, input) => { if (input.type === 'keyDown' && input.key === 'F11') e.preventDefault(); });
  // A maximized window with a hidden title bar covers the whole screen, taskbar edge included, so an
  // auto-hide taskbar never slides up when the pointer hits the bottom (owner 2026-11-12: same as a
  // full-screen game). Maximize becomes "fill the work area, 3 px short at the bottom".
  // Not only on the maximize event: Snap, Win+Up, a double-click on the title bar, a restore after
  // sleep or a display change can all leave the window exactly as tall as the monitor, and Windows
  // then treats it as a full-screen program (taskbar will not come up, a program started from the
  // Start menu is pushed behind it). So ANY time the window is as tall as the whole monitor, it is
  // cut to the monitor minus 3 px at the bottom (the edge an auto-hide taskbar needs).
  let fitting = false, fitTimer = 0;
  const fitWindow = () => {
    if (fitting || !win || win.isDestroyed() || win.isMinimized() || win.isFullScreen() || !win.isVisible()) return;
    const { screen } = require('electron');
    const disp = screen.getDisplayMatching(win.getBounds());
    const d = disp.bounds, wa = disp.workArea;
    const b = win.getBounds();
    const covers = b.y + b.height >= d.y + d.height - 1 && b.height >= d.height - 1;   // as tall as the monitor, bottom edge included
    if (!win.isMaximized() && !covers) return;
    const x = win.isMaximized() ? wa.x : b.x, w = win.isMaximized() ? wa.width : b.width;
    fitting = true;
    if (win.isMaximized()) win.unmaximize();
    win.setBounds({ x, y: wa.y, width: w, height: Math.min(wa.height, d.height) - 3 });
    setTimeout(() => { fitting = false; }, 300);
  };
  const fitSoon = () => { clearTimeout(fitTimer); fitTimer = setTimeout(fitWindow, 60); };
  for (const ev of ['maximize', 'resize', 'restore', 'show', 'moved']) win.on(ev, fitSoon);
  require('electron').screen.on('display-metrics-changed', fitSoon);
  setTimeout(fitWindow, 1500);

  // Links open in the real browser, never inside the app window - and only web and mail links:
  // handing Windows any other scheme (ms-msdt:, search-ms:, file:...) from page content is how
  // a crafted link in synced text could start a program.
  const safeLink = url => /^(https:\/\/|mailto:)/i.test(url);
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (safeLink(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  // The window only ever shows the app's own pages - never another file on the disk.
  const own = require('url').pathToFileURL(path.join(__dirname, 'renderer')).href + '/';
  win.webContents.on('will-navigate', (e, url) => {
    if (url.startsWith(own)) return;
    e.preventDefault();
    if (safeLink(url)) shell.openExternal(url);
  });
}

function showWindow() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  // Windows refuses focus to a background process; a brief top-most flip brings it forward.
  win.setAlwaysOnTop(true);
  win.focus();
  win.moveTop();
  topFlipUntil = Date.now() + 400;
  setTimeout(dropTopMost, 150);
  setTimeout(dropTopMost, 600);
}
// The flip above once left the main window stuck top-most (seen 2026-11-16: Claude and the
// auto-hide taskbar could not come up over the app). Whenever the flip is over and the window is
// still top-most, take it off. Also checked every second from the island poll's sibling timer.
let topFlipUntil = 0;
function dropTopMost() {
  if (!win || win.isDestroyed() || Date.now() < topFlipUntil) return;
  try { if (win.isAlwaysOnTop()) win.setAlwaysOnTop(false); } catch (_) { /* gone */ }
}
setInterval(dropTopMost, 1000);

// ---------- Tray ----------
function createTray() {
  tray = new Tray(nativeImage.createFromPath(path.join(__dirname, 'build', 'tray-32.png')).resize({ width: 16, height: 16 }));
  tray.setToolTip('Make Yourself');
  tray.on('click', () => (win.isVisible() && win.isFocused() ? win.hide() : showWindow()));
  refreshTrayMenu();
}

function refreshTrayMenu() {
  if (!tray) return;
  const go = (page) => () => { showWindow(); win.webContents.send('navigate', page); };
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: trayTitle || 'Make Yourself', enabled: false },
    { type: 'separator' },
    { label: 'Open', click: showWindow },
    { label: 'Dashboard', click: go('dashboard') },
    { label: 'Tasks', click: go('tasks') },
    { label: 'Focus', click: go('focus') },
    { label: 'Quick note', click: () => { showWindow(); win.webContents.send('quick-capture'); } },
    { type: 'separator' },
    ...(updateReady ? [{ label: `Restart to update (${updateReady})`, click: installUpdate }, { type: 'separator' }] : []),
    { label: 'Quit Make Yourself', click: () => { quitting = true; app.quit(); } }
  ]));
}

// ---------- Settings kept by the main process ----------
let cachedSettings = null;
function settings() {
  if (!cachedSettings) {
    const data = readData();
    cachedSettings = (data && data.prefs) || {};
  }
  return cachedSettings;
}

function applyAutostart(enabled) {
  if (!app.isPackaged) return; // a dev run must not register electron.exe to start with Windows
  // The Store copy starts through its StartupTask, which only the user may switch, in Windows.
  if (STORE) return;
  app.setLoginItemSettings({ openAtLogin: !!enabled, args: [HIDDEN_ARG] });
}

let quickAccel = null;
/** True when Windows gave us the keys (false = another program holds them). '' = none. */
function registerQuickCapture(accelerator) {
  if (quickAccel) { try { globalShortcut.unregister(quickAccel); } catch (_) { /* gone */ } quickAccel = null; }
  if (!accelerator) return true;
  try {
    if (!globalShortcut.register(accelerator, () => { showWindow(); win.webContents.send('quick-capture'); })) return false;
    quickAccel = accelerator;
    return true;
  } catch (e) {
    console.error('Shortcut failed', accelerator, e.message);
    return false;
  }
}

// ---------- IPC ----------
// ---------- THE ISLAND ----------
// A pill at the top middle of the screen that stays over every other program (the browser,
// anything). It is its own transparent window; everything outside the drawn pill lets clicks
// through (setIgnoreMouseEvents), and only while the pointer is over the island does it take the
// mouse. The main process watches the pointer (every 40 ms, cheap) because the island has to
// grow as the pointer COMES CLOSE, before it is over the window at all.
// The island owns no data - its commands go to the app window (island-bridge.js) and back.
const ISLAND_W = 1200, ISLAND_H = 680;
let island = null, islandPoll = 0, islandInteractive = false, islandWanted = false;
const islandCalls = new Map();
let islandSeq = 0;

// WHERE IT SITS. The island can live on any edge or corner of the screen: prefs.islandAnchor is
// "<l|c|r>-<t|m|b>" (default c-t, the top middle). The window goes to that part of the screen and
// the pill inside it hugs the same edge (island.css [data-ax] / [data-ay]), so it always opens
// AWAY from the edge it sits on. Moved by dragging the pill - see island:drag-* below.
const ANCHORS = ['l-t', 'c-t', 'r-t', 'l-m', 'r-m', 'l-b', 'c-b', 'r-b'];
function islandAnchor() { const a = settings().islandAnchor; return ANCHORS.includes(a) ? a : 'c-t'; }
function islandBounds(anchor = islandAnchor()) {
  const { screen } = require('electron');
  const d = screen.getPrimaryDisplay();
  const wa = d.workArea;
  const [ax, ay] = anchor.split('-');
  const x = ax === 'l' ? wa.x : ax === 'r' ? wa.x + wa.width - ISLAND_W : Math.round(wa.x + (wa.width - ISLAND_W) / 2);
  // top: the very top of the screen (as before); bottom: just above the taskbar
  const y = ay === 't' ? d.bounds.y : ay === 'b' ? wa.y + wa.height - ISLAND_H : Math.round(wa.y + (wa.height - ISLAND_H) / 2);
  return { x, y, width: ISLAND_W, height: ISLAND_H };
}

function createIsland() {
  if (island) return;
  island = new BrowserWindow({
    ...islandBounds(),
    frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false,
    resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
    skipTaskbar: true, alwaysOnTop: true, show: false, focusable: false, title: 'Make Yourself Island',
    ...(process.platform === 'darwin' ? { type: 'panel', enableLargerThanScreen: true, roundedCorners: false } : {}),   // Mac: a panel floats over every app without taking focus
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false }
  });
  island.setAlwaysOnTop(true, 'screen-saver');
  island.setVisibleOnAllWorkspaces(true, process.platform === 'darwin' ? { visibleOnFullScreen: true, skipTransformProcessType: true } : undefined);
  // NO { forward: true }. On Windows forwarding installs a system-wide low-level mouse hook on
  // this process's main thread: every move of the pointer, in every program, waits for this
  // thread - so a screen capture or anything else that held it froze the pointer and dropped its
  // moves (2026-10-24). The poll below already tells the island where the pointer is.
  island.setIgnoreMouseEvents(true);
  island.removeMenu();
  island.loadFile(path.join(__dirname, 'renderer', 'island.html'));
  // The island never leaves its own page and never opens windows.
  island.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  island.webContents.on('will-navigate', e => e.preventDefault());
  island.once('ready-to-show', () => island.showInactive());
  island.on('blur', () => { if (island && !island.isDestroyed()) island.setFocusable(false); });
  island.on('closed', () => { island = null; clearInterval(islandPoll); });
  const { screen } = require('electron');
  const place = () => island && island.setBounds(islandBounds());
  screen.on('display-metrics-changed', place);
  screen.on('display-added', place);
  screen.on('display-removed', place);
  let last = '';
  islandPoll = setInterval(() => {
    if (!island || island.isDestroyed()) return;
    // Safety net: an island that is not being used must never hold the foreground or the keyboard,
    // or no other program can come up in front of it.
    if (!islandInteractive && (island.isFocused() || island.isFocusable())) { try { if (island.isFocused()) island.blur(); island.setFocusable(false); } catch (_) { /* gone */ } }
    const p = screen.getCursorScreenPoint();
    const b = island.getBounds();
    const msg = `${p.x - b.x},${p.y - b.y}`;
    if (msg === last) return;
    last = msg;
    // Only worth sending while the pointer is anywhere near the top middle.
    const near = p.y - b.y < ISLAND_H + 260 && p.x > b.x - 400 && p.x < b.x + b.width + 400;
    if (near) island.webContents.send('island:cursor', p.x - b.x, p.y - b.y);
    else island.webContents.send('island:cursor', 9999, 9999);
    // The picture behind the glass is NOT taken here any more. "near" above is most of the screen,
    // so every time the pointer crossed its edge (a line ~940 px down, through the middle of the
    // app) a whole-screen capture ran and the Windows pointer hitched right there (2026-10-26).
    // island.js asks for it itself, only when the pointer is really at the pill.
  }, 40);
}

// The island never takes the foreground by itself (focusable:false = WS_EX_NOACTIVATE), so a program
// being launched - Chrome, anything - always comes up in front. It becomes focusable only while a
// field needs the caret, and gives that up the moment it loses focus.
function islandTakeFocus() { if (!island || island.isDestroyed()) return; island.setFocusable(true); island.focus(); }

function destroyIsland() { islandKeys(false); if (island) { island.destroy(); island = null; clearInterval(islandPoll); } }

ipcMain.on('island:enable', (_e, on) => {
  if (on === islandWanted && (on ? island : !island)) return;
  islandWanted = on;
  if (process.env.MY_SHOTS && !process.env.MY_ISLAND) return; // screenshot runs keep the desktop clean
  if (on) createIsland(); else destroyIsland();
});
ipcMain.on('island:state', (_e, snap) => { if (island && !island.isDestroyed()) island.webContents.send('island:state', snap); });
// ---------- the island as Liquid Glass: what is behind it, out of focus ----------
// A window cannot blur the programs under it, so the island is shown them: a small picture of the
// part of the screen it covers, which its page draws blurred inside its own outline (island.js
// "behind"). ONE picture, taken when the island opens - never on a timer: every screen capture
// makes Windows redraw the pointer, and two a second (1.0.42) made the pointer stutter over the
// whole laptop. The island itself is kept out of that picture - and so out of every screenshot and
// recording - by content protection; that is the price, and it is paid only while the app's style
// is Liquid Glass.
let behindOn = false, behindBusy = false;
async function sendBehind() {
  if (!island || island.isDestroyed() || !behindOn || behindBusy) return;
  behindBusy = true;
  try {
    const { screen, desktopCapturer } = require('electron');
    const b = island.getBounds(), disp = screen.getDisplayMatching(b);
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: Math.round(disp.bounds.width / 4), height: Math.round(disp.bounds.height / 4) } });
    const src = sources.find(x => String(x.display_id) === String(disp.id)) || sources[0];
    if (!src || !island || island.isDestroyed()) return;
    const size = src.thumbnail.getSize();
    const fx = size.width / disp.bounds.width, fy = size.height / disp.bounds.height;
    const x = Math.max(0, Math.round((b.x - disp.bounds.x) * fx)), y = Math.max(0, Math.round((b.y - disp.bounds.y) * fy));
    const w = Math.min(size.width - x, Math.round(b.width * fx)), h = Math.min(size.height - y, Math.round(b.height * fy));
    if (w < 2 || h < 2) return;
    const part = src.thumbnail.crop({ x, y, width: w, height: h });
    const ps = part.getSize();
    island.webContents.send('island:behind', { w: ps.width, h: ps.height, bgra: part.toBitmap() });
  } catch (_) { /* no picture this time - the island keeps the last one */ } finally { behindBusy = false; }
}
ipcMain.on('island:glass', (_e, on) => {
  if (!island || island.isDestroyed()) return;
  behindOn = !!on;
  island.setContentProtection(behindOn);
});
ipcMain.on('island:behind-now', () => sendBehind());
ipcMain.on('island:interactive', (_e, on) => {
  if (!island || on === islandInteractive) return;
  islandInteractive = on;
  island.setIgnoreMouseEvents(!on);   // never forward - see createIsland
});
ipcMain.on('island:focus', () => islandTakeFocus());
// MOVING IT. island.js starts a drag when the pill (or the open panel's top line) is pressed and
// pulled: from then on this process carries the window with the cursor, so the pill stays under
// the pointer wherever it goes. On release the nearest edge or corner is chosen from where the
// cursor is, and the island is told where the window is and where it is going; it then lets the
// pill spring from the spot it was dropped into its new place.
let islandDrag = null;
ipcMain.handle('island:anchor', () => islandAnchor());
ipcMain.on('island:drag-start', (_e, cx, cy) => {
  if (!island || islandDrag) return;
  const { screen } = require('electron');
  const started = Date.now();
  let lx = null, ly = null;
  const follow = () => {
    if (!island || island.isDestroyed()) return;
    // a drag that never ended (the release got lost) must not carry the window for ever
    if (Date.now() - started > 60000) { clearInterval(islandDrag); islandDrag = null; island.setBounds(islandBounds()); return; }
    const p = screen.getCursorScreenPoint();
    const x = Math.round(p.x - cx), y = Math.round(p.y - cy);
    if (x === lx && y === ly) return;                 // the pointer has not moved: leave the window alone
    lx = x; ly = y;
    island.setPosition(x, y);
  };
  follow();
  islandDrag = setInterval(follow, 16);
});
ipcMain.handle('island:drag-end', () => {
  if (!island) return null;
  clearInterval(islandDrag); islandDrag = null;
  const { screen } = require('electron');
  const p = screen.getCursorScreenPoint();
  const wa = screen.getPrimaryDisplay().workArea;
  const fx = (p.x - wa.x) / wa.width, fy = (p.y - wa.y) / wa.height;
  const ax = fx < 0.33 ? 'l' : fx > 0.67 ? 'r' : 'c';
  let ay = fy < 0.33 ? 't' : fy > 0.67 ? 'b' : 'm';
  if (ax === 'c' && ay === 'm') ay = fy < 0.5 ? 't' : 'b';       // not in the middle of the screen
  const anchor = `${ax}-${ay}`;
  const from = island.getBounds(), to = islandBounds(anchor);
  settings().islandAnchor = anchor;                                 // the app window saves it for good (island-bridge setAnchor)
  return { anchor, from: { x: from.x, y: from.y }, to: { x: to.x, y: to.y } };
});
ipcMain.handle('island:settle', () => { if (island) island.setBounds(islandBounds()); return true; });
// The island's letters, for the whole of Windows - but ONLY while it is open (and nobody is typing
// in it). Registered on open, released on close, so a closed island never steals a key from Chrome.
const ISLAND_KEYS = ['T', 'F', 'I', 'W', 'V', 'D', 'Escape'];
let islandKeysOn = false;
function islandKeys(on) {
  on = !!on && !!island;
  if (on === islandKeysOn) return;
  islandKeysOn = on;
  for (const k of ISLAND_KEYS) {
    try {
      if (on) globalShortcut.register(k, () => { if (!island) return; if ('TIW'.includes(k)) islandTakeFocus(); island.webContents.send('island:key', k); });
      else globalShortcut.unregister(k);
    } catch (_) { /* a key another program holds - the rest still work */ }
  }
}
ipcMain.on('island:keys', (_e, on) => {
  islandKeys(on);
  if (process.env.MY_SHOTS && island) island.webContents.executeJavaScript(`console.warn('KEYS registered=${globalShortcut.isRegistered('F')}')`).catch(() => {});
});
ipcMain.on('island:release', () => { if (island && island.isFocused()) island.blur(); if (island && !island.isDestroyed()) island.setFocusable(false); });
ipcMain.on('island:open-app', (_e, page) => { showWindow(); if (page) win.webContents.send('navigate', page); });
// island -> app window -> island: every command the island sends is answered by the app.
ipcMain.handle('island:cmd', (_e, name, arg) => new Promise((resolve) => {
  if (!win || win.isDestroyed()) return resolve(null);
  const id = ++islandSeq;
  const timer = setTimeout(() => { islandCalls.delete(id); resolve(null); }, 150000);
  islandCalls.set(id, (out) => { clearTimeout(timer); resolve(out); });
  win.webContents.send('island:cmd', id, name, arg);
}));
ipcMain.on('island:reply', (_e, id, out) => { const fn = islandCalls.get(id); if (fn) { islandCalls.delete(id); fn(out); } });

let islandAccel = null;
function registerIslandShortcut(accelerator) {
  if (islandAccel) { try { globalShortcut.unregister(islandAccel); } catch (_) { /* gone */ } islandAccel = null; }
  if (!accelerator) return true;
  try {
    // NOT focused here: its letters are global shortcuts, and taking the foreground from the program
    // in front (a full-screen browser) makes Windows bring the taskbar up. It takes the keyboard only
    // when a field needs the caret (island:focus, or T / I / W below).
    if (globalShortcut.register(accelerator, () => { if (!island) return; island.webContents.send('island:summon'); })) islandAccel = accelerator;
  } catch (e) { console.error('Island shortcut failed', accelerator, e.message); }
  return islandAccel === accelerator;
}

// ---------- the two Windows-wide shortcuts, as he set them (renderer/js/shortcuts.js) ----------
const GLOBAL_KEYS = { island: registerIslandShortcut, quickNote: registerQuickCapture };
const globalWanted = { island: 'Control+Q', quickNote: 'Control+Shift+M' };
// New keys for one of them: taken only if Windows hands them over; otherwise the old keys come back.
ipcMain.handle('keys:global', (_e, id, accel) => {
  const reg = GLOBAL_KEYS[id];
  if (!reg || typeof accel !== 'string') return false;
  if (reg(accel)) { globalWanted[id] = accel; return true; }
  reg(globalWanted[id]);
  return false;
});
// While he is recording new keys in Settings, the Windows-wide ones let go - pressing Ctrl+Q there
// must record Ctrl+Q, not open the island.
ipcMain.on('keys:pause', (_e, on) => {
  for (const [id, reg] of Object.entries(GLOBAL_KEYS)) reg(on ? '' : globalWanted[id]);
});

ipcMain.handle('data:load', () => readData());
ipcMain.handle('data:save', (_e, json) => {
  writeData(json);
  try { cachedSettings = JSON.parse(json).prefs || {}; } catch (_) { /* keep the old copy */ }
  return true;
});
ipcMain.handle('data:path', () => DATA_FILE());
ipcMain.handle('app:set-autostart', (_e, on) => {
  if (STORE) { shell.openExternal('ms-settings:startupapps'); return false; }
  applyAutostart(on);
  return true;
});
ipcMain.handle('app:is-store', () => STORE);
// Windows voice typing (Win + H) for the field that has the caret - the laptop's free dictation, as
// the phone opens Google's speech sheet. Electron cannot press the Windows key itself, so a short
// PowerShell does it through user32 keybd_event.
ipcMain.handle('app:voice-typing', () => {
  if (process.platform !== 'win32') return false;
  const ps = `Add-Type -Name K -Namespace W -MemberDefinition '[DllImport("user32.dll")] public static extern void keybd_event(byte v, byte s, uint f, System.UIntPtr e);'; ` +
    '[W.K]::keybd_event(0x5B,0,0,[UIntPtr]::Zero); [W.K]::keybd_event(0x48,0,0,[UIntPtr]::Zero); ' +
    '[W.K]::keybd_event(0x48,0,2,[UIntPtr]::Zero); [W.K]::keybd_event(0x5B,0,2,[UIntPtr]::Zero)';
  require('child_process').execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', ps], { windowsHide: true }, () => {});
  return true;
});
ipcMain.handle('app:set-shortcut', (_e, acc) => registerQuickCapture(acc));
ipcMain.handle('app:version', () => app.getVersion());
ipcMain.handle('app:pick-file', async (_e, filters) => {
  const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters });
  if (r.canceled || !r.filePaths[0]) return null;
  return { path: r.filePaths[0], text: unseal(fs.readFileSync(r.filePaths[0])) };
});
// Daedalus "Paste from Notion": a real paste into the page, so its paste event can read Notion's blocks.
ipcMain.handle('notion:blocks', (_e, multi) => {
  try { const n = require('./notion-local'); return n.notionBlocks(multi, n.defaultDb(app.getPath('appData'))); } catch (_) { return null; }
});
ipcMain.on('app:paste', e => { try { e.sender.paste(); } catch (_) { /* window gone */ } });
ipcMain.handle('app:pick-image', async () => {
  const r = await dialog.showOpenDialog(win, {
    properties: ['openFile'],
    filters: [{ name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif'] }]
  });
  if (r.canceled || !r.filePaths[0]) return null;
  return saveMedia(fs.readFileSync(r.filePaths[0]), path.extname(r.filePaths[0]));
});
// Double-click translation in the readers (renderer/js/pages/five/wordtr.js). null = no answer.
ipcMain.handle('app:translate', async (_e, text, to) => {
  if (typeof text !== 'string' || !/^[a-z]{2}$/.test(to)) return null;
  try {
    const r = await fetch(`https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=${to}&dt=t&q=${encodeURIComponent(text.slice(0, 450))}`, { signal: AbortSignal.timeout(8000) });
    const j = await r.json();
    return j[0].map(part => part[0]).join('') || null;
  } catch (_) { return null; }
});
ipcMain.handle('app:save-media', (_e, bytes, ext) => saveMedia(Buffer.from(bytes), ext));

// ---------- Pictures from the internet (Daedalus covers and image blocks) ----------
// The phone's WebImageSearch, same source and same reasons: Openverse answers without an API key
// (nothing secret shipped inside the app), every result is openly licensed, adult material is
// filtered unless asked for (this app never asks), and at most 20 per anonymous request.
// The chosen picture is DOWNLOADED into the app's media folder - a page must look like itself
// offline and after the host reorganises.
const OPENVERSE = 'https://api.openverse.org/v1/images/';
// Wikimedia asks every program to name itself with a way to reach it (and limits the ones that do not).
const UA = 'MakeYourself/1.0 (Windows; personal discipline app; https://makeyourself.app)';
// Only what Chromium can paint: a 10K TIFF or an SVG map came back as an empty tile and an empty cover.
const SHOWABLE = /\.(jpe?g|png|webp)$/i;
// A small copy for the grid. Openverse's own /thumb/ answers 424 for Wikimedia pictures (2026-10),
// so the preview comes from Wikimedia's thumbnail server at a size it keeps ready (500 px).
function previewOf(r) {
  const u = String(r.url || '');
  const wm = u.match(/^(https:\/\/upload\.wikimedia\.org\/wikipedia\/[^/]+\/)([0-9a-f]\/[0-9a-f]{2}\/)([^/?#]+)$/);
  if (wm) return `${wm[1]}thumb/${wm[2]}${wm[3]}/500px-${wm[3]}`;
  if (/staticflickr\.com\//.test(u)) return u.replace(/(_[a-z])?\.(jpe?g|png)$/i, '_n.$2');
  return r.thumbnail;
}
const ADULT = ['nude', 'naked', 'nudity', 'sex', 'porn', 'erotic', 'topless', 'genital', 'penis', 'vagina', 'breast'];
async function commonsSearch(words, least) {
  const { net } = require('electron');
  const q = `${words} filetype:bitmap filew:>${least - 1} ${ADULT.map(w => '-' + w).join(' ')}`;
  const res = await net.fetch('https://commons.wikimedia.org/w/api.php?action=query&format=json&formatversion=2&generator=search&gsrnamespace=6&gsrlimit=40'
    + `&gsrsearch=${encodeURIComponent(q)}&prop=imageinfo&iiprop=url%7Cmime%7Csize%7Cextmetadata&iiextmetadatafilter=Artist%7CLicenseShortName&iiurlwidth=500`,
    { headers: { 'User-Agent': UA, Accept: 'application/json' } });
  if (!res.ok) return [];
  const strip = s => String(s || '').replace(/<[^>]*>/g, '').trim();
  return (((await res.json()).query || {}).pages || [])
    .sort((a, b) => a.index - b.index)
    .filter(p => !ADULT.some(w => p.title.toLowerCase().includes(w)))
    .map(p => {
      const i = (p.imageinfo || [])[0] || {}, m = i.extmetadata || {};
      const lic = strip(m.LicenseShortName?.value);
      return {
        id: 'wm' + p.pageid, url: i.url, thumbnail: i.thumburl, width: i.width, height: i.height,
        title: p.title.replace(/^File:/, '').replace(/\.[^.]+$/, ''), creator: strip(m.Artist?.value).slice(0, 60),
        license: lic.replace(/^CC /i, ''), mime: i.mime
      };
    })
    .filter(r => r.url && /^image\/(jpeg|png|webp)$/.test(r.mime));
}
ipcMain.handle('web:image-search', async (_e, query, minSide) => {
  // The long side a picture must have: 3840 (4K) unless the sheet asks for Full HD.
  const least = [1920, 3840].includes(minSide) ? minSide : 3840;
  const q = String(query || '').trim();
  if (!q) return { images: [] };
  const { net } = require('electron');
  try {
    // "4k wallpaper bali" found nothing: Openverse matches the words against titles and tags, and
    // hardly any photo is tagged "4k". Words about SIZE are taken out of the query and asked for
    // as what they mean - large pictures only, widest first.
    const words = q.replace(/\b(4k|8k|5k|2k|uhd|qhd|hd|full ?hd|1080p|2160p|4320p|hi-?res|high ?res(olution)?|hq|wallpapers?|tapet[ay]|background|desktop)\b/gi, ' ').replace(/\s+/g, ' ').trim() || 'landscape';
    // Openverse cannot be asked for "at least 3840 wide" - only for "large" - so several pages
    // of large pictures are read and the ones that really are that big are kept. The first page
    // failing is an error; a later page that is not there is simply the end of the results.
    const ask = async (extra, first = false) => {
      const res = await net.fetch(`${OPENVERSE}?q=${encodeURIComponent(words)}&page_size=20${extra}`, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
      if (!res.ok) { if (first) throw Object.assign(new Error('status'), { status: res.status }); return []; }
      return (await res.json()).results || [];
    };
    const big = r => Math.max(r.width || 0, r.height || 0) >= least;
    let results, failed = null;
    try {
      results = (await Promise.all([ask('&size=large&aspect_ratio=wide', true), ask('&size=large&aspect_ratio=wide&page=2')])).flat();
      if (results.filter(big).length < 12) results = results.concat((await Promise.all([ask('&size=large&aspect_ratio=wide&page=3'), ask('&size=large')])).flat());
    } catch (e) {
      failed = e.status === 429 ? 'Too many searches for now. Try again in a minute.' : e.status ? 'Search is not answering right now.' : 'No connection - check the internet and try again.';
      results = [];
    }
    results = results.filter(big);
    // Openverse answered 504 or nothing at all on 2026-10-27 - the search was dead. Wikimedia
    // Commons is the second door: also keyless, also only free licences, and it can be asked for
    // the size directly (filew). It has no adult filter, so the words are excluded and checked.
    if (!results.length) {
      try { results = await commonsSearch(words, least); } catch (_) { results = []; }
      if (!results.length && failed) return { error: failed };
    }
    const seen = new Set();
    results = results.filter(r => r.url && SHOWABLE.test(r.url.split('?')[0]) && !seen.has(r.id) && seen.add(r.id))
      // wide, film-shaped pictures first (they make the cover strip), then by size
      .sort((a, b) => (b.width / b.height >= 1.45) - (a.width / a.height >= 1.45) || b.width * b.height - a.width * a.height);
    return {
      images: results.map(r => ({
        id: r.id, thumb: previewOf(r), thumb2: r.thumbnail, full: r.url, title: r.title || '', size: r.width && r.height ? `${r.width} × ${r.height}` : '',
        credit: [r.creator ? `by ${r.creator}` : '', r.license ? (/public|^pd/i.test(r.license) ? r.license : `CC ${String(r.license).toUpperCase().replace(/-/g, ' ')}`) : ''].filter(Boolean).join(' · ')
      }))
    };
  } catch (_) {
    return { error: 'No connection - check the internet and try again.' };
  }
});
// The grid's previews, fetched here three at a time: twenty pictures asked for at once from the
// page made Wikimedia answer "429 too many" and left most tiles empty. Each comes back as a data:
// URL; one that is refused is asked again after a pause, then the next address is tried.
const thumbQueue = { busy: 0, wait: [] };
const thumbSlot = () => new Promise(r => { if (thumbQueue.busy < 3) { thumbQueue.busy++; r(); } else thumbQueue.wait.push(r); });
const thumbFree = () => { const n = thumbQueue.wait.shift(); if (n) n(); else thumbQueue.busy--; };
ipcMain.handle('web:image-thumb', async (_e, urls) => {
  const { net } = require('electron');
  for (const url of [].concat(urls).filter(u => /^https:\/\//.test(String(u)))) {
    for (let attempt = 0; attempt < 3; attempt++) {
      await thumbSlot();
      try {
        const res = await net.fetch(url, { headers: { 'User-Agent': UA } });
        const type = res.headers.get('content-type') || '';
        if (res.ok && /^image\//.test(type)) {
          const buf = Buffer.from(await res.arrayBuffer());
          if (buf.length < 4 * 1024 * 1024) return `data:${type.split(';')[0]};base64,${buf.toString('base64')}`;
        }
        if (res.status !== 429) break;
      } catch (_) { break; } finally { thumbFree(); }
      await new Promise(r => setTimeout(r, 1200 * (attempt + 1)));
    }
  }
  return null;
});
// Daedalus Place: "find it on the map". Photon (OpenStreetMap data, komoot) answers without a key or
// an account, so nothing secret ships in the app; the picked place then opens in Google Maps.
ipcMain.handle('web:place-search', async (_e, query) => {
  const q = String(query || '').trim().slice(0, 200);
  if (q.length < 2) return { places: [] };
  const { net } = require('electron');
  try {
    const res = await net.fetch(`https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=7&lang=en`, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
    if (!res.ok) return { error: 'The map search is not answering right now.' };
    const seen = new Set();
    const places = ((await res.json()).features || []).map(f => {
      const p = f.properties || {}, [lon, lat] = f.geometry?.coordinates || [];
      const street = [p.street, p.housenumber].filter(Boolean).join(' ');
      const address = [street, p.city || p.town || p.village || p.locality, p.country].filter((x, i, a) => x && a.indexOf(x) === i && x !== p.name).join(', ');
      return { name: p.name || street || p.city || q, address, kind: String(p.osm_value || '').replace(/_/g, ' '), geo: isFinite(lat) && isFinite(lon) ? `geo:${(+lat).toFixed(6)},${(+lon).toFixed(6)}?q=${(+lat).toFixed(6)},${(+lon).toFixed(6)}(${encodeURIComponent(p.name || street || q)})` : null };
    }).filter(p => { const k = p.name + '|' + p.address; return !seen.has(k) && seen.add(k); });
    return { places };
  } catch (_) {
    return { error: 'No connection - check the internet and try again.' };
  }
});
ipcMain.handle('web:image-save', async (_e, url) => {
  if (!/^https:\/\//.test(String(url))) return null;
  const { net } = require('electron');
  try {
    let res = await net.fetch(url, { headers: { 'User-Agent': UA } });
    if (res.status === 429) { await new Promise(r => setTimeout(r, 2500)); res = await net.fetch(url, { headers: { 'User-Agent': UA } }); }
    if (!res.ok) return null;
    const type = res.headers.get('content-type') || '';
    if (!/^image\/(jpeg|png|webp|gif)/.test(type)) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > 80 * 1024 * 1024) return null;   // a 10K photo is 30-60 MB
    const ext = type.includes('png') ? '.png' : type.includes('webp') ? '.webp' : type.includes('gif') ? '.gif' : '.jpg';
    return saveMedia(buf, ext);
  } catch (_) { return null; }
});
ipcMain.handle('app:pick-media', async () => {
  const r = await dialog.showOpenDialog(win, {
    properties: ['openFile'],
    filters: [{ name: 'Photo or video', extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'mp4', 'webm', 'mov'] }]
  });
  if (r.canceled || !r.filePaths[0]) return null;
  const ext = path.extname(r.filePaths[0]).toLowerCase();
  return { uri: saveMedia(fs.readFileSync(r.filePaths[0]), ext), video: ['.mp4', '.webm', '.mov'].includes(ext) };
});
// The chat's "+ > Gallery / File": several photos and clips at once, like the phone's picker.
ipcMain.handle('app:pick-media-multi', async () => {
  const r = await dialog.showOpenDialog(win, {
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'Photos and videos', extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'mp4', 'webm', 'mov'] }]
  });
  if (r.canceled) return [];
  return r.filePaths.slice(0, 10).map(p => {
    const ext = path.extname(p).toLowerCase();
    const video = ['.mp4', '.webm', '.mov'].includes(ext);
    return { uri: saveMedia(fs.readFileSync(p), ext), mime: video ? `video/${ext === '.mov' ? 'quicktime' : ext.slice(1)}` : `image/${ext === '.jpg' ? 'jpeg' : ext.slice(1)}` };
  });
});
// The selection bar's "Save": copies of the chosen media into a folder the user picks (the
// phone saves them to the gallery). Only files from this app's own media folder are copied.
ipcMain.handle('app:export-media', async (_e, uris) => {
  const names = (uris || []).filter(u => /^media:\/\//.test(u)).map(u => decodeURIComponent(u.slice(8)).replace(/[\\/]/g, ''));
  if (!names.length) return 0;
  const r = await dialog.showOpenDialog(win, { title: 'Save to folder', defaultPath: app.getPath('pictures'), properties: ['openDirectory', 'createDirectory'] });
  if (r.canceled || !r.filePaths[0]) return -1;
  let n = 0;
  for (const name of names) {
    try { fs.copyFileSync(path.join(app.getPath('userData'), 'media', name), path.join(r.filePaths[0], `MakeYourself-${name}`)); n++; } catch (_) { /* missing file */ }
  }
  return n;
});
// ---------- A book's own file (js/pages/five/reader.js) ----------
// Socrates "Add the book file": an EPUB or PDF copied into the media folder; the reader fetches it
// back as media://<name>. Screenshot runs take the file from MY_BOOKFILE and open no dialog.
ipcMain.handle('book:pick-file', async () => {
  let file = process.env.MY_SHOTS ? process.env.MY_BOOKFILE : null;
  if (!file) {
    const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'Book (EPUB or PDF)', extensions: ['epub', 'pdf'] }] });
    if (r.canceled || !r.filePaths[0]) return null;
    file = r.filePaths[0];
  }
  const ext = path.extname(file).toLowerCase();
  if (!['.epub', '.pdf'].includes(ext)) return null;
  return { uri: saveMedia(fs.readFileSync(file), ext), type: ext.slice(1), name: path.basename(file, path.extname(file)) };
});
// ---------- The Pro gift book (js/pages/five/bookgift.js) ----------
// "Save as EPUB": a copy of the book that ships inside the app, written where the user says.
ipcMain.handle('book:save-epub', async () => {
  const name = 'Why-Are-You-a-Loser-Without-Money.epub';
  const bytes = fs.readFileSync(path.join(__dirname, 'renderer', 'data', 'book', 'book.epub'));
  // Screenshot runs write into their throwaway folder and open no dialog.
  if (process.env.MY_SHOTS) { const f = path.join(app.getPath('userData'), name); fs.writeFileSync(f, bytes); return f; }
  const r = await dialog.showSaveDialog(win, { title: 'Save the book', defaultPath: path.join(app.getPath('documents'), name), filters: [{ name: 'EPUB book', extensions: ['epub'] }] });
  if (r.canceled || !r.filePath) return null;
  fs.writeFileSync(r.filePath, bytes);
  shell.showItemInFolder(r.filePath);
  return r.filePath;
});
// ---------- Evolution (progress photos, js/evolution/) ----------
// The phone's EvolutionStore, on disk: userData/evolution/photos/evo_<takenAtMillis>.jpg plus a
// small copy in thumbs/. The file name IS the record - no index to drift from what is on disk.
// Every name that crosses this bridge must be that exact shape, so nothing reaches outside the
// folder. The page reads them as media://evo_<ms>.jpg (thumbnail: media://evot_<ms>.jpg).
const EVO_NAME = /^evo_\d{10,16}\.jpg$/;
const evoDir = sub => { const d = path.join(app.getPath('userData'), 'evolution', sub); fs.mkdirSync(d, { recursive: true }); return d; };
ipcMain.handle('evo:list', () => fs.readdirSync(evoDir('photos'))
  .filter(n => EVO_NAME.test(n))
  .map(n => ({ name: n, takenAt: Number(n.slice(4, -4)), size: fs.statSync(path.join(evoDir('photos'), n)).size }))
  .filter(p => p.size > 0)
  .sort((a, b) => a.takenAt - b.takenAt));
ipcMain.handle('evo:save', (_e, name, bytes, thumb) => {
  if (!EVO_NAME.test(name)) return false;
  const file = path.join(evoDir('photos'), name);
  // Written then renamed: a half-written JPEG with the real name would be listed as a frame.
  fs.writeFileSync(file + '.part', Buffer.from(bytes));
  fs.renameSync(file + '.part', file);
  if (thumb) fs.writeFileSync(path.join(evoDir('thumbs'), name), Buffer.from(thumb));
  return true;
});
ipcMain.handle('evo:delete', (_e, name) => {
  if (!EVO_NAME.test(name)) return false;
  for (const sub of ['photos', 'thumbs']) { try { fs.unlinkSync(path.join(evoDir(sub), name)); } catch (_) { /* already gone */ } }
  return true;
});
ipcMain.handle('evo:read', (_e, name) => (EVO_NAME.test(name) ? fs.readFileSync(path.join(evoDir('photos'), name)) : null));
ipcMain.handle('evo:bytes', () => ['photos', 'thumbs'].reduce((sum, sub) =>
  sum + fs.readdirSync(evoDir(sub)).reduce((s, n) => s + fs.statSync(path.join(evoDir(sub), n)).size, 0), 0));
// The only way the photos leave the app's folder: on request, into a folder the user picks.
ipcMain.handle('evo:export-all', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Save all Evolution photos', defaultPath: app.getPath('pictures'), properties: ['openDirectory', 'createDirectory'] });
  if (r.canceled || !r.filePaths[0]) return -1;
  let n = 0;
  for (const name of fs.readdirSync(evoDir('photos')).filter(x => EVO_NAME.test(x))) {
    try { fs.copyFileSync(path.join(evoDir('photos'), name), path.join(r.filePaths[0], `Evolution_${name}`)); n++; } catch (_) { /* skip */ }
  }
  return n;
});
// The rendered film goes where the phone puts it (Movies / Make Yourself): Videos\Make Yourself,
// and Explorer opens on it so it can be sent anywhere.
ipcMain.handle('evo:save-film', (_e, bytes) => {
  // Screenshot runs write into their throwaway folder, never the user's Videos.
  const dir = process.env.MY_SHOTS ? path.join(app.getPath('userData'), 'films') : path.join(app.getPath('videos'), 'Make Yourself');
  fs.mkdirSync(dir, { recursive: true });
  const d = new Date();
  const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  let file = path.join(dir, `Evolution_${stamp}.mp4`);
  for (let i = 2; fs.existsSync(file); i++) file = path.join(dir, `Evolution_${stamp}_${i}.mp4`);
  fs.writeFileSync(file, Buffer.from(bytes));
  if (!process.env.MY_SHOTS) shell.showItemInFolder(file);
  return file;
});
// A photo from the account's cloud folder (users/{uid}/evolution). Fetched here, not in the page:
// the page would need the bucket's CORS opened up for downloads, the main process does not. Only
// the Firebase Storage API host, only the app's own file names, only a JPEG of sane size.
// CLOUDFLARE R2 (renderer/js/mediastore.js). The page still names the file by its Firebase URL -
// that is what every handler below checks - and passes { r2: <presigned url> } instead of a token
// when the file lives in R2. The presigned URL must point at OUR bucket and at the SAME path the
// checked Firebase URL names, so a page cannot use it to fetch anything else.
const R2_URL = /^https:\/\/[0-9a-f]{32}\.r2\.cloudflarestorage\.com\/myself-media-(?:dev|prod)\/([^?]+)\?X-Amz-[^#\s]+$/;
function r2PathOk(r2, fbUrl) {
  const m = R2_URL.exec(String(r2 || ''));
  const f = /\/o\/([^?]+)\?alt=media$/.exec(String(fbUrl || ''));
  if (!m || !f) return false;
  try { return decodeURIComponent(m[1]) === decodeURIComponent(f[1]); } catch (_) { return false; }
}
function mediaFetch(u, auth) {
  const { net } = require('electron');
  if (auth && typeof auth === 'object') {
    if (!r2PathOk(auth.r2, u)) return Promise.resolve({ ok: false });
    return net.fetch(auth.r2);
  }
  return net.fetch(u, { headers: { Authorization: `Firebase ${auth}` } });
}
// An upload to a presigned R2 URL. From here and not the page: no CORS rules to open on the bucket.
ipcMain.handle('r2:put', async (_e, url, bytes, type) => {
  if (!R2_URL.test(String(url || '')) || !(bytes instanceof Uint8Array) || !bytes.length) return false;
  const { net } = require('electron');
  try {
    const res = await net.fetch(url, { method: 'PUT', body: bytes, headers: { 'Content-Type': String(type) } });
    return res.ok;
  } catch (_) { return false; }
});

ipcMain.handle('evo:download', async (_e, url, idToken) => {
  const u = String(url || '');
  if (!/^https:\/\/firebasestorage\.googleapis\.com\/v0\/b\/[^/]+\/o\/users%2F[^/?]+%2Fevolution%2Fevo_\d{10,16}\.jpg\?alt=media$/.test(u)) return null;
  const { net } = require('electron');
  try {
    const res = await mediaFetch(u, idToken);
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 100 || buf.length > 5 * 1024 * 1024 || buf[0] !== 0xFF || buf[1] !== 0xD8) return null;
    return buf;
  } catch (_) { return null; }
});

// The dream's photo or video from the cloud (renderer/js/dreamsync.js) - fetched here for the same
// CORS reason as evo:download. Only the Storage API host, only users/<uid>/dream/dream_<ms>.<ext>,
// and never more than the 60 MB the upload side allows.
ipcMain.handle('dream:download', async (_e, url, idToken) => {
  const u = String(url || '');
  if (!/^https:\/\/firebasestorage\.googleapis\.com\/v0\/b\/[^/]+\/o\/users%2F[^/?]+%2Fdream%2Fdream_\d{10,16}\.(jpg|png|webp|mp4)\?alt=media$/.test(u)) return null;
  const { net } = require('electron');
  try {
    const res = await mediaFetch(u, idToken);
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 100 || buf.length > 64 * 1024 * 1024) return null;
    return buf;
  } catch (_) { return null; }
});

// The picture behind the glass, set on the phone (renderer/js/themesync.js). Saved into the media
// folder; the page gets its media:// name. Only the Storage API host, only
// users/<uid>/backup_media/theme/glass_<millis>.<jpg|png|webp>.
ipcMain.handle('theme:download', async (_e, url, idToken) => {
  const u = String(url || '');
  const m = /^https:\/\/firebasestorage\.googleapis\.com\/v0\/b\/[^/]+\/o\/users%2F[^/?%]+%2Fbackup_media%2Ftheme%2Fglass_\d{10,16}(\.(?:jpg|png|webp))\?alt=media$/.exec(u);
  if (!m) return null;
  const { net } = require('electron');
  try {
    const res = await mediaFetch(u, idToken);
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 100 || buf.length > 25 * 1024 * 1024) return null;
    return saveMedia(buf, m[1]);
  } catch (_) { return null; }
});

// SILENT FOCUS = nothing arrives on this laptop, like the phone's Do Not Disturb rule (renderer/js/quiet.js).
// Windows has no public switch for "Do not disturb"; the shell keeps the active quiet-hours profile
// in a WNF state (WNF_SHEL_QUIETHOURS_ACTIVE_PROFILE_CHANGED: 0 = off, 1 = priority only,
// 2 = alarms only) and follows it when it is written. That is undocumented, so every step may
// fail quietly: the answer says what really happened and the page only claims what it was told.
// We turn it on only when it was off, and turn off only what we turned on.
let quietOurs = false;
const QUIET_PS = `
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public static class Wnf {
  [DllImport("ntdll.dll")] public static extern int NtQueryWnfStateData(ref ulong n, IntPtr t, IntPtr s, out uint stamp, byte[] b, ref uint size);
  [DllImport("ntdll.dll")] public static extern int NtUpdateWnfStateData(ref ulong n, byte[] b, uint len, IntPtr t, IntPtr s, uint match, uint check);
  public static int Get(ulong n) { byte[] b = new byte[16]; uint size = 16, st; return NtQueryWnfStateData(ref n, IntPtr.Zero, IntPtr.Zero, out st, b, ref size) == 0 && size >= 4 ? BitConverter.ToInt32(b, 0) : -1; }
  public static int Set(ulong n, uint v) { byte[] b = BitConverter.GetBytes(v); return NtUpdateWnfStateData(ref n, b, 4, IntPtr.Zero, IntPtr.Zero, 0, 0); }
}
'@
$n = [uint64]0x0D83063EA3BF1C75
$before = [Wnf]::Get($n)
if ($before -lt 0) { 'ERR read'; exit }
if (WANT -eq 2 -and $before -ne 0) { "KEEP $before"; exit }
$rc = [Wnf]::Set($n, [uint32]WANT)
Start-Sleep -Milliseconds 300
"SET $rc $([Wnf]::Get($n))"
`;
// the script holds quotes and a here-string: it travels encoded, not as a command-line string
const psEncoded = text => Buffer.from(text, 'utf16le').toString('base64');
function quietHours(on) {
  return new Promise(resolve => {
    if (process.platform !== 'win32') return resolve({ ok: false, why: 'not Windows' });
    if (!on && !quietOurs) return resolve({ ok: true, on: false, ours: false });
    const ps = QUIET_PS.replace(/WANT/g, on ? '2' : '0');
    const child = require('child_process').execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', psEncoded(ps)], { windowsHide: true, timeout: 15000 }, (err, out) => {
      const line = String(out || '').trim().split(/\r?\n/).pop() || '';
      if (err || line.startsWith('ERR')) return resolve({ ok: false, why: err ? String(err.message || err).slice(0, 120) : line });
      if (line.startsWith('KEEP')) return resolve({ ok: true, on: true, ours: false });   // the user already had it on
      const m = /^SET (-?\d+) (-?\d+)$/.exec(line);
      const done = !!m && m[1] === '0' && m[2] === (on ? '2' : '0');
      if (done) quietOurs = on;
      resolve({ ok: done, on: done ? on : undefined, ours: done && on, why: done ? '' : line });
    });
    // PowerShell compiles the C# above on every call (about a second of full CPU), right as the
    // Focus clock starts: at normal priority that was a stutter across the whole laptop. At the
    // lowest priority it takes whatever is left over.
    try { require('os').setPriority(child.pid, require('os').constants.priority.PRIORITY_LOW); } catch (_) { /* already finished */ }
  });
}
ipcMain.handle('focus:quiet', (_e, on) => quietHours(!!on));
// BLACK AND WHITE HOURS (renderer/js/gray.js): the whole screen grey through the Magnification
// API (MagSetFullscreenColorEffect). The effect lives as long as the process that set it, so a
// hidden PowerShell holds it and is killed to bring the colour back - closing the app does too.
// (The ColorFiltering registry + Win+Ctrl+C hotkey route was tried: Windows ignored it.)
let grayChild = null;
const GRAY_PS = `Add-Type -Name M -Namespace W -MemberDefinition '[DllImport("Magnification.dll")] public static extern bool MagInitialize(); [DllImport("Magnification.dll")] public static extern bool MagSetFullscreenColorEffect(float[] m);'
$g = [float[]](0.3,0.3,0.3,0,0, 0.59,0.59,0.59,0,0, 0.11,0.11,0.11,0,0, 0,0,0,1,0, 0,0,0,0,1)
if (-not [W.M]::MagInitialize()) { "ERR init"; exit }
"SET $([W.M]::MagSetFullscreenColorEffect($g))"
while ($true) { Start-Sleep -Seconds 3600 }`;
function grayFilter(on) {
  return new Promise(resolve => {
    if (process.platform !== 'win32') return resolve({ ok: false });
    if (!on) { if (grayChild) { try { grayChild.kill(); } catch (_) { /* gone already */ } grayChild = null; } return resolve({ ok: true }); }
    if (grayChild) return resolve({ ok: true });
    const child = require('child_process').spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', psEncoded(GRAY_PS)], { windowsHide: true });
    grayChild = child;
    let out = '';
    child.stdout.on('data', d => { out += d; if (/SET|ERR/.test(out)) resolve({ ok: /SET True/.test(out), line: out.trim() }); });
    child.on('exit', () => { if (grayChild === child) grayChild = null; resolve({ ok: false, line: out.trim() }); });
  });
}
ipcMain.handle('gray:filter', (_e, on) => grayFilter(!!on));
app.on('will-quit', () => { try { grayChild?.kill(); } catch (_) { /* gone */ } });


// never leave the laptop silenced because the app was closed in the middle of a session
app.on('before-quit', () => {
  if (!quietOurs) return;
  try { require('child_process').execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', psEncoded(QUIET_PS.replace(/WANT/g, '0'))], { windowsHide: true, timeout: 8000 }); } catch (_) { /* nothing more to try */ }
  quietOurs = false;
});

// The profile photo or video set on the phone (renderer/js/profilesync.js). Saved into the media
// folder; the page gets its media:// name. Only the Storage API host, only
// users/<uid>/backup_media/profile/profile_<millis>.<jpg|png|webp|mp4>, and the same for the
// Accountability Mirror's picture (renderer/js/settingsync.js): backup_media/mirrorframe/mirror_<millis>.
ipcMain.handle('profile:download', async (_e, url, idToken) => {
  const u = String(url || '');
  const m = /^https:\/\/firebasestorage\.googleapis\.com\/v0\/b\/[^/]+\/o\/users%2F[^/?%]+%2Fbackup_media%2F(?:profile%2Fprofile|mirrorframe%2Fmirror)_\d{10,16}(\.(?:jpg|png|webp|mp4))\?alt=media$/.exec(u);
  if (!m) return null;
  const { net } = require('electron');
  try {
    const res = await mediaFetch(u, idToken);
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 100 || buf.length > 44 * 1024 * 1024) return null;
    return saveMedia(buf, m[1]);
  } catch (_) { return null; }
});

// A journal photo, voice note or video from the cloud (renderer/js/chatmedia.js). Saved straight
// into the media folder - a video does not have to cross the bridge twice - and the page gets its
// media:// name. Only the Storage API host, only users/<uid>/backup_media/livechat/<plain name>.
ipcMain.handle('chat:download', async (_e, url, idToken) => {
  const u = String(url || '');
  const m = /^https:\/\/firebasestorage\.googleapis\.com\/v0\/b\/[^/]+\/o\/users%2F[^/?%]+%2Fbackup_media%2Flivechat%2F[A-Za-z0-9_-]{3,90}(\.[a-z0-9]{2,5})\?alt=media$/.exec(u);
  if (!m) return null;
  const { net } = require('electron');
  try {
    const res = await mediaFetch(u, idToken);
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 16 || buf.length > 200 * 1024 * 1024) return null;
    return saveMedia(buf, m[1]);
  } catch (_) { return null; }
});

// ---------- Apps blocking (the phone's AppBlockingRules, for Windows) ----------
// One hidden PowerShell loop lists the windows every two seconds (process, title, path). A window
// that matches the rules is dealt with the way Windows allows: a blocked PROGRAM is closed; a
// blocked SITE in a browser is the browser's active tab (a window's title is its active tab's), so
// that tab is closed with Ctrl+W. Nothing runs while blocking is off.
const BROWSERS = ['chrome', 'msedge', 'firefox', 'brave', 'opera', 'opera_gx', 'vivaldi', 'arc', 'yandex', 'chromium'];
const GAME_LAUNCHERS = ['steam', 'epicgameslauncher', 'battle.net', 'riotclientservices', 'leagueclient', 'eadesktop', 'origin', 'upc', 'ubisoftconnect', 'galaxyclient', 'minecraftlauncher', 'robloxplayerbeta', 'fortniteclient-win64-shipping', 'valorant', 'cs2', 'dota2'];
let blocker = { rules: null, ps: null, buf: '', lastHit: new Map(), backs: new Map(), urlMode: false };
function blockerMatch(w, r) {
  const name = String(w.ProcessName || '').toLowerCase();
  const title = String(w.MainWindowTitle || '');
  const lower = title.toLowerCase();
  const p = String(w.Path || '').toLowerCase();
  if (w.Id === process.pid || /make yourself|electron/.test(name)) return null;
  if ((r.programs || []).some(x => x && name === String(x).toLowerCase().replace(/\.exe$/, ''))) return { kind: 'program', what: w.ProcessName };
  if (r.games && (GAME_LAUNCHERS.includes(name) || /\\steamapps\\common\\|\\epic games\\|\\riot games\\|\\xboxgames\\/.test(p))) return { kind: 'program', what: w.ProcessName };
  if (!BROWSERS.includes(name)) return null;
  const site = (on, re, label) => (on && re.test(lower) ? { kind: 'tab', what: label } : null);
  // The window title is the tab's title plus the browser's name ("... - YouTube - Google Chrome").
  return site(r.youtube === 'whole', /- youtube( - [^-]+)?$|^youtube( - [^-]+)?$/, 'YouTube')
    || (r.youtube === 'shorts' && (/youtube\.com\/shorts\//i.test(String(w.Url || '')) || /#shorts|youtube shorts/.test(lower)) ? { kind: 'back', what: 'YouTube Shorts' } : null)
    || site(r.instagram === 'whole', /instagram/, 'Instagram')
    || site(r.instagram === 'reels', /reels?\b.*instagram|instagram.*\breels?\b/, 'Instagram Reels')
    || site(r.tiktok, /tiktok/, 'TikTok')
    || site(r.facebook === 'whole', /facebook/, 'Facebook')
    || site(r.facebook === 'reels', /reels?\b.*facebook|facebook.*\breels?\b/, 'Facebook Reels')
    || site(r.adult, /\bporn|\bxxx\b|xvideos|xhamster|pornhub|onlyfans|redtube|youporn/, '18+ site')
    || (r.words || []).map(x => String(x).trim().toLowerCase()).filter(Boolean).reduce((hit, wd) => hit || (lower.includes(wd) ? { kind: 'tab', what: wd } : null), null);
}
function blockerInWindow(r) {
  if (!r.from || !r.to || r.from === r.to) return true;
  const d = new Date(), m = d.getHours() * 60 + d.getMinutes();
  const [a, b] = [r.from, r.to].map(t => { const [h, mm] = t.split(':').map(Number); return h * 60 + mm; });
  return a <= b ? m >= a && m <= b : m >= a || m <= b;
}
/**
 * Back or close-the-tab in a browser window WITHOUT taking the focus. Windows refuses
 * SetForegroundWindow to a background process (verified 2026-10-28: it returned false and the
 * Alt+Left / Ctrl+W keystrokes went nowhere), so the browser's own controls are pressed through UI
 * Automation instead: Chrome's Back button (AutomationId view_1001, or named Back / Wstecz) and the
 * close button of the selected tab (the last button in its TabItem). The old keystrokes stay as
 * the last resort, for a browser that publishes neither.
 */
function blockerBrowserAction(pid, mode) {
  if (!Number.isInteger(pid)) return;
  const ps = [
    'Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes',
    '$A = [System.Windows.Automation.AutomationElement]; $SC = [System.Windows.Automation.TreeScope]::Descendants',
    `$p = Get-Process -Id ${pid} -ErrorAction SilentlyContinue; if (-not $p) { exit }`,
    '$root = $A::FromHandle($p.MainWindowHandle)',
    'function Inv($e) { $x = $null; if ($e -and $e.Current.IsEnabled -and $e.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$x)) { $x.Invoke(); return $true }; return $false }',
    'function By($prop, $v) { $root.FindFirst($SC, (New-Object System.Windows.Automation.PropertyCondition($prop, $v))) }',
    '$done = $false',
    `if ('${mode}' -eq 'back') { $b = By $A::AutomationIdProperty 'view_1001'; if (-not $b) { $b = By $A::NameProperty 'Back' }; if (-not $b) { $b = By $A::NameProperty 'Wstecz' }; $done = Inv $b }`,
    'if (-not $done) { foreach ($tab in $root.FindAll($SC, (New-Object System.Windows.Automation.PropertyCondition($A::ControlTypeProperty, [System.Windows.Automation.ControlType]::TabItem)))) { $s = $null; if ($tab.TryGetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern, [ref]$s) -and $s.Current.IsSelected) { $bs = $tab.FindAll($SC, (New-Object System.Windows.Automation.PropertyCondition($A::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button))); if ($bs.Count) { $done = Inv $bs[$bs.Count - 1] }; break } } }',
    `if (-not $done) { Add-Type -Namespace MY -Name W -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);'; [MY.W]::SetForegroundWindow($p.MainWindowHandle) | Out-Null; Start-Sleep -Milliseconds 180; (New-Object -ComObject WScript.Shell).SendKeys('${mode === 'back' ? '%{LEFT}' : '^w'}') }`,
  ].join('; ');
  require('child_process').execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', ps], { windowsHide: true }, () => {});
}
function blockerAct(w, hit) {
  if (!Number.isInteger(w.Id)) return; // it goes into a PowerShell line below
  const key = `${w.Id}:${hit.what}`;
  const now = Date.now();
  if (now - (blocker.lastHit.get(key) || 0) < 4000) return;
  blocker.lastHit.set(key, now);
  if (hit.kind === 'program') { try { process.kill(w.Id); } catch (_) { /* gone, or not ours to close */ } }
  else if (hit.kind === 'back') {
    // Shorts: back to the page before, like the phone backing out of the Shorts screen - the
    // YouTube tab stays. Nothing to go back to (a Shorts link opened in a new tab), or the third
    // Shorts in 9 s: the tab is closed.
    const again = (blocker.backs.get(w.Id) || 0) + 1;
    blocker.backs.set(w.Id, again);
    setTimeout(() => blocker.backs.delete(w.Id), 9000);
    blockerBrowserAction(w.Id, again > 2 ? 'close' : 'back');
  }
  else blockerBrowserAction(w.Id, 'close');
  if (win && !win.isDestroyed()) win.webContents.send('blocked', hit.what);
}
function blockerStart() {
  if (blocker.ps || process.platform !== 'win32') return;   // app blocking reads Windows' window list (PowerShell); none on a Mac
  // Shorts are told apart by their ADDRESS (youtube.com/shorts/...), not the tab title - a Shorts
  // tab is titled like any video ("<title> - YouTube"), so the old #shorts title rule almost never
  // fired. Only for a browser window whose title says YouTube, and only while a Shorts rule is on,
  // the loop reads the address bar through UI Automation (the first Edit control's value).
  const wantUrl = blocker.rules && blocker.rules.youtube === 'shorts' ? '$true' : '$false';
  const loop = `Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes; $br = @(${BROWSERS.map(b => `'${b}'`).join(',')}); $want = ${wantUrl};
    $edit = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Edit);
    while ($true) { $w = @(Get-Process | Where-Object { $_.MainWindowHandle -ne 0 } | ForEach-Object {
      $o = [pscustomobject]@{ Id = $_.Id; ProcessName = $_.ProcessName; MainWindowTitle = $_.MainWindowTitle; Path = $_.Path; Url = '' };
      if ($want -and $o.MainWindowTitle -match 'YouTube' -and $br -contains $o.ProcessName.ToLower()) {
        try { $e = [System.Windows.Automation.AutomationElement]::FromHandle($_.MainWindowHandle).FindFirst([System.Windows.Automation.TreeScope]::Descendants, $edit);
          if ($e) { $o.Url = [string]$e.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).Current.Value } } catch { } }
      $o });
      [Console]::Out.WriteLine(($w | ConvertTo-Json -Compress -Depth 2)); [Console]::Out.Flush(); Start-Sleep -Milliseconds 1500 }`;
  const ps = require('child_process').spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', loop], { windowsHide: true });
  blocker.ps = ps;
  ps.stdout.setEncoding('utf8');
  ps.stdout.on('data', chunk => {
    blocker.buf += chunk;
    let i;
    while ((i = blocker.buf.indexOf('\n')) >= 0) {
      const line = blocker.buf.slice(0, i).trim();
      blocker.buf = blocker.buf.slice(i + 1);
      if (!line || !blocker.rules) continue;
      let list;
      try { list = JSON.parse(line); } catch (_) { continue; }
      if (!Array.isArray(list)) list = [list];
      if (!blockerInWindow(blocker.rules)) continue;
      for (const w of list) { const hit = blockerMatch(w, blocker.rules); if (hit) blockerAct(w, hit); }
    }
  });
  ps.on('exit', () => { if (blocker.ps === ps) blocker.ps = null; });
}
function blockerStop() { if (blocker.ps) { try { blocker.ps.kill(); } catch (_) { /* already gone */ } blocker.ps = null; } }
ipcMain.handle('blocker:config', (_e, rules) => {
  blocker.rules = rules && rules.enabled ? rules : null;
  // The loop reads addresses only for a Shorts rule, so a change of that rule restarts it.
  const urlMode = !!(blocker.rules && blocker.rules.youtube === 'shorts');
  if (blocker.ps && blocker.urlMode !== urlMode) blockerStop();
  blocker.urlMode = urlMode;
  if (blocker.rules) blockerStart(); else blockerStop();
  return true;
});
/** The windows open right now - for "Choose programs to block". */
ipcMain.handle('blocker:programs', () => new Promise(resolve => {
  const ps = 'Get-Process | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object ProcessName,MainWindowTitle | ConvertTo-Json -Compress';
  require('child_process').execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { windowsHide: true, maxBuffer: 4e6 }, (err, out) => {
    try { let l = JSON.parse(out); if (!Array.isArray(l)) l = [l]; resolve(l.filter(x => !/make yourself|electron/i.test(x.ProcessName))); } catch (_) { resolve([]); }
  });
}));
app.on('before-quit', blockerStop);

// Only mail and web links leave the app, and only because the user clicked one.
ipcMain.on('app:open-external', (_e, url) => {
  if (/^(mailto:|https:\/\/)/.test(url)) shell.openExternal(url);
});

// ---------- Google sign-in ----------
// Google refuses to sign anyone in inside an embedded app window, so the sign-in runs in the
// user's own browser: a one-page server on http://localhost (an authorised Firebase domain)
// shows "Continue with Google", and the page hands the Google token back to this process.
// The app then signs in to Firebase with that token - the same account as on the phone.
let signinServer = null;
ipcMain.handle('auth:google', () => new Promise((resolve) => {
  const http = require('http');
  if (signinServer) { try { signinServer.close(); } catch (_) { /* already closed */ } }
  const R = path.join(__dirname, 'renderer');
  const files = {
    '/vendor/firebase.js': [path.join(R, 'vendor', 'firebase.js'), 'text/javascript'],
    '/firebase-config.js': [path.join(R, 'js', 'firebase-config.js'), 'text/javascript'],
    '/signin.js': [path.join(R, 'signin', 'signin.js'), 'text/javascript'],
    '/signin': [path.join(R, 'signin', 'signin.html'), 'text/html'],
    '/fonts/MakeYourselfSans-Regular.woff2': [path.join(R, 'fonts', 'MakeYourselfSans-Regular.woff2'), 'font/woff2']
  };
  // A one-time secret for this sign-in. It travels to the browser tab in the URL #fragment (never
  // sent over the wire, unreadable by any other site) and must come back with the token. Without
  // it, any web page open during these minutes could POST its OWN Google token to this port and
  // sign the app into an account that is not the user's - and sync their data into it.
  const key = require('crypto').randomBytes(24).toString('hex');
  let port = 0;
  let done = false;
  const finish = (value) => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    setTimeout(() => { try { signinServer.close(); } catch (_) { /* fine */ } signinServer = null; }, 1500);
    showWindow();
    resolve(value);
  };
  signinServer = http.createServer((req, res) => {
    const url = req.url.split('?')[0];
    // Only this app's own page, on this exact address (also shuts out DNS rebinding).
    if (req.headers.host !== `localhost:${port}`) { res.writeHead(403); return res.end(); }
    if (req.method === 'POST' && url === '/done') {
      const own = req.headers.origin === `http://localhost:${port}` && req.headers['x-signin-key'] === key;
      if (!own) { res.writeHead(403); return res.end(); }
      let body = '';
      req.on('data', c => { body += c; if (body.length > 20000) req.destroy(); });
      req.on('end', () => {
        res.writeHead(204); res.end();
        try { const t = JSON.parse(body); finish(t && t.idToken ? { idToken: t.idToken, accessToken: t.accessToken || null } : null); }
        catch (_) { finish(null); }
      });
      return;
    }
    const f = files[url];
    if (!f) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': f[1], 'Cache-Control': 'no-store' });
    fs.createReadStream(f[0]).pipe(res);
  });
  const timer = setTimeout(() => finish(null), 10 * 60 * 1000);
  signinServer.listen(0, 'localhost', () => {
    port = signinServer.address().port;
    shell.openExternal(`http://localhost:${port}/signin#k=${key}`);
  });
}));
ipcMain.handle('auth:cancel', () => { if (signinServer) { try { signinServer.close(); } catch (_) { /* fine */ } signinServer = null; } return true; });

// Snapshots: copies of the data file kept next to it, one per day, the last 14 kept.
// "Save a snapshot on this laptop" and the automatic daily backup both write here.
const SNAP_DIR = () => path.join(app.getPath('userData'), 'snapshots');
ipcMain.handle('data:snapshot', (_e, op, json) => {
  const dir = SNAP_DIR();
  fs.mkdirSync(dir, { recursive: true });
  const list = () => fs.readdirSync(dir).filter(f => /^snapshot-.*\.json$/.test(f)).sort()
    .map(f => ({ name: f, at: fs.statSync(path.join(dir, f)).mtimeMs, size: fs.statSync(path.join(dir, f)).size }));
  if (op === 'save') {
    const d = new Date();
    const name = `snapshot-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.json`;
    fs.writeFileSync(path.join(dir, name), seal(json));
    list().slice(0, -14).forEach(s => fs.unlinkSync(path.join(dir, s.name)));
    return list();
  }
  // The data of the account that was here before another one signed in. Its own name, so the
  // daily snapshots never overwrite or rotate it out.
  if (op === 'account') {
    fs.writeFileSync(path.join(dir, `account-${Date.now()}.json`), seal(json));
    return list();
  }
  if (op === 'read') {
    const s = list().find(x => x.name === json);
    return s ? unseal(fs.readFileSync(path.join(dir, s.name))) : null;
  }
  if (op === 'load') {
    const l = list();
    return l.length ? unseal(fs.readFileSync(path.join(dir, l[l.length - 1].name))) : null;
  }
  return list();
});
ipcMain.on('app:tray-title', (_e, title) => {
  if ((title || '') === trayTitle) return;
  trayTitle = title || '';
  if (tray) tray.setToolTip(trayTitle ? `Make Yourself - ${trayTitle}` : 'Make Yourself');
  refreshTrayMenu();
});
ipcMain.on('app:show', () => showWindow());
// A task timer with a set length fills the taskbar icon (tasktimer.js); -1 clears it.
let lastProgress = -1;
ipcMain.on('app:progress', (_e, p) => {
  p = typeof p === 'number' && p >= 0 ? Math.min(1, p) : -1;
  if (Math.abs(p - lastProgress) < 0.001) return;
  lastProgress = p;
  try { win?.setProgressBar(p); } catch (_) { /* window gone */ }
});
// The window buttons (min / max / close) follow the colour style.
ipcMain.on('app:chrome', (_e, bg, ink) => {
  try { win.setTitleBarOverlay({ color: bg, symbolColor: ink, height: 36 }); win.setBackgroundColor(bg); win.setAccentColor(bg); } catch (_) { /* not every Windows build supports the overlay */ }
});

// Photos and recordings live next to the data file, and the data file stores only their name.
function saveMedia(buf, ext) {
  const dir = path.join(app.getPath('userData'), 'media');
  fs.mkdirSync(dir, { recursive: true });
  // The extension comes from the page: only a plain ".abc" may reach the file name, so nothing
  // like "/../../Startup/x.bat" can ever write outside the media folder.
  const safeExt = /^\.[a-z0-9]{1,5}$/i.test(ext || '') ? ext : '';
  const name = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}${safeExt}`;
  fs.writeFileSync(path.join(dir, name), buf);
  return 'media://' + name;
}

// ---------- Updates ----------
// The downloaded copy (Setup .exe) updates itself from GitHub Releases, like Obsidian or Notion:
// it looks for a newer version at start and every 6 hours, downloads it in the background and
// installs it the next time the app quits - or at once from the tray / the in-app prompt. The
// release feed is package.json build.publish; electron-builder writes it into the app as
// app-update.yml. The Store copy is updated by the Store, and dev runs have nothing to update.
let updateReady = null;
let updater = null;
// The Mac app is not signed, so it cannot update itself: it looks at the latest release and offers the download.
const MAC_FEED = 'https://api.github.com/repos/MakeYourselfApp/make-yourself-mac-src/releases/latest';
let macDmg = null;
async function checkMac() {
  try {
    const r = await (await fetch(MAC_FEED)).json();
    const v = /\d+\.\d+\.\d+/.exec(r.tag_name || '')?.[0];
    const dmg = (r.assets || []).find(a => a.name.endsWith('.dmg'))?.browser_download_url;
    const newer = v && v.localeCompare(app.getVersion(), undefined, { numeric: true }) > 0;
    if (!newer || !dmg) return;
    macDmg = dmg; updateReady = v;
    if (win) win.webContents.send('update-ready', v);
  } catch (_) { /* offline - next round */ }
}
function initUpdates() {
  // The test of the update's animation in a dev run: pretends a new version is downloaded.
  if (FAKE_UPDATE) { updateReady = FAKE_UPDATE; setTimeout(() => win && win.webContents.send('update-ready', updateReady), 4000); return; }
  if (!app.isPackaged || STORE || process.env.MY_SHOTS) return;
  if (process.platform === 'darwin') { setTimeout(checkMac, 20000); setInterval(checkMac, 6 * 3600e3); return; }
  try { updater = require('electron-updater').autoUpdater; } catch (_) { return; }
  updater.autoDownload = true;
  updater.autoInstallOnAppQuit = true;
  updater.logger = null;
  updater.on('update-available', () => { if (win) win.webContents.send('update-busy', true); });
  updater.on('update-not-available', () => { if (win) win.webContents.send('update-busy', false); });
  updater.on('update-downloaded', info => {
    updateReady = info.version;
    refreshTrayMenu();
    if (win) win.webContents.send('update-ready', info.version);
  });
  updater.on('error', e => { if (win) win.webContents.send('update-busy', false); console.warn('update check failed:', e && e.message); });
  const check = () => updater.checkForUpdates().catch(() => { /* offline - next round */ });
  setTimeout(check, 20000); // not in the way of start-up
  setInterval(check, 6 * 3600e3);
}
// "Update now" (the card or the tray). With the window in view the update plays as one movement
// (renderer/js/updateshow.js + the bridge below); hidden in the tray, it simply installs.
let goFallback = 0;
function installUpdate() {
  if (macDmg) { require('electron').shell.openExternal(macDmg); return; }
  if (!updateReady || (!updater && !FAKE_UPDATE)) return;
  if (win && win.isVisible() && !win.isMinimized()) {
    win.webContents.send('update-start', updateReady);
    clearTimeout(goFallback);
    goFallback = setTimeout(doInstall, 20000);   // the page never answered: install anyway
  } else doInstall();
}
function doInstall() {
  clearTimeout(goFallback);
  quitting = true;
  if (FAKE_UPDATE) return app.quit();   // the test: the bridge starts this app again (see startBridge)
  updater.quitAndInstall(true, true); // silent installer, reopen the app afterwards
}
ipcMain.handle('app:install-update', () => { installUpdate(); return !!updateReady; });

// ---------- The update bridge ----------
// Windows cannot replace a running program's files, so the app has to close while the installer
// runs - before, that looked like a crash: the window vanished and came back seconds later
// (owner 2026-12-13). Now a small borderless window, drawn by Windows itself (PowerShell + Windows
// Forms, no part of the app, so nothing of the install folder is in use), lies exactly over the
// app and keeps the update's animation going - the blob turning, the thank-you lines - from
// pictures the page made (updateshow.js). The new version opens in the same place, paints the
// same picture, says so (update:bridge-done) and the bridge closes: no gap to see.
// Files: <userData>/update-bridge/ - bridge.json, f000-f089.jpg, l0..n.png, cap.png, and the
// signals ready (bridge loaded) / go (show it) / shown / done (new version took over).
const FAKE_UPDATE = !app.isPackaged && process.env.MY_FAKE_UPDATE;   // test: MY_FAKE_UPDATE=9.9.9 npm start
const bridgeDir = () => path.join(app.getPath('userData'), 'update-bridge');
let bridgeAfter = null;   // read once at start: this run follows an update -> { to, bounds, maximized }
function readBridgeState() {
  if (bridgeAfter !== null) return bridgeAfter;
  bridgeAfter = false;
  try {
    const st = JSON.parse(fs.readFileSync(path.join(bridgeDir(), 'state.json'), 'utf8'));
    if (Date.now() - st.at < 10 * 60e3) bridgeAfter = st;
  } catch (_) { /* no update just happened */ }
  if (!bridgeAfter) fs.rm(bridgeDir(), { recursive: true, force: true }, () => {});   // leftovers of an old run
  return bridgeAfter;
}
const BRIDGE_PS = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$dir = 'BRIDGE_DIR'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type -Name Dpi -Namespace MY -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();'
[void][MY.Dpi]::SetProcessDPIAware()
$c = Get-Content -Raw -Encoding UTF8 (Join-Path $dir 'bridge.json') | ConvertFrom-Json
function Load($name) { $i = [Drawing.Image]::FromFile((Join-Path $dir $name)); $b = New-Object Drawing.Bitmap $i; $i.Dispose(); $b }
$frames = @(0..($c.frames - 1) | ForEach-Object { Load ('f{0:d3}.jpg' -f $_) })
$lines = @(0..($c.lines - 1) | ForEach-Object { Load ('l{0}.png' -f $_) })
$cap = Load 'cap.png'
[IO.File]::WriteAllText((Join-Path $dir 'ready'), '1')
$wait = [Diagnostics.Stopwatch]::StartNew()
while (-not (Test-Path (Join-Path $dir 'go'))) { if ($wait.Elapsed.TotalSeconds -gt 60) { exit }; Start-Sleep -Milliseconds 25 }
$f = New-Object Windows.Forms.Form
$f.FormBorderStyle = 'None'; $f.StartPosition = 'Manual'; $f.ShowInTaskbar = $false; $f.TopMost = $true
$f.BackColor = [Drawing.Color]::Black
$f.Bounds = New-Object Drawing.Rectangle ([int]$c.x), ([int]$c.y), ([int]$c.w), ([int]$c.h)
$f.GetType().GetProperty('DoubleBuffered', [Reflection.BindingFlags]'NonPublic,Instance').SetValue($f, $true, $null)
$sw = [Diagnostics.Stopwatch]::StartNew()
$ia = New-Object Drawing.Imaging.ImageAttributes
$cm = New-Object Drawing.Imaging.ColorMatrix
$f.Add_Paint({ param($s, $e)
  $g = $e.Graphics
  $g.InterpolationMode = 'HighQualityBilinear'
  $t = $sw.Elapsed.TotalSeconds
  $g.DrawImage($frames[[int]([math]::Floor($t * 30)) % $frames.Count], [int]$c.bx, [int]$c.by, [int]$c.bs, [int]$c.bs)
  # the lines take turns, 3.6 s each, fading in and out; the first is already in (the page showed it)
  $per = 3.6; $k = [math]::Floor($t / $per); $u = $t - $k * $per
  $a = [math]::Min(1, ($per - $u) / 0.45); if ($k -gt 0) { $a = [math]::Min($a, $u / 0.45) }
  $img = $lines[$k % $lines.Count]
  $cm.Matrix33 = [single][math]::Max(0, $a); $ia.SetColorMatrix($cm)
  $g.DrawImage($img, (New-Object Drawing.Rectangle 0, ([int]$c.ly), $img.Width, $img.Height), 0, 0, $img.Width, $img.Height, [Drawing.GraphicsUnit]::Pixel, $ia)
  $g.DrawImage($cap, 0, [int]$c.cy, $cap.Width, $cap.Height)
})
$script:n = 0; $script:rel = $false
$tm = New-Object Windows.Forms.Timer
$tm.Interval = 15
$tm.Add_Tick({
  $f.Invalidate()
  $script:n++
  if ($script:n % 8 -ne 0) { return }
  $t = $sw.Elapsed.TotalSeconds
  if ((Test-Path (Join-Path $dir 'done')) -or $t -gt $c.max) { $tm.Stop(); $f.Close(); return }
  if ($c.relaunch -and -not $script:rel -and $t -gt $c.relaunch.after) {
    $script:rel = $true
    if ($c.relaunch.data) { $env:MY_USERDATA = $c.relaunch.data }
    Start-Process -FilePath $c.relaunch.exe -ArgumentList $c.relaunch.args
  }
})
$f.Add_Shown({ $tm.Start(); [IO.File]::WriteAllText((Join-Path $dir 'shown'), '1') })
[Windows.Forms.Application]::Run($f)
`;
const waitFile = (file, ms) => new Promise(resolve => {
  const end = Date.now() + ms;
  const tick = () => fs.existsSync(file) ? resolve(true) : Date.now() > end ? resolve(false) : setTimeout(tick, 40);
  tick();
});
let bridgeState = 'none';   // none -> loading -> ready | failed
// The page sends the pictures; the bridge loads them out of sight and waits for "go".
ipcMain.handle('update:prepare', async (_e, pack) => {
  if (process.platform !== 'win32' || !win || !updateReady) return false;
  try {
    const dir = bridgeDir();
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    pack.frames.forEach((b, i) => fs.writeFileSync(path.join(dir, `f${String(i).padStart(3, '0')}.jpg`), Buffer.from(b)));
    pack.lines.forEach((b, i) => fs.writeFileSync(path.join(dir, `l${i}.png`), Buffer.from(b)));
    fs.writeFileSync(path.join(dir, 'cap.png'), Buffer.from(pack.caption));
    // Window pixels on the screen (the page measured in device pixels of the window's inside).
    const { screen } = require('electron');
    const r = screen.dipToScreenRect(win, win.getContentBounds());
    const L = pack.layout;
    const cfg = { x: r.x, y: r.y, w: r.width, h: r.height, bx: L.bx, by: L.by, bs: L.bs, ly: L.ly, cy: L.cy,
      frames: pack.frames.length, lines: pack.lines.length, max: 240,
      relaunch: FAKE_UPDATE ? { exe: process.execPath, args: `"${app.getAppPath()}"`, after: 6, data: process.env.MY_USERDATA || '' } : null };
    fs.writeFileSync(path.join(dir, 'bridge.json'), JSON.stringify(cfg));
    // It must outlive this app. A child process does not: it sits in the app's job and goes with it,
    // and a "detached" PowerShell (no console) quietly does nothing (tested 2026-12-13). So Windows
    // itself starts it (WMI Win32_Process.Create): no parent, no job, its window hidden.
    const script = path.join(dir, 'bridge.ps1');
    fs.writeFileSync(script, '﻿' + BRIDGE_PS.replace('BRIDGE_DIR', dir.replace(/'/g, "''")), 'utf8');
    const cmd = `powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "${script}"`;
    const launch = `$si = New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ ShowWindow = [uint16]0 }
$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = '${cmd.replace(/'/g, "''")}'; ProcessStartupInformation = $si }
"RC $($r.ReturnValue)"`;
    require('child_process').execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', psEncoded(launch)],
      { windowsHide: true, timeout: 15000 }, (err, out) => { if (err || !/RC 0/.test(out)) console.warn('update bridge did not start', err && err.message, out); });
    bridgeState = 'loading';
    bridgeState = (await waitFile(path.join(dir, 'ready'), 15000)) ? 'ready' : 'failed';
    return bridgeState === 'ready';
  } catch (e) { console.warn('update bridge', e); bridgeState = 'failed'; return false; }
});
// The page reached the bridge's first picture: show the bridge over the window, then install.
ipcMain.handle('update:go', async () => {
  const dir = bridgeDir();
  if (bridgeState === 'ready') {
    fs.writeFileSync(path.join(dir, 'go'), '1');
    await waitFile(path.join(dir, 'shown'), 5000);
    // The new version opens where this one was.
    fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ to: updateReady, at: Date.now(), bounds: win.getBounds(), maximized: win.isMaximized() }));
    await new Promise(r => setTimeout(r, 120));   // one frame of the bridge painted before this window goes
  }
  doInstall();
  return true;
});
// Start of the new version: is there a bridge to take over from?
ipcMain.handle('update:welcome', () => readBridgeState() ? { version: app.getVersion(), to: bridgeAfter.to } : null);
ipcMain.on('update:bridge-done', () => {
  const dir = bridgeDir();
  if (win && !win.isDestroyed()) win.setOpacity(1);
  // the bridge goes a moment later, once this window is solid - never a frame of desktop between
  setTimeout(() => { try { fs.writeFileSync(path.join(dir, 'done'), '1'); fs.rmSync(path.join(dir, 'state.json'), { force: true }); } catch (_) { /* gone */ } }, 120);
  bridgeAfter = false;
  setTimeout(() => fs.rm(dir, { recursive: true, force: true }, () => {}), 5000);   // after the bridge has let go of its pictures
});
ipcMain.handle('app:update-ready', () => updateReady);

// ---------- Lifecycle ----------
app.whenReady().then(() => {
  const { protocol, net } = require('electron');
  protocol.handle('media', (req) => {
    const name = decodeURIComponent(req.url.slice('media://'.length)).replace(/[\\/]/g, '');
    // Evolution photos live in their own folder (see "Evolution" above).
    const evo = /^evo_\d{10,16}\.jpg$/.test(name) ? path.join(app.getPath('userData'), 'evolution', 'photos', name)
      : /^evot_\d{10,16}\.jpg$/.test(name) ? path.join(app.getPath('userData'), 'evolution', 'thumbs', 'evo_' + name.slice(5))
      : null;
    // media://name?w=720 - a SMALL COPY of a photo, for lists (the journal shows a 12-megapixel
    // photo 360 px wide; decoding it in full, for every photo in view, stalled the page). Made once
    // and kept in userData/thumbs; anything that cannot be made small is served as it is.
    const q = name.indexOf('?');
    if (q > 0) {
      const base = name.slice(0, q), w = Math.min(1600, Math.max(64, parseInt(new URLSearchParams(name.slice(q)).get('w'), 10) || 0));
      const src = path.join(app.getPath('userData'), 'media', base);
      const sendFile = file => net.fetch('file:///' + file.replace(/\\/g, '/'));
      if (!w || !/\.(jpe?g|png)$/i.test(base)) return sendFile(src);
      const dir = path.join(app.getPath('userData'), 'thumbs'), out = path.join(dir, `${base}.${w}.jpg`);
      if (fs.existsSync(out)) return sendFile(out);
      return (async () => {
        try {
          const { nativeImage } = require('electron');
          const img = nativeImage.createFromPath(src);
          const size = img.getSize();
          if (img.isEmpty() || size.width <= w) return sendFile(src);
          fs.mkdirSync(dir, { recursive: true });
          fs.writeFileSync(out, img.resize({ width: w, quality: 'good' }).toJPEG(84));
          return sendFile(out);
        } catch (_) { return sendFile(src); }
      })();
    }
    // CORS open so the page's Web Audio meter may read a voice note's level (wave.js). Without it
    // the browser treats media:// as foreign and an analysed <audio> plays SILENT.
    return net.fetch('file:///' + (evo || path.join(app.getPath('userData'), 'media', name)).replace(/\\/g, '/')).then(res => {
      const headers = new Headers(res.headers);
      headers.set('Access-Control-Allow-Origin', '*');
      return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
    });
  });

  const startHidden = process.argv.includes(HIDDEN_ARG);
  createWindow(startHidden);
  createTray();
  const s = settings();
  applyAutostart(s.startWithWindows !== false);
  const keys = s.shortcuts || {};
  if ('quickNote' in keys) globalWanted.quickNote = keys.quickNote || '';
  else if (s.quickCaptureShortcut !== undefined) globalWanted.quickNote = s.quickCaptureShortcut || '';
  if ('island' in keys) globalWanted.island = keys.island || '';
  registerQuickCapture(globalWanted.quickNote);
  // Control+Q - left hand, used by nothing in Windows or Chrome: out and open / away completely.
  // (Not Alt+Q: a bare Alt modifier in a global hotkey makes Windows see a "lone Alt tap" once the
  // other key is swallowed, which is the OS gesture for flashing the taskbar/menu - Ctrl doesn't
  // have that special-cased behavior in DefWindowProc, so it never triggers it.)
  registerIslandShortcut(globalWanted.island);   // Control+Q unless he changed it

  // The day can change while the app sits in the tray for a week - tell the page so it
  // re-renders "today" instead of showing yesterday's list.
  powerMonitor.on('resume', () => win && win.webContents.send('resume'));
  powerMonitor.on('unlock-screen', () => win && win.webContents.send('resume'));

  initUpdates();
  if (process.env.MY_SHOTS) runScreenshots(process.env.MY_SHOTS);
});

async function runScreenshots(spec) {
  // spec: comma list of steps, each "name" (a page id or "focus") or "js:<code>".
  const dir = app.getPath('userData');
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const log = [];
  const logFrom = (tag) => (e) => { if (e.level === 'error' || e.level === 'warning') log.push(`${tag}[${e.level}] ${e.message} (${e.sourceId}:${e.lineNumber})`); };
  win.webContents.on('console-message', logFrom(''));
  const hookIsland = setInterval(() => { if (island) { island.webContents.on('console-message', logFrom('island')); clearInterval(hookIsland); } }, 200);
  app.on('will-quit', () => fs.writeFileSync(path.join(dir, 'console.txt'), log.join('\n')));
  win.show();
  if (win.webContents.isLoading()) await new Promise(r => win.webContents.once('did-finish-load', r));
  await wait(1500);
  let n = 0;
  for (const step of spec.split('|')) {
    if (step.startsWith('js:')) { await win.webContents.executeJavaScript(step.slice(3)).catch(e => console.error(e)); await wait(900); continue; }
    if (step.startsWith('wait:')) { await wait(+step.slice(5)); continue; }
    // test steps for the window fit: "fullsize" = as big as the monitor, "maximize"; each logs the result
    if (step === 'fullsize' || step === 'maximize') {
      const { screen } = require('electron');
      if (step === 'maximize') win.maximize(); else win.setBounds(screen.getDisplayMatching(win.getBounds()).bounds);
      await wait(900);
      const d = screen.getDisplayMatching(win.getBounds());
      log.push(`FIT ${step}: win=${JSON.stringify(win.getBounds())} max=${win.isMaximized()} monitor=${JSON.stringify(d.bounds)} work=${JSON.stringify(d.workArea)}`);
      continue;
    }
    // move:x1,y1,x2,y2,ms - a real mouse glide (hover, :hover styles, the cursor effects), 60 moves a second
    if (step.startsWith('move:')) {
      const [x1, y1, x2, y2, ms] = step.slice(5).split(',').map(Number);
      const steps = Math.max(1, Math.round(ms / 16));
      for (let i = 0; i <= steps; i++) {
        win.webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(x1 + (x2 - x1) * i / steps), y: Math.round(y1 + (y2 - y1) * i / steps) });
        await wait(16);
      }
      continue;
    }
    if (step.startsWith('ijs:')) { if (island) await island.webContents.executeJavaScript(step.slice(4)).catch(e => console.error(e)); await wait(700); continue; }
    if (step.startsWith('ishot:')) {
      if (island) { const img = await island.webContents.capturePage(); fs.writeFileSync(path.join(dir, `${String(++n).padStart(2, '0')}-${step.slice(6)}.png`), img.toPNG()); }
      continue;
    }
    if (step.startsWith('shot:')) {
      const img = await win.webContents.capturePage();
      fs.writeFileSync(path.join(dir, `${String(++n).padStart(2, '0')}-${step.slice(5)}.png`), img.toPNG());
      continue;
    }
    win.webContents.send('navigate', step);
    await wait(1900);
    const img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(dir, `${String(++n).padStart(2, '0')}-${step}.png`), img.toPNG());
  }
  quitting = true;
  app.quit();
}

app.on('before-quit', () => { quitting = true; });
app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('window-all-closed', () => { /* stay alive in the tray */ });

// ---------- Windows Hello: fingerprint, face or the Windows PIN ----------
// The WinRT UserConsentVerifier through PowerShell - no native module to build. The answer is one
// word: Available / Verified / Canceled / DeviceNotPresent / NotConfiguredForUser ...
const HELLO_PS = `Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Security.Credentials.UI.UserConsentVerifier,Windows.Security.Credentials.UI,ContentType=WindowsRuntime]
$m = ([System.WindowsRuntimeSystemExtensions].GetMethods() | ? { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' })[0]
function W($op, $t) { $x = $m.MakeGenericMethod($t).Invoke($null, @($op)); $x.Wait(); $x.Result }
if ('MODE' -eq 'check') { W ([Windows.Security.Credentials.UI.UserConsentVerifier]::CheckAvailabilityAsync()) ([Windows.Security.Credentials.UI.UserConsentVerifierAvailability]) }
else { W ([Windows.Security.Credentials.UI.UserConsentVerifier]::RequestVerificationAsync('MSG')) ([Windows.Security.Credentials.UI.UserConsentVerificationResult]) }`;
function hello(mode, msg = '') {
  const ps = HELLO_PS.replace('MODE', mode).replace('MSG', String(msg).replace(/'/g, "''").slice(0, 120));
  return new Promise(resolve => require('child_process').execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', psEncoded(ps)],
    { windowsHide: true, timeout: mode === 'check' ? 15000 : 120000 }, (err, out) => resolve(err ? 'Error' : String(out).trim())));
}
// The Windows install id (HKLM MachineGuid) for device bans (deviceCheck function). Survives
// reinstalling the app; only a new Windows install changes it. The server keeps only a hash.
ipcMain.handle('device:id', () => new Promise((resolve) => {
  if (process.platform !== 'win32') return resolve('');
  require('child_process').execFile('reg', ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid'],
    { windowsHide: true }, (err, out) => resolve(err ? '' : ((/MachineGuid\s+REG_SZ\s+(\S+)/.exec(out) || [])[1] || '')));
}));
ipcMain.handle('hello:available', async () => process.platform === 'win32' && (await hello('check')) === 'Available');
// Windows draws its Hello prompt BEHIND an app window that has the focus - nobody saw it. So the
// app steps aside (minimised) while Windows asks, and comes straight back with the answer.
ipcMain.handle('hello:verify', async (_e, msg) => {
  const w = BrowserWindow.getFocusedWindow() || win;
  const was = w && !w.isMinimized();
  if (was) w.minimize();
  try { return (await hello('verify', msg)) === 'Verified'; }
  finally { if (was && !w.isDestroyed()) { w.restore(); w.focus(); } }
});
