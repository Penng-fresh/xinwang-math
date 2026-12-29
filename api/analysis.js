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

const PAPER_DIGEST_VERSION = 2;

const PAPER_DIGEST_PROMPT = `你是资深初中数学教研员。请仔细阅读这套【学校考试原卷】图片（忽略原卷上可能残留的任何学生手写字迹，只看印刷体），整理出精确的试卷结构与「填空题 + 解答题」的标准答案参考表，供后续批改学生答题卡使用。

硬性要求：
1. 【精确读清印刷符号】：原卷上的绝对值竖线 |...|、负号、根号、分式、指数、括号、不等号与坐标必须 100% 忠实抄录，绝不能把 |√3 - 2| 看成 (√3 - 2)。
2. 【无需解选择题】：选择题只需统计总题数、题号范围与满分（如 10 题、共 30 分），不必逐题解选择题，把全部推理精力留给填空题和解答题。
3. 【精准标注压轴题】：填空题最后一空若明显属于动点/几何综合最值压轴题，标 isChallenge: true；解答题最后 1~2 道综合压轴大题（动点、动角、新定义探究、函数综合压轴等）标 isChallenge: true。
4. 【独立严谨验算】：对每一道非压轴的填空题、以及每一道非压轴解答题的每一个小问，独立计算并复核最终标准答案（分式化到最简、根式化到最简、双解写全、方程组写全 x 和 y），并给出 1 句核心中间结果 keySteps。若某道题因原卷缺图确实算不出，answer 写 "需看原图"。
5. 【严格遵守年级课标术语】：不乱用超纲名词（如初一带分母方程叫「含分母的一元一次方程」，不是「分式方程」）。

只返回严格 JSON（不要 Markdown 代码块和其他文字）：
{
  "totalScore": 120,
  "sections": {
    "choice": { "fullScore": 30, "count": 10, "range": "1-10" },
    "blank": { "fullScore": 18, "count": 6, "range": "11-16" },
    "freeResponse": { "fullScore": 72, "range": "17-25" }
  },
  "questions": [
    {
      "no": "第11题",
      "section": "blank",
      "fullScore": 3,
      "isChallenge": false,
      "stem": "精确印刷题干",
      "answer": "标准最终答案",
      "subAnswers": []
    },
    {
      "no": "第17题",
      "section": "freeResponse",
      "fullScore": 8,
      "isChallenge": false,
      "stem": "整题简述",
      "answer": "整题答案汇总",
      "subAnswers": [
        { "sub": "第(1)问", "stem": "精确印刷算式或题干", "answer": "标准答案", "keySteps": "关键中间化简步骤" }
      ]
    }
  ]
}`;

const SHEET_AUDIT_PROMPT = `你是严谨的初中数学阅卷核查员。现在给你【学生答题卡照片】和一份已经从清晰原卷整理好的【原卷结构与标准答案表】。

你的任务是做一次客观、逐栏、零幻觉的读卡核查（还不是最终家长话术），必须严格遵守以下规则：
1. 【严格区分黑笔原答与红笔阅卷痕迹】：
   - 黑笔字迹才是学生考场原始作答；红笔的得分印章、打叉（×）、半勾、圈错、扣分数字是学校阅卷痕迹；
   - 如果答题卡上出现大段红笔解题过程，那是讲评后的订正，切勿当成考场写对了。
2. 【第一步：逐栏抄录得分总账（scoreLedger）】：
   - choiceStamps：把选择题区域能看到的**每一个**红色得分印章数字按顺序全部列成数组（例如网阅常分三栏印「12分」「12分」「6分」，必须填 [12, 12, 6]，绝对不要把最后一栏的 6 错当成扣 6 分！若无得分印章则填 []）；
   - blankEarned：填空题大区右侧的红色总得分数字（如 13）；若卷面没有整区总分印章则填 null；
   - blankHasPerItemMarks：布尔值，填空每空旁边是否单独画了老师红笔勾/叉；
   - freeResponseScores：列出能看到的每道解答题题号、实得分（earned）与明显红笔批改痕迹（redMarks，如 "红印4分"、"红叉"、"满分8分"）。
3. 【第二步：填空题核对（blankChecks）】：
   - 若填空区拿了满分（blankEarned 等于原卷填空满分），blankChecks 直接返回空数组 []；
   - **只要明确看到 blankEarned < 填空满分，或某空旁有明确红叉/扣分**：逐一查看原卷表里所有 isChallenge=false 的基础填空题，仔细放大辨认学生在答题卡对应横线上写的黑笔内容（studentWritten），如实标注 legibility（"clear" 或 "unclear"），并与【原卷标准答案表】逐一比对，标注 matchesAnswer（"yes" / "no" / "unclear"）。看不清绝不硬猜，直接标 "unclear"。
4. 【第三步：基础解答题逐小问核对（freeResponseChecks）】：
   - 只核对【原卷表里 isChallenge=false 且答题卡上明确看到扣分/打叉/实得分低于满分】的基础解答题！拿满分的题严禁写入；
   - **多小问大题必须把每一小问都拆开核对**（例如第 17 题实得 4 分/满分 8 分，哪怕「4分」红印盖在第(2)问旁边，也必须把第(1)问和第(2)问两问的黑笔最终结果和过程都逐行抄录，分别与【原卷标准答案表】比对！）：
     * 如果某一问学生黑笔最终结果与标准答案一致且过程正确，matchesAnswer 必须填 "yes"；
     * 只把确实算错、漏步、或结果不等于标准答案的那一问标 matchesAnswer: "no"，并准确写出学生哪一步写错了（必须忠实于黑笔字迹和原卷题干，切勿被压在题干上的红色得分印章迷惑）。

只返回严格 JSON（不要 Markdown 代码块和其他文字）：
{
  "scoreLedger": {
    "detectedTotal": 103,
    "choiceStamps": [12, 12, 6],
    "blankEarned": 13,
    "blankHasPerItemMarks": false,
    "freeResponseScores": [
      { "no": "第17题", "earned": 4, "fullScore": 8, "redMarks": "大红印4分" }
    ]
  },
  "blankChecks": [
    {
      "no": "第14题",
      "studentWritten": "-2/3",
      "standardAnswer": "-2",
      "legibility": "clear",
      "matchesAnswer": "no",
      "note": "手写清晰为-2/3，与标准答案-2不符"
    }
  ],
  "freeResponseChecks": [
    {
      "no": "第17题",
      "sub": "第(1)问",
      "earned": 4,
      "fullScore": 8,
      "redMarkEvidence": "第17题满分8分实得4分",
      "studentSteps": "原式 = 2 - 1/3 + 1 = 8/3",
      "studentFinalAnswer": "8/3",
      "standardAnswer": "11√2/6 + 1",
      "legibility": "clear",
      "matchesAnswer": "no",
      "mistakeDetail": "计算√24÷√3和√(1/6)÷√3时把根号弄丢了，写成2和1/3"
    }
  ]
}`;

const VERIFY_AND_FORMAT_PROMPT = `你是彭老师的资深数学质检复核员，负责对着【学生答题卡照片】和【原卷标准答案表】，把初审找出的候选错题逐条复核，剔除一切可能的误判，最后生成面向家长的「基础题初步提示」。

复核铁律（宁漏勿错，绝不冤枉做对的题）：
1. 【必须亲眼复核每一条候选错题】：
   - 对着答题卡图片逐条检查初审候选列表：学生黑笔真的写了那个错答吗？对照【原卷标准答案表】真的算错了吗？有没有把红笔印章盖在旁边但实际做对的小问误当成错题？
   - 只要发现某条其实做对了、或者答题卡字迹模糊/被遮挡让你没有 100% 把握，一律标 confidence: "medium" 或直接删掉，严禁硬判。
2. 【严格服从程序已核实好的得分总账（verifiedLedger）】：
   - 如果 verifiedLedger 显示 choiceLost === 0（选择题满分），summary 严禁提任何选择题扣分；如果 choiceLost > 0，仅在 summary 里温和提醒一句「选择题共扣 X 分，建议对照学校答案自查」，严禁根据网阅红绿框猜具体错哪道选择题；
   - 如果 verifiedLedger 显示 blankLost > 0（填空区有扣分）：
     * 经过你亲眼复核、100% 确凿写错的基础填空题（非压轴），写入 confirmedIssues，category 选最贴切的一类，issue 里**只客观说清孩子填的答案、正确结果和考查考点（或明显漏负号/漏解）**，严禁凭空编造孩子草稿纸上的中间计算过程；
     * 若填空区手写字迹实在太小看不清具体错哪空，则不写入 confirmedIssues，而在 summary 里明确提醒「填空题共扣 X 分（满分 Y 实得 Z 分），建议对照原卷核对错空」。
3. 【跳过压轴题，严禁写废话型拿不准】：
   - 压轴填空和最后 1~2 道压轴大题一律不点评、不写入 confirmedIssues；
   - uncertainItems 默认必须为空数组 []，只有在明显还有大块基础分未定位且确实因拍照糊/反光/裁切看不清时才写 1~2 条具体补拍建议。
4. 【面向家长说大白话，严守年级课标术语】：
   - category 四选一：「概念没吃透」「熟练度不够」「审题计算大意」「答题规范/跳步」；
   - summary 用 45~90 字客观定性（基础底子如何、丢分集中在哪一块、平时盯什么），不制造焦虑、不吹捧、不乱估总分；
   - 每条 confirmedIssues 的 issue 用大白话（25~60 字），tip 给出家长在家能看懂的一句具体提醒（15~45 字）。

只返回严格 JSON（不要 Markdown 代码块和其他文字）：
{
  "summary": "45~90字总体判断",
  "confirmedIssues": [
    {
      "question": "题号，如：第14题 / 第17题第(1)问",
      "category": "概念没吃透 或 熟练度不够 或 审题计算大意 或 答题规范/跳步",
      "evidence": "扣分与核对依据，如：填空区满分18分实得13分，第14题手写-2/3（正解-2）",
      "confidence": "high 或 medium",
      "issue": "家长听得懂的大白话错因说明（25~60字）",
      "tip": "家长能看懂的一句提醒（15~45字）"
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

function normMathAnswer(s) {
  return String(s || "")
    .replace(/\s+/g, "")
    .replace(/[，,]/g, ",")
    .replace(/−|－/g, "-")
    .replace(/（/g, "(")
    .replace(/）/g, ")")
    .replace(/^答[:：]/, "")
    .toLowerCase();
}

function formatDigestForPrompt(digest) {
  const sec = digest?.sections || {};
  const lines = [];
  lines.push(
    `全卷满分：${digest?.totalScore || "未知"} 分；` +
      `选择题：${sec.choice?.range || ""}（共 ${sec.choice?.count || "?"} 题，满分 ${sec.choice?.fullScore || "?"} 分）；` +
      `填空题：${sec.blank?.range || ""}（共 ${sec.blank?.count || "?"} 题，满分 ${sec.blank?.fullScore || "?"} 分）；` +
      `解答题：${sec.freeResponse?.range || ""}（满分 ${sec.freeResponse?.fullScore || "?"} 分）。`
  );
  lines.push("");
  for (const q of digest?.questions || []) {
    const tag = q.isChallenge ? "【压轴-跳过不点评】" : q.section === "blank" ? "【基础填空】" : "【基础解答】";
    const full = q.fullScore ? `（满分${q.fullScore}分）` : "";
    lines.push(`${q.no}${full} ${tag}`);
    if (q.stem) lines.push(`  题干：${String(q.stem).slice(0, 320)}`);
    if (!q.isChallenge) {
      if (Array.isArray(q.subAnswers) && q.subAnswers.length > 0) {
        for (const sub of q.subAnswers) {
          lines.push(
            `  - ${sub.sub}：题干=${sub.stem || ""} ｜ 标准答案=${sub.answer || ""}` +
              (sub.keySteps ? ` ｜ 关键步骤=${sub.keySteps}` : "")
          );
        }
      } else {
        lines.push(`  标准答案：${q.answer || ""}`);
      }
    }
  }
  return lines.join("\n");
}

// 阶段 0：按「考试+学校」一次性预解析干净原卷，结果缓存在 Redis（原卷更新时自动重建）
async function ensurePaperDigest(examId, school, grade, examName, paperImgs, paperMeta) {
  const cacheKey = K.examSchoolPaperDigest(examId, school);
  const paperStamp = Number(paperMeta?.updatedAt || 0);
  try {
    const cached = await getJSON(cacheKey);
    if (
      cached &&
      cached.version === PAPER_DIGEST_VERSION &&
      Number(cached.paperUpdatedAt || 0) === paperStamp &&
      Array.isArray(cached.questions) &&
      cached.questions.length > 0
    ) {
      return cached;
    }
  } catch (_) {}

  const paperNoteHint = paperMeta?.note ? `彭老师补充说明：${paperMeta.note}。` : "";
  const userText = `这 ${paperImgs.length} 张图片是「${school}」${grade || ""}「${examName || "考试"}」的原卷。${paperNoteHint}请按规则提取试卷结构，并独立精准计算所有非压轴填空题与非压轴解答题（逐小问）的标准答案，返回 JSON。`;
  const { json } = await visionJSON({
    system: PAPER_DIGEST_PROMPT,
    user: userText,
    images: paperImgs,
    imageDetail: "high",
    maxTokens: 16384,
    attempts: 2,
    budgetMs: 75000,
  });

  const digest = {
    version: PAPER_DIGEST_VERSION,
    paperUpdatedAt: paperStamp,
    totalScore: Number(json?.totalScore) || 0,
    sections: {
      choice: {
        fullScore: Number(json?.sections?.choice?.fullScore) || 0,
        count: Number(json?.sections?.choice?.count) || 0,
        range: String(json?.sections?.choice?.range || ""),
      },
      blank: {
        fullScore: Number(json?.sections?.blank?.fullScore) || 0,
        count: Number(json?.sections?.blank?.count) || 0,
        range: String(json?.sections?.blank?.range || ""),
      },
      freeResponse: {
        fullScore: Number(json?.sections?.freeResponse?.fullScore) || 0,
        range: String(json?.sections?.freeResponse?.range || ""),
      },
    },
    questions: Array.isArray(json?.questions) ? json.questions.slice(0, 40) : [],
    updatedAt: Date.now(),
  };

  if (digest.questions.length > 0) {
    try {
      await setJSON(cacheKey, digest);
    } catch (_) {}
  }
  return digest;
}

// 确定性 JS 算账校验，避免模型把分栏印章误当成扣分，并过滤掉实际做对或压轴的候选项
function computeVerifiedLedger(digest, audit, knownScore) {
  const sec = digest?.sections || {};
  const rawLedger = audit?.scoreLedger || {};

  const choiceFull = Number(sec.choice?.fullScore) || 0;
  const choiceStamps = Array.isArray(rawLedger.choiceStamps)
    ? rawLedger.choiceStamps.map((x) => Number(x)).filter((n) => Number.isFinite(n) && n >= 0 && n <= 100)
    : [];
  const choiceSum = choiceStamps.reduce((a, b) => a + b, 0);
  const choiceValid = choiceFull > 0 && choiceStamps.length > 0 && choiceSum <= choiceFull;
  const choiceEarned = choiceValid ? choiceSum : null;
  const choiceLost = choiceValid ? Math.max(0, choiceFull - choiceEarned) : null;

  const blankFull = Number(sec.blank?.fullScore) || 0;
  const rawBlank = rawLedger.blankEarned;
  const blankNum = rawBlank !== null && rawBlank !== undefined && rawBlank !== "" ? Number(rawBlank) : NaN;
  const blankValid = blankFull > 0 && Number.isFinite(blankNum) && blankNum >= 0 && blankNum <= blankFull;
  const blankEarned = blankValid ? blankNum : null;
  const blankLost = blankValid ? Math.max(0, blankFull - blankEarned) : null;

  const challengeSet = new Set(
    (digest?.questions || []).filter((q) => q && q.isChallenge).map((q) => String(q.no || "").replace(/\s+/g, ""))
  );
  const isChallengeNo = (no) => {
    const clean = String(no || "").replace(/\s+/g, "");
    for (const c of challengeSet) {
      if (c && (clean === c || clean.startsWith(c))) return true;
    }
    return false;
  };

  // 过滤填空题候选错题：满分必空、压轴必跳过、明确与标准答案相等必剔除
  const blankCandidates = [];
  if (blankLost === null || blankLost > 0) {
    for (const b of Array.isArray(audit?.blankChecks) ? audit.blankChecks : []) {
      if (!b || !b.no || isChallengeNo(b.no)) continue;
      if (String(b.legibility || "").toLowerCase() !== "clear") continue;
      if (String(b.matchesAnswer || "").toLowerCase() !== "no") continue;
      const wNorm = normMathAnswer(b.studentWritten);
      const aNorm = normMathAnswer(b.standardAnswer);
      if (wNorm && aNorm && wNorm === aNorm) continue;
      blankCandidates.push(b);
    }
  }

  // 过滤解答题候选错题：压轴必跳过、明确拿满分必跳过、最终答案与标准答案一致必剔除
  const freeCandidates = [];
  for (const f of Array.isArray(audit?.freeResponseChecks) ? audit.freeResponseChecks : []) {
    if (!f || !f.no || isChallengeNo(f.no)) continue;
    if (String(f.matchesAnswer || "").toLowerCase() !== "no") continue;
    const earned = f.earned !== null && f.earned !== undefined && f.earned !== "" ? Number(f.earned) : NaN;
    const full = f.fullScore !== null && f.fullScore !== undefined && f.fullScore !== "" ? Number(f.fullScore) : NaN;
    if (Number.isFinite(earned) && Number.isFinite(full) && full > 0 && earned >= full) continue;
    const wNorm = normMathAnswer(f.studentFinalAnswer);
    const aNorm = normMathAnswer(f.standardAnswer);
    if (wNorm && aNorm && wNorm === aNorm) continue;
    freeCandidates.push(f);
  }

  return {
    knownScore: knownScore !== null && Number.isFinite(knownScore) ? knownScore : null,
    totalScore: Number(digest?.totalScore) || 0,
    choiceFull,
    choiceStamps,
    choiceEarned,
    choiceLost,
    blankFull,
    blankEarned,
    blankLost,
    blankHasPerItemMarks: !!rawLedger.blankHasPerItemMarks,
    blankCandidates,
    freeCandidates,
  };
}

  const paperNoteHint = paperMeta.note ? `彭老师对该校原卷的补充说明：${paperMeta.note}。` : "";

  // 阶段 0：读取或构建同校原卷结构与标准答案缓存（同校只需解析一次）
  const digest = await ensurePaperDigest(
    sheet.examId,
    school,
    sheet.grade || "",
    sheet.examName || "考试",
    paperImgs,
    paperMeta
  );
  const digestText = formatDigestForPrompt(digest);

  // 阶段 1：只将学生答题卡以高清模式送入视觉模型，对照原卷标准答案表逐栏读分、抄录、找候选错题
  const scoreHint =
    knownScore !== null && Number.isFinite(knownScore)
      ? `该生已知总分为 ${knownScore} 分（全卷满分 ${digest.totalScore || "见原卷"} 分）。`
      : `若答题卡卷头有总分，请读取填入 detectedTotal。`;
  const stage1User =
    `以下是「${school}」${sheet.grade || ""}「${sheet.examName || "考试"}」的原卷结构与标准答案表：\n\n${digestText}\n\n` +
    `${paperNoteHint}${scoreHint}\n` +
    `上面附带的 ${sheetImgs.length} 张图片全部是该学生的答题卡照片。请按规则输出 scoreLedger、blankChecks 和 freeResponseChecks 的严格 JSON。`;

  const { json: auditJson } = await visionJSON({
    system: SHEET_AUDIT_PROMPT,
    user: stage1User,
    images: sheetImgs,
    imageDetail: "high",
    maxTokens: 12288,
    attempts: 2,
    budgetMs: 55000,
  });

  // 确定性 JS 算账 + 硬过滤
  const ledger = computeVerifiedLedger(digest, auditJson, knownScore);

  // 阶段 2：独立怀疑式二次视觉复核 + 家长端话术定稿
  const ledgerSummaryObj = {
    knownScore: ledger.knownScore,
    totalScore: ledger.totalScore,
    choiceFull: ledger.choiceFull,
    choiceStamps: ledger.choiceStamps,
    choiceEarned: ledger.choiceEarned,
    choiceLost: ledger.choiceLost,
    blankFull: ledger.blankFull,
    blankEarned: ledger.blankEarned,
    blankLost: ledger.blankLost,
  };
  const stage2User =
    `【原卷结构与标准答案表】\n${digestText}\n\n` +
    `【程序已核实得分总账 verifiedLedger】\n${JSON.stringify(ledgerSummaryObj)}\n\n` +
    `【初审候选错题（请逐条对照上面的答题卡图片严审，冤枉的或模糊的必须剔除）】\n` +
    `基础填空候选：${JSON.stringify(ledger.blankCandidates)}\n` +
    `基础解答候选：${JSON.stringify(ledger.freeCandidates)}\n\n` +
    `${paperNoteHint}请完成二次复核并输出最终 JSON。`;

  const { json } = await visionJSON({
    system: VERIFY_AND_FORMAT_PROMPT,
    user: stage2User,
    images: sheetImgs,
    imageDetail: "high",
    maxTokens: 10240,
    attempts: 2,
    budgetMs: 55000,
  });

  const rawConfirmed = Array.isArray(json?.confirmedIssues)
    ? json.confirmedIssues.filter((x) => x && (x.question || x.issue))
    : [];
  const challengeNoSet = new Set(
    (digest?.questions || []).filter((q) => q && q.isChallenge).map((q) => String(q.no || "").replace(/\s+/g, ""))
  );
  const highConfirmed = rawConfirmed
    .filter((x) => {
      if (String(x.confidence || "high").toLowerCase() !== "high") return false;
      if (String(x.evidence || "").trim().length < 2) return false;
      const qClean = String(x.question || "").replace(/\s+/g, "");
      for (const c of challengeNoSet) {
        if (c && (qClean === c || qClean.startsWith(c))) return false;
      }
      return true;
    })
    .slice(0, 6)
    .map((x) => ({
      question: String(x.question || "").trim(),
      category: String(x.category || "").trim(),
      evidence: String(x.evidence || "").trim(),
      issue: String(x.issue || "").trim(),
      tip: String(x.tip || "").trim(),
    }));
  const droppedCount = rawConfirmed.length - highConfirmed.length;

  let finalSummary =
    highConfirmed.length === 0 && droppedCount > 0
      ? "答题卡已收到！部分页面角度偏斜或字迹较浅，系统暂不做勉强判断，彭老师会在后台查看原件。"
      : String(json?.summary || "").trim() || "已对照原卷查看基础题部分，具体请以彭老师人工查看为准。";

  // 最终确定性兜底：若填空区确有扣分，既没进入错题明细又没在总结里提到填空，自动补齐提醒
  const blankRangeNos = new Set(
    (digest?.questions || []).filter((q) => q && q.section === "blank").map((q) => String(q.no || "").replace(/\s+/g, ""))
  );
  const hasBlankIssue = highConfirmed.some((it) => {
    const qClean = String(it.question || "").replace(/\s+/g, "");
    for (const b of blankRangeNos) {
      if (b && (qClean === b || qClean.startsWith(b))) return true;
    }
    return false;
  });
  if (ledger.blankLost !== null && ledger.blankLost > 0 && !hasBlankIssue && !finalSummary.includes("填空")) {
    finalSummary = `${finalSummary.replace(/[。！!]+$/, "")}；另外填空题共扣 ${ledger.blankLost} 分（满分 ${ledger.blankFull} 分实得 ${ledger.blankEarned} 分），建议对照原卷核对错空。`;
  }

  const feedback = {
    status: "done",
    pipelineVersion: PAPER_DIGEST_VERSION,
    school,
    paperPagesUsed: paperImgs.length,
    sheetPagesUsed: sheetImgs.length,
    ledger: ledgerSummaryObj,
    summary: finalSummary,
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
