"use strict";

const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const test = require("node:test");
const analytics = require("../learning-analytics.js");
const generator = require("../problem-generator.js");

function day(offset) {
  const date = new Date("2026-09-01T10:00:00+08:00");
  date.setDate(date.getDate() + offset);
  return analytics.dateKey(date);
}

function eventFor(skillTag, index, options = {}) {
  const firstTryCorrect = options.firstTryCorrect !== false;
  const hintLevel = options.hintLevel || 0;
  const date = options.date || day(Math.floor(index / 5));
  return {
    eventId: options.eventId || `${skillTag}:${index}:${date}`,
    timestamp: `${date}T10:${String(index % 60).padStart(2, "0")}:00+08:00`,
    difficulty: options.difficulty || "medium",
    questionType: options.questionType || "calculation",
    skillTags: options.skillTags || [skillTag],
    difficultyBand: options.difficultyBand || "core",
    cognitiveLoad: options.cognitiveLoad || "medium",
    stepCount: options.stepCount || 1,
    requiresCarry: skillTag === "carry_addition",
    requiresBorrow: skillTag === "borrow_subtraction",
    operationMode: options.operationMode || "sub",
    firstTryCorrect,
    totalAttempts: options.totalAttempts || (firstTryCorrect ? 1 : 2),
    hintsUsed: options.hintsUsed === undefined ? Number(hintLevel > 0) : options.hintsUsed,
    maxHintLevelUsed: hintLevel,
    finalCorrect: options.finalCorrect !== false,
    responseTimeSeconds: options.responseTimeSeconds || 12,
    rawResponseTimeSeconds: options.rawResponseTimeSeconds || options.responseTimeSeconds || 12,
    sessionId: options.sessionId || `session-${date}`,
    dateKey: date
  };
}

function recordSeries(events) {
  let profile = analytics.createLearningProfile("2026-09-01T00:00:00+08:00");
  events.forEach((event) => {
    profile = analytics.recordLearningEvent(profile, event).profile;
  });
  return profile;
}

function resultFor(profile, skillTag, inputSummary, reason) {
  const details = analytics.getSkillDebugDetails(profile, skillTag);
  return {
    inputSummary,
    proficiencyStatus: details.proficiencyStatus,
    difficultyFit: details.difficultyFit,
    recommendedAction: details.recommendedAction,
    confidence: details.confidence,
    reason,
    metrics: {
      sampleCount: details.sampleCount,
      recentSampleCount: details.recentSampleCount,
      activeDays: details.activeDays,
      recentActiveDays: details.recentActiveDays,
      firstTryRate: details.firstTryRate,
      hintRate: details.hintRate,
      highHintRate: details.highHintRate,
      averageAttempts: details.averageAttempts,
      medianResponseTime: details.medianResponseTime,
      difficultyBands: JSON.parse(JSON.stringify(details.difficultyBands))
    }
  };
}

test("eight learning trajectory scenarios", () => {
  const scenarios = {};

  const eventsA = Array.from({ length: 20 }, (_, index) => eventFor("borrow_subtraction", index, {
    firstTryCorrect: index !== 10,
    hintLevel: index === 10 ? 1 : 0,
    difficultyBand: index % 2 === 0 ? "challenge" : "core"
  }));
  const profileA = recordSeries(eventsA);
  scenarios.A = resultFor(profileA, "borrow_subtraction", "20题，约95%首次正确，几乎不用提示，跨4天，含挑战题", "样本、跨日与挑战题证据充分，表现稳定且当前难度偏容易。");
  assert.equal(scenarios.A.proficiencyStatus, "mastered");
  assert.equal(scenarios.A.difficultyFit, "too_easy");
  assert.equal(scenarios.A.recommendedAction, "increase_challenge");
  assert.equal(scenarios.A.confidence, "high");

  const eventsB = Array.from({ length: 10 }, (_, index) => eventFor("gap_one_step", index, {
    firstTryCorrect: index < 7,
    hintLevel: index >= 7 ? 1 : 0,
    date: day(Math.floor(index / 5)),
    questionType: "gap"
  }));
  const profileB = recordSeries(eventsB);
  scenarios.B = resultFor(profileB, "gap_one_step", "10题，70%首次正确，最终全部正确，少量一级提示，跨2天", "能够完成但还不够稳定，当前难度处于合适练习区。");
  assert.equal(scenarios.B.proficiencyStatus, "growing");
  assert.equal(scenarios.B.difficultyFit, "just_right");
  assert.equal(scenarios.B.recommendedAction, "more_practice");

  const eventsC = Array.from({ length: 10 }, (_, index) => eventFor("gap_two_step", index, {
    firstTryCorrect: index % 2 === 0,
    hintLevel: index % 2 === 0 ? 0 : (index % 4 === 1 ? 2 : 3),
    totalAttempts: index % 2 === 0 ? 1 : 3,
    difficultyBand: "challenge",
    cognitiveLoad: "high",
    stepCount: 2,
    questionType: "gap"
  }));
  const profileC = recordSeries(eventsC);
  scenarios.C = resultFor(profileC, "gap_two_step", "10题，50%首次正确，后半频繁使用二三级提示", "首次正确、提示依赖和尝试次数同时显示当前挑战偏难。");
  assert.equal(scenarios.C.proficiencyStatus, "learning");
  assert.equal(scenarios.C.difficultyFit, "too_hard");
  assert.ok(["more_practice", "step_back"].includes(scenarios.C.recommendedAction));

  let profileD = JSON.parse(JSON.stringify(profileA));
  for (let index = 20; index < 23; index += 1) {
    profileD = analytics.recordLearningEvent(profileD, eventFor("borrow_subtraction", index, {
      firstTryCorrect: false,
      hintLevel: 2,
      totalAttempts: 3,
      date: day(4),
      difficultyBand: "challenge"
    })).profile;
  }
  scenarios.D = resultFor(profileD, "borrow_subtraction", "此前跨4天稳定掌握，第5天连续3题失常", "防抖机制保留原状态，偶然波动不会造成跨级下降。");
  assert.equal(scenarios.D.proficiencyStatus, "mastered");

  const profileE = recordSeries(Array.from({ length: 3 }, (_, index) => eventFor("carry_addition", index)));
  scenarios.E = resultFor(profileE, "carry_addition", "仅3题且全部首次正确", "样本不足，不能把短期全对解释为熟练或掌握。");
  assert.equal(scenarios.E.proficiencyStatus, "not_enough_data");
  assert.equal(scenarios.E.recommendedAction, "keep");
  assert.equal(scenarios.E.confidence, "low");

  const stableEvents = Array.from({ length: 15 }, (_, index) => eventFor("two_step_subtract", index, {
    firstTryCorrect: ![5, 11].includes(index),
    hintLevel: [5, 11].includes(index) ? 1 : 0,
    date: day(Math.floor(index / 5)),
    difficultyBand: index % 5 === 0 ? "challenge" : "core",
    stepCount: 2,
    cognitiveLoad: "high"
  }));
  const profileF = recordSeries(stableEvents);
  const sameDayProfile = recordSeries(stableEvents.map((event, index) => ({ ...event, eventId: `same-day:${index}`, dateKey: day(0), timestamp: `${day(0)}T11:${String(index).padStart(2, "0")}:00+08:00` })));
  scenarios.F = resultFor(profileF, "two_step_subtract", "15题分布在3天，约87%首次正确，提示较少", "跨日稳定性使同等题量比单日集中练习拥有更充分证据。");
  assert.equal(scenarios.F.proficiencyStatus, "proficient");
  assert.notEqual(analytics.getSkillEvaluation(sameDayProfile, "two_step_subtract").proficiencyStatus, "proficient");

  const eventsG = [
    ...Array.from({ length: 12 }, (_, index) => eventFor("two_step_add", index, { difficultyBand: index < 3 ? "warmup" : "core", stepCount: 2 })),
    ...Array.from({ length: 6 }, (_, offset) => eventFor("two_step_add", offset + 12, {
      difficultyBand: "challenge",
      stepCount: 2,
      firstTryCorrect: offset < 4,
      hintLevel: offset >= 4 ? 1 : 0
    }))
  ];
  const profileG = recordSeries(eventsG);
  scenarios.G = resultFor(profileG, "two_step_add", "基础和核心题稳定，6道挑战题中4道首次正确", "总体已经熟练，但挑战题证据不足以判定数学小高手。");
  assert.equal(scenarios.G.proficiencyStatus, "proficient");
  assert.notEqual(scenarios.G.proficiencyStatus, "mastered");

  const eventsH = Array.from({ length: 15 }, (_, index) => eventFor("carry_addition", index, {
    date: day(Math.floor(index / 5)),
    responseTimeSeconds: index === 8 ? 7200 : 10,
    rawResponseTimeSeconds: index === 8 ? 7200 : 10,
    difficultyBand: "core"
  }));
  const profileH = recordSeries(eventsH);
  scenarios.H = resultFor(profileH, "carry_addition", "15题跨3天全部正确，其中一题异常停留2小时", "异常时间被限制为辅助摘要，不参与降低熟练度判断。");
  assert.equal(scenarios.H.proficiencyStatus, "proficient");
  assert.equal(scenarios.H.metrics.medianResponseTime, 10);

  fs.writeFileSync(path.join(__dirname, "learning-analytics-report.json"), `${JSON.stringify({ scenarios }, null, 2)}\n`);
});

test("learning profile boundaries and storage compatibility", () => {
  const duplicateTagEvent = eventFor("carry_addition", 1, {
    skillTags: ["carry_addition", "carry_addition", "two_step_add"]
  });
  let profile = analytics.createLearningProfile();
  let result = analytics.recordLearningEvent(profile, duplicateTagEvent);
  profile = result.profile;
  assert.equal(profile.skillStats.carry_addition.sampleCount, 1);
  assert.equal(profile.skillStats.two_step_add.sampleCount, 1);
  assert.equal(result.event.skillTags.length, 2);
  result = analytics.recordLearningEvent(profile, duplicateTagEvent);
  assert.equal(result.recorded, false);
  assert.equal(profile.skillStats.carry_addition.sampleCount, 1);

  for (let index = 2; index <= 260; index += 1) {
    profile = analytics.recordLearningEvent(profile, eventFor("carry_addition", index, {
      eventId: `capacity:${index}`,
      date: day(index % 10)
    })).profile;
  }
  assert.equal(profile.recentAttempts.length, analytics.MAX_RECENT_ATTEMPTS);
  assert.equal(profile.recentAttempts[0].eventId, "capacity:61");
  assert.equal(profile.skillStats.carry_addition.sampleCount, 260);
  assert.ok(JSON.stringify(profile).length < 500000);

  let longProfile = analytics.createLearningProfile();
  for (let index = 0; index < 800; index += 1) {
    longProfile = analytics.recordLearningEvent(longProfile, eventFor("basic_addition", index, {
      eventId: `long:${index}`,
      date: day(index)
    })).profile;
  }
  assert.equal(Object.keys(longProfile.dailySummaries).length, analytics.MAX_DAILY_SUMMARIES);
  assert.equal(longProfile.skillStats.basic_addition.activeDateKeys.length, analytics.MAX_DAILY_SUMMARIES);
  assert.equal(longProfile.skillStats.basic_addition.sampleCount, 800);
  assert.ok(JSON.stringify(longProfile).length < 1000000);

  let learningProfile = recordSeries(Array.from({ length: 20 }, (_, index) => eventFor("borrow_subtraction", index, {
    difficultyBand: index % 3 === 0 ? "challenge" : "core"
  })));
  const beforeStatus = analytics.getSkillEvaluation(learningProfile, "borrow_subtraction").proficiencyStatus;
  learningProfile = analytics.recordLearningEvent(learningProfile, eventFor("borrow_subtraction", 21, {
    firstTryCorrect: false,
    hintLevel: 3,
    totalAttempts: 3,
    date: day(5)
  })).profile;
  assert.equal(analytics.getSkillEvaluation(learningProfile, "borrow_subtraction").proficiencyStatus, beforeStatus);

  const upgradeEvents = Array.from({ length: 8 }, (_, index) => eventFor("gap_one_step", index, {
    firstTryCorrect: index >= 3,
    date: day(0)
  }));
  let upgradeProfile = recordSeries(upgradeEvents.slice(0, 7));
  const beforeUpgrade = analytics.getSkillEvaluation(upgradeProfile, "gap_one_step").proficiencyStatus;
  upgradeProfile = analytics.recordLearningEvent(upgradeProfile, upgradeEvents[7]).profile;
  assert.equal(analytics.getSkillEvaluation(upgradeProfile, "gap_one_step").proficiencyStatus, beforeUpgrade);

  const memory = new Map([
    ["zuozuoDailyGoal", "20"],
    ["zuozuoCheckins", '["2026-09-01"]'],
    ["zuozuoStickers", '["dog"]']
  ]);
  const storage = {
    getItem: (key) => memory.get(key) || null,
    setItem: (key, value) => memory.set(key, value)
  };
  const initialized = analytics.loadLearningProfile(storage, "2026-09-01T00:00:00+08:00");
  assert.equal(initialized.schemaVersion, analytics.SCHEMA_VERSION);
  assert.equal(analytics.ensureLearningProfile({ schemaVersion: 0 }).schemaVersion, analytics.SCHEMA_VERSION);
  analytics.saveLearningProfile(storage, initialized);
  const reloaded = analytics.loadLearningProfile(storage);
  assert.deepEqual(reloaded, initialized);
  assert.equal(memory.get("zuozuoDailyGoal"), "20");
  assert.equal(memory.get("zuozuoCheckins"), '["2026-09-01"]');
  assert.equal(memory.get("zuozuoStickers"), '["dog"]');

  const crossDay = recordSeries([
    eventFor("basic_addition", 0, { date: day(0), sessionId: "one" }),
    eventFor("basic_addition", 1, { date: day(0), sessionId: "two" }),
    eventFor("basic_addition", 2, { date: day(1), sessionId: "three" })
  ]);
  assert.equal(crossDay.dailySummaries[day(0)].questionsCompleted, 2);
  assert.equal(crossDay.dailySummaries[day(0)].sessionCount, 2);
  assert.equal(crossDay.dailySummaries[day(1)].questionsCompleted, 1);
});

test("all first-stage skill tags have stable learning definitions", () => {
  const expected = [
    "basic_addition",
    "basic_subtraction",
    "borrow_subtraction",
    "carry_addition",
    "comparison_expression_expression",
    "comparison_expression_number",
    "comparison_number_number",
    "gap_one_step",
    "gap_two_step",
    "grouping_repeated_addition",
    "pattern_alternating",
    "pattern_fixed",
    "pattern_progressive",
    "story_one_step",
    "story_two_step",
    "two_step_add",
    "two_step_mixed",
    "two_step_subtract"
  ];
  assert.deepEqual(Object.keys(analytics.SKILL_DEFINITIONS).sort(), expected);
  const generated = new Set();
  for (const difficulty of ["easy", "medium", "hard"]) {
    for (let index = 0; index < 5000; index += 1) {
      generator.generateProblem({ difficulty, mode: "mix", kind: "mix" }).metadata.skillTags.forEach((tag) => generated.add(tag));
    }
  }
  assert.deepEqual([...generated].sort(), expected);
});
