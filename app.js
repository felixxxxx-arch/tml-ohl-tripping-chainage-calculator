(function (root) {
  "use strict";

  const DEFAULT_ERROR_KM = 0.5;

  const STATUS = Object.freeze({
    INVALID_INPUT: "INVALID INPUT",
    RESULTS: "RESULTS"
  });

  const PROBABILITY = Object.freeze({
    HIGH: "HIGH",
    LOW: "LOW"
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

  function normalizeMode(value) {
    return value === "%" ? "%" : "km";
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
      resultRanges: [],
      candidateSets: extra.candidateSets ?? [],
      trace: [...(extra.trace ?? []), ...clean],
      inputModes: extra.inputModes ?? ["km", "km"],
      rawInputs: extra.rawInputs ?? [],
      sectionLength: extra.sectionLength ?? null,
      hasHigh: false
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

  function calculateFaultRange(
    rawData,
    sensor1Id,
    sensor1Reading,
    sensor2Id,
    sensor2Reading,
    inputMode1 = "km",
    inputMode2 = inputMode1,
    errorInput = DEFAULT_ERROR_KM
  ) {
    const db = rawData.sensorMap ? rawData : prepareDatabase(rawData);
    const tolerance = db.metadata.boundaryToleranceKm;
    const maximumLength = db.metadata.maxAcceptableRangeKm;
    const rawIds = [sensor1Id, sensor2Id];
    const ids = [];
    const idErrors = [];
    const inputModes = [normalizeMode(inputMode1), normalizeMode(inputMode2)];

    rawIds.forEach((rawId, index) => {
      if (rawId === null || rawId === undefined || String(rawId).trim() === "") {
        idErrors.push(`Circuit Breaker #${index + 1} is missing.`);
        ids.push("");
      } else {
        ids.push(String(rawId).trim().toUpperCase());
      }
    });
    if (idErrors.length) return invalidResult(idErrors, { inputModes });

    const missingIds = ids.filter((id) => !db.sensorMap.has(id));
    if (missingIds.length) {
      return invalidResult(missingIds.map((id) => `Unknown Circuit Breaker ID: ${id}.`), { inputModes });
    }
    if (ids[0] === ids[1]) {
      return invalidResult(["The same Circuit Breaker cannot be entered twice."], { inputModes });
    }

    const sensor1 = db.sensorMap.get(ids[0]);
    const sensor2 = db.sensorMap.get(ids[1]);
    if (sensor1.rangeId !== sensor2.rangeId || sensor1.track !== sensor2.track) {
      return invalidResult(["Circuit Breakers do not belong to the same OHL Section and Track."], { inputModes });
    }

    const group = db.rangeMap.get(`${sensor1.rangeId}|${sensor1.track}`);
    const sectionLength = group.upperBoundary - group.lowerBoundary;
    const baseContext = {
      rangeId: group.id,
      track: group.track,
      boundaries: [group.lowerBoundary, group.upperBoundary],
      inputModes,
      sectionLength
    };

    const rawReadings = [sensor1Reading, sensor2Reading];
    const sensors = [sensor1, sensor2];
    const parsed = rawReadings.map((reading, index) => {
      const parser = inputModes[index] === "%" ? parsePercentage : parseDistance;
      return parser(reading, sensors[index].id);
    });
    const rawInputs = parsed.map((item) => item.value ?? null);
    const parseErrors = parsed.map((item) => item.error).filter(Boolean);
    const errorKm = displayReading(errorInput);
    if (errorKm === null || errorKm < 0 || !Number.isFinite(2 * errorKm)) {
      parseErrors.push("Enter a valid Error value of 0 km or more.");
    }
    if (parseErrors.length) return invalidResult(parseErrors, { ...baseContext, rawInputs });

    const distances = parsed.map((item, index) => (
      inputModes[index] === "%"
        ? roundThree(sectionLength * item.value / 100)
        : item.value
    ));

    const candidateSets = sensors.map((sensor, index) => {
      const candidates = sensorCandidates(sensor, distances[index], group, tolerance);
      return {
        sensor,
        rawValue: parsed[index].value,
        inputMode: inputModes[index],
        sectionLength,
        distance: distances[index],
        candidates,
        uniqueCandidates: uniqueCandidatePositions(candidates, tolerance)
      };
    });

    const trace = [
      `Automatically identified OHL Section ${group.id}, Track ${group.track}.`,
      `Section boundaries: ${group.lowerBoundary.toFixed(3)} to ${group.upperBoundary.toFixed(3)} km.`
    ];

    const invalidReadings = [];
    candidateSets.forEach(({ sensor, uniqueCandidates }) => {
      if (!uniqueCandidates.some((candidate) => candidate.withinBoundaries)) {
        invalidReadings.push(
          `${sensor.id} input produces no candidate position within the OHL Section boundaries.`
        );
      }
    });
    if (invalidReadings.length) {
      return invalidResult(invalidReadings, { ...baseContext, rawInputs, candidateSets, trace });
    }

    const withinCandidates1 = candidateSets[0].uniqueCandidates.filter((candidate) => candidate.withinBoundaries);
    const withinCandidates2 = candidateSets[1].uniqueCandidates.filter((candidate) => candidate.withinBoundaries);
    const combinationMap = new Map();

    withinCandidates1.forEach((candidate1) => {
      withinCandidates2.forEach((candidate2) => {
        const start = Math.min(candidate1.chainage, candidate2.chainage);
        const end = Math.max(candidate1.chainage, candidate2.chainage);
        const length = end - start;
        const rangeKey = `${start.toFixed(9)}|${end.toFixed(9)}`;
        if (combinationMap.has(rangeKey)) return;
        const probability = length <= maximumLength + tolerance ? PROBABILITY.HIGH : PROBABILITY.LOW;
        combinationMap.set(rangeKey, {
          sensor1Candidate: candidate1,
          sensor2Candidate: candidate2,
          rangeStart: start,
          rangeEnd: end,
          rangeLength: length,
          probability,
          reason: probability === PROBABILITY.HIGH
            ? `Range length is within ${maximumLength.toFixed(3)} km.`
            : `Range length exceeds ${maximumLength.toFixed(3)} km.`
        });
      });
    });

    const combinations = [...combinationMap.values()];
    const resultRanges = combinations.map((item) => ({
      start: item.rangeStart,
      end: item.rangeEnd,
      length: item.rangeLength,
      probability: item.probability
    }));
    const hasHigh = resultRanges.some((range) => range.probability === PROBABILITY.HIGH);

    return {
      ...baseContext,
      errorKm,
      status: STATUS.RESULTS,
      message: hasHigh
        ? "At least one high-probability fault range was found."
        : "Only low-probability fault ranges were found.",
      combinations,
      resultRanges,
      candidateSets,
      trace,
      rawInputs,
      hasHigh
    };
  }

  function fmt(value) {
    return Number(value).toFixed(3);
  }

  function normalizeRangeName(name) {
    return String(name).replace(/\bHPTSC\b/gi, "HP TSC");
  }

  function trackLabel(track) {
    return track === "DT" ? "D/T" : "U/T";
  }

  function toleranceRange(range, errorKm = DEFAULT_ERROR_KM) {
    const start = Array.isArray(range) ? range[0] : range.start;
    const end = Array.isArray(range) ? range[1] : range.end;
    return [start - errorKm, end + errorKm];
  }

  function sortBaseRanges(ranges) {
    return [...ranges].sort((left, right) => {
      const probabilityOrder = Number(left.probability === PROBABILITY.LOW) - Number(right.probability === PROBABILITY.LOW);
      return probabilityOrder || left.start - right.start || left.end - right.end;
    });
  }

  function sortInspectionRanges(ranges) {
    return [...ranges].sort((left, right) => {
      const probabilityOrder = Number(left.probability === PROBABILITY.LOW) - Number(right.probability === PROBABILITY.LOW);
      // Adding the same error at both ends preserves the original length order.
      return probabilityOrder || left.length - right.length || left.start - right.start || left.end - right.end;
    });
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>'"]/g, (character) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", "\"": "&quot;"
    })[character]);
  }

  function rangeSeparatorHtml() {
    return '<span class="range-separator">&amp;</span>';
  }

  function lowProbabilityNoteHtml(prefix = "") {
    return `${prefix}<span class="low-probability-text">low probability</span>`;
  }

  function baseRangeHtml(range, track) {
    const displayTrack = trackLabel(track);
    const low = range.probability === PROBABILITY.LOW;
    return `<span class="base-range${low ? " low-range" : ""}">${displayTrack} ${fmt(range.start)} - ${fmt(range.end)}${
      low ? ` <span class="probability-note">(&gt;1 km, ${lowProbabilityNoteHtml()})</span>` : ""
    }</span>`;
  }

  function inspectionRangeHtml(range, track, errorKm) {
    const displayTrack = trackLabel(track);
    const [expandedStart, expandedEnd] = toleranceRange(range, errorKm);
    const expandedLength = range.length + 2 * errorKm;
    const low = range.probability === PROBABILITY.LOW;
    return `<span class="inspection-range-value"><span class="inspection-range-chainage">${displayTrack} ${fmt(expandedStart)} - ${fmt(expandedEnd)}</span> <span class="inspection-range-meta">(${fmt(expandedLength)} km long${
      low ? `, ${lowProbabilityNoteHtml()}` : ""
    })</span></span>`;
  }

  function renderFinalResult(result) {
    const container = document.getElementById("final-result");
    container.replaceChildren();

    if (result.status === STATUS.INVALID_INPUT) {
      container.innerHTML = `
        <div class="result-card invalid">
          <div class="na-result">N/A — Invalid Input</div>
        </div>`;
      return;
    }

    const inspectionRanges = sortInspectionRanges(result.resultRanges);
    const cardClass = result.hasHigh ? "probability-high" : "probability-low-only";
    const inspectionHtml = inspectionRanges.map((range) => `<li>${inspectionRangeHtml(range, result.track, result.errorKm)}</li>`).join("");
    const inspectionListTag = inspectionRanges.length === 1 ? "ul" : "ol";
    const inspectionListClass = inspectionRanges.length === 1
      ? "inspection-result-list single-result"
      : "inspection-result-list";

    container.innerHTML = `
      <div class="result-card ${cardClass}">
        <div class="inspection-result-heading"><strong>Possible Fault Location</strong> [<em>including ± ${result.errorKm} km error</em>]:</div>
        <${inspectionListTag} class="${inspectionListClass}">${inspectionHtml}</${inspectionListTag}>
      </div>`;
  }

  function combinationsTableHtml(result, maximumLength) {
    if (!result.combinations.length) return `<p>No within-section candidate fault ranges were generated.</p>`;
    const rows = result.combinations.map((item, displayIndex) => {
      const probabilityClass = item.probability.toLowerCase();
      const rowClass = item.probability === PROBABILITY.HIGH ? ` class="high-row"` : "";
      const reason = item.probability === PROBABILITY.HIGH
        ? `within ${fmt(maximumLength)} km`
        : `range exceeds ${fmt(maximumLength)} km`;
      return `<tr${rowClass}>
        <td>${displayIndex + 1}</td>
        <td>${fmt(item.sensor1Candidate.chainage)} km</td>
        <td>${fmt(item.sensor2Candidate.chainage)} km</td>
        <td>${fmt(item.rangeStart)} - ${fmt(item.rangeEnd)} km</td>
        <td>${fmt(item.rangeLength)}</td>
        <td class="probability-cell ${probabilityClass}">${item.probability}</td>
        <td>${escapeHtml(reason)}</td>
      </tr>`;
    }).join("");
    return `<div class="table-wrap"><table>
      <thead><tr>
        <th>Option</th><th>CB 1 candidate</th><th>CB 2 candidate</th>
        <th>Fault range</th><th>Length (km)</th><th>Probability</th><th>Reason</th>
      </tr></thead><tbody>${rows}</tbody>
    </table></div>
    <div class="table-scroll-hint" aria-hidden="true">
      <span class="table-scroll-label">← Swipe to view full table →</span>
      <span class="table-scroll-track"><span class="table-scroll-thumb"></span></span>
    </div>`;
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
    if (String(value ?? "").trim().toUpperCase() === "TBC") return "TBC";
    if (value === null || value === undefined || !Number.isFinite(Number(value))) return "N/A";
    return `${compactNumber(value)} km`;
  }

  function invalidReasonText(result) {
    return String(result.message || "")
      .replace(/^INVALID INPUT\s*[—-]\s*/i, "")
      .trim();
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
        `<div><strong>OHL Section Chainage Length:</strong> <code>${fmt(lower)} - ${fmt(upper)} km</code>, <code>${fmt(upper - lower)} km</code></div>`
      ];
      inputs.forEach(({ sensorId }) => {
        const sensor = db.sensorMap.get(String(sensorId ?? "").trim().toUpperCase());
        if (sensor) {
          summaryRows.push(`<div>${escapeHtml(sensor.id)} Cable Length: <code>${escapeHtml(cableLengthText(sensor.cableLength))}</code></div>`);
        }
      });
      html += `<div class="summary-lines">${summaryRows.join("")}</div>`;
    } else {
      html += `<p>OHL Section information is unavailable for the current input.</p>`;
    }

    html += `</section><section class="detail-major"><h2>All possible fault ranges (before applying error)</h2>
      <p class="detail-limit">Maximum acceptable fault-range length: ${fmt(maximumLength)} km</p>
      ${combinationsTableHtml(result, maximumLength)}
    </section>`;

    html += `<section class="detail-major"><h2>Calculation Process</h2>
      <section class="detail-step"><h3>Step 1 — Circuit breaker inputs</h3>`;

    inputs.forEach(({ sensorId, reading, unit }, index) => {
      const normalized = sensorId ? String(sensorId).trim().toUpperCase() : "";
      const sensor = db.sensorMap.get(normalized);
      const parsedReading = displayReading(reading);
      const label = normalized || "Circuit breaker not selected";
      const chainage = sensor ? ` @ ${fmt(sensor.chainage)} km` : "";
      const mode = result.inputModes?.[index] ?? normalizeMode(unit);
      let readingLabel = "Not provided";

      if (parsedReading !== null) {
        if (mode === "%" && result.sectionLength !== null) {
          const candidateSet = result.candidateSets[index];
          const converted = candidateSet
            ? candidateSet.distance
            : roundThree(result.sectionLength * parsedReading / 100);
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
          const verdict = candidate.withinBoundaries ? "Valid" : "Outside OHL Section";
          html += `<li><code>${fmt(sensor.chainage)} ${operator} ${fmt(distance)} = ${fmt(candidate.chainage)} km</code> → <strong>${verdict}</strong></li>`;
        });
        html += `</ul>`;
      });
    } else {
      html += `<p>${escapeHtml(invalidReasonText(result) || result.message)}</p>`;
    }
    html += `</section>`;

    html += `<section class="detail-step"><h3>Step 3 — Candidate fault ranges</h3>`;
    if (result.combinations.length) {
      result.combinations.forEach((item, displayIndex) => {
        const isHigh = item.probability === PROBABILITY.HIGH;
        const probabilityClass = isHigh ? "status-high" : "status-low";
        const probabilityText = isHigh ? "High probability" : "Low probability";
        const reason = isHigh ? "" : ` — range exceeds ${fmt(maximumLength)} km`;
        html += `<div class="detail-option"><strong>Option ${displayIndex + 1}</strong><br>
          <code>${fmt(item.rangeStart)} - ${fmt(item.rangeEnd)} km</code><br>
          Length: <code>${fmt(item.rangeLength)} km</code><br>
          <span class="${probabilityClass}">${probabilityText}</span>${reason}</div>`;
      });
    } else if (result.status === STATUS.INVALID_INPUT) {
      html += `<p><strong>N/A — Invalid Input</strong><br>${escapeHtml(invalidReasonText(result))}</p>`;
    }
    html += `</section>`;

    html += `<section class="detail-step"><h3>Step 4 — Final result</h3>`;
    if (result.status === STATUS.RESULTS) {
      const baseRanges = sortBaseRanges(result.resultRanges);
      const inspectionRanges = sortInspectionRanges(result.resultRanges);
      const baseHtml = baseRanges.map((range) => baseRangeHtml(range, result.track)).join(rangeSeparatorHtml());
      html += `<div class="step-four-result">
        <div class="step-four-location"><span>Possible Fault Location:</span><div class="step-four-base-ranges">${baseHtml}</div></div>
        <div class="step-four-error-label">Including ± ${result.errorKm} km error:</div>
        <div class="step-four-expansion">`;

      inspectionRanges.forEach((range) => {
        const displayTrack = trackLabel(result.track);
        html += `<div>${displayTrack} ${fmt(range.start)} - ${fmt(range.end)} → <strong>${inspectionRangeHtml(range, result.track, result.errorKm)}</strong></div>`;
      });
      html += `</div></div>`;
    } else {
      html += `<p><strong>N/A — Invalid Input</strong></p>
        <p class="invalid-detail-reason"><strong>Reason:</strong> ${escapeHtml(invalidReasonText(result))}</p>`;
    }
    html += `</section></section>`;

    content.innerHTML = html;
    details.hidden = false;
    const table = content.querySelector(".table-wrap");
    if (table) {
      const thumb = content.querySelector(".table-scroll-thumb");
      const syncScrollHint = () => {
        if (!table.scrollWidth) return;
        thumb.style.width = `${100 * table.clientWidth / table.scrollWidth}%`;
        thumb.style.left = `${100 * table.scrollLeft / table.scrollWidth}%`;
      };
      table.addEventListener("scroll", syncScrollHint, { passive: true });
      details.ontoggle = syncScrollHint;
    } else {
      details.ontoggle = null;
    }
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

  function bindPrimaryUnitSynchronization(firstUnit, secondUnit) {
    const synchronizeDownward = () => {
      const selected = firstUnit.querySelector("input:checked");
      const matchingTarget = selected
        ? secondUnit.querySelector(`input[value="${selected.value}"]`)
        : null;
      if (matchingTarget) matchingTarget.checked = true;
    };
    firstUnit.addEventListener("change", synchronizeDownward);
  }

  function stepErrorKm(value, direction) {
    // Preserve the current decimal offset instead of snapping to a tenth.
    const current = Math.max(0, displayReading(value) ?? 0);
    const [digits, exponent = 0] = String(current).split("e");
    const places = Math.max(1, (digits.split(".")[1]?.length ?? 0) - Number(exponent));
    return Math.max(0, Number((current + direction / 10).toFixed(Math.min(places, 100))));
  }

  function bindErrorControl(field) {
    const control = field.closest(".error-control");
    const adjust = (direction) => {
      field.value = String(stepErrorKm(field.value, direction));
      field.dispatchEvent(new Event("input", { bubbles: true }));
    };
    control.querySelectorAll("[data-step]").forEach((button) => {
      button.addEventListener("click", () => adjust(Number(button.dataset.step)));
    });
    field.addEventListener("keydown", (event) => {
      if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
      event.preventDefault();
      adjust(event.key === "ArrowUp" ? 1 : -1);
    });
    control.addEventListener("wheel", (event) => {
      if (document.activeElement !== field || !event.deltaY || event.ctrlKey) return;
      event.preventDefault();
      adjust(event.deltaY < 0 ? 1 : -1);
    }, { passive: false });
  }

  function bindCircuitBreakerCombobox(input, optionList, ids) {
    let currentMatches = [];

    const hide = () => {
      optionList.hidden = true;
      input.setAttribute("aria-expanded", "false");
    };

    const renderOptions = () => {
      const query = input.value.trim().toUpperCase();
      currentMatches = ids.filter((id) => !query || id.includes(query));
      optionList.innerHTML = currentMatches.length
        ? currentMatches.map((id) => `<button type="button" class="cb-option" role="option" data-cb-id="${escapeHtml(id)}">${escapeHtml(id)}</button>`).join("")
        : `<div class="cb-no-option">No matching Circuit Breaker</div>`;
      optionList.hidden = false;
      input.setAttribute("aria-expanded", "true");
    };

    const selectId = (id) => {
      input.value = id;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
      hide();
    };

    ["focus", "click", "input"].forEach((eventName) => {
      input.addEventListener(eventName, renderOptions);
    });

    input.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        hide();
        return;
      }
      if (event.key === "Enter" && !optionList.hidden && currentMatches.length) {
        event.preventDefault();
        selectId(currentMatches[0]);
      }
    });

    optionList.addEventListener("click", (event) => {
      const option = event.target.closest("[data-cb-id]");
      if (!option) return;
      selectId(option.dataset.cbId);
    });

    document.addEventListener("pointerdown", (event) => {
      if (event.target === input || optionList.contains(event.target)) return;
      hide();
    });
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

  async function initialize() {
    const startupError = document.getElementById("startup-error");
    try {
      const data = await loadData();
      if (data.sensors.length !== data.metadata.sensorCount || data.ranges.length !== data.metadata.groupCount) {
        throw new Error("The local chainage data is incomplete.");
      }
      const db = prepareDatabase(data);
      const circuitBreakerIds = sortedCircuitBreakerIds(data);
      const firstCircuitBreaker = document.getElementById("sensor-1");
      const secondCircuitBreaker = document.getElementById("sensor-2");
      const firstOptions = document.getElementById("sensor-1-options");
      const secondOptions = document.getElementById("sensor-2-options");
      const firstUnit = document.getElementById("unit-1");
      const secondUnit = document.getElementById("unit-2");
      const errorField = document.getElementById("error-km");
      const form = document.getElementById("calculator-form");
      const results = document.getElementById("results");

      bindCircuitBreakerCombobox(firstCircuitBreaker, firstOptions, circuitBreakerIds);
      bindCircuitBreakerCombobox(secondCircuitBreaker, secondOptions, circuitBreakerIds);
      bindAutomaticPairing(db, firstCircuitBreaker, secondCircuitBreaker);
      bindPrimaryUnitSynchronization(firstUnit, secondUnit);
      bindErrorControl(errorField);

      const calculate = () => {
        const inputs = [
          {
            sensorId: firstCircuitBreaker.value,
            reading: document.getElementById("reading-1").value,
            unit: firstUnit.querySelector("input:checked").value
          },
          {
            sensorId: secondCircuitBreaker.value,
            reading: document.getElementById("reading-2").value,
            unit: secondUnit.querySelector("input:checked").value
          }
        ];
        const result = calculateFaultRange(
          db,
          inputs[0].sensorId,
          inputs[0].reading,
          inputs[1].sensorId,
          inputs[1].reading,
          inputs[0].unit,
          inputs[1].unit,
          errorField.value
        );
        renderResult(result, db, inputs);
      };
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        calculate();
      });
      form.addEventListener("input", (event) => {
        if (results.hidden) return;
        if (event.target !== errorField) {
          results.hidden = true;
          return;
        }
        const details = document.getElementById("calculation-details");
        const wasOpen = details.open;
        calculate();
        details.open = wasOpen;
      });
    } catch (error) {
      startupError.textContent = `Unable to load the chainage database: ${error.message}`;
      startupError.hidden = false;
    }
  }

  const api = {
    STATUS,
    PROBABILITY,
    prepareDatabase,
    calculateFaultRange,
    pairedCircuitBreaker,
    sortedCircuitBreakerIds,
    toleranceRange,
    stepErrorKm,
    sortBaseRanges,
    sortInspectionRanges,
    trackLabel,
    cableLengthText,
    fmt,
    roundThree
  };

  root.TMLCalculator = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof document !== "undefined") initialize();
})(typeof globalThis !== "undefined" ? globalThis : this);
