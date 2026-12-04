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
  expandedInspectionRanges,
  baseRangesText,
  inspectionRangesText,
  trackLabel,
  cableLengthText,
  roundThree
} = require("./app.js");

function roundedRange(range) {
  return range && range.map((value) => Number(value.toFixed(3)));
}

assert.deepEqual(fallbackData, jsonData, "Direct-file data must match the canonical JSON snapshot");
assert.equal(jsonData.sensors.length, 32);
assert.equal(jsonData.ranges.length, 16);
assert.ok(jsonData.ranges.some((item) => item.name === "HP TSC ↔ TSF"));
assert.ok(jsonData.ranges.every((item) => !/^Section\s+[1-8]\b/i.test(item.name)));
assert.equal(jsonData.sensors.find((item) => item.id === "CIO403").cableLength, 5.69);
["TWF401", "TWF402", "TWF403", "TWF404"].forEach((id) => {
  assert.equal(jsonData.sensors.find((item) => item.id === id).cableLength, "TBC");
});
assert.equal(jsonData.sensors.some((item) => item.id === "TWF405"), false);
assert.equal(cableLengthText("TBC"), "TBC");
assert.equal(cableLengthText(5.69), "5.69 km");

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

const verifiedPercent = calculateFaultRange(jsonData, "CIO403", "50", "TWF401", "30", "%");
assert.equal(verifiedPercent.status, STATUS.SELECTED);
assert.deepEqual(verifiedPercent.candidateSets.map((item) => item.distance), [2.401, 1.440]);
assert.deepEqual(roundedRange(verifiedPercent.selectedRange), [90.471, 91.452, 0.981]);
assert.deepEqual(roundedRange(toleranceRange(verifiedPercent.selectedRange)), [89.971, 91.952]);
assert.ok(verifiedPercent.combinations.some((item) =>
  roundedRange([item.rangeStart, item.rangeEnd, item.rangeLength]).join("|") === "91.452|93.351|1.899"
  && item.status === "REJECTED"
));
assert.equal(roundThree(4.801 * 50 / 100), 2.401);

const zeroPercent = calculateFaultRange(jsonData, "CIO403", "0", "TWF401", "0", "%");
const hundredPercent = calculateFaultRange(jsonData, "CIO403", "100", "TWF401", "100", "%");
const decimalPercent = calculateFaultRange(jsonData, "CIO403", "50.5", "TWF401", "30.25", "%");
assert.deepEqual(zeroPercent.candidateSets.map((item) => item.distance), [0, 0]);
assert.deepEqual(hundredPercent.candidateSets.map((item) => item.distance), [4.801, 4.801]);
assert.deepEqual(decimalPercent.candidateSets.map((item) => item.distance), [2.425, 1.452]);
assert.doesNotMatch(zeroPercent.message, /between 0 and 100/);
assert.doesNotMatch(hundredPercent.message, /between 0 and 100/);

const belowZeroPercent = calculateFaultRange(jsonData, "CIO403", "-0.001", "TWF401", "30", "%");
const aboveHundredPercent = calculateFaultRange(jsonData, "CIO403", "100.001", "TWF401", "30", "%");
assert.equal(belowZeroPercent.status, STATUS.INVALID_INPUT);
assert.equal(aboveHundredPercent.status, STATUS.INVALID_INPUT);
assert.match(belowZeroPercent.message, /between 0 and 100/);
assert.match(aboveHundredPercent.message, /between 0 and 100/);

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
assert.deepEqual(multiple.selectedRanges.map(roundedRange), [
  [81.192, 82.618, 1.426],
  [81.392, 82.618, 1.226]
]);
assert.ok(multiple.combinations
  .filter((item) => item.sensor1Candidate.withinBoundaries && item.sensor2Candidate.withinBoundaries)
  .every((item) => item.status === "SELECTED"));
assert.ok(multiple.combinations.every((item) => !["PREFERRED", "ACCEPTABLE"].includes(item.status)));
assert.equal(baseRangesText(multiple.selectedRanges, multiple.track),
  "D/T 81.192 - 82.618 & D/T 81.392 - 82.618");
assert.equal(inspectionRangesText(multiple.selectedRanges, multiple.track),
  "D/T 80.692 - 83.118 (2.426 km)");
assert.deepEqual(expandedInspectionRanges([[1, 1.2, 0.2], [3, 3.2, 0.2]]).map(roundedRange), [
  [0.5, 1.7, 1.2],
  [2.5, 3.7, 1.2]
]);
assert.equal(inspectionRangesText([[1, 1.2, 0.2], [3, 3.2, 0.2]], "UT"),
  "U/T 0.500 - 1.700 (1.200 km) & U/T 2.500 - 3.700 (1.200 km)");

const sameSensor = calculateFaultRange(jsonData, "TWF401", "1", "TWF401", "1");
assert.equal(sameSensor.status, STATUS.INVALID_INPUT);

const mismatchedTrack = calculateFaultRange(jsonData, "TWF401", "1", "TWF402", "1");
assert.equal(mismatchedTrack.status, STATUS.INVALID_INPUT);
assert.equal(mismatchedTrack.message, "INVALID INPUT — Circuit Breakers do not belong to the same OHL Section and Track.");

const missingReading = calculateFaultRange(jsonData, "TWF401", "", "CIO403", "1");
const negativeReading = calculateFaultRange(jsonData, "TWF401", "-1", "CIO403", "1");
assert.equal(missingReading.status, STATUS.INVALID_INPUT);
assert.equal(negativeReading.status, STATUS.INVALID_INPUT);

const indexHtml = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
const appJavaScript = fs.readFileSync(path.join(__dirname, "app.js"), "utf8");
const styleCss = fs.readFileSync(path.join(__dirname, "style.css"), "utf8");
assert.match(indexHtml, /Circuit Breaker #1 ID:/);
assert.match(indexHtml, /Circuit Breaker #2 ID:/);
assert.ok(indexHtml.indexOf('id="sensor-1"') < indexHtml.indexOf('id="reading-1"'));
assert.ok(indexHtml.indexOf('id="reading-1"') < indexHtml.indexOf('id="sensor-2"'));
assert.ok(indexHtml.indexOf('id="sensor-2"') < indexHtml.indexOf('id="reading-2"'));
assert.equal((indexHtml.match(/class="compact-row pair-row"/g) || []).length, 2);
assert.match(indexHtml, /id="unit-1"/);
assert.match(indexHtml, /id="unit-2"/);
assert.equal((indexHtml.match(/type="radio" name="unit-[12]" value="km" checked/g) || []).length, 2);
assert.equal((indexHtml.match(/type="radio" name="unit-[12]" value="%"/g) || []).length, 2);
assert.doesNotMatch(indexHtml, /<select[^>]+id="unit-[12]"/);
assert.doesNotMatch(indexHtml, /Input unit|Fault locator km|Fault locator %/);
assert.doesNotMatch(indexHtml, />\[<|<\/span>\]:/);
assert.match(indexHtml, /Click to show details/);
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
assert.match(appJavaScript, /bindUnitSynchronization/);
assert.match(appJavaScript, /Possible Fault Location \(including ± 0\.5 km error\)/);
assert.match(appJavaScript, /Cable Length:/);
assert.match(appJavaScript, /selected-row/);
assert.match(appJavaScript, /<td>\$\{displayIndex \+ 1\}<\/td>/);
assert.match(appJavaScript, /inspection-result-value/);
assert.match(appJavaScript, /step-four-location/);
assert.match(appJavaScript, /step-four-error-label/);
assert.doesNotMatch(appJavaScript, /\$\{displayTrack\} \$\{fmt\(start\)\} - \$\{fmt\(end\)\} \(SELECTED\)/);
assert.doesNotMatch(appJavaScript, /PREFERRED|ACCEPTABLE/);
assert.doesNotMatch(appJavaScript, /Value \$\{index \+ 1\}:/);
assert.match(appJavaScript, /stepThreeCombinations\.forEach\(\(item, displayIndex\)/);

assert.doesNotMatch(appJavaScript, /Sensor [12] ID is missing|Unknown sensor ID|The same sensor|Sensors do not belong/);
assert.doesNotMatch(appJavaScript, /same Range and Track|Range\/Track|range boundary/);
assert.doesNotMatch(styleCss, /alert-warning/);
assert.match(appJavaScript, /Maximum acceptable fault-range length/);

console.log("Static calculator regression tests passed: calculation, pairing, units, tolerance, and UI structure.");
