import { useState, useEffect } from "react";
import { MathText } from "../components/MathText.jsx";
import { getSavedTeacherPassword, saveTeacherPassword, clearSavedTeacherPassword } from "../teacherAuth.js";

const PACK_ID = "g8-eq-w1";

function fmtTime(ts) {
  if (!ts) return "";
  const d = new Date(ts);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function fmtDuration(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  if (m <= 0) return `${r}秒`;
  return `${m}分${String(r).padStart(2, "0")}秒`;
}

export default function DailyQuizTeacher({ initialPassword = "" }) {
  const initPw = initialPassword || getSavedTeacherPassword();
  const [password, setPassword] = useState(initPw);
  const [pwInput, setPwInput] = useState("");
  const [authed, setAuthed] = useState(Boolean(initPw));
  const [authErr, setAuthErr] = useState("");
  const [loading, setLoading] = useState(false);

  const [today, setToday] = useState("");
  const [pack, setPack] = useState(null);
  const [records, setRecords] = useState([]);
  const [tab, setTab] = useState("matrix"); // matrix | wrongs | preview
  const [copied, setCopied] = useState(false);

  // 单条记录详情抽屉
  const [selectedId, setSelectedId] = useState(null);
  const [detail, setDetail] = useState(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [previewDay, setPreviewDay] = useState(1);

  const studentUrl =
    typeof window !== "undefined"
      ? `${window.location.origin}/?page=g8-daily`
      : "https://www.xinwang-math.com/?page=g8-daily";

  const loadData = async (pw) => {
    setLoading(true);
    setAuthErr("");
    try {
      const qs = new URLSearchParams({
        scope: "daily",
        action: "teacher",
        packId: PACK_ID,
        password: pw,
      });
      const res = await fetch(`/api/tutor?${qs.toString()}`);
      const data = await res.json().catch(() => ({}));
      if (res.status === 401 || res.status === 403) {
        clearSavedTeacherPassword();
        setPassword("");
        setAuthed(false);
        setAuthErr(data.error || "密码错误，请重试");
        return;
      }
      if (!res.ok) throw new Error(data.error || "加载后台失败");
      saveTeacherPassword(pw);
      setPassword(pw);
      setAuthed(true);
      setToday(data.today || "");
      setPack(data.pack || null);
      setRecords(Array.isArray(data.records) ? data.records : []);
    } catch (e) {
      setAuthErr(e.message || "网络异常");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const usePw = initialPassword || getSavedTeacherPassword();
    if (usePw) {
      loadData(usePw);
    }
  }, [initialPassword]);

  const openDetail = async (id) => {
    if (selectedId === id) {
      setSelectedId(null);
      setDetail(null);
      return;
    }
    setSelectedId(id);
    setDetail(null);
    setLoadingDetail(true);
    try {
      const qs = new URLSearchParams({
        scope: "daily",
        action: "teacher",
        packId: PACK_ID,
        password,
        id,
      });
      const res = await fetch(`/api/tutor?${qs.toString()}`);
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.value) setDetail(data.value);
    } finally {
      setLoadingDetail(false);
    }
  };

  const deleteRecord = async (id) => {
    if (!window.confirm("确定删除这条练习记录？（常用于清理测试数据）")) return;
    try {
      const res = await fetch("/api/tutor", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scope: "daily", packId: PACK_ID, id, password }),
      });
      if (res.ok) {
        if (selectedId === id) {
          setSelectedId(null);
          setDetail(null);
        }
        loadData(password);
      }
    } catch {}
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(studentUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {}
  };

  // 登录界面
  if (!authed) {
    return (
      <div style={{ minHeight: "100vh", background: "#f5f0e8", display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
        <div style={{ background: "#fff", borderRadius: 16, padding: "30px 24px", maxWidth: 360, width: "100%", boxShadow: "0 4px 20px rgba(42,34,24,0.08)", border: "1px solid #e4d6bc" }}>
          <div style={{ textAlign: "center", marginBottom: 20 }}>
            <div style={{ fontSize: 11, letterSpacing: 2.5, color: "#9a8a6a", marginBottom: 4 }}>信望数理 · 彭老师</div>
            <div style={{ fontSize: 18, fontWeight: 700, color: "#2a2218" }}>初二每日基础练 · 教师后台</div>
          </div>
          <input
            type="password"
            value={pwInput}
            onChange={(e) => setPwInput(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && loadData(pwInput)}
            placeholder="请输入教师后台密码"
            style={{ width: "100%", background: "#faf6ee", border: "1px solid #d8c8a0", borderRadius: 10, padding: "12px 14px", fontSize: 15, outline: "none", marginBottom: 12, fontFamily: "inherit" }}
          />
          {authErr && <div style={{ color: "#c03030", fontSize: 12.5, marginBottom: 10 }}>⚠ {authErr}</div>}
          <button
            type="button"
            onClick={() => loadData(pwInput)}
            disabled={loading || !pwInput}
            style={{ width: "100%", background: "#2a2218", color: "#fef3dc", border: "none", borderRadius: 10, padding: 13, fontSize: 15, fontWeight: 700, cursor: "pointer", opacity: loading || !pwInput ? 0.6 : 1, fontFamily: "inherit" }}
          >
            {loading ? "登录中…" : "进入统计后台"}
          </button>
        </div>
      </div>
    );
  }

  // 按学生整理 5 天矩阵
  const days = pack?.days || [];
  const studentMap = new Map();
  records.forEach((r) => {
    const name = r.studentName || "未命名";
    if (!studentMap.has(name)) studentMap.set(name, {});
    studentMap.get(name)[r.day] = r;
  });
  const students = Array.from(studentMap.keys());

  // 统计高频错题
  const questionMeta = {};
  days.forEach((d) => {
    d.questions.forEach((q, idx) => {
      questionMeta[q.id] = { day: d.day, dayLabel: d.label, num: idx + 1, tag: q.tag, stem: q.stem };
    });
  });
  const wrongStatMap = new Map();
  records.forEach((r) => {
    (r.wrongQuestionIds || []).forEach((qid) => {
      if (!wrongStatMap.has(qid)) wrongStatMap.set(qid, { qid, count: 0, students: [] });
      const entry = wrongStatMap.get(qid);
      entry.count += 1;
      if (!entry.students.includes(r.studentName)) entry.students.push(r.studentName);
    });
  });
  const wrongRanking = Array.from(wrongStatMap.values()).sort((a, b) => b.count - a.count);

  const curPreviewDayObj = days.find((d) => d.day === previewDay) || days[0];

  return (
    <div style={{ minHeight: "100vh", background: "#f5f0e8", color: "#2a2218", paddingBottom: 48 }}>
      {/* 顶栏 */}
      <div style={{ background: "#2a2218", padding: "15px 18px", color: "#f5ebd6" }}>
        <div style={{ maxWidth: 860, margin: "0 auto", display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
          <div>
            <div style={{ fontSize: 10.5, letterSpacing: 2.5, color: "#b5a078", marginBottom: 2 }}>
              信望数理 · 教师后台 · 今日 {today}
            </div>
            <div style={{ fontSize: 17, fontWeight: 700 }}>{pack?.title || "初二每日基础练"}</div>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button
              type="button"
              onClick={copyLink}
              style={{ background: "#e5b860", color: "#2a2218", border: "none", borderRadius: 8, padding: "7px 12px", fontSize: 12.5, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" }}
            >
              {copied ? "✓ 已复制学生链接" : "🔗 复制学生固定链接"}
            </button>
            <button
              type="button"
              onClick={() => loadData(password)}
              style={{ background: "rgba(255,255,255,0.14)", color: "#fef3dc", border: "1px solid rgba(255,255,255,0.22)", borderRadius: 8, padding: "7px 12px", fontSize: 12.5, cursor: "pointer", fontFamily: "inherit" }}
            >
              刷新
            </button>
          </div>
        </div>
      </div>

      <div style={{ maxWidth: 860, margin: "0 auto", padding: "16px 14px 0" }}>
        {/* 视图切换 */}
        <div style={{ display: "flex", gap: 8, marginBottom: 16, flexWrap: "wrap" }}>
          {[
            { id: "matrix", label: `📊 完成总览（${students.length}人 · ${records.length}份）` },
            { id: "wrongs", label: `🎯 高频错题榜（${wrongRanking.length}题）` },
            { id: "preview", label: "📚 全部 5 天题库预览" },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              style={{
                background: tab === t.id ? "#2a2218" : "#fff",
                color: tab === t.id ? "#fef3dc" : "#5a4a30",
                border: "1px solid " + (tab === t.id ? "#2a2218" : "#dfd0b4"),
                borderRadius: 10,
                padding: "9px 14px",
                fontSize: 13,
                fontWeight: 700,
                cursor: "pointer",
                fontFamily: "inherit",
              }}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* ── 标签1：完成总览矩阵 ── */}
        {tab === "matrix" && (
          <div>
            {students.length === 0 ? (
              <div style={{ background: "#fff", borderRadius: 14, padding: "36px 20px", textAlign: "center", color: "#8a7a5a", border: "1px solid #e0d0b0" }}>
                还没有学生提交记录。可以先点右上角「复制学生固定链接」自己打开第 1 天测试一轮。
              </div>
            ) : (
              <div style={{ background: "#fff", borderRadius: 14, padding: 14, border: "1px solid #e0d0b0", overflowX: "auto", marginBottom: 16 }}>
                <div style={{ fontSize: 12, color: "#7a6a4a", marginBottom: 10 }}>
                  点击任意有成绩的格子，即可在下方展开该生该天的逐题作答与错因明细（仅保留首次真实提交成绩）。
                </div>
                <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 540 }}>
                  <thead>
                    <tr style={{ background: "#faf6ee", borderBottom: "1.5px solid #dfd0b4" }}>
                      <th style={{ textAlign: "left", padding: "9px 10px", fontSize: 12.5, color: "#5a4a30" }}>学生</th>
                      {days.map((d) => (
                        <th key={d.day} style={{ textAlign: "center", padding: "9px 6px", fontSize: 12, color: "#5a4a30" }}>
                          <div>{d.label}</div>
                          <div style={{ fontSize: 10.5, fontWeight: 400, color: "#9a8a6a" }}>{d.dateLabel}</div>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {students.map((name) => {
                      const row = studentMap.get(name) || {};
                      return (
                        <tr key={name} style={{ borderBottom: "1px solid #eee4d0" }}>
                          <td style={{ padding: "10px", fontWeight: 700, fontSize: 14 }}>{name}</td>
                          {days.map((d) => {
                            const rec = row[d.day];
                            const unlocked = today >= d.unlockDate;
                            if (!rec) {
                              return (
                                <td key={d.day} style={{ textAlign: "center", padding: "8px 4px", fontSize: 11.5, color: "#b0a288" }}>
                                  {unlocked ? "未交" : "未解锁"}
                                </td>
                              );
                            }
                            const allRight = rec.wrongCount === 0;
                            const isSel = selectedId === rec.id;
                            return (
                              <td key={d.day} style={{ textAlign: "center", padding: "6px 4px" }}>
                                <button
                                  type="button"
                                  onClick={() => openDetail(rec.id)}
                                  style={{
                                    background: allRight ? "#e8f5e9" : "#fff3e0",
                                    border: isSel ? "2px solid #2a2218" : "1px solid " + (allRight ? "#81c784" : "#ffb74d"),
                                    borderRadius: 9,
                                    padding: "6px 8px",
                                    cursor: "pointer",
                                    minWidth: 74,
                                    fontFamily: "inherit",
                                  }}
                                >
                                  <div style={{ fontSize: 13.5, fontWeight: 800, color: allRight ? "#2e7d32" : "#c65a10" }}>
                                    {rec.correctCount}/{rec.totalCount}
                                    {!rec.onTime && <span style={{ fontSize: 10, background: "#1976d2", color: "#fff", padding: "1px 4px", borderRadius: 4, marginLeft: 4 }}>补</span>}
                                  </div>
                                  <div style={{ fontSize: 10.5, color: "#7a6a4a", marginTop: 2 }}>{fmtDuration(rec.durationSec)}</div>
                                </button>
                              </td>
                            );
                          })}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {/* 单条作答明细展开区 */}
            {selectedId && (
              <div style={{ background: "#fff", borderRadius: 14, padding: 16, border: "1.5px solid #2a2218" }}>
                {loadingDetail ? (
                  <div style={{ textAlign: "center", padding: 20, color: "#8a7a5a" }}>正在读取逐题作答明细…</div>
                ) : detail ? (
                  <div>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8, marginBottom: 14, paddingBottom: 10, borderBottom: "1px solid #ece2cf" }}>
                      <div>
                        <span style={{ fontSize: 16, fontWeight: 800, marginRight: 8 }}>{detail.studentName}</span>
                        <span style={{ fontSize: 13.5, color: "#5a4a30" }}>
                          {detail.dayLabel}（{detail.topic}）· 对 {detail.correctCount}/{detail.totalCount} 题 · 用时 {fmtDuration(detail.durationSec)}
                        </span>
                        <div style={{ fontSize: 11.5, color: "#9a8a6a", marginTop: 3 }}>
                          首次提交：{fmtTime(detail.submittedAt)} {detail.onTime ? "（按时）" : "（补做）"}
                          {detail.retryCount > 0 ? ` · 课后自主重练 ${detail.retryCount} 次` : ""}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => deleteRecord(detail.id)}
                        style={{ background: "#fdecec", color: "#c62828", border: "1px solid #f2b4b4", borderRadius: 7, padding: "5px 10px", fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}
                      >
                        删除记录
                      </button>
                    </div>

                    {(detail.details || []).map((it, i) => (
                      <div
                        key={it.id}
                        style={{
                          background: it.correct ? "#f8fcf8" : "#fff6f6",
                          border: "1px solid " + (it.correct ? "#cde6cd" : "#f0b4b4"),
                          borderRadius: 10,
                          padding: "10px 12px",
                          marginBottom: 8,
                          fontSize: 13.5,
                        }}
                      >
                        <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
                          <strong>
                            {it.correct ? "✓" : "✗"} 第 {i + 1} 题（{it.tag}）
                          </strong>
                          {!it.correct && it.reason && (
                            <span style={{ fontSize: 11.5, color: "#c62828", fontWeight: 700 }}>{it.reason}</span>
                          )}
                        </div>
                        <div style={{ color: "#3a2e18", marginBottom: 6, lineHeight: 1.7 }}>
                          <MathText>{it.stem}</MathText>
                        </div>
                        <div style={{ fontSize: 12.5, color: "#5a4a30" }}>
                          学生作答：<strong style={{ color: it.correct ? "#2e7d32" : "#c62828" }}>{it.userAnswer || "(空)"}</strong>
                          {!it.correct && (
                            <span style={{ marginLeft: 14 }}>
                              标答：<strong style={{ color: "#2e7d32" }}><MathText>{it.correctAnswer}</MathText></strong>
                            </span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div style={{ color: "#b03030", fontSize: 13 }}>未读取到记录详情</div>
                )}
              </div>
            )}
          </div>
        )}

        {/* ── 标签2：高频错题榜 ── */}
        {tab === "wrongs" && (
          <div style={{ background: "#fff", borderRadius: 14, padding: 16, border: "1px solid #e0d0b0" }}>
            {wrongRanking.length === 0 ? (
              <div style={{ textAlign: "center", padding: 28, color: "#8a7a5a", fontSize: 13.5 }}>目前还没有错题记录。</div>
            ) : (
              wrongRanking.map((w) => {
                const meta = questionMeta[w.qid] || {};
                return (
                  <div key={w.qid} style={{ padding: "12px 0", borderBottom: "1px solid #eee4d0" }}>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 6 }}>
                      <span style={{ fontWeight: 700, fontSize: 13.5, color: "#c62828" }}>
                        {meta.dayLabel} 第 {meta.num} 题 · {meta.tag}
                      </span>
                      <span style={{ background: "#fdecec", color: "#c62828", fontSize: 12, fontWeight: 700, padding: "2px 9px", borderRadius: 10 }}>
                        错 {w.count} 人：{w.students.join("、")}
                      </span>
                    </div>
                    <div style={{ fontSize: 13.5, color: "#3a2e18", lineHeight: 1.75 }}>
                      <MathText>{meta.stem || w.qid}</MathText>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}

        {/* ── 标签3：全部 5 天题库预览（教师不受锁限制） ── */}
        {tab === "preview" && (
          <div>
            <div style={{ display: "flex", gap: 6, marginBottom: 12, flexWrap: "wrap" }}>
              {days.map((d) => (
                <button
                  key={d.day}
                  type="button"
                  onClick={() => setPreviewDay(d.day)}
                  style={{
                    background: previewDay === d.day ? "#2a2218" : "#fff",
                    color: previewDay === d.day ? "#fef3dc" : "#5a4a30",
                    border: "1px solid #dfd0b4",
                    borderRadius: 8,
                    padding: "6px 12px",
                    fontSize: 12.5,
                    fontWeight: 700,
                    cursor: "pointer",
                    fontFamily: "inherit",
                  }}
                >
                  {d.label}（{d.dateLabel}）
                </button>
              ))}
            </div>

            {curPreviewDayObj && (
              <div>
                <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 10, color: "#4a3a20" }}>
                  {curPreviewDayObj.label}（{curPreviewDayObj.unlockDate} 自动解锁）：{curPreviewDayObj.topic}
                </div>
                {curPreviewDayObj.questions.map((q, idx) => (
                  <div key={q.id} style={{ background: "#fff", borderRadius: 12, padding: 14, marginBottom: 10, border: "1px solid #e0d0b0" }}>
                    <div style={{ fontSize: 12, color: "#8a7a5a", marginBottom: 6 }}>
                      第 {idx + 1} 题 · {q.type === "choice" ? "单选" : "填空"} · {q.tag}
                    </div>
                    <div style={{ fontSize: 14.5, lineHeight: 1.8, marginBottom: 8 }}>
                      <MathText>{q.stem}</MathText>
                    </div>
                    {q.type === "choice" && (
                      <div style={{ display: "grid", gap: 4, marginBottom: 8, fontSize: 13.5 }}>
                        {q.options.map((o) => (
                          <div key={o.key} style={{ color: o.key === q.answer ? "#2e7d32" : "#4a3a20", fontWeight: o.key === q.answer ? 700 : 400 }}>
                            {o.key}. <MathText>{o.text}</MathText> {o.key === q.answer ? " ✓" : ""}
                          </div>
                        ))}
                      </div>
                    )}
                    {q.type === "blank" && (
                      <div style={{ fontSize: 13.5, color: "#2e7d32", fontWeight: 700, marginBottom: 8 }}>
                        标答：<MathText>{q.blanks.map((b) => `${b.label} $${b.canonicalDisplay}$`).join("，")}</MathText>
                      </div>
                    )}
                    <div style={{ background: "#faf6ee", borderRadius: 8, padding: "8px 10px", fontSize: 13, color: "#5a4a30", lineHeight: 1.7 }}>
                      解析：<MathText>{q.explanation}</MathText>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
