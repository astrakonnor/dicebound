import test from 'node:test';
import assert from 'node:assert/strict';
import { runRulesTests } from './rules.js';

for (const result of runRulesTests()) {
    test(result.name, () => assert.equal(result.ok, true, result.error));
}
