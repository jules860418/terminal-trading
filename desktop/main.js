// Terminal Trading - application de bureau.
// Demarre le serveur Python (port 8000) et l'interface Next.js (port 3000),
// les affiche dans une fenetre dediee, et les arrete a la fermeture.
const { app, BrowserWindow, shell, dialog } = require("electron");
const { spawn, spawnSync } = require("child_process");
const path = require("path");
const fs = require("fs");
const http = require("http");

const ROOT = path.resolve(__dirname, "..");
const BACKEND_DIR = path.join(ROOT, "backend");
const FRONTEND_DIR = path.join(ROOT, "frontend");
const BACKEND_URL = "http://127.0.0.1:8000/api/status";
const FRONTEND_URL = "http://127.0.0.1:3000";
const LOG_FILE = path.join(__dirname, "launcher.log");
// --lan : rend l'interface accessible aux autres appareils du Wi-Fi (iPhone)
const LAN = process.argv.includes("--lan");

function lanAddress() {
  for (const list of Object.values(require("os").networkInterfaces())) {
    for (const a of list || []) {
      if (a.family === "IPv4" && !a.internal && /^(192\.168|10\.|172\.(1[6-9]|2\d|3[01]))/.test(a.address)) return a.address;
    }
  }
  return null;
}

app.setAppUserModelId("TerminalTrading.Desktop");

const children = []; // processus lances par nous (a arreter en quittant)
let splash = null;
let win = null;
let quitting = false;

fs.writeFileSync(LOG_FILE, `--- ${new Date().toISOString()} ---\n`);
function log(line) {
  fs.appendFileSync(LOG_FILE, line.endsWith("\n") ? line : line + "\n");
}

function setStatus(text) {
  log("[status] " + text);
  if (splash && !splash.isDestroyed()) {
    splash.webContents.executeJavaScript(`setStatus(${JSON.stringify(text)})`).catch(() => {});
  }
}

function ping(url) {
  return new Promise((resolve) => {
    const req = http.get(url, { timeout: 2000 }, (res) => {
      res.resume();
      resolve(res.statusCode < 500);
    });
    req.on("error", () => resolve(false));
    req.on("timeout", () => { req.destroy(); resolve(false); });
  });
}

async function waitFor(url, seconds, proc) {
  for (let i = 0; i < seconds; i++) {
    if (await ping(url)) return true;
    if (proc && proc.exitCode !== null) return false; // le processus est mort
    await new Promise((r) => setTimeout(r, 1000));
  }
  return false;
}

function run(name, command, args, cwd, env = {}) {
  const proc = spawn(command, args, {
    cwd,
    env: { ...process.env, ...env },
    windowsHide: true,
    shell: false,
  });
  proc.stdout.on("data", (d) => log(`[${name}] ${d}`));
  proc.stderr.on("data", (d) => log(`[${name}] ${d}`));
  proc.on("exit", (code) => log(`[${name}] termine (code ${code})`));
  children.push(proc);
  return proc;
}

// node.exe + script next, sans passer par npm.cmd (evite une fenetre console)
const NODE = process.env.TT_NODE || "node";
const NEXT_BIN = path.join(FRONTEND_DIR, "node_modules", "next", "dist", "bin", "next");

function newestMtime(dir) {
  let newest = 0;
  if (!fs.existsSync(dir)) return 0;
  const stat = fs.statSync(dir);
  if (!stat.isDirectory()) return stat.mtimeMs;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
    newest = Math.max(newest, newestMtime(path.join(dir, entry.name)));
  }
  return newest;
}

function frontendBuildIsStale() {
  const buildId = path.join(FRONTEND_DIR, ".next", "BUILD_ID");
  if (!fs.existsSync(buildId)) return true;
  const built = fs.statSync(buildId).mtimeMs;
  const sources = ["app", "components", "lib", "public", "next.config.mjs", "package.json", "tsconfig.json"]
    .map((p) => newestMtime(path.join(FRONTEND_DIR, p)));
  return Math.max(...sources) > built;
}

function buildFrontend() {
  return new Promise((resolve) => {
    const proc = run("build", NODE, [NEXT_BIN, "build"], FRONTEND_DIR);
    proc.on("exit", (code) => {
      children.splice(children.indexOf(proc), 1);
      resolve(code === 0);
    });
    proc.on("error", () => resolve(false));
  });
}

async function startBackend() {
  if (await ping(BACKEND_URL)) { setStatus("Serveur Python deja en marche."); return true; }
  const py = path.join(BACKEND_DIR, ".venv", "Scripts", "python.exe");
  if (!fs.existsSync(py)) {
    throw new Error("L'environnement Python n'est pas installe. Lance start.bat une fois pour l'installer.");
  }
  setStatus("Demarrage du serveur Python...");
  const proc = run("backend", py, ["-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", "8000"], BACKEND_DIR);
  return waitFor(BACKEND_URL, 90, proc);
}

async function startFrontend() {
  if (await ping(FRONTEND_URL)) { setStatus("Interface deja en marche."); return true; }
  if (!fs.existsSync(NEXT_BIN)) {
    throw new Error("Les dependances de l'interface ne sont pas installees. Lance start.bat une fois pour les installer.");
  }
  if (frontendBuildIsStale()) {
    setStatus("Compilation de l'interface (1 a 3 minutes, seulement apres une mise a jour)...");
    if (!(await buildFrontend())) {
      throw new Error("La compilation de l'interface a echoue. Details dans desktop\\launcher.log.");
    }
  }
  setStatus("Demarrage de l'interface...");
  const proc = run("frontend", NODE, [NEXT_BIN, "start", "-p", "3000", "-H", LAN ? "0.0.0.0" : "127.0.0.1"], FRONTEND_DIR);
  return waitFor(FRONTEND_URL, 60, proc);
}

function stopChildren() {
  for (const proc of children) {
    if (proc.exitCode === null && proc.pid) {
      // /T : arrete aussi les sous-processus (workers Next, reloader uvicorn)
      spawnSync("taskkill", ["/PID", String(proc.pid), "/T", "/F"], { windowsHide: true });
    }
  }
}

function createSplash() {
  splash = new BrowserWindow({
    width: 460, height: 260, frame: false, resizable: false, show: false,
    backgroundColor: "#0b0e14", icon: path.join(__dirname, "icon.ico"),
  });
  splash.loadFile(path.join(__dirname, "splash.html"));
  splash.once("ready-to-show", () => splash.show());
}

function createMainWindow() {
  win = new BrowserWindow({
    width: 1600, height: 960, minWidth: 1024, minHeight: 640, show: false,
    title: "Terminal Trading", backgroundColor: "#0b0e14",
    icon: path.join(__dirname, "icon.ico"), autoHideMenuBar: true,
  });
  win.setMenuBarVisibility(false);
  // Liens externes (articles de news, sources) : navigateur par defaut
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (!url.startsWith(FRONTEND_URL)) { shell.openExternal(url); return { action: "deny" }; }
    return { action: "allow" };
  });
  win.webContents.on("will-navigate", (e, url) => {
    if (!url.startsWith(FRONTEND_URL)) { e.preventDefault(); shell.openExternal(url); }
  });
  // F5 recharge, F12 outils, Ctrl+molette zoome
  win.webContents.on("before-input-event", (e, input) => {
    if (input.type !== "keyDown") return;
    if (input.key === "F5") win.webContents.reload();
    if (input.key === "F12") win.webContents.toggleDevTools();
    if (input.key === "F11") win.setFullScreen(!win.isFullScreen());
  });
  if (LAN) {
    const ip = lanAddress();
    const t = ip ? `Terminal Trading  |  iPhone (même Wi-Fi) : http://${ip}:3000` : "Terminal Trading  |  accès iPhone : aucun réseau local détecté";
    win.on("page-title-updated", (e) => { e.preventDefault(); win.setTitle(t); });
    win.setTitle(t);
    log("[lan] " + t);
  }
  win.loadURL(FRONTEND_URL);
  win.once("ready-to-show", () => {
    win.maximize();
    win.show();
    if (splash && !splash.isDestroyed()) splash.close();
  });
  win.on("closed", () => { win = null; });
}

async function boot() {
  createSplash();
  try {
    const backendOk = await startBackend();
    if (!backendOk) setStatus("Le serveur Python ne repond pas : l'interface s'ouvre sans donnees.");
    const frontOk = await startFrontend();
    if (!frontOk) throw new Error("L'interface ne demarre pas. Details dans desktop\\launcher.log.");
    if (LAN) {
      // L'interface déjà en marche peut n'écouter que sur ce PC (lancée par le raccourci normal) : l'iPhone ne la verrait pas.
      const ip = lanAddress();
      if (ip && !(await ping(`http://${ip}:3000`))) {
        dialog.showMessageBoxSync({
          type: "warning", title: "Terminal Trading - accès iPhone",
          message: "L'interface tourne déjà en mode « PC seulement » : l'iPhone ne peut pas s'y connecter.",
          detail: "Ferme toutes les fenêtres Terminal Trading, puis relance uniquement le raccourci « Terminal Trading (accès iPhone) ».",
        });
      }
    }
    setStatus("Ouverture...");
    createMainWindow();
  } catch (err) {
    log("[erreur] " + err.message);
    if (splash && !splash.isDestroyed()) splash.close();
    dialog.showErrorBox("Terminal Trading", err.message);
    app.quit();
  }
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", (_e, argv) => {
    if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
    if (argv.includes("--lan") && !LAN) {
      dialog.showMessageBox(win || undefined, {
        type: "info", title: "Terminal Trading - accès iPhone",
        message: "L'appli est déjà ouverte en mode « PC seulement ».",
        detail: "Pour l'iPhone : ferme cette fenêtre, puis relance le raccourci « Terminal Trading (accès iPhone) ». L'adresse à ouvrir dans Safari s'affichera dans la barre de titre.",
      });
    }
  });
  app.whenReady().then(boot);
  app.on("window-all-closed", () => { if (win === null || quitting) app.quit(); });
  app.on("before-quit", () => { quitting = true; stopChildren(); });
  process.on("exit", stopChildren);
}
