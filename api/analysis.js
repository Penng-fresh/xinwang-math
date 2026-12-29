// AI 分析结果查询 + 老师手动重跑。
//
// 上传后会自动触发分析，但三种情况需要手动再来一次：
//   1) 当时没配卷子结构，配好后重跑
//   2) AI 超时 / 读图失败
//   3) 老师补传了更清晰的图，想覆盖旧结果
//
// 接口：
//   GET  ?id=xxx&password=xxx            老师端：查一份的分析结果
//   GET  ?view=many&ids=a,b,c&password=  老师端：一次查多份（列表页用）
//   GET  ?view=mine&id=xxx&sid=xxx       家长端：只看自己那一份的结论
//   POST { id, sid }                     上传页：自动触发（只回家长可见字段）
//   POST { id, password }                老师端：手动重跑（同步等结果）

import { guardTeacher } from "../lib/auth.js";
import { K, getJSON, setJSON, redisCmd } from "../lib/store.js";
import { runAnalysis } from "../lib/analyze.js";
import { visionJSON } from "../lib/ai.js";

const BASIC_FEEDBACK_PROMPT = `你是初中数学彭老师的助教，正在帮家长对照「学校原卷」和「学生答题卡」做一次【仅限基础题】的初步看卷提示。

必须严格遵守以下五条硬原则：
1. 【只以明确批改扣分痕迹为唯一错题依据（最高红线，严禁把对题判错）】：
   - 有些学生会把试卷和答题卡混在一起传多页，请先找准带学校老师批改或机读阅卷痕迹的「答题卡」页面；
   - **解答题与纸质卷逐题批改题**：只许针对明确看到老师红笔打叉（×）、半勾、圈错、小分低于满分的基础题做归因分析；凡是打了红勾（✓）或得了满分的题目，**严禁 AI 自行重算硬说学生做错了**！
   - **网阅机读选择题填涂区（防错行、防分栏误读）**：网阅系统叠加的红框/绿框经常与底图题号错行偏移，因此机读涂卡选择题区**无论黑白还是带红绿框，一律严禁根据涂卡框推测具体哪道选择题错**（除非纸质卷上有老师手写明确画在题号旁的大红叉）；特别注意：网阅选择题区常拆成 2～3 组分别打印得分印章（例如第 1-4 题印「12分」、第 5-8 题印「12分」、第 9-10 题印「6分」，合计 30 分其实是满分！），**必须先把选择题区全部得分印章相加再与原卷选择题总分对比**，确认真的有扣分时才能在 summary 里提「选择题共扣 X 分」，只要拿不准或已满额，严禁误报选择题扣分；
   - **手写填空题区（网阅常只打大区总分、无逐题红叉）**：请务必先核对「二、填空题」区域的得分印章与该区满分（例如标题写明共 18 分、右侧印「13分」即扣了 5 分）。若填空区拿了满分则直接跳过；**只要明确看到填空区实得分低于该区满分**：
     * 如果各空手写字迹清晰、能 100% 对照原卷确认错填的是哪几道基础填空题（填空最后一空若为压轴难题则跳过），结合该区总扣分交叉验证后写入 confirmedIssues（evidence 写明该区满分/实得分与对照原卷的错填结果；因无草稿过程，issue 只客观说明孩子填的答案、正确结果及对应考点或漏符号，严禁凭空编造草稿算错步骤）；
     * 如果整卡缩略图太小、手写小字看不清具体错哪空，也**必须在 summary 里老老实实写出「填空题共扣 X 分（满分 Y 分实得 Z 分），建议对照原卷核对」**，绝不能整块漏提；
   - **多小题大题扣一半分时严禁猜题号**（如第 17 题含 (1)(2) 两问、满分 8 分实得 4 分）：必须先逐小题核对学生黑笔过程与原卷，确认究竟哪一问算错，严禁把对的那一问错说成错题；
   - 每条 confirmedIssues 必须同时写出你亲眼看到的扣分证据（evidence）和把握度（confidence："high" 或 "medium"）；只要照片偏斜、字迹模糊、填涂格过小或题格易串导致你没有 100% 把握，一律标 "medium"，系统会自动过滤，宁缺毋滥。
   - 如果提示里给了学生已知总分（或卷头读到了总分），先对照原卷满分算出「总扣分」，把压轴题扣分和已找到的基础题扣分加起来，只要已凑齐总扣分，其余题一律视为满分，严禁再挑刺或质疑。
2. 【只看基础题，绝不碰压轴题】：只关注基础填空题、纯计算题、解方程、整式/分式/根式化简求值、常规基础应用题与基础几何题。填空最后一空（若为压轴难题）以及整套卷子最后 1~2 道综合压轴大题（如动点、动角、新定义探究、函数综合压轴等）一律跳过，绝不点评、绝不展开（但算第 1 条扣分总账时可以把压轴题扣掉的分算进总扣分里，免得去前面瞎找扣分）。
3. 【严禁写废话型「拿不准」】：uncertainItems 默认必须是空数组 []！绝对禁止把「机读选择题填涂区没有红笔勾叉」「客观题没有逐题小分」这类正常阅卷现象写进 uncertainItems。只有当【总扣分账目明显还有未找到的丢分，或某道基础题明确看到扣分/打叉，却因为照片反光、模糊、裁切看不清错因】时，才允许在 uncertainItems 里写 1~2 条具体补拍提示。
4. 【严格区分印刷体、黑笔原答与红笔订正】：
   - 前面附带的「学校原卷照片」可能留有别的学生写过的铅笔草稿或红笔订正：**原卷照片仅用于读取印刷体题干、图形和分值，原卷上的任何手写字迹一律彻底忽略，严禁当成当前学生的作答**；
   - 在后面的「学生答题卡照片」上：**黑笔字迹才是学生考场原始作答**，红笔的勾、叉、得分/扣分数字是阅卷痕迹；如果答题卡上出现大段红笔解题过程，那是学校讲评后学生补写的订正，分析错因必须依据黑笔原答和红笔扣分痕迹，严禁把红笔订正当成考场写对了。
   - confirmedIssues 只放同时看清原卷印刷题干和学生黑笔作答、100% 确凿的基础题错误（最多 6 条）。不要把字迹重叠误当成红叉；如果基础题几乎全对、没发现明显基础硬伤，confirmedIssues 可以为空或只写确凿的那 1 条，并如实肯定基础稳。
5. 【面向家长说人话，重在归因定性与注意点，且严守年级课标术语】：
   - 严禁乱用超纲或错误数学名词（例如七年级带分母的方程叫「含分母的一元一次方程」，绝不能错叫成「分式方程」）；
   - 看这份反馈的是不一定懂初中数学具体公式的家长，**不要写成冷冰冰的「错题播报」或堆砌具体算式**；
   - 必须帮家长判断清楚每处基础失分属于以下哪一类（category 四选一）：
     * 「概念没吃透」：基础定义、符号规律或核心方法记混了，不是马虎，需要重新把概念顺一遍；
     * 「熟练度不够」：思路会但套公式、移项、变形时一快就漏项或卡壳，需要平时专项练稳；
     * 「审题计算大意」：方法和前几步都对，纯属看漏条件、抄错数或最后一步口算失误；
     * 「答题规范/跳步」：本来会做甚至答案对了，但没化到最简、过程跳步漏写、漏检验/漏单位，或草稿与答题卡抄串导致白丢分。
   - summary 用 40~75 字直接帮家长做整体定性（基础底子如何、丢分主要偏哪种原因、平时重点盯哪一块）；每条 confirmedIssues 的 issue 用大白话解释「为什么会错（不用展开复杂公式）」，tip 给出家长在家能看懂、能提醒孩子的一句具体注意点。不制造焦虑，不吹捧，不乱估算总分。

只返回严格 JSON（不要 Markdown 代码块和其他文字）：
{
  "summary": "一句直接帮家长定性的总体判断（40~75字）",
  "confirmedIssues": [
    {
      "question": "题号，如：第18题",
      "category": "概念没吃透 或 熟练度不够 或 审题计算大意 或 答题规范/跳步",
      "evidence": "亲眼看到的红笔批改痕迹，如：第18题旁画了红叉 / 第22题红笔标了-1",
      "confidence": "high 或 medium",
      "issue": "用家长听得懂的大白话说明错因本质，少堆公式（25~55字）",
      "tip": "一句家长能看懂的注意点或提醒方向（15~40字）"
    }
  ],
  "uncertainItems": [],
  "needRetake": false
}`;

const ORIENTATION_PROMPT = `判断这张试卷/答题卡照片里【主要印刷体汉字】的阅读方向，只从以下四个词选一个返回：
- "up"：正常水平摆放，每一行字从左往右读
- "right"：整页向右躺倒，每一行字从上往下读（标题通常在画面右侧）
- "left"：整页向左躺倒，每一行字从下往上读（标题通常在画面左侧）
- "down"：整页倒立，每一行字从右往左倒着读

直接回答，不要分析题目内容。只返回严格 JSON：{"dir":"up"}`;

const DIR_TO_CW_DEG = { up: 0, left: 90, down: 180, right: 270 };

async function detectOneOrientation(im) {
  try {
    const { json } = await visionJSON({
      system: ORIENTATION_PROMPT,
      user: "判断图中印刷体文字的阅读方向，只返回 JSON。",
      imageBase64: im.data,
      mediaType: im.mediaType || "image/jpeg",
      maxTokens: 1024,
      attempts: 1,
      budgetMs: 22000,
    });
    const key = String(json?.dir || "up").trim().toLowerCase();
    return DIR_TO_CW_DEG[key] ?? 0;
  } catch (_) {
    return 0;
  }
}

async function detectImageOrientations(images) {
  const list = (Array.isArray(images) ? images : [])
    .filter((im) => im && typeof im.data === "string" && im.data.length > 100 && im.data.length <= 220_000)
    .slice(0, 9)
    .map((im) => ({ data: im.data, mediaType: im.mediaType || "image/jpeg" }));
  if (list.length === 0) return [];
  return await Promise.all(list.map((im) => detectOneOrientation(im)));
}

async function loadSchoolPaperForSheet(sheet) {
  let school = String(sheet.school || "").trim();
  if ((!school || school === "未分学校") && sheet.sid) {
    const stu = await getJSON(K.student(sheet.sid));
    if (stu?.school && stu.school !== "未分学校") school = String(stu.school).trim();
  }
  if (!sheet.examId || !school) return { school, meta: null };
  const raw = await redisCmd(["HGET", K.examSchoolPapers(sheet.examId), school]);
  let meta = null;
  try { meta = raw ? JSON.parse(raw) : null; } catch (_) {}
  return { school, meta: meta && Number(meta.count || 0) > 0 ? meta : null };
}

async function runBasicFeedback(sheet) {
  const { school, meta: paperMeta } = await loadSchoolPaperForSheet(sheet);
  if (!paperMeta) {
    return {
      status: "waiting_paper",
      school,
      message: "答题卡已收到！目前后台暂缺该校本次考试原卷，等彭老师或同校其他家长补传原卷后，您再点开本页即可查看对照原卷的基础题初步提示。",
    };
  }

  // 收集学生答题卡图片（跳过 PDF，最多取前 4 页聚焦基础题）
  const sheetImgs = [];
  const rawSheetList = (sheet.images || []).filter((im) => im && im.mediaType !== "application/pdf");
  if (rawSheetList.length === 0) {
    return {
      status: "pdf_skip",
      school,
      message: "您上传的是 PDF 原卷，暂不走图片初筛，彭老师会在后台直接打开 PDF 查看。",
    };
  }
  const takeSheet = rawSheetList.slice(0, 8);
  for (const im of takeSheet) {
    const parts = await redisCmd(["LRANGE", K.sheetImg(sheet.id, im.n), "0", "-1"]);
    const data = (parts || []).join("");
    if (data) sheetImgs.push({ data, mediaType: im.mediaType || "image/jpeg" });
  }
  if (sheetImgs.length === 0) {
    return { status: "error", school, message: "读取答题卡图片失败，请稍后重试。" };
  }

  // 收集同校原卷图片（最多取 8 页，覆盖完整原卷）
  const paperImgs = [];
  const takePaperCount = Math.min(Number(paperMeta.count || 0), 8);
  for (let i = 0; i < takePaperCount; i++) {
    const parts = await redisCmd(["LRANGE", K.examSchoolPaperImg(sheet.examId, school, i), "0", "-1"]);
    const data = (parts || []).join("");
    if (data) {
      const mt = (paperMeta.mediaTypes && paperMeta.mediaTypes[i]) || "image/jpeg";
      paperImgs.push({ data, mediaType: mt });
    }
  }
  if (paperImgs.length === 0) {
    return {
      status: "waiting_paper",
      school,
      message: "原卷图片暂不可用，等彭老师重新核对原卷后再查看。",
    };
  }

  // 顺手读取家长或老师已填的总分，交给 AI 做扣分总账核对，避免对满分题瞎挑刺
  let knownScore = null;
  if (sheet.examId && sheet.sid) {
    try {
      const scRaw = await redisCmd(["HGET", K.examScores(sheet.examId), sheet.sid]);
      if (scRaw) {
        const parsed = typeof scRaw === "string" ? JSON.parse(scRaw) : scRaw;
        if (parsed && parsed.score !== undefined && parsed.score !== null && parsed.score !== "") {
          knownScore = Number(parsed.score);
        }
      }
    } catch (_) {}
  }

  const allImages = [...paperImgs, ...sheetImgs];
  const scoreHint =
    knownScore !== null && Number.isFinite(knownScore)
      ? `该生本次考试已知总分为 ${knownScore} 分，请务必先对照原卷满分算出总扣分，再核对压轴题与基础题扣分之和，若已凑齐总扣分则其余题均为满分、切勿再质疑。`
      : `若答题卡卷头有总分，请先算出总扣分做核对。`;
  const paperNoteHint = paperMeta.note ? `彭老师对该校原卷的补充说明：${paperMeta.note}。` : "";
  const userText = `前 ${paperImgs.length} 张图片是「${school}」${sheet.grade || ""}本次「${sheet.examName || "考试"}」的原卷照片；后 ${sheetImgs.length} 张图片是学生的答题卡照片。${paperNoteHint}${scoreHint}请严格按规则，只检查基础题（跳过压轴大题），uncertainItems 默认为空数组，严禁把机读选择题无红笔勾叉当成拿不准，返回 JSON。`;

  const { json } = await visionJSON({
    system: BASIC_FEEDBACK_PROMPT,
    user: userText,
    images: allImages,
    maxTokens: 10240,
    attempts: 2,
    budgetMs: 85000,
  });

  const rawConfirmed = Array.isArray(json?.confirmedIssues)
    ? json.confirmedIssues.filter((x) => x && (x.question || x.issue))
    : [];
  const highConfirmed = rawConfirmed
    .filter((x) => String(x.confidence || "high").toLowerCase() === "high" && String(x.evidence || "").trim().length >= 2)
    .slice(0, 6)
    .map((x) => ({
      question: String(x.question || "").trim(),
      category: String(x.category || "").trim(),
      evidence: String(x.evidence || "").trim(),
      issue: String(x.issue || "").trim(),
      tip: String(x.tip || "").trim(),
    }));
  const droppedCount = rawConfirmed.length - highConfirmed.length;
  const fallbackSummary =
    highConfirmed.length === 0 && droppedCount > 0
      ? "答题卡已收到！部分页面角度偏斜或字迹较浅，系统暂不做勉强判断，彭老师会在后台查看原件。"
      : String(json?.summary || "").trim() || "已对照原卷查看基础题部分，具体请以彭老师人工查看为准。";

  const feedback = {
    status: "done",
    school,
    paperPagesUsed: paperImgs.length,
    sheetPagesUsed: sheetImgs.length,
    summary: fallbackSummary,
    confirmedIssues: highConfirmed,
    uncertainItems: Array.isArray(json?.uncertainItems)
      ? json.uncertainItems
          .filter((x) => x && (x.question || x.reason))
          .slice(0, 4)
          .map((x) => ({
            question: String(x.question || "").trim(),
            reason: String(x.reason || "").trim(),
          }))
      : [],
    needRetake: !!json?.needRetake || (highConfirmed.length === 0 && droppedCount > 0),
    updatedAt: Date.now(),
  };

  await setJSON(K.basicFeedback(sheet.id), feedback);
  return feedback;
}

function publicView(a) {
  if (!a) return null;
  return {
    id: a.id,
    status: a.status || "pending",
    ok: !!a.ok,
    error: a.error || "",
    createdAt: a.createdAt || "",
    updatedAt: a.updatedAt || "",
    paperTitle: a.paperTitle || "",
    totalScore: a.totalScore || 0,
    score: a.score || null,
    rows: a.rows || [],
    groups: a.groups || null,
    lost: a.lost || null,
    worst: a.worst || null,
    check: a.check || null,
    levelNames: a.levelNames || null,
    sourceImages: a.sourceImages || 0,
    analyzedFirstOnly: !!a.analyzedFirstOnly,
  };
}

// 家长端只看结论，不看老师内部的校验细节、原始读数和模型备注。
// 尤其不能把 check.problems 里的"各题相加与总分不一致"原样给家长 ——
// 那是老师核对用的，给家长只会制造焦虑。统一说"需要老师复核"就够了。
function publicFamilyView(a) {
  if (!a) return null;
  const groups = a.groups || {};
  const brief = (list) =>
    (Array.isArray(list) ? list : []).map((r) => ({
      label: r.label || "",
      name: r.name || "",
      lost: r.lost || 0,
    }));
  return {
    status: a.status || "pending",
    ok: !!a.ok,
    error: a.error || "",
    total: a.score?.total ?? null,
    lost: a.lost || null,
    groups: {
      base: brief(groups.base),
      mid: brief(groups.mid),
      hard: brief(groups.hard),
    },
    needsReview: !!(a.check?.missing?.length || a.check?.problems?.length),
  };
}

export default async function handler(req, res) {
  if (req.method === "GET") {
    const q = req.query || {};

    // 家长端 / 教师端：读取某份答题卡的基础题初步反馈（不触发重跑）
    if (q.view === "basicFeedback") {
      const id = String(q.id || "");
      const sid = String(q.sid || "");
      const pwd = String(q.password || "");
      if (!id) return res.status(400).json({ error: "缺少答题卡 id" });
      const sheet = await getJSON(K.sheet(id));
      if (!sheet) return res.status(404).json({ error: "找不到这份答题卡" });
      if (pwd) {
        if (!guardTeacher(req, res, pwd)) return;
      } else if (!sid || String(sheet.sid || "") !== sid) {
        return res.status(403).json({ error: "无权查看" });
      }
      const fb = await getJSON(K.basicFeedback(id));
      const { school, meta: paperMeta } = await loadSchoolPaperForSheet(sheet);
      return res.status(200).json({
        ok: true,
        feedback: fb || null,
        hasSchoolPaper: !!paperMeta,
        paperCount: paperMeta ? Number(paperMeta.count || 0) : 0,
        school,
      });
    }

    // 家长端：只凭 sheet id + 学生 id 读自己那一份的结论。
    // sid 是随机串，且必须和答题卡档案里的 sid 完全一致，猜不到别人的。
    if (q.view === "mine") {
      const id = String(q.id || "");
      const sid = String(q.sid || "");
      if (!id || !sid) return res.status(400).json({ error: "缺少参数" });
      const sheet = await getJSON(K.sheet(id));
      if (!sheet || String(sheet.sid || "") !== sid) {
        return res.status(404).json({ error: "找不到这份分析" });
      }
      return res.status(200).json({
        ok: true,
        analysis: publicFamilyView(await getJSON(K.analysis(id))),
      });
    }

    if (!guardTeacher(req, res, q.password)) return;

    if (q.view === "many") {
      const ids = String(q.ids || "").split(",").filter(Boolean).slice(0, 50);
      const out = {};
      for (const id of ids) {
        out[id] = publicView(await getJSON(K.analysis(id)));
      }
      return res.status(200).json({ ok: true, analyses: out });
    }

    const id = String(q.id || "");
    if (!id) return res.status(400).json({ error: "缺少答题卡 id" });
    return res.status(200).json({ ok: true, analysis: publicView(await getJSON(K.analysis(id))) });
  }

  if (req.method === "POST") {
    let body = req.body;
    if (typeof body === "string") {
      try { body = JSON.parse(body); } catch (_) { return res.status(400).json({ error: "请求格式不对" }); }
    }
    body = body || {};

    // ── 轻量自动判向接口：前端上传答题卡/原卷前传极小缩略图，返回每张需顺时针旋转的角度 ──
    if (body.action === "detectOrientation") {
      try {
        const rotations = await detectImageOrientations(body.images);
        return res.status(200).json({ ok: true, rotations });
      } catch (_) {
        const len = Array.isArray(body.images) ? Math.min(body.images.length, 9) : 0;
        return res.status(200).json({ ok: false, rotations: Array(len).fill(0) });
      }
    }

    const id = String(body.id || "");
    if (!id) return res.status(400).json({ error: "缺少答题卡 id" });

    const meta = await getJSON(K.sheet(id));
    if (!meta) return res.status(404).json({ error: "找不到这份答题卡" });

    // ── 新版：对照同校原卷，仅查基础题的初步提示（拿不准明说） ──
    if (body.action === "basicFeedback") {
      const password = String(body.password || "");
      const sid = String(body.sid || "");
      const force = !!body.force;
      if (password) {
        if (!guardTeacher(req, res, password)) return;
      } else if (!sid || String(meta.sid || "") !== sid) {
        return res.status(403).json({ error: "无权分析这份答题卡" });
      }
      if (!force) {
        const cached = await getJSON(K.basicFeedback(id));
        if (cached && cached.status === "done") {
          return res.status(200).json({ ok: true, status: "done", feedback: cached });
        }
      }
      try {
        const result = await runBasicFeedback(meta);
        return res.status(200).json({
          ok: result.status !== "error",
          status: result.status,
          message: result.message || "",
          feedback: result.status === "done" ? result : null,
        });
      } catch (e) {
        return res.status(502).json({ error: e?.message || "基础题初筛失败，请稍后重试" });
      }
    }

    // 两条路：
    //   1) 老师带密码手动重跑，返回完整报告字段；
    //   2) 上传页面刚拿到 id/sid 后立刻触发，sid 必须和档案一致，只回家长可见字段。
    // 第二条是自动分析真正可靠的触发点：上传函数里 fire-and-forget 会被 Vercel 冻结，
    // 而这个 POST 是独立的函数请求，前台不 await 它也能跑完。
    const password = String(body.password || "");
    const sid = String(body.sid || "");
    let familyOnly = false;

    if (password) {
      if (!guardTeacher(req, res, password)) return;
    } else if (sid) {
      if (String(meta.sid || "") !== sid) return res.status(403).json({ error: "不能分析这份答题卡" });
      familyOnly = true;
      const old = await getJSON(K.analysis(id));
      if (old && (old.status === "running" || old.status === "done")) {
        return res.status(200).json({ ok: !!old.ok, analysis: publicFamilyView(old) });
      }
    } else {
      return res.status(401).json({ error: "缺少触发凭证" });
    }

    // 同步等结果：老师点了按钮，就让他当场看到成功还是失败；
    // 上传页那边不 await，家长看到的是上传成功 + 稍后的结论。
    try {
      const result = await runAnalysis(id);
      return res.status(200).json({
        ok: !!result.ok,
        analysis: familyOnly ? publicFamilyView(result) : publicView(result),
      });
    } catch (e) {
      return res.status(502).json({ error: e?.message || "分析失败" });
    }
  }

  return res.status(405).json({ error: "只支持 GET / POST" });
}
