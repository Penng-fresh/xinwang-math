import { useState, useEffect } from "react";
import { MathText, MathBlock } from "../components/MathText.jsx";
import SheetImageViewer from "../exam/SheetImageViewer.jsx";

function fmtTime(ts) {
  if (!ts) return "";
  const d = new Date(ts);
  return (
    d.getMonth() +
    1 +
    "/" +
    d.getDate() +
    " " +
    String(d.getHours()).padStart(2, "0") +
    ":" +
    String(d.getMinutes()).padStart(2, "0")
  );
}

export default function TutorInbox({ password }) {
  const [list, setList] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("all"); // all | followup | revealed
  const [gradeFilter, setGradeFilter] = useState("all"); // all | 初一 | 初二 | 初三 | 小学高年级 | none
  const [copiedGrade, setCopiedGrade] = useState("");
  const [selected, setSelected] = useState(null);
  const [detail, setDetail] = useState(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [viewer, setViewer] = useState(null);

  const copyTutorGradeLink = async (g) => {
    const url = `${window.location.origin}/?page=tutor&grade=${encodeURIComponent(g)}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedGrade(g);
      setTimeout(() => setCopiedGrade((cur) => (cur === g ? "" : cur)), 2500);
    } catch {
      window.prompt(`请复制「${g}」专属讲题链接：`, url);
    }
  };

  const loadList = async () => {
    setLoading(true);
    setError("");
    try {
      const r = await fetch("/api/tutor?password=" + encodeURIComponent(password));
      const d = await r.json().catch(() => ({}));
      if (!r.ok) {
        setError(d?.error || "读取答疑记录失败");
        setList([]);
      } else {
        setList(Array.isArray(d.value) ? d.value : []);
      }
    } catch (_) {
      setError("网络请求失败，请检查网络后重试");
      setList([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadList();
  }, [password]);

  const loadDetail = async (id) => {
    if (selected === id) {
      setSelected(null);
      setDetail(null);
      return;
    }
    setSelected(id);
    setLoadingDetail(true);
    setDetail(null);
    try {
      const r = await fetch(
        "/api/tutor?id=" + encodeURIComponent(id) + "&password=" + encodeURIComponent(password)
      );
      const d = await r.json().catch(() => ({}));
      if (r.ok && d.value) setDetail(d.value);
    } catch (_) {}
    setLoadingDetail(false);
  };

  const deleteItem = async (id, e) => {
    e.stopPropagation();
    if (!confirm("确认删除这条答疑记录？")) return;
    try {
      const r = await fetch("/api/tutor", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, password }),
      });
      if (!r.ok) {
        const d = await r.json().catch(() => ({}));
        alert("删除失败：" + (d?.error || r.statusText));
        return;
      }
      setList((prev) => prev.filter((x) => x.id !== id));
      if (selected === id) {
        setSelected(null);
        setDetail(null);
      }
    } catch (_) {
      alert("删除失败，请检查网络后重试");
    }
  };

  const gradeFiltered = list.filter((item) => {
    if (gradeFilter === "all") return true;
    if (gradeFilter === "none") return !item.grade;
    return item.grade === gradeFilter;
  });

  const followUpTotal = gradeFiltered.filter((x) => (x.followUpCount || 0) > 0).length;
  const revealedTotal = gradeFiltered.filter((x) => x.revealedAnswer).length;

  const filtered = gradeFiltered.filter((item) => {
    if (filter === "followup") return (item.followUpCount || 0) > 0;
    if (filter === "revealed") return Boolean(item.revealedAnswer);
    return true;
  });

  const gradeCounts = {
    all: list.length,
    初一: list.filter((x) => x.grade === "初一").length,
    初二: list.filter((x) => x.grade === "初二").length,
    初三: list.filter((x) => x.grade === "初三").length,
    小学高年级: list.filter((x) => x.grade === "小学高年级").length,
    none: list.filter((x) => !x.grade).length,
  };

  return (
    <div>
      {/* 一键复制分年级讲题专属链接 */}
      <div style={{ background: "#fdf6e4", border: "1px solid #e8c870", borderRadius: 10, padding: "8px 12px", marginBottom: 10, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
        <span style={{ fontSize: 12, color: "#7a5a20", fontWeight: 600 }}>📋 发群专属讲题链接（自动锁年级）：</span>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {["初一", "初二", "初三"].map((g) => (
            <button
              key={g}
              type="button"
              onClick={() => copyTutorGradeLink(g)}
              style={{
                background: copiedGrade === g ? "#226b34" : "#fff",
                color: copiedGrade === g ? "#fff" : "#5a4218",
                border: "1px solid " + (copiedGrade === g ? "#226b34" : "#d8c088"),
                borderRadius: 14,
                padding: "3px 10px",
                fontSize: 11.5,
                fontWeight: 600,
                cursor: "pointer",
                fontFamily: "inherit",
              }}
            >
              {copiedGrade === g ? `✓ 已复制${g}` : `复制${g}链接`}
            </button>
          ))}
        </div>
      </div>

      {/* 年级筛选条 */}
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 8 }}>
        {[
          ["all", `全部年级 (${gradeCounts.all})`],
          ["初一", `初一 (${gradeCounts.初一})`],
          ["初二", `初二 (${gradeCounts.初二})`],
          ["初三", `初三 (${gradeCounts.初三})`],
          ...(gradeCounts.小学高年级 > 0 ? [["小学高年级", `小学 (${gradeCounts.小学高年级})`]] : []),
          ...(gradeCounts.none > 0 ? [["none", `历史未标注 (${gradeCounts.none})`]] : []),
        ].map(([k, label]) => (
          <button
            key={k}
            onClick={() => setGradeFilter(k)}
            style={{
              background: gradeFilter === k ? "#e8a030" : "#faf6ee",
              color: gradeFilter === k ? "#fff" : "#6a5a3a",
              border: "1px solid " + (gradeFilter === k ? "#e8a030" : "#dfd2b8"),
              borderRadius: 16,
              padding: "4px 11px",
              fontSize: 11.5,
              fontWeight: gradeFilter === k ? 700 : 400,
              cursor: "pointer",
              fontFamily: "inherit",
            }}
          >
            {label}
          </button>
        ))}
      </div>

      {/* 状态筛选条 + 刷新 */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {[
            ["all", `全部 (${gradeFiltered.length})`],
            ["followup", `有追问 (${followUpTotal})`],
            ["revealed", `已看答案 (${revealedTotal})`],
          ].map(([k, label]) => (
            <button
              key={k}
              onClick={() => setFilter(k)}
              style={{
                background: filter === k ? "#2a2218" : "#fff",
                color: filter === k ? "#f0e8d0" : "#6a5a3a",
                border: "1px solid " + (filter === k ? "#2a2218" : "#d8c8a0"),
                borderRadius: 16,
                padding: "5px 12px",
                fontSize: 12,
                fontWeight: filter === k ? 700 : 400,
                cursor: "pointer",
                fontFamily: "inherit",
              }}
            >
              {label}
            </button>
          ))}
        </div>
        <button
          onClick={loadList}
          disabled={loading}
          style={{ background: "#fff", border: "1px solid #d8c8a0", borderRadius: 8, padding: "5px 11px", fontSize: 12, color: "#6a5a3a", cursor: "pointer", fontFamily: "inherit" }}
        >
          {loading ? "加载中…" : "🔄 刷新"}
        </button>
      </div>

      {error && (
        <div style={{ background: "#fde8e8", border: "1px solid #f0a0a0", borderRadius: 10, padding: "10px 14px", color: "#a03030", fontSize: 13, marginBottom: 12 }}>
          ⚠ {error}
        </div>
      )}

      {filtered.length === 0 ? (
        <div style={{ textAlign: "center", padding: "40px 20px", color: "#8a7a5a", background: "#faf6ee", borderRadius: 14, border: "1px dashed #c8b898" }}>
          <div style={{ fontSize: 34, marginBottom: 10 }}>💬</div>
          <div style={{ fontSize: 14 }}>{loading ? "正在读取答疑记录…" : "暂无符合条件的拍照答疑记录"}</div>
        </div>
      ) : (
        filtered.map((item) => {
          const isOpen = selected === item.id;
          const followUps = Number(item.followUpCount) || 0;
          return (
            <div key={item.id} style={{ marginBottom: 8 }}>
              <div
                onClick={() => loadDetail(item.id)}
                style={{
                  background: isOpen ? "#fff8ee" : "#fff",
                  border: "1px solid " + (isOpen ? "#e8a030" : "#e0d0b0"),
                  borderRadius: isOpen ? "12px 12px 0 0" : 12,
                  padding: "12px 14px",
                  cursor: "pointer",
                }}
              >
                <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 8 }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", marginBottom: 4 }}>
                      <span style={{ fontWeight: 700, fontSize: 14.5, color: "#2a2218" }}>{item.studentName}</span>
                      {item.grade && (
                        <span style={{ background: "#2a2218", color: "#f0e8d0", fontSize: 10.5, padding: "1px 8px", borderRadius: 10, fontWeight: 600 }}>
                          {item.grade}
                        </span>
                      )}
                      {item.topic && (
                        <span style={{ background: "#f0e8d0", color: "#7a5a20", fontSize: 10.5, padding: "1px 8px", borderRadius: 10, fontWeight: 600 }}>
                          {item.topic}
                        </span>
                      )}
                      {followUps > 0 ? (
                        <span style={{ background: "#2563eb", color: "#fff", fontSize: 10.5, padding: "1px 8px", borderRadius: 10, fontWeight: 600 }}>
                          追问 {followUps} 轮
                        </span>
                      ) : (
                        <span style={{ background: "#ece6da", color: "#7a6a50", fontSize: 10.5, padding: "1px 8px", borderRadius: 10 }}>
                          仅看引导
                        </span>
                      )}
                      {item.revealedAnswer && (
                        <span style={{ background: "#e04848", color: "#fff", fontSize: 10.5, padding: "1px 8px", borderRadius: 10, fontWeight: 600 }}>
                          已看答案
                        </span>
                      )}
                    </div>

                    {item.problemSummary && (
                      <div style={{ fontSize: 12.5, color: "#4a3a20", lineHeight: 1.5, marginBottom: 3 }}>
                        <MathText>{item.problemSummary}</MathText>
                      </div>
                    )}

                    {item.lastQuestion && (
                      <div style={{ fontSize: 12, color: "#2563eb", background: "#eff6ff", borderRadius: 6, padding: "3px 8px", marginTop: 4, lineHeight: 1.5 }}>
                        最新追问：{item.lastQuestion}
                      </div>
                    )}

                    <div style={{ fontSize: 11, color: "#a08060", marginTop: 5 }}>
                      更新于 {fmtTime(item.updatedAt || item.createdAt)}
                    </div>
                  </div>

                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
                    <button
                      onClick={(e) => deleteItem(item.id, e)}
                      style={{ background: "#fde8e8", border: "none", borderRadius: 6, padding: "4px 8px", fontSize: 11, color: "#c03030", cursor: "pointer" }}
                    >
                      删除
                    </button>
                    <span style={{ color: "#c8b898", fontSize: 13 }}>{isOpen ? "▲" : "▼"}</span>
                  </div>
                </div>
              </div>

              {isOpen && (
                <div style={{ background: "#fffdf8", border: "1px solid #e8d0a0", borderTop: "none", borderRadius: "0 0 12px 12px", padding: 14 }}>
                  {loadingDetail && (
                    <div style={{ textAlign: "center", padding: 18, color: "#8a7a5a", fontSize: 13 }}>正在加载完整对话…</div>
                  )}
                  {detail && (
                    <div>
                      {/* 原题照片 */}
                      {detail.thumbnail && (
                        <div style={{ marginBottom: 14 }}>
                          <div style={{ fontSize: 11, color: "#8a7a5a", marginBottom: 6 }}>原题照片（点击全屏放大/旋转查看）</div>
                          <img
                            src={detail.thumbnail}
                            alt="原题照片"
                            onClick={() =>
                              setViewer({
                                items: [{ dataUrl: detail.thumbnail, label: `${detail.studentName || "学生"} · 原题照片` }],
                                index: 0,
                                title: `${detail.studentName || "学生"} · 原题照片`,
                              })
                            }
                            style={{ maxWidth: "100%", maxHeight: 240, borderRadius: 8, border: "1px solid #d8c8a0", objectFit: "contain", display: "block", cursor: "zoom-in", background: "#2a2218" }}
                          />
                        </div>
                      )}

                      {detail.initialNote && (
                        <div style={{ background: "#fdf3dc", border: "1px solid #e8c870", borderRadius: 8, padding: "8px 12px", fontSize: 12.5, color: "#7a5a20", marginBottom: 12 }}>
                          <b>学生拍题时补充：</b>
                          {detail.initialNote}
                        </div>
                      )}

                      {/* 完整对话历史 */}
                      <div style={{ fontSize: 11, color: "#8a7a5a", marginBottom: 8 }}>完整对话记录（按时间顺序）</div>
                      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                        {(detail.messages || []).map((m, i) => {
                          if (m.role === "user") {
                            if (m.kind === "reveal") {
                              return (
                                <div key={i} style={{ background: "#fde8e8", color: "#b03030", fontSize: 12, fontWeight: 600, borderRadius: 8, padding: "6px 10px" }}>
                                  📌 学生点击了「实在想不出，看完整规范解答」 {fmtTime(m.ts)}
                                </div>
                              );
                            }
                            return (
                              <div key={i} style={{ background: "#eff6ff", border: "1px solid #bfdbfe", borderLeft: "4px solid #2563eb", borderRadius: 8, padding: "9px 12px", fontSize: 13.5, color: "#1e3a8a" }}>
                                <div style={{ fontSize: 11, fontWeight: 700, color: "#2563eb", marginBottom: 4 }}>
                                  🙋 {detail.studentName} 追问 · {fmtTime(m.ts)}
                                </div>
                                {m.image && (
                                  <img
                                    src={m.image}
                                    alt="学生手写草稿"
                                    onClick={() =>
                                      setViewer({
                                        items: [{ dataUrl: m.image, label: `${detail.studentName || "学生"} · 追问草稿图` }],
                                        index: 0,
                                        title: `${detail.studentName || "学生"} · 追问草稿图`,
                                      })
                                    }
                                    style={{ maxWidth: "100%", maxHeight: 180, borderRadius: 6, border: "1px solid #93c5fd", display: "block", marginBottom: 6, cursor: "zoom-in", background: "#fff" }}
                                  />
                                )}
                                <div style={{ lineHeight: 1.7, wordBreak: "break-word" }}>{m.text}</div>
                              </div>
                            );
                          }

                          const isSol = m.kind === "solution";
                          return (
                            <div
                              key={i}
                              style={{
                                background: isSol ? "#fffaf0" : "#faf6ee",
                                border: isSol ? "1px solid #e8a030" : "1px solid #e0d0b0",
                                borderRadius: 8,
                                padding: "9px 12px",
                                fontSize: 13,
                                color: "#3a2e1e",
                              }}
                            >
                              <div style={{ fontSize: 11, fontWeight: 700, color: isSol ? "#c07010" : "#8a7a5a", marginBottom: 4 }}>
                                {isSol ? "📘 AI 给出的完整规范解答" : "💡 AI 助教引导"} · {fmtTime(m.ts)}
                              </div>
                              <MathBlock>{m.text}</MathBlock>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })
      )}

      {/* 全屏缩放与旋转看图器 */}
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
