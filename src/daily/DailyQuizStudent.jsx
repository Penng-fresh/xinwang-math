import { useState, useEffect, useRef } from "react";
import { MathText } from "../components/MathText.jsx";

const NAME_STORAGE_KEY = "xw_g8_daily_student_name";
const PACK_ID = "g8-eq-w1";

// 把学生输入框里的简写（如 -3/2、2√3、±5）转成用于实时预览的 LaTeX 字符串
function formatPreviewLatex(raw) {
  let s = String(raw || "").trim();
  if (!s) return "";
  s = s.replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));
  s = s.replace(/\s+/g, "").replace(/[−–—]/g, "-").replace(/÷/g, "/");
  // 根号预览：√(12) 或 √3 -> \sqrt{...}
  s = s.replace(/√\(([^)]+)\)/g, "\\sqrt{$1}");
  s = s.replace(/√(\d+)/g, "\\sqrt{$1}");
  // ± 转 \pm
  s = s.replace(/±/g, "\\pm ");
  // 简单分数 a/b 转 \frac{a}{b}
  const frac = s.match(/^([+-]?|\\pm\s*)([^/]+)\/([^/]+)$/);
  if (frac) {
    return `$${frac[1]}\\frac{${frac[2]}}{${frac[3]}}$`;
  }
  return `$${s}$`;
}

function fmtDuration(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  if (m <= 0) return `${r}秒`;
  return `${m}分${String(r).padStart(2, "0")}秒`;
}

function fmtTimer(sec) {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
}

export default function DailyQuizStudent() {
  const [studentName, setStudentName] = useState(() => {
    try {
      return localStorage.getItem(NAME_STORAGE_KEY) || "";
    } catch {
      return "";
    }
  });
  const [nameInput, setNameInput] = useState("");
  const [editingName, setEditingName] = useState(false);

  const [today, setToday] = useState("");
  const [packInfo, setPackInfo] = useState({
    title: "初二每日基础练 · 二元一次方程（组）",
    subtitle: "每天 6 道 · 交卷即出对错与解析 · 漏做随时可补",
  });
  const [days, setDays] = useState([]);
  const [loadingPack, setLoadingPack] = useState(true);
  const [packError, setPackError] = useState("");

  const [activeDay, setActiveDay] = useState(null);
  const [dayMode, setDayMode] = useState("idle"); // idle | loading | quiz | review | locked | error
  const [dayData, setDayData] = useState(null);
  const [dayError, setDayError] = useState("");

  // 作答状态
  const [answers, setAnswers] = useState({}); // { qid: "A" } 或 { qid: ["3/2", "2"] }
  const [focusedBlank, setFocusedBlank] = useState(null); // { qid, idx }
  const [elapsedSec, setElapsedSec] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [submitWarning, setSubmitWarning] = useState("");

  // 交卷复盘结果
  const [reviewResult, setReviewResult] = useState(null);
  const [isRetryView, setIsRetryView] = useState(false);
  const [firstSubHint, setFirstSubHint] = useState(null);
  const [onlyWrongFilter, setOnlyWrongFilter] = useState(false);

  const timerRef = useRef(null);

  // 拉取 5 天日程状态
  const fetchPack = async (nameStr, preferDay = null) => {
    setLoadingPack(true);
    setPackError("");
    try {
      const qs = new URLSearchParams({ scope: "daily", action: "pack", packId: PACK_ID });
      if (nameStr) qs.set("studentName", nameStr);
      const res = await fetch(`/api/tutor?${qs.toString()}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "加载练习列表失败");
      setToday(data.today || "");
      if (data.pack) setPackInfo(data.pack);
      const list = Array.isArray(data.days) ? data.days : [];
      setDays(list);

      // 自动决定默认打开哪一天：优先指定天 → 今日未做 → 最早待补做 → 最新已解锁
      let pick = preferDay;
      if (!pick) {
        const todayTodo = list.find((d) => d.state === "today");
        const overdue = list.find((d) => d.state === "overdue");
        const unlockedList = list.filter((d) => d.unlocked);
        pick = (todayTodo || overdue || unlockedList[unlockedList.length - 1] || list[0])?.day || 1;
      }
      setActiveDay(pick);
      if (nameStr && pick) {
        await fetchDay(pick, nameStr);
      }
    } catch (e) {
      setPackError(e.message || "网络异常，请刷新重试");
    } finally {
      setLoadingPack(false);
    }
  };

  // 拉取某一天题目或已交卷复盘
  const fetchDay = async (dayNum, nameStr, forceQuiz = false) => {
    setDayMode("loading");
    setDayError("");
    setSubmitWarning("");
    setOnlyWrongFilter(false);
    try {
      const qs = new URLSearchParams({
        scope: "daily",
        action: "day",
        packId: PACK_ID,
        day: String(dayNum),
      });
      if (nameStr && !forceQuiz) qs.set("studentName", nameStr);
      const res = await fetch(`/api/tutor?${qs.toString()}`);
      const data = await res.json().catch(() => ({}));
      if (res.status === 403) {
        setDayMode("locked");
        setDayError(data.error || "该天练习尚未解锁");
        return;
      }
      if (!res.ok) throw new Error(data.error || "加载题目失败");

      setDayData(data.day);
      if (data.mode === "review" && data.result && !forceQuiz) {
        setReviewResult(data.result);
        setIsRetryView(false);
        setFirstSubHint(null);
        setDayMode("review");
      } else {
        // 初始化空作答
        const initAns = {};
        (data.day?.questions || []).forEach((q) => {
          if (q.type === "blank") {
            initAns[q.id] = q.blanks.map(() => "");
          } else {
            initAns[q.id] = "";
          }
        });
        setAnswers(initAns);
        setFocusedBlank(null);
        setElapsedSec(0);
        setReviewResult(null);
        setDayMode("quiz");
      }
    } catch (e) {
      setDayMode("error");
      setDayError(e.message || "加载失败，请重试");
    }
  };

  useEffect(() => {
    fetchPack(studentName);
  }, []);

  // 答题计时器
  useEffect(() => {
    if (dayMode !== "quiz") {
      if (timerRef.current) clearInterval(timerRef.current);
      return;
    }
    timerRef.current = setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [dayMode]);

  const handleConfirmName = () => {
    const clean = nameInput.trim().slice(0, 20);
    if (!clean) return;
    try {
      localStorage.setItem(NAME_STORAGE_KEY, clean);
    } catch {}
    setStudentName(clean);
    setEditingName(false);
    fetchPack(clean, activeDay);
  };

  const handleSelectDay = (dayItem) => {
    setActiveDay(dayItem.day);
    if (!dayItem.unlocked) {
      setDayMode("locked");
      setDayError(`${dayItem.label}（${dayItem.dateLabel}）将于当天零点自动解锁`);
      return;
    }
    if (!studentName) return;
    fetchDay(dayItem.day, studentName);
  };

  const setChoiceAnswer = (qid, key) => {
    setAnswers((prev) => ({ ...prev, [qid]: key }));
    setSubmitWarning("");
  };

  const setBlankAnswer = (qid, idx, val) => {
    setAnswers((prev) => {
      const cur = Array.isArray(prev[qid]) ? prev[qid].slice() : [""];
      cur[idx] = val;
      return { ...prev, [qid]: cur };
    });
    setSubmitWarning("");
  };

  const insertSymbolToBlank = (qid, defaultIdx, symbol) => {
    const targetIdx =
      focusedBlank && focusedBlank.qid === qid ? focusedBlank.idx : defaultIdx;
    setAnswers((prev) => {
      const cur = Array.isArray(prev[qid]) ? prev[qid].slice() : [""];
      const oldVal = String(cur[targetIdx] ?? "");
      if (symbol === "BACKSPACE") {
        cur[targetIdx] = oldVal.slice(0, -1);
      } else {
        cur[targetIdx] = oldVal + symbol;
      }
      return { ...prev, [qid]: cur };
    });
    setSubmitWarning("");
  };

  // 统计已答题目数
  const getAnsweredCount = () => {
    if (!dayData?.questions) return { done: 0, total: 0, missingNums: [] };
    let done = 0;
    const missingNums = [];
    dayData.questions.forEach((q, idx) => {
      const a = answers[q.id];
      const ok =
        q.type === "choice"
          ? Boolean(String(a || "").trim())
          : Array.isArray(a) && a.length > 0 && a.every((v) => String(v || "").trim() !== "");
      if (ok) done++;
      else missingNums.push(idx + 1);
    });
    return { done, total: dayData.questions.length, missingNums };
  };

  const handleSubmit = async (forceSubmit = false) => {
    if (!studentName || !dayData) return;
    const { missingNums } = getAnsweredCount();
    if (missingNums.length > 0 && !forceSubmit) {
      setSubmitWarning(`第 ${missingNums.join("、")} 题还没填完，建议补齐后再交卷；如果确定直接交，再点一次交卷按钮即可。`);
      return;
    }

    setSubmitting(true);
    setSubmitWarning("");
    try {
      const res = await fetch("/api/tutor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scope: "daily",
          action: "daily_submit",
          packId: PACK_ID,
          day: dayData.day,
          studentName,
          answers,
          durationSec: Math.max(1, elapsedSec),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "交卷失败，请稍后重试");

      setReviewResult(data.result);
      setIsRetryView(Boolean(data.isRetry));
      setFirstSubHint(data.firstSubmission || null);
      setDayMode("review");
      window.scrollTo({ top: 0, behavior: "smooth" });

      // 同步刷新顶部 5 天角标状态
      const qs = new URLSearchParams({
        scope: "daily",
        action: "pack",
        packId: PACK_ID,
        studentName,
      });
      fetch(`/api/tutor?${qs.toString()}`)
        .then((r) => r.json())
        .then((d) => {
          if (Array.isArray(d.days)) setDays(d.days);
        })
        .catch(() => {});
    } catch (e) {
      setSubmitWarning(e.message || "提交出错，请检查网络后重试");
    } finally {
      setSubmitting(false);
    }
  };

  const handleRetryDay = () => {
    if (!activeDay || !studentName) return;
    fetchDay(activeDay, studentName, true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const progress = getAnsweredCount();

  return (
    <div style={{ minHeight: "100vh", background: "#f5f0e8", color: "#2a2218", paddingBottom: 48 }}>
      {/* 顶栏 */}
      <div style={{ background: "#2a2218", padding: "15px 18px 14px", color: "#f5ebd6" }}>
        <div style={{ maxWidth: 680, margin: "0 auto", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
          <div>
            <div style={{ fontSize: 10, letterSpacing: 2.5, color: "#b5a078", marginBottom: 3 }}>
              信望数理 · 彭老师 {today ? `· 今日 ${today.slice(5).replace("-", "/")}` : ""}
            </div>
            <div style={{ fontSize: 17, fontWeight: 700, lineHeight: 1.3 }}>{packInfo.title}</div>
          </div>
          {studentName && !editingName && (
            <button
              type="button"
              onClick={() => {
                setNameInput(studentName);
                setEditingName(true);
              }}
              style={{
                background: "rgba(255,255,255,0.12)",
                color: "#f5ebd6",
                border: "1px solid rgba(255,255,255,0.2)",
                borderRadius: 18,
                padding: "5px 12px",
                fontSize: 12,
                cursor: "pointer",
                whiteSpace: "nowrap",
                fontFamily: "inherit",
              }}
            >
              👤 {studentName} · 换人
            </button>
          )}
        </div>
      </div>

      <div style={{ maxWidth: 680, margin: "0 auto", padding: "16px 14px 0" }}>
        {/* 首次进页或修改姓名卡片 */}
        {(!studentName || editingName) && (
          <div style={{ background: "#fff", borderRadius: 14, padding: "20px 18px", border: "1px solid #e0d0b0", boxShadow: "0 3px 12px rgba(42,34,24,0.06)", marginBottom: 16 }}>
            <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 6 }}>
              {studentName ? "修改学生姓名" : "请输入你的姓名，开始今日基础练"}
            </div>
            <div style={{ fontSize: 12.5, color: "#7a6a4a", marginBottom: 14, lineHeight: 1.6 }}>
              浏览器会自动记住你的名字，下次点开链接直接做题，不用重复输入。
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <input
                type="text"
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && handleConfirmName()}
                placeholder="输入姓名（如：小李）"
                maxLength={20}
                style={{
                  flex: 1,
                  background: "#faf6ee",
                  border: "1px solid #d4c098",
                  borderRadius: 10,
                  padding: "11px 13px",
                  fontSize: 15,
                  outline: "none",
                  fontFamily: "inherit",
                }}
              />
              <button
                type="button"
                onClick={handleConfirmName}
                disabled={!nameInput.trim()}
                style={{
                  background: "#2a2218",
                  color: "#fef3dc",
                  border: "none",
                  borderRadius: 10,
                  padding: "0 18px",
                  fontSize: 14,
                  fontWeight: 700,
                  cursor: nameInput.trim() ? "pointer" : "default",
                  opacity: nameInput.trim() ? 1 : 0.45,
                  fontFamily: "inherit",
                }}
              >
                进入
              </button>
              {editingName && (
                <button
                  type="button"
                  onClick={() => setEditingName(false)}
                  style={{
                    background: "transparent",
                    color: "#8a7a5a",
                    border: "1px solid #d8c8a0",
                    borderRadius: 10,
                    padding: "0 12px",
                    fontSize: 13,
                    cursor: "pointer",
                    fontFamily: "inherit",
                  }}
                >
                  取消
                </button>
              )}
            </div>
          </div>
        )}

        {/* 5 天日期切换条 */}
        {loadingPack ? (
          <div style={{ textAlign: "center", padding: 24, color: "#8a7a5a", fontSize: 13 }}>正在同步每日练习进度…</div>
        ) : packError ? (
          <div style={{ background: "#fdecec", border: "1px solid #f0b0b0", borderRadius: 12, padding: 14, color: "#b03030", fontSize: 13, marginBottom: 14 }}>
            ⚠ {packError}
          </div>
        ) : (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(5, minmax(0, 1fr))", gap: 6, marginBottom: 16 }}>
            {days.map((d) => {
              const isSelected = activeDay === d.day;
              const isDone = d.state === "done";
              const isToday = d.state === "today";
              const isOverdue = d.state === "overdue";
              const isLocked = !d.unlocked;

              let bg = "#fff";
              let border = isSelected ? "2px solid #2a2218" : "1px solid #dfd0b4";
              let badgeBg = "#ece4d4";
              let badgeColor = "#7a6a4a";
              let badgeText = `${d.dateLabel}解`;

              if (isDone) {
                bg = isSelected ? "#eef7ee" : "#f6fbf6";
                border = isSelected ? "2px solid #2e7d32" : "1px solid #b8dcb8";
                badgeBg = "#2e7d32";
                badgeColor = "#fff";
                badgeText = `✓ ${d.submission.correctCount}/${d.submission.totalCount}`;
              } else if (isToday) {
                bg = isSelected ? "#2a2218" : "#fffaf0";
                border = isSelected ? "2px solid #2a2218" : "1px solid #c8a050";
                badgeBg = isSelected ? "#e5b860" : "#2a2218";
                badgeColor = isSelected ? "#2a2218" : "#fef3dc";
                badgeText = "今日";
              } else if (isOverdue) {
                bg = isSelected ? "#fff4e5" : "#fffaf4";
                border = isSelected ? "2px solid #d07020" : "1px solid #ebb888";
                badgeBg = "#d07020";
                badgeColor = "#fff";
                badgeText = "待补";
              } else if (isLocked) {
                bg = "#efeae0";
                border = "1px solid #ddd4c4";
                badgeBg = "#dcd3c2";
                badgeColor = "#8a7e68";
                badgeText = `🔒${d.dateLabel}`;
              }

              const titleColor = isToday && isSelected ? "#fef3dc" : isLocked ? "#9a8e78" : "#2a2218";
              const subColor = isToday && isSelected ? "#cfc0a0" : "#8a7a5a";

              return (
                <button
                  key={d.day}
                  type="button"
                  onClick={() => handleSelectDay(d)}
                  style={{
                    background: bg,
                    border,
                    borderRadius: 11,
                    padding: "8px 4px",
                    textAlign: "center",
                    cursor: isLocked ? "default" : "pointer",
                    opacity: isLocked ? 0.78 : 1,
                    fontFamily: "inherit",
                  }}
                >
                  <div style={{ fontSize: 12.5, fontWeight: 700, color: titleColor }}>{d.label}</div>
                  <div style={{ fontSize: 10.5, color: subColor, margin: "2px 0 5px" }}>{d.dateLabel}</div>
                  <div style={{ display: "inline-block", background: badgeBg, color: badgeColor, fontSize: 10, fontWeight: 700, padding: "2px 6px", borderRadius: 8 }}>
                    {badgeText}
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {/* 主内容区（需先填姓名） */}
        {studentName && !editingName && (
          <>
            {dayMode === "loading" && (
              <div style={{ background: "#fff", borderRadius: 14, padding: 32, textAlign: "center", color: "#8a7a5a", fontSize: 13.5, border: "1px solid #e0d0b0" }}>
                正在加载题目…
              </div>
            )}

            {dayMode === "locked" && (
              <div style={{ background: "#fff", borderRadius: 14, padding: "32px 20px", textAlign: "center", border: "1px solid #e0d0b0" }}>
                <div style={{ fontSize: 32, marginBottom: 10 }}>🔒</div>
                <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 6 }}>这一天的练习还没到解锁时间</div>
                <div style={{ fontSize: 13, color: "#7a6a4a", lineHeight: 1.7 }}>{dayError}</div>
              </div>
            )}

            {dayMode === "error" && (
              <div style={{ background: "#fdecec", border: "1px solid #f0b0b0", borderRadius: 14, padding: 18, color: "#b03030", fontSize: 13 }}>
                ⚠ {dayError}
              </div>
            )}

            {/* ── 做题界面 ── */}
            {dayMode === "quiz" && dayData && (
              <div>
                {/* 当天说明条 */}
                <div style={{ background: "#faf6ee", border: "1px solid #dfd0b4", borderRadius: 12, padding: "12px 15px", marginBottom: 14, display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
                  <div>
                    <div style={{ fontSize: 14.5, fontWeight: 700, color: "#2a2218" }}>
                      {dayData.label}：{dayData.topic}
                    </div>
                    <div style={{ fontSize: 12, color: "#7a6a4a", marginTop: 2 }}>
                      全部做完统一交卷 · 分数和根式请化到最简（未化简直接判错）
                    </div>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <span style={{ background: "#efe6d4", color: "#5a4a2a", fontSize: 12, fontWeight: 600, padding: "4px 10px", borderRadius: 14 }}>
                      ⏱ {fmtTimer(elapsedSec)}
                    </span>
                    <span style={{ background: "#2a2218", color: "#fef3dc", fontSize: 12, fontWeight: 700, padding: "4px 10px", borderRadius: 14 }}>
                      {progress.done}/{progress.total}
                    </span>
                  </div>
                </div>

                {/* 逐题卡片 */}
                {dayData.questions.map((q, qIdx) => (
                  <div
                    key={q.id}
                    style={{
                      background: "#fff",
                      borderRadius: 14,
                      padding: "16px 16px 14px",
                      marginBottom: 12,
                      border: "1px solid #e4d6bc",
                      boxShadow: "0 2px 8px rgba(42,34,24,0.04)",
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
                        <span style={{ background: "#2a2218", color: "#fef3dc", width: 22, height: 22, borderRadius: "50%", fontSize: 12, fontWeight: 700, display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
                          {qIdx + 1}
                        </span>
                        <span style={{ fontSize: 11.5, fontWeight: 700, color: q.type === "choice" ? "#3a6ea5" : "#a85a18", background: q.type === "choice" ? "#eaf2fb" : "#fdf1e3", padding: "2px 8px", borderRadius: 8 }}>
                          {q.type === "choice" ? "单选题" : "填空题"}
                        </span>
                      </div>
                      <span style={{ fontSize: 11, color: "#9a8a6a" }}>{q.tag}</span>
                    </div>

                    <div style={{ fontSize: 15, lineHeight: 1.85, color: "#2a2218", marginBottom: 14 }}>
                      <MathText>{q.stem}</MathText>
                    </div>

                    {/* 选择题选项 */}
                    {q.type === "choice" && (
                      <div style={{ display: "grid", gap: 8 }}>
                        {(q.options || []).map((opt) => {
                          const picked = answers[q.id] === opt.key;
                          return (
                            <button
                              key={opt.key}
                              type="button"
                              onClick={() => setChoiceAnswer(q.id, opt.key)}
                              style={{
                                display: "flex",
                                alignItems: "center",
                                gap: 10,
                                textAlign: "left",
                                width: "100%",
                                padding: "11px 13px",
                                borderRadius: 10,
                                border: picked ? "2px solid #2a2218" : "1px solid #dfd3bd",
                                background: picked ? "#f7eedb" : "#fdfbf7",
                                cursor: "pointer",
                                fontFamily: "inherit",
                              }}
                            >
                              <span
                                style={{
                                  width: 24,
                                  height: 24,
                                  borderRadius: "50%",
                                  flexShrink: 0,
                                  display: "inline-flex",
                                  alignItems: "center",
                                  justifyContent: "center",
                                  fontSize: 12.5,
                                  fontWeight: 700,
                                  background: picked ? "#2a2218" : "#ebe2d0",
                                  color: picked ? "#fef3dc" : "#5a4a30",
                                }}
                              >
                                {opt.key}
                              </span>
                              <span style={{ fontSize: 14.5, lineHeight: 1.65, color: "#2a2218", flex: 1 }}>
                                <MathText>{opt.text}</MathText>
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {/* 填空题输入框 + 快捷符号栏 + 实时公式预览 */}
                    {q.type === "blank" && (
                      <div>
                        <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginBottom: 10 }}>
                          {(q.blanks || []).map((b, bIdx) => {
                            const val = Array.isArray(answers[q.id]) ? answers[q.id][bIdx] || "" : "";
                            const isFocused = focusedBlank?.qid === q.id && focusedBlank?.idx === bIdx;
                            const showPreview = /[\/√±\-]/.test(val);
                            return (
                              <div key={bIdx} style={{ flex: "1 1 130px", minWidth: 130 }}>
                                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                                  <span style={{ fontSize: 14, fontWeight: 700, color: "#4a3a20", whiteSpace: "nowrap" }}>
                                    {b.label}
                                  </span>
                                  <input
                                    type="text"
                                    inputMode="text"
                                    autoComplete="off"
                                    value={val}
                                    onFocus={() => setFocusedBlank({ qid: q.id, idx: bIdx })}
                                    onChange={(e) => setBlankAnswer(q.id, bIdx, e.target.value)}
                                    placeholder={b.placeholder || "填最简数"}
                                    style={{
                                      width: "100%",
                                      background: isFocused ? "#fffdf8" : "#faf6ee",
                                      border: isFocused ? "2px solid #2a2218" : "1px solid #d4c098",
                                      borderRadius: 9,
                                      padding: "9px 11px",
                                      fontSize: 15,
                                      outline: "none",
                                      fontFamily: "inherit",
                                    }}
                                  />
                                </div>
                                {showPreview && (
                                  <div style={{ fontSize: 12.5, color: "#6a5430", marginTop: 5, paddingLeft: 4 }}>
                                    实时预览：<MathText>{formatPreviewLatex(val)}</MathText>
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>

                        {/* 数学符号快捷栏 */}
                        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", paddingTop: 4 }}>
                          <span style={{ fontSize: 11, color: "#9a8a6a" }}>快捷符号：</span>
                          {[
                            { label: "− 负号", val: "-" },
                            { label: "/ 分数线", val: "/" },
                            { label: "±", val: "±" },
                            { label: "√ 根号", val: "√" },
                            { label: "⌫ 退格", val: "BACKSPACE" },
                          ].map((btn) => (
                            <button
                              key={btn.label}
                              type="button"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => insertSymbolToBlank(q.id, 0, btn.val)}
                              style={{
                                background: "#f2eadb",
                                border: "1px solid #d8c8a8",
                                borderRadius: 7,
                                padding: "5px 9px",
                                fontSize: 12,
                                fontWeight: 600,
                                color: "#4a3a20",
                                cursor: "pointer",
                                fontFamily: "inherit",
                              }}
                            >
                              {btn.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                ))}

                {/* 交卷区 */}
                {submitWarning && (
                  <div style={{ background: "#fff3e0", border: "1px solid #f0b868", borderRadius: 10, padding: "10px 13px", color: "#9a5010", fontSize: 12.5, lineHeight: 1.6, marginBottom: 10 }}>
                    💡 {submitWarning}
                  </div>
                )}

                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => handleSubmit(Boolean(submitWarning))}
                  style={{
                    width: "100%",
                    background: "#2a2218",
                    color: "#fef3dc",
                    border: "none",
                    borderRadius: 12,
                    padding: "14px 16px",
                    fontSize: 15.5,
                    fontWeight: 700,
                    cursor: submitting ? "default" : "pointer",
                    opacity: submitting ? 0.65 : 1,
                    fontFamily: "inherit",
                    boxShadow: "0 4px 14px rgba(42,34,24,0.18)",
                  }}
                >
                  {submitting
                    ? "正在判分并生成解析…"
                    : submitWarning
                    ? `确认现在交卷（已答 ${progress.done}/${progress.total} 题）`
                    : `交卷，查看对错与解析（已答 ${progress.done}/${progress.total} 题）`}
                </button>
              </div>
            )}

            {/* ── 交卷复盘界面 ── */}
            {dayMode === "review" && reviewResult && (
              <div>
                {/* 成绩总览卡 */}
                <div
                  style={{
                    background: reviewResult.wrongCount === 0 ? "#e8f5e9" : "#fffaf0",
                    border: "2px solid " + (reviewResult.wrongCount === 0 ? "#4caf50" : "#e0a040"),
                    borderRadius: 14,
                    padding: "16px 18px",
                    marginBottom: 14,
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
                    <div>
                      <div style={{ fontSize: 12, color: "#7a6a4a", marginBottom: 4 }}>
                        {dayData?.label} · {dayData?.topic}
                        {reviewResult.onTime === false ? "（补做完成）" : "（按时完成）"}
                      </div>
                      <div style={{ fontSize: 22, fontWeight: 800, color: reviewResult.wrongCount === 0 ? "#2e7d32" : "#2a2218" }}>
                        对 {reviewResult.correctCount} 道，错 {reviewResult.wrongCount} 道
                        <span style={{ fontSize: 13.5, fontWeight: 500, color: "#7a6a4a", marginLeft: 8 }}>
                          共 {reviewResult.totalCount} 道
                        </span>
                      </div>
                    </div>
                    <div style={{ fontSize: 12.5, color: "#6a5a3a", background: "rgba(255,255,255,0.75)", padding: "6px 11px", borderRadius: 10, border: "1px solid #e0d2b8" }}>
                      用时 {fmtDuration(reviewResult.durationSec)}
                    </div>
                  </div>

                  {isRetryView && firstSubHint && (
                    <div style={{ marginTop: 10, fontSize: 12, color: "#7a5a20", background: "#fdf0d5", padding: "6px 10px", borderRadius: 8 }}>
                      本次为重做自测巩固，老师后台仍保留你的首次提交成绩（首次对 {firstSubHint.correctCount}/{firstSubHint.totalCount} 道）。
                    </div>
                  )}

                  {reviewResult.wrongCount > 0 && (
                    <div style={{ marginTop: 12, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <button
                        type="button"
                        onClick={() => setOnlyWrongFilter((v) => !v)}
                        style={{
                          background: onlyWrongFilter ? "#c62828" : "#fff",
                          color: onlyWrongFilter ? "#fff" : "#c62828",
                          border: "1px solid #e57373",
                          borderRadius: 8,
                          padding: "6px 12px",
                          fontSize: 12.5,
                          fontWeight: 600,
                          cursor: "pointer",
                          fontFamily: "inherit",
                        }}
                      >
                        {onlyWrongFilter ? "✓ 仅看错题（点此看全部）" : `只看错的 ${reviewResult.wrongCount} 道题`}
                      </button>
                      <button
                        type="button"
                        onClick={handleRetryDay}
                        style={{
                          background: "#2a2218",
                          color: "#fef3dc",
                          border: "none",
                          borderRadius: 8,
                          padding: "6px 12px",
                          fontSize: 12.5,
                          fontWeight: 600,
                          cursor: "pointer",
                          fontFamily: "inherit",
                        }}
                      >
                        🔁 看完解析，再重练一遍
                      </button>
                    </div>
                  )}
                </div>

                {/* 逐题对错与解析 */}
                {(reviewResult.details || []).map((item, idx) => {
                  if (onlyWrongFilter && item.correct) return null;
                  return (
                    <div
                      key={item.id}
                      style={{
                        background: "#fff",
                        borderRadius: 14,
                        padding: "15px 16px",
                        marginBottom: 12,
                        border: item.correct ? "1px solid #c4e2c4" : "1.5px solid #e57373",
                        borderLeft: "5px solid " + (item.correct ? "#43a047" : "#d32f2f"),
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
                          <span style={{ background: item.correct ? "#2e7d32" : "#c62828", color: "#fff", fontSize: 11.5, fontWeight: 700, padding: "2px 9px", borderRadius: 10 }}>
                            {item.correct ? "✓ 做对了" : "✗ 做错了"}
                          </span>
                          <span style={{ fontSize: 13, fontWeight: 700, color: "#4a3a20" }}>第 {idx + 1} 题</span>
                        </div>
                        <span style={{ fontSize: 11, color: "#8a7a5a" }}>{item.tag}</span>
                      </div>

                      <div style={{ fontSize: 14.5, lineHeight: 1.85, color: "#2a2218", marginBottom: 10 }}>
                        <MathText>{item.stem}</MathText>
                      </div>

                      {/* 选择题复盘选项列表 */}
                      {item.type === "choice" && Array.isArray(item.options) && (
                        <div style={{ display: "grid", gap: 6, marginBottom: 10 }}>
                          {item.options.map((opt) => {
                            const isCorrectOpt = opt.key === item.correctAnswer;
                            const isUserWrong = opt.key === item.userAnswer && !item.correct;
                            let bg = "#faf8f4";
                            let border = "1px solid #e6dcc8";
                            if (isCorrectOpt) {
                              bg = "#eaf7eb";
                              border = "1.5px solid #4caf50";
                            } else if (isUserWrong) {
                              bg = "#fdecec";
                              border = "1.5px solid #e57373";
                            }
                            return (
                              <div key={opt.key} style={{ background: bg, border, borderRadius: 8, padding: "7px 11px", fontSize: 13.5, display: "flex", alignItems: "center", gap: 8 }}>
                                <strong style={{ color: isCorrectOpt ? "#2e7d32" : isUserWrong ? "#c62828" : "#6a5a3a" }}>{opt.key}.</strong>
                                <span style={{ flex: 1 }}><MathText>{opt.text}</MathText></span>
                                {isCorrectOpt && <span style={{ fontSize: 11, color: "#2e7d32", fontWeight: 700 }}>正确答案</span>}
                                {isUserWrong && <span style={{ fontSize: 11, color: "#c62828", fontWeight: 700 }}>你选了这项</span>}
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {/* 填空题对错对照 */}
                      {item.type === "blank" && (
                        <div style={{ background: "#faf6ee", borderRadius: 9, padding: "10px 12px", marginBottom: 10, fontSize: 13.5, lineHeight: 1.75 }}>
                          <div>
                            你的作答：
                            <span style={{ color: item.correct ? "#2e7d32" : "#c62828", fontWeight: 700 }}>
                              {item.userAnswer}
                            </span>
                          </div>
                          {!item.correct && (
                            <div style={{ marginTop: 3 }}>
                              标准答案：
                              <span style={{ color: "#2e7d32", fontWeight: 700 }}>
                                <MathText>{item.correctAnswer}</MathText>
                              </span>
                            </div>
                          )}
                        </div>
                      )}

                      {/* 未化简/错因专项红字提醒 */}
                      {!item.correct && item.reason && item.reason !== "选项有误" && item.reason !== "结果有误" && item.reason !== "数值有误" && (
                        <div style={{ background: "#fdecec", color: "#b71c1c", fontSize: 12.5, fontWeight: 700, padding: "7px 10px", borderRadius: 8, marginBottom: 10 }}>
                          ⚠ {item.reason}
                        </div>
                      )}

                      {/* 详细解析 */}
                      <div style={{ background: "#f7f3ea", border: "1px solid #e2d5bc", borderRadius: 10, padding: "10px 12px", fontSize: 13.5, color: "#3a2e18", lineHeight: 1.8 }}>
                        <div style={{ fontSize: 11.5, fontWeight: 700, color: "#7a5e28", marginBottom: 4 }}>📖 思路解析</div>
                        <MathText>{item.explanation}</MathText>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
