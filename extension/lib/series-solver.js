"use strict";

// Penyelesai pola bilangan/huruf deterministik untuk soal psikotes ("2, 4, 8, 16, …").
// Tidak memakai jaringan/AI: setiap pola ditebak dari suku-suku soal, lalu diverifikasi terhadap suku yang ada.
(function initSeriesSolver(global) {
  const EPS = 1e-9;
  const MAX_TERMS = 14;
  const MIN_TERMS = 3;
  const eq = (a, b) => Math.abs(a - b) <= EPS * Math.max(1, Math.abs(a), Math.abs(b));
  const finite = (value) => typeof value === "number" && Number.isFinite(value) && Math.abs(value) < 1e15;

  // ---------- predictor dasar: menerima prefiks p, mengembalikan suku berikutnya (atau null) ----------
  const arithmetic = (p) => (p.length >= 2 ? p[p.length - 1] + (p[p.length - 1] - p[p.length - 2]) : null);
  const geometric = (p) => {
    if (p.length < 2 || p[p.length - 2] === 0) return null;
    return p[p.length - 1] * (p[p.length - 1] / p[p.length - 2]);
  };
  const diffs = (p) => p.slice(1).map((value, index) => value - p[index]);
  const ratios = (p) => {
    const out = [];
    for (let i = 1; i < p.length; i += 1) {
      if (p[i - 1] === 0) return null;
      out.push(p[i] / p[i - 1]);
    }
    return out;
  };
  const last = (p) => p[p.length - 1];

  const NAMED = [
    ["bilangan kuadrat", (n) => n * n],
    ["bilangan kubik", (n) => n * n * n],
    ["bilangan segitiga", (n) => (n * (n + 1)) / 2],
    ["bilangan persegi panjang n(n+1)", (n) => n * (n + 1)],
    ["faktorial", (n) => { let r = 1; for (let i = 2; i <= n; i += 1) r *= i; return r; }],
    ["pangkat 2", (n) => 2 ** n],
    ["pangkat 3", (n) => 3 ** n],
    ["bilangan prima", (n) => PRIMES[n]],
    ["bilangan kuadrat + 1", (n) => n * n + 1],
    ["bilangan kuadrat - 1", (n) => n * n - 1],
    ["bilangan pangkat empat", (n) => n ** 4]
  ];
  const PRIMES = (() => {
    const out = [];
    for (let n = 2; out.length < 80; n += 1) {
      let prime = true;
      for (let d = 2; d * d <= n; d += 1) if (n % d === 0) { prime = false; break; }
      if (prime) out.push(n);
    }
    return out;
  })();

  function namedFit(fn) {
    return (terms) => {
      if (terms.length < MIN_TERMS) return null;
      for (let m = 0; m < 60; m += 1) {
        const first = fn(m);
        if (!finite(first) || !eq(first, terms[0])) continue;
        let ok = true;
        for (let i = 1; i < terms.length; i += 1) {
          const value = fn(m + i);
          if (!finite(value) || !eq(value, terms[i])) { ok = false; break; }
        }
        if (ok) {
          const next = fn(m + terms.length);
          if (finite(next)) return { next, verified: terms.length - 1, next0: (k) => fn(m + k) };
        }
      }
      return null;
    };
  }

  // Predictor "rolling": dicek di setiap prefiks sehingga seluruh suku terverifikasi.
  function rolling(name, predict, minLen, minVerified = 2) {
    return {
      name,
      fit(terms) {
        if (terms.length - minLen < minVerified) return null;
        for (let k = minLen; k < terms.length; k += 1) {
          const guess = predict(terms.slice(0, k));
          if (!finite(guess) || !eq(guess, terms[k])) return null;
        }
        const next = predict(terms);
        if (!finite(next)) return null;
        return { next, verified: terms.length - minLen, predict };
      }
    };
  }

  const subsequence = (p, parity) => p.filter((_, index) => index % 2 === parity);
  function interleaved(kindEven, kindOdd) {
    const pick = (kind) => (kind === "A" ? arithmetic : geometric);
    return (p) => {
      const parity = p.length % 2;
      return pick(parity === 0 ? kindEven : kindOdd)(subsequence(p, parity));
    };
  }

  function opCycle(firstOp) {
    // firstOp "+": +a, ×b, +a, ×b…   firstOp "x": ×b, +a, ×b, +a…
    return (p) => {
      if (p.length < 3) return null;
      let a;
      let b;
      if (firstOp === "+") {
        a = p[1] - p[0];
        if (p[1] === 0) return null;
        b = p[2] / p[1];
      } else {
        if (p[0] === 0) return null;
        b = p[1] / p[0];
        a = p[2] - p[1];
      }
      const stepIndex = p.length - 1; // indeks operasi yang menghasilkan suku berikutnya
      const isAdd = firstOp === "+" ? stepIndex % 2 === 0 : stepIndex % 2 === 1;
      return isAdd ? last(p) + a : last(p) * b;
    };
  }

  function linearRecurrence(p) {
    if (p.length < 3) return null;
    const n = p.length;
    const d1 = p[n - 2] - p[n - 3];
    if (d1 === 0) return null;
    const a = (p[n - 1] - p[n - 2]) / d1;
    const b = p[n - 1] - a * p[n - 2];
    // Hanya koefisien bulat kecil yang dianggap "wajar" untuk soal psikotes.
    if (!Number.isInteger(a) || !Number.isInteger(b) || Math.abs(a) > 10 || Math.abs(b) > 100) return null;
    return a * p[n - 1] + b;
  }

  const PATTERNS = [
    rolling("barisan aritmetika (beda tetap)", arithmetic, 2, 1),
    rolling("barisan geometri (rasio tetap)", geometric, 2, 1),
    ...NAMED.map(([name, fn]) => ({ name, fit: namedFit(fn) })),
    rolling("jumlah dua suku sebelumnya (Fibonacci)", (p) => (p.length >= 2 ? p[p.length - 1] + p[p.length - 2] : null), 2),
    rolling("selisih bertingkat (beda membentuk barisan aritmetika)", (p) => {
      const d = diffs(p);
      const nextDiff = arithmetic(d);
      return nextDiff === null ? null : last(p) + nextDiff;
    }, 3, 1),
    rolling("selisih membentuk barisan geometri", (p) => {
      const d = diffs(p);
      const nextDiff = geometric(d);
      if (nextDiff === null) return null;
      const ratio = d[d.length - 1] / d[d.length - 2];
      return Number.isInteger(ratio) || Number.isInteger(1 / ratio) ? last(p) + nextDiff : null;
    }, 3, 1),
    rolling("rasio membentuk barisan aritmetika", (p) => {
      const r = ratios(p);
      if (!r) return null;
      const nextRatio = arithmetic(r);
      return nextRatio === null ? null : last(p) * nextRatio;
    }, 3),
    rolling("suku = a × suku sebelumnya + b", linearRecurrence, 3, 1),
    rolling("operasi bergantian (+a lalu ×b)", opCycle("+"), 3),
    rolling("operasi bergantian (×b lalu +a)", opCycle("x"), 3),
    rolling("selisih berulang berselang-seling", (p) => {
      const d = diffs(p);
      return d.length >= 2 ? last(p) + d[d.length - 2] : null;
    }, 4),
    rolling("rasio berulang berselang-seling", (p) => {
      const r = ratios(p);
      return r && r.length >= 2 ? last(p) * r[r.length - 2] : null;
    }, 4),
    rolling("dua barisan bergantian (aritmetika & aritmetika)", interleaved("A", "A"), 4),
    rolling("dua barisan bergantian (geometri & geometri)", interleaved("G", "G"), 4),
    rolling("dua barisan bergantian (aritmetika & geometri)", interleaved("A", "G"), 4),
    rolling("dua barisan bergantian (geometri & aritmetika)", interleaved("G", "A"), 4),
    rolling("jumlah tiga suku sebelumnya (Tribonacci)", (p) => (p.length >= 3 ? p[p.length - 1] + p[p.length - 2] + p[p.length - 3] : null), 3),
    rolling("selisih tingkat tiga tetap", (p) => {
      const d2 = diffs(diffs(p));
      const next = arithmetic(d2);
      if (next === null) return null;
      const d = diffs(p);
      return last(p) + last(d) + next;
    }, 4)
  ];

  // Mengurutkan kandidat berdasarkan prioritas; mengembalikan {value, pattern, verified, ambiguous}.
  function solveTerms(terms) {
    if (terms.length < MIN_TERMS || terms.some((value) => !finite(value))) return null;
    const fits = [];
    for (const pattern of PATTERNS) {
      let result = null;
      try { result = pattern.fit(terms); } catch { result = null; }
      if (result && finite(result.next)) fits.push({ pattern: pattern.name, priority: PATTERNS.indexOf(pattern), ...result });
    }
    if (!fits.length) return null;
    const best = fits[0];
    const conflicting = fits.some((fit) => !eq(fit.next, best.next));
    return { value: best.next, pattern: best.pattern, verified: best.verified, ambiguous: conflicting, generate: best.predict, fit: best, all: fits };
  }

  // Satu placeholder di tengah: ekstrapolasi dari prefiks lalu cocokkan dengan suku sesudahnya.
  // Cadangan: coba kandidat nilai hilang dari beda/rasio yang teramati, lalu minta seluruh deret cocok dengan satu pola.
  function solveInteriorByCandidates(prefix, suffix) {
    const known = prefix.concat(suffix);
    const candidates = new Set();
    const before = prefix[prefix.length - 1];
    const after = suffix[0];
    const addDiffs = (list) => {
      for (let i = 1; i < list.length; i += 1) {
        const d = list[i] - list[i - 1];
        candidates.add(before + d);
        candidates.add(after - d);
        if (list[i - 1] !== 0) {
          const r = list[i] / list[i - 1];
          candidates.add(before * r);
          if (r !== 0) candidates.add(after / r);
        }
      }
    };
    addDiffs(prefix);
    addDiffs(suffix);
    candidates.add((before + after) / 2);
    if (before * after > 0) {
      candidates.add(Math.sqrt(before * after));
      candidates.add(-Math.sqrt(before * after));
    }
    if (prefix.length >= 2) candidates.add(before + prefix[prefix.length - 2]);
    candidates.add(after - before);
    let best = null;
    for (const value of candidates) {
      if (!finite(value) || Math.abs(value * 1e6 - Math.round(value * 1e6)) > 1e-3) continue;
      const full = prefix.concat([value], suffix);
      const solved = solveTerms(full.slice(0, MAX_TERMS));
      if (!solved || known.length < 2) continue;
      // Pola harus memprediksi suku hilang dari prefiks (rolling) sehingga benar-benar bukan kebetulan.
      const fit = solved.all[0];
      if (!best || fit.priority < best.priority) best = { value, pattern: fit.pattern, verified: fit.verified, priority: fit.priority, ambiguous: false };
    }
    return best;
  }

  function solveInterior(prefix, suffix) {
    const base = prefix.length >= MIN_TERMS ? solveTerms(prefix) : null;
    if (!base) return solveInteriorByCandidates(prefix, suffix);
    for (const fit of base.all) {
      const predict = fit.predict;
      const generated = prefix.slice();
      let ok = true;
      if (!predict) {
        // pola bernama: gunakan next0
        if (!fit.next0) continue;
        for (let i = 0; i < suffix.length + 1; i += 1) generated.push(fit.next0(prefix.length + i));
      } else {
        for (let i = 0; i < suffix.length + 1; i += 1) {
          const value = predict(generated);
          if (!finite(value)) { ok = false; break; }
          generated.push(value);
        }
      }
      if (!ok) continue;
      let matches = true;
      for (let i = 0; i < suffix.length; i += 1) {
        if (!eq(generated[prefix.length + 1 + i], suffix[i])) { matches = false; break; }
      }
      if (matches) return { value: generated[prefix.length], pattern: fit.pattern, verified: fit.verified + suffix.length, ambiguous: false };
    }
    return solveInteriorByCandidates(prefix, suffix);
  }

  // ---------- ekstraksi deret dari teks soal ----------
  const ITEM = "-?\\d+(?:\\.\\d+)?|\\?|…|\\.{2,}|_{2,}";
  const SEP = "\\s*[,;]\\s*|\\s+-\\s+|\\s+|\\s*[–→]\\s*|-";
  const SERIES_RE = new RegExp(`(?:${ITEM})(?:(?:${SEP})(?:${ITEM}))+`, "g");
  const TOKEN_RE = new RegExp(`^(${ITEM})((?:${SEP})(?=${ITEM}))?`);
  const PLACEHOLDER_RE = /^(?:\?|…|\.{2,}|_{2,})$/;

  // Memecah teks deret menjadi token item; "-" tanpa spasi setelah angka = pemisah, bukan tanda negatif.
  function tokenizeSeries(text) {
    const tokens = [];
    let rest = text;
    while (rest) {
      const match = rest.match(TOKEN_RE);
      if (!match) break;
      tokens.push(match[1]);
      rest = rest.slice(match[0].length);
    }
    return tokens;
  }

  function parseNumber(token) {
    // "1.000" (tepat tiga digit setelah titik, tanpa awalan 0.) = pemisah ribuan
    const cleaned = /^-?[1-9]\d{0,2}(?:\.\d{3})+$/.test(token) ? token.replace(/\./g, "") : token;
    return Number(cleaned);
  }

  function extractNumericSeries(text) {
    const source = String(text || "").normalize("NFKC").replace(/…/g, "…");
    let best = null;
    for (const match of source.matchAll(SERIES_RE)) {
      const tokens = tokenizeSeries(match[0]);
      const numbers = tokens.filter((token) => !PLACEHOLDER_RE.test(token));
      if (numbers.length < MIN_TERMS) continue;
      const placeholders = tokens.filter((token) => PLACEHOLDER_RE.test(token));
      if (placeholders.length > 1 && !(tokens.slice(-placeholders.length).every((t) => PLACEHOLDER_RE.test(t)))) continue;
      const entry = { tokens, index: match.index, length: tokens.length };
      if (!best || entry.length > best.length) best = entry;
    }
    if (!best) return null;
    const firstPlaceholder = best.tokens.findIndex((token) => PLACEHOLDER_RE.test(token));
    if (firstPlaceholder === -1) {
      return { kind: "number", terms: best.tokens.map(parseNumber).slice(0, MAX_TERMS), missingIndex: null };
    }
    const trailing = best.tokens.slice(firstPlaceholder).every((token) => PLACEHOLDER_RE.test(token));
    if (trailing) {
      return { kind: "number", terms: best.tokens.slice(0, firstPlaceholder).map(parseNumber).slice(0, MAX_TERMS), missingIndex: null };
    }
    if (firstPlaceholder < 2) return null;
    return {
      kind: "number",
      prefix: best.tokens.slice(0, firstPlaceholder).map(parseNumber),
      suffix: best.tokens.slice(firstPlaceholder + 1).map(parseNumber),
      missingIndex: firstPlaceholder
    };
  }

  const LETTER_SERIES_RE = /(?:^|[^A-Za-z])((?:[A-Za-z]|\?|…|\.{2,}|_{2,})(?:\s*[,;\-–→]\s*|\s+)(?:[A-Za-z]|\?|…|\.{2,}|_{2,})(?:(?:\s*[,;\-–→]\s*|\s+)(?:[A-Za-z]|\?|…|\.{2,}|_{2,}))+)/g;

  function extractLetterSeries(text) {
    const source = String(text || "").normalize("NFKC");
    let best = null;
    for (const match of source.matchAll(LETTER_SERIES_RE)) {
      const tokens = match[1].split(/\s*[,;\-–→]\s*|\s+/).filter(Boolean);
      const letters = tokens.filter((token) => /^[A-Za-z]$/.test(token));
      // Hindari kata biasa ("a b c"): minimal 4 token dan ada penanda placeholder atau seluruhnya huruf besar.
      const placeholders = tokens.filter((token) => PLACEHOLDER_RE.test(token));
      if (letters.length < MIN_TERMS || !placeholders.length) continue;
      if (!best || tokens.length > best.tokens.length) best = { tokens };
    }
    if (!best) return null;
    const first = best.tokens.findIndex((token) => PLACEHOLDER_RE.test(token));
    const toNumber = (token) => token.toUpperCase().charCodeAt(0) - 64;
    const trailing = best.tokens.slice(first).every((token) => PLACEHOLDER_RE.test(token));
    if (trailing) return { kind: "letter", terms: best.tokens.slice(0, first).map(toNumber), missingIndex: null };
    if (first < 2) return null;
    return { kind: "letter", prefix: best.tokens.slice(0, first).map(toNumber), suffix: best.tokens.slice(first + 1).map(toNumber), missingIndex: first };
  }

  function formatValue(value, kind) {
    if (kind === "letter") {
      const wrapped = ((Math.round(value) - 1) % 26 + 26) % 26;
      return String.fromCharCode(65 + wrapped);
    }
    return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(6)));
  }

  function optionNumber(text) {
    const match = String(text || "").normalize("NFKC").replace(/^\s*[A-Ea-e]\s*[.)]\s+/, "").match(/-?\d+(?:[.,]\d+)?/);
    if (!match) return null;
    const token = match[0];
    return parseNumber(token.replace(",", "."));
  }

  // Solver hanya untuk soal "suku berikutnya/suku yang hilang". Soal tentang suku ke-n, beda, rasio, jumlah,
  // banyak suku, atau nama barisan memakai deret yang sama tetapi menanyakan hal lain.
  const OTHER_QUESTION_RE = /\b(?:suku\s+(?:ke|tengah|pertama|terakhir)|ke-\d+|beda|selisih\s+barisan|rasio|jumlah|banyak(?:nya)?\s+suku|disebut|jenis|rumus|(?:adalah|merupakan)\s+(?:barisan|deret|bilangan|pola)|barisan\s+apa|pola\s+apa|sn\b|un\b)/i;
  const NEXT_TERM_RE = /(?:berikut|selanjut|lanjut|melengkapi|lengkapi|titik|isi|pengganti|hilang)/i;

  function solveQuestion(question) {
    if (!question || !question.text) return null;
    if (OTHER_QUESTION_RE.test(String(question.text))) return null;
    const extracted = extractNumericSeries(question.text) || extractLetterSeries(question.text);
    if (!extracted) return null;
    const hasMarker = /[?…]|\.{2,}|_{2,}/.test(String(question.text));
    if (!hasMarker && !NEXT_TERM_RE.test(String(question.text))) return null;
    let solved;
    if (extracted.missingIndex === null) {
      if (extracted.terms.length < MIN_TERMS) return null;
      solved = solveTerms(extracted.terms);
    } else {
      solved = solveInterior(extracted.prefix, extracted.suffix);
    }
    if (!solved) return null;
    const answerText = formatValue(solved.value, extracted.kind);
    // Keyakinan: makin banyak suku terverifikasi dan tanpa kandidat berbeda, makin tinggi.
    let confidence = 0.62 + Math.min(solved.verified, 4) * 0.08;
    if (solved.ambiguous) confidence -= 0.2;
    confidence = Math.max(0.4, Math.min(0.97, confidence));

    const result = { pattern: solved.pattern, value: solved.value, answerText, confidence: Number(confidence.toFixed(2)), ambiguous: Boolean(solved.ambiguous), kind: extracted.kind };
    const options = Array.isArray(question.options) ? question.options : [];
    if (options.length) {
      const hit = options.find((option) => {
        const raw = String(option.text || "").normalize("NFKC").replace(/^\s*[A-Ea-e]\s*[.)]\s+/, "").trim();
        if (extracted.kind === "letter") return raw.toUpperCase() === answerText;
        const number = optionNumber(raw);
        return number !== null && eq(number, solved.value);
      });
      if (!hit) return null;
      result.option = hit;
    }
    return result;
  }

  const exported = { solveQuestion, solveTerms, extractNumericSeries, extractLetterSeries };
  global.FormHelperSeries = exported;
  if (typeof module !== "undefined" && module.exports) module.exports = exported;
})(globalThis);
