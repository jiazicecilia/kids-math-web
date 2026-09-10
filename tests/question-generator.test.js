"use strict";

const fs = require("fs");
const path = require("path");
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

const rng = seededRandom(20260910);
const modes = ["add", "sub", "mix"];
const samplesPerCombination = 1700;
const failureNames = [
  "mathIncorrect",
  "finalOutOfRange",
  "operandOutOfRange",
  "intermediateOutOfRange",
  "negativeValue",
  "missingNotUnique",
  "modeMismatch",
  "kindMismatch",
  "storyMismatch",
  "patternMismatch",
  "invalidStructure"
];

const report = {
  seed: 20260910,
  samplesPerCombination,
  totalQuestions: 0,
  byDifficulty: {},
  byMode: {},
  byRequestedKind: {},
  byGeneratedKind: {},
  failures: Object.fromEntries(failureNames.map((name) => [name, 0])),
  failureExamples: [],
  mediumNormal: {
    additionCount: 0,
    carryCount: 0,
    subtractionCount: 0,
    borrowCount: 0,
    operandForms: {
      addition: { "two-one": 0, "two-two": 0 },
      subtraction: { "two-one": 0, "two-two": 0 }
    }
  },
  easyCategories: {},
  chainStructures: { "++": 0, "--": 0, "+-": 0, "-+": 0 },
  chainStructuresByMode: {
    add: { "++": 0, "--": 0, "+-": 0, "-+": 0 },
    sub: { "++": 0, "--": 0, "+-": 0, "-+": 0 },
    mix: { "++": 0, "--": 0, "+-": 0, "-+": 0 }
  },
  elementaryWithin10: { medium: 0, hard: 0 },
  immediateDuplicatePrompts: 0,
  maximumIdenticalPromptRun: 1,
  answer100Count: 0,
  boundaryExamples: []
};

function increment(bucket, key) {
  bucket[key] = (bucket[key] || 0) + 1;
}

function fail(name, problem, context, detail) {
  report.failures[name] += 1;
  if (report.failureExamples.length < 20) {
    report.failureExamples.push({ name, context, prompt: problem.prompt, detail });
  }
}

function inRange(value) {
  return Number.isInteger(value) && value >= 0 && value <= generator.MAX_NUMBER;
}

function validatePattern(problem, context) {
  const differences = problem.sequence.slice(1).map((value, index) => value - problem.sequence[index]);
  if (problem.patternType === "constant-step") {
    if (!differences.every((value) => value === differences[0])) {
      fail("patternMismatch", problem, context, "Constant-step sequence changed its step.");
    }
  } else if (problem.patternType === "alternating-step") {
    const magnitudes = differences.map(Math.abs);
    if (!magnitudes.every((value, index) => value === magnitudes[index % 2])) {
      fail("patternMismatch", problem, context, "Alternating-step sequence did not alternate.");
    }
  } else if (problem.patternType === "growing-step") {
    const magnitudes = differences.map(Math.abs);
    if (!magnitudes.every((value, index) => index === 0 || value === magnitudes[index - 1] + 1)) {
      fail("patternMismatch", problem, context, "Growing-step sequence did not grow by one.");
    }
  } else {
    fail("patternMismatch", problem, context, `Unknown pattern type ${problem.patternType}`);
  }
  if (problem.answer !== problem.sequence[problem.missingIndex]) {
    fail("mathIncorrect", problem, context, "Pattern answer did not match the missing item.");
  }
}

function validateMissing(problem, context) {
  let solutionCount = 0;
  for (let candidate = 0; candidate <= generator.MAX_NUMBER; candidate += 1) {
    const operands = [...problem.operands];
    operands[problem.missingIndex] = candidate;
    const evaluated = generator.evaluateSequence(operands, problem.operators);
    if (evaluated.result === problem.equationResult) solutionCount += 1;
  }
  if (solutionCount !== 1 || problem.answer !== problem.operands[problem.missingIndex]) {
    fail("missingNotUnique", problem, context, `Expected one solution, found ${solutionCount}.`);
  }
  const resolved = generator.evaluateSequence(problem.operands, problem.operators);
  if (resolved.result !== problem.equationResult) {
    fail("mathIncorrect", problem, context, "Resolved missing-number equation is false.");
  }
}

function validateCompare(problem, context) {
  const left = generator.evaluateSequence(
    problem.comparison.left.operands,
    problem.comparison.left.operators
  ).result;
  const right = generator.evaluateSequence(
    problem.comparison.right.operands,
    problem.comparison.right.operators
  ).result;
  const expected = left > right ? ">" : left < right ? "<" : "=";
  if (expected !== problem.answer) {
    fail("mathIncorrect", problem, context, `Expected comparison ${expected}, got ${problem.answer}.`);
  }
}

function validateStory(problem, context) {
  const numbers = (problem.prompt.match(/\d+/g) || []).map(Number);
  if (numbers.length !== problem.operands.length || numbers.some((value, index) => value !== problem.operands[index])) {
    fail("storyMismatch", problem, context, `Story numbers ${numbers} did not match ${problem.operands}.`);
  }
  if (problem.storyOperations.join("") !== problem.operators.join("")) {
    fail("storyMismatch", problem, context, "Story operations did not match equation operations.");
  }
}

function validateProblem(problem, context) {
  if (!generator.kindLabels[problem.kind]) {
    fail("kindMismatch", problem, context, "Generated kind has no matching UI label.");
  }
  if (context.requestedKind !== "mix" && problem.kind !== context.requestedKind) {
    fail("kindMismatch", problem, context, `Requested ${context.requestedKind}, got ${problem.kind}.`);
  }

  const numericValues = [
    ...(problem.operands || []),
    ...(problem.intermediates || [])
  ];
  numericValues.forEach((value) => {
    if (!inRange(value)) {
      fail(value < 0 ? "negativeValue" : "operandOutOfRange", problem, context, `Invalid numeric value ${value}.`);
    }
  });
  (problem.intermediates || []).forEach((value) => {
    if (!inRange(value)) fail("intermediateOutOfRange", problem, context, `Invalid intermediate ${value}.`);
  });

  if (problem.answerType === "number" && !inRange(problem.answer)) {
    fail(problem.answer < 0 ? "negativeValue" : "finalOutOfRange", problem, context, `Invalid answer ${problem.answer}.`);
  }

  if (context.mode === "add" && problem.operators.some((operator) => operator !== "+")) {
    fail("modeMismatch", problem, context, "Addition mode generated subtraction.");
  }
  if (context.mode === "sub" && problem.operators.some((operator) => operator !== "-")) {
    fail("modeMismatch", problem, context, "Subtraction mode generated addition.");
  }

  if (problem.kind === "missing") {
    validateMissing(problem, context);
  } else if (problem.kind === "compare") {
    validateCompare(problem, context);
  } else if (problem.kind === "pattern") {
    validatePattern(problem, context);
  } else {
    const evaluated = generator.evaluateSequence(problem.operands, problem.operators);
    if (evaluated.result !== problem.answer) {
      fail("mathIncorrect", problem, context, `Expected ${evaluated.result}, got ${problem.answer}.`);
    }
  }

  if (problem.kind === "story") validateStory(problem, context);

  if (problem.kind === "chain") {
    if (problem.operands.length !== 3 || problem.operators.length !== 2 || !report.chainStructures[problem.chainStructure] && report.chainStructures[problem.chainStructure] !== 0) {
      fail("invalidStructure", problem, context, "Three-number problem has an invalid structure.");
    } else {
      report.chainStructures[problem.chainStructure] += 1;
      report.chainStructuresByMode[context.mode][problem.chainStructure] += 1;
    }
  }

  if (context.difficulty === "medium" && problem.kind === "normal") {
    if (problem.operator === "+") {
      report.mediumNormal.additionCount += 1;
      if (problem.hasCarry) report.mediumNormal.carryCount += 1;
      increment(report.mediumNormal.operandForms.addition, problem.operandForm);
    } else {
      report.mediumNormal.subtractionCount += 1;
      if (problem.hasBorrow) report.mediumNormal.borrowCount += 1;
      increment(report.mediumNormal.operandForms.subtraction, problem.operandForm);
    }
  }

  if (context.difficulty === "easy" && problem.kind === "normal" && problem.category) {
    increment(report.easyCategories, problem.category);
  }

  if (["medium", "hard"].includes(context.difficulty)) {
    const values = [...(problem.operands || []), ...(problem.intermediates || [])];
    if (values.length && values.every((value) => value <= 10)) {
      report.elementaryWithin10[context.difficulty] += 1;
    }
  }

  if (problem.answer === 100) report.answer100Count += 1;
  if (report.boundaryExamples.length < 12 && (
    problem.answer === 0 || problem.answer === 100 ||
    (problem.intermediates || []).includes(0) || (problem.intermediates || []).includes(100)
  )) {
    report.boundaryExamples.push({
      difficulty: context.difficulty,
      mode: context.mode,
      kind: problem.kind,
      prompt: problem.prompt,
      answer: problem.answer,
      intermediates: problem.intermediates
    });
  }
}

for (const difficulty of Object.keys(generator.difficultySettings)) {
  for (const mode of modes) {
    const allowedKinds = generator.getAllowedKinds(difficulty, mode);
    const requestedKinds = ["mix", ...allowedKinds];
    for (const requestedKind of requestedKinds) {
      let previousPrompt = "";
      let currentRun = 0;
      for (let sample = 0; sample < samplesPerCombination; sample += 1) {
        const context = { difficulty, mode, requestedKind };
        const problem = generator.generateProblem({ difficulty, mode, kind: requestedKind }, rng);
        report.totalQuestions += 1;
        increment(report.byDifficulty, difficulty);
        increment(report.byMode, mode);
        increment(report.byRequestedKind, requestedKind);
        increment(report.byGeneratedKind, problem.kind);
        validateProblem(problem, context);

        if (problem.prompt === previousPrompt) {
          report.immediateDuplicatePrompts += 1;
          currentRun += 1;
        } else {
          currentRun = 1;
        }
        report.maximumIdenticalPromptRun = Math.max(report.maximumIdenticalPromptRun, currentRun);
        previousPrompt = problem.prompt;
      }
    }
  }
}

report.mediumNormal.carryRate = report.mediumNormal.carryCount / report.mediumNormal.additionCount;
report.mediumNormal.borrowRate = report.mediumNormal.borrowCount / report.mediumNormal.subtractionCount;
const easyCategoryTotal = Object.values(report.easyCategories).reduce((sum, count) => sum + count, 0);
report.easyCategoryRates = Object.fromEntries(
  Object.entries(report.easyCategories).map(([name, count]) => [name, count / easyCategoryTotal])
);
report.chainStructureRates = Object.fromEntries(
  Object.entries(report.chainStructures).map(([name, count]) => [name, count / Object.values(report.chainStructures).reduce((sum, item) => sum + item, 0)])
);
report.input100 = {
  after1: generator.appendDigit("", 1),
  after10: generator.appendDigit("1", 0),
  after100: generator.appendDigit("10", 0),
  afterRejectedExtraDigit: generator.appendDigit("100", 1)
};

const assertions = [];
function assert(condition, message) {
  if (!condition) assertions.push(message);
}

assert(report.totalQuestions >= 100000, "Fewer than 100,000 questions were generated.");
assert(Object.values(report.failures).every((count) => count === 0), "One or more validation failures occurred.");
assert(report.mediumNormal.carryRate >= 0.52 && report.mediumNormal.carryRate <= 0.68, "Medium carry rate is outside the expected band.");
assert(report.mediumNormal.borrowRate >= 0.52 && report.mediumNormal.borrowRate <= 0.68, "Medium borrow rate is outside the expected band.");
assert(Object.values(report.mediumNormal.operandForms.addition).every((count) => count > 0), "Medium addition did not cover both operand forms.");
assert(Object.values(report.mediumNormal.operandForms.subtraction).every((count) => count > 0), "Medium subtraction did not cover both operand forms.");
assert(Object.values(report.chainStructures).every((count) => count > 0), "Not all four chain structures were generated.");
assert(report.chainStructuresByMode.add["--"] === 0 && report.chainStructuresByMode.add["+-"] === 0 && report.chainStructuresByMode.add["-+"] === 0, "Addition mode generated a forbidden chain structure.");
assert(report.chainStructuresByMode.sub["++"] === 0 && report.chainStructuresByMode.sub["+-"] === 0 && report.chainStructuresByMode.sub["-+"] === 0, "Subtraction mode generated a forbidden chain structure.");
assert(report.elementaryWithin10.medium === 0 && report.elementaryWithin10.hard === 0, "Medium or hard generated an entirely within-10 problem.");
assert(report.answer100Count > 0, "No generated question had answer 100.");
assert(report.input100.after100 === "100" && report.input100.afterRejectedExtraDigit === "100", "Input helper did not accept exactly 100 and reject extra digits.");
assert(report.maximumIdenticalPromptRun <= 4, "Too many identical prompts appeared consecutively.");

const expectedEasyRates = {
  warmup: [0.12, 0.18],
  tens: [0.27, 0.33],
  "no-regroup": [0.27, 0.33],
  "simple-regroup": [0.22, 0.28]
};
for (const [category, [minimum, maximum]] of Object.entries(expectedEasyRates)) {
  const rate = report.easyCategoryRates[category] || 0;
  assert(rate >= minimum && rate <= maximum, `Easy ${category} rate ${rate} is outside ${minimum}-${maximum}.`);
}

report.assertions = {
  passed: assertions.length === 0,
  failures: assertions
};

const reportPath = path.join(__dirname, "question-audit-report.json");
fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report, null, 2));
if (assertions.length) process.exitCode = 1;
