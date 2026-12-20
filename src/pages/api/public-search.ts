/**
 * 实时公开搜索（文章 + 说说 + 项目）
 * ============================================================
 * 只接统一公开数据层与静态项目集合，不能复用后台的全量文章接口。
 * 想删除：删本文件和 search.astro 的表单，再删 publicSearch.ts、
 * 搜索测试以及 README 的实时搜索模块登记。
 * ============================================================
 */
import type { APIRoute } from "astro";
import { getCollection } from "astro:content";
import { getRelativeLocaleUrl } from "astro:i18n";
import { searchPublicPosts } from "@/lib/publicPosts";
import { listPublicNotes } from "@/lib/publicNotes";
import { publicReadError } from "@/lib/publicCache";
import { getPostUrl } from "@/utils/getPostPaths";
import { getProjects } from "@/utils/getProjects";
import {
  mergeExpandedSearchResults,
  parseSearchQuery,
  SEARCH_RESULT_LIMIT,
  searchNotesForPublicSearch,
  searchProjectsForPublicSearch,
  toPostSearchResult,
} from "@/utils/publicSearch";
import { useTranslations } from "@/i18n";

export const prerender = false;

export const GET: APIRoute = async ({ url }) => {
  const { query, error } = parseSearchQuery(url.searchParams.get("q"));
  const headers = { "cache-control": "no-store" };
  if (error) return Response.json({ code: error }, { status: 400, headers });
  if (!query) return Response.json({ results: [] }, { headers });
  const locale = url.searchParams.get("lang") === "en" ? "en" : "zh";
  const t = useTranslations(locale);
  const notesUrl = getRelativeLocaleUrl(locale, "notes");
  const projectsUrl = getRelativeLocaleUrl(locale, "projects");

  try {
    const [posts, notes, projectEntries] = await Promise.all([
      searchPublicPosts(query, SEARCH_RESULT_LIMIT),
      listPublicNotes(),
      getCollection("projects"),
    ]);

    const postHits = posts.map(post =>
      toPostSearchResult(post, getPostUrl(post.id, locale))
    );
    const projectHits = searchProjectsForPublicSearch(
      getProjects(projectEntries),
      query,
      { projectsUrl }
    );
    const noteHits = searchNotesForPublicSearch(notes, query, {
      notesUrl,
      fallbackTitle: t.wikiLinks.searchKindNote,
    });

    const results = mergeExpandedSearchResults(
      postHits,
      projectHits,
      noteHits,
      SEARCH_RESULT_LIMIT
    );

    return Response.json({ results }, { headers });
  } catch (readError) {
    return publicReadError("", readError);
  }
};
