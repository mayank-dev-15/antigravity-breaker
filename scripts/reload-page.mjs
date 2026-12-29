// Force-reload page after pushing UI: old injected scripts have a built-in 1.2s poll and will overwrite new nodes without a reload
const l = await (await fetch('http://127.0.0.1:9222/json')).json()
const p = l.find((x) => x.type === 'page' && /^https?:\/\/127\.0\.0\.1/.test(String(x.url)))
const ws = new WebSocket(p.webSocketDebuggerUrl)
await new Promise((r) => { ws.onopen = r })
ws.send(JSON.stringify({ id: 1, method: 'Page.reload', params: { ignoreCache: true } }))
console.log('reload sent')
setTimeout(() => { try { ws.close() } catch {} ; process.exit(0) }, 1500)
