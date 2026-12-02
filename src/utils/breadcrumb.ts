/**
 * 面包屑路径解析（纯计算模块）
 * ============================================================
 * 自包含：不碰 DOM，不碰 Astro，方便单元测试直接校验各种路由。
 *
 * 【为什么要抽成纯函数】
 * 旧版 Breadcrumb.astro 直接对 split 后的数组做 splice(0, 2, ...)，
 * 分页路由从 /posts/2 改成 /posts/page/2/ 之后，数组变成了
 * ["posts", "page", "2"]，导致页面渲染出「首页 / 文章 (第 page 页) / 2」。
 * 抽成纯函数并加上单元测试后，这类路由结构变动不会再静默出错。
 *
 * 想删掉？
 *   1. 删掉这个文件
 *   2. 恢复 src/components/Breadcrumb.astro 里的内联解析逻辑
 *   3. 删掉 practice/tests/ux.ts 中对应的面包屑用例
 * ============================================================
 */

export interface BreadcrumbItem {
  label: string;
  href?: string;
}

export interface BuildBreadcrumbOptions {
  /** 去掉 base 与 locale 前缀后的路径，例如 "/posts/page/2" */
  currentUrlPath: string;
  /** 第一段路径到展示文案的映射表 */
  labels: Record<string, string>;
  /** 页码格式化函数，例如 n => `第 ${n} 页` */
  formatPage: (page: number) => string;
  /** 根据相对路径段生成站内链接 */
  resolveHref: (path: string) => string;
  /** 文章详情页模式：只输出可点击的「文章」一级，不重复冗长 slug */
  articleMode?: boolean;
}

function decodeSegment(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function parsePositivePage(raw: string | undefined): number | null {
  if (!raw || !/^[1-9]\d*$/.test(raw)) return null;
  return Number(raw);
}

export function buildBreadcrumbItems(
  options: BuildBreadcrumbOptions
): BreadcrumbItem[] {
  const { currentUrlPath, labels, formatPage, resolveHref, articleMode } =
    options;

  if (articleMode) {
    return [
      {
        label: labels.posts ?? "posts",
        href: resolveHref("posts"),
      },
    ];
  }

  const segments = currentUrlPath
    .replace(/^\/+|\/+$/g, "")
    .split("/")
    .filter(Boolean);

  if (segments.length === 0) return [];

  const first = segments[0]!;

  // /posts、/posts/page/2、旧 /posts/2
  if (first === "posts") {
    const pageNum =
      segments[1] === "page"
        ? parsePositivePage(segments[2])
        : parsePositivePage(segments[1]);

    const postsLabel = labels.posts ?? "posts";
    if (pageNum && pageNum > 1) {
      return [{ label: `${postsLabel} (${formatPage(pageNum)})` }];
    }
    return [{ label: postsLabel }];
  }

  // /tags、/tags/:tag、/tags/:tag/:page
  if (first === "tags" && segments.length >= 2) {
    const tagLabel = decodeSegment(segments[1]!);
    const pageNum = parsePositivePage(segments[2]);
    const finalTagLabel =
      pageNum && pageNum > 1
        ? `${tagLabel} (${formatPage(pageNum)})`
        : tagLabel;

    return [
      { label: labels.tags ?? "tags", href: resolveHref("tags") },
      { label: finalTagLabel },
    ];
  }

  // 其他常规路由
  return segments.map((segment, index) => {
    const isLast = index === segments.length - 1;
    const label = labels[segment] ?? decodeSegment(segment);
    if (isLast) return { label };
    return {
      label,
      href: resolveHref(segments.slice(0, index + 1).join("/")),
    };
  });
}
