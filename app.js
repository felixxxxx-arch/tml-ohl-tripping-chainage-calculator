(function (root) {
  "use strict";

  const STATUS = Object.freeze({
    INVALID_INPUT: "INVALID INPUT",
    SELECTED: "SELECTED",
    MULTIPLE_VALID_RANGES: "MULTIPLE VALID RANGES",
    NO_VALID_FAULT_RANGE: "NO VALID FAULT RANGE"
  });

  function prepareDatabase(data) {
    const sensors = new Map(data.sensors.map((sensor) => [sensor.id.toUpperCase(), sensor]));
    const ranges = new Map(data.ranges.map((range) => [`${range.id}|${range.track}`, range]));
    const pairs = new Map();
    data.ranges.forEach((range) => {
      if (range.sensorIds.length === 2) {
        const [first, second] = range.sensorIds.map((id) => id.toUpperCase());
        pairs.set(first, second);
        pairs.set(second, first);
      }
    });
    return { ...data, sensorMap: sensors, rangeMap: ranges, pairMap: pairs };
  }

  function pairedCircuitBreaker(rawData, sensorId) {
    const db = rawData.pairMap ? rawData : prepareDatabase(rawData);
    return db.pairMap.get(String(sensorId ?? "").trim().toUpperCase()) ?? null;
  }

  function invalidResult(reasons, extra = {}) {
    const clean = reasons.filter(Boolean);
    return {
      status: STATUS.INVALID_INPUT,
      message: `INVALID INPUT — ${clean.join(" ")}`,
      rangeId: extra.rangeId ?? null,
      track: extra.track ?? null,
      boundaries: extra.boundaries ?? null,
      combinations: [],
      validRanges: [],
      selectedRange: null,
      selectedRanges: [],
      candidateSets: extra.candidateSets ?? [],
      trace: [...(extra.trace ?? []), ...clean],
      inputMode: extra.inputMode ?? "km",
      rawInputs: extra.rawInputs ?? [],
      sectionLength: extra.sectionLength ?? null
    };
  }

  function parseDistance(value, label) {
    if (value === null || value === undefined || String(value).trim() === "") {
      return { error: `${label} distance reading is missing.` };
    }
    const distance = Number(String(value).trim());
    if (Number.isNaN(distance)) return { error: `${label} distance reading is not numerical.` };
    if (!Number.isFinite(distance)) return { error: `${label} distance reading must be finite.` };
    if (distance < 0) return { error: `${label} distance reading cannot be negative.` };
    return { value: distance };
  }

  function parsePercentage(value, label) {
    if (value === null || value === undefined || String(value).trim() === "") {
      return { error: `${label} percentage reading is missing.` };
    }
    const percentage = Number(String(value).trim());
    if (Number.isNaN(percentage)) return { error: `${label} percentage reading is not numerical.` };
    if (!Number.isFinite(percentage)) return { error: `${label} percentage reading must be finite.` };
    if (percentage < 0 || percentage > 100) {
      return { error: `${label} percentage reading must be between 0 and 100.` };
    }
    return { value: percentage };
  }

  function roundThree(value) {
    return Math.round((Number(value) + Number.EPSILON) * 1000) / 1000;
  }

  function inside(value, group, tolerance) {
    return value >= group.lowerBoundary - tolerance && value <= group.upperBoundary + tolerance;
  }

  function sensorCandidates(sensor, distance, group, tolerance) {
    return {
      minus: {
        sensorId: sensor.id,
        direction: "minus",
        chainage: sensor.chainage - distance,
        withinBoundaries: inside(sensor.chainage - distance, group, tolerance)
      },
      plus: {
        sensorId: sensor.id,
        direction: "plus",
        chainage: sensor.chainage + distance,
        withinBoundaries: inside(sensor.chainage + distance, group, tolerance)
      }
    };
  }

  function uniqueCandidatePositions(candidates, tolerance) {
    const unique = [];
    ["minus", "plus"].forEach((direction) => {
      const candidate = candidates[direction];
      const alreadyIncluded = unique.some(
        (existing) => Math.abs(existing.chainage - candidate.chainage) <= tolerance
      );
      if (!alreadyIncluded) unique.push(candidate);
    });
    return unique;
  }

  function sameInterval(left, right, tolerance) {
    return Math.abs(left[0] - right[0]) <= tolerance && Math.abs(left[1] - right[1]) <= tolerance;
  }

  function calculateFaultRange(rawData, sensor1Id, sensor1Reading, sensor2Id, sensor2Reading, inputMode = "km") {
    const db = rawData.sensorMap ? rawData : prepareDatabase(rawData);
    const tolerance = db.metadata.boundaryToleranceKm;
    const maximumLength = db.metadata.maxAcceptableRangeKm;
    const rawIds = [sensor1Id, sensor2Id];
    const ids = [];
    const idErrors = [];

    rawIds.forEach((rawId, index) => {
      if (rawId === null || rawId === undefined || String(rawId).trim() === "") {
        idErrors.push(`Sensor ${index + 1} ID is missing.`);
        ids.push("");
      } else {
        ids.push(String(rawId).trim().toUpperCase());
      }
    });
    if (idErrors.length) return invalidResult(idErrors);

    const missingIds = ids.filter((id) => !db.sensorMap.has(id));
    if (missingIds.length) {
      return invalidResult(missingIds.map((id) => `Unknown sensor ID: ${id}.`));
    }
    if (ids[0] === ids[1]) return invalidResult(["The same sensor cannot be entered twice."]);

    const sensor1 = db.sensorMap.get(ids[0]);
    const sensor2 = db.sensorMap.get(ids[1]);
    if (sensor1.rangeId !== sensor2.rangeId || sensor1.track !== sensor2.track) {
      return invalidResult(["Sensors do not belong to the same Section and Track."]);
    }

    const group = db.rangeMap.get(`${sensor1.rangeId}|${sensor1.track}`);
    const mode = inputMode === "%" ? "%" : "km";
    const sectionLength = group.upperBoundary - group.lowerBoundary;
    const baseContext = {
      rangeId: group.id,
      track: group.track,
      boundaries: [group.lowerBoundary, group.upperBoundary],
      inputMode: mode,
      sectionLength
    };
    const parseReading = mode === "%" ? parsePercentage : parseDistance;
    const parsed1 = parseReading(sensor1Reading, sensor1.id);
    const parsed2 = parseReading(sensor2Reading, sensor2.id);
    const rawInputs = [parsed1.value ?? null, parsed2.value ?? null];
    if (parsed1.error || parsed2.error) {
      return invalidResult([parsed1.error, parsed2.error], { ...baseContext, rawInputs });
    }

    const distance1 = mode === "%" ? roundThree(sectionLength * parsed1.value / 100) : parsed1.value;
    const distance2 = mode === "%" ? roundThree(sectionLength * parsed2.value / 100) : parsed2.value;
    const candidates1 = sensorCandidates(sensor1, distance1, group, tolerance);
    const candidates2 = sensorCandidates(sensor2, distance2, group, tolerance);
    const uniqueCandidates1 = uniqueCandidatePositions(candidates1, tolerance);
    const uniqueCandidates2 = uniqueCandidatePositions(candidates2, tolerance);
    const candidateSets = [
      { sensor: sensor1, rawValue: parsed1.value, inputMode: mode, sectionLength, distance: distance1, candidates: candidates1, uniqueCandidates: uniqueCandidates1 },
      { sensor: sensor2, rawValue: parsed2.value, inputMode: mode, sectionLength, distance: distance2, candidates: candidates2, uniqueCandidates: uniqueCandidates2 }
    ];
    const trace = [
      `Automatically identified Section ${group.id}, Track ${group.track}.`,
      `Section boundaries: ${group.lowerBoundary.toFixed(3)} to ${group.upperBoundary.toFixed(3)} km.`
    ];
    const invalidReadings = [];
    candidateSets.forEach(({ sensor, uniqueCandidates }) => {
      if (!uniqueCandidates.some((candidate) => candidate.withinBoundaries)) {
        invalidReadings.push(
          `${sensor.id} reading has no valid candidate position within its Section/Track boundaries.`
        );
      }
    });
    if (invalidReadings.length) {
      return invalidResult(invalidReadings, { ...baseContext, rawInputs, candidateSets, trace });
    }

    const combinations = [];
    const seenCombinations = new Set();
    uniqueCandidates1.forEach((candidate1) => {
      uniqueCandidates2.forEach((candidate2) => {
        const combinationKey = `${candidate1.chainage.toFixed(9)}|${candidate2.chainage.toFixed(9)}`;
        if (seenCombinations.has(combinationKey)) return;
        seenCombinations.add(combinationKey);
        const start = Math.min(candidate1.chainage, candidate2.chainage);
        const end = Math.max(candidate1.chainage, candidate2.chainage);
        const length = end - start;
        const outside = [candidate1, candidate2]
          .filter((candidate) => !candidate.withinBoundaries)
          .map((candidate) => candidate.sensorId);
        let status;
        let reason;
        if (outside.length) {
          status = "REJECTED";
          reason = `Candidate outside section boundary: ${outside.join(", ")}.`;
        } else if (length > maximumLength + tolerance) {
          status = "REJECTED";
          reason = `Range length exceeds ${maximumLength.toFixed(3)} km.`;
        } else {
          status = "VALID";
          reason = "Within boundaries and range-length limit.";
        }
        combinations.push({
          option: combinations.length + 1,
          sensor1Candidate: candidate1,
          sensor2Candidate: candidate2,
          rangeStart: start,
          rangeEnd: end,
          rangeLength: length,
          status,
          reason
        });
      });
    });

    const validCombinations = combinations.filter((item) => item.status === "VALID");
    const distinctMap = new Map();
    validCombinations.forEach((item) => {
      const key = `${item.rangeStart.toFixed(9)}|${item.rangeEnd.toFixed(9)}|${item.rangeLength.toFixed(9)}`;
      if (!distinctMap.has(key)) {
        distinctMap.set(key, [item.rangeStart, item.rangeEnd, item.rangeLength]);
      }
    });
    const distinct = [...distinctMap.values()].sort((a, b) => a[2] - b[2] || a[0] - b[0] || a[1] - b[1]);
    const base = {
      ...baseContext,
      combinations,
      validRanges: distinct,
      selectedRange: null,
      selectedRanges: [],
      candidateSets,
      trace,
      inputMode: mode,
      rawInputs,
      sectionLength
    };

    if (!distinct.length) {
      return {
        ...base,
        status: STATUS.NO_VALID_FAULT_RANGE,
        message: `No candidate combination satisfies the maximum range length of ${maximumLength.toFixed(3)} km.`
      };
    }

    if (distinct.length === 1) {
      const selected = distinct[0];
      let first = true;
      validCombinations.forEach((item) => {
        if (sameInterval([item.rangeStart, item.rangeEnd], selected, tolerance)) {
          item.status = "SELECTED";
          item.reason = first ? "Only distinct valid fault range." : "Duplicate of selected range.";
          first = false;
        }
      });
      return {
        ...base,
        status: STATUS.SELECTED,
        message: "Exactly one distinct valid fault range was found.",
        selectedRange: selected,
        selectedRanges: [selected]
      };
    }

    validCombinations.forEach((item) => {
      item.status = "SELECTED";
      item.reason = "Valid fault range.";
    });
    const selectedRanges = [...distinct].sort((left, right) => left[0] - right[0] || left[1] - right[1]);
    return {
      ...base,
      status: STATUS.MULTIPLE_VALID_RANGES,
      message: "Multiple valid fault ranges were found.",
      selectedRanges
    };
  }

  function fmt(value) {
    return Number(value).toFixed(3);
  }

  function displayText(text) {
    return String(text)
      .replace(/same Section and Track/g, "same Range and Track")
      .replace(/Section\/Track/g, "Range/Track")
      .replace(/section boundary/gi, "range boundary");
  }

  function normalizeRangeName(name) {
    return String(name).replace(/\bHPTSC\b/gi, "HP TSC");
  }

  function trackLabel(track) {
    return track === "DT" ? "D/T" : "U/T";
  }

  function toleranceRange(range) {
    return [range[0] - 0.5, range[1] + 0.5];
  }

  function sortedRanges(ranges) {
    return [...ranges].sort((left, right) => left[0] - right[0] || left[1] - right[1]);
  }

  function expandedInspectionRanges(ranges, tolerance = 1e-9) {
    const expanded = sortedRanges(ranges).map((range) => [range[0] - 0.5, range[1] + 0.5]);
    const merged = [];
    expanded.forEach(([start, end]) => {
      const previous = merged[merged.length - 1];
      if (previous && start <= previous[1] + tolerance) {
        previous[1] = Math.max(previous[1], end);
      } else {
        merged.push([start, end]);
      }
    });
    return merged.map(([start, end]) => [start, end, end - start]);
  }

  function baseRangesText(ranges, track) {
    const displayTrack = trackLabel(track);
    return sortedRanges(ranges)
      .map(([start, end]) => `${displayTrack} ${fmt(start)} - ${fmt(end)}`)
      .join(" & ");
  }

  function inspectionRangesText(ranges, track, tolerance = 1e-9) {
    const displayTrack = trackLabel(track);
    return expandedInspectionRanges(ranges, tolerance)
      .map(([start, end, length]) => `${displayTrack} ${fmt(start)} - ${fmt(end)} (${fmt(length)} km)`)
      .join(" & ");
  }

  function rangeTextHtml(text) {
    return escapeHtml(text).replace(/ &amp; /g, '<span class="range-separator">&amp;</span>');
  }

  function visibleCombinations(result) {
    return result.combinations.filter(
      (item) => item.sensor1Candidate.withinBoundaries && item.sensor2Candidate.withinBoundaries
    );
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>'"]/g, (character) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", "\"": "&quot;"
    })[character]);
  }

  function detailReason(status, reason, maximumLength) {
    if (reason.includes("Candidate outside")) return "outside section chainage";
    if (reason.includes("Range length exceeds")) return `range exceeds ${fmt(maximumLength)} km`;
    if (status === "SELECTED") return "";
    return displayText(reason).replace(/\.$/, "").toLowerCase();
  }

  async function loadData() {
    const isHttp = root.location && /^https?:$/.test(root.location.protocol);
    if (isHttp && typeof fetch === "function") {
      try {
        const response = await fetch("tml_chainage.json", { cache: "no-store" });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return await response.json();
      } catch (error) {
        if (!root.TML_CHAINAGE_DATA) throw error;
      }
    }
    if (!root.TML_CHAINAGE_DATA) throw new Error("The local chainage data file could not be loaded.");
    return root.TML_CHAINAGE_DATA;
  }

  function renderFinalResult(result) {
    const container = document.getElementById("final-result");
    container.replaceChildren();
    const selectedRanges = result.selectedRanges?.length
      ? result.selectedRanges
      : result.selectedRange ? [result.selectedRange] : [];
    if (selectedRanges.length) {
      const baseText = baseRangesText(selectedRanges, result.track);
      const inspectionText = inspectionRangesText(
        selectedRanges, result.track, result.boundaryToleranceKm ?? 1e-9
      );
      container.innerHTML = `
        <div class="result-card selected">
          <div class="primary-result-line">Possible Fault Location: <span class="primary-result-value">${rangeTextHtml(baseText)}</span></div>
          <div class="inspection-result-line">Possible Fault Location (including ± 0.5 km error): <span class="inspection-result-value">${rangeTextHtml(inspectionText)}</span></div>
        </div>`;
    } else {
      container.innerHTML = `<div class="result-card invalid"><div class="na-result">N/A</div></div>`;
    }
  }

  function combinationsTableHtml(result, maximumLength) {
    const combinations = visibleCombinations(result);
    if (!combinations.length) return `<p>No within-section candidate fault ranges were generated.</p>`;
    const rows = combinations.map((item, displayIndex) => {
      const sensor1Note = item.sensor1Candidate.withinBoundaries ? "within" : "outside";
      const sensor2Note = item.sensor2Candidate.withinBoundaries ? "within" : "outside";
      const statusClass = item.status.toLowerCase();
      const rowClass = item.status === "SELECTED" ? ` class="selected-row"` : "";
      return `<tr${rowClass}>
        <td>${displayIndex + 1}</td>
        <td>${fmt(item.sensor1Candidate.chainage)} km (${sensor1Note})</td>
        <td>${fmt(item.sensor2Candidate.chainage)} km (${sensor2Note})</td>
        <td>${fmt(item.rangeStart)} - ${fmt(item.rangeEnd)} km</td>
        <td>${fmt(item.rangeLength)}</td>
        <td class="status-cell ${statusClass}">${item.status}</td>
        <td>${escapeHtml(detailReason(item.status, item.reason, maximumLength) || "selected")}</td>
      </tr>`;
    }).join("");
    return `<div class="table-wrap"><table>
      <thead><tr>
        <th>Option</th><th>CB 1 candidate</th><th>CB 2 candidate</th>
        <th>Fault range</th><th>Length (km)</th><th>Status</th><th>Reason</th>
      </tr></thead><tbody>${rows}</tbody>
    </table></div>`;
  }

  function displayReading(value) {
    if (value === null || value === undefined || String(value).trim() === "") return null;
    const parsed = Number(String(value).trim());
    return Number.isFinite(parsed) ? parsed : null;
  }

  function compactNumber(value) {
    if (value === null || value === undefined || !Number.isFinite(Number(value))) return "";
    return String(Number(value));
  }

  function cableLengthText(value) {
    if (value === null || value === undefined || !Number.isFinite(Number(value))) return "N/A";
    return compactNumber(value);
  }

  function renderDetails(result, db, inputs) {
    const details = document.getElementById("calculation-details");
    const content = document.getElementById("details-content");
    details.open = false;
    const group = result.rangeId !== null && result.track !== null
      ? db.rangeMap.get(`${result.rangeId}|${result.track}`)
      : null;
    const maximumLength = db.metadata.maxAcceptableRangeKm;
    let html = `<section class="detail-major"><h2>OHL Section Summary</h2>`;
    if (group && result.boundaries) {
      const lower = Math.min(...result.boundaries);
      const upper = Math.max(...result.boundaries);
      const summaryRows = [
        `<div><strong>OHL Section:</strong> <code>${escapeHtml(normalizeRangeName(group.name))}</code></div>`,
        `<div><strong>Section Chainage Length:</strong> <code>${fmt(lower)} - ${fmt(upper)} km</code>, <code>${fmt(upper - lower)} km</code></div>`
      ];
      inputs.forEach(({ sensorId }) => {
        const sensor = db.sensorMap.get(String(sensorId ?? "").trim().toUpperCase());
        if (sensor) {
          summaryRows.push(`<div><strong>${escapeHtml(sensor.id)} Cable Length:</strong> <code>${escapeHtml(cableLengthText(sensor.cableLength))} km</code></div>`);
        }
      });
      html += `<div class="summary-lines">${summaryRows.join("")}</div>`;
    } else {
      html += `<p>OHL Section information is unavailable for the current input.</p>`;
    }
    html += `</section><section class="detail-major"><h2>All possible fault ranges</h2>
      <p class="detail-limit">Maximum fault-range length: ${fmt(maximumLength)} km</p>
      ${combinationsTableHtml(result, maximumLength)}`;
    if (result.status === STATUS.NO_VALID_FAULT_RANGE) {
      html += `<div class="no-valid-notice"><strong>NO VALID FAULT RANGE</strong><br>
        All remaining candidate fault ranges exceed the ${fmt(maximumLength)} km maximum fault-range length.</div>`;
    }
    html += `</section><section class="detail-major"><h2>Calculation Process</h2>
      <section class="detail-step"><h3>Step 1 — Circuit breaker inputs</h3>`;
    inputs.forEach(({ sensorId, reading }, index) => {
      const normalized = sensorId ? String(sensorId).trim().toUpperCase() : "";
      const sensor = db.sensorMap.get(normalized);
      const parsedReading = displayReading(reading);
      const label = normalized || "Circuit breaker not selected";
      const chainage = sensor ? ` @ ${fmt(sensor.chainage)} km` : "";
      let readingLabel = "Not provided";
      if (parsedReading !== null) {
        if (result.inputMode === "%" && result.sectionLength !== null) {
          const candidateSet = result.candidateSets[index];
          const converted = candidateSet ? candidateSet.distance : roundThree(result.sectionLength * parsedReading / 100);
          readingLabel = `<code>Section Chainage Length × ${escapeHtml(compactNumber(parsedReading))}% = ${fmt(result.sectionLength)} × ${escapeHtml(compactNumber(parsedReading))}% = ${fmt(converted)}</code>`;
        } else {
          readingLabel = `<code>${fmt(parsedReading)} km</code>`;
        }
      }
      html += `<p><strong>${escapeHtml(label + chainage)}</strong><br>Value: ${readingLabel}</p>`;
    });
    html += `</section><section class="detail-step"><h3>Step 2 — Candidate positions</h3>`;
    if (result.candidateSets.length) {
      result.candidateSets.forEach(({ sensor, distance, uniqueCandidates }) => {
        html += `<p><strong>${escapeHtml(sensor.id)}</strong></p><ul class="candidate-list">`;
        uniqueCandidates.forEach((candidate) => {
          const operator = candidate.direction === "minus" ? "−" : "+";
          const verdict = candidate.withinBoundaries ? "Valid" : "Outside section chainage";
          html += `<li><code>${fmt(sensor.chainage)} ${operator} ${fmt(distance)} = ${fmt(candidate.chainage)} km</code> → <strong>${verdict}</strong></li>`;
        });
        html += `</ul>`;
      });
    } else {
      html += `<p>${escapeHtml(displayText(result.message))}</p>`;
    }
    html += `</section>`;

    html += `<section class="detail-step"><h3>Step 3 — Candidate fault ranges</h3>`;
    const stepThreeCombinations = visibleCombinations(result);
    if (stepThreeCombinations.length) {
      stepThreeCombinations.forEach((item, displayIndex) => {
        const reason = detailReason(item.status, item.reason, maximumLength);
        const statusClass = item.status === "SELECTED" ? "status-selected" : "status-rejected";
        html += `<div class="detail-option"><strong>Option ${displayIndex + 1}</strong><br>
          <code>${fmt(item.rangeStart)} - ${fmt(item.rangeEnd)} km</code><br>
          Length: <code>${fmt(item.rangeLength)} km</code><br>
          <span class="${statusClass}">${item.status}</span>${reason ? ` — ${escapeHtml(reason)}` : ""}</div>`;
      });
    } else {
      html += `<p>${escapeHtml(displayText(result.message))}</p>`;
    }
    if (result.status === STATUS.NO_VALID_FAULT_RANGE) {
      html += `<div class="no-valid-notice"><strong>NO VALID FAULT RANGE</strong><br>
        All remaining candidate fault ranges exceed ${fmt(maximumLength)} km.</div>`;
    }
    html += `</section>`;

    html += `<section class="detail-step"><h3>Step 4 — Final result</h3>`;
    const finalRanges = result.selectedRanges?.length
      ? result.selectedRanges
      : result.selectedRange ? [result.selectedRange] : [];
    if (finalRanges.length) {
      const orderedRanges = sortedRanges(finalRanges);
      const displayTrack = trackLabel(result.track);
      const baseText = orderedRanges
        .map(([start, end]) => `${displayTrack} ${fmt(start)} - ${fmt(end)}`)
        .join(" & ");
      const expandedRanges = orderedRanges.map(([start, end]) => [start - 0.5, end + 0.5]);
      const inspectionRanges = expandedInspectionRanges(orderedRanges);
      const mergedAnyRanges = orderedRanges.length > 1 && inspectionRanges.length < expandedRanges.length;
      html += `<div class="step-four-result">
        <div class="step-four-location"><span>Possible Fault Location:</span> ${rangeTextHtml(baseText)}</div>
        <div class="step-four-error-label">Including ± 0.5 km error:</div>`;
      if (orderedRanges.length === 1) {
        const [baseStart, baseEnd] = orderedRanges[0];
        const [expandedStart, expandedEnd] = expandedRanges[0];
        const expandedLength = expandedEnd - expandedStart;
        html += `<div class="step-four-calculation">${displayTrack} ${fmt(baseStart)} - ${fmt(baseEnd)} → <strong>${displayTrack} ${fmt(expandedStart)} - ${fmt(expandedEnd)} (${fmt(expandedLength)} km)</strong></div>`;
      } else {
        html += `<div class="step-four-expansion">${expandedRanges.map(([expandedStart, expandedEnd], index) => {
          const [baseStart, baseEnd] = orderedRanges[index];
          return `<div>${displayTrack} ${fmt(baseStart)} - ${fmt(baseEnd)} → ${displayTrack} ${fmt(expandedStart)} - ${fmt(expandedEnd)}</div>`;
        }).join("")}</div>`;
        if (mergedAnyRanges) {
          const unionText = inspectionRanges
            .map(([start, end, length]) => `${fmt(start)} - ${fmt(end)} (${fmt(length)} km)`)
            .join(" & ");
          html += `<div class="step-four-union"><strong>Union</strong> → <strong>${rangeTextHtml(unionText)}</strong></div>`;
        } else {
          const inspectionText = inspectionRangesText(orderedRanges, result.track);
          html += `<div class="step-four-separated-final">${rangeTextHtml(inspectionText)}</div>`;
        }
      }
      html += `</div>`;
    } else {
      const shortMessage = result.status === STATUS.INVALID_INPUT
        ? "Invalid input."
        : "No valid fault range.";
      html += `<p><strong>N/A</strong> — ${shortMessage}</p>`;
    }
    html += `</section></section>`;
    content.innerHTML = html;
    details.hidden = false;
  }

  function renderResult(result, db, inputs) {
    document.getElementById("results").hidden = false;
    renderFinalResult(result);
    renderDetails(result, db, inputs);
  }

  function sortedCircuitBreakerIds(rawData) {
    return rawData.sensors
      .map((sensor) => sensor.id)
      .sort((left, right) => left.localeCompare(right, "en", { sensitivity: "base" }));
  }

  function bindAutomaticPairing(db, firstField, secondField) {
    const synchronize = (source, target) => {
      const pair = pairedCircuitBreaker(db, source.value);
      target.value = pair ?? "";
    };
    ["input", "change"].forEach((eventName) => {
      firstField.addEventListener(eventName, () => synchronize(firstField, secondField));
      secondField.addEventListener(eventName, () => synchronize(secondField, firstField));
    });
  }

  function bindUnitSynchronization(firstUnit, secondUnit) {
    const synchronize = (source, target) => {
      const selected = source.querySelector("input:checked");
      const matchingTarget = selected
        ? target.querySelector(`input[value="${selected.value}"]`)
        : null;
      if (matchingTarget) matchingTarget.checked = true;
    };
    firstUnit.addEventListener("change", () => synchronize(firstUnit, secondUnit));
    secondUnit.addEventListener("change", () => synchronize(secondUnit, firstUnit));
  }

  async function initialize() {
    const startupError = document.getElementById("startup-error");
    try {
      const data = await loadData();
      if (data.sensors.length !== data.metadata.sensorCount || data.ranges.length !== data.metadata.groupCount) {
        throw new Error("The local chainage data is incomplete.");
      }
      const db = prepareDatabase(data);
      const datalist = document.getElementById("sensor-options");
      sortedCircuitBreakerIds(data).forEach((sensorId) => {
        const option = document.createElement("option");
        option.value = sensorId;
        datalist.appendChild(option);
      });
      const firstCircuitBreaker = document.getElementById("sensor-1");
      const secondCircuitBreaker = document.getElementById("sensor-2");
      const firstUnit = document.getElementById("unit-1");
      const secondUnit = document.getElementById("unit-2");
      bindAutomaticPairing(db, firstCircuitBreaker, secondCircuitBreaker);
      bindUnitSynchronization(firstUnit, secondUnit);
      document.getElementById("calculator-form").addEventListener("submit", (event) => {
        event.preventDefault();
        const inputs = [
          { sensorId: firstCircuitBreaker.value, reading: document.getElementById("reading-1").value },
          { sensorId: secondCircuitBreaker.value, reading: document.getElementById("reading-2").value }
        ];
        const result = calculateFaultRange(
          db, inputs[0].sensorId, inputs[0].reading, inputs[1].sensorId, inputs[1].reading,
          firstUnit.querySelector("input:checked").value
        );
        renderResult(result, db, inputs);
      });
    } catch (error) {
      startupError.textContent = `Unable to load the chainage database: ${error.message}`;
      startupError.hidden = false;
    }
  }

  const api = {
    STATUS,
    prepareDatabase,
    calculateFaultRange,
    pairedCircuitBreaker,
    sortedCircuitBreakerIds,
    toleranceRange,
    expandedInspectionRanges,
    baseRangesText,
    inspectionRangesText,
    trackLabel,
    displayText,
    fmt,
    roundThree
  };
  root.TMLCalculator = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof document !== "undefined") initialize();
})(typeof globalThis !== "undefined" ? globalThis : this);
