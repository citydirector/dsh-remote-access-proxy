/**
 * Turn notifications: decides when a DSH session needs the user's attention and
 * delivers a short message through push services that need nothing from the
 * browser — Serverchan Max, Bark, or any HTTP webhook.
 *
 * A message carries the session title and a status, never conversation text: the
 * services in between can read it. Credentials stay out of logs and results.
 */

/** Configuration fields of this module, in page order. */
export const NOTIFY_FIELDS = [
  "notifyEnabled",
  "notifyDone",
  "notifyFailed",
  "notifyWaiting",
  "notifyMinSeconds",
  "serverchanKey",
  "barkServer",
  "barkKey",
  "webhookUrl",
  "webhookHeaders",
  "webhookBody",
]

export const DEFAULT_BARK_SERVER = "https://api.day.app"
export const DEFAULT_WEBHOOK_BODY = '{"title":"{title}","body":"{body}"}'
export const DEFAULT_MIN_SECONDS = 30

/** A turn that ended may be followed at once by another (a goal round, a subagent's reply). */
const SETTLE_MS = 5000
/** An approval or question answered this quickly needs no notification; automatic answers land here too. */
const WAITING_MS = 15000
const REQUEST_TIMEOUT_MS = 10000
/** Pauses before the second and third attempt. */
const RETRY_MS = [2000, 10000]
const MAX_RETRY_AFTER_MS = 60000
const SERVERCHAN_KEY = /^scx-(\d+)-[A-Za-z0-9]+$/

const TEXT = {
  zh: { done: "已完成", failed: "出错了", waiting: "等待处理", approval: "有操作等你审批", question: "有问题等你回答", plan: "有计划等你审阅", limit: "达到输出上限", blocked: "被拦截", error: "运行中断", took: "用时 {time}", tookTotal: "用时 {time}（含等待共 {total}）", seconds: "{n} 秒", minutes: "{n} 分钟", untitled: "未命名会话", test: "测试通知", testBody: "收到这条，说明通知已经配置好。" },
  en: { done: "Finished", failed: "Failed", waiting: "Needs you", approval: "An action is waiting for your approval", question: "A question is waiting for your answer", plan: "A plan is waiting for your review", limit: "Reached the output limit", blocked: "Blocked", error: "The run stopped with an error", took: "Took {time}", tookTotal: "Took {time} ({total} including waiting for you)", seconds: "{n} s", minutes: "{n} min", untitled: "Untitled session", test: "Test notification", testBody: "If you can read this, notifications are set up." },
}

/** The host has no page language; its system locale is the closest answer. */
function hostText() {
  return TEXT[/^zh/i.test(Intl.DateTimeFormat().resolvedOptions().locale) ? "zh" : "en"]
}

/** A delivery failure with a stable code for the page; `retry` marks a recoverable one. */
class DeliveryError extends Error {
  constructor(code, { status, retry = false, retryAfterMs } = {}) {
    super(code)
    this.code = code
    this.status = status
    this.retry = retry
    this.retryAfterMs = retryAfterMs
  }
}

/** `value` with every known `{name}` replaced; other braces are left alone. */
const fill = (value, fields) => value.replace(/\{(\w+)\}/g, (whole, name) => (Object.hasOwn(fields, name) ? fields[name] : whole))

/** Fill the strings inside a parsed JSON template, so a value can never break the JSON. */
function fillJson(node, fields) {
  if (typeof node === "string") return fill(node, fields)
  if (Array.isArray(node)) return node.map((item) => fillJson(item, fields))
  if (node !== null && typeof node === "object") return Object.fromEntries(Object.entries(node).map(([key, item]) => [key, fillJson(item, fields)]))
  return node
}

function parseJson(text) {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/** An http(s) URL, or a `DeliveryError` naming the setting that is wrong. */
function httpUrl(text, code) {
  const url = URL.canParse(text) ? new URL(text) : undefined
  if (url === undefined || !/^https?:$/.test(url.protocol)) throw new DeliveryError(code)
  return url.href
}

const trimmed = (value) => (typeof value === "string" ? value.trim() : "")

/**
 * The channels. `configured` says whether the user filled it in; `request` builds
 * the HTTP request (throwing `DeliveryError` on a bad setting); `accepted` reads
 * the reply, because these services also report failures inside a 200 response.
 */
const CHANNELS = {
  serverchan: {
    configured: (settings) => trimmed(settings.serverchanKey) !== "",
    request(settings, message) {
      const key = trimmed(settings.serverchanKey)
      const uid = SERVERCHAN_KEY.exec(key)?.[1]
      if (uid === undefined) throw new DeliveryError("bad-serverchan-key")
      return {
        url: `https://${uid}.max.ft07.com/v1/send`,
        headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
        body: JSON.stringify({ title: message.title, desp: message.body, short: message.body, tags: ["DSH"] }),
      }
    },
    accepted: (reply) => reply?.pushid !== undefined,
  },
  bark: {
    configured: (settings) => trimmed(settings.barkKey) !== "",
    request(settings, message) {
      const server = httpUrl(trimmed(settings.barkServer) || DEFAULT_BARK_SERVER, "bad-bark-server")
      return {
        url: `${server.replace(/\/+$/, "")}/push`,
        headers: { "content-type": "application/json; charset=utf-8" },
        body: JSON.stringify({ device_key: trimmed(settings.barkKey), title: message.title, body: message.body, group: "DSH", level: message.event === "waiting" ? "timeSensitive" : "active" }),
      }
    },
    accepted: (reply) => reply?.code === 200,
  },
  webhook: {
    configured: (settings) => trimmed(settings.webhookUrl) !== "",
    request(settings, message) {
      const url = httpUrl(trimmed(settings.webhookUrl), "bad-webhook-url")
      const extra = trimmed(settings.webhookHeaders) === "" ? {} : parseJson(settings.webhookHeaders)
      if (extra === null || typeof extra !== "object" || Array.isArray(extra) || !Object.values(extra).every((value) => typeof value === "string")) throw new DeliveryError("bad-webhook-headers")
      const template = trimmed(settings.webhookBody) || DEFAULT_WEBHOOK_BODY
      const json = parseJson(template)
      let headers
      try {
        headers = new Headers({ "content-type": json === undefined ? "text/plain; charset=utf-8" : "application/json; charset=utf-8" })
        for (const [name, value] of Object.entries(extra)) headers.set(name, value)
      } catch {
        throw new DeliveryError("bad-webhook-headers")
      }
      return { url, headers, body: json === undefined ? fill(template, message) : JSON.stringify(fillJson(json, message)) }
    },
    // WeCom and DingTalk robots answer 200 with a non-zero `errcode` on failure.
    accepted: (reply) => typeof reply?.errcode !== "number" || reply.errcode === 0,
  },
}

/** Names of the channels that are filled in. */
export function configuredChannels(settings) {
  return Object.keys(CHANNELS).filter((name) => CHANNELS[name].configured(settings))
}

/** `Retry-After` in milliseconds (seconds form only), capped. */
function retryAfter(headers) {
  const seconds = Number(headers.get("retry-after") ?? NaN)
  return Number.isFinite(seconds) && seconds >= 0 ? Math.min(seconds * 1000, MAX_RETRY_AFTER_MS) : undefined
}

/** Send one message through one channel, once. Throws `DeliveryError`. */
async function deliver(channel, settings, message, { fetchImpl, signal }) {
  const { url, headers, body } = channel.request(settings, message)
  let response, text
  try {
    // A redirect could carry the credentials to another host.
    response = await fetchImpl(url, { method: "POST", headers, body, redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]) })
    text = await response.text()
  } catch (error) {
    throw new DeliveryError(error?.name === "TimeoutError" ? "timeout" : "network", { retry: !signal.aborted })
  }
  if (!response.ok) throw new DeliveryError("http", { status: response.status, retry: response.status === 429 || response.status >= 500, retryAfterMs: retryAfter(response.headers) })
  if (!channel.accepted(parseJson(text))) throw new DeliveryError("rejected", { status: response.status })
}

/** A duration in seconds below a minute, otherwise in minutes. */
function duration(ms) {
  const text = hostText(), seconds = Math.round(ms / 1000)
  return seconds < 60 ? text.seconds.replace("{n}", String(seconds)) : text.minutes.replace("{n}", String(Math.round(seconds / 60)))
}

/** The body of a finished run: its working time, and the total when it differs. */
function tookText(workedMs, totalMs) {
  const text = hostText()
  // The start is unknown when the plugin was loaded during the run.
  if (Number.isNaN(totalMs)) return text.done
  const time = duration(workedMs), total = duration(totalMs)
  return time === total ? text.took.replace("{time}", time) : text.tookTotal.replace("{time}", time).replace("{total}", total)
}

const outcomeOf = (reason) => ({ completed: "done", error: "failed", blocked: "failed", "max-tokens": "failed" })[reason?.kind]

/**
 * Watch the host's sessions and notify the configured channels.
 *
 * @param options.ctx - the plugin context; listeners end with it.
 * @param options.settings - reads the live configuration.
 * @param options.log - writes one line to the plugin log.
 * @param options.fetchImpl, options.settleMs, options.waitingMs, options.retryMs - replaced by tests.
 * @returns `test()` (one message to every configured channel) and `status()` for the page.
 */
export function createNotifier({ ctx, settings, log, fetchImpl = fetch, settleMs = SETTLE_MS, waitingMs = WAITING_MS, retryMs = RETRY_MS }) {
  /** Live turn state by session id. A subagent keeps its parent's id. */
  const runs = new Map()
  /** Timers of approvals and questions nobody has answered yet, by request. */
  const waits = new Map()
  /** The last result per channel, for the page. */
  const last = {}
  const lifetime = new AbortController()

  const parentOf = (session) => (session.header?.origin === "subagent" ? session.header.parentSession : undefined)

  function runOf(session) {
    let run = runs.get(session.id)
    if (run === undefined) runs.set(session.id, run = { session, parent: parentOf(session), running: false, waiting: 0, waitedMs: 0 })
    return run
  }

  /** The top-level session a (nested) subagent works for; undefined when its chain is unknown. */
  function rootOf(run) {
    const seen = new Set()
    while (run?.parent !== undefined && !seen.has(run)) {
      seen.add(run)
      run = runs.get(run.parent)
    }
    return run?.parent === undefined ? run : undefined
  }

  const busy = (root) => [...runs.values()].some((run) => run.running && rootOf(run) === root)

  function titleOf(session) {
    let title
    try {
      title = session === undefined ? undefined : ctx.get?.("sessionTitle")?.get(session)?.title
    } catch {
      /* a session without a readable title still notifies */
    }
    const text = String(title ?? "").replace(/\s+/g, " ").trim()
    return text === "" ? hostText().untitled : [...text].slice(0, 60).join("")
  }

  const pause = (ms) => new Promise((resolve) => {
    const timer = setTimeout(resolve, ms)
    timer.unref?.()
    lifetime.signal.addEventListener("abort", () => { clearTimeout(timer); resolve() }, { once: true })
  })

  /** Deliver to one channel, retrying recoverable failures; resolves to a result without credentials. */
  async function send(name, config, message, attempts) {
    for (let attempt = 1; ; attempt += 1) {
      let result
      try {
        await deliver(CHANNELS[name], config, message, { fetchImpl, signal: lifetime.signal })
        result = { channel: name, ok: true, at: Date.now() }
      } catch (error) {
        const failure = error instanceof DeliveryError ? error : new DeliveryError("internal")
        if (failure.retry && attempt < attempts && !lifetime.signal.aborted) {
          await pause(failure.retryAfterMs ?? retryMs[attempt - 1] ?? 0)
          if (!lifetime.signal.aborted) continue
        }
        result = { channel: name, ok: false, code: failure.code, ...(failure.status === undefined ? {} : { status: failure.status }), at: Date.now() }
      }
      last[name] = result
      log(`notify ${name} ${message.event} ${result.ok ? "sent" : `failed: ${result.code}${result.status === undefined ? "" : ` ${result.status}`}`}`)
      return result
    }
  }

  function publish(message, attempts = retryMs.length + 1) {
    const config = settings()
    return Promise.all(configuredChannels(config).map((name) => send(name, config, message, attempts)))
  }

  function notify(event, session, body) {
    const config = settings()
    const wanted = { done: config.notifyDone, failed: config.notifyFailed, waiting: config.notifyWaiting }[event]
    if (config.notifyEnabled !== true || wanted === false) return
    const title = titleOf(session)
    void publish({ event, session: title, title: `${title} · ${hostText()[event]}`, body, time: new Date().toISOString() })
  }

  /** Notify once the session and all its subagents have been quiet for `settleMs`. */
  function settle(run) {
    clearTimeout(run.timer)
    if (run.outcome === undefined) return
    run.timer = setTimeout(() => {
      // A subagent still running ends its own turn later and settles again.
      if (run.running || busy(run)) return
      const { outcome, detail } = run
      const totalMs = run.endedAt - run.startedAt
      const workedMs = Math.max(0, totalMs - run.waitedMs)
      run.outcome = run.startedAt = undefined
      run.waitedMs = 0
      const minimum = Number(settings().notifyMinSeconds)
      if (outcome === "done" && workedMs < (Number.isFinite(minimum) ? minimum : DEFAULT_MIN_SECONDS) * 1000) return
      notify(outcome, run.session, outcome === "done" ? tookText(workedMs, totalMs) : hostText()[detail])
    }, settleMs)
    run.timer.unref?.()
  }

  /** Start the clock on a request for the user; `answered(key)` stops it. */
  function wait(key, session, kind) {
    const root = session === undefined ? undefined : rootOf(runOf(session))
    // Requests can overlap; the run waits from the first one to the last answer.
    if (root !== undefined && root.waiting++ === 0) root.waitingSince = Date.now()
    const timer = setTimeout(() => {
      notify("waiting", root?.session ?? session, hostText()[kind])
    }, waitingMs)
    timer.unref?.()
    waits.set(key, { timer, session, root })
  }
  function answered(key) {
    const entry = waits.get(key)
    if (entry === undefined) return
    waits.delete(key)
    clearTimeout(entry.timer)
    const { root } = entry
    if (root === undefined || --root.waiting > 0) return
    const waited = Date.now() - root.waitingSince
    // A quick answer, often an automatic approval, is not time spent waiting for the user.
    if (waited >= waitingMs) root.waitedMs += waited
  }

  function onSessionEvent(session, event) {
    if (event.type === "approval/asked") return wait(event.data.id, session, "approval")
    if (event.type === "approval/decided") return answered(event.data.id)
    if (event.type !== "turn/start" && event.type !== "turn/end") return
    const run = runOf(session)
    if (event.type === "turn/start") {
      clearTimeout(run.timer)
      run.running = true
      // Consecutive turns of one piece of work count as one run.
      run.startedAt ??= Date.now()
      run.outcome = undefined
      return
    }
    run.running = false
    run.endedAt = Date.now()
    if (run.parent !== undefined) {
      const root = rootOf(run)
      if (root !== undefined) settle(root)
      return
    }
    run.outcome = outcomeOf(event.data.reason)
    run.detail = { blocked: "blocked", "max-tokens": "limit" }[event.data.reason?.kind] ?? "error"
    // A cancelled turn was stopped by the user, who needs no notification.
    if (run.outcome === undefined) {
      run.startedAt = undefined
      run.waitedMs = 0
    }
    settle(run)
  }

  function onDisposed(session) {
    const run = runs.get(session.id)
    for (const [key, entry] of waits) if (entry.session === session) answered(key)
    if (run === undefined) return
    const root = rootOf(run)
    run.running = false
    // A finished session may be unloaded before it settles; its timer still reports.
    if (run.outcome === undefined) clearTimeout(run.timer)
    runs.delete(session.id)
    if (root !== undefined && root !== run) settle(root)
  }

  ctx.on("session/event", onSessionEvent)
  ctx.on("session/disposed", onDisposed)
  // Observe only: first in line, because an answerer that claims the request ends the chain.
  ctx.on("user-questions/request", (request, next) => {
    const key = {}
    wait(key, request.agent?.session, request.questions?.[0]?.intent?.kind === "plan-review" ? "plan" : "question")
    const release = () => answered(key)
    let answer
    try {
      answer = next()
    } catch (error) {
      release()
      throw error
    }
    Promise.resolve(answer).then(release, release)
    return answer
  }, { prepend: true })

  ctx.effect(() => () => {
    lifetime.abort()
    for (const run of runs.values()) clearTimeout(run.timer)
    for (const { timer } of waits.values()) clearTimeout(timer)
    runs.clear()
    waits.clear()
  }, "dsh-remote-access-proxy: notifications")

  return {
    /** One attempt per configured channel, whether or not notifications are on. */
    test: () => publish({ event: "test", session: "DSH", title: `DSH · ${hostText().test}`, body: hostText().testBody, time: new Date().toISOString() }, 1),
    status: () => ({ channels: configuredChannels(settings()), last }),
  }
}
