"use strict";

// Parser diuji terhadap DOM asli Google Forms (hasil render Chromium pada form uji publik).
// Fixture ini menangkap regresi yang tidak terlihat di markup sintetis:
// - gambar opsi berada di <label>, SEBAGAI SAUDARA [role=radio] (bukan keturunannya);
// - placeholder dropdown berlabel "Choose" dengan data-value="".
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { JSDOM } = require("jsdom");

global.FormHelperUtils = { cleanText: (value) => String(value || "").replace(/\*/g, " ").replace(/\s+/g, " ").trim() };
require("../extension/content/10-parser.js");

function block(name) {
  const html = fs.readFileSync(path.join(__dirname, "fixtures/gforms-real.html"), "utf8");
  const dom = new JSDOM(html);
  return dom.window.document.querySelector(`[data-fixture="${name}"]`);
}

test("DOM asli: gambar di soal terbaca sebagai gambar soal, bukan opsi", () => {
  const question = global.FormHelperParser.parseQuestion(block("gambar-soal"));
  assert.equal(question.type, "multiple_choice");
  assert.equal(question.images.length, 1);
  assert.match(question.images[0].url, /^https:\/\/docs\.google\.com\/forms-images-rt\//);
  assert.equal(question.options.length, 5);
  assert.ok(question.options.every((option) => option.image === null));
  assert.match(question.id, /^q_\d+$/);
});

test("DOM asli: gambar opsi (saudara role=radio) dikaitkan ke opsi, bukan gambar soal", () => {
  const question = global.FormHelperParser.parseQuestion(block("gambar-opsi"));
  assert.equal(question.type, "multiple_choice");
  assert.equal(question.images.length, 0, "gambar opsi tidak boleh dianggap gambar soal");
  assert.equal(question.options.length, 5);
  assert.deepEqual(question.options.map((option) => Boolean(option.image)), [true, true, true, true, true]);
  assert.equal(question.imagesTruncated, false, "lima gambar opsi harus muat (batas Google 6)");
});

test("DOM asli: opsi placeholder dropdown 'Choose' tidak dikirim sebagai pilihan", () => {
  const parsed = global.FormHelperParser.analyzeQuestion(block("kelas"));
  assert.equal(parsed.question.type, "dropdown");
  assert.deepEqual(parsed.question.options.map((option) => [option.key, option.text]), [["A", "X ATPH 1"], ["B", "X ATPH 2"]]);
  assert.equal(parsed.optionElements.length, 2, "elemen opsi sejajar dengan kunci huruf");
  assert.equal(parsed.optionElements[1].getAttribute("data-value"), "X ATPH 2");
});

test("DOM asli: isian singkat tetap short_answer dan wajib terdeteksi", () => {
  const question = global.FormHelperParser.parseQuestion(block("nis"));
  assert.equal(question.type, "short_answer");
  assert.equal(question.text, "NIS");
  assert.equal(question.required, true);
});

test("gambar belum terukur (ukuran 0) tidak dibuang, ikon kecil yang terukur tetap dibuang", () => {
  const dom = new JSDOM(`<div role="listitem"><div role="heading">Soal</div>
    <img id="belum" src="https://docs.google.com/forms-images-rt/a=w200">
    <img id="ikon" src="https://docs.google.com/forms-images-rt/b=w16">
    <div role="radiogroup"><div role="radio" aria-label="A"></div></div></div>`);
  const img = dom.window.document.getElementById("ikon");
  img.getBoundingClientRect = () => ({ width: 16, height: 16 });
  const question = global.FormHelperParser.parseQuestion(dom.window.document.querySelector('[role="listitem"]'));
  assert.equal(question.images.length, 1);
  assert.match(question.images[0].url, /a=w200$/);
});
