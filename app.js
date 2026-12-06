(function () {
  var BLOCK_SIZE = 100;
  var MASTER_STREAK = 2;
  var KEY = "exam-prep-v1" + (window.EXAM_USER && window.EXAM_USER.id ? "-" + window.EXAM_USER.id : "");
  var THEME_KEY = "exam-prep-theme";
  var SHUFFLE_KEY = "exam-prep-shuffle";
  var LETTERS = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J"];
  var CYR = { "А": 0, "Б": 1, "В": 2, "Г": 3, "Д": 4, "Е": 5, "Є": 6, "Ж": 7, "З": 8, "И": 9 };

  var DEMO_QUESTIONS = [
    {
      id: "demo1",
      text: "Який колір загоряється, коли відповідь правильна?",
      options: ["Синій", "Зелений", "Жовтий", "Сірий"],
      answer: 1,
      explain: "Правильний варіант підсвічується зеленим."
    },
    {
      id: "demo2",
      text: "Який колір загоряється, коли відповідь неправильна?",
      options: ["Червоний", "Зелений", "Білий", "Чорний"],
      answer: 0,
      explain: "Ваш вибір стає червоним, а правильний варіант — зеленим."
    },
    {
      id: "demo3",
      text: "Скільки правильних відповідей треба обрати в одному питанні?",
      options: ["Усі підряд", "Одну", "Дві", "Жодної"],
      answer: 1
    },
    {
      id: "demo4",
      text: "Коли можна ще раз пройти питання, на які відповів неправильно?",
      options: [
        "Лише наприкінці всіх блоків",
        "Після завершення блоку, і не один раз",
        "Ніяк",
        "Лише наступного дня"
      ],
      answer: 1
    },
    {
      id: "demo5",
      text: "Звідки збираються питання в розділі «Усі помилки»?",
      options: ["Лише з останнього блоку", "З усіх блоків разом", "З інтернету", "З випадкових питань"],
      answer: 1
    },
    {
      id: "demo6",
      text: "Коли питання зникає зі списку «ще вивчити»?",
      options: [
        "Після першої будь-якої відповіді",
        "Одразу після помилки",
        "Після двох правильних відповідей підряд",
        "Ніколи"
      ],
      answer: 2,
      explain: "Помилку можна пройти знову в будь-який момент, навіть після того як вона вивчена."
    }
  ];

  var app = document.getElementById("app");
  var demo = false;
  var persist = true;
  var storageOk = true;
  var screen = "auto";
  var homeTab = "blocks";
  var mistakeFilter = "open";
  var mistakeQuery = "";
  var shuffleOn = false;
  var state = fresh();
  var previewQuestions = null;

  function fresh() {
    return { v: 1, history: {}, blockResults: {}, run: null };
  }

  function normalizeAnswer(answer, count) {
    if (typeof answer === "number" && isFinite(answer)) return answer;
    if (typeof answer !== "string") return -1;
    var up = answer.trim().toUpperCase();
    if (!up) return -1;
    if (Object.prototype.hasOwnProperty.call(CYR, up)) return CYR[up];
    var latin = "ABCDEFGHIJ".indexOf(up);
    if (latin >= 0) return latin;
    if (/^\d+$/.test(up)) return parseInt(up, 10) - 1;
    return -1;
  }

  function normalize(raw) {
    var questions = [];
    var skipped = 0;
    var seen = {};
    if (!Array.isArray(raw)) return { questions: questions, skipped: 0 };
    for (var i = 0; i < raw.length; i++) {
      var q = raw[i] || {};
      var options = Array.isArray(q.options) ? q.options.map(function (item) { return String(item); }) : [];
      var answer = normalizeAnswer(q.answer, options.length);
      var text = q.text == null ? "" : String(q.text);
      if (!text.trim() || options.length < 2 || answer < 0 || answer >= options.length) {
        skipped++;
        continue;
      }
      var base = q.id == null || String(q.id).trim() === "" ? "q" + (i + 1) : String(q.id);
      var id = base;
      var n = 2;
      while (seen[id]) {
        id = base + "-" + n;
        n++;
      }
      seen[id] = true;
      questions.push({
        id: id,
        n: questions.length + 1,
        text: text,
        options: options,
        answer: answer,
        explain: q.explain ? String(q.explain) : "",
        image: q.image ? String(q.image) : ""
      });
    }
    return { questions: questions, skipped: skipped };
  }

  function chunkBlocks(questions) {
    var blocks = [];
    for (var i = 0; i < questions.length; i += BLOCK_SIZE) {
      var slice = questions.slice(i, i + BLOCK_SIZE);
      var index = blocks.length + 1;
      blocks.push({
        id: String(index),
        title: "Блок " + index,
        questions: slice
      });
    }
    return blocks;
  }

  function needsPractice(entry) {
    return !!(entry && entry.everWrong && (entry.correctStreak || 0) < MASTER_STREAK);
  }

  function isMastered(entry) {
    return !!(entry && entry.everWrong && (entry.correctStreak || 0) >= MASTER_STREAK);
  }

  function applyAnswer(history, id, picked, answerIndex) {
    var prev = history[id] || {
      correctStreak: 0,
      everWrong: false,
      timesWrong: 0,
      timesCorrect: 0,
      lastSelected: null,
      lastCorrect: null,
      lastWrongSelected: null
    };
    var correct = picked === answerIndex;
    var next = {
      correctStreak: prev.correctStreak || 0,
      everWrong: !!prev.everWrong,
      timesWrong: prev.timesWrong || 0,
      timesCorrect: prev.timesCorrect || 0,
      lastSelected: picked,
      lastCorrect: correct,
      lastWrongSelected: prev.lastWrongSelected
    };
    if (correct) {
      next.correctStreak += 1;
      next.timesCorrect += 1;
    } else {
      next.correctStreak = 0;
      next.everWrong = true;
      next.timesWrong += 1;
      next.lastWrongSelected = picked;
    }
    var copy = {};
    for (var key in history) copy[key] = history[key];
    copy[id] = next;
    return { history: copy, correct: correct, entry: next };
  }

  function runSelfTest() {
    var errors = [];
    function eq(name, got, expected) {
      if (got !== expected) errors.push(name + ": " + got + " !== " + expected);
    }
    eq("cyr А", normalizeAnswer("А", 4), 0);
    eq("cyr Д", normalizeAnswer("Д", 6), 4);
    eq("lat B", normalizeAnswer("B", 4), 1);
    eq("num 3", normalizeAnswer("3", 4), 2);
    eq("idx 2", normalizeAnswer(2, 4), 2);

    var many = [];
    for (var i = 0; i < 250; i++) {
      many.push({ id: "t" + i, text: "Питання " + i, options: ["а", "б"], answer: i % 2 });
    }
    var norm = normalize(many);
    eq("count", norm.questions.length, 250);
    eq("blocks", chunkBlocks(norm.questions).length, 3);
    eq("last block", chunkBlocks(norm.questions)[2].questions.length, 50);
    eq("n", norm.questions[100].n, 101);

    var dup = normalize([
      { id: "x", text: "1", options: ["а", "б"], answer: 0 },
      { id: "x", text: "2", options: ["а", "б"], answer: 1 },
      { text: "", options: ["а"], answer: 0 },
      { text: "погане", options: ["а", "б"], answer: 5 }
    ]);
    eq("dup id", dup.questions[1].id, "x-2");
    eq("skipped", dup.skipped, 2);

    var history = {};
    var step = applyAnswer(history, "a", 1, 0);
    history = step.history;
    eq("wrong practice", needsPractice(history.a), true);
    eq("streak 0", history.a.correctStreak, 0);
    step = applyAnswer(history, "a", 0, 0);
    history = step.history;
    eq("still open", needsPractice(history.a), true);
    eq("streak 1", history.a.correctStreak, 1);
    step = applyAnswer(history, "a", 0, 0);
    history = step.history;
    eq("mastered", isMastered(history.a), true);
    eq("not open", needsPractice(history.a), false);
    step = applyAnswer(history, "a", 1, 0);
    history = step.history;
    eq("back", needsPractice(history.a), true);
    eq("wrong remembered", history.a.lastWrongSelected, 1);

    var firstTry = applyAnswer({}, "b", 0, 0);
    eq("never wrong", needsPractice(firstTry.entry), false);
    try {
      localStorage.setItem("exam-prep-storage-probe", "1");
      if (localStorage.getItem("exam-prep-storage-probe") !== "1") errors.push("storage read");
      localStorage.removeItem("exam-prep-storage-probe");
    } catch (err) {
      errors.push("storage " + err.message);
    }

    if (errors.length) return "SELFTEST FAIL\n" + errors.join("\n");
    return "SELFTEST PASS";
  }

  function examTitle() {
    if (demo) return "Приклад тесту";
    var data = window.EXAM_DATA || {};
    return data.title || "Підготовка до іспиту";
  }

  function realPack() {
    var data = window.EXAM_DATA || {};
    return normalize(data.questions || []);
  }

  function currentPack() {
    if (previewQuestions) return { questions: previewQuestions, skipped: 0 };
    if (demo) return normalize(DEMO_QUESTIONS);
    return realPack();
  }

  function questions() {
    return currentPack().questions;
  }

  function blocks() {
    return chunkBlocks(questions());
  }

  function fold(value) {
    return String(value || "").toLowerCase()
      .replace(/[áä]/g, "a").replace(/č/g, "c").replace(/ď/g, "d")
      .replace(/[éě]/g, "e").replace(/í/g, "i").replace(/ĺľ/g, "l")
      .replace(/ň/g, "n").replace(/óôö/g, "o").replace(/ŕř/g, "r")
      .replace(/š/g, "s").replace(/ť/g, "t").replace(/úůü/g, "u")
      .replace(/ý/g, "y").replace(/ž/g, "z");
  }

  function isLawQuestion(q) {
    var text = fold(q.text);
    if (text.indexOf("anteov zakon") >= 0) return false;
    var marks = [
      "zakon",
      "pravneho predpisu",
      "pravny predpis",
      "pravnom predpise",
      "pravnych predpis",
      "pravnymi predpismi",
      "eticky kodex",
      "eticku komisiu",
      "mlcanliv",
      "informovany suhlas",
      "informovaneho suhlasu",
      "registrac",
      "licenc",
      "poistovn",
      "odborneho zastupcu",
      "pokut",
      "optimalna siet",
      "profesijny titul",
      "dohoda o poskytovani",
      "platitelom zdravotneho poistenia",
      "kto uhradza zdravotnu",
      "zdravotna starostlivost je definovana",
      "lieky a zdravotnicke pomocky moze predpisovat",
      "zaobchadzanie s liekmi",
      "odborna sposobilost na zaobchadzanie",
      "nepatri k zdravotnickym pracovnikom"
    ];
    for (var i = 0; i < marks.length; i++) {
      if (text.indexOf(marks[i]) >= 0) return true;
    }
    return false;
  }

  function lawQuestions() {
    if (demo || previewQuestions) return [];
    var list = questions();
    var out = [];
    for (var i = 0; i < list.length; i++) {
      if (isLawQuestion(list[i])) out.push(list[i]);
    }
    return out;
  }

  function lawBlock() {
    return { id: "law", title: "Закони і право", questions: lawQuestions() };
  }

  function septemberQuestions() {
    if (demo || previewQuestions) return [];
    var list = questions();
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var num = parseInt(String(list[i].id).replace(/\D/g, ""), 10);
      if (num >= 1 && num <= 138) out.push(list[i]);
    }
    out.sort(function (a, b) {
      return parseInt(String(a.id).replace(/\D/g, ""), 10) - parseInt(String(b.id).replace(/\D/g, ""), 10);
    });
    return out;
  }

  function septemberBlock() {
    return { id: "september", title: "Питання від вересня 2026", questions: septemberQuestions() };
  }

  function legislativnaQuestions() {
    if (demo || previewQuestions) return [];
    var order = [
      "q001", "q002", "q003", "q004", "q005", "q006", "q007", "q008",
      "q397", "q398", "q399", "q400", "q401", "q402",
      "q142", "q359", "q360", "q143", "q203", "q146", "q201", "q403", "q144",
      "q145", "q372", "q366", "q214", "q369", "q215", "q218"
    ];
    var map = {};
    var list = questions();
    for (var i = 0; i < list.length; i++) map[list[i].id] = list[i];
    var out = [];
    for (var j = 0; j < order.length; j++) {
      if (map[order[j]]) out.push(map[order[j]]);
    }
    return out;
  }

  function legislativnaBlock() {
    return { id: "legislativa", title: "Legislatíva od septembra 2026", questions: legislativnaQuestions() };
  }

  function serhijQuestions() {
    if (demo || previewQuestions) return [];
    var order = [
      "q404", "q001", "q405", "q406", "q002", "q407", "q408", "q219",
      "q003", "q004", "q005", "q006", "q409", "q359", "q410", "q397",
      "q398", "q399", "q411", "q412", "q413", "q414", "q400", "q415",
      "q007", "q008", "q416", "q401", "q417", "q402"
    ];
    var map = {};
    var list = questions();
    for (var i = 0; i < list.length; i++) map[list[i].id] = list[i];
    var out = [];
    var seen = {};
    for (var j = 0; j < order.length; j++) {
      if (map[order[j]] && !seen[order[j]]) {
        seen[order[j]] = true;
        out.push(map[order[j]]);
      }
    }
    return out;
  }

  function serhijBlock() {
    return { id: "serhij", title: "Легістлатива Сергій", questions: serhijQuestions() };
  }

  function byId(id) {
    var list = questions();
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }

  function blockById(id) {
    if (id === "law") return lawBlock();
    if (id === "september") return septemberBlock();
    if (id === "legislativa") return legislativnaBlock();
    if (id === "serhij") return serhijBlock();
    var list = blocks();
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }

  function esc(value) {
    return String(value).replace(/[&<>"']/g, function (ch) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch];
    });
  }

  function letter(index) {
    return LETTERS[index] || String(index + 1);
  }

  function stripLeadingLetter(text, mark) {
    var cyr = ["А", "Б", "В", "Г", "Д", "Е", "Є", "Ж", "З", "И"][LETTERS.indexOf(mark)] || "";
    var marks = cyr ? mark + cyr : mark;
    var pattern = new RegExp("^\\s*[" + marks.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "]\\s*[\\.\\)\\:]\\s+", "i");
    return String(text).replace(pattern, "");
  }

  function optionText(q, index) {
    return stripLeadingLetter(q.options[index], letter(index));
  }

  function load() {
    try {
      var raw = localStorage.getItem(KEY);
      if (!raw) return fresh();
      var data = JSON.parse(raw);
      if (!data || data.v !== 1) return fresh();
      data.history = data.history || {};
      data.blockResults = data.blockResults || {};
      data.run = data.run || null;
      return data;
    } catch (e) {
      storageOk = false;
      return fresh();
    }
  }

  function hasProgress(data) {
    if (!data || data.v !== 1) return false;
    if (data.run) return true;
    if (data.blockResults && Object.keys(data.blockResults).length) return true;
    if (data.history && Object.keys(data.history).length) return true;
    return false;
  }

  function save() {
    if (!persist) return;
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
      storageOk = true;
    } catch (e) {
      storageOk = false;
    }
    scheduleCloudSave();
  }

  var cloudTimer = null;

  function scheduleCloudSave() {
    if (!window.EXAM_USER) return;
    clearTimeout(cloudTimer);
    cloudTimer = setTimeout(pushProgress, 400);
  }

  function pushProgress() {
    if (!window.EXAM_USER || !persist) return;
    fetch("/api/progress", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(state),
      keepalive: true
    }).catch(function () {});
  }

  function pullProgress(done) {
    fetch("/api/progress", { credentials: "same-origin" }).then(function (response) {
      if (!response.ok) return null;
      return response.json();
    }).then(function (remote) {
      var local = load();
      function weight(data) {
        if (!hasProgress(data)) return 0;
        var history = data.history ? Object.keys(data.history).length : 0;
        var blocks = data.blockResults ? Object.keys(data.blockResults).length : 0;
        return history * 10 + blocks;
      }
      if (hasProgress(remote) && weight(remote) >= weight(local)) {
        state = remote;
        state.history = state.history || {};
        state.blockResults = state.blockResults || {};
        state.run = state.run || null;
        try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) {}
      } else if (hasProgress(local)) {
        state = local;
        pushProgress();
      } else {
        state = fresh();
      }
      done();
    }).catch(function () {
      state = load();
      done();
    });
  }

  function loadPrefs() {
    try {
      shuffleOn = localStorage.getItem(SHUFFLE_KEY) === "1";
      if (localStorage.getItem(THEME_KEY) === "dark") {
        document.documentElement.dataset.theme = "dark";
      }
    } catch (e) {}
  }

  function theme() {
    return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
  }

  function toggleTheme() {
    var next = theme() === "dark" ? "light" : "dark";
    if (next === "dark") document.documentElement.dataset.theme = "dark";
    else delete document.documentElement.dataset.theme;
    try { localStorage.setItem(THEME_KEY, next); } catch (e) {}
    render();
  }

  function sanitizeRun() {
    if (!state.run) return;
    var run = state.run;
    var queue = run.queue || [];
    if (!queue.length || run.index < 0 || run.index > queue.length) {
      state.run = null;
      return;
    }
    for (var i = 0; i < queue.length; i++) {
      if (!byId(queue[i])) {
        state.run = null;
        return;
      }
    }
  }

  function orderIds(ids, shuffle) {
    var arr = ids.slice();
    if (shuffle) {
      for (var i = arr.length - 1; i > 0; i--) {
        var j = Math.floor(Math.random() * (i + 1));
        var tmp = arr[i];
        arr[i] = arr[j];
        arr[j] = tmp;
      }
      return arr;
    }
    arr.sort(function (a, b) {
      var qa = byId(a);
      var qb = byId(b);
      return (qa ? qa.n : 0) - (qb ? qb.n : 0);
    });
    return arr;
  }

  function unique(ids) {
    var seen = {};
    var out = [];
    for (var i = 0; i < ids.length; i++) {
      if (!ids[i] || seen[ids[i]] || !byId(ids[i])) continue;
      seen[ids[i]] = true;
      out.push(ids[i]);
    }
    return out;
  }

  function beginRun(spec) {
    var ids = unique(spec.ids);
    if (!ids.length) return;
    var shuffle = spec.kind === "mistakes" ? shuffleOn : !!spec.shuffle;
    state.run = {
      kind: spec.kind,
      blockId: spec.blockId || null,
      label: spec.label,
      drillIds: ids.slice(),
      queue: shuffle ? orderIds(ids, true) : (spec.kind === "block" ? ids.slice() : orderIds(ids, false)),
      shuffled: !!spec.shuffle,
      index: 0,
      phase: "quiz",
      locked: false,
      picked: null,
      answers: {},
      exam: !!spec.exam,
      historyApplied: false
    };
    screen = "auto";
    save();
    render();
  }

  function confirmInterrupt() {
    if (state.run && state.run.phase === "quiz") {
      return confirm("Зараз триває проходження. Перервати його? Відповіді, які вже дані, збережуться.");
    }
    return true;
  }

  function startBlock(blockId, forceNew, exam, shuffle) {
    var block = blockById(blockId);
    if (!block) return;
    var same = state.run && state.run.kind === "block" && state.run.blockId === blockId && !!state.run.exam === !!exam && !!state.run.shuffled === !!shuffle;
    if (same && !forceNew) {
      screen = "auto";
      render();
      return;
    }
    if (!confirmInterrupt()) return;
    var label = block.title;
    if (exam) label += " · іспит";
    if (shuffle) label += " · перемішано";
    beginRun({
      kind: "block",
      blockId: block.id,
      label: label,
      ids: block.questions.map(function (q) { return q.id; }),
      exam: !!exam,
      shuffle: !!shuffle
    });
  }

  function startMistakes(ids, blockId, label) {
    if (!confirmInterrupt()) return;
    beginRun({
      kind: "mistakes",
      blockId: blockId || null,
      label: label,
      ids: ids
    });
  }

  function pick(index) {
    var run = state.run;
    if (!run || run.phase !== "quiz" || run.locked) return;
    var q = byId(run.queue[run.index]);
    if (!q || index < 0 || index >= q.options.length) return;
    if (run.exam) {
      run.picked = index;
      save();
      render();
      return;
    }
    var applied = applyAnswer(state.history, q.id, index, q.answer);
    state.history = applied.history;
    run.locked = true;
    run.picked = index;
    run.answers[q.id] = { selected: index, correct: applied.correct };
    save();
    render();
  }

  function commitExamHistory(run) {
    if (!run.exam || run.historyApplied) return;
    var ids = Object.keys(run.answers);
    for (var i = 0; i < ids.length; i++) {
      var q = byId(ids[i]);
      var answer = run.answers[ids[i]];
      if (!q || !answer) continue;
      var applied = applyAnswer(state.history, q.id, answer.selected, q.answer);
      state.history = applied.history;
      answer.correct = applied.correct;
    }
    run.historyApplied = true;
  }

  function finishRun() {
    var run = state.run;
    commitExamHistory(run);
    run.phase = "results";
    run.locked = false;
    if (run.kind === "block") {
      var correct = 0;
      for (var i = 0; i < run.queue.length; i++) {
        if (run.answers[run.queue[i]] && run.answers[run.queue[i]].correct) correct++;
      }
      state.blockResults[run.blockId] = {
        correct: correct,
        total: run.queue.length,
        at: Date.now()
      };
    }
    save();
    render();
  }

  function nextQuestion() {
    var run = state.run;
    if (run && run.exam && run.phase === "quiz") {
      if (run.picked == null) return;
      var current = byId(run.queue[run.index]);
      if (current) {
        run.answers[current.id] = { selected: run.picked, correct: run.picked === current.answer };
      }
      if (run.index + 1 >= run.queue.length) {
        finishRun();
        return;
      }
      run.index += 1;
      run.picked = null;
      run.locked = false;
      save();
      render();
      window.scrollTo(0, 0);
      return;
    }
    if (!run || !run.locked) return;
    if (run.index + 1 >= run.queue.length) {
      finishRun();
      return;
    }
    run.index += 1;
    run.locked = false;
    run.picked = null;
    save();
    render();
    window.scrollTo(0, 0);
  }

  function wrongIds(run) {
    var ids = [];
    var source = run.queue || [];
    for (var i = 0; i < source.length; i++) {
      var answer = run.answers[source[i]];
      if (answer && !answer.correct) ids.push(source[i]);
    }
    return ids;
  }

  function openFrom(ids) {
    var out = [];
    for (var i = 0; i < ids.length; i++) {
      if (needsPractice(state.history[ids[i]])) out.push(ids[i]);
    }
    return out;
  }

  function allOpenIds() {
    var out = [];
    var list = questions();
    for (var i = 0; i < list.length; i++) {
      if (needsPractice(state.history[list[i].id])) out.push(list[i].id);
    }
    return out;
  }

  function allMistakeIds() {
    var out = [];
    var list = questions();
    for (var i = 0; i < list.length; i++) {
      var entry = state.history[list[i].id];
      if (entry && entry.everWrong) out.push(list[i].id);
    }
    return out;
  }

  function blockOpenIds(block) {
    var ids = block.questions.map(function (q) { return q.id; });
    return openFrom(ids);
  }

  function goHome() {
    if (state.run && (state.run.blockId === "law" || state.run.blockId === "september" || state.run.blockId === "legislativa" || state.run.blockId === "serhij")) homeTab = state.run.blockId;
    if (state.run && state.run.phase === "results") {
      state.run = null;
      save();
    }
    screen = "home";
    render();
  }

  function leave() {
    if (state.run && (state.run.blockId === "law" || state.run.blockId === "september" || state.run.blockId === "legislativa" || state.run.blockId === "serhij")) homeTab = state.run.blockId;
    screen = "home";
    render();
  }

  function resetProgress() {
    if (!confirm("Скинути всі відповіді і прогрес на цьому ноутбуці?")) return;
    state = fresh();
    save();
    screen = "home";
    render();
  }

  function enterDemo() {
    demo = true;
    persist = false;
    previewQuestions = null;
    state = fresh();
    screen = "home";
    render();
  }

  function exitDemo() {
    demo = false;
    persist = true;
    state = load();
    sanitizeRun();
    screen = "home";
    render();
  }

  function shell(body, opts) {
    opts = opts || {};
    var subject = "";
    if (!demo && window.EXAM_DATA && window.EXAM_DATA.subject) {
      subject = "<small>" + esc(window.EXAM_DATA.subject) + "</small>";
    }
    var back = opts.back
      ? '<button class="btn ghost" type="button" data-action="' + opts.back + '">' + esc(opts.backLabel || "На головну") + "</button>"
      : "";
    var banner = demo
      ? '<div class="banner">Це приклад, як працює тест. Ці питання не з іспиту. <button class="btn small" type="button" data-action="exit-demo">Вийти з прикладу</button></div>'
      : "";
    var warn = !storageOk
      ? '<p class="warn">Прогрес не вдалося зберегти в цьому браузері. Відповіді зникнуть після закриття.</p>'
      : "";
    var gauge = gaugeHtml();
    var account = "";
    if (window.EXAM_USER) {
      account = '<span class="meta">' + esc(window.EXAM_USER.name) + "</span>"
        + '<button class="btn small" type="button" data-action="logout">Вийти</button>';
    }
    var foot = window.EXAM_USER
      ? "Прогрес цього облікового запису зберігається на сайті."
      : "Прогрес зберігається в цьому браузері на ноутбуці.";
    return ''
      + '<div class="wrap' + (gauge ? " with-gauge" : "") + '">'
      + '<header class="top"><div class="brand"><span class="sq"></span><div>' + esc(examTitle()) + subject + "</div></div>"
      + '<div class="top-actions">' + account + back
      + '<button class="btn small" type="button" data-action="theme">' + (theme() === "dark" ? "Світла тема" : "Темна тема") + "</button>"
      + "</div></header>"
      + '<div class="layout">'
      + '<div class="main">' + banner + warn + body
      + '<p class="foot">' + foot + "</p>"
      + "</div>"
      + gauge
      + "</div></div>";
  }

  function overallStats() {
    var list = questions();
    var answered = 0;
    var correct = 0;
    for (var i = 0; i < list.length; i++) {
      var entry = state.history[list[i].id];
      if (!entry || entry.lastSelected == null) continue;
      answered++;
      if (entry.lastCorrect) correct++;
    }
    return {
      total: list.length,
      answered: answered,
      correct: correct,
      scorePct: answered ? Math.round((correct / answered) * 100) : 0
    };
  }

  function gaugeHtml() {
    var stats = overallStats();
    if (!stats.total) return "";
    var pct = stats.scorePct;
    return ''
      + '<aside class="gauge" aria-label="Загальний результат">'
      + '<div class="ring" style="--p:' + pct + '">'
      + '<svg viewBox="0 0 120 120" aria-hidden="true">'
      + '<circle class="ring-track" cx="60" cy="60" r="46"></circle>'
      + (pct ? '<circle class="ring-value" cx="60" cy="60" r="46"></circle>' : "")
      + "</svg>"
      + '<div class="ring-label">'
      + '<strong>' + pct + "%</strong>"
      + "<span>правильно</span>"
      + "</div></div>"
      + '<dl class="gauge-stats">'
      + "<div><dt>Пройдено</dt><dd>" + stats.answered + "<small>із " + stats.total + "</small></dd></div>"
      + "<div><dt>Вірно</dt><dd>" + stats.correct + "</dd></div>"
      + "<div><dt>Помилки</dt><dd>" + (stats.answered - stats.correct) + "</dd></div>"
      + "</dl>"
      + '<p class="online-title">Зараз на сайті</p>'
      + '<ul class="online-list" id="online-list"><li class="meta">Перевіряю…</li></ul>'
      + "</aside>";
  }

  function refreshOnline() {
    var list = document.getElementById("online-list");
    if (!list || !window.EXAM_USER) return;
    fetch("/api/online", { credentials: "same-origin" }).then(function (response) {
      if (!response.ok) return null;
      return response.json();
    }).then(function (data) {
      var box = document.getElementById("online-list");
      if (!box || !data) return;
      var names = data.names || [];
      if (!names.length) {
        box.innerHTML = '<li class="meta">Поки нікого</li>';
        return;
      }
      box.innerHTML = names.map(function (name) {
        return "<li>" + esc(name) + "</li>";
      }).join("");
    }).catch(function () {});
  }

  function renderHome() {
    document.title = examTitle();
    var pack = currentPack();
    if (!pack.questions.length) {
      app.innerHTML = shell(
        '<h1>Програма готова</h1>'
        + '<p class="lead">Питань ще немає. Надішліть скріни тестів у чат — я розберу їх, перевірю правильні відповіді і розкладу по блоках приблизно по 100.</p>'
        + '<p class="lead">Або покладіть зображення в цю папку:</p>'
        + '<p class="path">C:\\Users\\danik\\Desktop\\Підготовка до іспиту\\скріни</p>'
        + '<div class="actions"><button class="btn primary" type="button" data-action="demo">Подивитися, як працює тест</button></div>'
      );
      return;
    }
    var list = blocks();
    var open = allOpenIds();
    var ever = allMistakeIds();
    var html = "<p class=\"kicker\">Тренування</p><h1>" + esc(examTitle()) + "</h1>";
    html += "<p class=\"lead\">Одна правильна відповідь. Правильна загоряється зеленим, неправильна — червоним. Після блоку помилки можна пройти ще раз або йти далі.</p>";
    html += '<div class="stats">';
    html += '<span class="pill">' + pack.questions.length + " питань</span>";
    html += '<span class="pill">' + list.length + " " + blockWord(list.length) + "</span>";
    html += '<span class="pill">Ще вивчити: ' + open.length + "</span>";
    html += "</div>";
    if (pack.skipped) html += '<p class="warn">Пропущено питань через помилку в даних: ' + pack.skipped + ".</p>";

    if (state.run && state.run.phase === "quiz") {
      html += '<div class="resume"><p>Ви зупинились: ' + esc(state.run.label) + ", питання " + (state.run.index + 1) + " з " + state.run.queue.length + ".</p>";
      html += '<div class="actions"><button class="btn primary" type="button" data-action="resume">Продовжити</button></div></div>';
    }

    html += tabsHtml();
    if (homeTab === "law") html += lawHome();
    else if (homeTab === "september") html += septemberHome();
    else if (homeTab === "legislativa") html += legislativnaHome();
    else if (homeTab === "serhij") html += serhijHome();
    else {
      html += mistakeHomeCard(ever, open);
      html += "<h2>Блоки</h2>";
      for (var i = 0; i < list.length; i++) html += blockCard(list[i]);
    }
    html += '<p class="foot"><button class="btn ghost" type="button" data-action="reset">Скинути прогрес</button></p>';
    app.innerHTML = shell(html);
  }

  function tabsHtml() {
    if (demo || previewQuestions) return "";
    return ''
      + '<div class="tabs" role="tablist">'
      + '<button class="btn" type="button" role="tab" data-action="tab" data-tab="blocks" aria-pressed="' + (homeTab === "blocks" ? "true" : "false") + '">Усі блоки</button>'
      + '<button class="btn" type="button" role="tab" data-action="tab" data-tab="law" aria-pressed="' + (homeTab === "law" ? "true" : "false") + '">Закони і право</button>'
      + '<button class="btn" type="button" role="tab" data-action="tab" data-tab="september" aria-pressed="' + (homeTab === "september" ? "true" : "false") + '">Питання від вересня 2026</button>'
      + '<button class="btn" type="button" role="tab" data-action="tab" data-tab="legislativa" aria-pressed="' + (homeTab === "legislativa" ? "true" : "false") + '">Legislatíva od septembra 2026</button>'
      + '<button class="btn" type="button" role="tab" data-action="tab" data-tab="serhij" aria-pressed="' + (homeTab === "serhij" ? "true" : "false") + '">Легістлатива Сергій</button>'
      + "</div>";
  }

  function lawHome() {
    var block = lawBlock();
    var html = "<h2>Закони і право</h2>";
    html += "<p class=\"lead\">Тут зібрані всі питання про закони, ліцензії, реєстрацію, згоду пацієнта і страхові правила. Вони й далі є у загальних блоках.</p>";
    if (!block.questions.length) {
      html += '<div class="card"><p>Питань із права поки немає.</p></div>';
      return html;
    }
    html += blockCard(block);
    return html;
  }

  function septemberHome() {
    var block = septemberBlock();
    var html = "<h2>Питання від вересня 2026</h2>";
    html += "<p class=\"lead\">Це перші " + block.questions.length + " питань, які були зібрані зі скрінів на початку. Вони й далі є у загальних блоках.</p>";
    if (!block.questions.length) {
      html += '<div class="card"><p>Цих питань поки немає.</p></div>';
      return html;
    }
    html += blockCard(block);
    return html;
  }

  function legislativnaHome() {
    var block = legislativnaBlock();
    var html = "<h2>Legislatíva od septembra 2026</h2>";
    html += "<p class=\"lead\">Tu sú otázky z legislatívy z prvých 138 otázok a z dokumentu SZU, 26 otázok s odpoveďami. V ostatných blokoch ostávajú tiež.</p>";
    if (!block.questions.length) {
      html += '<div class="card"><p>Týchto otázok zatiaľ nie je.</p></div>';
      return html;
    }
    html += blockCard(block);
    return html;
  }

  function serhijHome() {
    var block = serhijBlock();
    var html = "<h2>Легістлатива Сергій</h2>";
    html += "<p class=\"lead\">Тут 30 питань з аркуша. Ті, що вже були в базі, стоять ті самі, без другої копії. У загальному відсотку вони рахуються один раз.</p>";
    if (!block.questions.length) {
      html += '<div class="card"><p>Цих питань поки немає.</p></div>';
      return html;
    }
    html += blockCard(block);
    return html;
  }

  function mistakeHomeCard(ever, open) {
    var html = "<h2>Усі помилки</h2>";
    html += '<div class="card">';
    if (!ever.length) {
      html += "<p>Помилок ще немає. Сюди потраплять питання з усіх блоків, на які ви відповісте неправильно. Їх можна пройти знову в будь-який момент.</p>";
      html += "</div>";
      return html;
    }
    html += "<p>Разом помилок: " + ever.length + ". Ще треба вивчити: " + open.length + ".</p>";
    html += "<p class=\"meta\">Питання вивчене після двох правильних відповідей підряд. Пройти його знову можна й після цього.</p>";
    html += '<label class="check"><input type="checkbox" id="shuffle"' + (shuffleOn ? " checked" : "") + "> Перемішати питання в повторенні</label>";
    html += '<div class="actions">';
    html += '<button class="btn" type="button" data-action="mistakes">Переглянути список</button>';
    if (open.length) {
      html += '<button class="btn primary" type="button" data-action="practice-all">Пройти ще раз (' + open.length + ")</button>";
    } else {
      html += '<button class="btn primary" type="button" data-action="practice-ever">Пройти всі помилки знову</button>';
    }
    html += "</div></div>";
    return html;
  }

  function blockWord(n) {
    var n10 = n % 10;
    var n100 = n % 100;
    if (n10 === 1 && n100 !== 11) return "блок";
    if (n10 >= 2 && n10 <= 4 && (n100 < 12 || n100 > 14)) return "блоки";
    return "блоків";
  }

  function blockCard(block) {
    var result = state.blockResults[block.id];
    var active = state.run && state.run.blockId === block.id && state.run.kind === "block";
    var open = blockOpenIds(block);
    var first = block.questions[0];
    var last = block.questions[block.questions.length - 1];
    var html = '<article class="card">';
    html += '<div class="card-head"><h3>' + esc(block.title) + "</h3><span class=\"meta\">" + block.questions.length + " питань</span></div>";
    if (block.id === "law" || block.id === "september" || block.id === "legislativa" || block.id === "serhij") {
      html += '<p class="meta">Ті самі питання, що у блоках. У загальному відсотку вони рахуються один раз.</p>';
    } else {
      html += '<p class="meta">№ ' + first.n + "–" + last.n + "</p>";
    }
    if (active && state.run.phase === "quiz") {
      var answered = Object.keys(state.run.answers).length;
      html += '<p class="meta">Зараз питання ' + (state.run.index + 1) + " з " + state.run.queue.length + ".</p>";
      html += '<div class="bar"><span style="width:' + Math.round((answered / state.run.queue.length) * 100) + '%"></span></div>';
    } else if (result) {
      html += '<p class="meta">Остання спроба: ' + result.correct + " з " + result.total + ".</p>";
    } else {
      html += '<p class="meta">Ще не починали.</p>';
    }
    if (open.length) html += '<p class="meta">Ще повторити: ' + open.length + ".</p>";
    html += '<div class="actions">';
    if (active) {
      html += '<button class="btn primary" type="button" data-action="start-block" data-id="' + esc(block.id) + (state.run.exam ? '" data-exam="1"' : '"') + '>' + (state.run.phase === "results" ? "До результату" : "Продовжити") + "</button>";
      html += '<button class="btn" type="button" data-action="restart-block" data-id="' + esc(block.id) + '">Спочатку</button>';
    } else if (result) {
      html += '<button class="btn primary" type="button" data-action="restart-block" data-id="' + esc(block.id) + '">Пройти знову</button>';
      html += '<button class="btn" type="button" data-action="restart-block" data-exam="1" data-id="' + esc(block.id) + '">Іспит</button>';
    } else {
      html += '<button class="btn primary" type="button" data-action="start-block" data-id="' + esc(block.id) + '">Тренування</button>';
      html += '<button class="btn" type="button" data-action="start-block" data-exam="1" data-id="' + esc(block.id) + '">Іспит</button>';
    }
    html += '<button class="btn" type="button" data-action="shuffle-block" data-id="' + esc(block.id) + '">Перемішати</button>';
    if (open.length) {
      html += '<button class="btn" type="button" data-action="practice-block" data-id="' + esc(block.id) + '">Помилки (' + open.length + ")</button>";
    }
    html += "</div></article>";
    return html;
  }

  function renderQuiz() {
    var run = state.run;
    var q = byId(run.queue[run.index]);
    if (!q) {
      state.run = null;
      save();
      renderHome();
      return;
    }
    document.title = run.label + " · " + (run.index + 1) + "/" + run.queue.length;
    var done = run.exam ? Object.keys(run.answers).length : run.index + (run.locked ? 1 : 0);
    var place = run.queue.length ? Math.round((done / run.queue.length) * 100) : 0;
    var html = '<div class="q-progress"><div><div class="kicker">' + esc(run.label) + "</div>";
    html += "<strong>Питання " + (run.index + 1) + " з " + run.queue.length + "</strong>";
    html += '<span class="meta"> · № ' + q.n + "</span></div></div>";
    html += '<div class="bar" role="progressbar" aria-valuenow="' + done + '" aria-valuemin="0" aria-valuemax="' + run.queue.length + '" aria-label="Місце в цьому блоці"><span style="width:' + place + '%"></span></div>';
    html += '<article class="qcard">';
    if (q.image) html += '<img class="q-img" alt="" src="' + esc(q.image) + '">';
    html += '<div class="qtext" id="q-title">' + esc(q.text) + "</div>";
    html += '<div class="options" role="group" aria-label="Варіанти відповіді">';
    for (var i = 0; i < q.options.length; i++) html += optionButton(q, i, run);
    html += "</div>";
    if (run.exam) {
      html += '<div class="feedback">';
      html += '<div class="verdict">Іспит · без підказки</div>';
      html += '<button class="btn primary" type="button" data-action="next"' + (run.picked == null ? " disabled" : "") + ">" + (run.index + 1 >= run.queue.length ? "Завершити" : "Далі") + "</button></div>";
      html += '<p class="hint">Правильну відповідь побачиш після всього блоку. Клавіші 1–' + Math.min(q.options.length, 9) + ", далі — Enter.</p>";
    } else if (run.locked) {
      var ok = run.picked === q.answer;
      html += '<div class="feedback"><div class="verdict ' + (ok ? "ok" : "bad") + '">' + (ok ? "Правильно" : "Неправильно") + "</div>";
      html += '<button class="btn primary" type="button" data-action="next">' + (run.index + 1 >= run.queue.length ? "До результату" : "Далі") + "</button></div>";
      var note = masteryNote(q.id, run.kind === "mistakes");
      if (note) html += '<p class="explain">' + esc(note) + "</p>";
      if (q.explain) html += '<p class="explain">' + esc(q.explain) + "</p>";
    } else {
      html += '<p class="hint">Клавіші 1–' + Math.min(q.options.length, 9) + ", далі — Enter.</p>";
    }
    html += "</article>";
    app.innerHTML = shell(html, { back: "leave", backLabel: "До блоків" });
    if (run.locked) {
      var next = app.querySelector("[data-action='next']");
      if (next) next.focus();
    }
  }

  function masteryNote(id, show) {
    if (!show) return "";
    var entry = state.history[id];
    if (!entry || !entry.everWrong) return "";
    if ((entry.correctStreak || 0) >= MASTER_STREAK) return "Вивчено: дві правильні відповіді підряд.";
    if (entry.correctStreak === 1) return "Правильно один раз. Ще одна правильна підряд — і питання вивчене.";
    return "Це питання лишається в повторенні.";
  }

  function optionButton(q, index, run) {
    var cls = "opt";
    var flag = "";
    if (run.exam && run.phase === "quiz") {
      if (index === run.picked) {
        cls += " chosen";
        flag = "Ваш вибір";
      }
    } else if (run.locked) {
      cls += " locked";
      var isAnswer = index === q.answer;
      var isPicked = index === run.picked;
      if (isPicked && isAnswer) {
        cls += " correct";
        flag = "Ваш вибір · правильно";
      } else if (isPicked) {
        cls += " wrong";
        flag = "Ваш вибір";
      } else if (isAnswer) {
        cls += " correct";
        flag = "Правильна відповідь";
      } else {
        cls += " dim";
      }
    }
    return ''
      + '<button class="' + cls + '" type="button" data-action="pick" data-index="' + index + '">'
      + '<span class="letter">' + esc(letter(index)) + "</span>"
      + '<span class="opt-body"><span class="opt-text">' + esc(optionText(q, index)) + "</span>"
      + (flag ? '<span class="flag">' + esc(flag) + "</span>" : "")
      + "</span></button>";
  }

  function renderResults() {
    var run = state.run;
    document.title = run.label + " · результат";
    var total = run.queue.length;
    var correct = 0;
    for (var i = 0; i < total; i++) {
      if (run.answers[run.queue[i]] && run.answers[run.queue[i]].correct) correct++;
    }
    var missed = wrongIds(run);
    var again = openFrom(run.drillIds || run.queue);
    var html = '<p class="kicker">' + esc(run.label) + "</p>";
    html += run.exam ? "<h1>Іспит завершено</h1>" : (run.kind === "block" ? "<h1>Блок завершено</h1>" : "<h1>Повторення завершено</h1>");
    var runPct = total ? Math.round((correct / total) * 100) : 0;
    html += '<div class="score">' + runPct + '% <span>' + correct + " правильних з " + total + "</span></div>";
    html += '<p class="lead">' + (missed.length ? ("Неправильних у цьому проходженні: " + missed.length + ".") : "Без помилок у цьому проходженні.") + "</p>";
    var learn = again.length > 0;
    var next = run.blockId ? nextBlock(run.blockId) : null;
    html += '<div class="actions">';
    if (learn) {
      html += '<button class="btn primary" type="button" data-action="retry-open">Пройти ще раз (' + again.length + ")</button>";
    }
    if (next) {
      html += '<button class="' + (learn ? "btn" : "btn primary") + '" type="button" data-action="next-block">Далі: ' + esc(next.title) + "</button>";
    }
    html += '<button class="' + (!learn && !next ? "btn primary" : "btn") + '" type="button" data-action="home">На головну</button>';
    if (missed.length && missed.length !== again.length) {
      html += '<button class="btn" type="button" data-action="retry-missed">Лише щойно неправильні (' + missed.length + ")</button>";
    }
    if (run.kind === "block") {
      html += '<button class="btn ghost" type="button" data-action="restart-block" data-id="' + esc(run.blockId) + '">Пройти блок спочатку</button>';
    }
    if (run.kind === "mistakes" && (run.drillIds || []).length) {
      html += '<button class="btn ghost" type="button" data-action="retry-drill">Пройти весь набір знову</button>';
    }
    html += "</div>";
    if (!again.length && run.kind === "mistakes") {
      html += '<p class="meta">Цей набір вивчено. Можна йти далі або пройти його ще раз.</p>';
    } else if (again.length) {
      html += '<p class="meta">Наступне коло містить питання, де ще немає двох правильних підряд. Можна пройти їх або перейти далі.</p>';
    }
    if (missed.length) {
      html += "<h2>Де була помилка</h2>";
      for (var m = 0; m < missed.length; m++) html += reviewItem(byId(missed[m]), true);
    }
    app.innerHTML = shell(html);
  }

  function nextBlock(blockId) {
    var list = blocks();
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === blockId) return list[i + 1] || null;
    }
    return null;
  }

  function reviewItem(q, fromRun) {
    if (!q) return "";
    var entry = state.history[q.id] || {};
    var html = '<article class="review">';
    html += '<div class="meta">№ ' + q.n + "</div>";
    html += '<div class="qt">' + esc(q.text) + "</div>";
    if (q.image) html += '<img class="q-img" alt="" src="' + esc(q.image) + '">';
    if (fromRun && state.run && state.run.answers[q.id] && !state.run.answers[q.id].correct) {
      var picked = state.run.answers[q.id].selected;
      html += '<p class="your">Ваша відповідь: ' + esc(letter(picked) + ". " + optionText(q, picked)) + "</p>";
    } else if (entry.lastCorrect) {
      html += '<p class="note">Останнього разу правильно' + ((entry.correctStreak || 0) < MASTER_STREAK ? ". Треба закріпити ще раз." : ". Вивчено.") + "</p>";
      if (entry.lastWrongSelected != null && q.options[entry.lastWrongSelected] != null) {
        html += '<p class="your">Раніше обрали: ' + esc(letter(entry.lastWrongSelected) + ". " + optionText(q, entry.lastWrongSelected)) + "</p>";
      }
    } else if (entry.lastWrongSelected != null && q.options[entry.lastWrongSelected] != null) {
      html += '<p class="your">Ваша відповідь: ' + esc(letter(entry.lastWrongSelected) + ". " + optionText(q, entry.lastWrongSelected)) + "</p>";
    }
    html += '<p class="right">Правильна: ' + esc(letter(q.answer) + ". " + optionText(q, q.answer)) + "</p>";
    if (q.explain) html += '<p class="note">' + esc(q.explain) + "</p>";
    html += "</article>";
    return html;
  }

  function renderMistakes() {
    document.title = "Усі помилки";
    var ever = allMistakeIds();
    var open = allOpenIds();
    var source = mistakeFilter === "all" ? ever : open;
    var query = mistakeQuery.trim().toLowerCase();
    var shown = [];
    for (var i = 0; i < source.length; i++) {
      var q = byId(source[i]);
      if (!q) continue;
      if (query && (q.text + " " + q.options.join(" ")).toLowerCase().indexOf(query) === -1) continue;
      shown.push(q);
    }
    var html = "<p class=\"kicker\">Усі блоки</p><h1>Помилки</h1>";
    html += "<p class=\"lead\">Тут питання, на які ви хоч раз відповіли неправильно. Їх можна пройти знову, щоб завчити.</p>";
    html += '<div class="stats"><span class="pill">Ще вивчити: ' + open.length + '</span><span class="pill">Усього помилок: ' + ever.length + "</span></div>";
    html += '<div class="filters">';
    html += '<button class="btn small" type="button" data-action="filter" data-filter="open" aria-pressed="' + (mistakeFilter === "open" ? "true" : "false") + '">Ще вивчити</button>';
    html += '<button class="btn small" type="button" data-action="filter" data-filter="all" aria-pressed="' + (mistakeFilter === "all" ? "true" : "false") + '">Усі помилки</button>';
    html += "</div>";
    html += '<label class="check"><input type="checkbox" id="shuffle"' + (shuffleOn ? " checked" : "") + "> Перемішати питання в повторенні</label>";
    html += '<div class="actions">';
    if (mistakeFilter === "open" && open.length) {
      html += '<button class="btn primary" type="button" data-action="practice-all">Пройти ще раз (' + open.length + ")</button>";
    }
    if (mistakeFilter === "all" && ever.length) {
      html += '<button class="btn primary" type="button" data-action="practice-ever">Пройти цей список знову</button>';
    }
    html += "</div>";
    html += '<input class="search" id="mistake-filter" type="search" placeholder="Пошук серед помилок" value="' + esc(mistakeQuery) + '">';
    html += '<div id="mistake-list">';
    if (!shown.length) {
      html += '<p class="meta">' + (ever.length ? "Нічого не знайдено." : "Помилок ще немає.") + "</p>";
    } else {
      for (var s = 0; s < shown.length; s++) html += reviewItem(shown[s], false);
    }
    html += "</div>";
    app.innerHTML = shell(html, { back: "home", backLabel: "На головну" });
    var input = document.getElementById("mistake-filter");
    if (input && mistakeQuery) {
      input.focus();
      var pos = input.value.length;
      try { input.setSelectionRange(pos, pos); } catch (e) {}
    }
  }

  function refillMistakeList() {
    var list = document.getElementById("mistake-list");
    if (!list) {
      render();
      return;
    }
    var ever = allMistakeIds();
    var open = allOpenIds();
    var source = mistakeFilter === "all" ? ever : open;
    var query = mistakeQuery.trim().toLowerCase();
    var html = "";
    var count = 0;
    for (var i = 0; i < source.length; i++) {
      var q = byId(source[i]);
      if (!q) continue;
      if (query && (q.text + " " + q.options.join(" ")).toLowerCase().indexOf(query) === -1) continue;
      html += reviewItem(q, false);
      count++;
    }
    list.innerHTML = count ? html : '<p class="meta">' + (source.length ? "Нічого не знайдено." : "Помилок ще немає.") + "</p>";
  }

  function retryOpen() {
    var run = state.run;
    if (!run) return;
    var ids = openFrom(run.drillIds || []);
    startMistakes(ids, run.blockId, run.blockId ? blockTitle(run.blockId) + " · помилки" : "Усі помилки");
  }

  function retryMissed() {
    var run = state.run;
    if (!run) return;
    startMistakes(wrongIds(run), run.blockId, run.blockId ? blockTitle(run.blockId) + " · помилки" : "Помилки");
  }

  function retryDrill() {
    var run = state.run;
    if (!run) return;
    startMistakes(run.drillIds || [], run.blockId, run.label);
  }

  function blockTitle(id) {
    var block = blockById(id);
    return block ? block.title : "Блок";
  }

  function render() {
    if (screen === "home") renderHome();
    else if (screen === "mistakes") renderMistakes();
    else if (state.run && state.run.phase === "results") renderResults();
    else if (state.run && state.run.phase === "quiz") renderQuiz();
    else renderHome();
    refreshOnline();
  }

  if (window.EXAM_USER && !window.__onlineTimer) {
    window.__onlineTimer = setInterval(refreshOnline, 20000);
  }

  function onClick(event) {
    var node = event.target.closest("[data-action]");
    if (!node) return;
    var action = node.getAttribute("data-action");
    var id = node.getAttribute("data-id");
    if (action === "pick") pick(parseInt(node.getAttribute("data-index"), 10));
    else if (action === "next") nextQuestion();
    else if (action === "home") goHome();
    else if (action === "leave") leave();
    else if (action === "resume") { screen = "auto"; render(); }
    else if (action === "theme") toggleTheme();
    else if (action === "logout") {
      fetch("/api/logout", { method: "POST", credentials: "same-origin" }).then(function () {
        location.href = "/login";
      });
    }
    else if (action === "demo") enterDemo();
    else if (action === "exit-demo") exitDemo();
    else if (action === "reset") resetProgress();
    else if (action === "start-block") startBlock(id, false, node.getAttribute("data-exam") === "1");
    else if (action === "restart-block") startBlock(id, true, node.getAttribute("data-exam") === "1");
    else if (action === "shuffle-block") startBlock(id, true, false, true);
    else if (action === "practice-block") {
      var block = blockById(id);
      if (block) startMistakes(blockOpenIds(block), block.id, block.title + " · помилки");
    } else if (action === "practice-all") {
      startMistakes(allOpenIds(), null, "Усі помилки");
    } else if (action === "practice-ever") {
      startMistakes(allMistakeIds(), null, "Усі помилки");
    } else if (action === "mistakes") {
      screen = "mistakes";
      render();
    } else if (action === "tab") {
      var tab = node.getAttribute("data-tab");
      homeTab = tab === "law" || tab === "september" || tab === "legislativa" || tab === "serhij" ? tab : "blocks";
      screen = "home";
      render();
    } else if (action === "filter") {
      mistakeFilter = node.getAttribute("data-filter") || "open";
      render();
    } else if (action === "retry-open") retryOpen();
    else if (action === "retry-missed") retryMissed();
    else if (action === "retry-drill") retryDrill();
    else if (action === "next-block") {
      var next = state.run ? nextBlock(state.run.blockId) : null;
      if (next) startBlock(next.id, true);
    }
  }

  function onKey(event) {
    var tag = event.target && event.target.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA") return;
    if (!state.run || state.run.phase !== "quiz" || screen === "home" || screen === "mistakes") {
      return;
    }
    if (event.key === "Enter") {
      if (state.run.locked || (state.run.exam && state.run.picked != null)) {
        event.preventDefault();
        nextQuestion();
      }
      return;
    }
    if (state.run.locked) return;
    var digit = parseInt(event.key, 10);
    if (digit >= 1 && digit <= 9) {
      event.preventDefault();
      pick(digit - 1);
    }
  }

  function onInput(event) {
    if (event.target && event.target.id === "mistake-filter") {
      mistakeQuery = event.target.value;
      refillMistakeList();
    }
  }

  function onChange(event) {
    if (event.target && event.target.id === "shuffle") {
      shuffleOn = !!event.target.checked;
      try { localStorage.setItem(SHUFFLE_KEY, shuffleOn ? "1" : "0"); } catch (e) {}
    }
  }

  function setupPreview(name) {
    persist = false;
    demo = false;
    state = fresh();
    screen = "auto";
    if (name === "empty") {
      previewQuestions = [];
      window.EXAM_DATA = { title: "Підготовка до іспиту", subject: "", questions: [] };
      renderHome();
      return;
    }
    var count = name === "home" || name === "mistakes" ? 230 : (name === "results" ? 120 : 6);
    var raw = [];
    for (var i = 0; i < count; i++) {
      raw.push({
        id: "p" + (i + 1),
        text: "Приклад питання номер " + (i + 1) + ". Який варіант тут правильний?",
        options: ["Перший варіант відповіді", "Другий варіант відповіді", "Третій варіант відповіді", "Четвертий варіант відповіді"],
        answer: i % 4,
        explain: i % 5 === 0 ? "Коротке пояснення до прикладу." : ""
      });
    }
    previewQuestions = normalize(raw).questions;
    if (name === "home") {
      state.blockResults["1"] = { correct: 82, total: 100, at: Date.now() };
      state.history["p1"] = { correctStreak: 0, everWrong: true, timesWrong: 1, timesCorrect: 0, lastSelected: 1, lastCorrect: false, lastWrongSelected: 1 };
      state.history["p2"] = { correctStreak: 1, everWrong: true, timesWrong: 1, timesCorrect: 1, lastSelected: 1, lastCorrect: true, lastWrongSelected: 0 };
      screen = "home";
      render();
      return;
    }
    if (name === "quiz") {
      beginRun({ kind: "block", blockId: "1", label: "Блок 1", ids: previewQuestions.slice(0, 100).map(function (q) { return q.id; }) });
      return;
    }
    if (name === "wrong" || name === "ok") {
      beginRun({ kind: "block", blockId: "1", label: "Блок 1", ids: previewQuestions.slice(0, 6).map(function (q) { return q.id; }) });
      pick(name === "ok" ? previewQuestions[0].answer : (previewQuestions[0].answer + 1) % 4);
      return;
    }
    if (name === "results") {
      var ids = previewQuestions.slice(0, 6).map(function (q) { return q.id; });
      beginRun({ kind: "block", blockId: "1", label: "Блок 1", ids: ids });
      for (var r = 0; r < ids.length; r++) {
        pick(r === 1 || r === 4 ? (previewQuestions[r].answer + 1) % 4 : previewQuestions[r].answer);
        if (r < ids.length - 1) nextQuestion();
      }
      nextQuestion();
      return;
    }
    if (name === "mistakes") {
      for (var m = 0; m < 12; m++) {
        var applied = applyAnswer(state.history, previewQuestions[m].id, 0, previewQuestions[m].answer);
        state.history = applied.history;
      }
      screen = "mistakes";
      render();
    }
  }

  app.addEventListener("click", onClick);
  app.addEventListener("input", onInput);
  app.addEventListener("change", onChange);
  document.addEventListener("keydown", onKey);

  var params = new URLSearchParams(location.search);
  if (params.get("selftest") === "1") {
    app.textContent = runSelfTest();
    return;
  }
  loadPrefs();
  if (params.get("theme") === "dark") document.documentElement.dataset.theme = "dark";
  var preview = params.get("preview");
  if (preview) {
    setupPreview(preview);
    return;
  }
  if (window.EXAM_USER) {
    app.textContent = "Завантажую прогрес…";
    pullProgress(function () {
      sanitizeRun();
      render();
    });
  } else {
    state = load();
    sanitizeRun();
    render();
  }
  window.addEventListener("pagehide", function () {
    if (window.EXAM_USER && persist) pushProgress();
  });
})();
