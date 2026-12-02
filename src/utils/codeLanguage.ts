/**
 * 代码块语言标识显示名映射（纯计算）
 * ============================================================
 * 自包含：把 Shiki 输出在 pre.astro-code[data-language] 上的原始代码名
 * 转换成更易读的展示名称；纯文本类（text / plaintext / txt）返回空串省略显示。
 *
 * 想删掉？
 *   删掉本文件，并移除 CopyCodeButton.astro 里对 formatCodeLanguage 的引用。
 * ============================================================
 */

const LANGUAGE_LABELS: Record<string, string> = {
  js: "JavaScript",
  javascript: "JavaScript",
  mjs: "JavaScript",
  cjs: "JavaScript",
  jsx: "JSX",
  ts: "TypeScript",
  typescript: "TypeScript",
  mts: "TypeScript",
  cts: "TypeScript",
  tsx: "TSX",
  astro: "Astro",
  html: "HTML",
  xml: "XML",
  svg: "SVG",
  css: "CSS",
  scss: "SCSS",
  less: "Less",
  json: "JSON",
  jsonc: "JSONC",
  json5: "JSON5",
  yaml: "YAML",
  yml: "YAML",
  toml: "TOML",
  md: "Markdown",
  markdown: "Markdown",
  mdx: "MDX",
  sh: "Shell",
  bash: "Bash",
  shell: "Shell",
  zsh: "Zsh",
  ps: "PowerShell",
  ps1: "PowerShell",
  powershell: "PowerShell",
  pwsh: "PowerShell",
  sql: "SQL",
  pgsql: "PostgreSQL",
  postgres: "PostgreSQL",
  py: "Python",
  python: "Python",
  go: "Go",
  rs: "Rust",
  rust: "Rust",
  java: "Java",
  kt: "Kotlin",
  c: "C",
  cpp: "C++",
  "c++": "C++",
  cs: "C#",
  csharp: "C#",
  php: "PHP",
  rb: "Ruby",
  swift: "Swift",
  dockerfile: "Dockerfile",
  docker: "Docker",
  diff: "Diff",
  ini: "INI",
  env: "Env",
  graphql: "GraphQL",
  http: "HTTP",
  nginx: "Nginx",
};

const HIDDEN_LANGUAGES = new Set(["text", "plaintext", "txt", "plain", ""]);

export function formatCodeLanguage(raw: string | null | undefined): string {
  const key = (raw ?? "").trim().toLowerCase();
  if (HIDDEN_LANGUAGES.has(key)) return "";
  if (LANGUAGE_LABELS[key]) return LANGUAGE_LABELS[key]!;
  return key.length <= 4 ? key.toUpperCase() : key;
}
