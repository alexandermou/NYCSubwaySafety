/* Station explorer: provisional complaints by station complex and line.
   Data contract (issue #10): stations.csv, station_complaints.csv, station_entries.csv (optional), station_coverage.csv (optional). */
(function () {
  "use strict";

  var OFFENSES = {
    all_major: "All major felonies", murder: "Murder", rape: "Rape", robbery: "Robbery",
    felony_assault: "Felony assault", burglary: "Burglary", grand_larceny: "Grand larceny",
    grand_larceny_auto: "Grand larceny of a motor vehicle"
  };
  var METRICS = {
    count: { label: "Complaints", short: "complaints" },
    rate: { label: "Complaints per million entries", short: "per million entries" },
    change: { label: "Change in complaints from the same months a year earlier", short: "change" }
  };
  var UNSTABLE_ENTRIES = 1e6;   // rates on fewer entries than this are flagged
  var TOP_N = 15;

  var fmtInt = d3.format(",");
  var fmtRate = d3.format(",.2f");
  var fmtSigned = function (v) { return (v > 0 ? "+" : v < 0 ? "−" : "") + fmtInt(Math.abs(v)); };
  var parseMonth = d3.utcParse("%Y-%m");
  var fmtMonth = d3.utcFormat("%B %Y");
  var fmtMonthShort = d3.utcFormat("%b %Y");
  var monthKey = d3.utcFormat("%Y-%m");

  function el(id) { return document.getElementById(id); }
  function shift(m, k) { return monthKey(d3.utcMonth.offset(parseMonth(m), k)); }
  function blankOrInt(v, what) {
    v = (v == null ? "" : String(v)).trim();
    if (v === "") return null;
    if (!/^\d+$/.test(v)) throw new Error("Bad " + what + ": " + v);
    return +v;
  }
  function checkMonth(m) { if (!/^\d{4}-\d{2}$/.test(m)) throw new Error("Bad month: " + m); return m; }

  // ---------- State ----------
  var S = { lines: new Set(), station: null, metric: "rate", offense: "all_major", period: 12, order: "desc", scope: "top75" }; // rankings always run highest first (Alex, 2026-12-15)
  var BUSIEST_SHARE = 0.75; // issue #43: "Busiest 75% by entries" keeps the top ceil(0.75 × N) complexes, ties included
  function readHash() {
    var p = new URLSearchParams(location.hash.slice(1));
    if (p.get("lines")) p.get("lines").split(",").forEach(function (l) { if (l) S.lines.add(l); });
    if (p.get("station")) S.station = p.get("station");
    if (METRICS[p.get("metric")]) S.metric = p.get("metric");
    if (p.get("offense")) S.offense = p.get("offense");
    if (["1", "3", "12"].indexOf(p.get("period")) >= 0) S.period = +p.get("period");
    if (p.get("stations") === "all") S.scope = "all";
  }
  function writeHash() {
    var p = new URLSearchParams();
    if (S.lines.size) p.set("lines", Array.from(S.lines).join(","));
    if (S.station) p.set("station", S.station);
    if (S.metric !== "rate") p.set("metric", S.metric);
    if (S.offense !== "all_major") p.set("offense", S.offense);
    if (S.period !== 12) p.set("period", S.period);
    if (S.scope !== "top75" && S.metric === "rate") p.set("stations", S.scope);
    history.replaceState(null, "", p.toString() ? "#" + p.toString() : location.pathname + location.search);
  }

  // ---------- Data ----------
  var D = {};
  function parseAll(stRows, cpRows, enRows, cvRows) {
    D.stations = new Map();
    stRows.forEach(function (r) {
      var id = String(r.complex_id || "").trim();
      if (!id || D.stations.has(id)) throw new Error("Bad or duplicate complex_id: " + id);
      var lat = +r.lat, lon = +r.lon;
      D.stations.set(id, {
        id: id, name: String(r.name || "").trim() || "Complex " + id, borough: String(r.borough || "").trim(),
        lat: isFinite(lat) && r.lat !== "" ? lat : null, lon: isFinite(lon) && r.lon !== "" ? lon : null,
        routes: String(r.routes || "").trim().split(/\s+/).filter(Boolean)
      });
    });
    if (!D.stations.size) throw new Error("No stations");

    D.complaints = new Map(); D.offenses = new Set(); var months = new Set();
    cpRows.forEach(function (r) {
      var m = checkMonth(String(r.month).trim()), id = String(r.complex_id).trim(), o = String(r.offense || "all_major").trim();
      if (!D.stations.has(id)) return; // unknown complex: ignored, counted as unmatched upstream
      D.offenses.add(o); months.add(m);
      D.complaints.set(o + "|" + id + "|" + m, blankOrInt(r.complaints, "complaints"));
    });
    if (!D.offenses.has("all_major")) throw new Error("station_complaints.csv needs offense=all_major rows");

    D.entries = new Map();
    enRows.forEach(function (r) {
      var m = checkMonth(String(r.month).trim()), id = String(r.complex_id).trim();
      D.entries.set(id + "|" + m, blankOrInt(r.entries, "entries"));
    });

    D.coverage = new Map();
    (cvRows || []).forEach(function (r) {
      D.coverage.set(checkMonth(String(r.month).trim()), {
        matched: blankOrInt(r.matched, "matched"), unmatched: blankOrInt(r.unmatched, "unmatched"), total: blankOrInt(r.system_total, "system_total")
      });
    });

    D.months = Array.from(months).sort();
    D.latest = D.months[D.months.length - 1];
    // Ridership often lags complaints. Rates use the latest month, no later than the latest complaint month,
    // in which at least half of the complexes have entries. Trailing blank rows don't count.
    var withEntries = d3.rollup(Array.from(D.entries).filter(function (kv) { return kv[1] != null; }),
      function (v) { return v.length; }, function (kv) { return kv[0].split("|")[1]; });
    D.rateLatest = Array.from(withEntries).filter(function (kv) { return kv[0] <= D.latest && kv[1] >= D.stations.size / 2; })
      .map(function (kv) { return kv[0]; }).sort().pop() || null;
    D.routes = Array.from(new Set([].concat.apply([], Array.from(D.stations.values()).map(function (s) { return s.routes; }))))
      .sort(function (a, b) { return (/^\d/.test(a) ? 0 : 1) - (/^\d/.test(b) ? 0 : 1) || d3.ascending(a, b); });
  }

  function anchor() { return S.metric === "rate" && D.rateLatest ? D.rateLatest : D.latest; }
  function periodMonths(n, offset) {
    var out = [], end = anchor();
    for (var k = n - 1; k >= 0; k--) out.push(shift(end, -k - (offset || 0)));
    return out;
  }
  function sumOver(get, months) {
    var t = 0;
    for (var i = 0; i < months.length; i++) {
      var v = get(months[i]);
      if (v == null) return null; // any unknown month makes the total unknown
      t += v;
    }
    return t;
  }

  function stationStats(s) {
    var cur = periodMonths(S.period, 0), prev = periodMonths(S.period, 12);
    var c = function (m) { var v = D.complaints.get(S.offense + "|" + s.id + "|" + m); return v === undefined ? null : v; };
    var e = function (m) { var v = D.entries.get(s.id + "|" + m); return v === undefined ? null : v; };
    var count = sumOver(c, cur), entries = sumOver(e, cur), prevCount = sumOver(c, prev);
    var rate = count != null && entries ? count * 1e6 / entries : null;
    return {
      s: s, count: count, entries: entries, prevCount: prevCount, rate: rate,
      unstable: rate != null && entries < UNSTABLE_ENTRIES,
      change: count != null && prevCount != null ? count - prevCount : null
    };
  }
  function offensePhrase(cap) {
    var t = S.offense === "all_major" ? "major felony complaints" : OFFENSES[S.offense].toLowerCase() + " complaints";
    return cap ? t.charAt(0).toUpperCase() + t.slice(1) : t;
  }
  function value(st) { return S.metric === "count" ? st.count : S.metric === "rate" ? st.rate : st.change; }
  function fmtValue(v) { return v == null ? "Unknown" : S.metric === "rate" ? fmtRate(v) : S.metric === "change" ? fmtSigned(v) : fmtInt(v); }

  // Systemwide entries cutoff for the active period, computed before line, search and offense filters.
  // Only complexes with entries for every month of the period count; boundary ties are all kept.
  function busiest(all) {
    var known = all.filter(function (st) { return st.entries != null; })
      .sort(function (a, b) { return b.entries - a.entries; });
    if (!known.length) return { ids: new Set(), cutoff: null, eligible: 0, known: 0, missing: all.length };
    var k = Math.ceil(BUSIEST_SHARE * known.length), cutoff = known[k - 1].entries;
    var keep = known.filter(function (st) { return st.entries >= cutoff; });
    return { ids: new Set(keep.map(function (st) { return st.s.id; })), cutoff: cutoff, eligible: keep.length,
             known: known.length, missing: all.length - known.length };
  }
  // Busiest 75% applies only to per million entries; counts always rank all stations (Alex, 2026-12-15).
  function scopeOn() { return S.metric === "rate" && S.scope === "top75"; }
  function inScope(st) { return !scopeOn() || (cache.B && cache.B.ids.has(st.s.id)); }

  function inSelection(s) {
    if (!S.lines.size) return true;
    return s.routes.some(function (r) { return S.lines.has(r); });
  }

  function rankList(items, key) {
    var known = items.filter(function (d) { return key(d) != null; });
    known.sort(function (a, b) {
      var d = S.order === "desc" ? key(b) - key(a) : key(a) - key(b);
      return d || d3.ascending(a.name || a.s.name, b.name || b.s.name);
    });
    var rank = 0, last;
    known.forEach(function (d, i) { if (i === 0 || key(d) !== last) rank = i + 1; d.rank = rank; last = key(d); });
    return { ranked: known, excluded: items.length - known.length };
  }

  function lineStats(route, all) {
    var members = all.filter(function (st) { return st.s.routes.indexOf(route) >= 0; });
    var known = members.every(function (st) { return st.count != null; });
    var withRate = members.filter(function (st) { return st.count != null && st.entries; });
    var ent = d3.sum(withRate, function (st) { return st.entries; });
    var rateCount = d3.sum(withRate, function (st) { return st.count; });
    var count = known ? d3.sum(members, function (st) { return st.count; }) : null;
    var changeKnown = members.every(function (st) { return st.change != null; });
    return {
      name: route, members: members.length, count: count,
      rateCount: rateCount, rate: withRate.length ? rateCount * 1e6 / ent : null,
      rateCoverage: withRate.length, entries: ent, unstable: withRate.length > 0 && ent < UNSTABLE_ENTRIES,
      change: changeKnown ? d3.sum(members, function (st) { return st.change; }) : null
    };
  }

  // ---------- Tooltip ----------
  var tip = el("tooltip");
  function showTip(lines, x, y) {
    tip.textContent = "";
    lines.forEach(function (t, i) { var n = document.createElement(i ? "span" : "strong"); n.textContent = t; tip.appendChild(n); if (i) tip.appendChild(document.createElement("br")); });
    tip.hidden = false;
    var w = tip.offsetWidth, h = tip.offsetHeight;
    tip.style.left = Math.min(Math.max(8, x + 12), innerWidth - w - 8) + "px";
    tip.style.top = Math.max(8, Math.min(y - h - 12 < 8 ? y + 16 : y - h - 12, innerHeight - h - 8)) + "px";
  }
  function hideTip() { tip.hidden = true; }
  function tipAtNode(node, lines) { var b = node.getBoundingClientRect(); showTip(lines, b.left + b.width / 2, b.top); }

  // ---------- Controls ----------
  function buildControls() {
    var off = el("offense");
    Object.keys(OFFENSES).forEach(function (k) {
      if (!D.offenses.has(k)) return;
      var o = document.createElement("option"); o.value = k; o.textContent = OFFENSES[k]; off.appendChild(o);
    });
    if (!D.offenses.has(S.offense)) S.offense = "all_major";
    off.value = S.offense; el("metric").value = S.metric; el("period").value = String(S.period); el("scope").value = S.scope;
    ["metric", "offense", "period", "scope"].forEach(function (id) {
      el(id).addEventListener("change", function () { S[id] = id === "period" ? +this.value : this.value; update(); });
    });
    el("heat").addEventListener("change", update);

    var dl = el("station-names");
    Array.from(D.stations.values()).sort(function (a, b) { return d3.ascending(a.name, b.name); }).forEach(function (s) {
      var o = document.createElement("option"); o.value = s.name + (s.borough ? " (" + s.borough + ")" : ""); dl.appendChild(o);
    });
    el("search").addEventListener("change", function () {
      var q = this.value.trim().toLowerCase(); if (!q) return;
      var hit = Array.from(D.stations.values()).find(function (s) { return (s.name + (s.borough ? " (" + s.borough + ")" : "")).toLowerCase() === q; }) ||
        Array.from(D.stations.values()).find(function (s) { return s.name.toLowerCase().indexOf(q) >= 0; });
      if (hit) { S.station = hit.id; update(); el("station-h").scrollIntoView({ block: "nearest" }); }
    });

    var chips = el("line-chips");
    D.routes.forEach(function (r) {
      var b = document.createElement("button"); b.type = "button"; b.className = "chip"; b.textContent = r;
      b.setAttribute("aria-pressed", S.lines.has(r)); b.dataset.route = r;
      b.setAttribute("aria-label", "Line " + r);
      b.addEventListener("click", function () { toggleLine(r); });
      chips.appendChild(b);
    });
    el("clear-lines").addEventListener("click", function () { S.lines.clear(); update(); });
  }
  function toggleLine(r) { if (S.lines.has(r)) S.lines.delete(r); else S.lines.add(r); update(); }

  // ---------- Render ----------
  var cache = {};
  function update() {
    writeHash(); hideTip();
    document.querySelectorAll(".chip").forEach(function (b) { b.setAttribute("aria-pressed", S.lines.has(b.dataset.route)); });
    el("clear-lines").hidden = !S.lines.size;

    var all = Array.from(D.stations.values()).map(stationStats);
    el("scope-label").hidden = S.metric !== "rate";
    var B = scopeOn() ? busiest(all) : null;
    cache.B = B;
    var sel = all.filter(function (st) { return inSelection(st.s) && inScope(st); });
    var R = rankList(sel, value);
    var lines = D.routes.map(function (r) { return lineStats(r, all); });
    var LR = rankList(lines, value);
    cache = { all: all, sel: sel, R: R, LR: LR, lines: lines, B: B };

    var cur = periodMonths(S.period, 0), prev = periodMonths(S.period, 12);
    var periodTxt = S.period === 1 ? fmtMonth(parseMonth(cur[0])) : fmtMonthShort(parseMonth(cur[0])) + " to " + fmtMonthShort(parseMonth(cur[cur.length - 1]));
    var prevTxt = S.period === 1 ? fmtMonth(parseMonth(prev[0])) : fmtMonthShort(parseMonth(prev[0])) + " to " + fmtMonthShort(parseMonth(prev[prev.length - 1]));
    var prevAvailable = prev[0] >= D.months[0];
    var lag = S.metric === "rate" && anchor() !== D.latest;
    var noRides = S.metric === "rate" && !D.rateLatest;
    el("period-note").textContent = "Period: " + periodTxt + " (latest complete month of complaints: " + fmtMonth(parseMonth(D.latest)) + ")" +
      (lag ? ". Ridership figures currently run only through " + fmtMonth(parseMonth(D.rateLatest)) + ", so rates use the latest months with both" : "") +
      (noRides ? ". Ridership figures aren't available, so rates can't be calculated" : "") +
      (S.metric === "change" ? ", compared with " + prevTxt + (prevAvailable ? "." : ". The earlier period is not fully covered, so changes are unknown.") : ".");

    var lineTxt = S.lines.size ? "stations served by line" + (S.lines.size > 1 ? "s " : " ") + Array.from(S.lines).join(", ") : "all matched station complexes";
    var cov = coverageText(cur);
    el("lead").textContent = offensePhrase(true) + " reported at " + lineTxt + ", " + periodTxt + ". " + cov.short;
    el("coverage-text").textContent = cov.long;

    renderMap(all);
    renderStationRanking(R, sel.length);
    renderLineRanking(LR);
    renderTiers(all);
    renderStation(all);
  }

  function coverageText(months) {
    var rows = months.map(function (m) { return D.coverage.get(m); });
    if (!D.coverage.size || rows.some(function (r) { return !r || r.matched == null || r.total == null || !r.total; })) {
      return { short: "", long: "Coverage figures for this period are not available, so we can't say what share of complaints is matched to stations." };
    }
    var matched = d3.sum(rows, function (r) { return r.matched; }), total = d3.sum(rows, function (r) { return r.total; });
    var pct = Math.round(matched / total * 100);
    return {
      short: "Complaints matched to stations make up " + pct + "% of all Transit Police major felony complaints in this period. The rest could not be matched to a station.",
      long: fmtInt(matched) + " of " + fmtInt(total) + " Transit Police major felony complaints in this period (" + pct + "%) were matched to a station complex. Unmatched complaints are not shown on this page, and they are not counted as zero."
    };
  }

  // Map
  function renderMap(all) {
    var host = el("map"), width = Math.max(280, host.clientWidth), height = Math.round(width * 1.05);
    var pts = all.filter(function (st) { return st.s.lat != null && st.s.lon != null; });
    d3.select(host).selectAll("*").remove();
    var noLoc = all.length - pts.length;
    el("map-sub").textContent = (S.lines.size ? "Highlighted: stations served by the selected lines. " : "") +
      (el("heat").checked ? "Heat map of " + offensePhrase(false) + " in the period: the stronger the color, the more complaints nearby. Each dot is a station." :
        "Dot size shows " + offensePhrase(false) + " in the period.") + (noLoc ? " " + noLoc + " stations have no location and are not on the map." : "");
    if (!pts.length) return;
    var proj = d3.geoMercator().fitExtent([[12, 12], [width - 12, height - 12]], {
      type: "MultiPoint", coordinates: pts.map(function (st) { return [st.s.lon, st.s.lat]; })
    });
    var maxC = d3.max(pts, function (st) { return st.count; }) || 1;
    var r = d3.scaleSqrt().domain([0, maxC]).range([2, Math.max(9, width / 40)]);
    var svg = d3.select(host).append("svg").attr("viewBox", [0, 0, width, height])
      .attr("role", "img").attr("aria-label", "Map of " + pts.length + " station complexes. Use the station ranking table for exact values.");
    // Heat layer: kernel density of complaint counts, weighted by each station's count.
    // When lines are picked, only their stations feed it.
    var heatPts = pts.filter(function (st) { return st.count > 0 && (!S.lines.size || inSelection(st.s)); });
    var heatOn = el("heat").checked;
    if (heatOn && heatPts.length) {
      var dens = d3.contourDensity()
        .x(function (st) { return proj([st.s.lon, st.s.lat])[0]; })
        .y(function (st) { return proj([st.s.lon, st.s.lat])[1]; })
        .weight(function (st) { return st.count; })
        .size([width, height]).cellSize(2).bandwidth(Math.max(10, width / 28)).thresholds(10)(heatPts);
      var heatOpacity = d3.scaleLinear().domain([0, dens.length - 1]).range([0.12, 0.85]);
      svg.append("g").attr("class", "heat").attr("aria-hidden", "true").selectAll("path").data(dens).join("path")
        .attr("d", d3.geoPath()).attr("fill-opacity", function (d, i) { return heatOpacity(i); });
    }
    var order = pts.slice().sort(function (a, b) { return (inSelection(a.s) - inSelection(b.s)) || ((b.count || 0) - (a.count || 0)); });
    svg.append("g").selectAll("circle").data(order).join("circle")
      .attr("class", function (st) { return "stop" + (heatOn ? " heat-on" : "") + (inSelection(st.s) ? " on" : " off") + (st.count == null ? " unknown" : "") + (st.s.id === S.station ? " selected" : ""); })
      .attr("cx", function (st) { return proj([st.s.lon, st.s.lat])[0]; })
      .attr("cy", function (st) { return proj([st.s.lon, st.s.lat])[1]; })
      .attr("r", function (st) { return heatOn ? 2.5 : st.count == null ? 3.5 : r(st.count); })
      .on("pointerenter pointermove", function (ev, st) { showTip(stationTip(st), ev.clientX, ev.clientY); })
      .on("pointerleave", hideTip)
      .on("click", function (ev, st) { S.station = st.s.id; update(); });
    var selSt = pts.find(function (st) { return st.s.id === S.station; });
    if (selSt) {
      var p = proj([selSt.s.lon, selSt.s.lat]);
      svg.append("circle").attr("class", "ring").attr("cx", p[0]).attr("cy", p[1]).attr("r", (heatOn ? 2.5 : selSt.count == null ? 3.5 : r(selSt.count)) + 4);
    }
    host.onkeydown = function (e) {
      var list = cache.R.ranked; if (!list.length) return;
      var i = list.findIndex(function (st) { return st.s.id === S.station; });
      if (e.key === "ArrowRight" || e.key === "ArrowDown") i = Math.min(list.length - 1, i + 1);
      else if (e.key === "ArrowLeft" || e.key === "ArrowUp") i = Math.max(0, i - 1);
      else return;
      e.preventDefault(); S.station = list[i].s.id; update(); el("map").focus();
    };
  }
  function addRate(t, item) {
    t.push("Per million entries: " + (item.rate == null ? "not available" : fmtRate(item.rate)));
    if (item.unstable) t.push("Rate may fluctuate with fewer than " + fmtInt(UNSTABLE_ENTRIES) + " entries.");
  }

  function stationTip(st) {
    var t = [st.s.name + (st.s.borough ? ", " + st.s.borough : ""), "Lines: " + (st.s.routes.join(" ") || "unknown")];
    t.push("Complaints: " + (st.count == null ? "unknown" : fmtInt(st.count)));
    t.push("Total entries: " + (st.entries == null ? "not available" : fmtInt(st.entries)));
    addRate(t, st);
    if (st.change != null) t.push("Change from a year earlier: " + fmtSigned(st.change));
    if (st.rank) t.push("Rank " + st.rank + " of " + cache.R.ranked.length);
    return t;
  }

  // Horizontal ranked bars (shared by stations and lines)
  function bars(host, rows, opts) {
    var width = Math.max(280, host.clientWidth), narrow = width < 520;
    // On narrow screens the label sits above its bar so names stay readable.
    var labelW = narrow ? width - 40 : Math.min(230, Math.round(width * 0.42)), valueW = 64, rowH = narrow ? 42 : 26, gap = 6;
    var m = { top: 6, right: valueW, bottom: 6, left: narrow ? 34 : labelW };
    var labelY = narrow ? 11 : rowH / 2, barY = narrow ? 20 : gap / 2 + 2, barH = narrow ? 16 : rowH - gap - 4, valY = narrow ? 28 : rowH / 2;
    var height = m.top + m.bottom + rows.length * rowH;
    d3.select(host).selectAll("*").remove();
    if (!rows.length) { d3.select(host).append("p").attr("class", "fine").text("Nothing to rank for this selection."); return; }
    var vals = rows.map(function (d) { return d.gapRow ? 0 : opts.value(d); });
    var lo = Math.min(0, d3.min(vals)), hi = Math.max(0, d3.max(vals));
    if (lo === hi) hi = lo + 1;
    var x = d3.scaleLinear().domain([lo, hi]).range([m.left, width - m.right]);
    var svg = d3.select(host).append("svg").attr("viewBox", [0, 0, width, height]).attr("role", "img").attr("aria-label", opts.aria);
    var maxChars = Math.floor((labelW - 34) / 6.6);
    var g = svg.selectAll("g.row").data(rows).join("g").attr("class", function (d) { return "row" + (d.gapRow ? " gap" : "") + (opts.isSelected(d) ? " selected" : "") + (opts.isDim && opts.isDim(d) ? " dim" : ""); })
      .attr("transform", function (d, i) { return "translate(0," + (m.top + i * rowH) + ")"; });
    g.filter(function (d) { return d.gapRow; }).append("text").attr("class", "rank-label").attr("x", 8).attr("y", rowH / 2).attr("dy", "0.35em").text("⋯");
    var real = g.filter(function (d) { return !d.gapRow; });
    real.append("rect").attr("class", "hit").attr("x", 0).attr("y", 0).attr("width", width).attr("height", rowH);
    real.append("text").attr("class", "rank-num").attr("x", 4).attr("y", labelY).attr("dy", "0.35em").text(function (d) { return d.rank; });
    real.append("text").attr("class", "rank-label").attr("x", 34).attr("y", labelY).attr("dy", "0.35em")
      .text(function (d) { var n = opts.label(d); return n.length > maxChars ? n.slice(0, maxChars - 1) + "…" : n; })
      .append("title").text(opts.label);
    real.append("rect").attr("class", function (d) { return "bar" + (opts.unstable(d) ? " unstable" : ""); })
      .attr("x", function (d) { return Math.min(x(0), x(opts.value(d))); }).attr("y", barY)
      .attr("width", function (d) { return Math.max(1, Math.abs(x(opts.value(d)) - x(0))); }).attr("height", barH).attr("rx", 3);
    if (lo < 0) real.append("line").attr("class", "zero").attr("x1", x(0)).attr("x2", x(0)).attr("y1", barY - 2).attr("y2", barY + barH + 2);
    real.append("text").attr("class", "bar-value").attr("x", function (d) { return Math.max(x(0), x(opts.value(d))) + 6; }).attr("y", valY).attr("dy", "0.35em")
      .text(function (d) { return fmtValue(opts.value(d)) + (opts.unstable(d) ? "†" : ""); });
    real.on("pointerenter pointermove", function (ev, d) { showTip(opts.tip(d), ev.clientX, ev.clientY); })
      .on("pointerleave", hideTip)
      .on("click", function (ev, d) { opts.onClick(d); })
      .attr("tabindex", 0).attr("role", "button")
      .attr("aria-label", function (d) { return "Rank " + d.rank + ", " + opts.label(d) + ", " + fmtValue(opts.value(d)) + ". " + opts.tip(d).slice(1).join(". "); })
      .on("keydown", function (ev, d) { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); opts.onClick(d); } })
      .on("focus", function (ev, d) { tipAtNode(this, opts.tip(d)); }).on("blur", hideTip);
  }

  function renderStationRanking(R, eligible) {
    var list = R.ranked, rows = list.slice(0, TOP_N);
    var selIdx = list.findIndex(function (st) { return st.s.id === S.station; });
    if (selIdx >= TOP_N) rows = rows.concat([{ gapRow: true }], [list[selIdx]]);
    var orderTxt = S.order === "desc" ? "highest" : "lowest";
    var B = cache.B;
    el("rank-st-sub").textContent = METRICS[S.metric].label + ", " + orderTxt + " first. Showing " + Math.min(TOP_N, list.length) + " of " + list.length + " ranked stations" + (selIdx >= TOP_N ? ", plus the selected station" : "") + "." +
      (B ? (B.cutoff == null ? " Ridership isn't available for this period, so the busiest stations can't be picked."
        : " Busiest 75% by entries: " + B.eligible + " of " + B.known + " stations with ridership, each with at least " + fmtInt(B.cutoff) + " entries in the period" +
          (B.missing ? "; " + B.missing + " without full ridership are left out" : "") + ". This choice affects the station ranking only, not line totals.") : "");
    bars(el("rank-stations"), rows, {
      value: value, label: function (st) { return st.s.name + (st.s.routes.length ? " · " + st.s.routes.join(" ") : ""); },
      unstable: function (st) { return S.metric === "rate" && st.unstable; },
      isSelected: function (st) { return st.s && st.s.id === S.station; },
      tip: stationTip, onClick: function (st) { S.station = st.s.id; update(); },
      aria: "Bar chart ranking stations by " + METRICS[S.metric].short + ". The table below lists every station."
    });
    var shared = list.filter(function (st) { return st.s.routes.length > 1; }).length;
    el("rank-st-foot").textContent = [
      R.excluded ? R.excluded + " of " + eligible + " stations are not ranked because a figure is unknown." : "",
      "Tied values share a rank.",
      shared ? shared + " ranked stations are served by more than one line." : "",
      S.metric === "rate" ? "† Fewer than 1 million entries in the period, so the rate can swing a lot from a few complaints." : ""
    ].filter(Boolean).join(" ");
    var tb = d3.select("#table-stations tbody"); tb.selectAll("tr").remove();
    var tr = tb.selectAll("tr").data(list.concat(cache.sel.filter(function (st) { return value(st) == null; }))).join("tr")
      .classed("selected", function (st) { return st.s.id === S.station; });
    tr.append("td").text(function (st) { return value(st) == null ? "–" : st.rank; });
    tr.append("td").text(function (st) { return st.s.name; });
    tr.append("td").text(function (st) { return st.s.routes.join(" "); });
    tr.append("td").attr("class", "num").text(function (st) { return st.count == null ? "Unknown" : fmtInt(st.count); });
    tr.append("td").attr("class", "num").text(function (st) { return st.entries == null ? "Unknown" : fmtInt(st.entries); });
    tr.append("td").attr("class", "num").text(function (st) { return st.rate == null ? "–" : fmtRate(st.rate) + (st.unstable ? "†" : ""); });
    tr.append("td").attr("class", "num").text(function (st) { return st.change == null ? "–" : fmtSigned(st.change); });
  }

  // Ridership tiers: every station with full ridership and a known count for the period, split into five
  // equal-sized groups by entries. Systemwide, so line and busiest-75% choices don't change it.
  var TIER_MIN = 20;   // complaints a tier needs before its rate is shown
  var TIER_NAMES = ["Quietest fifth", "Second", "Middle", "Fourth", "Busiest fifth"];
  function tierStats(all) {
    var known = all.filter(function (st) { return st.entries > 0 && st.count != null; })
      .sort(function (a, b) { return a.entries - b.entries; });
    if (known.length < 25) return [];
    return TIER_NAMES.map(function (name, i) {
      var g = known.slice(Math.floor(i * known.length / 5), Math.floor((i + 1) * known.length / 5));
      var c = d3.sum(g, function (st) { return st.count; }), e = d3.sum(g, function (st) { return st.entries; });
      return { name: name, stations: g.length, count: c, entries: e, lo: g[0].entries, hi: g[g.length - 1].entries,
               rate: c >= TIER_MIN ? c * 1e6 / e : null };
    });
  }
  function renderTiers(all) {
    var T = tierStats(all), host = el("tiers");
    d3.select(host).selectAll("*").remove();
    var shown = T.filter(function (t) { return t.rate != null; });
    var first = T[0], last = T[T.length - 1];
    el("tiers-sub").textContent = !T.length ? "Ridership isn't available for this period." :
      first.rate != null && last.rate != null
        ? offensePhrase(true) + " per million entries: " + fmtRate(first.rate) + " at the quietest fifth of stations and " + fmtRate(last.rate) + " at the busiest fifth."
        : offensePhrase(true) + " per million entries, by how busy the station is.";
    el("tiers-foot").textContent = T.length ? "Each group has about " + fmtInt(T[0].stations) + " of the " + fmtInt(d3.sum(T, function (t) { return t.stations; })) +
      " stations with full ridership for the period, ranked by entries. It covers all lines, whatever lines you picked above." +
      (shown.length < T.length ? " A group with fewer than " + TIER_MIN + " complaints shows no rate." : "") : "";
    var tb = d3.select("#table-tiers tbody"); tb.selectAll("tr").remove();
    var tr = tb.selectAll("tr").data(T).join("tr");
    tr.append("td").text(function (t) { return t.name; });
    tr.append("td").attr("class", "num").text(function (t) { return fmtInt(t.lo) + " to " + fmtInt(t.hi); });
    tr.append("td").attr("class", "num").text(function (t) { return fmtInt(t.count); });
    tr.append("td").attr("class", "num").text(function (t) { return t.rate == null ? "–" : fmtRate(t.rate); });
    if (!T.length) return;
    var width = Math.max(280, host.clientWidth), height = 230, m = { top: 22, right: 6, bottom: 40, left: 6 };
    var x = d3.scaleBand().domain(T.map(function (t) { return t.name; })).range([m.left, width - m.right]).paddingInner(0.28).paddingOuter(0.1);
    var y = d3.scaleLinear().domain([0, d3.max(shown, function (t) { return t.rate; }) || 1]).range([height - m.bottom, m.top]);
    var svg = d3.select(host).append("svg").attr("viewBox", [0, 0, width, height]).attr("role", "img")
      .attr("aria-label", "Bar chart of " + offensePhrase(false) + " per million entries for five groups of stations, quietest to busiest: " +
        T.map(function (t) { return t.name + " " + (t.rate == null ? "not shown" : fmtRate(t.rate)); }).join(", ") + ".");
    svg.append("line").attr("class", "axis-line").attr("x1", m.left).attr("x2", width - m.right).attr("y1", y(0)).attr("y2", y(0));
    var g = svg.selectAll("g.tier").data(T).join("g").attr("class", "tier");
    g.filter(function (t) { return t.rate != null; }).append("path").attr("class", "bar-mark")
      .attr("d", function (t) {
        var x0 = x(t.name), w = x.bandwidth(), y0 = y(0), y1 = y(t.rate), r = Math.min(4, w / 2, y0 - y1);
        return "M" + x0 + "," + y0 + "V" + (y1 + r) + "Q" + x0 + "," + y1 + " " + (x0 + r) + "," + y1 + "H" + (x0 + w - r) + "Q" + (x0 + w) + "," + y1 + " " + (x0 + w) + "," + (y1 + r) + "V" + y0 + "Z";
      });
    g.append("text").attr("class", "bar-value").attr("text-anchor", "middle")
      .attr("x", function (t) { return x(t.name) + x.bandwidth() / 2; })
      .attr("y", function (t) { return (t.rate == null ? y(0) : y(t.rate)) - 6; })
      .text(function (t) { return t.rate == null ? "too few" : fmtRate(t.rate); });
    var lab = g.append("text").attr("class", "tick-label").attr("text-anchor", "middle").attr("x", function (t) { return x(t.name) + x.bandwidth() / 2; });
    lab.append("tspan").attr("y", height - m.bottom + 16).text(function (t, i) { return i === 0 ? "Quietest" : i === 4 ? "Busiest" : ""; });
    lab.append("tspan").attr("x", function (t) { return x(t.name) + x.bandwidth() / 2; }).attr("y", height - m.bottom + 32)
      .text(function (t, i) { return i === 0 || i === 4 ? "fifth" : t.name; });
    g.append("rect").attr("class", "hit").attr("x", function (t) { return x(t.name); }).attr("width", x.bandwidth()).attr("y", m.top).attr("height", height - m.top - m.bottom)
      .attr("fill", "transparent")
      .on("pointerenter pointermove", function (ev, t) { showTip(tierTip(t), ev.clientX, ev.clientY); }).on("pointerleave", hideTip);
  }
  function tierTip(t) {
    return [t.name + " of stations", fmtInt(t.stations) + " stations, " + fmtInt(t.lo) + " to " + fmtInt(t.hi) + " entries each",
      "Complaints: " + fmtInt(t.count), "Entries: " + fmtInt(t.entries),
      "Per million entries: " + (t.rate == null ? "not shown (fewer than " + TIER_MIN + " complaints)" : fmtRate(t.rate))];
  }

  function renderLineRanking(LR) {
    el("rank-ln-sub").textContent = METRICS[S.metric].label + " at stations each line serves, " + (S.order === "desc" ? "highest" : "lowest") + " first. Select a bar to filter by that line.";
    bars(el("rank-lines"), LR.ranked, {
      value: value, label: function (l) { return "Line " + l.name; },
      unstable: function (l) { return S.metric === "rate" && l.unstable; },
      isSelected: function (l) { return S.lines.has(l.name); },
      isDim: function (l) { return S.lines.size > 0 && !S.lines.has(l.name); },
      tip: function (l) {
        var t = ["Line " + l.name, l.members + " stations served", "Complaints: " + (l.count == null ? "unknown" : fmtInt(l.count))];
        if (l.rateCoverage && l.rateCoverage < l.members) {
          t.push("Rate uses " + l.rateCoverage + " of " + l.members + " stations");
          t.push(fmtInt(l.rateCount) + " complaints / " + fmtInt(l.entries) + " entries");
        } else {
          t.push("Total entries: " + (l.rateCoverage ? fmtInt(l.entries) : "not available"));
        }
        addRate(t, l);
        if (l.change != null) t.push("Change from a year earlier: " + fmtSigned(l.change));
        return t;
      },
      onClick: function (l) { toggleLine(l.name); },
      aria: "Bar chart ranking lines by " + METRICS[S.metric].short + " at the stations they serve. The table below lists every line."
    });
    var overlap = "";
    if (S.lines.size > 1) {
      var both = cache.sel.filter(function (st) { return st.s.routes.filter(function (r) { return S.lines.has(r); }).length > 1; }).length;
      overlap = !both ? "None of the selected stations is served by more than one selected line." : both + " of the " + cache.sel.length + " selected stations are served by more than one selected line. They are counted once in the station view, but appear under each line here.";
    }
    el("rank-ln-foot").textContent = [
      LR.excluded ? LR.excluded + " lines are not ranked because a station they serve has an unknown figure." : "",
      "Lines share stations, so line totals overlap and should not be added together.", overlap,
      S.metric === "rate" ? "† Fewer than 1 million entries in the period." : ""
    ].filter(Boolean).join(" ");
    var tb = d3.select("#table-lines tbody"); tb.selectAll("tr").remove();
    var tr = tb.selectAll("tr").data(LR.ranked.concat(cache.lines.filter(function (l) { return value(l) == null; }))).join("tr");
    tr.append("td").text(function (l) { return value(l) == null ? "–" : l.rank; });
    tr.append("td").text(function (l) { return l.name; });
    tr.append("td").attr("class", "num").text(function (l) { return l.members; });
    tr.append("td").attr("class", "num").text(function (l) { return l.count == null ? "Unknown" : fmtInt(l.count); });
    tr.append("td").attr("class", "num").text(function (l) { return l.rate == null ? "–" : fmtRate(l.rate) + (l.unstable ? "†" : ""); });
    tr.append("td").attr("class", "num").text(function (l) { return l.change == null ? "–" : fmtSigned(l.change); });
  }

  // Selected station
  function renderStation(all) {
    var st = all.find(function (x) { return x.s.id === S.station; });
    el("station-empty").hidden = !!st; el("station-detail").hidden = !st;
    if (!st) return;
    el("st-name").textContent = st.s.name + (st.s.borough ? ", " + st.s.borough : "");
    el("st-routes").textContent = (st.s.routes.length > 1 ? "Shared station, served by lines " : "Served by line ") + (st.s.routes.join(", ") || "unknown") +
      (inSelection(st.s) ? "" : ". Not served by the selected lines, so it isn't ranked in the current view.") +
      (inSelection(st.s) && !inScope(st) ? ". Not among the busiest 75% of stations by entries, so it isn't ranked in the current view." : "");
    var inRank = cache.R.ranked.indexOf(st) >= 0;
    var tiles = [
      ["Complaints", st.count == null ? "Unknown" : fmtInt(st.count)],
      ["Entries", st.entries == null ? "Unknown" : fmtInt(st.entries)],
      ["Per million entries", st.rate == null ? "Not available" : fmtRate(st.rate) + (st.unstable ? "†" : "")],
      ["Change from a year earlier", st.change == null ? "Unknown" : fmtSigned(st.change)],
      ["Rank by " + METRICS[S.metric].short, inRank ? st.rank + " of " + cache.R.ranked.length : "Not ranked"]
    ];
    var box = el("st-tiles"); box.textContent = "";
    tiles.forEach(function (t) {
      var d = document.createElement("div"); d.className = "mini";
      var a = document.createElement("span"); a.textContent = t[0]; var b = document.createElement("strong"); b.textContent = t[1];
      d.appendChild(a); d.appendChild(b); box.appendChild(d);
    });
    renderTrend(st);
  }

  function renderTrend(st) {
    var n = Math.max(12, S.period), cur = periodMonths(n, 0), prev = periodMonths(n, 12);
    var get = function (m) { var v = D.complaints.get(S.offense + "|" + st.s.id + "|" + m); return v === undefined ? null : v; };
    var a = cur.map(function (m, i) { return { i: i, m: m, v: get(m) }; });
    var b = prev.map(function (m, i) { return { i: i, m: m, v: get(m) }; });
    var host = el("st-trend"), width = Math.max(260, host.clientWidth), height = 190;
    var mg = { top: 14, right: 76, bottom: 24, left: 34 };
    d3.select(host).selectAll("*").remove();
    var all = a.concat(b).filter(function (d) { return d.v != null; });
    var missing = a.filter(function (d) { return d.v == null; }).length;
    el("st-trend-cap").textContent = offensePhrase(true) + " per month, " + fmtMonthShort(parseMonth(cur[0])) + " to " + fmtMonthShort(parseMonth(cur[cur.length - 1])) +
      ", with the same months a year earlier in gray." + (missing ? " Gaps are months with unknown figures, not zeros." : "");
    if (!all.length) { d3.select(host).append("p").attr("class", "fine").text("No known monthly figures for this station."); return; }
    var x = d3.scaleLinear().domain([0, n - 1]).range([mg.left, width - mg.right]);
    var y = d3.scaleLinear().domain([0, Math.max(4, d3.max(all, function (d) { return d.v; }))]).nice(4).range([height - mg.bottom, mg.top]);
    var yt = y.ticks(4).filter(Number.isInteger);
    var svg = d3.select(host).append("svg").attr("viewBox", [0, 0, width, height]).attr("role", "img")
      .attr("aria-label", "Monthly complaints at " + st.s.name + ". Latest " + n + " months: " + a.map(function (d) { return d.v == null ? "unknown" : d.v; }).join(", ") + ".");
    svg.append("g").attr("class", "grid").attr("transform", "translate(" + mg.left + ",0)").call(d3.axisLeft(y).tickValues(yt).tickSize(-(width - mg.left - mg.right)).tickFormat(""));
    svg.append("g").attr("class", "axis").attr("transform", "translate(" + mg.left + ",0)").call(d3.axisLeft(y).tickValues(yt).tickSize(0).tickPadding(6).tickFormat(d3.format("d"))).call(function (g) { g.select(".domain").remove(); });
    var step = width < 420 ? 3 : 2;
    svg.append("g").attr("class", "axis").attr("transform", "translate(0," + (height - mg.bottom) + ")")
      .call(d3.axisBottom(x).tickValues(d3.range(0, n, step)).tickSizeOuter(0).tickFormat(function (i) { return d3.utcFormat("%b")(parseMonth(cur[i])); }));
    var line = d3.line().defined(function (d) { return d.v != null; }).x(function (d) { return x(d.i); }).y(function (d) { return y(d.v); });
    svg.append("path").datum(b).attr("class", "line prior").attr("d", line);
    svg.append("path").datum(a).attr("class", "line").attr("d", line);
    svg.selectAll("circle.solo").data(a.filter(function (d, i) { return d.v != null && (i === 0 || a[i - 1].v == null) && (i === a.length - 1 || a[i + 1].v == null); }))
      .join("circle").attr("class", "dot").attr("r", 3).attr("cx", function (d) { return x(d.i); }).attr("cy", function (d) { return y(d.v); });
    function endLabel(series, cls, text) {
      var last = series.filter(function (d) { return d.v != null; }).pop(); if (!last) return null;
      return { x: x(last.i) + 6, y: y(last.v), cls: cls, text: text };
    }
    var labs = [endLabel(a, "end-label", "Latest"), endLabel(b, "end-label prior-label", "Year earlier")].filter(Boolean);
    if (labs.length === 2 && Math.abs(labs[0].y - labs[1].y) < 13) { var up = labs[0].y <= labs[1].y ? 0 : 1; labs[up].y -= 7; labs[1 - up].y += 7; }
    svg.selectAll("text.lab").data(labs).join("text").attr("class", function (d) { return d.cls; })
      .attr("x", function (d) { return d.x; }).attr("y", function (d) { return d.y; }).attr("dy", "0.35em").text(function (d) { return d.text; });
    var cross = svg.append("line").attr("class", "crosshair").attr("y1", mg.top).attr("y2", height - mg.bottom).style("display", "none");
    svg.append("rect").attr("x", mg.left).attr("width", width - mg.left - mg.right).attr("height", height).attr("fill", "transparent")
      .on("pointermove pointerdown", function (ev) {
        var i = Math.max(0, Math.min(n - 1, Math.round(x.invert(d3.pointer(ev, svg.node())[0]))));
        cross.attr("x1", x(i)).attr("x2", x(i)).style("display", null);
        showTip([fmtMonth(parseMonth(cur[i])) + ": " + (a[i].v == null ? "unknown" : fmtInt(a[i].v)),
          fmtMonth(parseMonth(prev[i])) + ": " + (b[i].v == null ? "unknown" : fmtInt(b[i].v))], ev.clientX, ev.clientY);
      })
      .on("pointerleave", function () { cross.style("display", "none"); hideTip(); });
  }

  // ---------- Load ----------
  function unavailable(msg) {
    el("app").hidden = true;
    var u = el("unavailable"); u.hidden = false; u.textContent = msg;
    el("lead").textContent = "Station-level data isn't available yet.";
  }

  readHash();
  Promise.all([d3.csv("stations.csv"), d3.csv("station_complaints.csv"), d3.csv("station_entries.csv").catch(function () { return []; }),
    d3.csv("station_coverage.csv").catch(function () { return []; })])
    .then(function (r) {
      parseAll(r[0], r[1], r[2], r[3]);
      if (S.station && !D.stations.has(S.station)) S.station = null;
      Array.from(S.lines).forEach(function (l) { if (D.routes.indexOf(l) < 0) S.lines.delete(l); });
      el("app").hidden = false;
      buildControls(); update();
      var pending;
      addEventListener("resize", function () { cancelAnimationFrame(pending); pending = requestAnimationFrame(update); });
    })
    .catch(function (err) {
      console.error(err);
      unavailable("Station-level figures aren't available right now. Station matching is still being checked, and this page will fill in once verified data is published. The system-wide figures on the home page are not affected.");
    });
})();
