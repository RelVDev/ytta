"use strict";

// background.js dimuat di sandbox vm dengan API ekstensi palsu agar handler pesan dapat diuji tanpa browser.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const SOURCE = fs.readFileSync(path.join(__dirname, "../extension/background.js"), "utf8");
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01, 0x02, 0x03]);

function loadBackground(fetchImpl) {
  let listener = null;
  const sandbox = {
    console, URL, Blob, AbortController, setTimeout, clearTimeout, btoa, atob, Uint8Array, Promise,
    fetch: fetchImpl,
    FormHelperDbMatch: {},
    chrome: {
      runtime: { onMessage: { addListener(fn) { listener = fn; } }, getURL: (p) => p },
      storage: { local: { get: async (defaults) => ({ ...defaults, apiBase: "https://api.example", token: "t" }) } },
      permissions: { request: async () => true }
    }
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(SOURCE, sandbox);
  return (message) => new Promise((resolve) => listener(message, {}, resolve));
}

function imageResponse(url, bytes = PNG) {
  return {
    ok: true,
    url,
    headers: { get: (name) => (name.toLowerCase() === "content-type" ? "image/png" : String(bytes.length)) },
    body: null,
    blob: async () => new Blob([bytes], { type: "image/png" })
  };
}

test("FETCH_IMAGE mengunduh gambar HEBAT dengan cookie sesi dan mengembalikan base64", async () => {
  const calls = [];
  const send = loadBackground(async (url, options) => { calls.push({ url, options }); return imageResponse(url); });
  const url = "https://hebat.elearning.unair.ac.id/pluginfile.php/9/question/questiontext/1/2/3/grafik.png";
  const response = await send({ type: "FETCH_IMAGE", url });
  assert.equal(response.ok, true);
  assert.equal(response.mimeType, "image/png");
  assert.equal(response.base64, Buffer.from(PNG).toString("base64"));
  assert.equal(calls[0].options.credentials, "include");
});

test("FETCH_IMAGE menolak host lain dan respons bukan gambar (mis. halaman login Moodle)", async () => {
  let calls = 0;
  const send = loadBackground(async (url) => {
    calls += 1;
    return imageResponse(url, new TextEncoder().encode("<!doctype html><title>Log in</title>"));
  });
  const blocked = await send({ type: "FETCH_IMAGE", url: "https://evil.example/x.png" });
  assert.equal(blocked.ok, false);
  assert.equal(calls, 0, "host tak diizinkan tidak diunduh");
  const login = await send({ type: "FETCH_IMAGE", url: "https://hebat.elearning.unair.ac.id/pluginfile.php/1/a.png" });
  assert.equal(login.ok, false);
});

test("ANSWER: URL gambar HEBAT diunduh background, bukan dibuang", async () => {
  let apiBody = null;
  const send = loadBackground(async (url, options) => {
    if (String(url).startsWith("https://hebat.")) return imageResponse(url);
    apiBody = JSON.parse(options.body);
    return { ok: true, json: async () => ({ ok: true, answer: { keys: ["A"], texts: ["x"], display: "A. x" }, confidence: 0.8 }) };
  });
  const response = await send({
    type: "ANSWER",
    requestId: "r1",
    payload: {
      question: {
        type: "multiple_choice", text: "Grafik?", options: [{ key: "A", text: "x", image: null }],
        images: [{ url: "https://hebat.elearning.unair.ac.id/pluginfile.php/1/q.png", mimeType: "image/jpeg", base64: null }],
        imagesTruncated: false
      }
    }
  });
  assert.equal(response.ok, true);
  assert.equal(apiBody.question.images.length, 1);
  assert.equal(apiBody.question.images[0].base64, Buffer.from(PNG).toString("base64"));
  assert.equal(apiBody.question.imagesTruncated, false);
});

test("FETCH_IMAGE: redirect pluginfile HEBAT ke object storage (S3/CDN) diterima, redirect Google ke host lain ditolak", async () => {
  const send = loadBackground(async (url) => {
    if (url.includes("hebat")) return imageResponse("https://s3.ap-southeast-1.amazonaws.com/hebat-objectfs/ab/cd/abcd?X-Amz-Signature=1");
    return imageResponse("https://evil.example/tracker.png");
  });
  const redirected = await send({ type: "FETCH_IMAGE", url: "https://hebat.elearning.unair.ac.id/pluginfile.php/9/question/questiontext/1/2/3/sel.png" });
  assert.equal(redirected.ok, true);
  const google = await send({ type: "FETCH_IMAGE", url: "https://lh3.googleusercontent.com/abc" });
  assert.equal(google.ok, false, "host Google tetap harus berakhir di allowlist");
  const downgrade = loadBackground(async () => imageResponse("http://cdn.example/x.png"));
  assert.equal((await downgrade({ type: "FETCH_IMAGE", url: "https://hebat.elearning.unair.ac.id/pluginfile.php/1/a.png" })).ok, false, "redirect ke http ditolak");
});
