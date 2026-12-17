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

// Markup Moodle 4.x asli (lihat HEBAT.md): radio berlabel aria-labelledby + div data-region="answer-label",
// serta radio tersembunyi "Clear my choice" di luar .answer.
const HEBAT_URL = "https://hebat.elearning.unair.ac.id/mod/quiz/attempt.php?attempt=1";
const moodleRadios = (labels, { type = "radio", id = "q1" } = {}) => `
  <form id="responseform"><div id="${id}" class="que multichoice deferredfeedback notyetanswered">
    <div class="content"><div class="formulation clearfix">
      <div class="qtext"><div class="clearfix">Soal Moodle?</div></div>
      <fieldset class="ablock"><div class="answer">${labels.map((label, index) => `
        <div class="r${index % 2}"><input type="${type}" name="${id}_answer${type === "checkbox" ? index : ""}" value="${index}" id="${id}_answer${index}" aria-labelledby="${id}_answer${index}_label">
          <div class="d-flex w-auto" id="${id}_answer${index}_label" data-region="answer-label"><span class="answernumber">${String.fromCharCode(97 + index)}. </span><div class="flex-fill ms-1">${label}</div></div>
        </div>`).join("")}
      </div>
      <div id="${id}_clearchoice" class="qtype_multichoice_clearchoice visually-hidden"><input type="radio" name="${id}_answer" id="${id}_answer-1" value="-1" checked="checked"></div>
      </fieldset>
    </div></div>
  </div></form>
  <input type="submit" id="mod_quiz-next-nav" value="Next page">`;

test("fill HEBAT: pilihan ganda Moodle memilih radio sesuai huruf dan memicu event change", async () => {
  const env = boot(moodleRadios(["Serikat", "Kesatuan", "Federasi"]), { url: HEBAT_URL });
  try {
    let changes = 0;
    env.document.getElementById("responseform").addEventListener("change", () => { changes += 1; });
    const out = await global.FormHelperFill.fillAnswer(env.document.getElementById("q1"), { keys: ["B"], texts: ["Kesatuan"] });
    assert.equal(out.ok, true, out.message);
    assert.deepEqual([0, 1, 2].map((index) => env.document.getElementById(`q1_answer${index}`).checked), [false, true, false]);
    assert.equal(env.document.getElementById("q1_answer-1").checked, false, "radio 'Clear my choice' ikut lepas secara alami");
    assert.ok(changes >= 1, "event change terkirim untuk autosave Moodle");
    assert.ok(out.anchor && out.anchor.closest('[data-region="answer-label"]'), "label kecil ditaruh di label jawaban terpilih");
  } finally { await env.close(); }
});

test("fill HEBAT: checkbox, dropdown tunggal, isian angka, dan esai (textarea + Atto)", async () => {
  const env = boot(`${moodleRadios(["A1", "B1", "C1"], { type: "checkbox", id: "qc" })}
    <div class="que gapselect" id="qd"><div class="qtext">Pilih</div><div class="answer"><select><option value="">Pilih...</option><option value="1">Satu</option><option value="2">Dua</option></select></div></div>
    <div class="que numerical" id="qn"><div class="qtext">Hitung</div><div class="answer"><input type="number"></div></div>
    <div class="que essay" id="qe"><div class="qtext">Jelaskan</div><div class="answer"><div class="editor_atto"><div class="editor_atto_content" contenteditable="true"></div></div><textarea hidden></textarea></div></div>`,
  { url: HEBAT_URL });
  try {
    const doc = env.document;
    doc.getElementById("qc_answer0").checked = true;
    let out = await global.FormHelperFill.fillAnswer(doc.getElementById("qc"), { keys: ["B", "C"], texts: [] });
    assert.equal(out.ok, true, out.message);
    assert.deepEqual([0, 1, 2].map((index) => doc.getElementById(`qc_answer${index}`).checked), [false, true, true], "himpunan persis");
    out = await global.FormHelperFill.fillAnswer(doc.getElementById("qd"), { keys: ["B"], texts: ["Dua"] });
    assert.equal(out.ok, true, out.message);
    assert.equal(doc.querySelector("#qd select").value, "2");
    out = await global.FormHelperFill.fillAnswer(doc.getElementById("qn"), { keys: [], texts: ["v = 12,5 m/s"] });
    assert.equal(out.ok, true, out.message);
    assert.equal(doc.querySelector("#qn input").value, "12.5");
    out = await global.FormHelperFill.fillAnswer(doc.getElementById("qe"), { keys: [], texts: ["Paragraf satu.\n\nParagraf <dua>."] });
    assert.equal(out.ok, true, out.message);
    assert.equal(doc.querySelectorAll("#qe .editor_atto_content p").length, 2);
    assert.match(doc.querySelector("#qe textarea").value, /<p>Paragraf &lt;dua&gt;\.<\/p>/);
  } finally { await env.close(); }
});

test("fill HEBAT: soal terkunci tidak diubah dan blok Moodle di luar HEBAT ditolak", async () => {
  const env = boot(moodleRadios(["Ya", "Tidak"]), { url: HEBAT_URL });
  try {
    for (const input of env.document.querySelectorAll(".answer input")) input.disabled = true;
    const out = await global.FormHelperFill.fillAnswer(env.document.getElementById("q1"), { keys: ["B"], texts: ["Tidak"] });
    assert.equal(out.ok, false);
    assert.equal(env.document.getElementById("q1_answer1").checked, false);
  } finally { await env.close(); }
  const elsewhere = boot(moodleRadios(["Ya", "Tidak"]), { url: "https://moodle.example.ac.id/mod/quiz/attempt.php" });
  try {
    const out = await global.FormHelperFill.fillAnswer(elsewhere.document.getElementById("q1"), { keys: ["A"], texts: ["Ya"] });
    assert.equal(out.ok, false);
    assert.equal(elsewhere.document.getElementById("q1_answer0").checked, false);
  } finally { await elsewhere.close(); }
});

test("fill: menolak blok Google di host selain Google Forms", async () => {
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

test("integrasi: saat memproses hanya indikator kecil + tombol × di kiri ✦ (tanpa panel 'Masih memproses'); × membatalkan", async () => {
  const env = boot(radios(["H2O", "CO2"]), { answer: null, hang: true });
  try {
    env.start();
    await ask(env);
    const root = env.document.querySelector(".fh-question-host").testShadowRoot;
    assert.ok(await waitFor(() => root.querySelector(".busy.on")), "indikator proses tampil");
    assert.equal(root.querySelector("button").textContent, "✦", "tombol ✦ tetap tombol pertama dan tidak berubah");
    assert.equal(root.querySelector(".busy").parentElement.className, "star", "indikator menempel di samping ✦");
    assert.match(root.querySelector("style").textContent, /\.busy \{ position: absolute; right: 100%/, "indikator di kiri ✦ tanpa menggeser ✦");
    await new Promise((resolve) => setTimeout(resolve, 8500));
    assert.equal(env.document.querySelector(".fh-answer-host"), null, "tidak ada panel 'Masih memproses…'");
    root.querySelector(".busy button.cancel").click();
    assert.ok(await waitFor(() => !root.querySelector(".busy.on")), "× membatalkan dan indikator hilang");
    assert.ok(env.requests.some((message) => message.type === "CANCEL"));
  } finally { await env.close(); }
});

test("shortcut Alt+Shift+H / Alt+Shift+D langsung mengganti model dan menampilkan notifikasi kecil di kiri bawah", async () => {
  for (const url of [undefined, HEBAT_URL]) {
    const env = boot(url ? moodleRadios(["Ya", "Tidak"]) : radios(["Ya", "Tidak"]), url ? { url } : {});
    try {
      env.start();
      await waitFor(() => env.document.querySelector(".fh-question-host"));
      const press = (code, key) => env.document.body.dispatchEvent(new env.dom.window.KeyboardEvent("keydown", { code, key, altKey: true, shiftKey: true, bubbles: true }));
      const toast = () => env.document.getElementById("fh-model-toast-host")?.testShadowRoot.querySelector(".toast");
      press("KeyH", "H");
      assert.ok(await waitFor(() => env.settings.answerProvider === "harbor" && env.settings.harborModel === "claude-haiku-5.5"), `Haiku (${url || "Google"})`);
      assert.ok(await waitFor(() => toast() && !toast().hidden));
      assert.equal(toast().textContent, "✓Claude Haiku 5.5");
      assert.match(env.document.getElementById("fh-model-toast-host").testShadowRoot.querySelector("style").textContent, /left: 12px; bottom: 12px/);
      press("KeyD", "D");
      assert.ok(await waitFor(() => env.settings.answerProvider === "deepseek" && env.settings.deepseekModel === "deepseek-flash"), `DeepSeek (${url || "Google"})`);
      assert.ok(await waitFor(() => toast().textContent === "✓DeepSeek V4.1 Flash"));
      assert.equal(env.settings.harborModel, "claude-haiku-5.5", "pengaturan lain tidak disentuh");
    } finally { await env.close(); }
  }
});

test("integrasi: di HEBAT tidak mengisi bila Langsung Jawab mati, walau Isi langsung Google aktif", async () => {
  const html = '<form id="responseform"><div class="que multichoice" id="q1"><div class="qtext">Soal?</div><div class="answer"><div class="r0"><input type="radio" id="a0" name="a"><label for="a0">Ya</label></div><div class="r1"><input type="radio" id="a1" name="a"><label for="a1">Tidak</label></div></div></div></form>';
  const env = boot(html, {
    url: HEBAT_URL,
    store: { directFill: true, hebatDirectAnswer: false }, answer: { keys: ["B"], texts: ["Tidak"], display: "B. Tidak", rows: null }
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

test("integrasi: Langsung Jawab HEBAT memilih jawaban tanpa panel/pembahasan, hanya label skor kecil", async () => {
  const env = boot(moodleRadios(["Serikat", "Kesatuan", "Federasi"]), {
    url: HEBAT_URL,
    store: { hebatDirectAnswer: true, pembahasanMode: true },
    answer: { keys: ["B"], texts: ["Kesatuan"], display: "B. Kesatuan", rows: null },
    dbComparison: { status: "match", dbName: "Pengetahuan" }
  });
  try {
    let nextClicks = 0;
    env.document.getElementById("mod_quiz-next-nav").addEventListener("click", () => { nextClicks += 1; });
    const before = JSON.stringify(global.FormHelperParser.parseQuestion(env.document.getElementById("q1")));
    env.start();
    await ask(env);
    assert.ok(await waitFor(() => hintOf(env)), "label kecil tampil");
    assert.equal(hintOf(env).textContent, "90% / DB");
    assert.ok(hintOf(env).closest("#q1_answer1_label"), "label berada di samping jawaban terpilih");
    assert.equal(env.document.getElementById("q1_answer1").checked, true);
    assert.equal(env.document.querySelector(".fh-answer-host"), null, "tidak ada panel saran/pembahasan");
    assert.equal(nextClicks, 0, "Next page tidak pernah ditekan");
    const request = env.requests.find((message) => message.type === "ANSWER");
    assert.equal(request.payload.pembahasanMode, false, "pembahasan tidak diminta saat Langsung Jawab");
    assert.equal(JSON.stringify(global.FormHelperParser.parseQuestion(env.document.getElementById("q1"))), before, "label tidak terbaca sebagai teks opsi");
  } finally { await env.close(); }
});

test("integrasi: Langsung Jawab HEBAT gagal -> panel dengan alasan dan tombol Isi jawaban", async () => {
  const env = boot(moodleRadios(["Ya", "Tidak"]), {
    url: HEBAT_URL, store: { hebatDirectAnswer: true }, answer: { keys: ["Z"], texts: [""], display: "Z", rows: null }
  });
  try {
    env.start();
    const panel = await askAndWait(env);
    assert.ok(await waitFor(() => /tidak ditemukan/.test(panel.querySelector(".fillstatus")?.textContent || "")));
    assert.ok([...panel.querySelectorAll("button")].some((b) => /Isi jawaban/.test(b.textContent)));
  } finally { await env.close(); }
});

test("integrasi: provider DeepSeek dan thinking dikirim ke background", async () => {
  const env = boot(radios(["H2O", "CO2"]), {
    store: { answerProvider: "deepseek", deepseekModel: "deepseek-v4-pro", deepseekThinking: "high" },
    answer: { keys: ["A"], texts: ["H2O"], display: "A. H2O", rows: null }
  });
  try {
    env.start();
    await askAndWait(env);
    const request = env.requests.find((message) => message.type === "ANSWER");
    assert.equal(request.payload.answerProvider, "deepseek");
    assert.equal(request.payload.models.deepseek, "deepseek-v4-pro");
    assert.equal(request.payload.deepseekThinking, "high");
  } finally { await env.close(); }
});

test("shortcut pembahasan lama yang bentrok (Alt+Shift+H) tidak memicu dua aksi; Alt+Shift+P tetap jalan", async () => {
  const env = boot(radios(["Ya", "Tidak"]), { store: { pembahasanShortcut: "Alt+Shift+H", pembahasanMode: false } });
  try {
    env.start();
    await waitFor(() => env.document.querySelector(".fh-question-host"));
    const press = (code, key) => env.document.body.dispatchEvent(new env.dom.window.KeyboardEvent("keydown", { code, key, altKey: true, shiftKey: true, bubbles: true }));
    press("KeyH", "H");
    assert.ok(await waitFor(() => env.settings.harborModel === "claude-haiku-5.5"));
    await new Promise((resolve) => setTimeout(resolve, 150));
    assert.equal(env.settings.pembahasanMode, false, "Alt+Shift+H hanya mengganti model");
    press("KeyP", "P");
    assert.ok(await waitFor(() => env.settings.pembahasanMode === true), "kembali ke default Alt+Shift+P");
  } finally { await env.close(); }
});

test("ganti model lewat shortcut saat panel pengaturan terbuka ikut memperbarui panel; Simpan tidak mengembalikan model lama", async () => {
  const env = boot(radios(["Ya", "Tidak"]), { store: { answerProvider: "harbor", harborModel: "deepseek-v4.1-flash" } });
  try {
    env.start();
    assert.ok(await waitFor(() => env.document.getElementById("fh-settings-host")));
    const root = env.document.getElementById("fh-settings-host").testShadowRoot;
    const press = (code, key) => env.document.body.dispatchEvent(new env.dom.window.KeyboardEvent("keydown", { code, key, altKey: true, shiftKey: true, bubbles: true }));
    press("KeyO", "O");
    assert.ok(await waitFor(() => root.querySelector(".panel").hidden === false && root.querySelector("#answerProvider").value === "harbor"));
    env.document.activeElement?.blur?.();
    press("KeyD", "D");
    assert.ok(await waitFor(() => env.settings.answerProvider === "deepseek"));
    assert.equal(root.querySelector("#answerProvider").value, "deepseek");
    assert.equal(root.querySelector("#deepseekGroup").hidden, false);
    root.querySelector("#dataConsent").checked = true;
    root.querySelector("#save").click();
    assert.ok(await waitFor(() => /tersimpan/i.test(root.querySelector("#status").textContent)));
    assert.equal(env.settings.answerProvider, "deepseek", "Simpan tidak mengembalikan provider lama");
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
    assert.equal(root.querySelector("#hebatDirectGroup").hidden, false, "opsi Langsung Jawab tampil di HEBAT");
    root.querySelector("#hebatDirectAnswer").checked = true;
    root.querySelector("#save").click();
    assert.ok(await waitFor(() => /tersimpan/i.test(root.querySelector("#status").textContent)));
    assert.equal(env.settings.directFill, true, "directFill dari Google Forms tidak boleh berubah");
    assert.equal(env.settings.hebatDirectAnswer, true, "Langsung Jawab tersimpan");
  } finally { await env.close(); }
});

test("menyimpan pengaturan dari Google Forms tidak me-reset Langsung Jawab HEBAT", async () => {
  const env = boot(radios(["Ya", "Tidak"]), { store: { hebatDirectAnswer: true } });
  try {
    env.start();
    assert.ok(await waitFor(() => env.document.getElementById("fh-settings-host")));
    const root = env.document.getElementById("fh-settings-host").testShadowRoot;
    root.querySelector(".panel").hidden = false;
    await new Promise((resolve) => setTimeout(resolve, 20));
    root.querySelector("#hebatDirectAnswer").checked = false;
    root.querySelector("#save").click();
    assert.ok(await waitFor(() => /tersimpan/i.test(root.querySelector("#status").textContent)));
    assert.equal(env.settings.hebatDirectAnswer, true);
  } finally { await env.close(); }
});
