// 全站统一前端照片读取与压缩工具
// 解决安卓/苹果微信内置浏览器中的三大高频报错：
//   1. 高像素原图（1200万~5000万像素）走 FileReader.readAsDataURL 爆内存 → 优先 createImageBitmap / ObjectURL 零拷贝解码
//   2. 手机高效存储格式（HEIC/HEIF）安卓微信原生解不开 → 仅在原生解码失败时按需动态加载 heic2any 自动转 JPG（普通照片零加载开销）
//   3. 安卓部分相册返回空 file.type 或 octet-stream → 通过后缀名和文件头字节兼容识别，避免误拦或 DataURL 头部缺失

const IMG_EXT_RE = /\.(jpe?g|png|webp|gif|bmp|heic|heif|avif)$/i;
const HEIC_EXT_RE = /\.(heic|heif)$/i;

export function isLikelyImageFile(file) {
  if (!file) return false;
  const type = String(file.type || "").toLowerCase();
  if (type.startsWith("image/")) return true;
  const name = String(file.name || "");
  if (IMG_EXT_RE.test(name)) return true;
  // 部分安卓微信相册返回的 File 既无 type 也无后缀，只要非空且非明显文档类型就放行给解码器判断
  if ((!type || type === "application/octet-stream") && !/\.(pdf|docx?|xlsx?|pptx?|zip|mp4|mov|txt)$/i.test(name)) {
    return file.size > 0;
  }
  return false;
}

async function sniffHeaderInfo(blob) {
  try {
    const buf = await blob.slice(0, 16).arrayBuffer();
    const bytes = new Uint8Array(buf);
    if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
      return { mime: "image/jpeg", isHeic: false };
    }
    if (
      bytes.length >= 4 &&
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47
    ) {
      return { mime: "image/png", isHeic: false };
    }
    if (bytes.length >= 12) {
      const ascii = String.fromCharCode(...bytes.slice(4, 12));
      if (ascii.startsWith("ftyp")) {
        const brand = ascii.slice(4, 8).toLowerCase();
        if (["heic", "heix", "hevc", "hevx", "mif1", "msf1"].includes(brand)) {
          return { mime: "image/heic", isHeic: true };
        }
        if (brand === "avif" || brand === "avis") {
          return { mime: "image/avif", isHeic: false };
        }
      }
      const head4 = String.fromCharCode(...bytes.slice(0, 4));
      const webp4 = String.fromCharCode(...bytes.slice(8, 12));
      if (head4 === "RIFF" && webp4 === "WEBP") {
        return { mime: "image/webp", isHeic: false };
      }
    }
  } catch (_) {}
  const t = String(blob?.type || "").toLowerCase();
  const n = String(blob?.name || "");
  return {
    mime: t.startsWith("image/") ? t : "image/jpeg",
    isHeic: t.includes("heic") || t.includes("heif") || HEIC_EXT_RE.test(n),
  };
}

function loadImgFromUrl(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const w = img.naturalWidth || img.width;
      const h = img.naturalHeight || img.height;
      if (!w || !h) return reject(new Error("empty image"));
      resolve({ source: img, width: w, height: h });
    };
    img.onerror = () => reject(new Error("image load error"));
    img.src = url;
  });
}

function readBlobAsDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = (e) => resolve(String(e.target.result || ""));
    fr.onerror = () => reject(new Error("读取图片失败"));
    fr.readAsDataURL(blob);
  });
}

async function decodeBlobToSource(blob, fallbackMime = "image/jpeg") {
  // 1. 优先 createImageBitmap（零 Base64 内存开销，高像素原图最稳）
  if (typeof globalThis.createImageBitmap === "function") {
    try {
      const bitmap = await globalThis.createImageBitmap(blob);
      if (bitmap && bitmap.width > 0 && bitmap.height > 0) {
        return {
          source: bitmap,
          width: bitmap.width,
          height: bitmap.height,
          cleanup: () => {
            try {
              bitmap.close();
            } catch (_) {}
          },
        };
      }
    } catch (_) {}
  }

  // 2. 兜底 URL.createObjectURL（仍无 Base64 字符串膨胀）
  if (typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
    const objUrl = URL.createObjectURL(blob);
    try {
      const loaded = await loadImgFromUrl(objUrl);
      return {
        ...loaded,
        cleanup: () => {
          try {
            URL.revokeObjectURL(objUrl);
          } catch (_) {}
        },
      };
    } catch (_) {
      try {
        URL.revokeObjectURL(objUrl);
      } catch (_) {}
    }
  }

  // 3. 最后兜底 FileReader.readAsDataURL（自动修复空 MIME 或 octet-stream 头部）
  let dataUrl = await readBlobAsDataUrl(blob);
  if (dataUrl.startsWith("data:;base64,") || dataUrl.startsWith("data:application/octet-stream;base64,")) {
    dataUrl = dataUrl.replace(/^data:[^;]*;base64,/, `data:${fallbackMime};base64,`);
  }
  const loaded = await loadImgFromUrl(dataUrl);
  return { ...loaded, cleanup: () => {} };
}

export async function compressImageFile(file, { maxSide = 1400, quality = 0.8 } = {}) {
  const header = await sniffHeaderInfo(file);
  let decoded = null;

  try {
    decoded = await decodeBlobToSource(file, header.mime);
  } catch (_) {
    // 原生解不开：若为 HEIC/HEIF（或疑似手机高效格式），按需动态加载 heic2any 转 JPG
    if (header.isHeic) {
      try {
        const mod = await import("heic2any");
        const heic2any = mod.default || mod;
        const converted = await heic2any({
          blob: file,
          toType: "image/jpeg",
          quality,
        });
        const jpegBlob = Array.isArray(converted) ? converted[0] : converted;
        decoded = await decodeBlobToSource(jpegBlob, "image/jpeg");
      } catch (_) {
        throw new Error(
          "这张照片是手机高效格式（HEIC），当前微信浏览器暂不支持直接解析。解决办法：在相册里把这张照片截一下屏，再点「从相册选图」选截图上传即可（或在手机相机设置里关闭「高效图像格式/HEIF」）。"
        );
      }
    } else {
      throw new Error("这张图片未能正常解析，建议在相册里把照片截一下屏，再点「从相册选图」选截图上传重试");
    }
  }

  try {
    const origW = decoded.width;
    const origH = decoded.height;
    const isLandscape = origW > origH * 1.15;
    let w = origW;
    let h = origH;
    if (w > maxSide || h > maxSide) {
      if (w > h) {
        h = Math.round((h * maxSide) / w);
        w = maxSide;
      } else {
        w = Math.round((w * maxSide) / h);
        h = maxSide;
      }
    }

    const cv = document.createElement("canvas");
    cv.width = Math.max(1, w);
    cv.height = Math.max(1, h);
    const ctx = cv.getContext("2d");
    // 铺白底防止透明 PNG 截图转 JPEG 变黑
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.drawImage(decoded.source, 0, 0, cv.width, cv.height);

    let full = "";
    try {
      const blob = await new Promise((resolve) => cv.toBlob(resolve, "image/jpeg", quality));
      if (blob) {
        full = await readBlobAsDataUrl(blob);
      }
    } catch (_) {}

    if (!full) {
      full = cv.toDataURL("image/jpeg", quality);
    }
    if (!full || !full.includes(",")) {
      throw new Error("图片压缩失败，请换一张或截屏后重试");
    }

    return {
      data: full.split(",")[1],
      mediaType: "image/jpeg",
      preview: full,
      isLandscape,
    };
  } finally {
    decoded.cleanup();
  }
}
