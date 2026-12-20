/**
 * 双向链接、悬停预览数据与全站扩域搜索回归测试
 * ============================================================
 * 使用 PGlite 与真实仓库/渲染/API 函数，零网络、零线上数据库污染，覆盖：
 *   1. extractWikiLinks：双链与站内 Markdown 链接提取、跳过代码/公式/行内防剧透、去重、自引用排除与 ≤140 字脱敏摘录
 *   2. remarkWikiLinks：HTML 输出、中文 slug 编码、与 [[!...!]] 零冲突及 XSS 全转义
 *   3. PGlite 上 syncPostLinks 单条 PostgreSQL CTE 原子刷新、重叠覆盖与空集清空
 *   4. listBacklinksForSlug / listPublicBacklinks / getPublicPostPreview 严格屏蔽草稿、回收站与未来定时文章
 *   5. /api/posts 创建与更新自动同步 post_links 边表
 *   6. 全站扩域搜索（文章 + 说说 + 项目）命中与剧透/注音脱敏
 *
 * 跑法：npm run wikilinks:test
 * 想删掉：删本文件，并移除 package.json 里的 wikilinks:test。
 * ============================================================
 */
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";

import type { Db } from "../../src/db/client.ts";
import { applyMigrations } from "../../src/db/migrate-for-test.ts";
import * as schema from "../../src/db/schema.ts";
import { createNote } from "../../src/db/repositories/notes.ts";
import {
  listBacklinksForSlug,
  syncPostLinks,
} from "../../src/db/repositories/postLinks.ts";
import {
  createPost,
  permanentlyDeletePost,
  softDeletePost,
} from "../../src/db/repositories/posts.ts";
import { renderPostMarkdown } from "../../src/lib/postMarkdown.ts";
import { listPublicNotes } from "../../src/lib/publicNotes.ts";
import {
  getPublicPostPreview,
  listPublicBacklinks,
  searchPublicPosts,
} from "../../src/lib/publicPosts.ts";
import { createApi } from "../../src/pages/api/_routes/index.ts";
import {
  mergeExpandedSearchResults,
  searchNotesForPublicSearch,
  searchProjectsForPublicSearch,
  toPostSearchResult,
  type SearchableProjectInput,
} from "../../src/utils/publicSearch.ts";
import {
  extractPostSlugFromHref,
  extractWikiLinks,
  MAX_CONTEXT_SNIPPET_LENGTH,
  normalizeWikiSlug,
} from "../../src/utils/wikiLinks.ts";

let passed = 0;

async function check(name: string, run: () => void | Promise<void>) {
  await run();
  passed++;
  console.log(`  ✅ ${name}`);
}

/* ============================================================
 * 1. 纯双链提取器与防冲突守卫
 * ========================================================== */
await check("normalizeWikiSlug 与 extractPostSlugFromHref 规范化并拦截非法路径", () => {
  assert.equal(normalizeWikiSlug("Hello-Astro"), "hello-astro");
  assert.equal(normalizeWikiSlug("  /posts/webgl-101/#depth  "), "webgl-101");
  assert.equal(
    normalizeWikiSlug("%E5%9B%BE%E5%BD%A2%E5%AD%A6%E5%85%A5%E9%97%A8"),
    "图形学入门"
  );
  assert.equal(normalizeWikiSlug("!剧透!"), null);
  assert.equal(normalizeWikiSlug("../../admin"), null);
  assert.equal(normalizeWikiSlug("javascript:alert(1)"), null);
  assert.equal(normalizeWikiSlug('bad" onclick="x'), null);
  assert.equal(normalizeWikiSlug("page/2"), null);

  assert.equal(extractPostSlugFromHref("/posts/hello-astro/"), "hello-astro");
  assert.equal(
    extractPostSlugFromHref("/zh/posts/%E5%9B%BE%E5%BD%A2%E5%AD%A6/?from=1#top"),
    "图形学"
  );
  assert.equal(extractPostSlugFromHref("/posts/page/2/"), null);
  assert.equal(extractPostSlugFromHref("https://example.com/posts/foo/"), null);
});

await check(
  "extractWikiLinks 提取双链与站内链接，严格跳过代码/公式/行内防剧透并去重排自引",
  () => {
    const md = [
      "开头先引用自己 [[self-post]]，再引用 [[Hello-Astro|Astro 笔记]] 与 {汉字|かんじ}，还有 [[!不能泄露的秘密剧透!]]。",
      "",
      "站内 Markdown 链接见 [深度缓冲说明](/posts/webgl-101/#z-buffer) 和重复引用 [[hello-astro]]。",
      "",
      "图片与分页不计入：![封面](/posts/image-slug/) 与 [第二页](/posts/page/2/) 与 [外链](https://evil.test/posts/ext/)。",
      "",
      "行内代码 `[[in-inline-code]]` 和双反引号 ``[[in-double-code]]`` 以及行内公式 $[[in-inline-math]]$ 必须跳过。",
      "",
      "$$",
      "x = [[in-block-math]]",
      "$$",
      "",
      "```ts",
      'const ignored = "[[in-fenced-code]]";',
      "// [ignored](/posts/in-fenced-md/)",
      "```",
      "",
      "~~~md",
      "[[in-tilde-fence]]",
      "~~~",
      "",
      "行内剧透内也不提取：[[!真凶写了 [[spoiler-link]]!]]。",
      "",
      "这是一段非常非常长的测试段落，用来验证上下文摘录会被裁剪到一百四十个字符以内：" +
        "前文填充".repeat(25) +
        " 核心提到 [[long-target|长文目标]] " +
        "后文填充".repeat(25),
    ].join("\n");

    const links = extractWikiLinks(md, "self-post");
    assert.deepEqual(
      links.map(item => item.targetSlug),
      ["hello-astro", "webgl-101", "long-target"]
    );

    const firstSnippet = links[0].contextSnippet;
    assert.ok(firstSnippet.includes("Astro 笔记"), "摘录应保留双链别名");
    assert.ok(firstSnippet.includes("汉字"), "摘录应保留 Ruby 底字");
    assert.ok(!firstSnippet.includes("かんじ"), "摘录不应保留 Ruby 注音");
    assert.ok(
      !firstSnippet.includes("不能泄露的秘密剧透"),
      "摘录绝不能泄露行内防剧透原文"
    );

    const longSnippet = links[2].contextSnippet;
    assert.ok(
      Array.from(longSnippet).length <= MAX_CONTEXT_SNIPPET_LENGTH,
      `摘录长度应 <= ${MAX_CONTEXT_SNIPPET_LENGTH}，实际 ${Array.from(longSnippet).length}`
    );
    assert.ok(longSnippet.includes("长文目标"), "超长段落摘录应围绕命中双链截取");
  }
);

/* ============================================================
 * 2. remarkWikiLinks 渲染、防冲突与 XSS 防护
 * ========================================================== */
await check("remarkWikiLinks 正确渲染双链并与 [[!...!]]/代码/公式/链接零冲突", async () => {
  const md = [
    "推荐先看 [[hello-astro]] 和 [[图形学入门|图形学笔记]]，以及行内剧透 [[!终极剧透!]]。",
    "",
    "行内代码 `[[code-slug]]`，公式 $a + [[math-slug]]$，已有链接 [外部 [[nested-slug]]](https://example.com)。",
    "",
    "```md",
    "[[fenced-slug]]",
    "```",
  ].join("\n");

  const { html } = await renderPostMarkdown(md);

  assert.ok(
    html.includes(
      '<a class="wiki-link" href="/posts/hello-astro/" data-wiki-link="hello-astro">hello-astro</a>'
    ),
    `应渲染标准双链，实际 HTML: ${html}`
  );
  assert.ok(
    html.includes(
      '<a class="wiki-link" href="/posts/%E5%9B%BE%E5%BD%A2%E5%AD%A6%E5%85%A5%E9%97%A8/" data-wiki-link="图形学入门">图形学笔记</a>'
    ),
    `应渲染中文双链与别名，实际 HTML: ${html}`
  );
  assert.ok(
    html.includes('class="acg-spoiler-inline"'),
    "行内防剧透仍由 remarkAcg 正常渲染"
  );
  assert.ok(!html.includes('data-wiki-link="!终极剧透!"'));
  assert.ok(!html.includes('data-wiki-link="code-slug"'));
  assert.ok(!html.includes('data-wiki-link="math-slug"'));
  assert.ok(!html.includes('data-wiki-link="nested-slug"'));
  assert.ok(!html.includes('data-wiki-link="fenced-slug"'));
  assert.ok(html.includes("<code>[[code-slug]]</code>"));
});

await check("remarkWikiLinks 对恶意别名与非法 slug 严格转义阻断 XSS", async () => {
  const md = [
    '别名含标签：[[safe-slug|<img src=x onerror=alert(1)>]] 与 [[safe-slug|<script>alert(2)</script>]]。',
    "",
    '别名含引号与符号：[[safe-slug|A & "B" < C]]。',
    "",
    '非法 slug 拒绝转链：[[bad" onclick="alert(1)]] 与 [[javascript:alert(1)]] 与 [[../../admin]]。',
  ].join("\n");

  const { html } = await renderPostMarkdown(md);

  assert.ok(!html.includes("<img "), "不得出现可执行 <img> 标签");
  assert.ok(!html.includes("<script>"), "不得出现可执行 <script> 标签");
  assert.ok(!html.includes('onclick="alert(1)"'), "不得注入事件属性");
  assert.ok(!html.includes('href="javascript:'), "不得输出 javascript: 链接");
  assert.match(html, /&(?:lt|#x3c|#60);img src=x onerror=alert\(1\)&(?:gt|#x3e|#62);|&(?:lt|#x3c|#60);img src=x onerror=alert\(1\)>/i);
  assert.match(html, /&(?:lt|#x3c|#60);script/i);
  assert.ok(
    html.includes(
      '<a class="wiki-link" href="/posts/safe-slug/" data-wiki-link="safe-slug">'
    )
  );
});

/* ============================================================
 * 3. PGlite：CTE 原子刷新、反向引用隐私过滤、悬停预览与 API 联动
 * ========================================================== */
const client = new PGlite();
const db = drizzle(client, { schema }) as unknown as Db;
await applyMigrations(client);

try {
  const now = new Date("2026-12-20T08:00:00.000Z");

  const target = await createPost(db, {
    slug: "target-post",
    title: "目标常青文章",
    description: "被多篇文章引用的核心笔记",
    body: "这是一篇用于测试双向链接与预览卡的目标文章，包含约两百字的中文正文内容。",
    tags: ["双链"],
    status: "published",
    stage: "evergreen",
    publishedAt: new Date("2026-12-01T00:00:00.000Z"),
  });

  const pubSource = await createPost(db, {
    slug: "pub-source",
    title: "公开来源文章",
    description: "公开文章摘要",
    body: "这里引用了 [[target-post|目标笔记]] 以及 [[other-post]]。",
    status: "published",
    publishedAt: new Date("2026-12-10T00:00:00.000Z"),
  });

  const draftSource = await createPost(db, {
    slug: "draft-source",
    title: "草稿秘密文章",
    description: "草稿摘要",
    body: "草稿引用了 [[target-post]]。",
    status: "draft",
  });

  const futureSource = await createPost(db, {
    slug: "future-source",
    title: "未来定时文章",
    description: "未到发布时间",
    body: "定时文章引用了 [[target-post]]。",
    status: "published",
    publishedAt: new Date("2026-12-25T00:00:00.000Z"),
  });

  const trashSource = await createPost(db, {
    slug: "trash-source",
    title: "回收站文章",
    description: "已软删除",
    body: "已删除文章引用了 [[target-post]]。",
    status: "published",
    publishedAt: new Date("2026-12-05T00:00:00.000Z"),
  });

  await check("syncPostLinks 使用单条 CTE 原子写入、重叠覆盖与空集清空", async () => {
    await syncPostLinks(db, pubSource.id, [
      { targetSlug: "target-post", contextSnippet: "第一版摘录" },
      { targetSlug: "other-post", contextSnippet: "另一篇摘录" },
    ]);

    const firstRows = await db
      .select()
      .from(schema.postLinks)
      .where(eq(schema.postLinks.sourcePostId, pubSource.id));
    assert.deepEqual(
      firstRows
        .map(r => [r.targetSlug, r.contextSnippet])
        .sort((a, b) => a[0].localeCompare(b[0])),
      [
        ["other-post", "另一篇摘录"],
        ["target-post", "第一版摘录"],
      ]
    );

    // 重叠覆盖：保留 target-post（刷新摘录）、删除 other-post、新增 third-post
    await syncPostLinks(db, pubSource.id, [
      { targetSlug: "target-post", contextSnippet: "第二版更新摘录" },
      { targetSlug: "third-post", contextSnippet: "新增第三篇" },
    ]);

    const secondRows = await db
      .select()
      .from(schema.postLinks)
      .where(eq(schema.postLinks.sourcePostId, pubSource.id));
    assert.deepEqual(
      secondRows
        .map(r => [r.targetSlug, r.contextSnippet])
        .sort((a, b) => a[0].localeCompare(b[0])),
      [
        ["target-post", "第二版更新摘录"],
        ["third-post", "新增第三篇"],
      ]
    );

    // 传入空数组清空该文章全部出链
    await syncPostLinks(db, pubSource.id, []);
    const emptyRows = await db
      .select()
      .from(schema.postLinks)
      .where(eq(schema.postLinks.sourcePostId, pubSource.id));
    assert.equal(emptyRows.length, 0);

    // 恢复 pubSource 的边供后续反向引用断言使用
    await syncPostLinks(
      db,
      pubSource.id,
      extractWikiLinks(pubSource.body, pubSource.slug)
    );
  });

  await check(
    "listBacklinksForSlug 与 listPublicBacklinks 严格屏蔽草稿、回收站与未来定时文章",
    async () => {
      await syncPostLinks(
        db,
        draftSource.id,
        extractWikiLinks(draftSource.body, draftSource.slug)
      );
      await syncPostLinks(
        db,
        futureSource.id,
        extractWikiLinks(futureSource.body, futureSource.slug)
      );
      await syncPostLinks(
        db,
        trashSource.id,
        extractWikiLinks(trashSource.body, trashSource.slug)
      );
      await softDeletePost(db, trashSource.id);

      const direct = await listBacklinksForSlug(db, target.slug, now);
      assert.deepEqual(
        direct.map(item => item.slug),
        ["pub-source"]
      );
      assert.ok(direct[0].contextSnippet.includes("目标笔记"));

      const viaPublic = await listPublicBacklinks(target.slug, db, now);
      assert.deepEqual(
        viaPublic.map(item => item.slug),
        ["pub-source"]
      );

      // 未来定时文章在超过发布时间后才变为可见
      const afterSchedule = await listPublicBacklinks(
        target.slug,
        db,
        new Date("2026-12-26T00:00:00.000Z")
      );
      assert.deepEqual(
        afterSchedule.map(item => item.slug),
        ["future-source", "pub-source"]
      );

      // 彻底删除源文章时外键级联清理 post_links
      await permanentlyDeletePost(db, draftSource.id);
      const orphanLinks = await db
        .select()
        .from(schema.postLinks)
        .where(eq(schema.postLinks.sourcePostId, draftSource.id));
      assert.equal(orphanLinks.length, 0);
    }
  );

  await check("getPublicPostPreview 仅返回已公开发布文章的预览字段，其余回 null", async () => {
    const preview = await getPublicPostPreview(target.slug, db, now);
    assert.ok(preview);
    assert.equal(preview.slug, "target-post");
    assert.equal(preview.title, "目标常青文章");
    assert.equal(preview.stage, "evergreen");
    assert.ok(preview.readingTime.words > 0);
    assert.ok(preview.readingTime.minutes >= 1);
    assert.equal(preview.url, "/posts/target-post/");

    assert.equal(await getPublicPostPreview("draft-source", db, now), null);
    assert.equal(await getPublicPostPreview("future-source", db, now), null);
    assert.equal(await getPublicPostPreview("trash-source", db, now), null);
    assert.equal(await getPublicPostPreview("nonexistent", db, now), null);
  });

  await check("/api/posts 创建与更新文章自动调用 syncPostLinks 刷新边表", async () => {
    const app = createApi(db, async () => ({
      id: "owner",
      username: "ethergray",
    }));

    const createRes = await app.handle(
      new Request("http://localhost/api/posts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          slug: "api-linker",
          title: "API 双链测试",
          body: "通过 API 引用 [[target-post|核心文章]]。",
          status: "published",
          publishedAt: "2026-12-15T00:00:00.000Z",
        }),
      })
    );
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()) as { post: { id: number } };

    const backlinksAfterCreate = await listPublicBacklinks("target-post", db, now);
    assert.ok(backlinksAfterCreate.some(item => item.slug === "api-linker"));

    const patchRes = await app.handle(
      new Request(`http://localhost/api/posts/${created.post.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          body: "改成了不再引用目标文章，只引用 [[brand-new-target]]。",
        }),
      })
    );
    assert.equal(patchRes.status, 200);

    const backlinksAfterPatch = await listPublicBacklinks("target-post", db, now);
    assert.ok(!backlinksAfterPatch.some(item => item.slug === "api-linker"));

    const newTargetBacklinks = await listPublicBacklinks(
      "brand-new-target",
      db,
      now
    );
    assert.deepEqual(
      newTargetBacklinks.map(item => item.slug),
      ["api-linker"]
    );
  });

  /* ============================================================
   * 4. 全站扩域搜索（文章 + 说说 + 项目）
   * ========================================================== */
  await check("全站扩域搜索同时命中公开文章、说说（脱敏剧透/注音）与项目", async () => {
    await createPost(db, {
      slug: "shader-guide",
      title: "Shader 入门指南",
      description: "深入理解光栅化与片元着色器",
      body: "探讨 WebGL Shader 渲染管线。",
      tags: ["Shader"],
      status: "published",
      publishedAt: new Date("2026-12-12T00:00:00.000Z"),
    });

    await createNote(db, {
      body: "今晚调通了 {着色器|シェーダー} Shader 阴影，顺便藏一个 [[!绝密Shader剧透关键词!]]。",
      tags: ["Shader", "图形学"],
      publishedAt: new Date("2026-12-18T00:00:00.000Z"),
    });

    const mockProjects: SearchableProjectInput[] = [
      {
        id: "soft-renderer",
        data: {
          title: "软光栅 Shader 实验室",
          summary: "从零手写三角形光栅化与片元着色器实验",
          description: "完整的 TypeScript 软件渲染器",
          status: "进行中",
          tags: ["TypeScript", "Graphics"],
        },
      },
      {
        id: "unrelated-cli",
        data: {
          title: "命令行记账工具",
          summary: "极简本地记账",
          description: "无相关关键词",
          status: "已归档",
          tags: ["Rust"],
        },
      },
    ];

    const [postRows, noteRows] = await Promise.all([
      searchPublicPosts("Shader", 20, db, now),
      listPublicNotes({}, db),
    ]);

    const postHits = postRows.map(p =>
      toPostSearchResult(p, `/posts/${encodeURIComponent(p.id)}/`)
    );
    const projectHits = searchProjectsForPublicSearch(mockProjects, "Shader", {
      projectsUrl: "/projects/",
    });
    const noteHits = searchNotesForPublicSearch(noteRows, "Shader", {
      notesUrl: "/notes/",
      fallbackTitle: "说说",
    });

    const merged = mergeExpandedSearchResults(postHits, projectHits, noteHits, 20);
    assert.deepEqual(
      merged.map(item => item.kind),
      ["post", "project", "note"]
    );
    assert.equal(merged[0].url, "/posts/shader-guide/");
    assert.equal(merged[1].url, "/projects/");
    assert.match(merged[2].url, /^\/notes\/#note-\d+$/);
    assert.ok(merged[2].description.includes("着色器"), "说说摘要保留底字");
    assert.ok(!merged[2].description.includes("シェーダー"), "说说摘要脱敏注音");
    assert.ok(
      !merged[2].description.includes("绝密Shader剧透关键词"),
      "说说摘要绝不泄露行内剧透原文"
    );

    // 用隐藏在剧透里的独有关键词反查说说：绝不能命中泄露！
    const spoilerProbe = searchNotesForPublicSearch(
      noteRows,
      "绝密Shader剧透关键词",
      { notesUrl: "/notes/" }
    );
    assert.equal(spoilerProbe.length, 0, "隐藏在防剧透内的关键词不得被搜索命中");
  });
} finally {
  await client.close();
}

console.log(`\n🎉 双向链接与扩域搜索测试：${passed} 项通过。`);
