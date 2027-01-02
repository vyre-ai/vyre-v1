// A small chat app built the way web-built desktop apps are: one window, a rich text box that is no form field, a Send button, Enter sends.
// It writes down what really arrived, so the test never has to believe the tool.
const { app, BrowserWindow, ipcMain } = require("electron");
const fs = require("node:fs"), path = require("node:path");
const LOG = process.env.CHAT_LOG || path.join(__dirname, "arrived.jsonl");
app.whenReady().then(() => {
  const w = new BrowserWindow({ width: 900, height: 640, x: 60, y: 60, show: false, title: "Test Chat", webPreferences: { nodeIntegration: true, contextIsolation: false } });
  w.loadFile("index.html"); w.once("ready-to-show", () => w.showInactive());
  ipcMain.on("arrived", (_e, m) => fs.appendFileSync(LOG, JSON.stringify(m) + "\n"));
});
app.on("window-all-closed", () => app.quit());
