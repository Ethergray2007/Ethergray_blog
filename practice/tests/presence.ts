/**
 * 实时活体状态（Live Presence）与 /now 存储及接口测试
 * ============================================================
 * 使用 PGlite、内存 PresenceStore / NowStore 与可控时钟，
 * 零网络、不碰线上 Blobs 与数据库。
 *
 * 跑法：
 *   npm run presence:test
 * ============================================================
 */
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";

import type { Db } from "../../src/db/client.ts";
import { applyMigrations } from "../../src/db/migrate-for-test.ts";
import * as schema from "../../src/db/schema.ts";
import {
  createLocalDiskNowStore,
  createMemoryNowStore,
  extractNowHighlights,
  formatNowUpdatedAt,
  getDefaultNowData,
  getEffectiveNowData,
} from "../../src/lib/nowStore.ts";
import {
  createLocalDiskPresenceStore,
  createMemoryPresenceStore,
  DEFAULT_PRESENCE_TTL_MINUTES,
  PRESENCE_ACTIVITY_MAX_LENGTH,
  PRESENCE_DETAIL_MAX_LENGTH,
  resolvePublicPresence,
} from "../../src/lib/presenceStore.ts";
import type { ResolveUser } from "../../src/pages/api/_routes/auth.ts";
import { createApi } from "../../src/pages/api/_routes/index.ts";
import { verifyPresenceBearerToken } from "../../src/pages/api/_routes/presence.ts";
import { createMemoryMediaStore } from "../../src/lib/mediaStore.ts";
import { summarizeNoteExcerpt } from "../../src/utils/noteExcerpt.ts";

let passed = 0;

async function check(name: string, run: () => Promise<void> | void) {
  await run();
  passed++;
  console.log(`  ✅ ${name}`);
}

const BASE_MS = Date.parse("2026-12-19T12:00:00.000Z");

await check("空状态与 TTL 过期计算符合预期", () => {
  const empty = resolvePublicPresence(null, BASE_MS);
  assert.equal(empty.online, false);
  assert.equal(empty.status, "offline");
  assert.equal(empty.updatedAt, null);
  assert.equal(empty.expired, false);
  assert.equal(empty.ttlMinutes, DEFAULT_PRESENCE_TTL_MINUTES);

  const active = resolvePublicPresence(
    {
      status: "shader",
      activity: "写 Shader 中",
      detail: "OpenGL 光栅化",
      updatedAt: new Date(BASE_MS).toISOString(),
      ttlMinutes: 30,
    },
    BASE_MS + 10 * 60_000
  );
  assert.equal(active.online, true);
  assert.equal(active.status, "shader");
  assert.equal(active.activity, "写 Shader 中");
  assert.equal(active.expired, false);

  const sleeping = resolvePublicPresence(
    {
      status: "sleeping",
      activity: "充电休眠中",
      detail: "晚安",
      updatedAt: new Date(BASE_MS).toISOString(),
      ttlMinutes: 60,
    },
    BASE_MS + 5 * 60_000
  );
  assert.equal(sleeping.online, false);
  assert.equal(sleeping.status, "sleeping");
  assert.equal(sleeping.activity, "充电休眠中");
  assert.equal(sleeping.expired, false);

  const expired = resolvePublicPresence(
    {
      status: "coding",
      activity: "写代码中",
      detail: "VS Code",
      updatedAt: new Date(BASE_MS).toISOString(),
      ttlMinutes: 30,
    },
    BASE_MS + 30 * 60_000 + 1
  );
  assert.equal(expired.online, false);
  assert.equal(expired.status, "offline");
  assert.equal(expired.activity, "");
  assert.equal(expired.detail, "");
  assert.equal(expired.expired, true);
});

await check("Bearer Token 恒定时间比对拒绝空密钥、错误令牌与非 Bearer 头", () => {
  const reqWith = (auth?: string) =>
    new Request("http://localhost/api/presence", {
      method: "PUT",
      headers: auth ? { authorization: auth } : {},
    });

  assert.equal(verifyPresenceBearerToken(reqWith("Bearer abc"), ""), false);
  assert.equal(verifyPresenceBearerToken(reqWith("Bearer abc"), undefined), false);
  assert.equal(verifyPresenceBearerToken(reqWith("Basic abc"), "abc"), false);
  assert.equal(verifyPresenceBearerToken(reqWith("Bearer wrong"), "secret-token"), false);
  assert.equal(
    verifyPresenceBearerToken(reqWith("Bearer secret-tokeX"), "secret-token"),
    false
  );
  assert.equal(
    verifyPresenceBearerToken(reqWith("Bearer secret-token"), "secret-token"),
    true
  );
});

await check("nowStore 默认兜底准确反映 2026-12 架构且支持本地磁盘降级读写", async () => {
  const emptyMem = createMemoryNowStore();
  const fallback = await getEffectiveNowData(emptyMem);
  assert.equal(fallback.isDefault, true);
  assert.match(fallback.data.updatedAt, /^2026-12-/);
  const fullText = fallback.data.sections
    .flatMap(section => section.items.map(item => `${item.label ?? ""}${item.text}`))
    .join(" ");
  assert.match(fullText, /Neon/);
  assert.match(fullText, /Giscus/);
  assert.match(fullText, /渲染器/);

  const highlights = extractNowHighlights(fallback.data, 3);
  assert.equal(highlights.length, 3);
  assert.equal(formatNowUpdatedAt("2026-12-19", "zh"), "2026年12月19日");

  const tempDir = await mkdtemp(path.join(os.tmpdir(), "ethergray-presence-"));
  try {
    const diskPresence = createLocalDiskPresenceStore(
      path.join(tempDir, "presence.json")
    );
    assert.equal(await diskPresence.get(), null);
    await diskPresence.put({
      status: "coding",
      activity: "写测试",
      detail: "node",
      updatedAt: new Date(BASE_MS).toISOString(),
      ttlMinutes: 20,
    });
    const readBack = await diskPresence.get();
    assert.equal(readBack?.status, "coding");
    assert.equal(readBack?.activity, "写测试");

    const diskNow = createLocalDiskNowStore(path.join(tempDir, "now.json"));
    assert.equal(await diskNow.get(), null);
    const customNow = getDefaultNowData();
    customNow.updatedAt = "2026-12-20";
    await diskNow.put(customNow);
    const readNow = await diskNow.get();
    assert.equal(readNow?.updatedAt, "2026-12-20");
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

await check("说说胶囊纯文本摘要正确剥离 Markdown 并安全截断", () => {
  const sample =
    "## 今日记录\n\n刚调通 **光栅化** 深度缓冲，配图 ![渲染结果](/media/a.png)，参考 [笔记](https://example.com)。\n```cpp\nint x = 1;\n```";
  const excerpt = summarizeNoteExcerpt(sample, 40);
  assert.ok(!excerpt.includes("**"));
  assert.ok(!excerpt.includes("https://example.com"));
  assert.ok(excerpt.includes("光栅化"));
  assert.ok([...excerpt].length <= 40);
});

await check("说说胶囊摘要脱敏 ACG 剧透块、行内黑幕与 Ruby，且不误伤数学表达式", () => {
  const acgNote = [
    "今天把 {光栅化|Rasterization} 深度缓冲调通了，[[!其实之前 Z 值符号取反了!]]。",
    "",
    ":::spoiler 结局剧透",
    "幕后黑手其实是管家。",
    ":::",
    "",
    "向量范数 ||v|| 与集合 {x | x > 0}、${a|b}$ 保持原样。",
  ].join("\n");

  const excerpt = summarizeNoteExcerpt(acgNote, 200);
  assert.ok(excerpt.includes("今天把 光栅化 深度缓冲调通了，[黑幕]。"));
  assert.ok(excerpt.includes("[剧透]"));
  assert.ok(!excerpt.includes("{光栅化|Rasterization}"));
  assert.ok(!excerpt.includes("Z 值符号取反"));
  assert.ok(!excerpt.includes("幕后黑手"));
  assert.ok(excerpt.includes("||v||"));
  assert.ok(excerpt.includes("{x | x > 0}"));
  assert.ok(excerpt.includes("${a|b}$"));

  // 未闭合的 :::spoiler 不应吞掉后续正文
  const unclosed = summarizeNoteExcerpt(":::spoiler 忘闭合\n后面的正常文字", 100);
  assert.ok(unclosed.includes("后面的正常文字"));
});

const client = new PGlite();
const db = drizzle(client, { schema }) as unknown as Db;
await applyMigrations(client);

const mediaStore = createMemoryMediaStore();
const presenceStore = createMemoryPresenceStore();
const nowStore = createMemoryNowStore();

let currentNowMs = BASE_MS;
let configuredToken: string | undefined = "test-presence-token-9f8e7d6c";

const alwaysLoggedIn: ResolveUser = async () => ({
  id: "owner-1",
  username: "ethergray",
});
const neverLoggedIn: ResolveUser = async () => null;

const presenceOptions = {
  now: () => currentNowMs,
  getPresenceToken: () => configuredToken,
};

const authedApp = createApi(
  db,
  alwaysLoggedIn,
  mediaStore,
  presenceStore,
  nowStore,
  presenceOptions
);
const anonApp = createApi(
  db,
  neverLoggedIn,
  mediaStore,
  presenceStore,
  nowStore,
  presenceOptions
);

try {
  await check("GET /api/public/presence 公开返回 no-store 与离线初态", async () => {
    const res = await anonApp.handle(
      new Request("http://localhost/api/public/presence")
    );
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "no-store");
    const data = (await res.json()) as {
      online: boolean;
      status: string;
      updatedAt: string | null;
    };
    assert.equal(data.online, false);
    assert.equal(data.status, "offline");
    assert.equal(data.updatedAt, null);
  });

  await check("未登录且无有效 Token 调用 PUT /api/presence 一律 401（优先于 422）", async () => {
    const noAuth = await anonApp.handle(
      new Request("http://localhost/api/presence", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ status: "invalid-status" }),
      })
    );
    assert.equal(noAuth.status, 401);

    const wrongToken = await anonApp.handle(
      new Request("http://localhost/api/presence", {
        method: "PUT",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer wrong-token",
        },
        body: JSON.stringify({ status: "coding", activity: "写代码" }),
      })
    );
    assert.equal(wrongToken.status, 401);

    const prevToken = configuredToken;
    configuredToken = undefined;
    const unsetToken = await anonApp.handle(
      new Request("http://localhost/api/presence", {
        method: "PUT",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer test-presence-token-9f8e7d6c",
        },
        body: JSON.stringify({ status: "coding", activity: "写代码" }),
      })
    );
    configuredToken = prevToken;
    assert.equal(unsetToken.status, 401);
  });

  await check("Bearer Token 鉴权成功写入实时状态，并在超过 TTL 后自动回落离线", async () => {
    currentNowMs = BASE_MS;
    const putRes = await anonApp.handle(
      new Request("http://localhost/api/presence", {
        method: "PUT",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${configuredToken}`,
        },
        body: JSON.stringify({
          status: "shader",
          activity: "写 Shader 中",
          detail: "RenderDoc 调试阴影贴图",
          ttlMinutes: 15,
        }),
      })
    );
    assert.equal(putRes.status, 200);
    assert.equal(putRes.headers.get("cache-control"), "no-store");

    // 10 分钟后仍在线
    currentNowMs = BASE_MS + 10 * 60_000;
    const liveRes = await anonApp.handle(
      new Request("http://localhost/api/public/presence")
    );
    const liveData = (await liveRes.json()) as {
      online: boolean;
      status: string;
      activity: string;
      detail: string;
      expired: boolean;
    };
    assert.equal(liveData.online, true);
    assert.equal(liveData.status, "shader");
    assert.equal(liveData.activity, "写 Shader 中");
    assert.equal(liveData.detail, "RenderDoc 调试阴影贴图");
    assert.equal(liveData.expired, false);

    // 16 分钟后超过 ttlMinutes=15，自动回落为离线态
    currentNowMs = BASE_MS + 16 * 60_000;
    const staleRes = await anonApp.handle(
      new Request("http://localhost/api/public/presence")
    );
    const staleData = (await staleRes.json()) as {
      online: boolean;
      status: string;
      activity: string;
      detail: string;
      expired: boolean;
    };
    assert.equal(staleData.online, false);
    assert.equal(staleData.status, "offline");
    assert.equal(staleData.activity, "");
    assert.equal(staleData.detail, "");
    assert.equal(staleData.expired, true);
  });

  await check("Session 登录态可更新实时状态，且超长字段被 422 拦截", async () => {
    currentNowMs = BASE_MS + 20 * 60_000;
    const tooLong = await authedApp.handle(
      new Request("http://localhost/api/presence", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          status: "watching",
          activity: "a".repeat(PRESENCE_ACTIVITY_MAX_LENGTH + 1),
        }),
      })
    );
    assert.equal(tooLong.status, 422);

    const tooLongDetail = await authedApp.handle(
      new Request("http://localhost/api/presence", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          status: "watching",
          detail: "b".repeat(PRESENCE_DETAIL_MAX_LENGTH + 1),
        }),
      })
    );
    assert.equal(tooLongDetail.status, 422);

    const okRes = await authedApp.handle(
      new Request("http://localhost/api/presence", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          status: "watching",
          activity: "看番中",
          detail: "补十月新番",
        }),
      })
    );
    assert.equal(okRes.status, 200);
    const body = (await okRes.json()) as {
      presence: { online: boolean; status: string; activity: string; ttlMinutes: number };
    };
    assert.equal(body.presence.online, true);
    assert.equal(body.presence.status, "watching");
    assert.equal(body.presence.activity, "看番中");
    assert.equal(body.presence.ttlMinutes, DEFAULT_PRESENCE_TTL_MINUTES);
  });

  await check("/api/now 默认兜底、未登录/仅 Bearer Token 写拒绝 401，登录后保存并读取成功", async () => {
    const initialRes = await anonApp.handle(
      new Request("http://localhost/api/now")
    );
    assert.equal(initialRes.status, 200);
    assert.equal(initialRes.headers.get("cache-control"), "no-store");
    const initial = (await initialRes.json()) as {
      isDefault: boolean;
      sections: Array<{ title: string; items: Array<{ label?: string; text: string }> }>;
    };
    assert.equal(initial.isDefault, true);
    assert.ok(initial.sections.length >= 3);

    // 未登录不可写
    const anonPut = await anonApp.handle(
      new Request("http://localhost/api/now", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          sections: [{ title: "在做", items: [{ text: "偷改" }] }],
        }),
      })
    );
    assert.equal(anonPut.status, 401);

    // 仅持有 PRESENCE_API_TOKEN 也不得修改 /now（/now 仅限 /admin 会话可写）
    const tokenOnlyPut = await anonApp.handle(
      new Request("http://localhost/api/now", {
        method: "PUT",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${configuredToken}`,
        },
        body: JSON.stringify({
          sections: [{ title: "在做", items: [{ text: "越权改" }] }],
        }),
      })
    );
    assert.equal(tokenOnlyPut.status, 401);

    // 登录后非法载荷回 422
    const invalidPut = await authedApp.handle(
      new Request("http://localhost/api/now", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sections: [] }),
      })
    );
    assert.equal(invalidPut.status, 422);

    // 登录后保存有效分组
    const saveRes = await authedApp.handle(
      new Request("http://localhost/api/now", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          updatedAt: "2026-12-21",
          sections: [
            {
              title: "在做",
              items: [
                { label: "图形学", text: "实现基于物理的着色器与阴影贴图。" },
                { text: "整理个人主页与近况后台。" },
              ],
            },
          ],
        }),
      })
    );
    assert.equal(saveRes.status, 200);
    const saved = (await saveRes.json()) as {
      updatedAt: string;
      isDefault: boolean;
      sections: Array<{ title: string; items: Array<{ label?: string; text: string }> }>;
    };
    assert.equal(saved.updatedAt, "2026-12-21");
    assert.equal(saved.isDefault, false);
    assert.equal(saved.sections[0]?.items[0]?.label, "图形学");
    assert.equal(saved.sections[0]?.items[1]?.label, undefined);

    // 再次读取返回持久化结果
    const refetchRes = await anonApp.handle(
      new Request("http://localhost/api/now")
    );
    assert.equal(refetchRes.status, 200);
    const refetched = (await refetchRes.json()) as typeof saved;
    assert.equal(refetched.isDefault, false);
    assert.equal(refetched.updatedAt, "2026-12-21");
    assert.equal(
      refetched.sections[0]?.items[0]?.text,
      "实现基于物理的着色器与阴影贴图。"
    );
  });

  console.log(`\n🎉 实时状态与 /now 测试：${passed} 项通过。`);
} finally {
  await client.close();
}
