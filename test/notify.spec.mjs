import { test } from "node:test"
import assert from "node:assert/strict"
import http from "node:http"
import { configuredChannels, createNotifier, DEFAULT_BARK_SERVER, DEFAULT_WEBHOOK_BODY } from "../plugin/notify.mjs"

const SETTLE = 40, WAITING = 60
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const KEY = "scx-42-abcdefghijklmnopqrstuvwx"

/** A notifier on a stub context whose fetch is recorded and answered by `reply`. */
function setup(patch = {}, reply = () => new Response("{}")) {
  const settings = { notifyEnabled: true, notifyDone: true, notifyFailed: true, notifyWaiting: true, notifyMinSeconds: 0, serverchanKey: "", barkServer: DEFAULT_BARK_SERVER, barkKey: "", webhookUrl: "https://hook.example/secret-token", webhookHeaders: "", webhookBody: '{"title":"{title}","event":"{event}","body":"{body}"}', ...patch }
  const listeners = new Map(), options = new Map(), disposers = [], calls = [], logs = []
  const ctx = {
    on(name, listener, option) { listeners.set(name, listener); options.set(name, option) },
    effect(run) { disposers.push(run()) },
    get: (name) => (name === "sessionTitle" ? { get: (session) => (session.title === undefined ? undefined : { title: session.title }) } : undefined),
  }
  const fetchImpl = async (url, init) => { calls.push({ url: String(url), headers: new Headers(init.headers), body: init.body, redirect: init.redirect }); return reply(calls.length, init) }
  const notifier = createNotifier({ ctx, settings: () => settings, log: (line) => logs.push(line), fetchImpl, settleMs: SETTLE, waitingMs: WAITING, retryMs: [5, 5] })
  const emit = (session, type, data = {}) => listeners.get("session/event")(session, { type, data })
  return { settings, calls, logs, notifier, emit, options, start: (session) => emit(session, "turn/start", { turn: 1 }), end: (session, kind = "completed") => emit(session, "turn/end", { turn: 1, reason: { kind } }), disposed: (session) => listeners.get("session/disposed")(session), ask: (request, next) => listeners.get("user-questions/request")(request, next), dispose: () => disposers.forEach((run) => run()), events: () => calls.map((call) => JSON.parse(call.body).event) }
}
const session = (id, extra = {}) => ({ id, title: `Session ${id}`, header: { id }, ...extra })
const child = (id, parent) => session(id, { header: { id, origin: "subagent", parentSession: parent } })

test("a finished run notifies once with its title and no conversation text", async () => {
  const t = setup(), a = session("a")
  t.start(a); t.end(a)
  assert.equal(t.calls.length, 0)
  await sleep(SETTLE * 2)
  assert.deepEqual(t.events(), ["done"])
  assert.match(JSON.parse(t.calls[0].body).title, /^Session a · /)
})

test("nothing is sent while notifications are off or the kind is turned off", async () => {
  for (const patch of [{ notifyEnabled: false }, { notifyDone: false }]) {
    const t = setup(patch), a = session("a")
    t.start(a); t.end(a)
    await sleep(SETTLE * 2)
    assert.equal(t.calls.length, 0)
  }
})

test("failures notify, a cancelled run does not", async () => {
  for (const [kind, expected] of [["error", ["failed"]], ["blocked", ["failed"]], ["max-tokens", ["failed"]], ["aborted", []], ["forked", []], ["interrupted", []]]) {
    const t = setup({ notifyMinSeconds: 999 }), a = session("a")
    t.start(a); t.end(a, kind)
    await sleep(SETTLE * 2)
    assert.deepEqual(t.events(), expected, kind)
  }
})

test("a short run stays silent, a long one notifies", async () => {
  const t = setup({ notifyMinSeconds: 0.1 }), a = session("a"), b = session("b")
  t.start(a); t.end(a)
  t.start(b); await sleep(130); t.end(b)
  await sleep(SETTLE * 2)
  assert.equal(t.calls.length, 1)
  assert.match(JSON.parse(t.calls[0].body).title, /^Session b/)
})

test("time spent waiting for the user is shown apart and does not lengthen a run", async () => {
  const t = setup({ notifyMinSeconds: 0.2 }), a = session("a")
  t.start(a); t.emit(a, "approval/asked", { id: 1 }); await sleep(300); t.emit(a, "approval/decided", { id: 1 }); t.end(a)
  await sleep(SETTLE * 2)
  assert.deepEqual(t.events(), ["waiting"])
})

test("a finished run shows its working time and the total; overlapping waits count once", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: 0 })
  const body = async (steps) => {
    const t = setup(), a = session("a"), b = child("b", "a")
    t.start(a); steps(t, a, b, (seconds) => context.mock.timers.tick(seconds * 1000)); t.end(a)
    await sleep(SETTLE * 2)
    return JSON.parse(t.calls.at(-1).body).body.match(/\d+/g)
  }
  assert.deepEqual(await body((t, a, b, tick) => tick(120)), ["2"])
  assert.deepEqual(await body((t, a, b, tick) => {
    t.start(b); tick(120)
    t.emit(a, "approval/asked", { id: 1 }); tick(60)
    t.emit(b, "approval/asked", { id: 2 }); tick(60)
    t.emit(a, "approval/decided", { id: 1 }); tick(240)
    t.emit(b, "approval/decided", { id: 2 }); t.end(b)
  }), ["2", "8"])
})

test("a run already under way when the plugin loads notifies without a made-up time", async () => {
  const t = setup({ notifyMinSeconds: 30 }), a = session("a")
  t.end(a)
  await sleep(SETTLE * 2)
  assert.deepEqual(t.events(), ["done"])
  assert.doesNotMatch(JSON.parse(t.calls[0].body).body, /NaN|\d/)
})

test("back-to-back turns are one run", async () => {
  const t = setup(), a = session("a")
  t.start(a); t.end(a); t.start(a)
  await sleep(SETTLE * 2)
  assert.equal(t.calls.length, 0)
  t.end(a)
  await sleep(SETTLE * 2)
  assert.deepEqual(t.events(), ["done"])
})

test("a session waits for its nested subagents, which never notify themselves", async () => {
  const t = setup(), a = session("a"), b = child("b", "a"), c = child("c", "b")
  t.start(a); t.start(b); t.start(c); t.end(a); t.end(b)
  await sleep(SETTLE * 2)
  assert.equal(t.calls.length, 0)
  t.end(c)
  await sleep(SETTLE * 2)
  assert.deepEqual(t.events(), ["done"])
  assert.match(JSON.parse(t.calls[0].body).title, /^Session a/)
})

test("a subagent that disappears without ending does not hold its session forever", async () => {
  const t = setup(), a = session("a"), b = child("b", "a")
  t.start(a); t.start(b); t.end(a)
  await sleep(SETTLE * 2)
  t.disposed(b)
  await sleep(SETTLE * 2)
  assert.deepEqual(t.events(), ["done"])
})

test("other sessions do not hold a finished one", async () => {
  const t = setup(), a = session("a"), b = session("b")
  t.start(b); t.start(a); t.end(a)
  await sleep(SETTLE * 2)
  assert.equal(t.calls.length, 1)
})

test("an approval notifies only when nobody answers in time", async () => {
  const t = setup(), a = session("a")
  t.emit(a, "approval/asked", { id: 1 }); t.emit(a, "approval/decided", { id: 1 })
  await sleep(WAITING * 2)
  assert.equal(t.calls.length, 0)
  t.emit(a, "approval/asked", { id: 2 })
  await sleep(WAITING * 2)
  assert.deepEqual(t.events(), ["waiting"])
})

test("a subagent's approval is reported under the session the user sees", async () => {
  const t = setup(), a = session("a"), b = child("b", "a")
  t.start(a); t.start(b); t.emit(b, "approval/asked", { id: 1 })
  await sleep(WAITING * 2)
  assert.match(JSON.parse(t.calls[0].body).title, /^Session a/)
})

test("questions are observed first in line and passed through unchanged", async () => {
  const t = setup(), a = session("a")
  assert.equal(t.options.get("user-questions/request").prepend, true)
  const answer = { answers: [] }
  assert.equal(await t.ask({ agent: { session: a } }, async () => answer), answer)
  await assert.rejects(async () => t.ask({ agent: { session: a } }, async () => { throw new Error("declined") }), /declined/)
  assert.throws(() => t.ask({ agent: { session: a } }, () => { throw new Error("broken") }), /broken/)
  await sleep(WAITING * 2)
  assert.equal(t.calls.length, 0)
  let finish
  void t.ask({ agent: { session: a } }, () => new Promise((resolve) => { finish = resolve }))
  await sleep(WAITING * 2)
  assert.deepEqual(t.events(), ["waiting"])
  finish(answer)
})

test("Serverchan Max: request shape and acceptance", async () => {
  const t = setup({ webhookUrl: "", serverchanKey: ` ${KEY} ` }, () => new Response('{"pushid":"1"}'))
  const [result] = await t.notifier.test()
  assert.equal(result.ok, true)
  assert.equal(t.calls[0].url, "https://42.max.ft07.com/v1/send")
  assert.equal(t.calls[0].headers.get("authorization"), `Bearer ${KEY}`)
  assert.equal(t.calls[0].redirect, "error")
  assert.deepEqual(Object.keys(JSON.parse(t.calls[0].body)), ["title", "desp", "short", "tags"])
  const old = setup({ webhookUrl: "", serverchanKey: "sctp42tabcdef" })
  assert.equal((await old.notifier.test())[0].code, "bad-serverchan-key")
  assert.equal(old.calls.length, 0)
})

test("Bark: official and self-hosted servers, failure inside a 200 reply", async () => {
  const t = setup({ webhookUrl: "", barkKey: "dev", barkServer: "http://10.0.0.2:8080/bark/" }, () => new Response('{"code":200}'))
  assert.equal((await t.notifier.test())[0].ok, true)
  assert.equal(t.calls[0].url, "http://10.0.0.2:8080/bark/push")
  assert.equal(JSON.parse(t.calls[0].body).device_key, "dev")
  const refused = setup({ webhookUrl: "", barkKey: "dev" }, () => new Response('{"code":400}'))
  assert.equal((await refused.notifier.test())[0].code, "rejected")
  assert.equal(refused.calls[0].url, "https://api.day.app/push")
})

test("webhook: values cannot break a JSON template; plain text and headers work", async () => {
  const a = session("a", { title: 'He said "hi" \\ {body}' })
  const t = setup()
  t.start(a); t.end(a)
  await sleep(SETTLE * 2)
  assert.ok(JSON.parse(t.calls[0].body).title.startsWith('He said "hi" \\ {body}'))
  assert.match(t.calls[0].headers.get("content-type"), /json/)
  const plain = setup({ webhookBody: "{event}: {unknown}", webhookHeaders: '{"X-Token":"v"}' })
  await plain.notifier.test()
  assert.equal(plain.calls[0].body, "test: {unknown}")
  assert.match(plain.calls[0].headers.get("content-type"), /text\/plain/)
  assert.equal(plain.calls[0].headers.get("x-token"), "v")
  assert.doesNotThrow(() => JSON.parse(DEFAULT_WEBHOOK_BODY))
})

test("webhook: bad settings and robot-level errors are reported", async () => {
  for (const [patch, code] of [[{ webhookUrl: "file:///etc/passwd" }, "bad-webhook-url"], [{ webhookHeaders: "X: y" }, "bad-webhook-headers"], [{ webhookHeaders: '{"a b":"c"}' }, "bad-webhook-headers"], [{ webhookHeaders: "[1]" }, "bad-webhook-headers"]]) {
    const t = setup(patch)
    assert.equal((await t.notifier.test())[0].code, code)
    assert.equal(t.calls.length, 0)
  }
  const robot = setup({}, () => new Response('{"errcode":93000}'))
  assert.equal((await robot.notifier.test())[0].code, "rejected")
})

test("recoverable failures are retried, others are not, a test is a single attempt", async () => {
  const run = async (reply) => { const t = setup({}, reply), a = session("a"); t.start(a); t.end(a); await sleep(SETTLE * 4); return t }
  assert.equal((await run((n) => new Response("{}", { status: n < 3 ? 503 : 200 }))).calls.length, 3)
  assert.equal((await run(() => new Response("", { status: 500 }))).calls.length, 3)
  assert.equal((await run(() => new Response("", { status: 401 }))).calls.length, 1)
  assert.equal((await run((n) => { if (n === 1) throw new TypeError("fetch failed"); return new Response("{}") })).calls.length, 2)
  const limited = await run((n) => (n === 1 ? new Response("", { status: 429, headers: { "retry-after": "30" } }) : new Response("{}")))
  assert.equal(limited.calls.length, 1)
  limited.dispose()
  const single = setup({}, () => new Response("", { status: 500 }))
  assert.deepEqual((await single.notifier.test()).map(({ code, status }) => ({ code, status })), [{ code: "http", status: 500 }])
  assert.equal(single.calls.length, 1)
})

test("one failing channel does not affect another", async () => {
  const t = setup({ barkKey: "dev" }, (n) => { if (n === 1) throw new TypeError("down"); return new Response("{}") })
  const results = await t.notifier.test()
  assert.deepEqual(results.map(({ channel, ok }) => [channel, ok]), [["bark", false], ["webhook", true]])
})

test("credentials never reach the log, the results or the status", async () => {
  const t = setup({ serverchanKey: KEY, barkKey: "bark-secret", webhookHeaders: '{"Authorization":"header-secret"}' }, () => { throw new TypeError(`cannot reach https://hook.example/secret-token ${KEY}`) })
  const results = await t.notifier.test()
  const visible = JSON.stringify([t.logs, results, t.notifier.status()])
  for (const secret of [KEY, "bark-secret", "header-secret", "secret-token"]) assert.ok(!visible.includes(secret), secret)
  assert.deepEqual(t.notifier.status().channels, ["serverchan", "bark", "webhook"])
  assert.equal(t.logs.length, 3)
})

test("channels are configured by their key or address alone", () => {
  assert.deepEqual(configuredChannels({ barkServer: DEFAULT_BARK_SERVER, webhookBody: DEFAULT_WEBHOOK_BODY }), [])
  assert.deepEqual(configuredChannels({ serverchanKey: "  " }), [])
})

test("dispose cancels pending notifications", async () => {
  const t = setup(), a = session("a")
  t.start(a); t.end(a); t.emit(a, "approval/asked", { id: 1 }); t.dispose()
  await sleep(WAITING * 2)
  assert.equal(t.calls.length, 0)
})

test("real fetch: a redirect is refused and never followed", async () => {
  let followed = 0
  const server = http.createServer((req, res) => { if (req.url === "/target") { followed += 1; res.end("{}") } else { res.writeHead(307, { location: "/target" }); res.end() } })
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
  const ctx = { on() {}, effect() {}, get() {} }
  const notifier = createNotifier({ ctx, settings: () => ({ webhookUrl: `http://127.0.0.1:${server.address().port}/` }), log() {} })
  const [result] = await notifier.test()
  server.close()
  assert.equal(result.ok, false)
  assert.equal(followed, 0)
})
