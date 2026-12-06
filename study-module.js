// study-module.js (GitHub Pages + Supabase + přímé Gemini API + Průvodce + Materiály + Batch generování)
(function () {
  const LS_KEY = "study_gemini_api_key";
  const LS_MODEL = "study_gemini_model";
  const LS_RECENT = "study_recent_problems_v1";
  const DEFAULT_MODEL = "gemini-3.5-flash-lite";

  const DOC_TYPES = {
    lecture: {
      label: "📘 Přednášky",
      short: "Přednáška",
      desc: "Teorie, definice, věty a důkazy → čistý přepis + koncepty + kartičky.",
      btn: "Nahrát přednášku (PDF / foto)",
    },
    exercises: {
      label: "📝 Příklady / Cvičení",
      short: "Příklady",
      desc: "Sbírky, cvičení a řešené příklady → čistý přepis zadání/postupů + klíčové metody.",
      btn: "Nahrát příklady (PDF / foto)",
    },
    exam: {
      label: "🎯 Testy od vyučujícího",
      short: "Test",
      desc: "Staré zápočty a zkoušky → přepis testu + analýza stylu a chytáků (použije se ve Zkouškovém režimu).",
      btn: "Nahrát test (PDF / foto)",
    },
  };

  const DEFAULT_LAA_RULES = [
    "1. Nepoužívat šipku (→) mezi polynomem/maticí a souřadnicovým vektorem – vždy zavést standardní bázi a použít souřadnicové značení (\\hat{x} nebo [x]_B).",
    "2. Hodnost matice značit h(A), adjungovanou matici A^A, rozměr matice m/n.",
    "3. Jádro zobrazení Ker L nikdy není prázdná množina (∅) – triviální jádro je {0}.",
    "4. Před každou blokovou maticí explicitně odvodit maticovou rovnici z definice.",
    "5. Při hledání báze obrazu řádkovými úpravami nepsat pravou stranu '| 0'.",
    "6. V důkazech linearity rozepsat všechny členy, nezkracovat."
  ].join("\n");

  const LATEX_RULE =
    "Český text piš VŽDY normálně mimo dolary. Do $...$ (v řádku) nebo $$...$$ (samostatný řádek) dávej JEN krátké matematické výrazy bez českých vět. Používej jen základní KaTeX příkazy (\\sum, \\frac, \\lim, \\to, \\infty, \\le, \\ge, \\left(, \\right)) – NEPOUŽÍVEJ \\bigl, \\bigr, \\textbackslash ani \\\\ před příkazy.";

  const GUIDE_NO_TRIVIAL_RULE =
    "PŘÍSNÝ ZÁKAZ TRIVIÁLNÍCH OTÁZEK: NIKDY se neptej na banální aritmetiku, sčítání/násobení čísel ani mechanické dosazování (jako 'kolik je a + a pro a = 2'). Rutinní numerické výpočty a úpravy za studenta klidně rovnou dopočítej a zobraz v průběžném řešení. Ptej se VÝHRADNĚ na to, v čem student tápal: výběr správné metody nebo věty a proč, ověření předpokladů, sestavení matice/rovnice, strukturu důkazu, klíčový trik v dalším kroku nebo formální zápis.";

  const ARCHETYPE_SETS = [
    [
      "1) Racionální lomený výraz / podíl polynomů nebo matic bez exponenciály v exponentu",
      "2) Výraz s odmocninami nebo iracionálními členy (např. rozdíly odmocnin)",
      "3) Výraz s faktoriálem, exponenciálou nebo kombinací n! a c^n",
      "4) Alternující, goniometrický nebo cyklometrický výraz (např. (-1)^n, sin, cos, arctg)",
      "5) Úloha s parametrem a \\in \\mathbb{R} nebo chyták (např. hraniční případ / rozhodni a zdůvodni)",
    ],
    [
      "1) Výraz s přirozeným logaritmem (\\ln) nebo mocninou s logaritmem",
      "2) Úloha vedoucí na soustavu / podmínku existence nebo speciální případ",
      "3) Podíl dvou exponenciálních nebo geometrických členů s různými základy",
      "4) Netriviální algebraická úprava (doplnění na čtverec, rozklad na parciální zlomky, záměna pořadí)",
      "5) Konceptuální / protipříkladová úloha (najdi chybu nebo rozhodni, zda tvrzení platí)",
    ],
  ];

  const SCHEMAS = {
    ingest_doc: {
      type: "OBJECT",
      properties: {
        clean_markdown: { type: "STRING" },
        concepts: {
          type: "ARRAY",
          items: {
            type: "OBJECT",
            properties: {
              type: { type: "STRING", enum: ["definition", "theorem", "proof", "algorithm", "notation"] },
              title: { type: "STRING" },
              content_latex: { type: "STRING" },
              notation_notes: { type: "STRING" },
            },
            required: ["type", "title", "content_latex", "notation_notes"],
          },
        },
        flashcards: {
          type: "ARRAY",
          items: {
            type: "OBJECT",
            properties: {
              concept_title: { type: "STRING" },
              front_latex: { type: "STRING" },
              back_latex: { type: "STRING" },
            },
            required: ["concept_title", "front_latex", "back_latex"],
          },
        },
      },
      required: ["clean_markdown", "concepts", "flashcards"],
    },
    generate_exam_batch: {
      type: "OBJECT",
      properties: {
        problems: {
          type: "ARRAY",
          items: {
            type: "OBJECT",
            properties: {
              archetype: { type: "STRING" },
              question_latex: { type: "STRING" },
              difficulty: { type: "STRING", enum: ["easy", "medium", "hard"] },
              hints: { type: "ARRAY", items: { type: "STRING" } },
              verified_solution_latex: { type: "STRING" },
            },
            required: ["archetype", "question_latex", "difficulty", "hints", "verified_solution_latex"],
          },
        },
      },
      required: ["problems"],
    },
    evaluate_exam: {
      type: "OBJECT",
      properties: {
        score: { type: "INTEGER" },
        is_passed: { type: "BOOLEAN" },
        what_is_correct: { type: "ARRAY", items: { type: "STRING" } },
        what_is_wrong: { type: "ARRAY", items: { type: "STRING" } },
        calculation_feedback: { type: "STRING" },
        formal_notation_feedback: { type: "STRING" },
        missing_steps: { type: "ARRAY", items: { type: "STRING" } },
        model_solution_latex: { type: "STRING" },
      },
      required: [
        "score", "is_passed", "what_is_correct", "what_is_wrong",
        "calculation_feedback", "formal_notation_feedback",
        "missing_steps", "model_solution_latex",
      ],
    },
    guide_explain: {
      type: "OBJECT",
      properties: {
        core_idea_latex: { type: "STRING" },
        key_pitfalls: { type: "ARRAY", items: { type: "STRING" } },
        easy_example_latex: { type: "STRING" },
        hard_example_latex: { type: "STRING" },
      },
      required: ["core_idea_latex", "key_pitfalls", "easy_example_latex", "hard_example_latex"],
    },
    guide_start: {
      type: "OBJECT",
      properties: {
        problem_latex: { type: "STRING" },
        focus_point: { type: "STRING" },
        first_question_latex: { type: "STRING" },
      },
      required: ["problem_latex", "focus_point", "first_question_latex"],
    },
    guide_step: {
      type: "OBJECT",
      properties: {
        is_correct: { type: "BOOLEAN" },
        feedback_latex: { type: "STRING" },
        solution_so_far_latex: { type: "STRING" },
        focus_point: { type: "STRING" },
        next_question_latex: { type: "STRING" },
        is_finished: { type: "BOOLEAN" },
      },
      required: [
        "is_correct", "feedback_latex", "solution_so_far_latex",
        "focus_point", "next_question_latex", "is_finished",
      ],
    },
  };

  const MAX_PHOTOS = 5;
  let sb = null;
  let rootEl = null;

  const state = {
    subjects: [],
    activeSubject: null,
    subTab: "dashboard",
    docCategory: "lecture", // "lecture" | "exercises" | "exam"
    showKeyBox: false,
    docs: [],
    activeDocByCat: { lecture: null, exercises: null, exam: null },
    concepts: [],
    cards: [],
    cardIdx: 0,
    cardFlipped: false,
    includeAllCards: false,
    exam: {
      conceptId: "",
      customTopic: "",
      difficulty: "medium",
      mode: "mixed",
      useTeacherStyle: true,
      question: null,
      queue: [],
      queueKey: "",
      solvedCount: 0,
      showHints: 0,
      showSolution: false,
      answerText: "",
      photos: [],
      evaluation: null,
    },
    guide: {
      conceptId: "",
      topic: "",
      stuckOn: "",
      explanation: null,
      showExamples: true,
      session: null,
      replyText: "",
    },
    busyMsg: "",
    errorMsg: "",
  };

  function getApiKey() {
    return (localStorage.getItem(LS_KEY) || "").trim();
  }
  function getModel() {
    return (localStorage.getItem(LS_MODEL) || DEFAULT_MODEL).trim();
  }
  function escAttr(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/"/g, "&quot;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  }
  function getDocType(doc) {
    return DOC_TYPES[doc?.doc_type] ? doc.doc_type : "lecture";
  }
  function docsByType(type) {
    return state.docs.filter((d) => getDocType(d) === type);
  }

  function nextArchetypeBatch() {
    const idx = Number(localStorage.getItem("study_arch_batch_idx") || 0);
    localStorage.setItem("study_arch_batch_idx", String((idx + 1) % ARCHETYPE_SETS.length));
    return ARCHETYPE_SETS[idx % ARCHETYPE_SETS.length];
  }

  function nextGuideArchetype() {
    const flat = ARCHETYPE_SETS.flat();
    const idx = Number(localStorage.getItem("study_guide_arch_idx") || 0);
    localStorage.setItem("study_guide_arch_idx", String((idx + 1) % flat.length));
    return flat[idx % flat.length];
  }

  function getRecentProblems(topic) {
    try {
      const map = JSON.parse(localStorage.getItem(LS_RECENT) || "{}");
      const key = `${state.activeSubject?.id || 0}:${(topic || "").trim().toLowerCase()}`;
      return Array.isArray(map[key]) ? map[key] : [];
    } catch {
      return [];
    }
  }

  function addRecentProblem(topic, text) {
    if (!text) return;
    try {
      const map = JSON.parse(localStorage.getItem(LS_RECENT) || "{}");
      const key = `${state.activeSubject?.id || 0}:${(topic || "").trim().toLowerCase()}`;
      const list = Array.isArray(map[key]) ? map[key] : [];
      list.push(text.slice(0, 350));
      map[key] = list.slice(-10);
      localStorage.setItem(LS_RECENT, JSON.stringify(map));
    } catch {}
  }

  const MATH_FUNCS = new Set([
    "sin", "cos", "tan", "tg", "cot", "cotg", "sec", "csc",
    "arcsin", "arccos", "arctan", "arctg", "sinh", "cosh", "tanh",
    "ln", "log", "exp", "lim", "det", "ker", "Ker", "Im", "dim",
    "min", "max", "sup", "inf", "mod", "gcd", "sgn", "arg", "deg", "rank"
  ]);

  function sanitizeLatex(text) {
    if (!text) return "";
    return String(text)
      .replace(/\\?textbackslash\s*/g, "\\")
      .replace(/\t?extbackslash\s*/g, "\\")
      .replace(/\x08(egin|igl|igr|ig|eta|f|m|ar|oldsymbol|inom|oxed|matrix|ot)/g, "\\b$1")
      .replace(/\f(rac|orall|lat|box)/g, "\\f$1")
      .replace(/\t(ext|imes|o\b|heta|au|an|op|riangle|ilde|frac)/g, "\\t$1")
      .replace(/\r(ight|ho|angle|ceil|floor)/g, "\\r$1")
      .replace(/\\{2,}([a-zA-Z]+)/g, "\\$1")
      .replace(/\\begin(sum|lim|int|prod|frac)\b/g, "\\$1")
      .replace(/\\mathbb([A-Z])/g, "\\mathbb{$1}")
      .replace(/\\\[([\s\S]*?)\\\]/g, (_, m) => `$$${m}$$`)
      .replace(/\\\(([\s\S]*?)\\\)/g, (_, m) => `$${m}$`)
      .replace(/\\text\{([^{}]*)\$([^{}]*)\}/g, "\\text{$1$2}$");
  }

  function isProseBlock(inner) {
    const stripped = inner.replace(/\\text\{[^{}]*\}/g, " ");
    if (/[ěščřžýáíéúůďťňĚŠČŘŽÝÁÍÉÚŮĎŤŇ]/.test(stripped)) return true;
    const words = stripped.replace(/\\[a-zA-Z]+/g, " ").match(/[a-zA-Z]{2,}/g) || [];
    const proseWords = words.filter((w) => !MATH_FUNCS.has(w));
    return proseWords.length >= 2;
  }

  function renderKatexSafe(expr, displayMode) {
    let clean = String(expr || "").trim();
    if (!clean) return "";
    let opens = 0;
    for (let i = 0; i < clean.length; i++) {
      if (clean[i] === "{" && clean[i - 1] !== "\\") opens++;
      else if (clean[i] === "}" && clean[i - 1] !== "\\") opens--;
    }
    if (opens > 0) clean += "}".repeat(opens);
    else if (opens < 0) clean = "{".repeat(-opens) + clean;

    if (window.katex && typeof window.katex.renderToString === "function") {
      try {
        return window.katex.renderToString(clean, {
          displayMode: Boolean(displayMode),
          throwOnError: false,
          strict: false,
        });
      } catch {
        return escAttr(clean);
      }
    }
    return displayMode ? `$$${clean}$$` : `$${clean}$`;
  }

  function readBalanced(str, pos) {
    if (str[pos] !== "{") return pos;
    let depth = 0;
    while (pos < str.length) {
      if (str[pos] === "{" && str[pos - 1] !== "\\") depth++;
      else if (str[pos] === "}" && str[pos - 1] !== "\\") {
        depth--;
        if (depth === 0) return pos + 1;
      }
      pos++;
    }
    return pos;
  }

  function extractBareLatex(text, addMath) {
    const cmdRe = /\\(?:sum|int|lim|prod|frac|dfrac|tfrac|sqrt|left|right|bigl|bigr|Bigl|Bigr|mathbb|mathcal|vec|hat|overline|binom|infty|neq|leq|geq|le|ge|to|rightarrow|Rightarrow|iff|implies|cdot|times|pm|approx|equiv|in|notin|subset|subseteq|cup|cap|emptyset|forall|exists|alpha|beta|gamma|delta|epsilon|varepsilon|lambda|mu|pi|sigma|phi|varphi|omega|Delta|Sigma|Omega)\b/g;
    let out = "";
    let cursor = 0;

    while (cursor < text.length) {
      cmdRe.lastIndex = cursor;
      const m = cmdRe.exec(text);
      if (!m) {
        out += text.slice(cursor);
        break;
      }

      let start = m.index;
      const before = text.slice(cursor, start);
      const pref = before.match(/(?:^|[\s(])((?:[0-9]+|[a-zA-Z](?:_[0-9a-zA-Z]+)?|\|[a-zA-Z0-9_]+\|)(?:\s*[=<>+-]\s*)?\s*)$/);
      if (pref) start -= pref[1].length;

      let end = m.index;
      while (end < text.length) {
        const rest = text.slice(end);
        if (rest.startsWith("\n") || rest.startsWith("KXMATH")) break;
        const c = rest.match(/^\\[a-zA-Z]+/);
        if (c) { end += c[0].length; continue; }
        if (rest[0] === "{") { end = readBalanced(text, end); continue; }
        const op = rest.match(/^[0-9_^+\-*/=<>|()[\]!]/);
        if (op) { end += op[0].length; continue; }
        const id = rest.match(/^([a-zA-Z]+)(?![ěščřžýáíéúůďťňĚŠČŘŽÝÁÍÉÚŮĎŤŇ])/);
        if (id && (id[1].length === 1 || MATH_FUNCS.has(id[1]))) {
          end += id[1].length;
          continue;
        }
        const sp = rest.match(/^ +/);
        if (sp) {
          const afterSp = rest.slice(sp[0].length);
          if (
            afterSp.startsWith("\\") ||
            /^[0-9_^+\-*/=<>|([\]]/.test(afterSp) ||
            (/^[a-zA-Z](?:[_^=<>+\-*/0-9)\]\\]|$)/.test(afterSp) && !/^[a-zA-Z]{2,}/.test(afterSp))
          ) {
            end += sp[0].length;
            continue;
          }
          break;
        }
        break;
      }

      const slice = text.slice(start, end).trim();
      if (slice && !isProseBlock(slice)) {
        out += text.slice(cursor, start) + addMath(slice, false);
        cursor = end;
      } else {
        out += text.slice(cursor, m.index + m[0].length);
        cursor = m.index + m[0].length;
      }
    }
    return out;
  }

  function renderMdMath(el, markdownText) {
    if (!el) return;
    let s = sanitizeLatex(markdownText || "");
    const rendered = [];

    const addMath = (expr, displayMode) => {
      const id = rendered.length;
      rendered.push(renderKatexSafe(expr, displayMode));
      return displayMode ? `\n\nKXMATH${id}END\n\n` : `KXMATH${id}END`;
    };

    // 1. Validní $$...$$ bloky (český text v dolarech se okamžitě rozbalí zpět do prózy)
    s = s.replace(/\$\$([\s\S]+?)\$\$/g, (_, inner) => {
      if (isProseBlock(inner)) return ` ${inner.trim()} `;
      return addMath(inner, true);
    });

    // 2. Validní jednořádkové $...$ bloky
    s = s.replace(/(?<!\$)\$(?!\$)([^\n$]+?)(?<!\$)\$(?!\$)/g, (_, inner) => {
      if (isProseBlock(inner)) return ` ${inner.trim()} `;
      return addMath(inner, false);
    });

    // 3. Zlikviduj všechny osiřelé liché dolary a vyrenderuj holý LaTeX
    s = s.replace(/\$/g, "");
    s = extractBareLatex(s, addMath);

    // 4. Markdown -> HTML a vložení hotového KaTeX HTML (bez auto-renderu)
    let html = window.marked ? window.marked.parse(s) : s.replace(/\n/g, "<br>");
    html = html.replace(/KXMATH(\d+)END/g, (_, i) => rendered[Number(i)] || "");
    el.innerHTML = html;
  }

  function scheduleFSRS(card, rating) {
    const now = new Date();
    let stability = Number(card.stability || 0);
    let difficulty = Number(card.difficulty || 5);
    let reps = Number(card.reps || 0);
    let lapses = Number(card.lapses || 0);
    let st = card.state || "new";

    const diffDelta = { 1: 1.2, 2: 0.4, 3: -0.15, 4: -0.6 }[rating];
    difficulty = Math.max(1, Math.min(10, difficulty + diffDelta));

    let nextDue;
    if (rating === 1) {
      if (reps > 0) lapses += 1;
      stability = stability > 0 ? Math.max(0.5, stability * 0.3) : 0.5;
      st = "relearning";
      nextDue = new Date(now.getTime() + 10 * 60 * 1000);
    } else {
      reps += 1;
      if (st === "new" || st === "relearning" || stability < 1) {
        stability = { 2: 0.5, 3: 1.0, 4: 4.0 }[rating];
      } else {
        const ease = Math.max(1.2, 2.8 - (difficulty - 1) * 0.16);
        const mult = { 2: 1.2, 3: ease, 4: ease * 1.35 }[rating];
        stability = Math.round(Math.min(365, stability * mult) * 100) / 100;
      }
      st = "review";
      nextDue = new Date(now.getTime() + stability * 86400 * 1000);
    }

    return {
      stability: Math.round(stability * 100) / 100,
      difficulty: Math.round(difficulty * 100) / 100,
      reps, lapses, state: st,
      due_date: nextDue.toISOString(),
      last_review: now.toISOString(),
    };
  }

  async function compressImageToBase64(file, maxDim = 1400, quality = 0.78) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      const url = URL.createObjectURL(file);
      img.onload = () => {
        URL.revokeObjectURL(url);
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          const ratio = Math.min(maxDim / width, maxDim / height);
          width = Math.round(width * ratio);
          height = Math.round(height * ratio);
        }
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        canvas.getContext("2d").drawImage(img, 0, 0, width, height);
        const dataUrl = canvas.toDataURL("image/jpeg", quality);
        resolve({ name: file.name, mimeType: "image/jpeg", base64: dataUrl.split(",")[1], preview: dataUrl });
      };
      img.onerror = reject;
      img.src = url;
    });
  }

  function fileToBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(",")[1]);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }

  async function callGeminiDirect(parts, schema, temperature = 0.2) {
    const apiKey = getApiKey();
    if (!apiKey) {
      state.showKeyBox = true;
      throw new Error("Chybí Gemini API klíč. Klikni nahoře na '🔑 Klíč' a vlož svůj klíč z AI Studio.");
    }
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(getModel())}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const body = {
      contents: [{ role: "user", parts }],
      generationConfig: {
        responseMimeType: "application/json",
        responseSchema: schema,
        temperature,
      },
    };

    for (let attempt = 0; attempt < 3; attempt++) {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (res.ok) {
        const data = await res.json();
        const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
        if (!text) throw new Error("Prázdná odpověď z Gemini API.");
        return JSON.parse(text);
      }
      const errText = await res.text();
      if ((res.status === 503 || res.status === 429) && attempt < 2) {
        await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
        continue;
      }
      throw new Error(`Gemini API ${res.status}: ${errText.slice(0, 260)}`);
    }
  }

  async function loadSubjects() {
    const { data, error } = await sb.from("study_subjects").select("*").order("id");
    if (error) throw error;
    if (!data || data.length === 0) {
      const { data: created, error: insErr } = await sb
        .from("study_subjects")
        .insert({ name: "LAA / SLA – Lineární algebra", teacher_rules: DEFAULT_LAA_RULES })
        .select()
        .single();
      if (insErr) throw insErr;
      state.subjects = [created];
      state.activeSubject = created;
    } else {
      state.subjects = data;
      if (!state.activeSubject || !data.find((s) => s.id === state.activeSubject.id)) {
        state.activeSubject = data[0];
      }
    }
    await loadSubjectData();
  }

  async function loadSubjectData() {
    if (!state.activeSubject) return;
    const sid = state.activeSubject.id;
    const [docsRes, conceptsRes, cardsRes] = await Promise.all([
      sb.from("study_documents").select("*").eq("subject_id", sid).order("id", { ascending: false }),
      sb.from("study_concepts").select("*").eq("subject_id", sid).order("mastery_score"),
      sb.from("study_flashcards").select("*").eq("subject_id", sid).order("due_date"),
    ]);
    state.docs = docsRes.data || [];
    state.concepts = conceptsRes.data || [];
    const allCards = cardsRes.data || [];
    const nowIso = new Date().toISOString();
    state.cards = state.includeAllCards ? allCards : allCards.filter((c) => c.due_date <= nowIso);
    state.cardIdx = 0;
    state.cardFlipped = false;

    ["lecture", "exercises", "exam"].forEach((cat) => {
      const list = docsByType(cat);
      const cur = state.activeDocByCat[cat];
      if (list.length === 0) state.activeDocByCat[cat] = null;
      else if (!cur || !list.find((d) => d.id === cur.id)) state.activeDocByCat[cat] = list[0];
    });
  }

  function buildTeacherStyleContext() {
    const exams = docsByType("exam");
    const exercises = docsByType("exercises");
    const chunks = [];
    if (exams.length > 0) {
      const excerpt = exams
        .slice(0, 2)
        .map((d) => `[TEST: ${d.filename}]\n${(d.clean_markdown || "").slice(0, 2200)}`)
        .join("\n\n");
      chunks.push(`REÁLNÉ TESTY OD VYUČUJÍCÍHO (přizpůsob tomu styl zadání, formulace a obtížnost):\n${excerpt}`);
    }
    if (exercises.length > 0) {
      const excerpt = exercises
        .slice(0, 2)
        .map((d) => `[PŘÍKLADY: ${d.filename}]\n${(d.clean_markdown || "").slice(0, 1600)}`)
        .join("\n\n");
      chunks.push(`PŘÍKLADY ZE CVIČENÍ (inspiruj se typy úloh):\n${excerpt}`);
    }
    return chunks.join("\n\n");
  }

  function injectStyles() {
    if (document.getElementById("study-module-css")) return;
    const style = document.createElement("style");
    style.id = "study-module-css";
    style.textContent = `
      .st-wrap { max-width: 1050px; margin: 0 auto; color: #e2e8f0; }
      .st-topbar { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; justify-content: space-between; margin-bottom: 14px; }
      .st-tabs { display: flex; flex-wrap: wrap; gap: 6px; }
      .st-btn { background: #1e293b; color: #cbd5e1; border: 1px solid #334155; padding: 8px 12px; border-radius: 8px; cursor: pointer; font-size: 13px; font-weight: 500; }
      .st-btn:hover { background: #334155; }
      .st-btn.active, .st-btn.primary { background: #4f46e5; border-color: #6366f1; color: #fff; }
      .st-btn.success { background: #059669; border-color: #10b981; color: #fff; }
      .st-btn.warn { background: #92400e; border-color: #d97706; color: #fef3c7; }
      .st-btn.danger { background: #7f1d1d; border-color: #b91c1c; color: #fecaca; }
      .st-card { background: #0f172a; border: 1px solid #1e293b; border-radius: 12px; padding: 15px; margin-bottom: 12px; }
      .st-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px; }
      .st-input, .st-select, .st-textarea { width: 100%; box-sizing: border-box; background: #020617; color: #f1f5f9; border: 1px solid #334155; border-radius: 8px; padding: 8px 10px; font-size: 13px; }
      .st-alert { padding: 10px 14px; border-radius: 8px; margin-bottom: 12px; font-size: 13px; }
      .st-alert.err { background: #450a0a; border: 1px solid #dc2626; color: #fecaca; }
      .st-alert.info { background: #1e1b4b; border: 1px solid #6366f1; color: #c7d2fe; }
      .st-math { line-height: 1.65; overflow-x: auto; }
      .st-photos { display: grid; grid-template-columns: repeat(auto-fill, minmax(105px, 1fr)); gap: 8px; margin: 10px 0; }
      .st-photo { position: relative; border: 1px solid #334155; border-radius: 8px; overflow: hidden; }
      .st-photo img { width: 100%; height: 100px; object-fit: cover; display: block; }
      .st-photo button { position: absolute; top: 4px; right: 4px; background: rgba(0,0,0,.75); color: #f87171; border: none; border-radius: 4px; cursor: pointer; padding: 2px 6px; }
      .st-pill-group { display: inline-flex; gap: 4px; background: #020617; border: 1px solid #334155; border-radius: 8px; padding: 3px; }
      .st-step-item { border-left: 3px solid #334155; padding: 8px 12px; margin-bottom: 10px; background: #020617; border-radius: 0 8px 8px 0; }
      .st-step-item.ok { border-left-color: #10b981; }
      .st-step-item.bad { border-left-color: #f59e0b; }
      .st-badge { display: inline-block; font-size: 11px; padding: 2px 8px; border-radius: 999px; background: #1e1b4b; color: #a5b4fc; border: 1px solid #4338ca; }
      .st-cat-bar { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 12px; }
    `;
    document.head.appendChild(style);
  }

  function render() {
    if (!rootEl) return;
    const subj = state.activeSubject;
    const hasKey = Boolean(getApiKey());
    rootEl.innerHTML = `
      <div class="st-wrap">
        <div class="st-topbar">
          <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap;">
            <select id="st-subj-select" class="st-select" style="width:auto; min-width:200px;">
              ${state.subjects.map((s) => `<option value="${s.id}" ${s.id === subj?.id ? "selected" : ""}>${escAttr(s.name)}</option>`).join("")}
            </select>
            <button id="st-add-subj" class="st-btn">+ Předmět</button>
            <button id="st-key-toggle" class="st-btn ${!hasKey ? "danger" : ""}" title="Nastavit Gemini API klíč">🔑 ${hasKey ? "Klíč OK" : "Nastavit klíč"}</button>
          </div>
          <div class="st-tabs">
            <button data-tab="dashboard" class="st-btn ${state.subTab === "dashboard" ? "active" : ""}">Přehled</button>
            <button data-tab="docs" class="st-btn ${state.subTab === "docs" ? "active" : ""}">Materiály (${state.docs.length})</button>
            <button data-tab="cards" class="st-btn ${state.subTab === "cards" ? "active" : ""}">Kartičky (${state.cards.length})</button>
            <button data-tab="exam" class="st-btn ${state.subTab === "exam" ? "active" : ""}">Zkouškový režim</button>
            <button data-tab="guide" class="st-btn ${state.subTab === "guide" ? "active" : ""}">💡 Nevím jak (Průvodce)</button>
          </div>
        </div>

        ${state.showKeyBox ? `
          <div class="st-card" style="border-color:#6366f1;">
            <div class="st-grid">
              <div>
                <label style="font-size:12px;color:#94a3b8;">Gemini API klíč (uloží se jen v tomto zařízení)</label>
                <input id="st-key-in" type="password" class="st-input" value="${escAttr(getApiKey())}" placeholder="AIza...">
              </div>
              <div>
                <label style="font-size:12px;color:#94a3b8;">Model</label>
                <input id="st-model-in" type="text" class="st-input" value="${escAttr(getModel())}" placeholder="gemini-3.5-flash-lite">
              </div>
            </div>
            <div style="margin-top:10px;display:flex;gap:8px;justify-content:flex-end;">
              <button id="st-key-save" class="st-btn primary">Uložit nastavení</button>
            </div>
          </div>
        ` : ""}

        ${state.busyMsg ? `<div class="st-alert info">${state.busyMsg}</div>` : ""}
        ${state.errorMsg ? `<div class="st-alert err">${state.errorMsg}</div>` : ""}
        <div id="st-body"></div>
      </div>
    `;

    rootEl.querySelector("#st-subj-select").onchange = async (e) => {
      state.activeSubject = state.subjects.find((s) => s.id === Number(e.target.value));
      state.exam.queue = [];
      state.exam.queueKey = "";
      await loadSubjectData();
      render();
    };
    rootEl.querySelector("#st-add-subj").onclick = async () => {
      const name = prompt("Název nového předmětu (např. MA1):");
      if (!name || !name.trim()) return;
      const { data, error } = await sb.from("study_subjects").insert({ name: name.trim(), teacher_rules: "" }).select().single();
      if (error) { state.errorMsg = error.message; render(); return; }
      state.subjects.push(data);
      state.activeSubject = data;
      state.exam.queue = [];
      state.exam.queueKey = "";
      await loadSubjectData();
      render();
    };
    rootEl.querySelector("#st-key-toggle").onclick = () => {
      state.showKeyBox = !state.showKeyBox;
      render();
    };
    if (state.showKeyBox) {
      rootEl.querySelector("#st-key-save").onclick = () => {
        localStorage.setItem(LS_KEY, rootEl.querySelector("#st-key-in").value.trim());
        localStorage.setItem(LS_MODEL, rootEl.querySelector("#st-model-in").value.trim() || DEFAULT_MODEL);
        state.showKeyBox = false;
        state.errorMsg = "";
        window.appShowToast?.("API klíč uložen.");
        render();
      };
    }
    rootEl.querySelectorAll("[data-tab]").forEach((btn) => {
      btn.onclick = () => { state.subTab = btn.dataset.tab; render(); };
    });

    const body = rootEl.querySelector("#st-body");
    if (state.subTab === "dashboard") renderDashboard(body);
    if (state.subTab === "docs") renderDocs(body);
    if (state.subTab === "cards") renderCards(body);
    if (state.subTab === "exam") renderExam(body);
    if (state.subTab === "guide") renderGuide(body);
  }

  function renderDashboard(body) {
    const subj = state.activeSubject;
    const weak = state.concepts.slice(0, 6);
    const nLec = docsByType("lecture").length;
    const nEx = docsByType("exercises").length;
    const nExam = docsByType("exam").length;
    body.innerHTML = `
      <div class="st-grid" style="margin-bottom:12px;">
        <div class="st-card">
          <div style="font-size:12px;color:#94a3b8">Materiály</div>
          <div style="font-size:14px;font-weight:600;margin-top:4px;">📘 ${nLec} přednášek · 📝 ${nEx} příkladů · 🎯 ${nExam} testů</div>
        </div>
        <div class="st-card"><div style="font-size:12px;color:#94a3b8">Koncepty & Metody</div><div style="font-size:24px;font-weight:700">${state.concepts.length}</div></div>
        <div class="st-card"><div style="font-size:12px;color:#94a3b8">Kartičky k opakování</div><div style="font-size:24px;font-weight:700;color:#818cf8">${state.cards.length}</div></div>
      </div>
      <div class="st-grid">
        <div class="st-card">
          <h3 style="margin-top:0">Nejslabší témata</h3>
          ${weak.length === 0 ? `<p style="color:#64748b;font-size:13px">Zatím nic. Nahraj přednášku, příklady nebo test v záložce Materiály.</p>` : weak.map((c) => `
            <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;padding:8px 0;border-bottom:1px solid #1e293b;">
              <div><span style="font-size:11px;color:#818cf8;text-transform:uppercase">[${c.type}]</span> ${c.title} <small style="color:#64748b">(${Math.round(c.mastery_score)}%)</small></div>
              <div style="display:flex;gap:4px;">
                <button class="st-btn" data-guide-c="${c.id}" title="Vysvětlit a provést krok za krokem">💡 Průvodce</button>
                <button class="st-btn" data-drill="${c.id}">Procvičit</button>
              </div>
            </div>`).join("")}
        </div>
        <div class="st-card">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
            <h3 style="margin:0">Pravidla vyučujícího</h3>
            <button id="st-save-rules" class="st-btn primary">Uložit</button>
          </div>
          <textarea id="st-rules-txt" class="st-textarea" rows="8">${subj?.teacher_rules || ""}</textarea>
        </div>
      </div>
    `;
    body.querySelectorAll("[data-drill]").forEach((b) => {
      b.onclick = () => { state.exam.conceptId = b.dataset.drill; state.exam.customTopic = ""; state.subTab = "exam"; render(); };
    });
    body.querySelectorAll("[data-guide-c]").forEach((b) => {
      b.onclick = () => {
        state.guide.conceptId = b.dataset.guideC;
        state.guide.topic = "";
        state.subTab = "guide";
        render();
      };
    });
    body.querySelector("#st-save-rules").onclick = async () => {
      const rules = body.querySelector("#st-rules-txt").value;
      const { error } = await sb.from("study_subjects").update({ teacher_rules: rules }).eq("id", subj.id);
      if (error) state.errorMsg = error.message;
      else { subj.teacher_rules = rules; window.appShowToast?.("Pravidla uložena."); }
      render();
    };
  }

  function renderDocs(body) {
    const cat = state.docCategory;
    const meta = DOC_TYPES[cat];
    const list = docsByType(cat);
    const activeDoc = state.activeDocByCat[cat];

    body.innerHTML = `
      <div class="st-cat-bar">
        ${Object.entries(DOC_TYPES).map(([key, info]) => {
          const cnt = docsByType(key).length;
          return `<button class="st-btn ${cat === key ? "active" : ""}" data-doc-cat="${key}">${info.label} (${cnt})</button>`;
        }).join("")}
      </div>

      <div class="st-card" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;">
        <div>
          <strong>${meta.label}</strong>
          <div style="font-size:12px;color:#94a3b8">${meta.desc}</div>
        </div>
        <label class="st-btn primary">
          ${meta.btn}
          <input id="st-doc-in" type="file" accept=".pdf,image/*" multiple style="display:none">
        </label>
      </div>

      <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:12px;">
        ${list.map((d) => `<button class="st-btn ${activeDoc?.id === d.id ? "active" : ""}" data-doc="${d.id}">${escAttr(d.filename)}</button>`).join("")}
      </div>

      ${activeDoc ? `
        <div class="st-card">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;padding-bottom:8px;border-bottom:1px solid #1e293b;">
            <strong style="color:#a5b4fc;">${escAttr(activeDoc.filename)}</strong>
            <button id="st-del-doc" class="st-btn danger" style="padding:4px 10px;font-size:12px;">Smazat dokument</button>
          </div>
          <div id="st-doc-md" class="st-math"></div>
        </div>
      ` : `<div class="st-card" style="color:#64748b">V sekci <strong>${meta.label}</strong> zatím nemáš žádný nahraný soubor.</div>`}
    `;

    if (activeDoc) {
      renderMdMath(body.querySelector("#st-doc-md"), activeDoc.clean_markdown);
      body.querySelector("#st-del-doc").onclick = async () => {
        if (!confirm(`Smazat "${activeDoc.filename}" a z něj vytažené koncepty?`)) return;
        const { error } = await sb.from("study_documents").delete().eq("id", activeDoc.id);
        if (error) state.errorMsg = error.message;
        else {
          await loadSubjectData();
          window.appShowToast?.("Dokument smazán.");
        }
        render();
      };
    }

    body.querySelectorAll("[data-doc-cat]").forEach((b) => {
      b.onclick = () => { state.docCategory = b.dataset.docCat; render(); };
    });

    body.querySelectorAll("[data-doc]").forEach((b) => {
      b.onclick = () => {
        state.activeDocByCat[cat] = list.find((d) => d.id === Number(b.dataset.doc));
        render();
      };
    });

    body.querySelector("#st-doc-in").onchange = async (e) => {
      const files = Array.from(e.target.files || []);
      if (files.length === 0) return;
      state.errorMsg = "";
      state.busyMsg = `Zpracovávám (${meta.short}) přes Gemini API...`;
      render();

      try {
        const parts = [];
        const isPdf = files.length === 1 && (files[0].type === "application/pdf" || files[0].name.toLowerCase().endsWith(".pdf"));
        const displayName = files.length === 1 ? files[0].name : `${meta.short}: ${files[0].name} (+${files.length - 1})`;

        if (isPdf) {
          const pdfBase64 = await fileToBase64(files[0]);
          parts.push({ inline_data: { mime_type: "application/pdf", data: pdfBase64 } });
        } else {
          for (let i = 0; i < Math.min(files.length, 6); i++) {
            const f = files[i];
            if (f.type === "application/pdf" || f.name.toLowerCase().endsWith(".pdf")) {
              const b64 = await fileToBase64(f);
              parts.push({ inline_data: { mime_type: "application/pdf", data: b64 } });
            } else {
              const img = await compressImageToBase64(f, 1600, 0.82);
              parts.push({ text: `--- Strana ${i + 1}: ${f.name} ---` });
              parts.push({ inline_data: { mime_type: img.mimeType, data: img.base64 } });
            }
          }
        }

        const rolePrompts = {
          lecture: `
Analyzuj přiloženou PŘEDNÁŠKU "${displayName}" z předmětu "${state.activeSubject.name}".
Úkol:
1. clean_markdown: Přehledný teoretický přepis celé přednášky v češtině (Markdown + LaTeX $...$ a $$...$$), rozlušti i ruční poznámky.
2. concepts: Klíčové definice, věty, důkazy, algoritmy a poznámky ke značení.
3. flashcards: 8–15 studijních kartiček na teorii a definice (s concept_title odpovídajícím concepts).`,
          exercises: `
Analyzuj přiložený soubor PŘÍKLADŮ / CVIČENÍ "${displayName}" z předmětu "${state.activeSubject.name}".
Úkol:
1. clean_markdown: Přehledný přepis všech příkladů (zadání + pokud je přiložené řešení, tak čistý postup; pokud není, přidej stručný návod/klíčový krok ke každému příkladu) v češtině (Markdown + LaTeX).
2. concepts: Vytáhni HLAVNÍ TYPY ÚLOH a VÝPOČETNÍ POSTUPY (type většinou "algorithm" nebo "notation"), aby se student naučil rozpoznat jakou metodu kdy použít.
3. flashcards: 6–12 kartiček zaměřených na rozpoznání metody („Když vidím X, jaký je postup?“ / klíčové vzorce a triky).`,
          exam: `
Analyzuj přiložený TEST / ZKOUŠKU OD VYUČUJÍCÍHO "${displayName}" z předmětu "${state.activeSubject.name}".
Úkol:
1. clean_markdown:
   - Nejprve sekce "## Analýza stylu vyučujícího" (typická struktura testu, bodování, na co si vyučující potrpí, časté chytáky).
   - Následně kompletní čistý přepis všech úloh z testu v Markdownu + LaTeXu včetně stručných vzorových výsledků/postupů.
2. concepts: Klíčové zkouškové okruhy a chytáky z tohoto testu (v title vždy uveď krátký název tématu).
3. flashcards: 5–10 kartiček na kritické chytáky a typické zkouškové otázky z tohoto testu.`,
        };

        const prompt = `
Jsi špičkový univerzitní lektor matematiky.
${rolePrompts[cat]}
Pravidla vyučujícího:
${state.activeSubject.teacher_rules || "Standardní vysokoškolské značení."}
${LATEX_RULE}`;

        parts.push({ text: prompt });

        const parsed = await callGeminiDirect(parts, SCHEMAS.ingest_doc, 0.2);

        const { data: docRow, error: dErr } = await sb
          .from("study_documents")
          .insert({
            subject_id: state.activeSubject.id,
            doc_type: cat,
            filename: displayName,
            clean_markdown: parsed.clean_markdown,
          })
          .select()
          .single();
        if (dErr) throw dErr;

        const titleToId = {};
        for (const c of parsed.concepts || []) {
          const { data: cRow } = await sb
            .from("study_concepts")
            .insert({
              document_id: docRow.id,
              subject_id: state.activeSubject.id,
              type: c.type,
              title: c.title,
              content_latex: c.content_latex,
              notation_notes: c.notation_notes || "",
            })
            .select()
            .single();
          if (cRow) titleToId[c.title.trim().toLowerCase()] = cRow.id;
        }
        const fcRows = (parsed.flashcards || []).map((f) => ({
          concept_id: titleToId[(f.concept_title || "").trim().toLowerCase()] || null,
          subject_id: state.activeSubject.id,
          front_latex: f.front_latex,
          back_latex: f.back_latex,
        }));
        if (fcRows.length > 0) await sb.from("study_flashcards").insert(fcRows);

        await loadSubjectData();
        state.activeDocByCat[cat] = docRow;
        state.busyMsg = `Hotovo (${meta.short})! Přidáno ${(parsed.concepts || []).length} položek a ${fcRows.length} kartiček.`;
      } catch (err) {
        state.errorMsg = err.message;
        state.busyMsg = "";
      }
      render();
    };
  }

  function renderCards(body) {
    const card = state.cards[state.cardIdx];
    body.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
        <span style="font-size:13px;color:#94a3b8">${card ? `Kartička ${state.cardIdx + 1} / ${state.cards.length}` : "Vše zopakováno"}</span>
        <button id="st-toggle-all" class="st-btn">${state.includeAllCards ? "Jen dnešní (due)" : "Procvičit všechny"}</button>
      </div>
      ${!card ? `<div class="st-card" style="text-align:center;padding:30px">Na dnešek máš hotovo!</div>` : `
        <div id="st-card-box" class="st-card" style="min-height:220px;cursor:pointer;">
          <div style="font-size:11px;text-transform:uppercase;color:#818cf8;margin-bottom:10px;">${state.cardFlipped ? "Odpověď" : "Otázka (klikni pro otočení)"}</div>
          <div id="st-card-content" class="st-math" style="font-size:16px;"></div>
        </div>
        ${state.cardFlipped ? `
          <div class="st-grid" style="grid-template-columns:repeat(4,1fr);">
            <button class="st-btn danger" data-rate="1">1 · Znovu</button>
            <button class="st-btn" data-rate="2">2 · Těžké</button>
            <button class="st-btn success" data-rate="3">3 · Dobře</button>
            <button class="st-btn primary" data-rate="4">4 · Snadné</button>
          </div>` : ""}
      `}
    `;
    body.querySelector("#st-toggle-all").onclick = async () => {
      state.includeAllCards = !state.includeAllCards;
      await loadSubjectData();
      render();
    };
    if (card) {
      renderMdMath(body.querySelector("#st-card-content"), state.cardFlipped ? card.back_latex : card.front_latex);
      body.querySelector("#st-card-box").onclick = () => { state.cardFlipped = !state.cardFlipped; render(); };
      body.querySelectorAll("[data-rate]").forEach((b) => {
        b.onclick = async () => {
          const upd = scheduleFSRS(card, Number(b.dataset.rate));
          await sb.from("study_flashcards").update(upd).eq("id", card.id);
          state.cardFlipped = false;
          state.cardIdx += 1;
          render();
        };
      });
    }
  }

  function renderExam(body) {
    const ex = state.exam;
    const hasTeacherDocs = docsByType("exam").length > 0 || docsByType("exercises").length > 0;
    const nextLabel = ex.queue.length > 0
      ? `Další příklad → (${ex.queue.length} v zásobě)`
      : "Další příklad → (nová sada)";

    body.innerHTML = `
      <div class="st-card">
        <div class="st-grid" style="margin-bottom:10px;">
          <div>
            <label style="font-size:12px;color:#94a3b8">Téma z nahraných materiálů</label>
            <select id="st-ex-concept" class="st-select">
              <option value="">Automaticky (nejslabší téma)</option>
              ${state.concepts.map((c) => `<option value="${c.id}" ${String(c.id) === String(ex.conceptId) ? "selected" : ""}>[${c.type}] ${escAttr(c.title)}</option>`).join("")}
            </select>
          </div>
          <div>
            <label style="font-size:12px;color:#94a3b8">Nebo vlastní téma</label>
            <input id="st-ex-custom" class="st-input" value="${escAttr(ex.customTopic)}" placeholder="Např. Jordanův tvar, matice přechodu...">
          </div>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between;">
          <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;">
            <select id="st-ex-diff" class="st-select" style="width:auto;">
              <option value="easy" ${ex.difficulty === "easy" ? "selected" : ""}>Lehká</option>
              <option value="medium" ${ex.difficulty === "medium" ? "selected" : ""}>Zápočtová</option>
              <option value="hard" ${ex.difficulty === "hard" ? "selected" : ""}>Zkoušková / SLA</option>
            </select>
            <div class="st-pill-group">
              ${[["practice", "Jen příklady"], ["theory", "Jen teorie"], ["mixed", "Kombinace"]].map(([k, lbl]) =>
                `<button class="st-btn ${ex.mode === k ? "active" : ""}" style="border:none;padding:5px 10px;" data-mode="${k}">${lbl}</button>`
              ).join("")}
            </div>
            ${hasTeacherDocs ? `
              <label style="display:inline-flex;align-items:center;gap:6px;font-size:12px;color:#cbd5e1;cursor:pointer;">
                <input id="st-ex-style" type="checkbox" ${ex.useTeacherStyle ? "checked" : ""}>
                🎯 Podle stylu nahraných testů/příkladů
              </label>
            ` : ""}
          </div>
          <button id="st-ex-gen" class="st-btn primary">${ex.question && ex.queue.length > 0 ? `Další ze sady (${ex.queue.length})` : "Vygenerovat sadu zadání"}</button>
        </div>
      </div>

      ${ex.question ? `
        <div class="st-card">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;flex-wrap:wrap;gap:8px;">
            <strong style="color:#818cf8;font-size:13px;">Téma: ${escAttr(ex.question.conceptTitle)}</strong>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <button id="st-ex-stuck" class="st-btn warn">💡 Nevím jak na to</button>
              ${ex.question.hints.length > ex.showHints ? `<button id="st-hint-btn" class="st-btn">Nápověda (${ex.showHints}/${ex.question.hints.length})</button>` : ""}
              <button id="st-sol-btn" class="st-btn">${ex.showSolution ? "Skrýt řešení" : "Ověřené řešení"}</button>
            </div>
          </div>
          <div id="st-ex-q" class="st-math"></div>
          <div id="st-ex-hints"></div>
          ${ex.showSolution ? `<div class="st-card" style="background:#020617;margin-top:12px;"><div id="st-ex-vsol" class="st-math"></div></div>` : ""}
        </div>

        <div class="st-card">
          <div style="display:flex;justify-content:space-between;margin-bottom:6px;">
            <strong style="font-size:13px;">Tvoje řešení (text nebo až ${MAX_PHOTOS} fotek)</strong>
            <span style="font-size:12px;color:#94a3b8">${ex.photos.length} / ${MAX_PHOTOS} fotek</span>
          </div>
          <textarea id="st-ex-ans" class="st-textarea" rows="3" placeholder="Volitelný text...">${ex.answerText}</textarea>
          <div class="st-photos">
            ${ex.photos.map((p, i) => `<div class="st-photo"><img src="${p.preview}"><button data-rm-photo="${i}">✕</button></div>`).join("")}
          </div>
          <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-top:10px;">
            <label class="st-btn">${ex.photos.length >= MAX_PHOTOS ? "Limit 5 fotek" : "📷 Vyfotit / nahrát fotky"}
              <input id="st-ex-photos" type="file" accept="image/*" multiple ${ex.photos.length >= MAX_PHOTOS ? "disabled" : ""} style="display:none">
            </label>
            <button id="st-ex-eval" class="st-btn success">Zkontrolovat řešení</button>
          </div>
        </div>
      ` : ""}

      ${ex.evaluation ? `
        <div class="st-card" style="border-color:${ex.evaluation.is_passed ? "#10b981" : "#ef4444"}">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;flex-wrap:wrap;gap:10px;">
            <h3 style="margin:0">${ex.evaluation.is_passed ? "✅ Uznáno" : "❌ Vráceno"} (${ex.evaluation.score}/100)</h3>
            <button id="st-ex-next" class="st-btn primary">${nextLabel}</button>
          </div>
          <div class="st-grid">
            <div class="st-card" style="background:#052e16"><strong style="color:#6ee7b7">Co je správně</strong><div id="st-ev-ok" class="st-math"></div></div>
            <div class="st-card" style="background:#450a0a"><strong style="color:#fca5a5">Co je špatně</strong><div id="st-ev-bad" class="st-math"></div></div>
          </div>
          <div class="st-grid">
            <div class="st-card" style="background:#020617"><strong>Výpočet</strong><div id="st-ev-calc" class="st-math"></div></div>
            <div class="st-card" style="background:#020617"><strong style="color:#fcd34d">Formální zápis</strong><div id="st-ev-form" class="st-math"></div></div>
          </div>
          <div class="st-card" style="background:#020617"><strong style="color:#818cf8">Neprůstřelné vzorové řešení</strong><div id="st-ev-sol" class="st-math"></div></div>
        </div>
      ` : ""}
    `;

    body.querySelector("#st-ex-concept").onchange = (e) => { ex.conceptId = e.target.value; ex.customTopic = ""; };
    body.querySelector("#st-ex-custom").oninput = (e) => { ex.customTopic = e.target.value; };
    body.querySelector("#st-ex-diff").onchange = (e) => { ex.difficulty = e.target.value; };
    body.querySelectorAll("[data-mode]").forEach((b) => { b.onclick = () => { ex.mode = b.dataset.mode; render(); }; });
    const styleCb = body.querySelector("#st-ex-style");
    if (styleCb) styleCb.onchange = (e) => { ex.useTeacherStyle = e.target.checked; };

    const runGenerate = async (isNext) => {
      state.errorMsg = "";
      ex.evaluation = null;
      ex.photos = [];
      ex.answerText = "";
      ex.showHints = 0;
      ex.showSolution = false;
      if (!isNext) ex.solvedCount = 0;

      let concept = null;
      if (!ex.customTopic.trim()) {
        concept = ex.conceptId
          ? state.concepts.find((c) => String(c.id) === String(ex.conceptId))
          : state.concepts[0];
        if (!concept) {
          state.errorMsg = "Nahraj nejdřív materiály nebo napiš vlastní téma.";
          render();
          return;
        }
      }

      const title = ex.customTopic.trim() || concept.title;
      const currentKey = `${state.activeSubject.id}|${title}|${ex.difficulty}|${ex.mode}|${ex.useTeacherStyle}`;

      if (ex.queueKey === currentKey && ex.queue.length > 0) {
        const nextQ = ex.queue.shift();
        ex.question = { ...nextQ, conceptId: concept?.id || null, conceptTitle: `${title} · ${nextQ.archetype}`, baseTitle: title };
        addRecentProblem(title, nextQ.question_latex);
        render();
        return;
      }

      state.busyMsg = "Generuji sadu 5 různorodých příkladů a ověřuji řešení...";
      render();

      try {
        const modeMap = {
          practice: "TYP ZADÁNÍ: JEN PŘÍKLADY (konkrétní výpočetní úlohy s čistými čísly, bez definic).",
          theory: "TYP ZADÁNÍ: JEN TEORIE (definice, věty s předpoklady, krátké důkazy, rozhodni/dokaž).",
          mixed: "TYP ZADÁNÍ: KOMBINACE (a) krátká teoretická otázka, b) navazující výpočetní příklad).",
        };
        const styleCtx = ex.useTeacherStyle ? buildTeacherStyleContext() : "";
        const batchRules = nextArchetypeBatch().join("\n");

        const prompt = `
Jsi přísný vysokoškolský cvičící předmětu "${state.activeSubject.name}".
Vymysli PŘESNĚ 5 ZCELA ODLIŠNÝCH úloh na téma: "${title}".
Kontext: ${concept?.content_latex || "(Vlastní téma)"}
Obtížnost: ${ex.difficulty}
${modeMap[ex.mode] || modeMap.mixed}
Pravidla vyučujícího:
${state.activeSubject.teacher_rules || ""}
${styleCtx ? `\n${styleCtx}\n` : ""}

POVINNÁ ROZMANITOST — každá z 5 úloh MUSÍ použít jiný matematický typ podle tohoto seznamu (NIKDY nekopíruj stejný vzorec jen se změnou koeficientů a nepoužívej otřepaný zlomek typu ((an+b)/(an-c))^(n^2)):
${batchRules}

Pokud některý z typů nedává pro toto téma smysl (např. v lineární algebře), nahraď ho jiným jasně odlišným typem objektu (matice 2×2/3×3, polynomy, vektory v R^n, zobrazení, parametr).
U každé úlohy do pole archetype napiš 2–4 slova popisující použitý typ, a v verified_solution_latex úlohu pečlivě vyřeš a zkontroluj.
Piš česky v Markdownu + LaTeXu. ${LATEX_RULE}`;

        const res = await callGeminiDirect([{ text: prompt }], SCHEMAS.generate_exam_batch, 0.95);
        const list = Array.isArray(res.problems) ? res.problems : [];
        if (list.length === 0) throw new Error("AI nevrátilo žádné příklady.");

        ex.queueKey = currentKey;
        const first = list.shift();
        ex.queue = list;
        ex.question = { ...first, conceptId: concept?.id || null, conceptTitle: `${title} · ${first.archetype}`, baseTitle: title };
        addRecentProblem(title, first.question_latex);
      } catch (err) {
        state.errorMsg = err.message;
      }
      state.busyMsg = "";
      render();
    };

    body.querySelector("#st-ex-gen").onclick = () => runGenerate(false);

    if (ex.question) {
      renderMdMath(body.querySelector("#st-ex-q"), ex.question.question_latex);
      if (ex.showHints > 0) {
        renderMdMath(body.querySelector("#st-ex-hints"), ex.question.hints.slice(0, ex.showHints).map((h, i) => `**Nápověda ${i + 1}:** ${h}`).join("\n\n"));
      }
      if (ex.showSolution) renderMdMath(body.querySelector("#st-ex-vsol"), ex.question.verified_solution_latex);
      body.querySelector("#st-ex-stuck").onclick = () => {
        const cleanTitle = ex.question.baseTitle || ex.question.conceptTitle;
        state.guide.conceptId = ex.question.conceptId ? String(ex.question.conceptId) : "";
        state.guide.topic = ex.question.conceptId ? "" : cleanTitle;
        state.guide.stuckOn = `Nevím, jak spočítat tenhle typ úlohy (${cleanTitle}).`;
        state.guide.explanation = null;
        state.guide.session = null;
        state.subTab = "guide";
        render();
      };
      const hb = body.querySelector("#st-hint-btn");
      if (hb) hb.onclick = () => { ex.showHints += 1; render(); };
      body.querySelector("#st-sol-btn").onclick = () => { ex.showSolution = !ex.showSolution; render(); };
      body.querySelector("#st-ex-ans").oninput = (e) => { ex.answerText = e.target.value; };
      body.querySelectorAll("[data-rm-photo]").forEach((b) => {
        b.onclick = () => { ex.photos.splice(Number(b.dataset.rmPhoto), 1); render(); };
      });
      body.querySelector("#st-ex-photos").onchange = async (e) => {
        const files = Array.from(e.target.files || []).slice(0, MAX_PHOTOS - ex.photos.length);
        for (const f of files) ex.photos.push(await compressImageToBase64(f));
        render();
      };
      body.querySelector("#st-ex-eval").onclick = async () => {
        if (!ex.answerText.trim() && ex.photos.length === 0) {
          state.errorMsg = "Napiš odpověď nebo přilož alespoň 1 fotku.";
          render();
          return;
        }
        state.errorMsg = "";
        state.busyMsg = "Kontroluji fotky a formální zápis...";
        render();
        try {
          const parts = [];
          ex.photos.forEach((p, idx) => {
            parts.push({ text: `--- Fotka řešení: Strana ${idx + 1} ---` });
            parts.push({ inline_data: { mime_type: p.mimeType, data: p.base64 } });
          });
          parts.push({
            text: `
Jsi přísný univerzitní cvičící předmětu "${state.activeSubject.name}". Zkontroluj studentovo řešení (text a/nebo fotky).
Zadání: ${ex.question.question_latex}
Referenční řešení: ${ex.question.verified_solution_latex || ""}
Pravidla vyučujícího: ${state.activeSubject.teacher_rules || ""}
Text studenta: ${ex.answerText || "(Pouze fotky.)"}

Vyhodnoť score (0–100), is_passed (>= 70 bez fatální chyby), what_is_correct, what_is_wrong (přesně kde), calculation_feedback, formal_notation_feedback, missing_steps a model_solution_latex.
Piš česky, konkrétně, v Markdownu + LaTeXu. ${LATEX_RULE}`,
          });

          const ev = await callGeminiDirect(parts, SCHEMAS.evaluate_exam, 0.15);
          ex.evaluation = ev;
          ex.solvedCount += 1;
          await sb.from("study_exam_logs").insert({
            subject_id: state.activeSubject.id,
            concept_id: ex.question.conceptId,
            question_latex: ex.question.question_latex,
            user_answer: ex.answerText || `[${ex.photos.length} fotek]`,
            ai_feedback_json: ev,
            score: ev.score,
          });
        } catch (err) {
          state.errorMsg = err.message;
        }
        state.busyMsg = "";
        render();
      };
    }

    if (ex.evaluation) {
      const ev = ex.evaluation;
      renderMdMath(body.querySelector("#st-ev-ok"), (ev.what_is_correct || []).map((x) => `- ${x}`).join("\n") || "Nic k uznání.");
      renderMdMath(body.querySelector("#st-ev-bad"), (ev.what_is_wrong || []).map((x) => `- ${x}`).join("\n") || "Žádné chyby!");
      renderMdMath(body.querySelector("#st-ev-calc"), ev.calculation_feedback);
      renderMdMath(body.querySelector("#st-ev-form"), ev.formal_notation_feedback);
      renderMdMath(body.querySelector("#st-ev-sol"), ev.model_solution_latex);
      body.querySelector("#st-ex-next").onclick = () => runGenerate(true);
    }
  }

  function renderGuide(body) {
    const g = state.guide;
    const resolveTopic = () => {
      const c = g.conceptId ? state.concepts.find((x) => String(x.id) === String(g.conceptId)) : null;
      return {
        concept: c,
        title: g.topic.trim() || c?.title || "",
      };
    };

    body.innerHTML = `
      <div class="st-card">
        <h3 style="margin-top:0;margin-bottom:6px;">💡 Nevím, jak se to počítá — Vysvětlení & Interaktivní průvodce</h3>
        <p style="font-size:12px;color:#94a3b8;margin-top:0;">
          Ukáže postup na <strong>lehčím</strong> a pak <strong>složitějším</strong> příkladu a následně tě provede novým příkladem otázkami na podstatné kroky (žádné triviální dosazování).
        </p>
        <div class="st-grid" style="margin-bottom:10px;">
          <div>
            <label style="font-size:12px;color:#94a3b8">Téma z nahraných materiálů</label>
            <select id="st-g-concept" class="st-select">
              <option value="">-- Nebo napiš vlastní téma vedle --</option>
              ${state.concepts.map((c) => `<option value="${c.id}" ${String(c.id) === String(g.conceptId) ? "selected" : ""}>[${c.type}] ${escAttr(c.title)}</option>`).join("")}
            </select>
          </div>
          <div>
            <label style="font-size:12px;color:#94a3b8">Vlastní téma</label>
            <input id="st-g-topic" class="st-input" value="${escAttr(g.topic)}" placeholder="Např. Matice lineárního zobrazení, integrace per partes...">
          </div>
        </div>
        <div style="margin-bottom:10px;">
          <label style="font-size:12px;color:#94a3b8">Co přesně nechápeš / kde se zasekáváš? (volitelné — průvodce se bude ptát hlavně na tohle)</label>
          <textarea id="st-g-stuck" class="st-textarea" rows="2" placeholder="Např. Nevím, proč se mění báze přes inverzní matici a jak sestavit soustavu pro vlastní vektory...">${g.stuckOn}</textarea>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end;">
          <button id="st-g-explain" class="st-btn primary">1. Vysvětlit (lehčí + složitější příklad)</button>
          <button id="st-g-start" class="st-btn success">2. Rovnou spustit průvodce</button>
        </div>
      </div>

      ${g.explanation ? `
        <div class="st-card">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:8px;">
            <strong style="color:#818cf8;">Krok 1 · Princip a dva vzorové příklady</strong>
            <div style="display:flex;gap:8px;">
              <button id="st-g-toggle-ex" class="st-btn">${g.showExamples ? "Skrýt vzorové příklady" : "Zobrazit vzorové příklady"}</button>
              <button id="st-g-start-2" class="st-btn success">▶ Provést novým příkladem</button>
            </div>
          </div>
          ${g.showExamples ? `
            <div class="st-card" style="background:#020617;">
              <strong style="color:#a5b4fc;">Klíčový princip</strong>
              <div id="st-g-core" class="st-math"></div>
            </div>
            <div class="st-card" style="background:#1c1917;border-color:#78350f;">
              <strong style="color:#fcd34d;">Na čem se nejčastěji pohoří (tohle pak budeme trénovat)</strong>
              <div id="st-g-pitfalls" class="st-math"></div>
            </div>
            <div class="st-grid">
              <div class="st-card" style="background:#020617;border-color:#065f46;">
                <strong style="color:#6ee7b7;">Lehčí příklad (čistá mechanika)</strong>
                <div id="st-g-easy" class="st-math"></div>
              </div>
              <div class="st-card" style="background:#020617;border-color:#4338ca;">
                <strong style="color:#818cf8;">Složitější příklad (zkoušková úroveň)</strong>
                <div id="st-g-hard" class="st-math"></div>
              </div>
            </div>
          ` : ""}
        </div>
      ` : ""}

      ${g.session ? `
        <div class="st-card" style="border-color:#10b981;">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px;">
            <strong style="color:#6ee7b7;">Krok 2 · Interaktivní průvodce</strong>
            <div style="display:flex;gap:8px;">
              <button id="st-g-new-prob" class="st-btn">↻ Jiný vedený příklad</button>
              <button id="st-g-to-exam" class="st-btn primary">Zkusit ostrý příklad →</button>
            </div>
          </div>

          <div class="st-card" style="background:#020617;">
            <strong style="color:#94a3b8;font-size:12px;">ZADÁNÍ PŘÍKLADU</strong>
            <div id="st-gs-prob" class="st-math"></div>
          </div>

          ${g.session.solutionSoFar ? `
            <div class="st-card" style="background:#020617;border-color:#334155;">
              <strong style="color:#a5b4fc;font-size:12px;">DOSAVADNÍ POSTUP ŘEŠENÍ</strong>
              <div id="st-gs-sofar" class="st-math"></div>
            </div>
          ` : ""}

          ${g.session.history.length > 0 ? `
            <div style="margin-bottom:12px;">
              ${g.session.history.map((h, idx) => `
                <div class="st-step-item ${h.ok ? "ok" : "bad"}">
                  <div style="font-size:11px;color:#94a3b8;margin-bottom:4px;">Krok ${idx + 1} · ${h.ok ? "✅ Správná úvaha" : "💡 Upřesnění"}</div>
                  <div id="st-gs-hq-${idx}" class="st-math" style="font-size:13px;color:#cbd5e1;"></div>
                  <div style="font-size:12px;color:#94a3b8;margin:4px 0;"><strong>Ty:</strong> ${escAttr(h.a)}</div>
                  <div id="st-gs-hf-${idx}" class="st-math" style="font-size:13px;"></div>
                </div>
              `).join("")}
            </div>
          ` : ""}

          ${g.session.isFinished ? `
            <div class="st-alert info" style="border-color:#10b981;background:#052e16;color:#d1fae5;">
              🎉 Příklad máš kompletně za sebou! Můžeš si dát další vedený příklad, nebo přejít na ostrý příklad ve Zkouškovém režimu.
            </div>
          ` : `
            <div class="st-card" style="background:#0f172a;border-color:#6366f1;">
              <div style="margin-bottom:6px;"><span class="st-badge">Testuje: ${escAttr(g.session.focusPoint || "Klíčový krok")}</span></div>
              <div id="st-gs-curq" class="st-math" style="font-size:15px;margin-bottom:10px;"></div>
              <textarea id="st-gs-reply" class="st-textarea" rows="3" placeholder="Napiš svou úvahu, vzorec nebo další krok (nemusíš řešit triviální počty)...">${g.replyText}</textarea>
              <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-top:10px;">
                <button id="st-gs-idk" class="st-btn warn">Nevím tento krok — vysvětli a posuň dál</button>
                <button id="st-gs-send" class="st-btn success">Odpovědět →</button>
              </div>
            </div>
          `}
        </div>
      ` : ""}
    `;

    body.querySelector("#st-g-concept").onchange = (e) => { g.conceptId = e.target.value; if (e.target.value) g.topic = ""; };
    body.querySelector("#st-g-topic").oninput = (e) => { g.topic = e.target.value; if (e.target.value.trim()) g.conceptId = ""; };
    body.querySelector("#st-g-stuck").oninput = (e) => { g.stuckOn = e.target.value; };

    const runExplain = async () => {
      const { concept, title } = resolveTopic();
      if (!title) {
        state.errorMsg = "Vyber téma z nahraných materiálů nebo napiš vlastní téma.";
        render();
        return;
      }
      state.errorMsg = "";
      state.busyMsg = "Připravuji vysvětlení na lehčím a složitějším příkladu...";
      g.showExamples = true;
      render();
      try {
        const styleCtx = buildTeacherStyleContext();
        const prompt = `
Jsi špičkový vysokoškolský lektor předmětu "${state.activeSubject.name}".
Student nerozumí, jak se počítá / řeší téma: "${title}".
Kontext z materiálů: ${concept?.content_latex || "(Vlastní téma)"}
Co student konkrétně nechápe: ${g.stuckOn.trim() || "Celkový postup, kdy jakou metodu zvolit a na co si dát pozor."}
Pravidla vyučujícího:
${state.activeSubject.teacher_rules || ""}
${styleCtx ? `\n${styleCtx}\n` : ""}

Vytvoř strukturované vysvětlení v češtině (Markdown + LaTeX):
1. core_idea_latex: Stručně a k věci hlavní myšlenka / rozhodovací algoritmus (žádná vata).
2. key_pitfalls: 3–4 konkrétní zlomová místa nebo časté chyby (včetně formálního zápisu vyučujícího).
3. easy_example_latex: LEHČÍ vzorový příklad (zadání + kompletní postup krok za krokem s krátkým vysvětlením PROČ děláme každý klíčový krok).
4. hard_example_latex: SLOŽITĚJŠÍ vzorový příklad (zápočtová/zkoušková úroveň, strukturálně jiný než lehčí příklad, s chytákem nebo netriviálním krokem + kompletní postup).
${LATEX_RULE}`;

        g.explanation = await callGeminiDirect([{ text: prompt }], SCHEMAS.guide_explain, 0.35);
      } catch (err) {
        state.errorMsg = err.message;
      }
      state.busyMsg = "";
      render();
    };

    const runStartGuide = async () => {
      const { concept, title } = resolveTopic();
      if (!title) {
        state.errorMsg = "Vyber téma z nahraných materiálů nebo napiš vlastní téma.";
        render();
        return;
      }
      state.errorMsg = "";
      state.busyMsg = "Vymýšlím vedený příklad a první strategickou otázku...";
      g.replyText = "";
      render();
      try {
        const archetype = nextGuideArchetype();
        const prev = getRecentProblems(title).slice(-4).join("\n---\n");
        const prompt = `
Jsi špičkový vysokoškolský tutor předmětu "${state.activeSubject.name}".
Budeš studenta interaktivně provázet řešením jednoho NOVÉHO příkladu na téma: "${title}".
Kontext: ${concept?.content_latex || "(Vlastní téma)"}
S čím měl student problém: ${g.stuckOn.trim() || "Celkový postup a klíčové kroky."}
Klíčové slabiny z vysvětlení: ${(g.explanation?.key_pitfalls || []).join(" | ")}
Pravidla vyučujícího:
${state.activeSubject.teacher_rules || ""}

POVINNÝ TYP ZADÁNÍ: ${archetype} (pokud pro téma nedává smysl, zvol jiný netriviální matematický objekt a vyhni se otřepanému zlomku ((an+b)/(an-c))^(n^2)).
${prev ? `Nedávné příklady (NEOPAKUJ ani neměň jen čísla):\n${prev}` : ""}

${GUIDE_NO_TRIVIAL_RULE}

Vygeneruj:
1. problem_latex: Nové, netriviální zadání (jiné než ve vzorových příkladech), s čistými čísly.
2. focus_point: Krátký štítek (3–6 slov), jaký konkrétní klíčový koncept testuje první otázka.
3. first_question_latex: První konkrétní otázka, která míří rovnou na hlavní rozhodnutí / nastavení postupu (např. jakou metodu/větu použít, jak zapsat matici/rovnici, jaký předpoklad ověřit).
Piš česky v Markdownu + LaTeXu. ${LATEX_RULE}`;

        const started = await callGeminiDirect([{ text: prompt }], SCHEMAS.guide_start, 0.85);
        addRecentProblem(title, started.problem_latex);
        g.showExamples = false;
        g.session = {
          topicTitle: title,
          conceptContent: concept?.content_latex || "",
          problem: started.problem_latex,
          solutionSoFar: "",
          focusPoint: started.focus_point,
          currentQuestion: started.first_question_latex,
          isFinished: false,
          history: [],
        };
      } catch (err) {
        state.errorMsg = err.message;
      }
      state.busyMsg = "";
      render();
    };

    const runStep = async (isIdk) => {
      const sess = g.session;
      if (!sess || sess.isFinished) return;
      const userAnswer = isIdk ? "[Student klikl: Nevím tento krok — vysvětli mi ho a posuň nás dál]" : g.replyText.trim();
      if (!userAnswer) {
        state.errorMsg = "Napiš svou odpověď nebo klikni na 'Nevím tento krok'.";
        render();
        return;
      }
      state.errorMsg = "";
      state.busyMsg = "Vyhodnocuji krok a připravuji další otázku...";
      render();
      try {
        const histText = sess.history
          .map((h, i) => `Krok ${i + 1}\nOtázka: ${h.q}\nOdpověď studenta: ${h.a}\nZpětná vazba: ${h.feedback}`)
          .join("\n---\n");

        const prompt = `
Jsi interaktivní vysokoškolský tutor předmětu "${state.activeSubject.name}".
Téma: "${sess.topicTitle}"
Studentův problém: ${g.stuckOn.trim() || "Klíčové kroky postupu."}
Pravidla vyučujícího:
${state.activeSubject.teacher_rules || ""}

Zadání příkladu:
${sess.problem}

Dosavadní sestavený postup:
${sess.solutionSoFar || "(Zatím na začátku)"}

Předchozí výměny:
${histText || "(Žádné)"}

Aktuální otázka pro studenta:
${sess.currentQuestion}

Odpověď studenta:
${userAnswer}

${GUIDE_NO_TRIVIAL_RULE}

Úkol:
1. is_correct: true pokud je studentova úvaha/krok správně (drobné nepřesnosti toleruj, ale chyby v metodě nebo porušení pravidel vyučujícího označ false). Pokud student klikl "Nevím", nastav false.
2. feedback_latex: Krátká, jasná a přesná zpětná vazba. Pokud odpověděl špatně nebo klikl "Nevím", stručně vysvětli správný postup pro tento krok.
3. solution_so_far_latex: Aktualizovaný čistý zápis řešení od začátku až po právě dokončený krok (rutinní aritmetiku rovnou dopočítej za studenta, ať se nezdržuje).
4. is_finished: true, jakmile jsou všechny klíčové koncepční kroky příkladu vyřešené a v solution_so_far_latex je už kompletní finální výsledek (typicky po 3–5 podstatných krocích).
5. focus_point & next_question_latex: Pokud is_finished je false, polož další otázku zaměřenou POUZE na další podstatný/těžký krok. Pokud is_finished je true, nech next_question_latex prázdný řetězec "".
Piš česky v Markdownu + LaTeXu. ${LATEX_RULE}`;

        const res = await callGeminiDirect([{ text: prompt }], SCHEMAS.guide_step, 0.25);
        sess.history.push({
          q: sess.currentQuestion,
          a: isIdk ? "Nevím tento krok" : g.replyText.trim(),
          ok: res.is_correct,
          feedback: res.feedback_latex,
        });
        sess.solutionSoFar = res.solution_so_far_latex || sess.solutionSoFar;
        sess.isFinished = Boolean(res.is_finished);
        sess.focusPoint = res.focus_point || "";
        sess.currentQuestion = res.next_question_latex || "";
        g.replyText = "";
      } catch (err) {
        state.errorMsg = err.message;
      }
      state.busyMsg = "";
      render();
    };

    body.querySelector("#st-g-explain").onclick = runExplain;
    body.querySelector("#st-g-start").onclick = runStartGuide;

    if (g.explanation) {
      body.querySelector("#st-g-toggle-ex").onclick = () => { g.showExamples = !g.showExamples; render(); };
      body.querySelector("#st-g-start-2").onclick = runStartGuide;
      if (g.showExamples) {
        renderMdMath(body.querySelector("#st-g-core"), g.explanation.core_idea_latex);
        renderMdMath(body.querySelector("#st-g-pitfalls"), (g.explanation.key_pitfalls || []).map((x) => `- ${x}`).join("\n"));
        renderMdMath(body.querySelector("#st-g-easy"), g.explanation.easy_example_latex);
        renderMdMath(body.querySelector("#st-g-hard"), g.explanation.hard_example_latex);
      }
    }

    if (g.session) {
      renderMdMath(body.querySelector("#st-gs-prob"), g.session.problem);
      if (g.session.solutionSoFar) renderMdMath(body.querySelector("#st-gs-sofar"), g.session.solutionSoFar);
      g.session.history.forEach((h, idx) => {
        renderMdMath(body.querySelector(`#st-gs-hq-${idx}`), h.q);
        renderMdMath(body.querySelector(`#st-gs-hf-${idx}`), h.feedback);
      });
      body.querySelector("#st-g-new-prob").onclick = runStartGuide;
      body.querySelector("#st-g-to-exam").onclick = () => {
        state.exam.conceptId = g.conceptId;
        state.exam.customTopic = g.conceptId ? "" : g.session.topicTitle;
        state.subTab = "exam";
        render();
      };
      if (!g.session.isFinished) {
        renderMdMath(body.querySelector("#st-gs-curq"), g.session.currentQuestion);
        const replyEl = body.querySelector("#st-gs-reply");
        replyEl.oninput = (e) => { g.replyText = e.target.value; };
        replyEl.onkeydown = (e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); runStep(false); }
        };
        body.querySelector("#st-gs-send").onclick = () => runStep(false);
        body.querySelector("#st-gs-idk").onclick = () => runStep(true);
      }
    }
  }

  window.initStudyModule = async function (supabaseClient, containerId = "study-view") {
    sb = supabaseClient;
    rootEl = document.getElementById(containerId);
    if (!rootEl) return;
    injectStyles();
    try {
      await loadSubjects();
      render();
    } catch (err) {
      rootEl.innerHTML = `<div class="st-wrap"><div class="st-alert err">Chyba načtení studijního modulu: ${err.message}</div></div>`;
    }
  };
})();