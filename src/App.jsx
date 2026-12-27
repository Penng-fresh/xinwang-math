import { useState, useRef, useEffect, lazy, Suspense } from "react";
import { getSavedTeacherPassword, saveTeacherPassword, clearSavedTeacherPassword } from "./teacherAuth.js";
import { compressImageFile, isLikelyImageFile } from "./utils/compressImage.js";

const MathText = lazy(() => import("./components/MathText.jsx").then((m) => ({ default: m.MathText })));
const TutorView = lazy(() => import("./tutor/TutorView.jsx"));
const TutorInbox = lazy(() => import("./tutor/TutorInbox.jsx"));
const ExamRoster = lazy(() => import("./exam/ExamRoster.jsx"));
const ExamBuilder = lazy(() => import("./exam/ExamBuilder.jsx"));
const ExamParent = lazy(() => import("./exam/ExamParent.jsx"));
const SheetInbox = lazy(() => import("./exam/SheetInbox.jsx"));
const PaperDocx = lazy(() => import("./exam/PaperDocx.jsx"));
const QuadHwStudent = lazy(() => import("./hw/QuadHwStudent.jsx"));
const QuadHwTeacher = lazy(() => import("./hw/QuadHwTeacher.jsx"));
const DailyQuizStudent = lazy(() => import("./daily/DailyQuizStudent.jsx"));
const DailyQuizTeacher = lazy(() => import("./daily/DailyQuizTeacher.jsx"));
const HomeworkHub = lazy(() => import("./hw/HomeworkHub.jsx"));
const HomeworkManager = lazy(() => import("./hw/HomeworkManager.jsx"));
const SheetImageViewer = lazy(() => import("./exam/SheetImageViewer.jsx"));

const PageLoading = () => (
  <div style={{ minHeight: "100vh", background: "#f5f0e8", fontFamily: "-apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei',sans-serif" }}>
    <div style={{ background: "#2a2218", padding: "14px 18px", color: "#f5ebd6" }}>
      <div style={{ fontSize: 10, letterSpacing: 2.5, color: "#a89470", marginBottom: 2 }}>信望数理 · 彭老师</div>
      <div style={{ fontSize: 17, fontWeight: 700 }}>正在加载…</div>
    </div>
    <div style={{ maxWidth: 680, margin: "32px auto", padding: "0 16px", textAlign: "center", color: "#8a7a5a", fontSize: 14 }}>
      页面马上就绪，请稍候…
    </div>
  </div>
);

// 全局样式注入（去掉外网 fonts.loli.net 阻塞请求，直接使用系统清晰中文字体）
const GlobalStyle = () => {
  useEffect(() => {
    const style = document.createElement("style");
    style.innerHTML = `
      * { box-sizing: border-box; margin: 0; padding: 0; }
      html { scroll-behavior: smooth; }
      body { font-family: -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif; }
    `;
    document.head.appendChild(style);
    return () => document.head.removeChild(style);
  }, []);
  return null;
};

// ══════════════════════════════════════════════════
//  主页面组件
// ══════════════════════════════════════════════════

const RESULTS = [
  { name: "李同学", grade: "初三", before: "58分", after: "91分", duration: "4个月", quote: "第一次觉得数学是讲道理的。" },
  { name: "陈同学", grade: "初二", before: "67分", after: "88分", duration: "3个月", quote: "老师会把为什么讲清楚，不只告诉我怎么做。" },
  { name: "王同学", grade: "小六", before: "72分", after: "95分", duration: "5个月", quote: "现在遇到新题也不慌了。" },
];

const PHILOSOPHY = [
  { icon: "◎", title: "概念先行", body: "每道题背后都有它的道理。我先让孩子弄懂概念从哪里来、为什么成立，再讲解题步骤。" },
  { icon: "✕", title: "反对刷题", body: "大量重复练习无法替代真正的理解。一道真正弄懂的例题，远胜二十道机械练习。" },
  { icon: "→", title: "理解即效率", body: "孩子一旦真正理解了概念，掌握新题型的速度会让你吃惊。理解是最高效的学习方式。" },
  { icon: "♡", title: "关注心理", body: "不认同\"你不学有的是人学\"的筛选逻辑。会尽量让孩子在轻松的状态下慢慢建立自信。" },
];

const DEMOS = [
  {
    grade: "初二",
    tag: "初二 · 第七章",
    title: "平行线拐点模型（猪蹄 · 铅笔）",
    desc: "拖动拐点 E 在猪蹄型与铅笔型间自由切换，一键显示过拐点平行线，直观看懂内错角与同旁内角转化。",
    href: "/demos/parallel-inflection.html",
  },
  {
    grade: "初二",
    tag: "初二 · 第16课",
    title: "一次函数动点铅锤法（双解演示）",
    desc: "拖动直线上的动点观察铅锤高上下反转，直观理解面积定值 9 为何必须加绝对值出双解。",
    href: "/demos/linear-plumb-area.html",
  },
  {
    grade: "初一",
    tag: "初一 · 第14课",
    title: "动角进阶交互演示（例3 & 例4）",
    desc: "慢放、步进观察三角板旋转与角平分线联动，定位关键瞬间并理清上下方分类讨论。",
    href: "/demos/moving-angle-14.html",
  },
  {
    grade: "初一",
    tag: "初一 · 第13课",
    title: "双中点与双角平分线",
    desc: "拖动点与射线，直观理解中点距恒定与越过 180° 平角后的平分线翻面跳变。",
    href: "/demos/midpoint-bisector.html",
  },
  {
    grade: "初三",
    tag: "初三 · 第6讲",
    title: "二次函数铅锤法与面积最值",
    desc: "拖动抛物线动点对比顶点与极值位置，直观演示铅锤线段、斜三角形与四边形拆分。",
    href: "/demos/quadratic-plumb-max.html",
  },
];

const FAQS = [
  { q: "适合什么阶段的学生？", a: "主要面向初中生（初一到初三），同时接受小学高年级（四至六年级）的学生。" },
  { q: "小班课一般几个人？", a: "通常3-6人，确保每个孩子都能得到足够的关注。按程度分班，保证同班孩子的基础相近。" },
  { q: "你对学生有什么要求？", a: "只有一条：主观上愿意学。我会负责讲清楚、讲耐心，但如果孩子完全没有学习意愿，我们可能不是最合适的组合。" },
  { q: "会布置大量课后作业吗？", a: "不会。课后练习以精为主，我更看重孩子能否用自己的话解释解题逻辑，而不是完成多少道题。" },
];

function useFadeIn() {
  const ref = useRef(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const obs = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setVisible(true); obs.disconnect(); } }, { threshold: 0.1 });
    obs.observe(el);
    return () => obs.disconnect();
  }, []);
  return [ref, visible];
}

function FadeIn({ children, delay = 0 }) {
  const [ref, visible] = useFadeIn();
  return (
    <div ref={ref} style={{ opacity: visible ? 1 : 0, transform: visible ? "translateY(0)" : "translateY(24px)", transition: `opacity 0.7s ease ${delay}s, transform 0.7s ease ${delay}s` }}>
      {children}
    </div>
  );
}

function HomePage({ onGoTool }) {
  const [openFaq, setOpenFaq] = useState(null);
  const [demoGrade, setDemoGrade] = useState("全部");
  const [scrolled, setScrolled] = useState(false);
  const demoGrades = ["全部", ...Array.from(new Set(DEMOS.map(d => d.grade)))];
  const visibleDemos = demoGrade === "全部" ? DEMOS : DEMOS.filter(d => d.grade === demoGrade);

  useEffect(() => {
    const fn = () => setScrolled(window.scrollY > 40);
    window.addEventListener("scroll", fn);
    return () => window.removeEventListener("scroll", fn);
  }, []);

  const SL = ({ id, children }) => (
    <a href={"#" + id} style={{ fontSize: 12, color: "#8a7a5a", textDecoration: "none", letterSpacing: "0.8px", transition: "color 0.2s", whiteSpace: "nowrap" }}
      onMouseEnter={e => e.target.style.color = "#1a1410"}
      onMouseLeave={e => e.target.style.color = "#8a7a5a"}>{children}</a>
  );

  return (
    <div style={{ fontFamily: "'Noto Sans SC', 'PingFang SC', 'Microsoft YaHei', sans-serif", color: "#1e1a14", background: "#fff" }}>
      {/* Nav */}
      <nav style={{ position: "fixed", top: 0, left: 0, right: 0, zIndex: 100, background: scrolled ? "rgba(252,251,248,0.95)" : "transparent", backdropFilter: scrolled ? "blur(12px)" : "none", borderBottom: scrolled ? "0.5px solid #ede8df" : "none", transition: "all 0.3s", padding: "0 5%", display: "flex", alignItems: "center", justifyContent: "space-between", height: 58, gap: 12 }}>
        <div style={{ fontSize: 15, fontWeight: 500, color: "#1a1410", whiteSpace: "nowrap" }}>信望数理 <span style={{ color: "#c8860a" }}>·</span> 彭老师</div>
        <div style={{ display: "flex", gap: "clamp(12px, 2.4vw, 24px)", alignItems: "center", overflowX: "auto" }}>
          <SL id="理念">理念</SL>
          <SL id="成果">成果</SL>
          <SL id="工具">工具</SL>
          <SL id="课件">动态课件</SL>
          <SL id="常见问题">常见问题</SL>
          <SL id="联系">联系</SL>
        </div>
      </nav>

      {/* Hero */}
      <section style={{ minHeight: "100vh", display: "flex", flexDirection: "column", justifyContent: "center", padding: "120px 8% 80px", background: "#fffdf8", position: "relative", overflow: "hidden" }}>
        <div style={{ position: "absolute", right: "6%", top: "50%", transform: "translateY(-50%)", fontSize: 200, color: "#f0e8d0", fontWeight: 900, lineHeight: 1, userSelect: "none", pointerEvents: "none", fontFamily: "'Noto Serif SC', 'Songti SC', STSong, serif" }}>数</div>
        <div style={{ maxWidth: 600, position: "relative" }}>
          <div style={{ display: "inline-block", fontSize: 11, letterSpacing: "3px", color: "#c8860a", background: "#fef3dc", padding: "4px 14px", borderRadius: 20, marginBottom: 24, fontWeight: 500 }}>初中 · 小学数学 · 小班课</div>
          <h1 style={{ fontSize: "clamp(34px,5vw,54px)", fontWeight: 500, lineHeight: 1.3, color: "#1a1410", margin: "0 0 10px", fontFamily: "'Noto Serif SC', 'Songti SC', STSong, serif" }}>理解先于解题</h1>
          <h1 style={{ fontSize: "clamp(34px,5vw,54px)", fontWeight: 500, lineHeight: 1.3, color: "#c8860a", margin: "0 0 22px", fontFamily: "'Noto Serif SC', 'Songti SC', STSong, serif" }}>思维重于练习</h1>
          <p style={{ fontSize: 16, color: "#6a5a3a", lineHeight: 1.95, margin: "0 0 36px", maxWidth: 460 }}>数学不是做题量的竞赛。<br />当孩子真正读懂一个概念，<br />他面对新题型时的从容，会让你看到不同。</p>
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
            <a href="#联系" style={{ background: "#1a1410", color: "#fef3dc", padding: "13px 30px", borderRadius: 8, fontSize: 14, fontWeight: 500, textDecoration: "none", letterSpacing: "1px" }}>预约体验课</a>
            <button onClick={onGoTool} style={{ background: "transparent", color: "#1a1410", padding: "13px 30px", borderRadius: 8, fontSize: 14, fontWeight: 500, border: "1.5px solid #c8a050", cursor: "pointer", letterSpacing: "1px" }}>试用 AI 作业检查</button>
          </div>
        </div>
        <div style={{ position: "absolute", bottom: 48, left: "8%", right: "8%", display: "flex", gap: 48, borderTop: "0.5px solid #e8dcc8", paddingTop: 28, flexWrap: "wrap" }}>
          {[["3+", "年教学经验"], ["50+", "服务学生"], ["平均↑22分", "中考提分"]].map(([n, l]) => (
            <div key={l}><div style={{ fontSize: 26, fontWeight: 500, color: "#1a1410", fontFamily: "'Noto Serif SC', 'Songti SC', STSong, serif" }}>{n}</div><div style={{ fontSize: 11, color: "#8a7a5a", letterSpacing: "1px", marginTop: 2 }}>{l}</div></div>
          ))}
        </div>
      </section>

      {/* Philosophy */}
      <section id="理念" style={{ padding: "80px 8%", background: "#1a1410" }}>
        <FadeIn>
          <div style={{ fontSize: 10, letterSpacing: "4px", color: "#c8860a", marginBottom: 12, fontWeight: 500 }}>TEACHING PHILOSOPHY</div>
          <div style={{ fontSize: 26, fontWeight: 500, color: "#f5ead0", marginBottom: 40, fontFamily: "'Noto Serif SC', 'Songti SC', STSong, serif" }}>教学理念</div>
        </FadeIn>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(220px,1fr))", gap: 2 }}>
          {PHILOSOPHY.map((p, i) => (
            <FadeIn key={p.title} delay={i * 0.1}>
              <div style={{ padding: "32px 24px", background: i % 2 === 0 ? "#211a12" : "#1e1812", transition: "background 0.2s", cursor: "default" }}
                onMouseEnter={e => e.currentTarget.style.background = "#b87820"}
                onMouseLeave={e => e.currentTarget.style.background = i % 2 === 0 ? "#211a12" : "#1e1812"}>
                <div style={{ fontSize: 22, color: "#c8a050", marginBottom: 14, fontFamily: "monospace" }}>{p.icon}</div>
                <div style={{ fontSize: 15, fontWeight: 500, color: "#f5ead0", marginBottom: 10 }}>{p.title}</div>
                <div style={{ fontSize: 13, color: "#b0a080", lineHeight: 1.85 }}>{p.body}</div>
              </div>
            </FadeIn>
          ))}
        </div>
      </section>

      {/* Results */}
      <section id="成果" style={{ padding: "80px 8%", background: "#fffdf8" }}>
        <FadeIn>
          <div style={{ fontSize: 10, letterSpacing: "4px", color: "#c8860a", marginBottom: 12, fontWeight: 500 }}>STUDENT RESULTS</div>
          <div style={{ fontSize: 26, fontWeight: 500, color: "#1a1410", marginBottom: 40, fontFamily: "'Noto Serif SC', 'Songti SC', STSong, serif" }}>学生成果</div>
        </FadeIn>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(240px,1fr))", gap: 16, marginBottom: 20 }}>
          {RESULTS.map((r, i) => (
            <FadeIn key={r.name} delay={i * 0.1}>
              <div style={{ border: "0.5px solid #ede8df", borderRadius: 12, padding: "24px 20px", background: "#fff", position: "relative", overflow: "hidden" }}>
                <div style={{ position: "absolute", top: 0, left: 0, right: 0, height: 3, background: "linear-gradient(90deg,#c8a050,#e8c870)" }} />
                <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 14, alignItems: "flex-start" }}>
                  <div><div style={{ fontSize: 14, fontWeight: 500, color: "#1a1410" }}>{r.name}</div><div style={{ fontSize: 11, color: "#8a7a5a", marginTop: 2 }}>{r.grade} · {r.duration}</div></div>
                  <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
                    <span style={{ fontSize: 11, color: "#8a7a5a" }}>{r.before}</span>
                    <span style={{ color: "#c8a050" }}>→</span>
                    <span style={{ fontSize: 18, fontWeight: 500, color: "#2a7a2a", fontFamily: "monospace" }}>{r.after}</span>
                  </div>
                </div>
                <div style={{ fontSize: 13, color: "#4a3a20", lineHeight: 1.8, fontStyle: "italic", borderLeft: "2px solid #e8c870", paddingLeft: 12 }}>"{r.quote}"</div>
              </div>
            </FadeIn>
          ))}
        </div>
        <div style={{ background: "#fef3dc", borderRadius: 10, padding: "16px 22px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 14, border: "0.5px solid #f0d880", flexWrap: "wrap" }}>
          <p style={{ fontSize: 12, color: "#7a5a20", lineHeight: 1.7, margin: 0 }}>以上数据来自真实学生，成绩提升因人而异。我不做夸大承诺，但会尽全力帮助每一个愿意学习的孩子。</p>
          <a href="#联系" style={{ background: "#1a1410", color: "#fef3dc", padding: "10px 20px", borderRadius: 6, fontSize: 12, fontWeight: 500, textDecoration: "none", whiteSpace: "nowrap" }}>预约体验课</a>
        </div>
      </section>

      {/* Tool */}
      <section id="工具" style={{ padding: "80px 8%", background: "#f0ebe0" }}>
        <FadeIn>
          <div style={{ fontSize: 10, letterSpacing: "4px", color: "#c8860a", marginBottom: 12, fontWeight: 500 }}>AI TOOL</div>
          <div style={{ fontSize: 26, fontWeight: 500, color: "#1a1410", marginBottom: 14, fontFamily: "'Noto Serif SC', 'Songti SC', STSong, serif" }}>AI 作业检查工具</div>
          <p style={{ fontSize: 14, color: "#6a5a3a", lineHeight: 1.85, maxWidth: 520, marginBottom: 28 }}>家长拍一张作业照片，AI 自动识别解题步骤，检测跳步、符号错误，并解释原因——不只告诉孩子"错了"，更告诉他"为什么错"。</p>
        </FadeIn>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(160px,1fr))", gap: 12, marginBottom: 20 }}>
          {[["📷", "拍照上传", "家长直接用手机拍，无需下载app"], ["🔍", "AI识别", "自动识别手写，逐行分析步骤"], ["📋", "解释原因", "不只说错了，还解释为什么"], ["📡", "同步后台", "彭老师实时看到所有批改记录"]].map(([icon, title, desc]) => (
            <div key={title} style={{ background: "#fff", borderRadius: 10, padding: "18px 16px", border: "0.5px solid #e0d4c0" }}>
              <div style={{ fontSize: 20, marginBottom: 8 }}>{icon}</div>
              <div style={{ fontSize: 13, fontWeight: 500, color: "#1a1410", marginBottom: 4 }}>{title}</div>
              <div style={{ fontSize: 11, color: "#8a7a5a", lineHeight: 1.7 }}>{desc}</div>
            </div>
          ))}
        </div>
        <div style={{ background: "#1a1410", borderRadius: 12, padding: "26px 30px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 20, flexWrap: "wrap" }}>
          <div>
            <div style={{ fontSize: 15, fontWeight: 500, color: "#fef3dc", marginBottom: 5 }}>现在就可以试用</div>
            <div style={{ fontSize: 12, color: "#a08040", lineHeight: 1.7 }}>无需下载，手机浏览器直接使用<br />支持一元一次方程、因式分解等多种题型</div>
          </div>
          <button onClick={onGoTool} style={{ background: "#c8a050", color: "#1a1410", padding: "13px 28px", borderRadius: 6, fontSize: 13, fontWeight: 500, border: "none", cursor: "pointer", whiteSpace: "nowrap" }}>立即体验 →</button>
        </div>
      </section>

      {/* Demos */}
      <section id="课件" style={{ padding: "80px 8%", background: "#fffdf8" }}>
        <FadeIn>
          <div style={{ fontSize: 10, letterSpacing: "4px", color: "#c8860a", marginBottom: 12, fontWeight: 500 }}>INTERACTIVE DEMOS</div>
          <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: 16, flexWrap: "wrap", marginBottom: 14 }}>
            <div style={{ fontSize: 26, fontWeight: 500, color: "#1a1410", fontFamily: "'Noto Serif SC', 'Songti SC', STSong, serif" }}>动态交互课件</div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              {demoGrades.map(g => (
                <button key={g} type="button" onClick={() => setDemoGrade(g)} style={{ padding: "6px 14px", borderRadius: 20, fontSize: 12, fontWeight: 500, cursor: "pointer", border: demoGrade === g ? "1px solid #1a1410" : "1px solid #e0d4c0", background: demoGrade === g ? "#1a1410" : "#fff", color: demoGrade === g ? "#fef3dc" : "#6a5a3a", transition: "all 0.2s", fontFamily: "inherit" }}>
                  {g}
                </button>
              ))}
            </div>
          </div>
          <p style={{ fontSize: 14, color: "#6a5a3a", lineHeight: 1.85, maxWidth: 540, marginBottom: 28 }}>把课堂上难靠想象的动角、动点与函数最值做成可拖动演示，手机和电脑打开即用，课后随时反复回看。</p>
        </FadeIn>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(250px,1fr))", gap: 16, marginBottom: 18 }}>
          {visibleDemos.map((d, i) => (
            <FadeIn key={d.href} delay={i * 0.08}>
              <div style={{ border: "0.5px solid #e6decb", borderRadius: 12, padding: "22px 20px", background: "#fff", position: "relative", overflow: "hidden", display: "flex", flexDirection: "column", justifyContent: "space-between", height: "100%", gap: 16 }}>
                <div style={{ position: "absolute", top: 0, left: 0, right: 0, height: 3, background: "linear-gradient(90deg,#c8a050,#e8c870)" }} />
                <div>
                  <div style={{ display: "inline-block", fontSize: 11, color: "#9a6608", background: "#fef3dc", padding: "3px 10px", borderRadius: 12, marginBottom: 12, fontWeight: 500 }}>{d.tag}</div>
                  <div style={{ fontSize: 16, fontWeight: 600, color: "#1a1410", marginBottom: 8, lineHeight: 1.45 }}>{d.title}</div>
                  <div style={{ fontSize: 13, color: "#6a5a3a", lineHeight: 1.8 }}>{d.desc}</div>
                </div>
                <div>
                  <a href={d.href} style={{ display: "inline-block", background: "#1a1410", color: "#fef3dc", padding: "9px 18px", borderRadius: 7, fontSize: 12.5, fontWeight: 500, textDecoration: "none", letterSpacing: "0.5px" }}>打开交互演示 →</a>
                </div>
              </div>
            </FadeIn>
          ))}
        </div>
        <div style={{ fontSize: 12, color: "#8a7a5a", lineHeight: 1.7 }}>💡 提示：如在微信内遇到「青少年模式」拦截无法打开，可点右上角「在浏览器打开」或换用家长手机查看。</div>
      </section>

      {/* FAQ */}
      <section id="常见问题" style={{ padding: "80px 8%", background: "#f5f0e6" }}>
        <FadeIn>
          <div style={{ fontSize: 10, letterSpacing: "4px", color: "#c8860a", marginBottom: 12, fontWeight: 500 }}>FAQ</div>
          <div style={{ fontSize: 26, fontWeight: 500, color: "#1a1410", marginBottom: 36, fontFamily: "'Noto Serif SC', 'Songti SC', STSong, serif" }}>常见问题</div>
        </FadeIn>
        <div style={{ maxWidth: 640 }}>
          {FAQS.map((faq, i) => (
            <div key={i} style={{ borderBottom: "0.5px solid #ede8df" }}>
              <button onClick={() => setOpenFaq(openFaq === i ? null : i)} style={{ width: "100%", textAlign: "left", background: "none", border: "none", padding: "18px 0", cursor: "pointer", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
                <span style={{ fontSize: 14, fontWeight: 500, color: "#1a1410", lineHeight: 1.5 }}>{faq.q}</span>
                <span style={{ fontSize: 18, color: "#c8a050", flexShrink: 0, transform: openFaq === i ? "rotate(45deg)" : "rotate(0)", transition: "transform 0.2s" }}>+</span>
              </button>
              <div style={{ maxHeight: openFaq === i ? 200 : 0, overflow: "hidden", transition: "max-height 0.3s ease" }}>
                <div style={{ fontSize: 13, color: "#5a4a30", lineHeight: 1.9, paddingBottom: 18 }}>{faq.a}</div>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Contact */}
      <section id="联系" style={{ padding: "80px 8%", background: "#1a1410" }}>
        <div style={{ maxWidth: 560 }}>
          <FadeIn>
            <div style={{ fontSize: 10, letterSpacing: "4px", color: "#c8860a", marginBottom: 12, fontWeight: 500 }}>CONTACT</div>
            <div style={{ fontSize: 26, fontWeight: 500, color: "#f5ead0", marginBottom: 16, fontFamily: "'Noto Serif SC', 'Songti SC', STSong, serif" }}>预约体验课</div>
            <p style={{ fontSize: 14, color: "#b0a080", lineHeight: 1.9, marginBottom: 32 }}>第一次课为体验课，先聊聊孩子目前的情况和困惑，看看是否合适一起合作。没有任何压力。</p>
          </FadeIn>
          <div style={{ display: "flex", flexDirection: "column", gap: 10, maxWidth: 460 }}>
            {[["💬", "微信", "请扫描下方二维码联系"], ["🖥", "授课方式", "线上（腾讯会议 / 钉钉）"], ["✓", "收费方式", "体验课后再决定是否继续，无需预付"]].map(([icon, label, val]) => (
              <div key={label} style={{ display: "flex", alignItems: "flex-start", gap: 14, background: "#211a12", borderRadius: 10, padding: "14px 18px" }}>
                <span style={{ fontSize: 17, color: "#c8a050" }}>{icon}</span>
                <div><div style={{ fontSize: 10, letterSpacing: "2px", color: "#a09070", marginBottom: 2 }}>{label}</div><div style={{ fontSize: 14, color: "#f0e4cc" }}>{val}</div></div>
              </div>
            ))}
          </div>
          <div style={{ marginTop: 24, width: 110, height: 110, background: "#2a2218", borderRadius: 12, display: "flex", alignItems: "center", justifyContent: "center", flexDirection: "column", gap: 6, border: "0.5px solid #3a3020" }}>
            <span style={{ fontSize: 26, color: "#6a5a40" }}>▦</span>
            <div style={{ fontSize: 10, color: "#6a5a40", textAlign: "center", lineHeight: 1.5 }}>微信二维码<br />（替换此处）</div>
          </div>
        </div>
      </section>

      <footer style={{ background: "#110e08", padding: "18px 8%", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <div style={{ fontSize: 13, fontWeight: 500, color: "#8a7a5a" }}>信望数理 <span style={{ color: "#c8860a" }}>·</span> 彭老师</div>
        <div style={{ fontSize: 11, color: "#3a2a18" }}>专注初中 · 小学数学小班课辅导</div>
      </footer>
    </div>
  );
}

// ══════════════════════════════════════════════════
//  作业批改工具组件
// ══════════════════════════════════════════════════

const PROBLEM_TYPES = {
  "一元一次方程":   { steps: ["去分母","去括号","移项","合并同类项","系数化为1"], color: "#4080e0" },
  "一元二次方程":   { steps: ["整理标准形式","选择解法","求解","检验"], color: "#e04060" },
  "二元一次方程组": { steps: ["标注方程","消元","求解","代入验证"], color: "#c04080" },
  "因式分解":       { steps: ["提公因式","套用公式/十字相乘","验证"], color: "#c8860a" },
  "整式运算":       { steps: ["去括号","套乘法公式","合并同类项"], color: "#e08020" },
  "分式化简":       { steps: ["分解分子","分解分母","约分"], color: "#40a860" },
  "分式方程":       { steps: ["找最简公分母","去分母","解方程","验根"], color: "#9040c8" },
  "不等式":         { steps: ["去分母/去括号","移项","合并","系数化为1","数轴表示"], color: "#20a0c0" },
  "根式化简":       { steps: ["提完全平方数","化简","有理化分母"], color: "#60a030" },
  "实数运算":       { steps: ["处理绝对值/乘方/开方","按顺序计算"], color: "#8060c0" },
  "有理数运算":     { steps: ["化简符号","移项归类(带符号搬家)","分组口算","写出结果"], color: "#ff6b9d" },
  "有理数加减法":   { steps: ["化简符号","移项归类(带符号搬家)","分组口算","写出结果"], color: "#ff6b9d" },
  "有理数乘除法":   { steps: ["定符号","除法转乘法","约分","计算结果"], color: "#3a8ac0" },
  "有理数乘方混合": { steps: ["算乘方","除法转乘法","定符号","约分","计算结果"], color: "#7a5ac0" },
  "有理数乘方混合运算": { steps: ["算乘方","除法转乘法","定符号","约分","计算结果"], color: "#7a5ac0" },
  "混合运算":       { steps: ["划分模块","模块内定号/化简","提取公因数(可选)","模块相加减"], color: "#f2795c" },
  "其他计算题":     { steps: [], color: "#8a7a5a" }
};

const ISSUE_COLORS = { "移项符号错误":"#ff4d6d","跳步":"#ff9a3c","计算错误":"#c77dff","去括号错误":"#e05080","去括号漏乘":"#ff6b35","漏提公因式":"#ff6b35","分解不彻底":"#e8a030","漏验根":"#9040c8","约分错误":"#40a860","漏解":"#e04060","符号错误":"#ff4d6d","乘法公式错误":"#c8860a","不等号方向错误":"#20a0c0","漏验证":"#c04080","去分母漏乘":"#ff6b35","增根未舍去":"#9040c8","约项错误":"#e05080","运算顺序错误":"#8060c0","绝对值错误":"#8060c0","负数乘方错误":"#8060c0","漏负号":"#ff4d6d","去括号变号错误":"#e05080","乘方括号错误":"#c8860a","负号个数错误":"#ff6b9d","预处理不彻底":"#e8a030","除法转乘法错误":"#3a8ac0","倒数错误":"#e8a030","除法未取倒数":"#3a8ac0","连等号错误":"#d05020","小数化整数错误":"#d07020","系数化为1错误":"#e05050" };
const ISSUE_ICONS  = { "移项符号错误":"±","跳步":"⤵","计算错误":"✗","去括号错误":"()","去括号漏乘":"×()","漏提公因式":"∑","分解不彻底":"◑","漏验根":"✓?","约分错误":"÷","漏解":"②","符号错误":"±","乘法公式错误":"□","不等号方向错误":"≷","漏验证":"?","去分母漏乘":"×","增根未舍去":"⊗","约项错误":"÷","运算顺序错误":"①","绝对值错误":"|x|","负数乘方错误":"²","漏负号":"±","去括号变号错误":"()","乘方括号错误":"²","负号个数错误":"±±","预处理不彻底":"⇢","除法转乘法错误":"÷→×","倒数错误":"1/x","除法未取倒数":"÷→×","连等号错误":"==","小数化整数错误":"0.x","系数化为1错误":"÷a" };
// 题型查表容错：AI 偶尔会多写"运算"两字、或多带一个空格，
// 严格查表会掉进"其他计算题"（步骤条就变空了），所以先做一次归一化再查。
const normalizeType = (s) => String(s || "").trim().replace(/\s+/g, "").replace(/运算$/, "");
function getTypeInfo(rawType) {
  if (PROBLEM_TYPES[rawType]) return PROBLEM_TYPES[rawType];
  const n = normalizeType(rawType);
  const hit = Object.keys(PROBLEM_TYPES).find((k) => normalizeType(k) === n);
  return (hit && PROBLEM_TYPES[hit]) || PROBLEM_TYPES["其他计算题"];
}

const issueColor = (t) => ISSUE_COLORS[t] || "#74c0fc";
const issueIcon  = (t) => ISSUE_ICONS[t]  || "!";

// 提示词统一定义在服务端 api/grade.js，避免前端冗余传输并杜绝两端分叉口径。

// 提交记录（作业照片、批改结果）现在统一存到云端数据库，由 /api/submissions.js 负责，
// 这样彭老师在教师后台任何设备上都能看到所有家长提交的记录，不再只存在各自手机本地。

// 这里只保留一个纯本地的小工具：记住"这台设备最近用过的学生姓名"，
// 方便同一个孩子反复用同一台手机拍照时，不用每次重新打字。
const RECENT_NAMES_KEY = "recent_student_names";
const getRecentNames = () => { try { const v = localStorage.getItem(RECENT_NAMES_KEY); return v ? JSON.parse(v) : []; } catch { return []; } };
const addRecentName = (name) => { if (!name) return; try { let list = getRecentNames().filter(n => n !== name); list.unshift(name); if (list.length > 5) list = list.slice(0, 5); localStorage.setItem(RECENT_NAMES_KEY, JSON.stringify(list)); } catch (_) {} };

function compressImage(file) {
  return compressImageFile(file, { maxSide: 900, quality: 0.85 });
}

function parseResult(raw) {
  const s = raw.indexOf("{"), e = raw.lastIndexOf("}");
  if (s === -1 || e === -1) throw new Error("AI未按格式返回结果，原始内容：" + raw.slice(0, 200));
  const js = raw.slice(s, e + 1);
  try { return JSON.parse(js.replace(/[\x00-\x1F\x7F]/g, c => c==="\n"?"\\n":c==="\r"?"\\r":c==="\t"?"\\t":"")); } catch (_) {}
  try {
    let out = "", inStr = false, esc = false;
    for (let i = 0; i < js.length; i++) {
      const c = js[i], code = c.charCodeAt(0);
      if (esc) { out += c; esc = false; continue; }
      if (c === "\\" && inStr) { esc = true; out += c; continue; }
      if (c === '"') {
        if (!inStr) { inStr = true; out += c; continue; }
        let j = i + 1;
        while (j < js.length && " \t\n\r".includes(js[j])) j++;
        const nx = js[j];
        if (nx === ":" || nx === "," || nx === "}" || nx === "]" || j >= js.length) { inStr = false; out += c; }
        else { out += '\\"'; }
        continue;
      }
      if (inStr && code < 32) { if (code===10){out+="\\n";continue;} if (code===13){out+="\\r";continue;} if (code===9){out+="\\t";continue;} continue; }
      out += c;
    }
    return JSON.parse(out);
  } catch (_) {}
  const gStr = (key) => { const m = raw.match(new RegExp('"'+key+'"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"')); return m?m[1]:""; };
  const gNum = (key) => { const m = raw.match(new RegExp('"'+key+'"\\s*:\\s*(\\d+)')); return m?parseInt(m[1]):0; };
  const gArr = (key) => { const m = raw.match(new RegExp('"'+key+'"\\s*:\\s*\\[([\\s\\S]*?)\\]')); if(!m)return[]; const items=[],re=/"((?:[^"\\\\]|\\\\.)*)"/g; let hit; while((hit=re.exec(m[1]))!==null)items.push(hit[1]); return items; };
  const result = { problem_type:gStr("problem_type"), transcription:gArr("transcription"), overall:gStr("overall")||"有问题", score:gNum("score"), steps_detected:gArr("steps_detected"), skipped_steps:gArr("skipped_steps"), issues:[], praise:gStr("praise"), summary:gStr("summary")||"解析完成。" };
  if (result.problem_type||result.transcription.length>0) return [result];
  throw new Error("AI未按格式返回结果，原始内容：" + raw.slice(0, 200));
}

function parseMultiResult(raw) {
  let parsed;
  try { parsed = parseResult(raw); } catch(e) { throw e; }
  if (parsed && parsed.problems && Array.isArray(parsed.problems)) return parsed.problems;
  if (Array.isArray(parsed)) return parsed;
  return [parsed];
}

function fmtTime(ts) {
  const d = new Date(ts);
  return (d.getMonth()+1)+"/"+d.getDate()+" "+String(d.getHours()).padStart(2,"0")+":"+String(d.getMinutes()).padStart(2,"0");
}

function IssueCard({ issue, defaultReveal = false }) {
  const [revealed, setRevealed] = useState(!!defaultReveal);
  useEffect(() => { setRevealed(!!defaultReveal); }, [issue, defaultReveal]);
  return (
    <div style={{background:"#fff",borderRadius:12,padding:"14px 16px",marginBottom:8,border:"1px solid "+issueColor(issue.type)+"40",borderLeft:"4px solid "+issueColor(issue.type),boxShadow:"0 2px 6px rgba(0,0,0,0.05)"}}>
      <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:8}}>
        <span style={{background:issueColor(issue.type),color:"#fff",padding:"3px 10px",borderRadius:12,fontSize:11,fontWeight:700}}>{issueIcon(issue.type)} {issue.type}</span>
        <span style={{color:"#a08060",fontSize:11}}>第 {issue.line} 行</span>
      </div>
      {issue.content&&<div style={{background:"#f5f0e8",borderRadius:7,padding:"7px 10px",fontSize:14,color:"#3a2a10",marginBottom:8,border:"1px solid #e0d0b0"}}><MathText>{issue.content}</MathText></div>}
      <div style={{fontSize:13,color:"#4a3a20",marginBottom:issue.suggestion?8:0,lineHeight:1.75}}><MathText>{issue.description}</MathText></div>
      {issue.suggestion&&(
        revealed ? (
          <div style={{fontSize:12,color:"#3a7a3a",fontWeight:600,background:"#eaf5ea",padding:"8px 10px",borderRadius:6,display:"flex",alignItems:"flex-start",justifyContent:"space-between",gap:8}}>
            <div style={{flex:1,lineHeight:1.7}}>✓ 规范写法：<MathText>{issue.suggestion}</MathText></div>
            {!defaultReveal&&(
              <button type="button" onClick={()=>setRevealed(false)} style={{background:"transparent",border:"none",color:"#6a8a6a",fontSize:11,cursor:"pointer",padding:"2px 4px",whiteSpace:"nowrap",fontFamily:"inherit"}}>收起</button>
            )}
          </div>
        ) : (
          <button type="button" onClick={()=>setRevealed(true)} style={{width:"100%",textAlign:"left",background:"#f7f2e6",border:"1px dashed #c8b080",borderRadius:7,padding:"8px 11px",fontSize:12,color:"#7a5c28",fontWeight:600,cursor:"pointer",fontFamily:"inherit"}}>
            👁 先自己想一想，点这里核对规范写法
          </button>
        )
      )}
    </div>
  );
}

function ResultPanel({ result, defaultRevealSuggestion = false }) {
  const typeInfo = getTypeInfo(result.problem_type);
  const baseSteps = typeInfo.steps.length > 0 ? typeInfo.steps : ["解题步骤"];
  const hasDecimalStep = result.problem_type === "一元一次方程" && (
    (result.steps_detected && result.steps_detected.some(s => String(s).includes("化小数分母"))) ||
    (result.skipped_steps && result.skipped_steps.some(s => String(s).includes("化小数分母")))
  );
  const stepsToShow = hasDecimalStep ? ["化小数分母为整数", ...baseSteps] : baseSteps;
  return (
    <div>
      {result.problem_type && (
        <div style={{display:"inline-flex",alignItems:"center",gap:6,background:typeInfo.color+"18",border:"1px solid "+typeInfo.color+"40",borderRadius:20,padding:"4px 12px",marginBottom:12}}>
          <div style={{width:7,height:7,borderRadius:"50%",background:typeInfo.color}}/><span style={{fontSize:12,color:typeInfo.color,fontWeight:600}}>{result.problem_type}</span>
        </div>
      )}
      <div style={{background:result.overall==="正确"?"#e8f5e8":"#fdf0e0",border:"2px solid "+(result.overall==="正确"?"#60c060":"#e8a030"),borderRadius:14,padding:"16px 18px",display:"flex",alignItems:"flex-start",gap:14,marginBottom:14}}>
        <div style={{width:44,height:44,borderRadius:12,background:result.overall==="正确"?"#3a8a3a":"#d07020",color:"#fff",fontSize:24,fontWeight:800,display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0,marginTop:2}}>{result.overall==="正确"?"✓":"✗"}</div>
        <div style={{flex:1,minWidth:0}}>
          <div style={{fontSize:16,fontWeight:700,color:result.overall==="正确"?"#3a8a3a":"#c06020",marginBottom:4}}>{result.overall==="正确"?"过程规范，无误":"发现 "+(result.issues?.length||0)+" 处不规范 / 错误"}</div>
          <div style={{fontSize:13,color:"#5a4a30",lineHeight:1.7}}><MathText>{result.summary}</MathText></div>
        </div>
      </div>
      <div style={{fontSize:11,color:"#a08060",lineHeight:1.6,marginBottom:14,padding:"0 2px"}}>💡 以上为 AI 自动批改结果，仅供参考，不代表最终标准答案。如发现批改与实际不符，欢迎随时联系彭老师核实。</div>
      {result.transcription&&result.transcription.length>0&&(
        <div style={{background:"#faf6ee",border:"1px solid #d8c8a0",borderRadius:12,padding:"14px 18px",marginBottom:12}}>
          <div style={{fontSize:10,letterSpacing:3,color:"#8a7a5a",marginBottom:10}}>识别内容</div>
          {result.transcription.map((line,i)=>{
            const issue=result.issues&&result.issues.find(x=>x.line===i+1);
            return(<div key={i} style={{display:"flex",alignItems:"flex-start",gap:8,padding:"5px 8px",borderRadius:6,marginBottom:3,background:issue?issueColor(issue.type)+"18":"transparent",borderLeft:"3px solid "+(issue?issueColor(issue.type):"transparent")}}>
              <span style={{fontSize:10,color:"#a08060",fontFamily:"monospace",minWidth:18,paddingTop:2}}>{i+1}</span>
              <span style={{fontSize:14,flex:1}}><MathText>{line}</MathText></span>
              {issue&&<span style={{fontSize:10,background:issueColor(issue.type),color:"#fff",padding:"2px 7px",borderRadius:10,whiteSpace:"nowrap"}}>{issueIcon(issue.type)} {issue.type}</span>}
            </div>);
          })}
        </div>
      )}
      <div style={{background:"#faf6ee",border:"1px solid #d8c8a0",borderRadius:12,padding:"14px 18px",marginBottom:12}}>
        <div style={{fontSize:10,letterSpacing:3,color:"#8a7a5a",marginBottom:10}}>步骤完整性</div>
        <div style={{display:"flex",gap:7,flexWrap:"wrap"}}>
          {stepsToShow.map((step,i)=>{
            const detected=result.steps_detected&&result.steps_detected.some(s=>s.includes(step));
            const skipped=result.skipped_steps&&result.skipped_steps.some(s=>s.includes(step));
            return(<div key={i} style={{padding:"6px 14px",borderRadius:20,fontSize:12,fontWeight:600,background:skipped?"#ffe0e0":detected?"#e0f5e0":"#f0ebe0",color:skipped?"#c03030":detected?"#3a8a3a":"#8a7a5a",border:"1px solid "+(skipped?"#f0a0a0":detected?"#80c080":"#c8b898")}}>{skipped?"✗":detected?"✓":"—"} {step}</div>);
          })}
        </div>
      </div>
      {result.issues&&result.issues.length>0&&(
        <div style={{marginBottom:12}}>
          <div style={{fontSize:10,letterSpacing:3,color:"#8a7a5a",marginBottom:10}}>错误详情</div>
          {result.issues.map((issue,i)=>(
            <IssueCard key={i+"-"+(issue.line||0)+"-"+(issue.type||"")} issue={issue} defaultReveal={defaultRevealSuggestion}/>
          ))}
        </div>
      )}
      {result.praise&&<div style={{background:"#e8f5e8",border:"1px solid #a0d0a0",borderRadius:12,padding:"12px 16px",fontSize:13,color:"#3a6a3a",lineHeight:1.7}}>💬 <MathText>{result.praise}</MathText></div>}
    </div>
  );
}

function ParentView({ onGoExam, onSwitchTutor, onSwitchDemos }) {
  const [image,setImage]=useState(null);
  const [preview,setPreview]=useState(null);
  const [studentName,setStudentName]=useState("");
  const [result,setResult]=useState(null);
  const [redirectInfo,setRedirectInfo]=useState(null);
  const [loading,setLoading]=useState(false);
  const [loadingMsg,setLoadingMsg]=useState("");
  const [loadingSec,setLoadingSec]=useState(0);
  const [error,setError]=useState("");
  const [saved,setSaved]=useState(false);
  const [dragOver,setDragOver]=useState(false);
  const [showTips,setShowTips]=useState(false);
  const [recentNames,setRecentNames]=useState([]);
  const fileRef=useRef(null);
  const camRef=useRef(null);
  const msgs=["正在识别手写内容...","逐行分析解题步骤...","检查符号处理...","核查跳步情况...","AI正在仔细批改，请耐心等待..."];

  useEffect(()=>{ const list=getRecentNames(); setRecentNames(list); if(list[0])setStudentName(list[0]); },[]);

  const processFile=async(file)=>{ if(!isLikelyImageFile(file)){setError("请上传图片文件");return;} setError("正在压缩图片..."); try{const c=await compressImage(file);setImage({data:c.data,mediaType:c.mediaType});setPreview(c.preview);setResult(null);setRedirectInfo(null);setSaved(false);setError(c.isLandscape?"⚠️ 检测到这张照片是横着拍的，文字会变成竖排，AI容易看错数字。建议删除重拍：手机竖直拿、文字方向跟平时写字一样。":"");}catch(e){setError("图片处理失败："+e.message);} };

  const handleCheck=async()=>{ if(!image){setError("请先上传照片");return;} if(!studentName.trim()){setError("请先填写学生姓名（填一次后手机会自动记住，方便彭老师查看）");return;} setError("");setLoading(true);setResult(null);setRedirectInfo(null);setSaved(false); setLoadingSec(0);
    let idx=0;setLoadingMsg(msgs[0]);
    const msgTimer=setInterval(()=>{idx=Math.min(idx+1,msgs.length-1);setLoadingMsg(msgs[idx]);},6000); // 前4条按6秒推进，到第5条后停住循环重复同一句，不再快速轮播造成"卡住"的错觉
    const secTimer=setInterval(()=>{setLoadingSec(s=>s+1);},1000);
    try{
      const res=await fetch("/api/grade",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({imageData:image.data,mediaType:image.mediaType,userPrompt:"请识别图片中学生的计算题解题过程，判断题型，检查错误，只返回JSON。"})});
      if(!res.ok){const d=await res.json().catch(()=>({}));const dbg=d?.debugRaw?("\n[调试信息]"+d.debugRaw):"";throw new Error("批改服务出错："+(d?.error||res.statusText)+dbg);}
      const data=await res.json();
      if(data.error){throw new Error(data.error);} // 状态码200但业务上仍算失败的情况（如"检测到多道题目"提示）也要在这里被捕获
      if(data.redirectToTutor){
        if(studentName.trim())addRecentName(studentName.trim());
        setRedirectInfo({
          reason: data.redirectReason || "这张照片看起来不是纯计算或解方程的手写过程，改用「拍照讲题」会更准确。",
          suggestedNote: data.suggestedNote || "",
        });
        return;
      }
      const text=data.text||"";
      const problems=parseMultiResult(text);
      setResult(problems);
      if(data.warning){setError(data.warning);} // 非阻断性提示（如输出可能被截断），批改结果仍正常展示在下方
      const id=Date.now().toString();
      const totalIssues=problems.reduce((n,p)=>n+(p.issues||[]).length,0);
      const avgScore=Math.round(problems.reduce((n,p)=>n+(p.score||0),0)/problems.length);
      const types=problems.map(p=>p.problem_type).filter(Boolean).join("、");
      const finalName=studentName.trim()||"未填写姓名";
      const submission={id,timestamp:Date.now(),studentName:finalName,score:avgScore,overall:problems.some(p=>p.overall!=="正确")?"有问题":"正确",issueCount:totalIssues,problemCount:problems.length,problemTypes:types,problems,thumbnail:preview};
      const saveRes=await fetch("/api/submissions",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({submission})});
      if(!saveRes.ok){const d=await saveRes.json().catch(()=>({}));throw new Error("批改结果同步到后台失败："+(d?.error||saveRes.statusText)+"（批改结果仍会显示在下方，但可能未存入教师后台，请稍后重试或联系彭老师）");}
      if(studentName.trim())addRecentName(studentName.trim());
      setSaved(true);
    }catch(e){
      const isNetworkError = /Load failed|Failed to fetch|NetworkError|network error/i.test(e.message||"");
      setError(isNetworkError ? "网络连接中断了，可能是等待批改的时间太长、或者当时网络信号不稳定导致的（不是这道题本身有问题）。建议检查一下网络（换成WiFi更稳），然后重新点一次批改。" : e.message);
    }finally{clearInterval(msgTimer);clearInterval(secTimer);setLoading(false);}
  };

  const reset=()=>{setPreview(null);setImage(null);setResult(null);setRedirectInfo(null);setSaved(false);setError("");};

  const handleRedirectToTutor=()=>{
    if(!onSwitchTutor||!image||!preview)return;
    onSwitchTutor({
      image,
      preview,
      studentName: studentName.trim(),
      note: (redirectInfo&&redirectInfo.suggestedNote)||"",
      fromRedirect: true,
    });
  };

  const handleFollowUpInTutor=()=>{
    if(!onSwitchTutor||!image||!preview)return;
    const issueSummary=(Array.isArray(result)?result:[])
      .flatMap((p,idx)=>(p.issues||[]).map(iss=>`${result.length>1?`第${idx+1}题`:""}第${iss.line}行${iss.type}`))
      .slice(0,3)
      .join("、");
    const noteText=issueSummary
      ? `刚才计算查错指出：${issueSummary}。这一步我没看懂怎么改才规范，请一步步讲一下。`
      : "刚才做了计算查错，想再确认一下规范写法和思路，请一步步讲一下。";
    onSwitchTutor({ image, preview, studentName: studentName.trim(), note: noteText.slice(0, 260) });
  };

  return(
    <div style={{minHeight:"100vh",background:"#f5f0e8",fontFamily:"'Noto Sans SC','PingFang SC',sans-serif"}}>
      <div style={{background:"#2a2218",padding:"14px 20px",display:"flex",alignItems:"center",justifyContent:"space-between"}}>
        <div>
          <div style={{fontSize:10,letterSpacing:3,color:"#6a5a3a",marginBottom:2}}>信望数理 · 彭老师</div>
          <div style={{fontSize:18,fontWeight:700,color:"#f0e8d0"}}>纯计算与解方程查错</div>
        </div>
        {onGoExam&&<button onClick={onGoExam} style={{background:"transparent",border:"1px solid rgba(240,232,208,0.25)",color:"#d0c0a0",borderRadius:16,padding:"6px 14px",fontSize:12,cursor:"pointer",fontFamily:"inherit"}}>考试答题卡上传 ›</button>}
      </div>
      <div style={{padding:"16px 16px 20px",maxWidth:680,margin:"0 auto"}}>
        {onSwitchTutor&&(
          <div style={{display:"grid",gridTemplateColumns:"repeat(3,1fr)",gap:6,background:"#ece4d4",padding:4,borderRadius:12,marginBottom:14}}>
            <button onClick={()=>onSwitchTutor()} style={{background:"transparent",color:"#6a5a3a",border:"none",borderRadius:9,padding:"9px 4px",fontSize:13,fontWeight:500,cursor:"pointer",fontFamily:"inherit",whiteSpace:"nowrap"}}>💡 拍照讲题</button>
            <button style={{background:"#2a2218",color:"#f0e8d0",border:"none",borderRadius:9,padding:"9px 4px",fontSize:13,fontWeight:700,cursor:"default",fontFamily:"inherit",whiteSpace:"nowrap"}}>✍️ 计算查错</button>
            <button onClick={()=>onSwitchDemos&&onSwitchDemos()} style={{background:"transparent",color:"#6a5a3a",border:"none",borderRadius:9,padding:"9px 4px",fontSize:13,fontWeight:500,cursor:"pointer",fontFamily:"inherit",whiteSpace:"nowrap"}}>🎬 动态课件</button>
          </div>
        )}
        <div style={{background:"#fdf3dc",border:"1px solid #e8c870",borderRadius:10,padding:"11px 14px",marginBottom:14,fontSize:12.5,color:"#7a5a20",lineHeight:1.8}}>
          <div style={{marginBottom:4}}>
            📌 <b>仅限纯计算题与解方程（建议每次拍 1～3 题手写过程）。</b>如果是<b>几何题、应用题、选择填空、整页试卷或还没动笔的题</b>，请改用左侧
            {onSwitchTutor ? (
              <button type="button" onClick={()=>onSwitchTutor()} style={{background:"#2a2218",color:"#f0e8d0",border:"none",borderRadius:6,padding:"2px 8px",margin:"0 4px",fontSize:12,fontWeight:600,cursor:"pointer",fontFamily:"inherit"}}>💡 拍照讲题</button>
            ) : "「拍照讲题」"}
            单题拍，讲解更准确。
          </div>
          <div style={{fontSize:11.5,color:"#8a6a30"}}>⚠️ 批改结果由 AI 自动生成，仅供参考；如发现误判，欢迎随时联系彭老师核实。</div>
        </div>
        {!preview&&(
          <div style={{marginBottom:14}}>
            <div onClick={()=>setShowTips(!showTips)} style={{display:"flex",alignItems:"center",justifyContent:"space-between",background:"#faf6ee",border:"1px solid #d8c8a0",borderRadius:10,padding:"10px 14px",cursor:"pointer"}}>
              <span style={{fontSize:13,color:"#6a5a3a",fontWeight:600}}>📌 拍照小贴士，提高识别准确率</span>
              <span style={{fontSize:12,color:"#8a7a5a"}}>{showTips?"收起 ▲":"展开 ▼"}</span>
            </div>
            {showTips&&(
              <div style={{background:"#fdf8ec",border:"1px solid #e8d8b0",borderTop:"none",borderRadius:"0 0 10px 10px",padding:"12px 16px",fontSize:12.5,color:"#6a5a3a",lineHeight:1.9}}>
                <div style={{marginBottom:6}}>📱 <b>手机保持竖直拍照</b>，文字方向跟平时写字一样；横着拍会让AI认错数字，别为了让算式显得长就横拍</div>
                <div style={{marginBottom:6}}>📷 建议<b>一次只拍一道题</b>，识别更准确；多题混拍容易串题或漏题</div>
                <div style={{marginBottom:6}}>✍️ <b>负号要写清楚</b>，别和数字连笔挤在一起——这是符号判断最容易出错的地方</div>
                <div style={{marginBottom:6}}>📝 按步骤一行一行竖着写；演草和正式解题过程分开写，改错处划一道线表示删除（别涂成一团黑）</div>
                <div style={{marginBottom:6}}>🔢 <b>别跳步，"移项归类"这一步要单独写出来</b>——把要凑整、要抵消的项先搬到一起排好，这一行写完了再往下算得数，不要直接从化简符号跳到最终分组结果，不然 AI 和彭老师都没法确认你是怎么想的</div>
                <div>💡 光线充足、镜头正对纸面拍摄，避免反光和阴影，整道题完整入镜</div>
              </div>
            )}
          </div>
        )}
        {!preview?(
          <div onDrop={(e)=>{e.preventDefault();setDragOver(false);if(e.dataTransfer.files[0])processFile(e.dataTransfer.files[0]);}} onDragOver={(e)=>{e.preventDefault();setDragOver(true);}} onDragLeave={()=>setDragOver(false)} onClick={()=>fileRef.current&&fileRef.current.click()} style={{border:"2px dashed "+(dragOver?"#e8a030":"#c8b898"),borderRadius:16,background:dragOver?"#fdf5e0":"#faf6ee",padding:"40px 20px",textAlign:"center",cursor:"pointer",marginBottom:16}}>
            <div style={{fontSize:48,marginBottom:12}}>📷</div>
            <div style={{fontSize:17,fontWeight:600,color:"#4a3a20",marginBottom:6}}>拍纯计算 / 解方程手写过程</div>
            <div style={{fontSize:13,color:"#8a7a5a",marginBottom:20}}>建议一次拍 1～3 道计算题，不要整页卷子连拍</div>
            <div style={{display:"flex",gap:10,justifyContent:"center",flexWrap:"wrap"}}>
              <button onClick={(e)=>{e.stopPropagation();fileRef.current&&fileRef.current.click();}} style={{background:"#2a2218",color:"#f0e8d0",border:"none",borderRadius:10,padding:"11px 22px",fontSize:14,cursor:"pointer",fontWeight:600}}>📁 选择图片</button>
              <button onClick={(e)=>{e.stopPropagation();camRef.current&&camRef.current.click();}} style={{background:"#e8a030",color:"#fff",border:"none",borderRadius:10,padding:"11px 22px",fontSize:14,cursor:"pointer",fontWeight:600}}>📸 直接拍照</button>
            </div>
          </div>
        ):(
          <div style={{marginBottom:14}}>
            <div style={{borderRadius:14,overflow:"hidden",border:"2px solid #d8c8a0",position:"relative",background:"#2a2218",marginBottom:10}}>
              <img src={preview} alt="作业" style={{width:"100%",display:"block",maxHeight:340,objectFit:"contain"}}/>
              <button onClick={reset} style={{position:"absolute",top:10,right:10,background:"rgba(0,0,0,0.6)",color:"#fff",border:"none",borderRadius:20,padding:"5px 12px",fontSize:12,cursor:"pointer"}}>重新上传</button>
            </div>
            {recentNames.length>0&&(
              <div style={{display:"flex",gap:6,flexWrap:"wrap",marginBottom:8}}>
                {recentNames.map(n=>(
                  <button key={n} onClick={()=>setStudentName(n)} style={{background:studentName===n?"#e8a030":"#faf6ee",color:studentName===n?"#fff":"#6a5a3a",border:"1px solid "+(studentName===n?"#e8a030":"#d8c8a0"),borderRadius:16,padding:"5px 12px",fontSize:12.5,cursor:"pointer",fontWeight:studentName===n?600:400}}>{n}</button>
                ))}
              </div>
            )}
            <input value={studentName} onChange={(e)=>setStudentName(e.target.value)} placeholder="请输入学生姓名（必填，填一次后下次会自动记住）" style={{width:"100%",background:"#faf6ee",border:"1px solid "+(studentName.trim()?"#d8c8a0":"#e0a060"),borderRadius:10,padding:"10px 14px",fontSize:14,color:"#2a2218",outline:"none",boxSizing:"border-box"}}/>
          </div>
        )}
        <input ref={fileRef} type="file" accept="image/*" style={{display:"none"}} onChange={(e)=>{if(e.target.files&&e.target.files[0])processFile(e.target.files[0]);}}/>
        <input ref={camRef} type="file" accept="image/*" capture="environment" style={{display:"none"}} onChange={(e)=>{if(e.target.files&&e.target.files[0])processFile(e.target.files[0]);}}/>
        {error&&<div style={{background:"#fde8e8",border:"1px solid #f0a0a0",borderRadius:10,padding:"10px 14px",color:"#a03030",fontSize:13,marginBottom:12,lineHeight:1.6}}>{error}</div>}
        {preview&&!loading&&!result&&!redirectInfo&&(<button onClick={handleCheck} style={{width:"100%",background:"linear-gradient(135deg,#2a2218,#4a3a20)",color:"#f0e8d0",border:"none",borderRadius:12,padding:16,fontSize:16,fontWeight:700,cursor:"pointer",letterSpacing:2,marginBottom:12}}>开始批改 →</button>)}
        {redirectInfo&&(
          <div style={{background:"#fffdf6",border:"2px solid #e0a840",borderRadius:14,padding:"18px 16px",marginBottom:14,boxShadow:"0 2px 10px rgba(42,34,24,0.06)"}}>
            <div style={{fontSize:16,fontWeight:700,color:"#7a4a10",marginBottom:8}}>💡 这道题更适合用「拍照讲题」</div>
            <div style={{fontSize:13.5,color:"#4a3a20",lineHeight:1.8,marginBottom:12}}>{redirectInfo.reason}</div>
            <div style={{fontSize:12,color:"#8a7048",lineHeight:1.7,marginBottom:14,background:"#faf4e4",borderRadius:8,padding:"8px 10px"}}>
              点下方按钮会直接把刚才的照片和姓名带到「拍照讲题」（如果照片里拍了一整页，转过去后建议只重拍其中卡壳的那一道题，效果最稳）。
            </div>
            {onSwitchTutor&&(
              <button type="button" onClick={handleRedirectToTutor} style={{width:"100%",background:"linear-gradient(135deg,#2a2218,#4a3a20)",color:"#f0e8d0",border:"none",borderRadius:10,padding:14,fontSize:15,fontWeight:700,cursor:"pointer",fontFamily:"inherit",marginBottom:8}}>
                💡 带着这张图转到「拍照讲题」 →
              </button>
            )}
            <button type="button" onClick={reset} style={{width:"100%",background:"transparent",color:"#6a5a40",border:"1px solid #c8b898",borderRadius:10,padding:11,fontSize:13.5,cursor:"pointer",fontFamily:"inherit"}}>
              换一张纯计算题重新拍
            </button>
          </div>
        )}
        {loading&&(<div style={{background:"#2a2218",borderRadius:14,padding:24,textAlign:"center",marginBottom:12}}>
          <div style={{display:"flex",justifyContent:"center",gap:8,marginBottom:14}}>{["#e8a030","#e06040","#c040a0","#4080e0","#40b060"].map((c,i)=>(<div key={i} style={{width:9,height:9,borderRadius:"50%",background:c,animation:"bounce 1.2s ease-in-out "+(i*0.15)+"s infinite"}}/>))}</div>
          <div style={{color:"#d0c0a0",fontSize:14,fontWeight:500,marginBottom:6}}>{loadingMsg}</div>
          <div style={{color:"#8a7a5a",fontSize:12}}>已用时 {loadingSec} 秒，AI正在仔细思考解题过程，通常需要1~2分钟，请耐心等待，不要离开页面</div>
        </div>)}
        {result&&Array.isArray(result)&&(
          <div>
            {saved&&<div style={{background:"#e8f0ff",border:"1px solid #a0b8f0",borderRadius:10,padding:"8px 14px",fontSize:12,color:"#3a5aa0",marginBottom:12}}>✓ 已同步至教师后台</div>}
            {result.length>1&&(<div style={{background:"#2a2218",borderRadius:12,padding:"14px 18px",marginBottom:16,display:"flex",alignItems:"center",gap:16,flexWrap:"wrap"}}>
              <div style={{color:"#f0e8d0",fontSize:14,fontWeight:600}}>共识别 {result.length} 道题</div>
              <div style={{display:"flex",gap:8,flexWrap:"wrap"}}>{result.map((p,i)=>{const tc=getTypeInfo(p.problem_type).color;return(<div key={i} style={{background:tc+"22",border:"1px solid "+tc+"50",borderRadius:16,padding:"3px 10px",fontSize:11,color:tc,fontWeight:600}}>第{i+1}题 {p.problem_type||"计算题"}{p.issues&&p.issues.length>0?<span style={{marginLeft:5,color:"#ff9a3c"}}>{"×"+p.issues.length}</span>:<span style={{marginLeft:5,color:"#60c060"}}>✓</span>}</div>);})}</div>
            </div>)}
            {result.map((problem,idx)=>(<div key={idx} style={{marginBottom:20}}>
              {result.length>1&&(<div style={{display:"flex",alignItems:"center",gap:10,marginBottom:10}}><div style={{width:28,height:28,borderRadius:"50%",background:"#2a2218",display:"flex",alignItems:"center",justifyContent:"center",color:"#f0e8d0",fontSize:13,fontWeight:700,flexShrink:0}}>{idx+1}</div><div style={{height:"0.5px",flex:1,background:"#e0d0b0"}}/></div>)}
              <ResultPanel result={problem}/>
            </div>))}
            {onSwitchTutor&&image&&preview&&(
              <button onClick={handleFollowUpInTutor} style={{width:"100%",marginTop:4,marginBottom:8,background:"linear-gradient(135deg,#2a2218,#4a3a20)",color:"#f0e8d0",border:"none",borderRadius:10,padding:13,fontSize:14.5,fontWeight:700,cursor:"pointer",fontFamily:"inherit"}}>💡 没看懂？带着这题继续追问 AI →</button>
            )}
            <button onClick={reset} style={{width:"100%",marginTop:4,background:"transparent",color:"#6a5a40",border:"1px solid #c8b898",borderRadius:10,padding:12,fontSize:14,cursor:"pointer"}}>检查下一份作业</button>
          </div>
        )}
      </div>
      <style>{`@keyframes bounce{0%,100%{transform:translateY(0);opacity:.5}50%{transform:translateY(-7px);opacity:1}}*{box-sizing:border-box}input::placeholder{color:#b0a080}`}</style>
    </div>
  );
}

function TeacherView({ onLogout, onAuthInvalid, password }) {
  const [list,setList]=useState([]);
  const [selected,setSelected]=useState(null);
  const [detail,setDetail]=useState(null);
  const [loadingDetail,setLoadingDetail]=useState(false);
  const [listError,setListError]=useState("");
  const [viewer,setViewer]=useState(null);
  const [tab,setTab]=useState("subs"); // subs=作业批改 | roster=学生名单 | exam=考试 | sheets=答题卡
  useEffect(()=>{loadList();},[]);
  const loadList=async()=>{
    setListError("");
    try{
      const r=await fetch("/api/submissions?password="+encodeURIComponent(password));
      const d=await r.json().catch(()=>({}));
      if(r.status===401||r.status===403){onAuthInvalid?.(d?.error||"登录已失效，请重新输入密码");return;}
      if(!r.ok){setListError(d?.error||"读取失败");setList([]);return;}
      setList(d.value||[]);
    }catch(_){setListError("网络请求失败，请检查网络后重试");setList([]);}
  };
  const loadDetail=async(id)=>{
    if(selected===id){setSelected(null);setDetail(null);return;}
    setSelected(id);setLoadingDetail(true);setDetail(null);
    try{
      const r=await fetch("/api/submissions?id="+encodeURIComponent(id)+"&password="+encodeURIComponent(password));
      const d=await r.json().catch(()=>({}));
      if(r.ok)setDetail(d.value);
    }catch(_){}
    setLoadingDetail(false);
  };
  const deleteItem=async(id,e)=>{
    e.stopPropagation();if(!confirm("确认删除？"))return;
    try{
      const r=await fetch("/api/submissions",{method:"DELETE",headers:{"Content-Type":"application/json"},body:JSON.stringify({id,password})});
      if(!r.ok){const d=await r.json().catch(()=>({}));alert("删除失败："+(d?.error||r.statusText));return;}
      const newList=list.filter(x=>x.id!==id);setList(newList);
      if(selected===id){setSelected(null);setDetail(null);}
    }catch(_){alert("删除失败，请检查网络后重试");}
  };
  return(
    <div style={{minHeight:"100vh",background:"#f5f0e8",fontFamily:"'Noto Sans SC','PingFang SC',sans-serif"}}>
      <div style={{background:"#2a2218",padding:"14px 20px",display:"flex",alignItems:"center",justifyContent:"space-between"}}>
        <div><div style={{fontSize:10,letterSpacing:3,color:"#6a5a3a",marginBottom:2}}>信望数理 · 彭老师</div><div style={{fontSize:18,fontWeight:700,color:"#f0e8d0"}}>教师后台</div></div>
        <div style={{display:"flex",gap:8}}>
          <button onClick={loadList} style={{background:"rgba(255,255,255,0.1)",border:"1px solid rgba(255,255,255,0.2)",borderRadius:8,padding:"7px 14px",fontSize:12,color:"#c0b090",cursor:"pointer"}}>🔄 刷新</button>
          <button onClick={onLogout} style={{background:"rgba(255,255,255,0.1)",border:"1px solid rgba(255,255,255,0.2)",borderRadius:8,padding:"7px 14px",fontSize:12,color:"#c0b090",cursor:"pointer"}}>退出</button>
        </div>
      </div>
      <div style={{padding:"20px 16px",maxWidth:680,margin:"0 auto"}}>
        <div style={{display:"grid",gridTemplateColumns:"repeat(3,1fr)",gap:6,marginBottom:14}}>{[["homework","课后作业"],["subs","计算批改"],["tutor","拍照答疑"],["roster","学生名单"],["exam","考试"],["sheets","答题卡"]].map(([k,label])=>(<button key={k} onClick={()=>setTab(k)} style={{background:tab===k?"#2a2218":"#fff",color:tab===k?"#f0e8d0":"#8a7a5a",border:"1px solid "+(tab===k?"#2a2218":"#e0d0b0"),borderRadius:9,padding:"9px 4px",fontSize:12,cursor:"pointer",fontFamily:"inherit",fontWeight:tab===k?700:400,whiteSpace:"nowrap"}}>{label}</button>))}</div>
        {tab==="homework"?<Suspense fallback={<div style={{padding:24,textAlign:"center",color:"#8a7a5a"}}>加载中…</div>}><HomeworkManager password={password}/></Suspense>:tab==="tutor"?<Suspense fallback={<div style={{padding:24,textAlign:"center",color:"#8a7a5a"}}>加载中…</div>}><TutorInbox password={password}/></Suspense>:tab==="roster"?<Suspense fallback={<div style={{padding:24,textAlign:"center",color:"#8a7a5a"}}>加载中…</div>}><ExamRoster password={password}/></Suspense>:tab==="exam"?<Suspense fallback={<div style={{padding:24,textAlign:"center",color:"#8a7a5a"}}>加载中…</div>}><ExamBuilder password={password}/></Suspense>:tab==="sheets"?<Suspense fallback={<div style={{padding:24,textAlign:"center",color:"#8a7a5a"}}>加载中…</div>}><SheetInbox password={password}/></Suspense>:<>
        {listError&&<div style={{background:"#fde8e8",border:"1px solid #f0a0a0",borderRadius:10,padding:"10px 14px",color:"#a03030",fontSize:13,marginBottom:12}}>⚠ {listError}</div>}
        {list.length===0?(
          <div style={{textAlign:"center",padding:"40px 20px",color:"#8a7a5a",background:"#faf6ee",borderRadius:14,border:"1px dashed #c8b898"}}>
            <div style={{fontSize:36,marginBottom:10}}>📭</div><div style={{fontSize:14}}>暂无提交记录</div>
          </div>
        ):list.map(item=>{
          const tc=getTypeInfo(item.problemType).color;
          return(<div key={item.id}>
            <div onClick={()=>loadDetail(item.id)} style={{background:selected===item.id?"#fff8ee":"#fff",border:"1px solid "+(selected===item.id?"#e8a030":"#e0d0b0"),borderRadius:12,padding:"12px 16px",marginBottom:6,cursor:"pointer",display:"flex",alignItems:"center",gap:12}}>
              <div style={{width:36,height:36,borderRadius:8,background:item.overall==="正确"?"#e0f5e0":"#ffe8e0",display:"flex",alignItems:"center",justifyContent:"center",fontWeight:800,fontSize:18,color:item.overall==="正确"?"#3a8a3a":"#c06020",flexShrink:0}}>{item.overall==="正确"?"✓":"✗"}</div>
              <div style={{flex:1,minWidth:0}}>
                <div style={{display:"flex",alignItems:"center",gap:6,flexWrap:"wrap"}}>
                  <span style={{fontWeight:600,fontSize:14,color:"#2a2218"}}>{item.studentName}</span>
                  {item.problemCount>1&&<span style={{background:"#f0e8d0",color:"#8a6a30",fontSize:10,padding:"1px 7px",borderRadius:10}}>{item.problemCount}道题</span>}
                  {item.problemTypes&&<span style={{background:tc+"18",color:tc,fontSize:10,padding:"1px 7px",borderRadius:10,border:"1px solid "+tc+"40"}}>{item.problemTypes}</span>}
                  {item.issueCount>0?<span style={{background:"#ff4d6d",color:"#fff",fontSize:10,padding:"1px 7px",borderRadius:10}}>{item.issueCount}处错误</span>:<span style={{background:"#60c060",color:"#fff",fontSize:10,padding:"1px 7px",borderRadius:10}}>无误</span>}
                </div>
                <div style={{fontSize:11,color:"#a08060",marginTop:2}}>{fmtTime(item.timestamp)}</div>
              </div>
              <div style={{display:"flex",alignItems:"center",gap:8}}>
                <button onClick={(e)=>deleteItem(item.id,e)} style={{background:"#fde8e8",border:"none",borderRadius:6,padding:"4px 8px",fontSize:11,color:"#c03030",cursor:"pointer"}}>删除</button>
                <span style={{color:"#c8b898",fontSize:14}}>{selected===item.id?"▲":"▼"}</span>
              </div>
            </div>
            {selected===item.id&&(<div style={{margin:"-2px 8px 8px",background:"#fffdf8",border:"1px solid #e8d0a0",borderTop:"none",borderRadius:"0 0 12px 12px",padding:16}}>
              {loadingDetail&&<div style={{textAlign:"center",padding:20,color:"#8a7a5a",fontSize:13}}>加载中...</div>}
              {detail&&(<div>
                {detail.thumbnail&&(<div style={{marginBottom:14}}><div style={{fontSize:10,letterSpacing:3,color:"#8a7a5a",marginBottom:8}}>提交照片（点击全屏放大/旋转）</div><img src={detail.thumbnail} alt="作业照片" onClick={()=>setViewer({items:[{dataUrl:detail.thumbnail,label:`${detail.studentName||item.studentName||"学生"} · 作业照片`}],index:0,title:`${detail.studentName||item.studentName||"学生"} · 作业照片`})} style={{maxWidth:"100%",borderRadius:8,border:"1px solid #d8c8a0",maxHeight:220,objectFit:"contain",display:"block",cursor:"zoom-in"}}/></div>)}
                {Array.isArray(detail.problems)?detail.problems.map((p,i)=>(<div key={i} style={{marginBottom:16}}>
                  {detail.problems.length>1&&(<div style={{display:"flex",alignItems:"center",gap:8,marginBottom:8}}><div style={{width:22,height:22,borderRadius:"50%",background:"#2a2218",display:"flex",alignItems:"center",justifyContent:"center",color:"#f0e8d0",fontSize:11,fontWeight:700}}>{i+1}</div><div style={{height:"0.5px",flex:1,background:"#e0d0b0"}}/></div>)}
                  <ResultPanel result={p} defaultRevealSuggestion={true}/>
                </div>)):<ResultPanel result={detail.result||detail.problems} defaultRevealSuggestion={true}/>}
              </div>)}
            </div>)}
          </div>);
        })}
        </>}
      </div>
      {viewer&&(<Suspense fallback={null}><SheetImageViewer items={viewer.items} index={viewer.index} title={viewer.title} onClose={()=>setViewer(null)}/></Suspense>)}
    </div>
  );
}

// ══════════════════════════════════════════════════
//  动态交互课件列表页（主站并列第 3 标签）
// ══════════════════════════════════════════════════
function DemosView({ onSwitchGrade, onSwitchTutor, onGoExam }) {
  const [grade, setGrade] = useState("全部");
  const grades = ["全部", ...Array.from(new Set(DEMOS.map((d) => d.grade)))];
  const items = grade === "全部" ? DEMOS : DEMOS.filter((d) => d.grade === grade);

  return (
    <div style={{ minHeight: "100vh", background: "#f5f0e8", fontFamily: "'Noto Sans SC','PingFang SC',sans-serif", paddingBottom: 40 }}>
      <div style={{ background: "#2a2218", padding: "14px 20px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
        <div>
          <div style={{ fontSize: 10, letterSpacing: 3, color: "#6a5a3a", marginBottom: 2 }}>信望数理 · 彭老师</div>
          <div style={{ fontSize: 18, fontWeight: 700, color: "#f0e8d0" }}>动态交互课件</div>
        </div>
        {onGoExam && (
          <button onClick={onGoExam} style={{ background: "transparent", border: "1px solid rgba(240,232,208,0.25)", color: "#d0c0a0", borderRadius: 16, padding: "6px 14px", fontSize: 12, cursor: "pointer", fontFamily: "inherit", whiteSpace: "nowrap" }}>
            考试答题卡上传 ›
          </button>
        )}
      </div>

      <div style={{ padding: "16px 16px 24px", maxWidth: 680, margin: "0 auto" }}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3,1fr)", gap: 6, background: "#ece4d4", padding: 4, borderRadius: 12, marginBottom: 14 }}>
          <button onClick={onSwitchTutor} style={{ background: "transparent", color: "#6a5a3a", border: "none", borderRadius: 9, padding: "9px 4px", fontSize: 13, fontWeight: 500, cursor: "pointer", fontFamily: "inherit", whiteSpace: "nowrap" }}>💡 拍照讲题</button>
          <button onClick={onSwitchGrade} style={{ background: "transparent", color: "#6a5a3a", border: "none", borderRadius: 9, padding: "9px 4px", fontSize: 13, fontWeight: 500, cursor: "pointer", fontFamily: "inherit", whiteSpace: "nowrap" }}>✍️ 计算查错</button>
          <button style={{ background: "#2a2218", color: "#f0e8d0", border: "none", borderRadius: 9, padding: "9px 4px", fontSize: 13, fontWeight: 700, cursor: "default", fontFamily: "inherit", whiteSpace: "nowrap" }}>🎬 动态课件</button>
        </div>

        <div style={{ background: "#fdf3dc", border: "1px solid #e8c870", borderRadius: 10, padding: "10px 14px", marginBottom: 14, fontSize: 12.5, color: "#7a5a20", lineHeight: 1.75 }}>
          🎬 把课堂上难靠想象的动点、动角与函数最值做成可拖动网页，手机和电脑打开即用。如微信内提示「青少年模式」拦截，可点右上角「在浏览器打开」或换家长手机查看。
        </div>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 14 }}>
          {grades.map((g) => (
            <button key={g} type="button" onClick={() => setGrade(g)} style={{ padding: "6px 16px", borderRadius: 20, fontSize: 12.5, fontWeight: 600, cursor: "pointer", border: grade === g ? "1px solid #2a2218" : "1px solid #d8c8a0", background: grade === g ? "#2a2218" : "#fff", color: grade === g ? "#f0e8d0" : "#6a5a3a", fontFamily: "inherit" }}>
              {g}
            </button>
          ))}
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {items.map((d) => (
            <a key={d.href} href={d.href} style={{ textDecoration: "none", color: "inherit", background: "#fff", border: "1px solid #e0d0b0", borderLeft: "4px solid #c8860a", borderRadius: 12, padding: "16px 16px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 14, boxShadow: "0 2px 6px rgba(42,34,24,0.05)" }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: "inline-block", fontSize: 11, fontWeight: 600, color: "#9a6608", background: "#fef3dc", padding: "2px 9px", borderRadius: 10, marginBottom: 7 }}>{d.tag}</div>
                <div style={{ fontSize: 15.5, fontWeight: 700, color: "#2a2218", marginBottom: 5, lineHeight: 1.4 }}>{d.title}</div>
                <div style={{ fontSize: 12.5, color: "#6a5a3a", lineHeight: 1.7 }}>{d.desc}</div>
              </div>
              <div style={{ flexShrink: 0, background: "#2a2218", color: "#fef3dc", padding: "8px 13px", borderRadius: 8, fontSize: 12.5, fontWeight: 600, whiteSpace: "nowrap" }}>打开 ›</div>
            </a>
          ))}
        </div>
      </div>
    </div>
  );
}

// ══════════════════════════════════════════════════
//  主入口 - 路由控制
// ══════════════════════════════════════════════════
export default function App() {
  // 读取 URL 参数：默认打开「拍照讲题」，?page=grade / ?page=tool 直达计算查错，?page=demos 直达动态课件，?page=hw 直达课后作业，?page=teacher 直达教师后台，?page=exam 直达答题卡，?page=tutor 直达拍照讲题，?page=quad-hw / quad-hw-teacher / g8-daily / g8-daily-teacher 为独立练习链接
  const initPageParam = new URLSearchParams(location.search).get("page");
  const initSavedPw = getSavedTeacherPassword();
  const [page, setPage] = useState(
    initPageParam === "demos"
      ? "demos"
      : initPageParam === "hw" || initPageParam === "homework"
      ? "homework"
      : initPageParam === "teacher"
      ? (initSavedPw ? "teacher" : "login")
      : initPageParam === "exam"
      ? "exam"
      : initPageParam === "grade" || initPageParam === "tool"
      ? "tool"
      : initPageParam === "tutor"
      ? "tutor"
      : initPageParam === "quad-hw"
      ? "quad-hw"
      : initPageParam === "quad-hw-teacher"
      ? "quad-hw-teacher"
      : initPageParam === "g8-daily"
      ? "g8-daily"
      : initPageParam === "g8-daily-teacher"
      ? "g8-daily-teacher"
      : "tutor"
  ); // home | demos | homework | tool | tutor | login | teacher | exam | quad-hw | quad-hw-teacher | g8-daily | g8-daily-teacher
  const [pwInput, setPwInput] = useState("");
  const [pwError, setPwError] = useState("");
  const [pwChecking, setPwChecking] = useState(false);
  const [teacherPassword, setTeacherPassword] = useState(initSavedPw); // 登录成功后保存（并持久化到当前浏览器 localStorage），用于后续调用云端接口
  const [tutorPrefill, setTutorPrefill] = useState(null);
  const [tutorGrade, setTutorGrade] = useState("");

  const handleLogin = async () => {
    setPwChecking(true);
    setPwError("");
    try {
      const res = await fetch("/api/teacher-login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password: pwInput }) });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok) { saveTeacherPassword(pwInput); setTeacherPassword(pwInput); setPage("teacher"); setPwInput(""); setPwError(""); }
      else { setPwError(data.error || "密码错误，请重试"); }
    } catch (e) {
      setPwError("登录请求失败，请检查网络后重试");
    } finally {
      setPwChecking(false);
    }
  };

  if (page === "home") return (
    <>
      <GlobalStyle />
      <HomePage onGoTool={() => setPage("tool")} />
    </>
  );

  if (page === "homework") return (
    <>
      <GlobalStyle />
      <Suspense fallback={<PageLoading />}>
        <HomeworkHub
          onSwitchGrade={() => setPage("tool")}
          onSwitchTutor={(g) => { setTutorPrefill(null); if (g) setTutorGrade(g); setPage("tutor"); }}
          onGoExam={() => setPage("exam")}
          onOpenLegacy={(target) => setPage(target)}
        />
      </Suspense>
    </>
  );

  if (page === "demos") return (
    <>
      <GlobalStyle />
      <DemosView
        onSwitchGrade={() => setPage("tool")}
        onSwitchTutor={() => { setTutorPrefill(null); setPage("tutor"); }}
        onGoExam={() => setPage("exam")}
      />
    </>
  );

  if (page === "tool") return (
    <>
      <GlobalStyle />
      <Suspense fallback={<PageLoading />}>
        <ParentView
          onGoExam={() => setPage("exam")}
          onSwitchTutor={(prefill) => { setTutorPrefill(prefill && prefill.image ? prefill : null); setPage("tutor"); }}
          onSwitchDemos={() => setPage("demos")}
        />
      </Suspense>
    </>
  );

  if (page === "tutor") return (
    <>
      <GlobalStyle />
      <Suspense fallback={<PageLoading />}>
        <TutorView
          onSwitchGrade={() => { setTutorPrefill(null); setPage("tool"); }}
          onSwitchDemos={() => { setTutorPrefill(null); setPage("demos"); }}
          onGoExam={() => setPage("exam")}
          prefill={tutorPrefill}
          onConsumePrefill={() => setTutorPrefill(null)}
          lockedGrade={tutorGrade}
        />
      </Suspense>
    </>
  );

  // 家长答题卡上传页：不挂「教师后台」悬浮按钮，不给返回按钮。
  // 悬浮按钮在手机上会压住提交区。
  if (page === "exam") return (
    <>
      <GlobalStyle />
      <Suspense fallback={<PageLoading />}>
        <ExamParent onBack={() => setPage("tutor")} />
      </Suspense>
    </>
  );

  // 独立试跑链接：二次函数实际应用 5 天巩固作业（主站零入口、不挂悬浮按钮）
  if (page === "quad-hw") return (
    <>
      <GlobalStyle />
      <Suspense fallback={<PageLoading />}>
        <QuadHwStudent />
      </Suspense>
    </>
  );

  if (page === "quad-hw-teacher") return (
    <>
      <GlobalStyle />
      <Suspense fallback={<PageLoading />}>
        <QuadHwTeacher initialPassword={teacherPassword} />
      </Suspense>
    </>
  );

  // 初二每日基础练（选择/填空每日自动解锁，主站零入口）
  if (page === "g8-daily") return (
    <>
      <GlobalStyle />
      <Suspense fallback={<PageLoading />}>
        <DailyQuizStudent />
      </Suspense>
    </>
  );

  if (page === "g8-daily-teacher") return (
    <>
      <GlobalStyle />
      <Suspense fallback={<PageLoading />}>
        <DailyQuizTeacher initialPassword={teacherPassword} />
      </Suspense>
    </>
  );

  if (page === "teacher") return <><GlobalStyle /><Suspense fallback={<PageLoading />}><TeacherView password={teacherPassword} onLogout={() => { clearSavedTeacherPassword(); setTeacherPassword(""); setPage("tutor"); }} onAuthInvalid={(msg) => { clearSavedTeacherPassword(); setTeacherPassword(""); setPwError(msg || "登录已失效，请重新输入密码"); setPage("login"); }} /></Suspense></>;

  if (page === "login") return (
    <div style={{ minHeight: "100vh", background: "#f5f0e8", display: "flex", alignItems: "center", justifyContent: "center", fontFamily: "'Noto Sans SC', 'PingFang SC', 'Microsoft YaHei', sans-serif" }}>
      <div style={{ background: "#fff", borderRadius: 16, padding: "32px 24px", maxWidth: 360, width: "90%", boxShadow: "0 4px 24px rgba(42,34,24,0.1)" }}>
        <div style={{ textAlign: "center", marginBottom: 24 }}>
          <div style={{ fontSize: 36, marginBottom: 10 }}>🔐</div>
          <div style={{ fontSize: 18, fontWeight: 700, marginBottom: 4 }}>教师后台登录</div>
        </div>
        <input type="password" value={pwInput} onChange={(e) => setPwInput(e.target.value)} onKeyDown={(e) => e.key === "Enter" && handleLogin()} placeholder="请输入密码" style={{ width: "100%", background: "#faf6ee", border: "1px solid #d8c8a0", borderRadius: 10, padding: "12px 14px", fontSize: 15, outline: "none", boxSizing: "border-box", marginBottom: 12, fontFamily: "inherit" }} />
        {pwError && <div style={{ color: "#c03030", fontSize: 12, marginBottom: 10 }}>⚠ {pwError}</div>}
        <button onClick={handleLogin} disabled={pwChecking} style={{ width: "100%", background: "#2a2218", color: "#fef3dc", border: "none", borderRadius: 10, padding: 13, fontSize: 15, fontWeight: 700, cursor: pwChecking ? "default" : "pointer", opacity: pwChecking ? 0.6 : 1, marginBottom: 10 }}>{pwChecking ? "验证中…" : "登录"}</button>
        <button onClick={() => { setPage("tutor"); setPwInput(""); setPwError(""); }} style={{ width: "100%", background: "transparent", color: "#8a7a5a", border: "1px solid #d8c8a0", borderRadius: 10, padding: 11, fontSize: 13, cursor: "pointer" }}>取消</button>
      </div>
    </div>
  );
}
