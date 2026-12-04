"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { solveQuestion, extractNumericSeries } = require("../extension/lib/series-solver");
const { matchQuestionInDb, compareDbAndAi } = require("../extension/lib/db-match");

const CASES = [
  ["Lanjutan deret 2, 4, 6, 8, … adalah", "10"],
  ["2, 4, 8, 16, ?", "32"],
  ["1, 4, 9, 16, 25, …", "36"],
  ["1, 1, 2, 3, 5, 8, ?", "13"],
  ["3, 6, 11, 18, 27, ?", "38"],
  ["2, 3, 5, 7, 11, ?", "13"],
  ["1, 3, 6, 10, 15, ?", "21"],
  ["2, 6, 12, 20, 30, ?", "42"],
  ["5, 10, 8, 16, 14, 28, ?", "26"],
  ["1, 2, 6, 24, 120, ?", "720"],
  ["2, 5, 11, 23, 47, ?", "95"],
  ["1, 2, 4, 7, 11, 16, ?", "22"],
  ["2-4-8-16-?", "32"],
  ["10, 7, 4, 1, ?", "-2"],
  ["1, 8, 27, 64, ?", "125"],
  ["1.000, 2.000, 3.000, ?", "4000"],
  ["4, 9, 19, 39, ?", "79"],
  ["1, 4, 2, 5, 3, 6, ?", "4"],
  ["2, 4, __, 16, 32", "8"],
  ["A, C, E, G, ?", "I"],
  ["B, D, G, K, ?", "P"]
];

for (const [text, expected] of CASES) {
  test(`solveQuestion: ${text}`, () => {
    const solved = solveQuestion({ text, options: [] });
    assert.ok(solved, "pola harus terdeteksi");
    assert.equal(solved.answerText, expected);
  });
}

test("teks tanpa deret tidak menghasilkan jawaban pola", () => {
  assert.equal(solveQuestion({ text: "Pada tahun 1954, UNAIR diresmikan di Surabaya", options: [] }), null);
  assert.equal(extractNumericSeries("Hari ini 3 apel dan 5 jeruk"), null);
});

test("solver memetakan hasil ke opsi dan menolak bila tidak ada opsi yang cocok", () => {
  const options = [{ key: "A", text: "30" }, { key: "B", text: "32" }, { key: "C", text: "34" }];
  const solved = solveQuestion({ text: "2, 4, 8, 16, …", options });
  assert.equal(solved.option.key, "B");
  assert.equal(solveQuestion({ text: "2, 4, 8, 16, …", options: [{ key: "A", text: "30" }, { key: "B", text: "31" }] }), null);
});

test("DB dengan series:true memakai solver dan membandingkan dengan jawaban AI", () => {
  const db = { id: "psikotes", name: "Psikotes", kind: "knowledge", series: true, entries: [] };
  const question = { text: "Tentukan bilangan berikutnya: 3, 6, 12, 24, ?", options: [{ key: "A", text: "36" }, { key: "B", text: "48" }, { key: "C", text: "30" }] };
  const match = matchQuestionInDb(db, question);
  assert.equal(match.answerKey, "B");
  assert.equal(match.mappedToLiveOption, true);
  assert.equal(compareDbAndAi(match, { keys: ["B"], texts: [] }, question).status, "match");
  assert.equal(compareDbAndAi(match, { keys: ["A"], texts: [] }, question).status, "mismatch");
  assert.equal(matchQuestionInDb({ ...db, series: false }, question), null);
});

test("DB pengetahuan: paraphrase alt, jawaban alternatif x, dan pemetaan opsi", () => {
  const db = {
    id: "unair", name: "UNAIR", kind: "knowledge",
    entries: [
      { q: "Kapan Universitas Airlangga diresmikan oleh Presiden Soekarno?", t: "10 November 1954", x: ["10 Nopember 1954"], alt: ["Pada tanggal berapa UNAIR resmi didirikan pada tahun 1954?"] },
      { q: "Siapa raja yang namanya dipakai sebagai nama Universitas Airlangga?", t: "Prabu Airlangga" }
    ]
  };
  const options = [{ key: "A", text: "17 Agustus 1945" }, { key: "B", text: "10 Nopember 1954" }, { key: "C", text: "2 Mei 1950" }];
  const match = matchQuestionInDb(db, { text: "Kapan Universitas Airlangga diresmikan oleh Presiden Soekarno?", options });
  assert.equal(match.answerKey, "B");
  const viaAlt = matchQuestionInDb(db, { text: "Pada tanggal berapa UNAIR resmi didirikan pada tahun 1954?", options });
  assert.equal(viaAlt && viaAlt.answerKey, "B");
  assert.equal(matchQuestionInDb(db, { text: "Siapa penemu bola lampu?", options: [] }), null);
});

test("solver tidak menjawab soal yang menanyakan hal lain dari deret (suku ke-n, beda, rasio, nama barisan)", () => {
  for (const text of [
    "Suku ke-10 dari barisan 2, 5, 8, 11, ... adalah?",
    "Berapa beda barisan 5, 9, 13, 17, ...?",
    "Berapa rasio barisan 2, 6, 18, 54, ...?",
    "Pola bilangan 1, 1, 2, 3, 5, 8, ... disebut barisan?",
    "Jumlah 5 suku pertama deret 2, 4, 6, 8, 10 adalah"
  ]) {
    assert.equal(solveQuestion({ text, options: [] }), null, text);
  }
});
