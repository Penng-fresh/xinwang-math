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

const PIPELINE_VERSION = 3;

// 第一段：只看学生答题卡（高清模式），不解数学题、不看原卷，专注精准抄录得分印章与学生手写答案
const SHEET_EXTRACT_PROMPT = `你是极其严谨的初中数学答题卡视觉抄录员。现在只给你【学生答题卡照片】（不给原卷，不需要你解题或判对错），请你 100% 忠实抄录卡面上的红笔得分印章和学生黑笔原答。

硬性要求：
1. 【严格区分黑笔原答与红笔阅卷痕迹】：
   - 黑笔字迹才是学生考场原始作答；红笔得分印章、打叉（×）、半勾、圈错、扣分数字是阅卷痕迹；
   - 若卡面有大段红笔补写过程，那是讲评订正，严禁当成学生考场黑笔作答抄录。
2. 【逐栏抄录得分总账（scoreLedger）】：
   - choiceHeaderFull：选择题大标题上印的满分数字（如「共10小题，每小题3分，共30分」填 30，看不清填 null）；
   - choiceStamps：把选择题区域看到的**每一个**红色得分印章数字全部按顺序放进数组（如三栏分别印「12分」「12分」「6分」，必须填 [12, 12, 6]，绝不要只写最后一个 6！无印章填 []）；
   - blankHeaderFull：填空题大标题上印的满分数字（如 18，看不清填 null）；
   - blankEarned：填空题大区右侧的红色总得分数字（如 13，无整区印章填 null）；
   - freeHeaderFull：解答题大标题上印的满分数字（如 72，看不清填 null）；
   - detectedTotal：卷头能看到的红色总分数字（如 103，看不到填 null）。
3. 【抄录填空题黑笔作答（blankItems）】：
   - 只要填空区实得分低于满分、或某空旁有红叉/扣分、或不确定是否满分，就把每道填空题（按题号如「第11题」）的学生黑笔最终答案逐空精准抄录；
   - 特别盯紧负号（-）、分式（-2/3）、根号（4√5）、正负号（±2）、方程组大括号（x=1, y=-3）；
   - 每空标清 legibility（"clear" 或 "unclear"）和 redMark（该空旁若有单独红勾/红叉/扣分则写明，无则写 ""）。看不清绝不乱猜，直接标 "unclear"。
4. 【抄录解答题得分与关键手写过程（freeResponseItems）】：
   - 列出能看到的每一道解答题（如「第17题」到最后一题）：
     * no：题号；
     * earned：红笔得分数字（无则 null）；
     * redMarks：看到的红笔痕迹（如 "红印4分"、"红叉"、"半勾"、"-2"）；
     * subAnswers：对于最后 1～2 道综合压轴大题可以只记分数、不必抄长过程；但对于前面所有基础/中档解答题（特别是带多个小问如 (1)(2) 的计算/解方程/作图/应用题，以及任何有红叉、扣分、空白或得分偏低的题），**必须把每一小问拆开**，忠实抄录学生黑笔的关键化简步骤（steps）和最终结果（finalAnswer），并标清 legibility（"clear" 或 "unclear"）。

只返回严格 JSON（不要 Markdown 代码块和其他文字）：
{
  "scoreLedger": {
    "detectedTotal": 103,
    "choiceHeaderFull": 30,
    "choiceStamps": [12, 12, 6],
    "blankHeaderFull": 18,
    "blankEarned": 13,
    "freeHeaderFull": 72
  },
  "blankItems": [
    { "no": "第11题", "studentWritten": "±2", "legibility": "clear", "redMark": "" }
  ],
  "freeResponseItems": [
    {
      "no": "第17题",
      "earned": 4,
      "redMarks": "红印4分",
      "subAnswers": [
        { "sub": "第(1)问", "steps": "原式 = 2 - 1/3 + 1 = 8/3", "finalAnswer": "8/3", "legibility": "clear" },
        { "sub": "第(2)问", "steps": "原式 = 12 + 1 - 4√3 - 4 + 2 - √3 = 11 - 5√3", "finalAnswer": "11 - 5√3", "legibility": "clear" }
      ]
    }
  ]
}`;

// 第二段：只看干净原卷 + 第一段精准抄录结果，只解真正扣分/待核对的基础题并严格交叉验证
const TARGETED_GRADE_PROMPT = `你是初中数学彭老师的资深阅卷复核助教。现在给你：
1. 上方附带的【干净学校原卷照片】（只看印刷体，彻底忽略原卷上可能残留的任何别人手写字迹）；
2. 下方文本中的【程序已核实得分总账 verifiedLedger】与【学生答题卡高清抄录数据】（已由前序高清读卡器提取，不含压字印章干扰）。

请严格按以下五条铁律完成「基础题靶向核对 + 家长初步提示」：
1. 【严格服从 verifiedLedger，严禁推翻已核实总账】：
   - 选择题区：如果 choiceLost === 0，严禁提任何选择题扣分；如果 choiceLost > 0，仅在 summary 里顺嘴提醒「选择题共扣 X 分，建议对照学校答案自查」，严禁根据机读框猜具体哪道选择题错；
   - 填空题区：如果 blankLost === 0，严禁质疑任何填空题！只有当 blankLost > 0（或某空有明确红叉）时，才逐一从原卷读取所有**非压轴基础填空题**（填空最后一空若属动点/几何综合最值压轴题则跳过），独立精准算出标准答案，再与学生抄录的 legibility="clear" 结果逐一比对，并结合 blankLost 总扣分交叉验证！
     * 确凿不符的基础填空写入 confirmedIssues（issue 只客观写明学生填的答案、正确结果和考查考点或漏负号/漏解，**严禁凭空编造学生草稿纸上的中间算错过程**）；
     * 若因字迹 unclear 无法确定具体错哪空，不写入 confirmedIssues，改为在 summary 里明确写清「填空题共扣 X 分（满分 Y 分实得 Z 分），建议对照原卷核对错空」。
2. 【精准定位扣分的基础解答题，绝不冤枉做对的小问】：
   - 跳过最后 1～2 道综合压轴大题（如动点、动角、新定义、二次/一次函数综合压轴），把它们扣掉的分算进总扣分账即可，绝不点评；
   - 针对前面基础/中档解答题中【有明确红叉/扣分，或得分明显低于该题常规满分、导致解答区总分未拿满】的题目（例如含 (1)(2) 两小问的计算题实得 4 分）：
     * **必须先从上方干净原卷精确读取每一小问的印刷公式**（盯紧绝对值 |...|、根号、负号、指数、括号，绝不看错符号），独立算出每一小问的标准答案 standardAnswer；
     * 再将每一小问的学生抄录 finalAnswer 与 standardAnswer 严格比对：做对的小问（两者相等且步骤合理）严禁冤枉，只把真正算错的那一问写入 confirmedIssues！
   - 任何学生抄录结果与你算出的 standardAnswer 完全一致、或学生步骤和结果都正确的小题，绝对禁止写入 confirmedIssues。
3. 【必须输出可机审的字段】：
   - 每条 confirmedIssues 必须同时填写 studentWritten（学生实际写的结果）、standardAnswer（你从原卷独立算出的标准答案）、isChallenge（必须为 false）、evidence（明确扣分与比对证据）、confidence（"high" 或 "medium"，有任何拿不准一律填 "medium"）。
4. 【严禁写废话型「拿不准」】：
   - uncertainItems 默认必须为空数组 []，只有在明显还有未定位的大块基础扣分且答题卡对应题号确为 unclear 看不清时才写 1～2 条具体补拍提示。
5. 【面向家长说人话，严守年级课标术语】：
   - 严禁乱用超纲名词（如初一带分母方程叫「含分母的一元一次方程」，不是「分式方程」）；
   - category 四选一：「概念没吃透」「熟练度不够」「审题计算大意」「答题规范/跳步」；
   - summary 用 45～95 字客观定性（基础底子如何、丢分集中在哪一块、平时重点盯哪），不制造焦虑、不吹捧、不乱估总分；
   - issue 用家长听得懂的大白话（25～60 字），tip 给一句家长在家能看懂的提醒（15～45 字）。

只返回严格 JSON（不要 Markdown 代码块和其他文字）：
{
  "summary": "45~95字总体判断",
  "confirmedIssues": [
    {
      "question": "题号，如：第14题 / 第17题第(1)问",
      "section": "blank 或 freeResponse",
      "isChallenge": false,
      "category": "概念没吃透 或 熟练度不够 或 审题计算大意 或 答题规范/跳步",
      "studentWritten": "学生写的最终结果",
      "standardAnswer": "原卷标准答案",
      "evidence": "扣分与核对依据，如：填空区满分18分实得13分，第14题填-2/3（正解-2）",
      "confidence": "high 或 medium",
      "issue": "家长听得懂的大白话错因说明（25~60字）",
      "tip": "家长能看懂的一句具体提醒（15~45字）"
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

function toFiniteNum(v) {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

// 确定性 JS 算账校验（彻底杜绝模型把分栏印章 12+12+6 里的 6 误当成扣 6 分）
function buildSheetLedger(extracted, knownScore) {
  const sl = extracted?.scoreLedger || {};
  const choiceFull = toFiniteNum(sl.choiceHeaderFull);
  const choiceStamps = Array.isArray(sl.choiceStamps)
    ? sl.choiceStamps.map(toFiniteNum).filter((n) => n !== null && n >= 0 && n <= 100)
    : [];
  const choiceSum = choiceStamps.length > 0 ? choiceStamps.reduce((a, b) => a + b, 0) : null;
  const choiceValid = choiceFull !== null && choiceFull > 0 && choiceSum !== null && choiceSum <= choiceFull;
  const choiceEarned = choiceValid ? choiceSum : null;
  const choiceLost = choiceValid ? Math.max(0, choiceFull - choiceEarned) : null;

  const blankFull = toFiniteNum(sl.blankHeaderFull);
  const rawBlank = toFiniteNum(sl.blankEarned);
  const blankValid = blankFull !== null && blankFull > 0 && rawBlank !== null && rawBlank >= 0 && rawBlank <= blankFull;
  const blankEarned = blankValid ? rawBlank : null;
  const blankLost = blankValid ? Math.max(0, blankFull - blankEarned) : null;

  const freeFull = toFiniteNum(sl.freeHeaderFull);
  const freeItems = Array.isArray(extracted?.freeResponseItems) ? extracted.freeResponseItems : [];
  const freeScores = freeItems.map((it) => toFiniteNum(it?.earned)).filter((n) => n !== null && n >= 0);
  const freeEarnedSum = freeScores.length >= 3 ? freeScores.reduce((a, b) => a + b, 0) : null;
  const freeValid = freeFull !== null && freeFull > 0 && freeEarnedSum !== null && freeEarnedSum <= freeFull;
  const freeLost = freeValid ? Math.max(0, freeFull - freeEarnedSum) : null;

  return {
    knownScore: knownScore !== null && Number.isFinite(knownScore) ? knownScore : toFiniteNum(sl.detectedTotal),
    choiceFull,
    choiceStamps,
    choiceEarned,
    choiceLost,
    blankFull,
    blankEarned,
    blankLost,
    freeFull,
    freeEarnedSum: freeValid ? freeEarnedSum : null,
    freeLost,
  };
}

  const paperNoteHint = paperMeta.note ? `彭老师对该校原卷的补充说明：${paperMeta.note}。` : "";

  // 第一段：只送学生答题卡（高清模式），专注精准抄录得分印章与学生手写结果，彻底免受 6 页原卷分散注意力
  const stage1User =
    `上面附带的 ${sheetImgs.length} 张图片全部是${sheet.grade || ""}学生本次「${sheet.examName || "考试"}」的答题卡照片。` +
    (knownScore !== null && Number.isFinite(knownScore) ? `已知该生总分为 ${knownScore} 分。` : "") +
    `请严格按规则抄录 scoreLedger、blankItems 和 freeResponseItems，不要自己解题，返回 JSON。`;

  const { json: sheetData } = await visionJSON({
    system: SHEET_EXTRACT_PROMPT,
    user: stage1User,
    images: sheetImgs,
    imageDetail: "high",
    maxTokens: 8192,
    attempts: 2,
    budgetMs: 50000,
  });

  // 中间层：确定性 JS 算账
  const ledger = buildSheetLedger(sheetData, knownScore);
  const blankItems = Array.isArray(sheetData?.blankItems) ? sheetData.blankItems.slice(0, 12) : [];
  const freeItems = Array.isArray(sheetData?.freeResponseItems) ? sheetData.freeResponseItems.slice(0, 16) : [];

  // 第二段：只送干净原卷 + 第一段精准抄录数据，彻底消除答题卡红印压住题干绝对值竖线的干扰
  const stage2User =
    `上方附带的 ${paperImgs.length} 张图片是「${school}」${sheet.grade || ""}「${sheet.examName || "考试"}」的干净原卷。${paperNoteHint}\n\n` +
    `【程序已核实得分总账 verifiedLedger】\n${JSON.stringify(ledger)}\n\n` +
    `【学生答题卡填空区高清抄录】\n${JSON.stringify(blankItems)}\n\n` +
    `【学生答题卡解答区高清抄录】\n${JSON.stringify(freeItems)}\n\n` +
    `请只针对存在扣分的基础题从原卷读取精确题干并独立计算标准答案，与学生抄录数据逐项核对，返回严格 JSON。`;

  const { json } = await visionJSON({
    system: TARGETED_GRADE_PROMPT,
    user: stage2User,
    images: paperImgs,
    maxTokens: 12288,
    attempts: 2,
    budgetMs: 75000,
  });

  // 后置确定性 JS 防错闸门：剔除压轴题、剔除填空满分时的填空指控、剔除学生答案与标准答案实际一致的误判
  const rawConfirmed = Array.isArray(json?.confirmedIssues)
    ? json.confirmedIssues.filter((x) => x && (x.question || x.issue))
    : [];
  const highConfirmed = rawConfirmed
    .filter((x) => {
      if (x.isChallenge === true) return false;
      if (String(x.confidence || "high").toLowerCase() !== "high") return false;
      if (String(x.evidence || "").trim().length < 2) return false;
      const isBlank = String(x.section || "").toLowerCase() === "blank";
      if (isBlank && ledger.blankLost === 0) return false;
      const wNorm = normMathAnswer(x.studentWritten);
      const aNorm = normMathAnswer(x.standardAnswer);
      if (wNorm && aNorm && wNorm === aNorm) return false;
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

  // 确定性兜底：填空确有扣分但未进入明细也未写进总结时自动补全提醒
  const hasBlankIssue = rawConfirmed.some(
    (x) =>
      String(x.section || "").toLowerCase() === "blank" &&
      String(x.confidence || "high").toLowerCase() === "high" &&
      x.isChallenge !== true
  );
  if (ledger.blankLost !== null && ledger.blankLost > 0 && !hasBlankIssue && !finalSummary.includes("填空")) {
    finalSummary = `${finalSummary.replace(/[。！!]+$/, "")}；另外填空题共扣 ${ledger.blankLost} 分（满分 ${ledger.blankFull} 分实得 ${ledger.blankEarned} 分），建议对照原卷核对错空。`;
  }

  const feedback = {
    status: "done",
    pipelineVersion: PIPELINE_VERSION,
    school,
    paperPagesUsed: paperImgs.length,
    sheetPagesUsed: sheetImgs.length,
    ledger,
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
