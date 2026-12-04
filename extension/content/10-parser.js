"use strict";

/* Parser bersifat read-only terhadap DOM soal; pengisian input Google Forms hanya boleh dilakukan modul pengisian bila diaktifkan manual oleh pengguna. */
(function initParser(global) {
  const SELECTORS = {
    questionBlocks: '[role="listitem"]',
    heading: '[role="heading"]',
    radio: '[role="radio"]',
    checkbox: '[role="checkbox"]',
    listbox: '[role="listbox"]',
    option: '[role="option"]',
    grid: '[role="grid"], table',
    textInput: 'input[type="text"]',
    paragraph: "textarea",
    date: 'input[type="date"]',
    time: 'input[type="time"]',
    // Google Forms memecah waktu menjadi kolom Jam/Menit (aria-label "Hour"/"Minute" atau "Jam"/"Menit").
    timeParts: 'input[aria-label="Hour" i], input[aria-label="Jam" i]'
  };
  // Selaras dengan MAX_QUESTION_IMAGES di lib/constants.js (5 opsi bergambar + 1 gambar soal).
  const MAX_GOOGLE_IMAGES = 6;
  const OPTION_SELECTOR = '[role="radio"], [role="checkbox"], [role="option"]';
  const PLACEHOLDER_OPTION = /^(select|choose|pilih)(\b|$)/i;
  const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);

  function textOf(element) {
    if (!element) return "";
    const labelledBy = element.getAttribute("aria-labelledby");
    const labelledText = labelledBy && labelledBy.split(/\s+/).map((id) => element.ownerDocument.getElementById(id)?.textContent || "").join(" ");
    return global.FormHelperUtils.cleanText(element.getAttribute("aria-label") || element.getAttribute("data-value") || labelledText || element.textContent);
  }

  // Di Google Forms gambar opsi berada di <label> yang membungkus [role=radio]/[role=checkbox],
  // sebagai saudara dari elemen peran tersebut (bukan keturunannya). Pembungkus itu adalah "wadah opsi".
  function optionContainer(element) {
    return element.closest("label") || element;
  }

  function isOptionImage(img) {
    if (img.closest(OPTION_SELECTOR)) return true;
    const label = img.closest("label");
    return Boolean(label && label.querySelector(OPTION_SELECTOR));
  }

  function imageObject(img) {
    const src = img && (img.currentSrc || img.src);
    if (!src || src.startsWith("data:image/svg+xml")) return null;
    if (img.getAttribute("aria-hidden") === "true" || img.getAttribute("role") === "presentation") return null;
    const rect = img.getBoundingClientRect ? img.getBoundingClientRect() : { width: img.width, height: img.height };
    const width = rect.width || img.width || img.naturalWidth || 0;
    const height = rect.height || img.height || img.naturalHeight || 0;
    // Ukuran 0 berarti belum terukur (belum dimuat/disembunyikan), bukan ikon kecil; jangan dibuang.
    const measured = width > 0 || height > 0;
    const questionImage = img.closest(SELECTORS.heading);
    if (measured && width < 40 && height < 40 && !questionImage && !isOptionImage(img)) return null;
    const declaredType = (img.getAttribute("type") || "").toLowerCase();
    return { url: src, mimeType: IMAGE_TYPES.has(declaredType) ? declaredType : "image/jpeg", base64: null };
  }

  function imagesIn(element) {
    return [...element.querySelectorAll("img")]
      .filter((img) => !isOptionImage(img))
      .map(imageObject)
      .filter(Boolean)
      .filter((image) => !image.mimeType || IMAGE_TYPES.has(image.mimeType));
  }

  function optionFromElement(element, key) {
    const label = textOf(element) || textOf(element.parentElement);
    const image = [...optionContainer(element).querySelectorAll("img")].map(imageObject).find(Boolean) || null;
    return { key, text: label, image, isOther: /^(other|lainnya)(\b|$)/i.test(label) };
  }

  // Mengembalikan opsi beserta elemen DOM-nya (sejajar, setelah opsi kosong disaring) agar
  // modul pengisian memakai urutan yang sama persis dengan huruf kunci yang dikirim ke API.
  function buildOptionSet(elements) {
    const kept = [];
    const options = [];
    for (const element of elements) {
      const option = optionFromElement(element, "");
      if (!option.text && !option.image) continue;
      kept.push(element);
      options.push({ ...option, key: String.fromCharCode(65 + options.length) });
    }
    return { options, elements: kept };
  }

  function buildOptions(elements) {
    return buildOptionSet(elements).options;
  }

  function gridData(block, isCheckbox) {
    const table = block.querySelector(SELECTORS.grid);
    if (!table) return null;
    const rows = [...table.querySelectorAll("tr")];
    if (rows.length < 2) return null;
    const columns = [...rows[0].querySelectorAll("th, td")].slice(1).map(textOf).filter(Boolean);
    const questionRows = rows.slice(1).map((row) => textOf(row.querySelector("th, td"))).filter(Boolean);
    if (!questionRows.length || !columns.length) return null;
    const groups = [...block.querySelectorAll(isCheckbox ? SELECTORS.checkbox : SELECTORS.radio)];
    if (groups.length < questionRows.length) return null;
    return { rows: questionRows, columns };
  }

  function googleQuestionId(block) {
    const params = block.querySelector("[data-params]")?.getAttribute("data-params") || "";
    const match = params.match(/\[(\d{4,})\s*,/);
    return match ? `q_${match[1]}` : "";
  }

  function isPlaceholderOption(element) {
    // Google Forms: opsi pertama dropdown ("Choose"/"Pilih") bernilai kosong (data-value="").
    if (element.getAttribute("data-value") === "") return true;
    return PLACEHOLDER_OPTION.test(textOf(element));
  }

  // Menganalisis blok soal Google Forms. Mengembalikan { question, optionElements } dengan
  // optionElements sejajar dengan question.options (indeks ke-i = kunci huruf ke-i).
  function analyzeQuestion(block) {
    if (!block || !block.querySelector) return null;
    if (block.matches(".que")) {
      const question = parseHebatQuestion(block);
      return question ? { question, optionElements: [] } : null;
    }
    const heading = block.querySelector(SELECTORS.heading);
    const headingText = textOf(heading);
    const questionImages = imagesIn(block);
    const optionImages = [...block.querySelectorAll(`${SELECTORS.radio}, ${SELECTORS.checkbox}, ${SELECTORS.option}`)]
      .some((option) => [...optionContainer(option).querySelectorAll("img")].some((img) => imageObject(img)));
    if (!headingText && !questionImages.length && !optionImages) return null;
    const text = headingText || "Soal bergambar tanpa teks.";

    const radios = [...block.querySelectorAll(SELECTORS.radio)];
    const checkboxes = [...block.querySelectorAll(SELECTORS.checkbox)];
    const listbox = block.querySelector(SELECTORS.listbox);
    let type;
    let options = [];
    let optionElements = [];
    let scale = null;
    let rows = null;
    let columns = null;

    if (block.querySelector('input[type="file"]') || /upload file|unggah file/i.test(block.textContent)) {
      type = "unsupported_file_upload";
    } else if (radios.length > 1 && block.querySelector(SELECTORS.grid)) {
      type = "grid_mc";
      const grid = gridData(block, false);
      if (!grid) return null;
      ({ rows, columns } = grid);
    } else if (checkboxes.length > 1 && block.querySelector(SELECTORS.grid)) {
      type = "grid_checkbox";
      const grid = gridData(block, true);
      if (!grid) return null;
      ({ rows, columns } = grid);
    } else if (radios.length) {
      const labels = radios.map(textOf);
      const numbers = labels.map((value) => Number.parseInt(value, 10)).filter(Number.isFinite);
      if (numbers.length === radios.length && numbers.length > 1) {
        type = "linear_scale";
        scale = { min: Math.min(...numbers), max: Math.max(...numbers), minLabel: labels[0] === String(numbers[0]) ? "" : labels[0], maxLabel: labels.at(-1) === String(numbers.at(-1)) ? "" : labels.at(-1) };
      } else {
        type = "multiple_choice";
      }
      ({ options, elements: optionElements } = buildOptionSet(radios));
    } else if (checkboxes.length) {
      type = "checkbox";
      ({ options, elements: optionElements } = buildOptionSet(checkboxes));
    } else if (block.querySelector(SELECTORS.timeParts)) {
      type = "time";
    } else if (listbox) {
      type = "dropdown";
      ({ options, elements: optionElements } = buildOptionSet(
        [...block.querySelectorAll(SELECTORS.option)].filter((option) => !isPlaceholderOption(option))
      ));
    } else if (block.querySelector(SELECTORS.paragraph)) {
      type = "paragraph";
    } else if (block.querySelector(SELECTORS.date)) {
      type = "date";
    } else if (block.querySelector(SELECTORS.time)) {
      type = "time";
    } else if (block.querySelector(SELECTORS.textInput)) {
      type = "short_answer";
    } else {
      return null;
    }

    const images = questionImages.slice(0, MAX_GOOGLE_IMAGES);
    let imageBudget = MAX_GOOGLE_IMAGES - images.length;
    let imagesTruncated = questionImages.length > images.length;
    const limitedOptions = options.map((option) => {
      if (!option.image) return option;
      if (imageBudget > 0) {
        imageBudget -= 1;
        return option;
      }
      imagesTruncated = true;
      return { ...option, image: null };
    });

    return {
      question: {
        id: googleQuestionId(block),
        type,
        text,
        required: Boolean(block.querySelector('[aria-label*="required" i], [aria-label*="wajib" i]')),
        options: limitedOptions,
        scale,
        rows,
        columns,
        images,
        imagesTruncated
      },
      optionElements
    };
  }

  function parseQuestion(block) {
    const analyzed = analyzeQuestion(block);
    return analyzed ? analyzed.question : null;
  }

  function moodleInputLabel(input) {
    return input.labels?.[0]
      || (input.id && [...input.ownerDocument.querySelectorAll("label[for]")].find((label) => label.htmlFor === input.id))
      || input.closest(".r0, .r1, .answer div")
      || input.parentElement;
  }

  function moodleOption(input, index) {
    const label = moodleInputLabel(input);
    if (!label) return null;
    const labelText = label.querySelector('[data-region="answer-label"]') || label;
    const image = label.querySelector("img");
    const imgUrl = image ? (image.currentSrc || image.src || image.getAttribute("data-src") || "") : "";
    const optionImage = imgUrl ? { url: imgUrl, mimeType: "image/jpeg", base64: null } : null;
    const text = global.FormHelperUtils.cleanText(labelText.textContent);
    return { key: String.fromCharCode(65 + index), text, image: optionImage, isOther: false };
  }

  function parseHebatQuestion(block) {
    const qtext = block.querySelector(".qtext");
    if (!qtext) return null;
    const text = global.FormHelperUtils.cleanText(qtext.textContent) || "Soal bergambar tanpa teks.";
    const questionImages = [...qtext.querySelectorAll("img")].map((img) => ({
      url: img.currentSrc || img.src || img.getAttribute("data-src") || "",
      mimeType: "image/jpeg",
      base64: null
    })).filter((image) => image.url).slice(0, 4);
    const allQuestionImages = qtext.querySelectorAll("img").length;
    const radioInputs = [...block.querySelectorAll('.answer input[type="radio"]')];
    const checkboxInputs = [...block.querySelectorAll('.answer input[type="checkbox"]')];
    let type;
    let options = [];
    let scale = null;
    if (checkboxInputs.length) {
      type = "checkbox";
      options = checkboxInputs.map(moodleOption).filter((option) => option && (option.text || option.image));
    } else if (radioInputs.length) {
      type = "multiple_choice";
      options = radioInputs.map(moodleOption).filter((option) => option && (option.text || option.image));
    } else if (block.querySelector(".answer select")) {
      type = "dropdown";
      const select = block.querySelector(".answer select");
      options = [...select.options].filter((option) => option.value !== "").map((option, index) => ({
        key: String.fromCharCode(65 + index), text: global.FormHelperUtils.cleanText(option.textContent), image: null, isOther: false
      }));
    } else if (block.querySelector(".answer textarea, .answer [contenteditable=\"true\"], .answer .editor_atto_content, .answer .qtype_essay_response")
      || block.classList.contains("essay")
      || block.querySelector(".qtype_essay_response")) {
      type = "paragraph";
    } else if (block.querySelector('.answer input[type="text"], .answer input[type="number"]')) {
      type = "short_answer";
    } else {
      return null;
    }
    if (["multiple_choice", "checkbox", "dropdown"].includes(type) && !options.length) return null;
    const optionImages = options.filter((option) => option.image).length;
    const allowedQuestionImages = questionImages.slice(0, 4);
    const optionBudget = Math.max(0, 4 - allowedQuestionImages.length);
    let usedOptionImages = 0;
    options = options.map((option) => {
      if (!option.image) return option;
      if (usedOptionImages++ < optionBudget) return option;
      return { ...option, image: null };
    });
    return {
      id: block.id || "",
      type,
      text,
      required: block.classList.contains("required") || Boolean(block.querySelector('[aria-required="true"]')),
      options,
      scale,
      rows: null,
      columns: null,
      images: allowedQuestionImages,
      imagesTruncated: allQuestionImages > allowedQuestionImages.length || optionImages > optionBudget
    };
  }

  function encodeCanvasWithBudget(img, maxBytes) {
    const naturalW = img.naturalWidth || img.width || 0;
    const naturalH = img.naturalHeight || img.height || 0;
    if (naturalW <= 1 && naturalH <= 1) return null;
    const edges = [1800, 1280, 900];
    for (const maxEdge of edges) {
      const ratio = Math.min(1, maxEdge / Math.max(naturalW, naturalH));
      const drawW = Math.max(1, Math.round(naturalW * ratio));
      const drawH = Math.max(1, Math.round(naturalH * ratio));
      const canvasW = Math.max(16, drawW);
      const canvasH = Math.max(16, drawH);
      const canvas = document.createElement("canvas");
      canvas.width = canvasW;
      canvas.height = canvasH;
      const context = canvas.getContext("2d", { alpha: false });
      if (!context) return null;
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, canvasW, canvasH);
      context.drawImage(img, 0, 0, drawW, drawH);

      const pngUrl = canvas.toDataURL("image/png");
      const pngBase64 = pngUrl.split(",")[1] || "";
      if (pngBase64 && pngBase64.length <= Math.min(550_000, maxBytes)) {
        return { mimeType: "image/png", base64: pngBase64, url: null };
      }
      for (const quality of [0.92, 0.78, 0.62]) {
        const jpgUrl = canvas.toDataURL("image/jpeg", quality);
        const jpgBase64 = jpgUrl.split(",")[1] || "";
        if (jpgBase64 && jpgBase64.length <= maxBytes) {
          return { mimeType: "image/jpeg", base64: jpgBase64, url: null };
        }
      }
    }
    return null;
  }

  function captureRenderedImage(img, maxBytes = 1_400_000) {
    if (!img || !img.complete || !img.naturalWidth || !img.naturalHeight) return null;
    try {
      const rawSrc = img.currentSrc || img.src || "";
      const sourceUrl = new URL(rawSrc, location.href);
      const isInlineOrSameOrigin = sourceUrl.origin === location.origin
        || sourceUrl.protocol === "data:"
        || sourceUrl.protocol === "blob:";
      if (!isInlineOrSameOrigin) return null;
      return encodeCanvasWithBudget(img, maxBytes);
    } catch {
      return null;
    }
  }

  async function waitForImageReady(img, timeoutMs = 3000) {
    if (!img) return;
    if (img.complete && img.naturalWidth > 0) return;
    if (typeof img.decode === "function") {
      try {
        await Promise.race([img.decode(), new Promise((resolve) => setTimeout(resolve, timeoutMs))]);
        if (img.naturalWidth > 0) return;
      } catch {
        // Fallback to load event below
      }
    }
    if (img.complete) return;
    await new Promise((resolve) => {
      const done = () => {
        img.removeEventListener("load", done);
        img.removeEventListener("error", done);
        resolve();
      };
      img.addEventListener("load", done, { once: true });
      img.addEventListener("error", done, { once: true });
      setTimeout(done, timeoutMs);
    });
  }

  function bytesToBase64(bytes) {
    let binary = "";
    const chunkSize = 0x8000;
    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
    }
    return btoa(binary);
  }

  function sniffImageMime(bytes) {
    if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
    if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
    if (bytes.length >= 6 && String.fromCharCode(...bytes.subarray(0, 3)) === "GIF") return "image/gif";
    if (bytes.length >= 12 && String.fromCharCode(...bytes.subarray(0, 4)) === "RIFF" && String.fromCharCode(...bytes.subarray(8, 12)) === "WEBP") return "image/webp";
    return "";
  }

  async function fetchImageFallback(img, maxBytes) {
    const rawSrc = img?.currentSrc || img?.src || img?.getAttribute?.("data-src") || "";
    if (!rawSrc) return null;
    let parsedUrl;
    try { parsedUrl = new URL(rawSrc, location.href); } catch { return null; }
    const sameOrigin = parsedUrl.origin === location.origin || parsedUrl.protocol === "data:" || parsedUrl.protocol === "blob:";
    // CDN gambar Google mengizinkan origin docs.google.com lewat CORS, jadi gambar form yang di-host di sana
    // dapat dibaca langsung dari halaman tanpa izin host tambahan. Tidak berlaku untuk HEBAT.
    const googleCdn = location.hostname === "docs.google.com"
      && /(^|\.)(googleusercontent\.com|ggpht\.com|gstatic\.com)$/i.test(parsedUrl.hostname);
    if ((sameOrigin || googleCdn) && typeof fetch === "function") {
      try {
        const res = await fetch(parsedUrl.href, { credentials: googleCdn ? "omit" : "include" });
        if (res.ok) {
          const blob = await res.blob();
          if (typeof createImageBitmap === "function" && typeof document !== "undefined") {
            try {
              const bitmap = await createImageBitmap(blob);
              const pseudoImg = { naturalWidth: bitmap.width, naturalHeight: bitmap.height, width: bitmap.width, height: bitmap.height };
              const canvas = document.createElement("canvas");
              const ratio = Math.min(1, 1600 / Math.max(bitmap.width || 1, bitmap.height || 1));
              canvas.width = Math.max(16, Math.round(bitmap.width * ratio));
              canvas.height = Math.max(16, Math.round(bitmap.height * ratio));
              const ctx = canvas.getContext("2d", { alpha: false });
              if (ctx) {
                ctx.fillStyle = "#ffffff";
                ctx.fillRect(0, 0, canvas.width, canvas.height);
                ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
                bitmap.close?.();
                const jpgUrl = canvas.toDataURL("image/jpeg", 0.88);
                const base64 = jpgUrl.split(",")[1] || "";
                if (base64 && base64.length <= maxBytes) return { mimeType: "image/jpeg", base64, url: null };
              }
              void pseudoImg;
            } catch {
              // Fall back to raw bytes
            }
          }
          const bytes = new Uint8Array(await blob.arrayBuffer());
          const mimeType = sniffImageMime(bytes) || (IMAGE_TYPES.has(blob.type) ? blob.type : "");
          if (mimeType && bytes.length > 0 && bytes.length <= 2 * 1024 * 1024) {
            const base64 = bytesToBase64(bytes);
            if (base64.length <= maxBytes) return { mimeType, base64, url: null };
          }
          const isSvg = blob.type === "image/svg+xml" || parsedUrl.pathname.toLowerCase().endsWith(".svg");
          if (isSvg && typeof Image === "function" && typeof URL.createObjectURL === "function") {
            const objUrl = URL.createObjectURL(blob);
            try {
              const svgImg = new Image();
              await new Promise((resolve) => {
                svgImg.onload = resolve;
                svgImg.onerror = resolve;
                svgImg.src = objUrl;
              });
              const captured = encodeCanvasWithBudget(svgImg, maxBytes);
              if (captured) return captured;
            } finally {
              URL.revokeObjectURL(objUrl);
            }
          }
        }
      } catch {
        // Fall through
      }
    }
    if (parsedUrl.protocol === "https:" && parsedUrl.origin !== location.origin) {
      return { mimeType: "image/jpeg", base64: null, url: parsedUrl.href };
    }
    return null;
  }

  function prepareHebatQuestion(block, question) {
    const prepared = { ...question, images: [], options: question.options.map((option) => ({ ...option, image: null })) };
    const qtextImages = [...block.querySelector(".qtext").querySelectorAll("img")];
    let truncated = question.imagesTruncated;
    let totalImageBytes = 0;
    const maxTotalBase64 = 1_800_000;
    for (const img of qtextImages.slice(0, question.images.length)) {
      const remaining = Math.max(200_000, maxTotalBase64 - totalImageBytes);
      const captured = captureRenderedImage(img, remaining);
      if (captured && totalImageBytes + captured.base64.length <= maxTotalBase64) {
        prepared.images.push(captured);
        totalImageBytes += captured.base64.length;
      } else truncated = true;
    }
    const inputImages = [...block.querySelectorAll('.answer input[type="radio"], .answer input[type="checkbox"]')]
      .map((input) => {
        const label = moodleInputLabel(input);
        return label?.querySelector("img") || null;
      });
    prepared.options = question.options.map((option) => {
      if (!option.image) return option;
      const optionIndex = option.key.charCodeAt(0) - 65;
      const img = inputImages[optionIndex];
      const remaining = Math.max(200_000, maxTotalBase64 - totalImageBytes);
      const captured = captureRenderedImage(img, remaining);
      if (!captured || totalImageBytes + captured.base64.length > maxTotalBase64) { truncated = true; return { ...option, image: null }; }
      totalImageBytes += captured.base64.length;
      return { ...option, image: captured };
    });
    prepared.imagesTruncated = truncated;
    return prepared;
  }

  async function prepareHebatQuestionAsync(block, question) {
    const prepared = { ...question, images: [], options: question.options.map((option) => ({ ...option, image: null })) };
    const qtextImages = [...block.querySelector(".qtext").querySelectorAll("img")];
    let truncated = question.imagesTruncated;
    let totalImageBytes = 0;
    const maxTotalBase64 = 1_800_000;
    for (const img of qtextImages.slice(0, question.images.length)) {
      await waitForImageReady(img);
      const remaining = Math.max(200_000, maxTotalBase64 - totalImageBytes);
      let captured = captureRenderedImage(img, remaining);
      if (!captured) captured = await fetchImageFallback(img, remaining);
      if (captured && (!captured.base64 || totalImageBytes + captured.base64.length <= maxTotalBase64)) {
        prepared.images.push(captured);
        if (captured.base64) totalImageBytes += captured.base64.length;
      } else {
        truncated = true;
      }
    }
    const inputImages = [...block.querySelectorAll('.answer input[type="radio"], .answer input[type="checkbox"]')]
      .map((input) => {
        const label = moodleInputLabel(input);
        return label?.querySelector("img") || null;
      });
    prepared.options = [];
    for (const option of question.options) {
      if (!option.image) {
        prepared.options.push(option);
        continue;
      }
      const optionIndex = option.key.charCodeAt(0) - 65;
      const img = inputImages[optionIndex];
      await waitForImageReady(img);
      const remaining = Math.max(200_000, maxTotalBase64 - totalImageBytes);
      let captured = captureRenderedImage(img, remaining);
      if (!captured) captured = await fetchImageFallback(img, remaining);
      if (!captured || (captured.base64 && totalImageBytes + captured.base64.length > maxTotalBase64)) {
        truncated = true;
        prepared.options.push({ ...option, image: null });
        continue;
      }
      if (captured.base64) totalImageBytes += captured.base64.length;
      prepared.options.push({ ...option, image: captured });
    }
    prepared.imagesTruncated = truncated;
    return prepared;
  }

  function parseInlineDataImage(url) {
    const match = String(url || "").match(/^data:(image\/(?:png|jpeg|gif|webp));base64,([A-Za-z0-9+/=]+)$/i);
    if (!match || match[2].length > 1_400_000) return null;
    return { mimeType: match[1].toLowerCase(), base64: match[2], url: null };
  }

  const GOOGLE_IMAGE_TOTAL_BUDGET = 1_800_000;
  const GOOGLE_IMAGE_MIN_REMAINING = 150_000;

  function findRenderedImage(block, url) {
    return [...block.querySelectorAll("img")].find((el) => (el.currentSrc || el.src) === url) || null;
  }

  // Urutan: (1) data/blob -> base64 langsung; (2) salin elemen <img> yang sudah dimuat lewat canvas
  // atau fetch same-origin (gambar Google Forms berasal dari docs.google.com, jadi tidak men-taint canvas);
  // (3) bila gagal, biarkan URL agar diambil background lalu server. Mengembalikan null hanya untuk data/blob yang tak terbaca.
  async function resolveGoogleImage(block, image, budget) {
    if (!image || image.base64 || !image.url) return image;
    const isInline = /^(?:data|blob):/i.test(image.url);
    if (isInline) {
      const inline = parseInlineDataImage(image.url);
      if (inline) return inline;
    }
    const remaining = GOOGLE_IMAGE_TOTAL_BUDGET - budget.used;
    if (remaining >= GOOGLE_IMAGE_MIN_REMAINING) {
      const img = findRenderedImage(block, image.url);
      if (img) {
        await waitForImageReady(img);
        const captured = captureRenderedImage(img, remaining) || await fetchImageFallback(img, remaining);
        if (captured && captured.base64 && budget.used + captured.base64.length <= GOOGLE_IMAGE_TOTAL_BUDGET) {
          budget.used += captured.base64.length;
          return captured;
        }
      }
    }
    return isInline ? null : image;
  }

  async function prepareGoogleQuestionAsync(block, question) {
    let truncated = question.imagesTruncated;
    const budget = { used: 0 };
    const images = [];
    for (const img of question.images || []) {
      const resolved = await resolveGoogleImage(block, img, budget);
      if (resolved) images.push(resolved);
      else truncated = true;
    }
    const options = [];
    for (const option of question.options || []) {
      if (!option.image) {
        options.push(option);
        continue;
      }
      const resolved = await resolveGoogleImage(block, option.image, budget);
      if (!resolved) truncated = true;
      options.push({ ...option, image: resolved });
    }
    return { ...question, images, options, imagesTruncated: truncated };
  }

  function getQuestionBlocks(platform = "google") {
    return [...document.querySelectorAll(platform === "hebat" ? "#responseform .que" : SELECTORS.questionBlocks)];
  }

  global.FormHelperParser = {
    SELECTORS,
    parseQuestion,
    analyzeQuestion,
    getQuestionBlocks,
    prepareHebatQuestion,
    prepareHebatQuestionAsync,
    prepareGoogleQuestionAsync
  };
})(globalThis);
