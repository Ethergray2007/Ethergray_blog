import type { UIStrings } from "./types";

export { tplStr } from "./format";

const modules = import.meta.glob<{ default: UIStrings }>("./lang/*.ts", {
  eager: true,
});

const translations: Record<string, UIStrings> = {};
for (const [path, mod] of Object.entries(modules)) {
  const locale = path.slice("./lang/".length, -".ts".length);
  translations[locale] = mod.default;
}

/** 按语言标识取文案表；缺失或未传时默认回落到中文（站点主语言）。 */
export function useTranslations(locale: string = "zh"): UIStrings {
  return translations[locale] ?? translations["zh"];
}
