/**
 * 公开文章生成订阅源
 * ============================================================
 * 自包含：只依赖 feed；文章和站点信息由调用方传入，便于用测试数据验证。
 * 想删除：先移除 src/lib/feed.ts 的调用，再删本文件和对应订阅测试，
 * 并移除 README 的订阅模块登记。
 * ============================================================
 */
import { Feed } from "feed";

type FeedPost = {
  id: string;
  filePath?: string;
  data: {
    title: string;
    description: string;
    pubDatetime: Date;
    modDatetime?: Date | null;
    tags: string[];
  };
};

type FeedSite = {
  url: string;
  title: string;
  description: string;
  lang: string;
  author: string;
};

export function buildPostFeed(
  posts: FeedPost[],
  site: FeedSite,
  postPath: (post: FeedPost) => string
): Feed {
  const absolute = (path: string) => new URL(path, site.url).href;
  /**
   * 订阅源的整体更新时间与单条时间戳都固定取 pubDatetime：
   * feed 库在 RSS 2.0 中把 item.date 写进 <pubDate>，在 Atom 中写进 <updated>。
   * 用发布时间可以避免修一处错别字就让所有订阅者的阅读器把旧文重新弹成新文章。
   */
  const updated = posts.length
    ? new Date(
        Math.max(
          ...posts.map(post => new Date(post.data.pubDatetime).getTime())
        )
      )
    : new Date();
  const feed = new Feed({
    id: absolute("/"),
    title: site.title,
    description: site.description,
    link: absolute("/"),
    language: site.lang,
    updated,
    generator: "Astro",
    feedLinks: { rss: absolute("/rss.xml"), atom: absolute("/atom.xml") },
    author: { name: site.author, link: site.url },
  });
  for (const post of posts) {
    const url = absolute(postPath(post));
    const publishedAt = new Date(post.data.pubDatetime);
    feed.addItem({
      id: url,
      link: url,
      title: post.data.title,
      description: post.data.description,
      date: publishedAt,
      published: publishedAt,
      category: post.data.tags.map(term => ({ term })),
    });
  }
  return feed;
}
