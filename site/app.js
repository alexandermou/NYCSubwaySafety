/* NYC Subway Safety: renders official annual figures and the provisional monthly feed.
   Data files are supplied separately (see issue #5): annual.csv, monthly.csv, freshness.json. */
(function () {
  "use strict";

  var fmtInt = d3.format(",");
  var fmtRate = d3.format(".2f");
  var fmtMonthLong = d3.utcFormat("%B %Y");
  var fmtMonthShort = d3.utcFormat("%b %Y");
  var parseMonth = d3.utcParse("%Y-%m");
  var SMALL_COUNT = 30; // below this, show absolute change only; percentages of tiny counts mislead

  function el(id) { return document.getElementById(id); }

  function wholeNumber(value, name) {
    if (!/^\d+$/.test(String(value).trim())) throw new Error("Bad " + name + ": " + value);
    return +value;
  }

  // ---------- Annual ----------
  function parseAnnual(rows) {
    var out = rows.map(function (r) {
      var row = {
        year: wholeNumber(r.year, "year"),
        major: wholeNumber(r.major_felonies, "major_felonies"),
        robberies: wholeNumber(r.robberies, "robberies"),
        murders: wholeNumber(r.murders, "murders"),
        trips: wholeNumber(r.trips, "trips")
      };
      if (row.trips === 0) throw new Error("Zero trips for " + row.year);
      if (row.robberies + row.murders > row.major) throw new Error("Components exceed total for " + row.year);
      row.rate = row.major * 1e6 / row.trips; // divide before rounding
      return row;
    });
    out.sort(function (a, b) { return a.year - b.year; });
    if (out.length < 1) throw new Error("No annual rows");
    return out;
  }

  function change(cur, prev) {
    var diff = cur - prev;
    return { diff: diff, pct: prev ? diff / prev : null };
  }

  function changeText(cur, prev, prevYear, opts) {
    opts = opts || {};
    var c = change(cur, prev);
    var prevTxt = (opts.prevFmt || fmtInt)(prev) + " in " + prevYear;
    if (c.diff === 0) return "Same as " + prevTxt;
    var dir = c.diff < 0 ? "Down" : "Up";
    var arrow = c.diff < 0 ? "▼ " : "▲ ";
    if (opts.small) return arrow + dir + " from " + prevTxt;
    return arrow + dir + " " + Math.abs(Math.round(c.pct * 100)) + "% from " + prevTxt;
  }

  function renderAnnual(rows, official) {
    var cur = rows[rows.length - 1];
    var prev = rows.length > 1 ? rows[rows.length - 2] : null;
    var rollingView = !!official;
    el("annual-period").textContent = rollingView ? "· last 12 months (" + cur.year + ") vs the 12 months before (" + prev.year + ")"
      : prev ? "· " + prev.year + " to " + cur.year : "· " + cur.year;

    releaseNote(rollingView ? cur.end : null);

    var unitTxt = rollingView ? "in the last 12 months" : "in " + cur.year;
    var prevTxt = rollingView ? "the 12 months before" : prev && prev.year;
    var tiles = [
      { key: "major", title: "Major felonies reported", value: fmtInt(cur.major), unit: unitTxt, primary: true },
      { key: "rate", title: "Major felonies per million entries", value: fmtRate(cur.rate), unit: unitTxt, primary: true, rate: true },
      { key: "robberies", title: "Robberies", value: fmtInt(cur.robberies), unit: unitTxt },
      { key: "murders", title: "Murders", value: fmtInt(cur.murders), unit: unitTxt }
    ];
    var box = el("tiles");
    box.textContent = "";
    tiles.forEach(function (t) {
      var div = document.createElement("div");
      div.className = "tile" + (t.primary ? " primary" : "");
      div.setAttribute("role", "listitem");
      var h = document.createElement("h3"); h.textContent = t.title;
      var v = document.createElement("p"); v.className = "value";
      v.appendChild(document.createTextNode(t.value + " "));
      var u = document.createElement("span"); u.className = "unit"; u.textContent = t.unit; v.appendChild(u);
      div.appendChild(h); div.appendChild(v);
      if (prev) {
        var p = document.createElement("p"); p.className = "change";
        p.textContent = t.rate
          ? changeText(+fmtRate(cur.rate), +fmtRate(prev.rate), prevTxt, { prevFmt: fmtRate, small: true })
          : changeText(cur[t.key], prev[t.key], prevTxt, { small: prev[t.key] < SMALL_COUNT });
        div.appendChild(p);
      }
      box.appendChild(div);
    });

    var lead;
    if (prev) {
      var cm = change(cur.major, prev.major), ct = change(cur.trips, prev.trips);
      lead = "Reported major felonies in the subway went " + (cm.diff < 0 ? "down " : "up ") +
        Math.abs(Math.round(cm.pct * 100)) + "%, from " + fmtInt(prev.major) + " in " + prev.year +
        " to " + fmtInt(cur.major) + " in " + cur.year + ", while ridership went " +
        (ct.diff < 0 ? "down " : "up ") + Math.abs(Math.round(ct.pct * 100)) + "%. " +
        "That is " + fmtRate(cur.rate) + " major felonies per million subway entries, compared with " +
        fmtRate(prev.rate) + (rollingView ? " in the 12 months before." : " a year earlier.");
    } else {
      lead = "In " + cur.year + ", " + fmtInt(cur.major) + " major felonies were reported in the subway, " +
        fmtRate(cur.rate) + " per million entries.";
    }
    el("lead").textContent = lead;
    el("annual-note").textContent = rollingView
      ? "Provisional NYPD Open Data (Transit Police complaints by the month they were reported) and MTA hourly ridership. Subway entries: " +
        rows.map(function (r) { return fmtInt(r.trips) + " in " + r.year; }).join(", ") + ". Official calendar-year totals from the NYPD: " +
        official.map(function (r) { return fmtInt(r.major) + " major felonies in " + r.year; }).join(", ") + "."
      : "Official calendar-year totals from the NYPD and MTA. Subway entries: " +
        rows.map(function (r) { return fmtInt(r.trips) + " in " + r.year; }).join(", ") + ".";
  }

  // ---------- Last 12 months vs the 12 before (Alex, 2026-12-15) ----------
  // Uses system_offenses.csv (all Transit Police complaints by report month and offense) and
  // station_entries.csv (MTA entries per complex and month). Falls back to the calendar years if missing.
  function shiftMonth(m, k) { var d = parseMonth(m); d.setUTCMonth(d.getUTCMonth() + k); return d3.utcFormat("%Y-%m")(d); }
  function rolling(offRows, entRows) {
    var off = new Map(), months = new Set(), ent = new Map();
    offRows.forEach(function (r) { off.set(r.month + "|" + r.offense, wholeNumber(r.complaints, "complaints")); months.add(r.month); });
    entRows.forEach(function (r) { if (r.entries !== "") ent.set(r.month, (ent.get(r.month) || 0) + wholeNumber(r.entries, "entries")); });
    var end = Array.from(months).sort().pop();
    if (!end) throw new Error("No months");
    function win(e) { return d3.range(11, -1, -1).map(function (k) { return shiftMonth(e, -k); }); }
    function sum(ms, o) {
      return ms.reduce(function (t, m) { var v = off.get(m + "|" + o); if (v == null) throw new Error("Missing " + o + " " + m); return t + v; }, 0);
    }
    function trips(ms) {
      return ms.reduce(function (t, m) { var v = ent.get(m); if (!v || v < 50e6) throw new Error("Missing entries " + m); return t + v; }, 0);
    }
    function label(ms) { return fmtMonthShort(parseMonth(ms[0])) + "–" + fmtMonthShort(parseMonth(ms[11])); }
    function row(ms) {
      var r = { year: label(ms), major: sum(ms, "all_major"), robberies: sum(ms, "robbery"), murders: sum(ms, "murder"), trips: trips(ms) };
      r.rate = r.major * 1e6 / r.trips; return r;
    }
    var out = [row(win(shiftMonth(end, -12))), row(win(end))];
    out[1].end = end;
    return out;
  }

  // NYPD posts complaint data once a quarter, a few weeks after the quarter ends.
  // The next quarter is the three months after the data's last month; it usually lands about two months after that.
  function releaseNote(end) {
    var p = el("release-note");
    if (!end) { p.hidden = true; return; }
    var next = [1, 2, 3].map(function (k) { return parseMonth(shiftMonth(end, k)); });
    var due = parseMonth(shiftMonth(end, 5));
    p.textContent = "NYPD releases new complaint data every three months. These figures run through " + fmtMonthLong(parseMonth(end)) +
      ". " + d3.utcFormat("%B")(next[0]) + " to " + fmtMonthLong(next[2]) + " should arrive around " + fmtMonthLong(due) + ".";
    p.hidden = false;
  }

  function annualFailed() {
    el("lead").textContent = "The official annual figures could not be loaded right now. Please try again later, or use the sources listed below.";
    el("annual-note").textContent = "";
  }

  // ---------- Monthly (provisional) ----------
  function parseMonthly(rows) {
    var out = rows.map(function (r) {
      var m = String(r.month || "").trim();
      if (!/^\d{4}-\d{2}$/.test(m)) throw new Error("Bad month: " + m);
      return { month: m, date: parseMonth(m), value: wholeNumber(r.major_complaints, "major_complaints") };
    });
    out.sort(function (a, b) { return a.date - b.date; });
    for (var i = 1; i < out.length; i++) {
      if (d3.utcMonth.offset(out[i - 1].date, 1).getTime() !== out[i].date.getTime()) {
        throw new Error("Gap or duplicate near " + out[i].month);
      }
    }
    if (!out.length) throw new Error("No monthly rows");
    return out;
  }

  function renderTable(rows) {
    var tbody = d3.select("#monthly-table tbody");
    tbody.selectAll("tr").remove();
    var tr = tbody.selectAll("tr").data(rows.slice().reverse()).join("tr");
    tr.append("td").text(function (d) { return fmtMonthLong(d.date); });
    tr.append("td").attr("class", "num").text(function (d) { return fmtInt(d.value); });
  }

  var tooltip = el("tooltip");
  function showTip(d, x, y) {
    tooltip.innerHTML = "";
    var s = document.createElement("strong"); s.textContent = fmtMonthLong(d.date);
    tooltip.appendChild(s);
    tooltip.appendChild(document.createTextNode(fmtInt(d.value) + " complaints reported"));
    tooltip.hidden = false;
    var w = tooltip.offsetWidth, h = tooltip.offsetHeight;
    var left = Math.min(Math.max(8, x + 12), window.innerWidth - w - 8);
    var top = y - h - 12 < 8 ? y + 16 : y - h - 12;
    tooltip.style.left = left + "px";
    tooltip.style.top = top + "px";
  }
  function hideTip() { tooltip.hidden = true; }

  function drawMonthly(rows) {
    var host = el("monthly-plot");
    var width = Math.max(280, host.clientWidth);
    var narrow = width < 520;
    var height = narrow ? 230 : 280;
    var m = { top: 16, right: narrow ? 44 : 56, bottom: 28, left: 40 };

    d3.select(host).selectAll("*").remove();
    var svg = d3.select(host).append("svg")
      .attr("viewBox", [0, 0, width, height])
      .attr("role", "img")
      .attr("aria-label", "Line chart of provisional monthly major felony complaints, " +
        fmtMonthShort(rows[0].date) + " to " + fmtMonthShort(rows[rows.length - 1].date) +
        ", ranging from " + fmtInt(d3.min(rows, function (d) { return d.value; })) + " to " +
        fmtInt(d3.max(rows, function (d) { return d.value; })) + " a month. The table below has every value.");

    var x = d3.scaleUtc().domain(d3.extent(rows, function (d) { return d.date; })).range([m.left, width - m.right]);
    var y = d3.scaleLinear().domain([0, d3.max(rows, function (d) { return d.value; })]).nice().range([height - m.bottom, m.top]);

    svg.append("g").attr("class", "grid")
      .attr("transform", "translate(" + m.left + ",0)")
      .call(d3.axisLeft(y).ticks(4).tickSize(-(width - m.left - m.right)).tickFormat(""));
    svg.append("g").attr("class", "axis")
      .attr("transform", "translate(" + m.left + ",0)")
      .call(d3.axisLeft(y).ticks(4).tickSize(0).tickPadding(6))
      .call(function (g) { g.select(".domain").remove(); });

    // January rules make year boundaries obvious without a second axis.
    var years = rows.filter(function (d) { return d.date.getUTCMonth() === 0; });
    svg.append("g").selectAll("line").data(years).join("line")
      .attr("class", "year-rule")
      .attr("x1", function (d) { return x(d.date); }).attr("x2", function (d) { return x(d.date); })
      .attr("y1", m.top).attr("y2", height - m.bottom);

    var monthsPerTick = narrow ? 6 : 3;
    svg.append("g").attr("class", "axis")
      .attr("transform", "translate(0," + (height - m.bottom) + ")")
      .call(d3.axisBottom(x).ticks(d3.utcMonth.every(monthsPerTick)).tickSizeOuter(0)
        .tickFormat(function (d) { return d.getUTCMonth() === 0 ? d3.utcFormat("%b %Y")(d) : d3.utcFormat("%b")(d); }));

    svg.append("path").datum(rows).attr("class", "line")
      .attr("d", d3.line().x(function (d) { return x(d.date); }).y(function (d) { return y(d.value); }));

    var last = rows[rows.length - 1];
    svg.append("circle").attr("class", "dot").attr("r", 4.5).attr("cx", x(last.date)).attr("cy", y(last.value));
    svg.append("text").attr("class", "end-label").attr("x", x(last.date) + 8).attr("y", y(last.value)).attr("dy", "0.35em")
      .text(fmtInt(last.value));

    var cross = svg.append("line").attr("class", "crosshair").attr("y1", m.top).attr("y2", height - m.bottom).style("display", "none");
    var focus = svg.append("circle").attr("class", "dot").attr("r", 5).style("display", "none");
    var bisect = d3.bisector(function (d) { return d.date; }).center;
    var active = rows.length - 1;

    function show(i, clientX, clientY) {
      active = i;
      var d = rows[i], cx = x(d.date), cy = y(d.value);
      cross.attr("x1", cx).attr("x2", cx).style("display", null);
      focus.attr("cx", cx).attr("cy", cy).style("display", null);
      if (clientX == null) {
        var box = host.getBoundingClientRect(), scale = box.width / width;
        clientX = box.left + cx * scale; clientY = box.top + cy * scale;
      }
      showTip(d, clientX, clientY);
    }
    function hide() { cross.style("display", "none"); focus.style("display", "none"); hideTip(); }

    svg.append("rect").attr("x", m.left).attr("y", 0).attr("width", width - m.left - m.right + 1).attr("height", height)
      .attr("fill", "transparent")
      .on("pointermove pointerdown", function (event) {
        var p = d3.pointer(event, svg.node()); // already in viewBox units
        show(bisect(rows, x.invert(p[0])), event.clientX, event.clientY);
      })
      .on("pointerleave", hide);

    host.tabIndex = 0;
    host.setAttribute("aria-describedby", "monthly-caption");
    host.onkeydown = function (e) {
      if (e.key === "ArrowLeft" || e.key === "ArrowRight" || e.key === "Home" || e.key === "End") {
        e.preventDefault();
        var i = e.key === "Home" ? 0 : e.key === "End" ? rows.length - 1
          : Math.max(0, Math.min(rows.length - 1, active + (e.key === "ArrowLeft" ? -1 : 1)));
        show(i);
      } else if (e.key === "Escape") { hide(); }
    };
    host.onfocus = function () { show(active); };
    host.onblur = hide;
  }

  function renderMonthly(rows) {
    el("monthly-figure").hidden = false;
    el("monthly-status").textContent = "";
    el("monthly-caption").textContent = "Complaints reported per month, " + fmtMonthLong(rows[0].date) +
      " to " + fmtMonthLong(rows[rows.length - 1].date) + ". Vertical rules mark January. " +
      "Hover, tap, or focus the chart and use the arrow keys to read each month.";
    renderTable(rows);
    drawMonthly(rows);
    var pending;
    window.addEventListener("resize", function () {
      cancelAnimationFrame(pending);
      pending = requestAnimationFrame(function () { hideTip(); drawMonthly(rows); });
    });
  }

  function monthlyFailed() {
    el("monthly-figure").hidden = true;
    el("monthly-status").textContent = "The monthly update isn't available right now. The official annual figures above are not affected.";
  }

  // freshness.json: latest_month, source_updated_at, and either checked_at (older files) or
  // last_attempt_at + last_success_at + status ("ok" | "no_change" | "failed").
  var STALE_CHECK_DAYS = 14;   // the refresh job runs weekly
  var STALE_MONTHS = 6;        // NYPD current-year data is published with a lag
  function validDate(v) { var d = v ? new Date(v) : null; return d && !isNaN(d) ? d : null; }
  function renderFreshness(info, rows, now) {
    now = now || new Date();
    var p = el("freshness"), warn = el("stale-warning");
    var dateFmt = { year: "numeric", month: "long", day: "numeric", timeZone: "America/New_York" };
    var day = function (d) { return d.toLocaleDateString("en-US", dateFmt); };
    info = info || {};
    var success = validDate(info.last_success_at) || validDate(info.checked_at);
    var attempt = validDate(info.last_attempt_at) || success;
    var updated = validDate(info.source_updated_at);
    var status = ["ok", "no_change", "failed"].indexOf(info.status) >= 0 ? info.status : (success ? "ok" : null);
    var latest = (info.latest_month && parseMonth(info.latest_month)) || (rows && rows[rows.length - 1].date) || null;

    var parts = [];
    if (latest) parts.push("Data covers report months through " + fmtMonthLong(latest) + ".");
    if (success) parts.push("Last successful check: " + day(success) + (status === "no_change" && attempt && attempt.getTime() === success.getTime() ? ", with no new reports since the previous update." : "."));
    if (updated) parts.push("NYC Open Data last updated the source on " + day(updated) + ".");
    if (rows && info.latest_month && rows[rows.length - 1].month !== info.latest_month) {
      parts.push("The chart and the update record disagree about the latest month, so treat the newest values with care.");
    }
    if (!success) parts.push("Update times are not available.");
    p.textContent = rows || latest ? parts.join(" ") : "";

    var warnings = [];
    if (status === "failed" && attempt) {
      warnings.push("The most recent check, on " + day(attempt) + ", failed. The figures shown are from the last successful check" + (success ? " on " + day(success) : "") + ".");
    }
    if (success && (now - success) / 864e5 > STALE_CHECK_DAYS) {
      warnings.push("These figures haven't been checked for " + Math.floor((now - success) / 864e5) + " days.");
    }
    if (latest && d3.utcMonth.count(latest, now) > STALE_MONTHS) {
      warnings.push("The newest month shown is more than " + STALE_MONTHS + " months old. The city publishes complaint data with a delay, and newer months may not be out yet.");
    }
    warn.textContent = warnings.join(" ");
    warn.hidden = !warnings.length;
  }
  window.__renderFreshness = renderFreshness; // test hook

  // ---------- Load ----------
  Promise.allSettled([d3.csv("annual.csv").then(parseAnnual), d3.csv("system_offenses.csv"), d3.csv("station_entries.csv")]).then(function (res) {
    var annual = res[0].status === "fulfilled" ? res[0].value : null;
    try {
      if (res[1].status !== "fulfilled" || res[2].status !== "fulfilled") throw new Error("Rolling data not published");
      renderAnnual(rolling(res[1].value, res[2].value), annual || []);
    } catch (err) {
      if (!/not published|^404/.test(err.message)) console.error(err);
      if (annual) renderAnnual(annual); else { console.error(res[0].reason); annualFailed(); }
    }
  });

  Promise.allSettled([d3.csv("monthly.csv").then(parseMonthly), d3.json("freshness.json")]).then(function (res) {
    var rows = res[0].status === "fulfilled" ? res[0].value : null;
    if (rows) renderMonthly(rows); else { console.error(res[0].reason); monthlyFailed(); }
    renderFreshness(res[1].status === "fulfilled" ? res[1].value : null, rows);
  });
})();
