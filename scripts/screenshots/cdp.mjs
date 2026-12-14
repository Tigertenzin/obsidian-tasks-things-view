// Talks to the demo Obsidian over the Chrome DevTools protocol (port 9333).
// usage: node cdp.mjs eval "<js>"  |  node cdp.mjs shot out.png [x y w h] [scale]
import fs from "node:fs";
const list = await (await fetch("http://127.0.0.1:9333/json")).json();
const page = list.find(t => t.type === "page");
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0; const pending = new Map();
ws.onmessage = (m) => { const r = JSON.parse(m.data); if (pending.has(r.id)) { pending.get(r.id)(r); pending.delete(r.id); } };
await new Promise(r => ws.onopen = r);
const call = (method, params={}) => new Promise(r => { const i=++id; pending.set(i, r); ws.send(JSON.stringify({id:i, method, params})); });
const [cmd, ...a] = process.argv.slice(2);
if (cmd === "eval") {
  const r = await call("Runtime.evaluate", { expression: `(async()=>{${a[0]}})()`, awaitPromise: true, returnByValue: true });
  console.log(JSON.stringify(r.result?.result?.value ?? r.result?.exceptionDetails?.exception?.description ?? r, null, 1));
} else if (cmd === "shot") {
  const p = { format: a[0].endsWith(".webp") ? "webp" : "png", quality: a[0].endsWith(".webp") ? 90 : undefined, captureBeyondViewport: false };
  if (a.length >= 5) p.clip = { x:+a[1], y:+a[2], width:+a[3], height:+a[4], scale: +(a[5]||2) };
  const r = await call("Page.captureScreenshot", p);
  fs.writeFileSync(a[0], Buffer.from(r.result.data, "base64")); console.log("wrote", a[0]);
}
ws.close();
