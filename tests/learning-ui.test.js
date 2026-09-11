"use strict";

const assert = require("node:assert/strict");
const path = require("path");
const test = require("node:test");
const { chromium } = require("playwright");
const analytics = require("../learning-analytics.js");

const baseUrl = process.env.MATH_SITE_URL || "http://127.0.0.1:8765/";

function offsetDateKey(offset) {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  return analytics.dateKey(date);
}

function learningEvent(skillTag, index, options = {}) {
  const date = options.date || offsetDateKey(-Math.floor(index / 6));
  const firstTryCorrect = options.firstTryCorrect !== false;
  return {
    eventId: `${skillTag}:${index}:${date}`,
    timestamp: `${date}T10:${String(index % 60).padStart(2, "0")}:00+08:00`,
    difficulty: "medium",
    questionType: options.questionType || "calculation",
    skillTags: [skillTag],
    difficultyBand: options.difficultyBand || "core",
    cognitiveLoad: options.cognitiveLoad || "medium",
    stepCount: options.stepCount || 1,
    requiresCarry: false,
    requiresBorrow: skillTag === "borrow_subtraction",
    operationMode: "sub",
    firstTryCorrect,
    totalAttempts: firstTryCorrect ? 1 : 3,
    hintsUsed: firstTryCorrect ? 0 : 2,
    maxHintLevelUsed: firstTryCorrect ? 0 : 2,
    finalCorrect: true,
    responseTimeSeconds: firstTryCorrect ? 11 : 32,
    rawResponseTimeSeconds: firstTryCorrect ? 11 : 32,
    sessionId: `session-${date}`,
    dateKey: date
  };
}

function seededProfile() {
  let profile = analytics.createLearningProfile();
  for (let index = 0; index < 18; index += 1) {
    profile = analytics.recordLearningEvent(profile, learningEvent("borrow_subtraction", index, {
      firstTryCorrect: index !== 8,
      difficultyBand: index % 2 === 0 ? "challenge" : "core"
    })).profile;
  }
  for (let index = 0; index < 10; index += 1) {
    profile = analytics.recordLearningEvent(profile, learningEvent("gap_two_step", index + 30, {
      firstTryCorrect: index % 2 === 0,
      difficultyBand: "challenge",
      cognitiveLoad: "high",
      stepCount: 2,
      questionType: "gap"
    })).profile;
  }
  return profile;
}

async function seedContext(context, profile) {
  await context.addInitScript(({ key, value, today }) => {
    localStorage.setItem(key, value);
    localStorage.setItem("zuozuoTaskVersion", "2");
    localStorage.setItem("zuozuoDailyGoal", "20");
    localStorage.setItem("zuozuoDailyTask", JSON.stringify({ date: today, goal: 20, done: 0, rewarded: false }));
    localStorage.setItem("zuozuoCheckins", '["2026-09-01"]');
    localStorage.setItem("zuozuoStickers", '["dog"]');
  }, { key: analytics.STORAGE_KEY, value: JSON.stringify(profile), today: offsetDateKey(0) });
}

async function chooseNormalAddition(page) {
  await page.locator("#openSettings").click();
  await page.locator('[data-mode="add"]').click();
  await page.locator('[data-kind="normal"]').click();
  await page.keyboard.press("Escape");
}

test("learning event persists without touching existing local data", async () => {
  const browser = await chromium.launch({ headless: true, executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" });
  const context = await browser.newContext({ viewport: { width: 1000, height: 800 } });
  await context.addInitScript(({ today }) => {
    localStorage.setItem("zuozuoTaskVersion", "2");
    localStorage.setItem("zuozuoDailyGoal", "20");
    localStorage.setItem("zuozuoDailyTask", JSON.stringify({ date: today, goal: 20, done: 0, rewarded: false }));
    localStorage.setItem("zuozuoCheckins", '["2026-09-01"]');
    localStorage.setItem("zuozuoStickers", '["dog"]');
  }, { today: offsetDateKey(0) });
  try {
    const page = await context.newPage();
    await page.goto(baseUrl, { waitUntil: "networkidle" });
    await chooseNormalAddition(page);
    await page.waitForTimeout(100);
    await page.evaluate(() => window.dispatchEvent(new Event("blur")));
    await page.waitForTimeout(450);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page.waitForTimeout(100);
    const prompt = (await page.locator("#problemText").innerText()).replace(/\s/g, "");
    const match = prompt.match(/^(\d+)\+(\d+)=\?$/);
    assert.ok(match, `Unexpected prompt: ${prompt}`);
    await page.locator("#answerInput").fill(String(Number(match[1]) + Number(match[2])));
    await page.locator("#checkButton").click();
    await page.waitForTimeout(760);
    const assistedPrompt = (await page.locator("#problemText").innerText()).replace(/\s/g, "");
    const assistedMatch = assistedPrompt.match(/^(\d+)\+(\d+)=\?$/);
    assert.ok(assistedMatch, `Unexpected assisted prompt: ${assistedPrompt}`);
    const assistedAnswer = Number(assistedMatch[1]) + Number(assistedMatch[2]);
    await page.locator("#answerInput").fill(String(assistedAnswer === 100 ? 99 : assistedAnswer + 1));
    await page.locator("#checkButton").click();
    await page.locator("#answerInput").fill(String(assistedAnswer));
    await page.locator("#checkButton").click();

    const beforeReload = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), analytics.STORAGE_KEY);
    assert.equal(beforeReload.recentAttempts.length, 2);
    const savedEvent = beforeReload.recentAttempts[0];
    assert.equal(savedEvent.firstTryCorrect, true);
    [
      "eventId", "timestamp", "difficulty", "questionType", "skillTags", "difficultyBand",
      "cognitiveLoad", "stepCount", "requiresCarry", "requiresBorrow", "operationMode",
      "firstTryCorrect", "totalAttempts", "hintsUsed", "maxHintLevelUsed", "finalCorrect",
      "responseTimeSeconds", "sessionId", "dateKey"
    ].forEach((field) => assert.ok(Object.hasOwn(savedEvent, field), `Missing learning event field: ${field}`));
    assert.equal(Object.hasOwn(savedEvent, "prompt"), false);
    assert.ok(savedEvent.rawResponseTimeSeconds > savedEvent.responseTimeSeconds);
    const assistedEvent = beforeReload.recentAttempts[1];
    assert.equal(assistedEvent.firstTryCorrect, false);
    assert.equal(assistedEvent.totalAttempts, 2);
    assert.equal(assistedEvent.hintsUsed, 1);
    assert.equal(assistedEvent.maxHintLevelUsed, 1);
    assert.equal(await page.evaluate(() => localStorage.getItem("zuozuoDailyGoal")), "20");
    assert.equal(await page.evaluate(() => localStorage.getItem("zuozuoCheckins")), '["2026-09-01"]');
    assert.equal(await page.evaluate(() => localStorage.getItem("zuozuoStickers")), '["dog"]');

    await page.reload({ waitUntil: "networkidle" });
    const afterReload = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), analytics.STORAGE_KEY);
    assert.equal(afterReload.recentAttempts.length, 2);
  } finally {
    await context.close();
    await browser.close();
  }
});

test("parent learning report works on desktop and mobile", async () => {
  const browser = await chromium.launch({ headless: true, executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" });
  const profile = seededProfile();
  try {
    const desktopContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await seedContext(desktopContext, profile);
    const desktop = await desktopContext.newPage();
    await desktop.goto(baseUrl, { waitUntil: "networkidle" });
    await desktop.locator("#openLearning").click();
    assert.ok(await desktop.locator("#learningPanel").evaluate((element) => element.classList.contains("is-visible")));
    assert.ok(Number(await desktop.locator("#learningQuestions").innerText()) > 0);
    assert.match(await desktop.locator("#learningStrong").innerText(), /退位减法/);
    assert.match(await desktop.locator("#learningPractice").innerText(), /两步找缺口/);
    assert.match(await desktop.locator("#learningObservations").innerText(), /最近|练习|提示|难度/);
    assert.equal(await desktop.locator("#learningDebug").isVisible(), false);
    await desktop.locator("#learningPanel .panel-sheet").screenshot({ path: path.join(__dirname, "learning-ui-desktop.png") });
    await desktop.keyboard.press("Escape");
    assert.equal(await desktop.evaluate(() => document.activeElement.id), "openLearning");

    await desktop.goto(`${baseUrl}?learningDebug=1`, { waitUntil: "networkidle" });
    await desktop.locator("#openLearning").click();
    const debugText = await desktop.locator("#learningDebugGrid").innerText();
    assert.match(debugText, /borrow_subtraction/);
    assert.match(debugText, /gap_two_step/);
    await desktop.locator("#learningDebugGrid").screenshot({ path: path.join(__dirname, "learning-debug-details.png") });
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
    await mobile.screenshot({ path: path.join(__dirname, "learning-ui-mobile.png") });
    await mobileContext.close();
  } finally {
    await browser.close();
  }
});
