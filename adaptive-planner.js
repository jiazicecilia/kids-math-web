(function attachAdaptivePlanner(root) {
  "use strict";

  const generator = root.MathProblemGenerator || (typeof require === "function" ? require("./problem-generator.js") : null);
  const analytics = root.MathLearningAnalytics || (typeof require === "function" ? require("./learning-analytics.js") : null);

  const STORAGE_KEY = "zuozuoCurrentAdaptivePlan";
  const SCHEMA_VERSION = 1;

  const ADAPTIVE_CONFIG = Object.freeze({
    defaultPlanSize: 6,
    roleRatios: Object.freeze({ warmup: 0.28, core: 0.37, review: 0.20, challenge: 0.15 }),
    coldStartThresholds: Object.freeze([
      { minimumAttempts: 35, adaptiveShare: 1 },
      { minimumAttempts: 15, adaptiveShare: 0.60 },
      { minimumAttempts: 5, adaptiveShare: 0.25 },
      { minimumAttempts: 0, adaptiveShare: 0 }
    ]),
    minimumAdaptiveShareForParentMessage: 0.60,
    minConfidenceForReview: "medium",
    minConfidenceForChallenge: "high",
    minConfidenceForStepBack: "medium",
    maxSameSkillPerPlan: 2,
    maxSameFamilyPerPlan: 3,
    maxTooHardSkillPerPlan: 1,
    maxConsecutiveHighLoad: 2,
    recentSkillWindow: 12,
    recentKindWindow: 18,
    candidatePoolSize: 42,
    recentSkillCooldownPenalty: 1.25,
    immediateSkillRepeatPenalty: 8,
    repeatedKindPenalty: 5,
    maintenanceWeight: 2.5,
    daysForMaintenanceBoost: 3
  });

  const CONFIDENCE_RANK = Object.freeze({ low: 0, medium: 1, high: 2 });

  const PREREQUISITE_SKILLS = Object.freeze({
    carry_addition: ["basic_addition"],
    borrow_subtraction: ["basic_subtraction"],
    gap_two_step: ["gap_one_step"],
    comparison_expression_number: ["comparison_number_number"],
    comparison_expression_expression: ["comparison_expression_number"],
    two_step_add: ["carry_addition", "basic_addition"],
    two_step_subtract: ["borrow_subtraction", "basic_subtraction"],
    two_step_mixed: ["two_step_add", "two_step_subtract"],
    pattern_alternating: ["pattern_fixed"],
    pattern_progressive: ["pattern_fixed", "pattern_alternating"],
    story_two_step: ["story_one_step"]
  });

  const CHALLENGE_SKILLS = Object.freeze({
    basic_addition: ["carry_addition"],
    carry_addition: ["two_step_add"],
    basic_subtraction: ["borrow_subtraction"],
    borrow_subtraction: ["two_step_subtract"],
    comparison_number_number: ["comparison_expression_number"],
    comparison_expression_number: ["comparison_expression_expression"],
    two_step_add: ["two_step_mixed"],
    two_step_subtract: ["two_step_mixed"],
    pattern_fixed: ["pattern_alternating", "pattern_progressive"],
    story_one_step: ["story_two_step"]
  });

  const ROLE_LABELS = Object.freeze({
    warmup: "热身",
    core: "主练",
    review: "复练",
    challenge: "挑战"
  });

  function randomInt(rng, minimum, maximum) {
    return Math.floor(rng() * (maximum - minimum + 1)) + minimum;
  }

  function shuffled(items, rng) {
    const result = [...items];
    for (let index = result.length - 1; index > 0; index -= 1) {
      const swapIndex = randomInt(rng, 0, index);
      [result[index], result[swapIndex]] = [result[swapIndex], result[index]];
    }
    return result;
  }

  function confidenceAtLeast(actual, required) {
    return (CONFIDENCE_RANK[actual] || 0) >= (CONFIDENCE_RANK[required] || 0);
  }

  function dateKey(value = new Date()) {
    return analytics.dateKey(value);
  }

  function dayDistance(now, timestamp) {
    if (!timestamp) return 30;
    const current = new Date(now);
    const previous = new Date(timestamp);
    if (Number.isNaN(previous.getTime())) return 30;
    return Math.max(0, Math.floor((current.getTime() - previous.getTime()) / 86400000));
  }

  function profileAttemptCount(profile) {
    return profile && Array.isArray(profile.recentAttempts) ? profile.recentAttempts.length : 0;
  }

  function getAdaptiveShare(profile) {
    const attempts = profileAttemptCount(profile);
    return ADAPTIVE_CONFIG.coldStartThresholds.find((entry) => attempts >= entry.minimumAttempts).adaptiveShare;
  }

  function createSettingsSignature(options, dailyGoal) {
    const difficulty = generator.difficultySettings[options.difficulty] ? options.difficulty : "medium";
    const mode = ["add", "sub", "mix"].includes(options.mode) ? options.mode : "mix";
    const kind = options.kind || "mix";
    return JSON.stringify({ difficulty, mode, kind, dailyGoal: Number(dailyGoal) || ADAPTIVE_CONFIG.defaultPlanSize });
  }

  function skillFamily(skillTag) {
    return analytics.SKILL_DEFINITIONS[skillTag] ? analytics.SKILL_DEFINITIONS[skillTag].family : "other";
  }

  function evaluationFor(profile, skillTag) {
    const stats = profile && profile.skillStats ? profile.skillStats[skillTag] : null;
    if (!stats) {
      return {
        skillTag,
        proficiencyStatus: "not_enough_data",
        difficultyFit: "just_right",
        recommendedAction: "keep",
        confidence: "low",
        confidenceScore: 0,
        recentSampleCount: 0,
        lastPracticedAt: null
      };
    }
    return {
      skillTag,
      proficiencyStatus: stats.proficiencyStatus,
      difficultyFit: stats.difficultyFit,
      recommendedAction: stats.recommendedAction,
      confidence: stats.confidence,
      confidenceScore: stats.confidenceScore,
      recentSampleCount: stats.recentSampleCount,
      lastPracticedAt: stats.lastPracticedAt
    };
  }

  function modeAllowsSkill(skillTag, mode) {
    if (mode === "mix") return true;
    const addOnly = ["basic_addition", "carry_addition", "two_step_add", "grouping_repeated_addition"];
    const subOnly = ["basic_subtraction", "borrow_subtraction", "two_step_subtract"];
    if (mode === "add" && subOnly.includes(skillTag)) return false;
    if (mode === "sub" && addOnly.includes(skillTag)) return false;
    if (skillTag === "two_step_mixed") return false;
    return true;
  }

  function kindAllowsSkill(skillTag, kind) {
    if (kind === "mix") return true;
    const exactKinds = {
      basic_addition: "normal",
      basic_subtraction: "normal",
      gap_one_step: "missing",
      gap_two_step: "missing",
      comparison_number_number: "compare",
      comparison_expression_number: "compare",
      comparison_expression_expression: "compare",
      two_step_add: "chain",
      two_step_subtract: "chain",
      two_step_mixed: "chain",
      pattern_fixed: "pattern",
      pattern_alternating: "pattern",
      pattern_progressive: "pattern",
      story_one_step: "story",
      story_two_step: "story",
      grouping_repeated_addition: "group"
    };
    if (skillTag === "carry_addition" || skillTag === "borrow_subtraction") {
      return ["normal", "missing", "compare", "chain", "story", "group"].includes(kind);
    }
    return exactKinds[skillTag] === kind;
  }

  function skillAllowedInContext(skillTag, context) {
    return modeAllowsSkill(skillTag, context.mode) && kindAllowsSkill(skillTag, context.kind);
  }

  function prerequisitesFor(skillTag, context) {
    let targets = PREREQUISITE_SKILLS[skillTag] || [skillTag];
    if (skillTag === "two_step_mixed") {
      if (context.mode === "add") targets = ["two_step_add"];
      if (context.mode === "sub") targets = ["two_step_subtract"];
    }
    return targets.filter((tag) => skillAllowedInContext(tag, context));
  }

  function challengesFor(skillTag, context) {
    const targets = [skillTag, ...(CHALLENGE_SKILLS[skillTag] || [])];
    return [...new Set(targets)].filter((tag) => skillAllowedInContext(tag, context));
  }

  function recentSkillFrequency(profile, skillTag) {
    if (!profile || !Array.isArray(profile.recentAttempts)) return 0;
    return profile.recentAttempts
      .slice(-ADAPTIVE_CONFIG.recentSkillWindow)
      .filter((event) => event.skillTags.includes(skillTag)).length;
  }

  function recentKindFrequency(profile, questionType) {
    if (!profile || !Array.isArray(profile.recentAttempts)) return 0;
    return profile.recentAttempts
      .slice(-ADAPTIVE_CONFIG.recentKindWindow)
      .filter((event) => event.questionType === questionType).length;
  }

  function buildRoleContext(profile, options, now = new Date()) {
    const context = {
      profile,
      difficulty: options.difficulty,
      mode: options.mode,
      kind: options.kind,
      now,
      reviewMatches: new Map(),
      challengeMatches: new Map(),
      reviewSources: [],
      challengeSources: []
    };

    Object.keys(profile && profile.skillStats ? profile.skillStats : {}).forEach((skillTag) => {
      if (!skillAllowedInContext(skillTag, context)) return;
      const evaluation = evaluationFor(profile, skillTag);
      const reviewConfidence = confidenceAtLeast(evaluation.confidence, ADAPTIVE_CONFIG.minConfidenceForReview);
      const stepBackConfidence = confidenceAtLeast(evaluation.confidence, ADAPTIVE_CONFIG.minConfidenceForStepBack);

      if (evaluation.recommendedAction === "step_back" && stepBackConfidence) {
        const targets = prerequisitesFor(skillTag, context);
        if (targets.length) {
          const source = { sourceSkill: skillTag, targets, type: "step_back", evaluation };
          context.reviewSources.push(source);
          targets.forEach((target) => context.reviewMatches.set(target, source));
        }
      } else if (
        reviewConfidence &&
        (evaluation.recommendedAction === "more_practice" ||
          (["learning", "growing"].includes(evaluation.proficiencyStatus) && evaluation.difficultyFit === "just_right"))
      ) {
        const source = { sourceSkill: skillTag, targets: [skillTag], type: "practice", evaluation };
        context.reviewSources.push(source);
        context.reviewMatches.set(skillTag, source);
      }

      if (
        confidenceAtLeast(evaluation.confidence, ADAPTIVE_CONFIG.minConfidenceForChallenge) &&
        ["proficient", "mastered"].includes(evaluation.proficiencyStatus) &&
        evaluation.difficultyFit !== "too_hard" &&
        (evaluation.recommendedAction === "increase_challenge" || evaluation.difficultyFit === "too_easy")
      ) {
        const targets = challengesFor(skillTag, context);
        if (targets.length) {
          const source = { sourceSkill: skillTag, targets, type: "challenge", evaluation };
          context.challengeSources.push(source);
          targets.forEach((target) => context.challengeMatches.set(target, source));
        }
      }
    });

    return context;
  }

  function getSkillPriority(skillTag, role, context) {
    if (!skillAllowedInContext(skillTag, context)) return -1000;
    const evaluation = evaluationFor(context.profile, skillTag);
    const daysSincePractice = dayDistance(context.now, evaluation.lastPracticedAt);
    const recentFrequency = recentSkillFrequency(context.profile, skillTag);
    let score = -recentFrequency * ADAPTIVE_CONFIG.recentSkillCooldownPenalty;

    if (role === "warmup") {
      if (evaluation.difficultyFit === "too_hard") return -1000;
      if (evaluation.proficiencyStatus === "proficient") score += 11;
      else if (evaluation.proficiencyStatus === "mastered") score += 9;
      else if (evaluation.proficiencyStatus === "growing") score += 4;
      if (["just_right", "too_easy"].includes(evaluation.difficultyFit)) score += 2;
      if (["proficient", "mastered"].includes(evaluation.proficiencyStatus)) {
        score += Math.min(4, daysSincePractice / ADAPTIVE_CONFIG.daysForMaintenanceBoost) * ADAPTIVE_CONFIG.maintenanceWeight;
      }
    } else if (role === "core") {
      if (evaluation.difficultyFit === "too_hard") return -1000;
      if (evaluation.proficiencyStatus === "growing") score += 12;
      else if (evaluation.proficiencyStatus === "learning" && evaluation.difficultyFit === "just_right") score += 10;
      else if (evaluation.proficiencyStatus === "proficient") score += 3;
      else if (evaluation.proficiencyStatus === "mastered") score -= 2;
      if (evaluation.recommendedAction === "more_practice") score += 4;
      if (evaluation.difficultyFit === "too_easy") score -= 4;
      if (daysSincePractice >= 2 && ["learning", "growing"].includes(evaluation.proficiencyStatus)) score += 3;
    } else if (role === "review") {
      const match = context.reviewMatches.get(skillTag);
      if (!match) return -1000;
      score += match.type === "step_back" ? 18 : 14;
      score += Math.min(4, daysSincePractice);
    } else if (role === "challenge") {
      const match = context.challengeMatches.get(skillTag);
      if (!match || match.evaluation.difficultyFit === "too_hard") return -1000;
      score += 18;
      if (match.evaluation.recommendedAction === "increase_challenge") score += 5;
      if (skillTag !== match.sourceSkill) score += 3;
    }
    return score;
  }

  function allocateRoleCounts(count, roleContext) {
    const total = Math.max(1, Math.floor(Number(count) || ADAPTIVE_CONFIG.defaultPlanSize));
    let warmup;
    let core;
    let review;
    let challenge;

    if (total === 6) {
      warmup = 2;
      core = 2;
      review = roleContext.reviewSources.length ? 1 : 0;
      challenge = roleContext.challengeSources.length ? 1 : 0;
    } else {
      warmup = Math.max(1, Math.round(total * ADAPTIVE_CONFIG.roleRatios.warmup));
      review = roleContext.reviewSources.length ? Math.max(1, Math.round(total * ADAPTIVE_CONFIG.roleRatios.review)) : 0;
      challenge = roleContext.challengeSources.length ? Math.max(1, Math.round(total * ADAPTIVE_CONFIG.roleRatios.challenge)) : 0;
      core = total - warmup - review - challenge;
      while (core < 1 && challenge > 0) { challenge -= 1; core += 1; }
      while (core < 1 && review > 0) { review -= 1; core += 1; }
      while (core < 1 && warmup > 1) { warmup -= 1; core += 1; }
    }

    core = total - warmup - review - challenge;
    return { warmup, core, review, challenge };
  }

  function assignRolesToLoads(baseProblems, counts, rng) {
    const assignments = Array(baseProblems.length).fill(null);
    const available = () => assignments.map((value, index) => value === null ? index : -1).filter((index) => index >= 0);
    const place = (role, count, preferred) => {
      for (let placed = 0; placed < count; placed += 1) {
        const preferredIndexes = available().filter((index) => preferred(baseProblems[index].metadata.cognitiveLoad));
        const candidates = preferredIndexes.length ? preferredIndexes : available();
        if (!candidates.length) return;
        assignments[candidates[randomInt(rng, 0, candidates.length - 1)]] = role;
      }
    };

    place("challenge", counts.challenge, (load) => load === "high");
    place("warmup", counts.warmup, (load) => load !== "high");
    place("review", counts.review, (load) => load === "medium" || load === "high");
    available().forEach((index) => { assignments[index] = "core"; });
    return assignments;
  }

  function adaptivePositions(roles, share, rng) {
    const count = Math.round(roles.length * share);
    if (count <= 0) return new Set();
    const prioritized = [
      ...shuffled(roles.map((role, index) => ({ role, index })).filter((item) => ["review", "challenge"].includes(item.role)), rng),
      ...shuffled(roles.map((role, index) => ({ role, index })).filter((item) => !["review", "challenge"].includes(item.role)), rng)
    ];
    return new Set(prioritized.slice(0, count).map((item) => item.index));
  }

  function questionTypeForProblem(problem) {
    return problem.metadata.questionType;
  }

  function choosePrimarySkill(problem, role, context, selectedState) {
    let best = null;
    problem.metadata.skillTags.forEach((skillTag) => {
      let score = getSkillPriority(skillTag, role, context);
      const reviewMatch = role === "review" ? context.reviewMatches.get(skillTag) : null;
      if (
        reviewMatch &&
        reviewMatch.type === "step_back" &&
        (selectedState.sourceCounts[reviewMatch.sourceSkill] || 0) >= ADAPTIVE_CONFIG.maxTooHardSkillPerPlan
      ) score -= 1000;
      const family = skillFamily(skillTag);
      const skillCount = selectedState.skillCounts[skillTag] || 0;
      const familyCount = selectedState.familyCounts[family] || 0;
      if (context.kind === "mix" && skillCount >= ADAPTIVE_CONFIG.maxSameSkillPerPlan) return;
      if (context.kind === "mix" && familyCount >= ADAPTIVE_CONFIG.maxSameFamilyPerPlan) return;
      if (selectedState.lastSkill === skillTag) score -= ADAPTIVE_CONFIG.immediateSkillRepeatPenalty;
      if (recentKindFrequency(context.profile, questionTypeForProblem(problem)) === 0) score += 2;
      if (!best || score > best.score) best = { skillTag, family, score };
    });
    return best;
  }

  function containsReliableTooHard(problem, context) {
    return problem.metadata.skillTags.some((skillTag) => {
      const evaluation = evaluationFor(context.profile, skillTag);
      return evaluation.difficultyFit === "too_hard" && confidenceAtLeast(evaluation.confidence, "medium");
    });
  }

  function balancedFallback(baseProblem, context, selectedState, rng, avoidTooHard = false) {
    const candidates = [baseProblem];
    const allowedKinds = context.kind === "mix"
      ? shuffled(generator.getAllowedKinds(context.difficulty, context.mode), rng)
      : [context.kind];
    for (let attempt = 0; attempt < ADAPTIVE_CONFIG.candidatePoolSize * 2; attempt += 1) {
      const candidate = generator.generateProblem({
        difficulty: context.difficulty,
        mode: context.mode,
        kind: allowedKinds[attempt % allowedKinds.length]
      }, rng);
      if (context.kind === "mix" && candidate.metadata.cognitiveLoad !== baseProblem.metadata.cognitiveLoad) continue;
      candidates.push(candidate);
    }

    let relaxed = null;
    for (const candidate of candidates) {
      if (selectedState.prompts.has(candidate.prompt)) continue;
      if (avoidTooHard && containsReliableTooHard(candidate, context)) continue;
      for (const skillTag of candidate.metadata.skillTags) {
        const family = skillFamily(skillTag);
        const skillCount = selectedState.skillCounts[skillTag] || 0;
        const familyCount = selectedState.familyCounts[family] || 0;
        if (context.kind !== "mix" || (skillCount < ADAPTIVE_CONFIG.maxSameSkillPerPlan && familyCount < ADAPTIVE_CONFIG.maxSameFamilyPerPlan)) {
          if (selectedState.lastSkill !== skillTag) return { candidate, skillTag };
          if (!relaxed) relaxed = { candidate, skillTag };
        }
      }
    }
    return relaxed || { candidate: baseProblem, skillTag: baseProblem.metadata.skillTags[0] };
  }

  function selectionExplanation(role, skillTag, context) {
    const evaluation = evaluationFor(context.profile, skillTag);
    if (role === "warmup") {
      return {
        reason: ["proficient", "mastered"].includes(evaluation.proficiencyStatus)
          ? "mastered skill maintenance"
          : "confident warm-up within current level",
        note: `${analytics.SKILL_DEFINITIONS[skillTag]?.label || skillTag}作为熟练内容，用来轻松进入状态。`
      };
    }
    if (role === "review") {
      const match = context.reviewMatches.get(skillTag);
      if (match && match.type === "step_back") {
        return {
          reason: `step-back prerequisite review: ${match.sourceSkill} -> ${skillTag}`,
          note: `${analytics.SKILL_DEFINITIONS[match.sourceSkill]?.label || match.sourceSkill}近期有些吃力，先复练更基础的${analytics.SKILL_DEFINITIONS[skillTag]?.label || skillTag}。`,
          sourceSkill: match.sourceSkill
        };
      }
      return {
        reason: "weak skill spaced review",
        note: `${analytics.SKILL_DEFINITIONS[skillTag]?.label || skillTag}还在形成熟练度，今天间隔复练一次。`
      };
    }
    if (role === "challenge") {
      const match = context.challengeMatches.get(skillTag);
      return {
        reason: "proficient skill challenge",
        note: `${analytics.SKILL_DEFINITIONS[match?.sourceSkill || skillTag]?.label || skillTag}已经比较稳定，今天安排一道安全挑战。`,
        sourceSkill: match?.sourceSkill || skillTag
      };
    }
    return {
      reason: evaluation.proficiencyStatus === "growing" ? "growing skill core practice" : "current learning-zone core practice",
      note: `${analytics.SKILL_DEFINITIONS[skillTag]?.label || skillTag}正处在合适的练习区，今天继续巩固。`
    };
  }

  function annotateProblem(problem, details) {
    return {
      ...problem,
      metadata: {
        ...problem.metadata,
        selectionRole: details.role,
        selectionReason: details.reason,
        selectionNote: details.note,
        selectionSourceSkill: details.sourceSkill || details.skillTag,
        selectedSkillTag: details.skillTag,
        adaptiveApplied: details.adaptiveApplied,
        skillEvaluation: details.evaluation,
        selectionSourceEvaluation: details.sourceEvaluation || details.evaluation
      }
    };
  }

  function chooseProblemForRole(baseProblem, role, context, selectedState, useAdaptive, rng) {
    if (!useAdaptive) {
      const fallback = balancedFallback(baseProblem, context, selectedState, rng);
      const skillTag = fallback.skillTag;
      const fallbackRole = ["review", "challenge"].includes(role) ? "core" : role;
      const reason = getAdaptiveShare(context.profile) === 0 ? "cold-start fallback" : "profile-light balanced fallback";
      return annotateProblem(fallback.candidate, {
        role: fallbackRole,
        reason,
        note: getAdaptiveShare(context.profile) === 0
          ? "目前正在积累学习记录，今天仍以均衡练习为主。"
          : "学习记录还在积累，本题沿用均衡练习安排。",
        skillTag,
        adaptiveApplied: false,
        evaluation: evaluationFor(context.profile, skillTag)
      });
    }

    const candidates = [baseProblem];
    const allowedKinds = context.kind === "mix"
      ? shuffled(generator.getAllowedKinds(context.difficulty, context.mode), rng)
      : [context.kind];
    for (let attempt = 0; attempt < ADAPTIVE_CONFIG.candidatePoolSize; attempt += 1) {
      const candidate = generator.generateProblem({
        difficulty: context.difficulty,
        mode: context.mode,
        kind: allowedKinds[attempt % allowedKinds.length]
      }, rng);
      if (context.kind === "mix" && candidate.metadata.cognitiveLoad !== baseProblem.metadata.cognitiveLoad) continue;
      if (selectedState.prompts.has(candidate.prompt)) continue;
      candidates.push(candidate);
    }

    let best = null;
    candidates.forEach((candidate) => {
      if (selectedState.prompts.has(candidate.prompt)) return;
      if (["warmup", "core", "challenge"].includes(role) && containsReliableTooHard(candidate, context)) return;
      const primary = choosePrimarySkill(candidate, role, context, selectedState);
      if (!primary) return;
      let score = primary.score;
      if (
        context.kind === "mix" &&
        selectedState.lastKinds.length >= 2 &&
        selectedState.lastKinds.slice(-2).every((kind) => kind === candidate.kind)
      ) score -= ADAPTIVE_CONFIG.repeatedKindPenalty;
      if (!best || score > best.score) best = { candidate, primary, score };
    });

    const minimumRoleScore = ["review", "challenge"].includes(role) ? 5 : -50;
    if (!best || best.score < minimumRoleScore) {
      const fallback = balancedFallback(baseProblem, context, selectedState, rng, true);
      const skillTag = fallback.skillTag;
      return annotateProblem(fallback.candidate, {
        role: "core",
        reason: `${role} unavailable; balanced core fallback`,
        note: "没有足够可靠的数据安排这一角色，本题回到均衡主练。",
        skillTag,
        adaptiveApplied: false,
        evaluation: evaluationFor(context.profile, skillTag)
      });
    }

    const explanation = selectionExplanation(role, best.primary.skillTag, context);
    return annotateProblem(best.candidate, {
      role,
      reason: explanation.reason,
      note: explanation.note,
      sourceSkill: explanation.sourceSkill,
      skillTag: best.primary.skillTag,
      adaptiveApplied: true,
      evaluation: evaluationFor(context.profile, best.primary.skillTag),
      sourceEvaluation: evaluationFor(context.profile, explanation.sourceSkill || best.primary.skillTag)
    });
  }

  function updateSelectedState(selectedState, problem) {
    const skillTag = problem.metadata.selectedSkillTag;
    const family = skillFamily(skillTag);
    selectedState.skillCounts[skillTag] = (selectedState.skillCounts[skillTag] || 0) + 1;
    selectedState.familyCounts[family] = (selectedState.familyCounts[family] || 0) + 1;
    selectedState.prompts.add(problem.prompt);
    if (problem.metadata.selectionRole === "review") {
      const sourceSkill = problem.metadata.selectionSourceSkill;
      selectedState.sourceCounts[sourceSkill] = (selectedState.sourceCounts[sourceSkill] || 0) + 1;
    }
    selectedState.lastSkill = skillTag;
    selectedState.lastKinds.push(problem.kind);
  }

  function hasLongHighRun(problems) {
    let run = 0;
    return problems.some((problem) => {
      run = problem.metadata.cognitiveLoad === "high" ? run + 1 : 0;
      return run > ADAPTIVE_CONFIG.maxConsecutiveHighLoad;
    });
  }

  function naturallyOrdered(problems) {
    return !hasLongHighRun(problems) && !problems.some((problem, index) => (
      index > 0 && problem.metadata.selectedSkillTag === problems[index - 1].metadata.selectedSkillTag
    ));
  }

  function arrangeProblems(problems, rng) {
    if (naturallyOrdered(problems)) return problems;
    for (let attempt = 0; attempt < 120; attempt += 1) {
      const candidate = shuffled(problems, rng);
      if (naturallyOrdered(candidate)) return candidate;
    }
    return problems;
  }

  function planDiversityIsValid(problems, kind) {
    if (new Set(problems.map((problem) => problem.prompt)).size !== problems.length) return false;
    if (hasLongHighRun(problems)) return false;
    if (kind !== "mix") return true;
    const skillCounts = {};
    const familyCounts = {};
    problems.forEach((problem) => {
      const skillTag = problem.metadata.selectedSkillTag;
      const family = skillFamily(skillTag);
      skillCounts[skillTag] = (skillCounts[skillTag] || 0) + 1;
      familyCounts[family] = (familyCounts[family] || 0) + 1;
    });
    return Object.values(skillCounts).every((count) => count <= ADAPTIVE_CONFIG.maxSameSkillPerPlan) &&
      Object.values(familyCounts).every((count) => count <= ADAPTIVE_CONFIG.maxSameFamilyPerPlan);
  }

  function suitableCalculation(problem, review) {
    if (problem.kind !== "normal") return true;
    const { left, right, answer, operator } = problem;
    const range = Math.max(left, right, answer);
    return range > (review ? 10 : 20) && right > 1 &&
      (operator === "+" ? left > 1 : left !== right);
  }

  // Refine only the numbers, preserving the planner's skill, load and operation.
  function refineCalculations(problems, difficulty, rng) {
    const prompts = new Set(problems.map(problem => problem.prompt));
    return problems.map(problem => {
      const { metadata } = problem;
      const review = metadata.selectionRole === "review" && metadata.adaptiveApplied;
      if (suitableCalculation(problem, review)) return problem;
      const mode = problem.operator === "+" ? "add" : "sub";
      for (let attempt = 0; attempt < 120; attempt += 1) {
        const next = generator.generateProblem({ difficulty, mode, kind: "normal" }, rng);
        if (next.metadata.cognitiveLoad !== metadata.cognitiveLoad ||
            !suitableCalculation(next, review) || prompts.has(next.prompt)) continue;
        prompts.add(next.prompt);
        return { ...next, metadata };
      }
      return problem;
    });
  }

  function buildAdaptivePracticePlan(options = {}, count = 6, profileInput = null, rng = Math.random, now = new Date(), dailyGoal = count, buildAttempt = 0) {
    const difficulty = generator.difficultySettings[options.difficulty] ? options.difficulty : "medium";
    const mode = ["add", "sub", "mix"].includes(options.mode) ? options.mode : "mix";
    const kind = options.kind || "mix";
    const targetCount = Math.max(1, Math.floor(Number(count) || ADAPTIVE_CONFIG.defaultPlanSize));
    const profile = analytics.ensureLearningProfile(profileInput, now);
    const context = buildRoleContext(profile, { difficulty, mode, kind }, now);
    const adaptiveShare = getAdaptiveShare(profile);
    const counts = allocateRoleCounts(targetCount, context);
    const baseProblems = generator.generatePracticeSequence({ difficulty, mode, kind }, targetCount, rng);
    const roles = assignRolesToLoads(baseProblems, counts, rng);
    const adaptiveIndexes = adaptivePositions(roles, adaptiveShare, rng);
    const selectedState = {
      skillCounts: {}, familyCounts: {}, sourceCounts: {}, prompts: new Set(), lastSkill: null, lastKinds: []
    };

    const problems = Array(baseProblems.length);
    const roleOrder = { review: 0, challenge: 1, warmup: 2, core: 3 };
    const selectionOrder = baseProblems
      .map((baseProblem, index) => ({ baseProblem, index, role: roles[index] }))
      .sort((left, right) => roleOrder[left.role] - roleOrder[right.role]);
    selectionOrder.forEach(({ baseProblem, index, role }) => {
      const problem = chooseProblemForRole(baseProblem, role, context, selectedState, adaptiveIndexes.has(index), rng);
      updateSelectedState(selectedState, problem);
      problems[index] = problem;
    });

    const arrangedProblems = arrangeProblems(problems, rng);
    if (!planDiversityIsValid(arrangedProblems, kind) && buildAttempt < 12) {
      return buildAdaptivePracticePlan(options, count, profile, rng, now, dailyGoal, buildAttempt + 1);
    }
    const generatedAt = new Date(now).toISOString();
    const planId = `${dateKey(now)}:${new Date(now).getTime()}:${Math.floor(rng() * 1000000)}`;
    const items = refineCalculations(arrangedProblems, difficulty, rng).map((problem, index) => {
      const problemId = `${planId}:${index + 1}`;
      problem.metadata.adaptivePlanId = planId;
      problem.metadata.adaptiveProblemId = problemId;
      return {
        position: index,
        problemId,
        completed: false,
        selectionRole: problem.metadata.selectionRole,
        selectionReason: problem.metadata.selectionReason,
        selectedSkillTag: problem.metadata.selectedSkillTag,
        problem
      };
    });

    return {
      schemaVersion: SCHEMA_VERSION,
      planId,
      dateKey: dateKey(now),
      settings: { difficulty, mode, kind },
      settingsSignature: createSettingsSignature({ difficulty, mode, kind }, dailyGoal),
      targetCount,
      dailyGoal: Number(dailyGoal) || targetCount,
      generatedAt,
      currentIndex: 0,
      adaptiveShare,
      personalized: adaptiveShare > 0,
      items
    };
  }

  function saveCurrentAdaptivePlan(storage, plan) {
    storage.setItem(STORAGE_KEY, JSON.stringify(plan));
  }

  function readCurrentAdaptivePlan(storage) {
    try {
      const saved = JSON.parse(storage.getItem(STORAGE_KEY) || "null");
      return saved && saved.schemaVersion === SCHEMA_VERSION ? saved : null;
    } catch {
      return null;
    }
  }

  function removeStoredPlan(storage) {
    if (typeof storage.removeItem === "function") storage.removeItem(STORAGE_KEY);
    else storage.setItem(STORAGE_KEY, "");
  }

  function synchronizeCompletedItems(plan, profile) {
    const completedIds = new Set((profile.recentAttempts || []).map((event) => event.problemId).filter(Boolean));
    plan.items.forEach((item) => {
      if (completedIds.has(item.problemId)) item.completed = true;
    });
    while (plan.currentIndex < plan.items.length && plan.items[plan.currentIndex].completed) plan.currentIndex += 1;
    return plan;
  }

  function loadOrCreateAdaptivePlan(storage, options, count, dailyGoal, profile, rng = Math.random, now = new Date()) {
    const expectedDate = dateKey(now);
    const expectedSignature = createSettingsSignature(options, dailyGoal);
    let saved = null;
    try {
      saved = JSON.parse(storage.getItem(STORAGE_KEY) || "null");
    } catch {
      saved = null;
    }
    if (
      saved &&
      saved.schemaVersion === SCHEMA_VERSION &&
      saved.dateKey === expectedDate &&
      saved.settingsSignature === expectedSignature &&
      Array.isArray(saved.items) &&
      saved.currentIndex < saved.items.length
    ) {
      const synchronized = synchronizeCompletedItems(saved, profile);
      if (!isPlanComplete(synchronized)) {
        saveCurrentAdaptivePlan(storage, synchronized);
        return synchronized;
      }
    }

    const plan = buildAdaptivePracticePlan(options, count, profile, rng, now, dailyGoal);
    saveCurrentAdaptivePlan(storage, plan);
    return plan;
  }

  function getCurrentPlanProblem(plan) {
    if (!plan || plan.currentIndex >= plan.items.length) return null;
    return plan.items[plan.currentIndex].problem;
  }

  function markCurrentPlanProblemCompleted(plan, problemId) {
    if (!plan || !Array.isArray(plan.items)) return plan;
    const item = plan.items.find((candidate) => candidate.problemId === problemId);
    if (item) item.completed = true;
    while (plan.currentIndex < plan.items.length && plan.items[plan.currentIndex].completed) plan.currentIndex += 1;
    return plan;
  }

  function isPlanComplete(plan) {
    return !plan || plan.currentIndex >= plan.items.length;
  }

  function clearCurrentAdaptivePlan(storage) {
    removeStoredPlan(storage);
  }

  function summarizeAdaptivePlan(plan) {
    if (!plan) {
      return {
        counts: { warmup: 0, core: 0, review: 0, challenge: 0 },
        focusSkills: [],
        observations: ["目前正在积累学习记录，今天仍以均衡练习为主。"],
        personalized: false
      };
    }
    const counts = { warmup: 0, core: 0, review: 0, challenge: 0 };
    const reliablePersonalization = plan.adaptiveShare >= ADAPTIVE_CONFIG.minimumAdaptiveShareForParentMessage;
    const focus = new Map();
    const observations = [];
    plan.items.forEach((item) => {
      counts[item.selectionRole] = (counts[item.selectionRole] || 0) + 1;
      if (["core", "review", "challenge"].includes(item.selectionRole)) {
        focus.set(item.selectedSkillTag, (focus.get(item.selectedSkillTag) || 0) + 1);
      }
      const note = item.problem.metadata.selectionNote;
      if (note && item.problem.metadata.adaptiveApplied && !observations.includes(note)) observations.push(note);
    });
    const focusSkills = reliablePersonalization ? [...focus.entries()]
      .sort((left, right) => right[1] - left[1])
      .slice(0, 3)
      .map(([skillTag]) => ({ skillTag, label: analytics.SKILL_DEFINITIONS[skillTag]?.label || skillTag })) : [];
    if (!reliablePersonalization) {
      observations.length = 0;
      observations.push("今天以均衡练习为主，随着练习积累会逐渐更懂佐佐。");
    }
    return {
      counts,
      focusSkills,
      observations: observations.slice(0, 3),
      personalized: reliablePersonalization,
      adaptiveShare: plan.adaptiveShare
    };
  }

  const api = {
    STORAGE_KEY,
    SCHEMA_VERSION,
    ADAPTIVE_CONFIG,
    ROLE_LABELS,
    PREREQUISITE_SKILLS,
    CHALLENGE_SKILLS,
    getAdaptiveShare,
    createSettingsSignature,
    getSkillPriority,
    allocateRoleCounts,
    buildAdaptivePracticePlan,
    readCurrentAdaptivePlan,
    loadOrCreateAdaptivePlan,
    saveCurrentAdaptivePlan,
    getCurrentPlanProblem,
    markCurrentPlanProblemCompleted,
    isPlanComplete,
    clearCurrentAdaptivePlan,
    summarizeAdaptivePlan
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.MathAdaptivePlanner = api;
}(typeof globalThis !== "undefined" ? globalThis : this));
