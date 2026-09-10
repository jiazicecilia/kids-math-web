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
        stickerAwarded: Boolean(savedTask.stickerAwarded)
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

  const api = { clampDailyGoal, resolveDailyTask };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.MathAppState = api;
}(typeof globalThis !== "undefined" ? globalThis : this));
