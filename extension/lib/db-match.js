"use strict";

(function initDbMatch(global) {
  const STOP_WORDS = new Set([
    "yang", "dan", "di", "ke", "dari", "pada", "adalah", "merupakan", "sebuah",
    "suatu", "jika", "maka", "dengan", "untuk", "dalam", "berikut", "ini", "itu",
    "besar", "nilai", "tentukan", "hitunglah", "berapa", "berapakah", "apa", "apakah"
  ]);

  function stripThousandDots(text) {
    return String(text || "").replace(/\b(\d{1,3}(?:\.\d{3})+)(?!\.\d)\b/g, (match) => match.replace(/\./g, ""));
  }

  function normalizeText(value) {
    return stripThousandDots(
      String(value || "")
        .normalize("NFKC")
        .replace(/[\u200B-\u200D\uFEFF]/g, "")
        .replace(/\uFFFD/g, " ")
        .replace(/(\d),(\d)/g, "$1.$2")
    )
      .replace(/²/g, "2")
      .replace(/³/g, "3")
      .replace(/⁻¹/g, "-1")
      .replace(/⁻²/g, "-2")
      .replace(/⁻³/g, "-3")
      .replace(/[×·]/g, "x")
      .replace(/[…]+/g, " ")
      .toLowerCase()
      .replace(/[^a-z0-9.+-]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function stripOptionPrefix(value) {
    return String(value || "").replace(/^\s*[a-z]\s*[.)]\s+/i, "").trim();
  }

  function extractNumbers(text) {
    const normalized = stripThousandDots(
      String(text || "")
        .normalize("NFKC")
        .replace(/(\d),(\d)/g, "$1.$2")
    );
    const matches = normalized.match(/\d+(?:\.\d+)?/g) || [];
    return matches.map((token) => String(Number(token))).sort();
  }

  function numbersCompatible(queryNums, entryNums) {
    if (!queryNums.length && !entryNums.length) return true;
    if (queryNums.length !== entryNums.length) return false;
    for (let i = 0; i < queryNums.length; i += 1) {
      if (queryNums[i] !== entryNums[i]) return false;
    }
    return true;
  }

  function tokenize(normalizedText) {
    return normalizedText.split(" ").filter((token) => token.length > 1 && !STOP_WORDS.has(token));
  }

  function jaccardSimilarity(tokensA, tokensB) {
    if (!tokensA.length || !tokensB.length) return 0;
    const setA = new Set(tokensA);
    const setB = new Set(tokensB);
    let intersection = 0;
    for (const token of setA) {
      if (setB.has(token)) intersection += 1;
    }
    const union = setA.size + setB.size - intersection;
    return union ? intersection / union : 0;
  }

  function diceBigrams(strA, strB) {
    if (!strA || !strB) return 0;
    if (strA === strB) return 1;
    if (strA.length < 2 || strB.length < 2) return 0;
    const bigramsA = new Map();
    for (let i = 0; i < strA.length - 1; i += 1) {
      const bg = strA.slice(i, i + 2);
      bigramsA.set(bg, (bigramsA.get(bg) || 0) + 1);
    }
    let overlap = 0;
    for (let i = 0; i < strB.length - 1; i += 1) {
      const bg = strB.slice(i, i + 2);
      const count = bigramsA.get(bg) || 0;
      if (count > 0) {
        overlap += 1;
        bigramsA.set(bg, count - 1);
      }
    }
    return (2 * overlap) / ((strA.length - 1) + (strB.length - 1));
  }

  function findBestOptionMatch(dbAnswerText, options) {
    if (!Array.isArray(options) || !options.length) return null;
    const target = normalizeText(stripOptionPrefix(dbAnswerText));
    if (!target) return null;

    let best = null;
    let bestScore = 0;
    for (const option of options) {
      const optNorm = normalizeText(stripOptionPrefix(option.text));
      if (!optNorm) continue;
      if (optNorm === target) return { option, score: 1 };
      const score = Math.max(
        diceBigrams(target, optNorm),
        jaccardSimilarity(target.split(" "), optNorm.split(" "))
      );
      if (score > bestScore) {
        bestScore = score;
        best = option;
      }
    }
    if (best && bestScore >= 0.78) {
      const targetNums = extractNumbers(dbAnswerText);
      const bestNums = extractNumbers(stripOptionPrefix(best.text));
      if (numbersCompatible(targetNums, bestNums)) return { option: best, score: bestScore };
    }
    return null;
  }

  // ---------- normalisasi khusus DB pengetahuan (singkatan, stem ringan, kata tanya) ----------
  const ALIASES = [
    [/\bunair\b/g, "universitas airlangga"], [/\bfst\b/g, "fakultas sains dan teknologi"],
    [/\bkbs\b/g, "kebun binatang surabaya"], [/\bunesa\b/g, "universitas negeri surabaya"],
    [/\bubaya\b/g, "universitas surabaya"], [/\bits\b/g, "institut teknologi sepuluh nopember"],
    [/\bmonkasel\b/g, "monumen kapal selam"], [/\bgbt\b/g, "gelora bung tomo"], [/\bsby\b/g, "surabaya"],
    [/\bjatim\b/g, "jawa timur"], [/\brs\b/g, "rumah sakit"], [/\bjl\b/g, "jalan"],
    [/\bnopember\b/g, "november"], [/\bsuro boyo\b/g, "suroboyo"], [/\bsoekarno\b/g, "sukarno"],
    [/\bsoetomo\b/g, "sutomo"], [/\bbung karno\b/g, "sukarno"]
  ];
  const KNOWLEDGE_STOP = new Set([
    "kapan", "siapa", "siapakah", "mana", "manakah", "dimana", "dimanakah", "apakah", "berapa", "berapakah", "bagaimana",
    "tanggal", "tahun", "nama", "disebut", "bernama", "tersebut", "ialah", "yaitu", "benar", "pernyataan", "berikut",
    "manakah", "sebutkan", "tentukan", "pilih", "pilihlah", "jawaban", "pertanyaan", "soal", "oleh", "atau", "sebagai",
    "saat", "ada", "akan", "juga", "lebih", "serta", "bagi", "antara", "sebuah", "para", "tersebut", "kota", "adalah"
  ]);
  const PREFIXES = ["meng", "mem", "men", "ber", "ter", "per", "pem", "pen", "di", "me", "pe", "ke", "se"];
  const SUFFIXES = ["kan", "nya", "an", "i"];

  function stemToken(token) {
    if (token.length < 5 || /\d/.test(token)) return token;
    let stem = token;
    for (const prefix of PREFIXES) {
      if (stem.startsWith(prefix) && stem.length - prefix.length >= 4) { stem = stem.slice(prefix.length); break; }
    }
    for (const suffix of SUFFIXES) {
      if (stem.endsWith(suffix) && stem.length - suffix.length >= 4) { stem = stem.slice(0, -suffix.length); break; }
    }
    return stem;
  }

  function knowledgeNorm(text) {
    let norm = normalizeText(text);
    for (const [pattern, replacement] of ALIASES) norm = norm.replace(pattern, replacement);
    // "kampus c", "stasiun a" dst: huruf tunggal pembeda harus menempel pada kata bendanya.
    return norm.replace(/\b(kampus|fakultas|gedung|blok|tipe|rute|jalur|opsi|pasal|bab)\s+([a-z])\b/g, "$1$2");
  }

  function knowledgeTokens(norm) {
    const out = [];
    for (const token of norm.split(" ")) {
      if (token.length < 2 || STOP_WORDS.has(token) || KNOWLEDGE_STOP.has(token)) continue;
      out.push(stemToken(token));
    }
    return out;
  }

  function overlapStats(tokensA, tokensB) {
    const setA = new Set(tokensA);
    const setB = new Set(tokensB);
    let shared = 0;
    for (const token of setA) if (setB.has(token)) shared += 1;
    const smaller = Math.min(setA.size, setB.size);
    const union = setA.size + setB.size - shared;
    return { shared, coefficient: smaller ? shared / smaller : 0, jaccard: union ? shared / union : 0 };
  }

  function hasSpecificOverlap(queryTokens, formTokens, generic) {
    const formSet = new Set(formTokens);
    return queryTokens.some((token) => formSet.has(token) && !generic.has(token));
  }

  function numbersSubset(queryNums, formNums) {
    const pool = formNums.slice();
    for (const number of queryNums) {
      const index = pool.indexOf(number);
      if (index === -1) return false;
      pool.splice(index, 1);
    }
    return true;
  }

  // ---------- indeks DB (dihitung sekali per objek DB) ----------
  const preparedCache = new WeakMap();

  function prepareDb(db) {
    let prepared = preparedCache.get(db);
    if (prepared) return prepared;
    const exact = new Map();
    const postings = new Map();
    const entries = db.entries.map((entry, index) => {
      const forms = [entry.q].concat(Array.isArray(entry.alt) ? entry.alt : []).map((text) => {
        const norm = normalizeText(text);
        const form = { text, norm, nums: extractNumbers(text), tokens: tokenize(norm) };
        if (db.kind === "knowledge") {
          form.knorm = knowledgeNorm(text);
          form.ktokens = knowledgeTokens(form.knorm);
        }
        return form;
      }).filter((form) => form.norm);
      for (const form of forms) {
        if (!exact.has(form.norm)) exact.set(form.norm, []);
        exact.get(form.norm).push(index);
        for (const token of new Set(form.ktokens || form.tokens)) {
          if (!postings.has(token)) postings.set(token, new Set());
          postings.get(token).add(index);
        }
      }
      return { entry, forms };
    });
    // Token yang muncul di banyak entri (mis. "universitas", "surabaya") tidak cukup sebagai bukti kecocokan.
    const generic = new Set();
    for (const [token, posting] of postings) if (posting.size > Math.max(20, entries.length * 0.06)) generic.add(token);
    prepared = { entries, exact, postings, generic, knowledge: db.kind === "knowledge" };
    preparedCache.set(db, prepared);
    return prepared;
  }

  function answerCandidates(entry) {
    return [entry.t].concat(Array.isArray(entry.x) ? entry.x : []).filter(Boolean);
  }

  function mapEntryToOptions(entry, options) {
    if (!options || !options.length) return null;
    let best = null;
    for (const candidate of answerCandidates(entry)) {
      const match = findBestOptionMatch(candidate, options);
      if (match && (!best || match.score > best.score)) best = match;
    }
    return best;
  }

  function buildMatch(db, entry, similarity, optMatch, questionText) {
    const answerText = optMatch ? optMatch.option.text : entry.t;
    return {
      matched: true,
      similarity,
      dbName: db.name || "Fisika Dasar",
      questionText: questionText || entry.q,
      answerKey: optMatch ? optMatch.option.key : entry.a,
      answerText,
      cleanAnswerText: stripOptionPrefix(answerText),
      display: optMatch ? `${optMatch.option.key}. ${optMatch.option.text}` : entry.t,
      mappedToLiveOption: Boolean(optMatch)
    };
  }

  function getSeriesSolver() {
    if (global.FormHelperSeries) return global.FormHelperSeries;
    if (typeof require === "function") {
      try { return require("./series-solver"); } catch { return null; }
    }
    return null;
  }

  function matchSeries(db, question) {
    const solver = getSeriesSolver();
    if (!solver) return null;
    const solved = solver.solveQuestion(question);
    if (!solved) return null;
    const optMatch = solved.option ? { option: solved.option, score: 1 } : null;
    const answerText = optMatch ? optMatch.option.text : solved.answerText;
    return {
      matched: true,
      similarity: solved.confidence,
      dbName: `${db.name || "Pola Bilangan"} (hitung pola)`,
      questionText: question.text,
      answerKey: optMatch ? optMatch.option.key : "",
      answerText,
      cleanAnswerText: stripOptionPrefix(answerText),
      display: optMatch ? `${optMatch.option.key}. ${optMatch.option.text}` : solved.answerText,
      mappedToLiveOption: Boolean(optMatch),
      pattern: solved.pattern
    };
  }

  function matchKnowledge(db, prepared, question, queryNums, hasOptions) {
    const queryNorm = knowledgeNorm(question.text);
    const queryTokens = knowledgeTokens(queryNorm);
    if (!queryTokens.length) return null;
    const votes = new Map();
    for (const token of new Set(queryTokens)) {
      const posting = prepared.postings.get(token);
      if (!posting) continue;
      for (const index of posting) votes.set(index, (votes.get(index) || 0) + 1);
    }
    let best = null;
    for (const [index, shared] of votes) {
      if (shared < Math.min(2, queryTokens.length)) continue;
      const { entry, forms } = prepared.entries[index];
      let optMatch;
      for (const form of forms) {
        if (!numbersSubset(queryNums, form.nums)) continue;
        const stats = overlapStats(queryTokens, form.ktokens);
        if (stats.shared < Math.min(2, queryTokens.length, form.ktokens.length)) continue;
        const queryCoverage = stats.shared / new Set(queryTokens).size;
        const formCoverage = stats.shared / new Set(form.ktokens).size;
        if (queryCoverage < 0.5 || formCoverage < 0.4) continue;
        if (!hasSpecificOverlap(queryTokens, form.ktokens, prepared.generic)) continue;
        const score = (stats.coefficient * 0.5) + (stats.jaccard * 0.3) + (diceBigrams(queryNorm, form.knorm) * 0.2);
        const extraNumbers = form.nums.length > queryNums.length;
        if (optMatch === undefined) optMatch = mapEntryToOptions(entry, question.options);
        let accepted = false;
        if (hasOptions && optMatch) {
          // Jawaban entri harus ada di antara pilihan soal: bukti kuat, ambang kemiripan pertanyaan boleh lebih longgar.
          accepted = stats.coefficient >= 0.6 && score >= 0.55;
        } else if (!extraNumbers) {
          accepted = stats.jaccard >= 0.5 && score >= 0.7;
        }
        if (hasOptions && !optMatch && !(stats.jaccard >= 0.7 && score >= 0.85 && !extraNumbers)) accepted = false;
        if (!accepted) continue;
        const total = score + (optMatch ? 0.1 : 0) + (optMatch ? optMatch.score * 0.02 : 0);
        if (!best || total > best.total) best = { entry, optMatch: optMatch || null, total, score, text: form.text };
      }
    }
    if (!best) return null;
    return buildMatch(db, best.entry, Math.min(1, Number(Math.min(best.score + (best.optMatch ? 0.1 : 0), 1).toFixed(2))), best.optMatch, best.text);
  }

  function matchQuestionInDb(db, question) {
    if (!db || !Array.isArray(db.entries) || !question || !question.text) return null;
    if (db.series === true) {
      const series = matchSeries(db, question);
      if (series) return series;
    }
    const queryNorm = normalizeText(question.text);
    if (!queryNorm) return null;
    const queryNums = extractNumbers(question.text);
    const queryTokens = tokenize(queryNorm);
    const prepared = prepareDb(db);
    const knowledge = prepared.knowledge;
    const hasOptions = Boolean(question.options && question.options.length);

    const exactIndexes = prepared.exact.get(queryNorm);
    if (exactIndexes) {
      for (const index of exactIndexes) {
        const entry = prepared.entries[index].entry;
        const optMatch = mapEntryToOptions(entry, question.options);
        if (!hasOptions || optMatch) return buildMatch(db, entry, 1, optMatch);
      }
    }

    if (knowledge) return matchKnowledge(db, prepared, question, queryNums, hasOptions);

    // Kandidat = entri yang berbagi minimal satu token bermakna dengan soal (indeks terbalik).
    const votes = new Map();
    for (const token of new Set(queryTokens)) {
      const posting = prepared.postings.get(token);
      if (!posting) continue;
      for (const index of posting) votes.set(index, (votes.get(index) || 0) + 1);
    }
    const minTokenScore = knowledge ? 0.4 : 0.45;
    const minCombined = knowledge ? 0.62 : 0.76;

    let bestEntry = null;
    let bestScore = 0;
    let bestMatchedOpt = null;
    let bestQuestionText = "";

    for (const [index, shared] of votes) {
      if (shared < 2 && queryTokens.length > 2) continue;
      const { entry, forms } = prepared.entries[index];
      let formBest = 0;
      let formText = entry.q;
      for (const form of forms) {
        if (!numbersCompatible(queryNums, form.nums)) continue;
        const tokenScore = jaccardSimilarity(queryTokens, form.tokens);
        if (tokenScore < minTokenScore) continue;
        const combined = (tokenScore * 0.55) + (diceBigrams(queryNorm, form.norm) * 0.45);
        if (combined > formBest) { formBest = combined; formText = form.text; }
      }
      if (formBest < minCombined) continue;

      const optMatch = mapEntryToOptions(entry, question.options);
      if (hasOptions && !optMatch && formBest < 0.9) continue;
      // Entri pengetahuan tanpa jawaban yang cocok dengan pilihan tidak dipaksakan pada kemiripan rendah.
      if (knowledge && formBest < 0.76 && !optMatch) continue;

      const boosted = optMatch ? formBest + 0.05 : formBest;
      if (boosted > bestScore) {
        bestScore = boosted;
        bestEntry = entry;
        bestMatchedOpt = optMatch;
        bestQuestionText = formText;
      }
    }

    if (!bestEntry) return null;
    return buildMatch(db, bestEntry, Math.min(1, Number(bestScore.toFixed(2))), bestMatchedOpt, bestQuestionText);
  }

  function compareDbAndAi(dbMatch, aiAnswer, question) {
    if (!dbMatch || !dbMatch.matched) {
      return {
        status: "not_found",
        dbDisplay: "",
        aiDisplay: aiAnswer?.display || ""
      };
    }

    let same = false;
    const aiKeys = Array.isArray(aiAnswer?.keys) ? aiAnswer.keys : [];
    const aiTexts = Array.isArray(aiAnswer?.texts) ? aiAnswer.texts : [];

    if (dbMatch.mappedToLiveOption && aiKeys.length) {
      same = aiKeys.some((key) => key.toUpperCase() === dbMatch.answerKey.toUpperCase());
    } else if (aiTexts.length) {
      const dbClean = normalizeText(dbMatch.cleanAnswerText || dbMatch.answerText);
      const aiClean = normalizeText(stripOptionPrefix(aiTexts[0]));
      same = Boolean(dbClean && aiClean && (dbClean === aiClean || diceBigrams(dbClean, aiClean) >= 0.88));
    }

    // If DB couldn't map directly to live option (e.g. text differs slightly), check if AI's picked option text matches DB text
    if (!same && aiTexts.length && !question?.options?.length) {
      const dbClean = normalizeText(dbMatch.cleanAnswerText || dbMatch.answerText);
      const aiClean = normalizeText(aiTexts[0]);
      same = dbClean === aiClean;
    }

    return {
      status: same ? "match" : "mismatch",
      similarity: dbMatch.similarity,
      dbName: dbMatch.dbName,
      dbDisplay: dbMatch.display,
      dbKey: dbMatch.answerKey,
      dbText: dbMatch.cleanAnswerText || dbMatch.answerText,
      aiDisplay: aiAnswer?.display || ""
    };
  }

  const exported = {
    normalizeText,
    stripOptionPrefix,
    matchQuestionInDb,
    compareDbAndAi
  };
  global.FormHelperDbMatch = exported;
  if (typeof module !== "undefined" && module.exports) module.exports = exported;
})(globalThis);
