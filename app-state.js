(function attachMathAppState(root) {
  "use strict";

  function clampDailyGoal(value, fallback = 6) {
    const numeric = Number(value);
    return Number.isFinite(numeric)
      ? Math.min(20, Math.max(5, Math.round(numeric)))
      : fallback;
  }

  function nonNegativeInteger(value) {
    const numeric = Number(value);
    return Number.isFinite(numeric) ? Math.max(0, Math.floor(numeric)) : 0;
  }

  function resolveDailyTask(date, savedGoal, savedTask) {
    const goal = clampDailyGoal(savedGoal, 6);
    if (savedTask && savedTask.date === date) {
      return {
        date,
        goal: clampDailyGoal(savedTask.goal, goal),
        done: nonNegativeInteger(savedTask.done),
        rewarded: Boolean(savedTask.rewarded),
        bonusDone: nonNegativeInteger(savedTask.bonusDone),
        bonusRewarded: Boolean(savedTask.bonusRewarded),
        stickerAwarded: Boolean(savedTask.stickerAwarded),
        mission: savedTask.mission,
        resting: Boolean(savedTask.resting),
        ...(Array.isArray(savedTask.practiceLog) ? { practiceLog: savedTask.practiceLog.slice(0, 20) } : {})
      };
    }

    return {
      date,
      goal,
      done: 0,
      rewarded: false,
      bonusDone: 0,
      bonusRewarded: false,
      stickerAwarded: false
    };
  }

  // Use the local calendar label, not elapsed hours between local midnights.
  function dailyIndex(date, size) {
    return Date.parse(date + "T00:00:00Z") / 86400000 % size;
  }

  function nextSticker(date, catalog, collected) {
    const first = dailyIndex(date, catalog.length);
    for (let i = 0; i < catalog.length; i += 1) {
      const sticker = catalog[(first + i) % catalog.length];
      if (!collected.includes(sticker.id)) return sticker;
    }
    return null;
  }

  const api = { clampDailyGoal, resolveDailyTask, dailyIndex, nextSticker };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.MathAppState = api;
}(typeof globalThis !== "undefined" ? globalThis : this));
