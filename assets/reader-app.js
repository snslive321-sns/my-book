(function () {
  "use strict";

  const bookData = JSON.parse(document.getElementById("book-data").textContent || "{}");
  const pages = bookData.pages || [];
  const chapters = bookData.chapters || [];
  const partMeta = window.PART_META || { file: "", label: "", nextFile: "", nextLabel: "", prevFile: "" };

  const bookTitle = bookData.manifest?.book_title || "تيسير مصطلح الحديث";
  const bookKey = "iiab_state_" + bookTitle;
  const partKey = "iiab_part_" + bookTitle + "_" + (pages[0]?.page_id || partMeta.file || "part");

  const audioEl = document.getElementById("native-audio");
  const syncPill = document.getElementById("sync-status-pill");
  const progressFill = document.getElementById("progress-fill");

  const state = {
    currentPageIdx: 0,
    currentSegIdx: 0,
    isPlaying: false,
    loopSentence: false,
    sleepMinutes: 0,
    sleepTimerId: null,
    sleepEndOfPage: false,
    activeEngine: "auto",
    speed: 1.0,
    volume: 1.0,
    autoScroll: true,
    highlight: true,
    tapToRead: false,
    readFootnotes: false,
    tashkeel: true,
    immersive: false,
    dockMinimized: false,
    mode: "continuous",
    theme: "light",
    fontSize: 28,
    lineHeight: 2.0,
    bookmarks: [],
    notes: {},       // { segId: { text, hlColor, note, file, pageId, printedPage, label, updatedAt } }
    visitedPages: {},// { pageId: true }
    masteredCards: {},
  };

  let activeSentenceEl = null;

  function showToast(msg) {
    let el = document.getElementById("reader-toast");
    if (!el) {
      el = document.createElement("div");
      el.id = "reader-toast";
      el.className = "reader-toast";
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.remove("show"), 2200);
  }

  function loadSavedState() {
    try {
      const shared = JSON.parse(localStorage.getItem(bookKey) || "{}");
      const partSaved = JSON.parse(localStorage.getItem(partKey) || "{}");

      ["speed", "volume", "autoScroll", "highlight", "tapToRead", "readFootnotes", "tashkeel", "mode", "theme", "fontSize", "lineHeight", "dockMinimized"].forEach((k) => {
        if (shared[k] !== undefined) state[k] = shared[k];
      });
      if (shared.notes && typeof shared.notes === "object") state.notes = shared.notes;
      if (shared.visitedPages && typeof shared.visitedPages === "object") state.visitedPages = shared.visitedPages;
      if (shared.masteredCards && typeof shared.masteredCards === "object") state.masteredCards = shared.masteredCards;

      if (typeof partSaved.currentPageIdx === "number") state.currentPageIdx = partSaved.currentPageIdx;
      if (typeof partSaved.currentSegIdx === "number") state.currentSegIdx = partSaved.currentSegIdx;
      if (Array.isArray(partSaved.bookmarks)) state.bookmarks = partSaved.bookmarks;

      if (state.currentPageIdx < 0 || state.currentPageIdx >= pages.length) state.currentPageIdx = 0;
    } catch (_) {}
  }

  function saveState() {
    try {
      const existing = JSON.parse(localStorage.getItem(bookKey) || "{}");
      const curPage = pages[state.currentPageIdx] || {};
      if (curPage.page_id) {
        state.visitedPages[curPage.page_id] = true;
      }

      // Daily reading goal tracking
      const todayKey = new Date().toISOString().slice(0, 10);
      const daily = existing.dailyGoal || { date: todayKey, pages: [] };
      if (daily.date !== todayKey) {
        daily.date = todayKey;
        daily.pages = [];
      }
      if (curPage.page_id && !daily.pages.includes(curPage.page_id)) {
        daily.pages.push(curPage.page_id);
      }

      localStorage.setItem(bookKey, JSON.stringify(Object.assign(existing, {
        speed: state.speed,
        volume: state.volume,
        autoScroll: state.autoScroll,
        highlight: state.highlight,
        tapToRead: state.tapToRead,
        readFootnotes: state.readFootnotes,
        tashkeel: state.tashkeel,
        mode: state.mode,
        theme: state.theme,
        fontSize: state.fontSize,
        lineHeight: state.lineHeight,
        dockMinimized: state.dockMinimized,
        notes: state.notes,
        visitedPages: state.visitedPages,
        masteredCards: state.masteredCards,
        dailyGoal: daily,
        lastRead: {
          file: partMeta.file || location.pathname.split("/").pop() || "",
          partLabel: partMeta.label || "",
          pageId: curPage.page_id || "",
          printedPage: curPage.printed_page || curPage.digital_page || "",
          chapterTitle: curPage.chapter_title || partMeta.label || "",
          pageIdx: state.currentPageIdx,
          updatedAt: Date.now()
        }
      })));

      localStorage.setItem(partKey, JSON.stringify({
        currentPageIdx: state.currentPageIdx,
        currentSegIdx: state.currentSegIdx,
        bookmarks: state.bookmarks
      }));
    } catch (_) {}
  }

  function normalizeSearch(str) {
    return (str || "")
      .normalize("NFKC")
      .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, "")
      .replace(/[\u0622\u0623\u0625\u0671]/g, "\u0627")
      .replace(/[\u0629\u06C1\u06C2\u06C3\u06BE]/g, "\u0647")
      .replace(/[\u0649\u064A\u06CC\u06D2\u06D3]/g, "\u064A")
      .replace(/\u06A9/g, "\u0643")
      .replace(/\u0624/g, "\u0648")
      .replace(/[٠-٩]/g, (d) => "٠١٢٣٤٥٦٧٨٩".indexOf(d))
      .replace(/[۰-۹]/g, (d) => "۰۱۲۳۴۵۶۷۸۹".indexOf(d))
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
  }

  /* ---- Tashkeel (اعراب) Toggle ---- */
  const TASHKEEL_RE = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED]/g;
  function applyTashkeel() {
    document.body.setAttribute("data-tashkeel", state.tashkeel ? "on" : "off");
    const tokens = document.querySelectorAll(".word-token");
    tokens.forEach((tok) => {
      if (!tok.dataset.orig) tok.dataset.orig = tok.textContent;
      tok.textContent = state.tashkeel ? tok.dataset.orig : tok.dataset.orig.replace(TASHKEEL_RE, "");
    });
    const btn = document.getElementById("btn-tashkeel");
    if (btn) btn.classList.toggle("btn-active-pill", !state.tashkeel);
  }

  /* ---- User Highlights & Notes Rendering ---- */
  function applySavedHighlightsAndNotes() {
    document.querySelectorAll(".sentence-span").forEach((el) => {
      el.classList.remove("user-hl-yellow", "user-hl-green", "user-hl-blue");
      const oldBadge = el.querySelector(".sentence-note-badge");
      if (oldBadge) oldBadge.remove();

      const segId = el.getAttribute("data-seg");
      const entry = state.notes[segId];
      if (!entry) return;
      if (entry.hlColor) {
        el.classList.add("user-hl-" + entry.hlColor);
      }
      if (entry.note) {
        const badge = document.createElement("span");
        badge.className = "sentence-note-badge";
        badge.title = entry.note;
        badge.textContent = "📝";
        badge.onclick = (ev) => {
          ev.stopPropagation();
          openNoteEditor(el);
        };
        el.appendChild(badge);
      }
    });
  }

  function clearHighlights() {
    document.querySelectorAll(".active-sentence").forEach((el) => el.classList.remove("active-sentence"));
    document.querySelectorAll(".active-word").forEach((el) => el.classList.remove("active-word"));
  }

  function highlightSegment(segId, wordIdx) {
    clearHighlights();
    if (!state.highlight || !segId) return;
    const sentEl = document.querySelector(`.sentence-span[data-seg="${segId}"]`);
    if (sentEl) {
      sentEl.classList.add("active-sentence");
      if (typeof wordIdx === "number" && wordIdx >= 0) {
        const wEl = sentEl.querySelector(`.word-token[data-widx="${wordIdx}"]`);
        if (wEl) wEl.classList.add("active-word");
      }
      if (state.autoScroll) {
        sentEl.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    }
  }

  function getPlayableSegments(page) {
    const out = [];
    (page.blocks || []).forEach((b) => {
      if (!b.include_in_audio) return;
      if (b.type === "footnote" && !state.readFootnotes) return;
      (b.sentences || []).forEach((s) => {
        out.push({ segment_id: s.segment_id, text: s.text, language: b.language || page.language });
      });
    });
    return out;
  }

  function applyMode() {
    document.body.setAttribute("data-mode", state.mode);
    document.body.setAttribute("data-taptoread", state.tapToRead ? "on" : "off");
    const articles = document.querySelectorAll("article.book-page");
    articles.forEach((art, idx) => {
      if (state.mode === "single" || state.mode === "audio") {
        art.classList.toggle("hidden-by-mode", idx !== state.currentPageIdx);
      } else if (state.mode === "spread") {
        const pairStart = state.currentPageIdx % 2 === 0 ? state.currentPageIdx : state.currentPageIdx - 1;
        art.classList.toggle("hidden-by-mode", idx !== pairStart && idx !== pairStart + 1);
      } else {
        art.classList.remove("hidden-by-mode");
      }
    });
    updateProgress();
  }

  function setImmersive(on) {
    state.immersive = Boolean(on);
    document.body.classList.toggle("immersive-mode", state.immersive);
    if (state.immersive) {
      document.documentElement.requestFullscreen?.().catch?.(() => {});
    } else if (document.fullscreenElement) {
      document.exitFullscreen?.().catch?.(() => {});
    }
  }

  function updateProgress() {
    const pct = pages.length ? ((state.currentPageIdx + 1) / pages.length) * 100 : 0;
    progressFill.style.width = pct + "%";
  }

  function goToPage(idx) {
    if (idx < 0 || idx >= pages.length) return;
    state.currentPageIdx = idx;
    state.currentSegIdx = 0;
    applyMode();
    const pid = pages[idx].page_id;
    const el = document.getElementById("page-" + pid);
    if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
    updateMediaSession(pages[idx]);
    saveState();
  }

  function stopPlayback() {
    state.isPlaying = false;
    audioEl.pause();
    audioEl.currentTime = 0;
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    clearHighlights();
    syncPill.textContent = "بند";
    if ("mediaSession" in navigator) {
      try { navigator.mediaSession.playbackState = "none"; } catch (_) {}
    }
  }

  function chooseEngineForPage(page) {
    const pref = document.getElementById("engine-select").value;
    if (pref === "webspeech") return "webspeech";
    if (pref === "embedded") return page.has_embedded_audio ? "embedded" : "none";
    return page.has_embedded_audio ? "embedded" : "webspeech";
  }

  function updateMediaSession(page) {
    if (!("mediaSession" in navigator) || !page) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: page.chapter_title || partMeta.label || bookTitle,
        artist: "الدكتور محمود الطحان",
        album: `${bookTitle} — صفحہ ${page.printed_page || page.digital_page}`,
      });
      navigator.mediaSession.setActionHandler("play", () => document.getElementById("btn-play").click());
      navigator.mediaSession.setActionHandler("pause", () => document.getElementById("btn-pause").click());
      navigator.mediaSession.setActionHandler("previoustrack", () => document.getElementById("btn-prev-page").click());
      navigator.mediaSession.setActionHandler("nexttrack", () => document.getElementById("btn-next-page").click());
    } catch (_) {}
  }

  function playEmbeddedAudio(page, startSegIdx) {
    if (!page.audio_src) {
      syncPill.textContent = "اس صفحے کی آڈیو موجود نہیں";
      return;
    }
    if (audioEl.getAttribute("data-src") !== page.audio_src) {
      audioEl.setAttribute("data-src", page.audio_src);
      audioEl.src = page.audio_src;
    }
    audioEl.playbackRate = state.speed;
    audioEl.volume = state.volume;

    const segs = page.segments || [];
    if (segs[startSegIdx]) {
      audioEl.currentTime = segs[startSegIdx].start_sec || 0;
    }
    state.isPlaying = true;
    syncPill.textContent = state.loopSentence ? "تکرارِ جملہ جاری" : "شامل آڈیو · جملہ ہم آہنگی";
    updateMediaSession(page);
    audioEl.play().then(() => {
      if ("mediaSession" in navigator) {
        try { navigator.mediaSession.playbackState = "playing"; } catch (_) {}
      }
    }).catch(() => {
      syncPill.textContent = "آواز کے لیے چلائیں دبائیں";
    });
  }

  audioEl.addEventListener("timeupdate", () => {
    const page = pages[state.currentPageIdx];
    if (!page || !page.segments || !page.segments.length) return;
    const t = audioEl.currentTime;

    // A-B Sentence Loop handling
    if (state.loopSentence && page.segments[state.currentSegIdx]) {
      const activeSeg = page.segments[state.currentSegIdx];
      if (t >= activeSeg.end_sec + 0.08) {
        audioEl.currentTime = activeSeg.start_sec || 0;
        return;
      }
    }

    const idx = page.segments.findIndex((s) => t >= s.start_sec && t <= s.end_sec + 0.15);
    if (idx >= 0) {
      state.currentSegIdx = idx;
      highlightSegment(page.segments[idx].segment_id, -1);
    }
  });

  function showNextPartPromptIfAvailable() {
    const promptEl = document.getElementById("next-part-prompt");
    if (promptEl && partMeta.nextFile) {
      promptEl.classList.add("open");
      promptEl.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }

  audioEl.addEventListener("ended", () => {
    if (state.sleepEndOfPage) {
      state.sleepEndOfPage = false;
      const sel = document.getElementById("sleep-timer-select");
      if (sel) sel.value = "0";
      stopPlayback();
      syncPill.textContent = "ٹائمر مکمل — صفحے کے اختتام پر بند";
      showToast("صفحے کے اختتام پر آڈیو روک دی گئی");
      return;
    }

    if (state.currentPageIdx + 1 < pages.length) {
      goToPage(state.currentPageIdx + 1);
      startPlayback();
    } else {
      state.isPlaying = false;
      clearHighlights();
      syncPill.textContent = "یہ حصہ مکمل ہو گیا";
      showNextPartPromptIfAvailable();
    }
  });

  function playWebSpeech(page, startSegIdx) {
    if (!("speechSynthesis" in window)) {
      syncPill.textContent = "ویب اسپیچ دستیاب نہیں";
      return;
    }
    window.speechSynthesis.cancel();
    const segs = getPlayableSegments(page);
    if (!segs.length) return;
    state.isPlaying = true;
    let idx = Math.max(0, Math.min(startSegIdx, segs.length - 1));

    function speakNext() {
      if (!state.isPlaying) return;
      if (idx >= segs.length) {
        if (state.sleepEndOfPage) {
          state.sleepEndOfPage = false;
          stopPlayback();
          return;
        }
        if (state.currentPageIdx + 1 < pages.length) {
          goToPage(state.currentPageIdx + 1);
          startPlayback();
        } else {
          state.isPlaying = false;
          clearHighlights();
          syncPill.textContent = "یہ حصہ مکمل ہو گیا";
          showNextPartPromptIfAvailable();
        }
        return;
      }
      state.currentSegIdx = idx;
      const seg = segs[idx];
      const utt = new SpeechSynthesisUtterance(seg.text);
      const langMap = { ar: "ar-SA", ur: "ur-PK", en: "en-US", fa: "fa-IR" };
      utt.lang = langMap[seg.language] || "ar-SA";
      utt.rate = state.speed;
      utt.volume = state.volume;

      const selectedVoiceName = document.getElementById("voice-select").value;
      if (selectedVoiceName) {
        const v = window.speechSynthesis.getVoices().find((vv) => vv.name === selectedVoiceName);
        if (v) utt.voice = v;
      }

      highlightSegment(seg.segment_id, -1);
      syncPill.textContent = "ویب اسپیچ · جملہ ہم آہنگی";

      const words = seg.text.split(/\s+/);
      utt.onboundary = (ev) => {
        if (ev.name === "word" && typeof ev.charIndex === "number") {
          let acc = 0;
          let found = 0;
          for (let i = 0; i < words.length; i++) {
            if (ev.charIndex <= acc + words[i].length) {
              found = i;
              break;
            }
            acc += words[i].length + 1;
          }
          syncPill.textContent = "ویب اسپیچ · لفظی ہم آہنگی";
          highlightSegment(seg.segment_id, found);
        }
      };

      utt.onend = () => {
        if (!state.loopSentence) idx += 1;
        speakNext();
      };
      window.speechSynthesis.speak(utt);
    }

    speakNext();
  }

  function startPlayback() {
    const page = pages[state.currentPageIdx];
    if (!page) return;
    const eng = chooseEngineForPage(page);
    if (eng === "embedded") {
      if ("speechSynthesis" in window) window.speechSynthesis.cancel();
      playEmbeddedAudio(page, state.currentSegIdx);
    } else if (eng === "webspeech") {
      audioEl.pause();
      playWebSpeech(page, state.currentSegIdx);
    } else {
      syncPill.textContent = "اس صفحے کی آڈیو موجود نہیں";
    }
    saveState();
  }

  function populateNavigation() {
    const tocList = document.getElementById("toc-list");
    tocList.innerHTML = "";
    const pageIdSet = new Set(pages.map((p) => p.page_id));
    chapters.forEach((ch) => {
      if (!pageIdSet.has(ch.start_page_id)) return;
      const li = document.createElement("li");
      const btn = document.createElement("button");
      btn.textContent = `${ch.title} (ص ${ch.start_printed_page || ch.start_digital_page})`;
      btn.onclick = () => {
        const idx = pages.findIndex((p) => p.page_id === ch.start_page_id);
        if (idx >= 0) goToPage(idx);
      };
      li.appendChild(btn);
      tocList.appendChild(li);
    });

    const pageList = document.getElementById("page-nav-list");
    pageList.innerHTML = "";
    pages.forEach((p, idx) => {
      const li = document.createElement("li");
      const btn = document.createElement("button");
      btn.textContent = `صفحہ ${p.printed_page || p.digital_page}`;
      btn.onclick = () => goToPage(idx);
      li.appendChild(btn);
      pageList.appendChild(li);
    });
  }

  function renderBookmarks() {
    const list = document.getElementById("bookmark-list");
    list.innerHTML = "";
    if (!state.bookmarks.length) {
      const li = document.createElement("li");
      li.className = "brand-meta";
      li.textContent = "ابھی کوئی بک مارک نہیں ہے۔";
      list.appendChild(li);
      return;
    }
    state.bookmarks.forEach((bIdx) => {
      const p = pages[bIdx];
      if (!p) return;
      const li = document.createElement("li");
      const btn = document.createElement("button");
      btn.textContent = `★ صفحہ ${p.printed_page || p.digital_page}`;
      btn.onclick = () => goToPage(bIdx);
      li.appendChild(btn);
      list.appendChild(li);
    });
  }

  function runSearch(query) {
    const resultsEl = document.getElementById("search-results");
    resultsEl.innerHTML = "";
    const normQ = normalizeSearch(query);
    if (!normQ) return;

    let count = 0;
    pages.forEach((p, pIdx) => {
      (p.blocks || []).forEach((b) => {
        (b.sentences || []).forEach((s) => {
          if ((s.search_norm || normalizeSearch(s.text)).includes(normQ)) {
            count += 1;
            const li = document.createElement("li");
            const btn = document.createElement("button");
            const snippet = s.text.length > 70 ? s.text.slice(0, 70) + "…" : s.text;
            btn.textContent = `[ص ${p.printed_page || p.digital_page}] ${snippet}`;
            btn.onclick = () => {
              goToPage(pIdx);
              highlightSegment(s.segment_id, -1);
            };
            li.appendChild(btn);
            resultsEl.appendChild(li);
          }
        });
      });
    });

    if (count === 0) {
      const li = document.createElement("li");
      li.className = "brand-meta";
      li.textContent = "کوئی نتیجہ نہیں ملا۔";
      resultsEl.appendChild(li);
    }
  }

  function populateVoices() {
    if (!("speechSynthesis" in window)) return;
    const sel = document.getElementById("voice-select");
    const voices = window.speechSynthesis.getVoices();
    if (!voices.length) return;
    sel.innerHTML = '<option value="">ڈیفالٹ براؤزر آواز</option>';
    voices.forEach((v) => {
      const opt = document.createElement("option");
      opt.value = v.name;
      opt.textContent = `${v.name} (${v.lang})`;
      sel.appendChild(opt);
    });
  }

  function flashTarget(el) {
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    el.classList.add("fn-flash");
    setTimeout(() => el.classList.remove("fn-flash"), 1600);
  }

  /* ---- Sentence Contextual Action Bar (Highlight, Note, Copy Citation, Play, Loop) ---- */
  function getCleanSentenceText(sentEl) {
    const clone = sentEl.cloneNode(true);
    clone.querySelectorAll(".sentence-note-badge").forEach((n) => n.remove());
    return (clone.textContent || "").replace(/\s+/g, " ").trim();
  }

  function getSentenceLocation(sentEl) {
    const segId = sentEl.getAttribute("data-seg");
    const art = sentEl.closest("article.book-page");
    const pageId = art ? art.getAttribute("data-page-id") : "";
    const pIdx = pages.findIndex((p) => p.page_id === pageId);
    const page = pIdx >= 0 ? pages[pIdx] : null;
    return {
      segId,
      pIdx,
      pageId,
      printedPage: page ? (page.printed_page || page.digital_page) : "",
      text: getCleanSentenceText(sentEl),
    };
  }

  function openSentenceBar(sentEl) {
    activeSentenceEl = sentEl;
    const bar = document.getElementById("sentence-action-bar");
    if (bar) bar.classList.add("open");
  }

  function closeSentenceBar() {
    const bar = document.getElementById("sentence-action-bar");
    if (bar) bar.classList.remove("open");
  }

  function setSentenceHighlight(color) {
    if (!activeSentenceEl) return;
    const info = getSentenceLocation(activeSentenceEl);
    const cur = state.notes[info.segId] || {
      text: info.text,
      file: partMeta.file,
      pageId: info.pageId,
      printedPage: info.printedPage,
      label: partMeta.label,
    };
    if (color) cur.hlColor = color;
    else delete cur.hlColor;
    cur.updatedAt = Date.now();
    if (!cur.hlColor && !cur.note) delete state.notes[info.segId];
    else state.notes[info.segId] = cur;
    applySavedHighlightsAndNotes();
    saveState();
    showToast(color ? "ہائی لائٹ محفوظ ہو گیا ✓" : "ہائی لائٹ ہٹا دیا گیا");
  }

  function openNoteEditor(sentEl) {
    const info = getSentenceLocation(sentEl);
    const existing = state.notes[info.segId]?.note || "";
    openStudyModal("📝 جملے پر ذاتی نوٹ", (body) => {
      const q = document.createElement("div");
      q.className = "study-item-card";
      q.innerHTML = `<p style="font-family:var(--font-ar);font-size:1.15rem;">${info.text}</p><small style="color:var(--text-muted);">${partMeta.label} · صفحہ ${info.printedPage}</small>`;
      const ta = document.createElement("textarea");
      ta.rows = 4;
      ta.style.cssText = "width:100%;padding:0.65rem;border-radius:10px;border:1px solid var(--border);background:var(--surface-alt);color:var(--text);font-family:inherit;font-size:0.95rem;";
      ta.placeholder = "یہاں اپنا فائدہ یا شرح تحریر کریں...";
      ta.value = existing;

      const row = document.createElement("div");
      row.style.cssText = "display:flex;gap:0.5rem;justify-content:flex-end;";
      const saveBtn = document.createElement("button");
      saveBtn.className = "primary";
      saveBtn.textContent = "محفوظ کریں ✓";
      saveBtn.onclick = () => {
        const val = ta.value.trim();
        const cur = state.notes[info.segId] || {
          text: info.text,
          file: partMeta.file,
          pageId: info.pageId,
          printedPage: info.printedPage,
          label: partMeta.label,
        };
        if (val) cur.note = val;
        else delete cur.note;
        cur.updatedAt = Date.now();
        if (!cur.hlColor && !cur.note) delete state.notes[info.segId];
        else state.notes[info.segId] = cur;
        applySavedHighlightsAndNotes();
        saveState();
        closeStudyModal();
        showToast(val ? "نوٹ محفوظ ہو گیا ✓" : "نوٹ حذف ہو گیا");
      };
      row.appendChild(saveBtn);
      body.appendChild(q);
      body.appendChild(ta);
      body.appendChild(row);
      setTimeout(() => ta.focus(), 50);
    });
  }

  /* ---- Study Modals (Glossary, Flashcards, Notes, Global Search) ---- */
  function openStudyModal(title, renderFn) {
    const overlay = document.getElementById("study-modal-overlay");
    const titleEl = document.getElementById("study-modal-title");
    const bodyEl = document.getElementById("study-modal-body");
    if (!overlay || !titleEl || !bodyEl) return;
    titleEl.textContent = title;
    bodyEl.innerHTML = "";
    renderFn(bodyEl);
    overlay.classList.add("open");
  }

  function closeStudyModal() {
    const overlay = document.getElementById("study-modal-overlay");
    if (overlay) overlay.classList.remove("open");
  }

  function openGlossaryModal() {
    const terms = window.BOOK_GLOSSARY || [];
    openStudyModal("📖 اصطلاحاتِ حدیث لغت", (body) => {
      const inp = document.createElement("input");
      inp.type = "search";
      inp.placeholder = "کوئی اصطلاح تلاش کریں (مثلاً: الصحيح، المدلس، الشاذ)...";
      inp.style.cssText = "width:100%;padding:0.55rem 0.8rem;border-radius:10px;border:1px solid var(--border);background:var(--surface-alt);color:var(--text);";
      const list = document.createElement("div");
      list.style.cssText = "display:flex;flex-direction:column;gap:0.65rem;";

      function render(q) {
        const nq = normalizeSearch(q);
        list.innerHTML = "";
        terms
          .filter((t) => !nq || normalizeSearch(t.term + " " + t.urTitle + " " + t.meaning).includes(nq))
          .forEach((t) => {
            const card = document.createElement("div");
            card.className = "study-item-card";
            card.innerHTML = `<h4>${t.term} — <span style="font-size:0.9rem;color:var(--text-muted);">${t.urTitle}</span></h4><p>${t.meaning}</p>`;
            const a = document.createElement("a");
            a.className = "part-nav-btn";
            a.style.fontSize = "0.82rem";
            a.href = `${t.file}?page=${t.pageId}`;
            a.textContent = `کتاب میں دیکھیں (ص ${t.printedPage}) ←`;
            card.appendChild(a);
            list.appendChild(card);
          });
      }

      inp.oninput = (e) => render(e.target.value);
      body.appendChild(inp);
      body.appendChild(list);
      render("");
    });
  }

  function openFlashcardsModal() {
    const allCards = window.BOOK_FLASHCARDS || [];
    const curPartNum = Number((partMeta.file.match(/part(\d+)/) || [])[1] || 0);
    openStudyModal("🧠 فلیش کارڈز و خود آزمائی", (body) => {
      let scope = curPartNum ? "part" : "all";
      let idx = 0;

      const controls = document.createElement("div");
      controls.style.cssText = "display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:0.5rem;";
      const filterSel = document.createElement("select");
      filterSel.innerHTML = (curPartNum ? `<option value="part">اس حصے کے کارڈز (${partMeta.label})</option>` : "") + `<option value="all">پوری کتاب کے تمام کارڈز (${allCards.length})</option>`;
      const scoreBadge = document.createElement("span");
      scoreBadge.className = "sync-pill";

      const cardBox = document.createElement("div");
      cardBox.className = "flashcard-box";
      const navRow = document.createElement("div");
      navRow.style.cssText = "display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:0.5rem;";

      function getDeck() {
        return scope === "part" && curPartNum ? allCards.filter((c) => c.part === curPartNum) : allCards;
      }

      function renderCard() {
        const deck = getDeck();
        if (!deck.length) return;
        if (idx >= deck.length) idx = 0;
        if (idx < 0) idx = deck.length - 1;
        const c = deck[idx];
        const masteredCount = allCards.filter((x) => state.masteredCards[x.id]).length;
        scoreBadge.textContent = `یاد شدہ: ${masteredCount} / ${allCards.length} · کارڈ ${idx + 1}/${deck.length}`;

        cardBox.innerHTML = `
          <div style="font-size:0.8rem;color:var(--text-muted);">${c.partLabel} · صفحہ ${c.printedPage}</div>
          <div class="flashcard-q">${c.q}</div>
          <div class="flashcard-a" id="fc-answer">${c.a}<div style="margin-top:0.6rem;"><a class="part-nav-btn" style="font-size:0.8rem;" href="${c.file}?page=${c.pageId}">حوالہ دیکھیں (ص ${c.printedPage}) ←</a></div></div>
        `;

        navRow.innerHTML = "";
        const prevB = document.createElement("button");
        prevB.textContent = "→ پچھلا";
        prevB.onclick = () => { idx -= 1; renderCard(); };

        const revB = document.createElement("button");
        revB.className = "primary";
        revB.textContent = "جواب دیکھیں";
        revB.onclick = () => document.getElementById("fc-answer")?.classList.toggle("revealed");

        const mastB = document.createElement("button");
        const isMast = Boolean(state.masteredCards[c.id]);
        mastB.textContent = isMast ? "✓ یاد ہو گیا" : "یاد کے طور پر نشان لگائیں";
        if (isMast) mastB.className = "btn-active-pill";
        mastB.onclick = () => {
          if (state.masteredCards[c.id]) delete state.masteredCards[c.id];
          else state.masteredCards[c.id] = true;
          saveState();
          renderCard();
        };

        const nextB = document.createElement("button");
        nextB.textContent = "اگلا ←";
        nextB.onclick = () => { idx += 1; renderCard(); };

        navRow.append(prevB, revB, mastB, nextB);
      }

      filterSel.onchange = (e) => { scope = e.target.value; idx = 0; renderCard(); };
      controls.append(filterSel, scoreBadge);
      body.append(controls, cardBox, navRow);
      renderCard();
    });
  }

  function openNotesManagerModal() {
    openStudyModal("📝 میرے نوٹس اور ہائی لائٹس", (body) => {
      const entries = Object.entries(state.notes || {});
      const topActions = document.createElement("div");
      topActions.style.cssText = "display:flex;flex-wrap:wrap;gap:0.5rem;justify-content:space-between;align-items:center;";

      const expMd = document.createElement("button");
      expMd.textContent = "⬇ Markdown برآمد کریں";
      expMd.onclick = () => {
        const md = entries.map(([, n]) => `### ${n.label || ""} (ص ${n.printedPage || ""})\n> ${n.text}\n${n.note ? "\n**نوٹ:** " + n.note + "\n" : ""}`).join("\n---\n\n");
        const blob = new Blob([md || "کوئی نوٹ موجود نہیں۔"], { type: "text/markdown;charset=utf-8" });
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = "taysir-notes.md";
        a.click();
      };

      const expJson = document.createElement("button");
      expJson.textContent = "⬇ JSON بیک اپ";
      expJson.onclick = () => {
        const blob = new Blob([JSON.stringify(state.notes, null, 2)], { type: "application/json" });
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = "taysir-notes-backup.json";
        a.click();
      };

      const impLabel = document.createElement("label");
      impLabel.style.cssText = "cursor:pointer;background:var(--surface-alt);border:1px solid var(--border);border-radius:8px;padding:0.38rem 0.65rem;font-size:0.85rem;";
      impLabel.textContent = "⬆ JSON درآمد کریں";
      const impInp = document.createElement("input");
      impInp.type = "file";
      impInp.accept = ".json,application/json";
      impInp.style.display = "none";
      impInp.onchange = (ev) => {
        const f = ev.target.files?.[0];
        if (!f) return;
        f.text().then((txt) => {
          try {
            const parsed = JSON.parse(txt);
            Object.assign(state.notes, parsed);
            applySavedHighlightsAndNotes();
            saveState();
            closeStudyModal();
            openNotesManagerModal();
            showToast("نوٹس درآمد ہو گئے ✓");
          } catch (_) {
            showToast("فائل درست JSON نہیں ہے");
          }
        });
      };
      impLabel.appendChild(impInp);
      topActions.append(expMd, expJson, impLabel);
      body.appendChild(topActions);

      if (!entries.length) {
        const empty = document.createElement("p");
        empty.style.color = "var(--text-muted)";
        empty.textContent = "ابھی تک کوئی جملہ ہائی لائٹ یا نوٹ محفوظ نہیں کیا گیا۔ کسی بھی جملے پر کلک کر کے اسے ہائی لائٹ یا نوٹ شامل کریں۔";
        body.appendChild(empty);
        return;
      }

      entries.sort((a, b) => (b[1].updatedAt || 0) - (a[1].updatedAt || 0)).forEach(([segId, n]) => {
        const card = document.createElement("div");
        card.className = "study-item-card";
        card.innerHTML = `
          <div style="font-size:0.8rem;color:var(--text-muted);margin-bottom:0.3rem;">${n.label || ""} · صفحہ ${n.printedPage || ""}</div>
          <p style="font-family:var(--font-ar);font-size:1.1rem;">${n.text}</p>
          ${n.note ? `<p style="color:var(--accent);font-weight:600;">📝 ${n.note}</p>` : ""}
        `;
        const row = document.createElement("div");
        row.style.cssText = "display:flex;gap:0.5rem;flex-wrap:wrap;";
        if (n.file && n.pageId) {
          const go = document.createElement("a");
          go.className = "part-nav-btn";
          go.style.fontSize = "0.8rem";
          go.href = `${n.file}?page=${n.pageId}&seg=${segId}`;
          go.textContent = "صفحے پر جائیں ←";
          row.appendChild(go);
        }
        const del = document.createElement("button");
        del.textContent = "حذف کریں";
        del.onclick = () => {
          delete state.notes[segId];
          applySavedHighlightsAndNotes();
          saveState();
          closeStudyModal();
          openNotesManagerModal();
        };
        row.appendChild(del);
        card.appendChild(row);
        body.appendChild(card);
      });
    });
  }

  function openGlobalSearchModal() {
    openStudyModal("🌐 پوری کتاب (183 صفحات) میں تلاش", (body) => {
      const inp = document.createElement("input");
      inp.type = "search";
      inp.placeholder = "پوری کتاب کے 39,617 الفاظ میں تلاش کریں...";
      inp.style.cssText = "width:100%;padding:0.6rem 0.85rem;border-radius:10px;border:1px solid var(--border);background:var(--surface-alt);color:var(--text);";
      const status = document.createElement("div");
      status.style.cssText = "font-size:0.84rem;color:var(--text-muted);";
      const list = document.createElement("div");
      list.style.cssText = "display:flex;flex-direction:column;gap:0.5rem;";

      function execSearch(q) {
        list.innerHTML = "";
        const nq = normalizeSearch(q);
        if (!nq || nq.length < 2) {
          status.textContent = "تلاش کے لیے کم از کم 2 حروف لکھیں۔";
          return;
        }
        const idxData = window.BOOK_SEARCH_INDEX;
        if (!idxData) {
          status.textContent = "تلاش کا انڈیکس لوڈ ہو رہا ہے...";
          return;
        }
        const matches = [];
        for (let i = 0; i < idxData.length; i++) {
          if (idxData[i].n.includes(nq)) {
            matches.push(idxData[i]);
            if (matches.length >= 60) break;
          }
        }
        status.textContent = matches.length ? `${matches.length}${matches.length === 60 ? "+" : ""} نتائج ملے:` : "کوئی نتیجہ نہیں ملا۔";
        matches.forEach((m) => {
          const a = document.createElement("a");
          a.className = "study-item-card";
          a.style.textDecoration = "none";
          a.style.color = "var(--text)";
          a.href = `${m.f}?page=${m.pid}&seg=${m.sid}`;
          a.innerHTML = `<div style="font-size:0.78rem;color:var(--accent);font-weight:700;">${m.pl} · ص ${m.pp} — ${m.ch}</div><div style="font-family:var(--font-ar);font-size:1.05rem;">${m.t}</div>`;
          list.appendChild(a);
        });
      }

      if (!window.BOOK_SEARCH_INDEX) {
        status.textContent = "مکمل کتاب کا انڈیکس لوڈ کیا جا رہا ہے...";
        const sc = document.createElement("script");
        sc.src = "assets/search-index.js";
        sc.onload = () => execSearch(inp.value);
        document.head.appendChild(sc);
      } else {
        status.textContent = "تلاش کے لیے کوئی لفظ لکھیں۔";
      }

      inp.oninput = (e) => execSearch(e.target.value);
      body.append(inp, status, list);
      setTimeout(() => inp.focus(), 50);
    });
  }

  /* ---- Click & Touch Handlers ---- */
  document.addEventListener("click", (ev) => {
    if (ev.target.closest("#sentence-action-bar")) return;

    const fnRef = ev.target.closest(".fn-ref");
    if (fnRef) {
      ev.preventDefault();
      ev.stopPropagation();
      const targetId = fnRef.getAttribute("data-fn-target");
      const targetEl = document.getElementById(targetId);
      const blockEl = targetEl ? (targetEl.closest(".block-footnote") || targetEl) : null;
      flashTarget(blockEl);
      return;
    }

    const fnBack = ev.target.closest(".fn-back");
    if (fnBack) {
      ev.preventDefault();
      ev.stopPropagation();
      const refId = fnBack.getAttribute("data-fn-back");
      const refEl = document.getElementById(refId);
      flashTarget(refEl);
      return;
    }

    const sent = ev.target.closest(".sentence-span");
    if (!sent) {
      if (!ev.target.closest(".study-modal")) closeSentenceBar();
      return;
    }

    if (state.tapToRead) {
      const segId = sent.getAttribute("data-seg");
      const art = sent.closest("article.book-page");
      if (!art) return;
      const pIdx = pages.findIndex((p) => p.page_id === art.getAttribute("data-page-id"));
      if (pIdx < 0) return;
      state.currentPageIdx = pIdx;
      const page = pages[pIdx];
      const segs = page.segments && page.segments.length ? page.segments : getPlayableSegments(page);
      const sIdx = segs.findIndex((s) => s.segment_id === segId);
      state.currentSegIdx = sIdx >= 0 ? sIdx : 0;
      startPlayback();
      return;
    }

    const selStr = window.getSelection ? window.getSelection().toString() : "";
    if (!selStr.trim()) {
      openSentenceBar(sent);
    }
  });

  // Mobile Touch Swipe for Single / Spread / Audio modes
  let touchStartX = 0;
  let touchStartY = 0;
  const readerEl = document.getElementById("main-reader");
  if (readerEl) {
    readerEl.addEventListener("touchstart", (e) => {
      if (e.touches.length === 1) {
        touchStartX = e.touches[0].clientX;
        touchStartY = e.touches[0].clientY;
      }
    }, { passive: true });

    readerEl.addEventListener("touchend", (e) => {
      if (!["single", "audio", "spread"].includes(state.mode)) return;
      if (e.changedTouches.length !== 1) return;
      const dx = e.changedTouches[0].clientX - touchStartX;
      const dy = e.changedTouches[0].clientY - touchStartY;
      if (Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 1.6) {
        const step = state.mode === "spread" && window.innerWidth >= 1020 ? 2 : 1;
        // RTL: swipe right-to-left (dx < 0) goes back/prev? Actually in RTL, page turns right->left or left->right:
        // Swiping toward right (dx > 0) advances forward in RTL reading flow!
        if (dx > 0) goToPage(Math.min(pages.length - 1, state.currentPageIdx + step));
        else goToPage(Math.max(0, state.currentPageIdx - step));
      }
    }, { passive: true });
  }

  /* ---- Wire Controls ---- */
  document.getElementById("btn-toggle-sidebar").onclick = () => document.getElementById("app-layout").classList.toggle("sidebar-hidden");
  document.getElementById("btn-settings").onclick = () => document.getElementById("settings-drawer").classList.toggle("open");
  document.getElementById("btn-fullscreen").onclick = () => setImmersive(!state.immersive);
  document.getElementById("btn-exit-immersive").onclick = () => setImmersive(false);

  document.getElementById("theme-select").onchange = (e) => {
    state.theme = e.target.value;
    document.documentElement.setAttribute("data-theme", state.theme);
    saveState();
  };
  document.getElementById("mode-select").onchange = (e) => {
    state.mode = e.target.value;
    applyMode();
    saveState();
  };
  document.getElementById("font-size-slider").oninput = (e) => {
    state.fontSize = Number(e.target.value);
    document.documentElement.style.setProperty("--font-size", state.fontSize + "px");
    saveState();
  };
  document.getElementById("line-height-slider").oninput = (e) => {
    state.lineHeight = Number(e.target.value);
    document.documentElement.style.setProperty("--line-height", String(state.lineHeight));
    saveState();
  };
  document.getElementById("toggle-autoscroll").onchange = (e) => { state.autoScroll = e.target.checked; saveState(); };
  document.getElementById("toggle-highlight").onchange = (e) => {
    state.highlight = e.target.checked;
    document.body.setAttribute("data-highlight", state.highlight ? "on" : "off");
    if (!state.highlight) clearHighlights();
    saveState();
  };
  document.getElementById("toggle-taptoread").onchange = (e) => {
    state.tapToRead = e.target.checked;
    document.body.setAttribute("data-taptoread", state.tapToRead ? "on" : "off");
    saveState();
  };
  document.getElementById("toggle-footnotes").onchange = (e) => { state.readFootnotes = e.target.checked; saveState(); };
  document.getElementById("speed-select").onchange = (e) => { state.speed = parseFloat(e.target.value); audioEl.playbackRate = state.speed; saveState(); };
  document.getElementById("volume-slider").oninput = (e) => { state.volume = parseFloat(e.target.value); audioEl.volume = state.volume; saveState(); };
  document.getElementById("btn-bookmark").onclick = () => {
    const idx = state.bookmarks.indexOf(state.currentPageIdx);
    if (idx >= 0) state.bookmarks.splice(idx, 1);
    else state.bookmarks.push(state.currentPageIdx);
    renderBookmarks();
    saveState();
    showToast(idx >= 0 ? "بک مارک ہٹا دیا گیا" : "صفحہ بک مارک ہو گیا ★");
  };
  document.getElementById("search-input").oninput = (e) => runSearch(e.target.value);
  document.getElementById("btn-search-clear").onclick = () => { document.getElementById("search-input").value = ""; runSearch(""); };

  const tashkeelBtn = document.getElementById("btn-tashkeel");
  if (tashkeelBtn) {
    tashkeelBtn.onclick = () => {
      state.tashkeel = !state.tashkeel;
      applyTashkeel();
      saveState();
      showToast(state.tashkeel ? "اعراب ظاہر کر دیے گئے" : "اعراب چھپا دیے گئے");
    };
  }

  const loopBtn = document.getElementById("btn-loop-sent");
  if (loopBtn) {
    loopBtn.onclick = () => {
      state.loopSentence = !state.loopSentence;
      loopBtn.classList.toggle("btn-active-pill", state.loopSentence);
      showToast(state.loopSentence ? "تکرارِ جملہ (A-B Loop) فعال" : "تکرارِ جملہ بند");
    };
  }

  const sleepSel = document.getElementById("sleep-timer-select");
  if (sleepSel) {
    sleepSel.onchange = (e) => {
      clearTimeout(state.sleepTimerId);
      state.sleepEndOfPage = false;
      const val = e.target.value;
      if (val === "page") {
        state.sleepEndOfPage = true;
        showToast("آڈیو اس صفحے کے اختتام پر رک جائے گی");
      } else {
        const mins = parseInt(val, 10) || 0;
        if (mins > 0) {
          state.sleepTimerId = setTimeout(() => {
            stopPlayback();
            sleepSel.value = "0";
            showToast("نیند کا ٹائمر مکمل ہو گیا");
          }, mins * 60 * 1000);
          showToast(`ٹائمر سیٹ: ${mins} منٹ`);
        }
      }
    };
  }

  const minDockBtn = document.getElementById("btn-dock-min");
  const audioDockEl = document.querySelector("footer.audio-dock");
  if (minDockBtn && audioDockEl) {
    minDockBtn.onclick = () => {
      state.dockMinimized = !state.dockMinimized;
      audioDockEl.classList.toggle("dock-minimized", state.dockMinimized);
      minDockBtn.textContent = state.dockMinimized ? "🔼" : "🔽";
      saveState();
    };
  }

  // Modal Triggers
  const gBtn = document.getElementById("btn-open-glossary");
  if (gBtn) gBtn.onclick = openGlossaryModal;
  const fBtn = document.getElementById("btn-open-flashcards");
  if (fBtn) fBtn.onclick = openFlashcardsModal;
  const nBtn = document.getElementById("btn-open-notes");
  if (nBtn) nBtn.onclick = openNotesManagerModal;
  const gsBtn = document.getElementById("btn-open-global-search");
  if (gsBtn) gsBtn.onclick = openGlobalSearchModal;
  const modalCloseBtn = document.getElementById("study-modal-close");
  if (modalCloseBtn) modalCloseBtn.onclick = closeStudyModal;
  const modalOverlay = document.getElementById("study-modal-overlay");
  if (modalOverlay) {
    modalOverlay.onclick = (e) => { if (e.target === modalOverlay) closeStudyModal(); };
  }

  // Sentence Bar Buttons
  document.getElementById("sab-play")?.addEventListener("click", () => {
    if (!activeSentenceEl) return;
    const info = getSentenceLocation(activeSentenceEl);
    if (info.pIdx >= 0) {
      state.currentPageIdx = info.pIdx;
      const page = pages[info.pIdx];
      const segs = page.segments && page.segments.length ? page.segments : getPlayableSegments(page);
      const sIdx = segs.findIndex((s) => s.segment_id === info.segId);
      state.currentSegIdx = sIdx >= 0 ? sIdx : 0;
      startPlayback();
    }
    closeSentenceBar();
  });
  document.getElementById("sab-loop")?.addEventListener("click", () => {
    if (!activeSentenceEl) return;
    state.loopSentence = true;
    loopBtn?.classList.add("btn-active-pill");
    const info = getSentenceLocation(activeSentenceEl);
    if (info.pIdx >= 0) {
      state.currentPageIdx = info.pIdx;
      const page = pages[info.pIdx];
      const segs = page.segments && page.segments.length ? page.segments : getPlayableSegments(page);
      const sIdx = segs.findIndex((s) => s.segment_id === info.segId);
      state.currentSegIdx = sIdx >= 0 ? sIdx : 0;
      startPlayback();
    }
    closeSentenceBar();
    showToast("اس جملے کی تکرار شروع ہو گئی 🔁");
  });
  document.getElementById("sab-hl-yellow")?.addEventListener("click", () => setSentenceHighlight("yellow"));
  document.getElementById("sab-hl-green")?.addEventListener("click", () => setSentenceHighlight("green"));
  document.getElementById("sab-hl-blue")?.addEventListener("click", () => setSentenceHighlight("blue"));
  document.getElementById("sab-hl-clear")?.addEventListener("click", () => setSentenceHighlight(""));
  document.getElementById("sab-note")?.addEventListener("click", () => { if (activeSentenceEl) openNoteEditor(activeSentenceEl); closeSentenceBar(); });
  document.getElementById("sab-copy")?.addEventListener("click", () => {
    if (!activeSentenceEl) return;
    const info = getSentenceLocation(activeSentenceEl);
    const citation = `«${info.text}»\n— (${bookTitle}، ${partMeta.label}، صفحہ ${info.printedPage})`;
    navigator.clipboard?.writeText(citation).then(() => showToast("حوالے سمیت کاپی ہو گیا ✓")).catch(() => showToast("کاپی کرنے میں دشواری"));
    closeSentenceBar();
  });
  document.getElementById("sab-close")?.addEventListener("click", closeSentenceBar);

  function togglePlayPause() {
    if (state.isPlaying) {
      state.isPlaying = false;
      audioEl.pause();
      if ("speechSynthesis" in window) window.speechSynthesis.pause();
      syncPill.textContent = "توقف";
    } else if (audioEl.paused && audioEl.currentTime > 0 && chooseEngineForPage(pages[state.currentPageIdx]) === "embedded") {
      audioEl.play();
      state.isPlaying = true;
      syncPill.textContent = "جاری";
    } else {
      startPlayback();
    }
  }

  document.getElementById("btn-play").onclick = () => {
    if (audioEl.paused && audioEl.currentTime > 0 && chooseEngineForPage(pages[state.currentPageIdx]) === "embedded") {
      audioEl.play();
      state.isPlaying = true;
      syncPill.textContent = "جاری";
    } else {
      startPlayback();
    }
  };
  document.getElementById("btn-pause").onclick = () => {
    state.isPlaying = false;
    audioEl.pause();
    if ("speechSynthesis" in window) window.speechSynthesis.pause();
    syncPill.textContent = "توقف";
  };
  document.getElementById("btn-stop").onclick = stopPlayback;
  document.getElementById("btn-prev-page").onclick = () => {
    stopPlayback();
    const step = state.mode === "spread" && window.innerWidth >= 1020 ? 2 : 1;
    goToPage(Math.max(0, state.currentPageIdx - step));
  };
  document.getElementById("btn-next-page").onclick = () => {
    stopPlayback();
    const step = state.mode === "spread" && window.innerWidth >= 1020 ? 2 : 1;
    goToPage(Math.min(pages.length - 1, state.currentPageIdx + step));
  };
  document.getElementById("btn-prev-sent").onclick = () => {
    state.currentSegIdx = Math.max(0, state.currentSegIdx - 1);
    startPlayback();
  };
  document.getElementById("btn-next-sent").onclick = () => {
    state.currentSegIdx += 1;
    startPlayback();
  };

  document.addEventListener("keydown", (ev) => {
    const tag = (ev.target && ev.target.tagName) ? ev.target.tagName.toLowerCase() : "";
    if (tag === "input" || tag === "textarea" || tag === "select") return;
    if (ev.code === "Space") {
      ev.preventDefault();
      togglePlayPause();
    } else if (ev.code === "Escape") {
      closeStudyModal();
      closeSentenceBar();
    }
  });

  // Init
  loadSavedState();

  let deepLinkIdx = -1;
  let deepLinkSeg = "";
  try {
    const params = new URLSearchParams(window.location.search);
    let targetPid = params.get("page");
    deepLinkSeg = params.get("seg") || "";
    if (!targetPid && window.location.hash && window.location.hash.startsWith("#page-")) {
      targetPid = window.location.hash.replace("#page-", "");
    }
    if (targetPid) {
      deepLinkIdx = pages.findIndex((p) => p.page_id === targetPid);
      if (deepLinkIdx >= 0) {
        state.currentPageIdx = deepLinkIdx;
        state.currentSegIdx = 0;
      }
    }
  } catch (_) {}

  document.documentElement.setAttribute("data-theme", state.theme);
  document.getElementById("theme-select").value = state.theme;
  document.getElementById("mode-select").value = state.mode;
  document.getElementById("speed-select").value = String(state.speed);
  document.getElementById("volume-slider").value = String(state.volume);
  document.getElementById("font-size-slider").value = String(state.fontSize);
  document.getElementById("line-height-slider").value = String(state.lineHeight);
  document.documentElement.style.setProperty("--font-size", state.fontSize + "px");
  document.documentElement.style.setProperty("--line-height", String(state.lineHeight));
  document.getElementById("toggle-autoscroll").checked = Boolean(state.autoScroll);
  document.getElementById("toggle-highlight").checked = Boolean(state.highlight);
  document.body.setAttribute("data-highlight", state.highlight ? "on" : "off");
  document.getElementById("toggle-taptoread").checked = Boolean(state.tapToRead);
  document.getElementById("toggle-footnotes").checked = Boolean(state.readFootnotes);

  if (state.dockMinimized && audioDockEl && minDockBtn) {
    audioDockEl.classList.add("dock-minimized");
    minDockBtn.textContent = "🔼";
  }

  if (window.innerWidth <= 820) {
    document.getElementById("app-layout").classList.add("sidebar-hidden");
  }

  populateNavigation();
  renderBookmarks();
  applyMode();
  applyTashkeel();
  applySavedHighlightsAndNotes();
  saveState();

  if (deepLinkIdx >= 0) {
    const el = document.getElementById("page-" + pages[deepLinkIdx].page_id);
    if (el) setTimeout(() => el.scrollIntoView({ behavior: "smooth", block: "start" }), 120);
    if (deepLinkSeg) {
      setTimeout(() => highlightSegment(deepLinkSeg, -1), 220);
    }
  }

  populateVoices();
  if ("speechSynthesis" in window) {
    window.speechSynthesis.onvoiceschanged = populateVoices;
  }

  if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1")) {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }
})();
