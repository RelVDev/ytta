"use strict";

/* Secara default hanya meminta dan menampilkan saran; input langsung ke Google Forms (pilihan ganda, esai, dll.) hanya boleh berjalan saat mode manual diaktifkan pengguna. */
(function initMain(global) {
  const { api, getSettings, sendMessage } = global.FormHelperUtils;
  const controls = new WeakMap();
  const activeControls = new Set();
  let observer = null;
  let scanTimer = null;
  let scanPromise = null;
  let scanQueued = false;

  function isHebatQuizRoute() {
    return location.hostname === "hebat.elearning.unair.ac.id"
      && /^\/mod\/quiz\//.test(location.pathname);
  }

  function isHebatQuizPage() {
    return isHebatQuizRoute()
      && /^\/mod\/quiz\/attempt\.php$/.test(location.pathname)
      && Boolean(document.querySelector("#responseform"));
  }

  function isRespondentPage() {
    return location.pathname.includes("/forms/")
      && /\/(?:viewform|formResponse)\/?$/.test(location.pathname)
      && !location.pathname.includes("/edit");
  }

  function isSupportedPage() { return isRespondentPage() || isHebatQuizPage(); }

  async function handleAsk(control) {
    if (control.loading && control.requestId) {
      const requestId = control.requestId;
      const shouldSendCancel = control.sentRequest === true;
      control.requestId = null;
      control.sentRequest = false;
      control.setState("idle");
      control.showMessage("Permintaan dibatalkan.", false);
      if (shouldSendCancel) sendMessage({ type: "CANCEL", requestId }).catch(() => {});
      return;
    }
    const requestId = global.crypto && global.crypto.randomUUID
      ? global.crypto.randomUUID()
      : `fh-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    control.requestId = requestId;
    control.sentRequest = false;
    control.setState("loading");
    control.removePanel();
    let noticeHideTimer = null;
    const pendingNotice = setTimeout(async () => {
      if (control.requestId !== requestId || !control.loading) return;
      control.showMessage("Masih memproses… tekan × untuk membatalkan.", false, () => handleAsk(control));
      // Isi langsung aktif: pemberitahuan ini cukup sekilas (2 detik); membatalkan tetap bisa lewat tombol bintang.
      const notice = control.panel;
      try {
        const current = await getSettings();
        if (isHebatQuizPage() || current.directFill !== true) return;
      } catch { return; }
      noticeHideTimer = setTimeout(() => {
        if (control.panel === notice && control.requestId === requestId && control.loading) control.removePanel();
      }, 2000);
    }, 8000);
    try {
      let question = global.FormHelperParser.parseQuestion(control.block);
      if (!question) throw new Error("Soal ini belum dapat dibaca.");
      if (question.type === "unsupported_file_upload") throw new Error("Soal unggah file belum didukung.");
      if (question.type === "dropdown" && !question.options.length) throw new Error("Pilihan dropdown belum terbaca. Coba buka daftar pilihan lalu tanya lagi.");
      const settings = await getSettings();
      if (!settings.dataConsentAccepted) throw new Error("Buka pengaturan dan setujui pemrosesan data soal untuk menggunakan saran AI.");
      if (isHebatQuizPage()) {
        question = typeof global.FormHelperParser.prepareHebatQuestionAsync === "function"
          ? await global.FormHelperParser.prepareHebatQuestionAsync(control.block, question)
          : global.FormHelperParser.prepareHebatQuestion(control.block, question);
      } else if (typeof global.FormHelperParser.prepareGoogleQuestionAsync === "function") {
        question = await global.FormHelperParser.prepareGoogleQuestionAsync(control.block, question);
      }
      control.sentRequest = true;
      const response = await sendMessage({
        type: "ANSWER",
        requestId,
        payload: {
          lang: settings.lang,
          models: {
            harbor: settings.harborModel,
            gemini: settings.geminiModel,
            groqAnswer: "openai/gpt-oss-120b",
            groqOcr: "qwen/qwen3.8-27b"
          },
          answerProvider: settings.answerProvider === "groq" ? "groq" : "harbor",
          imageToText: settings.imageToText === true,
          disableGemini: settings.onlyHarbor === true,
          pembahasanMode: settings.pembahasanMode === true,
          dbMode: settings.dbModeEnabled === true,
          dbName: settings.dbSelected || "fisika",
          question
        }
      });
      if (control.requestId !== requestId) return;
      if (!response || !response.ok) {
        const error = new Error(response && response.error || "Koneksi gagal, coba lagi.");
        error.code = response && response.code;
        if (response && response.dbMatch) {
          error.message = `${error.message} (Jawaban DB: ${response.dbMatch.display})`;
        }
        throw error;
      }
      const googleFillAvailable = !isHebatQuizPage() && settings.directFill === true
        && global.FormHelperFill && global.FormHelperFill.canFill(question.type);
      const panelOptions = {
        pembahasanMode: settings.pembahasanMode === true,
        onFill: googleFillAvailable ? () => runDirectFill(control, response.result.answer) : null
      };
      if (!googleFillAvailable) {
        control.showAnswer(response.result, question.type, panelOptions);
        control.setState("done");
      } else {
        // Isi langsung aktif: jawaban langsung diisi dan panel saran tidak dibuka; cukup label kecil
        // "90% / DB" (atau NON-DB) di samping jawaban. Panel baru muncul bila pengisian gagal.
        const fillResult = await attemptFill(control, response.result.answer);
        if (control.requestId !== requestId) return;
        if (fillResult.ok === true) {
          control.showFillHint(fillHintText(response.result), fillResult.anchor);
        } else {
          control.showAnswer(response.result, question.type, panelOptions);
          control.setFillStatus(fillResult);
        }
        control.setState("done");
      }
    } catch (error) {
      if (control.requestId !== requestId) return;
      control.showMessage(friendlyError(error), true);
      control.setState("error");
    } finally {
      clearTimeout(pendingNotice);
      clearTimeout(noticeHideTimer);
      if (control.requestId === requestId) control.requestId = null;
      control.sentRequest = false;
    }
  }

  // Pengisian langsung hanya Google Forms dan hanya bila pengguna mengaktifkannya (pengaturan `directFill`).
  // Pengaturan dibaca ulang saat eksekusi supaya mematikan toggle langsung berlaku.
  async function attemptFill(control, answer) {
    try {
      const settings = await getSettings();
      if (isHebatQuizPage() || settings.directFill !== true) return { ok: false, message: "Isi langsung tidak aktif." };
      const fillResult = await global.FormHelperFill.fillAnswer(control.block, answer);
      return control.block.isConnected ? fillResult : { ok: false, message: "Soal sudah berubah." };
    } catch (error) {
      return { ok: false, message: `Pengisian gagal: ${error && error.message || "kesalahan tak dikenal"}` };
    }
  }

  // Dipakai tombol "Isi ke form" di panel (hanya muncul saat pengisian otomatis gagal).
  async function runDirectFill(control, answer) {
    control.setFillStatus({ ok: null, message: "Mengisi ke form…" });
    const fillResult = await attemptFill(control, answer);
    if (control.block.isConnected) control.setFillStatus(fillResult);
  }

  // "90% / DB": keyakinan model dan apakah DB menyetujui jawaban (cocok dengan AI); selain itu NON-DB.
  function fillHintText(result) {
    const percent = Math.round(Math.max(0, Math.min(1, Number(result && result.confidence) || 0)) * 100);
    return `${percent}% / ${result && result.dbComparison && result.dbComparison.status === "match" ? "DB" : "NON-DB"}`;
  }

  function friendlyError(error) {
    if (error.code === "RATE_LIMITED") return "Terlalu banyak permintaan, tunggu sebentar.";
    if (error.code === "UNSUPPORTED_TYPE") return "Tipe soal ini belum didukung.";
    if (error.code === "TIMEOUT") return "Model AI melewati batas waktu. Coba lagi.";
    return error.message || "Koneksi gagal, coba lagi.";
  }

  function removeControl(control) {
    if (control.requestId) {
      const requestId = control.requestId;
      const shouldSendCancel = control.sentRequest === true;
      control.requestId = null;
      control.sentRequest = false;
      if (shouldSendCancel) sendMessage({ type: "CANCEL", requestId }).catch(() => {});
    }
    control.host.remove();
    control.restorePosition();
    control.removePanel();
    activeControls.delete(control);
  }

  async function scan() {
    if (!isSupportedPage()) return { enabled: false, count: 0 };
    const settings = await getSettings();
    for (const control of activeControls) {
      if (!control.block.isConnected) removeControl(control);
    }
    const platform = isHebatQuizPage() ? "hebat" : "google";
    const blocks = global.FormHelperParser.getQuestionBlocks(platform);
    let count = 0;
    for (const block of blocks) {
      let question = null;
      try {
        question = global.FormHelperParser.parseQuestion(block);
      } catch {
        const staleControl = controls.get(block);
        if (staleControl) {
          removeControl(staleControl);
          controls.delete(block);
        }
        continue;
      }
      const fingerprint = question ? JSON.stringify(question) : "";
      const existing = controls.get(block);
      if (existing) {
        if (!settings.enabled) {
          removeControl(existing);
          controls.delete(block);
          continue;
        }
        if (existing.host.isConnected && (existing.questionFingerprint === fingerprint || existing.loading || existing.panel || existing.hintEl)) {
          existing.questionFingerprint = fingerprint;
          count += 1;
          continue;
        }
        removeControl(existing);
        controls.delete(block);
      }
      if (!settings.enabled || !question || block.closest(".fh-ui-host, .fh-question-host, .fh-answer-host")) continue;
      const control = global.FormHelperUI.questionControl(block, handleAsk, null, platform);
      control.questionFingerprint = fingerprint;
      controls.set(block, control);
      activeControls.add(control);
      count += 1;
    }
    return { enabled: settings.enabled, count };
  }

  function scheduleScan() {
    clearTimeout(scanTimer);
    scanTimer = setTimeout(() => { requestScan().catch(() => {}); }, 200);
  }

  function requestScan() {
    if (scanPromise) {
      scanQueued = true;
      return scanPromise;
    }
    scanPromise = (async () => {
      let result;
      do {
        scanQueued = false;
        result = await scan();
      } while (scanQueued);
      return result;
    })().finally(() => { scanPromise = null; });
    return scanPromise;
  }

  function isOwnExtensionNode(node) {
    const el = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
    return Boolean(el?.closest?.(".fh-ui-host, .fh-question-host, .fh-answer-host, [data-form-helper-menu-item]"));
  }

  function startObserver(scanSupportedPage = true) {
    const target = document.documentElement || document.body;
    observer = new MutationObserver((records) => {
      const external = records.some((record) => {
        if (isOwnExtensionNode(record.target)) return false;
        if (record.type === "childList") {
          const changedNodes = [...record.addedNodes, ...record.removedNodes];
          return changedNodes.some((node) => !isOwnExtensionNode(node));
        }
        return true;
      });
      if (!external) return;
      global.FormHelperUI.syncHelpMenu();
      if (scanSupportedPage) scheduleScan();
    });
    observer.observe(target, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["aria-hidden", "aria-label", "class", "data-params", "role", "style"],
      characterData: true
    });
  }

  function refresh() { scheduleScan(); }
  function loadCurrentPage() {
    clearTimeout(scanTimer);
    return requestScan();
  }

  const supportedPage = isSupportedPage();
  const hebatQuizRoute = isHebatQuizRoute();
  if (supportedPage || hebatQuizRoute) {
    global.FormHelperUI.initSettingsPanel();
    global.FormHelperUI.initHebatSettingsShortcut();
    global.FormHelperUI.syncHelpMenu();
    if (supportedPage) {
      startObserver();
      requestScan().catch(() => {});
      api.storage.onChanged.addListener(refresh);
    } else if (hebatQuizRoute) {
      startObserver(false);
    }
  }
  global.FormHelperMain = { refresh, loadCurrentPage };
})(globalThis);
