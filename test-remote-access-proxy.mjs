/**
 * Standalone end-to-end test for dsh-remote-access-proxy.
 *
 * Mocks the DSH upstream (launch-token exchange + dsh-auth cookie gate) and the
 * DSH 0.1.7 host contract around the plugin — a Cordis Config of volatile
 * references, `loader/volatile-update`, the profile configuration editor, the
 * page-policy call, and the connection service — then exercises the proxy
 * server itself.
 *
 * Run: node test-remote-access-proxy.mjs
 *
 * It loads the plugin beside this file — the copy a pnpm install of this bundle
 * deploys — so module resolution matches production when run from an installed
 * bundle, or after a local install. DSH_PLUGIN points at any other copy. The
 * plugin appends to its access.log; the harness snapshots that file (and clears
 * the rotated access.log.1…) and restores it on exit, so test activity leaves no
 * trace.
 */

import http from "node:http"
import { randomBytes } from "node:crypto"
import { dirname, join } from "node:path"
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { networkInterfaces, tmpdir } from "node:os"
import { fileURLToPath, pathToFileURL } from "node:url"
import vm from "node:vm"

const PLUGIN_URL = process.env.DSH_PLUGIN
  ? pathToFileURL(process.env.DSH_PLUGIN).href
  : new URL("./plugin/dsh-remote-access-proxy.mjs", import.meta.url).href
const REAL_LOG = join(dirname(fileURLToPath(PLUGIN_URL)), "access.log")
/** Rotated files the plugin can create; the harness restores the whole ring. */
const LOG_RING = 5
let LOG_BEFORE = ""
try {
  LOG_BEFORE = readFileSync(REAL_LOG, "utf8")
} catch {
  /* no log yet — the plugin creates it on first write */
}
function restoreLog() {
  try {
    writeFileSync(REAL_LOG, LOG_BEFORE)
  } catch {
    /* best effort */
  }
  for (let i = 1; i <= LOG_RING; i += 1) {
    try {
      rmSync(`${REAL_LOG}.${i}`, { force: true })
    } catch {
      /* not there */
    }
  }
}
function logSize(suffix = "") {
  try {
    return statSync(REAL_LOG + suffix).size
  } catch {
    return -1
  }
}
const LAUNCH_TOKEN = "TEST_LAUNCH_TOKEN_0123456789abcdef0123456789abcdef"
/** Profile entry id the bundle mounts the host plugin as; also its settings namespace. */
const ROW_ID = "remote-access-proxy"
/** Bundle package name (the row page key is `<package>#<row id>`). */
const BUNDLE = "dsh-remote-access-proxy"

let passed = 0
let failed = 0
function check(name, cond, extra = "") {
  if (cond) {
    passed += 1
    console.log(`  PASS ${name}`)
  } else {
    failed += 1
    console.log(`  FAIL ${name} ${extra}`)
  }
}
function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms))
}

/** Mock DSH upstream: token exchange + authority-bound cookie gate. */
function createMockDsh() {
  let validCookie = null // cookie value the mock currently accepts
  let rejectHeld = false // test knob: reject whatever cookie the client holds
  let exchanges = 0 // launch-token exchanges served (proves who was forwarded to)
  const cookieName = "dsh-auth-mock"

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://dsh.invalid")
    const cookie = (req.headers.cookie || "").split(";").find((c) => c.trim().startsWith(cookieName + "="))

    // launch-token exchange on GET /?token=...
    if (url.pathname === "/" && url.searchParams.get("token") === LAUNCH_TOKEN && !cookie) {
      exchanges += 1
      validCookie = "v1.mockbody.sig-" + randomBytes(8).toString("hex")
      res.writeHead(303, {
        location: "./",
        "set-cookie": `${cookieName}=${validCookie}; Max-Age=2592000; Path=/; HttpOnly; SameSite=Strict`,
      })
      res.end()
      return
    }

    const authed = cookie !== undefined && cookie.split("=")[1].trim() === validCookie && !rejectHeld

    // index: serve only when the cookie validates
    if (url.pathname === "/") {
      if (authed) {
        res.writeHead(200, { "content-type": "text/html" })
        res.end("<html>index ok</html>")
      } else {
        res.writeHead(401, { "content-type": "text/plain" })
        res.end("dsh web authentication required\n")
      }
      return
    }

    // /api: requires the browser-auth cookie
    if (url.pathname.startsWith("/api/")) {
      if (authed) {
        res.writeHead(200, { "content-type": "application/json" })
        res.end(JSON.stringify({ ok: true, path: url.pathname, q: Object.fromEntries(url.searchParams) }))
      } else {
        res.writeHead(401, { "content-type": "text/plain" })
        res.end("unauthorized\n")
      }
      return
    }

    res.writeHead(200, { "content-type": "text/plain" })
    res.end("asset " + url.pathname)
  })

  server.on("upgrade", (req, socket) => {
    const cookie = (req.headers.cookie || "").split(";").find((c) => c.trim().startsWith(cookieName + "="))
    const authed = cookie !== undefined && cookie.split("=")[1].trim() === validCookie && !rejectHeld
    if (!authed) {
      socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n")
      socket.destroy()
      return
    }
    socket.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n")
    socket.pipe(socket)
  })

  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve({
      port: server.address().port,
      server,
      get rejectHeld() {
        return rejectHeld
      },
      set rejectHeld(v) {
        rejectHeld = v
      },
      get exchanges() {
        return exchanges
      },
    }))
  })
}

/** Both names DSH 0.4.0 resolves the authentication service under. */
const AUTHENTICATION_KEYS = ["connection:authentication", "connection.authentication"]

/**
 * The DSH 0.1.7 host contract around one plugin instance: a Config of volatile
 * `{ get() }` references, the configuration editor that persists edits into the
 * profile patch, the loader notification a volatile-only edit lands as, and the
 * optional settings service this plugin only asks for a page policy.
 *
 * `_commit(patch)` is the Loader half: it moves the references and re-fires
 * `loader/volatile-update`, exactly as `Entry._commitVolatile` does.
 *
 * `webServer` models the host's `webserver` row: `port` is the port the OS
 * actually bound (undefined until `listen` returns), and `active: false` mimics
 * a fiber that has not reached ACTIVE, where the strict `ctx.get` sees nothing.
 */
function createCtx(initial, connection, { webStartup, webServer, documentPath, deferAuthentication, authenticationKeys = AUTHENTICATION_KEYS } = {}) {
  const state = { ...initial }
  const refs = {}
  for (const field of Object.keys(state)) refs[field] = { get: () => state[field] }
  const handlers = new Map()
  const writes = []
  const pagePolicies = []
  const injected = []
  const stats = { escapes: 0, nestedRejections: 0 }
  // Mirrors `dsh-hmr`: an AsyncLocalStorage marking the caller as inside a
  // hot-reload transaction, the `exit()` escape hatch the Loader itself uses
  // (`watchConfig`), and the guard that rejects re-entrant edits.
  let inTransaction = false
  const executing = {
    getStore: () => (inTransaction ? true : undefined),
    run(_value, fn) {
      const before = inTransaction
      inTransaction = true
      try {
        return fn()
      } finally {
        inTransaction = before
      }
    },
    exit(fn) {
      const before = inTransaction
      inTransaction = false
      stats.escapes += 1
      try {
        return fn()
      } finally {
        inTransaction = before
      }
    },
  }
  const hmr = { executing }
  const settingsStub = {
    configure(presentation, owner) {
      pagePolicies.push({ presentation, owner })
      return () => {}
    },
  }
  const ctx = {
    // Cordis rejects access before the owning scope declares the service.
    connection: new Proxy(connection, {
      get(target, property, receiver) {
        if (property === "authentication") throw new Error('cannot get property "connection.authentication" without inject')
        return Reflect.get(target, property, receiver)
      },
    }),
    fiber: { entry: { options: { id: ROW_ID, name: BUNDLE, config: undefined } } },
    root: { loader: { await: () => Promise.resolve() } },
    get(name, strict = true) {
      if (name === "configEditor") return editor
      if (name === "hmr") return hmr
      if (name === "webStartup") return webStartup
      if (name === "webServer") {
        if (webServer === undefined) return undefined
        return strict && webServer.active === false ? undefined : webServer
      }
      return undefined
    },
    inject(deps, callback) {
      injected.push([...deps])
      if (deps.includes("settings")) callback({ settings: settingsStub, effect: (fn) => { fn() } })
      if (deps.some((dep) => authenticationKeys.includes(dep)) && connection.authentication !== undefined) {
        // Real DSH may resolve the optional injection after the server starts.
        if (deferAuthentication) setTimeout(() => callback({ ...ctx, connection }), 50)
        else callback({ ...ctx, connection })
      }
    },
    on(event, fn) {
      const list = handlers.get(event) ?? []
      list.push(fn)
      handlers.set(event, list)
    },
    // Cordis runs an effect at once and keeps the disposer it returns.
    effect(fn) {
      const dispose = fn()
      if (typeof dispose === "function") disposers.push(dispose)
    },
    _refs: refs,
    _state: state,
    /** The live `webserver` row, poked by tests to model the OS binding a port late. */
    _webServer: webServer,
    _writes: writes,
    _pagePolicies: pagePolicies,
    _injected: injected,
    _stats: stats,
    /** Put the caller inside a hot-reload transaction (as the Loader mounts us). */
    _setTransaction(value) {
      inTransaction = value
    },
    /** Loader's volatile commit: move the references, then notify the owner. */
    _commit(patch) {
      Object.assign(state, patch)
      for (const fn of handlers.get("loader/volatile-update") ?? []) fn([["config"]])
    },
    _disposeAll() {
      while (disposers.length > 0) disposers.pop()()
    },
  }
  const disposers = []
  const editor = {
    documentPath,
    async edit(target, change) {
      if (executing.getStore()) {
        stats.nestedRejections += 1
        throw new Error("HMR transactions cannot be nested")
      }
      const next = change({ ...(target.options.config ?? {}) }, {})
      target.options.config = next
      writes.push(next)
    },
  }
  return ctx
}

/**
 * Wrap a mock context the way Cordis 4.0.0-rc.12 (DSH 0.2.3) presents it to a
 * plugin: the root context sits under `Symbol.for("cordis.root")`, and reading
 * the string key `root` throws because a plugin cannot inject it. Optional
 * chaining does not help against a throwing getter.
 */
function withSymbolRoot(ctx, root) {
  delete ctx.root
  return new Proxy(ctx, {
    get(target, property, receiver) {
      if (property === "root") throw new Error('cannot get property "root" without inject')
      if (property === Symbol.for("cordis.root")) return root
      return Reflect.get(target, property, receiver)
    },
  })
}

function httpReq(port, { method = "GET", path = "/", headers = {}, body, hostname = "127.0.0.1" } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname, port, method, path, headers }, (res) => {
      let data = ""
      res.on("data", (c) => (data += c))
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: data }))
    })
    req.on("error", reject)
    if (body) req.write(body)
    req.end()
  })
}

/** Read the package's own layout around the loaded plugin: bundle patch + metadata. */
function readPackage(root, pluginDir) {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"))
  const patchRel = pkg.dsh?.bundle?.patch
  const patchPath = typeof patchRel === "string" ? join(root, patchRel) : undefined
  const patch = patchPath !== undefined && existsSync(patchPath) ? readFileSync(patchPath, "utf8") : ""
  const rows = [...patch.matchAll(/id:\s*(\S+)\s*\n\s*name:\s*(\S+)/g)].map((m) => ({ id: m[1], name: m[2] }))
  const clientRel = pkg.exports?.["./client"]
  const clientPath = typeof clientRel === "string" ? join(root, clientRel) : ""
  const clientSource = existsSync(clientPath) ? readFileSync(clientPath, "utf8") : ""
  return { pkg, root, patchPath, patch, rows, clientPath, clientSource }
}

/** A free loopback port, closed again so a listener can bind it deterministically. */
function freePort() {
  return new Promise((resolve) => {
    const s = http.createServer()
    s.listen(0, "127.0.0.1", () => {
      const p = s.address().port
      s.close(() => resolve(p))
    })
  })
}

async function main() {
  const mock = await createMockDsh()
  console.log(`mock DSH upstream on 127.0.0.1:${mock.port}, launch token present`)

  const plugin = await import(PLUGIN_URL)
  const pluginDir = dirname(fileURLToPath(PLUGIN_URL))
  const root = dirname(pluginDir)
  const layout = readPackage(root, pluginDir)

  // Reserve an explicit free port so the proxy's bound port is deterministic.
  const proxyPort = await freePort()

  // The 0.2 connection also carries the authenticated /api Fetch registry the
  // status route rides; keep every registration so the test can call it.
  const routes = new Map()
  const connection = {
    authenticatedUrl(base) {
      return `${base}/?token=${LAUNCH_TOKEN}`
    },
    fetch: {
      register(route) {
        routes.set(route.path, route)
        return async () => {
          if (routes.get(route.path) === route) routes.delete(route.path)
        }
      },
    },
  }
  /** Read the status document the configuration page polls. */
  async function readStatus() {
    const route = routes.get(plugin.STATUS_ROUTE)
    if (route === undefined) return undefined
    const response = await route.fetch(new Request("http://127.0.0.1" + plugin.STATUS_ROUTE))
    return await response.json()
  }
  // secretPath / cookieValue empty on purpose: the plugin must generate both and
  // persist them into the profile configuration.
  const ctx2 = createCtx(
    {
      enabled: true,
      allowFrom: "",
      password: "",
      listenPort: proxyPort,
      secretPath: "",
      cookieValue: "",
      upstreamHost: "127.0.0.1",
      upstreamPort: mock.port,
      tlsEnabled: false,
      tlsPfxPath: "",
      tlsPassphrase: "",
      logMaxBytes: 1024 * 1024,
      logKeep: 3,
    },
    connection,
  )
  // The Loader mounts this plugin inside an HMR transaction, and every volatile
  // commit arrives the same way; `configEditor.edit` refuses to run re-entrantly
  // ("HMR transactions cannot be nested"), so the write-back has to leave that
  // context first. Stay inside a transaction for the whole run to prove it.
  ctx2._setTransaction(true)
  plugin.apply(ctx2, ctx2._refs)
  console.log(`proxy listening on 127.0.0.1:${proxyPort}`)
  await sleep(150)

  // The generated values must be exactly what the gate accepts, and exactly what
  // went into the profile configuration.
  const writeBack = ctx2._writes[0] ?? {}
  const generatedPath = ctx2._state.secretPath || writeBack.secretPath
  const generatedCookie = ctx2._state.cookieValue || writeBack.cookieValue
  check("generates a gate path and persists it to the profile", typeof writeBack.secretPath === "string" && writeBack.secretPath.length === 12, JSON.stringify(writeBack))
  check("generates a gate cookie value and persists it", typeof writeBack.cookieValue === "string" && writeBack.cookieValue.length === 24, JSON.stringify(writeBack))
  check(
    "escapes the hot-reload transaction before editing the profile",
    ctx2._stats.escapes >= 1 && ctx2._stats.nestedRejections === 0,
    JSON.stringify(ctx2._stats),
  )
  // Emulate Loader reconciling the profile patch: commit what was written.
  ctx2._commit(writeBack)
  await sleep(150)

  // 1) ENTRY without any cookie -> 200 index + gate cookie set, DSH session warmed.
  let r = await httpReq(proxyPort, { path: `/${generatedPath}/` })
  check("entry through the generated path -> 200 index", r.status === 200 && r.body.includes("index ok"), `got ${r.status} ${r.body}`)
  const minted = Array.isArray(r.headers["set-cookie"]) ? r.headers["set-cookie"][0] : ""
  check(
    "entry remembers the device with a signed 30-day cookie, not the raw secret",
    /^dsh_et_gate=[0-9a-z]+\.[A-Za-z0-9_-]{43};/.test(minted) && minted.includes("Max-Age=2592000") && minted.includes("HttpOnly") && !minted.includes(generatedCookie),
    minted,
  )
  const GATE = minted.split(";")[0]
  r = await httpReq(proxyPort, { path: "/api/session/me", headers: { cookie: `dsh_et_gate=${generatedCookie}` } })
  check("the raw server secret is not a valid cookie", r.status === 403, `got ${r.status}`)

  // 1b) the gate path without its trailing slash redirects into it, so the
  //     client's `<base href="./">` assets stay under the gate.
  r = await httpReq(proxyPort, { path: `/${generatedPath}` })
  check("gate path without a slash -> 308 to the slash form", r.status === 308 && r.headers.location === `/${generatedPath}/`, `status=${r.status} loc=${r.headers.location}`)

  // 1c) the status route the page reads: running, with the address to open.
  let status = await readStatus()
  check("status route is registered on the authenticated /api channel", status !== undefined && plugin.STATUS_ROUTE === "/api/remote-access-proxy/status")
  check(
    "status reports listening with the entry address",
    status?.state === "listening" && Array.isArray(status.urls) && status.urls.length > 0 && status.urls.every((url) => url.startsWith("http://") && url.endsWith(`:${proxyPort}/${generatedPath}/`)),
    JSON.stringify(status),
  )

  // 2) PASS /api with only the gate cookie -> 200, DSH cookie injected upstream.
  r = await httpReq(proxyPort, { path: "/api/session/me", headers: { cookie: GATE } })
  check("pass /api with gate cookie -> 200", r.status === 200 && r.body.includes('"ok":true'), `got ${r.status} ${r.body}`)

  // 3) no cookie at all -> 403 (gate denies before upstream).
  r = await httpReq(proxyPort, { path: "/api/session/me" })
  check("api without cookie -> 403", r.status === 403, `got ${r.status}`)

  // 4) entry with token in query -> token stripped upstream, still 200.
  r = await httpReq(proxyPort, { path: `/${generatedPath}/?token=` + LAUNCH_TOKEN, headers: { cookie: GATE } })
  check("entry with ?token= still 200", r.status === 200, `got ${r.status}`)
  r = await httpReq(proxyPort, { path: "/api/tokencode", headers: { cookie: GATE } })
  const q = JSON.parse(r.body)
  check("token query stripped upstream", !("token" in q.q), `q=${JSON.stringify(q.q)}`)

  // 5) Location rewrite on entry: an upstream 303 Location '/' becomes the gate prefix.
  const mocked303 = await new Promise((resolve) => {
    const orig = http.createServer((req, res) => {
      const url = new URL(req.url, "http://x")
      if (url.pathname === "/") {
        res.writeHead(303, { location: "/" })
        res.end()
        return
      }
      res.writeHead(200)
      res.end("ok")
    })
    orig.listen(0, "127.0.0.1", () => resolve({ port: orig.address().port, server: orig }))
  })
  ctx2._commit({ upstreamPort: mocked303.port })
  await sleep(150)
  r = await httpReq(proxyPort, { path: `/${generatedPath}/?token=` + LAUNCH_TOKEN })
  check("303 location rewritten to the gate prefix", r.status === 303 && r.headers.location === `/${generatedPath}/`, `status=${r.status} loc=${r.headers.location}`)
  ctx2._commit({ upstreamPort: mock.port })
  mocked303.server.close()
  await sleep(150)

  // 6) self-heal: mock rejects the held cookie -> 401, then the next request re-exchanges -> 200.
  mock.rejectHeld = true
  r = await httpReq(proxyPort, { path: "/api/selfheal", headers: { cookie: GATE } })
  check("stale cookie -> upstream 401 surfaces", r.status === 401, `got ${r.status}`)
  await sleep(200) // background re-exchange
  mock.rejectHeld = false
  r = await httpReq(proxyPort, { path: "/api/selfheal", headers: { cookie: GATE } })
  check("self-heal: next request re-auths -> 200", r.status === 200, `got ${r.status} ${r.body}`)

  // 7) WS upgrade passes with the proxy-held cookie.
  const wsStatus = await new Promise((resolve) => {
    const req = http.request({ hostname: "127.0.0.1", port: proxyPort, path: "/wsx", headers: { connection: "Upgrade", upgrade: "websocket", cookie: GATE } })
    req.on("upgrade", (res, socket) => {
      socket.destroy()
      resolve(res.statusCode)
    })
    req.on("response", (res) => {
      resolve(res.statusCode)
    })
    req.on("error", () => resolve("error"))
    req.end()
  })
  check("ws upgrade passes with the gate cookie", wsStatus === 101, `got ${wsStatus}`)

  // 8) a volatile `enabled: false` commit stops the listener.
  ctx2._commit({ enabled: false })
  await sleep(150)
  const afterDisable = await httpReq(proxyPort, { path: `/${generatedPath}/` }).catch(() => ({ status: "conn-error" }))
  check("volatile enabled=false stops the listener", afterDisable.status === "conn-error", `got ${afterDisable.status}`)
  status = await readStatus()
  check("status reports disabled", status?.state === "disabled", JSON.stringify(status))

  // 8a) problems the page has to explain instead of failing silently.
  const badCtx = createCtx(
    { ...ctx2._state, enabled: true, listenPort: await freePort(), secretPath: "has/slash", cookieValue: "validcookie123" },
    connection,
  )
  routes.clear()
  plugin.apply(badCtx, badCtx._refs)
  await sleep(100)
  status = await readStatus()
  check("an invalid gate path is refused with a reason", status?.state === "error" && status.code === "bad-secret-path", JSON.stringify(status))
  badCtx._disposeAll()

  // Reserve the same dual-stack wildcard address as the real listener.
  // Windows may allow a wildcard listener alongside an IPv4-only fixture.
  const blocker = http.createServer()
  await new Promise(resolve => blocker.listen(0, "::", resolve))
  const busyPort = blocker.address().port
  const busyCtx = createCtx(
    { ...ctx2._state, enabled: true, listenPort: busyPort, secretPath: "abcd1234", cookieValue: "validcookie123" },
    connection,
  )
  plugin.apply(busyCtx, busyCtx._refs)
  // A busy port is retried for about two seconds (a hot-swapped predecessor may
  // still be releasing it) before it is reported.
  for (let i = 0; i < 40; i += 1) {
    await sleep(100)
    status = await readStatus()
    if (status?.state === "error") break
  }
  check("a busy port is reported, not swallowed", status?.state === "error" && status.code === "port-in-use" && status.listenPort === busyPort, JSON.stringify(status))
  check("a busy port comes with a free one to use instead", Number.isInteger(status?.suggestedPort) && status.suggestedPort !== busyPort, JSON.stringify(status))
  busyCtx._disposeAll()
  await new Promise(resolve => blocker.close(resolve))

  // A range Windows reserved (WSL mirrored networking, Hyper-V) fails like a busy
  // port with no listener behind it; its refused neighbours give it away.
  const refused = (from, to) => async (port) => port < from || port > to
  const windows = (port, isFree) => plugin.diagnosePort(port, { platform: "win32", isFree })
  for (const [where, port] of [["inside", 40961], ["at the start of", 39160], ["at the end of", 43255]]) {
    const found = await windows(port, refused(39160, 43255))
    check(`a port ${where} a reserved range is recognized`, found.reserved === true && found.suggestedPort === 13337, JSON.stringify(found))
  }
  check("a port held by one program is not called reserved", (await windows(40961, refused(40961, 40961))).reserved === false)
  check("seven refused ports in a row are not a reservation, eight are", (await windows(5003, refused(5000, 5006))).reserved === false && (await windows(5003, refused(5000, 5007))).reserved === true)
  check("the ends of the port space do not count as refused", (await windows(65535, refused(65535, 65535))).reserved === false && (await windows(1, refused(1, 1))).reserved === false)
  check("other systems have no reserved ranges", (await plugin.diagnosePort(40961, { platform: "linux", isFree: refused(39160, 43255) })).reserved === false)
  check("the free port skips the refused one and taken ones", (await windows(13337, refused(13337, 13339))).suggestedPort === 13340)
  check("no free port found means none is suggested", !("suggestedPort" in await windows(13337, async () => false)))

  // The same through the real listener: a run of ports nothing else can take.
  const holdRun = async (count) => {
    for (let base = 21000; base < 30000; base += count) {
      const held = []
      for (let port = base; port < base + count; port += 1) {
        const server = http.createServer()
        const ok = await new Promise((resolve) => {
          server.once("error", () => resolve(false))
          server.listen(port, "::", () => resolve(true))
        })
        if (!ok) break
        held.push(server)
      }
      if (held.length === count) return { base, release: () => Promise.all(held.map((server) => new Promise((resolve) => server.close(resolve)))) }
      await Promise.all(held.map((server) => new Promise((resolve) => server.close(resolve))))
    }
    throw new Error("no run of free ports for the fixture")
  }
  const run = await holdRun(12)
  const runCtx = createCtx(
    { ...ctx2._state, enabled: true, listenPort: run.base + 5, secretPath: "abcd1234", cookieValue: "validcookie123" },
    connection,
  )
  plugin.apply(runCtx, runCtx._refs)
  for (let i = 0; i < 40; i += 1) {
    await sleep(100)
    status = await readStatus()
    if (status?.state === "error") break
  }
  const expectedCode = process.platform === "win32" ? "port-reserved" : "port-in-use"
  check("a refused run reaches the page with its own reason and a free port", status?.code === expectedCode && Number.isInteger(status.suggestedPort) && (status.suggestedPort < run.base || status.suggestedPort >= run.base + 12), JSON.stringify(status))
  // A corrected port recovers without a restart.
  const recoveredPort = await freePort()
  runCtx._commit({ listenPort: recoveredPort })
  await sleep(150)
  status = await readStatus()
  check("choosing another port recovers in place", status?.state === "listening" && status.listenPort === recoveredPort && status.suggestedPort === undefined, JSON.stringify(status))
  // Disposed while the ports are still being probed: the late answer is dropped.
  runCtx._commit({ listenPort: run.base + 5 })
  runCtx._disposeAll()
  await run.release()


  // 8a') migration from the pre-1.2 row: the user patch names the module by an
  //      absolute file URL (copied there by the configuration editor). It must be
  //      rewritten to the package name, and the saved gate values must survive —
  //      no fresh secrets minted while the loader brings them back.
  const migrationDir = mkdtempSync(join(tmpdir(), "rap-migrate-"))
  const userPatch = join(migrationDir, "cordis.patch.yml")
  writeFileSync(userPatch, [
    "- id: remote-access-proxy",
    "  name: file:///C:/old/place/node_modules/dsh-remote-access-proxy/plugin/dsh-remote-access-proxy.mjs",
    "  config:",
    "    secretPath: keepme123",
    "    cookieValue: keepcookie12345",
    "- id: something-else",
    "  name: ./plugin/dsh-remote-access-proxy.mjs",
    "",
  ].join("\n"))
  const migratePort = await freePort()
  const migrateCtx = createCtx(
    { ...ctx2._state, enabled: true, listenPort: migratePort, secretPath: "", cookieValue: "" },
    connection,
    { documentPath: userPatch },
  )
  plugin.apply(migrateCtx, migrateCtx._refs)
  await sleep(150)
  const migrated = readFileSync(userPatch, "utf8")
  check("migration rewrites the stale absolute module name", migrated.includes("  name: dsh-remote-access-proxy\n  config:") && !migrated.includes("file:///C:/old"), migrated)
  check("migration leaves other rows alone", migrated.includes("- id: something-else\n  name: ./plugin/dsh-remote-access-proxy.mjs"), migrated)
  check("no replacement secrets are minted while the saved ones load", migrateCtx._writes.length === 0, JSON.stringify(migrateCtx._writes))
  migrateCtx._commit({ secretPath: "keepme123", cookieValue: "keepcookie12345" })
  await sleep(150)
  r = await httpReq(migratePort, { path: "/keepme123/" })
  check("the saved gate path still works after migration", r.status === 200 && migrateCtx._writes.length === 0, `got ${r.status}`)
  migrateCtx._disposeAll()
  rmSync(migrationDir, { recursive: true, force: true })

  // 8b) upstream auto-detect: an empty host / port 0 follow the running
  //     instance's published `webStartup` address instead of the historical 3080
  //     default — this is what makes `dsh web` work without any configuration.
  const autoMock = await createMockDsh()
  const autoPort = await freePort()
  const ctx3 = createCtx(
    {
      enabled: true,
      allowFrom: "",
      password: "",
      listenPort: autoPort,
      secretPath: "",
      cookieValue: "",
      upstreamHost: "",
      upstreamPort: 0,
      tlsEnabled: false,
      tlsPfxPath: "",
      tlsPassphrase: "",
      logMaxBytes: 1024 * 1024,
      logKeep: 3,
    },
    connection,
    { webStartup: { host: "127.0.0.1", port: autoMock.port } },
  )
  plugin.apply(ctx3, ctx3._refs)
  await sleep(150)
  check("auto-detects the upstream from webStartup", autoMock.exchanges > 0, `exchanges=${autoMock.exchanges}`)
  const autoPath = ctx3._writes[0]?.secretPath
  const autoGate = `dsh_et_gate=${ctx3._writes[0]?.cookieValue}`
  r = await httpReq(autoPort, { path: `/${autoPath}/`, headers: { cookie: autoGate } })
  check("the auto-detected proxy serves the entry", r.status === 200 && r.body.includes("index ok"), `got ${r.status} ${r.body}`)
  let autoLogged = true
  try {
    autoLogged = readFileSync(REAL_LOG, "utf8").includes(`upstream 127.0.0.1:${autoMock.port} (auto)`)
  } catch {
    autoLogged = false
  }
  check("logs the auto-detected upstream", autoLogged)

  // An explicit address always wins over the live webStartup one.
  const explicitPort = await freePort()
  const mockBefore = mock.exchanges
  const autoBefore = autoMock.exchanges
  const ctx4 = createCtx(
    {
      enabled: true,
      allowFrom: "",
      password: "",
      listenPort: explicitPort,
      secretPath: "",
      cookieValue: "",
      upstreamHost: "127.0.0.1",
      upstreamPort: mock.port,
      tlsEnabled: false,
      tlsPfxPath: "",
      tlsPassphrase: "",
      logMaxBytes: 1024 * 1024,
      logKeep: 3,
    },
    connection,
    { webStartup: { host: "127.0.0.1", port: autoMock.port } },
  )
  plugin.apply(ctx4, ctx4._refs)
  await sleep(150)
  check(
    "an explicit upstream wins over webStartup",
    mock.exchanges > mockBefore && autoMock.exchanges === autoBefore,
    `mock=${mock.exchanges} auto=${autoMock.exchanges}`,
  )
  ctx3._disposeAll()
  ctx4._disposeAll()
  autoMock.server.close()
  await sleep(50)

  // 8c) `--port 0` hosts (the desktop launcher) publish `webStartup.port === 0`:
  //     the requested "let the OS pick one", not a connectable port. The bound
  //     port lives on `webServer` instead, and a proxy that ignored it forwarded
  //     to the 3080 fallback and answered 502 bad gateway on every request.
  const zeroMock = await createMockDsh()
  const zeroPort = await freePort()
  const ctx5 = createCtx(
    {
      enabled: true,
      allowFrom: "",
      password: "",
      listenPort: zeroPort,
      secretPath: "",
      cookieValue: "",
      upstreamHost: "",
      upstreamPort: 0,
      tlsEnabled: false,
      tlsPfxPath: "",
      tlsPassphrase: "",
      logMaxBytes: 1024 * 1024,
      logKeep: 3,
    },
    connection,
    {
      webStartup: { host: "127.0.0.1", port: 0 },
      webServer: { host: "127.0.0.1", port: zeroMock.port },
    },
  )
  plugin.apply(ctx5, ctx5._refs)
  await sleep(150)
  check("port 0 upstream reads the bound port from webServer", zeroMock.exchanges > 0, `exchanges=${zeroMock.exchanges}`)
  const zeroPath = ctx5._writes[0]?.secretPath
  const zeroGate = `dsh_et_gate=${ctx5._writes[0]?.cookieValue}`
  r = await httpReq(zeroPort, { path: `/${zeroPath}/`, headers: { cookie: zeroGate } })
  check(
    "a --port 0 host is reachable through the gate instead of 502",
    r.status === 200 && r.body.includes("index ok"),
    `got ${r.status} ${String(r.body).slice(0, 60)}`,
  )
  let zeroLogged = true
  try {
    zeroLogged = readFileSync(REAL_LOG, "utf8").includes(`upstream 127.0.0.1:${zeroMock.port} (auto)`)
  } catch {
    zeroLogged = false
  }
  check("logs the webServer-bound upstream", zeroLogged)

  // The window between plugin start and the OS binding a port: the service exists
  // but has no port yet, so the start-time resolution still lands on the 3080
  // fallback. The address is re-resolved per request, so the proxy recovers on its
  // own — no timer, no restart, and no 502 once the port appears.
  const latePort = await freePort()
  const lateCtx = createCtx(
    {
      enabled: true,
      allowFrom: "",
      password: "",
      listenPort: latePort,
      secretPath: "lateretry1234",
      cookieValue: "latesecret12345",
      upstreamHost: "",
      upstreamPort: 0,
      tlsEnabled: false,
      tlsPfxPath: "",
      tlsPassphrase: "",
      logMaxBytes: 1024 * 1024,
      logKeep: 3,
    },
    connection,
    { webStartup: { host: "127.0.0.1", port: 0 }, webServer: { host: "127.0.0.1", active: false } },
  )
  plugin.apply(lateCtx, lateCtx._refs)
  await sleep(100)
  const lateGate = "dsh_et_gate=latesecret12345"
  r = await httpReq(latePort, { path: "/lateretry1234/", headers: { cookie: lateGate } })
  check(
    "an unbound upstream does not serve the entry while the port is unknown",
    !(r.status === 200 && String(r.body).includes("index ok")),
    `got ${r.status}`,
  )
  const earlyMock = await createMockDsh()
  lateCtx._webServer.port = earlyMock.port
  lateCtx._webServer.active = true
  r = await httpReq(latePort, { path: "/lateretry1234/", headers: { cookie: lateGate } })
  check(
    "re-resolves the upstream once the OS-assigned port shows up",
    r.status === 200 && r.body.includes("index ok") && earlyMock.exchanges > 0,
    `got ${r.status} exchanges=${earlyMock.exchanges}`,
  )
  lateCtx._disposeAll()
  earlyMock.server.close()
  ctx5._disposeAll()
  zeroMock.server.close()
  await sleep(50)

  // 9) access.log rotation: a tiny cap must rotate into access.log.1 and keep the
  //    live file under the cap. Each gate miss logs one DENY line.
  ctx2._commit({ enabled: true, logMaxBytes: 300, logKeep: 2 })
  await sleep(150)
  for (let i = 0; i < 12; i += 1) await httpReq(proxyPort, { path: "/logfill" })
  const liveSize = logSize()
  check("rotation keeps the live log under the cap", liveSize > 0 && liveSize <= 300, `size=${liveSize}`)
  check("rotation archived the previous log", logSize(".1") > 0, `size=${logSize(".1")}`)
  check("rotation honours logKeep (no .3 with keep=2)", !existsSync(`${REAL_LOG}.3`))

  // 10) logMaxBytes=0 is the off switch: the log grows again, nothing rotates.
  rmSync(`${REAL_LOG}.1`, { force: true })
  ctx2._commit({ enabled: true, logMaxBytes: 0, logKeep: 2 })
  await sleep(150)
  for (let i = 0; i < 12; i += 1) await httpReq(proxyPort, { path: "/logfill" })
  check("logMaxBytes=0 disables rotation", logSize() > 300 && !existsSync(`${REAL_LOG}.1`), `size=${logSize()}`)

  ctx2._disposeAll()
  mock.server.close()
  const pwMock = await createMockDsh()

  // ---- the 0.1.7 host contract ------------------------------------------------

  check("inject requires connection and no settings service", Array.isArray(plugin.inject) && plugin.inject.length === 1 && plugin.inject[0] === "connection", JSON.stringify(plugin.inject))

  const policies = ctx2._pagePolicies
  check(
    "registers its own page policy (settings.configure({auto:false}))",
    policies.length === 1 && policies[0].presentation?.auto === false && policies[0].owner === ctx2.fiber,
    JSON.stringify(policies.map((p) => p.presentation)),
  )

  const dict = plugin.Config?.dict
  const fields = Object.keys(dict ?? {})
  const ordinary = fields.filter((field) => dict[field]?.meta?.volatile !== true)
  check("Config declares a schema", fields.length > 0, `fields=${fields.length}`)
  check("every Config field is volatile (edits never remount)", fields.length > 0 && ordinary.length === 0, `non-volatile: ${ordinary.join(", ")}`)

  // The real schemastery must hand back live references, and the serialized
  // schema must survive the form projection the settings service performs.
  const defaults = plugin.Config({})
  check(
    "Config parses into live references carrying their schema defaults",
    typeof defaults.allowFrom?.get === "function" && defaults.allowFrom.get() === "" && defaults.password.get() === "" && defaults.listenHost === undefined
      && typeof defaults.enabled?.get === "function" && defaults.enabled.get() === true
      && defaults.logMaxBytes.get() === 1048576
      && defaults.upstreamHost.get() === "" && defaults.upstreamPort.get() === 0,
    JSON.stringify({ allowFrom: defaults.allowFrom?.get?.(), logMaxBytes: defaults.logMaxBytes?.get?.(), upstreamPort: defaults.upstreamPort?.get?.() }),
  )
  let serializes = true
  try {
    if (typeof plugin.Config.toJSON !== "function") serializes = false
    else plugin.Config.toJSON()
  } catch (_error) {
    serializes = false
  }
  check("Config serializes for the settings form projection", serializes)

  // ---- 1.3: access password, allow list -------------------------------------
  const pwPort = await freePort()
  const pwCtx = createCtx(
    { ...ctx2._state, enabled: true, listenPort: pwPort, secretPath: "pwgate1234", cookieValue: "pwsecret12345", password: "open sesame", upstreamHost: "127.0.0.1", upstreamPort: pwMock.port },
    connection,
  )
  plugin.apply(pwCtx, pwCtx._refs)
  await sleep(150)
  const html = { accept: "text/html", "accept-language": "zh-CN,zh;q=0.9" }
  r = await httpReq(pwPort, { path: "/pwgate1234/", headers: html })
  check("with a password the entry shows the login page", r.status === 200 && r.body.includes('type="password"') && r.body.includes("输入访问密码") && !r.body.includes("index ok"), `got ${r.status}`)
  check("the login page sets no cookie", r.headers["set-cookie"] === undefined)
  r = await httpReq(pwPort, { path: "/pwgate1234/api/session/me" })
  check("an API call before login is 401", r.status === 401, `got ${r.status}`)
  r = await httpReq(pwPort, { path: "/pwgate1234/session/abc", headers: html })
  check("a deep link keeps where it was going", r.body.includes('name="next" value="/pwgate1234/session/abc"'))
  const form = (pw, next = "/pwgate1234/session/abc") => new URLSearchParams({ username: "dsh", password: pw, next }).toString()
  const post = (body, address) => httpReq(pwPort, { method: "POST", path: "/pwgate1234/__rap/login", headers: { "content-type": "application/x-www-form-urlencoded", ...html }, body })
  r = await post(form("wrong"))
  check("a wrong password is refused on the login page", r.status === 401 && r.body.includes("密码不对") && r.headers["set-cookie"] === undefined, `got ${r.status}`)
  r = await post(form("open sesame"))
  const pwCookie = Array.isArray(r.headers["set-cookie"]) ? r.headers["set-cookie"][0].split(";")[0] : ""
  check("the right password signs in and returns to the deep link", r.status === 303 && r.headers.location === "/pwgate1234/session/abc" && pwCookie.startsWith("dsh_et_gate="), `got ${r.status} ${r.headers.location}`)
  r = await post(form("open sesame", "https://evil.example/"))
  check("login never redirects off the gate path", r.headers.location === "/pwgate1234/", `loc=${r.headers.location}`)
  r = await httpReq(pwPort, { path: "/pwgate1234/", headers: { ...html, cookie: pwCookie } })
  check("a signed-in device opens DSH", r.status === 200 && r.body.includes("index ok"), `got ${r.status}`)
  r = await httpReq(pwPort, { path: "/api/session/me", headers: { cookie: pwCookie } })
  check("a signed-in device passes outside the path too", r.status === 200, `got ${r.status}`)
  const pwWs = await new Promise((resolve) => {
    const req = http.request({ hostname: "127.0.0.1", port: pwPort, path: "/pwgate1234/ws", headers: { connection: "Upgrade", upgrade: "websocket" } })
    req.on("upgrade", (res, socket) => { socket.destroy(); resolve(res.statusCode) })
    req.on("response", (res) => resolve(res.statusCode))
    req.on("error", () => resolve("error"))
    req.end()
  })
  check("a websocket without login is refused even on the gate path", pwWs === 403, `got ${pwWs}`)
  r = await httpReq(pwPort, { path: "/pwgate1234/__rap/logout", headers: { cookie: pwCookie } })
  check("logout clears the cookie", r.status === 303 && String(r.headers["set-cookie"]).includes("Max-Age=0"), `got ${r.status}`)
  pwCtx._commit({ password: "new password" })
  await sleep(150)
  r = await httpReq(pwPort, { path: "/api/session/me", headers: { cookie: pwCookie } })
  check("changing the password signs every device out", r.status === 403, `got ${r.status}`)
  for (let i = 0; i < 5; i += 1) await post(form("guess" + i))
  r = await post(form("new password"))
  check("too many wrong passwords lock the address for a while", r.status === 429 && r.body.includes("尝试次数太多"), `got ${r.status}`)
  status = await readStatus()
  check("status says a password is set", status?.password === true, JSON.stringify(status))

  // Allow list: loopback always passes; an outside address is dropped.
  const external = Object.values(networkInterfaces()).flat().find((item) => item && (item.family === "IPv4" || item.family === 4) && !item.internal)?.address
  pwCtx._commit({ password: "", allowFrom: "203.0.113.0/24" })
  await sleep(150)
  r = await httpReq(pwPort, { path: "/pwgate1234/" })
  check("loopback is always allowed", r.status === 200, `got ${r.status}`)
  if (external !== undefined) {
    r = await httpReq(pwPort, { path: "/pwgate1234/", hostname: external }).catch((error) => ({ status: error.code }))
    check("an address outside the allow list is dropped", r.status === "ECONNRESET" || r.status === "EPIPE", `got ${r.status} from ${external}`)
    status = await readStatus()
    check("the page learns which address was turned away", status?.lastDenied?.address === external, JSON.stringify(status?.lastDenied))
    pwCtx._commit({ allowFrom: `203.0.113.0/24, ${external}` })
    await sleep(150)
    r = await httpReq(pwPort, { path: "/pwgate1234/", hostname: external })
    check("adding the address lets it in (and the listener covers every interface)", r.status === 200, `got ${r.status}`)
  }
  pwCtx._commit({ allowFrom: "192.168.1.0/24, not-an-ip" })
  await sleep(100)
  status = await readStatus()
  check("a bad allow-list entry is refused with a reason", status?.state === "error" && status.code === "bad-allow" && status.detail === "not-an-ip", JSON.stringify(status))
  const parsed = plugin.parseAllowList("10.0.0.0/8 192.168.1.10-192.168.1.20; fd00::/8,1.2.3.4")
  check(
    "allow list understands IPs, CIDR blocks, ranges and IPv4-mapped clients",
    parsed.bad.length === 0
      && plugin.addressAllowed(parsed.list, "::ffff:10.9.8.7")
      && plugin.addressAllowed(parsed.list, "192.168.1.15")
      && !plugin.addressAllowed(parsed.list, "192.168.1.21")
      && plugin.addressAllowed(parsed.list, "fd12::3")
      && !plugin.addressAllowed(parsed.list, "8.8.8.8")
      && plugin.addressAllowed(plugin.parseAllowList("").list, "8.8.8.8"),
  )
  pwCtx._disposeAll()
  pwMock.server.close()

  check("generated values are written exactly once", ctx2._writes.length === 1, `writes=${ctx2._writes.length}`)

  const hostRow = layout.rows.find((row) => row.id === ROW_ID)
  check("bundle patch declares the host row as the settings namespace", hostRow !== undefined && layout.rows.length === 1, JSON.stringify(layout.rows))
  check("the row names the package, never a path (portable installs)", hostRow?.name === BUNDLE, JSON.stringify(layout.rows))
  check(
    "the package root is the host plugin and the client page",
    layout.pkg.name === BUNDLE
      && typeof layout.pkg.exports?.["."] === "string" && join(root, layout.pkg.exports["."]) === fileURLToPath(PLUGIN_URL)
      && existsSync(layout.clientPath)
      && layout.pkg.dsh?.client?.platform === "web",
    JSON.stringify(layout.pkg.exports),
  )
  const tokens = new Set(Array.from({ length: 50 }, () => plugin.genToken(12)))
  check("generated secrets are random lowercase alphanumerics", tokens.size === 50 && [...tokens].every((token) => /^[a-z0-9]{12}$/.test(token)))
  check("package metadata is packaged (icon + locale dictionaries)", [
    layout.pkg.icon,
    "locale/en.json",
    "locale/zh.json",
  ].every((rel) => typeof rel === "string" && rel !== "" && existsSync(join(root, rel))), JSON.stringify({ icon: layout.pkg.icon }))

  const clientSource = layout.clientSource
  let clientParses = clientSource !== ""
  try {
    new vm.Script(clientSource)
  } catch (error) {
    clientParses = false
    console.log(`    client parse error: ${error.message}`)
  }
  check("the browser half is a valid bundle script", clientParses)
  check(
    "the browser half registers the row page on the 0.1.7 slots",
    clientSource.includes('"plugins.row.config"')
      && clientSource.includes('BUNDLE + "#" + NS')
      && clientSource.includes(`"${BUNDLE}"`)
      && clientSource.includes(`"${ROW_ID}"`)
      && clientSource.includes("configForms")
      && clientSource.includes("whileServed"),
  )
  check(
    "the browser half also registers the page as a Settings section",
    clientSource.includes('"settings.section"')
      && clientSource.includes("id: NS")
      && clientSource.includes("label: () => copy().nav")
      && clientSource.includes('nav: "远程访问代理"')
      && clientSource.includes('nav: "Remote access"'),
  )
  check(
    "the browser half renders booleans as switches and reads the status route",
    clientSource.includes('entry.kind === "boolean"')
      && !clientSource.includes("entry.spec.kind")
      && clientSource.includes('"' + plugin.STATUS_ROUTE.slice(1) + '"'),
  )
  {
    // Credentials must carry the mask flag the page turns into a password input.
    const secretOf = (field) => new RegExp('settingsTextField\\("' + field + '"\\)[^}]*secret: true').test(clientSource)
    check(
      "the access password and the TLS passphrase fields are masked",
      secretOf("password") && secretOf("tlsPassphrase") && clientSource.includes('type: secret ? "password" : "text"')
        && !clientSource.includes("data-rap-secret") && !clientSource.includes("text-security"),
    )
    check("non-credential text fields are not masked", !secretOf("tlsPfxPath") && !secretOf("secretPath"))
  }
  {
    // Render the page against stub primitives: a tree under every field, sizes that
    // follow the host font size, and text that switches with <html lang> without a reload.
    let pageLang = "zh-CN"
    let onLangChange
    const pageRegs = []
    let pageCard
    let loaded
    const node = (type, props, ...children) => ({ type, props: props || {}, children: children.flat(Infinity) })
    let pageStatus
    // The status hook is the only state that starts undefined.
    const stubReact = { createElement: node, useState: (value) => [value === undefined ? pageStatus : value, () => {}], useEffect() {}, useRef: () => ({ current: null }) }
    const hostControl = () => { const control = () => null; control.hostControl = true; return control }
    const stubPrimitives = {
      SettingsForm: hostControl(), StateDot: hostControl(), Switch: hostControl(),
      SettingsFormModel: class { shell() { return {} } field() { return {} } bind() { return {} } actions() { return {} } dispose() {} },
      settingsNumberField: (field) => ({ field }), settingsTextField: (field) => ({ field }), writeClipboard() {},
    }
    vm.runInNewContext(clientSource, {
      window: { __ModuleLoader__: { load: (entry) => { loaded = entry } } },
      document: { documentElement: { get lang() { return pageLang } } },
      navigator: { language: "en" },
      crypto: { getRandomValues: (bytes) => bytes },
      fetch() {},
      MutationObserver: class { constructor(callback) { onLangChange = callback } observe() {} disconnect() {} },
      setTimeout,
      clearTimeout,
    })
    const pageModule = loaded.factory((name) => (name === "react" ? stubReact : stubPrimitives))
    pageModule.apply({
      slots: { inject: (_name, register) => register(), register: (options, component) => { pageRegs.push(options); pageCard = component; return () => {} } },
      configForms: { get: () => ({}), whileServed: (_namespaces, register) => register() },
      effect: (fn) => { fn() },
    })
    const sectionLabel = () => pageRegs.filter((entry) => entry.name === "settings.section").at(-1).label()
    const before = pageRegs.length
    pageLang = "en-US"
    onLangChange()
    check(
      "a language change registers the page entries again with the new label",
      pageRegs.length > before && sectionLabel() === "Remote access",
      String(pageRegs.length),
    )
    const expand = (item) => {
      if (item === null || typeof item !== "object") return item
      if (typeof item.type === "function" && !item.type.hostControl) return expand(item.type({ ...item.props, children: item.children }))
      return { type: item.type, props: item.props, children: item.children.map(expand) }
    }
    const walk = (item, visit) => { if (item !== null && typeof item === "object") { visit(item); item.children.forEach((child) => walk(child, visit)) } }
    const renderPage = (lang, patch = {}, writable = true) => {
      pageLang = lang
      const state = { writable, saving: false }
      for (const name of ["enabled", "listenPort", "allowFrom", "secretPath", "password", "tlsEnabled", "tlsPfxPath", "tlsPassphrase", "upstreamHost", "upstreamPort", "logMaxBytes", "logKeep", ...plugin.NOTIFY_FIELDS]) state[name] = { text: "", overridden: false, invalid: false }
      Object.assign(state, patch)
      const tree = expand(pageCard({ view: "page", useRapCard: () => state, edit() {}, resetField() {}, save() {}, discard() {} }))
      const found = { details: 0, adviceLast: 0, lists: 0, summaries: new Set(), css: "", fontSizes: [], labels: [], inputs: {}, unsized: [], badges: 0, resets: 0, errors: [] }
      walk(tree, (item) => {
        if (typeof item.type === "string") {
          if (item.props.style && item.props.style.fontSize !== undefined) found.fontSizes.push(String(item.props.style.fontSize))
          // Drawn controls must carry their own size: nothing may fall back to a host component's fixed size.
          if (["input", "button", "label"].includes(item.type) && !(item.props.style && item.props.style.fontSize !== undefined)) found.unsized.push(item.type)
          if (item.type === "label") found.labels.push(item.children[0])
          if (item.type === "p" && /-error$/.test(item.props.id || "")) found.errors.push(item.children[0])
          if (item.type === "input") found.inputs[item.props.id] = item.props
          if (item.type === "button" && item.props.type === "button" && /^(恢复默认|Reset to default|Reset)$/.test(String(item.children[0]))) found.resets += 1
          if (item.type === "span" && /^(已修改|Modified|Changed)$/.test(String(item.children[0]))) found.badges += 1
          if (item.type === "style") found.css += item.children.join("")
          if (item.type === "ul" && /-tree$/.test(item.props.className || "")) found.lists += 1
          if (item.type === "summary") found.summaries.add(item.children[0])
          if (item.type === "details") {
            found.details += 1
            const last = item.children[1].children.at(-1)
            if (/^(建议|Advice)$/.test(last.children[0].children[0])) found.adviceLast += 1
          }
        }
        if (item.props && item.props.label) found.labels.push(item.props.label)
      })
      return found
    }
    {
      const offShown = (channels, text) => {
        pageStatus = { state: "listening", notify: { channels, last: {} } }
        let shown = false
        const state = { writable: true, saving: false, notifyEnabled: { text, overridden: false, invalid: false } }
        walk(expand(pageCard({ view: "page", useRapCard: () => state, edit() {}, resetField() {}, save() {}, discard() {} })), (item) => { if (item.props && "data-rap-notify-off" in item.props) shown = true })
        pageStatus = undefined
        return shown
      }
      check(
        "the page warns only when a channel is saved while notifications are off",
        offShown(["serverchan"], "false") && !offShown(["serverchan"], "true") && !offShown([], "false"),
      )
    }
    {
      const failureText = (lang, patch) => {
        pageStatus = { state: "error", listenPort: 40961, error: "raw reason", ...patch }
        pageLang = lang
        const lines = []
        const state = { writable: true, saving: false, notifyEnabled: { text: "", overridden: false, invalid: false } }
        walk(expand(pageCard({ view: "page", useRapCard: () => state, edit() {}, resetField() {}, save() {}, discard() {} })), (item) => { if (item.type === "p") lines.push(item.children.join("")) })
        pageStatus = undefined
        return lines.join("\n")
      }
      const reservedZh = failureText("zh-CN", { code: "port-reserved", suggestedPort: 13337 })
      const reservedEn = failureText("en-US", { code: "port-reserved", suggestedPort: 13337 })
      check(
        "a reserved port is explained on the page, with the free port, in both languages",
        reservedZh.includes("端口 40961 在 Windows 预留的一整段端口里") && reservedZh.includes("端口 13337 现在可用")
          && reservedEn.includes("Port 40961 is in a whole range Windows has reserved") && reservedEn.includes("Port 13337 is free right now"),
        reservedZh,
      )
      const plain = failureText("zh-CN", { code: "port-in-use" })
      check("without a free port the page names none", plain.includes("端口 40961 已被占用") && !plain.includes("现在可用"), plain)
    }
    const zh = renderPage("zh-CN")
    const en = renderPage("en-US")
    check(
      "the page draws every field help as a collapsed tree that ends with the advice",
      zh.details === 23 && en.details === 23 && zh.adviceLast === 23 && en.adviceLast === 23 && zh.lists > 23
        && [...zh.summaries].join() === "说明与建议" && [...en.summaries].join() === "Details and advice",
      JSON.stringify({ zh: zh.details, en: en.details }),
    )
    check(
      "every size follows the host font size (no fixed font-size in px)",
      zh.fontSizes.length > 0 && zh.fontSizes.every((size) => /var\(--dsh-/.test(size)) && !/font-size\s*:\s*\d+px/.test(zh.css) && /\.dsh-remote-access-proxy-tree/.test(zh.css),
      zh.fontSizes.join(" | "),
    )
    check(
      "visible text switches with the page language",
      zh.labels.includes("监听端口") && en.labels.includes("Listen port") && !en.labels.includes("监听端口"),
    )
    check(
      "the settings page draws its own fields: no host SettingsValueField/Button/Tag and no fixed px font size",
      !/\b(SettingsValueField|Button|Tag)\b/.test(clientSource)
        && !/font-?[sS]ize"?\s*:\s*["']?\d+(\.\d+)?px/.test(clientSource)
        && zh.unsized.length === 0 && en.unsized.length === 0,
      JSON.stringify(zh.unsized),
    )
    {
      const textFields = ["allowFrom", "secretPath", "password", "tlsPfxPath", "tlsPassphrase", "upstreamHost", "serverchanKey", "barkKey", "barkServer", "webhookUrl", "webhookHeaders", "webhookBody"]
      const numberFields = ["listenPort", "upstreamPort", "logMaxBytes", "logKeep", "notifyMinSeconds"]
      const idOf = (name) => "plugin-config-remote-access-" + name
      const inputs = zh.inputs
      check(
        "every text and number field is an input tied to its label and hint",
        [...textFields, ...numberFields].every((name) => inputs[idOf(name)] !== undefined
          && inputs[idOf(name)]["aria-describedby"] === idOf(name) + "-hint"
          && inputs[idOf(name)].disabled === false
          && inputs[idOf(name)]["aria-invalid"] === undefined)
          && Object.keys(inputs).length === textFields.length + numberFields.length,
        Object.keys(inputs).join(),
      )
      check(
        "number fields use a numeric keypad and the other fields do not",
        numberFields.every((name) => inputs[idOf(name)].inputMode === "numeric") && textFields.every((name) => inputs[idOf(name)].inputMode === undefined),
      )
      check(
        "the access password and the TLS passphrase render as password inputs, every other field as text",
        ["password", "tlsPassphrase", "serverchanKey", "barkKey", "webhookUrl", "webhookHeaders"].every((name) => inputs[idOf(name)].type === "password")
          && [...numberFields, "allowFrom", "secretPath", "tlsPfxPath", "upstreamHost", "barkServer", "webhookBody"].every((name) => inputs[idOf(name)].type === "text"),
      )
      const edited = renderPage("zh-CN", {
        listenPort: { text: "abc", overridden: true, invalid: true },
        password: { text: "x", overridden: true, invalid: false },
      })
      check(
        "an invalid number sets aria-invalid, points at its error and shows the message",
        edited.inputs[idOf("listenPort")]["aria-invalid"] === true
          && edited.inputs[idOf("listenPort")]["aria-describedby"] === idOf("listenPort") + "-hint " + idOf("listenPort") + "-error"
          && edited.errors.join() === "请填数字；留空恢复默认",
        edited.errors.join(),
      )
      check(
        "a modified field shows the modified badge and a reset-to-default entry",
        edited.badges === 2 && edited.resets === 2 && zh.badges === 0 && zh.resets === 0,
        edited.badges + "/" + edited.resets,
      )
      const readOnly = renderPage("zh-CN", {}, false)
      check("a read-only page disables every input", Object.values(readOnly.inputs).every((props) => props.disabled === true))
    }
  }
  const upMock = await createMockDsh()
  const upRoutes = new Map()
  const upConnection = {
    authenticatedUrl: connection.authenticatedUrl,
    fetch: { register(route) { upRoutes.set(route.path, route); return () => upRoutes.delete(route.path) } },
  }
  const upStatus = async () => {
    const route = upRoutes.get(plugin.STATUS_ROUTE)
    if (route === undefined) return undefined
    return await (await route.fetch(new Request("http://127.0.0.1/x"))).json()
  }
  const upPort = await freePort()
  const upState = { ...ctx2._state, enabled: true, listenPort: upPort, secretPath: "upgate1234", cookieValue: "upsecret12345", password: "", allowFrom: "", upstreamHost: "127.0.0.1", upstreamPort: upMock.port }
  let upCtx = createCtx(upState, upConnection)
  plugin.apply(upCtx, upCtx._refs)
  let up = await upStatus()
  check("status carries the running version without a private updater", up?.version === layout.pkg.version && up.update === undefined && !upRoutes.has("/api/remote-access-proxy/update-check"))
  check("status reports the notification channels without credentials", Array.isArray(up?.notify?.channels) && up.notify.channels.length === 0 && JSON.stringify(up.notify.last) === "{}", JSON.stringify(up?.notify))
  {
    const route = upRoutes.get(plugin.NOTIFY_TEST_ROUTE)
    check("the notification test route is registered for POST only", route !== undefined && route.methods.join() === "POST")
    const received = []
    const hook = http.createServer((req, res) => { let data = ""; req.on("data", (c) => (data += c)); req.on("end", () => { received.push(JSON.parse(data)); res.end("{}") }) })
    await new Promise((resolve) => hook.listen(0, "127.0.0.1", resolve))
    const empty = await (await route.fetch(new Request("http://127.0.0.1/x", { method: "POST" }))).json()
    upCtx._refs.webhookUrl = { get: () => `http://127.0.0.1:${hook.address().port}/hook` }
    const sent = await (await route.fetch(new Request("http://127.0.0.1/x", { method: "POST" }))).json()
    delete upCtx._refs.webhookUrl
    hook.close()
    check("the test route sends through the saved channel and only that", empty.results.length === 0 && sent.results.length === 1 && sent.results[0].ok === true && received.length === 1 && typeof received[0].title === "string", JSON.stringify({ empty, sent, received }))
  }
  await sleep(150)

  // A hot swap disposes this instance and starts the new version on the same
  // port at once: dispose must end the listener and every connection.
  const keepAlive = new http.Agent({ keepAlive: true })
  const kaRes = await new Promise((resolve, reject) => {
    http.get({ hostname: "127.0.0.1", port: upPort, path: "/upgate1234/", agent: keepAlive }, (res) => {
      res.resume()
      res.on("end", () => resolve(res))
    }).on("error", reject)
  })
  const kaSocket = Object.values(keepAlive.freeSockets).flat()[0]
  const wsSocket = await new Promise((resolve) => {
    const req = http.request({ hostname: "127.0.0.1", port: upPort, path: "/upgate1234/ws", headers: { connection: "Upgrade", upgrade: "websocket" } })
    req.on("upgrade", (_res, socket) => resolve(socket))
    req.on("response", () => resolve(undefined))
    req.on("error", () => resolve(undefined))
    req.end()
  })
  const closed = (socket) => new Promise((resolve) => {
    if (socket === undefined) return resolve(false)
    if (socket.destroyed) return resolve(true)
    socket.once("close", () => resolve(true))
    setTimeout(() => resolve(socket.destroyed), 1000)
  })
  const kaClosed = closed(kaSocket)
  const wsClosed = closed(wsSocket)
  upCtx._disposeAll()
  check("dispose ends keep-alive connections at once", kaRes.statusCode === 200 && (await kaClosed) === true)
  check("dispose ends bridged websockets at once", (await wsClosed) === true)
  // The replacement binds the same port immediately.
  upCtx = createCtx(upState, upConnection)
  plugin.apply(upCtx, upCtx._refs)
  await sleep(150)
  up = await upStatus()
  const swapped = await httpReq(upPort, { path: "/upgate1234/" }).catch((error) => ({ status: error.code }))
  check("the replacing instance listens on the same port right away, same gate", up?.state === "listening" && swapped.status === 200, `${up?.state} ${swapped.status}`)
  upCtx._disposeAll()
  keepAlive.destroy()
  upMock.server.close()

  // New desktop hosts have no authenticatedUrl: every HTTP and WS request
  // passes through the provider registry, including the HTML entry document.
  const providers = new Set()
  const peers = []
  const providerConnection = {
    ...connection,
    authenticatedUrl: undefined,
    createPeer({ principal }) {
      const lifetime = new AbortController()
      const peer = { principal, signal: lifetime.signal, dispose() { lifetime.abort() } }
      peers.push(peer)
      return peer
    },
    authentication: {
      register(provider) {
        providers.add(provider)
        return () => providers.delete(provider)
      },
    },
  }
  const admitted = (headers) => [...providers].some((provider) => provider.authenticate({ headers }))
  let internalCookie
  const providerHost = http.createServer((req, res) => {
    if (!admitted(req.headers)) { res.writeHead(401); res.end("unauthorized"); return }
    internalCookie = req.headers.cookie
    if (req.url === "/reject") { res.writeHead(401); res.end("unauthorized"); return }
    res.writeHead(200, { "content-type": "text/html" })
    res.end("<html>provider index ok</html>")
  })
  providerHost.on("upgrade", (req, socket) => {
    if (!admitted(req.headers)) { socket.end("HTTP/1.1 401 Unauthorized\r\n\r\n"); return }
    socket.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n")
    socket.pipe(socket)
  })
  await new Promise((resolve) => providerHost.listen(0, "127.0.0.1", resolve))
  const providerPort = await freePort()
  const providerState = { ...ctx2._state, enabled: true, listenPort: providerPort, secretPath: "provider-entry", cookieValue: "provider-gate-secret", password: "", allowFrom: "", upstreamHost: "127.0.0.1", upstreamPort: providerHost.address().port }
  let providerCtx = createCtx(providerState, providerConnection)
  plugin.apply(providerCtx, providerCtx._refs)
  await sleep(150)
  const provider = [...providers][0]
  check("provider registers inside an optional authentication injection scope", providerCtx._injected.some((deps) => deps.includes("connection:authentication")) && providers.size === 1)
  let pr = await httpReq(providerHost.address().port)
  check("provider host still rejects unauthenticated direct requests", pr.status === 401)
  pr = await httpReq(providerPort, { path: "/provider-entry/" })
  check("provider-only host serves the gated HTML entry without a launch token", pr.status === 200 && pr.body.includes("provider index ok"))
  const browserCookies = pr.headers["set-cookie"] ?? []
  check("internal provider credential is never issued to the browser", browserCookies.length === 1 && browserCookies[0].startsWith("dsh_et_gate=") && !browserCookies.join(";").includes(internalCookie))
  const savedCookie = internalCookie
  const providerGate = browserCookies[0]?.split(";")[0]
  check("provider accepts both Node headers and Fetch Headers", admitted({ cookie: savedCookie }) && admitted(new Headers({ cookie: savedCookie })))
  check("provider rejects missing, malformed, incorrect and duplicate credentials", [undefined, {}, { cookie: 12 }, { cookie: "dsh-remote-access-proxy-session=" + "x".repeat(43) }, { cookie: "dsh-remote-access-proxy-session=" + "é".repeat(43) }, { cookie: savedCookie + "; " + savedCookie }].every((headers) => !admitted(headers)))
  pr = await httpReq(providerPort, { path: "/api/session/me", headers: { cookie: providerGate + "; dsh-remote-access-proxy-session=forged" } })
  check("provider bridge replaces browser credentials after the gate allows API access", pr.status === 200 && internalCookie === savedCookie)
  pr = await httpReq(providerPort, { path: "/api/session/me" })
  check("provider bridge keeps the remote API gate mandatory", pr.status === 403)
  pr = await httpReq(providerPort, { path: "/reject", headers: { cookie: providerGate } })
  check("an application 401 does not rotate the provider credential", pr.status === 401 && admitted({ cookie: savedCookie }))
  const providerWs = await new Promise((resolve, reject) => {
    const req = http.request({ hostname: "127.0.0.1", port: providerPort, path: "/provider-entry/ws", headers: { connection: "Upgrade", upgrade: "websocket" } })
    req.setTimeout(2000, () => req.destroy(new Error("provider websocket timed out")))
    req.on("upgrade", (_res, socket) => resolve(socket))
    req.on("response", (res) => { res.resume(); resolve(undefined) })
    req.on("error", reject)
    req.end()
  })
  check("provider-only host admits bridged WebSocket upgrades", providerWs !== undefined)
  const providerWsClosed = closed(providerWs)
  providerCtx._disposeAll()
  await sleep(0)
  check("unload revokes the credential, withdraws its provider and disposes its Peer", providers.size === 0 && peers[0].signal.aborted && !provider.authenticate({ headers: { cookie: savedCookie } }))
  check("provider unload closes existing WebSockets", await providerWsClosed)
  providerCtx = createCtx(providerState, providerConnection)
  plugin.apply(providerCtx, providerCtx._refs)
  await sleep(150)
  pr = await httpReq(providerPort, { path: "/provider-entry/" })
  check("provider hot replacement serves the same entry with a fresh private credential", pr.status === 200 && internalCookie !== savedCookie && !admitted({ cookie: savedCookie }) && providers.size === 1)
  check("private bridge credential is absent from access logs", !readFileSync(REAL_LOG, "utf8").includes(internalCookie) && !readFileSync(REAL_LOG, "utf8").includes(savedCookie))
  providerCtx._disposeAll()
  await sleep(50)
  // DSH 0.2.3 removed connection.authenticatedUrl (#8266). When the provider
  // injection resolves after the listener starts, the cookie warm-up must not
  // log a misleading launch-token warning.
  const logBefore = readFileSync(REAL_LOG, "utf8").length
  providerCtx = createCtx(providerState, providerConnection, { deferAuthentication: true })
  plugin.apply(providerCtx, providerCtx._refs)
  await sleep(200)
  pr = await httpReq(providerPort, { path: "/provider-entry/" })
  check("late provider injection still serves the entry", pr.status === 200 && pr.body.includes("provider index ok"), String(pr.status))
  check("provider-only host logs no launch-token warning", !readFileSync(REAL_LOG, "utf8").slice(logBefore).includes("launch token unavailable"))
  providerCtx._disposeAll()
  await sleep(50)

  // DSH 0.4.0 renamed the service key from "." to ":" and maps the old name for a
  // while. Every host generation gets exactly one registration, withdrawn on unload.
  for (const [label, authenticationKeys] of [
    ["DSH before 0.4.0 (\".\" only)", ["connection.authentication"]],
    ["DSH 0.4.0 (both names)", AUTHENTICATION_KEYS],
    ["DSH without the \".\" mapping (\":\" only)", ["connection:authentication"]],
  ]) {
    const keyCtx = createCtx({ ...providerState, enabled: false }, providerConnection, { authenticationKeys })
    plugin.apply(keyCtx, keyCtx._refs)
    const registered = providers.size
    keyCtx._disposeAll()
    await sleep(0)
    check(`${label}: one provider registers and is withdrawn`, registered === 1 && providers.size === 0, `${registered} -> ${providers.size}`)
  }
  providerHost.closeAllConnections()
  await new Promise((resolve) => providerHost.close(resolve))

  // The first run mints the gate secrets and persists them once the Loader has
  // settled; the Loader hangs off the root context. Cordis 4.0.0-rc.12 keys that
  // context by symbol and throws on `ctx.root`; older hosts only have `ctx.root`.
  const rootHosts = [
    ["symbol-keyed root (Cordis 4.0.0-rc.12)", (ctx, root) => withSymbolRoot(ctx, root)],
    ["string-keyed root (older hosts)", (ctx, root) => Object.assign(ctx, { root })],
  ]
  for (const [label, host] of rootHosts) {
    const rootCtx = createCtx({ ...ctx2._state, enabled: false, secretPath: "", cookieValue: "" }, connection)
    let awaited = 0
    const view = host(rootCtx, { loader: { await: () => { awaited += 1; return Promise.resolve() } } })
    let thrown
    try {
      plugin.apply(view, rootCtx._refs)
    } catch (error) {
      thrown = error
    }
    await sleep(20)
    const written = rootCtx._writes[0] ?? {}
    check(`${label}: first-run secret generation does not throw`, thrown === undefined, thrown?.message ?? "")
    check(
      `${label}: persists the generated secrets after loader.await()`,
      awaited === 1 && typeof written.secretPath === "string" && written.secretPath.length === 12,
      JSON.stringify({ awaited, written }),
    )
    rootCtx._disposeAll()
  }

  check(
    "every Config field is editable in the browser half",
    fields.every((field) => clientSource.includes(`"${field}"`)),
    `missing: ${fields.filter((field) => !clientSource.includes(`"${field}"`)).join(", ")}`,
  )

  restoreLog()
  console.log(`\n${passed} passed, ${failed} failed`)
  process.exit(failed ? 1 : 0)
}

main().catch((err) => {
  restoreLog()
  console.error("harness error:", err)
  process.exit(1)
})
