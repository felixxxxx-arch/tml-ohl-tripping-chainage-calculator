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
      acceptableRanges: [],
      selectedRange: null,
      preferredRanges: [],
      candidateSets: extra.candidateSets ?? [],
      trace: [...(extra.trace ?? []), ...clean]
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

  function calculateFaultRange(rawData, sensor1Id, sensor1Distance, sensor2Id, sensor2Distance) {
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
    const baseContext = {
      rangeId: group.id,
      track: group.track,
      boundaries: [group.lowerBoundary, group.upperBoundary]
    };
    const parsed1 = parseDistance(sensor1Distance, sensor1.id);
    const parsed2 = parseDistance(sensor2Distance, sensor2.id);
    if (parsed1.error || parsed2.error) {
      return invalidResult([parsed1.error, parsed2.error], baseContext);
    }

    const distance1 = parsed1.value;
    const distance2 = parsed2.value;
    const candidates1 = sensorCandidates(sensor1, distance1, group, tolerance);
    const candidates2 = sensorCandidates(sensor2, distance2, group, tolerance);
    const uniqueCandidates1 = uniqueCandidatePositions(candidates1, tolerance);
    const uniqueCandidates2 = uniqueCandidatePositions(candidates2, tolerance);
    const candidateSets = [
      { sensor: sensor1, distance: distance1, candidates: candidates1, uniqueCandidates: uniqueCandidates1 },
      { sensor: sensor2, distance: distance2, candidates: candidates2, uniqueCandidates: uniqueCandidates2 }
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
      return invalidResult(invalidReadings, { ...baseContext, candidateSets, trace });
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
          status = "ACCEPTABLE";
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

    const acceptable = combinations.filter((item) => item.status === "ACCEPTABLE");
    const distinctMap = new Map();
    acceptable.forEach((item) => {
      const key = `${item.rangeStart.toFixed(9)}|${item.rangeEnd.toFixed(9)}|${item.rangeLength.toFixed(9)}`;
      if (!distinctMap.has(key)) {
        distinctMap.set(key, [item.rangeStart, item.rangeEnd, item.rangeLength]);
      }
    });
    const distinct = [...distinctMap.values()].sort((a, b) => a[2] - b[2] || a[0] - b[0] || a[1] - b[1]);
    const base = {
      ...baseContext,
      combinations,
      acceptableRanges: distinct,
      selectedRange: null,
      preferredRanges: [],
      candidateSets,
      trace
    };

    if (!distinct.length) {
      return {
        ...base,
        status: STATUS.NO_VALID_FAULT_RANGE,
        message: `No candidate combination satisfies the maximum acceptable range length of ${maximumLength.toFixed(3)} km.`
      };
    }

    if (distinct.length === 1) {
      const selected = distinct[0];
      let first = true;
      acceptable.forEach((item) => {
        if (sameInterval([item.rangeStart, item.rangeEnd], selected, tolerance)) {
          item.status = "SELECTED";
          item.reason = first ? "Only distinct acceptable fault range." : "Duplicate of selected range.";
          first = false;
        }
      });
      return {
        ...base,
        status: STATUS.SELECTED,
        message: "Exactly one distinct acceptable fault range was found.",
        selectedRange: selected
      };
    }

    const shortestLength = Math.min(...distinct.map((item) => item[2]));
    const preferred = distinct.filter((item) => Math.abs(item[2] - shortestLength) <= tolerance);
    acceptable.forEach((item) => {
      const isPreferred = preferred.some((candidate) =>
        sameInterval([item.rangeStart, item.rangeEnd], candidate, tolerance)
      );
      item.status = isPreferred ? "PREFERRED" : "ACCEPTABLE";
      item.reason = isPreferred
        ? "Shortest acceptable range; further verification required."
        : "Valid alternative; further verification required.";
    });
    return {
      ...base,
      status: STATUS.MULTIPLE_VALID_RANGES,
      message: "Multiple valid ranges — further verification required.",
      selectedRange: preferred.length === 1 ? preferred[0] : null,
      preferredRanges: preferred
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

  function escapeHtml(value) {
    return String(value).replace(/[&<>'"]/g, (character) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", "\"": "&quot;"
    })[character]);
  }

  function detailReason(status, reason, maximumLength) {
    if (reason.includes("Candidate outside")) return "outside section chainage";
    if (reason.includes("Range length exceeds")) return `range exceeds ${fmt(maximumLength)} km`;
    if (status === "SELECTED") return "";
    if (status === "PREFERRED") return "shortest acceptable range";
    if (status === "ACCEPTABLE") return "acceptable alternative";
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
    if (result.status === STATUS.SELECTED && result.selectedRange) {
      const [start, end, length] = result.selectedRange;
      const [toleranceStart, toleranceEnd] = toleranceRange(result.selectedRange);
      const displayTrack = trackLabel(result.track);
      container.innerHTML = `
        <div class="result-card selected">
          <div class="result-label">Final estimated fault range</div>
          <div class="result-sublabel">Possible Fault Chainage:</div>
          <div class="result-range">${displayTrack} ${fmt(start)} - ${fmt(end)} km</div>
          <div class="result-length">Range Length: <strong>${fmt(length)} km</strong></div>
          <div class="result-sublabel">Plus ± 0.5 km Tolerance:</div>
          <div class="result-tolerance">${displayTrack} ${fmt(toleranceStart)} - ${fmt(toleranceEnd)} km</div>
        </div>`;
    } else if (result.status === STATUS.MULTIPLE_VALID_RANGES) {
      container.innerHTML = `<div class="alert alert-warning">Multiple acceptable ranges remain. No single final range can be selected.</div>`;
      result.preferredRanges.forEach(([start, end, length]) => {
        container.insertAdjacentHTML("beforeend", `
          <div class="result-card preferred">
            <div class="result-label">Preferred result for testing</div>
            <div class="result-range">${fmt(start)}–${fmt(end)} km</div>
            <div>Range length: <strong>${fmt(length)} km</strong></div>
            <div class="status-preferred">PREFERRED — shortest acceptable range</div>
          </div>`);
      });
    } else {
      container.innerHTML = `<div class="result-card invalid"><div class="na-result">N/A</div></div>`;
    }
  }

  function combinationsTableHtml(result, maximumLength) {
    if (!result.combinations.length) return `<p>No candidate fault ranges were generated.</p>`;
    const rows = result.combinations.map((item) => {
      const sensor1Note = item.sensor1Candidate.withinBoundaries ? "within" : "outside";
      const sensor2Note = item.sensor2Candidate.withinBoundaries ? "within" : "outside";
      const statusClass = item.status.toLowerCase();
      return `<tr>
        <td>${item.option}</td>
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
      html += `<p><strong>OHL Section:</strong> <code>${escapeHtml(normalizeRangeName(group.name))}</code><br>
        <strong>Section Chainage Length:</strong> <code>${fmt(lower)} - ${fmt(upper)} km</code>, <code>${fmt(upper - lower)} km</code></p>`;
    } else {
      html += `<p>OHL Section information is unavailable for the current input.</p>`;
    }
    html += `</section><section class="detail-major"><h2>All possible fault ranges</h2>
      <p class="detail-limit">Maximum acceptable fault-range length: ${fmt(maximumLength)} km</p>
      ${combinationsTableHtml(result, maximumLength)}`;
    if (result.status === STATUS.NO_VALID_FAULT_RANGE) {
      html += `<div class="no-valid-notice"><strong>NO VALID FAULT RANGE</strong><br>
        All remaining candidate fault ranges exceed the ${fmt(maximumLength)} km maximum acceptable fault-range length.</div>`;
    }
    html += `</section><section class="detail-major"><h2>Calculation Process</h2>
      <section class="detail-step"><h3>Step 1 — Circuit breaker inputs</h3>`;
    inputs.forEach(({ sensorId, reading }, index) => {
      const normalized = sensorId ? String(sensorId).trim().toUpperCase() : "";
      const sensor = db.sensorMap.get(normalized);
      const parsedReading = displayReading(reading);
      const label = normalized || "Circuit breaker not selected";
      const chainage = sensor ? ` @ ${fmt(sensor.chainage)} km` : "";
      const readingLabel = parsedReading === null ? "Not provided" : `<code>${fmt(parsedReading)} km</code>`;
      html += `<p><strong>${escapeHtml(label + chainage)}</strong><br>Value ${index + 1}: ${readingLabel}</p>`;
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
    if (result.combinations.length) {
      result.combinations.forEach((item) => {
        const reason = detailReason(item.status, item.reason, maximumLength);
        const statusClass = item.status === "SELECTED" ? "status-selected"
          : item.status === "PREFERRED" ? "status-preferred"
          : item.status === "ACCEPTABLE" ? "status-acceptable" : "status-rejected";
        html += `<div class="detail-option"><strong>Option ${item.option}</strong><br>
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
    if (result.selectedRange) {
      const [start, end, length] = result.selectedRange;
      const finalStatus = result.status === STATUS.SELECTED ? "SELECTED" : "PREFERRED";
      const finalClass = finalStatus === "SELECTED" ? "status-selected" : "status-preferred";
      html += `<div class="detail-option"><code>${fmt(start)} - ${fmt(end)} km</code><br>
        Range length: <code>${fmt(length)} km</code><br>
        <span class="${finalClass}">${finalStatus}</span></div>`;
    } else {
      html += `<p><strong>${escapeHtml(result.status)}</strong><br>${escapeHtml(displayText(result.message))}</p>`;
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
      bindAutomaticPairing(db, firstCircuitBreaker, secondCircuitBreaker);
      document.getElementById("calculator-form").addEventListener("submit", (event) => {
        event.preventDefault();
        const inputs = [
          { sensorId: firstCircuitBreaker.value, reading: document.getElementById("reading-1").value },
          { sensorId: secondCircuitBreaker.value, reading: document.getElementById("reading-2").value }
        ];
        const result = calculateFaultRange(
          db, inputs[0].sensorId, inputs[0].reading, inputs[1].sensorId, inputs[1].reading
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
    trackLabel,
    displayText,
    fmt
  };
  root.TMLCalculator = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof document !== "undefined") initialize();
})(typeof globalThis !== "undefined" ? globalThis : this);
