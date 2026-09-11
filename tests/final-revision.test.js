"use strict";

const fs = require("fs");
const path = require("path");
const test = require("node:test");
const assert = require("node:assert/strict");
const generator = require("../problem-generator.js");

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

function increment(bucket, key) {
  bucket[key] = (bucket[key] || 0) + 1;
}

function ratio(count, total) {
  return total ? count / total : 0;
}

function longestHighRun(problems) {
  let current = 0;
  let longest = 0;
  problems.forEach((problem) => {
    current = problem.metadata.cognitiveLoad === "high" ? current + 1 : 0;
    longest = Math.max(longest, current);
  });
  return longest;
}

function regroupStepCount(problem) {
  let value = problem.operands[0];
  let count = 0;
  problem.operators.forEach((operator, index) => {
    const right = problem.operands[index + 1];
    if (operator === "+" && generator.hasCarry(value, right)) count += 1;
    if (operator === "-" && generator.hasBorrow(value, right)) count += 1;
    value = operator === "+" ? value + right : value - right;
  });
  return count;
}

function evaluateSide(side) {
  return generator.evaluateSequence(side.operands, side.operators).result;
}

function validateProblem(problem, context, failures) {
  const recordFailure = (name, detail) => {
    increment(failures, name);
    if (!failures.examples) failures.examples = [];
    if (failures.examples.length < 20) failures.examples.push({ name, detail, context, prompt: problem.prompt });
  };

  const numericValues = [...(problem.operands || []), ...(problem.intermediates || [])];
  if (numericValues.some((value) => !Number.isInteger(value) || value < 0 || value > generator.MAX_NUMBER)) {
    recordFailure("range", "An operand or intermediate value is outside 0-100.");
  }
  if (problem.answerType === "number" && (!Number.isInteger(problem.answer) || problem.answer < 0 || problem.answer > generator.MAX_NUMBER)) {
    recordFailure("answerRange", "The answer is outside 0-100.");
  }
  if (context.mode === "add" && problem.operators.some((operator) => operator !== "+")) {
    recordFailure("modeMismatch", "Addition mode generated a subtraction operator.");
  }
  if (context.mode === "sub" && problem.operators.some((operator) => operator !== "-")) {
    recordFailure("modeMismatch", "Subtraction mode generated an addition operator.");
  }
  if (
    ["chain", "missing", "story"].includes(problem.kind) &&
    problem.operators.length === 2 &&
    problem.operators[0] !== problem.operators[1] &&
    problem.operands[1] === problem.operands[2]
  ) {
    recordFailure("cancelingSteps", "Mixed two-step operations cancel with the same operand.");
  }

  if (problem.kind === "missing") {
    let solutions = 0;
    for (let candidate = 0; candidate <= generator.MAX_NUMBER; candidate += 1) {
      const operands = [...problem.operands];
      operands[problem.missingIndex] = candidate;
      if (generator.evaluateSequence(operands, problem.operators).result === problem.equationResult) solutions += 1;
    }
    if (solutions !== 1) recordFailure("gapNotUnique", `Found ${solutions} solutions.`);
  } else if (problem.kind === "compare") {
    const left = evaluateSide(problem.comparison.left);
    const right = evaluateSide(problem.comparison.right);
    const expected = left > right ? ">" : left < right ? "<" : "=";
    if (expected !== problem.answer) recordFailure("math", `Expected ${expected}.`);
  } else if (problem.kind === "pattern") {
    if (problem.answer !== problem.sequence[problem.missingIndex]) recordFailure("math", "Pattern answer mismatch.");
  } else {
    const expected = generator.evaluateSequence(problem.operands, problem.operators).result;
    if (expected !== problem.answer) recordFailure("math", `Expected ${expected}.`);
  }

  const metadata = problem.metadata;
  const requiredMetadata = [
    "schemaVersion", "questionType", "skillTags", "difficultyBand", "cognitiveLoad",
    "stepCount", "requiresCarry", "requiresBorrow", "operationMode"
  ];
  if (!metadata || requiredMetadata.some((key) => !(key in metadata))) {
    recordFailure("metadataMissing", "Required metadata field is missing.");
  } else {
    if (!Array.isArray(metadata.skillTags) || metadata.skillTags.length === 0) recordFailure("metadataSkillTags", "skillTags is empty.");
    if (!["warmup", "core", "challenge"].includes(metadata.difficultyBand)) recordFailure("metadataBand", metadata.difficultyBand);
    if (!["low", "medium", "high"].includes(metadata.cognitiveLoad)) recordFailure("metadataLoad", metadata.cognitiveLoad);
    if (!["add", "sub", "mixed"].includes(metadata.operationMode)) recordFailure("metadataMode", metadata.operationMode);
    if (!Number.isInteger(metadata.stepCount) || metadata.stepCount < 1) recordFailure("metadataSteps", metadata.stepCount);
  }
}

test("final revision generator audit", () => {
  const rng = seededRandom(20260911);
  const difficulties = ["easy", "medium", "hard"];
  const modes = ["add", "sub", "mix"];
  const samplesPerCombination = 14000;
  const failures = {};
  const report = {
    seed: 20260911,
    totalQuestions: 0,
    byDifficulty: {},
    byMode: {},
    byKind: {},
    chainInRandomMix: {},
    gapStructures: {},
    comparisonStructures: {},
    mediumChainStructures: {},
    easyChainQuality: {},
    mediumSubtractionChainFinal0To9: {},
    skillTags: {},
    sequenceAudit: {},
    settingsAudit: { checks: 0, failures: 0 },
    hintAudit: {},
    failures
  };

  for (const difficulty of difficulties) {
    report.chainInRandomMix[difficulty] = { total: 0, chain: 0 };
    for (const mode of modes) {
      for (let sample = 0; sample < samplesPerCombination; sample += 1) {
        const problem = generator.generateProblem({ difficulty, mode, kind: "mix" }, rng);
        report.totalQuestions += 1;
        increment(report.byDifficulty, difficulty);
        increment(report.byMode, mode);
        increment(report.byKind, problem.kind);
        report.chainInRandomMix[difficulty].total += 1;
        if (problem.kind === "chain") report.chainInRandomMix[difficulty].chain += 1;
        problem.metadata.skillTags.forEach((tag) => increment(report.skillTags, tag));
        validateProblem(problem, { difficulty, mode, requestedKind: "mix" }, failures);
      }
    }
  }

  for (const difficulty of difficulties) {
    const gap = { total: 18000, oneStep: 0, twoStep: 0 };
    const comparison = { total: 18000, "number-number": 0, "expression-number": 0, "expression-expression": 0 };
    for (let sample = 0; sample < gap.total; sample += 1) {
      const problem = generator.generateProblem({ difficulty, mode: "mix", kind: "missing" }, rng);
      increment(gap, problem.operators.length === 1 ? "oneStep" : "twoStep");
      validateProblem(problem, { difficulty, mode: "mix", requestedKind: "missing" }, failures);
    }
    for (let sample = 0; sample < comparison.total; sample += 1) {
      const problem = generator.generateProblem({ difficulty, mode: "mix", kind: "compare" }, rng);
      increment(comparison, problem.comparisonStructure);
      validateProblem(problem, { difficulty, mode: "mix", requestedKind: "compare" }, failures);
    }
    gap.oneStepRate = ratio(gap.oneStep, gap.total);
    gap.twoStepRate = ratio(gap.twoStep, gap.total);
    comparison.rates = {
      numberNumber: ratio(comparison["number-number"], comparison.total),
      expressionNumber: ratio(comparison["expression-number"], comparison.total),
      expressionExpression: ratio(comparison["expression-expression"], comparison.total)
    };
    report.gapStructures[difficulty] = gap;
    report.comparisonStructures[difficulty] = comparison;
  }

  const mediumSubtraction = { total: 30000, final0To9: 0, final10To90: 0 };
  const mediumMixedChain = { total: 30000, "++": 0, "--": 0, "+-": 0, "-+": 0 };
  const easyChain = { total: 30000, invalidStructure: 0, moreThanOneRegroupStep: 0, subtractionBelow10: 0 };
  for (let sample = 0; sample < easyChain.total; sample += 1) {
    const problem = generator.generateProblem({ difficulty: "easy", mode: "mix", kind: "chain" }, rng);
    if (!["++", "--"].includes(problem.chainStructure)) easyChain.invalidStructure += 1;
    if (regroupStepCount(problem) > 1) easyChain.moreThanOneRegroupStep += 1;
    if (problem.chainStructure === "--" && problem.answer < 10) easyChain.subtractionBelow10 += 1;
  }
  for (let sample = 0; sample < mediumSubtraction.total; sample += 1) {
    const problem = generator.generateProblem({ difficulty: "medium", mode: "sub", kind: "chain" }, rng);
    if (problem.answer <= 9) mediumSubtraction.final0To9 += 1;
    else if (problem.answer <= 90) mediumSubtraction.final10To90 += 1;
  }
  for (let sample = 0; sample < mediumMixedChain.total; sample += 1) {
    const problem = generator.generateProblem({ difficulty: "medium", mode: "mix", kind: "chain" }, rng);
    increment(mediumMixedChain, problem.chainStructure);
  }
  mediumSubtraction.final0To9Rate = ratio(mediumSubtraction.final0To9, mediumSubtraction.total);
  mediumSubtraction.final10To90Rate = ratio(mediumSubtraction.final10To90, mediumSubtraction.total);
  mediumMixedChain.sameDirectionRate = ratio(mediumMixedChain["++"] + mediumMixedChain["--"], mediumMixedChain.total);
  mediumMixedChain.rates = {
    "++": ratio(mediumMixedChain["++"], mediumMixedChain.total),
    "--": ratio(mediumMixedChain["--"], mediumMixedChain.total),
    "+-": ratio(mediumMixedChain["+-"], mediumMixedChain.total),
    "-+": ratio(mediumMixedChain["-+"], mediumMixedChain.total)
  };
  report.mediumSubtractionChainFinal0To9 = mediumSubtraction;
  report.mediumChainStructures = mediumMixedChain;
  report.easyChainQuality = easyChain;

  for (const difficulty of difficulties) {
    const audit = {
      sequenceCount: 300,
      questionCount: 0,
      highLoadDistribution: {},
      maximumHighLoadCount: 0,
      longestHighLoadRun: 0,
      highLoadByPosition: Array(6).fill(0),
      duplicatePromptSequences: 0,
      chainCount: 0,
      chainRate: 0,
      generatedKinds: {}
    };
    for (let sequenceIndex = 0; sequenceIndex < audit.sequenceCount; sequenceIndex += 1) {
      const sequence = generator.generatePracticeSequence({ difficulty, mode: "mix", kind: "mix" }, 6, rng);
      const highCount = sequence.filter((problem) => problem.metadata.cognitiveLoad === "high").length;
      increment(audit.highLoadDistribution, highCount);
      audit.questionCount += sequence.length;
      audit.maximumHighLoadCount = Math.max(audit.maximumHighLoadCount, highCount);
      audit.longestHighLoadRun = Math.max(audit.longestHighLoadRun, longestHighRun(sequence));
      sequence.forEach((problem, position) => {
        if (problem.metadata.cognitiveLoad === "high") audit.highLoadByPosition[position] += 1;
      });
      if (new Set(sequence.map((problem) => problem.prompt)).size !== sequence.length) audit.duplicatePromptSequences += 1;
      sequence.forEach((problem) => {
        increment(audit.generatedKinds, problem.kind);
        if (problem.kind === "chain") audit.chainCount += 1;
      });
    }
    audit.chainRate = ratio(audit.chainCount, audit.questionCount);
    report.sequenceAudit[difficulty] = audit;
  }

  for (const difficulty of difficulties) {
    for (const mode of modes) {
      for (const kind of generator.getAllowedKinds(difficulty, mode)) {
        for (let sample = 0; sample < 100; sample += 1) {
          const problem = generator.generateProblem({ difficulty, mode, kind }, rng);
          report.settingsAudit.checks += 1;
          const wrongKind = problem.kind !== kind;
          const wrongAddition = mode === "add" && problem.operators.some((operator) => operator !== "+");
          const wrongSubtraction = mode === "sub" && problem.operators.some((operator) => operator !== "-");
          if (wrongKind || wrongAddition || wrongSubtraction) report.settingsAudit.failures += 1;
        }
      }
    }
  }

  const hintProblems = {
    carry: { kind: "normal", left: 38, right: 27, operator: "+", hasCarry: true, hasBorrow: false },
    borrow: { kind: "normal", left: 72, right: 38, operator: "-", hasCarry: false, hasBorrow: true },
    chain: { kind: "chain", operands: [79, 37, 23], operators: ["-", "-"] },
    gap: { kind: "missing", operands: [36, 35], operators: ["+"], missingIndex: 1, equationResult: 71 }
  };
  for (const [name, problem] of Object.entries(hintProblems)) {
    const hints = [1, 2, 3].map((level) => generator.getProgressiveHint(problem, level));
    report.hintAudit[name] = hints;
    assert.equal(new Set(hints.map((hint) => hint.text)).size, 3, `${name} hints must progress across three attempts.`);
    assert.deepEqual(hints.map((hint) => hint.level), [1, 2, 3]);
  }

  for (const difficulty of difficulties) {
    const chainRate = ratio(report.chainInRandomMix[difficulty].chain, report.chainInRandomMix[difficulty].total);
    report.chainInRandomMix[difficulty].rate = chainRate;
  }

  assert.ok(report.totalQuestions >= 100000);
  assert.equal(Object.entries(failures).filter(([name]) => name !== "examples").reduce((sum, [,count]) => sum + count, 0), 0, JSON.stringify(failures.examples || [], null, 2));
  assert.ok(report.chainInRandomMix.easy.rate >= 0.08 && report.chainInRandomMix.easy.rate <= 0.12);
  assert.ok(report.chainInRandomMix.medium.rate >= 0.11 && report.chainInRandomMix.medium.rate <= 0.17);
  assert.ok(report.chainInRandomMix.hard.rate >= 0.13 && report.chainInRandomMix.hard.rate <= 0.19);
  assert.equal(report.gapStructures.easy.twoStepRate, 0);
  assert.ok(report.gapStructures.medium.twoStepRate >= 0.10 && report.gapStructures.medium.twoStepRate <= 0.20);
  assert.ok(report.gapStructures.hard.twoStepRate >= 0.75 && report.gapStructures.hard.twoStepRate <= 0.88);
  assert.equal(report.comparisonStructures.easy.rates.numberNumber, 1);
  assert.ok(report.comparisonStructures.medium.rates.expressionNumber >= 0.67);
  assert.ok(report.comparisonStructures.hard.rates.expressionExpression >= 0.70);
  assert.ok(mediumSubtraction.final0To9Rate <= 0.08);
  assert.equal(mediumSubtraction.final0To9 + mediumSubtraction.final10To90, mediumSubtraction.total);
  assert.ok(mediumMixedChain.sameDirectionRate >= 0.60 && mediumMixedChain.sameDirectionRate <= 0.70);
  assert.equal(easyChain.invalidStructure, 0);
  assert.equal(easyChain.moreThanOneRegroupStep, 0);
  assert.equal(easyChain.subtractionBelow10, 0);
  assert.ok(report.sequenceAudit.easy.maximumHighLoadCount <= 2);
  assert.ok(report.sequenceAudit.medium.maximumHighLoadCount <= 3);
  assert.ok(report.sequenceAudit.hard.maximumHighLoadCount <= 4);
  assert.ok(report.sequenceAudit.easy.highLoadDistribution[1] > 0 && report.sequenceAudit.easy.highLoadDistribution[2] > 0);
  assert.ok(report.sequenceAudit.medium.highLoadDistribution[2] > 0 && report.sequenceAudit.medium.highLoadDistribution[3] > 0);
  assert.ok(report.sequenceAudit.hard.highLoadDistribution[3] > 0 && report.sequenceAudit.hard.highLoadDistribution[4] > 0);
  assert.ok(report.sequenceAudit.easy.chainRate >= 0.08 && report.sequenceAudit.easy.chainRate <= 0.12);
  assert.ok(difficulties.every((difficulty) => report.sequenceAudit[difficulty].highLoadByPosition.every(
    (count) => count > 0 && count < report.sequenceAudit[difficulty].sequenceCount
  )));
  assert.ok(difficulties.every((difficulty) => report.sequenceAudit[difficulty].longestHighLoadRun <= 2));
  assert.ok(difficulties.every((difficulty) => report.sequenceAudit[difficulty].duplicatePromptSequences === 0));
  assert.ok(difficulties.every((difficulty) => generator.difficultySettings[difficulty].kinds.every(
    (kind) => (report.sequenceAudit[difficulty].generatedKinds[kind] || 0) > 0
  )));
  assert.equal(report.settingsAudit.failures, 0);
  assert.ok(Object.keys(report.skillTags).length >= 15);

  const reportPath = path.join(__dirname, "final-revision-report.json");
  fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report, null, 2));
});
