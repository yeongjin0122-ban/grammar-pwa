/**
 * Main SPA controller for 나만의 영어 문법 문제은행 PWA
 */

(function () {
  "use strict";

  const S = window.GrammarStorage;
  const $ = (id) => document.getElementById(id);

  let state = S.loadState();
  let activeTab = "review";
  let quiz = null; // { questions: [], index: 0, modeLabel: "", answers: { [id]: { picked, isCorrect } }, revealExp: { [id]: bool }, pendingNoAnsPick: null }
  let toastTimer = null;

  /* ==================== THEME & PWA ==================== */
  function resolveTheme(pref) {
    if (pref === "dark" || pref === "light") return pref;
    return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }

  function applyTheme(pref) {
    state.prefs.theme = pref || "auto";
    const eff = resolveTheme(state.prefs.theme);
    document.documentElement.setAttribute("data-theme", eff);
    $("theme-icon").textContent = eff === "dark" ? "☀️" : "🌙";
    document.querySelectorAll("#theme-pills .pill-choice").forEach((b) => {
      b.classList.toggle("active", b.dataset.theme === state.prefs.theme);
    });
    S.saveState(state);
  }

  function showToast(msg) {
    const el = $("toast");
    el.textContent = msg;
    el.classList.remove("hidden");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add("hidden"), 2800);
  }

  function registerServiceWorker() {
    if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1")) {
      navigator.serviceWorker.register("./sw.js").catch((err) => {
        console.warn("SW registration skipped:", err);
      });
    }
  }

  /* ==================== NAVIGATION ==================== */
  function switchTab(tab) {
    activeTab = tab;
    document.querySelectorAll(".tab-view").forEach((v) => v.classList.remove("active"));
    $(`tab-${tab}`).classList.add("active");

    document.querySelectorAll(".nav-btn, .bnav-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.tab === tab);
    });

    if (tab === "review") {
      if (!quiz) renderSetupDashboard();
    } else if (tab === "manage") {
      renderManageView();
    }
  }

  /* ==================== DASHBOARD (TAB 1A) ==================== */
  function populateCategoryDropdowns() {
    const cats = Array.from(new Set(state.questions.map((q) => q.category).filter(Boolean))).sort();
    const sources = Array.from(new Set(state.questions.map((q) => q.source).filter(Boolean))).sort();

    // Review category select
    const revSel = $("review-cat-filter");
    const prevRev = revSel.value;
    revSel.innerHTML =
      `<option value="all">전체 카테고리 (${state.questions.length}문항)</option>` +
      cats
        .map((c) => {
          const cnt = state.questions.filter((q) => q.category === c).length;
          return `<option value="${S.escapeHtml(c)}">${S.escapeHtml(c)} (${cnt}문항)</option>`;
        })
        .join("");
    if (cats.includes(prevRev)) revSel.value = prevRev;

    // Manage source & category selects
    const mSrc = $("filter-source");
    const prevSrc = mSrc.value;
    mSrc.innerHTML =
      `<option value="all">모든 출처</option>` +
      sources.map((s) => `<option value="${S.escapeHtml(s)}">${S.escapeHtml(s)}</option>`).join("");
    if (sources.includes(prevSrc)) mSrc.value = prevSrc;

    const mCat = $("filter-category");
    const prevCat = mCat.value;
    mCat.innerHTML =
      `<option value="all">모든 카테고리</option>` +
      cats.map((c) => `<option value="${S.escapeHtml(c)}">${S.escapeHtml(c)}</option>`).join("");
    if (cats.includes(prevCat)) mCat.value = prevCat;
  }

  function renderSetupDashboard() {
    $("review-setup").classList.remove("hidden");
    $("review-active").classList.add("hidden");
    $("review-summary").classList.add("hidden");

    const now = new Date();
    $("today-date-pill").textContent = `${now.getFullYear()}.${String(now.getMonth() + 1).padStart(2, "0")}.${String(now.getDate()).padStart(2, "0")}`;

    const total = state.questions.length;
    let todaySolved = 0;
    let wrongQ = 0;
    let noAnsQ = 0;

    state.questions.forEach((q) => {
      const st = S.getStat(state, q.id);
      if (S.isToday(st.lastSolved)) todaySolved += 1;
      if (st.wrong > 0) wrongQ += 1;
      if (q.answer === null) noAnsQ += 1;
    });

    $("stat-total-q").textContent = String(total);
    $("stat-today-solved").textContent = String(todaySolved);
    $("stat-wrong-q").textContent = String(wrongQ);
    $("stat-no-ans").textContent = String(noAnsQ);
    $("quick-wrong-cnt").textContent = String(wrongQ);
    $("btn-quick-wrong").disabled = wrongQ === 0;

    if (noAnsQ > 0) {
      $("quick-noans-cnt").textContent = String(noAnsQ);
      $("btn-quick-noans").classList.remove("hidden");
    } else {
      $("btn-quick-noans").classList.add("hidden");
    }

    // Restore saved prefs
    document.querySelectorAll("#count-pills .pill-choice").forEach((b) => {
      b.classList.toggle("active", b.dataset.count === String(state.prefs.quizCount));
    });
    document.querySelectorAll("#mode-pills .pill-choice").forEach((b) => {
      b.classList.toggle("active", b.dataset.mode === state.prefs.quizMode);
    });
    $("chk-hide-exp-setup").checked = Boolean(state.prefs.hideExplanation);
    $("chk-hide-exp-live").checked = Boolean(state.prefs.hideExplanation);

    populateCategoryDropdowns();
  }

  /* ==================== QUIZ ENGINE (TAB 1B & 1C) ==================== */
  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function startQuizSession(customPool, modeOverride, labelOverride) {
    let pool = customPool ? customPool.slice() : state.questions.slice();
    if (!customPool) {
      const cat = $("review-cat-filter").value;
      if (cat && cat !== "all") {
        pool = pool.filter((q) => q.category === cat);
      }
    }

    if (pool.length === 0) {
      showToast("출제할 문항이 없습니다. 문제를 추가하거나 필터를 확인해 주세요.");
      return;
    }

    const mode = modeOverride || state.prefs.quizMode || "random";
    let modeLabel = labelOverride || "";

    if (mode === "most_wrong") {
      pool.sort((a, b) => {
        const sa = S.getStat(state, a.id);
        const sb = S.getStat(state, b.id);
        if (sb.wrong !== sa.wrong) return sb.wrong - sa.wrong;
        const ta = sa.lastSolved ? Date.parse(sa.lastSolved) : 0;
        const tb = sb.lastSolved ? Date.parse(sb.lastSolved) : 0;
        return ta - tb;
      });
      if (!modeLabel) modeLabel = "틀린 횟수 많은 순";
    } else if (mode === "least_recent") {
      pool.sort((a, b) => {
        const ta = S.getStat(state, a.id).lastSolved ? Date.parse(S.getStat(state, a.id).lastSolved) : 0;
        const tb = S.getStat(state, b.id).lastSolved ? Date.parse(S.getStat(state, b.id).lastSolved) : 0;
        return ta - tb;
      });
      if (!modeLabel) modeLabel = "오래 안 푼 순";
    } else {
      pool = shuffle(pool);
      if (!modeLabel) modeLabel = "랜덤";
    }

    if (!customPool) {
      const cntPref = String(state.prefs.quizCount || "10");
      if (cntPref !== "all") {
        const limit = parseInt(cntPref, 10);
        if (!Number.isNaN(limit) && limit > 0) {
          pool = pool.slice(0, limit);
        }
      }
    }

    quiz = {
      questions: pool,
      index: 0,
      modeLabel,
      answers: {},
      revealExp: {},
      pendingNoAnsPick: null
    };

    switchTab("review");
    $("review-setup").classList.add("hidden");
    $("review-summary").classList.add("hidden");
    $("review-active").classList.remove("hidden");
    $("chk-hide-exp-live").checked = Boolean(state.prefs.hideExplanation);
    renderCurrentQuestion();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function renderCurrentQuestion() {
    if (!quiz) return;
    // Always sync question reference with latest state (in case user edited it)
    const rawQ = quiz.questions[quiz.index];
    const q = state.questions.find((x) => x.id === rawQ.id) || rawQ;
    quiz.questions[quiz.index] = q;

    const total = quiz.questions.length;
    const pos = quiz.index + 1;
    $("quiz-progress-text").textContent = `${pos} / ${total}`;
    $("quiz-mode-badge").textContent = quiz.modeLabel;
    $("quiz-progress-bar").style.width = `${Math.round((pos / total) * 100)}%`;

    $("q-category-badge").textContent = q.category;
    $("q-source-badge").textContent = q.source;

    const st = S.getStat(state, q.id);
    $("q-history-badge").textContent = `맞힘 ${st.correct} · 틀림 ${st.wrong}${st.lastSolved ? ` · 최근 ${S.formatDateShort(st.lastSolved)}` : ""}`;

    $("q-stem").innerHTML = S.renderQuestionHTML(q.question);

    const record = quiz.answers[q.id];
    const choicesBox = $("q-choices");
    const isShortChoices = q.choices.every((c) => c.length <= 24);
    choicesBox.className = `choices-list${isShortChoices ? " choices-2col" : ""}`;
    choicesBox.innerHTML = "";

    q.choices.forEach((text, i) => {
      const num = i + 1;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "choice-btn";

      let icon = "";
      if (record) {
        btn.disabled = true;
        if (num === q.answer) {
          btn.classList.add("is-correct");
          icon = "✓";
        } else if (num === record.picked && !record.isCorrect) {
          btn.classList.add("is-wrong");
          icon = "✕";
        }
      } else if (quiz.pendingNoAnsPick === num) {
        btn.classList.add("is-selected");
      }

      btn.innerHTML = `<span>${S.renderQuestionHTML(text)}</span><span class="choice-mark-icon">${icon}</span>`;
      btn.addEventListener("click", () => handleChoiceTap(q, num));
      choicesBox.appendChild(btn);
    });

    // No-answer inline setter
    const noansBox = $("q-noans-box");
    if (!record && q.answer === null && quiz.pendingNoAnsPick !== null) {
      noansBox.classList.remove("hidden");
      renderNoAnsPicker(q);
    } else {
      noansBox.classList.add("hidden");
    }

    // Feedback & Explanation
    const fb = $("q-feedback");
    if (record) {
      fb.classList.remove("hidden", "ok", "err");
      fb.classList.add(record.isCorrect ? "ok" : "err");
      const ansCircle = S.CIRCLES[q.answer - 1] || `${q.answer}번`;
      $("feedback-verdict").textContent = record.isCorrect
        ? `정답입니다! (${ansCircle})`
        : `오답입니다 — 정답은 ${ansCircle}`;

      const hideExp = Boolean(state.prefs.hideExplanation) && !quiz.revealExp[q.id];
      const expBody = $("feedback-exp-body");
      const revealBtn = $("btn-reveal-exp");

      if (hideExp) {
        expBody.classList.add("hidden");
        revealBtn.classList.remove("hidden");
        revealBtn.textContent = q.explanation ? "해설 보기" : "해설 확인";
      } else {
        revealBtn.classList.add("hidden");
        expBody.classList.remove("hidden");
        if (q.explanation) {
          expBody.innerHTML = S.renderQuestionHTML(q.explanation);
        } else {
          expBody.innerHTML = `<span class="muted-text">등록된 해설이 없습니다. 우측 <strong>수정/해설편집</strong> 버튼으로 해설을 추가할 수 있습니다.</span>`;
        }
      }
    } else {
      fb.classList.add("hidden");
    }

    $("btn-prev-q").disabled = quiz.index === 0;
    $("btn-next-q").textContent = quiz.index === total - 1 ? "결과 보기 ✓" : "다음 문제 →";
  }

  function handleChoiceTap(q, pickedNum) {
    if (!quiz || quiz.answers[q.id]) return;

    if (q.answer === null) {
      // Prompt user inline to register the official answer & immediately grade
      quiz.pendingNoAnsPick = pickedNum;
      renderCurrentQuestion();
      $("q-noans-box").scrollIntoView({ behavior: "smooth", block: "nearest" });
      return;
    }

    const isCorrect = pickedNum === q.answer;
    S.recordResult(state, q.id, isCorrect);
    quiz.answers[q.id] = { picked: pickedNum, isCorrect };
    renderCurrentQuestion();
  }

  function renderNoAnsPicker(q) {
    const grp = $("noans-pick-group");
    grp.innerHTML = "";
    const selected = Number(grp.dataset.selected || quiz.pendingNoAnsPick || 1);
    grp.dataset.selected = String(selected);

    q.choices.forEach((_, idx) => {
      const n = idx + 1;
      const b = document.createElement("button");
      b.type = "button";
      b.className = `ans-pick-btn${n === selected ? " active" : ""}`;
      b.textContent = S.CIRCLES[idx] || String(n);
      b.addEventListener("click", () => {
        grp.dataset.selected = String(n);
        grp.querySelectorAll(".ans-pick-btn").forEach((el, k) => {
          el.classList.toggle("active", k + 1 === n);
        });
      });
      grp.appendChild(b);
    });
    $("noans-exp-input").value = q.explanation || "";
  }

  function showQuizSummary() {
    if (!quiz) return;
    $("review-active").classList.add("hidden");
    $("review-summary").classList.remove("hidden");

    const answeredList = quiz.questions.filter((q) => quiz.answers[q.id]);
    const correctCnt = answeredList.filter((q) => quiz.answers[q.id].isCorrect).length;
    const wrongList = answeredList.filter((q) => !quiz.answers[q.id].isCorrect);
    const total = quiz.questions.length;
    const acc = answeredList.length > 0 ? Math.round((correctCnt / answeredList.length) * 100) : 0;

    $("res-accuracy").textContent = `${acc}%`;
    $("res-subtitle").textContent = `총 ${total}문항 중 ${answeredList.length}문항 채점 · 맞힘 ${correctCnt} · 틀림 ${wrongList.length}`;

    const wrongSec = $("res-wrong-section");
    const retryBtn = $("btn-retry-session-wrong");
    const listBox = $("res-wrong-list");

    if (wrongList.length > 0) {
      wrongSec.classList.remove("hidden");
      retryBtn.classList.remove("hidden");
      listBox.innerHTML = wrongList
        .map((q) => {
          const ansCircle = S.CIRCLES[q.answer - 1] || `${q.answer}번`;
          return `
            <div class="res-wrong-item">
              <div style="margin-bottom:4px;"><strong>${S.escapeHtml(q.source)}</strong> · <span class="badge badge-cat">${S.escapeHtml(q.category)}</span> · 정답 <strong>${ansCircle}</strong></div>
              <div>${S.renderQuestionHTML(q.question)}</div>
            </div>`;
        })
        .join("");
      retryBtn.onclick = () => startQuizSession(wrongList, "random", "방금 틀린 문제 복습");
    } else {
      wrongSec.classList.add("hidden");
      retryBtn.classList.add("hidden");
    }
  }

  /* ==================== MANAGE & WRONG NOTE (TAB 2) ==================== */
  function renderManageView() {
    populateCategoryDropdowns();

    const qText = ($("filter-search").value || "").trim().toLowerCase();
    const srcVal = $("filter-source").value;
    const catVal = $("filter-category").value;
    const stVal = $("filter-status").value;
    const sortVal = $("filter-sort").value;

    let list = state.questions.slice();

    if (srcVal !== "all") list = list.filter((q) => q.source === srcVal);
    if (catVal !== "all") list = list.filter((q) => q.category === catVal);
    if (stVal === "wrong") list = list.filter((q) => S.getStat(state, q.id).wrong > 0);
    if (stVal === "no_answer") list = list.filter((q) => q.answer === null);
    if (stVal === "unsolved") list = list.filter((q) => !S.getStat(state, q.id).lastSolved);

    if (qText) {
      list = list.filter((q) => {
        const hay = `${q.source} ${q.category} ${q.question} ${q.explanation} ${q.choices.join(" ")}`.toLowerCase();
        return hay.includes(qText);
      });
    }

    if (sortVal === "wrong_desc") {
      list.sort((a, b) => S.getStat(state, b.id).wrong - S.getStat(state, a.id).wrong);
    } else if (sortVal === "least_recent") {
      list.sort((a, b) => {
        const ta = S.getStat(state, a.id).lastSolved ? Date.parse(S.getStat(state, a.id).lastSolved) : 0;
        const tb = S.getStat(state, b.id).lastSolved ? Date.parse(S.getStat(state, b.id).lastSolved) : 0;
        return ta - tb;
      });
    } else if (sortVal === "acc_asc") {
      const accOf = (id) => {
        const s = S.getStat(state, id);
        const tot = s.correct + s.wrong;
        return tot === 0 ? 1.1 : s.correct / tot;
      };
      list.sort((a, b) => accOf(a.id) - accOf(b.id));
    }

    const totalWrong = state.questions.filter((q) => S.getStat(state, q.id).wrong > 0).length;
    $("manage-count-text").textContent = `표시 ${list.length}문항 / 전체 ${state.questions.length}문항 (틀린 이력 ${totalWrong}문항)`;
    $("btn-manage-wrong-quiz").disabled = totalWrong === 0;

    const container = $("manage-list");
    if (list.length === 0) {
      container.innerHTML = `<div class="empty-state">조건에 해당하는 문항이 없습니다.</div>`;
      return;
    }

    container.innerHTML = "";
    list.forEach((q) => {
      const st = S.getStat(state, q.id);
      const ansBadge =
        q.answer !== null
          ? `<span class="badge badge-ok">정답 ${S.CIRCLES[q.answer - 1] || q.answer}</span>`
          : `<span class="badge badge-warn">정답 미입력</span>`;
      const wrongBadge = st.wrong > 0 ? `<span class="badge badge-err">오답 ${st.wrong}회</span>` : "";

      const card = document.createElement("div");
      card.className = "m-card";
      card.innerHTML = `
        <div class="m-card-top">
          <div class="m-badges">
            <span class="badge badge-cat">${S.escapeHtml(q.category)}</span>
            <span class="badge badge-src">${S.escapeHtml(q.source)}</span>
            ${ansBadge}
            ${wrongBadge}
          </div>
          <div class="m-stats">맞힘 ${st.correct} · 틀림 ${st.wrong} · 최근 ${S.formatDateShort(st.lastSolved)}</div>
        </div>
        <div class="m-question">${S.renderQuestionHTML(q.question)}</div>
        <div class="m-choices">${q.choices.map((c) => `<span>${S.renderQuestionHTML(c)}</span>`).join("")}</div>
        ${q.explanation ? `<div class="m-exp">${S.renderQuestionHTML(q.explanation)}</div>` : ""}
        <div class="m-actions">
          <button type="button" class="btn btn-ghost btn-sm" data-act="solve">이 문제 풀기</button>
          <button type="button" class="btn btn-primary btn-sm" data-act="edit">${q.answer === null ? "정답·해설 입력" : "수정"}</button>
          <button type="button" class="btn btn-danger-soft btn-sm" data-act="del">삭제</button>
        </div>
      `;

      card.querySelector('[data-act="solve"]').addEventListener("click", () => {
        startQuizSession([q], "random", "선택 문항 집중 복습");
      });
      card.querySelector('[data-act="edit"]').addEventListener("click", () => openEditModal(q));
      card.querySelector('[data-act="del"]').addEventListener("click", () => {
        if (!confirm(`"${q.source}" 문항을 삭제하시겠습니까?`)) return;
        S.deleteQuestion(state, q.id);
        renderManageView();
        showToast("문항을 삭제했습니다.");
      });

      container.appendChild(card);
    });
  }

  /* ==================== MODALS ==================== */
  function openModal(id) {
    $(id).classList.remove("hidden");
  }
  function closeModal(id) {
    $(id).classList.add("hidden");
  }

  function openEditModal(q) {
    const isNew = !q;
    $("modal-edit-title").textContent = isNew ? "새 문법 문제 추가" : "문제 수정 · 정답/해설 입력";
    $("edit-id").value = isNew ? "" : q.id;
    $("edit-custom-id").value = isNew ? "" : q.id;
    $("edit-custom-id").disabled = !isNew;
    $("edit-source").value = isNew ? "" : q.source;
    $("edit-category").value = isNew ? "" : q.category;
    $("edit-question").value = isNew ? "" : q.question;
    $("edit-c1").value = isNew ? "① " : q.choices[0] || "";
    $("edit-c2").value = isNew ? "② " : q.choices[1] || "";
    $("edit-c3").value = isNew ? "" : q.choices[2] || "";
    $("edit-c4").value = isNew ? "" : q.choices[3] || "";
    $("edit-answer").value = isNew || q.answer === null ? "" : String(q.answer);
    $("edit-explanation").value = isNew ? "" : q.explanation || "";

    const resetBtn = $("btn-reset-q-stat");
    if (!isNew) {
      resetBtn.classList.remove("hidden");
      resetBtn.onclick = () => {
        if (!confirm("이 문항의 맞힘/틀림 횟수와 마지막 풀이 날짜를 초기화할까요?")) return;
        delete state.stats[q.id];
        S.saveState(state);
        showToast("이 문항의 학습 기록을 초기화했습니다.");
        if (activeTab === "manage") renderManageView();
        if (quiz) renderCurrentQuestion();
      };
    } else {
      resetBtn.classList.add("hidden");
    }

    openModal("modal-edit");
  }

  /* ==================== EVENT BINDING ==================== */
  function bindEvents() {
    // Tabs
    document.querySelectorAll(".nav-btn, .bnav-btn").forEach((btn) => {
      btn.addEventListener("click", () => switchTab(btn.dataset.tab));
    });

    // Theme toggle in header & settings
    $("btn-theme-toggle").addEventListener("click", () => {
      const cur = resolveTheme(state.prefs.theme);
      applyTheme(cur === "dark" ? "light" : "dark");
    });
    document.querySelectorAll("#theme-pills .pill-choice").forEach((btn) => {
      btn.addEventListener("click", () => applyTheme(btn.dataset.theme));
    });

    // Quiz setup pills
    document.querySelectorAll("#count-pills .pill-choice").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.prefs.quizCount = btn.dataset.count;
        S.saveState(state);
        document.querySelectorAll("#count-pills .pill-choice").forEach((b) => b.classList.toggle("active", b === btn));
      });
    });
    document.querySelectorAll("#mode-pills .pill-choice").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.prefs.quizMode = btn.dataset.mode;
        S.saveState(state);
        document.querySelectorAll("#mode-pills .pill-choice").forEach((b) => b.classList.toggle("active", b === btn));
      });
    });

    // Hide explanation toggles (synced)
    $("chk-hide-exp-setup").addEventListener("change", (e) => {
      state.prefs.hideExplanation = e.target.checked;
      $("chk-hide-exp-live").checked = e.target.checked;
      S.saveState(state);
    });
    $("chk-hide-exp-live").addEventListener("change", (e) => {
      state.prefs.hideExplanation = e.target.checked;
      $("chk-hide-exp-setup").checked = e.target.checked;
      S.saveState(state);
      if (quiz) renderCurrentQuestion();
    });

    // Launch quizzes
    $("btn-start-review").addEventListener("click", () => startQuizSession(null));

    const launchWrongQuiz = () => {
      const wrongPool = state.questions.filter((q) => S.getStat(state, q.id).wrong > 0);
      if (!wrongPool.length) {
        showToast("틀린 이력이 있는 문항이 아직 없습니다.");
        return;
      }
      startQuizSession(wrongPool, "most_wrong", "틀린 문제 집중 복습");
    };
    $("btn-quick-wrong").addEventListener("click", launchWrongQuiz);
    $("btn-manage-wrong-quiz").addEventListener("click", launchWrongQuiz);

    $("btn-quick-noans").addEventListener("click", () => {
      switchTab("manage");
      $("filter-status").value = "no_answer";
      renderManageView();
    });

    // Active quiz buttons
    $("btn-exit-quiz").addEventListener("click", () => {
      quiz = null;
      renderSetupDashboard();
    });
    $("btn-prev-q").addEventListener("click", () => {
      if (quiz && quiz.index > 0) {
        quiz.index -= 1;
        quiz.pendingNoAnsPick = null;
        renderCurrentQuestion();
      }
    });
    $("btn-next-q").addEventListener("click", () => {
      if (!quiz) return;
      if (quiz.index < quiz.questions.length - 1) {
        quiz.index += 1;
        quiz.pendingNoAnsPick = null;
        renderCurrentQuestion();
        window.scrollTo({ top: 0, behavior: "smooth" });
      } else {
        showQuizSummary();
      }
    });
    $("btn-reveal-exp").addEventListener("click", () => {
      if (!quiz) return;
      const q = quiz.questions[quiz.index];
      quiz.revealExp[q.id] = true;
      renderCurrentQuestion();
    });
    $("btn-edit-current-q").addEventListener("click", () => {
      if (!quiz) return;
      openEditModal(quiz.questions[quiz.index]);
    });
    $("btn-noans-save").addEventListener("click", () => {
      if (!quiz) return;
      const q = quiz.questions[quiz.index];
      const realAns = Number($("noans-pick-group").dataset.selected || 1);
      const exp = $("noans-exp-input").value.trim();
      const updated = S.upsertQuestion(
        state,
        Object.assign({}, q, { answer: realAns, explanation: exp }),
        true
      );
      quiz.questions[quiz.index] = updated;
      const picked = quiz.pendingNoAnsPick;
      quiz.pendingNoAnsPick = null;
      const isCorrect = picked === updated.answer;
      S.recordResult(state, updated.id, isCorrect);
      quiz.answers[updated.id] = { picked, isCorrect };
      renderCurrentQuestion();
      showToast("정답과 해설을 저장하고 채점했습니다!");
    });
    $("btn-back-setup").addEventListener("click", () => {
      quiz = null;
      renderSetupDashboard();
    });

    // Manage filters
    ["filter-search", "filter-source", "filter-category", "filter-status", "filter-sort"].forEach((id) => {
      $(id).addEventListener(id === "filter-search" ? "input" : "change", renderManageView);
    });

    // Modals open/close
    $("btn-open-add-modal").addEventListener("click", () => openEditModal(null));
    $("btn-open-json-paste").addEventListener("click", () => {
      $("json-paste-input").value = "";
      openModal("modal-json");
    });
    document.querySelectorAll("[data-close-modal]").forEach((btn) => {
      btn.addEventListener("click", () => closeModal(btn.dataset.closeModal));
    });
    document.querySelectorAll(".modal-backdrop").forEach((bd) => {
      bd.addEventListener("click", (e) => {
        if (e.target === bd) bd.classList.add("hidden");
      });
    });

    // Helper buttons in Question editor (<u> underline & blank)
    $("btn-wrap-underline").addEventListener("click", () => {
      const ta = $("edit-question");
      const start = ta.selectionStart;
      const end = ta.selectionEnd;
      const val = ta.value;
      const sel = val.slice(start, end) || "밑줄부분";
      ta.value = val.slice(0, start) + `<u>${sel}</u>` + val.slice(end);
      ta.focus();
    });
    $("btn-insert-blank").addEventListener("click", () => {
      const ta = $("edit-question");
      const pos = ta.selectionStart;
      const val = ta.value;
      ta.value = val.slice(0, pos) + "________" + val.slice(pos);
      ta.focus();
    });

    // Save Edit / Add Form
    $("form-edit").addEventListener("submit", (e) => {
      e.preventDefault();
      try {
        const existingId = $("edit-id").value.trim();
        const customId = $("edit-custom-id").value.trim();
        const payload = {
          id: existingId || customId || S.generateId("q"),
          source: $("edit-source").value.trim(),
          category: $("edit-category").value.trim(),
          question: $("edit-question").value.trim(),
          choices: [
            $("edit-c1").value.trim(),
            $("edit-c2").value.trim(),
            $("edit-c3").value.trim(),
            $("edit-c4").value.trim()
          ].filter((c) => c.length > 0 && !/^[①②③④]$/.test(c)),
          answer: $("edit-answer").value ? Number($("edit-answer").value) : null,
          explanation: $("edit-explanation").value.trim()
        };
        S.upsertQuestion(state, payload, true);
        closeModal("modal-edit");
        if (activeTab === "manage") renderManageView();
        if (quiz) renderCurrentQuestion();
        else renderSetupDashboard();
        showToast(existingId ? "문항을 저장했습니다." : "새 문항을 추가했습니다.");
      } catch (err) {
        alert(err.message);
      }
    });

    // JSON Paste Modal
    $("btn-fill-json-template").addEventListener("click", () => {
      $("json-paste-input").value = JSON.stringify(
        [
          {
            id: "half_3_1",
            source: "하프모의고사 3회 1번",
            category: "관계사",
            question:
              "다음 밑줄 친 부분 중 어법상 옳지 않은 것은?\nThe museum displays rare manuscripts <u>that</u> historians have long studied to understand <u>what</u> ancient scribes recorded daily life.",
            choices: ["① that", "② have long studied", "③ what", "④ daily life"],
            answer: 3,
            explanation: "뒤 절(ancient scribes recorded daily life)이 완전한 절이므로 선행사 없는 관계대명사 what 대신 방법의 의문부사 how 또는 접속사 that을 써야 합니다."
          }
        ],
        null,
        2
      );
    });
    $("btn-run-json-paste").addEventListener("click", () => {
      try {
        const res = S.importQuestionsFromJsonText(state, $("json-paste-input").value);
        closeModal("modal-json");
        renderManageView();
        showToast(`JSON 병합 완료! (신규 ${res.added}문항 · 업데이트 ${res.updated}문항)`);
      } catch (err) {
        alert(`JSON 오류: ${err.message}`);
      }
    });

    // Backup Export / Import / Resync
    $("btn-export-backup").addEventListener("click", () => {
      const payload = S.buildBackupPayload(state);
      const d = new Date();
      const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json;charset=utf-8" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `english_grammar_backup_${stamp}.json`;
      a.click();
      URL.revokeObjectURL(a.href);
      showToast(`전체 ${state.questions.length}문항과 학습 기록을 백업했습니다.`);
    });

    $("btn-import-backup").addEventListener("click", () => $("backup-file-input").click());
    $("backup-file-input").addEventListener("change", (e) => {
      const file = e.target.files && e.target.files[0];
      e.target.value = "";
      if (!file) return;
      const mode = $("import-mode-select").value;
      if (mode === "overwrite" && !confirm("현재 저장된 문제와 학습 기록을 모두 덮어쓰시겠습니까?")) {
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(String(reader.result || ""));
          const res = S.importBackupPayload(state, parsed, mode);
          renderSetupDashboard();
          showToast(`백업 복원 완료! (현재 총 ${res.total}문항)`);
        } catch (err) {
          alert(`백업 불러오기 오류: ${err.message}`);
        }
      };
      reader.readAsText(file, "utf-8");
    });

    $("btn-resync-seed").addEventListener("click", async () => {
      const res = await S.syncFromQuestionsJson(state, false);
      renderSetupDashboard();
      if (res.ok) {
        showToast(`questions.json 동기화 완료 (신규 ${res.added} · 업데이트 ${res.updated})`);
      } else {
        showToast("로컬 파일 직접 실행 중이라 캐시 데이터를 유지합니다. 웹 서버에서 실행하면 자동 동기화됩니다.");
      }
    });

    // Smart Keyboard shortcuts for iPad keyboard users
    document.addEventListener("keydown", (e) => {
      if (!quiz || activeTab !== "review") return;
      if (!$("modal-edit").classList.contains("hidden") || !$("modal-json").classList.contains("hidden")) return;
      if (e.target && (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA" || e.target.tagName === "SELECT")) return;
      if (["1", "2", "3", "4"].includes(e.key)) {
        const q = quiz.questions[quiz.index];
        const idx = Number(e.key);
        if (idx <= q.choices.length) handleChoiceTap(q, idx);
      } else if (e.key === "ArrowRight" || e.key === "Enter") {
        if (quiz.answers[quiz.questions[quiz.index].id]) $("btn-next-q").click();
      } else if (e.key === "ArrowLeft") {
        $("btn-prev-q").click();
      }
    });
  }

  /* ==================== INIT ==================== */
  async function init() {
    applyTheme(state.prefs.theme || "auto");
    bindEvents();
    registerServiceWorker();

    const syncRes = await S.syncFromQuestionsJson(state, false);
    if (syncRes.ok) {
      $("sync-status").textContent =
        syncRes.added > 0
          ? `새 문제 ${syncRes.added}개 병합됨 · 총 ${state.questions.length}문항`
          : `총 ${state.questions.length}문항 · 오프라인 준비됨`;
    } else if (syncRes.source === "fallback") {
      $("sync-status").textContent = `기본 샘플 ${state.questions.length}문항 로드됨 (로컬 모드)`;
    } else {
      $("sync-status").textContent = `오프라인 캐시 사용 중 · 총 ${state.questions.length}문항`;
    }

    renderSetupDashboard();
  }

  init();
})();
