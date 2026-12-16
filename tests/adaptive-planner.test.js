"use strict";

const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const test = require("node:test");
const generator = require("../problem-generator.js");
const analytics = require("../learning-analytics.js");
const planner = require("../adaptive-planner.js");

function seededRandom(seed) {
  let value = seed >>> 0;
  return function next() {
    value += 0x6D2B79F5;
    let result = value;
    result = Math.imul(result ^ result >>> 15, result | 1);
    result ^= result + Math.imul(result ^ result >>> 7, result | 61);
    return ((result ^ result >>> 14) >>> 0) / 4294967296;
  };
}

function mockProfile(evaluations = {}, attemptCount = 60, now = new Date("2026-09-11T10:00:00+08:00")) {
  const tags = Object.keys(evaluations);
  const recentAttempts = Array.from({ length: attemptCount }, (_, index) => {
    const skillTag = tags.length ? tags[index % tags.length] : "basic_addition";
    const date = new Date(now);
    date.setDate(date.getDate() - Math.floor(index / 12));
    return {
      eventId: `mock:${index}`,
      timestamp: date.toISOString(),
      dateKey: analytics.dateKey(date),
      questionType: analytics.SKILL_DEFINITIONS[skillTag]?.family || "calculation",
      skillTags: [skillTag],
      difficultyBand: "core",
      cognitiveLoad: "medium",
      firstTryCorrect: true,
      hintsUsed: 0,
      maxHintLevelUsed: 0,
      totalAttempts: 1,
      finalCorrect: true,
      responseTimeSeconds: 12,
      rawResponseTimeSeconds: 12,
      sessionId: `mock-day-${Math.floor(index / 12)}`
    };
  });
  const skillStats = {};
  Object.entries(evaluations).forEach(([skillTag, values]) => {
    skillStats[skillTag] = {
      skillTag,
      label: analytics.SKILL_DEFINITIONS[skillTag]?.label || skillTag,
      skillFamily: analytics.SKILL_DEFINITIONS[skillTag]?.family || "other",
      sampleCount: values.sampleCount || 20,
      recentSampleCount: values.recentSampleCount || 15,
      activeDays: values.activeDays || 4,
      recentActiveDays: values.recentActiveDays || 3,
      proficiencyStatus: values.proficiencyStatus || "growing",
      difficultyFit: values.difficultyFit || "just_right",
      recommendedAction: values.recommendedAction || "more_practice",
      confidence: values.confidence || "high",
      confidenceScore: values.confidence === "low" ? 0.3 : values.confidence === "medium" ? 0.65 : 0.9,
      lastPracticedAt: values.lastPracticedAt || new Date(now.getTime() - 86400000).toISOString()
    };
  });
  return analytics.ensureLearningProfile({
    schemaVersion: analytics.SCHEMA_VERSION,
    createdAt: new Date(now.getTime() - 86400000 * 7).toISOString(),
    updatedAt: now.toISOString(),
    recentAttempts,
    skillStats,
    dailySummaries: {},
    lastEvaluationAt: now.toISOString()
  }, now);
}

function roleItems(plan, role) {
  return plan.items.filter((item) => item.selectionRole === role);
}

function longestHighRun(items) {
  let current = 0;
  let longest = 0;
  items.forEach((item) => {
    current = item.problem.metadata.cognitiveLoad === "high" ? current + 1 : 0;
    longest = Math.max(longest, current);
  });
  return longest;
}

function expectedAnswer(problem) {
  if (problem.kind === "compare") {
    const left = generator.evaluateSequence(problem.comparison.left.operands, problem.comparison.left.operators).result;
    const right = generator.evaluateSequence(problem.comparison.right.operands, problem.comparison.right.operators).result;
    return left > right ? ">" : left < right ? "<" : "=";
  }
  if (problem.kind === "pattern") return problem.sequence[problem.missingIndex];
  if (problem.kind === "missing") return problem.operands[problem.missingIndex];
  return generator.evaluateSequence(problem.operands, problem.operators).result;
}

function validatePlan(plan, options, failures) {
  const prompts = new Set();
  const skillCounts = {};
  const familyCounts = {};
  const tooHardReviewCounts = {};
  plan.items.forEach((item) => {
    const problem = item.problem;
    const fail = (name) => { failures[name] = (failures[name] || 0) + 1; };
    if (expectedAnswer(problem) !== problem.answer) fail("math");
    if (problem.kind === "normal") {
      const range = Math.max(problem.left, problem.right, problem.answer);
      if (range <= 10 || problem.right <= 1 ||
          (problem.operator === "+" ? problem.left <= 1 : problem.left === problem.right)) fail("trivialCalculation");
      if (range <= 20 && !(item.selectionRole === "review" && problem.metadata.adaptiveApplied)) fail("smallNonReview");
      if (problem.hasCarry !== problem.metadata.requiresCarry || problem.hasBorrow !== problem.metadata.requiresBorrow) fail("regroupMetadata");
    }
    const values = [...(problem.operands || []), ...(problem.intermediates || [])];
    if (values.some((value) => !Number.isInteger(value) || value < 0 || value > 100)) fail("range");
    if (problem.answerType === "number" && (!Number.isInteger(problem.answer) || problem.answer < 0 || problem.answer > 100)) fail("answerRange");
    if (options.mode === "add" && problem.operators.some((operator) => operator !== "+")) fail("mode");
    if (options.mode === "sub" && problem.operators.some((operator) => operator !== "-")) fail("mode");
    if (options.kind !== "mix" && problem.kind !== options.kind) fail("kind");
    if (!generator.getAllowedKinds(options.difficulty, options.mode).includes(problem.kind)) fail("difficultyKind");
    if (options.difficulty === "easy") {
      if (problem.kind === "missing" && problem.operators.length !== 1) fail("easyBoundary");
      if (problem.kind === "compare" && problem.comparisonStructure !== "number-number") fail("easyBoundary");
      if (problem.kind === "chain" && !["++", "--"].includes(problem.chainStructure)) fail("easyBoundary");
      if (problem.kind === "pattern" && problem.patternType !== "constant-step") fail("easyBoundary");
    }
    if (!problem.metadata.selectionRole || !problem.metadata.selectionReason) fail("selectionMetadata");
    if (prompts.has(problem.prompt)) fail("duplicatePrompt");
    prompts.add(problem.prompt);
    const skill = problem.metadata.selectedSkillTag;
    const family = analytics.SKILL_DEFINITIONS[skill]?.family || "other";
    skillCounts[skill] = (skillCounts[skill] || 0) + 1;
    familyCounts[family] = (familyCounts[family] || 0) + 1;
    if (item.selectionRole === "challenge") {
      const source = problem.metadata.selectionSourceEvaluation;
      if (!source || source.difficultyFit === "too_hard" || source.confidence !== "high" || !["proficient", "mastered"].includes(source.proficiencyStatus)) {
        fail("invalidChallengeSource");
      }
      if (problem.metadata.skillTags.some((tag) => plan._testProfile?.skillStats?.[tag]?.difficultyFit === "too_hard")) fail("tooHardChallenge");
    }
    if (item.selectionRole === "review" && problem.metadata.selectionSourceEvaluation?.difficultyFit === "too_hard") {
      const sourceSkill = problem.metadata.selectionSourceSkill;
      tooHardReviewCounts[sourceSkill] = (tooHardReviewCounts[sourceSkill] || 0) + 1;
      if (problem.metadata.selectionReason.startsWith("step-back prerequisite review") === false) fail("missingStepBack");
    }
  });
  if (options.kind === "mix" && Object.values(skillCounts).some((count) => count > planner.ADAPTIVE_CONFIG.maxSameSkillPerPlan)) {
    failures.skillRepeat = (failures.skillRepeat || 0) + 1;
  }
  if (options.kind === "mix" && Object.values(familyCounts).some((count) => count > planner.ADAPTIVE_CONFIG.maxSameFamilyPerPlan)) {
    failures.familyRepeat = (failures.familyRepeat || 0) + 1;
  }
  if (Object.values(tooHardReviewCounts).some((count) => count > planner.ADAPTIVE_CONFIG.maxTooHardSkillPerPlan)) {
    failures.tooHardRepeat = (failures.tooHardRepeat || 0) + 1;
  }
  if (options.kind === "mix" && longestHighRun(plan.items) > planner.ADAPTIVE_CONFIG.maxConsecutiveHighLoad) {
    failures.highRun = (failures.highRun || 0) + 1;
  }
}

function planFor(profile, seed = 1, options = { difficulty: "medium", mode: "mix", kind: "mix" }, count = 6) {
  const plan = planner.buildAdaptivePracticePlan(options, count, profile, seededRandom(seed), new Date("2026-09-11T10:00:00+08:00"), count);
  Object.defineProperty(plan, "_testProfile", { value: profile, enumerable: false });
  return plan;
}

function reportPlan(plan) {
  return plan.items.map((item) => ({
    question: item.problem.prompt,
    role: item.selectionRole,
    skillTag: item.selectedSkillTag,
    cognitiveLoad: item.problem.metadata.cognitiveLoad,
    difficultyBand: item.problem.metadata.difficultyBand,
    selectionReason: item.selectionReason,
    sourceSkill: item.problem.metadata.selectionSourceSkill
  }));
}

test("fourteen adaptive behavior scenarios", () => {
  const results = {};

  const cold = planFor(analytics.createLearningProfile(), 101);
  assert.equal(cold.adaptiveShare, 0);
  assert.ok(cold.items.every((item) => item.selectionReason === "cold-start fallback"));
  results.A = "冷启动完全使用第一阶段均衡序列";

  const masteredBorrow = mockProfile({
    borrow_subtraction: { proficiencyStatus: "mastered", difficultyFit: "too_easy", recommendedAction: "increase_challenge", confidence: "high" },
    gap_one_step: { proficiencyStatus: "growing", difficultyFit: "just_right", recommendedAction: "more_practice", confidence: "high" }
  });
  const planB = planFor(masteredBorrow, 102);
  assert.ok(roleItems(planB, "warmup").some((item) => item.selectedSkillTag === "borrow_subtraction") ||
    roleItems(planB, "challenge").some((item) => ["borrow_subtraction", "two_step_subtract"].includes(item.selectedSkillTag)));
  assert.ok(roleItems(planB, "core").filter((item) => item.selectedSkillTag === "borrow_subtraction").length <= 1);
  results.B = "已掌握退位减法转为维护热身或安全挑战";

  const hardGap = mockProfile({
    gap_two_step: { proficiencyStatus: "learning", difficultyFit: "too_hard", recommendedAction: "step_back", confidence: "high" },
    borrow_subtraction: { proficiencyStatus: "growing", difficultyFit: "just_right", recommendedAction: "more_practice", confidence: "high" }
  });
  const planC = planFor(hardGap, 103);
  assert.ok(roleItems(planC, "review").some((item) => item.selectedSkillTag === "gap_one_step"));
  assert.ok(roleItems(planC, "challenge").every((item) => !item.problem.metadata.skillTags.includes("gap_two_step")));
  results.C = "两步找缺口偏难时复练一步找缺口，且不进入挑战";

  const easyCarry = mockProfile({
    carry_addition: { proficiencyStatus: "proficient", difficultyFit: "too_easy", recommendedAction: "increase_challenge", confidence: "high" },
    borrow_subtraction: { proficiencyStatus: "growing", difficultyFit: "just_right", recommendedAction: "more_practice", confidence: "high" }
  });
  const planD = planFor(easyCarry, 104);
  assert.ok(roleItems(planD, "challenge").some((item) => ["carry_addition", "two_step_add"].includes(item.selectedSkillTag)));
  assert.ok(roleItems(planD, "core").filter((item) => item.selectedSkillTag === "carry_addition").length <= 1);
  results.D = "进位加法偏简单时减少普通主练并进入挑战候选";

  const manyGrowing = mockProfile({
    borrow_subtraction: { proficiencyStatus: "growing", difficultyFit: "just_right", recommendedAction: "more_practice", confidence: "high" },
    gap_one_step: { proficiencyStatus: "growing", difficultyFit: "just_right", recommendedAction: "more_practice", confidence: "high" },
    two_step_subtract: { proficiencyStatus: "growing", difficultyFit: "just_right", recommendedAction: "more_practice", confidence: "high" },
    comparison_expression_number: { proficiencyStatus: "growing", difficultyFit: "just_right", recommendedAction: "more_practice", confidence: "high" }
  });
  const planE = planFor(manyGrowing, 105);
  assert.ok(new Set(roleItems(planE, "core").map((item) => item.selectedSkillTag)).size >= 2);
  results.E = "多个成长技能分摊主练位置";

  const oldProficient = mockProfile({
    basic_subtraction: { proficiencyStatus: "proficient", difficultyFit: "just_right", recommendedAction: "keep", confidence: "high", lastPracticedAt: "2026-08-25T10:00:00+08:00" },
    gap_one_step: { proficiencyStatus: "growing", difficultyFit: "just_right", recommendedAction: "more_practice", confidence: "high" }
  });
  const planF = planFor(oldProficient, 106);
  assert.ok(roleItems(planF, "warmup").some((item) => item.selectedSkillTag === "basic_subtraction"));
  results.F = "长期未练的熟练技能进入维护热身";

  const lowData = mockProfile({
    carry_addition: { proficiencyStatus: "growing", difficultyFit: "just_right", recommendedAction: "more_practice", confidence: "low" }
  }, 8);
  const planG = planFor(lowData, 107);
  assert.equal(planG.adaptiveShare, 0.25);
  assert.ok(planG.items.filter((item) => item.problem.metadata.adaptiveApplied).length <= 2);
  assert.equal(planner.summarizeAdaptivePlan(planG).personalized, false);
  assert.match(planner.summarizeAdaptivePlan(planG).observations[0], /均衡练习/);
  results.G = "低数据只启用约25%轻量个性化";

  const allStrong = mockProfile({
    carry_addition: { proficiencyStatus: "mastered", difficultyFit: "too_easy", recommendedAction: "increase_challenge", confidence: "high" },
    borrow_subtraction: { proficiencyStatus: "mastered", difficultyFit: "too_easy", recommendedAction: "increase_challenge", confidence: "high" },
    gap_one_step: { proficiencyStatus: "proficient", difficultyFit: "too_easy", recommendedAction: "increase_challenge", confidence: "high" }
  });
  const planH = planFor(allStrong, 108);
  assert.equal(planner.summarizeAdaptivePlan(planH).personalized, true);
  assert.ok(roleItems(planH, "warmup").length >= 1);
  assert.ok(roleItems(planH, "challenge").length >= 1);
  assert.ok(planH.items.filter((item) => item.problem.metadata.cognitiveLoad === "high").length <= 3);
  results.H = "整体表现好时仍保留热身且不突破巡航负荷上限";

  const manyHard = mockProfile({
    gap_two_step: { proficiencyStatus: "learning", difficultyFit: "too_hard", recommendedAction: "step_back", confidence: "high" },
    two_step_mixed: { proficiencyStatus: "learning", difficultyFit: "too_hard", recommendedAction: "step_back", confidence: "high" },
    pattern_progressive: { proficiencyStatus: "learning", difficultyFit: "too_hard", recommendedAction: "step_back", confidence: "high" }
  });
  const planI = planFor(manyHard, 109);
  assert.equal(roleItems(planI, "challenge").length, 0);
  assert.ok(roleItems(planI, "review").every((item) => !item.problem.metadata.skillTags.includes("gap_two_step")));
  results.I = "多个偏难技能使挑战回退主练，复练使用前置技能";

  const planJ = planFor(easyCarry, 110, { difficulty: "medium", mode: "sub", kind: "mix" });
  assert.ok(planJ.items.every((item) => item.problem.operators.every((operator) => operator === "-")));
  results.J = "只练减法时绝不生成加法";

  const planK = planFor(manyGrowing, 111, { difficulty: "medium", mode: "mix", kind: "chain" });
  assert.ok(planK.items.every((item) => item.problem.kind === "chain"));
  results.K = "指定两步题时只在两步题内部自适应";

  const storageMap = new Map();
  const storage = {
    getItem: (key) => storageMap.get(key) || null,
    setItem: (key, value) => storageMap.set(key, value),
    removeItem: (key) => storageMap.delete(key)
  };
  const firstPlan = planner.loadOrCreateAdaptivePlan(storage, { difficulty: "medium", mode: "mix", kind: "mix" }, 6, 6, manyGrowing, seededRandom(112), new Date("2026-09-11T10:00:00+08:00"));
  const restoredPlan = planner.loadOrCreateAdaptivePlan(storage, { difficulty: "medium", mode: "mix", kind: "mix" }, 6, 6, manyGrowing, seededRandom(999), new Date("2026-09-11T12:00:00+08:00"));
  assert.equal(restoredPlan.planId, firstPlan.planId);
  assert.deepEqual(restoredPlan.items.map((item) => item.problem.prompt), firstPlan.items.map((item) => item.problem.prompt));
  results.L = "刷新后恢复同一个计划和顺序";

  const completedId = firstPlan.items[0].problemId;
  const completedProfile = analytics.ensureLearningProfile({ ...manyGrowing, recentAttempts: [
    ...manyGrowing.recentAttempts,
    { ...manyGrowing.recentAttempts[0], eventId: "completed", problemId: completedId }
  ] });
  const resumed = planner.loadOrCreateAdaptivePlan(storage, { difficulty: "medium", mode: "mix", kind: "mix" }, 6, 6, completedProfile, seededRandom(113), new Date("2026-09-11T13:00:00+08:00"));
  assert.ok(resumed.currentIndex >= 1);
  assert.notEqual(planner.getCurrentPlanProblem(resumed).metadata.adaptiveProblemId, completedId);
  results.M = "完成一题后刷新会跳过已记录题目";

  const changed = planner.loadOrCreateAdaptivePlan(storage, { difficulty: "medium", mode: "add", kind: "mix" }, 6, 6, manyGrowing, seededRandom(114), new Date("2026-09-11T14:00:00+08:00"));
  assert.notEqual(changed.planId, firstPlan.planId);
  assert.ok(changed.items.every((item) => item.problem.operators.every((operator) => operator === "+")));
  results.N = "设置签名改变后重建计划并服从新设置";

  const nextDay = planner.loadOrCreateAdaptivePlan(storage, { difficulty: "medium", mode: "add", kind: "mix" }, 6, 6, manyGrowing, seededRandom(115), new Date("2026-09-12T10:00:00+08:00"));
  assert.notEqual(nextDay.planId, changed.planId);
  assert.equal(nextDay.dateKey, "2026-09-12");
  results.dateRollover = "日期变化后旧计划过期并生成当天新计划";

  results.roleAllocations = {};
  results.roleAllocationsWithChallenge = {};
  for (let count = 5; count <= 20; count += 1) {
    const allocationPlan = planFor(manyGrowing, 200 + count, { difficulty: "medium", mode: "mix", kind: "mix" }, count);
    const counts = planner.summarizeAdaptivePlan(allocationPlan).counts;
    assert.equal(Object.values(counts).reduce((sum, value) => sum + value, 0), count);
    assert.ok(counts.warmup >= 1);
    assert.ok(counts.core >= 1);
    results.roleAllocations[count] = counts;

    const challengeAllocationPlan = planFor(easyCarry, 400 + count, { difficulty: "medium", mode: "mix", kind: "mix" }, count);
    const challengeCounts = planner.summarizeAdaptivePlan(challengeAllocationPlan).counts;
    assert.equal(Object.values(challengeCounts).reduce((sum, value) => sum + value, 0), count);
    assert.ok(challengeCounts.warmup >= 1);
    assert.ok(challengeCounts.core >= 1);
    assert.ok(challengeCounts.review >= 1);
    assert.ok(challengeCounts.challenge >= 1);
    results.roleAllocationsWithChallenge[count] = challengeCounts;
  }
  results.samplePlans = {
    coldStart: reportPlan(cold),
    mixedAbility: reportPlan(planE),
    mostlyMastered: reportPlan(planH)
  };

  fs.writeFileSync(path.join(__dirname, "adaptive-scenarios-report.json"), `${JSON.stringify(results, null, 2)}\n`);
});

function learningEvent(skillTag, index, date, quality) {
  const roll = ((index * 37 + skillTag.length * 11) % 100) / 100;
  const firstTryCorrect = roll < quality;
  const hintLevel = firstTryCorrect ? 0 : quality > 0.55 ? 1 : 2;
  return {
    eventId: `trajectory:${date}:${index}:${skillTag}`,
    timestamp: `${date}T10:${String(index).padStart(2, "0")}:00+08:00`,
    dateKey: date,
    difficulty: "medium",
    questionType: analytics.SKILL_DEFINITIONS[skillTag]?.family || "calculation",
    skillTags: [skillTag],
    difficultyBand: quality > 0.82 && index % 2 === 0 ? "challenge" : "core",
    cognitiveLoad: quality < 0.5 ? "high" : "medium",
    stepCount: skillTag.startsWith("two_step") || skillTag === "gap_two_step" ? 2 : 1,
    requiresCarry: skillTag === "carry_addition",
    requiresBorrow: skillTag === "borrow_subtraction",
    operationMode: skillTag.includes("addition") ? "add" : "mixed",
    firstTryCorrect,
    totalAttempts: firstTryCorrect ? 1 : hintLevel + 1,
    hintsUsed: hintLevel,
    maxHintLevelUsed: hintLevel,
    finalCorrect: true,
    responseTimeSeconds: firstTryCorrect ? 12 : 28,
    rawResponseTimeSeconds: firstTryCorrect ? 12 : 28,
    sessionId: `trajectory:${date}`
  };
}

test("fourteen-day adaptive trajectory changes gradually", () => {
  const rng = seededRandom(20260911);
  let profile = analytics.createLearningProfile("2026-08-25T00:00:00+08:00");
  const initialSkills = {
    carry_addition: 0.96,
    borrow_subtraction: 0.70,
    gap_one_step: 0.68,
    gap_two_step: 0.35,
    two_step_subtract: 0.66,
    pattern_fixed: 0.65
  };
  let seedIndex = 0;
  Object.entries(initialSkills).forEach(([skillTag, quality]) => {
    for (let item = 0; item < 15; item += 1) {
      const date = `2026-08-${String(25 + Math.floor(item / 5)).padStart(2, "0")}`;
      profile = analytics.recordLearningEvent(profile, learningEvent(skillTag, seedIndex++, date, quality + (item % 5) * 0.01)).profile;
    }
  });

  const days = [];
  for (let dayIndex = 0; dayIndex < 14; dayIndex += 1) {
    const now = new Date(`2026-09-${String(dayIndex + 1).padStart(2, "0")}T10:00:00+08:00`);
    const plan = planner.buildAdaptivePracticePlan({ difficulty: "medium", mode: "mix", kind: "mix" }, 6, profile, rng, now, 6);
    const roles = { warmup: [], core: [], review: [], challenge: [] };
    plan.items.forEach((item, itemIndex) => {
      roles[item.selectionRole].push(item.selectedSkillTag);
      const base = initialSkills[item.selectedSkillTag] === undefined ? 0.66 : initialSkills[item.selectedSkillTag];
      const quality = Math.min(0.97, base + dayIndex * 0.025 + (itemIndex % 3) * 0.015);
      profile = analytics.recordLearningEvent(profile, learningEvent(item.selectedSkillTag, seedIndex++, analytics.dateKey(now), quality)).profile;
    });
    const watched = ["carry_addition", "borrow_subtraction", "gap_one_step", "gap_two_step", "two_step_subtract", "pattern_fixed"];
    const states = Object.fromEntries(watched.map((skillTag) => [skillTag, analytics.getSkillEvaluation(profile, skillTag)]));
    days.push({
      date: analytics.dateKey(now),
      roles,
      highLoadCount: plan.items.filter((item) => item.problem.metadata.cognitiveLoad === "high").length,
      states,
      increaseChallenge: watched.filter((skillTag) => states[skillTag].recommendedAction === "increase_challenge"),
      stepBack: watched.filter((skillTag) => states[skillTag].recommendedAction === "step_back")
    });
  }
  assert.ok(new Set(days.map((day) => JSON.stringify(day.roles))).size > 5);
  assert.ok(days.every((day) => day.highLoadCount >= 2 && day.highLoadCount <= 3));
  assert.ok(days.some((day) => day.roles.review.length > 0));
  assert.ok(days.some((day) => day.roles.challenge.length > 0));
  fs.writeFileSync(path.join(__dirname, "adaptive-14-day-report.json"), `${JSON.stringify(days, null, 2)}\n`);
});

test("fifteen-thousand adaptive plans preserve generator boundaries", () => {
  const rng = seededRandom(20260912);
  const profiles = [
    analytics.createLearningProfile(),
    mockProfile({
      carry_addition: { proficiencyStatus: "mastered", difficultyFit: "too_easy", recommendedAction: "increase_challenge", confidence: "high" },
      borrow_subtraction: { proficiencyStatus: "proficient", difficultyFit: "too_easy", recommendedAction: "increase_challenge", confidence: "high" },
      gap_one_step: { proficiencyStatus: "proficient", difficultyFit: "just_right", recommendedAction: "keep", confidence: "high" }
    }),
    mockProfile({
      gap_two_step: { proficiencyStatus: "learning", difficultyFit: "too_hard", recommendedAction: "step_back", confidence: "high" },
      two_step_mixed: { proficiencyStatus: "learning", difficultyFit: "too_hard", recommendedAction: "step_back", confidence: "high" },
      borrow_subtraction: { proficiencyStatus: "learning", difficultyFit: "just_right", recommendedAction: "more_practice", confidence: "medium" }
    }),
    mockProfile({
      carry_addition: { proficiencyStatus: "proficient", difficultyFit: "too_easy", recommendedAction: "increase_challenge", confidence: "high" },
      borrow_subtraction: { proficiencyStatus: "growing", difficultyFit: "just_right", recommendedAction: "more_practice", confidence: "high" },
      gap_one_step: { proficiencyStatus: "growing", difficultyFit: "just_right", recommendedAction: "more_practice", confidence: "medium" },
      pattern_fixed: { proficiencyStatus: "proficient", difficultyFit: "just_right", recommendedAction: "keep", confidence: "high" }
    })
  ];
  const report = { totalPlans: 0, totalQuestions: 0, normal: 0, smallReviews: 0, byDifficulty: {}, roleCounts: {}, highLoadCounts: {}, fallbacks: 0, failures: {} };
  for (const difficulty of ["easy", "medium", "hard"]) {
    report.byDifficulty[difficulty] = 0;
    for (let index = 0; index < 5000; index += 1) {
      const profile = profiles[index % profiles.length];
      const plan = planner.buildAdaptivePracticePlan({ difficulty, mode: "mix", kind: "mix" }, 6, profile, rng, new Date("2026-09-11T10:00:00+08:00"), 6);
      Object.defineProperty(plan, "_testProfile", { value: profile, enumerable: false });
      validatePlan(plan, { difficulty, mode: "mix", kind: "mix" }, report.failures);
      report.totalPlans += 1;
      report.totalQuestions += plan.items.length;
      report.byDifficulty[difficulty] += 1;
      const highCount = plan.items.filter((item) => item.problem.metadata.cognitiveLoad === "high").length;
      report.highLoadCounts[`${difficulty}:${highCount}`] = (report.highLoadCounts[`${difficulty}:${highCount}`] || 0) + 1;
      plan.items.forEach((item) => {
        const p = item.problem;
        if (p.kind === "normal") {
          report.normal += 1;
          if (Math.max(p.left, p.right, p.answer) <= 20) report.smallReviews += 1;
        }
        report.roleCounts[item.selectionRole] = (report.roleCounts[item.selectionRole] || 0) + 1;
        if (!item.problem.metadata.adaptiveApplied) report.fallbacks += 1;
      });
    }
  }

  const designatedCases = [
    { options: { difficulty: "medium", mode: "add", kind: "normal" }, profile: profiles[3] },
    { options: { difficulty: "medium", mode: "sub", kind: "missing" }, profile: profiles[2] },
    { options: { difficulty: "hard", mode: "mix", kind: "chain" }, profile: profiles[3] }
  ];
  designatedCases.forEach(({ options, profile }, index) => {
    for (let sample = 0; sample < 200; sample += 1) {
      const plan = planner.buildAdaptivePracticePlan(options, 6, profile, rng, new Date("2026-09-11T10:00:00+08:00"), 6);
      Object.defineProperty(plan, "_testProfile", { value: profile, enumerable: false });
      validatePlan(plan, options, report.failures);
    }
    report[`designatedCase${index + 1}`] = "passed";
  });

  assert.deepEqual(report.failures, {});
  fs.writeFileSync(path.join(__dirname, "adaptive-stress-report.json"), `${JSON.stringify(report, null, 2)}\n`);
});
