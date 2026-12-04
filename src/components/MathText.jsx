import katex from "katex";

// MathText：把 AI 返回的混合文本（中文 + LaTeX 公式）渲染成可读排版。
// 支持 $$...$$、$...$、裸写 \frac{}{} / \sqrt{}，以及 5/3 这种斜杠分数。
export function MathText({ children }) {
  const text = String(children ?? "");
  if (!text) return <span />;

  const parts = [];
  const TOKEN = /\$\$([\s\S]+?)\$\$|\$([^$\n]+)\$|\\frac\{[^{}]*\}\{[^{}]*\}|\\sqrt\{[^{}]*\}/g;
  let last = 0;
  let m;
  while ((m = TOKEN.exec(text)) !== null) {
    if (m.index > last) parts.push({ t: "text", v: text.slice(last, m.index) });
    if (m[1] !== undefined) {
      parts.push({ t: "formula", v: m[1].trim(), display: true });
    } else if (m[2] !== undefined) {
      parts.push({ t: "formula", v: m[2].trim(), display: false });
    } else {
      parts.push({ t: "formula", v: m[0], display: false });
    }
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push({ t: "text", v: text.slice(last) });

  const pieces = [];
  parts.forEach((p) => {
    if (p.t === "formula") {
      pieces.push({
        t: "formula",
        display: p.display,
        v: p.v.replace(/(\d{1,3})\s*\/\s*(\d{1,3})/g, "\\frac{$1}{$2}"),
      });
      return;
    }
    const src = p.v;
    const RE = /(\d{1,3})\s*\/\s*(\d{1,3})/g;
    let l = 0;
    let mm;
    while ((mm = RE.exec(src)) !== null) {
      const before = src[mm.index - 1];
      const after = src[mm.index + mm[0].length];
      if (before && /[\d./]/.test(before)) continue;
      if (after && /[\d./]/.test(after)) continue;
      if (mm.index > l) pieces.push({ t: "text", v: src.slice(l, mm.index) });
      pieces.push({ t: "formula", display: false, v: `\\frac{${mm[1]}}{${mm[2]}}` });
      l = mm.index + mm[0].length;
    }
    if (l < src.length) pieces.push({ t: "text", v: src.slice(l) });
  });

  return (
    <>
      {pieces.map((p, i) => {
        if (p.t === "formula") {
          try {
            const html = katex.renderToString(p.v, {
              throwOnError: false,
              displayMode: Boolean(p.display),
              strict: false,
            });
            return <span key={i} dangerouslySetInnerHTML={{ __html: html }} />;
          } catch {
            return <span key={i}>{p.v}</span>;
          }
        }
        // 支持行内 **加粗** 片段，同时去掉孤立的 $ 残留
        const cleaned = p.v.replace(/\$/g, "");
        const boldParts = cleaned.split(/(\*\*[^*]+\*\*)/g);
        return (
          <span key={i}>
            {boldParts.map((seg, j) =>
              seg.startsWith("**") && seg.endsWith("**") && seg.length > 4 ? (
                <strong key={j}>{seg.slice(2, -2)}</strong>
              ) : (
                <span key={j}>{seg}</span>
              )
            )}
          </span>
        );
      })}
    </>
  );
}

// 多行数学对话排版（按行输出，天然适配“一步一行”规范解答）
export function MathBlock({ children }) {
  const lines = String(children ?? "").replace(/\r\n/g, "\n").split("\n");
  return (
    <div>
      {lines.map((line, i) => {
        if (!line.trim()) {
          return <div key={i} style={{ height: 8 }} />;
        }
        return (
          <div key={i} style={{ marginBottom: 4, lineHeight: 1.85, wordBreak: "break-word" }}>
            <MathText>{line}</MathText>
          </div>
        );
      })}
    </div>
  );
}
