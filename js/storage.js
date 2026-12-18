/**
 * LocalStorage persistence, safe ID-based merge with data/questions.json,
 * JSON paste import, and full backup Export/Import engine.
 */

(function (global) {
  "use strict";

  const STORAGE_KEY = "grammar_bank_pwa_v1";
  const CIRCLE_MAP = { "①": 1, "②": 2, "③": 3, "④": 4, "⑤": 5 };
  const CIRCLES = ["①", "②", "③", "④", "⑤"];

  // Fallback copy of data/questions.json ONLY used when opened via file:// (where fetch is blocked by CORS)
  const FALLBACK_SEED = [
    {
      id: "half_1_3",
      source: "하프모의고사 1회 3번",
      category: "수일치",
      question:
        "다음 밑줄 친 부분 중 어법상 옳지 않은 것은?\nThe number of applicants who <u>have applied</u> for the local civil service exam <u>are</u> expected to increase significantly, <u>which</u> reflects <u>growing</u> interest in public sector careers.",
      choices: ["① have applied", "② are", "③ which", "④ growing"],
      answer: 2,
      explanation:
        "'The number of + 복수명사'는 '~의 수'를 의미하므로 단수 취급합니다. 주어가 'The number'이므로 동사 ② are를 단수 동사 is로 고쳐야 합니다. (참고: 'A number of + 복수명사'는 '많은 ~'의 뜻으로 복수 동사를 씁니다.)"
    },
    {
      id: "half_2_5",
      source: "하프모의고사 2회 5번",
      category: "준동사",
      question:
        "다음 빈칸에 들어갈 말로 가장 적절한 것은?\n________ in 1965, the public library has served as a vital cultural hub for residents of all generations.",
      choices: ["① Founding", "② Having founded", "③ Founded", "④ To found"],
      answer: 3,
      explanation:
        "주절의 주어 'the public library'는 '설립하는' 주체가 아니라 '설립되는' 대상(수동 관계)이므로 과거분사 구문인 ③ Founded(← Being founded)가 적절합니다. (found-founded-founded: 설립하다)"
    },
    {
      id: "workbook_ch4_12",
      source: "문법 핵심교재 Ch.4 12번",
      category: "가정법",
      question:
        "다음 빈칸에 들어갈 말로 가장 적절한 것은? (※ 정답 미입력 샘플 — 앱 안에서 직접 정답·해설 등록 테스트용)\nHad the committee ________ the budget proposal earlier, the new reading room would have opened last month.",
      choices: ["① approved", "② approve", "③ been approved", "④ approving"],
      answer: null,
      explanation: ""
    }
  ];

  function createEmptyState() {
    return {
      version: 1,
      questions: [],
      stats: {}, // { [id]: { correct: 0, wrong: 0, lastSolved: ISOString | null } }
      userEditedIds: {}, // { [id]: true }
      deletedIds: {}, // { [id]: true }
      prefs: {
        theme: "auto", // "light" | "dark" | "auto"
        hideExplanation: false,
        quizCount: "10", // "5" | "10" | "15" | "all"
        quizMode: "random" // "random" | "most_wrong" | "least_recent"
      }
    };
  }

  function normalizeAnswer(val, maxChoices) {
    if (val === null || val === undefined || val === "") return null;
    const limit = Math.max(2, maxChoices || 4);
    if (typeof val === "number" && Number.isInteger(val)) {
      return val >= 1 && val <= limit ? val : null;
    }
    const s = String(val).trim();
    if (!s) return null;
    if (CIRCLE_MAP[s]) return CIRCLE_MAP[s] <= limit ? CIRCLE_MAP[s] : null;
    const n = parseInt(s, 10);
    if (!Number.isNaN(n) && n >= 1 && n <= limit) return n;
    return null;
  }

  function generateId(prefix) {
    return `${prefix || "q"}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  }

  function normalizeQuestion(raw) {
    if (!raw || typeof raw !== "object") return null;
    const question = String(raw.question || "").trim();
    if (!question) return null;

    let choices = Array.isArray(raw.choices) ? raw.choices.map((c) => String(c || "").trim()) : [];
    choices = choices.filter((c) => c.length > 0);
    while (choices.length < 2) {
      choices.push(`${CIRCLES[choices.length] || choices.length + 1} (선지 없음)`);
    }

    const id = String(raw.id || "").trim() || generateId("custom");
    return {
      id,
      source: String(raw.source || "").trim() || "출처 미지정",
      category: String(raw.category || "").trim() || "기타",
      question,
      choices,
      answer: normalizeAnswer(raw.answer, choices.length),
      explanation: String(raw.explanation || "").trim()
    };
  }

  function loadState() {
    try {
      const raw = global.localStorage.getItem(STORAGE_KEY);
      if (!raw) return createEmptyState();
      const parsed = JSON.parse(raw);
      const base = createEmptyState();
      return {
        version: 1,
        questions: Array.isArray(parsed.questions)
          ? parsed.questions.map(normalizeQuestion).filter(Boolean)
          : [],
        stats: parsed.stats && typeof parsed.stats === "object" ? parsed.stats : {},
        userEditedIds:
          parsed.userEditedIds && typeof parsed.userEditedIds === "object" ? parsed.userEditedIds : {},
        deletedIds: parsed.deletedIds && typeof parsed.deletedIds === "object" ? parsed.deletedIds : {},
        prefs: Object.assign({}, base.prefs, parsed.prefs || {})
      };
    } catch (err) {
      console.warn("localStorage load failed, resetting:", err);
      return createEmptyState();
    }
  }

  function saveState(state) {
    try {
      global.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      return true;
    } catch (err) {
      console.error("localStorage save failed:", err);
      return false;
    }
  }

  /**
   * Merge questions from data/questions.json into state safely:
   * - Preserves existing stats[id] (correct, wrong, lastSolved)
   * - Preserves user-edited fields & user-entered answer/explanation
   * - Adds newly introduced IDs without touching user's custom questions
   */
  function mergeSeedQuestions(state, incomingRawList, options) {
    const opts = options || {};
    const respectDeleted = opts.respectDeleted !== false;
    const byId = new Map(state.questions.map((q) => [q.id, q]));
    let added = 0;
    let updated = 0;

    (incomingRawList || []).forEach((item) => {
      const incoming = normalizeQuestion(item);
      if (!incoming) return;

      if (respectDeleted && state.deletedIds[incoming.id]) {
        return;
      }

      if (!byId.has(incoming.id)) {
        state.questions.push(incoming);
        byId.set(incoming.id, incoming);
        added += 1;
      } else {
        const existing = byId.get(incoming.id);
        const isUserEdited = Boolean(state.userEditedIds[incoming.id]);
        if (!isUserEdited) {
          // Update content from updated questions.json, but NEVER erase user-filled answer/explanation
          const mergedAnswer = existing.answer !== null ? existing.answer : incoming.answer;
          const mergedExplanation = existing.explanation ? existing.explanation : incoming.explanation;
          const changed =
            existing.source !== incoming.source ||
            existing.category !== incoming.category ||
            existing.question !== incoming.question ||
            JSON.stringify(existing.choices) !== JSON.stringify(incoming.choices) ||
            existing.answer !== mergedAnswer ||
            existing.explanation !== mergedExplanation;

          if (changed) {
            existing.source = incoming.source;
            existing.category = incoming.category;
            existing.question = incoming.question;
            existing.choices = incoming.choices;
            existing.answer = mergedAnswer;
            existing.explanation = mergedExplanation;
            updated += 1;
          }
        } else {
          // User edited this question locally; fill in incoming answer/explanation only if local is still empty
          if (existing.answer === null && incoming.answer !== null) {
            existing.answer = incoming.answer;
            updated += 1;
          }
          if (!existing.explanation && incoming.explanation) {
            existing.explanation = incoming.explanation;
            updated += 1;
          }
        }
      }
    });

    return { added, updated };
  }

  async function syncFromQuestionsJson(state, forceRestoreDeleted) {
    try {
      const resp = await fetch("./data/questions.json?t=" + Date.now(), { cache: "no-store" });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      if (!Array.isArray(data)) throw new Error("data/questions.json 형식이 배열이 아닙니다.");
      if (forceRestoreDeleted) {
        data.forEach((q) => {
          if (q && q.id) delete state.deletedIds[q.id];
        });
      }
      const res = mergeSeedQuestions(state, data, { respectDeleted: !forceRestoreDeleted });
      saveState(state);
      return { ok: true, source: "fetch", added: res.added, updated: res.updated };
    } catch (err) {
      // Fallback for file:// direct open — merge full window.BUNDLED_QUESTIONS if available
      const bundled = Array.isArray(global.BUNDLED_QUESTIONS) ? global.BUNDLED_QUESTIONS : FALLBACK_SEED;
      if (forceRestoreDeleted) {
        bundled.forEach((q) => {
          if (q && q.id) delete state.deletedIds[q.id];
        });
      }
      const res = mergeSeedQuestions(state, bundled, { respectDeleted: !forceRestoreDeleted });
      saveState(state);
      return { ok: true, source: "bundled", added: res.added, updated: res.updated };
    }
  }

  function getStat(state, id) {
    const s = state.stats[id];
    if (!s) return { correct: 0, wrong: 0, lastSolved: null };
    return {
      correct: Number(s.correct) || 0,
      wrong: Number(s.wrong) || 0,
      lastSolved: s.lastSolved || null
    };
  }

  function recordResult(state, id, isCorrect) {
    const prev = getStat(state, id);
    state.stats[id] = {
      correct: prev.correct + (isCorrect ? 1 : 0),
      wrong: prev.wrong + (isCorrect ? 0 : 1),
      lastSolved: new Date().toISOString()
    };
    saveState(state);
    return state.stats[id];
  }

  function upsertQuestion(state, rawQ, markUserEdited) {
    const q = normalizeQuestion(rawQ);
    if (!q) throw new Error("문제 본문(question)을 입력해 주세요.");
    delete state.deletedIds[q.id];
    const idx = state.questions.findIndex((item) => item.id === q.id);
    if (idx >= 0) {
      state.questions[idx] = q;
    } else {
      state.questions.push(q);
    }
    if (markUserEdited !== false) {
      state.userEditedIds[q.id] = true;
    }
    saveState(state);
    return q;
  }

  function deleteQuestion(state, id) {
    state.questions = state.questions.filter((q) => q.id !== id);
    state.deletedIds[id] = true;
    delete state.userEditedIds[id];
    saveState(state);
  }

  function importQuestionsFromJsonText(state, rawText) {
    const cleaned = String(rawText || "")
      .trim()
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/i, "");
    if (!cleaned) throw new Error("JSON 텍스트를 붙여넣어 주세요.");
    const parsed = JSON.parse(cleaned);
    const list = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed.questions)
        ? parsed.questions
        : [parsed];

    let added = 0;
    let updated = 0;
    list.forEach((item) => {
      const q = normalizeQuestion(item);
      if (!q) return;
      delete state.deletedIds[q.id];
      const idx = state.questions.findIndex((x) => x.id === q.id);
      if (idx >= 0) {
        // Keep existing stats untouched; overwrite question content with pasted version
        state.questions[idx] = q;
        state.userEditedIds[q.id] = true;
        updated += 1;
      } else {
        state.questions.push(q);
        state.userEditedIds[q.id] = true;
        added += 1;
      }
    });

    if (added === 0 && updated === 0) {
      throw new Error("유효한 문항을 찾지 못했습니다. 'question' 필드가 포함되어 있는지 확인해 주세요.");
    }
    saveState(state);
    return { added, updated };
  }

  function buildBackupPayload(state) {
    return {
      app: "EnglishGrammarBankPWA",
      version: 1,
      exportedAt: new Date().toISOString(),
      questions: state.questions,
      stats: state.stats,
      userEditedIds: state.userEditedIds,
      deletedIds: state.deletedIds,
      prefs: state.prefs
    };
  }

  function importBackupPayload(state, parsed, mode) {
    if (!parsed || typeof parsed !== "object") {
      throw new Error("유효한 백업 JSON 파일이 아닙니다.");
    }

    // Also allow importing a raw questions array as backup
    const incomingQuestions = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed.questions)
        ? parsed.questions
        : null;
    if (!incomingQuestions) {
      throw new Error("백업 파일에 'questions' 배열이 없습니다.");
    }

    if (mode === "overwrite") {
      state.questions = incomingQuestions.map(normalizeQuestion).filter(Boolean);
      state.stats = parsed.stats && typeof parsed.stats === "object" ? parsed.stats : {};
      state.userEditedIds =
        parsed.userEditedIds && typeof parsed.userEditedIds === "object" ? parsed.userEditedIds : {};
      state.deletedIds =
        parsed.deletedIds && typeof parsed.deletedIds === "object" ? parsed.deletedIds : {};
      if (parsed.prefs && typeof parsed.prefs === "object") {
        state.prefs = Object.assign({}, state.prefs, parsed.prefs);
      }
      saveState(state);
      return { total: state.questions.length };
    }

    // Merge mode: combine questions & keep higher / more recent stats
    const byId = new Map(state.questions.map((q) => [q.id, q]));
    incomingQuestions.forEach((raw) => {
      const q = normalizeQuestion(raw);
      if (!q) return;
      delete state.deletedIds[q.id];
      if (!byId.has(q.id)) {
        state.questions.push(q);
        byId.set(q.id, q);
      } else {
        const idx = state.questions.findIndex((x) => x.id === q.id);
        state.questions[idx] = q;
      }
    });

    if (parsed.stats && typeof parsed.stats === "object") {
      Object.keys(parsed.stats).forEach((id) => {
        const inc = parsed.stats[id];
        const cur = state.stats[id];
        if (!cur) {
          state.stats[id] = {
            correct: Number(inc.correct) || 0,
            wrong: Number(inc.wrong) || 0,
            lastSolved: inc.lastSolved || null
          };
        } else {
          const curTime = cur.lastSolved ? Date.parse(cur.lastSolved) : 0;
          const incTime = inc.lastSolved ? Date.parse(inc.lastSolved) : 0;
          state.stats[id] = {
            correct: Math.max(Number(cur.correct) || 0, Number(inc.correct) || 0),
            wrong: Math.max(Number(cur.wrong) || 0, Number(inc.wrong) || 0),
            lastSolved: incTime >= curTime ? inc.lastSolved || cur.lastSolved : cur.lastSolved
          };
        }
      });
    }

    saveState(state);
    return { total: state.questions.length };
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  /**
   * Safely renders question text:
   * - Escapes all HTML to prevent XSS
   * - Restores ONLY <u>...</u> tags as crisp grammar underlines
   * - Highlights blank underscores (___+) nicely
   * - Converts newlines to <br>
   */
  function renderQuestionHTML(text) {
    let s = escapeHtml(text);
    s = s.replace(/&lt;u&gt;/gi, '<u class="q-underline">').replace(/&lt;\/u&gt;/gi, "</u>");
    s = s.replace(/_{3,}/g, (m) => `<span class="q-blank">${m}</span>`);
    s = s.replace(/\n/g, "<br>");
    return s;
  }

  function formatDateShort(iso) {
    if (!iso) return "미풀이";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "미풀이";
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  function isToday(iso) {
    if (!iso) return false;
    const d = new Date(iso);
    const now = new Date();
    return (
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate()
    );
  }

  global.GrammarStorage = {
    CIRCLES,
    loadState,
    saveState,
    syncFromQuestionsJson,
    mergeSeedQuestions,
    getStat,
    recordResult,
    upsertQuestion,
    deleteQuestion,
    importQuestionsFromJsonText,
    buildBackupPayload,
    importBackupPayload,
    normalizeAnswer,
    generateId,
    escapeHtml,
    renderQuestionHTML,
    formatDateShort,
    isToday
  };
})(window);
