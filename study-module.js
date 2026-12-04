// study-module.js (100% klientská verze pro GitHub Pages + Supabase + přímé Gemini API)
(function () {
  const LS_KEY = "study_gemini_api_key";
  const LS_MODEL = "study_gemini_model";
  const DEFAULT_MODEL = "gemini-3.5-flash-lite";

  const DEFAULT_LAA_RULES = [
    "1. Nepoužívat šipku (→) mezi polynomem/maticí a souřadnicovým vektorem – vždy zavést standardní bázi a použít souřadnicové značení (\\hat{x} nebo [x]_B).",
    "2. Hodnost matice značit h(A), adjungovanou matici A^A, rozměr matice m/n.",
    "3. Jádro zobrazení Ker L nikdy není prázdná množina (∅) – triviální jádro je {0}.",
    "4. Před každou blokovou maticí explicitně odvodit maticovou rovnici z definice.",
    "5. Při hledání báze obrazu řádkovými úpravami nepsat pravou stranu '| 0'.",
    "6. V důkazech linearity rozepsat všechny členy, nezkracovat."
  ].join("\n");

  const LATEX_RULE =
    "NIKDY nepoužívej příkaz \\textbackslash. Všechny LaTeX příkazy v JSONu korektně escapuj (např. \\in, \\mathbb{C}, \\mathbb{R}, \\frac{a}{b}) a česká slova nepiš dovnitř $...$ bez \\text{...}.";

  const SCHEMAS = {
    ingest_pdf: {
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
    generate_exam: {
      type: "OBJECT",
      properties: {
        question_latex: { type: "STRING" },
        difficulty: { type: "STRING", enum: ["easy", "medium", "hard"] },
        hints: { type: "ARRAY", items: { type: "STRING" } },
        verified_solution_latex: { type: "STRING" },
      },
      required: ["question_latex", "difficulty", "hints", "verified_solution_latex"],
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
  };

  const MAX_PHOTOS = 5;
  let sb = null;
  let rootEl = null;

  const state = {
    subjects: [],
    activeSubject: null,
    subTab: "dashboard",
    showKeyBox: false,
    docs: [],
    activeDoc: null,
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
      question: null,
      prevQuestions: [],
      solvedCount: 0,
      showHints: 0,
      showSolution: false,
      answerText: "",
      photos: [],
      evaluation: null,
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

  function sanitizeLatex(text) {
    if (!text) return "";
    return String(text)
      .replace(/\\?textbackslash\s*/g, "\\")
      .replace(/\t?extbackslash\s*/g, "\\")
      .replace(/\\mathbb([A-Z])/g, "\\mathbb{$1}")
      .replace(/\t(ext|imes|o\b|heta|au|an|op|riangle|ilde)/g, "\\t$1")
      .replace(/\f(rac|orall|lat)/g, "\\f$1")
      .replace(/\x08(egin|eta|ig|f|m|ar|oldsymbol|inom|oxed|matrix)/g, "\\b$1")
      .replace(/\r(ight|ho|angle|ceil|floor)/g, "\\r$1");
  }

  function renderMdMath(el, markdownText) {
    if (!el) return;
    const clean = sanitizeLatex(markdownText || "");
    el.innerHTML = window.marked ? window.marked.parse(clean) : clean.replace(/\n/g, "<br>");
    if (window.renderMathInElement) {
      window.renderMathInElement(el, {
        delimiters: [
          { left: "$$", right: "$$", display: true },
          { left: "$", right: "$", display: false },
        ],
        throwOnError: false,
      });
    }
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

    if (state.docs.length > 0 && (!state.activeDoc || !state.docs.find((d) => d.id === state.activeDoc.id))) {
      state.activeDoc = state.docs[0];
    } else if (state.docs.length === 0) {
      state.activeDoc = null;
    }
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
              ${state.subjects.map((s) => `<option value="${s.id}" ${s.id === subj?.id ? "selected" : ""}>${s.name}</option>`).join("")}
            </select>
            <button id="st-add-subj" class="st-btn">+ Předmět</button>
            <button id="st-key-toggle" class="st-btn ${!hasKey ? "danger" : ""}" title="Nastavit Gemini API klíč">🔑 ${hasKey ? "Klíč OK" : "Nastavit klíč"}</button>
          </div>
          <div class="st-tabs">
            <button data-tab="dashboard" class="st-btn ${state.subTab === "dashboard" ? "active" : ""}">Přehled</button>
            <button data-tab="docs" class="st-btn ${state.subTab === "docs" ? "active" : ""}">Přednášky (PDF)</button>
            <button data-tab="cards" class="st-btn ${state.subTab === "cards" ? "active" : ""}">Kartičky (${state.cards.length})</button>
            <button data-tab="exam" class="st-btn ${state.subTab === "exam" ? "active" : ""}">Zkouškový režim</button>
          </div>
        </div>

        ${state.showKeyBox ? `
          <div class="st-card" style="border-color:#6366f1;">
            <div class="st-grid">
              <div>
                <label style="font-size:12px;color:#94a3b8;">Gemini API klíč (uloží se jen v tomto zařízení)</label>
                <input id="st-key-in" type="password" class="st-input" value="${getApiKey()}" placeholder="AIza...">
              </div>
              <div>
                <label style="font-size:12px;color:#94a3b8;">Model</label>
                <input id="st-model-in" type="text" class="st-input" value="${getModel()}" placeholder="gemini-3.5-flash-lite">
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
  }

  function renderDashboard(body) {
    const subj = state.activeSubject;
    const weak = state.concepts.slice(0, 6);
    body.innerHTML = `
      <div class="st-grid" style="margin-bottom:12px;">
        <div class="st-card"><div style="font-size:12px;color:#94a3b8">Přednášky</div><div style="font-size:24px;font-weight:700">${state.docs.length}</div></div>
        <div class="st-card"><div style="font-size:12px;color:#94a3b8">Koncepty</div><div style="font-size:24px;font-weight:700">${state.concepts.length}</div></div>
        <div class="st-card"><div style="font-size:12px;color:#94a3b8">Kartičky k opakování</div><div style="font-size:24px;font-weight:700;color:#818cf8">${state.cards.length}</div></div>
      </div>
      <div class="st-grid">
        <div class="st-card">
          <h3 style="margin-top:0">Nejslabší témata</h3>
          ${weak.length === 0 ? `<p style="color:#64748b;font-size:13px">Zatím nic. Nahraj PDF v záložce Přednášky.</p>` : weak.map((c) => `
            <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid #1e293b;">
              <div><span style="font-size:11px;color:#818cf8;text-transform:uppercase">[${c.type}]</span> ${c.title} <small style="color:#64748b">(${Math.round(c.mastery_score)}%)</small></div>
              <button class="st-btn" data-drill="${c.id}">Procvičit</button>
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
    body.querySelector("#st-save-rules").onclick = async () => {
      const rules = body.querySelector("#st-rules-txt").value;
      const { error } = await sb.from("study_subjects").update({ teacher_rules: rules }).eq("id", subj.id);
      if (error) state.errorMsg = error.message;
      else { subj.teacher_rules = rules; window.appShowToast?.("Pravidla uložena."); }
      render();
    };
  }

  function renderDocs(body) {
    body.innerHTML = `
      <div class="st-card" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;">
        <div><strong>Přednášky & Čistá čtečka</strong><div style="font-size:12px;color:#94a3b8">PDF se přepíše do čistého Markdownu + LaTeXu a vygeneruje kartičky</div></div>
        <label class="st-btn primary">Nahrát PDF přednášku <input id="st-pdf-in" type="file" accept=".pdf" style="display:none"></label>
      </div>
      <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:12px;">
        ${state.docs.map((d) => `<button class="st-btn ${state.activeDoc?.id === d.id ? "active" : ""}" data-doc="${d.id}">${d.filename}</button>`).join("")}
      </div>
      ${state.activeDoc ? `<div class="st-card"><div id="st-doc-md" class="st-math"></div></div>` : `<div class="st-card" style="color:#64748b">Zatím není nahraná žádná přednáška.</div>`}
    `;
    if (state.activeDoc) renderMdMath(body.querySelector("#st-doc-md"), state.activeDoc.clean_markdown);

    body.querySelectorAll("[data-doc]").forEach((b) => {
      b.onclick = () => { state.activeDoc = state.docs.find((d) => d.id === Number(b.dataset.doc)); render(); };
    });

    body.querySelector("#st-pdf-in").onchange = async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      state.errorMsg = "";
      state.busyMsg = "Analyzuji PDF přes Gemini API...";
      render();
      try {
        const pdfBase64 = await fileToBase64(file);
        const prompt = `
Jsi špičkový univerzitní lektor matematiky. Analyzuj přiložené PDF přednášky "${file.name}" z předmětu "${state.activeSubject.name}".
Pravidla vyučujícího:
${state.activeSubject.teacher_rules || "Standardní vysokoškolské značení."}

Úkol:
1. clean_markdown: Přehledný přepis celé přednášky v češtině (Markdown + LaTeX $...$ a $$...$$), rozlušti i ruční poznámky.
2. concepts: Klíčové definice, věty, důkazy, algoritmy a poznámky ke značení.
3. flashcards: 8–15 studijních kartiček s concept_title odpovídajícím některému z concepts.
${LATEX_RULE}`;

        const parsed = await callGeminiDirect(
          [{ inline_data: { mime_type: "application/pdf", data: pdfBase64 } }, { text: prompt }],
          SCHEMAS.ingest_pdf,
          0.2
        );

        const { data: docRow, error: dErr } = await sb
          .from("study_documents")
          .insert({ subject_id: state.activeSubject.id, filename: file.name, clean_markdown: parsed.clean_markdown })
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
              type: c.type, title: c.title, content_latex: c.content_latex, notation_notes: c.notation_notes || "",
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
        state.activeDoc = docRow;
        state.busyMsg = `Hotovo! Přidáno ${(parsed.concepts || []).length} konceptů a ${fcRows.length} kartiček.`;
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
    body.innerHTML = `
      <div class="st-card">
        <div class="st-grid" style="margin-bottom:10px;">
          <div>
            <label style="font-size:12px;color:#94a3b8">Téma z přednášek</label>
            <select id="st-ex-concept" class="st-select">
              <option value="">Automaticky (nejslabší téma)</option>
              ${state.concepts.map((c) => `<option value="${c.id}" ${String(c.id) === String(ex.conceptId) ? "selected" : ""}>[${c.type}] ${c.title}</option>`).join("")}
            </select>
          </div>
          <div>
            <label style="font-size:12px;color:#94a3b8">Nebo vlastní téma</label>
            <input id="st-ex-custom" class="st-input" value="${ex.customTopic}" placeholder="Např. Jordanův tvar, matice přechodu...">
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
          </div>
          <button id="st-ex-gen" class="st-btn primary">Vygenerovat zadání</button>
        </div>
      </div>

      ${ex.question ? `
        <div class="st-card">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;flex-wrap:wrap;gap:8px;">
            <strong style="color:#818cf8;font-size:13px;">Téma: ${ex.question.conceptTitle}</strong>
            <div style="display:flex;gap:8px;">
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
            <button id="st-ex-next" class="st-btn primary">Další příklad →</button>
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

    const runGenerate = async (isNext) => {
      state.errorMsg = "";
      state.busyMsg = "Generuji zadání a ověřuji řešení...";
      ex.evaluation = null;
      ex.photos = [];
      ex.answerText = "";
      ex.showHints = 0;
      ex.showSolution = false;
      if (!isNext) { ex.prevQuestions = []; ex.solvedCount = 0; }
      render();
      try {
        let concept = null;
        if (!ex.customTopic.trim()) {
          concept = ex.conceptId
            ? state.concepts.find((c) => String(c.id) === String(ex.conceptId))
            : state.concepts[0];
          if (!concept) throw new Error("Nahraj nejdřív PDF nebo napiš vlastní téma.");
        }
        const title = ex.customTopic.trim() || concept.title;
        const modeMap = {
          practice: "TYP ZADÁNÍ: JEN PŘÍKLAD (konkrétní výpočetní úloha s hezkými čísly, bez definic a důkazů).",
          theory: "TYP ZADÁNÍ: JEN TEORIE (přesná definice, věta s předpoklady, krátký důkaz nebo rozhodni/dokaž).",
          mixed: "TYP ZADÁNÍ: KOMBINACE (a) krátká teoretická část, b) navazující konkrétní výpočetní příklad).",
        };
        const prev = ex.prevQuestions.slice(-6).join("\n---\n");
        const prompt = `
Jsi přísný vysokoškolský cvičící předmětu "${state.activeSubject.name}".
Vymysli zcela novou úlohu na téma: ${title}
Kontext: ${concept?.content_latex || "(Vlastní téma)"}
Obtížnost: ${ex.difficulty}
${modeMap[ex.mode] || modeMap.mixed}
Pravidla vyučujícího:
${state.activeSubject.teacher_rules || ""}
${prev ? `Dříve zadané příklady (NEOPAKUJ):\n${prev}` : ""}

V poli verified_solution_latex příklad pečlivě vyřeš krok po kroku a proveď kontrolu výsledku.
Piš česky v Markdownu + LaTeXu. ${LATEX_RULE}`;

        const q = await callGeminiDirect([{ text: prompt }], SCHEMAS.generate_exam, 0.7);
        ex.question = { ...q, conceptId: concept?.id || null, conceptTitle: title };
        ex.prevQuestions = [...ex.prevQuestions.slice(-5), q.question_latex];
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