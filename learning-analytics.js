(function attachLearningAnalytics(root) {
  "use strict";

  const STORAGE_KEY = "zuozuoLearningProfile";
  const SCHEMA_VERSION = 1;
  const MAX_RECENT_ATTEMPTS = 200;
  const MAX_DAILY_SUMMARIES = 730;

  const LEARNING_THRESHOLDS = Object.freeze({
    recentWindowSize: 15,
    minimumSamples: 5,
    proficientSamples: 12,
    proficientActiveDays: 2,
    proficientFirstTryRate: 0.82,
    proficientHintRate: 0.25,
    proficientHighHintRate: 0.10,
    proficientAverageAttempts: 1.35,
    masteredSamples: 15,
    masteredActiveDays: 3,
    masteredFirstTryRate: 0.92,
    masteredHintRate: 0.10,
    masteredHighHintRate: 0.05,
    masteredAverageAttempts: 1.15,
    masteredChallengeSamples: 6,
    masteredChallengeFirstTryRate: 0.80,
    masteredChallengeHintRate: 0.25,
    growingFirstTryRate: 0.60,
    growingFinalCorrectRate: 0.85,
    growingHighHintRate: 0.25,
    growingAverageAttempts: 1.60,
    highHintLevel: 2,
    tooEasySamples: 10,
    tooEasyActiveDays: 2,
    tooEasyFirstTryRate: 0.92,
    tooEasyHintRate: 0.10,
    tooEasyAverageAttempts: 1.10,
    tooEasyChallengeSamples: 3,
    tooEasyChallengeFirstTryRate: 0.80,
    tooHardSamples: 5,
    tooHardFirstTryRate: 0.55,
    tooHardHintRate: 0.45,
    tooHardHighHintRate: 0.25,
    tooHardAverageAttempts: 1.70,
    tooHardSignalCount: 2,
    upgradeConfirmations: 2,
    downgradeConfirmations: 5,
    responseTimeCapSeconds: 120,
    confidenceMedium: 0.45,
    confidenceHigh: 0.80
  });

  const SKILL_DEFINITIONS = Object.freeze({
    basic_addition: { label: "基础加法", family: "addition" },
    carry_addition: { label: "进位加法", family: "addition" },
    basic_subtraction: { label: "基础减法", family: "subtraction" },
    borrow_subtraction: { label: "退位减法", family: "subtraction" },
    gap_one_step: { label: "一步找缺口", family: "gap" },
    gap_two_step: { label: "两步找缺口", family: "gap" },
    comparison_number_number: { label: "数字比大小", family: "comparison" },
    comparison_expression_number: { label: "算式和数字比大小", family: "comparison" },
    comparison_expression_expression: { label: "算式比大小", family: "comparison" },
    two_step_add: { label: "连续加法", family: "two_step" },
    two_step_subtract: { label: "连续减法", family: "two_step" },
    two_step_mixed: { label: "连续混合加减", family: "two_step" },
    pattern_fixed: { label: "固定规律", family: "pattern" },
    pattern_alternating: { label: "交替规律", family: "pattern" },
    pattern_progressive: { label: "复杂规律", family: "pattern" },
    story_one_step: { label: "一步故事题", family: "story" },
    story_two_step: { label: "两步故事题", family: "story" },
    grouping_repeated_addition: { label: "分组加法", family: "grouping" }
  });

  const SKILL_FAMILIES = Object.freeze({
    addition: "加法",
    subtraction: "减法",
    gap: "找缺口",
    comparison: "比大小",
    two_step: "连续计算",
    pattern: "规律",
    story: "故事题",
    grouping: "分组"
  });

  const PROFICIENCY_LABELS = Object.freeze({
    not_enough_data: "数据积累中",
    learning: "正在学习",
    growing: "越来越棒",
    proficient: "已经很熟练",
    mastered: "数学小高手"
  });

  const PROFICIENCY_ICONS = Object.freeze({
    not_enough_data: "·",
    learning: "🌱",
    growing: "⭐",
    proficient: "🌟",
    mastered: "👑"
  });

  const STATUS_ORDER = ["learning", "growing", "proficient", "mastered"];

  function isoNow(now = new Date()) {
    return new Date(now).toISOString();
  }

  function dateKey(value = new Date()) {
    const date = new Date(value);
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }

  function clamp(value, minimum, maximum) {
    return Math.min(maximum, Math.max(minimum, value));
  }

  function ratio(numerator, denominator) {
    return denominator > 0 ? numerator / denominator : 0;
  }

  function round(value, digits = 3) {
    const factor = 10 ** digits;
    return Math.round(value * factor) / factor;
  }

  function median(values) {
    if (!values.length) return null;
    const sorted = [...values].sort((left, right) => left - right);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  }

  function emptyBandStats() {
    return {
      sampleCount: 0,
      firstTryCorrectCount: 0,
      finalCorrectCount: 0,
      hintUsedCount: 0,
      firstTryRate: 0,
      finalCorrectRate: 0,
      hintRate: 0
    };
  }

  function createSkillStats(skillTag) {
    const definition = SKILL_DEFINITIONS[skillTag] || { label: skillTag, family: "other" };
    return {
      skillTag,
      label: definition.label,
      skillFamily: definition.family,
      sampleCount: 0,
      recentSampleCount: 0,
      firstTryCorrectCount: 0,
      finalCorrectCount: 0,
      hintUsedCount: 0,
      highHintCount: 0,
      totalAttempts: 0,
      activeDays: 0,
      recentActiveDays: 0,
      activeDateKeys: [],
      lastPracticedAt: null,
      recentFirstTryRate: 0,
      recentFinalCorrectRate: 0,
      recentHintRate: 0,
      recentHighHintRate: 0,
      recentAverageAttempts: 0,
      recentMedianResponseTime: null,
      difficultyBands: {
        warmup: emptyBandStats(),
        core: emptyBandStats(),
        challenge: emptyBandStats()
      },
      recentDifficultyBands: {
        warmup: emptyBandStats(),
        core: emptyBandStats(),
        challenge: emptyBandStats()
      },
      proficiencyStatus: "not_enough_data",
      difficultyFit: "just_right",
      recommendedAction: "keep",
      confidence: "low",
      confidenceScore: 0,
      statusStability: { pendingStatus: null, count: 0 }
    };
  }

  function createLearningProfile(now = new Date()) {
    const timestamp = isoNow(now);
    return {
      schemaVersion: SCHEMA_VERSION,
      createdAt: timestamp,
      updatedAt: timestamp,
      recentAttempts: [],
      skillStats: {},
      dailySummaries: {},
      lastEvaluationAt: null
    };
  }

  function ensureSkillStats(candidate, skillTag) {
    const fallback = createSkillStats(skillTag);
    if (!candidate || typeof candidate !== "object") return fallback;
    const stats = { ...fallback, ...candidate };
    stats.activeDateKeys = Array.isArray(candidate.activeDateKeys)
      ? [...new Set(candidate.activeDateKeys)].sort().slice(-MAX_DAILY_SUMMARIES)
      : [];
    stats.activeDays = Math.max(Number(candidate.activeDays) || 0, stats.activeDateKeys.length);
    stats.difficultyBands = {};
    stats.recentDifficultyBands = {};
    ["warmup", "core", "challenge"].forEach((band) => {
      stats.difficultyBands[band] = { ...emptyBandStats(), ...(candidate.difficultyBands && candidate.difficultyBands[band]) };
      stats.recentDifficultyBands[band] = { ...emptyBandStats(), ...(candidate.recentDifficultyBands && candidate.recentDifficultyBands[band]) };
    });
    stats.statusStability = { ...fallback.statusStability, ...(candidate.statusStability || {}) };
    return stats;
  }

  function ensureLearningProfile(candidate, now = new Date()) {
    if (!candidate || typeof candidate !== "object") return createLearningProfile(now);
    const profile = candidate.schemaVersion === SCHEMA_VERSION ? candidate : createLearningProfile(now);
    profile.schemaVersion = SCHEMA_VERSION;
    profile.createdAt = profile.createdAt || isoNow(now);
    profile.updatedAt = profile.updatedAt || profile.createdAt;
    profile.recentAttempts = Array.isArray(profile.recentAttempts) ? profile.recentAttempts.slice(-MAX_RECENT_ATTEMPTS) : [];
    profile.skillStats = profile.skillStats && typeof profile.skillStats === "object" ? profile.skillStats : {};
    profile.skillStats = Object.fromEntries(Object.entries(profile.skillStats).map(
      ([skillTag, stats]) => [skillTag, ensureSkillStats(stats, skillTag)]
    ));
    profile.dailySummaries = profile.dailySummaries && typeof profile.dailySummaries === "object" ? profile.dailySummaries : {};
    return profile;
  }

  function loadLearningProfile(storage, now = new Date()) {
    try {
      const saved = JSON.parse(storage.getItem(STORAGE_KEY) || "null");
      return ensureLearningProfile(saved, now);
    } catch {
      return createLearningProfile(now);
    }
  }

  function saveLearningProfile(storage, profile) {
    storage.setItem(STORAGE_KEY, JSON.stringify(profile));
  }

  function normalizeEvent(event, now = new Date()) {
    const timestamp = event.timestamp || isoNow(now);
    const uniqueTags = [...new Set((event.skillTags || []).filter(Boolean))];
    return {
      eventId: String(event.eventId || `${timestamp}:${Math.random().toString(36).slice(2)}`),
      timestamp,
      difficulty: event.difficulty || "medium",
      questionType: event.questionType || "calculation",
      skillTags: uniqueTags,
      difficultyBand: ["warmup", "core", "challenge"].includes(event.difficultyBand) ? event.difficultyBand : "core",
      cognitiveLoad: ["low", "medium", "high"].includes(event.cognitiveLoad) ? event.cognitiveLoad : "medium",
      stepCount: Math.max(1, Number(event.stepCount) || 1),
      requiresCarry: Boolean(event.requiresCarry),
      requiresBorrow: Boolean(event.requiresBorrow),
      operationMode: event.operationMode || "mixed",
      firstTryCorrect: Boolean(event.firstTryCorrect),
      totalAttempts: Math.max(1, Number(event.totalAttempts) || 1),
      hintsUsed: Math.max(0, Number(event.hintsUsed) || 0),
      manualHints: Math.max(0, Number(event.manualHints) || 0),
      automaticHints: Math.max(0, Number(event.automaticHints) || 0),
      maxHintLevelUsed: clamp(Number(event.maxHintLevelUsed) || 0, 0, 3),
      finalCorrect: event.finalCorrect !== false,
      responseTimeSeconds: Math.max(0, Number(event.responseTimeSeconds) || 0),
      rawResponseTimeSeconds: Math.max(0, Number(event.rawResponseTimeSeconds) || Number(event.responseTimeSeconds) || 0),
      sessionId: String(event.sessionId || "unknown-session"),
      dateKey: event.dateKey || dateKey(timestamp),
      problemId: event.problemId ? String(event.problemId) : undefined
    };
  }

  function updateBandTotals(bandStats, event) {
    bandStats.sampleCount += 1;
    bandStats.firstTryCorrectCount += Number(event.firstTryCorrect);
    bandStats.finalCorrectCount += Number(event.finalCorrect);
    bandStats.hintUsedCount += Number(event.hintsUsed > 0);
    bandStats.firstTryRate = round(ratio(bandStats.firstTryCorrectCount, bandStats.sampleCount));
    bandStats.finalCorrectRate = round(ratio(bandStats.finalCorrectCount, bandStats.sampleCount));
    bandStats.hintRate = round(ratio(bandStats.hintUsedCount, bandStats.sampleCount));
  }

  function summarizeBand(events) {
    const summary = emptyBandStats();
    events.forEach((event) => updateBandTotals(summary, event));
    return summary;
  }

  function confidenceFor(stats) {
    const sampleEvidence = Math.min(1, stats.recentSampleCount / LEARNING_THRESHOLDS.masteredSamples);
    const dayEvidence = Math.min(1, stats.recentActiveDays / LEARNING_THRESHOLDS.masteredActiveDays);
    const representedBands = Object.values(stats.recentDifficultyBands).filter((band) => band.sampleCount > 0).length;
    const bandEvidence = Math.min(1, representedBands / 2);
    const score = round(sampleEvidence * 0.55 + dayEvidence * 0.30 + bandEvidence * 0.15);
    const level = score >= LEARNING_THRESHOLDS.confidenceHigh
      ? "high"
      : (score >= LEARNING_THRESHOLDS.confidenceMedium ? "medium" : "low");
    return { score, level };
  }

  function rawProficiencyFor(stats) {
    const t = LEARNING_THRESHOLDS;
    if (stats.recentSampleCount < t.minimumSamples) return "not_enough_data";
    const challenge = stats.recentDifficultyBands.challenge;
    if (
      stats.recentSampleCount >= t.masteredSamples &&
      stats.recentActiveDays >= t.masteredActiveDays &&
      stats.recentFirstTryRate >= t.masteredFirstTryRate &&
      stats.recentHintRate <= t.masteredHintRate &&
      stats.recentHighHintRate <= t.masteredHighHintRate &&
      stats.recentAverageAttempts <= t.masteredAverageAttempts &&
      challenge.sampleCount >= t.masteredChallengeSamples &&
      challenge.firstTryRate >= t.masteredChallengeFirstTryRate &&
      challenge.hintRate <= t.masteredChallengeHintRate
    ) return "mastered";
    if (
      stats.recentSampleCount >= t.proficientSamples &&
      stats.recentActiveDays >= t.proficientActiveDays &&
      stats.recentFirstTryRate >= t.proficientFirstTryRate &&
      stats.recentHintRate <= t.proficientHintRate &&
      stats.recentHighHintRate <= t.proficientHighHintRate &&
      stats.recentAverageAttempts <= t.proficientAverageAttempts
    ) return "proficient";
    if (
      stats.recentFirstTryRate >= t.growingFirstTryRate &&
      stats.recentFinalCorrectRate >= t.growingFinalCorrectRate &&
      stats.recentHighHintRate <= t.growingHighHintRate &&
      stats.recentAverageAttempts <= t.growingAverageAttempts
    ) return "growing";
    return "learning";
  }

  function stabilizeStatus(stats, desiredStatus) {
    const previous = stats.proficiencyStatus || "not_enough_data";
    if (previous === "not_enough_data") {
      stats.statusStability = { pendingStatus: null, count: 0 };
      return desiredStatus;
    }
    if (desiredStatus === "not_enough_data" || desiredStatus === previous) {
      stats.statusStability = { pendingStatus: null, count: 0 };
      return previous;
    }

    const previousRank = STATUS_ORDER.indexOf(previous);
    const desiredRank = STATUS_ORDER.indexOf(desiredStatus);
    const direction = desiredRank > previousRank ? 1 : -1;
    const pending = stats.statusStability && stats.statusStability.pendingStatus === desiredStatus
      ? { pendingStatus: desiredStatus, count: stats.statusStability.count + 1 }
      : { pendingStatus: desiredStatus, count: 1 };
    stats.statusStability = pending;
    const confirmations = direction > 0
      ? LEARNING_THRESHOLDS.upgradeConfirmations
      : LEARNING_THRESHOLDS.downgradeConfirmations;
    if (pending.count < confirmations) return previous;

    stats.statusStability = { pendingStatus: null, count: 0 };
    return STATUS_ORDER[clamp(previousRank + direction, 0, STATUS_ORDER.length - 1)];
  }

  function difficultyFitFor(stats) {
    const t = LEARNING_THRESHOLDS;
    if (stats.recentSampleCount < t.minimumSamples) return "just_right";
    const challenge = stats.recentDifficultyBands.challenge;
    const challengeSupportsIncrease = challenge.sampleCount < t.tooEasyChallengeSamples || challenge.firstTryRate >= t.tooEasyChallengeFirstTryRate;
    if (
      stats.recentSampleCount >= t.tooEasySamples &&
      stats.recentActiveDays >= t.tooEasyActiveDays &&
      stats.recentFirstTryRate >= t.tooEasyFirstTryRate &&
      stats.recentHintRate <= t.tooEasyHintRate &&
      stats.recentAverageAttempts <= t.tooEasyAverageAttempts &&
      challengeSupportsIncrease
    ) return "too_easy";

    if (stats.recentSampleCount >= t.tooHardSamples) {
      const hardSignals = [
        stats.recentFirstTryRate < t.tooHardFirstTryRate,
        stats.recentHintRate > t.tooHardHintRate,
        stats.recentHighHintRate > t.tooHardHighHintRate,
        stats.recentAverageAttempts > t.tooHardAverageAttempts
      ].filter(Boolean).length;
      if (hardSignals >= t.tooHardSignalCount) return "too_hard";
    }
    return "just_right";
  }

  function recommendedActionFor(stats) {
    if (stats.proficiencyStatus === "not_enough_data" || stats.confidence === "low") return "keep";
    if (stats.difficultyFit === "too_hard") return stats.confidence === "high" ? "step_back" : "more_practice";
    if (
      stats.difficultyFit === "too_easy" &&
      ["proficient", "mastered"].includes(stats.proficiencyStatus) &&
      stats.confidence === "high"
    ) return "increase_challenge";
    if (["learning", "growing"].includes(stats.proficiencyStatus)) return "more_practice";
    return "keep";
  }

  function recomputeSkill(profile, skillTag) {
    const stats = profile.skillStats[skillTag];
    if (!stats) return null;
    const events = profile.recentAttempts
      .filter((event) => event.skillTags.includes(skillTag))
      .slice(-LEARNING_THRESHOLDS.recentWindowSize);
    stats.recentSampleCount = events.length;
    stats.recentActiveDays = new Set(events.map((event) => event.dateKey)).size;
    stats.recentFirstTryRate = round(ratio(events.filter((event) => event.firstTryCorrect).length, events.length));
    stats.recentFinalCorrectRate = round(ratio(events.filter((event) => event.finalCorrect).length, events.length));
    stats.recentHintRate = round(ratio(events.filter((event) => event.hintsUsed > 0).length, events.length));
    stats.recentHighHintRate = round(ratio(events.filter((event) => event.maxHintLevelUsed >= LEARNING_THRESHOLDS.highHintLevel).length, events.length));
    stats.recentAverageAttempts = round(ratio(events.reduce((sum, event) => sum + event.totalAttempts, 0), events.length), 2);
    const responseTimes = events.map((event) => Math.min(event.responseTimeSeconds, LEARNING_THRESHOLDS.responseTimeCapSeconds));
    stats.recentMedianResponseTime = events.length ? round(median(responseTimes), 1) : null;
    ["warmup", "core", "challenge"].forEach((band) => {
      stats.recentDifficultyBands[band] = summarizeBand(events.filter((event) => event.difficultyBand === band));
    });
    const confidence = confidenceFor(stats);
    stats.confidence = confidence.level;
    stats.confidenceScore = confidence.score;
    stats.proficiencyStatus = stabilizeStatus(stats, rawProficiencyFor(stats));
    stats.difficultyFit = difficultyFitFor(stats);
    stats.recommendedAction = recommendedActionFor(stats);
    return stats;
  }

  function dailySummary(profile, date) {
    const summary = profile.dailySummaries[date] || {
      questionsCompleted: 0,
      firstTryCorrect: 0,
      hintsUsed: 0,
      skillsPracticed: [],
      sessionCount: 0,
      sessionIds: []
    };
    profile.dailySummaries[date] = summary;
    const retainedDates = Object.keys(profile.dailySummaries).sort().slice(-MAX_DAILY_SUMMARIES);
    profile.dailySummaries = Object.fromEntries(retainedDates.map((key) => [key, profile.dailySummaries[key]]));
    return summary;
  }

  // One active plan item at a time. An unfinished retry is not a completed
  // exercise or a mastery sample, even when its plan is later replaced.
  function noteUnfinishedRetry(profile, date, problemId) {
    const summary = dailySummary(profile, date);
    if (summary.pendingId === problemId) return;
    summary.pendingId = problemId;
    summary.unfinished = (summary.unfinished || 0) + 1;
  }

  function updateDailySummary(profile, event) {
    const summary = dailySummary(profile, event.dateKey);
    if (summary.pendingId && summary.pendingId === event.problemId) {
      summary.unfinished -= 1;
      delete summary.pendingId;
    }
    summary.questionsCompleted += 1;
    summary.firstTryCorrect += Number(event.firstTryCorrect);
    summary.hintsUsed += event.hintsUsed;
    summary.manualHints = (summary.manualHints || 0) + event.manualHints;
    summary.automaticHints = (summary.automaticHints || 0) + event.automaticHints;
    summary.skillsPracticed = [...new Set([...summary.skillsPracticed, ...event.skillTags])];
    summary.sessionIds = [...new Set([...summary.sessionIds, event.sessionId])];
    summary.sessionCount = summary.sessionIds.length;
  }

  function recordLearningEvent(profileInput, eventInput, now = new Date()) {
    const profile = ensureLearningProfile(profileInput, now);
    const event = normalizeEvent(eventInput, now);
    if (profile.recentAttempts.some((item) => item.eventId === event.eventId)) {
      return { profile, event, recorded: false };
    }

    profile.recentAttempts.push(event);
    profile.recentAttempts = profile.recentAttempts.slice(-MAX_RECENT_ATTEMPTS);
    event.skillTags.forEach((skillTag) => {
      const stats = ensureSkillStats(profile.skillStats[skillTag], skillTag);
      stats.sampleCount += 1;
      stats.firstTryCorrectCount += Number(event.firstTryCorrect);
      stats.finalCorrectCount += Number(event.finalCorrect);
      stats.hintUsedCount += Number(event.hintsUsed > 0);
      stats.highHintCount += Number(event.maxHintLevelUsed >= LEARNING_THRESHOLDS.highHintLevel);
      stats.totalAttempts += event.totalAttempts;
      stats.lastPracticedAt = event.timestamp;
      const alreadyActive = stats.activeDateKeys.includes(event.dateKey);
      stats.activeDateKeys = [...new Set([...stats.activeDateKeys, event.dateKey])].sort().slice(-MAX_DAILY_SUMMARIES);
      if (!alreadyActive) stats.activeDays += 1;
      updateBandTotals(stats.difficultyBands[event.difficultyBand], event);
      profile.skillStats[skillTag] = stats;
    });
    updateDailySummary(profile, event);
    event.skillTags.forEach((skillTag) => recomputeSkill(profile, skillTag));
    profile.updatedAt = event.timestamp;
    profile.lastEvaluationAt = event.timestamp;
    return { profile, event, recorded: true };
  }

  function getSkillEvaluation(profileInput, skillTag) {
    const profile = ensureLearningProfile(profileInput);
    const stats = profile.skillStats[skillTag];
    if (!stats) {
      const empty = createSkillStats(skillTag);
      return {
        proficiencyStatus: empty.proficiencyStatus,
        difficultyFit: empty.difficultyFit,
        recommendedAction: empty.recommendedAction,
        confidence: empty.confidence,
        confidenceScore: empty.confidenceScore
      };
    }
    return {
      proficiencyStatus: stats.proficiencyStatus,
      difficultyFit: stats.difficultyFit,
      recommendedAction: stats.recommendedAction,
      confidence: stats.confidence,
      confidenceScore: stats.confidenceScore
    };
  }

  function recentDateKeys(days, now = new Date()) {
    const keys = [];
    const cursor = new Date(now);
    cursor.setHours(12, 0, 0, 0);
    for (let offset = days - 1; offset >= 0; offset -= 1) {
      const date = new Date(cursor);
      date.setDate(cursor.getDate() - offset);
      keys.push(dateKey(date));
    }
    return keys;
  }

  function observationFor(stats) {
    if (stats.recommendedAction === "increase_challenge") {
      return `${stats.label}最近表现很稳定，可以逐渐增加一点挑战。`;
    }
    if (stats.recommendedAction === "step_back") {
      return `${stats.label}最近还常需要提示，先多练几次基础步骤会更合适。`;
    }
    if (stats.recommendedAction === "more_practice") {
      return `${stats.label}正在逐步进步，继续保持当前练习节奏。`;
    }
    return `${stats.label}大多数可以独立完成，继续保持当前难度。`;
  }

  function getLearningProfileSummary(profileInput, now = new Date()) {
    const profile = ensureLearningProfile(profileInput, now);
    const keys = recentDateKeys(7, now);
    const summaries = keys.map((key) => profile.dailySummaries[key]).filter(Boolean);
    const questionsCompleted = summaries.reduce((sum, day) => sum + day.questionsCompleted, 0);
    const firstTryCorrect = summaries.reduce((sum, day) => sum + day.firstTryCorrect, 0);
    const hintsUsed = summaries.reduce((sum, day) => sum + day.hintsUsed, 0);
    const practiceDays = summaries.filter(day => day.questionsCompleted > 0).length;
    const evaluatedSkills = Object.values(profile.skillStats)
      .filter((stats) => stats.proficiencyStatus !== "not_enough_data")
      .sort((left, right) => String(right.lastPracticedAt).localeCompare(String(left.lastPracticedAt)));
    const categories = {
      strong: evaluatedSkills.filter((stats) => ["proficient", "mastered"].includes(stats.proficiencyStatus)),
      growing: evaluatedSkills.filter((stats) => stats.proficiencyStatus === "growing"),
      practice: evaluatedSkills.filter((stats) => stats.proficiencyStatus === "learning")
    };
    const observations = evaluatedSkills.slice(0, 3).map(observationFor);
    if (!observations.length) observations.push("最近数据还比较少，再练几次后会有更准确的建议。");
    return {
      recentSevenDays: {
        practiceDays,
        questionsCompleted,
        firstTryCorrectRate: round(ratio(firstTryCorrect, questionsCompleted)),
        hintsUsed,
        manualHints: summaries.reduce((sum, day) => sum + (day.manualHints || 0), 0),
        automaticHints: summaries.reduce((sum, day) => sum + (day.automaticHints || 0), 0),
        unfinished: summaries.reduce((sum, day) => sum + (day.unfinished || 0), 0),
        averageQuestionsPerDay: practiceDays ? round(questionsCompleted / practiceDays, 1) : 0
      },
      categories,
      observations
    };
  }

  function getSkillDebugDetails(profileInput, skillTag) {
    const profile = ensureLearningProfile(profileInput);
    const stats = profile.skillStats[skillTag] || createSkillStats(skillTag);
    return {
      skillTag,
      label: stats.label,
      skillFamily: stats.skillFamily,
      sampleCount: stats.sampleCount,
      recentSampleCount: stats.recentSampleCount,
      activeDays: stats.activeDays,
      recentActiveDays: stats.recentActiveDays,
      firstTryRate: stats.recentFirstTryRate,
      hintRate: stats.recentHintRate,
      highHintRate: stats.recentHighHintRate,
      averageAttempts: stats.recentAverageAttempts,
      medianResponseTime: stats.recentMedianResponseTime,
      difficultyBands: stats.recentDifficultyBands,
      proficiencyStatus: stats.proficiencyStatus,
      difficultyFit: stats.difficultyFit,
      recommendedAction: stats.recommendedAction,
      confidence: stats.confidence,
      confidenceScore: stats.confidenceScore,
      recentHistory: profile.recentAttempts.filter((event) => event.skillTags.includes(skillTag)).slice(-10)
    };
  }

  function getSkillPriorityScores(profileInput) {
    const profile = ensureLearningProfile(profileInput);
    const actionWeights = { step_back: 4, more_practice: 3, keep: 1, increase_challenge: 0 };
    return Object.values(profile.skillStats)
      .map((stats) => ({
        skillTag: stats.skillTag,
        score: actionWeights[stats.recommendedAction] + (stats.confidence === "high" ? 1 : 0),
        evaluation: getSkillEvaluation(profile, stats.skillTag)
      }))
      .sort((left, right) => right.score - left.score);
  }

  const api = {
    STORAGE_KEY,
    SCHEMA_VERSION,
    MAX_RECENT_ATTEMPTS,
    MAX_DAILY_SUMMARIES,
    LEARNING_THRESHOLDS,
    SKILL_DEFINITIONS,
    SKILL_FAMILIES,
    PROFICIENCY_LABELS,
    PROFICIENCY_ICONS,
    createLearningProfile,
    ensureLearningProfile,
    loadLearningProfile,
    saveLearningProfile,
    normalizeEvent,
    noteUnfinishedRetry,
    recordLearningEvent,
    getSkillEvaluation,
    getLearningProfileSummary,
    getSkillDebugDetails,
    getSkillPriorityScores,
    dateKey
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.MathLearningAnalytics = api;
}(typeof globalThis !== "undefined" ? globalThis : this));
