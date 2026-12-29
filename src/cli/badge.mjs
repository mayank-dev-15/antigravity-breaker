// badge: check/push badge on demand. push uses CDP only for immediate preview; the canonical copy remains inside asar
import { EXIT } from '../util/args.mjs'
import { log } from '../util/log.mjs'
import { BADGE_JS, badgeJsFor, MARK } from '../layers/badge.mjs'
import { openAsar, readEntry } from '../host/asar/read.mjs'
import { existsSync } from 'node:fs'

const CDP = (cfg) => Number(cfg?.badge?.cdp) || 9222

export async function probeCdp(cfg) {
  const port = CDP(cfg)
  try {
    const res = await fetch(`http://127.0.0.1:${port}/json`, { signal: AbortSignal.timeout(3000) })
    const list = await res.json()
    const allPages = Array.isArray(list) ? list.filter((t) => t && t.type === 'page') : []
    // Since 2.41.1 pages use http://127.0.0.1:<port>; 2.39 and earlier used https; both count as host pages
    const hostPages = allPages.filter((t) => /^https?:\/\/127\.0\.0\.1/.test(String(t.url)))
    const foreignPages = allPages.filter((t) => !/^https?:\/\/127\.0\.0\.1/.test(String(t.url)))
    return { open: true, port, hostPages, foreignPages }
  } catch {
    return { open: false, port, hostPages: [], foreignPages: [] }
  }
}

function evaluate(target, expression) {
  return new Promise((resolve) => {
    let settled = false
    const ws = new WebSocket(target.webSocketDebuggerUrl)
    const done = (v) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try { ws.close() } catch {}
      resolve(v)
    }
    const timer = setTimeout(() => done('timeout'), 6000)
    timer.unref?.()
    ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise: true } }))
    ws.onmessage = (m) => { try { const j = JSON.parse(m.data); if (j.id === 1) done(j.result?.result?.value) } catch {} }
    ws.onerror = () => done('ws-error')
    ws.onclose = () => done('ws-closed')
  })
}

export async function run(cfg, { flags, opts, rest }) {
  const sub = rest[0] || 'status'
  const inAsar = existsSync(cfg.asarPath)
    ? (readEntry(openAsar(cfg.asarPath), '/dist/main.js')?.toString('utf8') || '').includes(MARK)
    : false

  if (sub === 'status') {
    const cdp = await probeCdp(cfg)
    const out = { inAsar, cdp: cdp.open ? cdp.port : null, foreignCdp: cdp.open && !cdp.hostPages.length && cdp.foreignPages.length > 0, pages: [] }
    for (const p of cdp.hostPages) {
      out.pages.push({ url: p.url, found: await evaluate(p, `!!document.getElementById('agarmor-badge')`) })
    }
    if (flags.json) { console.log(JSON.stringify(out, null, 2)); return EXIT.OK }
    log.raw('installed in asar: ' + (inAsar ? 'yes' : 'no'))
    if (!cdp.open) log.raw(`CDP not open (for live check, use app restart --cdp=${cdp.port})`)
    else if (out.foreignCdp) log.raw(`CDP port ${cdp.port} is occupied by another browser (not Antigravity, e.g. ${String(cdp.foreignPages[0].url || '').slice(0, 60)})`)
    for (const p of out.pages) log.raw(`  ${p.found ? 'yes' : 'no'}  ${p.url.slice(0, 60)}`)
    return EXIT.OK
  }

  if (sub === 'push') {
    const cdp = await probeCdp(cfg)
    if (!cdp.open) { log.error(`CDP not open: run app restart --cdp=${cdp.port} first`); return EXIT.ACTION }
    if (!cdp.hostPages.length) {
      log.warn(cdp.foreignPages.length
        ? `CDP port ${cdp.port} is occupied by another browser (not Antigravity); you can configure badge.cdp in agarmor.config.json`
        : 'No injectable pages found')
      return EXIT.ACTION
    }
    for (const p of cdp.hostPages) {
      await evaluate(p, badgeJsFor(cfg))
      const ok = await evaluate(p, `!!document.getElementById('agarmor-badge')`)
      log[ok ? 'ok' : 'warn'](`${ok ? 'injected' : 'not found after injection'}  ${p.url.slice(0, 60)}`)
    }
    return EXIT.OK
  }

  if (sub === 'check') {
    const cdp = await probeCdp(cfg)
    const foreignCdp = cdp.open && !cdp.hostPages.length && cdp.foreignPages.length > 0
    const out = { inAsar, cdp: cdp.open ? cdp.port : null, foreignCdp, mode: 'live', pages: [], pass: false }
    for (const p of cdp.hostPages) {
      const raw = await evaluate(p, `(async () => {
        const d0 = document.getElementById('agarmor-badge')
        if (!d0) return JSON.stringify({ has: false })
        await new Promise((r) => setTimeout(r, 700)) // wait for entrance animation to finish so transform doesn't affect hit testing
        const d = document.getElementById('agarmor-badge')
        if (!d) return JSON.stringify({ has: false, vanished: true })
        // When the window is minimized/occluded, the renderer is hidden: rAF and animation timelines freeze at 0,
        // leaving the entrance animation at opacity:0 and causing a false-negative visibility check. Finish animations first before measuring.
        try { for (const a of d.getAnimations()) a.finish() } catch {}
        const r = d.getBoundingClientRect(), cs = getComputedStyle(d)
        const inside = r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight
        const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
        return JSON.stringify({ has: true, rect: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)],
                 inside, covered: at !== d && !d.contains(at),
                 visible: cs.visibility === 'visible' && (Number(cs.opacity) > 0.3 || document.visibilityState === 'hidden'),
                 hiddenPage: document.visibilityState === 'hidden', text: d.textContent })
      })()`)
      let parsed = {}
      try { parsed = JSON.parse(raw) } catch { parsed = { err: String(raw) } }
      out.pages.push({ url: p.url, ...parsed })
    }
    if (out.pages.length > 0) {
      out.pass = Boolean(inAsar) &&
        out.pages.every((p) => p.has && p.inside && !p.covered && p.visible && String(p.text || '').trim() === 'MAYANK')
    } else if (!cdp.open || foreignCdp) {
      // Normal launch does not open CDP, or 9222 is occupied by Chrome/another browser: pass static check if installed in asar to avoid false FAIL
      out.mode = 'static'
      out.pass = Boolean(inAsar)
    }
    if (flags.json) { console.log(JSON.stringify(out, null, 2)); return out.pass ? EXIT.OK : EXIT.ACTION }
    log.raw('installed in asar: ' + (inAsar ? 'yes' : 'no'))
    if (!cdp.open) {
      log.raw(`CDP not open (normal launch does not open ${cdp.port}; for live render check, run app restart --cdp=${cdp.port})`)
    } else if (foreignCdp) {
      log.raw(`CDP port ${cdp.port} is occupied by another browser (not Antigravity, e.g. ${String(cdp.foreignPages[0].url || '').slice(0, 50)}; configure badge.cdp in agarmor.config.json)`)
    }
    for (const p of out.pages) {
      const state = p.has ? (p.inside && !p.covered && p.visible ? 'visible' : `abnormal inside=${p.inside} covered=${p.covered} visible=${p.visible}`) : 'missing'
      log.raw(`  ${state}  ${p.url.slice(0, 60)}${p.rect ? '  rect=' + p.rect.join(',') : ''}`)
    }
    log.raw(out.pass
      ? (out.mode === 'static' ? 'badge check PASS (static check: installed in asar; not connected to Antigravity CDP, skipping render layer)' : 'badge check PASS')
      : 'badge check FAIL')
    return out.pass ? EXIT.OK : EXIT.ACTION
  }

  log.error('badge <status|push|check>')
  return EXIT.FATAL
}
