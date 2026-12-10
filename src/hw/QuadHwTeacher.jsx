import { useState, useEffect, useMemo } from "react";
import { MathBlock } from "../components/MathText.jsx";
import SheetImageViewer from "../exam/SheetImageViewer.jsx";
import { QUAD_HW_PACK_ID, QUAD_HW_QUESTIONS } from "./quadHwCatalog.js";
import { getSavedTeacherPassword, saveTeacherPassword, clearSavedTeacherPassword } from "../teacherAuth.js";

function fmtTime(ts) {
  if (!ts) return "";
  const d = new Date(ts);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

const CELL_STYLE = {
  pass_first: { bg: "#dcf4e3", color: "#1d6b32", border: "#84cc97", text: "✓" },
  pass_fixed: { bg: "#dcecfc", color: "#195694", border: "#85b9eb", text: "改✓" },
  needs_fix: { bg: "#fde6de", color: "#b03212", border: "#eb9b80", text: "✗" },
  blank: { bg: "#efeae0", color: "#78684c", border: "#cfc1a5", text: "空" },
};

export default function QuadHwTeacher({ initialPassword = "" }) {
  const [password, setPassword] = useState(() => initialPassword || getSavedTeacherPassword());
  const [pwInput, setPwInput] = useState("");
  const [pwError, setPwError] = useState("");
  const [pwChecking, setPwChecking] = useState(false);

  const [list, setList] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [view, setView] = useState("matrix"); // matrix | ranking | timeline
  const [copied, setCopied] = useState(false);

  const [selectedId, setSelectedId] = useState("");
  const [detail, setDetail] = useState(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [viewer, setViewer] = useState(null); // { items, index, title }

  const studentShareUrl =
    typeof window !== "undefined"
      ? `${window.location.origin}/?page=quad-hw`
      : "https://www.xinwang-math.com/?page=quad-hw";

  const loadList = async (pw) => {
    const usePw = pw || password;
    if (!usePw) return;
    setLoading(true);
    setError("");
    try {
      const res = await fetch(
        `/api/tutor?scope=hw&packId=${encodeURIComponent(QUAD_HW_PACK_ID)}&password=${encodeURIComponent(usePw)}`
      );
      const data = await res.json().catch(() => ({}));
      if (res.status === 401 || res.status === 403) {
        clearSavedTeacherPassword();
        setPassword("");
        setPwError(data.error || "登录已失效，请重新输入密码");
        return;
      }
      if (!res.ok || data.error) {
        throw new Error(data.error || "加载作业统计失败");
      }
      setList(Array.isArray(data.value) ? data.value : []);
    } catch (e) {
      setError(e.message || "加载失败");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (password) loadList(password);
  }, [password]);

  const handleLogin = async () => {
    if (!pwInput.trim()) return;
    setPwChecking(true);
    setPwError("");
    try {
      const res = await fetch("/api/teacher-login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: pwInput }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok) {
        saveTeacherPassword(pwInput);
        setPassword(pwInput);
        setPwInput("");
      } else {
        setPwError(data.error || "密码错误，请重试");
      }
    } catch {
      setPwError("网络请求失败，请重试");
    } finally {
      setPwChecking(false);
    }
  };

  const openDetail = async (id) => {
    if (!id) return;
    if (selectedId === id && detail) {
      setSelectedId("");
      setDetail(null);
      return;
    }
    setSelectedId(id);
    setDetail(null);
    setLoadingDetail(true);
    try {
      const res = await fetch(
        `/api/tutor?scope=hw&packId=${encodeURIComponent(QUAD_HW_PACK_ID)}&password=${encodeURIComponent(password)}&id=${encodeURIComponent(id)}`
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.error) throw new Error(data.error || "读取详情失败");
      setDetail(data.value || null);
    } catch (e) {
      setError(e.message || "读取详情失败");
    } finally {
      setLoadingDetail(false);
    }
  };

  const deleteRecord = async (id) => {
    if (!window.confirm("确定删除这条作业提交记录吗？删除后无法恢复。")) return;
    try {
      const res = await fetch("/api/tutor", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scope: "hw", packId: QUAD_HW_PACK_ID, id, password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.error) throw new Error(data.error || "删除失败");
      if (selectedId === id) {
        setSelectedId("");
        setDetail(null);
      }
      await loadList(password);
    } catch (e) {
      setError(e.message || "删除失败");
    }
  };

  const copyShareUrl = async () => {
    try {
      await navigator.clipboard.writeText(studentShareUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (_) {
      window.prompt("请复制下方链接发到家长/学生群：", studentShareUrl);
    }
  };

  // 收集当前详情页所有照片（初拍 + 对话里的订正图），点任意一张都能全屏放大并左右切换对比
  const openPhotoViewer = (targetDataUrl) => {
    if (!detail || !targetDataUrl) return;
    const gallery = [];
    const stu = detail.studentName || "学生";
    const qLbl = detail.questionLabel || "作业";
    (detail.initialImages || []).forEach((src, i) => {
      if (src) gallery.push({ dataUrl: src, name: `${stu}_${qLbl}_初拍${i + 1}.jpg` });
    });
    let revNo = 0;
    (detail.messages || []).forEach((m) => {
      if (m && m.image) {
        revNo += 1;
        gallery.push({ dataUrl: m.image, name: `${stu}_${qLbl}_订正${revNo}.jpg` });
      }
    });
    const idx = Math.max(0, gallery.findIndex((g) => g.dataUrl === targetDataUrl));
    setViewer({
      items: gallery.length > 0 ? gallery : [{ dataUrl: targetDataUrl, name: `${stu}_${qLbl}.jpg` }],
      index: idx,
      title: `${stu} · ${detail.questionTitle || qLbl}`,
    });
  };

  // 聚合：每个学生 × 每道题（自动把一次交多题的记录按单题拆开铺进 10 题矩阵；兼容旧单题格式）
  const { students, stats, rankings } = useMemo(() => {
    const byStudent = new Map();
    // list 按 updatedAt 降序，所以最先遇到的即最新
    for (const item of list) {
      const name = String(item.studentName || "未填姓名").trim();
      if (!byStudent.has(name)) {
        byStudent.set(name, { name, cells: {}, attempts: {}, latestTs: 0 });
      }
      const st = byStudent.get(name);
      if ((item.updatedAt || 0) > st.latestTs) st.latestTs = item.updatedAt || 0;

      const subItems =
        Array.isArray(item.items) && item.items.length > 0
          ? item.items
          : item.questionId
          ? [
              {
                questionId: item.questionId,
                questionLabel: item.questionLabel,
                questionPage: item.questionPage,
                questionDay: item.questionDay,
                status: item.status,
                errorTag: item.errorTag,
                initialErrorTag: item.initialErrorTag,
              },
            ]
          : [];

      for (const sub of subItems) {
        const qid = sub.questionId;
        if (!qid) continue;
        st.attempts[qid] = (st.attempts[qid] || 0) + 1;
        if (!st.cells[qid]) {
          st.cells[qid] = {
            ...item,
            questionId: qid,
            questionLabel: sub.questionLabel || item.questionLabel,
            questionPage: sub.questionPage || item.questionPage,
            status: sub.status || item.status,
            errorTag: sub.errorTag || "",
            initialErrorTag: sub.initialErrorTag || sub.errorTag || "",
          };
        }
      }
    }

    const stuArr = Array.from(byStudent.values()).map((st) => {
      let passed = 0;
      let stuck = 0;
      let revealed = 0;
      for (const q of QUAD_HW_QUESTIONS) {
        const c = st.cells[q.id];
        if (!c) continue;
        if (c.status === "pass_first" || c.status === "pass_fixed") passed += 1;
        else stuck += 1;
        if (c.revealedAnswer) revealed += 1;
      }
      return { ...st, passed, stuck, revealed };
    });

    stuArr.sort((a, b) => b.passed - a.passed || b.latestTs - a.latestTs);

    let passFirst = 0;
    let passFixed = 0;
    let stuckTotal = 0;
    let revealTotal = 0;
    for (const st of stuArr) {
      for (const q of QUAD_HW_QUESTIONS) {
        const c = st.cells[q.id];
        if (!c) continue;
        if (c.status === "pass_first") passFirst += 1;
        else if (c.status === "pass_fixed") passFixed += 1;
        else stuckTotal += 1;
        if (c.revealedAnswer) revealTotal += 1;
      }
    }

    // 按题汇总高频错因与卡住名单
    const rankArr = QUAD_HW_QUESTIONS.map((q) => {
      let submitted = 0;
      let firstPass = 0;
      const fixedNames = [];
      const stuckItems = [];
      const revealedNames = [];
      const tagCounts = new Map();

      for (const st of stuArr) {
        const c = st.cells[q.id];
        if (!c) continue;
        submitted += 1;
        if (c.status === "pass_first") {
          firstPass += 1;
        } else if (c.status === "pass_fixed") {
          fixedNames.push({ name: st.name, id: c.id });
          if (c.initialErrorTag && c.initialErrorTag !== "过程规范无误") {
            tagCounts.set(c.initialErrorTag, (tagCounts.get(c.initialErrorTag) || 0) + 1);
          }
        } else {
          stuckItems.push({ name: st.name, id: c.id, tag: c.errorTag || "待订正", turns: c.followUpCount || 0 });
          if (c.errorTag) {
            tagCounts.set(c.errorTag, (tagCounts.get(c.errorTag) || 0) + 1);
          }
        }
        if (c.revealedAnswer) revealedNames.push(st.name);
      }

      const troubleCount = stuckItems.length + fixedNames.length;
      const topTags = Array.from(tagCounts.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 4);

      return {
        q,
        submitted,
        firstPass,
        fixedNames,
        stuckItems,
        revealedNames,
        troubleCount,
        topTags,
      };
    }).sort((a, b) => b.stuckItems.length - a.stuckItems.length || b.troubleCount - a.troubleCount);

    return {
      students: stuArr,
      stats: {
        studentCount: stuArr.length,
        submissionCount: list.length,
        passFirst,
        passFixed,
        stuckTotal,
        revealTotal,
      },
      rankings: rankArr,
    };
  }, [list]);

  // ── 未登录：教师密码框 ──
  if (!password) {
    return (
      <div style={{ minHeight: "100vh", background: "#f5f0e8", display: "flex", alignItems: "center", justifyContent: "center", fontFamily: "'Noto Sans SC','PingFang SC',sans-serif" }}>
        <div style={{ background: "#fff", borderRadius: 16, padding: "30px 24px", maxWidth: 360, width: "90%", boxShadow: "0 4px 24px rgba(42,34,24,0.1)" }}>
          <div style={{ textAlign: "center", marginBottom: 20 }}>
            <div style={{ fontSize: 11, letterSpacing: 2, color: "#8a7a5a", marginBottom: 4 }}>信望数理 · 彭老师</div>
            <div style={{ fontSize: 18, fontWeight: 700, color: "#2a2218" }}>二次函数作业 · 课前统计后台</div>
          </div>
          <input
            type="password"
            value={pwInput}
            onChange={(e) => setPwInput(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && handleLogin()}
            placeholder="请输入教师后台密码"
            style={{ width: "100%", background: "#faf6ee", border: "1px solid #d8c8a0", borderRadius: 10, padding: "12px 14px", fontSize: 15, outline: "none", marginBottom: 12, fontFamily: "inherit" }}
          />
          {pwError && <div style={{ color: "#c03030", fontSize: 12.5, marginBottom: 10 }}>⚠ {pwError}</div>}
          <button
            type="button"
            onClick={handleLogin}
            disabled={pwChecking}
            style={{ width: "100%", background: "#2a2218", color: "#fef3dc", border: "none", borderRadius: 10, padding: 12, fontSize: 15, fontWeight: 700, cursor: pwChecking ? "default" : "pointer", fontFamily: "inherit" }}
          >
            {pwChecking ? "验证中…" : "进入统计后台"}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div style={{ minHeight: "100vh", background: "#f5f0e8", fontFamily: "'Noto Sans SC','PingFang SC',sans-serif", paddingBottom: 40 }}>
      {/* 顶栏 */}
      <div style={{ background: "#2a2218", padding: "14px 18px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
        <div>
          <div style={{ fontSize: 10, letterSpacing: 2.5, color: "#a89470", marginBottom: 2 }}>信望数理 · 课前摸底看板</div>
          <div style={{ fontSize: 17, fontWeight: 700, color: "#f5ebd6" }}>二次函数应用题 · 10题作业统计</div>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <button
            type="button"
            onClick={copyShareUrl}
            style={{ background: "#b86b08", border: "none", borderRadius: 8, padding: "7px 12px", fontSize: 12, color: "#fff", fontWeight: 600, cursor: "pointer", fontFamily: "inherit" }}
          >
            {copied ? "✓ 已复制学生链接" : "复制学生作业链接"}
          </button>
          <button
            type="button"
            onClick={() => loadList(password)}
            style={{ background: "rgba(255,255,255,0.12)", border: "1px solid rgba(255,255,255,0.22)", borderRadius: 8, padding: "7px 12px", fontSize: 12, color: "#f0e8d0", cursor: "pointer", fontFamily: "inherit" }}
          >
            刷新
          </button>
        </div>
      </div>

      <div style={{ padding: "16px 14px", maxWidth: 960, margin: "0 auto" }}>
        {/* 汇总数字卡 */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(130px, 1fr))", gap: 10, marginBottom: 14 }}>
          {[
            ["参与学生", `${stats.studentCount} 人`, "#2a2218"],
            ["一次过关", `${stats.passFirst} 题次`, "#226b34"],
            ["订正过关", `${stats.passFixed} 题次`, "#195694"],
            ["当前仍卡住", `${stats.stuckTotal} 题次`, "#b03212"],
            ["看过标答", `${stats.revealTotal} 题次`, "#b86b08"],
          ].map(([label, val, color]) => (
            <div key={label} style={{ background: "#fff", border: "1px solid #e2d5bc", borderRadius: 11, padding: "11px 14px" }}>
              <div style={{ fontSize: 11.5, color: "#8a7a5a", marginBottom: 4 }}>{label}</div>
              <div style={{ fontSize: 20, fontWeight: 800, color }}>{val}</div>
            </div>
          ))}
        </div>

        {/* 视图切换 */}
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 6, background: "#e8dfd0", padding: 4, borderRadius: 11, marginBottom: 14 }}>
          {[
            ["matrix", "进度矩阵（学生×题号）"],
            ["ranking", "高频错题排行"],
            ["timeline", `全部记录（${list.length}）`],
          ].map(([k, lbl]) => (
            <button
              key={k}
              type="button"
              onClick={() => setView(k)}
              style={{
                background: view === k ? "#2a2218" : "transparent",
                color: view === k ? "#f5ebd6" : "#6a5a3a",
                border: "none",
                borderRadius: 8,
                padding: "9px 6px",
                fontSize: 13,
                fontWeight: view === k ? 700 : 500,
                cursor: "pointer",
                fontFamily: "inherit",
              }}
            >
              {lbl}
            </button>
          ))}
        </div>

        {error && (
          <div style={{ background: "#fde8e8", border: "1px solid #f0a0a0", borderRadius: 10, padding: "10px 14px", color: "#a03030", fontSize: 13, marginBottom: 12 }}>
            ⚠ {error}
          </div>
        )}

        {loading && <div style={{ textAlign: "center", padding: 30, color: "#8a7a5a", fontSize: 13 }}>正在同步学生作业数据…</div>}

        {/* ── 视图 1：学生 × 10 题进度矩阵 ── */}
        {!loading && view === "matrix" && (
          <div style={{ background: "#fff", border: "1px solid #e2d5bc", borderRadius: 12, padding: 14, marginBottom: 14 }}>
            <div style={{ display: "flex", gap: 12, flexWrap: "wrap", fontSize: 11.5, color: "#6a5a3a", marginBottom: 12 }}>
              <span><strong style={{ color: "#1d6b32" }}>✓</strong> 一次过</span>
              <span><strong style={{ color: "#195694" }}>改✓</strong> 订正过</span>
              <span><strong style={{ color: "#b03212" }}>✗</strong> 仍卡住</span>
              <span><strong style={{ color: "#b86b08" }}>答</strong> 看过标答</span>
              <span><strong style={{ color: "#c07800" }}>问</strong> 追问≥3轮</span>
              <span style={{ color: "#9a8a6a" }}>（点击任意有色格子可看原图和全部追问）</span>
            </div>

            {students.length === 0 ? (
              <div style={{ textAlign: "center", padding: "36px 16px", color: "#8a7a5a", fontSize: 13.5 }}>
                还没有学生提交作业。点击右上角「复制学生作业链接」发到群里即可开始收集。
              </div>
            ) : (
              <div style={{ overflowX: "auto" }}>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12.5, minWidth: 720 }}>
                  <thead>
                    <tr style={{ background: "#faf6ee", borderBottom: "1.5px solid #dfd2b8" }}>
                      <th style={{ textAlign: "left", padding: "9px 10px", position: "sticky", left: 0, background: "#faf6ee", zIndex: 2, minWidth: 86 }}>学生</th>
                      <th style={{ padding: "9px 6px", color: "#6a5a3a", minWidth: 52 }}>过关</th>
                      {QUAD_HW_QUESTIONS.map((q) => (
                        <th key={q.id} style={{ padding: "7px 4px", textAlign: "center", fontWeight: 600, color: "#4a3a20", minWidth: 60 }}>
                          <div style={{ fontSize: 10, color: "#8a7a5a" }}>D{q.day} {q.page}</div>
                          <div>{q.label}</div>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {students.map((st) => (
                      <tr key={st.name} style={{ borderBottom: "1px solid #efe7d8" }}>
                        <td style={{ padding: "9px 10px", fontWeight: 700, color: "#2a2218", position: "sticky", left: 0, background: "#fff", zIndex: 1 }}>
                          {st.name}
                        </td>
                        <td style={{ textAlign: "center", fontWeight: 700, color: st.passed >= 8 ? "#1d6b32" : "#5a4a30" }}>
                          {st.passed}/10
                        </td>
                        {QUAD_HW_QUESTIONS.map((q) => {
                          const cell = st.cells[q.id];
                          if (!cell) {
                            return (
                              <td key={q.id} style={{ textAlign: "center", padding: 5, color: "#d0c5b0" }}>
                                ·
                              </td>
                            );
                          }
                          const stObj = CELL_STYLE[cell.status] || CELL_STYLE.needs_fix;
                          const isSelected = selectedId === cell.id;
                          return (
                            <td key={q.id} style={{ textAlign: "center", padding: 4 }}>
                              <button
                                type="button"
                                onClick={() => openDetail(cell.id)}
                                title={`${st.name} · ${q.label} · ${cell.errorTag || ""}`}
                                style={{
                                  width: "100%",
                                  minWidth: 50,
                                  padding: "6px 3px",
                                  borderRadius: 8,
                                  border: isSelected ? "2px solid #2a2218" : `1px solid ${stObj.border}`,
                                  background: stObj.bg,
                                  color: stObj.color,
                                  fontWeight: 700,
                                  fontSize: 12,
                                  cursor: "pointer",
                                  position: "relative",
                                  fontFamily: "inherit",
                                }}
                              >
                                {stObj.text}
                                <div style={{ display: "flex", justifyContent: "center", gap: 2, marginTop: 2 }}>
                                  {cell.revealedAnswer && (
                                    <span style={{ fontSize: 9.5, background: "#b86b08", color: "#fff", borderRadius: 4, padding: "0 3px" }}>答</span>
                                  )}
                                  {(cell.followUpCount || 0) >= 3 && (
                                    <span style={{ fontSize: 9.5, background: "#d99018", color: "#fff", borderRadius: 4, padding: "0 3px" }}>问</span>
                                  )}
                                </div>
                              </button>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* ── 视图 2：高频错题排行（课前讲评清单） ── */}
        {!loading && view === "ranking" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 10, marginBottom: 14 }}>
            {rankings.map((r, idx) => (
              <div key={r.q.id} style={{ background: "#fff", border: "1px solid #e2d5bc", borderRadius: 12, padding: "13px 15px" }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap", marginBottom: 8 }}>
                  <div style={{ fontWeight: 700, fontSize: 14.5, color: "#2a2218" }}>
                    <span style={{ color: r.stuckItems.length > 0 ? "#b03212" : "#8a7a5a", marginRight: 6 }}>#{idx + 1}</span>
                    {r.q.fullTitle}
                  </div>
                  <div style={{ fontSize: 12, color: "#6a5a3a" }}>
                    已交 {r.submitted} 人 · 一次过 {r.firstPass} · 订正过 {r.fixedNames.length} ·{" "}
                    <strong style={{ color: r.stuckItems.length > 0 ? "#b03212" : "#226b34" }}>仍卡住 {r.stuckItems.length}</strong>
                  </div>
                </div>

                {r.topTags.length > 0 && (
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 8 }}>
                    {r.topTags.map(([tag, cnt]) => (
                      <span key={tag} style={{ background: "#fdf2e4", border: "1px solid #ebc58e", color: "#8a4a10", borderRadius: 14, padding: "2px 9px", fontSize: 11.5 }}>
                        {tag} × {cnt}
                      </span>
                    ))}
                  </div>
                )}

                {r.stuckItems.length > 0 && (
                  <div style={{ fontSize: 12.5, color: "#a03018", marginBottom: 6, display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                    <span>仍卡住：</span>
                    {r.stuckItems.map((it) => (
                      <button
                        key={it.id}
                        type="button"
                        onClick={() => openDetail(it.id)}
                        style={{ background: "#fde6de", border: "1px solid #eb9b80", color: "#a03018", borderRadius: 8, padding: "2px 8px", fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}
                      >
                        {it.name}（{it.tag}）
                      </button>
                    ))}
                  </div>
                )}

                {r.revealedNames.length > 0 && (
                  <div style={{ fontSize: 12, color: "#9a6010" }}>
                    看过完整标答：{r.revealedNames.join("、")}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {/* ── 视图 3：最新提交时间流 ── */}
        {!loading && view === "timeline" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 14 }}>
            {list.length === 0 ? (
              <div style={{ background: "#fff", border: "1px solid #e2d5bc", borderRadius: 12, padding: 30, textAlign: "center", color: "#8a7a5a" }}>暂无提交记录</div>
            ) : (
              list.map((item) => {
                const stObj = CELL_STYLE[item.status] || CELL_STYLE.needs_fix;
                return (
                  <div
                    key={item.id}
                    onClick={() => openDetail(item.id)}
                    style={{
                      background: selectedId === item.id ? "#fff9ed" : "#fff",
                      border: "1px solid " + (selectedId === item.id ? "#c8860a" : "#e2d5bc"),
                      borderRadius: 11,
                      padding: "11px 14px",
                      cursor: "pointer",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 10,
                    }}
                  >
                    <div>
                      <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                        <span style={{ fontWeight: 700, fontSize: 14, color: "#2a2218" }}>{item.studentName}</span>
                        <span style={{ fontSize: 12.5, color: "#5a4a30" }}>{item.questionPage}【{item.questionLabel}】</span>
                        <span style={{ background: stObj.bg, color: stObj.color, border: `1px solid ${stObj.border}`, borderRadius: 10, padding: "1px 8px", fontSize: 11, fontWeight: 700 }}>
                          {item.status === "pass_first" ? "一次过" : item.status === "pass_fixed" ? "订正过" : item.status === "blank" ? "未动笔" : "有错待改"}
                        </span>
                        {item.revealedAnswer && (
                          <span style={{ background: "#b86b08", color: "#fff", borderRadius: 10, padding: "1px 7px", fontSize: 10.5 }}>看过标答</span>
                        )}
                      </div>
                      <div style={{ fontSize: 12, color: "#7a6a4a", marginTop: 4 }}>
                        {item.errorTag} · 追问 {item.followUpCount || 0} 轮 · 补拍 {item.revisionPhotoCount || 0} 次 · {fmtTime(item.updatedAt)}
                      </div>
                    </div>
                    <span style={{ color: "#b8a88a", fontSize: 13 }}>{selectedId === item.id ? "▲" : "▼"}</span>
                  </div>
                );
              })
            )}
          </div>
        )}

        {/* ════════ 单条作业详情面板（照片 + 批改 + 全程追问） ════════ */}
        {selectedId && (
          <div style={{ background: "#fff", border: "2px solid #2a2218", borderRadius: 14, padding: 16 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, marginBottom: 12, flexWrap: "wrap" }}>
              <div style={{ fontWeight: 700, fontSize: 15, color: "#2a2218" }}>
                {detail ? `${detail.studentName} · ${detail.questionTitle}` : "正在加载作业详情…"}
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                {detail && (
                  <button
                    type="button"
                    onClick={() => deleteRecord(detail.id)}
                    style={{ background: "#fde8e8", border: "1px solid #f0a0a0", color: "#b02828", borderRadius: 8, padding: "5px 10px", fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}
                  >
                    删除此条
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setSelectedId("");
                    setDetail(null);
                  }}
                  style={{ background: "#f2eadc", border: "1px solid #d6c5a3", color: "#4a3a20", borderRadius: 8, padding: "5px 10px", fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}
                >
                  关闭详情
                </button>
              </div>
            </div>

            {loadingDetail && <div style={{ textAlign: "center", padding: 24, color: "#8a7a5a" }}>读取照片和对话中…</div>}

            {detail && (
              <>
                <div style={{ fontSize: 12, color: "#7a6a4a", marginBottom: 10 }}>
                  提交时间：{fmtTime(detail.createdAt)} · 最新更新：{fmtTime(detail.updatedAt)}
                  {detail.revealedAnswer ? " · 【已查看完整规范解答】" : ""}
                </div>

                {Array.isArray(detail.items) && detail.items.length > 0 && (
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 12 }}>
                    {detail.items.map((it) => {
                      const stObj = CELL_STYLE[it.status] || CELL_STYLE.needs_fix;
                      return (
                        <span
                          key={it.questionId}
                          style={{
                            background: stObj.bg,
                            color: stObj.color,
                            border: `1px solid ${stObj.border}`,
                            borderRadius: 10,
                            padding: "3px 9px",
                            fontSize: 12,
                            fontWeight: 600,
                          }}
                        >
                          {stObj.text} {it.questionPage}【{it.questionLabel}】{it.errorTag ? `· ${it.errorTag}` : ""}
                        </span>
                      );
                    })}
                  </div>
                )}

                {/* 初拍原图 */}
                {Array.isArray(detail.initialImages) && detail.initialImages.length > 0 && (
                  <div style={{ marginBottom: 14 }}>
                    <div style={{ fontSize: 12, fontWeight: 700, color: "#5a4a30", marginBottom: 6 }}>
                      初拍作业照片 <span style={{ fontWeight: 400, color: "#8a7a5a" }}>（点击图片全屏放大 / 滚轮缩放 / 旋转）</span>
                    </div>
                    <div style={{ display: "grid", gridTemplateColumns: detail.initialImages.length > 1 ? "1fr 1fr" : "1fr", gap: 10 }}>
                      {detail.initialImages.map((src, i) => (
                        <div
                          key={i}
                          onClick={() => openPhotoViewer(src)}
                          style={{ position: "relative", border: "1px solid #d8c8a0", borderRadius: 10, overflow: "hidden", background: "#faf6ee", cursor: "zoom-in" }}
                        >
                          <img src={src} alt={`原图${i + 1}`} style={{ width: "100%", maxHeight: 520, objectFit: "contain", display: "block" }} />
                          <span style={{ position: "absolute", right: 8, bottom: 8, background: "rgba(42,34,24,0.72)", color: "#f5ebd6", fontSize: 11, padding: "3px 8px", borderRadius: 12 }}>
                            🔍 点击放大
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* 完整批改与追问流 */}
                <div style={{ fontSize: 12, fontWeight: 700, color: "#5a4a30", marginBottom: 8 }}>批改与追问全程</div>
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {(detail.messages || []).map((m, i) => {
                    const isUser = m.role === "user";
                    return (
                      <div
                        key={i}
                        style={{
                          background: isUser ? "#f4efe4" : m.kind === "solution" ? "#fff9ec" : "#fafaf8",
                          border: "1px solid " + (isUser ? "#d8c8a0" : m.kind === "solution" ? "#e0b050" : "#e6dfd0"),
                          borderRadius: 10,
                          padding: "10px 13px",
                          fontSize: 13.5,
                        }}
                      >
                        <div style={{ fontSize: 11, fontWeight: 700, color: isUser ? "#6a5228" : "#8a7550", marginBottom: 4 }}>
                          {isUser ? `学生（${detail.studentName}）` : m.kind === "solution" ? "AI 规范解答" : m.kind === "regrade" ? "AI 订正复查" : "AI 助教"} · {fmtTime(m.ts)}
                        </div>
                        {m.image && (
                          <div
                            onClick={() => openPhotoViewer(m.image)}
                            style={{ position: "relative", display: "inline-block", maxWidth: "100%", cursor: "zoom-in", marginBottom: 6 }}
                          >
                            <img src={m.image} alt="订正照片" style={{ maxWidth: "100%", maxHeight: 380, borderRadius: 8, display: "block", border: "1px solid #d8c8a0" }} />
                            <span style={{ position: "absolute", right: 6, bottom: 6, background: "rgba(42,34,24,0.72)", color: "#f5ebd6", fontSize: 11, padding: "2px 7px", borderRadius: 10 }}>
                              🔍 点击放大
                            </span>
                          </div>
                        )}
                        <MathBlock>{m.text}</MathBlock>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {viewer && (
        <SheetImageViewer
          items={viewer.items}
          index={viewer.index}
          title={viewer.title}
          onClose={() => setViewer(null)}
        />
      )}
    </div>
  );
}
