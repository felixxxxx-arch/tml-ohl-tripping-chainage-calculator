"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const jsonData = require("./tml_chainage.json");
const fallbackData = require("./tml_chainage_data.js");
const {
  STATUS,
  PROBABILITY,
  calculateFaultRange,
  pairedCircuitBreaker,
  sortedCircuitBreakerIds,
  toleranceRange,
  stepErrorKm,
  sortBaseRanges,
  sortInspectionRanges,
  trackLabel,
  cableLengthText,
  roundThree
} = require("./app.js");

function roundedRange(range) {
  if (!range) return range;
  if (Array.isArray(range)) return range.map((value) => Number(value.toFixed(3)));
  return [range.start, range.end, range.length].map((value) => Number(value.toFixed(3)));
}

assert.deepEqual(fallbackData, jsonData, "Direct-file data must match the canonical JSON snapshot");
assert.equal(jsonData.metadata.maxAcceptableRangeKm, 1.0);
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

// 4.3 km / 0.8 km: keep both within-section ranges, classify by 1.000 km threshold.
const mixedProbability = calculateFaultRange(jsonData, "CIO403", "4.300", "TWF401", "0.800", "km", "km");
assert.equal(mixedProbability.status, STATUS.RESULTS);
assert.equal(mixedProbability.track, "UT");
assert.equal(mixedProbability.hasHigh, true);
assert.deepEqual(mixedProbability.combinations.map((item) => ({
  range: roundedRange({ start: item.rangeStart, end: item.rangeEnd, length: item.rangeLength }),
  probability: item.probability
})), [
  { range: [91.111, 93.351, 2.240], probability: PROBABILITY.LOW },
  { range: [92.711, 93.351, 0.640], probability: PROBABILITY.HIGH }
]);
assert.deepEqual(sortBaseRanges(mixedProbability.resultRanges).map(roundedRange), [
  [92.711, 93.351, 0.640],
  [91.111, 93.351, 2.240]
]);
assert.deepEqual(sortInspectionRanges(mixedProbability.resultRanges).map(roundedRange), [
  [92.711, 93.351, 0.640],
  [91.111, 93.351, 2.240]
]);
assert.deepEqual(roundedRange(toleranceRange(sortBaseRanges(mixedProbability.resultRanges)[0])), [92.211, 93.851]);

// 60% / 18%: two HIGH ranges. Inspection display must put the shorter expanded range first.
const bothPercentHigh = calculateFaultRange(jsonData, "CIO403", "60", "TWF401", "18", "%", "%");
assert.equal(bothPercentHigh.status, STATUS.RESULTS);
assert.deepEqual(bothPercentHigh.candidateSets.map((item) => item.distance), [2.881, 0.864]);
assert.ok(bothPercentHigh.combinations.every((item) => item.probability === PROBABILITY.HIGH));
assert.deepEqual(sortBaseRanges(bothPercentHigh.resultRanges).map(roundedRange), [
  [91.047, 91.932, 0.885],
  [91.932, 92.775, 0.843]
]);
assert.deepEqual(sortInspectionRanges(bothPercentHigh.resultRanges).map(roundedRange), [
  [91.932, 92.775, 0.843],
  [91.047, 91.932, 0.885]
]);
assert.equal(Number((0.843 + 1).toFixed(3)), 1.843);
assert.equal(Number((0.885 + 1).toFixed(3)), 1.885);

// All LOW is still a valid output, not N/A.
const allLow = calculateFaultRange(jsonData, "HMF406", "1", "YMV402", "1", "km", "km");
assert.equal(allLow.status, STATUS.RESULTS);
assert.equal(allLow.track, "DT");
assert.equal(allLow.hasHigh, false);
assert.ok(allLow.combinations.every((item) => item.probability === PROBABILITY.LOW));
assert.deepEqual(sortBaseRanges(allLow.resultRanges).map(roundedRange), [
  [101.230, 105.645, 4.415],
  [103.230, 105.645, 2.415]
]);
assert.deepEqual(sortInspectionRanges(allLow.resultRanges).map(roundedRange), [
  [103.230, 105.645, 2.415],
  [101.230, 105.645, 4.415]
]);
assert.equal(trackLabel(allLow.track), "D/T");

// Mixed unit modes: each input uses its own conversion logic.
const percentThenKm = calculateFaultRange(jsonData, "CIO403", "50", "TWF401", "0.800", "%", "km");
assert.equal(percentThenKm.status, STATUS.RESULTS);
assert.deepEqual(percentThenKm.inputModes, ["%", "km"]);
assert.deepEqual(percentThenKm.candidateSets.map((item) => item.distance), [2.401, 0.800]);
assert.deepEqual(percentThenKm.combinations.map((item) => item.probability), [PROBABILITY.HIGH, PROBABILITY.LOW]);

const kmThenPercent = calculateFaultRange(jsonData, "CIO403", "2.401", "TWF401", "30", "km", "%");
assert.equal(kmThenPercent.status, STATUS.RESULTS);
assert.deepEqual(kmThenPercent.inputModes, ["km", "%"]);
assert.deepEqual(kmThenPercent.candidateSets.map((item) => item.distance), [2.401, 1.440]);

// Percentage boundaries remain inclusive and decimals are allowed.
const zeroPercent = calculateFaultRange(jsonData, "CIO403", "0", "TWF401", "0", "%", "%");
const hundredPercent = calculateFaultRange(jsonData, "CIO403", "100", "TWF401", "100", "%", "%");
const decimalPercent = calculateFaultRange(jsonData, "CIO403", "50.5", "TWF401", "30.25", "%", "%");
assert.deepEqual(zeroPercent.candidateSets.map((item) => item.distance), [0, 0]);
assert.deepEqual(hundredPercent.candidateSets.map((item) => item.distance), [4.801, 4.801]);
assert.deepEqual(decimalPercent.candidateSets.map((item) => item.distance), [2.425, 1.452]);
assert.equal(roundThree(4.801 * 50 / 100), 2.401);

const belowZeroPercent = calculateFaultRange(jsonData, "CIO403", "-0.001", "TWF401", "30", "%", "%");
const aboveHundredPercent = calculateFaultRange(jsonData, "CIO403", "100.001", "TWF401", "30", "%", "%");
assert.equal(belowZeroPercent.status, STATUS.INVALID_INPUT);
assert.equal(aboveHundredPercent.status, STATUS.INVALID_INPUT);
assert.match(belowZeroPercent.message, /between 0 and 100/);
assert.match(aboveHundredPercent.message, /between 0 and 100/);

// Outside OHL Section: if either CB has no within candidate, classify as Invalid Input.
const outsideInvalid = calculateFaultRange(jsonData, "TWF402", "4.300", "CIO404", "0.800", "km", "km");
assert.equal(outsideInvalid.status, STATUS.INVALID_INPUT);
assert.match(outsideInvalid.message, /no candidate position within the OHL Section boundaries/);
assert.deepEqual(outsideInvalid.combinations, []);

const sameSensor = calculateFaultRange(jsonData, "TWF401", "1", "TWF401", "1", "km", "km");
assert.equal(sameSensor.status, STATUS.INVALID_INPUT);
const mismatchedTrack = calculateFaultRange(jsonData, "TWF401", "1", "TWF402", "1", "km", "km");
assert.equal(mismatchedTrack.status, STATUS.INVALID_INPUT);
assert.equal(mismatchedTrack.message, "INVALID INPUT — Circuit Breakers do not belong to the same OHL Section and Track.");

// Zero input deduplicates identical +/- candidate positions.
const zeroValue = calculateFaultRange(jsonData, "KWF401", "0.000", "YMV403", "1.000", "km", "km");
assert.equal(zeroValue.candidateSets[0].uniqueCandidates.length, 1);
assert.equal(Number(zeroValue.candidateSets[0].uniqueCandidates[0].chainage.toFixed(3)), 112.339);

// Error adjusts only the final inspection ranges, never candidates or probability.
function withError(errorKm, first = 4.3, second = 0.8) {
  return calculateFaultRange(jsonData, "CIO403", first, "TWF401", second, "km", "km", errorKm);
}
assert.equal(mixedProbability.errorKm, 0.5);
for (const [errorKm, expected] of [
  [0, [[92.711, 93.351], [91.111, 93.351]]],
  ["0.25", [[92.461, 93.601], [90.861, 93.601]]],
  [0.5, [[92.211, 93.851], [90.611, 93.851]]],
  [0.7, [[92.011, 94.051], [90.411, 94.051]]]
]) {
  const result = withError(errorKm);
  assert.equal(result.errorKm, Number(errorKm));
  assert.deepEqual(result.combinations, mixedProbability.combinations);
  assert.deepEqual(sortInspectionRanges(result.resultRanges).map(
    (range) => roundedRange(toleranceRange(range, result.errorKm))
  ), expected);
}
assert.equal(withError(5, 3.86, 0).resultRanges[0].probability, PROBABILITY.HIGH);
assert.equal(withError(0, 3.861, 0).resultRanges[0].probability, PROBABILITY.LOW);
assert.equal(withError(0.25, 10, 0).status, STATUS.INVALID_INPUT);
for (const value of ["", " ", null, -0.001, NaN, Infinity, "abc"]) {
  const invalid = withError(value);
  assert.equal(invalid.status, STATUS.INVALID_INPUT);
  assert.match(invalid.message, /Error value/);
}
assert.equal(stepErrorKm("0.25", 1), 0.35);
assert.equal(stepErrorKm("0.25", -1), 0.15);
assert.equal(stepErrorKm(0.05, -1), 0);
assert.equal(stepErrorKm(0, -1), 0);
assert.equal(stepErrorKm(0.12345, 1), 0.22345);
let stepped = 0.25;
for (let i = 0; i < 20; i++) stepped = stepErrorKm(stepped, 1);
assert.equal(stepped, 2.25);

// Static/UI structure checks.
const indexHtml = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
const appJavaScript = fs.readFileSync(path.join(__dirname, "app.js"), "utf8");
const styleCss = fs.readFileSync(path.join(__dirname, "style.css"), "utf8");
assert.match(indexHtml, /Circuit Breaker #1:/);
assert.match(indexHtml, /Circuit Breaker #2:/);
assert.equal((indexHtml.match(/placeholder="Choose or Type"/g) || []).length, 2);
assert.doesNotMatch(indexHtml, /Choose an option/);
assert.doesNotMatch(indexHtml, /<datalist/);
assert.match(indexHtml, /id="sensor-1-options"/);
assert.match(indexHtml, /id="sensor-2-options"/);
assert.match(appJavaScript, /bindCircuitBreakerCombobox/);
assert.match(styleCss, /\.cb-options/);
assert.match(appJavaScript, /bindPrimaryUnitSynchronization/);
assert.doesNotMatch(appJavaScript, /secondUnit\.addEventListener\("change"/);
assert.match(appJavaScript, /inputs\[0\]\.unit,\s*inputs\[1\]\.unit/);
assert.match(appJavaScript, /<th>Probability<\/th>/);
assert.doesNotMatch(appJavaScript, /<th>Status<\/th>/);
assert.doesNotMatch(appJavaScript, /PREFERRED|ACCEPTABLE|SELECTED|REJECTED|NO VALID FAULT RANGE/);
assert.match(appJavaScript, /High probability/);
assert.match(appJavaScript, /Low probability/);
assert.match(appJavaScript, /N\/A — Invalid Input/);
assert.match(appJavaScript, /probability-low-only/);
assert.doesNotMatch(appJavaScript, /Union/);
assert.match(appJavaScript, /Maximum acceptable fault-range length/);
assert.match(indexHtml, /id="error-km".*min="0" step="any" value="0\.5"/);
assert.doesNotMatch(indexHtml, /Circuit Breaker #[12] ID/);
assert.match(appJavaScript, /<strong>Possible Fault Location<\/strong> \[<em>including ± \$\{result.errorKm\} km error<\/em>\]/);
assert.match(appJavaScript, /Including ± \$\{result.errorKm\} km error/);
assert.match(appJavaScript, /All possible fault ranges \(before applying error\)/);
assert.match(appJavaScript, /OHL Section Chainage Length:/);
assert.doesNotMatch(appJavaScript, /km \(within\)|primary-result-line|Cable Length:<\/strong>/);
assert.match(appJavaScript, /km long/);
assert.match(appJavaScript, /inspectionRanges.length === 1 \? "ul" : "ol"/);
assert.match(appJavaScript, /inspection-result-list single-result/);
assert.match(appJavaScript, /table-scroll-hint/);
assert.match(styleCss, /\.inspection-range-chainage/);
assert.match(appJavaScript, /Swipe to view full table/);
assert.match(styleCss, /\.table-scroll-hint/);
assert.doesNotMatch(appJavaScript, /Sensor [12] ID is missing|Unknown sensor ID|The same sensor|Sensors do not belong/);
assert.match(appJavaScript, /Cable Length:/);

console.log("Static calculator regression tests passed: adjustable error, mixed units, 1.000 km probability logic, invalid/outside handling, TBC data, and responsive CB chooser structure.");
