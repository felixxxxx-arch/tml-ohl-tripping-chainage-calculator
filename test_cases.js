"use strict";

const assert = require("node:assert/strict");
const jsonData = require("./tml_chainage.json");
const fallbackData = require("./tml_chainage_data.js");
const { STATUS, calculateFaultRange } = require("./app.js");

function roundedRange(range) {
  return range && range.map((value) => Number(value.toFixed(3)));
}

assert.deepEqual(fallbackData, jsonData, "Direct-file data must match the canonical JSON snapshot");
assert.equal(jsonData.sensors.length, 32);
assert.equal(jsonData.ranges.length, 16);
assert.ok(jsonData.ranges.some((item) => item.name === "HP TSC ↔ TSF"));
assert.ok(jsonData.ranges.every((item) => !/^Section\s+[1-8]\b/i.test(item.name)));

const verifiedUt = calculateFaultRange(jsonData, "CIO403", "4.300", "TWF401", "0.800");
assert.equal(verifiedUt.status, STATUS.SELECTED);
assert.equal(verifiedUt.rangeId, 2);
assert.equal(verifiedUt.track, "UT");
assert.deepEqual(roundedRange(verifiedUt.selectedRange), [92.711, 93.351, 0.640]);
assert.deepEqual(verifiedUt.combinations.map((item) => item.status), [
  "REJECTED", "REJECTED", "REJECTED", "SELECTED"
]);

const invalidImpossible = calculateFaultRange(jsonData, "TWF402", "4.300", "CIO404", "0.800");
assert.equal(invalidImpossible.status, STATUS.INVALID_INPUT);
assert.match(invalidImpossible.message, /TWF402 reading has no valid candidate position/);
assert.deepEqual(invalidImpossible.combinations, []);

const invalidBothCandidates = calculateFaultRange(jsonData, "TWF402", "3.200", "CIO404", "3.200");
assert.equal(invalidBothCandidates.status, STATUS.INVALID_INPUT);
assert.match(invalidBothCandidates.message, /TWF402 reading has no valid candidate position/);

const verifiedDt = calculateFaultRange(jsonData, "TWF402", "0.800", "CIO404", "4.300");
assert.equal(verifiedDt.status, STATUS.SELECTED);
assert.equal(verifiedDt.track, "DT");
assert.deepEqual(roundedRange(verifiedDt.selectedRange), [92.702, 93.340, 0.638]);

const noValid = calculateFaultRange(jsonData, "WKF402", "0.000", "CIO402", "0.000");
assert.equal(noValid.status, STATUS.NO_VALID_FAULT_RANGE);
assert.ok(noValid.combinations.every((item) => item.status === "REJECTED"));

const multiple = calculateFaultRange(jsonData, "WKF402", "0.100", "CIO402", "5.600");
assert.equal(multiple.status, STATUS.MULTIPLE_VALID_RANGES);
assert.ok(multiple.combinations.some((item) => item.status === "PREFERRED"));
assert.ok(multiple.combinations.some((item) => item.status === "ACCEPTABLE"));

const sameSensor = calculateFaultRange(jsonData, "TWF401", "1", "TWF401", "1");
assert.equal(sameSensor.status, STATUS.INVALID_INPUT);

const mismatchedTrack = calculateFaultRange(jsonData, "TWF401", "1", "TWF402", "1");
assert.equal(mismatchedTrack.status, STATUS.INVALID_INPUT);
assert.equal(mismatchedTrack.message, "INVALID INPUT — Sensors do not belong to the same Section and Track.");

const missingReading = calculateFaultRange(jsonData, "TWF401", "", "CIO403", "1");
const negativeReading = calculateFaultRange(jsonData, "TWF401", "-1", "CIO403", "1");
assert.equal(missingReading.status, STATUS.INVALID_INPUT);
assert.equal(negativeReading.status, STATUS.INVALID_INPUT);

console.log("Static calculator regression tests passed: 10 scenarios, 32 sensors, 16 range/track groups.");
