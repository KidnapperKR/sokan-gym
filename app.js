"use strict";

const program = globalThis.GYM_PROGRAM;
const storageKey = "sokan.gym.web.v1";
const coachKey = "sokan.gym.coach.v1";
const schema = "sokan.gym.v2";
const appRev = "0.16.0";
const restSeconds = program.rest_seconds || 90;
const app = document.querySelector("#app");
const sheet = document.querySelector("#sheet");
const errorBox = document.querySelector("#error");
const notice = document.querySelector("#notice");
const week = document.querySelector("#week");
const shortcut = "shortcuts://run-shortcut?name=" + encodeURIComponent("SOKAN-gym-save");
const seoulDate = new Intl.DateTimeFormat("en-CA", {timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit"});
const seoulTime = new Intl.DateTimeFormat("en-GB", {timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", hourCycle: "h23"});
// Records saved on this device before this moment were tests: they are left out of the plan and loads.
const freshFrom = program.device_records_from ? Date.parse(program.device_records_from) : 0;
let state = {draft: null, outbox: {}, recent: {}};
let readable = true;
let storedRaw;
let restingDraft = false;
let activeDraftOnDay;
let undoTimer;
let seenDate;
let restView = null;
let audio = null;
let coach = null;
// Folded panels the user opened, and the calendar month: kept across repaints of this visit.
const openPanels = new Set();
let calendarMonth = null;
let calendarDay = null;

function showError(message) {
  errorBox.textContent = message;
  errorBox.hidden = !message;
}

try {
  storedRaw = localStorage.getItem(storageKey);
  if (storedRaw) {
    const loaded = JSON.parse(storedRaw);
    if (!loaded.recent || !loaded.outbox || !Object.hasOwn(loaded, "draft")) throw new Error("invalid state");
    state = loaded;
  }
} catch {
  readable = false;
  showError("이 폰에 저장된 기록을 읽지 못했어요. 앱을 완전히 닫았다가 다시 열어 주세요.");
}

function commit(next) {
  if (!readable) return false;
  try {
    if (localStorage.getItem(storageKey) !== storedRaw) {
      storageChanged();
      return false;
    }
    const serialized = JSON.stringify(next);
    localStorage.setItem(storageKey, serialized);
    storedRaw = serialized;
    state = next;
    showError("");
    return true;
  } catch {
    showError("이 폰에 저장하지 못했어요. 저장 공간을 확인하고 다시 눌러 주세요.");
    const output = sheet.open && sheet.querySelector("output");
    if (output) output.textContent = errorBox.textContent;
    return false;
  }
}

function node(tag, text, props = {}) {
  const el = Object.assign(document.createElement(tag), props);
  if (text !== null) el.textContent = text;
  return el;
}

function button(label, action, className = "", title = "") {
  const el = node("button", label, {type: "button", className, title});
  el.addEventListener("click", action);
  return el;
}

// ---- muscle figures: body outline (body.js) with the worked muscles in solid ink, helpers in grey ----
const svgNS = "http://www.w3.org/2000/svg";
const muscleNames = {
  chest: "가슴", "front-deltoids": "어깨", "back-deltoids": "어깨", triceps: "삼두", biceps: "이두", forearm: "전완",
  "upper-back": "등", "lower-back": "허리", trapezius: "승모", quadriceps: "허벅지 앞", hamstring: "허벅지 뒤",
  gluteal: "엉덩이", abductors: "허벅지 안쪽", adductor: "허벅지 안쪽", calves: "종아리", abs: "복근", obliques: "옆구리",
};

function muscleList(ids) {
  return [...new Set((ids || []).map(id => muscleNames[id]).filter(Boolean))];
}

function muscleText(ex) {
  const main = muscleList(ex.muscles);
  return [...main, ...muscleList(ex.assist).filter(name => !main.includes(name))].slice(0, 3).join(" · ");
}

// views: "both" for the exercise card, "best" for list thumbnails (the side with most worked muscles, cropped to it).
function bodyFigure(ex, views = "both") {
  if (typeof BODY === "undefined" || !ex?.muscles?.length) return null;
  const main = new Set(ex.muscles);
  const assist = new Set(ex.assist || []);
  const count = side => BODY[side].filter(([m]) => main.has(m)).length;
  const sides = views === "both" ? ["front", "back"] : [count("back") > count("front") ? "back" : "front"];
  const svg = document.createElementNS(svgNS, "svg");
  let box = [0, 0, 100 * sides.length + 6 * (sides.length - 1), 200];
  if (views !== "both") {
    const ys = BODY[sides[0]].filter(([m]) => main.has(m) || assist.has(m))
      .flatMap(([, points]) => points.split(" ").filter((_, k) => k % 2).map(Number));
    const middle = (Math.min(...ys) + Math.max(...ys)) / 2;
    const top = Math.max(0, Math.min(100, middle - 50));
    box = [0, top, 100, 100];
  }
  svg.setAttribute("viewBox", box.join(" "));
  svg.setAttribute("class", "body-figure");
  svg.setAttribute("aria-hidden", "true");
  sides.forEach((side, k) => {
    const group = document.createElementNS(svgNS, "g");
    if (k) group.setAttribute("transform", "translate(" + (106 * k) + " 0)");
    for (const [muscle, points] of BODY[side]) {
      const shape = document.createElementNS(svgNS, "polygon");
      shape.setAttribute("points", points);
      shape.setAttribute("class", main.has(muscle) ? "m-main" : assist.has(muscle) ? "m-assist" : "m-base");
      group.append(shape);
    }
    svg.append(group);
  });
  return svg;
}

function card(title, className = "") {
  const el = node("section", null, {className: "card" + (className ? " " + className : "")});
  if (title) el.append(node("h2", title));
  app.append(el);
  return el;
}

function actions(parent, ...buttons) {
  const el = node("div", null, {className: "actions"});
  el.append(...buttons);
  parent.append(el);
  return el;
}

function field(label, control) {
  const el = node("label", label, {className: "field"});
  el.append(control);
  return el;
}

function more(label, ...children) {
  const box = node("details", null, {className: "more"});
  box.append(node("summary", label), ...children);
  return box;
}

// A folded panel that stays open when the screen is painted again.
function keepOpen(key, box) {
  box.open = openPanels.has(key);
  box.addEventListener("toggle", () => {
    if (box.open) openPanels.add(key);
    else openPanels.delete(key);
  });
  return box;
}

function offset(date) {
  const minutes = -date.getTimezoneOffset();
  const abs = Math.abs(minutes);
  const pad = n => String(n).padStart(2, "0");
  return (minutes < 0 ? "-" : "+") + pad(Math.floor(abs / 60)) + ":" + pad(abs % 60);
}

function stamp(date = new Date()) {
  const local = new Date(+date - date.getTimezoneOffset() * 60000).toISOString().slice(0, -1);
  return local + offset(date);
}

function dayString(date = new Date()) {
  const parts = Object.fromEntries(seoulDate.formatToParts(date).map(({type, value}) => [type, value]));
  return [parts.year, parts.month, parts.day].join("-");
}

function dayShift(day, amount) {
  const date = new Date(day + "T12:00:00Z");
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}

function prettyDay(day) {
  const date = new Date(day + "T12:00:00Z");
  return (date.getUTCMonth() + 1) + "월 " + date.getUTCDate() + "일(" + "일월화수목금토"[date.getUTCDay()] + ")";
}

// ---- 김계란's prescriptions: plan.json from the Mac (fetched fresh, kept for offline) or the copy built in ----

function validPlan(plan) {
  if (!plan || !(plan.v === 2 || ([3, 4].includes(plan.v) && plan.rev === program.rev)) ||
      !plan.rx || typeof plan.rx !== "object" || !Number.isFinite(Date.parse(plan.generated_at))) return false;
  if (plan.v !== 4) return true;
  // A malformed update must not replace the last usable offline snapshot.
  return Object.keys(program.exercises).every(id => {
    const rx = plan.rx[id];
    if (!rx || !Number.isInteger(rx.sets) || rx.sets < 1 || !Array.isArray(rx.targets) || rx.targets.length !== rx.sets) return false;
    return rx.targets.every(target => target && Number.isInteger(target.reps) && target.reps > 0 &&
      (target.kg === null || Number.isFinite(target.kg) && target.kg >= 0)) &&
      rx.targets[0].kg === rx.kg && rx.targets[0].reps === rx.reps;
  });
}

function newerPlan(a, b) {
  if (!validPlan(a)) return validPlan(b) ? b : null;
  if (!validPlan(b)) return a;
  if (program.coach_policy?.version >= 4 && a.v !== b.v) return a.v > b.v ? a : b;
  return Date.parse(b.generated_at) > Date.parse(a.generated_at) ? b : a;
}

function loadCoach() {
  let stored = null;
  try {
    stored = JSON.parse(localStorage.getItem(coachKey) || "null");
  } catch {
    stored = null;
  }
  coach = newerPlan(globalThis.GYM_PLAN || null, stored);
}

function refreshCoach() {
  if (typeof fetch !== "function") return Promise.resolve(false);
  return fetch("./plan.json?t=" + Date.now(), {cache: "no-store"})
    .then(response => response.ok ? response.json() : null)
    .then(plan => {
      if (!validPlan(plan) || newerPlan(coach, plan) !== plan || plan === coach) return false;
      coach = plan;
      try {
        localStorage.setItem(coachKey, JSON.stringify(plan));
      } catch {
        // Kept in memory for this visit; the built-in copy covers offline starts.
      }
      if (!sheet.open) render();
      return true;
    })
    .catch(() => false);
}

// ---- records ----

// A set with at least one rep is real training; a 0-rep attempt is not (shared with coach.js).
function performed(set) {
  return GymCoach.performed(set);
}

function judgedState(block, set) {
  const bodyweight = Boolean(block.bodyweight || program.exercises[block.exercise]?.bodyweight ||
    Object.hasOwn(set.planned || {}, "added_kg") || Object.hasOwn(set.done || {}, "added_kg"));
  return GymCoach.judgeIn(program.exercises[block.exercise], block, set, bodyweight);
}

function strengthDone(record) {
  return record.kind === "strength" && (record.status === "completion_only" ||
    record.blocks.some(block => block.sets?.some(performed)));
}

function isTest(record) {
  return Date.parse(record.submitted_at || record.started_at) < freshFrom;
}

function liveRecords() {
  return Object.values(state.recent).filter(r => r.status !== "void" && !isTest(r));
}

function exerciseHistory(id, exclude = null) {
  return liveRecords().filter(r => r.session_id !== exclude).sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at))
    .flatMap(r => r.blocks.filter(b => b.exercise === id && b.sets?.some(performed)).map(b => ({date: r.date, block: b})));
}

function restFor(id) { return state.rest_settings?.[id] || restSeconds; }

function toggleFavorite(block) {
  const favorites = {...(state.favorites || {})};
  if (favorites[block.exercise]) delete favorites[block.exercise];
  else favorites[block.exercise] = {exercise: block.exercise, label: block.label, bodyweight: Boolean(block.bodyweight)};
  if (commit({...state, favorites})) render();
}

// The routine after the last strength session, across weeks (gym_log.after_last does the same on the Mac).
function routineAfterLast(day) {
  const ids = program.routines.map(r => r.id);
  const last = [...(program.prior_sessions || []).map(p => ({date: p.date, at: 0, routine: p.routine})),
    ...liveRecords().filter(strengthDone).map(r => ({date: r.date, at: Date.parse(r.started_at), routine: r.routine}))]
    .filter(r => r.date <= day && ids.includes(r.routine))
    .sort((a, b) => a.date === b.date ? a.at - b.at : a.date < b.date ? -1 : 1).at(-1);
  return program.routines[last ? (ids.indexOf(last.routine) + 1) % ids.length : 0];
}

function todayCard(day) {
  const weekday = new Date(day + "T12:00:00Z").getUTCDay() || 7;
  const monday = dayShift(day, 1 - weekday);
  const override = program.week_overrides?.[monday];
  const days = override?.days ?? program.days;
  const weeklyTarget = override?.days?.length ?? program.weekly_target;
  const inWeek = r => r.date >= monday && r.date <= day;
  const prior = (program.prior_sessions || []).filter(inWeek)
    .map(p => ({date: p.date, routine: p.routine, kind: "strength", status: "completion_only", blocks: [], makeup_for: null}));
  const records = liveRecords().filter(inWeek);
  const done = [...prior, ...records.filter(strengthDone)];
  const used = new Set(done.map(r => r.routine));
  const routine = program.rotation === "continue" ? routineAfterLast(day) : program.routines.find(r => !used.has(r.id)) || program.routines[done.length % program.routines.length];
  let makeup = null;
  // A Saturday named in this week's override is a normal training day, not a Friday makeup.
  const saturday = weekday === program.makeup.on && !override?.days?.includes(weekday);
  let rest = (override?.rest_days?.includes(weekday) ?? false) || (saturday && program.makeup.enabled === false);
  if (!rest && saturday) {
    const target = dayShift(day, program.makeup.from - weekday);
    if (days.includes(program.makeup.from) && done.length < weeklyTarget &&
      !done.some(r => r.date === target) && !records.some(r => r.makeup_for === target)) makeup = target;
    rest = !makeup;
  }
  return {routine, makeup, rest, planned: days.includes(weekday), count: done.length, weeklyTarget};
}

function routineLabel(id) {
  return program.routines.find(routine => routine.id === id)?.label || id;
}

// ---- targets: 김계란's prescription (Mac) → sessions this phone recorded since → this session ----

const {lowerReps, loadOf, firstRx, WHY: whyText} = GymCoach;
const upWhy = new Set(["up_kg", "up_reps", "up_sets", "rep_bridge", "actual", "in_range", "next_move", "new_move", "rung_up"]);
const downWhy = new Set(["lighter", "deload", "fewer_reps", "fewer_sets", "weekly", "backoff", "undo_raise", "plateau", "form_lower", "prev_move", "rung_down"]);

function programWeek(day) {
  if (!program.start || day < program.start) return 0;
  return Math.floor(Math.round((Date.parse(day) - Date.parse(program.start)) / 86400000) / 7) + 1;
}

function fullBackupAvailable() {
  const loads = state.backup_program_rev === program.rev ? state.backup_baseline : null;
  const covered = coach?.v === 4 ? state.backup_plan_generated_at : state.backup_at;
  return Boolean(loads && Object.keys(program.exercises).every(id => Object.hasOwn(loads, id)) &&
    !state.backup_conflicts && Date.parse(covered) >= Date.parse(coach?.generated_at));
}

function prescription(id, day, excluded) {
  const ex = program.exercises[id];
  const local = liveRecords().filter(r => r.session_id !== excluded);
  const modern = coach?.v === 3 || coach?.v === 4;
  const loads = state.backup_program_rev === program.rev ? state.backup_baseline : null;
  const snapshot = modern && fullBackupAvailable();
  const baseline = snapshot ? {...program, exercises: Object.fromEntries(Object.entries(program.exercises).map(
    ([key, item]) => [key, {...item, kg: loads[key] ?? null}]))} : program;
  let rx;
  if (snapshot || !coach) {
    rx = GymCoach.replay(baseline, local, null, day)[id] || firstRx(ex);
  } else if (modern) {
    const cutoff = Date.parse(coach.generated_at);
    // A snapshot cannot tell us whether it already contains an earlier workout or revision.
    // With v4, use the latest revision of sessions started AND submitted after the cutoff.
    // Older/late sessions remain saved locally and are resolved by importing the full backup.
    const fresh = local.filter(r => Date.parse(r.submitted_at || r.started_at) > cutoff &&
      (coach.v === 4 ? Date.parse(r.started_at) > cutoff : r.rev === 1));
    const seed = Object.fromEntries(Object.entries(coach.rx).filter(([key]) => baseline.exercises[key]).map(([key, item]) => [key,
      {...firstRx(baseline.exercises[key]), ...item, why: "same"}]));
    rx = GymCoach.replay(baseline, fresh, seed, day)[id] || firstRx(ex);
  } else {
    const seed = coach?.rx || null;
    const since = seed?.[id]?.since ? Date.parse(seed[id].since) : -Infinity;
    rx = GymCoach.replay(baseline, local.filter(r => Date.parse(r.started_at) > since), seed, day)[id] || firstRx(ex);
  }
  return GymCoach.cap(rx, modern ? coach.week : null, id, day);
}

function sourceOf(why) {
  return why === "start" ? "program" : why === "actual" ? "history" : upWhy.has(why) ? "progress" : downWhy.has(why) ? "coach" : "history";
}

// What the Slack morning message also shows (gym_log.py target()).
function progressTarget(id, day, excluded) {
  const ex = program.exercises[id];
  const rx = prescription(id, day, excluded);
  const kg = rx.kg ?? null;
  return {kg, reps: rx.reps, sets: rx.sets, range: ex.reps, why: rx.why, prev: rx.prev,
    ...(Array.isArray(rx.targets) ? {targets: rx.targets} : {}), source: sourceOf(rx.why)};
}

// A ladder slot opens on its current variant (computed from the records); other slots on their first option.
function defaultOption(options, day, sessionId = null) {
  return GymCoach.pick(options, id => program.exercises[id]?.ladder && prescription(id, day, sessionId).current);
}

function setTargets(target) {
  return Array.from({length: target.sets}, (_, index) => target.targets?.[index] || {kg: target.kg, reps: target.reps});
}

function mixedTargets(target) {
  return setTargets(target).some(set => set.kg !== target.kg || set.reps !== target.reps);
}

function doseText(target, bodyweight) {
  if (!mixedTargets(target)) return target.sets + "×" + target.reps + " · " + weightText(target.kg, bodyweight);
  // Keep the order explicit, even when several non-adjacent sets share the same prescription.
  return setTargets(target).map((set, index) => (index + 1) + "세트 " + weightText(set.kg, bodyweight) + " × " + set.reps + "회").join("\n");
}

// Before its first record an exercise has no load on purpose: say what to do instead of "not set".
function plannedDose(ex, target) {
  return ex.first_day && !ex.bodyweight && target.kg === null ? target.sets + "×" + target.reps + " · 첫날 무게 찾기" :
    doseText(target, Boolean(ex.bodyweight));
}

function changeText(target, bodyweight) {
  const prev = target.prev;
  if (!prev) return "";
  if (mixedTargets(target) || mixedTargets(prev)) {
    return doseText(prev, bodyweight).replaceAll("\n", " / ") + " → " + doseText(target, bodyweight).replaceAll("\n", " / ");
  }
  const parts = [];
  if (prev.kg !== target.kg) parts.push(weightText(prev.kg, bodyweight) + "→" + weightText(target.kg, bodyweight));
  if (prev.reps !== target.reps) parts.push(prev.reps + "→" + target.reps + "회");
  if (prev.sets !== target.sets) parts.push(prev.sets + "→" + target.sets + "세트");
  return parts.join(", ");
}

function makeBlock(options, selected, day, sessionId) {
  const ex = program.exercises[selected];
  const goal = progressTarget(selected, day, sessionId);
  return {
    exercise: selected, label: ex.label, options, bodyweight: Boolean(ex.bodyweight),
    ...(program.coach_policy?.version >= 4 ? {fixed_targets: true, coach_note: whyText[goal.why]} : {}),
    sets: setTargets(goal).map((set, index) => ({n: index + 1,
      planned: plannedFrom({...set, range: typeof ex.reps === "string" && !(ex.strategy && set.reps > Number(ex.reps.split("-")[1])) ? ex.reps : undefined, source: goal.source}, Boolean(ex.bodyweight)),
      state: "skipped", done: null}))
  };
}

// A set's goal was fixed when the block was made; a load still missing then (no plan yet) is filled from the plan now.
// Machine lifts: once the first set used another load, that load is the goal of the whole exercise today.
function dayGoal(block, item, target) {
  const plan = {kg: item.planned.kg, reps: lowerReps(item.planned.reps)};
  const goal = GymCoach.goalOf(program.exercises[block.exercise], block, item);
  return plan.kg === null || goal.kg === plan.kg ? target : {...target, ...goal, source: "session"};
}

function targetFor(block, j, record) {
  const item = block.sets[j];
  const planned = item.planned;
  const own = block.bodyweight ? planned.added_kg ?? null : planned.kg ?? null;
  const fixed = block.fixed_targets && (block.bodyweight || item.done);
  const fresh = own === null && !fixed && program.exercises[block.exercise] ? progressTarget(block.exercise, record.date, record.session_id) : null;
  const target = own !== null || fixed ? {kg: own, reps: lowerReps(planned.reps), source: planned.kg_source || (own === null ? null : "program")} :
    {kg: fresh ? (setTargets(fresh)[j] || fresh).kg : null, reps: lowerReps(planned.reps), source: fresh?.source ?? null};
  const range = planned.range || (typeof planned.reps === "string" ? planned.reps : null);
  if (range) target.range = range;
  // The v4 prescription already specifies the weight for each working set. Earlier actuals
  // remain available in the editor and log; only genuinely unknown weights use an earlier set.
  if (block.fixed_targets && !itemCanReuseLoad(block, j)) return dayGoal(block, item, target);
  for (let k = j - 1; k >= 0; k--) {
    const kg = loadOf(block.sets[k].done, block.bodyweight);
    if (kg !== null && block.sets[k].role !== "warmup" && program.exercises[block.exercise]?.strategy === "double") {
      // First-day search: the previous set decides whether the next one goes a step up or down.
      const next = GymCoach.calibrate(program.exercises[block.exercise], block.sets[k].done, block.sets[k].reason === "form");
      if (next !== null) return {...target, kg: next, source: "session", search: Math.sign(next - kg)};
    }
    if (kg !== null && block.sets[k].role !== "warmup") return {...target, kg, source: "session",
      reason: block.sets[k].reason === "equipment" && kg !== target.kg ? "equipment" : undefined};
  }
  return target;
}

function itemCanReuseLoad(block, index) {
  const item = block.sets[index];
  return !item.done && !block.bodyweight && item.planned.kg === null;
}

function plannedFrom(target, bodyweight) {
  const planned = {kg: bodyweight ? null : target.kg, reps: target.reps};
  if (bodyweight && target.kg !== null) planned.added_kg = target.kg;
  if (target.range) planned.range = target.range;
  if (target.source && target.kg !== null) planned.kg_source = target.source;
  return planned;
}

function weightText(kg, bodyweight) {
  return bodyweight ? (kg == null || kg === 0 ? "맨몸" : "맨몸 +" + kg + "kg") : (kg == null ? "무게 미정" : kg + "kg");
}

function setText(value, bodyweight) {
  return weightText(bodyweight ? value.added_kg : value.kg, bodyweight) + " × " + String(value.reps).replace("-", "–") + "회";
}

function needsInput(block, target) {
  return !block.bodyweight && target.kg === null;
}

const sourceText = {program: "김계란 시작 무게", history: "김계란 처방", progress: "김계란 처방 · 올림", coach: "김계란 처방 · 조정", session: "앞 세트와 같게"};

function rangeText(range) {
  return range ? range.replace("-", "–") + "회 범위" : "";
}

// ---- rest timer: absolute end time, so background and reload resume correctly ----

function clock(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return Math.floor(total / 60) + ":" + String(total % 60).padStart(2, "0");
}

function restPhase(rest = state.draft?.rest) {
  if (!rest) return "idle";
  return Date.now() < rest.ends ? "running" : "over";
}

function unlockAudio() {
  try {
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!audio && Context) audio = new Context();
    if (audio?.state === "suspended") audio.resume();
  } catch {
    audio = null;
  }
}

function chime() {
  navigator.vibrate?.([200, 100, 200]);
  try {
    if (!audio) return;
    const tone = audio.createOscillator();
    const gain = audio.createGain();
    tone.frequency.value = 880;
    gain.gain.setValueAtTime(0.2, audio.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.6);
    tone.connect(gain).connect(audio.destination);
    tone.start();
    tone.stop(audio.currentTime + 0.6);
  } catch {
    // Sound is a convenience; the on-screen state is authoritative.
  }
}

function setRest(seconds) {
  unlockAudio();
  if (editDraft(draft => { draft.rest = seconds ? {ends: Date.now() + seconds * 1000, seconds} : null; }, false)) {
    paintRest();
  }
}

function renderRest() {
  const section = card(null, "rest");
  section.setAttribute("aria-label", "휴식 타이머");
  restView = {section, phase: null, time: null, status: null, ended: null};
  paintRest();
}

function paintRest() {
  if (!restView || !state.draft) return;
  const rest = state.draft.rest;
  const phase = restPhase(rest);
  const now = Date.now();
  if (phase !== restView.phase) {
    if (restView.phase === "running" && phase === "over" && !document.hidden && now - rest.ends < 3000 &&
      restView.ended !== rest.ends) {
      restView.ended = rest.ends;
      chime();
    }
    restView.phase = phase;
    const {section} = restView;
    restView.time = node("p", "", {className: "rest-time", role: "timer"});
    restView.status = node("p", "", {className: "muted rest-status"});
    section.replaceChildren(restView.time, restView.status);
    const full = "다시 " + clock((rest?.seconds || restSeconds) * 1000);
    if (phase === "idle") actions(section, button("휴식 " + clock(restSeconds * 1000) + " 시작", () => setRest(restSeconds), "primary"));
    else if (phase === "running") actions(section, button("+30초", () => {
      if (editDraft(draft => { draft.rest.ends += 30000; draft.rest.seconds += 30; }, false)) paintRest();
    }), button("정지", () => setRest(0)), button(full, () => setRest(rest.seconds), "primary"));
    else actions(section, button(full, () => setRest(restSeconds), "primary"), button("닫기", () => setRest(0)));
    section.dataset.phase = phase;
  }
  if (phase === "idle") {
    restView.time.textContent = "휴식 " + clock(restSeconds * 1000);
    restView.status.textContent = "세트를 체크하면 바로 시작돼요.";
  } else if (phase === "running") {
    restView.time.textContent = clock(rest.ends - now);
    restView.status.textContent = "쉬는 중 · 앱을 열어 두면 끝날 때 알려요.";
  } else {
    restView.time.textContent = "휴식 끝";
    restView.status.textContent = clock(now - rest.ends) + " 지났어요 · 다음 세트 시작!";
  }
}

// ---- session ----

function start(kind) {
  const date = new Date();
  const day = dayString(date);
  const current = todayCard(day);
  if (state.draft || current.rest || (kind === "run" && current.makeup)) return render();
  // Re-evaluate at the actual start in case the page crossed midnight.
  const isRun = kind === "run";
  const sessionId = crypto.randomUUID();
  const record = {
    schema, session_id: sessionId, rev: 1,
    status: kind === "check" ? "completion_only" : "completed",
    kind: isRun ? "run" : "strength", date: day, started_at: stamp(date),
    routine: isRun ? null : current.routine.id, program_rev: program.rev,
    makeup_for: isRun ? null : current.makeup, note: "",
    ...(kind === "strength" && coach?.week && day >= coach.week.start && day <= coach.week.end ? {coach_week: true} : {}),
    blocks: kind === "strength" ? current.routine.blocks.map(options => makeBlock(options, defaultOption(options, day, sessionId), day, sessionId)) : [],
    device: {app: "sokan-gym-web", app_rev: appRev, tz: offset(date)}
  };
  const draft = {record, rest: null, run: {enabled: isRun, minutes: isRun ? program.run_minutes.standalone : program.run_minutes.attached[0], km: "", pace: ""}};
  if (!commit({...state, draft})) return;
  restingDraft = false;
  activeDraftOnDay = day;
  render();
  if (kind === "check") finishSheet();
}

function editDraft(change, repaint = true) {
  const draft = structuredClone(state.draft);
  change(draft);
  if (!commit({...state, draft})) return false;
  if (repaint) render();
  return true;
}

function clearUndo() {
  clearTimeout(undoTimer);
  notice.hidden = true;
  notice.replaceChildren();
}

function flash(message) {
  clearUndo();
  notice.textContent = message;
  notice.hidden = false;
  undoTimer = setTimeout(clearUndo, 5000);
}

// result: null clears the set; otherwise {done, target}. Whichever button saved it, success or
// failure is judged from the numbers against the planned set (GymCoach.judge, 2026-12-14).
function setResult(blockIndex, setIndex, result) {
  let judged = null;
  const previous = state.draft.record.blocks[blockIndex].sets[setIndex];
  const previousRest = state.draft.rest ?? null;
  if (result) unlockAudio();
  if (!editDraft(draft => {
    const block = draft.record.blocks[blockIndex];
    const item = block.sets[setIndex];
    (draft.record.events ||= []).push({at: stamp(new Date()), exercise: block.exercise, label: block.label,
      set: item.n, action: result ? (result.state || "done") : "cleared", ...(result ? {done: result.done} : {})});
    if (!result) {
      delete item.reason;
      item.state = "skipped";
      item.done = null;
      return;
    }
    item.done = result.done;
    if (result.reason) item.reason = result.reason;
    else delete item.reason;
    if (result.role) item.role = result.role;
    else if (Object.hasOwn(result, "role")) delete item.role;
    if (item.planned.kg === null && !block.bodyweight && result.target.source !== "session" && result.target.kg !== null) {
      item.planned = plannedFrom(result.target, block.bodyweight);
    }
    // The first set's load can change the goal of the others, so every recorded set is judged again.
    for (const set of block.sets) if (set.done) set.state = judgedState(block, set);
    judged = item.state;
    const seconds = restFor(block.exercise);
    draft.rest = {ends: Date.now() + seconds * 1000, seconds};
  })) return false;
  flash(!result ? "체크를 풀었어요" : judged === "failed" ?
    (result.done.reps === 0 ? "0회로 저장 · 휴식 시작" : result.done.reps + "회만 함으로 저장 · 휴식 시작") :
    "세트 완료 · 휴식 시작");
  notice.append(button("되돌리기", () => {
    if (editDraft(draft => {
      draft.record.blocks[blockIndex].sets[setIndex] = previous;
      draft.rest = previousRest;
      (draft.record.events ||= []).push({at: stamp(new Date()), exercise: draft.record.blocks[blockIndex].exercise,
        label: draft.record.blocks[blockIndex].label, set: previous.n, action: "undo"});
    })) clearUndo();
  }));
  return true;
}

function openSheet(title) {
  sheet.replaceChildren(node("h2", title, {id: "sheet-title"}));
  if (!sheet.open) sheet.showModal();
}

function numberInput(value, step, max) {
  return node("input", null, {type: "number", min: "0", max: String(max), step, value: value ?? "", inputMode: step === "1" ? "numeric" : "decimal"});
}

function stepper(label, input, seed = 0) {
  const step = direction => {
    if (input.value === "") input.value = seed;
    if (direction > 0) input.stepUp();
    else if (input.valueAsNumber > 0) input.stepDown();
  };
  input.setAttribute("aria-label", label);
  const group = node("div", null, {className: "steppers"});
  group.append(button("−", () => step(-1), "", label + " 줄이기"), input,
    button("+", () => step(1), "", label + " 늘리기"));
  const wrap = node("div", label, {className: "field"});
  wrap.append(group);
  return wrap;
}

const reasons = {equipment: "기구·중량 사용 불가", time: "시간 부족", fatigue: "피로", discomfort: "불편함", form: "자세·가동범위 부족", other: "기타"};
const discomfortOptions = {no: "없음", yes: "있음"};

function optionalSelect(options, value) {
  const select = node("select", null);
  for (const [key, label] of Object.entries({"": "선택 안 함", ...options})) {
    select.append(node("option", label, {value: key, selected: (value ?? "") === key}));
  }
  return select;
}

function optionalDetails(label) {
  const details = node("details", null, {className: "secondary"});
  details.append(node("summary", label));
  return details;
}

function setEditor(i, j, mode = "done") {
  const block = state.draft.record.blocks[i];
  const item = block.sets[j];
  const target = targetFor(block, j, state.draft.record);
  const failing = mode === "fail";
  const current = item.done;
  const kgSeed = item.done ? loadOf(item.done, block.bodyweight) : target.kg;
  const kg = numberInput(kgSeed, "any", 1000000);
  // Fractional loads can be typed. The +/- controls move by 0.5 kg (bodyweight additions by 1.25).
  kg.step = block.bodyweight ? "1.25" : "0.5";
  const reps = numberInput(current ? current.reps : failing ? "" : target.reps, "1", 10000);
  openSheet(block.label + " · " + item.n + "세트" + (failing ? " · 목표만큼 못 했어요" : ""));
  const goal = "목표 " + weightText(target.kg, block.bodyweight) + " × " + target.reps + "회" +
    (target.range ? " · " + rangeText(target.range) : "");
  sheet.append(node("p", goal, {className: "muted"}));
  if (needsInput(block, target) && !failing) {
    sheet.append(node("p", "든 무게를 넣어 주세요. 다음 세트부터는 체크 한 번이면 돼요.", {className: "hint"}));
  }
  const output = node("output", null);
  sheet.append(stepper(block.bodyweight ? "추가 무게 kg (선택)" : "무게 kg", kg, target.kg ?? 0),
    stepper(failing ? "실제로 한 횟수" : "횟수", reps, failing ? Math.max(target.reps - 1, 0) : target.reps));
  if (failing) {
    sheet.append(node("p", "실제로 한 횟수를 넣어요. 한 번도 못 들었으면 0회.", {className: "muted"}));
    sheet.append(node("p", "어느 버튼으로 저장하든 목표 무게·횟수 이상이면 성공, 못 미치면 실패로 자동 처리돼요.", {className: "muted"}));
    actions(sheet, button("0회 (한 번도 못 함)", () => { reps.value = "0"; }));
  }
  const context = optionalDetails("기록 맥락 (선택)");
  const rir = numberInput(item.done?.rir, "1", 10);
  const reason = optionalSelect(reasons, item.reason);
  const role = optionalSelect({work: "본세트", warmup: "워밍업"}, item.role);
  context.append(field("여유 반복수 (0~10)", rir), field("대체·미수행 사유", reason), field("세트 구분", role));
  context.append(button("미수행 사유만 저장", () => {
    if (!editDraft(draft => {
      const set = draft.record.blocks[i].sets[j];
      set.state = "skipped";
      set.done = null;
      if (reason.value) set.reason = reason.value;
      else delete set.reason;
      if (role.value) set.role = role.value;
      else delete set.role;
      (draft.record.events ||= []).push({at: stamp(new Date()), exercise: block.exercise, label: block.label,
        set: set.n, action: "cleared"});
    })) return;
    sheet.close();
  }, "quiet"));
  sheet.append(context, output);
  actions(sheet, button(failing ? (item.extra ? "기록 저장" : "실패로 저장") : "저장", () => {
    const kgValue = kg.value === "" && !kg.validity.badInput ? null : kg.valueAsNumber;
    const count = reps.valueAsNumber;
    if (!reps.checkValidity() || reps.value === "" || !Number.isInteger(count) || count < 0 || (kgValue !== null &&
      (!Number.isFinite(kgValue) || kgValue < 0 || kgValue > 1000000))) {
      output.textContent = "무게는 0 이상, 횟수는 0 이상의 정수로 넣어 주세요.";
      return;
    }
    if (!rir.checkValidity()) {
      output.textContent = "여유 반복수는 0~10 정수로 넣어 주세요.";
      return;
    }
    const done = {kg: block.bodyweight ? null : kgValue, reps: count};
    if (rir.value !== "") done.rir = rir.valueAsNumber;
    if (block.bodyweight && kgValue !== null) done.added_kg = kgValue;
    const result = {state: count === 0 || (failing && (!item.extra || count < target.reps)) ? "failed" : "done", done, target, reason: reason.value, role: role.value};
    if (setResult(i, j, result)) sheet.close();
  }, "primary"), button("닫기", () => sheet.close()));
}

function renderBlock(block, i) {
  const section = card(null, "exercise");
  const ex = program.exercises[block.exercise];
  const head = node("div", null, {className: "exercise-head"});
  const title = node("div", null);
  title.append(node("h2", block.label));
  if (ex?.muscles?.length) {
    const main = muscleList(ex.muscles);
    const helpers = muscleList(ex.assist).filter(name => !main.includes(name));
    title.append(node("p", "주로 " + main.join(" · ") + (helpers.length ? "\n함께 " + helpers.join(" · ") : ""), {className: "muscles"}));
  }
  const record = state.draft.record;
  // Never done on this phone and still at the program's own start: there is no "last time" to refer to.
  const firstDay = Boolean(ex?.first_day) && !exerciseHistory(block.exercise, record.session_id).length &&
    (block.bodyweight ? lowerReps(block.sets[0].planned.reps) === ex.target_reps : block.sets[0].planned.kg === null);
  const plain = [whyText.same, whyText.start];
  if (block.fixed_targets) {
    if (!firstDay || !plain.includes(block.coach_note)) {
      title.append(node("p", "김계란: " + (block.coach_note || "운동 시작 때 정한 세트별 목표"), {className: "coach-note"}));
    }
  } else if (ex) {
    const goal = progressTarget(block.exercise, record.date, record.session_id);
    const change = changeText(goal, block.bodyweight);
    title.append(node("p", "김계란: " + whyText[goal.why] + (change ? " (" + change + ")" : ""), {className: "coach-note"}));
  }
  if (ex?.cue) title.append(node("p", ex.cue, {className: "cue"}));
  if (firstDay) title.append(node("p", ex.first_day, {className: "hint"}));
  head.append(title);
  const figure = bodyFigure(ex, "both");
  if (figure) head.append(figure);
  section.append(head);
  const history = exerciseHistory(block.exercise, record.session_id);
  if (history.length) {
    const previous = history[0];
    const entries = previous.block.sets.filter(s => s.done).map(s => setText(s.done, block.bodyweight) + (judgedState(previous.block, s) === "failed" ? " (실패)" : ""));
    section.append(node("p", "지난번 " + previous.date + " · " + entries.join(" / "), {className: "muted"}));
  }
  const controls = node("div", null, {className: "actions"});
  controls.append(button(state.favorites?.[block.exercise] ? "★ 즐겨찾기 해제" : "☆ 즐겨찾기", () => toggleFavorite(block)));
  const restSelect = node("select", null);
  for (const seconds of [30, 60, 90, 120, 150, 180, 240, 300]) {
    restSelect.append(node("option", "휴식 " + clock(seconds * 1000), {value: String(seconds), selected: restFor(block.exercise) === seconds}));
  }
  restSelect.setAttribute("aria-label", block.label + " 휴식 시간");
  restSelect.addEventListener("change", () => {
    const seconds = Number(restSelect.value);
    if ([30, 60, 90, 120, 150, 180, 240, 300].includes(seconds)) commit({...state, rest_settings: {...(state.rest_settings || {}), [block.exercise]: seconds}});
  });
  controls.append(restSelect);
  section.append(controls);
  const exerciseNote = node("textarea", null, {value: state.exercise_notes?.[block.exercise] || "", rows: 2, maxLength: 1000,
    placeholder: "예: 손잡이 3칸, 어깨에 힘 빼기"});
  exerciseNote.setAttribute("aria-label", block.label + " 특이사항");
  exerciseNote.addEventListener("input", () => {
    const notes = {...(state.exercise_notes || {})};
    if (exerciseNote.value) notes[block.exercise] = exerciseNote.value;
    else delete notes[block.exercise];
    commit({...state, exercise_notes: notes});
  });
  section.append(field("종목 특이사항 · 자동 저장", exerciseNote));
  const context = optionalDetails("오늘 이 종목의 상태 (선택)");
  const rir = numberInput(block.rir, "1", 10);
  const discomfort = optionalSelect(discomfortOptions, block.discomfort);
  const note = node("textarea", null, {value: block.note || ""});
  context.append(field("세트별 입력이 없을 때 여유 반복수", rir), field("동작 중 불편함", discomfort),
    field("오늘 이 종목의 메모", note));
  for (const [key, input] of Object.entries({rir, discomfort, note})) {
    input.addEventListener("change", () => {
      if (!input.checkValidity()) return;
      editDraft(draft => {
        const target = draft.record.blocks[i];
        if (!input.value) delete target[key];
        else target[key] = key === "rir" ? input.valueAsNumber : input.value;
      }, false);
    });
  }
  section.append(context);
  if (block.added) section.append(button("추가한 운동 삭제", () => {
    if (block.sets.some(s => s.done) && !confirm("이 운동에 기록한 세트도 함께 삭제할까요?")) return;
    clearUndo();
    editDraft(draft => { draft.record.blocks.splice(i, 1); });
  }, "quiet"));
  const options = block.options.filter(id => id === block.exercise || program.exercises[id]);
  if (options.length > 1) {
    const select = node("select", null);
    for (const id of options) select.append(node("option", program.exercises[id]?.label || block.label, {value: id, selected: id === block.exercise}));
    select.addEventListener("change", () => {
      if (block.sets.some(set => set.done) && !confirm("종목을 바꾸면 이 종목에 체크한 세트가 지워져요.")) {
        select.value = block.exercise;
        return;
      }
      clearUndo();
      if (!editDraft(draft => {
        draft.record.blocks[i] = makeBlock(block.options, select.value, record.date, record.session_id);
      })) select.value = block.exercise;
    });
    section.append(field("종목 바꾸기", select));
  }
  block.sets.forEach((item, j) => {
    const status = judgedState(block, item);
    const target = status === "skipped" ? targetFor(block, j, record) :
      dayGoal(block, item, {kg: block.bodyweight ? item.planned.added_kg ?? null : item.planned.kg, reps: lowerReps(item.planned.reps),
        range: item.planned.range, source: item.planned.kg_source});
    const row = node("div", null, {className: "set"});
    row.dataset.state = status;
    const goal = needsInput(block, target) ? target.reps + "회 · 무게 미정" : weightText(target.kg, block.bodyweight) + " × " + target.reps;
    let main;
    let hint;
    if (status === "done") {
      main = item.n + "세트 · " + setText(item.done, block.bodyweight);
      hint = "완료 · 목표 " + goal;
    } else if (status === "failed") {
      main = item.n + "세트 · " + (item.done.reps === 0 ? "0회 · " : "실패 · ") + setText(item.done, block.bodyweight);
      hint = "목표 " + goal;
    } else if (needsInput(block, target)) {
      main = item.n + "세트 · 무게 미정 × " + target.reps;
      hint = "눌러서 든 무게를 넣어 주세요" + (target.range ? " · " + rangeText(target.range) : "");
    } else {
      main = item.n + "세트 · " + goal;
      hint = (target.search ? "앞 세트가 " + (target.search > 0 ? "가벼워서 한 칸 올림" : "무거워서 한 칸 내림") :
        target.source ? sourceText[target.source] : "맨몸") + (target.range ? " · " + rangeText(target.range) : "");
    }
    if (item.extra) main = "추가 " + main;
    const details = button(main, () => setEditor(i, j, status === "failed" ? "fail" : "done"), "set-main");
    details.append(node("small", hint));
    const recorded = status !== "skipped";
    const check = button(status === "done" ? "✓" : recorded ? "↺" : "", () => {
      if (recorded) setResult(i, j, null);
      else if (needsInput(block, target)) setEditor(i, j, "done");
      else {
        const done = {kg: block.bodyweight ? null : target.kg, reps: target.reps};
        if (block.bodyweight && target.kg !== null) done.added_kg = target.kg;
        setResult(i, j, {state: "done", done, target, reason: target.reason});
      }
    }, "check");
    check.setAttribute("aria-label", block.label + " " + item.n + "세트 " + (recorded ? "해제" : "체크"));
    check.setAttribute("aria-pressed", String(status === "done"));
    const fail = button(status === "failed" ? "✕" : "실패", () => setEditor(i, j, "fail"), "fail");
    fail.setAttribute("aria-label", block.label + " " + item.n + "세트 실패");
    row.append(details, check, fail);
    section.append(row);
  });
  section.append(button("+ 추가 세트", () => {
    clearUndo();
    editDraft(draft => {
      const b = draft.record.blocks[i];
      const target = targetFor(b, b.sets.length - 1, draft.record);
      b.sets.push({n: b.sets.length + 1, planned: plannedFrom(target, b.bodyweight), state: "skipped", done: null, extra: true});
    });
  }));
  if (block.sets.at(-1)?.extra) section.append(button("마지막 추가 세트 삭제", () => {
    const last = block.sets.at(-1);
    if (last.state !== "skipped" && !confirm("기록한 추가 세트를 삭제할까요?")) return;
    clearUndo();
    editDraft(draft => { draft.record.blocks[i].sets.pop(); });
  }));
}

function addExerciseSheet() {
  const record = state.draft.record;
  openSheet("운동 추가");
  const select = node("select", null);
  select.append(node("option", "운동을 선택해 주세요", {value: ""}));
  const used = new Set(record.blocks.map(b => b.exercise));
  for (const favorite of Object.values(state.favorites || {})) {
    if (!used.has(favorite.exercise)) select.append(node("option", "★ " + favorite.label, {value: favorite.exercise}));
  }
  for (const custom of Object.values(state.custom_exercises || {})) {
    if (!used.has(custom.exercise) && !state.favorites?.[custom.exercise]) select.append(node("option", custom.label, {value: custom.exercise}));
  }
  for (const [id, ex] of Object.entries(program.exercises).sort((a, b) => a[1].label.localeCompare(b[1].label, "ko"))) {
    if (!used.has(id) && !state.favorites?.[id]) select.append(node("option", ex.label, {value: id}));
  }
  select.append(node("option", "직접 입력", {value: "custom"}));
  const name = node("input", null, {type: "text", maxLength: 60, placeholder: "예: 케이블 로우"});
  const output = node("output", null);
  sheet.append(field("운동 선택", select), field("직접 입력할 운동 이름", name), output);
  actions(sheet, button("운동 추가하기", () => {
    const id = select.value;
    const label = name.value.trim();
    if (!id || (id === "custom" && !label)) {
      output.textContent = "운동을 선택하거나 직접 입력할 이름을 적어 주세요.";
      return;
    }
    if (id !== "custom" && ((!program.exercises[id] && !state.favorites?.[id] && !state.custom_exercises?.[id]) || used.has(id))) return;
    const saved = state.favorites?.[id] || state.custom_exercises?.[id];
    const block = id === "custom" ? {
      exercise: "custom_" + crypto.randomUUID().replaceAll("-", ""), label, options: [], bodyweight: false,
      sets: [{n: 1, planned: {kg: null, reps: 10}, state: "skipped", done: null}]
    } : program.exercises[id] ? makeBlock([id], id, record.date, record.session_id) : {
      exercise: id, label: saved.label, options: [], bodyweight: saved.bodyweight,
      sets: [{n: 1, planned: {kg: null, reps: 10}, state: "skipped", done: null}]
    };
    if (id !== "custom" && !program.exercises[id]) {
      const last = exerciseHistory(id, record.session_id)[0]?.block.sets.filter(performed).at(-1)?.done;
      if (last) block.sets[0].planned = plannedFrom({kg: loadOf(last, block.bodyweight), reps: last.reps, source: "history"}, block.bodyweight);
    }
    block.added = true;
    clearUndo();
    const draft = structuredClone(state.draft);
    draft.record.blocks.push(block);
    const customExercises = {...(state.custom_exercises || {})};
    if (!program.exercises[block.exercise]) customExercises[block.exercise] = {exercise: block.exercise, label: block.label, bodyweight: block.bodyweight};
    if (commit({...state, draft, custom_exercises: customExercises})) { sheet.close(); render(); }
  }, "primary"), button("닫기", () => sheet.close()));
}

// Pace is typed as m:ss (or m.ss on the numeric keypad) per km.
function parsePace(text) {
  const value = String(text ?? "").trim();
  if (!value) return null;
  const match = /^(\d{1,2})[:.](\d{2})$/.exec(value);
  if (!match || Number(match[2]) > 59) return NaN;
  const seconds = Number(match[1]) * 60 + Number(match[2]);
  return seconds >= 120 && seconds <= 1200 ? seconds : NaN;
}

function paceText(seconds) {
  return seconds ? Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0") : "";
}

function renderRun(draft) {
  const section = card("러닝");
  const standaloneRun = draft.record.kind === "run";
  if (!standaloneRun) {
    const toggle = node("input", null, {type: "checkbox", checked: draft.run.enabled});
    toggle.addEventListener("change", () => {
      clearUndo();
      if (!editDraft(copy => { copy.run.enabled = toggle.checked; })) toggle.checked = draft.run.enabled;
    });
    section.append(field("러닝도 했어요", toggle));
  }
  if (!draft.run.enabled) return;
  const minutes = node("select", null);
  const choices = standaloneRun ? [program.run_minutes.standalone] : program.run_minutes.attached;
  for (const n of new Set([...choices, draft.run.minutes])) {
    minutes.append(node("option", n + "분", {value: String(n), selected: n === draft.run.minutes}));
  }
  minutes.addEventListener("change", () => {
    clearUndo();
    if (!editDraft(copy => { copy.run.minutes = Number(minutes.value); })) minutes.value = String(draft.run.minutes);
  });
  const distance = numberInput(draft.run.km, "any", 1000000);
  distance.addEventListener("input", () => {
    clearUndo();
    const value = distance.value;
    editDraft(copy => { copy.run.km = value; }, false);
  });
  const pace = node("input", null, {type: "text", value: draft.run.pace ?? "", placeholder: "5:30", inputMode: "decimal",
    autocomplete: "off", maxLength: 5});
  const paceHint = node("small", "", {className: "muted"});
  const checkPace = () => {
    paceHint.textContent = Number.isNaN(parsePace(pace.value)) ? "5:30처럼 분:초로 넣어 주세요 (2:00~20:00/km)" : "";
  };
  pace.addEventListener("input", () => {
    clearUndo();
    const value = pace.value;
    editDraft(copy => { copy.run.pace = value; }, false);
    checkPace();
  });
  checkPace();
  const paceField = field("페이스 분:초/km (선택)", pace);
  paceField.append(paceHint);
  section.append(field("시간", minutes), field("거리 km (선택)", distance), paceField);
}

// ---- sending to the Mac: the shortcut saves one file to iCloud; the Mac collects it ----

function entryId(record) {
  return record.session_id + "-r" + record.rev;
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map(k => [k, canonical(value[k])]));
  return value;
}

function fileName(record) {
  return record.date + "T" + seoulTime.format(new Date(record.started_at)).replace(":", "") + "_" + entryId(record) + ".json";
}

function queueRecord(record) {
  const entry = {record, filename: fileName(record), json: JSON.stringify(record)};
  const outbox = {...state.outbox, [entryId(record)]: entry};
  const recent = {...state.recent, [record.session_id]: record};
  if (!commit({...state, draft: null, outbox, recent})) return null;
  clearUndo();
  restingDraft = false;
  sheet.close();
  render();
  return entry;
}

function handoff(entry, mode) {
  const envelope = entry.filename + "\n" + entry.json;
  if (mode === "download") {
    const url = URL.createObjectURL(new Blob([entry.json], {type: "application/json"}));
    const link = node("a", null, {href: url, download: entry.filename});
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    flash("파일로 저장했어요. 파일 앱 › iCloud Drive › 단축어 › SOKAN-gym 폴더로 옮기면 Mac이 가져가요.");
  } else if (mode === "copy") {
    if (!navigator.clipboard) {
      flash("이 브라우저는 복사를 못 해요. ‘파일로 저장’을 써 주세요.");
      return;
    }
    navigator.clipboard.writeText(envelope).then(
      () => { location.href = shortcut + "&input=clipboard"; },
      () => flash("복사하지 못했어요. ‘파일로 저장’을 써 주세요.")
    );
  } else {
    location.href = shortcut + "&input=text&text=" + encodeURIComponent(envelope);
  }
}

function sendMenu(send) {
  return more("다른 방법으로 보내기",
    node("p", "보내기가 안 될 때만 쓰세요.", {className: "muted"}),
    actions(node("div"), button("복사해서 보내기", () => send("copy")), button("파일로 저장", () => send("download"))));
}

function runSummary(run) {
  const km = run.km === "" || run.km == null ? null : Number(run.km);
  const pace = parsePace(run.pace);
  return "러닝 " + run.minutes + "분" + (km ? " · " + km + "km" : "") + (pace ? " · " + paceText(pace) + "/km" : "");
}

function finishSheet() {
  const {record, run} = state.draft;
  const sets = record.blocks.flatMap(block => (block.sets || []).map(set => ({...set, state: judgedState(block, set)})));
  const count = test => sets.filter(test).length;
  clearUndo();
  openSheet("운동 끝내기");
  const failed = count(set => set.state === "failed");
  const zero = count(set => set.state === "failed" && set.done.reps === 0);
  const skipped = count(set => set.state === "skipped");
  const summary = record.kind === "run" ? runSummary(run) : record.status === "completion_only" ?
    "오늘 운동했음만 기록해요" : "완료 " + count(set => set.state === "done") + "세트" +
    (failed ? " · 실패 " + failed + "세트" + (zero ? " (0회 " + zero + ")" : "") : "") +
    (skipped ? " · 안 한 세트 " + skipped + "개" : "");
  const note = node("textarea", null, {value: record.note, rows: 3, maxLength: 2000, placeholder: "컨디션, 통증, 기구 메모 등"});
  note.addEventListener("input", () => {
    const value = note.value;
    editDraft(draft => { draft.record.note = value; }, false);
  });
  sheet.append(node("p", summary, {className: "summary"}));
  if (record.date !== dayString()) sheet.append(node("p", "이 운동은 " + prettyDay(record.date) + " 기록으로 저장돼요. 정확한 종료 시각은 확인할 수 없어요.", {className: "muted"}));
  if (record.kind === "strength" && run.enabled) sheet.append(node("p", runSummary(run), {className: "muted"}));
  sheet.append(field("메모 (선택)", note));
  const feeling = node("select", null);
  for (const value of ["", "여유 있었음", "적당함", "힘들었음"]) {
    feeling.append(node("option", value || "선택 안 함", {value, selected: (record.feeling || "") === value}));
  }
  feeling.addEventListener("change", () => { editDraft(draft => { draft.record.feeling = feeling.value; }, false); });
  sheet.append(field("오늘 운동 난이도 (선택)", feeling));
  const recovery = record.recovery || {};
  const context = optionalDetails("회복 상태 (선택)");
  const fatigue = optionalSelect({low: "낮음", normal: "보통", high: "높음"}, recovery.fatigue);
  const sleep = optionalSelect({poor: "부족", ok: "보통", good: "충분"}, recovery.sleep);
  const discomfort = optionalSelect(discomfortOptions, recovery.discomfort);
  const inputs = {fatigue, sleep, discomfort};
  context.append(field("피로", fatigue), field("수면", sleep), field("운동 중 불편함", discomfort));
  for (const [key, input] of Object.entries(inputs)) {
    input.addEventListener("change", () => editDraft(draft => {
      const current = draft.record.recovery ||= {};
      if (input.value) current[key] = input.value;
      else delete current[key];
    }, false));
  }
  sheet.append(context);
  const output = node("output", null);
  sheet.append(output);
  function save(mode) {
    if (!state.draft) return;
    const km = run.km === "" ? null : Number(run.km);
    if (run.enabled && km !== null && (!Number.isFinite(km) || km <= 0 || km > 1000000)) {
      output.textContent = "러닝 거리는 비우거나 0보다 큰 숫자로 넣어 주세요.";
      return;
    }
    const pace = run.enabled ? parsePace(run.pace) : null;
    if (Number.isNaN(pace)) {
      output.textContent = "페이스는 비우거나 5:30처럼 분:초로 넣어 주세요 (2:00~20:00/km).";
      return;
    }
    const blocks = record.blocks.map(block => ({
      exercise: block.exercise, label: block.label,
      ...(block.added ? {added: true} : {}),
      ...(block.fixed_targets ? {fixed_targets: true} : {}),
      ...(block.rir === undefined ? {} : {rir: block.rir}),
      ...(block.discomfort ? {discomfort: block.discomfort} : {}),
      ...(block.note ? {note: block.note} : {}),
      sets: block.sets.map(set => ({
        n: set.n, state: set.done ? judgedState(block, set) : set.state, done: set.done,
        ...(set.extra ? {extra: true} : {}),
        ...(set.role ? {role: set.role} : {}),
        ...(set.reason ? {reason: set.reason} : {}),
        planned: set.planned
      }))
    }));
    if (run.enabled) {
      const item = {exercise: "run", label: "러닝", kind: "run", minutes: run.minutes, km, state: "done"};
      if (pace !== null) item.pace_s_per_km = pace;
      blocks.push(item);
    }
    const earliest = Date.parse(record.submitted_at || record.ended_at || record.started_at);
    const time = stamp(new Date(Math.max(Date.now(), earliest)));
    const exercise_settings = Object.fromEntries(["rest_settings", "favorites", "custom_exercises", "exercise_notes"].map(k => [k, state[k] || {}]));
    const recordedRecovery = Object.fromEntries(Object.entries(inputs)
      .filter(([, input]) => input.value).map(([key, input]) => [key, input.value]));
    // A late finish is a submission time, not evidence of when the workout ended.
    // Retain the last recorded set event as a lower bound, explicitly marked uncertain.
    const delayed = !record.ended_at && record.date !== dayString();
    const events = (record.events || []).map(e => Date.parse(e.at)).filter(t => Number.isFinite(t) && t >= Date.parse(record.started_at) && t <= Date.now());
    const lastActivity = events.length ? Math.max(...events) : Date.parse(record.started_at);
    const entry = queueRecord({...record, schema, recovery: recordedRecovery, feeling: feeling.value, note: note.value, blocks, exercise_settings,
      ended_at: record.ended_at || (delayed ? stamp(new Date(lastActivity)) : time),
      ...(delayed ? {end_time_estimate: events.length ? "last_recorded_event" : "unknown"} : {}), submitted_at: time});
    if (entry) handoff(entry, mode);
  }
  actions(sheet, button("저장하고 Mac으로 보내기", () => save("text"), "primary"), button("돌아가기", () => sheet.close()));
  sheet.append(sendMenu(save));
}

function safeDiscard() {
  if (confirm("지금까지 체크한 내용을 버릴까요?") && commit({...state, draft: null})) {
    clearUndo();
    render();
  }
}

function editRecent(record) {
  if (state.draft) return;
  const routine = program.routines.find(r => r.id === record.routine);
  const blocks = record.blocks.filter(block => block.kind !== "run").map(block => {
    const options = routine?.blocks.find(ids => ids.includes(block.exercise));
    return {...block, options: options || [block.exercise],
      bodyweight: Boolean(program.exercises[block.exercise]?.bodyweight)};
  });
  const run = record.blocks.find(block => block.kind === "run");
  const draft = {
    record: {...record, blocks, rev: record.rev + 1},
    rest: null,
    run: {enabled: Boolean(run), minutes: run?.minutes || program.run_minutes.attached[0], km: String(run?.km ?? ""),
      pace: paceText(run?.pace_s_per_km)}
  };
  if (commit({...state, draft})) {
    restingDraft = false;
    activeDraftOnDay = dayString();
    render();
  }
}

function voidRecent(record) {
  if (state.draft) return;
  openSheet("이 운동 취소");
  sheet.append(node("p", prettyDay(record.date) + " " + recordLabel(record) + " 기록을 취소해요. Mac에도 취소했다고 알려야 반영돼요."),
    node("output", null));
  const cancelRecord = mode => {
    const submitted_at = stamp(new Date(Math.max(Date.now(), Date.parse(record.submitted_at))));
    const entry = queueRecord({...record, rev: record.rev + 1, status: "void", submitted_at});
    if (entry) handoff(entry, mode);
  };
  actions(sheet, button("취소하고 Mac에 알리기", () => cancelRecord("text"), "primary"), button("돌아가기", () => sheet.close()));
  sheet.append(sendMenu(cancelRecord));
}

function forgetSessions(ids) {
  const keep = record => !ids.has(record.session_id);
  const recent = Object.fromEntries(Object.entries(state.recent).filter(([, r]) => keep(r)));
  const outbox = Object.fromEntries(Object.entries(state.outbox).filter(([, e]) => keep(e.record)));
  const draft = state.draft && !keep(state.draft.record) ? null : state.draft;
  // Removing a real local record breaks the claim that the device still has the full Mac history.
  // Keep the numeric public seed available until a complete private backup is imported again.
  const losesHistory = Object.values(state.recent).some(r => !keep(r) && !isTest(r));
  return commit({...state, draft, outbox, recent, ...(losesHistory ? {backup_conflicts: true} : {})});
}

function forgetRecent(record) {
  if (!confirm("이 기록을 이 폰에서만 지울까요? Mac에 이미 보낸 기록은 그대로 남아요.")) return;
  if (forgetSessions(new Set([record.session_id]))) {
    flash("이 폰에서 지웠어요");
    render();
  }
}

function recordLabel(record) {
  if (record.kind !== "run") return routineLabel(record.routine);
  const run = record.blocks.find(block => block.kind === "run");
  return run ? runSummary({minutes: run.minutes, km: run.km, pace: paceText(run.pace_s_per_km)}) : "러닝";
}

function recordSummary(record) {
  if (record.status === "void") return "취소한 기록";
  if (record.kind === "run") return "";
  if (record.status === "completion_only") return "운동했음만 기록";
  const states = record.blocks.flatMap(block => (block.sets || []).map(set => judgedState(block, set)));
  const done = states.filter(status => status === "done").length;
  const failed = states.filter(status => status === "failed").length;
  return "완료 " + done + "세트" + (failed ? " · 실패 " + failed : "") + (record.feeling ? " · " + record.feeling : "");
}

function renderProgress() {
  const records = liveRecords().filter(r => r.kind === "strength");
  const exercises = new Map();
  for (const record of records) for (const block of record.blocks) {
    if (block.sets?.some(performed)) exercises.set(block.exercise, block.label);
  }
  if (!exercises.size) return;
  const section = card(null, "history");
  const panel = more("운동별 성장 보기");
  panel.append(node("p", "이 폰에 저장된 기록 기준이에요. 막대는 세트 중 가장 높은 무게, 맨몸 운동은 최다 횟수예요.", {className: "muted"}));
  const select = node("select", null);
  for (const [id, label] of [...exercises].sort((a, b) => a[1].localeCompare(b[1], "ko"))) select.append(node("option", label, {value: id}));
  const chart = node("div", null, {className: "progress-chart"});
  function draw() {
    const id = select.value || exercises.keys().next().value;
    const bodyweight = Boolean(program.exercises[id]?.bodyweight);
    const history = exerciseHistory(id).slice(0, 12).reverse();
    const values = history.map(({block}) => {
      const sets = block.sets.filter(performed);
      const loads = sets.map(s => loadOf(s.done, bodyweight)).filter(n => n !== null);
      return bodyweight ? Math.max(...sets.map(s => s.done.reps)) : Math.max(0, ...loads);
    });
    const max = Math.max(1, ...values);
    chart.replaceChildren();
    history.forEach(({date, block}, index) => {
      const sets = block.sets.filter(performed);
      const line = node("div", null, {className: "progress-row"});
      const bar = node("div", null, {className: "progress-bar"});
      bar.style.width = (values[index] / max * 100) + "%";
      line.append(node("strong", date), node("span", sets.map(s => setText(s.done, bodyweight)).join(" / ")), bar);
      chart.append(line);
    });
  }
  select.addEventListener("change", draw);
  panel.append(field("운동 선택", select), chart);
  section.append(panel);
  draw();
}

function renderPrivateSync() {
  const section = card(null, "settings");
  const panel = more("다른 기기의 운동 기록 가져오기");
  panel.append(node("p", "파일 앱의 iCloud Drive → 단축어 → SOKAN-gym → SOKAN-동기화에서 운동-백업.json을 선택하세요. 이 기기의 기존 설정은 유지하고 없는 설정과 최신 기록을 가져옵니다. 다른 기기의 기록과 정정은 백업을 가져온 뒤 계산에 반영됩니다.", {className: "muted"}));
  const input = node("input", null, {type: "file", accept: ".json,application/json"});
  const output = node("output", null);
  input.addEventListener("change", async () => {
    try {
      const file = input.files?.[0];
      if (!file || file.size > 10 * 1024 * 1024) throw new Error("파일을 확인해 주세요.");
      const backup = JSON.parse(await file.text());
      if (backup.schema !== "sokan.gym.backup.v1" || !Array.isArray(backup.records) || !backup.settings || typeof backup.settings !== "object") throw new Error("운동 백업 파일이 아니에요.");
      const next = {...state, recent: {...state.recent}, outbox: {...state.outbox}, acknowledged: {...(state.acknowledged || {})}};
      let count = 0;
      let confirmed = 0;
      let conflicts = 0;
      for (const r of backup.records) {
        if (!r || typeof r.session_id !== "string" || !Number.isInteger(r.rev) || !Array.isArray(r.blocks) || typeof r.started_at !== "string") {
          conflicts++;
          continue;
        }
        const id = entryId(r);
        if (next.outbox[id] && JSON.stringify(canonical(next.outbox[id].record)) === JSON.stringify(canonical(r))) {
          delete next.outbox[id];
          next.acknowledged[id] = true;
          confirmed++;
        }
        const old = next.recent[r.session_id];
        if (!old || old.rev < r.rev) { next.recent[r.session_id] = r; count++; }
        else if (old.rev === r.rev && JSON.stringify(canonical(old)) !== JSON.stringify(canonical(r))) conflicts++;
      }
      for (const key of ["rest_settings", "favorites", "custom_exercises", "exercise_notes"]) {
        const remote = backup.settings[key];
        next[key] = {...(remote && typeof remote === "object" && !Array.isArray(remote) ? remote : {}), ...(state[key] || {})};
      }
      if (Number.isFinite(Date.parse(backup.exported_at)) &&
          (!state.backup_at || Date.parse(backup.exported_at) >= Date.parse(state.backup_at))) {
        next.backup_at = backup.exported_at;
        next.backup_program_rev = backup.program_rev;
        next.backup_plan_generated_at = Number.isFinite(Date.parse(backup.plan_generated_at)) ? backup.plan_generated_at : null;
        next.backup_conflicts = conflicts;
        const body = readBodyGoal(backup.body_composition_goal);
        if (body) next.body_composition_goal = body;
        else delete next.body_composition_goal;
        next.body_goal_okr = backup.okr ?? null;
        next.body_measurements = readMeasurements(backup.body_measurements);
        next.mac_activities = (Array.isArray(backup.activities) ? backup.activities : [])
          .filter(a => /^\d{4}-\d\d-\d\d$/.test(a?.date) && typeof a.label === "string" && a.label)
          .map(({date, label}) => ({date, label: label.slice(0, 20)}));
        next.backup_baseline = Object.fromEntries(Object.entries(backup.baseline_loads || {})
          .filter(([key, value]) => Object.hasOwn(program.exercises, key) &&
            (value === null || Number.isFinite(value) && value >= 0)));
      }
      if (!commit(next)) return;
      render();
      flash("기록 " + count + "개와 없는 설정을 가져왔어요. Mac 반영 " + confirmed + "건 확인." +
        (conflicts ? " 같은 버전의 다른 내용 " + conflicts + "건은 이 기기 기록을 보존했어요." : ""));
    } catch (error) { output.textContent = "가져오지 못했어요. iCloud의 운동 백업 파일을 확인해 주세요."; }
  });
  panel.append(field("운동 백업 파일", input), output);
  section.append(panel);
}

function recordTitle(record) {
  return [prettyDay(record.date) + " " + recordLabel(record), recordSummary(record)].filter(Boolean).join(" · ");
}

function renderPending() {
  // Test records wait in the cleanup card instead of asking to be sent.
  const pending = Object.values(state.outbox).filter(entry => !isTest(entry.record)).reverse();
  if (!pending.length) return;
  const section = card(null, "pending");
  const summary = node("summary", null);
  summary.append(node("span", "Mac 반영 확인 대기"), node("span", pending.length + "건", {className: "count"}));
  const box = keepOpen("pending", node("details", null));
  box.append(summary);
  section.append(box);
  box.append(node("p", "단축어 저장은 Mac 반영과 달라요. Mac이 만든 운동 백업을 가져오면 반영 여부를 확인할 수 있어요.", {className: "muted"}));
  for (const entry of pending) {
    const line = node("div", null, {className: "entry"});
    line.append(node("p", recordTitle(entry.record), {className: "entry-title"}));
    if (entry.handoff_confirmed) line.append(node("p", "iCloud 파일 저장 확인 · Mac 반영 확인 대기", {className: "muted"}));
    actions(line, button("파일 저장 확인 ✓", () => {
      const outbox = {...state.outbox};
      outbox[entryId(entry.record)] = {...entry, handoff_confirmed: true};
      if (commit({...state, outbox})) render();
    }, "primary"), button("다시 보내기", () => handoff(entry, "text")));
    line.append(sendMenu(mode => handoff(entry, mode)));
    box.append(line);
  }
}

function renderHistory() {
  const recent = Object.values(state.recent).sort((a, b) => Date.parse(b.submitted_at) - Date.parse(a.submitted_at));
  if (!recent.length) return;
  const section = card(null, "history");
  const list = node("details", null);
  list.append(node("summary", "최근 기록"));
  for (const record of recent.slice(0, 30)) {
    const line = node("div", null, {className: "entry"});
    const sent = state.outbox[entryId(record)] ? "Mac 반영 확인 대기" : (state.acknowledged?.[entryId(record)] ? "Mac 반영 확인됨" : "Mac 반영 여부 미확인");
    line.append(node("p", recordTitle(record), {className: "entry-title"}),
      node("p", (isTest(record) ? "테스트 기록 · " : "") + sent, {className: "muted"}));
    if (!state.draft) {
      const buttons = record.status !== "void" ?
        [button("고치기", () => editRecent(record)), button("운동 취소", () => voidRecent(record))] : [];
      actions(line, ...buttons, button("이 폰에서 지우기", () => forgetRecent(record), "quiet"));
    }
    list.append(line);
  }
  section.append(list);
}

function testSessions() {
  if (!freshFrom) return new Set();
  const ids = Object.values(state.recent).filter(isTest).map(r => r.session_id);
  for (const entry of Object.values(state.outbox)) if (isTest(entry.record)) ids.push(entry.record.session_id);
  if (state.draft && Date.parse(state.draft.record.started_at) < freshFrom) ids.push(state.draft.record.session_id);
  return new Set(ids);
}

function renderCleanup() {
  const ids = testSessions();
  if (!ids.size || state.cleanup_dismissed === program.device_records_from) return;
  const when = new Date(freshFrom);
  const section = card("테스트 기록 정리", "notice-card");
  section.append(node("p", prettyDay(dayString(when)) + " " + seoulTime.format(when) + " 전에 남긴 기록 " + ids.size +
    "개는 테스트라서 계획과 무게 계산에서 빼고 있어요. 이 폰에서 지울까요? Mac 기록에는 영향이 없어요."));
  actions(section, button("테스트 기록 지우기", () => {
    if (forgetSessions(ids)) {
      flash("테스트 기록을 지웠어요");
      render();
    }
  }, "primary"), button("그대로 두기", () => {
    if (commit({...state, cleanup_dismissed: program.device_records_from})) render();
  }));
}

function renderCoach() {
  const section = card(null, "settings");
  const box = more("김계란 처방 전체");
  const day = dayString();
  box.append(node("p", "운동 기록에서 다음 세트별 무게·횟수를 계산해요. 성공하면 무게나 횟수를 올려 보고, 기구·회복 상태와 미수행 이유에 따라 조정해요." +
    (coach ? " 마지막 조정: " + prettyDay(dayString(new Date(coach.generated_at))) + " " + seoulTime.format(new Date(coach.generated_at)) : ""), {className: "muted"}));
  if (coach?.v === 4 && !fullBackupAvailable()) {
    box.append(node("p", "Mac 처방과 그 이후 이 기기에서 시작한 운동으로 계산 중이에요. 이전 운동의 정정·늦은 수집과 다른 기기의 기록까지 일치시키려면 최신 운동 백업을 가져오세요.", {className: "muted"}));
  }
  const list = node("ul", null, {className: "preview"});
  for (const [id, ex] of Object.entries(program.exercises)) {
    const target = progressTarget(id, day, null);
    const item = node("li", null);
    const text = node("span", null, {className: "what"});
    text.append(node("span", ex.label, {className: "name"}), node("span", whyText[target.why], {className: "muscles"}));
    item.append(text, node("span", plannedDose(ex, target), {className: "dose"}));
    list.append(item);
  }
  box.append(list);
  section.append(box);
}

// Device check (V2/V3): ?probe sends an ~8 KB probe-*.json the Mac importer reports but never records.
function renderProbe() {
  if (!/[?&]probe\b/.test(location.search || "")) return;
  const section = card("연동 시험");
  section.append(node("p", "운동 기록이 아닌 시험 파일(probe-…json, 약 8KB)을 단축어로 보냅니다. Mac은 도착만 확인하고 원장에는 넣지 않습니다.", {className: "muted"}));
  const send = mode => {
    const sent = new Date();
    const label = seoulTime.format(sent).replace(":", "") + String(sent.getSeconds()).padStart(2, "0");
    const body = {probe: true, mode, sent_at: stamp(sent), pad: "0123456789abcdef".repeat(500)};
    const entry = {filename: "probe-" + mode + "-" + dayString(sent) + "T" + label + ".json", json: JSON.stringify(body)};
    if (mode === "clipboard") handoff(entry, "copy");
    else handoff(entry, "text");
  };
  actions(section, button("시험 보내기 (텍스트)", () => send("text"), "primary"), button("시험 보내기 (클립보드)", () => send("clipboard")));
}

function routinePreview(routine, day) {
  const list = node("ul", null, {className: "preview"});
  for (const options of routine.blocks) {
    const chosen = defaultOption(options, day);
    const ex = program.exercises[chosen];
    const target = progressTarget(chosen, day, null);
    const item = node("li", null);
    const figure = bodyFigure(ex, "best");
    const text = node("span", null, {className: "what"});
    text.append(node("span", ex.label, {className: "name"}));
    if (muscleText(ex)) text.append(node("span", muscleText(ex), {className: "muscles"}));
    if (figure) item.append(figure);
    item.append(text,
      node("span", plannedDose(ex, target) + (upWhy.has(target.why) ? " ↑" : downWhy.has(target.why) ? " ↓" : ""), {className: "dose"}));
    list.append(item);
  }
  return list;
}

function programPhase(day) {
  if (!program.start || day < program.start) return "";
  return programWeek(day) + "주차 · 김계란이 기록대로 무게를 조정해요";
}

function readBodyGoal(body) {
  const valid = (value, max) => Number.isFinite(value) && value > 0 && value <= max;
  const periods = ["3", "6"];
  if (periods.every(key => valid(body?.[key]?.fat_percent, 100) &&
      valid(body?.[key]?.skeletal_muscle_kg, 500))) {
    return Object.fromEntries(periods.map(key => [key, {
      fat_percent: body[key].fat_percent,
      skeletal_muscle_kg: body[key].skeletal_muscle_kg
    }]));
  }
  const drop = body?.fat_percentage_point_drop;
  const loss = body?.max_skeletal_muscle_loss_kg;
  if ([drop?.["3"], drop?.["6"], loss].every(x => Number.isFinite(x) && x >= 0 && x <= 10)) {
    return {fat_percentage_point_drop: {"3": drop["3"], "6": drop["6"]}, max_skeletal_muscle_loss_kg: loss};
  }
}

function readMeasurements(rows) {
  const valid = (value, max) => Number.isFinite(value) && value > 0 && value <= max;
  return (Array.isArray(rows) ? rows : []).filter(r => /^\d{4}-\d\d-\d\d$/.test(r?.date) &&
    valid(r.fat_percent, 100) && valid(r.skeletal_muscle_kg, 500))
    .map(({date, fat_percent, skeletal_muscle_kg}) => ({date, fat_percent, skeletal_muscle_kg}))
    .sort((a, b) => a.date < b.date ? -1 : 1);
}

// Body goals and measurements are private: they come only from the iCloud backup, and only while the OKR is the same one.
function bodyGoal() {
  const same = state.body_goal_okr ?
    JSON.stringify(canonical(state.body_goal_okr)) === JSON.stringify(canonical(program.okr)) :
    state.backup_program_rev === program.rev;
  return readBodyGoal(program.okr.body_composition ?? (same ? state.body_composition_goal : undefined));
}

// Key results of one period: rate 0-1, or null when there is nothing to measure yet.
function keyResults(period, day) {
  const goal = bodyGoal()?.[period.months];
  const measured = readMeasurements(state.body_measurements).filter(r => r.date <= day);
  const since = measured.filter(r => r.date >= program.okr.start);
  const base = since[0] ?? measured.at(-1);
  const last = measured.at(-1);
  const bodyRow = (label, key, unit) => {
    if (!goal || !base) return {label, rate: null, note: "운동 백업 필요"};
    const way = goal[key] - base[key];
    const reached = key === "fat_percent" ? last[key] <= goal[key] : last[key] >= goal[key];
    return {label, rate: reached ? 1 : Math.max(0, Math.min(.99, (last[key] - base[key]) / way)),
      note: last[key] + " → " + goal[key] + unit};
  };
  let training = {label: "어깨·팔·복근", rate: null, note: "기준 확정 대기"};
  if (period.targets.length) {
    // Machine and dumbbell shoulder press are alternatives: the better one counts once.
    const groups = new Map();
    for (const target of period.targets) {
      const key = target.exercise.endsWith("_shoulder_press") ? "shoulder_press" : target.exercise;
      groups.set(key, Math.max(groups.get(key) ?? 0, target.rate));
    }
    const rates = [...groups.values()];
    training = {label: "주요 중량", rate: rates.reduce((a, b) => a + b, 0) / rates.length,
      note: rates.filter(rate => rate === 1).length + "/" + rates.length + "종목 달성"};
  }
  return [bodyRow("체지방률", "fat_percent", "%"), training, bodyRow("골격근량", "skeletal_muscle_kg", "kg")];
}

const percent = rate => Math.floor(rate * 100 + 1e-9);

function okrBar(label, rate, note, elapsed) {
  const row = node("div", null, {className: "okr-bar"});
  const track = node("span", null, {className: "track" + (rate === null ? " empty" : "")});
  track.setAttribute("role", "img");
  track.setAttribute("aria-label", label + " " + (rate === null ? note : "달성률 " + percent(rate) + "%"));
  if (rate !== null) {
    const fill = node("span", null, {className: "fill"});
    fill.style.width = percent(rate) + "%";
    track.append(fill);
  }
  if (elapsed !== null) {
    const mark = node("span", null, {className: "mark"});
    mark.style.left = elapsed + "%";
    track.append(mark);
  }
  row.append(node("span", label, {className: "name"}), track,
    node("strong", rate === null ? "–" : percent(rate) + "%"), node("small", note));
  return row;
}

function elapsedPercent(period, day) {
  const from = Date.parse(program.okr.start);
  return Math.max(0, Math.min(100, Math.round((Date.parse(day) - from) / (Date.parse(period.end) - from) * 100)));
}

function okrCard(day) {
  const okr = program.okr;
  if (!okr?.periods.length) return;
  const section = node("section", null, {className: "card okr"});
  const periods = GymCoach.okrProgress(okr, liveRecords(), day);
  const now = periods.find(period => day <= period.end) ?? periods.at(-1);
  const panel = keepOpen("okr", node("details", null));
  const summary = node("summary", null);
  const head = node("span", null, {className: "okr-head"});
  head.append(node("strong", now.months + "개월 OKR 달성률"),
    node("small", "기간 " + elapsedPercent(now, day) + "% 지남", {className: "elapsed"}));
  summary.append(head);
  for (const {label, rate, note} of keyResults(now, day)) summary.append(okrBar(label, rate, note, elapsedPercent(now, day)));
  panel.append(summary);
  panel.append(node("p", "막대는 시작 기록에서 목표까지 온 만큼이고, 세로선은 지난 기간이에요. " +
    "중량은 무게와 횟수를 함께 환산하고, 목표를 " + okr.check_days + "일 해내야 100%가 돼요.", {className: "muted"}));
  const body = bodyGoal();
  for (const period of periods) {
    const goal = body?.[period.months];
    const muscleAction = period.months === 3 ? "달성" : "유지";
    panel.append(node("h3", period.months + "개월 · " + period.end + "까지" +
      (period.objective ? " · " + period.objective : "")));
    if (goal) panel.append(node("p", "체지방률 " + goal.fat_percent + "% 달성 · 골격근량 " +
      goal.skeletal_muscle_kg + "kg " + muscleAction));
    if (period.training_result) {
      panel.append(node("p", period.training_result + (period.targets.length ? "" : " · 세부 기준 확정 대기")));
    }
    const list = node("ul", null, {className: "okr-targets"});
    for (const target of period.targets) {
      const label = program.exercises[target.exercise].label;
      const kg = target.kg === null ? "맨몸 " : target.kg + "kg × ";
      const sets = target.sets > 1 ? " × " + target.sets + "세트" : "";
      const item = node("li", null);
      item.append(node("strong", label), node("span", kg + target.reps + "회" + sets + " · " + percent(target.rate) + "%"));
      const shown = target.exercise === "lateral_raise" ? target.best : target.recent;
      if (shown) {
        const last = shown.kg === null ? "맨몸 " : shown.kg + "kg × ";
        const label = target.exercise === "lateral_raise" ? "이 기기 최고 " : "이 기기 최근 ";
        const extra = shown.extra ? " (추가 세트)" : "";
        item.append(node("small", label + last + shown.reps + "회" + extra + " · 달성 " +
          Math.min(target.hits, okr.check_days) + "/" + okr.check_days + "일"));
      } else {
        item.append(node("small", "이 기기 비교 기록 없음"));
      }
      list.append(item);
    }
    if (period.targets.length) panel.append(list);
  }
  panel.append(node("p", "머신 표시 중량과 덤벨 한 손 중량을 각각 기록해요. 두 종목 중 하나를 선택해도 돼요. " +
    "평소 주는 근력 4회 달성률 " + okr.attendance_percent + "%, 바쁜 주는 2회가 기준이에요.", {className: "muted"}));
  panel.append(node("p", "같은 옷으로 어깨 핏을 4주마다 비교해요. 인바디는 처음과 6주마다 같은 조건에서 확인해요.", {className: "muted"}));
  if (body?.fat_percentage_point_drop) {
    const drops = body.fat_percentage_point_drop;
    panel.append(node("p", "인바디 잠정 목표 · 체지방률 3개월 −" + drops["3"] + "%p, 6개월 −" +
      drops["6"] + "%p. 골격근량 감소 " + body.max_skeletal_muscle_loss_kg + "kg 이내.", {className: "muted"}));
  } else if (!body || !readMeasurements(state.body_measurements).length) {
    panel.append(node("p", "체지방률·골격근량 막대는 아래 「다른 기기의 운동 기록 가져오기」에서 운동 백업을 가져오면 채워져요.", {className: "muted"}));
  }
  section.append(panel);
  return section;
}

// ---- attendance calendar: filled = strength day, grey = other sport, ring = run only, dot = planned from today on ----

function plannedOn(day) {
  const weekday = new Date(day + "T12:00:00Z").getUTCDay() || 7;
  const override = program.week_overrides?.[dayShift(day, 1 - weekday)];
  return (override?.days ?? program.days).includes(weekday) && !override?.rest_days?.includes(weekday);
}

// Sports done outside the app: marked here on the phone, or written in the Mac training log (private backup).
function activitiesOn(day) {
  const own = state.activities?.[day];
  return [...new Set([...(state.mac_activities || []).filter(a => a.date === day).map(a => a.label), ...(own ? [own] : [])])];
}

function setActivity(day, label) {
  const activities = {...(state.activities || {})};
  if (label) activities[day] = label;
  else delete activities[day];
  return commit({...state, activities});
}

function renderCalendar(today) {
  const section = card(null, "calendar");
  function draw() {
    const month = calendarMonth ?? today.slice(0, 7);
    const first = month + "-01";
    const shiftMonth = amount => {
      const date = new Date(first + "T12:00:00Z");
      date.setUTCMonth(date.getUTCMonth() + amount);
      calendarMonth = date.toISOString().slice(0, 7);
      calendarDay = null;
      draw();
    };
    const byDay = new Map();
    for (const record of liveRecords()) {
      if (!record.date.startsWith(month) || !(record.kind === "run" || strengthDone(record))) continue;
      byDay.set(record.date, [...(byDay.get(record.date) || []), record]);
    }
    const strong = day => (byDay.get(day) || []).some(strengthDone);
    const head = node("div", null, {className: "calendar-head"});
    const previous = button("‹", () => shiftMonth(-1));
    const next = button("›", () => shiftMonth(1));
    previous.setAttribute("aria-label", "이전 달");
    next.setAttribute("aria-label", "다음 달");
    const title = node("h2", "출석 " + Number(month.slice(5)) + "월");
    const count = node("small", " 근력 " + [...byDay.keys()].filter(strong).length + "일");
    title.append(count);
    let others = 0;
    head.append(title, previous, next);
    const grid = node("div", null, {className: "calendar-grid"});
    for (const name of "월화수목금토일") grid.append(node("span", name, {className: "weekday"}));
    const blanks = (new Date(first + "T12:00:00Z").getUTCDay() + 6) % 7;
    for (let i = 0; i < blanks; i++) grid.append(node("span", ""));
    for (let day = first; day.startsWith(month); day = dayShift(day, 1)) {
      const status = strong(day) ? "strength" : activitiesOn(day).length ? "other" : byDay.has(day) ? "run" : day >= today && plannedOn(day) ? "planned" : "";
      if (activitiesOn(day).length) others++;
      const cell = button(String(Number(day.slice(8))), () => {
        calendarDay = calendarDay === day ? null : day;
        draw();
      }, "day" + (day === today ? " now" : "") + (day === calendarDay ? " picked" : ""));
      cell.dataset.status = status;
      cell.setAttribute("aria-label", prettyDay(day) + ({strength: " 근력 출석", run: " 러닝", other: " " + activitiesOn(day).join(", "), planned: " 운동 예정"}[status] || ""));
      grid.append(cell);
    }
    if (others) count.textContent += " · 다른 운동 " + others + "일";
    const detail = !calendarDay ? "진한 원 근력 · 회색 원 다른 운동 · 테두리 러닝 · 점 예정" :
      prettyDay(calendarDay) + " · " + ([...(byDay.get(calendarDay) || []).map(recordLabel), ...activitiesOn(calendarDay)].join(", ") ||
        (calendarDay >= today && plannedOn(calendarDay) ? "운동 예정" : "기록 없음"));
    section.replaceChildren(head, grid, node("p", detail, {className: "muted calendar-detail"}));
    // Days up to today can be marked with another sport; it never counts as strength attendance.
    if (calendarDay && calendarDay <= today) {
      const day = calendarDay;
      const mark = label => { if (setActivity(day, label)) draw(); };
      if (state.activities?.[day]) actions(section, button(state.activities[day] + " 표시 지우기", () => mark(null), "quiet"));
      else if (!activitiesOn(day).length) actions(section, ...["축구", "다른 운동"].map(label => button("+ " + label, () => mark(label))));
    }
  }
  draw();
}

function render() {
  app.replaceChildren();
  restView = null;
  if (!readable) return;
  seenDate = dayString();
  const day = todayCard(seenDate);
  week.textContent = "이번 주 " + day.count + "/" + day.weeklyTarget;
  const draft = state.draft;
  if (draft) {
    const {record} = draft;
    const title = record.kind === "run" ? "러닝" : routineLabel(record.routine);
    const startTime = seoulTime.format(new Date(record.started_at));
    if (restingDraft || (record.date !== seenDate && activeDraftOnDay !== seenDate)) {
      const section = card("하던 운동 (" + startTime + " 시작)");
      section.append(node("p", prettyDay(record.date) + " · " + title));
      if (record.date !== seenDate) section.append(node("p", "아직 Mac에 보내지 않은 운동이에요. 마치고 보내면 운동한 날짜로 반영돼요.", {className: "muted"}));
      actions(section, button("이어서", () => {
        restingDraft = false;
        activeDraftOnDay = seenDate;
        render();
      }, "primary"), button("끝내기", finishSheet), button("기록 버리기", safeDiscard, "quiet"));
      renderCleanup();
      renderPending();
      renderHistory();
      return;
    }
    const section = card(title, "title-card");
    section.append(node("p", prettyDay(record.date) + " · " + startTime + " 시작", {className: "muted time"}));
    if (record.status === "completion_only") section.append(node("p", "오늘 운동했음만 기록해요"));
    if (record.kind === "strength" && record.status !== "completion_only") renderRest();
    record.blocks.forEach(renderBlock);
    if (record.kind === "strength" && record.status !== "completion_only") {
      const add = card(null);
      add.append(button("+ 다른 운동 추가", addExerciseSheet, "full"));
    }
    renderRun(draft);
    const bottom = card(null, "bottom");
    actions(bottom, button("끝내기", finishSheet, "primary"), button("나중에 이어서", () => {
      restingDraft = true;
      clearUndo();
      render();
    }), button("기록 버리기", safeDiscard, "quiet"));
    return;
  }
  const goals = okrCard(seenDate);
  if (goals) app.append(goals);
  const title = day.rest ? "쉬는 날" : day.makeup ? "금요일 보충 · " + day.routine.label :
    day.planned ? "오늘의 운동 · " + day.routine.label : "다음 운동 · " + day.routine.label;
  const section = card(title, "today");
  const phase = programPhase(seenDate);
  if (phase) section.append(node("p", phase, {className: "muted"}));
  if (day.rest) {
    section.append(node("p", "금요일에 운동했으니 오늘은 쉬어요.", {className: "muted"}));
  } else {
    section.append(routinePreview(day.routine, seenDate));
    section.append(button(day.routine.label + " 시작", () => start("strength"), "primary full"));
    const options = [button("운동 완료만 기록", () => start("check"))];
    if (!day.makeup) options.push(button("러닝만 " + program.run_minutes.standalone + "분", () => start("run")));
    actions(section, ...options);
  }
  renderCalendar(seenDate);
  renderCleanup();
  renderPending();
  renderProbe();
  renderHistory();
  renderProgress();
  renderPrivateSync();
  renderCoach();
}

function storageChanged() {
  readable = false;
  clearUndo();
  if (sheet.open) sheet.close();
  render();
  showError("다른 창에서 기록이 바뀌었어요. 앱을 닫았다가 다시 열어 주세요.");
}

window.addEventListener("storage", event => {
  if (event.key === storageKey || event.key === null) storageChanged();
  else if (event.key === coachKey) {
    loadCoach();
    if (!sheet.open) render();
  }
});
let registration = null;
document.addEventListener("visibilitychange", () => {
  if (document.hidden) return;
  registration?.update().catch(() => {});
  refreshCoach();
  if (!sheet.open && dayString() !== seenDate) render();
  else paintRest();
});
setInterval(paintRest, 250);

function offerUpdate(worker) {
  if (document.querySelector("#update")) return;
  const bar = node("div", null, {id: "update", role: "status"});
  bar.append(node("span", "새 버전이 있어요. 기록은 그대로 남아요."), button("적용", () => {
    updating = true;
    worker.postMessage("skipWaiting");
  }, "primary"));
  document.body.append(bar);
}

let updating = false;
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (updating) location.reload();
  });
  navigator.serviceWorker.register("./sw.js").then(reg => {
    registration = reg;
    if (reg.waiting && navigator.serviceWorker.controller) offerUpdate(reg.waiting);
    reg.addEventListener("updatefound", () => {
      const worker = reg.installing;
      worker?.addEventListener("statechange", () => {
        if (worker.state === "installed" && navigator.serviceWorker.controller) offerUpdate(worker);
      });
    });
  }).catch(() => flash("오프라인 준비를 못 했어요. 인터넷 연결을 확인해 주세요."));
}
loadCoach();
render();
refreshCoach();
