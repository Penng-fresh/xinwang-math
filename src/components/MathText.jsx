import katex from "katex";
import "katex/dist/katex.min.css";

// 兼容初中几何常见但 KaTeX 原生未内置的 LaTeX 命令（圆弧、度数、直角三角形等）
export const KATEX_MACROS = {
  "\\overparen": "\\overset{\\frown}{#1}",
  "\\wideparen": "\\overset{\\frown}{#1}",
  "\\overarc": "\\overset{\\frown}{#1}",
  "\\arc": "\\overset{\\frown}{#1}",
  "\\textdegree": "\\degree",
  "\\du": "\\degree",
  "\\Rt": "\\mathrm{Rt}",
  "\\rt": "\\mathrm{Rt}",
  "\\parallelogram": "\\mathord{\\text{▱}}",
};

function renderKatexHtml(expr, displayMode = false) {
  const normalized = String(expr || "")
    .trim()
    .replace(/(\d{1,3})\s*\/\s*(\d{1,3})/g, "\\frac{$1}{$2}");
  try {
    return katex.renderToString(normalized, {
      throwOnError: false,
      displayMode: Boolean(displayMode),
      strict: false,
      macros: KATEX_MACROS,
    });
  } catch {
    return null;
  }
}

// 渲染单段文本中的行内公式（支持 $$...$$、$...$、\(...\)、\[...\]、裸 \frac/\sqrt/\begin{...}、以及 5/3 斜杠分数）
function renderInlineMath(text, keyPrefix = "m") {
  const s = String(text ?? "");
  if (!s) return null;

  const parts = [];
  const TOKEN =
    /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([^)\n]+?)\\\)|\$([^$\n]+?)\$|\\begin\{(cases|aligned|align\*?|array)\}[\s\S]+?\\end\{\5\}|\\frac\{[^{}]*\}\{[^{}]*\}|\\sqrt\{[^{}]*\}/g;

  let last = 0;
  let m;
  while ((m = TOKEN.exec(s)) !== null) {
    if (m.index > last) parts.push({ t: "text", v: s.slice(last, m.index) });
    if (m[1] !== undefined) {
      parts.push({ t: "formula", v: m[1].trim(), display: true });
    } else if (m[2] !== undefined) {
      parts.push({ t: "formula", v: m[2].trim(), display: true });
    } else if (m[3] !== undefined) {
      parts.push({ t: "formula", v: m[3].trim(), display: false });
    } else if (m[4] !== undefined) {
      parts.push({ t: "formula", v: m[4].trim(), display: false });
    } else {
      parts.push({ t: "formula", v: m[0], display: false });
    }
    last = m.index + m[0].length;
  }
  if (last < s.length) parts.push({ t: "text", v: s.slice(last) });

  const pieces = [];
  parts.forEach((p) => {
    if (p.t === "formula") {
      pieces.push(p);
      return;
    }
    // 处理纯文本中的斜杠分数（如 5/3），清除残余孤立 $，并把模型偶尔裸写的 \times/\div 等 LaTeX 符号转为标准数学符号
    const src = p.v
      .replace(/\$/g, "")
      .replace(/\\times(?![a-zA-Z])/g, "×")
      .replace(/\\div(?![a-zA-Z])/g, "÷")
      .replace(/\\cdot(?![a-zA-Z])/g, "·")
      .replace(/\\pm(?![a-zA-Z])/g, "±")
      .replace(/\\mp(?![a-zA-Z])/g, "∓")
      .replace(/\\leq?(?![a-zA-Z])/g, "≤")
      .replace(/\\geq?(?![a-zA-Z])/g, "≥")
      .replace(/\\neq?(?![a-zA-Z])/g, "≠")
      .replace(/\\approx(?![a-zA-Z])/g, "≈")
      .replace(/\\because(?![a-zA-Z])/g, "∵")
      .replace(/\\therefore(?![a-zA-Z])/g, "∴")
      .replace(/\\angle(?![a-zA-Z])/g, "∠")
      .replace(/\\triangle(?![a-zA-Z])/g, "△")
      .replace(/\\perp(?![a-zA-Z])/g, "⊥")
      .replace(/\\parallel(?![a-zA-Z])/g, "∥")
      .replace(/\\(?:overparen|wideparen|overarc|arc)\{([^{}]+)\}/g, "弧$1")
      .replace(/\^\\circ(?![a-zA-Z])/g, "°")
      .replace(/\\circ(?![a-zA-Z])/g, "°");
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

  return pieces.map((p, i) => {
    if (p.t === "formula") {
      const html = renderKatexHtml(p.v, p.display);
      if (html !== null) {
        return <span key={`${keyPrefix}-${i}`} dangerouslySetInnerHTML={{ __html: html }} />;
      }
      return <span key={`${keyPrefix}-${i}`}>{p.v}</span>;
    }
    return <span key={`${keyPrefix}-${i}`}>{p.v}</span>;
  });
}

// MathText：先切分 **加粗**（允许加粗内部包含 $...$ 公式），再各自渲染行内公式，彻底杜绝裸星号
export function MathText({ children }) {
  const text = String(children ?? "");
  if (!text) return <span />;

  const segments = text.split(/(\*\*[^*\n]+?\*\*)/g);
  return (
    <>
      {segments.map((seg, idx) => {
        if (seg.startsWith("**") && seg.endsWith("**") && seg.length > 4) {
          return <strong key={idx}>{renderInlineMath(seg.slice(2, -2), `b${idx}`)}</strong>;
        }
        return <span key={idx}>{renderInlineMath(seg, `t${idx}`)}</span>;
      })}
    </>
  );
}

// 把整段文本先按跨行块级公式切分（$$...$$、\[...\]、裸 \begin{cases/aligned}...），避免 split("\n") 切碎方程组
function splitBlockSegments(raw) {
  const text = String(raw ?? "").replace(/\r\n/g, "\n");
  const BLOCK_RE =
    /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|(\\begin\{(cases|aligned|align\*?|array|gather\*?)\}[\s\S]+?\\end\{\4\})/g;

  const out = [];
  let last = 0;
  let m;
  while ((m = BLOCK_RE.exec(text)) !== null) {
    const formula = (m[1] ?? m[2] ?? m[3] ?? "").trim();
    const isMultiLine = formula.includes("\n");
    // 单行且前面紧挨着同行文字的公式留给行内处理，保持“解得：{...}”在同一行
    const beforeChar = m.index > 0 ? text[m.index - 1] : "\n";
    const afterChar = text[m.index + m[0].length] || "\n";
    const standsOnOwnLines = (beforeChar === "\n" || m.index === 0) && (afterChar === "\n" || m.index + m[0].length === text.length);

    if (!isMultiLine && !standsOnOwnLines) {
      continue;
    }
    if (m.index > last) {
      out.push({ type: "text", content: text.slice(last, m.index) });
    }
    out.push({ type: "mathBlock", content: formula });
    last = m.index + m[0].length;
  }
  if (last < text.length) {
    out.push({ type: "text", content: text.slice(last) });
  }
  return out;
}

// 多行数学对话排版（天然支持多行方程组、标题、分割线与“一步一行”规范解答）
export function MathBlock({ children }) {
  const blocks = splitBlockSegments(children);

  return (
    <div>
      {blocks.map((blk, bIdx) => {
        if (blk.type === "mathBlock") {
          const html = renderKatexHtml(blk.content, true);
          return (
            <div
              key={`mb-${bIdx}`}
              style={{
                margin: "6px 0 8px",
                overflowX: "auto",
                textAlign: "left",
                padding: "2px 0",
              }}
            >
              {html !== null ? (
                <div dangerouslySetInnerHTML={{ __html: html }} />
              ) : (
                <div>{blk.content}</div>
              )}
            </div>
          );
        }

        const lines = blk.content.split("\n");
        return lines.map((rawLine, lIdx) => {
          const trimmed = rawLine.trim();
          const key = `ln-${bIdx}-${lIdx}`;

          // 忽略单独残留的 $$ 或 \[ / \] 行
          if (!trimmed || trimmed === "$$" || trimmed === "\\[" || trimmed === "\\]") {
            // 块开头/结尾因为切分产生的首尾空行不重复占位
            if ((lIdx === 0 && bIdx > 0) || (lIdx === lines.length - 1 && bIdx < blocks.length - 1)) {
              return null;
            }
            return <div key={key} style={{ height: 6 }} />;
          }

          // Markdown 分割线 --- / *** / ___
          if (/^[-*_]{3,}$/.test(trimmed)) {
            return (
              <div
                key={key}
                style={{ borderTop: "1px solid #e6dcc8", margin: "10px 0" }}
              />
            );
          }

          // Markdown 标题 ### 标题
          const headingMatch = trimmed.match(/^#{1,4}\s+(.+)$/);
          if (headingMatch) {
            return (
              <div
                key={key}
                style={{
                  fontWeight: 700,
                  fontSize: 14.5,
                  color: "#2a2218",
                  marginTop: 8,
                  marginBottom: 5,
                  lineHeight: 1.6,
                }}
              >
                <MathText>{headingMatch[1]}</MathText>
              </div>
            );
          }

          // 无序列表项 - / *
          const bulletMatch = trimmed.match(/^[-*•]\s+(.+)$/);
          if (bulletMatch) {
            return (
              <div
                key={key}
                style={{
                  marginBottom: 4,
                  lineHeight: 1.85,
                  paddingLeft: 12,
                  textIndent: -10,
                  wordBreak: "break-word",
                }}
              >
                • <MathText>{bulletMatch[1]}</MathText>
              </div>
            );
          }

          return (
            <div key={key} style={{ marginBottom: 4, lineHeight: 1.85, wordBreak: "break-word" }}>
              <MathText>{rawLine}</MathText>
            </div>
          );
        });
      })}
    </div>
  );
}
