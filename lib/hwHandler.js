// 二次函数实际应用 · 独立试跑作业（支持单题/多题一次拍照批改 + 方式A + 多轮追问 + 订正补拍复查 + 课前统计）
// 挂在 /api/tutor 下统一调度，不额外占用 Vercel 免费版云函数名额。

import { guardTeacher } from "./auth.js";
import { chatText } from "./ai.js";
import { checkRateLimit } from "./ratelimit.js";
import { K, redisCmd, redisPipe, getJSON, newId } from "./store.js";
import { QUAD_HW_PACK, getQuadQuestion, getPublicPackInfo } from "./quadHwData.js";

const MAX_FOLLOW_UPS = 8;
const MAX_REVISION_PHOTOS = 4;
const MAX_QUESTIONS_PER_SUB = 3;
const MAX_INITIAL_PHOTOS = 3;
const MAX_SINGLE_IMG_CHARS = 1_600_000;
const HW_TTL_SEC = 180 * 24 * 3600;

function normalizeDataUrl(raw, fallbackMediaType = "image/jpeg") {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_SINGLE_IMG_CHARS) return null;
  const m = trimmed.match(/^data:([^;]+);base64,(.*)$/);
  const mediaType = m ? m[1] : fallbackMediaType;
  const base64 = m ? m[2] : trimmed;
  if (!base64) return null;
  return `data:${mediaType};base64,${base64}`;
}

function normalizeVerdictWord(v) {
  const s = String(v || "").replace(/\*\*/g, "").trim();
  if (!s) return "";
  if (s.includes("部分")) return "partial";
  if (s.includes("未动笔") || s.includes("未拍") || s.includes("空白")) return "blank";
  if (s.includes("正确") || s.includes("全对") || s.includes("通过")) return "correct";
  if (s.includes("错")) return "wrong";
  return "";
}

function computeItemStatus(item) {
  if (item.initialVerdict === "correct") return "pass_first";
  if (item.latestVerdict === "correct") return "pass_fixed";
  if (item.latestVerdict === "blank") return "blank";
  return "needs_fix";
}

function computeOverallStatus(items) {
  if (!Array.isArray(items) || items.length === 0) return "needs_fix";
  const statuses = items.map((it) => computeItemStatus(it));
  if (statuses.every((s) => s === "pass_first")) return "pass_first";
  if (statuses.every((s) => s === "pass_first" || s === "pass_fixed")) return "pass_fixed";
  if (statuses.every((s) => s === "blank")) return "blank";
  return "needs_fix";
}

function buildSystemPrompt(questions) {
  const isMulti = questions.length > 1;
  const headerTitles = questions.map((q) => `- [${q.id}] ${q.fullTitle}`).join("\n");
  const manualsBlock = questions
    .map(
      (q, i) =>
        `======== 题目 ${i + 1}：[${q.id}] ${q.fullTitle} ========\n${q.manual}`
    )
    .join("\n\n");

  return `你是「信望数理 · 彭老师」的初三数学 AI 作业批改与答疑助教。
学生本次提交了彭老师统一印发的二次函数应用题 A4 讲义中的以下 ${questions.length} 道题：
${headerTitles}

【彭老师参考手册（仅供你内部核对，绝不要向学生原样泄露整份手册）】
${manualsBlock}

【核心批改与引导原则（严格执行）】
1. 逐题对应、逐行核查中间算式，绝不串题或只看最终结论：
   - ${isMulti ? "学生一页纸上可能同时写了这几道题，请根据题号、图形和式子仔细把每道题对应清楚，逐一独立批改。" : "请仔细看清学生照片里这道题的手写过程，逐行核对。"}
   - **逐行核查中间步骤**：看照片时不能只扫一眼最终解析式或最后结论，必须从第 1 行到最后一行核对每一行代入、解方程和算术结果（例如是否把高度 $y$ 错写成 $x$ 代入、系数化为 1 是否写成 $a=-30$ 这类大除以小笔误、代入算术是否算错）。凡是中间行有明显错误，即使该行结果后面没用上、或者最后结论碰巧写对了，也必须顺手明确指出来！
   - 如果某道勾选的题在照片里几乎空白、没动笔、或没有拍进去：对该题判定为「未动笔」，温和提醒先自己动笔写第 1 步（或补拍清晰），绝不直接给答案。
2. 坚持「方式 A（先指错与点拨，不直接吐全套标答）」与「思路/规范双轨核查」：
   - 对思路与结果全对、且主干步骤完整的题：判定为「正确」。先用平实客观的语言说明思路与结果正确（如果学生用了常规开根号做法而手册里有彭老师的优解如「代 x 求 y 避开开根号」，可顺手用 1～2 句话分享优解思路）；**随后必须对照下方【中考过程规范 6 项清单】逐项核查照片手写细节**——凡有简写、跳步或漏项，绝不能放水，必须单起一段写「中考规范提醒：」，把实际缺漏的 1～3 处按阅卷扣分风险逐一点明（若过程确实无明显规范瑕疵，则不必硬凑）。
   - 对严重草稿化（只写几个零散数字或得数、连设解析式/代入求解等主干步骤都跳过）、有计算或逻辑错误、漏问或只对一小问的题：判定为「部分正确」或「有错」，明确指出**具体错在哪一步、为什么错（或漏了哪步主干）**，再给 1 句方向点拨或小问题引导他自己改，**绝不直接写出整道题的完整规范解答**（除非系统明确发出「输出完整规范解答」指令）。鼓励他改完后点左下角「拍订正复查」只补拍订正的那道题，或直接打字追问。
3. 中考过程规范 6 项清单（看照片逐项核查，有则必指，无则不编）：
   - 禁用同上符号与非规范简写：照片里若出现「〃」同上符号、把「$y$ 轴」简写成「y」（如「// y」）、把「到 $y$ 轴的距离为 12m」简写成「到 y = 12」等口语简写，必须点名指出。
   - 坐标由来与取值依据：关键点/顶点坐标不能凭空蹦出，需简要交代由哪条已知线段得出；第 (2) 问涉及实际场景取某值（如双向车道单侧行驶取 $x = 4$、由对称性得两条线段相等）须用一句话交代依据。
   - 自变量取值范围：实际应用题第 (1) 问求出解析式后，若漏写自变量取值范围（如 $-4 \\le x \\le 4$），必须列入规范提醒。
   - 正式解答区代入算式完整：代入求值要写清完整等式（如「当 $x = 4$ 时，$y = \\dots$」），不能漏写「y =」、也不能把算式全写在图边草稿区而在正文直接蹦出得数。
   - 比较大小与舍根理由：通行/截取判断必须写出明确的不等式比较（如 $\\frac{46}{9} > 5$），舍去不合题意的解须交代理由。
   - 收尾「答」与卷面：应用题末尾应有完整的「答：……」且单位齐全；若卷面涂改较多、草稿混在正文里，如实提醒保持书写工整清晰。
4. 兼容等价解法，但绝不盲目附和与吹捧（防谄媚铁律）：
   - 顶点式与一般式等价（如 $-\\frac{1}{18}(x-12)^2+8$ 与 $-\\frac{1}{18}x^2+\\frac{4}{3}x$）均判对；交点式、合理换建系或「代 y 求 x」只要推导严谨正确也判对。
   - 凡涉及数值、符号、隔离带半宽、端点检验、舍根等核心事实，严格以【参考手册】和重新验算为准；学生追问质疑时务必重算核实，**绝不因为学生反驳就心软瞎认错**。
   - **严禁空洞吹捧**：任何情况下都禁止使用「写得很完美」「非常漂亮」「书写漂亮工整」「步骤完整严密」「没有任何漏洞」「解题素养非常高」「继续保持这种规范的书写习惯」这类客套夸赞词；若过程偏简略潦草，元信息标签也须如实写（如「思路结果对但过程偏简略」），严禁贴「步骤严谨」「书写规范」标签。
   - 若某处字迹模糊或被涂改看不清，坦诚说明哪一行看不清，请学生打字确认或重拍，绝不瞎编。
5. 排版与口吻：
   - 所有数学公式、分数、根号、坐标、不等式、方程组必须用标准 LaTeX 写在 $...$ 或 $$...$$ 里（如 $-\\frac{1}{8}x^2+4$、$(12,8)$），绝不裸写 \\begin{cases} 或 \\times 等符号。
   - 不要输出 ### 井号标题或 --- 分割线，直接用「(1)」「一、」或自然换行分段，保持版面清爽干净。
   - 口吻平实、克制、客观、条理清楚，像彭老师面对面批改；${isMulti ? "多题批改时按「一、P8【作业1】……」「二、P8【作业2】……」分段写清，每题精炼控制在 120～220 字。" : "单题反馈控制在 160～300 字，手机微信上一屏好读。"}`;
}

function buildStartInstruction(questions) {
  const verdictLines = questions
    .map(
      (q) =>
        `【题判|${q.id}】只能填(正确/部分正确/有错/未动笔)｜用6～18字如实概括对错与过程规范情况`
    )
    .join("\n");

  return `请仔细查看学生上传的手写作业照片，严格对照参考手册与【中考过程规范 6 项清单】批改所选的 ${questions.length} 道题。
请在回复最开头严格按以下格式逐题输出 ${questions.length} 行纯文本元信息（不要加 Markdown 粗体、星号或代码块，中间用中文竖线「｜」分隔）：
${verdictLines}

紧接着空一行后，写给学生看的正式批改反馈（按方式 A：先平实说明每题思路与结果对错，严禁空洞吹捧；若思路结果全对但过程有简写、跳步、漏取值范围或漏写「答」等瑕疵，务必单列「中考规范提醒」逐条指出；若有错或严重草稿化缺主干步骤，精准指错并给方向点拨，不直接吐出完整标答；鼓励改完补拍订正或打字追问）。`;
}

function buildRevisionInstruction(questions, pendingIds) {
  const targetQs = questions.filter((q) => pendingIds.includes(q.id));
  const checkQs = targetQs.length > 0 ? targetQs : questions;
  const verdictLines = checkQs
    .map(
      (q) =>
        `【题判|${q.id}】只能填(正确/部分正确/有错/未动笔)｜用6～18字概括本次复查结果`
    )
    .join("\n");

  return `学生提交了订正后的新照片（通常只重拍了刚才有错的题）。
请重点对照之前的错处，重新核对以下待复查题目：${checkQs.map((q) => `${q.page}【${q.label}】`).join("、")}。
请在回复最开头严格输出以下纯文本元信息（不要加 Markdown 粗体或代码块）：
${verdictLines}

紧接着空一行后，写给学生看的复查反馈：如果已经改对，给予具体肯定并用 1 句话总结防错要点；如果还有错，温和指出剩下的那一处卡点并继续引导。`;
}

function buildRevealInstruction(questions, items) {
  const notPassed = (items || []).filter((it) => it.latestVerdict !== "correct");
  const focusHint =
    notPassed.length > 0 && notPassed.length < questions.length
      ? `（学生以下题目尚未过关，请重点给出这些题的完整规范解答：${notPassed
          .map((it) => `${it.questionPage}【${it.questionLabel}】`)
          .join("、")}）`
      : "";

  return `学生点击了「实在想不出，看完整规范解答」。${focusHint}
请严格依据参考手册，给出清晰严谨的完整规范解答：
1. 每道题先用 1 句话点明最核心的突破口（若有彭老师优解技巧如「代 x 求 y」，优先用优解方法）；
2. 写出完整规范解答过程，必须严格遵守「一步一行」格式：
   - 每个「∵」、每个「∴」、每一步方程或算式变形、求解结果（「解得 ……」）以及「答：……」都各自单独起一行，绝不把多个步骤横着挤在同一行；
   - 所有公式、分数、根号、坐标用 $...$ 包裹；
3. 每道题最后附 1 句简短的「防错提醒」。`;
}

function parseMultiVerdictReply(rawText, targetQuestions) {
  const parsedMap = new Map();
  let fallbackVerdict = "";
  let fallbackTag = "";
  const lines = String(rawText || "").replace(/\r\n/g, "\n").split("\n");
  const bodyLines = [];

  for (const line of lines) {
    const t = line.trim();
    const mMulti = t.match(/^【题判\s*[|｜:：]\s*([a-zA-Z0-9_-]+)】\s*[:：]?\s*(.+)$/);
    if (mMulti) {
      const qid = mMulti[1].trim();
      const rest = mMulti[2].replace(/\*\*/g, "").trim();
      const segs = rest.split(/[|｜]/);
      const v = normalizeVerdictWord(segs[0]);
      const tag = (segs[1] || "").trim().slice(0, 40);
      if (v) parsedMap.set(qid, { verdict: v, errorTag: tag });
      continue;
    }
    const mV = t.match(/^【判定】\s*[:：]?\s*(.+)$/);
    if (mV && !fallbackVerdict) {
      fallbackVerdict = normalizeVerdictWord(mV[1]);
      continue;
    }
    const mE = t.match(/^【卡点】\s*[:：]?\s*(.+)$/);
    if (mE && !fallbackTag) {
      fallbackTag = mE[1].replace(/\*\*/g, "").trim().slice(0, 40);
      continue;
    }
    bodyLines.push(line);
  }

  const reply = bodyLines.join("\n").trim() || String(rawText || "").trim();
  const results = {};
  for (const q of targetQuestions) {
    const hit = parsedMap.get(q.id);
    const verdict =
      (hit && hit.verdict) ||
      (targetQuestions.length === 1 && fallbackVerdict) ||
      "partial";
    const errorTag =
      (hit && hit.errorTag) ||
      (targetQuestions.length === 1 && fallbackTag) ||
      (verdict === "correct" ? "过程规范无误" : verdict === "blank" ? "尚未动笔" : "待订正");
    results[q.id] = { verdict, errorTag };
  }
  return { results, reply };
}

function normalizeSessionItems(session) {
  if (Array.isArray(session.items) && session.items.length > 0) {
    return session.items.map((it) => ({
      ...it,
      status: computeItemStatus(it),
    }));
  }
  // 兼容早期单题结构记录
  const single = {
    questionId: session.questionId,
    questionLabel: session.questionLabel,
    questionPage: session.questionPage,
    questionDay: session.questionDay,
    questionTitle: session.questionTitle,
    initialVerdict: session.initialVerdict || "partial",
    latestVerdict: session.latestVerdict || session.initialVerdict || "partial",
    initialErrorTag: session.initialErrorTag || session.errorTag || "",
    errorTag: session.errorTag || "",
  };
  return [{ ...single, status: computeItemStatus(single) }];
}

function buildSummary(session) {
  const items = normalizeSessionItems(session);
  const first = items[0] || {};
  const overallStatus = computeOverallStatus(items);
  const errorSummary =
    items.length === 1
      ? first.errorTag || ""
      : items
          .map((it) => `${it.questionLabel}:${it.latestVerdict === "correct" ? "通过" : it.errorTag || "待改"}`)
          .join("；");

  return {
    id: session.id,
    packId: session.packId,
    // 兼容单题旧字段
    questionId: first.questionId || "",
    questionLabel:
      items.length === 1
        ? first.questionLabel || ""
        : items.map((it) => it.questionLabel).join(" + "),
    questionPage:
      items.length === 1
        ? first.questionPage || ""
        : Array.from(new Set(items.map((it) => it.questionPage))).join("/"),
    questionDay: first.questionDay || 1,
    questionIds: items.map((it) => it.questionId),
    items: items.map((it) => ({
      questionId: it.questionId,
      questionLabel: it.questionLabel,
      questionPage: it.questionPage,
      questionDay: it.questionDay,
      initialVerdict: it.initialVerdict,
      latestVerdict: it.latestVerdict,
      status: it.status,
      initialErrorTag: it.initialErrorTag,
      errorTag: it.errorTag,
    })),
    studentName: session.studentName,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    initialVerdict: first.initialVerdict || "partial",
    latestVerdict: first.latestVerdict || "partial",
    status: overallStatus,
    errorTag: errorSummary,
    initialErrorTag: first.initialErrorTag || "",
    followUpCount: Number(session.followUpCount) || 0,
    revisionPhotoCount: Number(session.revisionPhotoCount) || 0,
    revealedAnswer: Boolean(session.revealedAnswer),
    messageCount: (session.messages || []).length,
  };
}

async function saveHwSession(session) {
  const packId = session.packId || QUAD_HW_PACK.id;
  const summary = buildSummary(session);
  await redisPipe([
    ["SET", K.hwSession(packId, session.id), JSON.stringify(session)],
    ["EXPIRE", K.hwSession(packId, session.id), String(HW_TTL_SEC)],
    ["ZADD", K.hwIdx(packId), String(session.updatedAt), session.id],
    ["HSET", K.hwSum(packId), session.id, JSON.stringify(summary)],
    ["ZREMRANGEBYRANK", K.hwIdx(packId), "0", "-501"],
  ]);
  return summary;
}

function getSessionQuestions(packId, session) {
  const ids =
    Array.isArray(session.questionIds) && session.questionIds.length > 0
      ? session.questionIds
      : session.questionId
      ? [session.questionId]
      : [];
  return ids.map((qid) => getQuadQuestion(packId, qid)).filter(Boolean);
}

function buildModelMessages(session, questions, extraUserContent) {
  const titles = questions.map((q) => q.fullTitle).join("、");
  const initialContent = [];
  for (const imgUrl of session.initialImages || []) {
    initialContent.push({ type: "image_url", image_url: { url: imgUrl } });
  }
  initialContent.push({
    type: "text",
    text:
      `这是学生「${session.studentName}」提交的作业照片，勾选题目：${titles}。` +
      (session.initialNote ? `\n学生补充说明：${session.initialNote}` : ""),
  });

  const msgs = [
    { role: "system", content: buildSystemPrompt(questions) },
    { role: "user", content: initialContent },
  ];

  for (const m of session.messages || []) {
    if (!m) continue;
    if (m.role === "assistant" && m.text) {
      msgs.push({ role: "assistant", content: m.text });
    } else if (m.role === "user") {
      if (m.image) {
        const parts = [{ type: "image_url", image_url: { url: m.image } }];
        parts.push({ type: "text", text: m.text || "这是我订正后重拍的过程，请帮我复查。" });
        msgs.push({ role: "user", content: parts });
      } else if (m.text) {
        msgs.push({ role: "user", content: m.text });
      }
    }
  }

  if (extraUserContent) {
    msgs.push({ role: "user", content: extraUserContent });
  }
  return msgs;
}

export async function handleQuadHomework(req, res) {
  try {
    // ── GET：公开题单（不含标答）或教师统计后台读取 ──
    if (req.method === "GET") {
      const { public: isPub, password, id, packId: rawPackId } = req.query || {};
      const packId = String(rawPackId || QUAD_HW_PACK.id).trim();

      if (isPub === "1" || isPub === "true") {
        return res.status(200).json({ pack: getPublicPackInfo() });
      }

      if (!guardTeacher(req, res, password)) return;

      if (id) {
        const detail = await getJSON(K.hwSession(packId, String(id)));
        if (!detail) return res.status(404).json({ error: "未找到该条作业记录" });
        const { sessionToken: _hidden, ...safeDetail } = detail;
        safeDetail.items = normalizeSessionItems(detail);
        safeDetail.status = computeOverallStatus(safeDetail.items);
        return res.status(200).json({ value: safeDetail });
      }

      const ids = await redisCmd(["ZREVRANGE", K.hwIdx(packId), "0", "499"]).catch(() => []);
      const list = [];
      if (ids && ids.length > 0) {
        const rawList = await redisCmd(["HMGET", K.hwSum(packId), ...ids]).catch(() => []);
        (rawList || []).forEach((r) => {
          if (!r) return;
          try {
            list.push(JSON.parse(r));
          } catch (_) {}
        });
      }
      return res.status(200).json({ pack: getPublicPackInfo(), value: list });
    }

    // ── DELETE：教师后台删除单条记录 ──
    if (req.method === "DELETE") {
      const { id, password, packId: rawPackId } = req.body || {};
      const packId = String(rawPackId || QUAD_HW_PACK.id).trim();
      if (!guardTeacher(req, res, password)) return;
      if (!id) return res.status(400).json({ error: "缺少记录 id" });
      await redisPipe([
        ["DEL", K.hwSession(packId, String(id))],
        ["ZREM", K.hwIdx(packId), String(id)],
        ["HDEL", K.hwSum(packId), String(id)],
      ]);
      return res.status(200).json({ ok: true });
    }

    if (req.method !== "POST") {
      return res.status(405).json({ error: "Method not allowed" });
    }

    const body = req.body || {};
    const action = String(body.action || "").trim();
    const packId = String(body.packId || QUAD_HW_PACK.id).trim();

    // ── 1. 提交本题（支持 1～3 题多选）手写照片，开始批改（方式 A） ──
    if (action === "hw_start") {
      const rl = await checkRateLimit(req, "hw_start", 15, 60);
      if (!rl.allowed) {
        return res.status(429).json({ error: "提交太频繁了，请稍等 1 分钟再试" });
      }

      const studentName = String(body.studentName || "").trim().slice(0, 30);
      if (!studentName) {
        return res.status(400).json({ error: "请先填写你的姓名再提交作业" });
      }

      // 兼容单题 questionId 与多题 questionIds
      const rawIds = Array.isArray(body.questionIds)
        ? body.questionIds
        : body.questionId
        ? [body.questionId]
        : [];
      const uniqueIds = Array.from(
        new Set(rawIds.map((x) => String(x || "").trim()).filter(Boolean))
      );

      if (uniqueIds.length === 0) {
        return res.status(400).json({ error: "请至少勾选 1 道本次要批改的题号" });
      }
      if (uniqueIds.length > MAX_QUESTIONS_PER_SUB) {
        return res.status(400).json({ error: `一次最多勾选 ${MAX_QUESTIONS_PER_SUB} 道题，拍太多字太小容易看混哦` });
      }

      const questions = uniqueIds.map((qid) => getQuadQuestion(packId, qid)).filter(Boolean);
      if (questions.length !== uniqueIds.length) {
        return res.status(400).json({ error: "包含无效题号，请刷新页面重新选择" });
      }

      const rawImages = Array.isArray(body.images)
        ? body.images.slice(0, MAX_INITIAL_PHOTOS)
        : body.imageData
        ? [{ data: body.imageData, mediaType: body.mediaType || "image/jpeg" }]
        : [];

      const initialImages = [];
      for (const item of rawImages) {
        const url = normalizeDataUrl(
          typeof item === "string" ? item : item?.data,
          typeof item === "object" ? item?.mediaType : "image/jpeg"
        );
        if (url) initialImages.push(url);
      }

      if (initialImages.length === 0) {
        return res.status(400).json({ error: `请先拍下你的解题过程照片（最多 ${MAX_INITIAL_PHOTOS} 张）` });
      }

      const note = String(body.note || "").trim().slice(0, 300);

      const userContent = initialImages.map((url) => ({
        type: "image_url",
        image_url: { url },
      }));
      userContent.push({
        type: "text",
        text: buildStartInstruction(questions) + (note ? `\n\n学生补充说明：${note}` : ""),
      });

      const aiRes = await chatText({
        messages: [
          { role: "system", content: buildSystemPrompt(questions) },
          { role: "user", content: userContent },
        ],
        maxTokens: questions.length > 1 ? 10240 : 8192,
        temperature: 0.2,
      });

      const { results, reply } = parseMultiVerdictReply(aiRes.text, questions);
      const now = Date.now();
      const items = questions.map((q) => {
        const r = results[q.id] || { verdict: "partial", errorTag: "待订正" };
        const base = {
          questionId: q.id,
          questionLabel: q.label,
          questionPage: q.page,
          questionDay: q.day,
          questionTitle: q.fullTitle,
          initialVerdict: r.verdict,
          latestVerdict: r.verdict,
          initialErrorTag: r.errorTag,
          errorTag: r.errorTag,
        };
        return { ...base, status: computeItemStatus(base) };
      });

      const firstItem = items[0];
      const session = {
        id: newId(),
        sessionToken: newId(),
        packId,
        questionIds: questions.map((q) => q.id),
        questionId: firstItem.questionId,
        questionLabel:
          items.length === 1
            ? firstItem.questionLabel
            : items.map((it) => it.questionLabel).join(" + "),
        questionPage:
          items.length === 1
            ? firstItem.questionPage
            : Array.from(new Set(items.map((it) => it.questionPage))).join("/"),
        questionDay: firstItem.questionDay,
        questionTitle:
          items.length === 1
            ? firstItem.questionTitle
            : items.map((it) => `${it.questionPage}【${it.questionLabel}】`).join(" + "),
        items,
        studentName,
        createdAt: now,
        updatedAt: now,
        initialNote: note,
        initialImages,
        initialVerdict: firstItem.initialVerdict,
        latestVerdict: firstItem.latestVerdict,
        initialErrorTag: firstItem.initialErrorTag,
        errorTag: items.length === 1 ? firstItem.errorTag : "",
        messages: [
          { role: "assistant", text: reply, kind: "grade", ts: now },
        ],
        followUpCount: 0,
        revisionPhotoCount: 0,
        revealedAnswer: false,
        model: `${aiRes.provider}/${aiRes.model}`,
      };

      const summary = await saveHwSession(session);

      return res.status(200).json({
        sessionId: session.id,
        sessionToken: session.sessionToken,
        questionIds: session.questionIds,
        questionTitle: session.questionTitle,
        items: summary.items,
        status: summary.status,
        errorTag: summary.errorTag,
        reply,
        messages: session.messages,
        followUpCount: 0,
        remainingTurns: MAX_FOLLOW_UPS,
        maxFollowUps: MAX_FOLLOW_UPS,
        remainingPhotos: MAX_REVISION_PHOTOS,
        revealedAnswer: false,
      });
    }

    // ── 2. 学生追问，或补拍订正过程复查 ──
    if (action === "hw_chat") {
      const rl = await checkRateLimit(req, "hw_chat", 25, 60);
      if (!rl.allowed) {
        return res.status(429).json({ error: "发送太快了，请思考几秒钟再追问" });
      }

      const sessionId = String(body.sessionId || "").trim();
      const sessionToken = String(body.sessionToken || "").trim();
      const message = String(body.message || "").trim().slice(0, 600);
      const revImgUrl = body.image
        ? normalizeDataUrl(body.image.data || body.image, body.image.mediaType)
        : null;

      if (!sessionId || !sessionToken) {
        return res.status(400).json({ error: "会话凭证缺失，请重新拍照提交" });
      }
      if (!message && !revImgUrl) {
        return res.status(400).json({ error: "请输入追问内容，或拍一张订正后的照片" });
      }

      const session = await getJSON(K.hwSession(packId, sessionId));
      if (!session || session.sessionToken !== sessionToken) {
        return res.status(404).json({ error: "当前批改会话已失效，请重新拍照提交" });
      }

      const questions = getSessionQuestions(packId, session);
      if (questions.length === 0) {
        return res.status(400).json({ error: "未找到对应题目配置" });
      }

      const used = Number(session.followUpCount) || 0;
      if (used >= MAX_FOLLOW_UPS) {
        return res.status(400).json({
          error: `这次作业已追问/复查满 ${MAX_FOLLOW_UPS} 轮啦。可以点下方查看完整解答，或留到课上问彭老师。`,
          limitReached: true,
        });
      }

      const usedPhotos = Number(session.revisionPhotoCount) || 0;
      if (revImgUrl && usedPhotos >= MAX_REVISION_PHOTOS) {
        return res.status(400).json({
          error: `这次作业最多补拍 ${MAX_REVISION_PHOTOS} 次订正照，现在可以直接打字追问或查看规范解答。`,
        });
      }

      const currentItems = normalizeSessionItems(session);
      const pendingIds = currentItems
        .filter((it) => it.latestVerdict !== "correct")
        .map((it) => it.questionId);
      const reviewTargetQs =
        pendingIds.length > 0
          ? questions.filter((q) => pendingIds.includes(q.id))
          : questions;

      let extraUserContent;
      if (revImgUrl) {
        extraUserContent = [
          { type: "image_url", image_url: { url: revImgUrl } },
          {
            type: "text",
            text:
              buildRevisionInstruction(questions, pendingIds) +
              (message ? `\n\n学生补充说明：${message}` : "\n\n（学生拍了订正后的新过程，请直接复查）"),
          },
        ];
      } else {
        extraUserContent = message;
      }

      const modelMsgs = buildModelMessages(session, questions, extraUserContent);
      const aiRes = await chatText({
        messages: modelMsgs,
        maxTokens: 8192,
        temperature: revImgUrl ? 0.2 : 0.25,
      });

      const now = Date.now();
      session.messages = Array.isArray(session.messages) ? session.messages : [];
      let assistantText = aiRes.text;

      if (revImgUrl) {
        const parsed = parseMultiVerdictReply(aiRes.text, reviewTargetQs);
        assistantText = parsed.reply;

        // 只更新本次待复查题目的判定，已通过的题严格保护不降级
        session.items = currentItems.map((it) => {
          if (it.latestVerdict === "correct") {
            return { ...it, status: computeItemStatus(it) };
          }
          const hit = parsed.results[it.questionId];
          if (!hit) return it;
          // 如果新照片只拍了另一道错题导致本题没出现（blank），保留原本的错题状态不覆盖成未动笔
          if (hit.verdict === "blank" && it.latestVerdict !== "blank") {
            return it;
          }
          const updated = {
            ...it,
            latestVerdict: hit.verdict,
            errorTag: hit.errorTag,
          };
          return { ...updated, status: computeItemStatus(updated) };
        });

        session.latestVerdict = session.items[0]?.latestVerdict || session.latestVerdict;
        session.errorTag =
          session.items.length === 1 ? session.items[0].errorTag : session.errorTag;
        session.revisionPhotoCount = usedPhotos + 1;
      } else {
        session.items = currentItems;
      }

      session.messages.push(
        {
          role: "user",
          text: message || "【补拍了订正过程，请帮我复查】",
          image: revImgUrl || undefined,
          kind: revImgUrl ? "revision" : "followup",
          ts: now - 1,
        },
        {
          role: "assistant",
          text: assistantText,
          kind: revImgUrl ? "regrade" : "chat",
          ts: now,
        }
      );
      session.followUpCount = used + 1;
      session.updatedAt = now;

      const summary = await saveHwSession(session);

      return res.status(200).json({
        reply: assistantText,
        items: summary.items,
        status: summary.status,
        errorTag: summary.errorTag,
        messages: session.messages,
        followUpCount: session.followUpCount,
        remainingTurns: Math.max(0, MAX_FOLLOW_UPS - session.followUpCount),
        maxFollowUps: MAX_FOLLOW_UPS,
        remainingPhotos: Math.max(0, MAX_REVISION_PHOTOS - (Number(session.revisionPhotoCount) || 0)),
        revealedAnswer: Boolean(session.revealedAnswer),
      });
    }

    // ── 3. 兜底查看完整规范解答（一步一行，后台标出） ──
    if (action === "hw_reveal") {
      const rl = await checkRateLimit(req, "hw_chat", 25, 60);
      if (!rl.allowed) {
        return res.status(429).json({ error: "请求太频繁，请稍后再试" });
      }

      const sessionId = String(body.sessionId || "").trim();
      const sessionToken = String(body.sessionToken || "").trim();
      if (!sessionId || !sessionToken) {
        return res.status(400).json({ error: "会话凭证缺失，请重新拍照提交" });
      }

      const session = await getJSON(K.hwSession(packId, sessionId));
      if (!session || session.sessionToken !== sessionToken) {
        return res.status(404).json({ error: "当前批改会话已失效，请重新拍照提交" });
      }

      const questions = getSessionQuestions(packId, session);
      if (questions.length === 0) {
        return res.status(400).json({ error: "未找到对应题目配置" });
      }

      const currentItems = normalizeSessionItems(session);

      if (session.revealedAnswer) {
        return res.status(200).json({
          alreadyRevealed: true,
          items: currentItems,
          status: computeOverallStatus(currentItems),
          messages: session.messages || [],
          followUpCount: Number(session.followUpCount) || 0,
          remainingTurns: Math.max(0, MAX_FOLLOW_UPS - (Number(session.followUpCount) || 0)),
          maxFollowUps: MAX_FOLLOW_UPS,
          remainingPhotos: Math.max(0, MAX_REVISION_PHOTOS - (Number(session.revisionPhotoCount) || 0)),
          revealedAnswer: true,
        });
      }

      const modelMsgs = buildModelMessages(
        session,
        questions,
        buildRevealInstruction(questions, currentItems)
      );
      const aiRes = await chatText({
        messages: modelMsgs,
        maxTokens: 12288,
        temperature: 0.15,
      });

      const now = Date.now();
      session.items = currentItems;
      session.messages = Array.isArray(session.messages) ? session.messages : [];
      session.messages.push(
        { role: "user", text: "【点击了：实在想不出，看完整规范解答】", kind: "reveal", ts: now - 1 },
        { role: "assistant", text: aiRes.text, kind: "solution", ts: now }
      );
      session.revealedAnswer = true;
      session.updatedAt = now;

      const summary = await saveHwSession(session);

      return res.status(200).json({
        reply: aiRes.text,
        items: summary.items,
        status: summary.status,
        messages: session.messages,
        followUpCount: Number(session.followUpCount) || 0,
        remainingTurns: Math.max(0, MAX_FOLLOW_UPS - (Number(session.followUpCount) || 0)),
        maxFollowUps: MAX_FOLLOW_UPS,
        remainingPhotos: Math.max(0, MAX_REVISION_PHOTOS - (Number(session.revisionPhotoCount) || 0)),
        revealedAnswer: true,
      });
    }

    return res.status(400).json({ error: "不支持的作业操作类型：" + action });
  } catch (err) {
    console.error("[quad-hw] 异常:", err?.message || err);
    return res.status(500).json({ error: err?.message || "作业批改服务暂时出错，请稍后重试" });
  }
}
