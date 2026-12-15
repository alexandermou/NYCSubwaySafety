/* NYC Subway Safety: complaints by hour, weekday and calendar month (issue #24).
   Aggregate files from the data job: time_patterns.csv (offense,weekday,hour,complaints),
   month_patterns.csv (offense,year,month,complaints), patterns_meta.json, and optional
   entries_patterns.csv (weekday,hour,entries = SUM of entries in that slot over the period) and
   month_entries.csv (year,month,entries). Without ridership files the page shows counts only. */
(function () {
  "use strict";

  var fmtInt = d3.format(",");
  var fmtRate = d3.format(",.1f");
  var DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
  var MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  var OFFENSES = {
    major_felony: "Major felonies (all seven)",
    robbery: "Robbery",
    felony_assault: "Felony assault",
    grand_larceny: "Grand larceny",
    rape: "Rape",
    murder: "Murder",
    burglary: "Burglary",
    grand_larceny_auto: "Grand larceny of a motor vehicle",
    theft_of_services: "Theft of services (mostly fare evasion)"
  };
  var GRID_MIN = 500;     // pooled complaints needed to draw the hour × weekday grid
  var RATE_MIN = 20;      // complaints a cell needs before a rate is shown
  var LEAD_MIN = 100;     // below this, the lead names no peak hour or day
  var el = function (id) { return document.getElementById(id); };
  var state = { offense: "major_felony", measure: "count", line: "", station: "", busy: false };
  var BUSIEST_SHARE = 0.75; // same rule as the station explorer
  var STATION_OFFENSES = ["major_felony", "robbery", "felony_assault", "grand_larceny", "burglary", "grand_larceny_auto"];

  function hourLabel(h, short) {
    var ap = h < 12 ? (short ? "a" : " AM") : (short ? "p" : " PM");
    return (h % 12 === 0 ? 12 : h % 12) + ap;
  }
  function hourRange(h) { return hourLabel(h) + " to " + hourLabel((h + 1) % 24); }
  function int(v, what) {
    if (!/^\d+$/.test(String(v).trim())) throw new Error("Bad " + what + ": " + v);
    return +v;
  }

  // ---------- Parse ----------
  function parseTime(rows) {
    var by = {};
    rows.forEach(function (r) {
      var o = String(r.offense).trim();
      if (!OFFENSES[o]) throw new Error("Unknown offense: " + o);
      var d = int(r.weekday, "weekday"), h = int(r.hour, "hour");
      if (d < 1 || d > 7 || h > 23) throw new Error("Bad slot " + d + "/" + h);
      var g = by[o] || (by[o] = []);
      var k = (d - 1) * 24 + h;
      if (g[k] != null) throw new Error("Duplicate slot " + o + " " + d + "/" + h);
      g[k] = int(r.complaints, "complaints");
    });
    Object.keys(by).forEach(function (o) {
      for (var k = 0; k < 168; k++) if (by[o][k] == null) throw new Error("Missing slot for " + o);
    });
    if (!by.major_felony) throw new Error("time_patterns.csv has no major_felony rows");
    return by;
  }
  function parseMonth(rows) {
    var by = {};
    rows.forEach(function (r) {
      var o = String(r.offense).trim();
      if (!OFFENSES[o]) throw new Error("Unknown offense: " + o);
      var y = int(r.year, "year"), m = int(r.month, "month");
      if (m < 1 || m > 12) throw new Error("Bad month " + m);
      var g = by[o] || (by[o] = []);
      if (g.some(function (x) { return x.y === y && x.m === m; })) throw new Error("Duplicate month " + o + " " + y + "-" + m);
      g.push({ y: y, m: m, n: int(r.complaints, "complaints") });
    });
    Object.keys(by).forEach(function (o) { by[o].sort(function (a, b) { return a.y - b.y || a.m - b.m; }); });
    return by;
  }
  // Station files (optional): stations.csv, station_patterns.csv, station_month_patterns.csv.
  function parseStations(st, tp, mp) {
    var stationById = new Map(), lines = new Set();
    st.forEach(function (r) {
      var routes = String(r.routes || "").trim().split(/\s+/).filter(Boolean);
      routes.forEach(function (l) { lines.add(l); });
      stationById.set(String(r.complex_id), { id: String(r.complex_id), name: String(r.name), routes: routes });
    });
    var stTime = tp.map(function (r) {
      var d = int(r.weekday, "weekday"), h = int(r.hour, "hour");
      if (d < 1 || d > 7 || h > 23) throw new Error("Bad station slot");
      return { id: String(r.complex_id), o: String(r.offense), k: (d - 1) * 24 + h, n: int(r.complaints, "complaints") };
    });
    var stMonth = mp.map(function (r) {
      return { id: String(r.complex_id), o: String(r.offense), y: int(r.year, "year"), m: int(r.month, "month"), n: int(r.complaints, "complaints") };
    });
    var stationList = Array.from(stationById.values()).sort(function (a, b) { return a.name.localeCompare(b.name, "en", { numeric: true }); });
    return { stationById: stationById, stationList: stationList, lines: Array.from(lines).sort(lineOrder), stTime: stTime, stMonth: stMonth };
  }
  function parseEntries(rows) {
    var e = [];
    rows.forEach(function (r) {
      var d = int(r.weekday, "weekday"), h = int(r.hour, "hour");
      e[(d - 1) * 24 + h] = int(r.entries, "entries");
    });
    for (var k = 0; k < 168; k++) if (!e[k]) throw new Error("Missing entries slot");
    return e;
  }

  function parseMonthEntries(rows) {
    var by = {};
    rows.forEach(function (r) {
      var y = int(r.year, "year"), m = int(r.month, "month");
      if (m < 1 || m > 12) throw new Error("Bad month " + m);
      by[y + "-" + m] = int(r.entries, "entries");
    });
    return by;
  }

  // ---------- Measures ----------
  function cells() {
    var c = V.time[state.offense];
    return c.map(function (n, k) {
      var d = Math.floor(k / 24), h = k % 24;
      var rate = V.entries && n >= RATE_MIN ? n / V.entries[k] * 1e6 : null;
      return { k: k, day: d, hour: h, n: n, rate: rate };
    });
  }
  function rollup(list, key, entriesFor) {
    return d3.range(key === "hour" ? 24 : 7).map(function (i) {
      var sub = list.filter(function (c) { return c[key] === i; });
      var n = d3.sum(sub, function (c) { return c.n; });
      var ent = V.entries ? d3.sum(sub, function (c) { return V.entries[c.k]; }) : null;
      return { i: i, n: n, rate: ent && n >= RATE_MIN ? n / ent * 1e6 : null };
    });
  }
  function value(d) { return state.measure === "rate" ? d.rate : d.n; }
  function fmtValue(d) {
    if (state.measure === "rate") return d.rate == null ? "too few to rate" : fmtRate(d.rate) + " per million entries";
    return fmtInt(d.n) + (d.n === 1 ? " complaint" : " complaints");
  }

  // ---------- Tooltip ----------
  var tooltip = el("tooltip");
  function tip(title, lines, x, y) {
    tooltip.innerHTML = "";
    var s = document.createElement("strong"); s.textContent = title; tooltip.appendChild(s);
    lines.forEach(function (t) { var dv = document.createElement("div"); dv.textContent = t; tooltip.appendChild(dv); });
    tooltip.hidden = false;
    var w = tooltip.offsetWidth, h = tooltip.offsetHeight;
    tooltip.style.left = Math.min(Math.max(8, x + 12), window.innerWidth - w - 8) + "px";
    tooltip.style.top = (y - h - 12 < 8 ? y + 16 : y - h - 12) + "px";
  }
  function untip() { tooltip.hidden = true; }

  // ---------- Heatmap ----------
  function seqRange() {
    var dark = !document.documentElement.classList.contains("force-light") && window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
    return dark ? ["#1b3a5c", "#b6d5f8"] : ["#e3effd", "#0e3d7e"]; // low recedes toward the surface
  }
  function drawGrid(list) {
    var host = el("grid-plot");
    var width = Math.max(300, host.clientWidth);
    var narrow = width < 560;
    var m = { top: 20, right: 6, bottom: 6, left: narrow ? 34 : 84 };
    var cw = (width - m.left - m.right) / 24;
    var ch = Math.max(18, Math.min(30, cw * 1.1));
    var height = m.top + ch * 7 + m.bottom;
    var vals = list.map(value).filter(function (v) { return v != null; });
    var color = d3.scaleSequential(d3.interpolateRgb.apply(null, seqRange())).domain([0, d3.max(vals) || 1]);

    d3.select(host).selectAll("*").remove();
    var svg = d3.select(host).append("svg").attr("viewBox", [0, 0, width, height])
      .attr("width", width).attr("height", height).attr("role", "img").attr("aria-labelledby", "grid-caption");
    svg.append("g").selectAll("text").data(DAYS).join("text").attr("class", "axis-text")
      .attr("x", m.left - 6).attr("y", function (d, i) { return m.top + ch * i + ch / 2; })
      .attr("dy", "0.35em").attr("text-anchor", "end")
      .text(function (d) { return narrow ? d.slice(0, 3) : d; });
    svg.append("g").selectAll("text").data(d3.range(0, 24, narrow ? 6 : 3)).join("text").attr("class", "axis-text")
      .attr("x", function (h) { return m.left + cw * h; }).attr("y", m.top - 6)
      .text(function (h) { return hourLabel(h, true); });
    var cell = svg.append("g").selectAll("rect").data(list).join("rect").attr("class", "cell")
      .attr("x", function (c) { return m.left + cw * c.hour + 1; })
      .attr("y", function (c) { return m.top + ch * c.day + 1; })
      .attr("width", Math.max(1, cw - 2)).attr("height", ch - 2).attr("rx", 2)
      .attr("fill", function (c) { var v = value(c); return v == null ? "none" : color(v); })
      .classed("norate", function (c) { return value(c) == null; });
    var ring = svg.append("rect").attr("class", "ring").attr("width", cw).attr("height", ch).attr("rx", 3).style("display", "none");
    var active = list.reduce(function (a, c) { return (value(c) || 0) > (value(a) || 0) ? c : a; }, list[0]).k;
    function show(k, x, y) {
      active = k; var c = list[k];
      ring.style("display", null).attr("x", m.left + cw * c.hour).attr("y", m.top + ch * c.day);
      if (x == null) { var b = host.getBoundingClientRect(); x = b.left + m.left + cw * (c.hour + 1); y = b.top + m.top + ch * c.day; }
      var lines = [fmtValue(c)];
      if (state.measure === "rate" && c.rate != null) lines.push(fmtInt(c.n) + " complaints");
      tip(DAYS[c.day] + ", " + hourRange(c.hour), lines, x, y);
    }
    function hide() { ring.style("display", "none"); untip(); }
    cell.on("pointermove pointerdown", function (ev, c) { show(c.k, ev.clientX, ev.clientY); }).on("pointerleave", hide);
    host.onkeydown = function (e) {
      var c = list[active], d = c.day, h = c.hour;
      if (e.key === "Escape") { hide(); return; }
      var mv = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] }[e.key];
      if (e.key === "Home") mv = [0, -h]; if (e.key === "End") mv = [0, 23 - h];
      if (!mv) return;
      e.preventDefault();
      d = Math.max(0, Math.min(6, d + mv[0])); h = Math.max(0, Math.min(23, h + mv[1]));
      show(d * 24 + h);
    };
    host.onfocus = function () { show(active); };
    host.onblur = hide;

    // Legend: gradient from 0 to max, text in text tokens.
    var lg = d3.select("#grid-legend"); lg.selectAll("*").remove();
    var max = d3.max(vals) || 0;
    lg.append("span").text(state.measure === "rate" ? "0" : "0");
    lg.append("span").attr("class", "ramp").style("background", "linear-gradient(90deg," + seqRange().join(",") + ")");
    lg.append("span").text((state.measure === "rate" ? fmtRate(max) + " per million entries" : fmtInt(max) + " complaints"));
    if (state.measure === "rate") lg.append("span").attr("class", "norate-key").text("Outlined: fewer than " + RATE_MIN + " complaints, no rate");
  }

  // ---------- Bars ----------
  function drawBars(hostId, rows, labelFn, titleFn) {
    var host = el(hostId);
    var width = Math.max(260, host.clientWidth);
    var height = 200, m = { top: 18, right: 6, bottom: 24, left: 44 };
    var x = d3.scaleBand().domain(rows.map(function (r) { return r.i; })).range([m.left, width - m.right]).padding(rows.length > 12 ? 0.15 : 0.3);
    var vmax = d3.max(rows, function (r) { return value(r) || 0; }) || 1;
    var y = d3.scaleLinear().domain([0, vmax]).nice().range([height - m.bottom, m.top]);
    d3.select(host).selectAll("*").remove();
    var svg = d3.select(host).append("svg").attr("viewBox", [0, 0, width, height]).attr("width", width).attr("height", height)
      .attr("role", "img").attr("aria-label", host.closest("section").querySelector("h2").textContent + ". Table view below.");
    svg.append("g").attr("class", "grid").attr("transform", "translate(" + m.left + ",0)")
      .call(d3.axisLeft(y).ticks(4).tickSize(-(width - m.left - m.right)).tickFormat(""))
      .call(function (g) { g.select(".domain").remove(); });
    svg.append("g").attr("class", "axis").attr("transform", "translate(" + m.left + ",0)")
      .call(d3.axisLeft(y).ticks(4).tickFormat(d3.format(vmax >= 1000 ? "~s" : "~g")).tickSize(0).tickPadding(6))
      .call(function (g) { g.select(".domain").remove(); });
    var step = Math.ceil(rows.length / Math.max(4, Math.floor((width - m.left) / 44)));
    svg.append("g").attr("class", "axis").attr("transform", "translate(0," + (height - m.bottom) + ")")
      .call(d3.axisBottom(x).tickSize(0).tickPadding(7).tickFormat(function (i, n) { return n % step === 0 ? labelFn(i, true) : ""; }))
      .call(function (g) { g.select(".domain").remove(); });
    svg.append("g").selectAll("path").data(rows).join("path").attr("class", "bar-mark")
      .attr("d", function (r) {
        var v = value(r); if (v == null || v <= 0) return null;
        var x0 = x(r.i), w = x.bandwidth(), y0 = y(0), y1 = y(v), rr = Math.min(4, w / 2, y0 - y1);
        return "M" + x0 + "," + y0 + "V" + (y1 + rr) + "Q" + x0 + "," + y1 + " " + (x0 + rr) + "," + y1 +
          "H" + (x0 + w - rr) + "Q" + (x0 + w) + "," + y1 + " " + (x0 + w) + "," + (y1 + rr) + "V" + y0 + "Z";
      });
    svg.append("line").attr("class", "zero").attr("x1", m.left).attr("x2", width - m.right).attr("y1", y(0)).attr("y2", y(0));
    var focus = svg.append("rect").attr("class", "bar-focus").style("display", "none");
    var active = rows.reduce(function (a, r) { return (value(r) || 0) > (value(a) || 0) ? r : a; }, rows[0]).i;
    function show(i, cx, cy) {
      active = i; var r = rows[i], v = value(r) || 0, top = y(v);
      focus.style("display", null).attr("x", x(r.i) - 2).attr("width", x.bandwidth() + 4).attr("y", top - 2).attr("height", y(0) - top + 2);
      if (cx == null) { var b = host.getBoundingClientRect(); cx = b.left + x(r.i) + x.bandwidth(); cy = b.top + top; }
      tip(titleFn(r), [r.label || fmtValue(r)], cx, cy);
    }
    function hide() { focus.style("display", "none"); untip(); }
    svg.append("g").selectAll("rect").data(rows).join("rect").attr("fill", "transparent")
      .attr("x", function (r) { return x(r.i) - x.step() * x.padding() / 2; }).attr("width", x.step())
      .attr("y", m.top).attr("height", height - m.top - m.bottom)
      .on("pointermove pointerdown", function (ev, r) { show(r.i, ev.clientX, ev.clientY); }).on("pointerleave", hide);
    host.onkeydown = function (e) {
      if (e.key === "Escape") { hide(); return; }
      var i = { ArrowLeft: active - 1, ArrowRight: active + 1, Home: 0, End: rows.length - 1 }[e.key];
      if (i == null) return; e.preventDefault(); show(Math.max(0, Math.min(rows.length - 1, i)));
    };
    host.onfocus = function () { show(active); };
    host.onblur = hide;
  }

  // ---------- Tables ----------
  function fillSimple(id, rows, labelFn) {
    var tb = d3.select("#" + id + " tbody"); tb.selectAll("tr").remove();
    var tr = tb.selectAll("tr").data(rows).join("tr");
    tr.append("th").attr("scope", "row").text(function (r) { return labelFn(r.i); });
    tr.append("td").attr("class", "num").text(function (r) {
      var v = value(r); return v == null ? "—" : state.measure === "rate" ? fmtRate(v) : fmtInt(v);
    });
  }
  function fillGridTable(list) {
    var t = d3.select("#grid-table");
    t.select("thead").html("");
    var hr = t.select("thead").append("tr");
    hr.append("th").attr("scope", "col").text("Hour starting");
    DAYS.forEach(function (d) { hr.append("th").attr("scope", "col").attr("class", "num").text(d.slice(0, 3)); });
    var tb = t.select("tbody"); tb.selectAll("tr").remove();
    d3.range(24).forEach(function (h) {
      var tr = tb.append("tr");
      tr.append("th").attr("scope", "row").text(hourLabel(h));
      d3.range(7).forEach(function (d) {
        var v = value(list[d * 24 + h]);
        tr.append("td").attr("class", "num").text(v == null ? "—" : state.measure === "rate" ? fmtRate(v) : fmtInt(v));
      });
    });
  }
  function monthName(r, short) { return short ? MONTHS[r.m - 1].slice(0, 3) : MONTHS[r.m - 1] + " " + r.y; }
  function fillMonthTable(rows, withRate) {
    var t = d3.select("#month-table");
    t.select("thead").html("");
    var hr = t.select("thead").append("tr");
    hr.append("th").attr("scope", "col").text("Month");
    hr.append("th").attr("scope", "col").attr("class", "num").text("Complaints");
    if (withRate) hr.append("th").attr("scope", "col").attr("class", "num").text("Per million entries");
    var tb = t.select("tbody"); tb.selectAll("tr").remove();
    rows.forEach(function (r) {
      var tr = tb.append("tr");
      tr.append("th").attr("scope", "row").text(monthName(r));
      tr.append("td").attr("class", "num").text(fmtInt(r.n));
      if (withRate) tr.append("td").attr("class", "num").text(r.rate == null ? "—" : fmtRate(r.rate));
    });
  }

  // ---------- Render ----------
  var D, V;
  // The data for the selected line or station, or the whole system. Station and line figures are
  // counts only: hourly ridership by station isn't published here, and a station's counts are too
  // small for steady hourly rates.
  // Busiest 75% applies only to per million entries, as in the explorer (Alex, 2026-12-15).
  function busyOn() { return !!(state.busy && D.busy && state.measure === "rate"); }
  function inBusy(s) { return !busyOn() || D.busy.ids.has(s.id); }
  function scopeIds() {
    if (state.station) return [state.station];
    if (state.line) return D.stationList.filter(function (s) { return s.routes.indexOf(state.line) >= 0 && inBusy(s); }).map(function (s) { return s.id; });
    if (busyOn()) return Array.from(D.busy.ids);
    return null;
  }
  function scopeName() {
    if (state.station) { var s = D.stationById.get(state.station); return s.name + " (" + s.routes.join(" ") + ")"; }
    if (state.line) return (busyOn() ? "the busiest stations on the " : "stations on the ") + state.line + " line";
    if (busyOn()) return "the busiest 75% of stations (" + fmtInt(D.busy.ids.size) + ")";
    return "";
  }
  // Busiest 75% by subway entries over the same 12 months, as in the explorer: stations with
  // entries in every month, sorted, keeping the top 75% and any ties at the cutoff.
  function busiest(entryRows) {
    if (!D.meta.start || !D.meta.end) return null;
    var s = D.meta.start.slice(0, 7), e = D.meta.end.slice(0, 7);
    var tot = new Map(), cnt = new Map(), months = new Set();
    entryRows.forEach(function (r) {
      var m = String(r.month).slice(0, 7), v = String(r.entries || "").trim();
      if (m < s || m > e || v === "") return;
      months.add(m);
      var id = String(r.complex_id);
      tot.set(id, (tot.get(id) || 0) + (+v)); cnt.set(id, (cnt.get(id) || 0) + 1);
    });
    var known = Array.from(tot.keys()).filter(function (id) { return cnt.get(id) === months.size && D.stationById.has(id); })
      .map(function (id) { return { id: id, e: tot.get(id) }; }).sort(function (a, b) { return b.e - a.e; });
    if (!known.length) return null;
    var cutoff = known[Math.ceil(BUSIEST_SHARE * known.length) - 1].e;
    return { ids: new Set(known.filter(function (k) { return k.e >= cutoff; }).map(function (k) { return k.id; })), cutoff: cutoff };
  }
  function monthEntriesByStation(rows) {
    var s = D.meta.start ? D.meta.start.slice(0, 7) : "", e = D.meta.end ? D.meta.end.slice(0, 7) : "9999";
    var out = new Map();
    rows.forEach(function (r) {
      var m = String(r.month).slice(0, 7), v = String(r.entries || "").trim();
      if (m < s || m > e || v === "") return;
      var id = String(r.complex_id), key = (+m.slice(0, 4)) + "-" + (+m.slice(5, 7));
      var mm = out.get(id) || new Map(); mm.set(key, (mm.get(key) || 0) + (+v)); out.set(id, mm);
    });
    return out;
  }
  function hourEntriesByStation(rows) {
    var out = new Map();
    rows.forEach(function (r) {
      var d = int(r.weekday, "weekday"), h = int(r.hour, "hour"), id = String(r.complex_id);
      var a = out.get(id) || new Array(168).fill(0); a[(d - 1) * 24 + h] += int(r.entries, "entries"); out.set(id, a);
    });
    return out;
  }
  function view() {
    var ids = scopeIds();
    if (!ids) return D.sys;
    var keep = new Set(ids), time = {}, month = {};
    var months = (D.sys.month.major_felony || []).map(function (r) { return { y: r.y, m: r.m }; });
    STATION_OFFENSES.forEach(function (o) {
      time[o] = new Array(168).fill(0);
      month[o] = months.map(function (r) { return { y: r.y, m: r.m, n: 0 }; });
    });
    D.stTime.forEach(function (r) { if (keep.has(r.id) && time[r.o]) time[r.o][r.k] += r.n; });
    D.stMonth.forEach(function (r) {
      if (!keep.has(r.id) || !month[r.o]) return;
      var t = month[r.o].find(function (x) { return x.y === r.y && x.m === r.m; }); if (t) t.n += r.n;
    });
    var entries = null, monthEntries = null;
    if (D.stHour) {
      entries = new Array(168).fill(0);
      ids.forEach(function (id) { var a = D.stHour.get(id); if (a) for (var k = 0; k < 168; k++) entries[k] += a[k] || 0; });
      if (!d3.sum(entries)) entries = null;
    }
    if (D.stMonthEnt) {
      monthEntries = {};
      ids.forEach(function (id) { var m = D.stMonthEnt.get(id); if (m) m.forEach(function (v, key) { monthEntries[key] = (monthEntries[key] || 0) + v; }); });
    }
    return { time: time, month: month, entries: entries, monthEntries: entries ? monthEntries : null, scoped: true };
  }
  function render() {
    untip();
    // Single stations are offered with complaint counts only: no station has the 20 complaints a
    // rate bar needs in any hour, day or month (Alex, 2026-12-15).
    if (state.measure === "rate" && state.station) { state.station = ""; if (D.stationList) fillStations(); }
    if (D.stationList) el("station-label").hidden = state.measure === "rate";
    V = view();
    if (V.scoped && STATION_OFFENSES.indexOf(state.offense) < 0) { state.offense = "major_felony"; el("offense").value = state.offense; }
    var sysRate = state.measure === "rate";
    var noRate = V.scoped && !V.entries;
    if (noRate) state.measure = "count";
    Array.from(el("offense").options).forEach(function (op) { op.disabled = !!V.scoped && STATION_OFFENSES.indexOf(op.value) < 0; });
    el("measure").disabled = noRate;
    if (D.busy) el("busy-label").hidden = !sysRate;
    el("measure").value = state.measure;
    var list = cells();
    var total = d3.sum(list, function (c) { return c.n; });
    var name = (V.scoped && state.offense === "major_felony" ? "Major felonies" : OFFENSES[state.offense]) + (V.scoped ? " at " + scopeName() : "");
    var hours = rollup(list, "hour"), days = rollup(list, "day");
    var period = D.meta.start && D.meta.end ? fmtSpan(D.meta.start, D.meta.end) : "the period shown";
    var unit = state.measure === "rate" ? "complaints per million entries" : "complaints";
    d3.selectAll("[data-measure]").text(state.measure === "rate" ? "Per million entries" : "Complaints");

    // Lead: describes when complaints were reported, never a personal risk.
    var peakH = hours.reduce(function (a, r) { return (value(r) || 0) > (value(a) || 0) ? r : a; });
    var lowH = hours.reduce(function (a, r) { return value(r) != null && value(r) < (value(a) == null ? Infinity : value(a)) ? r : a; });
    var peakD = days.reduce(function (a, r) { return (value(r) || 0) > (value(a) || 0) ? r : a; });
    var head = name + ": " + fmtInt(total) + " complaints with a known time in " + period + ". ";
    if (total < LEAD_MIN || value(peakH) == null) {
      el("lead").textContent = head + "That is too few to say reliably which hours or days stand out.";
    } else {
      el("lead").textContent = head + (state.measure === "rate" ? "Relative to ridership, the" : "The") +
        " highest hour was " + hourRange(peakH.i) + " and the lowest was " + hourRange(lowH.i) +
        ". The highest day was " + DAYS[peakD.i] + ".";
    }
    el("period-note").textContent = periodNote() + " Times are the earliest possible start recorded by NYPD." +
      (state.measure === "rate" ? " Overnight rates run high because riders who entered earlier aren't counted in that hour's entries. See \u201cRates late at night\u201d below." : "");

    // The hour-by-day grid shows only whole-system complaint counts: for a line, a station or a rate,
    // most squares have under 20 complaints (Alex, 2026-12-15).
    var pick = !!(state.line || state.station), rateView = state.measure === "rate";
    var small = pick || rateView || total < GRID_MIN;
    if (small) d3.select("#grid-plot").selectAll("*").remove(); // keep a stale grid out of the image
    var sparse = false;
    el("grid-figure").hidden = small;
    el("grid-small").hidden = !small;
    el("grid-sub").textContent = small ? "" : "Each square is one hour on one day of the week, " + period + " combined. The stronger the color, the more " + unit + "." +
      (sparse ? " With only " + fmtInt(total) + " complaints over 168 squares (about " + d3.format(".1f")(total / 168) + " a square), a single square is mostly chance." : "");
    if (small) {
      el("grid-small").textContent = pick || rateView
        ? "The hour-by-day grid is shown only for complaint counts across the whole system. " +
          (pick ? "A single line or station" : "Split into 168 squares, a rate") + " has too few complaints in most squares to read reliably. See the hour and day charts below."
        : "There are too few " + (V.scoped && state.offense === "major_felony" ? "major felonies" : OFFENSES[state.offense]).toLowerCase() + " complaints" + (V.scoped ? " at " + scopeName() : "") + " (" + fmtInt(total) +
        ") to split across 168 hour-and-day squares without showing noise. See the hour and day charts below.";
    } else {
      drawGrid(list); fillGridTable(list);
      var top = list.reduce(function (a, c) { return (value(c) || 0) > (value(a) || 0) ? c : a; });
      el("grid-caption").textContent = value(top) == null
        ? "No square has the " + RATE_MIN + " complaints needed for a rate, so all are outlined. Switch to complaints, or see the hour and day charts."
        : (function () {
            var ties = list.filter(function (c) { return value(c) === value(top); }).length;
            return ties > 1 ? "The most in any one square is " + fmtValue(top) + ", in " + ties + " squares. The table has every value."
              : "The highest square is " + DAYS[top.day] + ", " + hourRange(top.hour) + ", with " + fmtValue(top) + ". The table has every value.";
          })();
    }

    drawBars("hour-plot", hours, function (i, s) { return hourLabel(i, s); }, function (r) { return hourRange(r.i); });
    fillSimple("hour-table", hours, function (i) { return hourLabel(i); });
    el("hour-caption").textContent = value(peakH) == null ? "Too few complaints in each hour for a rate." : "Highest: " + hourRange(peakH.i) + ", " + fmtValue(peakH) + ".";
    drawBars("day-plot", days, function (i, s) { return s ? DAYS[i].slice(0, 3) : DAYS[i]; }, function (r) { return DAYS[r.i]; });
    fillSimple("day-table", days, function (i) { return DAYS[i]; });
    el("day-caption").textContent = value(peakD) == null ? "Too few complaints on each day for a rate." : "Highest: " + DAYS[peakD.i] + ", " + fmtValue(peakD) + ".";

    var mrows = (V.month[state.offense] || []).map(function (r, i) {
      var ent = V.monthEntries ? V.monthEntries[r.y + "-" + r.m] : null;
      return { i: i, y: r.y, m: r.m, n: r.n, rate: ent && r.n >= RATE_MIN ? r.n / ent * 1e6 : null, ent: ent };
    });
    var monthRate = state.measure === "rate" && V.monthEntries;
    var keep = state.measure; if (!monthRate) state.measure = "count";
    mrows.forEach(function (r) { r.label = state.measure === "rate" ? fmtValue(r) : fmtInt(r.n) + " complaints"; });
    drawBars("month-plot", mrows, function (i, s) { return monthName(mrows[i], s); }, function (r) { return monthName(r); });
    fillMonthTable(mrows, !!V.monthEntries);
    var pm = mrows.length ? mrows.reduce(function (a, r) { return (value(r) || 0) > (value(a) || 0) ? r : a; }) : null;
    var lm = mrows.length ? mrows.reduce(function (a, r) { return value(r) != null && value(r) < (value(a) == null ? Infinity : value(a)) ? r : a; }) : null;
    var fmtM = function (r) { return state.measure === "rate" ? fmtRate(r.rate) + " per million entries" : fmtInt(r.n); };
    el("month-caption").textContent = !mrows.length ? "No monthly data for this offense."
      : value(pm) == null ? "Too few complaints in each month for a rate."
      : "Highest: " + monthName(pm) + " (" + fmtM(pm) + "). Lowest: " + monthName(lm) + " (" + fmtM(lm) + ")." +
        (keep === "rate" && !monthRate ? " Shown as complaint counts because monthly ridership isn't published yet." : "");
    el("month-sub").textContent = (mrows.length ? "Each month from " + monthName(mrows[0]) + " to " + monthName(mrows[mrows.length - 1]) + "." : "") +
      " Months differ in length, and ridership changes with summer and holidays.";
    state.measure = keep;

    var miss = V.scoped ? null : D.meta.missing_time && D.meta.missing_time[state.offense];
    el("missing-text").textContent = miss != null
      ? fmtInt(miss) + " complaints for this offense in this period had no usable time and are left out of the hour charts."
      : "Complaints without a usable time are left out of the hour charts.";
    var sm = D.meta.station_match;
    el("scope-note").hidden = !V.scoped;
    el("scope-note").textContent = V.scoped
      ? (V.entries ? "Station and line figures" + (state.measure === "rate" ? " divide complaints by entries at the same stations. They" : "") : "Station and line figures are complaint counts only. They") + " include only complaints NYPD tied to a subway station" +
        (sm && sm.total ? " (" + Math.round(sm.matched / sm.total * 100) + "% of major felonies in this period)" : "") +
        ". Murder, rape and theft of services have no station in the public data. A station served by several lines counts under each." +
        (sysRate && noRate ? " Per million entries is shown for the whole system only." : "") +
        (busyOn() && !state.station ? " Busiest 75%: " + fmtInt(D.busy.ids.size) + " stations, each with " + fmtInt(D.busy.cutoff) + "+ entries in these 12 months." : "")
      : "";
    if (noRate && sysRate) state.measure = "rate";
    writeHash();
  }

  function ym(d) { var y = +String(d).slice(0, 4), m = +String(d).slice(5, 7); return { y: y, m: m }; }
  function fmtSpan(a, b) {
    var s = ym(a), e = ym(b);
    if (s.m === 1 && e.m === 12) return s.y === e.y ? String(s.y) : s.y + "–" + e.y;
    return MONTHS[s.m - 1].slice(0, 3) + " " + s.y + "–" + MONTHS[e.m - 1].slice(0, 3) + " " + e.y;
  }
  function periodNote() {
    if (!D.meta.start || !D.meta.end) return "";
    var s = ym(D.meta.start), e = ym(D.meta.end);
    var n = (e.y - s.y) * 12 + e.m - s.m + 1;
    if (s.m === 1 && e.m === 12) return n === 12 ? "Full year " + s.y + "." : "Full years " + s.y + "–" + e.y + ", combined.";
    return "The latest " + n + " complete months, " + MONTHS[s.m - 1] + " " + s.y + " to " + MONTHS[e.m - 1] + " " + e.y + ".";
  }
  function readHash() {
    var p = new URLSearchParams(location.hash.slice(1));
    if (p.get("offense") && D.sys.time[p.get("offense")]) state.offense = p.get("offense");
    if (p.get("measure") === "rate" && D.sys.entries) state.measure = "rate";
    if (D.stationList && p.get("line") && D.lines.indexOf(p.get("line")) >= 0) state.line = p.get("line");
    state.busy = !!D.busy && p.get("stations") !== "all"; // busiest 75% is the default (Alex, 2026-12-15)
    if (D.stationList && p.get("station") && D.stationById.has(p.get("station"))) state.station = p.get("station");
  }
  function writeHash() {
    var h = "#offense=" + state.offense + (state.measure === "rate" ? "&measure=rate" : "") +
      (state.line ? "&line=" + encodeURIComponent(state.line) : "") + (state.station ? "&station=" + encodeURIComponent(state.station) : "") + (D.busy && !state.busy && state.measure === "rate" ? "&stations=all" : "");
    if (location.hash !== h) history.replaceState(null, "", h);
  }

  function fillStations() {
    var ss = el("station");
    ss.innerHTML = "";
    var all = document.createElement("option"); all.value = "";
    all.textContent = (busyOn() ? "Busiest " : "All ") + (state.line ? state.line + " stations" : "stations"); ss.appendChild(all);
    D.stationList.filter(function (s) { return (!state.line || s.routes.indexOf(state.line) >= 0) && (inBusy(s) || s.id === state.station); }).forEach(function (s) {
      var o = document.createElement("option"); o.value = s.id; o.textContent = s.name + " (" + s.routes.join(" ") + ")"; ss.appendChild(o);
    });
    ss.value = state.station;
  }
  function lineOrder(a, b) {
    var na = /^\d/.test(a), nb = /^\d/.test(b);
    return na !== nb ? (na ? -1 : 1) : a.localeCompare(b, "en", { numeric: true });
  }
  function start(data) {
    D = data;
    var sel = el("offense");
    Object.keys(OFFENSES).filter(function (o) { return D.sys.time[o]; }).forEach(function (o) {
      var opt = document.createElement("option"); opt.value = o; opt.textContent = OFFENSES[o]; sel.appendChild(opt);
    });
    readHash();
    sel.value = state.offense;
    el("measure-label").hidden = !D.sys.entries;
    if (D.stationList) {
      el("line-label").hidden = false; el("station-label").hidden = false;
      var ls = el("line");
      D.lines.forEach(function (l) { var o = document.createElement("option"); o.value = l; o.textContent = l; ls.appendChild(o); });
      ls.value = state.line;
      fillStations();
      ls.onchange = function () {
        state.line = ls.value;
        var s = state.station && D.stationById.get(state.station);
        if (s && state.line && s.routes.indexOf(state.line) < 0) state.station = "";
        fillStations(); render();
      };
      el("station").onchange = function () { state.station = el("station").value; render(); };
      if (D.busy) {
        el("busy-label").hidden = false;
        el("busy").value = state.busy ? "top75" : "all";
        el("busy").onchange = function () {
          state.busy = el("busy").value === "top75";
          fillStations(); render();
        };
      }
    }
    el("measure").value = state.measure;
    sel.onchange = function () { state.offense = sel.value; render(); };
    el("measure").onchange = function () {
      state.measure = D.sys.entries ? el("measure").value : "count";
      if (D.stationList) fillStations(); el("measure").value = state.measure; render(); };
    el("app").hidden = false;
    render();
    if (window.ShareCard) {
      var status = el("share-status");
      el("download").onclick = function () {
        // Draw the image in the light theme, whatever the page theme, then restore the page.
        document.documentElement.classList.add("force-light"); render();
        try { makeImage(); } finally { document.documentElement.classList.remove("force-light"); render(); }
      };
      function makeImage() {
        function sec(id, title, sub, note, half) {
          var svg = el(id).querySelector("svg");
          return svg ? { title: el(title).textContent, sub: sub ? el(sub).textContent : "", note: note, svg: svg, half: half } : null;
        }
        var spec = {
          title: "When subway complaints happen",
          subtitle: el("lead").textContent + " " + el("period-note").textContent + (V.scoped ? " " + el("scope-note").textContent : ""),
          sections: [
            sec("grid-plot", "grid-h", "grid-sub", (function () {
              var t = Array.from(el("grid-legend").children).map(function (n) { return n.textContent; }).filter(Boolean);
              return "Pale to strong color: " + t[0] + " to " + t[1] + "." + (t[2] ? " " + t[2] + "." : "");
            })() + " " + el("grid-caption").textContent.split(" The table")[0]),
            sec("hour-plot", "hour-h", null, el("hour-caption").textContent, true),
            sec("day-plot", "day-h", null, el("day-caption").textContent, true),
            sec("month-plot", "month-h", "month-sub", el("month-caption").textContent)
          ].filter(Boolean),
          footer: ["Complaints are reports to police, not convictions. Times are the earliest possible start recorded by NYPD.",
                   "Sources: NYPD complaint data and MTA ridership, NYC and NY State Open Data."]
        };
        ShareCard.download(spec, "nyc-subway-patterns-" + state.offense + (state.station ? "-station-" + state.station : state.line ? "-line-" + state.line : "") + (busyOn() && !state.station ? "-busiest75" : "") + (state.measure === "rate" ? "-per-million" : "") + ".png", status);
      }
      el("share").onclick = function () { ShareCard.share("When subway complaints happen", status); };
    }
    var pending;
    window.addEventListener("resize", function () { cancelAnimationFrame(pending); pending = requestAnimationFrame(render); });
  }

  window.__patterns = { parseTime: parseTime, parseMonth: parseMonth };
  Promise.allSettled([
    d3.csv("time_patterns.csv").then(parseTime),
    d3.csv("month_patterns.csv").then(parseMonth),
    d3.json("patterns_meta.json"),
    d3.csv("entries_patterns.csv").then(parseEntries),
    d3.csv("month_entries.csv").then(parseMonthEntries),
    Promise.all([d3.csv("stations.csv"), d3.csv("station_patterns.csv"), d3.csv("station_month_patterns.csv")]),
    d3.csv("station_entries.csv"),
    d3.csv("station_hour_entries.csv")
  ]).then(function (r) {
    if (r[0].status !== "fulfilled" || r[1].status !== "fulfilled") {
      var err = r[0].reason || r[1].reason; if (err && !/^404\b/.test(err.message)) console.error(err);
      el("lead").textContent = "Time patterns aren't published yet.";
      var u = el("unavailable"); u.hidden = false;
      u.textContent = /^404\b/.test(err && err.message) ? "This page will fill in once the pattern data is published. The main dashboard is unaffected."
        : "The pattern data couldn't be read, so nothing is shown rather than something wrong.";
      return;
    }
    var data = { sys: { time: r[0].value, month: r[1].value,
                        entries: r[3].status === "fulfilled" ? r[3].value : null,
                        monthEntries: r[4].status === "fulfilled" ? r[4].value : null },
                 meta: r[2].status === "fulfilled" && r[2].value ? r[2].value : {} };
    if (r[5].status === "fulfilled") {
      try { Object.assign(data, parseStations(r[5].value[0], r[5].value[1], r[5].value[2])); }
      catch (e) { console.error(e); }
    }
    D = data;
    if (data.stationList && r[6].status === "fulfilled") { data.busy = busiest(r[6].value); data.stMonthEnt = monthEntriesByStation(r[6].value); }
    if (data.stationList && r[7].status === "fulfilled") data.stHour = hourEntriesByStation(r[7].value);
    start(data);
  });
})();
