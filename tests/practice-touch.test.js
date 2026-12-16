"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { chromium } = require("playwright");
const { STORAGE_KEY } = require("../learning-analytics.js");

const url = process.env.MATH_SITE_URL || "http://127.0.0.1:8765/";
const browserOptions = {
  executablePath: process.env.CHROME_BIN || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
};

async function touchPage(t) {
  const browser = await chromium.launch(browserOptions);
  t.after(() => browser.close());
  const page = await browser.newPage({
    viewport: { width: 820, height: 1030 }, hasTouch: true, isMobile: true
  });
  await page.goto(url);
  return page;
}

function profile(page) {
  return page.evaluate(key => JSON.parse(localStorage.getItem(key)), STORAGE_KEY);
}

async function enter(page, answer) {
  for (const digit of String(answer)) {
    await page.locator("#numberPad").getByRole("button", { name: digit, exact: true }).tap();
  }
}

async function assertExerciseVisible(page) {
  const dimensions = await page.evaluate(() => {
    const bounds = id => document.querySelector(id).getBoundingClientRect();
    return {
      top: bounds("#problemText").top,
      bottom: Math.max(bounds("#numberPad").bottom, bounds("#hintBox").bottom),
      height: innerHeight, overflow: document.documentElement.scrollWidth - innerWidth
    };
  });
  assert.ok(dimensions.top >= 0 && dimensions.bottom <= dimensions.height + 1 &&
    dimensions.overflow <= 1, JSON.stringify(dimensions));
}

test("touch retry survives reload, replaces wrong digits and separates hint sources", async t => {
  const page = await touchPage(t);
  await page.tap(".hero a");
  await page.tap("#openSettings");
  await page.tap('[data-kind="normal"]');
  await page.tap("#settingsPanel [data-close-panel]");
  assert.equal(await page.locator("#answerInput").getAttribute("inputmode"), "none");
  await assertExerciseVisible(page);
  const answer = await page.evaluate(() => window.zuozuoAdaptiveDebug.getCurrentPlan().items[0].problem.answer);
  const wrong = answer === 75 ? 76 : 75;
  await enter(page, wrong);
  await page.tap("#checkButton");
  assert.equal(await page.getAttribute("#hintBox", "data-level"), "1");
  await enter(page, "74");
  assert.equal(await page.inputValue("#answerInput"), "74");
  await page.tap("#eraseButton");
  await enter(page, "5");
  assert.equal(await page.inputValue("#answerInput"), "75");
  await page.reload();
  await page.tap("#openLearning");
  assert.equal(await page.innerText("#learningQuestions"), "0");
  assert.match(await page.innerText("#learningHelpDetail"), /1 题答错后尚未完成/);
  await page.tap("#learningPanel [data-close-panel]");
  for (const level of [2, 3, 3]) {
    await page.tap("#hintButton");
    assert.equal(await page.getAttribute("#hintBox", "data-level"), String(level));
  }
  for (const [width, height] of [[1024, 650], [1180, 720], [768, 922], [390, 740]]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(120);
    await assertExerciseVisible(page);
  }
  await enter(page, answer);
  await page.evaluate(() => window.scrollTo(0, document.querySelector("#answerInput").getBoundingClientRect().top + scrollY));
  await page.tap("#checkButton");
  await page.waitForTimeout(850);
  await assertExerciseVisible(page);
  const data = await profile(page);
  assert.equal(data.recentAttempts.length, 1);
  const [event] = data.recentAttempts;
  assert.equal(event.firstTryCorrect, false);
  assert.equal(event.totalAttempts, 2);
  assert.equal(event.manualHints, 2);
  assert.equal(event.automaticHints, 1);
  assert.equal(data.dailySummaries[event.dateKey].unfinished, 0);
});

test("base plan remains visible after extra practice, streaks award only on exact days", async t => {
  const page = await touchPage(t);
  for (let day = 1; day <= 11; day += 1) {
    await page.clock.setFixedTime(new Date(2026, 11, day, 12));
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    const plan = await page.evaluate(() => window.zuozuoAdaptiveDebug.getCurrentPlan());
    assert.equal(plan.dateKey, "2026-12-" + String(day).padStart(2, "0"));
    const expected = ["warmup", "core", "review", "challenge"].map(role =>
      plan.items.filter(item => item.selectionRole === role).length);
    for (const item of plan.items) {
      await enter(page, item.problem.answer);
      await page.tap("#checkButton");
      await page.waitForFunction(() => document.querySelector("#answerInput").value === "");
      if (item.position < plan.items.length - 1 && await page.isVisible("#reward.is-visible")) {
        assert.equal(await page.getAttribute("#reward", "data-reward"), "ten");
        await page.tap("#rewardClose");
      }
    }
    assert.equal(await page.getAttribute("#reward", "data-reward"),
      [3, 5, 10].includes(day) ? "streak" : "daily");
    assert.ok((await page.innerText("#dailyPrize")).includes("连续打卡 " + day + " 天 · 建设星 +1"));
    assert.equal(await page.innerText("#islandStars"), "★ " + day + " 颗建设星");
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.zuozuoStickers).length), Math.min(day, 10));
    if (day === 11) assert.doesNotMatch(await page.innerText("#rewardText"), /贴纸加入/);
    await page.tap("#rewardClose");
    if (day === 1) {
      await page.tap("#openSettings");
      await page.tap('[data-kind="chain"]');
      await page.tap("#settingsPanel [data-close-panel]");
      await page.reload();
      await page.tap("#openLearning");
      assert.deepEqual((await page.locator(".learning-plan-role b").allTextContents()).map(Number), expected);
      assert.equal(await page.innerText("#learningQuestions"), "6");
      assert.equal(await page.locator("#learningPlanObservations li").count(), 0);
      await page.tap("#learningPanel [data-close-panel]");
    }
  }
});

test("tablet: adventure selection, island placement, rest, extra practice and a break", async t => {
  const page = await touchPage(t);
  await page.clock.setFixedTime(new Date(2026, 11, 1, 12));
  await page.reload();
  await page.tap(".hero a");
  assert.equal(await page.locator("#practice [data-difficulty]").count(), 0);
  await page.tap("#openSettings");
  await page.tap('[data-difficulty="easy"]');
  await page.tap("#settingsPanel [data-close-panel]");
  const current = () => page.evaluate(() => window.zuozuoAdaptiveDebug.getCurrentPlan());
  const plan = await current();
  for (const button of await page.locator("#journeys button").all()) await button.tap();
  await page.reload();
  assert.deepEqual(await current(), plan);
  assert.match(await page.innerText("#journeys [aria-pressed=true]"), /小兔寻宝/);
  for (const item of plan.items) {
    await enter(page, item.problem.answer);
    await page.tap("#checkButton");
    await page.waitForFunction(() => document.querySelector("#answerInput").value === "");
  }
  assert.match(await page.innerText("#rewardTitle"), /小兔/);
  await page.tap("#rewardFinish");
  assert.equal(await page.locator("#buildings button:enabled").count(), 1);
  const plots = page.locator("#plots button");
  await plots.nth(4).tap();
  await plots.nth(4).tap();
  await plots.nth(8).tap();
  await page.tap("#garden button");
  await page.reload();
  assert.equal(await page.isVisible("#restStop"), true);
  await page.tap("#visitIsland");
  assert.match(await plots.nth(8).getAttribute("aria-label"), /柴犬小屋/);
  assert.match(await page.getAttribute("#garden button", "aria-label"), /郁金香/);
  await page.tap("#mapPanel [data-close-panel]");
  await page.tap("#playMore");
  await enter(page, (await current()).items[0].problem.answer);
  await page.tap("#checkButton");
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.zuozuoCheckins).length), 1);
  await page.clock.setFixedTime(new Date(2026, 11, 3, 12));
  await page.reload();
  assert.equal((await current()).settings.difficulty, "easy");
  assert.equal(await page.locator("#journeys button:visible").count(), 3);
  await page.tap("#openMap");
  assert.equal(await page.innerText("#currentStreak"), "0");
  assert.equal(await page.innerText("#islandStars"), "★ 1 颗建设星");
  assert.match(await plots.nth(8).getAttribute("aria-label"), /柴犬小屋/);
});
