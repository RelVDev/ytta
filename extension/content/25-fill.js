"use strict";

/*
 * Pengisian langsung jawaban saran ke Google Forms dan HEBAT (Moodle).
 *
 * Aturan (MASTER-PLAN §0 dan §9.2):
 * - Hanya dipanggil dari 30-main.js setelah pengguna MENGAKTIFKAN mode secara manual (default mati):
 *   "Isi langsung" (`directFill`) untuk Google Forms dan "Langsung Jawab" (`hebatDirectAnswer`) untuk HEBAT.
 * - Blok `.que` hanya diisi di host kuis HEBAT; blok Google hanya di Google Forms.
 * - Hanya mengisi kontrol soal yang diminta. Tidak menekan Berikutnya/Kembali/Kirim/Finish attempt dan tidak
 *   memanipulasi navigasi atau pengiriman form.
 * - Tidak ada penyamaran/anti-deteksi: aksi berjalan secara terbuka dan hasilnya terlihat di soal.
 */
(function initFill(global) {
  const SUPPORTED_TYPES = new Set([
    "multiple_choice", "checkbox", "dropdown", "short_answer", "paragraph",
    "linear_scale", "grid_mc", "grid_checkbox", "date", "time"
  ]);
  const MONTHS = {
    januari: 1, january: 1, jan: 1, februari: 2, february: 2, feb: 2, maret: 3, march: 3, mar: 3,
    april: 4, apr: 4, mei: 5, may: 5, juni: 6, june: 6, jun: 6, juli: 7, july: 7, jul: 7,
    agustus: 8, august: 8, agu: 8, aug: 8, september: 9, sep: 9, sept: 9, oktober: 10, october: 10, okt: 10, oct: 10,
    november: 11, nov: 11, desember: 12, december: 12, des: 12, dec: 12
  };

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  function isGoogleForms() {
    return location.hostname === "docs.google.com" && location.pathname.includes("/forms/");
  }

  function norm(value) {
    return String(value || "").normalize("NFKC").replace(/\s+/g, " ").trim().toLocaleLowerCase();
  }

  function labelOf(element) {
    return norm(element.getAttribute("aria-label") || element.getAttribute("data-value") || element.textContent);
  }

  function isChecked(element) {
    return element.getAttribute("aria-checked") === "true";
  }

  // Satu klik biasa sudah cukup untuk radio/kotak centang/opsi Google Forms. Jangan kirim rangkaian
  // pointer/mouse tambahan: dropdown Google membuka lalu menutup lagi bila menerima mousedown + click.
  function press(element) {
    element.click();
  }

  async function settle(check, attempts = 8, delay = 60) {
    for (let index = 0; index < attempts; index += 1) {
      if (check()) return true;
      await sleep(delay);
    }
    return check();
  }

  // Google Forms membuka dropdown saat opsi di dalamnya diklik (klik pada elemen listbox itu sendiri tidak
  // membukanya) dan MEMBUAT ULANG elemen opsi saat daftar terbuka/tertutup, sehingga referensi lama usang.
  // Karena itu opsi dicari ulang (berdasarkan data-value atau teks) setelah daftar terbuka.
  async function openListbox(listbox) {
    const isOpen = () => listbox.getAttribute("aria-expanded") === "true";
    if (isOpen()) return true;
    const opener = listbox.querySelector('[role="option"][aria-selected="true"]') || listbox.querySelector('[role="option"]');
    press(opener || listbox);
    return settle(isOpen, 8, 60);
  }

  async function chooseListboxOption(listbox, target) {
    const wantedValue = target.getAttribute("data-value");
    const wantedLabel = labelOf(target);
    const find = () => [...listbox.querySelectorAll('[role="option"]')].find((option) => (
      wantedValue ? option.getAttribute("data-value") === wantedValue : labelOf(option) === wantedLabel
    )) || null;
    const isSelected = () => find()?.getAttribute("aria-selected") === "true";
    if (isSelected()) return true;
    for (let attempt = 0; attempt < 2 && !isSelected(); attempt += 1) {
      await openListbox(listbox);
      const current = find();
      if (current) press(current);
      await settle(isSelected, 10, 80);
    }
    const chosen = isSelected();
    // Tutup daftar bila Google belum menutupnya sendiri.
    if (chosen && listbox.getAttribute("aria-expanded") === "true") {
      const current = find();
      if (current) press(current);
    }
    return chosen;
  }

  // Mengatur kotak/radio ke keadaan yang diinginkan. Mengembalikan true bila terverifikasi lewat aria-checked.
  async function setChoice(element, wanted) {
    if (isChecked(element) === wanted) return true;
    press(element);
    return settle(() => isChecked(element) === wanted);
  }

  function setTextValue(input, value) {
    const view = input.ownerDocument.defaultView || global;
    input.focus({ preventScroll: true });
    input.value = value;
    input.dispatchEvent(new view.Event("input", { bubbles: true }));
    input.dispatchEvent(new view.Event("change", { bubbles: true }));
    input.blur();
    return input.value === value;
  }

  function result(ok, message, extra = {}) {
    return { ok, message, ...extra };
  }

  function optionIndex(key) {
    return typeof key === "string" && key.length === 1 ? key.charCodeAt(0) - 65 : -1;
  }

  async function fillChoice(question, optionElements, answer) {
    const keys = Array.isArray(answer.keys) ? answer.keys : [];
    const texts = Array.isArray(answer.texts) ? answer.texts : [];
    let wantedIndexes;
    if (question.type === "linear_scale") {
      const wantedText = norm(texts[0]);
      const found = optionElements.findIndex((element) => labelOf(element) === wantedText);
      wantedIndexes = found >= 0 ? [found] : [];
    } else {
      wantedIndexes = keys.map(optionIndex).filter((index) => index >= 0 && index < optionElements.length);
    }
    if (!wantedIndexes.length) return result(false, "Pilihan jawaban tidak ditemukan di form.");

    const skippedOther = wantedIndexes.filter((index) => question.options[index]?.isOther);
    wantedIndexes = wantedIndexes.filter((index) => !question.options[index]?.isOther);
    if (!wantedIndexes.length) return result(false, "Opsi \"Lainnya\" perlu diisi manual.", { skippedOther: true });

    if (question.type === "checkbox") {
      let verified = true;
      for (let index = 0; index < optionElements.length; index += 1) {
        if (question.options[index]?.isOther) continue;
        const ok = await setChoice(optionElements[index], wantedIndexes.includes(index));
        verified = verified && ok;
      }
      if (!verified) return result(false, "Sebagian kotak centang gagal diisi.");
      return result(true, skippedOther.length ? "Terisi; opsi \"Lainnya\" dilewati." : "Terisi ke form.");
    }
    const ok = await setChoice(optionElements[wantedIndexes[0]], true);
    return ok ? result(true, "Terisi ke form.") : result(false, "Pilihan gagal diisi.");
  }

  async function fillDropdown(block, question, optionElements, answer) {
    const index = optionIndex((answer.keys || [])[0]);
    const target = optionElements[index];
    if (!target) return result(false, "Pilihan dropdown tidak ditemukan di form.");
    if (question.options[index]?.isOther) return result(false, "Opsi \"Lainnya\" perlu diisi manual.");
    const listbox = block.querySelector('[role="listbox"]');
    if (!listbox) return result(false, "Dropdown tidak ditemukan.");
    return await chooseListboxOption(listbox, target)
      ? result(true, "Terisi ke form.")
      : result(false, "Dropdown gagal diisi.");
  }

  function pickDate(text) {
    const value = String(text || "").trim();
    let match = value.match(/\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b/);
    let year;
    let month;
    let day;
    if (match) {
      [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
    } else if ((match = value.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})\b/))) {
      [day, month, year] = [Number(match[1]), Number(match[2]), Number(match[3])];
    } else if ((match = value.match(/\b(\d{1,2})\s+([A-Za-z]+)\.?,?\s+(\d{4})\b/))) {
      [day, month, year] = [Number(match[1]), MONTHS[match[2].toLowerCase()], Number(match[3])];
    } else if ((match = value.match(/\b([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})\b/))) {
      [month, day, year] = [MONTHS[match[1].toLowerCase()], Number(match[2]), Number(match[3])];
    }
    if (!year || !month || !day || month > 12 || day > 31) return null;
    const probe = new Date(Date.UTC(year, month - 1, day));
    if (probe.getUTCMonth() !== month - 1) return null;
    return { year, month, day, iso: `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}` };
  }

  function pickTime(text) {
    const match = String(text || "").trim().match(/(\d{1,2})\s*[:.]\s*(\d{2})(?:\s*[:.]\s*(\d{2}))?\s*([AaPp]\.?[Mm]\.?)?/);
    if (!match) return null;
    let hour = Number(match[1]);
    const minute = Number(match[2]);
    const second = match[3] ? Number(match[3]) : 0;
    const meridiem = match[4] ? match[4].replace(/\./g, "").toLowerCase() : "";
    if (meridiem === "pm" && hour < 12) hour += 12;
    if (meridiem === "am" && hour === 12) hour = 0;
    if (hour > 23 || minute > 59 || second > 59) return null;
    return { hour, minute, second };
  }

  async function fillDate(block, answer) {
    const input = block.querySelector('input[type="date"]');
    const date = pickDate((answer.texts || [])[0] || answer.display);
    if (!input) return result(false, "Kolom tanggal tidak ditemukan.");
    if (!date) return result(false, "Format tanggal jawaban tidak dikenali.");
    return setTextValue(input, date.iso) ? result(true, "Terisi ke form.") : result(false, "Tanggal gagal diisi.");
  }

  async function fillTime(block, answer) {
    const time = pickTime((answer.texts || [])[0] || answer.display);
    if (!time) return result(false, "Format waktu jawaban tidak dikenali.");
    const native = block.querySelector('input[type="time"]');
    if (native) {
      const value = `${String(time.hour).padStart(2, "0")}:${String(time.minute).padStart(2, "0")}`;
      return setTextValue(native, value) ? result(true, "Terisi ke form.") : result(false, "Waktu gagal diisi.");
    }
    const hourInput = block.querySelector('input[aria-label="Hour" i], input[aria-label="Jam" i]');
    const minuteInput = block.querySelector('input[aria-label="Minute" i], input[aria-label="Menit" i]');
    if (!hourInput || !minuteInput) return result(false, "Kolom waktu tidak ditemukan.");
    const listbox = block.querySelector('[role="listbox"]');
    const meridiemOptions = listbox ? [...listbox.querySelectorAll('[role="option"]')] : [];
    const twelveHour = meridiemOptions.some((option) => /^(am|pm)$/i.test(labelOf(option)));
    const shownHour = twelveHour ? (time.hour % 12 || 12) : time.hour;
    let ok = setTextValue(hourInput, String(shownHour).padStart(2, "0"));
    ok = setTextValue(minuteInput, String(time.minute).padStart(2, "0")) && ok;
    const secondInput = block.querySelector('input[aria-label="Second" i], input[aria-label="Detik" i]');
    if (secondInput) ok = setTextValue(secondInput, String(time.second).padStart(2, "0")) && ok;
    if (twelveHour) {
      const want = time.hour >= 12 ? "pm" : "am";
      const target = meridiemOptions.find((option) => labelOf(option) === want);
      if (target) ok = (await chooseListboxOption(listbox, target)) && ok;
    }
    return ok ? result(true, "Terisi ke form.") : result(false, "Waktu gagal diisi.");
  }

  // Kisi: setiap kontrol dicocokkan ke (baris, kolom). Mendukung dua pola yang dikenal:
  // aria-label "<Kolom>, response for <Baris>" atau pengelompokan per baris (tr / [role=radiogroup|group|row]).
  function gridControls(block, selector) {
    return [...block.querySelectorAll(selector)];
  }

  function rowGroupOf(control) {
    return control.closest('tr, [role="row"], [role="radiogroup"], [role="group"]');
  }

  function rowLabelOf(group) {
    if (!group) return "";
    const aria = group.getAttribute("aria-label");
    if (aria) return norm(aria);
    const labelled = group.getAttribute("aria-labelledby");
    if (labelled) {
      const text = labelled.split(/\s+/).map((id) => group.ownerDocument.getElementById(id)?.textContent || "").join(" ");
      if (norm(text)) return norm(text);
    }
    const header = group.querySelector('th, [role="rowheader"]');
    return header ? norm(header.textContent) : "";
  }

  function matchGridControl(controls, rowText, columnText, rowIndex, columnIndex, rowCount, columnCount) {
    const row = norm(rowText);
    const column = norm(columnText);
    const byLabel = controls.find((control) => {
      const label = labelOf(control);
      return label.includes(column) && label.includes(row);
    });
    if (byLabel) return byLabel;
    const byGroup = controls.find((control) => {
      const group = rowLabelOf(rowGroupOf(control));
      const own = labelOf(control);
      return group && (group === row || group.includes(row)) && (own === column || own.startsWith(column));
    });
    if (byGroup) return byGroup;
    // Cadangan terakhir: bentuk kisi teratur (baris × kolom) dipetakan berdasarkan indeks.
    if (controls.length === rowCount * columnCount) return controls[rowIndex * columnCount + columnIndex] || null;
    return null;
  }

  async function fillGrid(block, question, answer) {
    const isCheckbox = question.type === "grid_checkbox";
    const controls = gridControls(block, isCheckbox ? '[role="checkbox"]' : '[role="radio"]');
    const wanted = Array.isArray(answer.rows) ? answer.rows : [];
    if (!wanted.length) return result(false, "Jawaban kisi kosong.");
    let done = 0;
    let missing = 0;
    for (const entry of wanted) {
      const rowIndex = question.rows.indexOf(entry.row);
      const picks = new Set(entry.picks || []);
      for (let columnIndex = 0; columnIndex < question.columns.length; columnIndex += 1) {
        const column = question.columns[columnIndex];
        const control = matchGridControl(controls, entry.row, column, rowIndex, columnIndex, question.rows.length, question.columns.length);
        if (!control) { if (picks.has(column)) missing += 1; continue; }
        if (!isCheckbox && !picks.has(column)) continue;
        const ok = await setChoice(control, picks.has(column));
        if (picks.has(column)) { if (ok) done += 1; else missing += 1; }
      }
    }
    if (done && !missing) return result(true, "Terisi ke form.");
    if (done) return result(false, "Sebagian baris kisi terisi.", { partial: true });
    return result(false, "Kisi gagal diisi.");
  }

  // Elemen tempat label kecil (keyakinan/DB) ditaruh setelah pengisian berhasil: baris opsi yang terpilih,
  // dropdown, atau kolom isian. Mengembalikan null bila tidak ditemukan (pemanggil memakai cadangan).
  function findAnchor(block, question) {
    const checkedSelector = '[role="radio"][aria-checked="true"], [role="checkbox"][aria-checked="true"]';
    switch (question.type) {
      case "multiple_choice":
      case "checkbox":
      case "linear_scale":
      case "grid_mc":
      case "grid_checkbox": {
        const chosen = block.querySelector(checkedSelector);
        if (!chosen) return null;
        return question.type.startsWith("grid") ? chosen : (chosen.closest("label") || chosen);
      }
      case "dropdown": {
        // Google membuat ulang isi kontainer dropdown setelah memilih; sisipan tepat di samping listbox ikut terhapus.
        // Pembungkus luarnya stabil, jadi label ditaruh sebagai saudara pembungkus itu.
        const listbox = block.querySelector('[role="listbox"]');
        return listbox ? (listbox.parentElement || listbox) : null;
      }
      default:
        return block.querySelector('textarea, input:not([type="hidden"])');
    }
  }

  // ---------------- HEBAT / Moodle ("Langsung Jawab") ----------------
  // Input Moodle adalah elemen form asli. Radio/checkbox diubah dengan click() supaya event bawaan (change,
  // autosave kuis, tautan "Clear my choice") berjalan seperti klik pengguna; select/teks memakai value + event.
  // Tidak pernah menekan Next/Finish attempt dan tidak mengirim processattempt.php.
  const HEBAT_SUPPORTED_TYPES = new Set(["multiple_choice", "checkbox", "dropdown", "short_answer", "paragraph"]);

  function isHebatQuiz() {
    return location.hostname === "hebat.elearning.unair.ac.id" && /^\/mod\/quiz\//.test(location.pathname);
  }

  function isLocked(input) {
    return !input || input.disabled || input.readOnly;
  }

  async function setNativeChoice(input, wanted) {
    if (input.checked === wanted) return true;
    if (isLocked(input)) return false;
    input.click();
    if (input.checked !== wanted) {
      // Cadangan bila halaman mencegat klik: atur langsung lalu kabarkan perubahan seperti input pengguna.
      const view = input.ownerDocument.defaultView || global;
      input.checked = wanted;
      input.dispatchEvent(new view.Event("input", { bubbles: true }));
      input.dispatchEvent(new view.Event("change", { bubbles: true }));
    }
    return input.checked === wanted;
  }

  function escapeHtml(text) {
    return String(text).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
  }

  function splitParagraphs(text) {
    return String(text).split(/\n{2,}/).map((part) => part.trim()).filter(Boolean);
  }

  function paragraphsHtml(text) {
    return splitParagraphs(text).map((part) => `<p>${escapeHtml(part).replace(/\n/g, "<br>")}</p>`).join("");
  }

  // Mengganti isi editor dengan paragraf <p> yang dibangun lewat DOM (tanpa innerHTML).
  function replaceWithParagraphs(container, text) {
    const doc = container.ownerDocument;
    while (container.firstChild) container.firstChild.remove();
    for (const part of splitParagraphs(text)) {
      const paragraph = doc.createElement("p");
      part.split("\n").forEach((line, index) => {
        if (index) paragraph.append(doc.createElement("br"));
        paragraph.append(doc.createTextNode(line));
      });
      container.append(paragraph);
    }
  }

  // Essay Moodle: textarea biasa, editor Atto (div contenteditable) atau TinyMCE (iframe same-origin).
  // Editor menyalin isinya ke textarea saat disimpan, jadi isi editor DAN textarea diperbarui.
  function fillHebatEssay(block, value) {
    const textarea = block.querySelector(".answer textarea, .qtype_essay_response textarea, textarea");
    const html = paragraphsHtml(value);
    let written = false;
    const iframe = block.querySelector(".answer iframe, .tox-edit-area iframe");
    if (iframe) {
      try {
        const body = iframe.contentDocument && iframe.contentDocument.body;
        if (body && body.isContentEditable !== false) {
          replaceWithParagraphs(body, value);
          const view = iframe.contentWindow || global;
          body.dispatchEvent(new view.Event("input", { bubbles: true }));
          written = Boolean(body.textContent.trim());
        }
      } catch { /* iframe lintas-origin: lewati */ }
    }
    const editable = block.querySelector('.answer [contenteditable="true"], .editor_atto_content');
    if (editable) {
      replaceWithParagraphs(editable, value);
      const view = editable.ownerDocument.defaultView || global;
      editable.dispatchEvent(new view.Event("input", { bubbles: true }));
      editable.dispatchEvent(new view.Event("change", { bubbles: true }));
      written = written || Boolean(editable.textContent.trim());
    }
    if (textarea && !isLocked(textarea)) {
      // Editor HTML (Atto/TinyMCE) menyimpan HTML di textarea; textarea biasa menyimpan teks polos.
      const richEditor = Boolean(iframe || editable);
      written = setTextValue(textarea, richEditor ? html : value) || written;
    }
    return written;
  }

  function numericAnswer(value) {
    const match = String(value).replace(/\s/g, "").match(/[-+]?\d+(?:[.,]\d+)?(?:[eE][-+]?\d+)?/);
    return match ? match[0].replace(",", ".") : "";
  }

  function hebatAnchor(block, question, optionElements) {
    if (question.type === "multiple_choice" || question.type === "checkbox") {
      const chosen = optionElements.find((input) => input.checked);
      if (!chosen) return null;
      const row = chosen.closest(".r0, .r1") || chosen.parentElement;
      const label = row?.querySelector('[data-region="answer-label"]');
      // Di dalam label Moodle (flex) agar teks kecil tampil di samping jawaban; parser mengabaikan elemen ini.
      if (label && label.lastElementChild) return label.lastElementChild;
      return label || row || chosen;
    }
    if (question.type === "dropdown") return block.querySelector(".answer select");
    if (question.type === "paragraph") {
      return block.querySelector(".answer .tox-tinymce, .answer .editor_atto, .answer textarea, .answer [contenteditable=\"true\"]")
        || block.querySelector(".answer");
    }
    return block.querySelector('.answer input[type="text"], .answer input[type="number"]');
  }

  async function fillHebat(block, answer) {
    if (!answer) return result(false, "Tidak ada jawaban untuk diisi.");
    const analyzed = global.FormHelperParser.analyzeQuestion(block);
    if (!analyzed) return result(false, "Soal tidak dapat dibaca ulang.");
    const { question, optionElements } = analyzed;
    if (!HEBAT_SUPPORTED_TYPES.has(question.type)) return result(false, "Tipe soal ini belum bisa diisi langsung.");
    const keys = Array.isArray(answer.keys) ? answer.keys : [];
    const texts = Array.isArray(answer.texts) ? answer.texts : [];
    let outcome;
    switch (question.type) {
      case "multiple_choice": {
        const target = optionElements[optionIndex(keys[0])];
        if (!target) return result(false, "Pilihan jawaban tidak ditemukan di soal.");
        if (isLocked(target)) return result(false, "Soal terkunci, tidak dapat diubah.");
        outcome = await setNativeChoice(target, true) ? result(true, "Jawaban dipilih.") : result(false, "Pilihan gagal dipilih.");
        break;
      }
      case "checkbox": {
        const wanted = new Set(keys.map(optionIndex).filter((index) => index >= 0 && index < optionElements.length));
        if (!wanted.size) return result(false, "Pilihan jawaban tidak ditemukan di soal.");
        let verified = true;
        for (let index = 0; index < optionElements.length; index += 1) {
          verified = (await setNativeChoice(optionElements[index], wanted.has(index))) && verified;
        }
        outcome = verified ? result(true, "Jawaban dipilih.") : result(false, "Sebagian pilihan gagal diisi.");
        break;
      }
      case "dropdown": {
        const selects = block.querySelectorAll(".answer select");
        if (selects.length !== 1) return result(false, "Soal dengan beberapa dropdown perlu diisi manual.");
        const select = selects[0];
        const target = optionElements[optionIndex(keys[0])];
        if (!target) return result(false, "Pilihan dropdown tidak ditemukan di soal.");
        if (isLocked(select)) return result(false, "Soal terkunci, tidak dapat diubah.");
        outcome = setTextValue(select, target.value) ? result(true, "Jawaban dipilih.") : result(false, "Dropdown gagal diisi.");
        break;
      }
      case "short_answer": {
        const input = block.querySelector('.answer input[type="text"], .answer input[type="number"]');
        let value = String(texts[0] ?? "").replace(/\s+/g, " ").trim();
        if (input && input.type === "number") value = numericAnswer(value);
        if (!input || !value) return result(false, "Kolom jawaban tidak ditemukan.");
        if (isLocked(input)) return result(false, "Soal terkunci, tidak dapat diubah.");
        outcome = setTextValue(input, value) ? result(true, "Jawaban terisi.") : result(false, "Jawaban gagal diisi.");
        break;
      }
      case "paragraph": {
        const value = String(texts[0] ?? "").trim();
        if (!value) return result(false, "Jawaban esai kosong.");
        outcome = fillHebatEssay(block, value) ? result(true, "Jawaban terisi.") : result(false, "Kolom esai tidak ditemukan.");
        break;
      }
      default:
        return result(false, "Tipe soal ini belum bisa diisi langsung.");
    }
    if (outcome.ok) outcome.anchor = hebatAnchor(block, question, optionElements);
    return outcome;
  }

  async function fillAnswer(block, answer) {
    if (block && block.matches && block.matches(".que")) {
      if (!isHebatQuiz()) return result(false, "Pengisian soal Moodle hanya tersedia di kuis HEBAT.");
      try {
        return await fillHebat(block, answer);
      } catch (error) {
        return result(false, `Pengisian gagal: ${error && error.message ? error.message : "kesalahan tak dikenal"}`);
      }
    }
    const outcome = await fillAnswerCore(block, answer);
    if (outcome && outcome.ok === true && block && block.isConnected) {
      try {
        const analyzed = global.FormHelperParser.analyzeQuestion(block);
        outcome.anchor = analyzed ? findAnchor(block, analyzed.question) : null;
      } catch { outcome.anchor = null; }
    }
    return outcome;
  }

  async function fillAnswerCore(block, answer) {
    if (!isGoogleForms() || !block || (block.matches && block.matches(".que"))) {
      return result(false, "Pengisian langsung hanya tersedia di Google Forms.");
    }
    if (!answer) return result(false, "Tidak ada jawaban untuk diisi.");
    const analyzed = global.FormHelperParser.analyzeQuestion(block);
    if (!analyzed) return result(false, "Soal tidak dapat dibaca ulang.");
    const { question, optionElements } = analyzed;
    if (!SUPPORTED_TYPES.has(question.type)) return result(false, "Tipe soal ini belum bisa diisi langsung.");
    try {
      switch (question.type) {
        case "multiple_choice":
        case "checkbox":
        case "linear_scale":
          return await fillChoice(question, optionElements, answer);
        case "dropdown":
          return await fillDropdown(block, question, optionElements, answer);
        case "short_answer":
        case "paragraph": {
          const input = block.querySelector(question.type === "paragraph" ? "textarea" : 'input[type="text"]');
          let value = String((answer.texts || [])[0] ?? "");
          if (question.type === "short_answer") value = value.replace(/\s+/g, " ").trim();
          if (!input || !value) return result(false, "Kolom jawaban tidak ditemukan.");
          return setTextValue(input, value) ? result(true, "Terisi ke form.") : result(false, "Jawaban gagal diisi.");
        }
        case "date":
          return await fillDate(block, answer);
        case "time":
          return await fillTime(block, answer);
        case "grid_mc":
        case "grid_checkbox":
          return await fillGrid(block, question, answer);
        default:
          return result(false, "Tipe soal ini belum bisa diisi langsung.");
      }
    } catch (error) {
      return result(false, `Pengisian gagal: ${error && error.message ? error.message : "kesalahan tak dikenal"}`);
    }
  }

  global.FormHelperFill = {
    fillAnswer,
    canFill: (type, platform = "google") => (platform === "hebat" ? HEBAT_SUPPORTED_TYPES : SUPPORTED_TYPES).has(type),
    pickDate,
    pickTime
  };
})(globalThis);
