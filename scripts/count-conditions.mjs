#!/usr/bin/env node
// Counts the condition-engine decision surface (keep in sync with
// src/agents/RuleEngine.ts).
const HUNGER = 7, THIRST = 7, FATIGUE = 5, TOD = 8,
  WEALTH = 5, ALLIES = 4, THREAT = 3, ENERGY = 4;
const RULE_GROUPS = 22;
const BRANCHES = HUNGER * THIRST * FATIGUE * TOD * WEALTH * ALLIES * THREAT * ENERGY;
console.log(`Context branches : ${BRANCHES.toLocaleString()}`);
console.log(`Rule groups      : ${RULE_GROUPS}`);
console.log(`Effective if-else rule surface: ${(BRANCHES * RULE_GROUPS).toLocaleString()}`);
