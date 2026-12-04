"use strict";

// Pengisian langsung ke Google Forms: modul 25-fill.js + integrasi 20-ui.js/30-main.js.
// Perilaku Google yang ditiru di sini diverifikasi pada form uji sungguhan (Chromium):
// - radio/kotak centang berganti aria-checked saat di-klik;
// - dropdown hanya terbuka bila OPSI di dalamnya diklik, lalu elemen opsi DIBUAT ULANG saat buka/tutup.
const test = require("node:test");
const assert = require("node:assert/strict");
const { JSDOM } = require("jsdom");

const MODULES = ["00-utils", "10-parser", "20-ui", "25-fill", "30-main"].map((name) => `../extension/content/${name}.js`);

function freshModules() {
  for (const file of MODULES) delete require.cache[require.resolve(file)];
}

function attachGoogleBehaviour(document) {
  // Radio: hanya satu terpilih per radiogroup; kotak centang: toggle.
  document.addEventListener("click", (event) => {
    const control = event.target.closest?.('[role="radio"], [role="checkbox"]');
    if (!control) return;
    if (control.getAttribute("role") === "radio") {
      const group = control.closest('[role="radiogroup"]') || document;
      for (const other of group.querySelectorAll('[role="radio"]')) other.setAttribute("aria-checked", "false");
      control.setAttribute("aria-checked", "true");
    } else {
      control.setAttribute("aria-checked", control.getAttribute("aria-checked") === "true" ? "false" : "true");
    }
  });
  // Dropdown ala Google: klik opsi saat tertutup -> hanya membuka; klik opsi saat terbuka -> memilih + menutup.
  // Elemen opsi dibuat ulang pada setiap perubahan (referensi lama menjadi usang).
  for (const listbox of document.querySelectorAll('[role="listbox"]')) {
    const rebuild = (selectedValue) => {
      const values = [...listbox.querySelectorAll('[role="option"]')].map((option) => option.getAttribute("data-value"));
      for (const option of [...listbox.querySelectorAll('[role="option"]')]) option.remove();
      for (const value of values) {
        const option = document.createElement("div");
        option.setAttribute("role", "option");
        option.setAttribute("data-value", value);
        option.setAttribute("aria-selected", String(value === selectedValue));
        option.textContent = value || "Choose";
        listbox.append(option);
      }
    };
    listbox.setAttribute("aria-expanded", "false");
    listbox.addEventListener("click", (event) => {
      const option = event.target.closest('[role="option"]');
      if (!option) return; // klik pada listbox itu sendiri tidak membuka
      if (listbox.getAttribute("aria-expanded") !== "true") {
        listbox.setAttribute("aria-expanded", "true");
        rebuild([...listbox.querySelectorAll('[role="option"]')].find((o) => o.getAttribute("aria-selected") === "true")?.getAttribute("data-value"));
        return;
      }
      const chosen = option.getAttribute("data-value");
      listbox.setAttribute("aria-expanded", "false");
      rebuild(chosen);
    });
  }
}

function boot(html, { url = "https://docs.google.com/forms/d/e/test/viewform", store = {}, answer = null, dbComparison = undefined, hang = false } = {}) {
  const dom = new JSDOM(`<!doctype html><html><body>${html}</body></html>`, { url });
  const attachShadow = dom.window.Element.prototype.attachShadow;
  dom.window.Element.prototype.attachShadow = function attachOpenShadow() {
    const root = attachShadow.call(this, { mode: "open" });
    this.testShadowRoot = root;
    return root;
  };
  const settings = {
    enabled: true, apiBase: "https://api.example", token: "t", lang: "auto",
    harborModel: "deepseek-v4.1-flash", geminiModel: "gemini-3.8-flash", answerProvider: "harbor",
    imageToText: false, onlyHarbor: false, pembahasanMode: false, pembahasanShortcut: "Alt+Shift+P",
    dbModeEnabled: false, dbSelected: "fisika", dataConsentAccepted: true, directFill: false,
    ...store
  };
  const requests = [];
  global.document = dom.window.document;
  global.location = dom.window.location;
  global.window = dom.window;
  global.Node = dom.window.Node;
  global.MutationObserver = dom.window.MutationObserver;
  global.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  global.chrome = {
    storage: {
      local: { get: async (defaults) => ({ ...defaults, ...settings }), set: async (values) => { Object.assign(settings, values); } },
      onChanged: { addListener() {} }
    },
    runtime: {
      lastError: null,
      sendMessage(message, callback) {
        requests.push(message);
        if (hang && message.type === "ANSWER") return; // permintaan menggantung: callback tidak pernah dipanggil
        callback(message.type === "ANSWER"
          ? { ok: true, result: { answer, confidence: 0.9, explanation: "tes", latencyMs: 1, dbComparison } }
          : { ok: true });
      }
    }
  };
  attachGoogleBehaviour(dom.window.document);
  freshModules();
  for (const file of MODULES.slice(0, 4)) require(file);
  return {
    dom, document: dom.window.document, settings, requests,
    start() { require(MODULES[4]); },
    // Global sengaja tidak dipulihkan (file ini berjalan di proses tes sendiri dan boot() menimpanya lagi);
    // callback MutationObserver jsdom yang tertunda masih memerlukan global tersebut.
    // Tunggu timer pindai (200 ms) instance modul ini habis sebelum tes berikutnya menimpa global.
    async close() { dom.window.close(); await new Promise((resolve) => setTimeout(resolve, 300)); }
  };
}

async function waitFor(condition, timeoutMs = 3000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (condition()) return true;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return condition();
}

const radios = (labels, extra = "") => `
  <div role="listitem" id="q">
    <div class="geS5n">
      <div role="heading">Soal pilihan ganda</div>
      <div role="radiogroup">${labels.map((label) => `<label><div role="radio" aria-label="${label}" data-value="${label}" aria-checked="false"></div><span>${label}</span></label>`).join("")}</div>
      ${extra}
    </div>
  </div>`;

// ---------- modul fill (unit) ----------

test("fill: pilihan ganda memilih radio sesuai huruf kunci dan memverifikasi hasilnya", async () => {
  const env = boot(radios(["H2O", "CO2", "NaCl"]));
  try {
    const out = await global.FormHelperFill.fillAnswer(env.document.getElementById("q"), { keys: ["B"], texts: ["CO2"] });
    assert.equal(out.ok, true);
    assert.deepEqual([...env.document.querySelectorAll('[role="radio"]')].map((r) => r.getAttribute("aria-checked")), ["false", "true", "false"]);
  } finally { await env.close(); }
});

test("fill: kotak centang menghasilkan himpunan persis sesuai jawaban (mencentang & melepas)", async () => {
  const html = `<div role="listitem" id="q"><div role="heading">Pilih semua</div>${["A1", "B1", "C1"].map((l, i) => `<label><div role="checkbox" aria-label="${l}" aria-checked="${i === 1}"></div></label>`).join("")}</div>`;
  const env = boot(html);
  try {
    const out = await global.FormHelperFill.fillAnswer(env.document.getElementById("q"), { keys: ["A", "C"], texts: ["A1", "C1"] });
    assert.equal(out.ok, true);
    assert.deepEqual([...env.document.querySelectorAll('[role="checkbox"]')].map((r) => r.getAttribute("aria-checked")), ["true", "false", "true"]);
  } finally { await env.close(); }
});

test("fill: opsi 'Lainnya' tidak diisi otomatis dan dilaporkan", async () => {
  const env = boot(radios(["Ya", "Other:"]));
  try {
    const out = await global.FormHelperFill.fillAnswer(env.document.getElementById("q"), { keys: ["B"], texts: ["Other:"] });
    assert.equal(out.ok, false);
    assert.match(out.message, /Lainnya/);
    assert.ok([...env.document.querySelectorAll('[role="radio"]')].every((r) => r.getAttribute("aria-checked") === "false"));
  } finally { await env.close(); }
});

test("fill: isian singkat dan paragraf mengisi nilai dan memicu event input/change", async () => {
  const env = boot(`
    <div role="listitem" id="short"><div role="heading">Nama</div><input type="text"></div>
    <div role="listitem" id="long"><div role="heading">Esai</div><textarea></textarea></div>`);
  try {
    const events = [];
    for (const element of env.document.querySelectorAll("input, textarea")) {
      for (const type of ["input", "change"]) element.addEventListener(type, () => events.push(`${element.tagName}:${type}`));
    }
    const short = await global.FormHelperFill.fillAnswer(env.document.getElementById("short"), { texts: ["Budi\n Santoso"] });
    const long = await global.FormHelperFill.fillAnswer(env.document.getElementById("long"), { texts: ["Paragraf satu.\n\nParagraf dua."] });
    assert.equal(short.ok, true);
    assert.equal(long.ok, true);
    assert.equal(env.document.querySelector("input").value, "Budi Santoso", "isian singkat dirapikan ke satu baris");
    assert.equal(env.document.querySelector("textarea").value, "Paragraf satu.\n\nParagraf dua.", "esai mempertahankan paragraf");
    assert.deepEqual(events, ["INPUT:input", "INPUT:change", "TEXTAREA:input", "TEXTAREA:change"]);
  } finally { await env.close(); }
});

test("fill: dropdown ala Google (buka lewat opsi, elemen dibuat ulang) berhasil dipilih", async () => {
  const html = `<div role="listitem" id="q"><div role="heading">Kelas</div>
    <div role="listbox"><div role="option" data-value="" aria-selected="true">Choose</div><div role="option" data-value="X ATPH 1" aria-selected="false">X ATPH 1</div><div role="option" data-value="X ATPH 2" aria-selected="false">X ATPH 2</div></div></div>`;
  const env = boot(html);
  try {
    const out = await global.FormHelperFill.fillAnswer(env.document.getElementById("q"), { keys: ["B"], texts: ["X ATPH 2"] });
    assert.equal(out.ok, true);
    const selected = [...env.document.querySelectorAll('[role="option"]')].filter((o) => o.getAttribute("aria-selected") === "true").map((o) => o.getAttribute("data-value"));
    assert.deepEqual(selected, ["X ATPH 2"]);
    assert.equal(env.document.querySelector('[role="listbox"]').getAttribute("aria-expanded"), "false");
  } finally { await env.close(); }
});

test("fill: skala linier memilih nilai dari teks jawaban", async () => {
  const env = boot(radios(["1", "2", "3", "4", "5"]));
  try {
    const out = await global.FormHelperFill.fillAnswer(env.document.getElementById("q"), { keys: [], texts: ["4"] });
    assert.equal(out.ok, true);
    assert.equal(env.document.querySelectorAll('[role="radio"]')[3].getAttribute("aria-checked"), "true");
  } finally { await env.close(); }
});

test("fill: tanggal dan waktu dari berbagai format", async () => {
  const env = boot(`
    <div role="listitem" id="d"><div role="heading">Tanggal lahir</div><input type="date"></div>
    <div role="listitem" id="t"><div role="heading">Jam</div><input type="time"></div>`);
  try {
    const { pickDate, pickTime } = global.FormHelperFill;
    assert.equal(pickDate("17 Maret 2024")?.iso, "2024-03-17");
    assert.equal(pickDate("17/03/2024")?.iso, "2024-03-17");
    assert.equal(pickDate("March 5, 2025")?.iso, "2025-03-05");
    assert.equal(pickDate("2024-02-30"), null, "tanggal mustahil ditolak");
    assert.deepEqual(pickTime("2:30 PM"), { hour: 14, minute: 30, second: 0 });
    assert.deepEqual(pickTime("12:05 AM"), { hour: 0, minute: 5, second: 0 });
    assert.equal(pickTime("25:99"), null);
    assert.equal((await global.FormHelperFill.fillAnswer(env.document.getElementById("d"), { texts: ["2024-03-17"] })).ok, true);
    assert.equal((await global.FormHelperFill.fillAnswer(env.document.getElementById("t"), { texts: ["14:30"] })).ok, true);
    assert.equal(env.document.querySelector('input[type="date"]').value, "2024-03-17");
    assert.equal(env.document.querySelector('input[type="time"]').value, "14:30");
    const bad = await global.FormHelperFill.fillAnswer(env.document.getElementById("d"), { texts: ["besok saja"] });
    assert.equal(bad.ok, false);
  } finally { await env.close(); }
});

test("fill: kisi pilihan ganda dicocokkan per baris dan kolom", async () => {
  const columns = ["Setuju", "Tidak"];
  const rows = ["Layanan", "Harga"];
  const html = `<div role="listitem" id="q"><div role="heading">Penilaian</div>
    <table><tr><th></th>${columns.map((c) => `<th>${c}</th>`).join("")}</tr>
    ${rows.map((row) => `<tr role="radiogroup" aria-label="${row}"><th>${row}</th>${columns.map((column) => `<td><div role="radio" aria-label="${column}, response for ${row}" data-value="${column}" aria-checked="false"></div></td>`).join("")}</tr>`).join("")}
    </table></div>`;
  const env = boot(html);
  try {
    const out = await global.FormHelperFill.fillAnswer(env.document.getElementById("q"), {
      rows: [{ row: "Layanan", picks: ["Setuju"] }, { row: "Harga", picks: ["Tidak"] }]
    });
    assert.equal(out.ok, true, out.message);
    assert.deepEqual([...env.document.querySelectorAll('[role="radio"]')].map((r) => r.getAttribute("aria-checked")), ["true", "false", "false", "true"]);
  } finally { await env.close(); }
});

test("fill: menolak HEBAT/Moodle dan host selain Google Forms", async () => {
  const hebat = boot('<form id="responseform"><div class="que" id="q"><div class="qtext">Soal?</div><div class="answer"><input type="radio" id="a0" name="a"><label for="a0">Ya</label></div></div></form>',
    { url: "https://hebat.elearning.unair.ac.id/mod/quiz/attempt.php?attempt=1" });
  try {
    const out = await global.FormHelperFill.fillAnswer(hebat.document.getElementById("q"), { keys: ["A"], texts: ["Ya"] });
    assert.equal(out.ok, false);
    assert.equal(hebat.document.getElementById("a0").checked, false, "HEBAT tidak boleh diubah");
  } finally { await hebat.close(); }
  const other = boot(radios(["Ya", "Tidak"]), { url: "https://example.com/forms/x/viewform" });
  try {
    const out = await global.FormHelperFill.fillAnswer(other.document.getElementById("q"), { keys: ["A"], texts: ["Ya"] });
    assert.equal(out.ok, false);
    assert.ok([...other.document.querySelectorAll('[role="radio"]')].every((r) => r.getAttribute("aria-checked") === "false"));
  } finally { await other.close(); }
});

// ---------- integrasi: tombol bintang -> jawaban -> (opsional) isi langsung ----------

async function ask(env) {
  assert.ok(await waitFor(() => env.document.querySelector(".fh-question-host")), "tombol saran muncul");
  env.document.querySelector(".fh-question-host").testShadowRoot.querySelector("button").click();
}

async function askAndWait(env) {
  await ask(env);
  assert.ok(await waitFor(() => env.document.querySelector(".fh-answer-host")), "panel jawaban muncul");
  return env.document.querySelector(".fh-answer-host").testShadowRoot;
}

const hintOf = (env) => env.document.querySelector("[data-form-helper-hint]");

test("integrasi: Isi langsung aktif mengisi radio dengan label abu-abu kecil, tanpa panel saran", async () => {
  const env = boot(radios(["H2O", "CO2"], '<div role="button" id="next">Next</div>'), {
    store: { directFill: true }, answer: { keys: ["B"], texts: ["CO2"], display: "B. CO2", rows: null }
  });
  try {
    let nextClicks = 0;
    env.document.getElementById("next").addEventListener("click", () => { nextClicks += 1; });
    env.start();
    await ask(env);
    assert.ok(await waitFor(() => hintOf(env)), "label kecil tampil");
    assert.equal(hintOf(env).textContent, "90% / NON-DB");
    assert.equal(hintOf(env).tagName, "SPAN", "hanya teks, bukan panel/div khusus");
    assert.match(hintOf(env).style.cssText, /color:\s*(#80868b|rgb\(128, 134, 139\))/);
    // label ditaruh tepat setelah baris opsi yang terpilih, di luar elemen opsi
    assert.equal(hintOf(env).previousElementSibling, env.document.querySelectorAll("label")[1]);
    assert.equal(env.document.querySelector(".fh-answer-host"), null, "panel saran tidak dibuka");
    assert.deepEqual([...env.document.querySelectorAll('[role="radio"]')].map((r) => r.getAttribute("aria-checked")), ["false", "true"]);
    assert.equal(nextClicks, 0, "tombol Berikutnya/Kirim tidak pernah ditekan");
    // label hilang sendiri setelah 5 detik
    await new Promise((resolve) => setTimeout(resolve, 5300));
    assert.equal(hintOf(env), null, "label hilang setelah 5 detik");
    assert.equal(env.document.querySelector(".fh-answer-host"), null);
  } finally { await env.close(); }
});

test("integrasi: label memakai DB bila DB cocok dengan AI dan tidak mengubah teks opsi yang dibaca parser", async () => {
  const env = boot(radios(["H2O", "CO2"]), {
    store: { directFill: true }, answer: { keys: ["B"], texts: ["CO2"], display: "B. CO2", rows: null },
    dbComparison: { status: "match", dbName: "Fisika Dasar" }
  });
  try {
    const before = JSON.stringify(global.FormHelperParser.parseQuestion(env.document.getElementById("q")));
    env.start();
    await ask(env);
    assert.ok(await waitFor(() => hintOf(env)));
    assert.equal(hintOf(env).textContent, "90% / DB");
    assert.equal(JSON.stringify(global.FormHelperParser.parseQuestion(env.document.getElementById("q"))), before, "label tidak ikut terbaca sebagai soal/opsi");
  } finally { await env.close(); }
});

test("integrasi: bila pengisian gagal, panel saran tampil dengan status dan tombol Isi ke form", async () => {
  const env = boot(radios(["H2O", "CO2"]), { store: { directFill: true }, answer: { keys: ["Z"], texts: [""], display: "Z", rows: null } });
  try {
    env.start();
    const panel = await askAndWait(env);
    assert.ok(await waitFor(() => /tidak ditemukan/.test(panel.querySelector(".fillstatus")?.textContent || "")), "status gagal tampil");
    assert.equal(hintOf(env), null);
    assert.ok([...panel.querySelectorAll("button")].some((b) => /Isi ke form/.test(b.textContent)));
  } finally { await env.close(); }
});

test("integrasi: mematikan Isi langsung berlaku segera pada tombol Isi ke form di panel", async () => {
  const env = boot(radios(["H2O", "CO2"]), { store: { directFill: true }, answer: { keys: ["Z"], texts: [""], display: "Z", rows: null } });
  try {
    env.start();
    const panel = await askAndWait(env);
    assert.ok(await waitFor(() => /tidak ditemukan/.test(panel.querySelector(".fillstatus")?.textContent || "")));
    env.document.querySelectorAll('[role="radio"]')[0].click();
    env.settings.directFill = false; // pengguna mematikan fitur
    [...panel.querySelectorAll("button")].find((b) => /Isi ke form/.test(b.textContent)).click();
    assert.ok(await waitFor(() => /tidak aktif/.test(panel.querySelector(".fillstatus")?.textContent || "")));
    assert.equal(env.document.querySelectorAll('[role="radio"]')[0].getAttribute("aria-checked"), "true", "pilihan pengguna tidak ditimpa");
  } finally { await env.close(); }
});

test("integrasi: pemberitahuan 'Masih memproses…' hilang sendiri 2 detik setelah muncul saat Isi langsung aktif", async () => {
  const env = boot(radios(["H2O", "CO2"]), { store: { directFill: true }, answer: null, hang: true });
  try {
    env.start();
    await ask(env);
    assert.ok(await waitFor(() => env.document.querySelector(".fh-answer-host"), 9500), "pemberitahuan muncul setelah 8 detik");
    assert.match(env.document.querySelector(".fh-answer-host").testShadowRoot.textContent, /Masih memproses/);
    assert.ok(await waitFor(() => !env.document.querySelector(".fh-answer-host"), 3000), "pemberitahuan hilang sekitar 2 detik kemudian");
  } finally { await env.close(); }
});

test("integrasi: di HEBAT tidak pernah mengisi walau directFill tersimpan true", async () => {
  const html = '<form id="responseform"><div class="que multichoice" id="q1"><div class="qtext">Soal?</div><div class="answer"><div class="r0"><input type="radio" id="a0" name="a"><label for="a0">Ya</label></div><div class="r1"><input type="radio" id="a1" name="a"><label for="a1">Tidak</label></div></div></div></form>';
  const env = boot(html, {
    url: "https://hebat.elearning.unair.ac.id/mod/quiz/attempt.php?attempt=1",
    store: { directFill: true }, answer: { keys: ["B"], texts: ["Tidak"], display: "B. Tidak", rows: null }
  });
  try {
    let fillCalls = 0;
    const original = global.FormHelperFill.fillAnswer;
    global.FormHelperFill.fillAnswer = (...args) => { fillCalls += 1; return original(...args); };
    env.start();
    const panel = await askAndWait(env);
    assert.match(panel.textContent, /B\. Tidak/);
    await new Promise((resolve) => setTimeout(resolve, 150));
    assert.equal(fillCalls, 0);
    assert.equal(panel.querySelector(".fillstatus"), null);
    assert.ok([...env.document.querySelectorAll('input[type="radio"]')].every((input) => !input.checked));
  } finally { await env.close(); }
});

test("menyimpan pengaturan dari HEBAT tidak me-reset directFill milik Google Forms", async () => {
  const html = '<form id="responseform"><div class="que multichoice" id="q1"><div class="qtext">Soal?</div><div class="answer"><div class="r0"><input type="radio" id="a0" name="a"><label for="a0">Ya</label></div></div></div></form>';
  const env = boot(html, { url: "https://hebat.elearning.unair.ac.id/mod/quiz/attempt.php?attempt=1", store: { directFill: true } });
  try {
    env.start();
    assert.ok(await waitFor(() => env.document.getElementById("fh-settings-host")));
    const root = env.document.getElementById("fh-settings-host").testShadowRoot;
    assert.equal(root.querySelector("#directFillGroup") !== null, true);
    env.document.dispatchEvent(new env.dom.window.KeyboardEvent("keydown", { altKey: true, shiftKey: true, code: "KeyO", key: "O", bubbles: true }));
    assert.ok(await waitFor(() => root.querySelector(".panel").hidden === false));
    assert.ok(await waitFor(() => root.querySelector("#directFillGroup").hidden === true), "opsi isi langsung disembunyikan di HEBAT");
    root.querySelector("#save").click();
    assert.ok(await waitFor(() => /tersimpan/i.test(root.querySelector("#status").textContent)));
    assert.equal(env.settings.directFill, true, "directFill dari Google Forms tidak boleh berubah");
  } finally { await env.close(); }
});
