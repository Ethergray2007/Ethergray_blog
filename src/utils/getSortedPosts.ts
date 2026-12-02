import type { PublicPost } from "@/lib/publicPosts";
import { postFilter } from "./postFilter";
import { sortPostsByPubDatetime } from "./sortPosts";

/**
 * 筛选并排序公开可见的文章。
 *
 * 固定按首次发布时间 `pubDatetime` 降序排列（同秒按 id 稳定兜底）：
 * 修改旧文章的错别字只会更新页面上的「更新于（modDatetime）」展示，
 * 不会把去年的老文章顶到首页第一位或重新推给 RSS 订阅者。
 */
export function getSortedPosts(posts: PublicPost[]) {
  return sortPostsByPubDatetime(posts.filter(postFilter));
}
