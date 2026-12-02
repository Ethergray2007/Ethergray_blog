/**
 * 文章字数统计与预计阅读时长（纯函数）
 * ============================================================
 * 不碰 DOM、不碰 Astro，可单独离线测试。
 *
 * 【统计口径】
 *   · 先剥离 Markdown 围栏代码块内容（避免大段代码虚增阅读字数，按轻量折算），
 *     以及 HTML 标签、图片/链接语法、标题井号等非正文符号
 *   · 中日韩表意文字（CJK）按字符计数，阅读速度取 300 字/分钟
 *   · 英文与数字按词计数，阅读速度取 200 词/分钟
 *   · 向上取整且保底 1 分钟（空文本返回 0 字 / 0 分钟）
 *
 * 想删除：删本文件、practice/tests/reading-time.ts 与文章页的引用。
 * ============================================================
 */
export type ReadingTimeResult = {
  /** 有效正文总字/词数（汉字数 + 英文词数） */
  words: number;
  /** 预计阅读分钟数（非空文章至少 1 分钟） */
  minutes: number;
};

const CJK_PER_MINUTE = 300;
const LATIN_WORDS_PER_MINUTE = 200;

export function calculateReadingTime(markdown: string): ReadingTimeResult {
  const trimmed = markdown.trim();
  if (!trimmed) {
    return { words: 0, minutes: 0 };
  }

  // 1. 统计代码块行数为轻微阅读开销，但不把代码标识符算成散文字数
  let codeLines = 0;
  const withoutCodeBlocks = trimmed.replace(
    /```[\s\S]*?```|~~~[\s\S]*?~~~/g,
    block => {
      const inner = block.split("\n").slice(1, -1);
      codeLines += inner.filter(line => line.trim().length > 0).length;
      return " ";
    }
  );

  // 2. 剥离图片、行内代码与链接网址，仅保留可见文字
  const plain = withoutCodeBlocks
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/`[^`]*`/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/[#>*_~|]/g, " ");

  const cjkMatches = plain.match(/[\u3400-\u9FFF\uF900-\uFAFF]/g) ?? [];
  const latinText = plain.replace(/[\u3400-\u9FFF\uF900-\uFAFF]/g, " ");
  const latinMatches =
    latinText.match(/[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*/g) ?? [];

  const cjkCount = cjkMatches.length;
  const latinCount = latinMatches.length;
  const words = cjkCount + latinCount;

  // 代码块按约 40 行/分钟计入阅读耗时，避免纯代码教程显示 0 分钟
  const rawMinutes =
    cjkCount / CJK_PER_MINUTE +
    latinCount / LATIN_WORDS_PER_MINUTE +
    codeLines / 40;

  return {
    words,
    minutes: Math.max(1, Math.ceil(rawMinutes)),
  };
}
