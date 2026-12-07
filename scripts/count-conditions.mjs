#!/usr/bin/env node
// Counts the condition-engine decision surface (keep in sync with
// src/agents/RuleEngine.ts).
const HUNGER = 7, THIRST = 7, FATIGUE = 5, HEALTH = 5, TOD = 8,
  SEASON = 4, WEALTH = 5, ALLY = 4, THREAT = 3, SKILL = 5;
const RULE_GROUPS = 25;
const BRANCHES = HUNGER * THIRST * FATIGUE * HEALTH * TOD * SEASON * WEALTH * ALLY * THREAT * SKILL;
console.log(`Context branches : ${BRANCHES.toLocaleString()}`);
console.log(`Rule groups      : ${RULE_GROUPS}`);
console.log(`Effective if-else rule surface: ${(BRANCHES * RULE_GROUPS).toLocaleString()}`);
