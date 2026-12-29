// Prueba el .exe en un Windows de verdad: que abra la ventana de Edge, que MK Chess conteste una
// jugada y que al cerrar la ventana no quede nada corriendo. Uso: node probar.js <MK-Chess.exe>
const { spawn, execFileSync } = require("child_process"), pw = require("playwright-core");
const URL_ = "http://127.0.0.1:47613/", ps = (c) => execFileSync("powershell", ["-NoProfile", "-Command", c], { encoding: "utf8" }).trim();
const dormir = (ms) => new Promise((ok) => setTimeout(ok, ms));
const verificar = (si, que) => { if (!si) throw new Error(que); console.log("  ✓", que); };
(async () => {
  const exe = spawn(process.argv[2], [], { stdio: "ignore" }); let salio = false; exe.on("exit", () => { salio = true; });
  await dormir(20000);
  verificar(!salio, "el programa sigue abierto");
  const mias = `Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" | Where-Object { $_.CommandLine -like '*--app=http://127.0.0.1:47613*' }`;
  verificar(ps(`(${mias} | Measure-Object).Count`) !== "0", "abrió la ventana de Edge");
  ps(`Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $i=New-Object System.Drawing.Bitmap $b.Width,$b.Height; [System.Drawing.Graphics]::FromImage($i).CopyFromScreen(0,0,0,0,$i.Size); $i.Save("$pwd\\pantalla.png")`);
  const nav = await pw.chromium.launch({ channel: "msedge" }), p = await nav.newPage({ viewport: { width: 1366, height: 768 } }), errores = [];
  p.on("pageerror", (e) => errores.push(e.message));
  // sin internet: solo se deja pasar lo que sirve el .exe
  await p.context().route((u) => u.hostname !== "127.0.0.1", (r) => r.abort());
  await p.goto(URL_); await p.waitForFunction(() => typeof fen !== "undefined" && fen && legales.length);
  await p.evaluate(() => { document.querySelectorAll("dialog[open]").forEach((d) => d.close()); empezarPartida(INICIAL, "w", 300); });
  await p.waitForFunction(() => legales.includes("e2e4") && !moviendo && !historial.length); await p.evaluate(() => { mover("e2e4"); });
  await p.waitForFunction(() => historial.length === 2 && !pensando); verificar(true, "MK Chess contesta la jugada sin internet");
  await p.screenshot({ path: "partida.png" });
  await p.goto(URL_ + "ejercicios.html?tema=fork"); await p.waitForFunction(() => E && E.fen); verificar(true, "abren los ejercicios");
  verificar(!errores.length, "sin errores en la página " + errores.join(" | "));
  await nav.close();
  ps(`Get-Process msedge | Where-Object { $_.MainWindowTitle -like '*MK Chess*' } | ForEach-Object { [void]$_.CloseMainWindow() }`);
  for (let i = 0; i < 30 && !salio; i++) await dormir(1000);
  verificar(salio, "al cerrar la ventana se cierra el programa");
  console.log("OK: Windows"); process.exit(0);
})().catch((e) => { console.error("FALLA", e.message); process.exit(1); });
