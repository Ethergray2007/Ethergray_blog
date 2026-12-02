# 部署指南

> 这份文档记录的是**查过官方文档、验证过**的部署要点，不是凭印象写的。
> 原始出处都在每节里标了链接。

---

## 要配的环境变量

在 Netlify 后台 **Site configuration → Environment variables** 里加：

| 变量 | 值 |
| --- | --- |
| `DATABASE_URL` | Neon 给的连接串，用 **Pooled** 那条（带 `-pooler`，见下方"连接串用哪一条"）；**作用域需同时勾选 Builds 和 Functions**（生产构建 `[context.production]` 会先自动跑 `npm run db:migrate`） |
| `BETTER_AUTH_SECRET` | 和 `.env` 里同一个值 |
| `GITHUB_CLIENT_ID` | **线上那个** OAuth App 的 Client ID |
| `GITHUB_CLIENT_SECRET` | **线上那个** OAuth App 的 Client secret |
| `GITHUB_OWNER_ID` | 你的 GitHub 用户 id（和本地填同一个数字） |
| `METRICS_HASH_SALT`（可选） | 文章阅读量/点赞匿名访客哈希的独立盐值；不填则默认由 `BETTER_AUTH_SECRET` 派生 |

> 提示：说说迁入 `notes` 表后，首次完成线上迁移请本地带 `.env` 运行一次 `npm run notes:import`（幂等），将原有的 2 条历史说说写入线上库。

生成 `BETTER_AUTH_SECRET`：

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

### ⚠️ OAuth App 要建两个

GitHub 要求回调地址**完全匹配**，而本地和线上地址不同：

```text
本地  http://localhost:4321/api/session/callback/github
线上  https://你的域名/api/session/callback/github
```

所以去 [GitHub 开发者设置](https://github.com/settings/developers) 建**两个**
OAuth App，一个填本地地址、一个填线上地址。它们各有各的 Client ID 和
secret —— 别把线上的填进本地 `.env`，否则回调地址对不上，登录会失败。

（线上那个 App 的 Homepage URL 填你的域名；本地那个填
`http://localhost:4321`。）

### ⚠️ 不要写进 `netlify.toml`

Netlify 文档明确说明（[出处](https://docs.netlify.com/build/functions/environment-variables/)）：

> Environment variables declared in a Netlify configuration file (`netlify.toml`)
> are **not available to serverless functions**.

`netlify.toml` 里的变量只在构建阶段可见。我们的 API 是运行时跑的
Netlify Function，所以上面这些**必须**在后台 UI 里配。

### 改完要重新部署

同一页文档还说明：环境变量按**部署时的值**固化。
改了变量必须触发一次新部署才生效，光是保存不会生效。

---

## 连接串用哪一条（`-pooler` 是怎么回事）

Neon 提供两种连接串（[出处](https://neon.com/docs/connect/choose-connection)），
**区别只在主机名里有没有 `-pooler`**：

```text
# 连接池（Pooled）
postgresql://user:pass@ep-xxx-pooler.ap-southeast-1.aws.neon.tech/neondb?sslmode=require

# 直连（Direct）
postgresql://user:pass@ep-xxx.ap-southeast-1.aws.neon.tech/neondb?sslmode=require
```

我们这儿的实际情况是：

```text
应用运行时   src/db/client.ts 用的是 Neon **HTTP** 驱动。
             每条查询是一个独立的 fetch 请求，没有 TCP 连接、
             也不用连接池 —— 所以两种主机名对它都无害。
             （2026-10-15 实测：同一个端点，带 -pooler 和不带都能跑通。）

npm run db:migrate   走的是 drizzle-kit，它用项目里的 postgres.js 包，
                     也就是 **TCP** 驱动。这种长连接场景才需要池化。
```

**结论：继续用带 `-pooler` 的那条，两种用途都合适。** 直连那条不是不能用，
只是对 `db:migrate` 这种 TCP 场景不划算。

⚠️ 这里以前写的是「必须用连接池连接串」，理由是"Netlify Functions 冷启动
会新建连接、容易把连接数用满"——那是**换 HTTP 驱动之前**的理由（当时用
`postgres` 包发 TCP 连接），现在不成立了。同一条理由也写在 `.env.example`
和 `README.md` 里，改动时三个地方要一起改。

⚠️ 另外以前这里写着「我们客户端也设了 `max: 1`（见 `src/db/client.ts`）」——
**我们的代码里没有这个设置**。`max: 1` 是 `drizzle-kit` 自己起连接时的行为
（它在内部 `postgres.default(url, { max: 1 })`），和 `src/db/client.ts` 无关。

### 关于"双重连接池"

Neon 文档里有这样一条警告（[出处](https://neon.com/docs/connect/choose-connection)）：

> If you use a pooled Neon connection, avoid adding client-side pooling on top.

它针对的是"客户端自己也维护连接池"那种写法（比如自己设 `max: 20`）。
**这条对 HTTP 驱动的我们完全不适用** —— HTTP 驱动根本没有"客户端连接池"
这个概念，每条查询都是独立的 HTTP 请求。所以不存在双重池化的问题，
`-pooler` 那条连接串对我们没有副作用。

---

## 数据库驱动：用的是 Neon HTTP 驱动

官方为 Serverless 平台推荐 HTTP 版驱动
（[Neon 文档](https://neon.com/docs/connect/choose-connection)、
[Drizzle 文档](https://orm.drizzle.team/docs/connect-neon)）：

| 环境 | 官方推荐驱动 |
| --- | --- |
| 长驻服务器（VPS / Docker） | `pg` 或 `postgres.js` |
| **Netlify / Deno Deploy / Cloudflare** | **`@neondatabase/serverless`** |

**我们用的是 HTTP 驱动**（`drizzle-orm/neon-http` + `@neondatabase/serverless`）。

### 为什么换（实测数据）

一开始用的是 TCP 驱动的 `postgres` 包。后来对**真实 Neon 各跑 3 轮取中位数**
做了对比，才决定换：

| 场景 | TCP（postgres） | HTTP（neon-http） | 差异 |
| --- | --- | --- | --- |
| 冷启动第一次请求 | 2621~5107 ms | 687~3613 ms | **HTTP 快 2~4 倍** |
| 按 slug 查单篇 | 447~476 ms | 209~237 ms | **HTTP 快约一半** |
| 列文章 | 208~238 ms | 233~261 ms | 基本持平 |

规律：**HTTP 在冷启动和单行查询上明显更快**，而这正是后台的主要场景。

原理：HTTP 驱动把每条查询发成一个 fetch 请求，不需要建 TCP 连接、
不需要维护连接池 —— 正好适合"一问一答"的后台。

### 代价

```text
□ 它只能连 Neon（连不了本地 Postgres）
□ 不支持会话和交互式事务（我们是一问一答，用不到）
```

测试用的是 PGlite，走 `drizzle-orm/pglite`，不受影响。
本地开发用的也是真 Neon 连接串，同样不受影响。

### ⚠️ 但 `postgres` 包不能删

`drizzle-kit`（跑迁移的工具）自己不依赖 `postgres`，而是**用项目里装的那个**
来执行迁移。删掉之后 `npm run db:migrate` 会失败，报错信息还不明显。
（`npm run db:migrate` 的输出里有 `Using 'postgres' driver for database querying`
这一行，就是这个原因。那行日志里的 `postgres` 指的是 postgres.js 这个包，
不是 Postgres 数据库本身。）

---

## 函数区域要和数据库在同一侧

这是**最容易忽略、影响最大**的一点。

Netlify Functions 默认跑在 `cmh`（美国东部·俄亥俄），
见[官方文档](https://docs.netlify.com/build/functions/configuration/#region)。

所以：

| 你的情况 | 建议 |
| --- | --- |
| Neon 建在 US East | 什么都不用改，默认就对 |
| Neon 建在 Singapore | **要么把 Neon 换到 US East，要么把函数的区域改成 `sin`** |

**为什么重要**：每次数据库查询都要跨一次太平洋。
如果一个页面要查 3 次，用户就要多等 3 个来回。
博客本身是静态的，唯一的动态部分就是后台，所以影响有限 ——
但如果你选了 Singapore，这个不匹配值得改掉。

### 怎么改函数的区域

⚠️ **不能用 `netlify.toml`**。文档里写得很清楚：

> If your project uses a framework adapter (e.g. Tanstack Start, Astro, Next.js)
> the function files are generated at build time and you **can't add
> `export const config`** to them.

我们是 Astro 项目，函数是适配器生成的，所以只能在
Netlify 后台改：**Cloud compute → Functions → Region**，然后重新部署。

（顺带一提：自定义区域是付费功能，免费计划可能改不了。
所以**更省事的做法是让 Neon 跟着 Netlify 走，建在 US East**。）

---

## 部署前检查清单

```text
□ Neon 项目建在 US East（跟 Netlify 函数的默认区域一致）
□ 连接串从 Neon 控制台复制的是 Pooled 那条（主机名里带 -pooler）
□ GitHub 上建了**线上专用的** OAuth App，回调地址填线上域名
□ Netlify 后台配了 5 个变量：DATABASE_URL / BETTER_AUTH_SECRET /
  GITHUB_CLIENT_ID / GITHUB_CLIENT_SECRET / GITHUB_OWNER_ID
□ 推送到 main 之前，先在 develop 的预览站上验证
□ 本地跑过四条检查（format:check / astro check / eslint / build）
  + `npm test`（十组离线测试）
```

---

## 验证线上是否正常

部署完打开：

```text
https://你的域名/api/health
```

应该返回 JSON，而且**刷新几次 `timestamp` 每次都在变** ——
那说明服务端真的在跑。

如果返回 500，先看 Netlify 的 Functions 日志
（后台 → Logs → Functions），最常见的原因是环境变量没配
（尤其是 `DATABASE_URL`）。

⚠️ 连接串用了直连版（不带 `-pooler`）**不会让这个接口返回 500** ——
HTTP 驱动两种主机名都能连（理由见上面「连接串用哪一条」）。
直连版的代价只体现在 `npm run db:migrate` 这类走 TCP 的操作上。
所以排查线上问题时，别把"改了文章没生效"归到 `-pooler` 上，
那更可能是构建没触发或没跑完。
