/**
 * dsh-remote-access-proxy, browser half — the Remote Access Proxy configuration
 * page for the host row `remote-access-proxy`.
 *
 * The page answers the two questions a user opens it with — "is it running?" and
 * "what do I type on my phone?" — before any field: a live status line and the
 * entry addresses with copy buttons, read from the host plugin's authenticated
 * `api/remote-access-proxy/status` route. The fields below are grouped by what
 * they control, and booleans render as switches.
 *
 * A bundle row's own page is contributed through the Plugins page's
 * `plugins.row.config` slot, keyed `<bundle package>#<row id>`, and registered a
 * second time under `settings.section` so the same page is also a section of
 * DSH's Settings dialog. The staged form
 * is the one the shipped settings pages use: `SettingsFormModel` over a
 * `configForms` scope plus the `ui-primitives` settings form and fields. Both
 * registrations follow `ctx.configForms.whileServed`, so a deployment that never
 * composed the host plugin — or a remote page, which DSH does not let edit
 * Host settings — shows no page. Every value is a `.volatile()` field of the
 * host plugin's Config: a save lands in the active profile's `cordis.patch.yml`
 * and restarts the embedded server without remounting the plugin.
 *
 * Updates are managed by the DSH Plugins page through npm.
 *
 * Every size the page draws follows the host conversation font size (CSS variables
 * on <body>, see F). Each setting shows a one-line hint for its current value and a
 * collapsed "Details and advice" tree (HELP) written against the host plugin. All
 * visible text is picked per render from <html lang>; the page entries are registered
 * again when that attribute changes, because the Settings label is held by the entry.
 */
window.__ModuleLoader__.load({
  id: "dsh-remote-access-proxy",
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    const react = require("react");
    const {
      SettingsForm,
      SettingsFormModel,
      StateDot,
      Switch,
      settingsNumberField,
      settingsTextField,
      writeClipboard,
    } = require("@deepseek-ai/dsh-client-ui-primitives/client");
    const h = react.createElement;

    /** Settings namespace — the host row's profile entry id, not a separate registration. */
    const NS = "remote-access-proxy";
    /** Bundle package that declares the row; a row page is keyed `<package>#<row id>`. */
    const BUNDLE = "dsh-remote-access-proxy";
    const ROW_KEY = BUNDLE + "#" + NS;
    /** Host status route, relative to the page's `<base href>` so it also works through the proxy. */
    const STATUS_URL = "api/remote-access-proxy/status";
    /** Host route that sends one test message to every saved channel. */
    const NOTIFY_TEST_URL = "api/remote-access-proxy/notify-test";
    const POLL_MS = 3000;

    // ---- copy ----------------------------------------------------------------
    const COPY = {
      zh: {
        summary: "在手机或其它电脑上用浏览器访问 DSH：随机路径入口，可选访问密码和来源地址白名单",
        nav: "远程访问代理",
        statusTitle: "状态",
        listening: "运行中",
        starting: "启动中…",
        disabled: "已关闭",
        error: "未能启动",
        unknown: "读取状态中…",
        freePort: "端口 {port} 现在可用",
        unreachable: "读不到代理状态（插件可能未运行）",
        entries: "入口地址",
        entriesHint: "在同一网络（局域网 / VPN / 反代）的设备上用浏览器打开其中一个地址，存成书签或添加到主屏幕即可。",
        passwordOn: "需要密码：登录后这台设备会被记住 30 天。",
        allowSummary: "只允许来自：{list}（本机始终允许）",
        denied: "刚刚拒绝了 {address} 的连接。如果这是你的设备，把它加进「允许的来源地址」。",
        copy: "复制",
        copied: "已复制",
        remoteNote: "远程页面可以正常使用 DSH；插件更新和部分设置（如 API Key）只能在这台电脑上操作。",
        tlsNote: "未启用 TLS：流量是明文。只在可信网络（VPN、家庭局域网）里这样用；公网请启用 TLS 或放在 HTTPS 反代后面。",
        groupAccess: "访问",
        groupGate: "门禁",
        groupTls: "加密（TLS）",
        groupAdvanced: "高级",
        groupNotify: "通知",
        notifyTest: "发送测试通知",
        notifyTesting: "发送中…",
        notifyTestHint: "发到所有已保存的通道。改过设置请先保存。",
        notifyNone: "还没有已保存的通道：先填一个 Key 或 Webhook 地址并保存。",
        notifySent: "{channel}：已送达服务商",
        notifyFailedLine: "{channel}：{reason}",
        notifyLast: "上次通知失败：",
        notifyOff: "通道已填好，但「启用通知」还没开：会话需要你时不会发送。",
        channels: { serverchan: "Server酱 Max", bark: "Bark", webhook: "Webhook" },
        notifyReasons: {
          "bad-serverchan-key": "SendKey 格式不对，应以 scx- 开头",
          "bad-bark-server": "Bark 服务器地址要以 http:// 或 https:// 开头",
          "bad-webhook-url": "Webhook 地址要以 http:// 或 https:// 开头",
          "bad-webhook-headers": "请求头要写成 JSON 对象，值都是文字",
          timeout: "10 秒内没有回应",
          network: "连不上服务器",
          http: "服务器返回 HTTP {status}",
          rejected: "服务商没有接受，请检查 Key 和内容格式",
          internal: "插件内部出错",
          request: "没能发出测试，请刷新页面再试",
        },
        regenerate: "重新生成入口路径",
        regenerateHint: "保存后旧地址失效，所有设备都需要用新地址重新进入",
        presetPrivate: "只允许局域网和 VPN",
        presetAny: "允许任何地址",
        fields: {
          enabled: "启用",
          listenPort: "监听端口",
          allowFrom: "允许的来源地址",
          secretPath: "随机路径",
          password: "访问密码",
          tlsEnabled: "启用 TLS",
          tlsPfxPath: "证书文件 (.pfx)",
          tlsPassphrase: "证书口令",
          upstreamHost: "上游主机",
          upstreamPort: "上游端口",
          logMaxBytes: "日志上限（字节）",
          logKeep: "日志保留份数",
          notifyEnabled: "启用通知",
          notifyDone: "完成时通知",
          notifyFailed: "出错时通知",
          notifyWaiting: "等你处理时通知",
          notifyMinSeconds: "最短用时（秒）",
          serverchanKey: "Server酱 Max SendKey",
          barkServer: "Bark 服务器",
          barkKey: "Bark 设备 Key",
          webhookUrl: "Webhook 地址",
          webhookHeaders: "Webhook 请求头",
          webhookBody: "Webhook 正文",
        },
        more: "说明与建议",
        lang: "zh",
        auto: "自动",
        form: {
          unavailable: "配置暂不可用（宿主未提供该命名空间）",
          readOnly: "配置只读（本部署以只读方式存储设置）",
          saveFailed: "保存未生效，请检查输入",
          saving: "保存中…",
          save: "保存",
        },
        overridden: "已修改",
        reset: "恢复默认",
        invalid: "输入无效",
        invalidNumber: "请填数字；留空恢复默认",
        on: "开",
        off: "关",
        reasons: {
          "port-in-use": "端口 {port} 已被占用：换一个端口，或关掉占用它的程序（两个 DSH 共用同一个 profile 也会这样）",
          "port-reserved": "端口 {port} 在 Windows 预留的一整段端口里，并没有程序占用它（常见于 WSL 镜像网络和 Hyper-V）。相邻的端口同样不能用，要换到这一段之外",
          "bad-allow": "这些来源地址写法不对：{detail}。可以写 IP（10.0.0.5）、网段（10.0.0.0/24）或范围（10.0.0.5-10.0.0.9）",
          "bad-password": "访问密码最长 256 个字符",
          "port-denied": "没有权限监听端口 {port}：换一个 1024 以上的端口",
          "bad-port": "监听端口要是 1–65535 的整数",
          "bad-secret-path": "随机路径只能是 4–32 位字母、数字、- 或 _",
          "tls-no-cert": "启用 TLS 需要先填证书文件 (.pfx)",
          "tls-load": "证书读不出来：检查证书路径和口令",
        },
      },
      en: {
        summary: "Use DSH from your phone or another computer: a secret-path entry with an optional password and client allow list",
        nav: "Remote access",
        statusTitle: "Status",
        listening: "Running",
        starting: "Starting…",
        disabled: "Off",
        error: "Not running",
        unknown: "Reading status…",
        freePort: "Port {port} is free right now",
        unreachable: "Can't read the proxy status (the plugin may not be running)",
        entries: "Entry addresses",
        entriesHint: "Open one of these in a browser on a device on the same network (LAN, VPN, or behind your reverse proxy), then bookmark it or add it to the home screen.",
        passwordOn: "Password required: a signed-in device is remembered for 30 days.",
        allowSummary: "Only from: {list} (this machine is always allowed)",
        denied: "Just turned away a connection from {address}. If that's your device, add it to Allowed client addresses.",
        copy: "Copy",
        copied: "Copied",
        remoteNote: "Remote pages can use DSH normally; plugin updates and some settings (such as the API key) work only on this computer.",
        tlsNote: "TLS is off, so traffic is plain text. Use it like this only on a trusted network (VPN, home LAN); on the internet turn TLS on or put an HTTPS reverse proxy in front.",
        groupAccess: "Access",
        groupGate: "Gate",
        groupTls: "Encryption (TLS)",
        groupAdvanced: "Advanced",
        groupNotify: "Notifications",
        notifyTest: "Send a test",
        notifyTesting: "Sending…",
        notifyTestHint: "Goes to every saved channel. Save your changes first.",
        notifyNone: "No saved channel yet: enter a key or a webhook address and save.",
        notifySent: "{channel}: accepted by the service",
        notifyFailedLine: "{channel}: {reason}",
        notifyLast: "The last notification failed: ",
        notifyOff: "A channel is set up, but Turn on notifications is off, so nothing is sent when a session needs you.",
        channels: { serverchan: "Serverchan Max", bark: "Bark", webhook: "Webhook" },
        notifyReasons: {
          "bad-serverchan-key": "the SendKey should start with scx-",
          "bad-bark-server": "the Bark server must start with http:// or https://",
          "bad-webhook-url": "the webhook address must start with http:// or https://",
          "bad-webhook-headers": "the headers must be a JSON object with text values",
          timeout: "no reply within 10 seconds",
          network: "could not reach the server",
          http: "the server answered HTTP {status}",
          rejected: "the service did not accept it; check the key and the body format",
          internal: "the plugin hit an internal error",
          request: "the test could not be sent; reload the page and try again",
        },
        regenerate: "Regenerate the entry path",
        regenerateHint: "After saving, the old address stops working and every device re-enters with the new one",
        presetPrivate: "LAN and VPN only",
        presetAny: "Allow any address",
        fields: {
          enabled: "Enabled",
          listenPort: "Listen port",
          allowFrom: "Allowed client addresses",
          secretPath: "Secret path",
          password: "Access password",
          tlsEnabled: "Enable TLS",
          tlsPfxPath: "Certificate (.pfx)",
          tlsPassphrase: "Certificate passphrase",
          upstreamHost: "Upstream host",
          upstreamPort: "Upstream port",
          logMaxBytes: "Log size cap (bytes)",
          logKeep: "Rotated logs kept",
          notifyEnabled: "Turn on notifications",
          notifyDone: "Notify when finished",
          notifyFailed: "Notify on failure",
          notifyWaiting: "Notify when waiting for you",
          notifyMinSeconds: "Shortest run (seconds)",
          serverchanKey: "Serverchan Max SendKey",
          barkServer: "Bark server",
          barkKey: "Bark device key",
          webhookUrl: "Webhook address",
          webhookHeaders: "Webhook headers",
          webhookBody: "Webhook body",
        },
        more: "Details and advice",
        lang: "en",
        auto: "automatic",
        form: {
          unavailable: "Configuration unavailable (the Host does not serve this namespace)",
          readOnly: "Configuration is read-only in this deployment",
          saveFailed: "Not saved — check the values",
          saving: "Saving…",
          save: "Save",
        },
        overridden: "Changed",
        reset: "Reset",
        invalid: "Invalid value",
        invalidNumber: "Enter a number; leave empty for the default",
        on: "On",
        off: "Off",
        reasons: {
          "port-in-use": "Port {port} is already in use: pick another port, or close the program holding it (two DSH apps sharing one profile do this too)",
          "port-reserved": "Port {port} is in a whole range Windows has reserved; no program holds it (usually WSL mirrored networking or Hyper-V). The ports next to it fail too, so pick one outside that range",
          "bad-allow": "These client addresses aren't valid: {detail}. Use an IP (10.0.0.5), a CIDR block (10.0.0.0/24) or a range (10.0.0.5-10.0.0.9)",
          "bad-password": "The access password can be at most 256 characters",
          "port-denied": "No permission to listen on port {port}: pick a port above 1024",
          "bad-port": "The listen port must be an integer from 1 to 65535",
          "bad-secret-path": "The secret path must be 4–32 letters, digits, - or _",
          "tls-no-cert": "TLS needs a certificate file (.pfx) first",
          "tls-load": "The certificate could not be loaded: check its path and passphrase",
        },
      },
    };
    /** Pick the dictionary for the page's language (DSH sets `<html lang>`). */
    function copy() {
      const lang = (document.documentElement.lang || navigator.language || "en").toLowerCase();
      return lang.startsWith("zh") ? COPY.zh : COPY.en;
    }

    // ---- sizes and the details tree ----------------------------------------
    /**
     * Type sizes follow the host conversation font size (--dsh-content-font-size, set on
     * <body> from Settings). The secondary and code sizes are the host derived tokens;
     * the fallbacks are the host defaults. Inputs, buttons and badges are drawn here
     * with these sizes; only the Switch is a host control and keeps its own.
     */
    const F = {
      body: "var(--dsh-content-font-size, 14px)",
      small: "var(--dsh-content-font-size-secondary, 13px)",
      tiny: "calc(var(--dsh-content-font-size-secondary, 13px) - 1px)",
      title: "calc(var(--dsh-content-font-size, 14px) + 1px)",
      code: "var(--dsh-code-font-size, 12px)",
    };
    const RULE = "var(--dsw-alias-border-l2, color-mix(in srgb, CanvasText 20%, transparent))";
    const BRANCH = "var(--dsw-alias-label-primary, CanvasText)";
    /** Colors of the drawn controls: alias variables with system-color fallbacks, so both themes stay legible. */
    const FIELD_BORDER = "var(--dsw-alias-border-l3, color-mix(in srgb, CanvasText 35%, transparent))";
    const FIELD_BG = "var(--dsw-alias-bg-layer-2, Field)";
    const FIELD_TEXT = "var(--dsw-alias-label-primary, FieldText)";
    const ERROR_COLOR = "var(--dsw-alias-state-error-primary, #d93025)";
    /**
     * The details are drawn like the output of the tree command: each line hangs off a
     * vertical rule with a short connector, the last child rule stops at its own line.
     * Pseudo-elements cannot be inline styles, so the rules live in one scoped stylesheet
     * rendered with the page and removed with it.
     */
    const TREE_CLASS = "dsh-remote-access-proxy-tree";
    const TREE_CSS = [
      "." + TREE_CLASS + "{list-style:none;margin:6px 0 2px;padding:0;line-height:1.6}",
      "." + TREE_CLASS + " ." + TREE_CLASS + "{margin:0}",
      "." + TREE_CLASS + " li{position:relative;padding-left:1.3em}",
      "." + TREE_CLASS + " li::before{content:'';position:absolute;left:.35em;top:0;bottom:0;border-left:1px solid " + RULE + "}",
      "." + TREE_CLASS + " li:last-child::before{bottom:auto;height:.8em}",
      "." + TREE_CLASS + " li::after{content:'';position:absolute;left:.35em;top:.8em;width:.65em;border-top:1px solid " + RULE + "}",
      "." + TREE_CLASS + " [data-branch]{color:" + BRANCH + ";font-weight:600}",
    ].join("");

    /**
     * Long help per field, one tree per language. A node is a line of text, or
     * [heading, children]. Top-level branches in order, only those that apply: What it
     * does, Values, terms, Related, Not affected, Advice (required, last). At most two
     * levels of branches. Written against plugin/dsh-remote-access-proxy.mjs.
     * @typedef {string | readonly [heading: string, children: readonly HelpNode[]]} HelpNode
     */
    const HELP = {
      enabled: {
        zh: [
          ["作用", ["总开关：决定代理是否监听。"]],
          ["取值", ["开：代理按下面的设置监听，并转发到 DSH。", "关：代理停止监听，状态显示「已关闭」；其余设置都保留。"]],
          ["例外", ["状态路由走 DSH 自己的 /api，不经过代理，所以关闭后本页仍能读状态、改设置。"]],
          ["建议", ["不需要远程访问时关掉它，不要让端口一直开着。"]],
        ],
        en: [
          ["What it does", ["Master switch: decides whether the proxy listens."]],
          ["Values", ["On: the proxy listens with the settings below and forwards to DSH.", "Off: the proxy stops listening and the status reads Off; every other setting is kept."]],
          ["Not affected", ["The status route runs on the DSH own /api, not through the proxy, so this page still reads the status and edits settings while it is off."]],
          ["Advice", ["Turn it off when you do not need remote access instead of leaving the port open."]],
        ],
      },
      listenPort: {
        zh: [
          ["作用", ["代理监听的端口，入口地址里的 :端口 就是它。"]],
          ["取值", ["1–65535 的整数，默认 13337。", "代理在本机所有网卡上监听（先 IPv6 的 ::，不支持时用 IPv4 的 0.0.0.0）。", "不是这个范围的整数：不启动，状态里会说明。"]],
          ["关联", ["端口对所有网卡开放，谁能连由「允许的来源地址」决定。", "端口被占用时状态会提示；代理会先重试几次，旧实例刚退出时通常能自己恢复。"]],
          ["例外", ["没有权限监听的端口（常见于 1024 以下）：状态提示换一个 1024 以上的端口。", "Windows 会给 WSL 镜像网络和 Hyper-V 整段预留端口，段里的端口没有程序占用也不能用；重启 WSL 或电脑后这一段可能会变。状态会说明，并给出一个可用的端口。"]],
          ["建议", ["一般保持默认。冲突时换一个 1024 以上的端口；两个 DSH 共用同一个 profile 也会抢同一个端口。"]],
        ],
        en: [
          ["What it does", ["The port the proxy listens on; it is the :port in the entry addresses."]],
          ["Values", ["An integer from 1 to 65535, default 13337.", "The proxy listens on every interface of this machine (IPv6 :: first, IPv4 0.0.0.0 when that is not supported).", "Anything else: the proxy does not start and the status says why."]],
          ["Related", ["The port is open on every interface; Allowed client addresses decides who may connect.", "When the port is busy the status says so; the proxy retries a few times first, so a replaced instance usually recovers by itself."]],
          ["Not affected", ["A port the system does not let you use (often below 1024): the status asks for a port above 1024.", "Windows reserves whole port ranges for WSL mirrored networking and Hyper-V; those ports fail although no program holds them, and the range can move when WSL or the computer restarts. The status says so and names a port that is free."]],
          ["Advice", ["Keep the default. On a conflict pick a port above 1024; two DSH apps sharing one profile also fight for the same port."]],
        ],
      },
      allowFrom: {
        zh: [
          ["作用", ["决定哪些客户端地址能连上代理。名单外的连接在 TCP 层直接断开，早于 TLS 握手，扫描器什么也得不到。"]],
          ["取值", [
            "留空：不限制，任何地址都能连接。",
            ["写法", ["可以写 IP、网段、范围，用逗号、空格、分号或换行分隔。", "例如 203.0.113.0/24、203.0.113.5-203.0.113.9（文档示例地址）。", "写法不对：不启动，状态里列出写错的条目。"]],
          ]],
          ["术语", ["网段（CIDR）：203.0.113.0/24 表示 203.0.113.0 到 203.0.113.255 整段。", "范围：203.0.113.5-203.0.113.9 表示这五个地址。"]],
          ["关联", ["「只允许局域网和 VPN」填入私有局域网段、CGNAT/Tailscale 段、IPv6 ULA 和链路本地，填入后在输入框里能看到具体网段。", "「允许任何地址」清空这一项。", "状态面板的入口地址会把落在名单内的网卡排在前面，并显示最近一次被拒绝的地址。"]],
          ["例外", ["本机（127.x 和 ::1）始终允许，所以本机的 HTTPS 反代也能连上。"]],
          ["建议", ["只在局域网或 VPN 里用：点「只允许局域网和 VPN」。", "公网访问时尽量写具体来源地址，并设置访问密码。", "状态里出现「刚刚拒绝了某地址」而它是你的设备：把它加进来。"]],
        ],
        en: [
          ["What it does", ["Decides which client addresses may connect. A connection outside the list is dropped at the TCP level, before any TLS handshake, so a scan learns nothing."]],
          ["Values", [
            "Empty: no restriction, anyone may connect.",
            ["Format", ["IPs, CIDR blocks or ranges, separated by commas, spaces, semicolons or new lines.", "For example 203.0.113.0/24 or 203.0.113.5-203.0.113.9 (documentation addresses).", "A bad entry: the proxy does not start and the status lists the entries."]],
          ]],
          ["Terms", ["CIDR block: 203.0.113.0/24 is the whole range 203.0.113.0 to 203.0.113.255.", "Range: 203.0.113.5-203.0.113.9 is those five addresses."]],
          ["Related", ["LAN and VPN only fills in the private LAN blocks, the CGNAT/Tailscale block, IPv6 ULA and link-local; the field then shows the exact blocks.", "Allow any address empties this field.", "The status panel lists the interfaces inside the list first and shows the last address that was turned away."]],
          ["Not affected", ["This machine (127.x and ::1) is always allowed, so a local HTTPS reverse proxy can connect."]],
          ["Advice", ["Only on a LAN or VPN: click LAN and VPN only.", "Over the internet, write specific source addresses and set an access password.", "If the status says an address was just turned away and it is your device, add it here."]],
        ],
      },
      secretPath: {
        zh: [
          ["作用", ["入口地址里的一段随机路径，是第一道门：只有带这段路径的请求才会被转发到 DSH；其它路径除非带有已登录设备的 cookie，一律返回 403。"]],
          ["取值", ["入口 = <地址>:<端口>/<随机路径>/。", "4–32 位字母、数字、- 或 _；不符合：不启动，状态里会说明。", "留空：首次启动时自动生成 12 位并写进配置。"]],
          ["关联", ["登录 cookie 的签名包含随机路径，所以改它会让所有已记住的设备重新登录。", "「重新生成入口路径」同时换随机路径和服务端密钥：保存后旧地址失效，所有设备都需要用新地址重新进入。"]],
          ["建议", ["把它当密码对待，别发到公开的地方。", "地址泄露时用「重新生成入口路径」；要更稳，再设访问密码。"]],
        ],
        en: [
          ["What it does", ["A random path in the entry address and the first gate: only requests that carry it are forwarded to DSH; any other path gets 403 unless the request has a signed-in device cookie."]],
          ["Values", ["Entry = <address>:<port>/<secret path>/.", "4 to 32 letters, digits, - or _; anything else: the proxy does not start and the status says why.", "Empty: 12 characters are generated at first start and written to the configuration."]],
          ["Related", ["The sign-in cookie signature covers the path, so changing it signs every remembered device out.", "Regenerate the entry path changes the path and the server secret together: after saving, the old address stops working and every device re-enters with the new one."]],
          ["Advice", ["Treat it like a password and do not post it anywhere public.", "If the address leaks, use Regenerate the entry path; for more safety also set an access password."]],
        ],
      },
      password: {
        zh: [
          ["作用", ["访问密码。设了之后，新设备打开入口地址先看到登录页，输入密码才进入 DSH。"]],
          ["取值", ["留空：不需要密码，知道随机路径就能进入。", "最长 256 个字符；更长则不启动。", "修改后所有设备需要重新登录。"]],
          ["关联", ["登录成功后设备被记住 30 天，每次打开页面都会续期。", "同一来源地址 5 分钟内输错 5 次会被锁定，过几分钟再试。", "登录 cookie 的签名包含密码，改密码就是让所有设备下线。"]],
          ["建议", ["经公网访问时一定要设。", "没开 TLS 时密码以明文 http 传输，只在 VPN 或可信局域网里这样用。"]],
        ],
        en: [
          ["What it does", ["The access password. Once set, a new device that opens the entry address sees a sign-in page first and gets into DSH only with the password."]],
          ["Values", ["Empty: no password, the secret path alone opens the site.", "At most 256 characters; longer and the proxy does not start.", "Changing it signs every device out."]],
          ["Related", ["A signed-in device is remembered for 30 days and renewed on every page load.", "Five wrong attempts from one address within 5 minutes lock it out; try again a few minutes later.", "The cookie signature covers the password, so changing it signs every device out."]],
          ["Advice", ["Always set it when the proxy is reachable from the internet.", "Without TLS the password travels in plain http: do that only on a VPN or a trusted LAN."]],
        ],
      },
      tlsEnabled: {
        zh: [
          ["作用", ["让代理用 https 而不是 http 提供服务。", "源码注释的原因：浏览器只在安全上下文里提供 crypto.randomUUID，纯 http 的远程访问会让网页客户端出问题。"]],
          ["取值", ["开：https（浏览器需接受一次自签证书）。", "关：明文 http。"]],
          ["关联", ["开启必须填「证书文件 (.pfx)」，否则不启动。", "证书读不出来也不启动：检查路径和「证书口令」。", "开启后登录 cookie 带 Secure 标记。"]],
          ["例外", ["放在 HTTPS 反代后面时可以不开；本机连接始终允许。"]],
          ["建议", ["公网访问请开 TLS，或放在 HTTPS 反代后面。", "只有 VPN、家庭局域网这类可信网络才用明文。"]],
        ],
        en: [
          ["What it does", ["Serves the proxy over https instead of http.", "The reason given in the source: browsers offer crypto.randomUUID only in a secure context, so plain-http remote access breaks the web client."]],
          ["Values", ["On: https (accept the self-signed certificate once).", "Off: plain http."]],
          ["Related", ["Turning it on needs a Certificate (.pfx); without one the proxy does not start.", "A certificate that cannot be loaded also stops it: check the path and the passphrase.", "With TLS the sign-in cookie carries the Secure flag."]],
          ["Not affected", ["Behind an HTTPS reverse proxy you can leave it off; this machine is always allowed."]],
          ["Advice", ["Over the internet turn TLS on or put an HTTPS reverse proxy in front.", "Use plain http only on a trusted network such as a VPN or a home LAN."]],
        ],
      },
      tlsPfxPath: {
        zh: [
          ["作用", ["TLS 用的证书文件（.pfx，内含私钥）。"]],
          ["取值", ["启用 TLS 时必填；相对路径相对于 DSH 的工作目录。", "读不出来：不启动，状态提示检查证书路径和口令。"]],
          ["例外", ["没有启用 TLS 时不会读这个文件。"]],
          ["建议", ["写绝对路径，免得工作目录变化后找不到。"]],
        ],
        en: [
          ["What it does", ["The certificate file TLS uses (.pfx, private key included)."]],
          ["Values", ["Required with TLS; relative paths resolve from the DSH working directory.", "If it cannot be loaded the proxy does not start and the status asks you to check the path and passphrase."]],
          ["Not affected", ["The file is not read while TLS is off."]],
          ["Advice", ["Use an absolute path so a changed working directory cannot lose it."]],
        ],
      },
      tlsPassphrase: {
        zh: [
          ["作用", ["打开 .pfx 证书用的口令。"]],
          ["取值", ["导出 pfx 时设置的口令，没有就留空。"]],
          ["例外", ["没有启用 TLS 时不使用。"]],
          ["建议", ["口令保存在 profile 的配置里，不要复用其它重要口令。"]],
        ],
        en: [
          ["What it does", ["The passphrase that opens the .pfx certificate."]],
          ["Values", ["The passphrase set when exporting the pfx; leave it empty if there is none."]],
          ["Not affected", ["Not used while TLS is off."]],
          ["Advice", ["It is stored in the profile configuration, so do not reuse an important passphrase."]],
        ],
      },
      upstreamHost: {
        zh: [
          ["作用", ["代理把请求转发到哪个主机，也就是 DSH 网页服务所在的主机。"]],
          ["取值", ["留空：自动跟随当前 DSH 实例。", "自动时先读正在运行的网页服务，再读启动参数，最后回退 127.0.0.1；0.0.0.0 和 :: 这类监听地址会换成 127.0.0.1。"]],
          ["关联", ["和「上游端口」配合：任何一项留空（端口为 0）就按自动处理，每个请求都重新读取实际地址。"]],
          ["建议", ["一般留空；只有 DSH 的网页服务不在本机默认地址时才填。"]],
        ],
        en: [
          ["What it does", ["The host the proxy forwards requests to: the host of the DSH web service."]],
          ["Values", ["Empty: follow the running DSH instance.", "Automatic means the running web service first, then the startup arguments, then 127.0.0.1; a bind address such as 0.0.0.0 or :: becomes 127.0.0.1."]],
          ["Related", ["Works with Upstream port: if either is left empty (port 0) the address is automatic and re-read on every request."]],
          ["Advice", ["Leave it empty; fill it only when the DSH web service is not at the default address on this machine."]],
        ],
      },
      upstreamPort: {
        zh: [
          ["作用", ["代理把请求转发到哪个端口，也就是 DSH 网页服务的端口。"]],
          ["取值", ["0 = 自动：读当前实例实际绑定的端口。", "桌面版用 --port 0 启动，真正的端口只有运行后才知道，所以自动值每个请求都会重新读。", "实在读不到时回退 3080。"]],
          ["关联", ["和「上游主机」配合，两项都填了才是固定地址。"]],
          ["建议", ["保持 0。"]],
        ],
        en: [
          ["What it does", ["The port the proxy forwards requests to: the port of the DSH web service."]],
          ["Values", ["0 = automatic: read the port the running instance actually bound.", "The desktop app starts with --port 0, so the real port is known only at run time; the automatic value is re-read on every request.", "When nothing can be read it falls back to 3080."]],
          ["Related", ["Works with Upstream host; the address is fixed only when both are set."]],
          ["Advice", ["Keep 0."]],
        ],
      },
      logMaxBytes: {
        zh: [
          ["作用", ["access.log 放在插件文件旁，记录入口、登录、拒绝等事件；超过这个大小就轮转。"]],
          ["取值", ["单位是字节，默认 1048576（1 MiB）。", "0 = 不轮转，文件一直增长。"]],
          ["关联", ["轮转后留几份由「日志保留份数」决定。"]],
          ["建议", ["保持默认；想留更长的历史，调大保留份数，不要取消上限。"]],
        ],
        en: [
          ["What it does", ["access.log sits beside the plugin file and records entries, sign-ins, refusals and so on; it rotates once it passes this size."]],
          ["Values", ["In bytes, default 1048576 (1 MiB).", "0 = never rotate; the file keeps growing."]],
          ["Related", ["How many rotated files remain is set by Rotated logs kept."]],
          ["Advice", ["Keep the default; for a longer history raise the number of files kept instead of removing the cap."]],
        ],
      },
      logKeep: {
        zh: [
          ["作用", ["日志轮转后保留多少份旧文件。"]],
          ["取值", ["保留 access.log.1…N，默认 3 份。", "0 = 不留历史：轮转时直接清空 access.log。"]],
          ["关联", ["和「日志上限（字节）」配合：上限为 0 时不轮转，这一项也就用不上。"]],
          ["建议", ["磁盘紧张就调小，需要追溯较久的访问记录就调大。"]],
        ],
        en: [
          ["What it does", ["How many older log files are kept after a rotation."]],
          ["Values", ["Keeps access.log.1…N, default 3.", "0 = keep no history: the log is emptied on rotation."]],
          ["Related", ["Works with Log size cap: with the cap at 0 nothing rotates and this setting is unused."]],
          ["Advice", ["Lower it when disk space is tight, raise it when you need older access records."]],
        ],
      },
      notifyEnabled: {
        zh: [
          ["作用",["总开关：会话需要你时，由这台电脑把消息发到下面填好的通道。"]],
          ["取值",["开：所有已填写的通道都会收到。","关：不发通知；「发送测试通知」仍然可用。"]],
          ["关联",["和代理是否启用无关：只在本机使用 DSH 也能收到通知。","消息只含会话名和状态，不含对话内容；子代理不会单独触发。"]],
          ["建议",["先填一个通道，保存后发一条测试，再打开。"]],
        ],
        en: [
          ["What it does",["Master switch: when a session needs you, this computer sends a message to every channel filled in below."]],
          ["Values",["On: every configured channel receives it.","Off: nothing is sent; Send a test still works."]],
          ["Related",["Independent of the proxy: it also works when DSH is only used on this computer.","A message has the session title and a status, never conversation text; subagents do not notify on their own."]],
          ["Advice",["Fill in one channel, save, send a test, then turn this on."]],
        ],
      },
      notifyDone: {
        zh: [
          ["作用",["会话完成、并且所有子代理都结束后通知。"]],
          ["取值",["开始下一轮（例如目标模式自动继续）时不会提前通知。"]],
          ["建议",["短对话太吵时，调大「最短用时」，不必关掉它。"]],
        ],
        en: [
          ["What it does",["Notifies when a session has finished and all its subagents have ended."]],
          ["Values",["Nothing is sent early when another turn starts right away, such as a goal round."]],
          ["Advice",["If short chats are noisy, raise Shortest run instead of turning this off."]],
        ],
      },
      notifyFailed: {
        zh: [
          ["作用",["运行出错、被拦截或达到输出上限时通知。"]],
          ["取值",["你自己点停止不会通知。"]],
          ["建议",["建议保持开启。"]],
        ],
        en: [
          ["What it does",["Notifies when a run stops with an error, is blocked, or reaches the output limit."]],
          ["Values",["Stopping a run yourself does not notify."]],
          ["Advice",["Keep it on."]],
        ],
      },
      notifyWaiting: {
        zh: [
          ["作用",["有审批、提问或计划审阅在等你时通知。"]],
          ["取值",["等待超过 15 秒才发；这段时间内处理了，或被自动放行，就不发。"]],
          ["建议",["建议保持开启：这时 DSH 停着等你。"]],
        ],
        en: [
          ["What it does",["Notifies when an approval, a question or a plan review is waiting for you."]],
          ["Values",["Sent after 15 seconds; nothing is sent if it is answered, or approved automatically, before that."]],
          ["Advice",["Keep it on: DSH is paused until you answer."]],
        ],
      },
      notifyMinSeconds: {
        zh: [
          ["作用",["用时短于这个秒数的完成不通知。"]],
          ["取值",["单位是秒，默认 30；0 = 每次完成都通知。","等你审批或回答的时间不算在内。"]],
          ["例外",["出错和等待处理不受它影响。"]],
          ["建议",["30–60 秒适合多数情况。"]],
        ],
        en: [
          ["What it does",["A run that finishes faster than this does not notify."]],
          ["Values",["In seconds, default 30; 0 = notify every time.","Time spent waiting for your approval or answer does not count."]],
          ["Not affected",["Failures and requests waiting for you."]],
          ["Advice",["30 to 60 seconds suits most uses."]],
        ],
      },
      serverchanKey: {
        zh: [
          ["作用",["Server酱 Max 的 SendKey。填了就启用这个通道。"]],
          ["取值",["格式是 scx-<数字>-<字母数字>，在 max.ft07.com 的「Key 管理」里复制。","不支持 Server酱³（sctp 开头）和 Turbo（SCT 开头）的 Key。"]],
          ["关联",["Key 保存在 profile 的配置里，不会写进日志。"]],
          ["建议",["在手机上装好 Server酱 Max App 并登录后再测试。"]],
        ],
        en: [
          ["What it does",["The SendKey of Serverchan Max. Filling it in turns the channel on."]],
          ["Values",["Looks like scx-<number>-<letters and digits>; copy it from Key management at max.ft07.com.","Serverchan 3 (sctp…) and Turbo (SCT…) keys are not supported."]],
          ["Related",["The key is stored in the profile configuration and never written to the log."]],
          ["Advice",["Install the Serverchan Max app and sign in before testing."]],
        ],
      },
      barkServer: {
        zh: [
          ["作用",["Bark 服务器地址。"]],
          ["取值",["默认是官方服务器 https://api.day.app；自建时填自己的地址。"]],
          ["建议",["没有自建就保持默认。"]],
        ],
        en: [
          ["What it does",["The Bark server address."]],
          ["Values",["Defaults to the official https://api.day.app; enter your own when self-hosting."]],
          ["Advice",["Keep the default unless you host a server."]],
        ],
      },
      barkKey: {
        zh: [
          ["作用",["Bark App 里显示的设备 Key。填了就启用这个通道。"]],
          ["取值",["测试地址 https://api.day.app/<Key>/… 里的那一段。"]],
          ["建议",["只填 Key，不要填整个网址。"]],
        ],
        en: [
          ["What it does",["The device key shown in the Bark app. Filling it in turns the channel on."]],
          ["Values",["It is the <key> part of the sample address https://api.day.app/<key>/…"]],
          ["Advice",["Enter only the key, not the whole address."]],
        ],
      },
      webhookUrl: {
        zh: [
          ["作用",["把通知用 POST 发到这个地址。填了就启用这个通道。"]],
          ["取值",["以 http:// 或 https:// 开头。","不跟随跳转，免得把密钥带到别的网站。"]],
          ["关联",["内容由「Webhook 正文」决定，可以接企业微信、钉钉、飞书、ntfy 等。"]],
          ["建议",["机器人地址里常带密钥，把它当密码对待。"]],
        ],
        en: [
          ["What it does",["Notifications are sent to this address with POST. Filling it in turns the channel on."]],
          ["Values",["Starts with http:// or https://.","Redirects are not followed, so credentials cannot reach another site."]],
          ["Related",["Webhook body decides the content, so it works with WeCom, DingTalk, Feishu, ntfy and others."]],
          ["Advice",["Robot addresses often contain a secret; do not share them."]],
        ],
      },
      webhookHeaders: {
        zh: [
          ["作用",["附加的请求头，写成 JSON 对象。"]],
          ["取值",["例如 {\"Authorization\":\"Bearer 你的令牌\"}；不需要就留空。"]],
          ["建议",["只有对方要求鉴权时才填。"]],
        ],
        en: [
          ["What it does",["Extra request headers as a JSON object."]],
          ["Values",["For example {\"Authorization\":\"Bearer your-token\"}; leave it empty if none are needed."]],
          ["Advice",["Fill it in only when the receiver asks for authentication."]],
        ],
      },
      webhookBody: {
        zh: [
          ["作用",["请求正文的模板。"]],
          ["取值",["可用 {title}、{body}、{session}、{event}、{time}；{event} 是 done、failed、waiting 或 test。","写成 JSON 就按 JSON 发送，内容会自动转义；否则按纯文本发送。"]],
          ["建议",["企业微信可以用：{\"msgtype\":\"text\",\"text\":{\"content\":\"{title}\\n{body}\"}}"]],
        ],
        en: [
          ["What it does",["Template of the request body."]],
          ["Values",["Use {title}, {body}, {session}, {event} and {time}; {event} is done, failed, waiting or test.","A JSON template is sent as JSON with values escaped; anything else is sent as plain text."]],
          ["Advice",["For WeCom use: {\"msgtype\":\"text\",\"text\":{\"content\":\"{title}\\n{body}\"}}"]],
        ],
      },
    };

    /** A number from field text: the fallback when empty, undefined when it is not a number. */
    function num(text, fallback) {
      const s = String(text == null ? "" : text).trim();
      if (s === "") return fallback;
      const n = Number(s);
      return Number.isFinite(n) ? n : undefined;
    }
    /** The one-line hint for the current value of a field: what that value does. */
    const HINTS = {
      enabled: (v, zh) => (v === "true" ? (zh ? "代理按下面的设置监听。" : "The proxy listens with the settings below.") : (zh ? "已关闭：代理不监听，远程设备连不上。" : "Off: the proxy does not listen, so remote devices cannot connect.")),
      listenPort: (v, zh) => {
        const n = num(v, 13337);
        if (n === undefined) return zh ? "1–65535 的整数，默认 13337。" : "An integer from 1 to 65535, default 13337.";
        return zh ? "在本机所有网卡的 " + n + " 端口监听。" : "Listens on port " + n + " of every interface of this machine.";
      },
      allowFrom: (v, zh) => {
        const n = v.split(/[\s,;]+/).filter(Boolean).length;
        if (n === 0) return zh ? "留空：任何地址都能连接。" : "Empty: anyone may connect.";
        return zh ? "只有名单里的 " + n + " 项地址能连接，其余直接断开；本机始终允许。" : "Only the " + n + " listed entries may connect, others are dropped; this machine is always allowed.";
      },
      secretPath: (v, zh) => (v.trim() === "" ? (zh ? "留空：首次启动时自动生成。" : "Empty: generated at first start.") : (zh ? "入口路径是 /" + v.trim() + "/。" : "The entry path is /" + v.trim() + "/.")),
      password: (v, zh) => (v === "" ? (zh ? "留空：知道随机路径就能进入。" : "Empty: the secret path alone opens the site.") : (zh ? "新设备要先输入密码，登录后记住 30 天。" : "New devices must enter the password; a signed-in device is remembered for 30 days.")),
      tlsEnabled: (v, zh) => (v === "true" ? (zh ? "https：浏览器需接受一次自签证书。" : "https: accept the self-signed certificate once.") : (zh ? "明文 http。" : "Plain http.")),
      tlsPfxPath: (v, zh) => (v.trim() === "" ? (zh ? "启用 TLS 时必填。" : "Required with TLS.") : (zh ? "相对路径相对于 DSH 的工作目录。" : "Relative paths resolve from the DSH working directory.")),
      tlsPassphrase: (v, zh) => (v === "" ? (zh ? "证书没有口令就留空。" : "Leave empty if the certificate has no passphrase.") : (zh ? "导出 pfx 时设置的口令。" : "The passphrase set when exporting the pfx.")),
      upstreamHost: (v, zh) => (v.trim() === "" ? (zh ? "留空：自动跟随当前 DSH 实例。" : "Empty: follow the running DSH instance.") : (zh ? "转发到主机 " + v.trim() + "。" : "Forwards to host " + v.trim() + ".")),
      upstreamPort: (v, zh) => {
        const n = num(v, 0);
        if (n === undefined) return zh ? "0 = 自动，或填一个端口。" : "0 = automatic, or enter a port.";
        if (n === 0) return zh ? "0 = 自动：读当前实例实际绑定的端口。" : "0 = automatic: reads the port the running instance actually bound.";
        return zh ? "转发到端口 " + n + "。" : "Forwards to port " + n + ".";
      },
      logMaxBytes: (v, zh) => {
        const n = num(v, 1048576);
        if (n === undefined) return zh ? "字节数；0 = 不轮转。" : "A number of bytes; 0 = never rotate.";
        if (n === 0) return zh ? "0 = 不轮转，日志一直增长。" : "0 = never rotate; the log keeps growing.";
        return zh ? "access.log 超过 " + n + " 字节就轮转。" : "access.log rotates once it passes " + n + " bytes.";
      },
      logKeep: (v, zh) => {
        const n = num(v, 3);
        if (n === undefined) return zh ? "份数；0 = 不留历史。" : "A number of files; 0 = keep no history.";
        if (n === 0) return zh ? "0 = 不留历史，轮转时直接清空。" : "0 = keep no history; the log is emptied on rotation.";
        return zh ? "保留 access.log.1…" + n + "。" : "Keeps access.log.1…" + n + ".";
      },
      notifyEnabled: (v, zh) => (v === "true" ? (zh ? "会话需要你时，发到所有已填写的通道。" : "Sent to every configured channel when a session needs you.") : (zh ? "已关闭：不发通知。" : "Off: nothing is sent.")),
      notifyDone: (v, zh) => (v === "true" ? (zh ? "会话和它的子代理都结束后通知。" : "Sent once the session and its subagents have ended.") : (zh ? "完成时不通知。" : "Not sent when a run finishes.")),
      notifyFailed: (v, zh) => (v === "true" ? (zh ? "出错、被拦截或达到输出上限时通知。" : "Sent on an error, a block or the output limit.") : (zh ? "出错时不通知。" : "Not sent on failure.")),
      notifyWaiting: (v, zh) => (v === "true" ? (zh ? "审批、提问或计划等了 15 秒还没处理时通知。" : "Sent when an approval, question or plan has waited 15 seconds.") : (zh ? "等你处理时不通知。" : "Not sent while something waits for you.")),
      notifyMinSeconds: (v, zh) => {
        const n = num(v, 30);
        if (n === undefined) return zh ? "秒数；0 = 每次都通知。" : "A number of seconds; 0 = always notify.";
        if (n === 0) return zh ? "0 = 每次完成都通知。" : "0 = notify after every run.";
        return zh ? "用时不到 " + n + " 秒的完成不通知。" : "Runs that finish within " + n + " seconds do not notify.";
      },
      serverchanKey: (v, zh) => (v.trim() === "" ? (zh ? "留空：不使用。" : "Empty: not used.") : (zh ? "以 scx- 开头的 SendKey。" : "A SendKey that starts with scx-.")),
      barkServer: (v, zh) => (zh ? "默认是官方服务器；填了设备 Key 才会使用。" : "The official server by default; used once a device key is set."),
      barkKey: (v, zh) => (v.trim() === "" ? (zh ? "留空：不使用。" : "Empty: not used.") : (zh ? "只填 Key，不要填整个网址。" : "Only the key, not the whole address.")),
      webhookUrl: (v, zh) => (v.trim() === "" ? (zh ? "留空：不使用。" : "Empty: not used.") : (zh ? "用 POST 发到这个地址。" : "Sent to this address with POST.")),
      webhookHeaders: (v, zh) => (v.trim() === "" ? (zh ? "留空：不加请求头。" : "Empty: no extra headers.") : (zh ? "JSON 对象，例如 {\"Authorization\":\"…\"}。" : "A JSON object such as {\"Authorization\":\"…\"}.")),
      webhookBody: (v, zh) => (zh ? "可用 {title}、{body}、{session}、{event}、{time}。" : "Use {title}, {body}, {session}, {event} and {time}."),
    };
    /** Hint line for a field in the page language. */
    function hintFor(name, text, t) {
      const make = HINTS[name];
      return make === undefined ? "" : make(String(text == null ? "" : text), t.lang === "zh");
    }
    /** One tree level: a line of text, or a branch with its own list. */
    function helpTree(nodes, key) {
      return h(
        "ul",
        { className: TREE_CLASS },
        nodes.map((node, i) => (typeof node === "string"
          ? h("li", { key: key + "-" + i }, node)
          : h("li", { key: key + "-" + i }, h("span", { "data-branch": "" }, node[0]), helpTree(node[1], key + "-" + i)))),
      );
    }
    /** The collapsed details under a field hint; null when a field has no help. */
    function helpDetails(name, t) {
      const help = HELP[name] && HELP[name][t.lang];
      if (help === undefined || help.length === 0) return null;
      return h("details", { key: "more", style: S.more, "data-setting-help": name }, h("summary", { style: S.summary }, t.more), helpTree(help, name));
    }

    // ---- field specs -------------------------------------------------------
    /** A two-state field; the page renders it as a Switch rather than a text box. */
    const booleanField = (field) => ({
      field,
      format: (value) => (value === true ? "true" : "false"),
      parse: (text) => ({ kind: "set", value: text === "true" }),
    });

    /** Fields by group, in page order. `kind` picks the control. */
    const GROUPS = [
      { title: "groupAccess", fields: [
        { spec: booleanField("enabled"), kind: "boolean" },
        { spec: settingsNumberField("listenPort"), kind: "number" },
        { spec: settingsTextField("allowFrom"), kind: "text", presets: true },
      ] },
      { title: "groupGate", gate: true, fields: [
        { spec: settingsTextField("secretPath"), kind: "text" },
        { spec: settingsTextField("password"), kind: "text", secret: true },
        // The server secret that signs remembered devices: edited only by the
        // regenerate button, never shown.
        { spec: settingsTextField("cookieValue"), kind: "text", hidden: true },
      ] },
      { title: "groupTls", fields: [
        { spec: booleanField("tlsEnabled"), kind: "boolean" },
        { spec: settingsTextField("tlsPfxPath"), kind: "text" },
        { spec: settingsTextField("tlsPassphrase"), kind: "text", secret: true },
      ] },
      { title: "groupNotify", notify: true, fields: [
        { spec: booleanField("notifyEnabled"), kind: "boolean" },
        { spec: booleanField("notifyDone"), kind: "boolean" },
        { spec: booleanField("notifyFailed"), kind: "boolean" },
        { spec: booleanField("notifyWaiting"), kind: "boolean" },
        { spec: settingsNumberField("notifyMinSeconds"), kind: "number" },
        { spec: settingsTextField("serverchanKey"), kind: "text", secret: true },
        { spec: settingsTextField("barkKey"), kind: "text", secret: true },
        { spec: settingsTextField("barkServer"), kind: "text" },
        { spec: settingsTextField("webhookUrl"), kind: "text", secret: true },
        { spec: settingsTextField("webhookHeaders"), kind: "text", secret: true },
        { spec: settingsTextField("webhookBody"), kind: "text" },
      ] },
      { title: "groupAdvanced", fields: [
        { spec: settingsTextField("upstreamHost"), kind: "text", auto: true },
        { spec: settingsNumberField("upstreamPort"), kind: "number", auto: true },
        { spec: settingsNumberField("logMaxBytes"), kind: "number" },
        { spec: settingsNumberField("logKeep"), kind: "number" },
      ] },
    ];
    const FIELDS = GROUPS.flatMap((group) => group.fields);
    /** Private LANs, CGNAT/Tailscale, IPv6 ULA and link-local (matches the host's PRIVATE_NETWORKS). */
    const PRIVATE_NETWORKS = "10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, 100.64.0.0/10, fc00::/7, fe80::/10";

    /** A random lowercase alphanumeric token (getRandomValues works on any origin). */
    function randomToken(length) {
      const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
      const limit = 256 - (256 % chars.length);
      let out = "";
      while (out.length < length) {
        for (const byte of crypto.getRandomValues(new Uint8Array(length * 2))) {
          if (byte >= limit) continue;
          out += chars[byte % chars.length];
          if (out.length === length) break;
        }
      }
      return out;
    }

    // ---- staged form over the host row's configuration form ----------------
    /**
     * Bridges this page onto the shared form of one Host entry: field reads,
     * staged drafts, and the single revision-fenced write a save performs.
     */
    class RemoteAccessProxyCardController {
      constructor(scope) {
        this.form = new SettingsFormModel(scope, FIELDS.map((entry) => entry.spec));
        this.store = this.form.bind(() => this.projection());
        /** The plugin manager Remote and whether this page runs on the Host's machine; set once served. */
      }
      projection() {
        const out = { ...this.form.shell() };
        for (const entry of FIELDS) out[entry.spec.field] = this.form.field(entry.spec.field);
        return out;
      }
      /** The face the page's slot entry injects: one snapshot store plus the form actions. */
      inject() {
        return { hooks: { rapCard: this.store }, ...this.form.actions() };
      }
      dispose() {
        this.form.dispose();
      }
    }

    // ---- live status ---------------------------------------------------------
    /** Poll the host plugin's status route while the page is open. */
    function useProxyStatus(refreshKey) {
      const [status, setStatus] = react.useState(undefined);
      // "Check now" answers with a fresh status document; show it at once.
      react.useEffect(() => {
        const onFresh = (event) => setStatus(event.detail);
        window.addEventListener("rap-status", onFresh);
        return () => window.removeEventListener("rap-status", onFresh);
      }, []);
      react.useEffect(() => {
        let alive = true;
        let timer;
        const read = async () => {
          try {
            const response = await fetch(STATUS_URL, { credentials: "same-origin", cache: "no-store" });
            const next = response.ok ? await response.json() : { state: "unreachable" };
            if (alive) setStatus(next);
          } catch (_error) {
            if (alive) setStatus({ state: "unreachable" });
          }
          if (alive) timer = setTimeout(read, POLL_MS);
        };
        void read();
        return () => {
          alive = false;
          clearTimeout(timer);
        };
      }, [refreshKey]);
      return status;
    }

    // ---- UI ----------------------------------------------------------------
    const S = {
      panel: { display: "flex", flexDirection: "column", gap: 10, padding: 16, marginBottom: 24, borderRadius: 12, border: "0.5px solid var(--dsw-alias-border-l3)", background: "var(--dsw-alias-bg-layer-1)" },
      statusLine: { display: "flex", alignItems: "center", gap: 8, fontSize: F.body, fontWeight: 500, color: "var(--dsw-alias-label-primary)" },
      reason: { margin: 0, fontSize: F.small, lineHeight: 1.5, color: "var(--dsw-alias-state-error-primary)", overflowWrap: "anywhere" },
      label: { margin: "6px 0 0", fontSize: F.small, fontWeight: 500, color: "var(--dsw-alias-label-secondary)" },
      urlRow: { display: "flex", alignItems: "center", gap: 8 },
      url: { flex: 1, minWidth: 0, padding: "6px 10px", borderRadius: 8, background: "var(--dsw-alias-bg-layer-3)", fontFamily: "var(--dsw-font-mono, ui-monospace, monospace)", fontSize: F.code, color: "var(--dsw-alias-label-primary)", overflowWrap: "anywhere", userSelect: "all" },
      note: { margin: 0, fontSize: F.small, lineHeight: 1.5, color: "var(--dsw-alias-label-tertiary)" },
      warn: { margin: 0, fontSize: F.small, lineHeight: 1.5, color: "var(--dsw-alias-state-warn-label, var(--dsw-alias-label-secondary))" },
      groupTitle: { margin: "20px 0 0", fontSize: F.title, fontWeight: 600, color: "var(--dsw-alias-label-primary)" },
      field: { display: "flex", flexDirection: "column", gap: 6, padding: "12px 0", borderTop: "1px solid var(--dsw-alias-border-l2)" },
      head: { display: "flex", alignItems: "center", gap: 8 },
      fieldLabel: { flex: 1, fontSize: F.body, fontWeight: 500, color: "var(--dsw-alias-label-primary)" },
      badges: { display: "inline-flex", alignItems: "center", gap: 8 },
      reset: { cursor: "pointer", background: "none", border: 0, fontSize: F.small, color: "var(--dsw-alias-label-secondary)" },
      hint: { color: "var(--dsw-alias-label-tertiary)", fontSize: F.small, lineHeight: 1.5, margin: 0 },
      regen: { display: "flex", alignItems: "center", gap: 10, padding: "10px 0 2px" },
      ok: { margin: 0, fontSize: F.small, lineHeight: 1.5, color: "var(--dsw-alias-state-success-primary, var(--dsw-alias-label-primary))" },
      pre: { margin: 0, maxHeight: 180, overflow: "auto", padding: "8px 10px", borderRadius: 8, background: "var(--dsw-alias-bg-layer-3)", fontFamily: "var(--dsw-font-mono, ui-monospace, monospace)", fontSize: F.code, whiteSpace: "pre-wrap", overflowWrap: "anywhere", color: "var(--dsw-alias-label-secondary)" },
      more: { margin: "2px 0 6px", fontSize: F.small, color: "var(--dsw-alias-label-secondary)" },
      summary: { cursor: "pointer", color: "var(--dsw-alias-link, LinkText)", width: "fit-content" },
      input: { width: "100%", boxSizing: "border-box", padding: "6px 10px", borderRadius: 8, border: "1px solid " + FIELD_BORDER, background: FIELD_BG, color: FIELD_TEXT, fontFamily: "inherit", fontSize: F.body },
      inputInvalid: { borderColor: ERROR_COLOR },
      button: { cursor: "pointer", padding: "4px 12px", borderRadius: 8, border: "1px solid " + FIELD_BORDER, background: "transparent", color: FIELD_TEXT, fontFamily: "inherit", fontSize: F.small, lineHeight: 1.4 },
      buttonGhost: { borderColor: "transparent" },
      disabled: { opacity: 0.5, cursor: "not-allowed" },
      badge: { padding: "0 6px", borderRadius: 4, border: "1px solid " + RULE, color: "var(--dsw-alias-label-secondary)", fontSize: F.tiny, lineHeight: 1.6 },
      error: { margin: 0, fontSize: F.small, lineHeight: 1.5, color: ERROR_COLOR },
    };

    /** Plain button in the page's own type size; "ghost" drops the outline. */
    function ActionButton(props) {
      const style = { ...S.button, ...(props.variant === "ghost" ? S.buttonGhost : null), ...(props.disabled ? S.disabled : null) };
      return h("button", { type: "button", style, disabled: props.disabled, onClick: props.onClick }, props.children);
    }

    /** One entry address with its copy button. */
    function EntryUrl(props) {
      const t = props.t;
      const [copied, setCopied] = react.useState(false);
      return h(
        "div",
        { style: S.urlRow },
        h("code", { style: S.url }, props.url),
        h(
          ActionButton,
          {
            onClick: async () => {
              try {
                await writeClipboard(props.url);
              } catch (_error) {
                /* the address stays selectable */
              }
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            },
          },
          copied ? t.copied : t.copy,
        ),
      );
    }

    /** The status panel: running or why not, then the addresses to open remotely. */
    function StatusPanel(props) {
      const t = props.t;
      const status = props.status;
      const state = status === undefined ? "unknown" : status.state;
      const dot = state === "listening" ? "done" : state === "error" || state === "unreachable" ? "error" : state === "disabled" ? "idle" : "ongoing";
      const label = {
        listening: t.listening + (status?.scheme ? " · " + status.scheme + " · :" + status.listenPort : ""),
        starting: t.starting,
        disabled: t.disabled,
        error: t.error,
        unreachable: t.unreachable,
        unknown: t.unknown,
      }[state] ?? state;
      const children = [
        h("div", { key: "line", style: S.statusLine }, h(StateDot, { state: dot }), h("span", null, label)),
      ];
      if (state === "error") {
        const template = t.reasons[status.code];
        const text = template === undefined
          ? status.error
          : template.replace("{port}", String(status.listenPort)).replace("{detail}", String(status.detail ?? ""));
        children.push(h("p", { key: "reason", style: S.reason, title: status.error }, text));
        if (status.suggestedPort !== undefined) children.push(h("p", { key: "free", style: S.note }, t.freePort.replace("{port}", String(status.suggestedPort))));
      }
      if (state === "listening" && Array.isArray(status.urls) && status.urls.length > 0) {
        children.push(h("p", { key: "label", style: S.label }, t.entries));
        for (const url of status.urls) children.push(h(EntryUrl, { key: url, url, t }));
        children.push(h("p", { key: "hint", style: S.note }, t.entriesHint));
        if (status.password) children.push(h("p", { key: "pw", style: S.note }, t.passwordOn));
        if (Array.isArray(status.allowFrom) && status.allowFrom.length > 0) {
          children.push(h("p", { key: "allow", style: S.note }, t.allowSummary.replace("{list}", status.allowFrom.join(", "))));
        }
        if (status.lastDenied) children.push(h("p", { key: "denied", style: S.warn }, t.denied.replace("{address}", status.lastDenied.address)));
        if (!status.tls) children.push(h("p", { key: "tls", style: S.warn }, t.tlsNote));
        children.push(h("p", { key: "remote", style: S.note }, t.remoteNote));
      }
      // A save that breaks the listener (a busy port, a bad certificate) happens
      // at the bottom of the form; bring the reason into view.
      const ref = react.useRef(null);
      react.useEffect(() => {
        if (state === "error" && ref.current && typeof ref.current.scrollIntoView === "function") {
          ref.current.scrollIntoView({ block: "nearest", behavior: "smooth" });
        }
      }, [state, status?.error]);
      if (status?.version) children.push(h("p", { key: "version", style: S.note }, "v" + status.version));
      return h("section", { ref, style: S.panel, "data-rap-status": state }, children);
    }

    /**
     * Text/number input row drawn here (label, "modified" badge with reset, input, error, hint).
     * A secret field is a password input, so its value stays masked even while focused.
     */
    function ValueField(props) {
      const { id, label, hint, state, numeric, secret, disabled, placeholder, onEdit, onReset, t } = props;
      const hintId = id + "-hint";
      const errorId = id + "-error";
      return h(
        "div",
        { style: S.field },
        h(
          "div",
          { style: S.head },
          h("label", { style: S.fieldLabel, htmlFor: id }, label),
          state.overridden
            ? h(
                "span",
                { style: S.badges },
                h("span", { style: S.badge }, t.overridden),
                h("button", { type: "button", style: { ...S.reset, ...(disabled ? S.disabled : null) }, disabled, onClick: () => onReset() }, t.reset),
              )
            : null,
        ),
        h("input", {
          id,
          type: secret ? "password" : "text",
          inputMode: numeric ? "numeric" : undefined,
          autoComplete: secret ? "new-password" : "off",
          spellCheck: false,
          style: state.invalid ? { ...S.input, ...S.inputInvalid } : S.input,
          value: state.text ?? "",
          placeholder,
          disabled,
          "aria-invalid": state.invalid ? true : undefined,
          "aria-describedby": state.invalid ? hintId + " " + errorId : hintId,
          onChange: (event) => onEdit(event.target.value),
        }),
        state.invalid ? h("p", { id: errorId, style: S.error }, numeric ? t.invalidNumber : t.invalid) : null,
        h("p", { id: hintId, style: S.hint }, hint),
      );
    }

    /** Boolean toggle row; the shared primitives ship no boolean field control. */
    function ToggleField(props) {
      const { label, hint, more, state, disabled, onEdit, onReset, t } = props;
      return h(
        "div",
        { style: S.field },
        h(
          "div",
          { style: S.head },
          h("label", { style: S.fieldLabel }, label),
          state.overridden
            ? h(
                "span",
                { style: S.badges },
                h("span", { style: S.badge }, t.overridden),
                h("button", { type: "button", style: S.reset, disabled, onClick: () => onReset() }, t.reset),
              )
            : null,
          h(Switch, {
            checked: state.text === "true",
            disabled,
            label,
            onChange: (next) => onEdit(next ? "true" : "false"),
          }),
        ),
        hint ? h("p", { style: S.hint }, hint) : null,
        more,
      );
    }

    /** One line per channel result, in the page language. */
    function notifyLine(result, t) {
      const channel = t.channels[result.channel] ?? result.channel;
      if (result.ok) return t.notifySent.replace("{channel}", channel);
      const reason = (t.notifyReasons[result.code] ?? result.code).replace("{status}", String(result.status ?? ""));
      return t.notifyFailedLine.replace("{channel}", channel).replace("{reason}", reason);
    }

    /** Test button with its results, and any channel whose last delivery failed. */
    function NotifyPanel(props) {
      const { t, last, off } = props;
      const [state, setState] = react.useState({ busy: false });
      const send = async () => {
        setState({ busy: true });
        try {
          const response = await fetch(NOTIFY_TEST_URL, { method: "POST", credentials: "same-origin", cache: "no-store" });
          if (!response.ok) throw new Error(String(response.status));
          setState({ busy: false, results: (await response.json()).results });
        } catch (_error) {
          setState({ busy: false, error: t.notifyReasons.request });
        }
      };
      const lines = [];
      if (state.error) lines.push(h("p", { key: "error", style: S.error }, state.error));
      else if (state.results && state.results.length === 0) lines.push(h("p", { key: "none", style: S.warn }, t.notifyNone));
      else if (state.results) for (const result of state.results) lines.push(h("p", { key: result.channel, style: result.ok ? S.ok : S.error }, notifyLine(result, t)));
      else for (const result of Object.values(last ?? {})) if (!result.ok) lines.push(h("p", { key: result.channel, style: S.error }, t.notifyLast + notifyLine(result, t)));
      return h(
        "div",
        { "data-rap-notify": "" },
        off ? h("p", { style: S.warn, "data-rap-notify-off": "" }, t.notifyOff) : null,
        h("div", { style: S.regen }, h(ActionButton, { disabled: state.busy, onClick: send }, state.busy ? t.notifyTesting : t.notifyTest), h("span", { style: S.hint }, t.notifyTestHint)),
        lines,
      );
    }

    /** The page: a one-liner for the row list, status + grouped form for its own page. */
    function RemoteAccessProxyCard(props) {
      const t = copy();
      if (props.view === "summary") return t.summary;
      const state = props.useRapCard((snapshot) => snapshot);
      // Re-read the status right after a save lands (the server restarts in place).
      const status = useProxyStatus(state.saving ? 1 : 0);
      const field = (entry) => {
        const name = entry.spec.field;
        const fieldState = state[name] ?? { text: "", overridden: false, invalid: false };
        const label = t.fields[name];
        const hint = hintFor(name, fieldState.text, t);
        const more = helpDetails(name, t);
        const shared = {
          key: name,
          id: "plugin-config-remote-access-" + name,
          label,
          hint,
          t,
          state: fieldState,
          disabled: !state.writable,
          onReset: () => props.resetField(name),
          onEdit: (value) => props.edit(name, value),
        };
        if (entry.kind === "boolean") return h(ToggleField, { ...shared, more });
        const input = h(ValueField, { ...shared, key: undefined, numeric: entry.kind === "number", secret: entry.secret === true, placeholder: entry.auto ? t.auto : undefined });
        const presets = entry.presets
          ? h(
              "div",
              { key: "presets", style: S.regen },
              h(ActionButton, { disabled: !state.writable, onClick: () => props.edit(name, PRIVATE_NETWORKS) }, t.presetPrivate),
              h(ActionButton, { variant: "ghost", disabled: !state.writable, onClick: () => props.edit(name, "") }, t.presetAny),
            )
          : null;
        // The details sit beside the input in the same wrapper.
        return h("div", { key: name, "data-rap-field": name }, input, presets, more);
      };
      const body = [];
      for (const group of GROUPS) {
        body.push(h("h4", { key: "title-" + group.title, style: S.groupTitle }, t[group.title]));
        for (const entry of group.fields) if (!entry.hidden) body.push(field(entry));
        // A working test does not turn notifications on; say so while the switch is off.
        if (group.notify) body.push(h(NotifyPanel, { key: "notify", t, last: status?.notify?.last, off: status?.notify?.channels?.length > 0 && state.notifyEnabled?.text !== "true" }));
        if (group.gate) {
          body.push(
            h(
              "div",
              { key: "regen", style: S.regen },
              h(
                ActionButton,
                {
                  disabled: !state.writable,
                  onClick: () => {
                    props.edit("secretPath", randomToken(12));
                    props.edit("cookieValue", randomToken(24));
                  },
                },
                t.regenerate,
              ),
              h("span", { style: S.hint }, t.regenerateHint),
            ),
          );
        }
      }
      return h(
        "div",
        null,
        h("style", { key: "css" }, TREE_CSS),
        h(StatusPanel, { status, t }),
        h(SettingsForm, { labels: t.form, state, onSave: props.save, onDiscard: props.discard }, body),
      );
    }

    // ---- registration ------------------------------------------------------
    const inject = ["slots", "configForms"];

    function apply(ctx) {
      const card = new RemoteAccessProxyCardController(ctx.configForms.get(NS));
      ctx.effect(() => () => card.dispose(), "dsh-remote-access-proxy: form subscription");
      // The Settings label is held by the entry, so a language change registers the
      // entries again; the page body re-reads the language on every render.
      ctx.effect(() => {
        let dispose = () => {};
        const register = () => {
          dispose();
          dispose = ctx.configForms.whileServed([NS], () => {
            // The page the Plugins panel opens for this row.
            const rowPage = ctx.slots.inject("plugins.row.config", () =>
              ctx.slots.register(
                { name: "plugins.row.config", key: ROW_KEY, inject: () => card.inject() },
                RemoteAccessProxyCard,
              ),
            );
            // The same page as a section of DSH's Settings dialog, so the proxy is
            // reachable without going through plugin management.
            const settingsSection = ctx.slots.inject("settings.section", () =>
              ctx.slots.register(
                {
                  name: "settings.section",
                  id: NS,
                  order: 61,
                  label: () => copy().nav,
                  inject: () => card.inject(),
                },
                RemoteAccessProxyCard,
              ),
            );
            return () => {
              // Both are disposers from `slots.inject`; guard the type so a slot this
              // deployment never provided cannot break teardown.
              for (const dispose of [settingsSection, rowPage]) if (typeof dispose === "function") dispose();
            };
          });
        };
        register();
        const Observer = globalThis.MutationObserver;
        const root = globalThis.document && globalThis.document.documentElement;
        const observer = Observer && root ? new Observer(register) : undefined;
        if (observer) observer.observe(root, { attributes: true, attributeFilter: ["lang"] });
        return () => {
          if (observer) observer.disconnect();
          dispose();
        };
      }, "dsh-remote-access-proxy: configuration page");
    }

    exports.apply = apply;
    exports.inject = inject;
    return module.exports;
  },
});
