# dsh-remote-access-proxy

[English](README.md) · **简体中文**

[![npm](https://img.shields.io/npm/v/dsh-remote-access-proxy)](https://www.npmjs.com/package/dsh-remote-access-proxy) [![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue)](LICENSE) [![DSH plugin](https://img.shields.io/badge/DSH%20plugin-%E2%89%A50.2.1--rc.2-blue)](https://github.com/topics/dsh-plugin)

在手机、平板或另一台电脑上用浏览器使用 DSH（DeepSeek Harness）。

插件在 DSH 里起一个小型反向代理：远程设备只要打开一个带随机路径的地址，就能用完整的 Web GUI，不用手动管理 DSH 的宿主认证凭证。前面接什么都行：局域网 IP、easytier、ZeroTier、Tailscale、nginx、Caddy、Cloudflare Tunnel。

需要 **DSH 0.2.1-rc.2 至 0.4.0-rc.1**（含两端及 0.3.0 预发布版）与 **Node.js 24.9+**。

## 快速开始

1. **安装**：侧边栏 **插件** → 添加插件，填入
   ```
   dsh-remote-access-proxy
   ```
   装完打开开关。
2. **拿地址**：打开 **设置**，在左侧选 **远程访问代理**（插件列表里该行的配置组件是同一页）。页面顶部显示运行状态和**入口地址**，点 **复制**。
3. **在远程设备上打开**：在同一网络的设备上用浏览器打开这个地址，例如 `http://192.168.1.20:13337/k3x9q2m7p1zt/`。存成书签或添加到主屏幕即可。

默认什么都不用配：端口 13337、监听所有网卡、随机路径首次启动自动生成并保存。需要时再加访问密码，或限制哪些设备能连。

> **先在本机配好 API Key。** DSH 的部分设置只能在本机页面修改（这是 DSH 自己的规则，不是插件限制），所以 API Key 等要在本机的 DSH 里填。远程页面可以正常新建会话、聊天、选择工作区。

命令行安装：

```bash
dsh plugin --profile web add dsh-remote-access-proxy
```

命令行操作前关闭对应的 DSH 实例，完成后重启。Desktop 用户优先使用插件页；管理 desktop profile 时使用该桌面安装自带的 CLI 和相同的 DSH_HOME。

git 依赖由 profile 的 `pnpm-lock.yaml` 钉在某个提交上。命令行安装建议直接带 tag（`dsh-remote-access-proxy`）。DSH 运行中请用配置页或插件页更新；DSH 没有运行时，也可以在 profile 目录里用新的 tag 再执行一次 `pnpm add`。

## 配置页

![配置页](docs/config-page.png)

- **状态**：运行中 / 已关闭 / 未能启动。启动失败会直接写出原因和改法，例如「端口 13337 已被占用」「证书读不出来」，不用再去翻日志。
- **入口地址**：每块网卡一行，附复制按钮。
- **允许的来源地址**：哪些设备可以连进来，写 IP、网段或范围，例如 `192.168.1.0/24, 100.64.0.0/10`。点「只允许局域网和 VPN」一键填好所有私有网段；留空表示不限制。其它地址的连接在交换任何数据之前就会被断开，配置页会显示最近被拒绝的地址，把自己锁在外面时照着加回来即可。本机始终允许。
- **访问密码**（可选）：设置后入口会先显示登录页。登录过的设备记住 30 天；改密码会让所有设备重新登录。同一地址连续输错 5 次会被锁几分钟。打开 `<入口>/__rap/logout` 可以退出当前设备。
- **重新生成入口路径**：保存后旧地址立即失效，适合怀疑地址泄露的时候用。
- 开关类设置显示为开关；保存后立即生效，代理原地重启，不用重启 DSH。

远程页面能否修改宿主设置取决于 DSH 版本及其远程访问策略；插件更新在 DSH 插件页管理。

## 通知

会话需要你时，由运行 DSH 的电脑把消息推送到手机，不依赖浏览器，也不需要 HTTPS。默认关闭，与代理是否启用无关。

1. 在配置页的 **通知** 里至少填一个通道并保存：
   - **Server酱 Max**：填 `scx-` 开头的 SendKey，手机装好并登录它的 App；
   - **Bark**（iPhone）：填 App 里显示的设备 Key，自建服务器再改服务器地址；
   - **Webhook**：填地址，按需改正文和请求头，可接企业微信、钉钉、飞书、ntfy 等。
2. 点 **发送测试通知**，收到后打开 **启用通知**。

| 何时通知 | 说明 |
|---|---|
| 完成 | 会话和它的所有子代理都结束后才发；用时短于「最短用时」（默认 30 秒）不发。用时不含等你处理的时间；等过你的话，会同时显示总时长 |
| 出错 | 运行出错、被拦截或达到输出上限。自己点停止不会通知 |
| 等你处理 | 审批、提问或计划审阅等了 15 秒还没处理 |

消息只含会话名和状态，不含对话内容，但会经过所选的推送服务。Key、地址和请求头保存在 profile 的配置里，不写进日志。网络错误、限流和服务端错误最多重试两次。

Webhook 正文可用 `{title}`、`{body}`、`{session}`、`{event}`（`done` / `failed` / `waiting` / `test`）、`{time}`。写成 JSON 时内容会自动转义。企业微信机器人的例子：

```json
{"msgtype":"text","text":{"content":"{title}\n{body}"}}
```

## 要不要开 TLS

不是必须的。DSH 0.2 在明文 http 下也能正常工作。

- **VPN / 家庭局域网**：可以使用 HTTP，但它本身不加密流量；不可信网络应使用 HTTPS，VPN 可另行提供加密传输。
- **公网**：请开 TLS，或者把代理放在 HTTPS 反代（Caddy、nginx、Cloudflare Tunnel）后面。

开 TLS 需要一个 `.pfx` 证书。Windows 上用 PowerShell 生成自签证书：

```powershell
$cert = New-SelfSignedCertificate -DnsName "dsh.local" -CertStoreLocation Cert:\CurrentUser\My -NotAfter (Get-Date).AddYears(5)
Export-PfxCertificate -Cert $cert -FilePath .\data\certs\dsh-proxy.pfx -Password (ConvertTo-SecureString "换成你的口令" -AsPlainText -Force)
```

macOS / Linux 用 openssl：

```bash
openssl req -x509 -newkey rsa:2048 -nodes -days 1825 -subj "/CN=dsh.local" -keyout key.pem -out cert.pem
openssl pkcs12 -export -inkey key.pem -in cert.pem -out dsh-proxy.pfx -passout pass:换成你的口令
```

然后在配置页打开「启用 TLS」，填证书路径和口令，保存。浏览器第一次访问时需要接受一次证书警告。开启 TLS 后门禁 Cookie 会带上 `Secure` 标记。

## 常见问题

| 配置页显示 | 怎么办 |
|---|---|
| 端口 … 已被占用 | 换个端口，或关掉占用它的程序。两个 DSH（例如便携版和桌面版）共用同一个 `data` 目录时也会这样，见下文 |
| 端口 … 在 Windows 预留的一整段端口里 | 没有程序占用它，是系统把一整段端口留给了 WSL 镜像网络或 Hyper-V，相邻端口也不能用。换成页面给出的可用端口，见下文 |
| 这些来源地址写法不对 | 写 IP（`10.0.0.5`）、网段（`10.0.0.0/24`）或范围（`10.0.0.5-10.0.0.9`） |
| 证书读不出来 | 检查证书路径（相对路径相对 DSH 的工作目录）和口令 |
| 读不到代理状态 | 插件没在运行：确认插件和组件的开关都是开的 |

- **昨天还能用的端口，重启后变成不可用**：`.wslconfig` 设了 `networkingMode=mirrored` 时，WSL 启动后会在 Windows 上占住连续 4096 个端口，给 Linux 的出站连接用（[microsoft/WSL#40169](https://github.com/microsoft/WSL/issues/40169)）。这一段每次启动可能不同，`netstat` 和 `netsh interface ipv4 show excludedportrange` 都看不到。在 WSL 里执行 `cat /proc/sys/net/ipv4/ip_local_port_range` 能看到当前范围，监听端口选在它之外。
- **远程设备完全连不上**（连接被重置）：它的地址不在白名单里。配置页会显示被拒绝的地址，把它加进去，或点「只允许局域网和 VPN」。
- **远程打开显示 `forbidden`**：随机路径不对。重新打开完整的入口地址。
- **升级 DSH 后只显示纯文本 `unauthorized`**：将本插件更新到 1.5.3 或更高版本。DSH 0.2.2 桌面端已改用 provider 认证，旧版插件只支持 launch token 交换。
- **DSH 0.2.3-alpha 上每次启动 `access.log` 都有 `launch token unavailable`**：无害，1.5.6 已修复。DSH 0.2.3 移除了 `connection.authenticatedUrl()`，会话由 provider 认证承载，1.5.6 不再调用这个已移除的方法。
- **页面只有一行纯文本 `bad gateway`**：代理连不上上游 DSH。状态卡的「上游」一行显示它正在用的地址，`access.log` 里记着原因（通常是 `ECONNREFUSED`）。把 `upstreamHost` / `upstreamPort` 留空 / `0`，让地址自动跟随当前实例。1.4.1 之前的桌面端必然踩这个坑：桌面启动器传的是 `--port 0`，而插件读的是 `webStartup` 上那个**请求值** `0`，没读 `webServer` 实际绑定的端口，于是掉到 3080。
- **两个 DSH 共用一个 `$DSH_HOME`**：它们读同一份 profile，会抢同一个端口。在其中一个的配置页关掉「启用」，或者给两边设不同的端口。

## 安全

访问控制完全由代理的门禁承担：

- **随机路径**：入口是 `<地址>:<端口>/<随机路径>/`，随机路径用系统 CSPRNG 生成；
- **来源白名单**：不在 `allowFrom` 里的客户端在 TCP 层（TLS 握手之前）就被断开，效果和防火墙规则一样。本机回环始终允许，所以本机的 HTTPS 反代照常可用；
- **访问密码**（可选）：不设时只靠随机路径；设置后入口显示登录表单，输错会延迟并按地址限流；
- **记住设备**：进入（或登录）后写入 `dsh_et_gate`，这是一个 30 天后过期的签名值（`Path=/; Max-Age=2592000; HttpOnly; SameSite=Strict`，开 TLS 时再加 `Secure`）。签名覆盖随机路径和密码，所以改其中任意一个、或重新生成路径，所有设备都会失效。用户不需要手动管理它。

代理以回环身份转发给 DSH（Host 改写为 `127.0.0.1:<端口>`，去掉 Origin）。新版 DSH（桌面版 0.2.2 及更新版本）通过 `connection.authentication` 注册代理专用的随机凭证：凭证只保存在插件内存中，只注入发往 DSH 的 HTTP 和 WebSocket 请求，卸载时撤销，不发送给浏览器，也不读取桌面端私有凭证。旧版宿主仍通过 launch token 交换 `dsh-auth-*` Cookie，并在上游返回 401 后重新交换。两种模式都保留相同的随机入口、密码与设备登录机制。

随机路径就是钥匙：把入口地址当密码对待。`access.log` 的启动行也会记录它。

## 配置

所有字段都是插件 Cordis `Config` 的 `.volatile()` 字段，保存在当前 profile 的 `cordis.patch.yml` 里。可以在配置页修改，也可以参照 [`config/cordis.patch.example.yml`](config/cordis.patch.example.yml) 手动编辑。

| 字段 | 说明 |
|---|---|
| `enabled` | 关闭后停止监听 |
| `listenPort` | 端口（默认 `13337`）；固定监听所有网卡，IPv4 和 IPv6 |
| `secretPath` | 随机路径（4–32 位字母、数字、`-`、`_`；留空自动生成） |
| `allowFrom` | 允许连接的客户端地址：IP、网段、`a-b` 范围，用逗号或空格分隔。留空 = 不限制；本机始终允许 |
| `password` | 可选的访问密码（留空 = 不需要） |
| `cookieValue` | 给「记住设备」签名的服务端密钥（自动生成，配置页不显示） |
| `upstreamHost` / `upstreamPort` | 上游 DSH。留空 / `0` 时自动跟随当前实例：先读 `webServer` 已绑定的端口，再退到 `webStartup`（`dsh web` 为 3080；桌面端传的是 `--port 0`，真实端口只在 `webServer` 上） |
| `tlsEnabled` / `tlsPfxPath` / `tlsPassphrase` | TLS（pfx 证书） |
| `logMaxBytes` / `logKeep` | `access.log` 轮转：超过上限（默认 1 MiB）就轮转，保留若干份旧文件（默认 3）；`0` 分别表示不轮转、不留历史 |
| `notifyEnabled` / `notifyDone` / `notifyFailed` / `notifyWaiting` | 通知总开关（默认关）和三类事件的开关（默认开） |
| `notifyMinSeconds` | 用时短于这个秒数的完成不通知（默认 `30`） |
| `serverchanKey` / `barkKey` / `barkServer` | Server酱 Max SendKey；Bark 设备 Key 和服务器（默认 `https://api.day.app`） |
| `webhookUrl` / `webhookHeaders` / `webhookBody` | Webhook 地址、附加请求头（JSON 对象）、正文模板 |

## 更新

当前版本使用 npm 来源，由 DSH 管理安装。DSH 提供版本列表时在插件页更新；没有该界面时，关闭实例后运行：

~~~sh
dsh plugin --profile web add dsh-remote-access-proxy@latest
~~~

插件自身的 GitHub 轮询与独立更新按钮已移除，旧 updateCheck 设置不再生效。维护者发布说明见 [PUBLISHING.md](PUBLISHING.md)。

## 从旧版本升级

从 GitHub 来源迁移到 npm 时，先备份 profile 的 cordis.patch.yml，移除旧包后以 dsh-remote-access-proxy 重新添加。保留原行 ID，安装后检查已保存的配置。

## 开发

```
dsh-remote-access-proxy/
├── package.json                      # bundle 清单 + dsh.client；"." = 代理，"./client" = 配置页
├── cordis.patch.yml                  # 插件插入的那一行（按包名加载）
├── plugin/dsh-remote-access-proxy.mjs  # 宿主侧：门禁 + 转发 + 状态接口
├── plugin/notify.mjs                 # 宿主侧：何时通知 + 三个推送通道
├── client/index.js                   # 浏览器侧：配置页
├── config/cordis.patch.example.yml   # 手动配置模板
├── locale/{en,zh}.json               # 插件页标题与描述
└── test-remote-access-proxy.mjs      # 端到端测试（模拟 DSH）
```

```bash
pnpm install
node test-remote-access-proxy.mjs   # 期望：0 failed
node test/notify.spec.mjs           # 通知
```

测试会模拟 DSH 上游（launch token 交换 + `dsh-auth` Cookie 门禁）以及插件依赖的宿主契约，覆盖：门禁、Cookie 注入、token 剥离、303 改写、401 自愈、WS 升级、日志轮转、密钥生成与写回、状态接口、错误原因（非法路径、端口占用、白名单写法错误）、密码登录（深链接、锁定、退出、失效）、来源白名单（断开、回环、上报）、1.1 → 1.2 迁移、上游自动探测、热替换时关闭全部连接并立即重新绑定端口，以及包结构。

### 发版约定

更新 package.json 与 package-lock.json 的版本后推送 main，GitHub Actions 会测试并自动发布 npm。也支持版本 tag 或手动触发。main 推送与 tag 抢发同一版本时，后到的那次运行遇到的 E409/E403 重复发布错误，会在 registry 显示该版本来自同一提交（`gitHead`）后改为一条提示（「重复发布已拦截」）；其他发布错误照常让任务失败。一次性 Trusted Publisher 配置见 [PUBLISHING.md](PUBLISHING.md)。

## 相关项目

[@citydirector](https://github.com/citydirector) 的其它 DeepSeek Harness（DSH）项目：

| 项目 | 类型 | 用途 |
|---|---|---|
| [DSH-build](https://github.com/citydirector/DSH-build) | 构建 | DSH 的 Windows 便携版 / 桌面版绿色构建，每天跟随上游打补丁、冒烟、发布 |
| [deepinfra-fusion-proxy](https://github.com/citydirector/deepinfra-fusion-proxy) | 插件 | DeepInfra Standard / Flex 按会话切换与自动回退 |
| [dsh-loop-rescue](https://github.com/citydirector/dsh-loop-rescue) | 插件 | 模型复读时从流内切断、剪掉循环并自动续跑 |
| [dsh-pwsh-plugin](https://github.com/citydirector/dsh-pwsh-plugin) | 插件 | 常驻 pwsh 会话工具（`pwsh_run`），附带给 `bash` 补写边界的 WSL 垫片 |
| [ui-locate-mcp](https://github.com/citydirector/ui-locate-mcp) | MCP 插件 | 按界面文字和图标给出精确像素坐标，用于桌面操作 |
| [dsh-sessionctl](https://github.com/citydirector/dsh-sessionctl) | 离线工具 | 离线升级、归档、回收站、清洗循环、修复烂尾 / 隐藏会话 |

## 许可证

[Apache License 2.0](LICENSE)，另见 [NOTICE](NOTICE)。改用 Apache 之前的版本和提交仍可按 MIT 协议使用。
