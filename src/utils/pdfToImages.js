// 前端按需将 PDF 试卷正文页渲染为高清 JPEG（零外部 CDN 依赖，首次选 PDF 时才动态加载 pdfjs-dist）

const ANSWER_START_RE = /(?:参考答案|答案与解析|试题解析|参考答案及评分标准|答案第\s*1\s*页|【\s*参考答案\s*】|参考答案及解析)/;
const MAX_PDF_BYTES = 40 * 1024 * 1024;

let _pdfjsPromise = null;

export function isPdfFile(file) {
  if (!file) return false;
  const type = String(file.type || "").toLowerCase();
  if (type === "application/pdf") return true;
  return /\.pdf$/i.test(String(file.name || ""));
}

async function loadPdfJs() {
  if (!_pdfjsPromise) {
    _pdfjsPromise = Promise.all([
      import("pdfjs-dist"),
      import("pdfjs-dist/build/pdf.worker.min.js?url"),
    ])
      .then(([rawMod, workerUrlMod]) => {
        const lib = rawMod && rawMod.getDocument ? rawMod : rawMod?.default;
        if (!lib || !lib.getDocument) throw new Error("PDF 渲染组件加载失败");
        if (lib.GlobalWorkerOptions && workerUrlMod?.default) {
          lib.GlobalWorkerOptions.workerSrc = workerUrlMod.default;
        }
        return lib;
      })
      .catch((e) => {
        _pdfjsPromise = null;
        throw e;
      });
  }
  return _pdfjsPromise;
}

async function extractPageText(pdfDoc, pageNum) {
  try {
    const page = await pdfDoc.getPage(pageNum);
    const tc = await page.getTextContent();
    const txt = (tc.items || []).map((it) => String(it?.str || "")).join(" ").replace(/\s+/g, " ").trim();
    try {
      page.cleanup && page.cleanup();
    } catch (_) {}
    return txt;
  } catch (_) {
    return "";
  }
}

// 解析 PDF 页数并自动定位「试卷正文」末页（识别并跳过末尾的参考答案与空白分节页）
export async function inspectPdfFile(file, maxPages = 8) {
  if (!file) throw new Error("未选择 PDF 文件");
  if (file.size > MAX_PDF_BYTES) {
    throw new Error("PDF 文件超过 40MB，请压缩或拆分后再试");
  }
  const pdfjsLib = await loadPdfJs();
  const buf = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buf) });
  const pdfDoc = await loadingTask.promise;
  const numPages = Number(pdfDoc.numPages || 0);
  if (numPages <= 0) {
    try {
      await pdfDoc.destroy();
    } catch (_) {}
    throw new Error("PDF 中没有可读取的页面");
  }

  const scanLimit = Math.min(numPages, 30);
  const pageTexts = [];
  let hasAnswerSection = false;
  let bodyEnd = numPages;

  for (let p = 1; p <= scanLimit; p++) {
    const txt = await extractPageText(pdfDoc, p);
    pageTexts.push(txt);
    if (p >= 2 && ANSWER_START_RE.test(txt.slice(0, 400))) {
      hasAnswerSection = true;
      bodyEnd = p - 1;
      break;
    }
  }

  const hasTextLayer = (pageTexts[0] || "").length > 30;
  if (hasAnswerSection && hasTextLayer) {
    while (bodyEnd > 1 && (pageTexts[bodyEnd - 1] || "").length < 8) {
      bodyEnd--;
    }
  }

  const suggestedStart = 1;
  const suggestedEnd = Math.max(1, Math.min(bodyEnd, maxPages));
  return {
    pdfDoc,
    fileName: file.name || "原卷.pdf",
    numPages,
    bodyEnd,
    hasAnswerSection,
    suggestedStart,
    suggestedEnd,
  };
}

function canvasToJpegBase64(cv, quality) {
  const full = cv.toDataURL("image/jpeg", quality);
  if (!full || !full.includes(",")) throw new Error("PDF 页面转图失败");
  return full.split(",")[1];
}

// 将 PDF 指定页码区间渲染为自适应压缩的 JPEG 数组，确保总体积稳稳落在 Vercel 请求上限内
export async function renderPdfPagesToJpegs(
  pdfDoc,
  startPage,
  endPage,
  { maxTotalChars = 3_200_000, onProgress } = {}
) {
  const numPages = Number(pdfDoc?.numPages || 0);
  const start = Math.max(1, Math.min(Number(startPage) || 1, numPages));
  const end = Math.max(start, Math.min(Number(endPage) || start, numPages));
  const count = end - start + 1;
  const perBudget = Math.floor(maxTotalChars / Math.max(1, count));
  const targetMaxSide = count <= 2 ? 1800 : count <= 4 ? 1550 : count <= 6 ? 1400 : 1300;
  const qualities = [0.8, 0.7, 0.6, 0.52, 0.45];
  const out = [];

  for (let p = start; p <= end; p++) {
    if (onProgress) {
      onProgress(`正在将 PDF 第 ${p} 页转为图片（${p - start + 1}/${count}）…`);
    }
    const page = await pdfDoc.getPage(p);
    const baseVp = page.getViewport({ scale: 1 });
    const longest = Math.max(baseVp.width || 1, baseVp.height || 1);
    const scale = Math.min(2.6, Math.max(1.0, targetMaxSide / longest));
    const vp = page.getViewport({ scale });

    const cv = document.createElement("canvas");
    cv.width = Math.max(1, Math.round(vp.width));
    cv.height = Math.max(1, Math.round(vp.height));
    const ctx = cv.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, cv.width, cv.height);

    await page.render({ canvasContext: ctx, viewport: vp }).promise;

    let data = "";
    for (let i = 0; i < qualities.length; i++) {
      data = canvasToJpegBase64(cv, qualities[i]);
      if (data.length <= perBudget) break;
    }

    // 极端复杂彩色扫描页兜底缩尺寸，防止单页超预算
    if (data.length > perBudget) {
      const shrink = document.createElement("canvas");
      shrink.width = Math.max(1, Math.round(cv.width * 0.8));
      shrink.height = Math.max(1, Math.round(cv.height * 0.8));
      const sctx = shrink.getContext("2d");
      sctx.fillStyle = "#ffffff";
      sctx.fillRect(0, 0, shrink.width, shrink.height);
      sctx.drawImage(cv, 0, 0, shrink.width, shrink.height);
      data = canvasToJpegBase64(shrink, 0.5);
      shrink.width = 0;
      shrink.height = 0;
    }

    cv.width = 0;
    cv.height = 0;
    try {
      page.cleanup && page.cleanup();
    } catch (_) {}

    out.push({ data, mediaType: "image/jpeg" });
  }

  return out;
}
