/**
 * 零 MDX 实时 GLSL 沙盒引擎 AST 与管线回归测试
 * ============================================================
 * 自包含：零网络、零数据库，覆盖：
 *   1. @uniform（float 滑块与边界校正、vec3 颜色十六进制转归一化 RGB、内置/重复拦截）
 *   2. @title（长度上限 80）与 @height（180~560 边界限制）解析
 *   3. ```glsl-live 与 ```glsl live 围栏转换，以及不与 pre.astro-code / pre.mermaid 冲突
 *   4. 普通 ```glsl 与 ```glsl olive 代码块不被误拦，照常走 Shiki 高亮
 *   5. 标题、标签与源码中的 <script> / HTML 属性 XSS 严格转义
 *   6. renderNoteMarkdown 轻量说说管线不转换 glsl-live
 *
 * 跑法：npm run shader-sandbox:test
 * 想删掉：删本文件，并移除 package.json 里的 shader-sandbox:test。
 * ============================================================
 */
import assert from "node:assert/strict";

import {
  renderNoteMarkdown,
  renderPostMarkdown,
} from "../../src/lib/postMarkdown.ts";
import {
  buildFragmentSource,
  hexToNormalizedRgb,
  isLiveGlslFence,
  normalizeHexColor,
  parseShaderSource,
  SHADER_DEFAULT_HEIGHT,
  SHADER_MAX_HEIGHT,
  SHADER_MIN_HEIGHT,
  SHADER_TITLE_MAX_LENGTH,
  stripGlslComments,
} from "../../src/utils/markdown/remarkShaderEmbed.ts";

let passed = 0;

async function check(name: string, fn: () => void | Promise<void>) {
  await fn();
  passed++;
  console.log(`  ✅ ${name}`);
}

function decodeHtmlAttr(encoded: string): string {
  return encoded
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16))
    )
    .replace(/&#(\d+);/g, (_m, dec: string) =>
      String.fromCodePoint(Number.parseInt(dec, 10))
    )
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

await check("@title 与 @height 解析、默认值、截断与边界限制", () => {
  const defaultParsed = parseShaderSource("void main() { fragColor = vec4(1.0); }");
  assert.equal(defaultParsed.title, "");
  assert.equal(defaultParsed.height, SHADER_DEFAULT_HEIGHT);

  const longTitle = "极".repeat(120);
  const clampedLow = parseShaderSource(
    `// @title ${longTitle}\n// @height 60\nvoid main() {}`
  );
  assert.equal(clampedLow.title.length, SHADER_TITLE_MAX_LENGTH);
  assert.equal(clampedLow.height, SHADER_MIN_HEIGHT);

  const clampedHigh = parseShaderSource(
    `// @title   霓虹波纹场   \n// @height 999px\nvoid main() {}`
  );
  assert.equal(clampedHigh.title, "霓虹波纹场");
  assert.equal(clampedHigh.height, SHADER_MAX_HEIGHT);

  const normalHeight = parseShaderSource(`// @height 400\nvoid main() {}`);
  assert.equal(normalHeight.height, 400);
});

await check("@uniform float 解析与 min/max/default 自动校验", () => {
  const source = [
    "// @uniform float u_speed 1.0 [0.0, 3.0] 速度",
    "// @uniform float u_swapped 1.5 [4.0, 1.0] 反向区间",
    "// @uniform float u_high 9.0 [0.0, 2.0] 上界越界",
    "// @uniform float u_low -5.0 [0.0, 2.0] 下界越界",
    "// @uniform float u_equal 2.0 [2.0, 2.0] 等宽区间",
    "// @uniform float u_plain 0.4",
    "// @uniform float u_time 1.0 [0.0, 2.0] 不应覆盖内置时间",
    "// @uniform float u_speed 2.5 [0.0, 5.0] 重复声明应跳过",
    "void main() {}",
  ].join("\n");

  const parsed = parseShaderSource(source);
  assert.equal(parsed.uniforms.length, 6);

  assert.deepEqual(parsed.uniforms[0], {
    type: "float",
    name: "u_speed",
    defaultValue: 1.0,
    min: 0.0,
    max: 3.0,
    label: "速度",
  });

  assert.deepEqual(parsed.uniforms[1], {
    type: "float",
    name: "u_swapped",
    defaultValue: 1.5,
    min: 1.0,
    max: 4.0,
    label: "反向区间",
  });

  assert.deepEqual(parsed.uniforms[2], {
    type: "float",
    name: "u_high",
    defaultValue: 2.0,
    min: 0.0,
    max: 2.0,
    label: "上界越界",
  });

  assert.deepEqual(parsed.uniforms[3], {
    type: "float",
    name: "u_low",
    defaultValue: 0.0,
    min: 0.0,
    max: 2.0,
    label: "下界越界",
  });

  assert.deepEqual(parsed.uniforms[4], {
    type: "float",
    name: "u_equal",
    defaultValue: 2.0,
    min: 2.0,
    max: 3.0,
    label: "等宽区间",
  });

  assert.deepEqual(parsed.uniforms[5], {
    type: "float",
    name: "u_plain",
    defaultValue: 0.4,
    min: 0,
    max: 1,
    label: "u_plain",
  });
});

await check("@uniform vec3 十六进制颜色转归一化 RGB 与非法色值过滤", () => {
  assert.equal(normalizeHexColor("#F06292"), "#f06292");
  assert.equal(normalizeHexColor("#f69"), "#ff6699");
  assert.equal(normalizeHexColor("#12345"), null);
  assert.equal(normalizeHexColor("rgb(1,2,3)"), null);

  const rgb = hexToNormalizedRgb("#f06292");
  assert.ok(rgb);
  assert.ok(Math.abs(rgb[0] - 0xf0 / 255) < 1e-6);
  assert.ok(Math.abs(rgb[1] - 0x62 / 255) < 1e-6);
  assert.ok(Math.abs(rgb[2] - 0x92 / 255) < 1e-6);

  const parsed = parseShaderSource(
    [
      "// @uniform vec3 u_accent #f06292 主题色",
      "// @uniform vec3 u_short #0f8",
      "// @uniform vec3 u_bad #zzzzzz 非法颜色应忽略",
      "// @uniform vec3 u_theme #ffffff 内置名应忽略",
      "void main() {}",
    ].join("\n")
  );

  assert.equal(parsed.uniforms.length, 2);
  const first = parsed.uniforms[0]!;
  assert.equal(first.type, "vec3");
  assert.equal(first.name, "u_accent");
  assert.equal(first.defaultHex, "#f06292");
  assert.equal(first.label, "主题色");
  assert.ok(Math.abs(first.defaultValue[0] - 240 / 255) < 1e-6);
  assert.ok(Math.abs(first.defaultValue[1] - 98 / 255) < 1e-6);
  assert.ok(Math.abs(first.defaultValue[2] - 146 / 255) < 1e-6);

  const second = parsed.uniforms[1]!;
  assert.equal(second.type, "vec3");
  assert.equal(second.name, "u_short");
  assert.equal(second.defaultHex, "#00ff88");
  assert.equal(second.label, "u_short");
  assert.ok(Math.abs(second.defaultValue[0] - 0) < 1e-6);
  assert.ok(Math.abs(second.defaultValue[1] - 1) < 1e-6);
  assert.ok(Math.abs(second.defaultValue[2] - 0x88 / 255) < 1e-6);
});

await check("```glsl-live 与 ```glsl live 围栏转换且不与 astro-code / mermaid 冲突", async () => {
  assert.equal(isLiveGlslFence("glsl-live", null), true);
  assert.equal(isLiveGlslFence("glsl", "live"), true);
  assert.equal(isLiveGlslFence("glsl", "title=\"demo\" live"), true);
  assert.equal(isLiveGlslFence("glsl", null), false);
  assert.equal(isLiveGlslFence("glsl", "olive"), false);
  assert.equal(isLiveGlslFence("ts", "live"), false);

  const md = [
    "```glsl-live",
    "// @title 极光波纹",
    "// @height 300",
    "// @uniform float u_speed 1.2 [0.0, 3.0] 速度",
    "// @uniform vec3 u_accent #f06292 主题色",
    "void main() {",
    "  vec2 uv = gl_FragCoord.xy / u_resolution;",
    "  fragColor = vec4(u_accent * (0.5 + 0.5 * sin(u_time * u_speed + uv.x)), 1.0);",
    "}",
    "```",
    "",
    "```glsl live",
    "// @title 第二块 live 围栏",
    "void main() { fragColor = vec4(1.0); }",
    "```",
  ].join("\n");

  const { html } = await renderPostMarkdown(md);
  const matches = [
    ...html.matchAll(
      /<div class="ether-shader-embed[^"]*" data-shader-embed="true" data-shader-payload="([^"]+)">/g
    ),
  ];

  assert.equal(matches.length, 2, "两块实时 GLSL 围栏都应转换为语义占位容器");
  assert.ok(!html.includes("astro-code"), "转换后的沙盒不应输出 pre.astro-code");
  assert.ok(!html.includes('class="mermaid"'), "不应与 mermaid 选择器冲突");

  const payload1 = JSON.parse(decodeHtmlAttr(matches[0]![1]!));
  assert.equal(payload1.title, "极光波纹");
  assert.equal(payload1.height, 300);
  assert.equal(payload1.uniforms.length, 2);

  const payload2 = JSON.parse(decodeHtmlAttr(matches[1]![1]!));
  assert.equal(payload2.title, "第二块 live 围栏");
  assert.equal(payload2.height, 320);
});

await check("普通 ```glsl 代码块不被误拦，照常交由 Shiki 高亮", async () => {
  const md = [
    "```glsl",
    "// @title 普通代码示例",
    "void main() {",
    "  gl_FragColor = vec4(1.0);",
    "}",
    "```",
    "",
    "```glsl olive",
    "float x = 1.0;",
    "```",
  ].join("\n");

  const { html } = await renderPostMarkdown(md);
  assert.ok(!html.includes("data-shader-embed"), "普通 glsl 代码块绝不能被拦截");
  assert.ok(!html.includes("ether-shader-embed"));
  assert.match(html, /<pre class="astro-code/);
  assert.match(html, /data-language="glsl"/);
});

await check("标题、标签与源码中的 <script> 与 HTML 属性 XSS 被严格转义", async () => {
  const md = [
    "```glsl-live",
    '// @title <script>alert("xss")</script>" onmouseover="alert(2)',
    "// @uniform float u_x 1.0 [0.0, 2.0] <img src=x onerror=alert(3)>",
    "void main() {",
    "  // </script><script>alert(4)</script><svg onload=alert(5)>",
    "  fragColor = vec4(1.0);",
    "}",
    "```",
  ].join("\n");

  const { html } = await renderPostMarkdown(md);
  assert.ok(html.includes('data-shader-embed="true"'));
  assert.ok(!html.includes("<script>"), "绝不能出现未转义的 <script> 标签");
  assert.ok(!html.includes("</script>"), "绝不能出现未转义的 </script> 标签");
  assert.ok(!html.includes("<img "), "绝不能出现未转义的 <img> 标签");
  assert.ok(!html.includes("<svg "), "绝不能出现未转义的 <svg> 标签");
  assert.ok(
    !html.includes('" onmouseover="alert(2)"'),
    "绝不能破坏属性引号注入事件处理器"
  );
  assert.match(html, /&(?:lt|#x3c|#60);script/i);

  const attrMatch = html.match(/data-shader-payload="([^"]+)"/);
  assert.ok(attrMatch);
  const payload = JSON.parse(decodeHtmlAttr(attrMatch[1]!));
  assert.ok(payload.title.includes("<script>"));
  assert.ok(payload.source.includes("</script>"));
});

await check("renderNoteMarkdown 保持说说轻量，不转换 glsl-live 围栏", async () => {
  const md = [
    "说说里贴一段 glsl-live 代码示例：",
    "",
    "```glsl-live",
    "// @title 说说里不应挂载沙盒",
    "void main() { fragColor = vec4(1.0); }",
    "```",
  ].join("\n");

  const { html } = await renderNoteMarkdown(md);
  assert.ok(
    !html.includes("data-shader-embed"),
    "renderNoteMarkdown 不应注册 remarkShaderEmbed"
  );
  assert.ok(!html.includes("ether-shader-embed"));
  assert.match(html, /<pre class="astro-code/);
});

await check(
  "buildFragmentSource 剥离注释后再检测 uniform/out，// @uniform 不会跳过自动注入",
  () => {
    const source = [
      "// @title 极光波纹",
      "// @uniform float u_speed 1.2 [0.0, 3.0] 波动速度",
      "// @uniform vec3 u_accent #f06292 主题光色",
      "/* 注释里的伪声明不应被误判：",
      " * uniform float u_time;",
      " * out vec4 fakeOut;",
      " * gl_FragColor = vec4(0.0);",
      " */",
      "void main() {",
      "  vec2 uv = gl_FragCoord.xy / u_resolution;",
      "  fragColor = vec4(u_accent * (0.5 + 0.5 * sin(u_time * u_speed + uv.x)), 1.0);",
      "}",
    ].join("\n");

    const parsed = parseShaderSource(source);
    const built = buildFragmentSource(parsed.source, parsed.uniforms);

    assert.ok(!stripGlslComments(source).includes("@uniform"));
    assert.ok(
      built.source.includes("uniform float u_speed;"),
      "// @uniform float u_speed 注释不得阻止自动注入 uniform 声明"
    );
    assert.ok(
      built.source.includes("uniform vec3 u_accent;"),
      "// @uniform vec3 u_accent 注释不得阻止自动注入 uniform 声明"
    );
    assert.ok(built.source.includes("uniform float u_time;"));
    assert.ok(built.source.includes("out vec4 fragColor;"));
    assert.ok(!built.source.includes("#define gl_FragColor"));

    // 用户显式声明带精度修饰符的 uniform 时不应重复注入
    const manualSource = [
      "// @uniform float u_speed 1.0 [0.0, 2.0] 速度",
      "uniform highp float u_speed;",
      "out lowp vec4 myOut;",
      "void main() { myOut = vec4(u_speed); }",
    ].join("\n");
    const manualBuilt = buildFragmentSource(
      manualSource,
      parseShaderSource(manualSource).uniforms
    );
    assert.equal(
      (
        stripGlslComments(manualBuilt.source).match(
          /\buniform\s+(?:highp\s+)?float\s+u_speed\b/g
        ) ?? []
      ).length,
      1,
      "用户已显式声明 uniform 时不应重复注入"
    );
    assert.ok(!manualBuilt.source.includes("uniform float u_speed;"));
    assert.ok(!manualBuilt.source.includes("out vec4 fragColor;"));
  }
);

console.log(`\n🎉 GLSL 沙盒测试：${passed} 项通过。`);
