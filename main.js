const { app, BrowserWindow } = require("electron");
const path = require("path");
const serveModule = require("electron-serve");
const serve = serveModule.default || serveModule;

const loadURL = serve({ directory: "out" });

async function createWindow() {
  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    icon: path.join(__dirname, "build", "icon.ico"),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
    },
  });

  await loadURL(win);
}

app.whenReady().then(createWindow);

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});