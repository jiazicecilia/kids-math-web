"use strict";

const assert = require("node:assert/strict");
const path = require("path");
const test = require("node:test");
const { chromium } = require("playwright");
const analytics = require("../learning-analytics.js");
const planner = require("../adaptive-planner.js");

const baseUrl = process.env.MATH_SITE_URL || "http://127.0.0.1:8765/";

function todayKey() {
  return analytics.dateKey(new Date());
}

function adaptiveProfile() {
  const now = new Date();
  const evaluations = {
    carry_addition: { proficiencyStatus: "proficient", difficultyFit: "too_easy", recommendedAction: "increase_challenge", confidence: "high" },
    borrow_subtraction: { proficiencyStatus: "growing", difficultyFit: "just_right", recommendedAction: "more_practice", confidence: "high" },
    gap_two_step: { proficiencyStatus: "learning", difficultyFit: "too_hard", recommendedAction: "step_back", confidence: "high" },
    gap_one_step: { proficiencyStatus: "growing", difficultyFit: "just_right", recommendedAction: "more_practice", confidence: "medium" }
  };
  const recentAttempts = Array.from({ length: 60 }, (_, index) => {
    const skillTag = Object.keys(evaluations)[index % 4];
    const date = new Date(now);
    date.setDate(date.getDate() - Math.floor(index / 15));
    return {
      eventId: `ui-seed:${index}`,
      timestamp: date.toISOString(),
      dateKey: analytics.dateKey(date),
      difficulty: "medium",
      questionType: analytics.SKILL_DEFINITIONS[skillTag].family,
      skillTags: [skillTag],
      difficultyBand: skillTag === "gap_two_step" ? "challenge" : "core",
      cognitiveLoad: skillTag === "gap_two_step" ? "high" : "medium",
      stepCount: skillTag === "gap_two_step" ? 2 : 1,
      requiresCarry: skillTag === "carry_addition",
      requiresBorrow: skillTag === "borrow_subtraction",
      operationMode: "mixed",
      firstTryCorrect: skillTag !== "gap_two_step",
      totalAttempts: skillTag === "gap_two_step" ? 3 : 1,
      hintsUsed: skillTag === "gap_two_step" ? 2 : 0,
      maxHintLevelUsed: skillTag === "gap_two_step" ? 2 : 0,
      finalCorrect: true,
      responseTimeSeconds: 14,
      rawResponseTimeSeconds: 14,
      sessionId: `ui-seed:${analytics.dateKey(date)}`
    };
  });
  const skillStats = Object.fromEntries(Object.entries(evaluations).map(([skillTag, evaluation]) => [skillTag, {
    skillTag,
    label: analytics.SKILL_DEFINITIONS[skillTag].label,
    skillFamily: analytics.SKILL_DEFINITIONS[skillTag].family,
    sampleCount: 20,
    recentSampleCount: 15,
    activeDays: 4,
    recentActiveDays: 3,
    lastPracticedAt: new Date(now.getTime() - 86400000).toISOString(),
    confidenceScore: evaluation.confidence === "high" ? 0.9 : 0.65,
    ...evaluation
  }]));
  return analytics.ensureLearningProfile({
    schemaVersion: analytics.SCHEMA_VERSION,
    createdAt: new Date(now.getTime() - 86400000 * 5).toISOString(),
    updatedAt: now.toISOString(),
    recentAttempts,
    skillStats,
    dailySummaries: {},
    lastEvaluationAt: now.toISOString()
  });
}

async function seedContext(context, profile, goal = 6) {
  await context.addInitScript(({ profileKey, profileValue, goalValue, date }) => {
    if (!localStorage.getItem(profileKey)) localStorage.setItem(profileKey, profileValue);
    if (!localStorage.getItem("zuozuoTaskVersion")) localStorage.setItem("zuozuoTaskVersion", "2");
    if (!localStorage.getItem("zuozuoDailyGoal")) localStorage.setItem("zuozuoDailyGoal", String(goalValue));
    if (!localStorage.getItem("zuozuoDailyTask")) {
      localStorage.setItem("zuozuoDailyTask", JSON.stringify({ date, goal: goalValue, done: 0, rewarded: false, bonusDone: 0 }));
    }
    if (!localStorage.getItem("zuozuoCheckins")) localStorage.setItem("zuozuoCheckins", '["2026-09-01"]');
    if (!localStorage.getItem("zuozuoStickers")) localStorage.setItem("zuozuoStickers", '["dog"]');
  }, {
    profileKey: analytics.STORAGE_KEY,
    profileValue: JSON.stringify(profile),
    goalValue: goal,
    date: todayKey()
  });
}

test("normal product startup has no synthetic learning data and parent report is read-only", async () => {
  const browser = await chromium.launch({ headless: true, executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" });
  const context = await browser.newContext({ viewport: { width: 1100, height: 850 } });
  try {
    const page = await context.newPage();
    await page.goto(baseUrl, { waitUntil: "networkidle" });
    const before = await page.evaluate((profileKey) => ({
      profile: JSON.parse(localStorage.getItem(profileKey)),
      plan: window.zuozuoAdaptiveDebug.getCurrentPlan(),
      task: JSON.parse(localStorage.getItem("zuozuoDailyTask"))
    }), analytics.STORAGE_KEY);
    assert.equal(before.profile.recentAttempts.length, 0);
    assert.deepEqual(before.profile.skillStats, {});
    assert.equal(before.plan.adaptiveShare, 0);

    await page.locator("#openLearning").click();
    assert.match(await page.locator("#learningPlanStatus").innerText(), /均衡练习/);
    assert.doesNotMatch(await page.locator("#learningPlanStatus").innerText(), /学习记录已参与/);
    const after = await page.evaluate((profileKey) => ({
      profile: JSON.parse(localStorage.getItem(profileKey)),
      plan: window.zuozuoAdaptiveDebug.getCurrentPlan(),
      task: JSON.parse(localStorage.getItem("zuozuoDailyTask"))
    }), analytics.STORAGE_KEY);
    assert.deepEqual(after.profile, before.profile);
    assert.equal(after.plan.planId, before.plan.planId);
    assert.deepEqual(after.plan.items, before.plan.items);
    assert.deepEqual(after.task, before.task);
  } finally {
    await context.close();
    await browser.close();
  }
});

test("adaptive plan survives refresh, completion and setting changes", async () => {
  const browser = await chromium.launch({ headless: true, executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" });
  const context = await browser.newContext({ viewport: { width: 1100, height: 850 } });
  await seedContext(context, adaptiveProfile());
  try {
    const page = await context.newPage();
    await page.goto(baseUrl, { waitUntil: "networkidle" });
    const first = await page.evaluate(() => {
      const plan = window.zuozuoAdaptiveDebug.getCurrentPlan();
      return { planId: plan.planId, prompt: document.querySelector("#problemText").textContent, problem: plan.items[plan.currentIndex].problem };
    });
    assert.ok(first.planId);

    await page.reload({ waitUntil: "networkidle" });
    const restored = await page.evaluate(() => {
      const plan = window.zuozuoAdaptiveDebug.getCurrentPlan();
      return { planId: plan.planId, prompt: document.querySelector("#problemText").textContent };
    });
    assert.equal(restored.planId, first.planId);
    assert.equal(restored.prompt, first.prompt);

    await page.locator("#answerInput").fill(String(first.problem.answer));
    await page.locator("#checkButton").click();
    await page.locator("#checkButton").click();
    await page.waitForTimeout(850);
    const afterCompletion = await page.evaluate((key) => ({
      plan: window.zuozuoAdaptiveDebug.getCurrentPlan(),
      profile: JSON.parse(localStorage.getItem(key))
    }), analytics.STORAGE_KEY);
    assert.equal(afterCompletion.plan.currentIndex, 1);
    assert.equal(afterCompletion.profile.recentAttempts.filter((event) => event.problemId === first.problem.metadata.adaptiveProblemId).length, 1);

    await page.reload({ waitUntil: "networkidle" });
    const afterReload = await page.evaluate((key) => ({
      plan: window.zuozuoAdaptiveDebug.getCurrentPlan(),
      profile: JSON.parse(localStorage.getItem(key)),
      prompt: document.querySelector("#problemText").textContent
    }), analytics.STORAGE_KEY);
    assert.equal(afterReload.plan.planId, first.planId);
    assert.equal(afterReload.plan.currentIndex, 1);
    assert.notEqual(afterReload.prompt, first.prompt);
    assert.equal(afterReload.profile.recentAttempts.filter((event) => event.problemId === first.problem.metadata.adaptiveProblemId).length, 1);

    await page.locator("#openSettings").click();
    await page.locator('[data-mode="add"]').click();
    const addPlan = await page.evaluate(() => window.zuozuoAdaptiveDebug.getCurrentPlan());
    assert.notEqual(addPlan.planId, first.planId);
    assert.ok(addPlan.items.every((item) => item.problem.operators.every((operator) => operator === "+")));
    await page.keyboard.press("Escape");
    await page.reload({ waitUntil: "networkidle" });
    assert.ok(await page.locator('[data-mode="add"]').evaluate((element) => element.classList.contains("is-active")));
    assert.equal((await page.evaluate(() => window.zuozuoAdaptiveDebug.getCurrentPlan().planId)), addPlan.planId);

    await page.locator("#openMap").click();
    await page.locator("#taskGoalInput").fill("10");
    await page.locator("#saveTaskButton").click();
    const resizedPlan = await page.evaluate(() => window.zuozuoAdaptiveDebug.getCurrentPlan());
    assert.notEqual(resizedPlan.planId, addPlan.planId);
    assert.equal(resizedPlan.dailyGoal, 10);
    assert.equal(resizedPlan.targetCount, 9);
    assert.equal(await page.evaluate(() => localStorage.getItem("zuozuoCheckins")), '["2026-09-01"]');
    assert.equal(await page.evaluate(() => localStorage.getItem("zuozuoStickers")), '["dog"]');
  } finally {
    await context.close();
    await browser.close();
  }
});

test("parent plan summary is responsive and debug details remain hidden by default", async () => {
  const browser = await chromium.launch({ headless: true, executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" });
  const profile = adaptiveProfile();
  try {
    const desktopContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await seedContext(desktopContext, profile);
    const desktop = await desktopContext.newPage();
    await desktop.goto(baseUrl, { waitUntil: "networkidle" });
    const profileBeforeReport = await desktop.evaluate((key) => JSON.parse(localStorage.getItem(key)), analytics.STORAGE_KEY);
    const taskBeforeReport = await desktop.evaluate(() => JSON.parse(localStorage.getItem("zuozuoDailyTask")));
    const planBeforeReport = await desktop.evaluate(() => window.zuozuoAdaptiveDebug.getCurrentPlan());
    await desktop.locator("#openLearning").click();
    assert.match(await desktop.locator("#learningPlanStatus").innerText(), /学习记录已参与今天的安排/);
    assert.ok(Number(await desktop.locator("#learningPlanWarmup").innerText()) >= 1);
    assert.ok(Number(await desktop.locator("#learningPlanCore").innerText()) >= 1);
    assert.equal(await desktop.locator("#learningDebug").isVisible(), false);
    assert.deepEqual(await desktop.evaluate((key) => JSON.parse(localStorage.getItem(key)), analytics.STORAGE_KEY), profileBeforeReport);
    assert.deepEqual(await desktop.evaluate(() => JSON.parse(localStorage.getItem("zuozuoDailyTask"))), taskBeforeReport);
    assert.deepEqual(await desktop.evaluate(() => window.zuozuoAdaptiveDebug.getCurrentPlan()), planBeforeReport);
    await desktop.locator("#learningPanel .panel-sheet").screenshot({ path: path.join(__dirname, "adaptive-learning-desktop.png") });
    await desktopContext.close();

    const mobileContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await seedContext(mobileContext, profile);
    const mobile = await mobileContext.newPage();
    await mobile.goto(baseUrl, { waitUntil: "networkidle" });
    await mobile.locator("#openLearning").click();
    const dimensions = await mobile.locator("#learningPanel .panel-sheet").evaluate((element) => ({
      clientWidth: element.clientWidth,
      scrollWidth: element.scrollWidth
    }));
    assert.ok(dimensions.scrollWidth <= dimensions.clientWidth + 1, JSON.stringify(dimensions));
    await mobile.screenshot({ path: path.join(__dirname, "adaptive-learning-mobile.png") });
    await mobileContext.close();

    const debugContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await seedContext(debugContext, profile);
    const debugPage = await debugContext.newPage();
    await debugPage.goto(`${baseUrl}?learningDebug=1`, { waitUntil: "networkidle" });
    await debugPage.locator("#openLearning").click();
    const debugText = await debugPage.locator("#adaptiveDebugPlan").innerText();
    assert.match(debugText, /role:/);
    assert.match(debugText, /reason:/);
    assert.match(debugText, /skill state:/);
    await debugPage.locator("#adaptiveDebugPlan").screenshot({ path: path.join(__dirname, "adaptive-plan-debug.png") });
    await debugContext.close();
  } finally {
    await browser.close();
  }
});
