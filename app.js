import { VOCAB } from "./data/vocab.js";

const STORAGE_KEY = "toefl-vocab-summer-state-v1";
const REVIEW_INTERVALS = [1, 2, 4, 7, 15, 30, 60];

const wordById = new Map(VOCAB.words.map((word) => [word.id, word]));

let state = loadState();
let activeView = "study";
let studySession = null;
let quizSession = null;
let matchGame = null;
let lastSpokenKey = "";

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => Array.from(document.querySelectorAll(selector));

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function todayIso() {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function parseIso(value) {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day);
}

function formatIso(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function addDays(dateIso, count) {
  const date = parseIso(dateIso);
  date.setDate(date.getDate() + count);
  return formatIso(date);
}

function diffDays(fromIso, toIso = todayIso()) {
  const oneDay = 24 * 60 * 60 * 1000;
  return Math.floor((parseIso(toIso) - parseIso(fromIso)) / oneDay);
}

function loadState() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
    return {
      startDate: saved.startDate || todayIso(),
      startDay: Number(saved.startDay) > 0 ? Number(saved.startDay) : 1,
      learnedSheets: saved.learnedSheets || {},
      wordStats: saved.wordStats || {},
      reviews: saved.reviews || {},
      rankings: saved.rankings || [],
      taskLog: saved.taskLog || {},
    };
  } catch {
    return {
      startDate: todayIso(),
      startDay: 1,
      learnedSheets: {},
      wordStats: {},
      reviews: {},
      rankings: [],
      taskLog: {},
    };
  }
}

function saveState() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

function getWordStats(wordId) {
  if (!state.wordStats[wordId]) {
    state.wordStats[wordId] = {
      learnedAt: "",
      testedCount: 0,
      correctCount: 0,
      wrongCount: 0,
      stars: 0,
      lastTestedAt: "",
    };
  }
  return state.wordStats[wordId];
}

function sheetKey(sourceId, sheetName) {
  return `${sourceId}::${sheetName}`;
}

function wordsForSheet(sheet) {
  return sheet.wordIds.map((id) => wordById.get(id)).filter(Boolean);
}

function getDayIndex() {
  return Math.max(0, diffDays(state.startDate));
}

function getDayIndexForDate(dateIso) {
  return Math.max(0, diffDays(state.startDate, dateIso));
}

function getDayNumber(dateIso = todayIso()) {
  return state.startDay + getDayIndexForDate(dateIso);
}

function getDailySheets() {
  const dayIndex = getDayIndexForDate(todayIso());
  return VOCAB.sources.map((source) => ({
    source,
    sheet: source.sheets[dayIndex] || null,
    dayIndex,
  }));
}

function getSheetsForDate(dateIso) {
  const dayIndex = getDayIndexForDate(dateIso);
  return VOCAB.sources.map((source) => ({
    source,
    sheet: source.sheets[dayIndex] || null,
    dayIndex,
  }));
}

function uniqueValues(items) {
  return Array.from(new Set(items));
}

function getTaskLog(dateIso = todayIso()) {
  if (!state.taskLog[dateIso]) {
    state.taskLog[dateIso] = {
      learnedSheetKeys: [],
      reviewedWordIds: [],
      testedWordIds: [],
      checkedInAt: "",
    };
  }
  return state.taskLog[dateIso];
}

function addTaskLogValue(dateIso, field, value) {
  if (!value) return false;
  const log = getTaskLog(dateIso);
  if (!Array.isArray(log[field])) log[field] = [];
  if (log[field].includes(value)) return false;
  log[field].push(value);
  return true;
}

function markSheetLearned(source, sheet) {
  const completedAt = todayIso();
  const key = sheetKey(source.id, sheet.name);
  state.learnedSheets[key] = completedAt;
  addTaskLogValue(completedAt, "learnedSheetKeys", key);
  for (const id of sheet.wordIds) {
    const stats = getWordStats(id);
    if (!stats.learnedAt) stats.learnedAt = completedAt;
  }
  refreshCheckIns();
  saveState();
  renderAll();
}

function learnedWordIds() {
  return VOCAB.words
    .filter((word) => getWordStats(word.id).learnedAt)
    .map((word) => word.id);
}

function testedWordIds() {
  return VOCAB.words
    .filter((word) => getWordStats(word.id).testedCount > 0)
    .map((word) => word.id);
}

function dueIntervalsAt(wordId, dateIso = todayIso()) {
  const stats = getWordStats(wordId);
  if (!stats.learnedAt) return [];
  const age = diffDays(stats.learnedAt, dateIso);
  const finished = state.reviews[wordId] || [];
  return REVIEW_INTERVALS.filter((day) => age >= day && !finished.includes(day));
}

function dueIntervals(wordId) {
  return dueIntervalsAt(wordId);
}

function dueWordIdsAt(dateIso = todayIso(), { testedOnly = false } = {}) {
  return VOCAB.words
    .filter((word) => {
      const stats = getWordStats(word.id);
      if (!stats.learnedAt) return false;
      if (testedOnly && stats.testedCount === 0) return false;
      return dueIntervalsAt(word.id, dateIso).length > 0;
    })
    .map((word) => word.id);
}

function dueWordIds({ testedOnly = false } = {}) {
  return dueWordIdsAt(todayIso(), { testedOnly });
}

function getDailyTaskTargets(dateIso = todayIso()) {
  const log = getTaskLog(dateIso);
  const sheets = getSheetsForDate(dateIso).map(({ source, sheet }) => ({
    source,
    sheet,
    key: sheet ? sheetKey(source.id, sheet.name) : "",
    count: sheet ? sheet.wordIds.length : 0,
  }));
  const learnedWordIdsForDay = sheets.flatMap((item) => (item.sheet ? item.sheet.wordIds : []));
  const reviewWordIds = uniqueValues([...dueWordIdsAt(dateIso), ...(log.reviewedWordIds || [])]);
  const testWordIds = uniqueValues([...learnedWordIdsForDay, ...reviewWordIds]);
  return {
    dateIso,
    dayNumber: getDayNumber(dateIso),
    sheets,
    learnedWordIds: learnedWordIdsForDay,
    reviewWordIds,
    testWordIds,
  };
}

function getDailyTaskStatus(dateIso = todayIso()) {
  const log = getTaskLog(dateIso);
  const targets = getDailyTaskTargets(dateIso);
  const sheetItems = targets.sheets.map((item) => ({
    ...item,
    done: !item.sheet || (log.learnedSheetKeys || []).includes(item.key),
  }));
  const reviewDone = targets.reviewWordIds.every((id) => (log.reviewedWordIds || []).includes(id));
  const quizDone = targets.testWordIds.every((id) => (log.testedWordIds || []).includes(id));
  const complete = sheetItems.every((item) => item.done) && reviewDone && quizDone;
  return {
    ...targets,
    sheetItems,
    reviewDone,
    quizDone,
    complete,
    checkedInAt: log.checkedInAt || "",
    learnedDoneCount: sheetItems.filter((item) => item.done).length,
    learnedTargetCount: sheetItems.length,
    reviewedDoneCount: targets.reviewWordIds.filter((id) => (log.reviewedWordIds || []).includes(id)).length,
    testedDoneCount: targets.testWordIds.filter((id) => (log.testedWordIds || []).includes(id)).length,
  };
}

function refreshCheckIns() {
  let changed = false;
  Object.entries(state.learnedSheets || {}).forEach(([key, dateIso]) => {
    if (dateIso) changed = addTaskLogValue(dateIso, "learnedSheetKeys", key) || changed;
  });
  Object.entries(state.wordStats || {}).forEach(([wordId, stats]) => {
    if (stats?.lastTestedAt) {
      changed = addTaskLogValue(stats.lastTestedAt, "testedWordIds", wordId) || changed;
    }
  });
  const totalDays = Math.max(0, diffDays(state.startDate, todayIso()));
  for (let index = 0; index <= totalDays; index += 1) {
    const dateIso = addDays(state.startDate, index);
    const status = getDailyTaskStatus(dateIso);
    const log = getTaskLog(dateIso);
    if (status.complete && !log.checkedInAt) {
      log.checkedInAt = new Date().toISOString();
      changed = true;
    }
  }
  return changed;
}

function completeWordReview(wordId) {
  const intervals = dueIntervals(wordId);
  if (!intervals.length) return;
  const existing = new Set(state.reviews[wordId] || []);
  intervals.forEach((day) => existing.add(day));
  state.reviews[wordId] = Array.from(existing).sort((a, b) => a - b);
  addTaskLogValue(todayIso(), "reviewedWordIds", wordId);
  refreshCheckIns();
  saveState();
}

function shuffle(items) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function normalizeAnswer(value) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function acceptedAnswers(word) {
  return [word.word, ...word.word.split(/[=/;,]/)]
    .map((answer) => normalizeAnswer(answer))
    .filter(Boolean);
}

function isCorrectTyped(input, word) {
  const normalized = normalizeAnswer(input);
  return acceptedAnswers(word).includes(normalized);
}

function speak(text) {
  if (!("speechSynthesis" in window)) return;
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = "en-US";
  utterance.rate = 0.82;
  window.speechSynthesis.speak(utterance);
}

function starText(count) {
  return count ? `${count} 星` : "无星";
}

function splitMeaning(value) {
  const text = String(value || "").trim();
  const match = text.match(/^(.+?)\s+([\u4e00-\u9fff].*)$/);
  if (!match) return { pos: "", chinese: text };
  return {
    pos: match[1].trim(),
    chinese: match[2].trim(),
  };
}

function exampleContext(word) {
  return word.sourceId === "important" ? "lecture" : "campus conversation";
}

function generateExample(word) {
  const { pos } = splitMeaning(word.meaning);
  const token = word.word.toLowerCase();
  const context = exampleContext(word);
  if (/v\./i.test(pos)) {
    return `In the ${context}, the professor asked students to ${token} the results before the discussion ended.`;
  }
  if (/adj\./i.test(pos)) {
    return `The professor described the process as ${token} under the new conditions.`;
  }
  if (/adv\./i.test(pos)) {
    return `The speaker explained the idea ${token} so the class could follow the argument.`;
  }
  if (/短语|phrase|phr\./i.test(pos)) {
    return `During the ${context}, the advisor said the plan would change ${token} when the schedule shifted.`;
  }
  return `In the ${context}, the professor explained that the ${token} was important to the research.`;
}

function getReviewFace(word) {
  const split = splitMeaning(word.meaning);
  return {
    pos: split.pos || "词性",
    chinese: split.chinese || word.meaning,
    example: generateExample(word),
  };
}

function renderAll() {
  if (refreshCheckIns()) saveState();
  renderChrome();
  renderStudy();
  renderReview();
  renderQuiz();
  renderMatch();
  renderStats();
}

function renderChrome() {
  const total = VOCAB.words.length;
  const learned = learnedWordIds().length;
  const tested = testedWordIds().length;
  const due = dueWordIds().length;
  $("#todayLine").textContent = `${todayIso()} · DAY ${getDayNumber()} · ${due} 个到期`;
  $("#bannerMetric").textContent = `${learned}/${total} 已学 · ${tested} 已考`;
}

function taskBadge(done) {
  return done ? '<span class="done-pill">完成</span>' : '<span class="task-wait-pill">待完成</span>';
}

function renderTaskBoard() {
  const status = getDailyTaskStatus();
  const checked = Boolean(getTaskLog(todayIso()).checkedInAt);
  $("#taskSummary").textContent = `DAY ${status.dayNumber} · ${checked ? "今日已自动打卡" : "完成清单后自动打卡"}`;
  $("#taskBadges").innerHTML = `
    <span class="${checked ? "done-pill" : "star-pill"}">${checked ? "已打卡" : "进行中"}</span>
    <span class="source-pill">${status.testedDoneCount}/${status.testWordIds.length} 已考</span>
  `;

  const sheetItems = status.sheetItems.map((item) => {
    const title = item.sheet ? item.sheet.name : "全部 sheet 已排完";
    const count = item.sheet ? `${item.count} 词` : "0 词";
    return `
      <article class="task-item ${item.done ? "is-done" : ""}">
        <div>
          <strong>${escapeHtml(item.source.title)}</strong>
          <p>${escapeHtml(title)} · ${count}</p>
        </div>
        ${taskBadge(item.done)}
      </article>
    `;
  });

  $("#taskChecklist").innerHTML = [
    ...sheetItems,
    `
      <article class="task-item ${status.reviewDone ? "is-done" : ""}">
        <div>
          <strong>艾宾浩斯复习</strong>
          <p>${status.reviewedDoneCount}/${status.reviewWordIds.length} 个到期词</p>
        </div>
        ${taskBadge(status.reviewDone)}
      </article>
    `,
    `
      <article class="task-item ${status.quizDone ? "is-done" : ""}">
        <div>
          <strong>今日考察</strong>
          <p>${status.testedDoneCount}/${status.testWordIds.length} 个今日背词与复习词</p>
        </div>
        ${taskBadge(status.quizDone)}
      </article>
    `,
  ].join("");

  renderTaskCalendar();
}

function renderTaskCalendar() {
  const today = todayIso();
  const daysSinceStart = Math.max(0, diffDays(state.startDate, today));
  const totalDays = Math.max(28, daysSinceStart + 8);
  $("#taskCalendarSummary").textContent = `开始 ${state.startDate} · 今日 DAY ${getDayNumber()}`;
  $("#taskCalendar").innerHTML = Array.from({ length: totalDays }, (_, index) => {
    const dateIso = addDays(state.startDate, index);
    const log = state.taskLog[dateIso] || {};
    const checked = Boolean(log.checkedInAt);
    const isToday = dateIso === today;
    const isFuture = diffDays(dateIso, today) < 0;
    const classes = [
      "calendar-day",
      checked ? "is-checked" : "",
      isToday ? "is-today" : "",
      isFuture ? "is-future" : "",
      !checked && !isToday && !isFuture ? "is-missed" : "",
    ]
      .filter(Boolean)
      .join(" ");
    return `
      <div class="${classes}">
        <strong>DAY ${state.startDay + index}</strong>
        <span>${dateIso.slice(5)}</span>
        <em>${checked ? "已打卡" : isFuture ? "未开始" : isToday ? "今天" : "未打卡"}</em>
      </div>
    `;
  }).join("");
}

function renderStudy() {
  $("#startDateInput").value = state.startDate;
  $("#taskStartDayInput").value = state.startDay;
  renderTaskBoard();
  const daily = getDailySheets();
  const summaries = daily.map(({ source, sheet }) =>
    sheet ? `${source.title}：${sheet.name}` : `${source.title}：已完成全部 sheet`,
  );
  $("#dailySummary").textContent = `DAY ${getDayNumber()} · ${summaries.join(" · ")}`;
  $("#dailyGrid").innerHTML = daily
    .map(({ source, sheet }) => {
      if (!sheet) {
        return `
          <article class="daily-card">
            <div class="daily-top">
              <span class="source-pill">${escapeHtml(source.title)}</span>
              <span class="done-pill">完成</span>
            </div>
            <h3>全部 sheet 已排完</h3>
            <p>${source.sheets.length} 个 sheet</p>
          </article>
        `;
      }
      const done = Boolean(state.learnedSheets[sheetKey(source.id, sheet.name)]);
      return `
        <article class="daily-card">
          <div class="daily-top">
            <span class="source-pill">${escapeHtml(source.title)}</span>
            ${done ? '<span class="done-pill">已背</span>' : '<span class="star-pill">今日</span>'}
          </div>
          <h3>${escapeHtml(sheet.name)}</h3>
          <p>${sheet.count} 个词 · 第 ${sheet.index + 1}/${source.sheets.length} 个 sheet</p>
          <button class="primary-btn" data-study-source="${source.id}" data-study-sheet="${escapeHtml(sheet.name)}">
            ${done ? "继续翻看" : "开始背"}
          </button>
        </article>
      `;
    })
    .join("");

  if (!studySession) {
    $("#studyPanel").innerHTML = `<div class="empty-state">选择今日 sheet 开始翻卡</div>`;
    return;
  }
  renderStudyPanel();
}

function startStudySession(kind, title, sourceTitle, wordIds) {
  studySession = { kind, title, sourceTitle, wordIds, index: 0, flipped: false };
  activeView = kind === "review" ? "review" : "study";
  syncTabs();
  renderAll();
}

function renderStudyPanel() {
  const container = studySession.kind === "review" ? $("#reviewList") : $("#studyPanel");
  const wordId = studySession.wordIds[studySession.index];
  const word = wordById.get(wordId);
  if (!word) {
    container.innerHTML = `<div class="empty-state">没有可显示的词</div>`;
    return;
  }
  const stats = getWordStats(word.id);
  const total = studySession.wordIds.length;
  const isReview = studySession.kind === "review";
  const reviewFace = isReview ? getReviewFace(word) : null;
  const faceHtml = isReview
    ? `
      <div class="word-face flip-card ${studySession.flipped ? "is-flipped" : ""}" data-review-flip role="button" tabindex="0" aria-label="点击翻转复习卡片">
        <div class="flip-card-inner">
          <div class="flip-card-face flip-card-front">
            <strong>${escapeHtml(word.word)}</strong>
            <span>点击卡片查看背面</span>
          </div>
          <div class="flip-card-face flip-card-back">
            <dl class="review-detail">
              <div>
                <dt>词性</dt>
                <dd>${escapeHtml(reviewFace.pos)}</dd>
              </div>
              <div>
                <dt>中文</dt>
                <dd>${escapeHtml(reviewFace.chinese)}</dd>
              </div>
            </dl>
            <p class="review-example"><strong>参考例句</strong>${escapeHtml(reviewFace.example)}</p>
          </div>
        </div>
      </div>
    `
    : `
      <div class="word-face">
        <div>
          <strong>${escapeHtml(word.word)}</strong>
          <span>${escapeHtml(word.meaning)}</span>
        </div>
      </div>
    `;
  container.innerHTML = `
    <article class="flashcard">
      <div class="panel-top">
        <div>
          <h3>${escapeHtml(studySession.title)}</h3>
          <p class="card-meta">${escapeHtml(studySession.sourceTitle)} · ${studySession.index + 1}/${total} · ${starText(stats.stars)}</p>
        </div>
        <button class="ghost-btn" data-speak="${word.id}">朗读</button>
      </div>
      ${faceHtml}
      <div class="panel-actions">
        <div class="pager">
          <button class="icon-btn" data-study-prev aria-label="上一个">‹</button>
          <button class="icon-btn" data-study-next aria-label="下一个">›</button>
        </div>
        <div class="pager">
          ${
            isReview
              ? '<button class="primary-btn" data-review-done>记住了</button>'
              : '<button class="primary-btn" data-sheet-done>完成本 sheet</button>'
          }
        </div>
      </div>
    </article>
  `;
}

function renderReview() {
  const dueIds = dueWordIds();
  $("#reviewSummary").textContent = `${dueIds.length} 个词到期 · 间隔 ${REVIEW_INTERVALS.join("/") } 天`;
  if (studySession?.kind === "review") {
    renderStudyPanel();
    return;
  }
  if (!dueIds.length) {
    $("#reviewList").innerHTML = `<div class="empty-state">今日没有到期复习词</div>`;
    return;
  }
  const preview = dueIds.slice(0, 12).map((id) => {
    const word = wordById.get(id);
    const intervals = dueIntervals(id).join("/");
    return `
      <article class="review-row">
        <strong>${escapeHtml(word.word)}</strong>
        <p>${escapeHtml(word.meaning)} · D+${intervals}</p>
      </article>
    `;
  });
  $("#reviewList").innerHTML = preview.join("");
}

function getQuizPool(scope, starSelect) {
  if (scope === "untested") {
    return VOCAB.words.filter((word) => {
      const stats = getWordStats(word.id);
      return stats.learnedAt && stats.testedCount === 0;
    });
  }
  if (scope === "learnedDue") {
    const ids = new Set(dueWordIds());
    return VOCAB.words.filter((word) => ids.has(word.id));
  }
  if (scope === "learnedAll") {
    return VOCAB.words.filter((word) => getWordStats(word.id).learnedAt);
  }
  const minStars = Number(starSelect || 1);
  return VOCAB.words.filter((word) => {
    const stats = getWordStats(word.id);
    return stats.learnedAt && stats.testedCount > 0 && stats.stars >= minStars;
  });
}

function createQuizSession() {
  const scope = $("#quizScope").value;
  const star = $("#quizStar").value;
  const mode = $(".mode-btn.is-active")?.dataset.mode || "zhToEn";
  const queue = shuffle(getQuizPool(scope, star).map((word) => word.id));
  quizSession = {
    scope,
    star,
    mode,
    queue,
    index: 0,
    answered: false,
    feedback: "",
    choiceOptions: [],
    input: "",
  };
}

function renderQuiz() {
  $("#quizStarWrap").style.display = $("#quizScope").value === "star" ? "grid" : "none";
  if (
    !quizSession ||
    quizSession.scope !== $("#quizScope").value ||
    quizSession.star !== $("#quizStar").value ||
    quizSession.mode !== ($(".mode-btn.is-active")?.dataset.mode || "zhToEn")
  ) {
    createQuizSession();
  }
  const remaining = quizSession.queue.length ? quizSession.queue.length - quizSession.index : 0;
  $("#quizSummary").textContent = `${quizSession.queue.length} 个词 · 剩余 ${Math.max(remaining, 0)}`;
  renderQuizPanel();
}

function makeChoices(word) {
  const others = VOCAB.words.filter((item) => item.id !== word.id);
  return shuffle([word.meaning, ...shuffle(others).slice(0, 3).map((item) => item.meaning)]);
}

function renderQuizPanel() {
  const panel = $("#quizPanel");
  if (!quizSession.queue.length) {
    panel.innerHTML = `<div class="empty-state">当前范围没有可测试词</div>`;
    return;
  }
  if (quizSession.index >= quizSession.queue.length) {
    panel.innerHTML = `<div class="empty-state">本组完成</div>`;
    return;
  }
  const word = wordById.get(quizSession.queue[quizSession.index]);
  const stats = getWordStats(word.id);
  const isChoice = quizSession.mode === "enChoice" || quizSession.mode === "listenChoice";
  const isListen = quizSession.mode === "listenType" || quizSession.mode === "listenChoice";

  if (isChoice && (!quizSession.choiceOptions.length || quizSession.choiceWordId !== word.id)) {
    quizSession.choiceOptions = makeChoices(word);
    quizSession.choiceWordId = word.id;
  }

  const prompt = quizSession.mode === "zhToEn" ? word.meaning : word.word;
  panel.innerHTML = `
    <article class="quiz-card">
      <div class="quiz-top">
        <span class="source-pill">${escapeHtml(word.sheet)}</span>
        <span class="star-pill">${starText(stats.stars)}</span>
      </div>
      <div class="quiz-prompt">
        <strong>${isListen ? "听音辨词" : escapeHtml(prompt)}</strong>
      </div>
      ${
        isListen
          ? `<button class="ghost-btn" data-quiz-speak="${word.id}">朗读</button>`
          : ""
      }
      ${
        isChoice
          ? renderChoiceAnswers(word)
          : `<input class="answer-input" id="answerInput" autocomplete="off" placeholder="英文拼写" value="${escapeHtml(quizSession.input)}" />`
      }
      <div class="feedback ${quizSession.feedback.startsWith("正确") ? "good" : quizSession.feedback ? "bad" : ""}">
        ${escapeHtml(quizSession.feedback)}
      </div>
      <div class="quiz-actions">
        <button class="primary-btn" data-submit-answer>${quizSession.answered ? "下一题" : "提交"}</button>
        <span class="card-meta">${quizSession.index + 1}/${quizSession.queue.length}</span>
      </div>
    </article>
  `;

  if (isListen) {
    const key = `${word.id}:${quizSession.index}:${quizSession.mode}`;
    if (lastSpokenKey !== key) {
      lastSpokenKey = key;
      window.setTimeout(() => speak(word.word), 120);
    }
  }
}

function renderChoiceAnswers(word) {
  return `
    <div class="choice-grid">
      ${quizSession.choiceOptions
        .map((meaning) => {
          const correct = quizSession.answered && meaning === word.meaning;
          const wrong = quizSession.answered && quizSession.selected === meaning && meaning !== word.meaning;
          return `
            <button class="choice-btn ${correct ? "is-correct" : ""} ${wrong ? "is-wrong" : ""}" data-choice="${encodeURIComponent(meaning)}">
              ${escapeHtml(meaning)}
            </button>
          `;
        })
        .join("")}
    </div>
  `;
}

function submitQuizAnswer(value = "") {
  if (!quizSession || !quizSession.queue.length) return;
  const word = wordById.get(quizSession.queue[quizSession.index]);
  if (quizSession.answered) {
    quizSession.index += 1;
    quizSession.answered = false;
    quizSession.feedback = "";
    quizSession.choiceOptions = [];
    quizSession.selected = "";
    quizSession.input = "";
    renderQuiz();
    return;
  }

  const mode = quizSession.mode;
  const isChoice = mode === "enChoice" || mode === "listenChoice";
  const correct = isChoice ? value === word.meaning : isCorrectTyped(value, word);
  const stats = getWordStats(word.id);
  stats.testedCount += 1;
  stats.lastTestedAt = todayIso();
  addTaskLogValue(todayIso(), "testedWordIds", word.id);
  if (correct) {
    stats.correctCount += 1;
    const hadStars = stats.stars > 0;
    if (hadStars) stats.stars = Math.max(0, stats.stars - 1);
    quizSession.feedback = hadStars
      ? stats.stars > 0
        ? `正确 · 星级降为 ${stats.stars}`
        : "正确 · 星级清零"
      : "正确";
  } else {
    stats.wrongCount += 1;
    stats.stars = Math.min(5, stats.stars + 1);
    quizSession.feedback = `错误 · 答案：${word.word}`;
  }
  quizSession.answered = true;
  quizSession.selected = isChoice ? value : "";
  refreshCheckIns();
  saveState();
  renderAll();
}

function getMatchPool() {
  const scope = $("#matchScope").value;
  const star = $("#matchStar").value;
  return getQuizPool(scope, star);
}

function startMatchGame() {
  const pool = shuffle(getMatchPool()).slice(0, 8);
  const cards = shuffle(
    pool.flatMap((word) => [
      { id: `${word.id}:en`, pairId: word.id, type: "en", text: word.word },
      { id: `${word.id}:zh`, pairId: word.id, type: "zh", text: word.meaning },
    ]),
  );
  matchGame = {
    cards,
    selected: [],
    matched: [],
    wrong: [],
    startedAt: Date.now(),
    finishedAt: 0,
  };
  renderMatch();
}

function renderMatch() {
  $("#matchStarWrap").style.display = $("#matchScope").value === "star" ? "grid" : "none";
  const poolSize = getMatchPool().length;
  $("#matchSummary").textContent = `${poolSize} 个候选词 · 每局最多 8 组`;
  renderRankings();
  if (!matchGame) {
    $("#matchStatus").textContent = "尚未开始";
    $("#matchBoard").innerHTML = `<div class="empty-state">开始后显示匹配卡片</div>`;
    return;
  }
  if (!matchGame.cards.length) {
    $("#matchStatus").textContent = "当前范围没有可匹配词";
    $("#matchBoard").innerHTML = `<div class="empty-state">先完成背词和测试</div>`;
    return;
  }
  const matchedPairs = new Set(matchGame.matched);
  const seconds = Math.floor(((matchGame.finishedAt || Date.now()) - matchGame.startedAt) / 1000);
  $("#matchStatus").textContent = `${matchedPairs.size}/${matchGame.cards.length / 2} 组 · ${seconds} 秒`;
  $("#matchBoard").innerHTML = matchGame.cards
    .map((card) => {
      const selected = matchGame.selected.includes(card.id);
      const matched = matchedPairs.has(card.pairId);
      const wrong = matchGame.wrong.includes(card.id);
      return `
        <button class="match-card ${selected ? "is-selected" : ""} ${matched ? "is-matched" : ""} ${wrong ? "is-wrong" : ""}"
          data-match-card="${card.id}" ${matched ? "disabled" : ""}>
          ${escapeHtml(card.text)}
        </button>
      `;
    })
    .join("");
}

function finishMatchIfDone() {
  const totalPairs = matchGame.cards.length / 2;
  if (matchGame.matched.length !== totalPairs || matchGame.finishedAt) return;
  matchGame.finishedAt = Date.now();
  const seconds = Math.floor((matchGame.finishedAt - matchGame.startedAt) / 1000);
  state.rankings.push({
    seconds,
    pairs: totalPairs,
    date: todayIso(),
  });
  state.rankings = state.rankings
    .sort((a, b) => a.seconds - b.seconds || b.pairs - a.pairs)
    .slice(0, 10);
  saveState();
}

function renderRankings() {
  if (!state.rankings.length) {
    $("#rankings").innerHTML = `<h3>排行榜</h3><p class="card-meta">暂无记录</p>`;
    return;
  }
  $("#rankings").innerHTML = `
    <h3>排行榜</h3>
    ${state.rankings
      .map(
        (rank, index) => `
          <div class="ranking-row">
            <strong>${index + 1}. ${rank.seconds} 秒</strong>
            <span>${rank.pairs} 组 · ${rank.date}</span>
          </div>
        `,
      )
      .join("")}
  `;
}

function renderStats() {
  const total = VOCAB.words.length;
  const learned = learnedWordIds().length;
  const tested = testedWordIds().length;
  const due = dueWordIds().length;
  const starred = VOCAB.words.filter((word) => getWordStats(word.id).stars > 0).length;
  $("#statsGrid").innerHTML = [
    ["总词数", total],
    ["已学", learned],
    ["已考", tested],
    ["到期复习", due],
    ["星标词", starred],
  ]
    .map(([label, value]) => `<article class="stat"><p>${label}</p><strong>${value}</strong></article>`)
    .join("");

  $("#sourceProgress").innerHTML = VOCAB.sources
    .map((source) => {
      const sourceIds = source.sheets.flatMap((sheet) => sheet.wordIds);
      const learnedCount = sourceIds.filter((id) => getWordStats(id).learnedAt).length;
      const percent = sourceIds.length ? Math.round((learnedCount / sourceIds.length) * 100) : 0;
      return `
        <article class="source-block">
          <div class="daily-top">
            <h3>${escapeHtml(source.title)}</h3>
            <span class="source-pill">${learnedCount}/${sourceIds.length}</span>
          </div>
          <div class="bar"><span style="width:${percent}%"></span></div>
        </article>
      `;
    })
    .join("");
}

function syncTabs() {
  $$(".tab").forEach((tab) => tab.classList.toggle("is-active", tab.dataset.view === activeView));
  $$(".view").forEach((view) => view.classList.toggle("is-visible", view.id === `view-${activeView}`));
}

document.addEventListener("click", (event) => {
  const tab = event.target.closest(".tab");
  if (tab) {
    activeView = tab.dataset.view;
    syncTabs();
    renderAll();
    return;
  }

  const studyButton = event.target.closest("[data-study-source]");
  if (studyButton) {
    const source = VOCAB.sources.find((item) => item.id === studyButton.dataset.studySource);
    const sheet = source?.sheets.find((item) => item.name === studyButton.dataset.studySheet);
    if (source && sheet) startStudySession("new", sheet.name, source.title, sheet.wordIds);
    return;
  }

  if (event.target.closest("[data-study-prev]") && studySession) {
    studySession.index = Math.max(0, studySession.index - 1);
    studySession.flipped = false;
    renderAll();
    return;
  }

  if (event.target.closest("[data-study-next]") && studySession) {
    studySession.index = Math.min(studySession.wordIds.length - 1, studySession.index + 1);
    studySession.flipped = false;
    renderAll();
    return;
  }

  if (event.target.closest("[data-review-flip]") && studySession?.kind === "review") {
    studySession.flipped = !studySession.flipped;
    renderStudyPanel();
    return;
  }

  if (event.target.closest("[data-sheet-done]") && studySession?.kind === "new") {
    const word = wordById.get(studySession.wordIds[0]);
    const source = VOCAB.sources.find((item) => item.id === word.sourceId);
    const sheet = source?.sheets.find((item) => item.name === word.sheet);
    if (source && sheet) markSheetLearned(source, sheet);
    return;
  }

  if (event.target.closest("[data-review-done]") && studySession?.kind === "review") {
    completeWordReview(studySession.wordIds[studySession.index]);
    studySession.flipped = false;
    if (studySession.index < studySession.wordIds.length - 1) studySession.index += 1;
    else studySession = null;
    renderAll();
    return;
  }

  const speakButton = event.target.closest("[data-speak]");
  if (speakButton) {
    const word = wordById.get(speakButton.dataset.speak);
    if (word) speak(word.word);
    return;
  }

  if (event.target.closest("#startDueReview")) {
    const ids = dueWordIds();
    startStudySession("review", "到期复习", "艾宾浩斯", ids);
    return;
  }

  const modeButton = event.target.closest(".mode-btn");
  if (modeButton) {
    $$(".mode-btn").forEach((button) => button.classList.remove("is-active"));
    modeButton.classList.add("is-active");
    createQuizSession();
    renderQuiz();
    return;
  }

  const quizSpeak = event.target.closest("[data-quiz-speak]");
  if (quizSpeak) {
    const word = wordById.get(quizSpeak.dataset.quizSpeak);
    if (word) speak(word.word);
    return;
  }

  const choice = event.target.closest("[data-choice]");
  if (choice && !quizSession?.answered) {
    submitQuizAnswer(decodeURIComponent(choice.dataset.choice));
    return;
  }

  if (event.target.closest("[data-submit-answer]")) {
    const input = $("#answerInput");
    if (input && !quizSession.answered) quizSession.input = input.value;
    submitQuizAnswer(input ? input.value : quizSession.selected);
    return;
  }

  if (event.target.closest("#resetQuiz")) {
    createQuizSession();
    renderQuiz();
    return;
  }

  if (event.target.closest("#restartTask")) {
    state.startDate = todayIso();
    const nextDay = Number($("#taskStartDayInput").value);
    state.startDay = Number.isFinite(nextDay) && nextDay > 0 ? Math.floor(nextDay) : 1;
    studySession = null;
    saveState();
    renderAll();
    return;
  }

  if (event.target.closest("#startMatch")) {
    startMatchGame();
    return;
  }

  const matchButton = event.target.closest("[data-match-card]");
  if (matchButton && matchGame) {
    const card = matchGame.cards.find((item) => item.id === matchButton.dataset.matchCard);
    if (!card || matchGame.matched.includes(card.pairId)) return;
    if (matchGame.selected.includes(card.id)) {
      matchGame.selected = matchGame.selected.filter((id) => id !== card.id);
      renderMatch();
      return;
    }
    matchGame.selected.push(card.id);
    if (matchGame.selected.length === 2) {
      const selectedCards = matchGame.selected.map((id) => matchGame.cards.find((item) => item.id === id));
      const isPair =
        selectedCards[0].pairId === selectedCards[1].pairId &&
        selectedCards[0].type !== selectedCards[1].type;
      if (isPair) {
        matchGame.matched.push(selectedCards[0].pairId);
        matchGame.selected = [];
        finishMatchIfDone();
      } else {
        matchGame.wrong = [...matchGame.selected];
        window.setTimeout(() => {
          matchGame.wrong = [];
          matchGame.selected = [];
          renderMatch();
        }, 520);
      }
    }
    renderMatch();
    return;
  }

  if (event.target.closest("#resetAll")) {
    if (confirm("清空当前浏览器里的学习进度？")) {
      localStorage.removeItem(STORAGE_KEY);
      state = loadState();
      studySession = null;
      quizSession = null;
      matchGame = null;
      renderAll();
    }
  }
});

document.addEventListener("input", (event) => {
  if (event.target.matches("#startDateInput")) {
    state.startDate = event.target.value || todayIso();
    saveState();
    studySession = null;
    renderAll();
  }
  if (event.target.matches("#taskStartDayInput")) {
    const nextDay = Number(event.target.value);
    state.startDay = Number.isFinite(nextDay) && nextDay > 0 ? Math.floor(nextDay) : 1;
    saveState();
    renderAll();
  }
  if (event.target.matches("#answerInput") && quizSession) {
    quizSession.input = event.target.value;
  }
});

document.addEventListener("change", (event) => {
  if (event.target.matches("#quizScope, #quizStar")) {
    createQuizSession();
    renderQuiz();
  }
  if (event.target.matches("#matchScope, #matchStar")) {
    matchGame = null;
    renderMatch();
  }
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && document.activeElement?.id === "answerInput") {
    submitQuizAnswer(document.activeElement.value);
  }
  if (
    (event.key === "Enter" || event.key === " ") &&
    document.activeElement?.matches("[data-review-flip]") &&
    studySession?.kind === "review"
  ) {
    event.preventDefault();
    studySession.flipped = !studySession.flipped;
    renderStudyPanel();
  }
});

syncTabs();
renderAll();
