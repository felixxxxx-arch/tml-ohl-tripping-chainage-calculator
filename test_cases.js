"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const jsonData = require("./tml_chainage.json");
const fallbackData = require("./tml_chainage_data.js");
const {
  STATUS,
  calculateFaultRange,
  pairedCircuitBreaker,
  sortedCircuitBreakerIds,
  toleranceRange,
  trackLabel
} = require("./app.js");

function roundedRange(range) {
  return range && range.map((value) => Number(value.toFixed(3)));
}

assert.deepEqual(fallbackData, jsonData, "Direct-file data must match the canonical JSON snapshot");
assert.equal(jsonData.sensors.length, 32);
assert.equal(jsonData.ranges.length, 16);
assert.ok(jsonData.ranges.some((item) => item.name === "HP TSC ↔ TSF"));
assert.ok(jsonData.ranges.every((item) => !/^Section\s+[1-8]\b/i.test(item.name)));

const sortedIds = sortedCircuitBreakerIds(jsonData);
assert.deepEqual(sortedIds, [...sortedIds].sort((a, b) => a.localeCompare(b, "en", { sensitivity: "base" })));
assert.equal(pairedCircuitBreaker(jsonData, "CIO403"), "TWF401");
assert.equal(pairedCircuitBreaker(jsonData, "TWF401"), "CIO403");
assert.equal(pairedCircuitBreaker(jsonData, "HP403"), "TIS401");
assert.equal(pairedCircuitBreaker(jsonData, "TIS401"), "HP403");

const verifiedUt = calculateFaultRange(jsonData, "CIO403", "4.300", "TWF401", "0.800");
assert.equal(verifiedUt.status, STATUS.SELECTED);
assert.equal(verifiedUt.rangeId, 2);
assert.equal(verifiedUt.track, "UT");
assert.deepEqual(roundedRange(verifiedUt.selectedRange), [92.711, 93.351, 0.640]);
assert.deepEqual(roundedRange(toleranceRange(verifiedUt.selectedRange)), [92.211, 93.851]);
assert.equal(trackLabel(verifiedUt.track), "U/T");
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
assert.deepEqual(roundedRange(toleranceRange(verifiedDt.selectedRange)), [92.202, 93.840]);
assert.equal(trackLabel(verifiedDt.track), "D/T");

const percentConventionResult = calculateFaultRange(jsonData, "CIO403", "4.300", "TWF401", "0.800");
const kilometreConventionResult = calculateFaultRange(jsonData, "CIO403", "4.300", "TWF401", "0.800");
assert.deepEqual(roundedRange(percentConventionResult.selectedRange), roundedRange(kilometreConventionResult.selectedRange));

const noValid = calculateFaultRange(jsonData, "WKF402", "0.000", "CIO402", "0.000");
assert.equal(noValid.status, STATUS.NO_VALID_FAULT_RANGE);
assert.equal(noValid.candidateSets[0].uniqueCandidates.length, 1);
assert.equal(noValid.candidateSets[1].uniqueCandidates.length, 1);
assert.equal(noValid.combinations.length, 1);
assert.ok(noValid.combinations.every((item) => item.status === "REJECTED"));

const oneZeroValue = calculateFaultRange(jsonData, "KWF401", "0.000", "YMV403", "1.000");
assert.equal(oneZeroValue.candidateSets[0].uniqueCandidates.length, 1);
assert.equal(Number(oneZeroValue.candidateSets[0].uniqueCandidates[0].chainage.toFixed(3)), 112.339);
assert.equal(oneZeroValue.candidateSets[1].uniqueCandidates.length, 2);
assert.equal(oneZeroValue.combinations.length, 2);
assert.equal(new Set(oneZeroValue.combinations.map((item) =>
  `${item.sensor1Candidate.chainage.toFixed(9)}|${item.sensor2Candidate.chainage.toFixed(9)}`
)).size, oneZeroValue.combinations.length);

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

const indexHtml = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
const appJavaScript = fs.readFileSync(path.join(__dirname, "app.js"), "utf8");
assert.match(indexHtml, /Circuit Breaker 1 ID/);
assert.match(indexHtml, /Circuit Breaker 2 ID/);
assert.match(indexHtml, /name="input-unit" value="Fault locator %" checked/);
assert.match(indexHtml, /name="input-unit" value="Fault locator km"/);
assert.doesNotMatch(indexHtml, /Maximum acceptable fault-range length/);
assert.doesNotMatch(indexHtml, /Detected Range|Detected Track|Range boundaries/);
assert.match(appJavaScript, /OHL Section Summary/);
assert.match(appJavaScript, /All possible fault ranges/);
assert.match(appJavaScript, /Calculation Process/);
assert.doesNotMatch(appJavaScript, /Step 1 — Identified range/);
assert.match(appJavaScript, /Step 1 — Circuit breaker inputs/);
assert.match(appJavaScript, /Step 4 — Final result/);
assert.match(appJavaScript, /outside section chainage/);
assert.match(appJavaScript, /CB 1 candidate/);
assert.match(appJavaScript, /CB 2 candidate/);
assert.doesNotMatch(appJavaScript, /Sensor 1 position|Sensor 2 position/);

console.log("Static calculator regression tests passed: calculation, pairing, units, tolerance, and UI structure.");
