"use strict";

if (typeof globalThis.FormHelperDbMatch === "undefined" && typeof importScripts === "function") {
  importScripts("lib/series-solver.js", "lib/db-match.js");
}

const extensionApi = globalThis.browser || globalThis.chrome;
const dbCache = new Map();
// Nilai berupa satu berkas, atau daftar berkas yang digabung di memori (tanpa menggandakan data di paket).
const DB_FILES = {
  fisika: "db/fisika.json",
  unair: "db/unair.json",
  surabaya: "db/surabaya.json",
  psikotes: "db/psikotes.json",
  pengetahuan: ["db/unair.json", "db/surabaya.json", "db/psikotes.json"]
};
const DB_MERGED_NAMES = { pengetahuan: "Pengetahuan (UNAIR, Surabaya, Psikotes)" };
const IMAGE_HOST = /(^|\.)(googleusercontent\.com|ggpht\.com|gstatic\.com)$/i;
const MAX_IMAGE_BYTES = 1536 * 1024;
// Total base64 gambar per soal; server menolak payload > 3,5 MB, jadi sisakan ruang untuk teks/opsi.
const MAX_TOTAL_IMAGE_BASE64 = 2_400_000;
const IMAGE_FETCH_TIMEOUT_MS = 8000;
const activeRequests = new Map();
const cancelledRequests = new Set();
const pendingRequests = new Set();

function isAllowedImageUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:") return false;
    if (IMAGE_HOST.test(url.hostname)) return true;
    if (url.hostname === "drive.google.com") return /^\/(?:uc|thumbnail|file\/d)(?:\/|$)/.test(url.pathname);
    if (url.hostname === "drive.usercontent.google.com") return /^\/(?:download|uc)(?:\/|$)/.test(url.pathname);
    if (url.hostname === "docs.google.com") return /^\/(?:uc|document\/d|forms-images-rt)(?:\/|$)/.test(url.pathname);
    return false;
  } catch {
    return false;
  }
}

function isHebatImageUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === "hebat.elearning.unair.ac.id";
  } catch { return false; }
}

// Gambar soal HEBAT (pluginfile.php, filter TeX, ikon tema) hanya bisa dibaca dengan cookie sesi Moodle; server
// Vercel tidak punya sesi itu. Background mengunduhnya dengan izin host HEBAT (host_permissions) dan cookie pengguna.
function isFetchableImageUrl(value) {
  return isAllowedImageUrl(value) || isHebatImageUrl(value);
}

// URL akhir setelah redirect. Host Google tetap harus di allowlist. Untuk HEBAT, URL yang diminta sudah pasti host HEBAT;
// Moodle dengan object storage (mis. tool_objectfs) me-redirect pluginfile ke S3/CDN, dan redirect itu ditentukan
// server HEBAT, jadi host https apa pun diterima. Isinya tetap wajib lolos sniff sebagai gambar (detectImageMimeType).
function isAcceptedFinalUrl(requested, finalUrl) {
  if (isFetchableImageUrl(finalUrl)) return true;
  if (!isHebatImageUrl(requested)) return false;
  try { return new URL(finalUrl).protocol === "https:"; } catch { return false; }
}

function bytesToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let index = 0; index < bytes.length; index += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize));
  }
  return btoa(binary);
}

function detectImageMimeType(bytes) {
  if (bytes.length >= 8
      && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
      && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) return "image/png";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 6) {
    const signature = String.fromCharCode(...bytes.subarray(0, 6));
    if (signature === "GIF87a" || signature === "GIF89a") return "image/gif";
  }
  if (bytes.length >= 12
      && String.fromCharCode(...bytes.subarray(0, 4)) === "RIFF"
      && String.fromCharCode(...bytes.subarray(8, 12)) === "WEBP") return "image/webp";
  return "";
}

async function readImageBlob(response) {
  const declared = Number(response.headers.get("content-length") || 0);
  if (declared > MAX_IMAGE_BYTES) return null;
  if (!response.body || typeof response.body.getReader !== "function") {
    const blob = await response.blob();
    return blob.size <= MAX_IMAGE_BYTES ? blob : null;
  }
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_IMAGE_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return new Blob(chunks, { type: response.headers.get("content-type") || "" });
}

async function fetchImageBytes(url) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), IMAGE_FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(url, { credentials: "include", signal: controller.signal });
    if (!response.ok || !isAcceptedFinalUrl(url, response.url || url)) return null;
    const blob = await readImageBlob(response);
    if (!blob || blob.size > MAX_IMAGE_BYTES) return null;
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const mimeType = detectImageMimeType(bytes);
    if (!mimeType) return null;
    return { mimeType, base64: bytesToBase64(bytes) };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

async function convertImage(image, budget) {
  if (!image || image.base64 || !image.url || !isFetchableImageUrl(image.url)) return image;
  if (budget && budget.used >= MAX_TOTAL_IMAGE_BASE64) return image;
  const fetched = await fetchImageBytes(image.url);
  if (!fetched) return image;
  // Lewati inline bila melebihi anggaran; URL tetap dikirim dan diambil server.
  if (budget && budget.used + fetched.base64.length > MAX_TOTAL_IMAGE_BASE64) return image;
  if (budget) budget.used += fetched.base64.length;
  return { ...image, mimeType: fetched.mimeType, base64: fetched.base64 };
}

async function prepareQuestionImages(question) {
  const prepared = { ...question };
  let hebatImageSkipped = false;
  // Gambar yang sudah inline dari content script dihitung lebih dulu terhadap anggaran.
  const budget = { used: 0 };
  for (const image of [...(question.images || []), ...(question.options || []).map((option) => option.image)]) {
    if (image && image.base64) budget.used += image.base64.length;
  }
  // Paralel agar latensi tetap rendah; penambahan anggaran terjadi sinkron setelah tiap unduhan sehingga tidak ada race.
  // URL HEBAT yang tetap gagal diunduh dibuang (server tidak bisa mengambilnya tanpa sesi Moodle) dan ditandai.
  const [convertedImages, convertedOptions] = await Promise.all([
    Promise.all((question.images || []).map((image) => convertImage(image, budget))),
    Promise.all((question.options || []).map(async (option) => (
      { ...option, image: option.image ? await convertImage(option.image, budget) : null }
    )))
  ]);
  const dropUnreadableHebat = (image) => {
    if (image && !image.base64 && isHebatImageUrl(image.url)) { hebatImageSkipped = true; return null; }
    return image;
  };
  prepared.images = convertedImages.map(dropUnreadableHebat).filter(Boolean);
  prepared.options = convertedOptions.map((option) => ({ ...option, image: dropUnreadableHebat(option.image) }));
  if (hebatImageSkipped) prepared.imagesTruncated = true;
  return prepared;
}

async function requestHostPermission(apiBase) {
  try {
    const url = new URL(apiBase);
    if (url.protocol !== "https:") return { ok: false, message: "URL API harus memakai HTTPS." };
    const pattern = `${url.origin}/*`;
    const granted = await extensionApi.permissions.request({ origins: [pattern] });
    return granted ? { ok: true } : { ok: false, message: "Izin koneksi API tidak diberikan." };
  } catch {
    return { ok: false, message: "Base URL API tidak valid." };
  }
}

async function getSettings() {
  return extensionApi.storage.local.get({ apiBase: "", token: "" });
}

async function apiFetch(path, options = {}, requestId = "") {
  const settings = await getSettings();
  if (!settings.apiBase || !settings.token) throw new Error("Atur URL API dan token klien terlebih dahulu.");
  const base = settings.apiBase.replace(/\/+$/, "");
  const controller = new AbortController();
  if (requestId) activeRequests.set(requestId, controller);
  const timeout = setTimeout(() => controller.abort(), 65_000);
  try {
    return await fetch(`${base}${path}`, {
      ...options,
      signal: controller.signal,
      headers: { "Content-Type": "application/json", "X-Client-Token": settings.token, ...(options.headers || {}) }
    });
  } finally {
    clearTimeout(timeout);
  }
}

async function loadDbFile(relPath) {
  if (dbCache.has(relPath)) return dbCache.get(relPath);
  const response = await fetch(extensionApi.runtime.getURL(relPath));
  if (!response.ok) return null;
  const data = await response.json();
  dbCache.set(relPath, data);
  return data;
}

async function getDatabase(dbName) {
  const source = DB_FILES[dbName];
  if (!source) return null;
  if (typeof source === "string") return loadDbFile(source);
  if (dbCache.has(dbName)) return dbCache.get(dbName);
  const parts = (await Promise.all(source.map(loadDbFile))).filter(Boolean);
  if (!parts.length) return null;
  const merged = {
    id: dbName,
    name: DB_MERGED_NAMES[dbName] || dbName,
    kind: parts.every((part) => part.kind === "knowledge") ? "knowledge" : undefined,
    series: parts.some((part) => part.series === true),
    entries: parts.flatMap((part) => part.entries)
  };
  dbCache.set(dbName, merged);
  return merged;
}

async function sendAnswer(payload, requestId) {
  const { dbMode, dbName, ...apiPayload } = payload || {};
  let dbMatch = null;
  if (dbMode && dbName && globalThis.FormHelperDbMatch) {
    try {
      const db = await getDatabase(dbName);
      if (db) dbMatch = globalThis.FormHelperDbMatch.matchQuestionInDb(db, apiPayload.question);
    } catch {
      dbMatch = null;
    }
  }
  try {
    const question = await prepareQuestionImages(apiPayload.question);
    if (cancelledRequests.delete(requestId) || (activeRequests.get(requestId) && activeRequests.get(requestId).signal.aborted)) {
      const error = new Error("Permintaan dibatalkan.");
      error.name = "AbortError";
      throw error;
    }
    const body = JSON.stringify({ ...apiPayload, question });
    const response = await apiFetch("/api/answer", {
      method: "POST",
      body,
    }, requestId).catch((error) => {
      if (error.name === "AbortError") throw new Error("Permintaan melewati batas waktu.");
      throw error;
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result.ok) {
      const message = result.error && result.error.message;
      const error = new Error(message || "Koneksi gagal, coba lagi.");
      error.code = result.error && result.error.code;
      error.dbMatch = dbMatch;
      throw error;
    }
    if (dbMode && globalThis.FormHelperDbMatch) {
      result.dbComparison = globalThis.FormHelperDbMatch.compareDbAndAi(dbMatch, result.answer, apiPayload.question);
    }
    return result;
  } finally {
    activeRequests.delete(requestId);
    cancelledRequests.delete(requestId);
  }
}

async function ping() {
  const response = await apiFetch("/api/health", { method: "GET" });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.ok) throw new Error((result.error && result.error.message) || "Tes koneksi gagal.");
  return result;
}

extensionApi.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || !message.type) return undefined;
  const handle = async () => {
    if (message.type === "ANSWER") {
      pendingRequests.add(message.requestId);
      try { return { ok: true, result: await sendAnswer(message.payload, message.requestId) }; }
      finally { pendingRequests.delete(message.requestId); cancelledRequests.delete(message.requestId); }
    }
    if (message.type === "PING") return { ok: true, result: await ping() };
    if (message.type === "FETCH_IMAGE") {
      // Dipakai content script bila canvas/fetch halaman gagal membaca gambar soal (mis. Firefox, CORS, cookie).
      if (typeof message.url !== "string" || !isFetchableImageUrl(message.url)) return { ok: false, error: "Host gambar tidak diizinkan." };
      const fetched = await fetchImageBytes(message.url);
      return fetched ? { ok: true, ...fetched } : { ok: false, error: "Gambar gagal diunduh." };
    }
    if (message.type === "REQUEST_API_PERMISSION") return await requestHostPermission(message.apiBase);
    if (message.type === "CANCEL") {
      const controller = activeRequests.get(message.requestId);
      if (controller) controller.abort();
      else if (pendingRequests.has(message.requestId)) cancelledRequests.add(message.requestId);
      return { ok: true };
    }
    return { ok: false, error: "Pesan tidak dikenal." };
  };
  handle().then(sendResponse).catch((error) => sendResponse({
    ok: false,
    error: error.message,
    code: error.code,
    ...(error.dbMatch ? { dbMatch: error.dbMatch } : {})
  }));
  return true;
});
