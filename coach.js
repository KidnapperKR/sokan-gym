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
};
const round2 = value => Math.round(value * 100) / 100;

function firstRx(ex) {
  return {kg: ex.kg ?? null, reps: ex.target_reps ?? lowerReps(ex.reps), sets: ex.sets, misses: 0, why: "start", since: null, prev: null};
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
function step(ex, rx, block, record = {}, policy = null) {
  if (!policy) return legacyStep(ex, rx, block);
  if (policy.version >= 4) return stepV4(ex, rx, block, record, policy);
  const regular = block.sets.filter(s => !s.extra && s.role !== "warmup");
  const tried = regular.filter(s => s.done);
  const extras = block.sets.filter(s => s.extra && s.role !== "warmup" && performed(s));
  const {gap_days, max_extra_sets, high_rep, exposures} = policy;
  const bodyweight = Boolean(ex.bodyweight);
  const fallback = {...rx, prev: null};
  const hold = (why, streak = 0) => ({...fallback, why, streak, misses: 0, jump_streak: 0});
  const c = record.recovery || {};
  if (c.discomfort === "yes" || c.fatigue === "high" || c.sleep === "poor" ||
      block.discomfort === "yes" || record.feeling === "힘들었음" ||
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

  // Explicit pain/recovery or equipment substitution invalidates a comparison.
  if (recovery.discomfort === "yes" || recovery.fatigue === "high" || recovery.sleep === "poor" ||
      record.feeling === "힘들었음" || block.discomfort === "yes" ||
      block.sets.some(s => s.reason === "discomfort" || s.reason === "fatigue")) {
    return result(safeTargets(), "recovery");
  }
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

function firstAll(program) {
  return Object.fromEntries(Object.entries(program.exercises).map(([id, ex]) => {
    const rx = firstRx(ex);
    return [id, program.coach_policy?.version >= 4 ? withTargets(rx, targetsOf(rx)) : rx];
  }));
}

function dayGap(rx, day, policy) {
  if (!policy || !rx.since || !day) return rx;
  const last = rx.last_day || rx.since.slice(0, 10);
  if (Date.parse(day) - Date.parse(last) < (policy.gap_days ?? 14) * 86400000) return rx;
  if (policy.version >= 4) {
    const targets = targetsOf(rx).map((target, i) => {
      const success = rx.successful?.[i];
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
      const previous = dayGap(rx[id] || firstRx(ex), record.date, policy);
      const repeatedBlocks = policy ? record.blocks.filter(b => b !== block && b.exercise === id) : [];
      const repeated = repeatedBlocks.flatMap(b => b.sets || []).map(s => ({...s, extra: true}));
      const trained = block.sets.some(s => s.role !== "warmup" && s.done);
      const merged = {...block, sets: [...block.sets, ...repeated]};
      if (policy?.version >= 4 && repeatedBlocks.some(b => b.discomfort === "yes")) merged.discomfort = "yes";
      const result = step(ex, previous, merged, record, policy);
      rx[id] = trained ? {...result, since: record.started_at, last_day: record.date} : result;
    }
  }
  if (through) applyChanges(through);
  for (const id in rx) rx[id] = dayGap(rx[id], through, policy);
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
          if (record.date >= okr.start && (target.kg === null || kg >= target.kg) && reps >= target.reps) days.add(record.date);
        }
      }
      return {...target, recent, best, hits: days.size};
    }),
  }));
}

return {WHY, firstRx, legacyStep, step, replay, cap, lowerReps, loadOf, okrProgress, judge, performed, targetsOf};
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
