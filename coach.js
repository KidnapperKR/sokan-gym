"use strict";

const GymCoach = (() => {
const WHY = {
  equipment: "현장 대체 기록 · 평소 목표 유지",
  load_step: "기구 증량 폭 확인 · 여유 반복 기록 필요",
  mixed: "계획과 다른 무게로 하다 못 미침 → 계획 무게 유지",
  heavier: "계획보다 무겁게 모두 성공 → 그 무게로 진행",
  under: "계획보다 가볍게 함 → 계획 무게 유지",
  evidence: "같은 처방의 기록을 더 확인",
  effort: "여유 반복이 적거나 추가 운동량이 많아 유지",
  recovery: "최근 컨디션을 확인하고 증량 보류",
  gap: "운동 공백 뒤 기존 목표 재확인",
  weekly: "이번 주 세트 조정",
  start: "시작 무게",
  same: "지난번과 같게",
  up_kg: "지난번 모두 성공 → 무게 올림",
  up_reps: "지난번 모두 성공 → 횟수 올림",
  up_sets: "지난번 모두 성공 → 세트 되돌림",
  top: "지난번 모두 성공 · 이 무게 최고 횟수 유지",
  near: "지난번 근소하게 못 미침 → 그대로",
  partial: "지난번 세트를 다 못 함 → 그대로",
  fewer_sets: "뒤 세트에서 힘이 빠짐 → 세트 줄임",
  fewer_reps: "지난번 차이가 큼 → 횟수 낮춤",
  lighter: "지난번 차이가 큼 → 무게 낮춤",
  deload: "3번 연속 못 미침 → 무게 낮춤",
  backoff: "성공한 세트 유지 · 못 미친 세트는 수행에 맞게 조정",
  actual: "실제 성공한 중량·횟수를 다음 기준으로 채택",
  rep_bridge: "기구 증량 폭 제한 · 반복수 먼저 올림",
  calibrated: "첫 기록으로 시작 무게를 정함",
  in_range: "목표 범위 안 · 무게 유지하고 횟수를 더 채움",
  confirm: "최고 횟수 도달 · 한 번 더 확인하고 올림",
  rung_up: "모든 세트 성공 → 다음 횟수로",
  rung_hold: "목표 횟수를 다 못 채움 → 같은 무게·횟수로 다시",
  rung_start: "새 횟수 단계 방식으로 시작",
  rung_down: "올린 무게에서 못 채움 → 무게는 두고 8회부터",
  once: "한 번 못 미침 → 내리지 않고 그대로 다시",
  after_raise: "올린 직후 못 미침 → 같은 무게로 한 번 더",
  undo_raise: "올린 뒤 두 번 못 미침 → 이전 무게로",
  plateau: "여러 번 제자리 → 한 단계 낮춰 다시 쌓기",
  form: "자세·가동범위 부족 → 올리지 않고 그대로",
  form_lower: "자세가 두 번 무너짐 → 한 단계 낮춤",
  pain: "불편 기록 · 실패로 세지 않음 → 올리지 않음, 아프면 빼기",
  next_move: "두 번 확인 → 다음 단계 동작으로",
  prev_move: "두 번 못 미침 → 쉬운 단계 동작으로",
  new_move: "이 단계 동작으로 진행 · 실제 횟수를 기록",
};
// Range strategies (ex.strategy). Every threshold is a policy value, overridable in gym-program.json
// under coach_policy.range. They are engineering choices, not physiological limits.
const RANGE = {confirm_days: 2, fail_days: 2, stall_days: 3, form_days: 2, rep_cap: 20, min_rir: 1,
  gap_days: 21, long_gap_days: 35};
const round2 = value => Math.round(value * 100) / 100;

function firstRx(ex) {
  return {kg: ex.kg ?? null, reps: ex.target_reps ?? lowerReps(ex.reps), sets: ex.sets, misses: 0, why: "start", since: null, prev: null,
    // Variants of one ladder keep separate records; exactly one of them is the current step.
    ...(ex.ladder ? {current: Boolean(ex.ladder_start)} : {})};
}

function lowerReps(reps) {
  return typeof reps === "string" ? Number(reps.split("-")[0]) : reps;
}

function loadOf(value, bodyweight) {
  if (!value) return null;
  const kg = bodyweight ? value.added_kg : value.kg;
  return kg ?? null;
}

// A set with at least one rep is real training, whichever button saved it; a 0-rep attempt is not.
function performed(set) {
  return Boolean(set.done && set.done.reps > 0);
}

// Success or failure comes from the numbers, never from the button that was pressed (2026-12-14).
// A set succeeds when its reps reach the planned reps at the planned load or heavier.
function judge(set, bodyweight = false) {
  if (!set.done) return "skipped";
  const reps = Number(set.done.reps) || 0;
  if (reps <= 0) return "failed";
  const planned = set.planned || {};
  const goal = lowerReps(planned.reps);
  if (Number.isFinite(goal) && reps < goal) return "failed";
  const want = bodyweight ? (planned.added_kg ?? 0) : planned.kg;
  if (want === null || want === undefined) return "done";
  const got = bodyweight ? (set.done.added_kg ?? 0) : set.done.kg;
  return got !== null && got !== undefined && got >= want ? "done" : "failed";
}

// Machine lifts: the load picked for the first work set is that day's goal (user rule, 2026-12-29).
// Lighter than planned keeps at least the planned reps; heavier needs a rung the first set really reached.
function rungGoal(ex, sets, plan) {
  const first = sets.find(s => !s.extra && s.role !== "warmup" && performed(s));
  const kg = first?.done.kg;
  if (!ex?.rungs || !Number.isFinite(plan.kg) || !Number.isFinite(kg) || kg === plan.kg || first.reason) return plan;
  const reached = ex.rungs.findLast(value => value <= first.done.reps);
  if (kg > plan.kg) return reached ? {kg, reps: reached} : plan;
  if (ex.no_deload) return plan; // a lighter day is a retry, not a new goal
  return {kg, reps: Math.max(plan.reps, reached || ex.rungs[0])};
}

// Goal of one set after the day's load choice, and its verdict: meeting the plan or the day's goal is a success.
function goalOf(ex, block, set) {
  const plan = {kg: set.planned?.kg ?? null, reps: lowerReps(set.planned?.reps)};
  return set.role === "warmup" || !ex?.rungs ? plan : rungGoal(ex, block.sets, plan);
}

function judgeIn(ex, block, set, bodyweight = false) {
  const verdict = judge(set, bodyweight);
  return verdict === "failed" && ex?.rungs ? judge({...set, planned: goalOf(ex, block, set)}) : verdict;
}

function legacyStep(ex, rx, block) {
  const bodyweight = Boolean(ex.bodyweight);
  block = {...block, sets: block.sets.filter(s => !s.extra && s.role !== "warmup")};
  const tried = block.sets.filter(s => s.done);
  if (!tried.length) return rx;
  const targetReps = lowerReps(block.sets[0].planned.reps);
  const plannedSets = block.sets.length;
  const loads = tried.filter(performed).map(s => loadOf(s.done, bodyweight));
  const plannedKg = bodyweight ? block.sets[0].planned.added_kg ?? null : block.sets[0].planned.kg ?? null;
  const kg = [...loads].reverse().find(x => x !== null) ?? (plannedKg !== null ? plannedKg : rx.kg);
  const reps = tried.map(s => s.done.reps);
  const base = {kg, reps: targetReps, sets: plannedSets};
  const step = ex.progress || {};
  const stepKg = ex.step_kg || step.kg || 0;
  const [low, high] = String(ex.reps).split("-").map(Number);
  const made = tried.map(s => judge(s, bodyweight) === "done" && s.done.reps >= targetReps);
  const out = {...base, misses: rx.misses, why: "same"};
  if (made.every(Boolean) && tried.length === plannedSets) {
    out.misses = 0;
    if (plannedSets < ex.sets) Object.assign(out, {sets: plannedSets + 1, why: "up_sets"});
    else if (step.reps) {
      if (targetReps < high) Object.assign(out, {reps: Math.min(targetReps + step.reps, high), why: "up_reps"});
      else if (stepKg && !bodyweight && kg !== null) Object.assign(out, {kg: round2(kg + stepKg), reps: ex.target_reps, why: "up_kg"});
      else out.why = "top";
    } else if (step.kg && kg !== null) Object.assign(out, {kg: round2(kg + step.kg), why: "up_kg"});
  } else if (made.every(Boolean)) {
    out.why = "partial";
  } else {
    const deficit = reps.reduce((sum, r) => sum + Math.max(0, targetReps - r), 0) / (tried.length * targetReps);
    const near = deficit <= 0.15 && Math.min(...reps) >= targetReps - 2;
    const lighter = times => Math.max(ex.min_kg ?? stepKg, round2(kg - times * stepKg));
    if (near && rx.misses + 1 < 3) Object.assign(out, {misses: rx.misses + 1, why: "near"});
    else if (near) {
      if (stepKg && !bodyweight && kg !== null && lighter(1) < kg) Object.assign(out, {kg: lighter(1), misses: 0, why: "deload"});
      else Object.assign(out, {reps: Math.max(1, targetReps - 1), misses: 0, why: "fewer_reps"});
    } else if (reps[0] >= targetReps && plannedSets > 2) {
      Object.assign(out, {sets: plannedSets - 1, misses: 0, why: "fewer_sets"});
    } else {
      const fewer = Math.max(bodyweight ? 1 : low, Math.min(targetReps - 1, Math.floor(reps.reduce((a, b) => a + b, 0) / reps.length)));
      if ((bodyweight || step.reps) && fewer < targetReps) Object.assign(out, {reps: fewer, misses: 0, why: "fewer_reps"});
      else if (stepKg && !bodyweight && kg !== null && lighter(1) < kg) Object.assign(out, {kg: lighter(deficit > 0.35 ? 2 : 1), misses: 0, why: "lighter"});
      else Object.assign(out, {misses: rx.misses + 1, why: "near"});
    }
  }
  out.prev = ["kg", "reps", "sets"].some(k => out[k] !== base[k]) ? base : null;
  return out;
}


// v3 policy: compare exposures at the same planned load and rep target before progressing.
// Loads follow the recorded weight and reps. The "힘들었음" feeling is a diary entry and never changes a
// prescription (user rule, 2026-12-28). Reported high fatigue or poor sleep only pauses an increase; it never
// takes back a weight that was lifted. Only pain goes back to an earlier dose.
function step(ex, rx, block, record = {}, policy = null) {
  if (!policy) return legacyStep(ex, rx, block);
  if (policy.version >= 4 && ex.strategy === "rungs") return stepRungs(ex, rx, block, record, policy);
  if (policy.version >= 4 && ex.strategy === "reps") return stepReps(ex, rx, block, record);
  if (policy.version >= 4) return ex.strategy ? stepRange(ex, rx, block, record, policy) : stepV4(ex, rx, block, record, policy);
  const regular = block.sets.filter(s => !s.extra && s.role !== "warmup");
  const tried = regular.filter(s => s.done);
  const extras = block.sets.filter(s => s.extra && s.role !== "warmup" && performed(s));
  const {gap_days, max_extra_sets, high_rep, exposures} = policy;
  const bodyweight = Boolean(ex.bodyweight);
  const fallback = {...rx, prev: null};
  const hold = (why, streak = 0) => ({...fallback, why, streak, misses: 0, jump_streak: 0});
  const c = record.recovery || {};
  if (c.discomfort === "yes" || c.fatigue === "high" || c.sleep === "poor" ||
      block.discomfort === "yes" ||
      block.sets.some(s => s.reason === "discomfort" || s.reason === "fatigue")) return hold("recovery");
  if (block.sets.some(s => s.reason === "equipment")) return hold("equipment");
  if (!tried.length) return rx;
  const anchor = regular[0].planned;
  const goal = lowerReps(anchor.reps);
  const plannedKg = loadOf(anchor, bodyweight) ?? rx.kg;
  // A weighted set with reps but no load cannot be judged.
  if (!bodyweight && tried.some(s => s.done.reps > 0 && loadOf(s.done, false) === null)) return hold("mixed");
  if (tried.some(s => s.done.reps > high_rep) || extras.length >= max_extra_sets) return hold("effort");
  // Weekly capped sessions are real training but are not equivalent to the uncapped prescription.
  if (regular.length < rx.sets && record.coach_week) return hold("weekly");
  if (rx.since && record.started_at && Date.parse(record.started_at) - Date.parse(rx.since) >= gap_days * 86400000) {
    return hold("gap");
  }
  // A skipped set with a specific reason is not a failed attempt.
  if (regular.some(s => !s.done && s.reason)) return hold("partial");
  const loads = tried.map(s => loadOf(s.done, bodyweight) ?? (bodyweight ? 0 : null));
  const ready = tried.length === regular.length && tried.every(s => judge(s, bodyweight) === "done");
  // Bodyweight: the added load stays as planned. Weighted: the load every set reached.
  const kg = bodyweight ? plannedKg : (ready ? Math.min(...loads) : plannedKg);
  const rir = tried.map(s => s.done.rir ?? block.rir ?? c.rir);
  const lowRir = rir.some(value => value !== undefined && value !== null && value < 2);
  const confirmedReserve = rir.every(value => Number.isInteger(value) && value >= 2);
  if (ready && lowRir) return hold("effort");
  const dims = value => ({kg: value.kg, reps: value.reps, sets: value.sets});
  const changed = value => ["kg", "reps", "sets"].some(k => value[k] !== rx[k]) ? dims(rx) : null;
  if (ready) {
    const same = kg === rx.kg && goal === rx.reps && regular.length === rx.sets;
    const heavier = !bodyweight && rx.kg !== null && kg > rx.kg;
    const streak = (same ? rx.streak || 0 : 0) + 1;
    const jumpStreak = confirmedReserve ? (same ? rx.jump_streak || 0 : 0) + 1 : 0;
    const base = {...rx, kg, reps: goal, sets: regular.length, streak, jump_streak: jumpStreak, misses: 0,
      why: heavier ? "heavier" : "evidence", prev: null};
    // Compound lifts progress after one clean session; isolation lifts wait for repeated evidence.
    const need = ex.compound ? 1 : exposures;
    if (streak < need) return {...base, prev: changed(base)};
    const clean = {...block, sets: regular.map(s => ({...s, state: "done",
      done: bodyweight ? s.done : {...s.done, kg}, planned: {...s.planned, reps: goal}}))};
    const next = legacyStep(ex, base, clean);
    if (next.kg > kg && kg > 0 && (next.kg - kg) / kg > policy.max_load_jump) {
      // When equipment has no smaller increment, require repeated explicit reserve at the old load.
      if (!ex.large_step_after_rir || jumpStreak < exposures) return {...base, why: heavier ? "heavier" : "load_step", prev: changed(base)};
      next.reps = lowerReps(ex.reps);
    }
    const out = {...next, streak: 0, jump_streak: 0};
    return {...out, prev: changed(out)};
  }
  if (tried.length !== regular.length) return hold("partial");
  if (!bodyweight && plannedKg !== null) {
    // Went heavier than planned and missed: the planned load still stands.
    if (loads.every(v => v >= plannedKg) && loads.some(v => v > plannedKg)) return hold("mixed");
    // Went lighter than planned: a miss at the planned load; three in a row lowers it.
    if (loads.some(v => v < plannedKg)) {
      const misses = (rx.misses || 0) + 1;
      const stepKg = ex.step_kg || ex.progress?.kg || 0;
      const lower = Math.max(ex.min_kg ?? stepKg, round2(plannedKg - stepKg));
      if (misses >= 3 && stepKg && lower < plannedKg) {
        const out = {...rx, kg: lower, misses: 0, streak: 0, jump_streak: 0, why: "deload"};
        return {...out, prev: changed(out)};
      }
      return {...rx, misses, streak: 0, jump_streak: 0, why: "under", prev: null};
    }
  }
  return {...legacyStep(ex, rx, {...block, sets: regular}), streak: 0};
}

// V4 prescriptions retain the old first-set fields for callers and carry the exact work-set goals.
function targetsOf(rx) {
  return Array.from({length: rx.sets}, (_, index) => ({
    ...(rx.targets?.[index] || {kg: rx.kg, reps: rx.reps}),
  }));
}

function withTargets(rx, targets) {
  return {...rx, kg: targets[0].kg, reps: targets[0].reps, sets: targets.length, targets};
}

function dimensions(rx) {
  const {kg, reps, sets} = rx;
  return {kg, reps, sets, ...(rx.targets ? {targets: targetsOf(rx)} : {})};
}

function sameTarget(a, b) {
  return Boolean(a && b && a.kg === b.kg && a.reps === b.reps);
}

function sameTargets(a, b) {
  return a.length === b.length && a.every((value, index) => sameTarget(value, b[index]));
}

function compareDose(a, b) {
  return (a.kg ?? 0) - (b.kg ?? 0) || a.reps - b.reps;
}

function recordedTarget(value, bodyweight) {
  return {kg: loadOf(value, bodyweight), reps: lowerReps(value.reps)};
}

function reduceDose(ex, planned, actual) {
  const step = ex.step_kg || ex.progress?.kg || 0;
  const low = lowerReps(ex.reps);
  const floor = ex.min_kg ?? step;
  if (!ex.bodyweight && step && planned.kg !== null && planned.kg > floor &&
      actual.reps < low) {
    return {kg: Math.max(floor, round2(planned.kg - step)), reps: low};
  }
  // If the load is known but reps fell, keep a feasible rep goal; minimum is one actual rep.
  return {kg: planned.kg, reps: Math.max(1, Math.min(planned.reps - 1, actual.reps || 1))};
}

function stepV4(ex, rx, block, record, policy) {
  const previous = targetsOf(rx);
  const regular = block.sets.filter(s => !s.extra && s.role !== "warmup");
  const extra = block.sets.filter(s => s.extra && s.role !== "warmup" && performed(s));
  const bodyweight = Boolean(ex.bodyweight);
  const recovery = record.recovery || {};
  const gap = policy.gap_days ?? 14;
  const highRep = policy.high_rep ?? 30;
  const exposures = policy.exposures ?? 2;
  const maxJump = policy.max_load_jump ?? 0.2;
  const successful = previous.map((_, i) => rx.successful?.[i] || null);
  const oldReserve = rx.reserve_streak || [];
  const reserve = previous.map(() => null);
  const misses = previous.map((_, i) => rx.set_misses?.[i] || 0);
  const [low, upper = low] = String(ex.reps).split("-").map(Number);
  const kgStep = ex.step_kg || ex.progress?.kg || 0;
  const repStep = ex.progress?.reps || 1;
  const repLimit = bodyweight ? Math.max(upper, highRep) : Math.max(upper, Math.min(highRep, upper + 3));
  const day = record.date || record.started_at?.slice(0, 10);

  function result(targets, why, from = previous) {
    return {...withTargets(rx, targets), why, successful, reserve_streak: reserve, set_misses: misses,
      streak: 0, jump_streak: 0, misses: Math.max(0, ...misses),
      prev: sameTargets(targets, from) ? null : dimensions(withTargets(rx, from))};
  }
  function safeTargets() {
    return previous.map((target, i) => successful[i] && compareDose(successful[i], target) < 0 ?
      successful[i] : target);
  }

  // Pain or equipment substitution invalidates a comparison.
  if (recovery.discomfort === "yes" || block.discomfort === "yes" || block.sets.some(s => s.reason === "discomfort")) {
    return result(safeTargets(), "recovery");
  }
  const tired = recovery.fatigue === "high" || recovery.sleep === "poor" || block.sets.some(s => s.reason === "fatigue");
  if (block.sets.some(s => s.reason === "equipment")) return result(previous, "equipment");
  if (!regular.some(s => s.done)) return result(previous, "partial");
  if (regular.some(s => s.done && s.done.reps > 0 &&
      (bodyweight ? s.done.kg !== null : !Number.isFinite(s.done.kg)))) return result(previous, "mixed");
  if (regular.some(s => s.done?.reps > highRep)) return result(previous, "effort");
  if (regular.length < previous.length && record.coach_week) return result(previous, "weekly");

  const actuals = previous.map((_, i) => regular[i]?.done ? recordedTarget(regular[i].done, bodyweight) : null);
  const made = previous.map((_, i) => Boolean(regular[i] && judge(regular[i], bodyweight) === "done"));
  const priorSuccess = successful.slice();
  const adopted = previous.map((target, i) => made[i] ? actuals[i] : target);
  for (let i = 0; i < adopted.length; i++) {
    if (made[i]) {
      successful[i] = actuals[i];
      misses[i] = 0;
    }
  }

  if (tired) return result(adopted, "recovery");
  // No missed-set penalty or increase when a work set is absent or stopped for time.
  if (regular.length !== previous.length || regular.some(s => !s.done || s.reason)) {
    return result(adopted, "partial");
  }
  const effort = regular.slice(0, previous.length).map(s => s.done.rir ?? block.rir ?? recovery.rir);
  if (effort.some(rir => rir !== undefined && rir !== null && rir < 2) ||
      extra.length >= (policy.max_extra_sets ?? 3)) {
    return result(adopted.map((target, i) => made[i] ? target : safeTargets()[i]), "effort");
  }
  if (rx.since && day && Date.parse(day) - Date.parse(rx.last_day || rx.since.slice(0, 10)) >= gap * 86400000) {
    return result(adopted.map((target, i) => made[i] ? target : safeTargets()[i]), "gap");
  }

  // When heavy first sets work but later sets fail, retain the successful dose and recover the
  // last proven dose for the failing slot. A public/offline seed may have no such evidence.
  if (!made.every(Boolean)) {
    const adjusted = adopted.map((target, i) => {
      if (made[i]) return target;
      const plan = recordedTarget(regular[i].planned, bodyweight);
      const actual = actuals[i];
      const prior = priorSuccess[i];
      misses[i] += 1;
      if (!bodyweight && plan.kg === null && actual.kg !== null) {
        return reduceDose(ex, {...plan, kg: actual.kg}, actual);
      }
      if (actual.reps > 0 && (actual.kg ?? 0) > (plan.kg ?? 0)) {
        return plan;
      }
      if (prior && compareDose(prior, plan) < 0) return {...prior, reps: Math.min(prior.reps, plan.reps)};
      if (actual.reps > 0 && (actual.kg ?? 0) < (plan.kg ?? 0)) {
        // An unmarked lighter set is not evidence that the intended heavier set failed.
        return misses[i] < 3 ? plan : {kg: actual.kg, reps: Math.min(actual.reps, plan.reps)};
      }
      if (prior && sameTarget(prior, plan) && misses[i] < 3 && actual.reps >= plan.reps - 2) return plan;
      return reduceDose(ex, plan, actual);
    });
    let why = "near";
    if (made.some(Boolean)) why = "backoff";
    else if (adjusted.some((target, i) => (target.kg ?? 0) < (previous[i].kg ?? 0))) why = "lighter";
    else if (adjusted.some((target, i) => target.reps < previous[i].reps)) why = "fewer_reps";
    else if (regular.some((set, i) => (actuals[i].kg ?? 0) > (loadOf(set.planned, bodyweight) ?? 0))) why = "mixed";
    else if (regular.some((set, i) => (actuals[i].kg ?? 0) < (loadOf(set.planned, bodyweight) ?? 0))) why = "under";
    return result(adjusted, why);
  }

  // At the upper rep range, two distinct sessions with explicitly recorded reserve at the
  // same load can authorize a larger equipment increment. A missing RIR never establishes reserve.
  for (let i = 0; i < actuals.length; i++) {
    const value = actuals[i];
    if (!Number.isInteger(effort[i]) || effort[i] < 2 || value.reps < upper || !day) continue;
    const old = oldReserve[i];
    const count = old?.kg === value.kg ? old.count + (old.day === day ? 0 : 1) : 1;
    reserve[i] = {kg: value.kg, count, day};
  }

  const needsConsolidation = actuals.slice(1).some(target => compareDose(target, actuals[0]) < 0);
  let largeTrial = false;
  let increasedKg = false;
  let increasedReps = false;
  let bridged = false;
  const next = actuals.map((value, i) => {
    if (largeTrial) return value;
    // Close a back-off gap before raising an already successful top set further.
    if (needsConsolidation && (i === 0 || compareDose(value, actuals[0]) >= 0)) return value;
    const nextKg = value.kg === null ? null : round2(value.kg + kgStep);
    const byReps = bodyweight || Boolean(ex.progress?.reps);
    const large = value.kg !== null && (value.kg <= 0 || kgStep / value.kg > maxJump);
    const wantsLoad = !bodyweight && kgStep > 0 && value.kg !== null && (!byReps || value.reps >= upper);
    const canRaise = wantsLoad && (!large || ((i === 0 || needsConsolidation) && reserve[i]?.count >= exposures));
    if (canRaise && (!needsConsolidation || nextKg <= actuals[0].kg)) {
      if (large) largeTrial = true;
      increasedKg = true;
      reserve[i] = null;
      // At a new load, keep the established target or use the safer lower end for a large step.
      const reps = large ? low : Math.max(low, Math.min(value.reps, ex.target_reps ?? low));
      return {kg: nextKg, reps};
    }
    const cap = needsConsolidation && value.kg === actuals[0].kg ? Math.min(repLimit, actuals[0].reps) : repLimit;
    if (value.reps < cap) {
      increasedReps = true;
      if (wantsLoad) bridged = true;
      return {kg: value.kg, reps: Math.min(cap, value.reps + repStep)};
    }
    return value;
  });
  const why = increasedKg ? "up_kg" : bridged ? "rep_bridge" : increasedReps ? "up_reps" :
    !sameTargets(actuals, previous) ? "actual" : actuals.some((value, i) =>
      !bodyweight && kgStep && value.kg !== null && (value.kg <= 0 || kgStep / value.kg > maxJump)) ? "load_step" : "top";
  return result(next, why, actuals);
}

// ---- range strategies: "double" (external load) and "ladder" (bodyweight variants, then added load) ----
// Exercises without `strategy` never reach this code.

// Epley relation, used only to convert reps between two nearby loads.
function repsAt(kg, reps, other) {
  return 30 * ((1 + reps / 30) * kg / other - 1);
}

// Reps to own before the next machine step: enough that the range floor is still reachable after the jump.
function topReps(ex, kg, cfg) {
  const [low, upper = low] = String(ex.reps).split("-").map(Number);
  const step = ex.step_kg || 0;
  if (ex.bodyweight || !step || !kg) return {top: upper, large: false};
  const need = Math.ceil(round2(repsAt(kg + step, low, kg)));
  return {top: Math.min(Math.max(upper, need), Math.max(upper, cfg.rep_cap)), large: need > cfg.rep_cap};
}

function clamp(value, low, high) {
  return Math.max(low, Math.min(high, value));
}

// First-day search: the next set's load from the set just done. null = no comparable set yet.
function calibrate(ex, done, form = false) {
  if (ex.strategy !== "double" || !done || !(done.reps > 0) || !Number.isFinite(done.kg)) return null;
  const [low, upper = low] = String(ex.reps).split("-").map(Number);
  const step = ex.step_kg || 0;
  if (!form && (done.reps > upper || done.reps === upper && !(done.rir < 2) || done.rir >= 4)) return round2(done.kg + step);
  if (form || done.reps < low) return Math.max(ex.min_kg ?? step, round2(done.kg - step));
  return done.kg;
}

function stepRange(ex, rx, block, record, policy) {
  const cfg = {...RANGE, ...(policy.range || {})};
  const previous = targetsOf(rx);
  const bodyweight = Boolean(ex.bodyweight);
  const regular = block.sets.filter(s => !s.extra && s.role !== "warmup");
  const extra = block.sets.filter(s => s.extra && s.role !== "warmup" && performed(s));
  const recovery = record.recovery || {};
  const [low, upper = low] = String(ex.reps).split("-").map(Number);
  const step = ex.step_kg || 0;
  const track = {...(rx.track || {})};
  const day = record.date || record.started_at?.slice(0, 10);
  const fill = (kg, reps) => previous.map(() => ({kg, reps}));

  function finish(targets, why, next = track, move = null) {
    return {...withTargets(rx, targets), why, track: next, misses: next.fails || 0, streak: 0, jump_streak: 0,
      prev: rx.kg === null && !bodyweight || sameTargets(targets, previous) ? null : dimensions(withTargets(rx, previous)),
      ...(move ? {move} : {})};
  }
  // One step easier: lighter with an equivalent rep goal, an easier variant, or (at the floor) fewer reps.
  function easier(kg, reps, why) {
    const average = reps.reduce((sum, r) => sum + r, 0) / reps.length;
    const lighter = round2(kg - step);
    if (!bodyweight && step && lighter >= (ex.min_kg ?? step)) {
      return finish(fill(lighter, clamp(Math.floor(repsAt(kg, average, lighter)) - 1, low, upper)), why, {guard: true});
    }
    if (bodyweight && step && kg > 0) return finish(fill(lighter > 0 ? lighter : null, low), why, {guard: true});
    if (ex.ladder && ex.stage > 1) return finish(previous, "prev_move", {}, "down");
    return finish(fill(rx.kg, clamp(Math.round(average), 1, upper)), "fewer_reps", {});
  }

  const painful = recovery.discomfort === "yes" || block.discomfort === "yes" || block.sets.some(s => s.reason === "discomfort");
  if (painful) return finish(previous, "pain");
  if (block.sets.some(s => s.reason === "equipment")) return finish(previous, "equipment");
  if (!regular.some(s => s.done)) return finish(previous, "partial");
  if (regular.some(s => s.done?.reps > 0 && (bodyweight ? s.done.kg !== null : !Number.isFinite(s.done.kg)))) return finish(previous, "mixed");
  const tired = recovery.fatigue === "high" || recovery.sleep === "poor" ||
    block.sets.some(s => s.reason === "fatigue");
  const badForm = regular.some(s => s.reason === "form");

  // First session: no prescribed load yet, so take the load the sets themselves point to.
  if (rx.kg === null && !bodyweight) {
    const tries = regular.filter(performed);
    if (!tries.length) return finish(previous, "partial");
    const good = tries.filter(s => s.reason !== "form" && s.done.reps >= low);
    if (!good.length) {
      const lightest = Math.min(...tries.map(s => s.done.kg));
      return finish(fill(Math.max(ex.min_kg ?? step, round2(lightest - step)), low), "calibrated", {});
    }
    const kg = Math.max(...good.map(s => s.done.kg));
    const at = good.filter(s => s.done.kg === kg);
    const {top, large} = topReps(ex, kg, cfg);
    const clear = !tired && !badForm && !large && at.length === tries.length && at.every(s => s.done.reps >= top);
    if (clear && step) return finish(fill(round2(kg + step), low), "calibrated", {});
    if (at.length < tries.length) return finish(fill(kg, low), "calibrated", {});
    return finish(previous.map((_, i) => ({kg, reps: at[i] ? Math.min(top, at[i].done.reps + (tired ? 0 : 1)) : low})), "calibrated", {});
  }

  const base = rx.kg ?? 0;
  if (badForm) {
    const count = (track.form || 0) + 1;
    if (count < cfg.form_days) return finish(previous, "form", {...track, form: count});
    const result = easier(base, [low], "form_lower");
    return result.why === "form_lower" ? {...withTargets(result, fill(result.kg, low)), prev: result.prev} : result;
  }
  if (tired) return finish(previous, "recovery");
  // A missing set or one stopped for time is not a failed attempt.
  if (regular.length < previous.length && record.coach_week) return finish(previous, "weekly");
  if (regular.length !== previous.length || regular.some(s => !s.done || s.reason)) return finish(previous, "partial");
  if (extra.length >= (policy.max_extra_sets ?? 3)) return finish(previous, "effort");

  const loads = regular.map(s => loadOf(s.done, bodyweight) ?? 0);
  const reps = regular.map(s => s.done.reps);
  let kg = base;
  if (Math.min(...loads) > base) {
    if (reps.some(r => r < low)) return finish(previous, "mixed");
    kg = Math.min(...loads);
    track.raised = {targets: previous, misses: 0};
  } else if (Math.max(...loads) < base) {
    const count = (track.under || 0) + 1;
    if (count < cfg.fail_days) return finish(previous, "under", {...track, under: count});
    const lighter = Math.min(...loads);
    return finish(reps.map(r => ({kg: bodyweight && !lighter ? null : lighter, reps: clamp(r, low, upper)})), "actual", {});
  }
  delete track.under;
  delete track.form;
  const shown = kg || !bodyweight ? kg : null;
  const reached = reps.map((r, i) => loads[i] >= kg ? r : 0);
  const total = reached.reduce((sum, r) => sum + r, 0);

  if (reached.some(r => r < low)) {
    // One bad day never lowers the dose, and a miss that still improves on the last miss is progress.
    const better = track.missed !== undefined && total > track.missed;
    if (track.raised) {
      const count = better ? track.raised.misses : track.raised.misses + 1;
      if (count < cfg.fail_days) return finish(previous, "after_raise", {...track, missed: total, raised: {...track.raised, misses: count}});
      return finish(track.raised.targets, "undo_raise", {guard: true});
    }
    const fails = better ? track.fails || 1 : (track.fails || 0) + 1;
    if (fails < cfg.fail_days) return finish(previous, "once", {...track, fails, missed: total});
    return easier(kg, reached, "lighter");
  }
  delete track.fails;
  delete track.missed;
  delete track.raised;

  const {top, large} = topReps(ex, kg, cfg);
  if (!ex.rungs && regular.some(s => { const rir = s.done.rir ?? block.rir ?? recovery.rir; return Number.isInteger(rir) && rir < cfg.min_rir; })) {
    return finish(reached.map(r => ({kg: shown, reps: Math.min(top, r)})), "effort");
  }
  if (reached.every(r => r >= top)) {
    const same = track.top?.kg === kg;
    const count = same ? track.top.count + (track.top.day === day ? 0 : 1) : 1;
    // Bodyweight steps, oversized plates and a load that failed before need a second day.
    // A ladder with fixed rep goals moves on after one full day (user rule, 2026-12-29).
    if (!ex.rungs && (bodyweight || large || track.guard) && count < cfg.confirm_days) {
      return finish(fill(shown, top), "confirm", {...track, top: {kg, count, day}});
    }
    if (ex.ladder && !ex.ladder_last) return finish(fill(shown, top), "next_move", {}, "up");
    if (!step) return finish(fill(shown, top), "top", {...track, top: {kg, count, day}});
    return finish(fill(round2(kg + step), low), "up_kg", {raised: {targets: fill(shown, top), misses: 0}});
  }
  delete track.top;
  if (ex.rungs) {
    const least = Math.min(...reached);
    const met = reached.every((r, i) => r >= previous[i].reps);
    return met ? finish(fill(shown, ex.rungs.find(value => value > least)), "rung_up", {}) : finish(previous, "rung_hold", {});
  }
  const best = track.best?.kg === kg ? track.best.total : 0;
  const stall = total > best ? 0 : (track.stall || 0) + 1;
  if (stall >= cfg.stall_days) return easier(kg, reached, "plateau");
  const targets = reached.map((r, i) => ({kg: shown,
    reps: Math.min(top, kg > base || r >= previous[i].reps ? r + 1 : previous[i].reps)}));
  return finish(targets, reached.every((r, i) => r >= previous[i].reps) ? "up_reps" : "in_range",
    {...track, stall, best: {kg, total: Math.max(best, total)}});
}

// ---- "rungs": machine lifts climb fixed rep goals (8 → 12 → 15), then one plate heavier from the bottom ----
// User rule, 2026-12-29. Every work set must reach the goal; effort and RIR are not consulted.
// 2026-12-30: barbells and dumbbells use it too with `no_deload` (a miss repeats the same load and reps, however
// often). `raise_rung` is where a new load starts; missing it right after the raise drops to the first rung instead.
function nextRung(ex, kg, reps) {
  const goal = ex.rungs.find(value => value > reps);
  return goal ? {kg, reps: goal} : {kg: round2(kg + ex.step_kg), reps: ex.raise_rung ?? ex.rungs[0]};
}

// Bodyweight reps: one more rep after every set reached the goal, otherwise the same goal until it is reached.
function stepReps(ex, rx, block, record) {
  const previous = targetsOf(rx);
  const goal = rx.reps;
  const regular = block.sets.filter(s => !s.extra && s.role !== "warmup");
  const recovery = record.recovery || {};
  function finish(reps, why) {
    const targets = previous.map(() => ({kg: rx.kg, reps}));
    return {...withTargets(rx, targets), why, misses: 0, streak: 0, jump_streak: 0,
      prev: sameTargets(targets, previous) ? null : dimensions(withTargets(rx, previous))};
  }
  if (recovery.discomfort === "yes" || block.discomfort === "yes" || block.sets.some(s => s.reason === "discomfort")) return finish(goal, "pain");
  if (block.sets.some(s => s.reason === "equipment")) return finish(goal, "equipment");
  if (regular.some(s => s.reason === "form")) return finish(goal, "form");
  if (regular.length < previous.length && record.coach_week) return finish(goal, "weekly");
  if (recovery.fatigue === "high" || recovery.sleep === "poor" || block.sets.some(s => s.reason === "fatigue")) return finish(goal, "recovery");
  if (regular.length !== previous.length || regular.some(s => !s.done || s.reason)) return finish(goal, "partial");
  const least = Math.min(...regular.map(s => s.done.reps));
  return least >= goal && regular.every(s => (s.done.added_kg ?? 0) >= (rx.kg ?? 0)) ? finish(least + 1, "up_reps") : finish(goal, "rung_hold");
}

function stepRungs(ex, rx, block, record, policy) {
  const cfg = {...RANGE, ...(policy.range || {})};
  const previous = targetsOf(rx);
  const low = ex.rungs[0], top = ex.rungs.at(-1);
  const regular = block.sets.filter(s => !s.extra && s.role !== "warmup");
  const recovery = record.recovery || {};
  const track = rx.track || {};

  function finish({kg, reps}, why, next = {}) {
    const targets = previous.map(() => ({kg, reps}));
    return {...withTargets(rx, targets), why, track: next, misses: next.fails || 0, streak: 0, jump_streak: 0,
      prev: rx.kg === null || sameTargets(targets, previous) ? null : dimensions(withTargets(rx, previous))};
  }
  const current = {kg: rx.kg, reps: rx.reps};
  const hold = (why, next = track) => finish(current, why, next);

  if (recovery.discomfort === "yes" || block.discomfort === "yes" || block.sets.some(s => s.reason === "discomfort")) return hold("pain");
  if (block.sets.some(s => s.reason === "equipment")) return hold("equipment");
  if (!regular.some(s => s.done)) return hold("partial");
  if (regular.some(s => s.done?.reps > 0 && !Number.isFinite(s.done.kg))) return hold("mixed");
  if (regular.some(s => s.reason === "form")) return hold("form");
  if (regular.length < previous.length && record.coach_week) return hold("weekly");
  // A missing set or one stopped for time is not a failed attempt.
  const tired = recovery.fatigue === "high" || recovery.sleep === "poor" || block.sets.some(s => s.reason === "fatigue");
  const goal = rungGoal(ex, regular, current);
  const chosen = goal !== current && !tired;
  if (regular.length !== previous.length || regular.some(s => !s.done || s.reason && s.reason !== "fatigue")) {
    return chosen && goal.kg < current.kg ? finish(goal, "actual") : hold("partial");
  }

  const kg = Math.min(...regular.map(s => s.done.kg ?? 0));
  const reps = Math.min(...regular.map(s => s.done.reps));
  const base = rx.kg ?? kg;
  // Tiredness pauses the next increase but keeps a heavier load that was lifted.
  if (tired) return kg > base && reps >= low ? finish({kg, reps: ex.rungs.findLast(r => r <= reps)}, "recovery") : hold("recovery");
  // Another load was picked and not finished on every set: repeat that load and goal next time.
  if (chosen && kg >= goal.kg && reps < goal.reps || chosen && kg < goal.kg && goal.kg < base) return finish(goal, "actual", goal.kg > base ? raisedTrack(ex, goal) : {});
  // A heavier start that was not kept, or a planned load that later sets dropped, leaves the plan as it is.
  const tried = regular.filter(s => (s.done.kg ?? 0) >= base).map(s => s.done.reps);
  if (ex.raise_rung && track.raised && !chosen && kg <= base && (kg < base || reps < rx.reps) && rx.reps > low) return finish({kg: rx.kg, reps: low}, "rung_down");
  if (!ex.no_deload && !chosen && tried.length && Math.max(...tried) < low) {
    if (kg > base) return hold("mixed");
    const fails = (track.fails || 0) + 1;
    if (fails < cfg.fail_days) return hold("once", {fails});
    const lighter = Math.max(ex.min_kg ?? ex.step_kg, round2(base - ex.step_kg));
    return finish(lighter < base ? {kg: lighter, reps: top} : {kg: base, reps: low}, "lighter");
  }
  if (rx.kg !== null && !chosen && (kg !== base || reps < rx.reps)) return hold(kg > base ? "mixed" : "rung_hold", {});
  if (chosen && kg < goal.kg) return hold("rung_hold", {});
  const next = nextRung(ex, kg, reps);
  return finish(next, rx.kg === null ? "calibrated" : kg > base ? "heavier" : next.kg > kg ? "up_kg" : kg < base ? "actual" : "rung_up", next.kg > base ? raisedTrack(ex, next) : {});
}

function raisedTrack(ex, goal) {
  return ex.raise_rung && goal.reps === ex.raise_rung ? {raised: true} : {};
}

// `strategy_from` keeps earlier records on the rule that was in force when they were lifted.
function activeEx(ex, day) {
  return ex.strategy && ex.strategy_from && (!day || day < ex.strategy_from) ? {...ex, strategy: undefined} : ex;
}

// Entering without lowering: move on only if every set already succeeded at the heaviest planned load, else start it at the first rung.
function keepLoad(ex, rx, targets) {
  const top = targets.reduce((a, b) => (b.kg ?? 0) > (a.kg ?? 0) ? b : a);
  const wins = targets.map((_, i) => rx.successful?.[i]);
  if (top.kg !== null && wins.every(w => w && w.kg >= top.kg && w.reps >= ex.rungs[0])) {
    return nextRung(ex, Math.min(...wins.map(w => w.kg)), Math.min(...wins.map(w => w.reps)));
  }
  return {kg: top.kg, reps: ex.rungs[0]};
}

// Enter the rung plan once: one load for all sets, continuing from the lightest proven set.
function enterRungs(ex, rx) {
  if (ex.strategy !== "rungs" || rx.on_rungs) return rx;
  const targets = targetsOf(rx);
  const proven = (rx.successful || []).filter(value => value && value.kg !== null).sort(compareDose)[0];
  const published = !rx.since && sameTargets(targets, targets.map(() => targets[0])) && ex.rungs.includes(targets[0].reps);
  const goal = ex.no_deload && !published ? keepLoad(ex, rx, targets) : proven && !ex.no_deload ? nextRung(ex, proven.kg, proven.reps) :
    published ? targets[0] : {kg: rx.kg, reps: ex.rungs[0]};
  const {successful, reserve_streak, set_misses, ...rest} = rx;
  return {...withTargets(rest, targets.map(() => ({...goal}))), on_rungs: true, track: raisedTrack(ex, goal), misses: 0, why: !proven && published ? rx.why : "rung_start", prev: null};
}

// Move the ladder pointer when the current variant asked for it; other variants keep their own records.
function climb(program, rx, id) {
  const {move, ...own} = rx[id];
  rx[id] = own;
  if (!move || !own.current) return;
  const {ladder, stage} = program.exercises[id];
  const next = Object.keys(program.exercises).find(key => program.exercises[key].ladder === ladder &&
    program.exercises[key].stage === stage + (move === "up" ? 1 : -1));
  if (!next) return;
  rx[id] = {...own, current: false};
  rx[next] = {...rx[next], current: true, why: "new_move", prev: null, track: {}};
}

// Which exercise of a routine slot to do now: the current ladder step, otherwise the first option.
function pick(options, current) {
  return options.find(id => current(id)) || options[0];
}

function rangeGap(ex, rx, days, policy) {
  const cfg = {...RANGE, ...(policy.range || {})};
  if (days < cfg.gap_days || rx.kg === null && !ex.bodyweight) return rx;
  const low = lowerReps(ex.reps);
  const step = ex.step_kg || 0;
  const back = days >= cfg.long_gap_days && step && (rx.kg ?? 0) - step >= (ex.bodyweight ? 0 : ex.min_kg ?? step);
  const targets = targetsOf(rx).map(({kg, reps}) => back ? {kg: ex.bodyweight && kg === step ? null : round2(kg - step), reps: low} :
    {kg, reps: Math.min(reps, Math.max(low, reps - 2))});
  return {...withTargets(rx, targets), why: "gap", prev: null, misses: 0, track: {}};
}

function firstAll(program) {
  return Object.fromEntries(Object.entries(program.exercises).map(([id, ex]) => {
    const rx = firstRx(ex);
    return [id, program.coach_policy?.version >= 4 ? withTargets(rx, targetsOf(rx)) : rx];
  }));
}

function dayGap(rx, day, policy, ex = null) {
  if (!policy || !rx.since || !day) return rx;
  const last = rx.last_day || rx.since.slice(0, 10);
  if (ex?.strategy === "rungs" && policy.version >= 4) {
    const cfg = {...RANGE, ...(policy.range || {})};
    const away = (Date.parse(day) - Date.parse(last)) / 86400000;
    if (away < cfg.long_gap_days || rx.kg === null) return rx;
    const kg = Math.max(ex.min_kg ?? ex.step_kg, round2(rx.kg - ex.step_kg));
    return {...withTargets(rx, targetsOf(rx).map(() => ({kg, reps: ex.rungs[0]}))), why: "gap", prev: null, misses: 0, track: {}};
  }
  if (ex?.strategy === "reps" && policy.version >= 4) return rx;
  if (ex?.strategy && policy.version >= 4) return rangeGap(ex, rx, (Date.parse(day) - Date.parse(last)) / 86400000, policy);
  if (Date.parse(day) - Date.parse(last) < (policy.gap_days ?? 14) * 86400000) return rx;
  if (policy.version >= 4) {
    const targets = targetsOf(rx).map((target, i) => {
      // An added set has no result of its own yet: after a break it follows the last set that has one.
      const success = rx.successful?.[i] || rx.successful?.slice(0, i).findLast(Boolean);
      return success && compareDose(success, target) < 0 ? success : target;
    });
    return {...withTargets(rx, targets), why: "gap", prev: null, streak: 0, misses: 0,
      jump_streak: 0, reserve_streak: [], set_misses: []};
  }
  // Revisit the last successfully prescribed dose without carrying an untested increase across a gap.
  return {...rx, ...(rx.prev && ["up_kg", "up_reps", "up_sets"].includes(rx.why) ? rx.prev : {}),
    why: "gap", prev: null, streak: 0, misses: 0, jump_streak: 0};
}

function replay(program, records, seed, through) {
  const rx = {...(seed || firstAll(program))};
  if (program.coach_policy?.version >= 4) {
    for (const [id, value] of Object.entries(rx)) rx[id] = withTargets(value, targetsOf(value));
  }
  // A deliberate program change starts on its effective date; historical records
  // must still be interpreted against the prescription in force at that time.
  const changes = seed ? [] : (program.set_changes || []).slice().sort((a, b) => a.date.localeCompare(b.date));
  function resize(current, sets) {
    if (!(program.coach_policy?.version >= 4)) return {...current, sets};
    const before = targetsOf(current);
    return {...withTargets(current, Array.from({length: sets}, (_, i) => before[i] || before[before.length - 1])),
      successful: Array.from({length: sets}, (_, i) => current.successful?.[i] || null)};
  }
  const initialized = new Set();
  for (const change of changes) {
    if (!rx[change.exercise] || initialized.has(change.exercise)) continue;
    rx[change.exercise] = resize(rx[change.exercise], change.from);
    initialized.add(change.exercise);
  }
  let changeIndex = 0;
  function applyChanges(day) {
    while (changeIndex < changes.length && changes[changeIndex].date <= day) {
      const change = changes[changeIndex++], current = rx[change.exercise];
      if (current) rx[change.exercise] = {...resize(current, change.to), streak: 0, jump_streak: 0,
        misses: 0, prev: null, ...(program.coach_policy?.version >= 4 ? {reserve_streak: [], set_misses: []} : {})};
    }
  }
  const policy = program.coach_policy;
  const latest = new Map();
  for (const r of records) {
    if (!latest.has(r.session_id) || latest.get(r.session_id).rev < r.rev) latest.set(r.session_id, r);
  }
  const history = [...latest.values()].filter(r => r.status !== "void" && r.kind === "strength" &&
    r.date >= program.start && (!through || r.date <= through))
    .sort((a, b) => Date.parse(a.started_at) - Date.parse(b.started_at) || (a.session_id < b.session_id ? -1 : 1));
  for (const record of history) {
    applyChanges(record.date);
    const seen = new Set();
    for (const block of record.blocks) {
      const id = block.exercise;
      let ex = program.exercises[id];
      // Exercises added on the day still move that exercise's prescription when it is in the program (2026-12-14).
      if (!ex || !block.sets?.length || !block.sets.some(s => s.done || s.reason)) continue;
      const pending = changes.slice(changeIndex).find(change => change.exercise === id);
      if (pending) ex = {...ex, sets: pending.from};
      // A second block of the same exercise in one session is extra volume, not a second exposure.
      if (seen.has(id)) continue;
      seen.add(id);
      ex = activeEx(ex, record.date);
      const previous = dayGap(enterRungs(ex, rx[id] || firstRx(ex)), record.date, policy, ex);
      const repeatedBlocks = policy ? record.blocks.filter(b => b !== block && b.exercise === id) : [];
      const repeated = repeatedBlocks.flatMap(b => b.sets || []).map(s => ({...s, extra: true}));
      const trained = block.sets.some(s => s.role !== "warmup" && s.done);
      const merged = {...block, sets: [...block.sets, ...repeated]};
      if (policy?.version >= 4 && repeatedBlocks.some(b => b.discomfort === "yes")) merged.discomfort = "yes";
      const result = step(ex, previous, merged, record, policy);
      rx[id] = trained ? {...result, since: record.started_at, last_day: record.date} : result;
      if (ex.ladder) climb(program, rx, id);
    }
  }
  if (through) applyChanges(through);
  for (const id in rx) {
    const ex = program.exercises[id] && activeEx(program.exercises[id], through);
    rx[id] = dayGap(ex ? enterRungs(ex, rx[id]) : rx[id], through, policy, ex);
  }
  return rx;
}

function cap(rx, review, id, day) {
  if (!review || day < review.start || day > review.end || review.exercise !== id) return rx;
  const sets = Math.min(rx.sets, review.max_sets);
  if (sets !== rx.sets && rx.targets) {
    return {...withTargets(rx, targetsOf(rx).slice(0, sets)), why: "weekly", prev: dimensions(rx)};
  }
  return sets === rx.sets ? rx : {...rx, sets, why: "weekly", prev: {kg: rx.kg, reps: rx.reps, sets: rx.sets}};
}

// One number per work set so load and reps can be compared: bodyweight counts reps, loads use the Epley estimate.
function okrValue(target, dose) {
  return target.kg === null ? dose.reps : dose.kg * (1 + Math.min(dose.reps, 30) / 30);
}

// Share of the way from the first comparable record to the target (0-1). 1 only after the target repeats on enough days.
function okrRate(target, first, top, done) {
  if (done) return 1;
  if (first === null) return 0;
  const goal = okrValue(target, target);
  return first >= goal ? .99 : Math.max(0, Math.min(.99, (top - first) / (goal - first)));
}

function okrProgress(okr, records, day) {
  if (!okr) return [];
  const latest = new Map();
  for (const record of records) {
    if (!latest.has(record.session_id) || latest.get(record.session_id).rev < record.rev) {
      latest.set(record.session_id, record);
    }
  }
  const history = [...latest.values()].filter(r => r.kind === "strength" && r.status !== "void" && r.date <= day)
    .sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at));
  return okr.periods.map(period => ({
    ...period, targets: period.targets.map(target => {
      const days = new Set();
      let recent = null;
      let best = null;
      let first = null;
      let top = null;
      for (const record of history) {
        if (record.date > period.end) continue;
        for (const block of record.blocks) {
          if (block.exercise !== target.exercise) continue;
          if (block.sets?.some(s => s.reason === "equipment")) continue;
          const work = (block.sets || []).filter(s => s.role !== "warmup" && performed(s));
          for (const set of work) {
            const {kg, reps} = set.done;
            if (target.kg === null ? (kg !== null || set.done.added_kg > 0) : !Number.isFinite(kg)) continue;
            if (!best || kg > best.kg || (kg === best.kg && reps > best.reps)) {
              best = {kg, reps, extra: Boolean(set.extra), date: record.date};
            }
          }
          const sets = (block.sets || []).filter(s => !s.extra && s.role !== "warmup").slice(0, target.sets);
          if (sets.length !== target.sets || sets.some(s => s.reason === "equipment" || !performed(s))) continue;
          if (target.kg === null ? sets.some(s => s.done.kg !== null || s.done.added_kg > 0) :
              sets.some(s => !Number.isFinite(s.done.kg))) continue;
          const kg = target.kg === null ? null : Math.min(...sets.map(s => s.done.kg));
          const reps = Math.min(...sets.map(s => s.done.reps));
          if (!recent) recent = {kg, reps, date: record.date};
          first = okrValue(target, {kg, reps}); // history runs newest → oldest, so the last one kept is the start
          top = Math.max(top ?? first, first);
          if (record.date >= okr.start && (target.kg === null || kg >= target.kg) && reps >= target.reps) days.add(record.date);
        }
      }
      return {...target, recent, best, hits: days.size,
        rate: okrRate(target, first, top, days.size >= (okr.check_days || 2))};
    }),
  }));
}

return {WHY, RANGE, calibrate, pick, firstRx, legacyStep, step, replay, cap, lowerReps, loadOf, okrProgress, judge, judgeIn, goalOf, performed, targetsOf};
})();

if (typeof module !== "undefined") {
  module.exports = GymCoach;
  if (require.main === module) {
    const {program, records, through, review, step, okr} = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
    const result = okr ? GymCoach.okrProgress(okr, records, through) :
      step ? GymCoach.step(...step) : GymCoach.replay(program, records, null, through);
    if (!okr && review) {
      for (const id in result) result[id] = GymCoach.cap(result[id], review, id, through);
    }
    process.stdout.write(JSON.stringify(result));
  }
}
