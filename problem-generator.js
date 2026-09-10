(function attachMathProblemGenerator(root) {
  "use strict";

  const MAX_NUMBER = 100;

  const difficultySettings = {
    easy: {
      max: MAX_NUMBER,
      label: "启航",
      description: "热身与基础熟练：20 以内只占少量，逐步练到 100。",
      kinds: ["normal", "missing", "compare", "pattern", "chain", "story"],
      kindWeights: {
        normal: 0.30,
        missing: 0.20,
        compare: 0.08,
        pattern: 0.14,
        chain: 0.10,
        story: 0.18
      }
    },
    medium: {
      max: MAX_NUMBER,
      label: "巡航",
      description: "100 以内日常主练：包含进位、退位、比大小和连续计算。",
      kinds: ["normal", "missing", "compare", "pattern", "chain", "story"],
      kindWeights: {
        normal: 0.25,
        missing: 0.16,
        compare: 0.15,
        pattern: 0.12,
        chain: 0.14,
        story: 0.18
      }
    },
    hard: {
      max: MAX_NUMBER,
      label: "冲刺",
      description: "100 以内综合思维：逆向缺口、算式比较、复杂规律和计算策略。",
      kinds: ["normal", "missing", "compare", "pattern", "chain", "group", "story"],
      kindWeights: {
        normal: 0.16,
        missing: 0.17,
        compare: 0.16,
        pattern: 0.14,
        chain: 0.16,
        group: 0.07,
        story: 0.14
      }
    }
  };

  const kindLabels = {
    normal: "普通算式",
    missing: "找缺口",
    compare: "比大小",
    story: "故事题",
    chain: "两步题",
    pattern: "规律题",
    group: "分组加法"
  };

  function randomInt(rng, min, max) {
    return Math.floor(rng() * (max - min + 1)) + min;
  }

  function pick(rng, items) {
    return items[randomInt(rng, 0, items.length - 1)];
  }

  function weightedPick(rng, items) {
    const roll = rng();
    let cursor = 0;
    for (const item of items) {
      cursor += item.weight;
      if (roll < cursor) return item.value;
    }
    return items[items.length - 1].value;
  }

  function operationForMode(mode, rng) {
    if (mode === "add") return "+";
    if (mode === "sub") return "-";
    return rng() < 0.5 ? "+" : "-";
  }

  function hasCarry(left, right) {
    return left % 10 + right % 10 >= 10;
  }

  function hasBorrow(left, right) {
    return left >= right && left % 10 < right % 10;
  }

  function evaluateSequence(operands, operators) {
    let value = operands[0];
    const intermediates = [];
    for (let index = 0; index < operators.length; index += 1) {
      value = operators[index] === "+"
        ? value + operands[index + 1]
        : value - operands[index + 1];
      intermediates.push(value);
    }
    return { result: value, intermediates };
  }

  function equationText(operands, operators, unknownIndex = -1) {
    let text = unknownIndex === 0 ? "?" : String(operands[0]);
    operators.forEach((operator, index) => {
      text += ` ${operator} ${unknownIndex === index + 1 ? "?" : operands[index + 1]}`;
    });
    return text;
  }

  function equationHtml(operands, operators, unknownIndex = -1, finalText = "?") {
    const parts = [];
    operands.forEach((operand, index) => {
      if (index > 0) parts.push(`<span>${operators[index - 1] === "-" ? "−" : "+"}</span>`);
      parts.push(unknownIndex === index
        ? '<span class="blank">?</span>'
        : `<span>${operand}</span>`);
    });
    parts.push("<span>=</span>", `<span>${finalText}</span>`);
    return `<div class="equation-line">${parts.join("")}</div>`;
  }

  function pairMetadata(left, right, operator, category, operandForm) {
    const answer = operator === "+" ? left + right : left - right;
    return {
      left,
      right,
      operator,
      answer,
      operands: [left, right],
      operators: [operator],
      intermediates: [answer],
      category,
      operandForm,
      hasCarry: operator === "+" && hasCarry(left, right),
      hasBorrow: operator === "-" && hasBorrow(left, right)
    };
  }

  function samplePair(rng, operator, predicate, ranges) {
    for (let attempt = 0; attempt < 600; attempt += 1) {
      const left = randomInt(rng, ranges.leftMin, ranges.leftMax);
      const right = randomInt(rng, ranges.rightMin, ranges.rightMax);
      const answer = operator === "+" ? left + right : left - right;
      if (answer >= 0 && answer <= MAX_NUMBER && predicate(left, right, answer)) {
        return { left, right };
      }
    }
    throw new Error(`Unable to generate a valid ${operator} pair`);
  }

  function makeEasyPair(operator, rng) {
    const category = weightedPick(rng, [
      { value: "warmup", weight: 0.15 },
      { value: "tens", weight: 0.30 },
      { value: "no-regroup", weight: 0.30 },
      { value: "simple-regroup", weight: 0.25 }
    ]);

    if (category === "warmup") {
      if (operator === "+") {
        const left = randomInt(rng, 2, 18);
        const right = randomInt(rng, 1, 20 - left);
        return pairMetadata(left, right, operator, category, "within-20");
      }
      const left = randomInt(rng, 5, 20);
      const right = randomInt(rng, 1, left);
      return pairMetadata(left, right, operator, category, "within-20");
    }

    if (category === "tens") {
      if (operator === "+") {
        const variant = randomInt(rng, 0, 2);
        if (variant === 0) {
          const left = randomInt(rng, 1, 8) * 10;
          const right = randomInt(rng, 1, Math.floor((100 - left) / 10)) * 10;
          return pairMetadata(left, right, operator, category, "tens-tens");
        }
        if (variant === 1) {
          const pair = samplePair(rng, operator,
            (left, right) => right % 10 === 0 && left % 10 !== 0,
            { leftMin: 11, leftMax: 89, rightMin: 10, rightMax: 40 });
          return pairMetadata(pair.left, pair.right, operator, category, "two-ten");
        }
        const left = randomInt(rng, 11, 89);
        const right = 10 - left % 10;
        return pairMetadata(left, right, operator, category, "make-ten");
      }

      const variant = randomInt(rng, 0, 2);
      if (variant === 0) {
        const left = randomInt(rng, 2, 10) * 10;
        const right = randomInt(rng, 1, left / 10) * 10;
        return pairMetadata(left, right, operator, category, "tens-tens");
      }
      if (variant === 1) {
        const left = randomInt(rng, 21, 100);
        const right = randomInt(rng, 1, Math.max(1, Math.floor(left / 10))) * 10;
        return pairMetadata(left, Math.min(right, left), operator, category, "two-ten");
      }
      const left = randomInt(rng, 2, 10) * 10;
      const right = randomInt(rng, 1, 9);
      return pairMetadata(left, right, operator, category, "break-ten");
    }

    if (category === "no-regroup") {
      const pair = samplePair(rng, operator,
        operator === "+"
          ? (left, right) => !hasCarry(left, right) && left >= 10
          : (left, right) => left >= right && !hasBorrow(left, right) && left >= 10,
        { leftMin: 10, leftMax: 99, rightMin: 1, rightMax: 89 });
      return pairMetadata(pair.left, pair.right, operator, category, "mixed");
    }

    const form = rng() < 0.62 ? "two-one" : "two-two";
    const pair = samplePair(rng, operator,
      operator === "+"
        ? (left, right) => hasCarry(left, right)
        : (left, right) => left >= right && hasBorrow(left, right),
      {
        leftMin: 11,
        leftMax: 99,
        rightMin: form === "two-one" ? 1 : 10,
        rightMax: form === "two-one" ? 9 : 89
      });
    return pairMetadata(pair.left, pair.right, operator, category, form);
  }

  function makeMediumPair(operator, rng, forceRegroup = null) {
    const regroup = forceRegroup === null ? rng() < 0.60 : forceRegroup;
    const form = rng() < 0.42 ? "two-one" : "two-two";
    const pair = samplePair(rng, operator,
      operator === "+"
        ? (left, right) => hasCarry(left, right) === regroup
        : (left, right) => left >= right && hasBorrow(left, right) === regroup,
      {
        leftMin: 11,
        leftMax: 99,
        rightMin: form === "two-one" ? 1 : 10,
        rightMax: form === "two-one" ? 9 : 89
      });
    return pairMetadata(
      pair.left,
      pair.right,
      operator,
      regroup ? (operator === "+" ? "carry" : "borrow") : "no-regroup",
      form
    );
  }

  function makeHardPair(operator, rng) {
    const strategy = pick(rng, ["near-ten", "near-hundred", "regroup"]);
    if (operator === "+" && strategy === "near-hundred") {
      const left = randomInt(rng, 21, 89);
      return pairMetadata(left, 100 - left, operator, strategy, "complement-100");
    }
    if (operator === "-" && strategy === "near-hundred") {
      const right = randomInt(rng, 11, 89);
      return pairMetadata(100, right, operator, strategy, "from-100");
    }
    if (strategy === "near-ten") {
      const near = pick(rng, [9, 19, 29, 39]);
      if (operator === "+") {
        const left = randomInt(rng, 11, 100 - near);
        return pairMetadata(left, near, operator, strategy, "compensation");
      }
      const left = randomInt(rng, Math.max(near, 30), 100);
      return pairMetadata(left, near, operator, strategy, "compensation");
    }
    const base = makeMediumPair(operator, rng, true);
    return { ...base, category: "regroup-strategy" };
  }

  function makeBaseNumbers(operator, difficulty, rng) {
    if (difficulty === "easy") return makeEasyPair(operator, rng);
    if (difficulty === "medium") return makeMediumPair(operator, rng);
    return makeHardPair(operator, rng);
  }

  function makeNormalProblem(mode, difficulty, rng) {
    const operator = operationForMode(mode, rng);
    const base = makeBaseNumbers(operator, difficulty, rng);
    return {
      ...base,
      kind: "normal",
      answerType: "number",
      prompt: `${base.left} ${operator} ${base.right} = ?`,
      html: `<span>${base.left}</span><span>${operator === "-" ? "−" : "+"}</span><span>${base.right}</span><span>=</span><span>?</span>`
    };
  }

  function operatorsForChain(mode, difficulty, rng) {
    if (mode === "add") return ["+", "+"];
    if (mode === "sub") return ["-", "-"];
    if (difficulty === "easy") return rng() < 0.5 ? ["+", "+"] : ["-", "-"];
    if (difficulty === "medium") {
      const sameDirection = rng() < 0.65;
      if (sameDirection) return rng() < 0.5 ? ["+", "+"] : ["-", "-"];
      return rng() < 0.5 ? ["+", "-"] : ["-", "+"];
    }
    return pick(rng, [["+", "+"], ["-", "-"], ["+", "-"], ["-", "+"]]);
  }

  function makeChainEquation(mode, difficulty, rng) {
    const operators = operatorsForChain(mode, difficulty, rng);

    for (let attempt = 0; attempt < 800; attempt += 1) {
      let operands;

      if (difficulty === "easy") {
        if (operators[0] === "+") {
          const first = randomInt(rng, 20, 65);
          const second = rng() < 0.55
            ? randomInt(rng, 1, Math.min(3, Math.floor((95 - first) / 10))) * 10
            : randomInt(rng, 5, Math.min(25, 90 - first));
          const subtotal = first + second;
          const third = randomInt(rng, 4, Math.min(20, 100 - subtotal));
          operands = [first, second, third];
        } else {
          const first = randomInt(rng, 55, 100);
          const second = rng() < 0.55
            ? randomInt(rng, 1, Math.max(1, Math.min(4, Math.floor((first - 15) / 10)))) * 10
            : randomInt(rng, 8, Math.min(30, first - 15));
          const subtotal = first - second;
          const third = randomInt(rng, 4, Math.min(20, subtotal - 10));
          operands = [first, second, third];
        }
      } else if (operators[0] === "+" && operators[1] === "+") {
        const first = randomInt(rng, difficulty === "hard" ? 18 : 10, 72);
        const second = randomInt(rng, difficulty === "hard" ? 5 : 2, Math.min(40, 95 - first));
        const subtotal = first + second;
        const third = randomInt(rng, difficulty === "hard" ? 5 : 2, Math.min(40, 100 - subtotal));
        operands = [first, second, third];
      } else if (operators[0] === "-" && operators[1] === "-") {
        const minimumPart = difficulty === "hard" ? 5 : 2;
        const first = randomInt(rng, difficulty === "hard" ? 35 : 30, 100);
        const lowResult = difficulty === "medium" && rng() < 0.06;
        const minimumSubtotal = difficulty === "medium" && !lowResult ? 12 : minimumPart;
        const second = randomInt(rng, minimumPart, Math.max(minimumPart, first - minimumSubtotal));
        const subtotal = first - second;
        if (subtotal < minimumPart) continue;
        if (difficulty === "medium") {
          const minimumResult = lowResult ? 0 : 10;
          const maximumResult = lowResult ? Math.min(9, subtotal - minimumPart) : Math.min(90, subtotal - minimumPart);
          if (maximumResult < minimumResult) continue;
          const result = randomInt(rng, minimumResult, maximumResult);
          operands = [first, second, subtotal - result];
        } else {
          const third = randomInt(rng, minimumPart, subtotal);
          operands = [first, second, third];
        }
      } else if (operators[0] === "+") {
        const minimumPart = difficulty === "hard" ? 5 : 2;
        const first = randomInt(rng, difficulty === "hard" ? 18 : 10, 78);
        const second = randomInt(rng, minimumPart, Math.min(40, 100 - first));
        const subtotal = first + second;
        const minimumResult = difficulty === "medium" ? 10 : 0;
        const result = randomInt(rng, minimumResult, subtotal - minimumPart);
        operands = [first, second, subtotal - result];
      } else {
        const minimumPart = difficulty === "hard" ? 5 : 2;
        const first = randomInt(rng, difficulty === "hard" ? 30 : 20, 100);
        const second = randomInt(rng, minimumPart, Math.max(minimumPart, first - minimumPart));
        const subtotal = first - second;
        const third = randomInt(rng, minimumPart, Math.max(minimumPart, 100 - subtotal));
        operands = [first, second, third];
      }

      const evaluated = evaluateSequence(operands, operators);
      const valuesAreValid = evaluated.intermediates.every((value) => value >= 0 && value <= MAX_NUMBER);
      const cancelsOut = operators[0] !== operators[1] && operands[1] === operands[2];
      const regroupSteps = operators.reduce((count, operator, index) => {
        const left = index === 0 ? operands[0] : evaluated.intermediates[index - 1];
        const right = operands[index + 1];
        return count + (operator === "+" ? Number(hasCarry(left, right)) : Number(hasBorrow(left, right)));
      }, 0);
      if (valuesAreValid && !cancelsOut && (difficulty !== "easy" || regroupSteps <= 1)) {
        return { operands, operators, ...evaluated };
      }
    }
    throw new Error(`Unable to generate a valid ${difficulty} chain`);
  }

  function makeChainProblem(mode, difficulty, rng) {
    const chain = makeChainEquation(mode, difficulty, rng);
    return {
      kind: "chain",
      answer: chain.result,
      answerType: "number",
      operands: chain.operands,
      operators: chain.operators,
      intermediates: chain.intermediates,
      operator: chain.operators[0],
      chainStructure: chain.operators.join(""),
      prompt: `${equationText(chain.operands, chain.operators)} = ?`,
      html: equationHtml(chain.operands, chain.operators),
      hintText: `按从左到右的顺序，先算 ${chain.operands[0]} ${chain.operators[0]} ${chain.operands[1]}，再算下一步。`
    };
  }

  function makeEasyMissingBase(operator, rng) {
    if (operator === "+") {
      const result = randomInt(rng, 2, 10) * 10;
      const smallGap = rng() < 0.65;
      const left = smallGap
        ? Math.max(1, result - randomInt(rng, 1, Math.min(9, result - 1)))
        : randomInt(rng, 1, result - 1);
      return pairMetadata(left, result - left, operator, "easy-gap", "round-target");
    }

    const left = randomInt(rng, 3, 10) * 10;
    const right = rng() < 0.70
      ? randomInt(rng, 1, Math.max(1, left / 10 - 1)) * 10
      : randomInt(rng, 1, Math.min(20, left - 1));
    return pairMetadata(left, right, operator, "easy-gap", "round-start");
  }

  function makeMissingProblem(mode, difficulty, rng) {
    const useChain = difficulty === "hard" ? rng() < 0.82 : difficulty === "medium" && rng() < 0.15;
    if (useChain) {
      const chain = makeChainEquation(mode, difficulty, rng);
      const missingIndex = randomInt(rng, 0, 2);
      const answer = chain.operands[missingIndex];
      return {
        kind: "missing",
        answer,
        answerType: "number",
        operands: chain.operands,
        operators: chain.operators,
        intermediates: chain.intermediates,
        equationResult: chain.result,
        missingIndex,
        operator: chain.operators[0],
        chainStructure: chain.operators.join(""),
        prompt: `${equationText(chain.operands, chain.operators, missingIndex)} = ${chain.result}`,
        html: equationHtml(chain.operands, chain.operators, missingIndex, chain.result),
        hintText: "把已知的两步按顺序理清，再用加减法倒回去找神秘数。"
      };
    }

    const operator = operationForMode(mode, rng);
    const base = difficulty === "easy"
      ? makeEasyMissingBase(operator, rng)
      : makeBaseNumbers(operator, difficulty, rng);
    const missingIndex = difficulty === "easy" && rng() < 0.72 ? 1 : randomInt(rng, 0, 1);
    const answer = base.operands[missingIndex];
    return {
      ...base,
      kind: "missing",
      answer,
      answerType: "number",
      equationResult: base.intermediates[0],
      missingIndex,
      prompt: `${equationText(base.operands, base.operators, missingIndex)} = ${base.intermediates[0]}`,
      html: equationHtml(base.operands, base.operators, missingIndex, base.intermediates[0]),
      hintText: operator === "+"
        ? "想一想：已知的数再加多少，才能到右边的结果？"
        : "先分清问号是被减数还是减数，再用逆向计算找它。"
    };
  }

  function expressionFromBase(base) {
    return `${base.left} ${base.operator} ${base.right}`;
  }

  function numberCompareSide(value) {
    return { type: "number", value, answer: value, operands: [value], operators: [], text: String(value) };
  }

  function expressionCompareSide(base) {
    return { ...base, type: "expression", value: base.answer, text: expressionFromBase(base) };
  }

  function compareStructureForDifficulty(difficulty, rng) {
    if (difficulty === "easy") return "number-number";
    if (difficulty === "medium") {
      return weightedPick(rng, [
        { value: "expression-number", weight: 0.72 },
        { value: "expression-expression", weight: 0.20 },
        { value: "number-number", weight: 0.08 }
      ]);
    }
    return weightedPick(rng, [
      { value: "expression-expression", weight: 0.75 },
      { value: "expression-number", weight: 0.20 },
      { value: "number-number", weight: 0.05 }
    ]);
  }

  function makeCompareProblem(mode, difficulty, rng) {
    const structure = compareStructureForDifficulty(difficulty, rng);
    let leftSide;
    let rightSide;

    if (structure === "number-number") {
      const maximum = difficulty === "easy" ? 60 : 100;
      const minimum = difficulty === "easy" ? 0 : 20;
      const leftValue = randomInt(rng, minimum, maximum);
      let rightValue = randomInt(rng, minimum, maximum);
      for (let attempt = 0; attempt < 10 && rightValue === leftValue; attempt += 1) {
        rightValue = randomInt(rng, minimum, maximum);
      }
      leftSide = numberCompareSide(leftValue);
      rightSide = numberCompareSide(rightValue);
    } else if (structure === "expression-number") {
      const operator = operationForMode(mode, rng);
      const expression = expressionCompareSide(makeBaseNumbers(operator, difficulty, rng));
      const number = numberCompareSide(randomInt(rng, 0, 100));
      if (rng() < 0.5) {
        leftSide = expression;
        rightSide = number;
      } else {
        leftSide = number;
        rightSide = expression;
      }
    } else {
      const leftOperator = operationForMode(mode, rng);
      const rightOperator = operationForMode(mode, rng);
      leftSide = expressionCompareSide(makeBaseNumbers(leftOperator, difficulty, rng));
      rightSide = expressionCompareSide(makeBaseNumbers(rightOperator, difficulty, rng));
      for (let attempt = 0; attempt < 20 && leftSide.text === rightSide.text; attempt += 1) {
        rightSide = expressionCompareSide(makeBaseNumbers(rightOperator, difficulty, rng));
      }
    }

    const leftValue = leftSide.value;
    const rightValue = rightSide.value;
    const answer = leftValue > rightValue ? ">" : leftValue < rightValue ? "<" : "=";
    const leftText = leftSide.text;
    const rightText = rightSide.text;
    return {
      kind: "compare",
      answer,
      answerType: "symbol",
      operands: [...leftSide.operands, ...rightSide.operands],
      operators: [...leftSide.operators, ...rightSide.operators],
      comparisonStructure: structure,
      comparison: {
        left: leftSide,
        right: rightSide,
        leftValue,
        rightValue
      },
      prompt: `${leftText} ? ${rightText}`,
      html: `<div class="equation-line compare-line"><span>${leftText.replaceAll("-", "−")}</span><span class="blank">?</span><span>${rightText.replaceAll("-", "−")}</span></div>`,
      hintText: "先算出左右两边的结果，再选 >、< 或 =。"
    };
  }

  function makeStoryProblem(mode, difficulty, rng) {
    if (difficulty === "hard") {
      const chain = makeChainEquation(mode, difficulty, rng);
      const [first, second, third] = chain.operands;
      const structure = chain.operators.join("");
      const stories = {
        "++": `柴犬队长先收集了 ${first} 颗星星，又找到 ${second} 颗，朋友再送来 ${third} 颗，现在一共有多少颗？`,
        "--": `森林仓库有 ${first} 颗能量豆，第一次用掉 ${second} 颗，第二次又用掉 ${third} 颗，还剩多少颗？`,
        "+-": `佐佐有 ${first} 枚动物贴纸，又获得 ${second} 枚，后来送给朋友 ${third} 枚，现在还有多少枚？`,
        "-+": `小火箭带着 ${first} 颗能量豆出发，先用掉 ${second} 颗，又补充 ${third} 颗，现在有多少颗？`
      };
      return {
        kind: "story",
        answer: chain.result,
        answerType: "number",
        operands: chain.operands,
        operators: chain.operators,
        intermediates: chain.intermediates,
        operator: chain.operators[0],
        chainStructure: structure,
        storyOperations: chain.operators,
        prompt: stories[structure],
        html: stories[structure],
        hintText: "把故事分成两步，先算第一步，再用中间结果算第二步。"
      };
    }

    const operator = operationForMode(mode, rng);
    const base = makeBaseNumbers(operator, difficulty, rng);
    const addStories = [
      `柴犬队长已经收集了 ${base.left} 颗星星，又找到 ${base.right} 颗，现在一共有多少颗？`,
      `小积木塔有 ${base.left} 块，再放上 ${base.right} 块，一共有多少块？`
    ];
    const subStories = [
      `佐佐有 ${base.left} 枚数字贴纸，送给朋友 ${base.right} 枚，还剩多少枚？`,
      `小火箭带了 ${base.left} 颗能量豆，用掉 ${base.right} 颗，还剩多少颗？`
    ];
    const story = pick(rng, operator === "+" ? addStories : subStories);
    return {
      ...base,
      kind: "story",
      answerType: "number",
      storyOperations: [operator],
      prompt: story,
      html: story
    };
  }

  function makePatternProblem(mode, difficulty, rng) {
    const direction = mode === "add" ? 1 : mode === "sub" ? -1 : (rng() < 0.5 ? 1 : -1);
    const animals = ["🐟", "🐸", "🐌", "🐝", "🦋"];
    const animal = pick(rng, animals);
    let sequence;
    let patternType;

    if (difficulty === "hard") {
      const alternating = rng() < 0.5;
      const steps = alternating
        ? [randomInt(rng, 2, 5), randomInt(rng, 6, 10)]
        : [2, 3, 4, 5, 6];
      const totalMovement = alternating
        ? steps[0] * 3 + steps[1] * 2
        : steps.slice(0, 5).reduce((sum, step) => sum + step, 0);
      const start = direction > 0
        ? randomInt(rng, 5, 100 - totalMovement)
        : randomInt(rng, totalMovement, 100);
      sequence = [start];
      for (let index = 0; index < 5; index += 1) {
        const step = alternating ? steps[index % 2] : steps[index];
        sequence.push(sequence[index] + direction * step);
      }
      patternType = alternating ? "alternating-step" : "growing-step";
    } else {
      const maxStep = difficulty === "medium" ? 12 : 6;
      const step = randomInt(rng, 2, maxStep);
      const movement = step * 5;
      const start = direction > 0
        ? randomInt(rng, difficulty === "medium" ? 10 : 2, 100 - movement)
        : randomInt(rng, Math.max(movement, difficulty === "medium" ? 30 : 12), 100);
      sequence = Array.from({ length: 6 }, (_, index) => start + direction * step * index);
      patternType = "constant-step";
    }

    const missingIndex = difficulty === "hard" ? randomInt(rng, 2, 4) : 4;
    const answer = sequence[missingIndex];
    const visible = sequence.map((item, index) => index === missingIndex
      ? `<span class="pattern-item" data-animal="${animal}"><span class="blank">?</span></span>`
      : `<span class="pattern-item" data-animal="${animal}">${item}</span>`
    ).join("");
    return {
      kind: "pattern",
      answer,
      answerType: "number",
      operands: sequence,
      operators: direction > 0 ? ["+"] : ["-"],
      intermediates: sequence.slice(1),
      operator: direction > 0 ? "+" : "-",
      sequence,
      missingIndex,
      patternType,
      prompt: sequence.map((item, index) => index === missingIndex ? "?" : item).join(", "),
      html: `<div class="pattern-track">${visible}</div>`,
      hintText: patternType === "constant-step"
        ? "看看相邻两个数每次相差多少。"
        : "这个规律的步子会交替或逐渐变化，把每一步分开看。"
    };
  }

  function makeGroupProblem(rng) {
    const groupCount = randomInt(rng, 3, 6);
    const each = randomInt(rng, 4, Math.min(10, Math.floor(MAX_NUMBER / groupCount)));
    const answer = groupCount * each;
    const item = pick(rng, ["🍓", "🍬", "⭐", "🫐", "🍪"]);
    const groups = Array.from({ length: groupCount }, () => (
      `<span class="group-box">${Array.from({ length: each }, () => `<span>${item}</span>`).join("")}</span>`
    )).join("");
    const operands = Array.from({ length: groupCount }, () => each);
    const operators = Array.from({ length: groupCount - 1 }, () => "+");
    const evaluated = evaluateSequence(operands, operators);
    const equation = operands.join(" + ");
    return {
      kind: "group",
      answer,
      answerType: "number",
      operands,
      operators,
      intermediates: evaluated.intermediates,
      operator: "+",
      groupCount,
      each,
      prompt: `${equation} = ?`,
      html: `<div class="group-scene"><div class="group-row">${groups}</div><div class="group-equation">${equation} = ?</div></div>`,
      hintText: `这里有 ${groupCount} 组，每组 ${each} 个，可以把 ${each} 连续加 ${groupCount} 次。`
    };
  }

  function analyzeSequence(operands = [], operators = []) {
    let value = operands[0];
    let requiresCarry = false;
    let requiresBorrow = false;
    operators.forEach((operator, index) => {
      const right = operands[index + 1];
      if (operator === "+") requiresCarry = requiresCarry || hasCarry(value, right);
      if (operator === "-") requiresBorrow = requiresBorrow || hasBorrow(value, right);
      value = operator === "+" ? value + right : value - right;
    });
    return { requiresCarry, requiresBorrow };
  }

  function arithmeticRequirements(problem) {
    if (problem.kind === "pattern") return { requiresCarry: false, requiresBorrow: false };
    if (problem.kind === "compare") {
      const left = analyzeSequence(problem.comparison.left.operands, problem.comparison.left.operators);
      const right = analyzeSequence(problem.comparison.right.operands, problem.comparison.right.operators);
      return {
        requiresCarry: left.requiresCarry || right.requiresCarry,
        requiresBorrow: left.requiresBorrow || right.requiresBorrow
      };
    }
    return analyzeSequence(problem.operands, problem.operators);
  }

  function actualOperationMode(problem, requestedMode) {
    const operators = problem.operators || [];
    const hasAddition = operators.includes("+");
    const hasSubtraction = operators.includes("-");
    if (hasAddition && hasSubtraction) return "mixed";
    if (hasAddition) return "add";
    if (hasSubtraction) return "sub";
    return requestedMode === "mix" ? "mixed" : requestedMode;
  }

  function questionTypeForKind(kind) {
    return {
      normal: "calculation",
      missing: "gap",
      compare: "comparison",
      story: "story",
      chain: "twoStep",
      pattern: "pattern",
      group: "grouping"
    }[kind];
  }

  function stepCountForProblem(problem) {
    if (problem.kind === "compare") {
      return problem.comparisonStructure === "expression-expression" ? 2 : 1;
    }
    if (problem.kind === "pattern") return 1;
    return Math.max(1, (problem.operators || []).length);
  }

  function skillTagsForProblem(problem, requirements) {
    const tags = [];
    const operators = problem.operators || [];
    if (problem.kind === "normal") {
      if (problem.operator === "+") tags.push(requirements.requiresCarry ? "carry_addition" : "basic_addition");
      if (problem.operator === "-") tags.push(requirements.requiresBorrow ? "borrow_subtraction" : "basic_subtraction");
    } else if (problem.kind === "missing") {
      tags.push(operators.length > 1 ? "gap_two_step" : "gap_one_step");
    } else if (problem.kind === "compare") {
      tags.push(`comparison_${problem.comparisonStructure.replaceAll("-", "_")}`);
    } else if (problem.kind === "chain") {
      tags.push(problem.chainStructure === "++"
        ? "two_step_add"
        : problem.chainStructure === "--"
          ? "two_step_subtract"
          : "two_step_mixed");
    } else if (problem.kind === "pattern") {
      tags.push(problem.patternType === "constant-step"
        ? "pattern_fixed"
        : problem.patternType === "alternating-step"
          ? "pattern_alternating"
          : "pattern_progressive");
    } else if (problem.kind === "story") {
      tags.push(operators.length > 1 ? "story_two_step" : "story_one_step");
    } else if (problem.kind === "group") {
      tags.push("grouping_repeated_addition");
    }
    if (requirements.requiresCarry && !tags.includes("carry_addition")) tags.push("carry_addition");
    if (requirements.requiresBorrow && !tags.includes("borrow_subtraction")) tags.push("borrow_subtraction");
    return [...new Set(tags)];
  }

  function cognitiveLoadForProblem(problem, requirements) {
    if (problem.kind === "chain") return "high";
    if (problem.kind === "missing") {
      return problem.operators.length > 1 || requirements.requiresCarry || requirements.requiresBorrow
        ? "high"
        : "medium";
    }
    if (problem.kind === "compare") {
      if (problem.comparisonStructure === "expression-expression") return "high";
      if (requirements.requiresCarry || requirements.requiresBorrow) return "high";
      return problem.comparisonStructure === "number-number" ? "low" : "medium";
    }
    if (problem.kind === "pattern") return problem.patternType === "constant-step" ? "medium" : "high";
    if (problem.kind === "story") {
      if (problem.operators.length > 1 || requirements.requiresCarry || requirements.requiresBorrow) return "high";
      return "medium";
    }
    if (problem.kind === "group") {
      return requirements.requiresCarry || requirements.requiresBorrow ? "high" : "medium";
    }
    return requirements.requiresCarry || requirements.requiresBorrow ? "high" : "low";
  }

  function withProblemMetadata(problem, difficulty, requestedMode) {
    const requirements = arithmeticRequirements(problem);
    const cognitiveLoad = cognitiveLoadForProblem(problem, requirements);
    return {
      ...problem,
      metadata: {
        schemaVersion: 1,
        questionType: questionTypeForKind(problem.kind),
        skillTags: skillTagsForProblem(problem, requirements),
        difficultyBand: cognitiveLoad === "high" ? "challenge" : cognitiveLoad === "low" ? "warmup" : "core",
        cognitiveLoad,
        stepCount: stepCountForProblem(problem),
        requiresCarry: requirements.requiresCarry,
        requiresBorrow: requirements.requiresBorrow,
        operationMode: actualOperationMode(problem, requestedMode)
      }
    };
  }

  function progressiveNormalHint(problem, level) {
    const leftOnes = problem.left % 10;
    const rightOnes = problem.right % 10;
    if (problem.operator === "+" && problem.hasCarry) {
      const toTen = 10 - leftOnes;
      const rounded = problem.left + toTen;
      const remaining = problem.right - toTen;
      if (level === 1) return `先看看个位：${leftOnes} + ${rightOnes} 会不会超过 10？`;
      if (level === 2) return `可以先从 ${problem.right} 里面拿 ${toTen} 给 ${problem.left}，把 ${problem.left} 变成 ${rounded}。`;
      return `${problem.left} + ${toTen} = ${rounded}，${problem.right} 还剩 ${remaining}，再算 ${rounded} + ${remaining}。`;
    }
    if (problem.operator === "-" && problem.hasBorrow) {
      const tens = Math.floor(problem.left / 10) - 1;
      const expandedOnes = leftOnes + 10;
      if (level === 1) return `先看看个位：${leftOnes} 够减 ${rightOnes} 吗？`;
      if (level === 2) return `可以把 ${problem.left} 里的 1 个十换成 10 个一。这样变成 ${tens} 个十和 ${expandedOnes} 个一。`;
      return `现在先算 ${expandedOnes} - ${rightOnes}，再算 ${tens} 个十 - ${Math.floor(problem.right / 10)} 个十。`;
    }
    if (level === 1) return problem.operator === "+" ? "先看个位，再看十位。" : "先确认个位够不够减。";
    if (level === 2) return `把 ${problem.left} 和 ${problem.right} 都分成十位和个位，再分别计算。`;
    return problem.operator === "+"
      ? `先算 ${leftOnes} + ${rightOnes}，再把十位合起来。`
      : `先算 ${leftOnes} - ${rightOnes}，再处理十位。`;
  }

  function getProgressiveHint(problem, attempt = 1) {
    const level = Math.max(1, Math.min(3, Math.floor(Number(attempt)) || 1));
    let text;

    if (problem.kind === "normal") {
      text = progressiveNormalHint(problem, level);
    } else if (problem.kind === "chain") {
      if (level === 1) text = "三个数字要从左往右算哦。";
      else if (level === 2) text = `先只看前两个：${problem.operands[0]} ${problem.operators[0]} ${problem.operands[1]} 是多少？`;
      else text = `把第一步得到的数，再 ${problem.operators[1]} ${problem.operands[2]}。`;
    } else if (problem.kind === "missing") {
      if (problem.operators.length > 1) {
        if (level === 1) text = "先从左往右看清两步，问号在哪一步？";
        else if (level === 2) text = `先把没有问号的那一步单独算清楚，再倒回去找问号。`;
        else text = `用结果 ${problem.equationResult} 和已知数字做逆向计算，最后检查两步都成立。`;
      } else {
        const operator = problem.operators[0];
        if (level === 1) text = operator === "+" ? "先找一找：哪个加数不见了？" : "先分清问号是被减数还是减数。";
        else if (level === 2) text = operator === "+" ? "缺少一个加数时，可以用总数减去已知加数。" : "用加法或减法倒着检查问号的位置。";
        else text = operator === "+"
          ? `用 ${problem.equationResult} 减去已知的加数，就能找到问号。`
          : problem.missingIndex === 0
            ? `问号是被减数，可以用 ${problem.equationResult} 加 ${problem.operands[1]} 来找。`
            : `问号是减数，可以用 ${problem.operands[0]} 减 ${problem.equationResult} 来找。`;
      }
    } else if (problem.kind === "compare") {
      if (level === 1) text = problem.comparisonStructure === "number-number" ? "先比较十位，十位相同再看个位。" : "先不要急着选符号，看看哪一边需要先计算。";
      else if (level === 2) text = problem.comparisonStructure === "expression-expression" ? "分别算出左右两边，再比较两个结果。" : "先算出算式这一边，再和旁边的数字比较。";
      else text = `左边按“${problem.comparison.left.text}”算，右边按“${problem.comparison.right.text}”看，最后只比较结果。`;
    } else if (problem.kind === "pattern") {
      const differences = problem.sequence.slice(1).map((value, index) => Math.abs(value - problem.sequence[index]));
      if (level === 1) text = "先看看相邻两个数相差多少。";
      else if (level === 2) text = `前两步分别走了 ${differences[0]} 和 ${differences[1]}，看看后面怎样重复或变化。`;
      else text = problem.patternType === "constant-step"
        ? `每一步都相差 ${differences[0]}，沿着同样的方向继续。`
        : `把每一步的差写成 ${differences.join("、")}，再找问号位置该走的那一步。`;
    } else if (problem.kind === "story") {
      if (level === 1) text = "先找故事里发生了什么：变多了，还是变少了？";
      else if (level === 2) text = problem.operators.length > 1 ? "把故事分成第一步和第二步，按发生顺序算。" : `这道题需要用${problem.operators[0] === "+" ? "加法" : "减法"}。`;
      else text = problem.operators.length > 1
        ? `先算 ${problem.operands[0]} ${problem.operators[0]} ${problem.operands[1]}，再把第一步结果用于下一步。`
        : `列式为 ${problem.operands[0]} ${problem.operators[0]} ${problem.operands[1]}，再完成计算。`;
    } else if (problem.kind === "group") {
      if (level === 1) text = "先数一共有几组，每组有几个。";
      else if (level === 2) text = `这里有 ${problem.groupCount} 组，每组 ${problem.each} 个。`;
      else text = `把 ${problem.each} 连续加 ${problem.groupCount} 次，不要漏掉任何一组。`;
    } else {
      text = problem.hintText || "先把题目分成小步骤。";
    }

    return {
      level,
      text,
      visual: problem.kind === "normal" && level >= 2 ? "place-value" : null
    };
  }

  function getAllowedKinds(difficulty, mode) {
    const settings = difficultySettings[difficulty] || difficultySettings.medium;
    return settings.kinds.filter((kind) => !(mode === "sub" && kind === "group"));
  }

  function pickRandomKind(difficulty, allowedKinds, rng) {
    const weights = difficultySettings[difficulty].kindWeights;
    const total = allowedKinds.reduce((sum, kind) => sum + weights[kind], 0);
    let roll = rng() * total;
    for (const kind of allowedKinds) {
      roll -= weights[kind];
      if (roll < 0) return kind;
    }
    return allowedKinds[allowedKinds.length - 1];
  }

  function generateProblem(options = {}, rng = Math.random) {
    const difficulty = difficultySettings[options.difficulty] ? options.difficulty : "medium";
    const mode = ["add", "sub", "mix"].includes(options.mode) ? options.mode : "mix";
    const allowedKinds = getAllowedKinds(difficulty, mode);
    const requestedKind = options.kind || "mix";
    const kind = requestedKind === "mix" ? pickRandomKind(difficulty, allowedKinds, rng) : requestedKind;
    if (!allowedKinds.includes(kind)) {
      throw new Error(`${kind} is not available for ${difficulty}/${mode}`);
    }

    let problem;
    if (kind === "normal") problem = makeNormalProblem(mode, difficulty, rng);
    else if (kind === "missing") problem = makeMissingProblem(mode, difficulty, rng);
    else if (kind === "compare") problem = makeCompareProblem(mode, difficulty, rng);
    else if (kind === "story") problem = makeStoryProblem(mode, difficulty, rng);
    else if (kind === "chain") problem = makeChainProblem(mode, difficulty, rng);
    else if (kind === "pattern") problem = makePatternProblem(mode, difficulty, rng);
    else if (kind === "group") problem = makeGroupProblem(rng);
    else throw new Error(`Unknown problem kind: ${kind}`);
    return withProblemMetadata(problem, difficulty, mode);
  }

  const highLoadRanges = {
    easy: [1, 2],
    medium: [2, 3],
    hard: [3, 4]
  };

  function shuffled(items, rng) {
    const result = [...items];
    for (let index = result.length - 1; index > 0; index -= 1) {
      const swapIndex = randomInt(rng, 0, index);
      [result[index], result[swapIndex]] = [result[swapIndex], result[index]];
    }
    return result;
  }

  function hasLongHighRun(loads) {
    let run = 0;
    return loads.some((load) => {
      run = load === "high" ? run + 1 : 0;
      return run > 2;
    });
  }

  function makeLoadTargets(difficulty, count, rng) {
    const [minimumForSix, maximumForSix] = highLoadRanges[difficulty];
    const minimum = Math.min(count, Math.max(0, Math.round(minimumForSix * count / 6)));
    const maximum = Math.min(count, Math.max(minimum, Math.round(maximumForSix * count / 6)));
    const highCount = randomInt(rng, minimum, maximum);
    const loads = Array.from({ length: count }, (_, index) => (
      index < highCount ? "high" : (rng() < 0.5 ? "low" : "medium")
    ));

    for (let attempt = 0; attempt < 100; attempt += 1) {
      const candidate = shuffled(loads, rng);
      if (!hasLongHighRun(candidate)) return candidate;
    }
    return loads;
  }

  function generateProblemForLoad(options, targetLoad, rng, previousProblems) {
    const difficulty = options.difficulty;
    const mode = options.mode;
    const allowedKinds = getAllowedKinds(difficulty, mode);
    let fallback = null;

    if (difficulty === "easy" && targetLoad === "high" && rng() < 0.20) {
      const chain = generateProblem({ difficulty, mode, kind: "chain" }, rng);
      const samePrompt = previousProblems.some((item) => item.prompt === chain.prompt);
      const repeatedKind = previousProblems.length >= 2 && previousProblems.slice(-2).every((item) => item.kind === chain.kind);
      if (!samePrompt && !repeatedKind) return chain;
    }

    for (let attempt = 0; attempt < 900; attempt += 1) {
      const problem = generateProblem({ difficulty, mode, kind: "mix" }, rng);
      const samePrompt = previousProblems.some((item) => item.prompt === problem.prompt);
      const repeatedKind = previousProblems.length >= 2 && previousProblems.slice(-2).every((item) => item.kind === problem.kind);
      if (!fallback && !samePrompt && !repeatedKind) fallback = problem;
      if (problem.metadata.cognitiveLoad === targetLoad && !samePrompt && !repeatedKind) return problem;
    }

    if (fallback) return fallback;
    return generateProblem({ difficulty, mode, kind: pick(rng, allowedKinds) }, rng);
  }

  function generatePracticeSequence(options = {}, count = 6, rng = Math.random) {
    const difficulty = difficultySettings[options.difficulty] ? options.difficulty : "medium";
    const mode = ["add", "sub", "mix"].includes(options.mode) ? options.mode : "mix";
    const kind = options.kind || "mix";
    if (kind !== "mix") {
      return Array.from({ length: count }, () => generateProblem({ difficulty, mode, kind }, rng));
    }

    const targetLoads = makeLoadTargets(difficulty, count, rng);
    const problems = [];
    targetLoads.forEach((targetLoad) => {
      problems.push(generateProblemForLoad({ difficulty, mode }, targetLoad, rng, problems));
    });
    return problems;
  }

  function appendDigit(current, digit, max = MAX_NUMBER) {
    if (!/^\d$/.test(String(digit))) return String(current || "");
    const existing = String(current || "");
    const candidate = `${existing}${digit}`;
    if (candidate.length > String(max).length || Number(candidate) > max) return existing;
    return candidate;
  }

  const api = {
    MAX_NUMBER,
    difficultySettings,
    kindLabels,
    evaluateSequence,
    getAllowedKinds,
    generateProblem,
    generatePracticeSequence,
    getProgressiveHint,
    appendDigit,
    hasCarry,
    hasBorrow
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.MathProblemGenerator = api;
}(typeof globalThis !== "undefined" ? globalThis : this));
