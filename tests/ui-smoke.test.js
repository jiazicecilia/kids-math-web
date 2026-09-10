"use strict";

const assert = require("assert");
const { chromium } = require("playwright");

const baseUrl = process.env.MATH_SITE_URL || "http://127.0.0.1:8765/";

function dateKey(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

async function assertNoHorizontalOverflow(page, label) {
  const dimensions = await page.evaluate(() => ({
    clientWidth: document.documentElement.clientWidth,
    scrollWidth: document.documentElement.scrollWidth
  }));
  assert.ok(
    dimensions.scrollWidth <= dimensions.clientWidth + 1,
    `${label} has horizontal overflow: ${JSON.stringify(dimensions)}`
  );
}

async function chooseSettings(page, mode, kind) {
  await page.locator("#openSettings").click();
  await page.locator(`[data-mode="${mode}"]`).click();
  await page.locator(`[data-kind="${kind}"]`).click();
  await page.keyboard.press("Escape");
}

function monitorPage(page, errors) {
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("response", (response) => {
    if (response.status() >= 400 && !response.url().endsWith("/favicon.ico")) {
      errors.push(`${response.status()} ${response.url()}`);
    }
  });
}

async function run() {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
  });
  const errors = [];
  try {
    const desktop = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    monitorPage(desktop, errors);
    await desktop.goto(baseUrl, { waitUntil: "networkidle" });

    assert.strictEqual(await desktop.title(), "佐佐的100以内加减法");
    assert.ok(await desktop.locator('[data-difficulty="medium"]').evaluate((button) => button.classList.contains("is-active")));
    assert.ok(await desktop.locator(".hero-selected-art").evaluate((image) => image.complete && image.naturalWidth > 0));
    await assertNoHorizontalOverflow(desktop, "desktop");

    await desktop.locator("#answerInput").fill("100");
    assert.strictEqual(await desktop.locator("#answerInput").inputValue(), "100");
    await desktop.locator("#answerInput").fill("1000");
    assert.strictEqual(await desktop.locator("#answerInput").inputValue(), "100");

    await desktop.locator("#openSettings").click();
    await desktop.waitForTimeout(50);
    assert.ok(await desktop.evaluate(() => document.activeElement.matches("[data-close-panel]")));
    await desktop.keyboard.press("Escape");
    assert.strictEqual(await desktop.evaluate(() => document.activeElement.id), "openSettings");
    for (const triggerId of ["openMap", "openAchievements", "openLearning", "openSettingsRail"]) {
      await desktop.locator(`#${triggerId}`).click();
      await desktop.waitForTimeout(100);
      const focusState = await desktop.evaluate(() => ({
        isCloseButton: document.activeElement.matches("[data-close-panel]"),
        id: document.activeElement.id,
        text: document.activeElement.textContent
      }));
      assert.ok(focusState.isCloseButton, `${triggerId} focus state: ${JSON.stringify(focusState)}`);
      await desktop.keyboard.press("Escape");
      assert.strictEqual(await desktop.evaluate(() => document.activeElement.id), triggerId);
    }

    await chooseSettings(desktop, "add", "chain");
    const addChain = (await desktop.locator("#problemText").innerText()).replace(/\s/g, "");
    assert.match(addChain, /^\d+\+\d+\+\d+=\?$/);

    await chooseSettings(desktop, "sub", "chain");
    const subChain = (await desktop.locator("#problemText").innerText()).replace(/\s/g, "");
    assert.match(subChain, /^\d+−\d+−\d+=\?$/);

    await chooseSettings(desktop, "add", "normal");
    const hintProblem = (await desktop.locator("#problemText").innerText()).replace(/\s/g, "");
    const hintMatch = hintProblem.match(/^(\d+)\+(\d+)=\?$/);
    assert.ok(hintMatch, `Unexpected hint-test prompt: ${hintProblem}`);
    const hintAnswer = Number(hintMatch[1]) + Number(hintMatch[2]);
    const wrongAnswer = hintAnswer === 100 ? 99 : hintAnswer + 1;
    const hintTexts = [];
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      await desktop.locator("#answerInput").fill(String(wrongAnswer));
      await desktop.locator("#checkButton").click();
      assert.strictEqual(await desktop.locator("#hintBox").getAttribute("data-level"), String(attempt));
      hintTexts.push(await desktop.locator("#hintTitle").innerText());
    }
    assert.strictEqual(new Set(hintTexts).size, 3, `Hints did not progress: ${JSON.stringify(hintTexts)}`);

    const mobile = await browser.newPage({ viewport: { width: 390, height: 844 } });
    monitorPage(mobile, errors);
    await mobile.goto(baseUrl, { waitUntil: "networkidle" });
    await assertNoHorizontalOverflow(mobile, "mobile");
    await chooseSettings(mobile, "mix", "chain");
    const problemBox = await mobile.locator("#problemText").evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return { left: rect.left, right: rect.right, viewport: window.innerWidth };
    });
    assert.ok(problemBox.left >= 0 && problemBox.right <= problemBox.viewport + 1, `Mobile equation overflow: ${JSON.stringify(problemBox)}`);
    const worstCaseFits = await mobile.locator("#problemText").evaluate((element) => {
      element.className = "problem chain";
      element.innerHTML = '<div class="equation-line"><span>100</span><span>−</span><span>99</span><span>+</span><span>99</span><span>=</span><span>?</span></div>';
      const line = element.querySelector(".equation-line");
      return line.scrollWidth <= element.clientWidth;
    });
    assert.ok(worstCaseFits, "Worst-case mobile three-number equation does not fit.");

    const rewardContext = await browser.newContext({ viewport: { width: 900, height: 800 } });
    const today = dateKey(new Date());
    await rewardContext.addInitScript(({ taskDate }) => {
      localStorage.setItem("zuozuoTaskVersion", "2");
      localStorage.setItem("zuozuoDailyGoal", "10");
      localStorage.setItem("zuozuoDailyTask", JSON.stringify({
        date: taskDate,
        goal: 10,
        done: 0,
        rewarded: false,
        bonusDone: 0,
        bonusRewarded: false,
        stickerAwarded: false
      }));
      localStorage.setItem("zuozuoCheckins", "[]");
      localStorage.setItem("zuozuoStickers", "[]");
      localStorage.setItem("zuozuoStreakRewards", "{}");
    }, { taskDate: today });
    const rewardPage = await rewardContext.newPage();
    monitorPage(rewardPage, errors);
    await rewardPage.goto(baseUrl, { waitUntil: "networkidle" });
    await chooseSettings(rewardPage, "add", "normal");
    for (let index = 0; index < 10; index += 1) {
      const text = (await rewardPage.locator("#problemText").innerText()).replace(/\s/g, "");
      const match = text.match(/^(\d+)\+(\d+)=\?$/);
      assert.ok(match, `Unexpected normal addition prompt: ${text}`);
      await rewardPage.locator("#answerInput").fill(String(Number(match[1]) + Number(match[2])));
      await rewardPage.locator("#checkButton").click();
      await rewardPage.waitForTimeout(730);
    }
    assert.ok(await rewardPage.locator("#reward").evaluate((element) => element.classList.contains("is-visible")));
    assert.match(await rewardPage.locator("#rewardText").innerText(), /十题勇士奖章/);
    await rewardPage.locator("#rewardClose").click();
    await rewardPage.waitForTimeout(250);
    assert.ok(!(await rewardPage.locator("#reward").evaluate((element) => element.classList.contains("is-visible"))));
    await rewardContext.close();

    const rolloverContext = await browser.newContext();
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    await rolloverContext.addInitScript(({ oldDate }) => {
      localStorage.setItem("zuozuoTaskVersion", "2");
      localStorage.setItem("zuozuoDailyGoal", "20");
      localStorage.setItem("zuozuoDailyTask", JSON.stringify({ date: oldDate, goal: 20, done: 20, rewarded: true }));
    }, { oldDate: dateKey(yesterday) });
    const rolloverPage = await rolloverContext.newPage();
    monitorPage(rolloverPage, errors);
    await rolloverPage.goto(baseUrl, { waitUntil: "networkidle" });
    await rolloverPage.locator("#openMap").click();
    assert.strictEqual(await rolloverPage.locator("#taskGoalInput").inputValue(), "20");
    assert.strictEqual(await rolloverPage.locator("#taskBadge").innerText(), "0/20");
    await rolloverContext.close();

    assert.deepStrictEqual(errors, []);
    console.log("UI smoke tests passed: desktop, mobile, input 100, modal focus, mode consistency, three-level hints, rewards, daily-goal rollover");
  } finally {
    await browser.close();
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
