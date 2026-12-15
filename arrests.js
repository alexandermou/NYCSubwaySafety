/* NYC Subway Safety: yearly arrests by NYPD Transit Police (issue #12, aggregate only).
   Reads transit_arrests_monthly.csv (month,level,group,arrests; blank = suppressed small cell)
   No person-level data. */
(function () {
  "use strict";

  var fmtInt = d3.format(",");
  var fmtMonth = d3.utcFormat("%B %Y");
  var parseMonth = d3.utcParse("%Y-%m");
  var LEVELS = { F: 1, M: 1, V: 1, other: 1 };
  var GROUPS = { fare_evasion: 1, major_felony: 1, other: 1 };
  // Fixed order and fixed colors: a segment keeps its color whether or not fare evasion is shown.
  var SEGMENTS = [
    { key: "felony", label: "Felony", cls: "seg-1" },
    { key: "lesser", label: "Misdemeanor, violation or other", cls: "seg-2" },
    { key: "fare", label: "Theft of services (mostly fare evasion)", cls: "seg-3" }
  ];

  function el(id) { return document.getElementById(id); }

  function segmentOf(level, group) {
    if (group === "fare_evasion") return "fare";
    return level === "F" ? "felony" : "lesser";
  }

  function parse(rows) {
    var seen = {}, years = {}, last = null;
    rows.forEach(function (r) {
      var d = parseMonth(String(r.month).trim());
      var level = String(r.level).trim(), group = String(r.group).trim();
      var raw = String(r.arrests == null ? "" : r.arrests).trim();
      if (!d || !LEVELS[level] || !GROUPS[group]) throw new Error("Bad arrests row: " + JSON.stringify(r));
      if (raw !== "" && !/^\d+$/.test(raw)) throw new Error("Bad arrests count: " + raw);
      var key = r.month + "|" + level + "|" + group;
      if (seen[key]) throw new Error("Duplicate arrests row: " + key);
      seen[key] = 1;
      var y = d.getUTCFullYear();
      var row = years[y] || (years[y] = { year: y, felony: 0, lesser: 0, fare: 0, suppressed: 0, months: {} });
      row.months[d.getUTCMonth()] = 1;
      if (raw === "") row.suppressed += 1;
      else row[segmentOf(level, group)] += +raw;
      if (!last || d > last) last = d;
    });
    var out = Object.keys(years).map(function (k) { return years[k]; }).sort(function (a, b) { return a.year - b.year; });
    if (!out.length) throw new Error("No arrests rows");
    out.forEach(function (r) { r.monthCount = Object.keys(r.months).length; delete r.months; });
    return { years: out, last: last };
  }

  function total(r, withFare) { return r.felony + r.lesser + (withFare ? r.fare : 0); }
  function yearLabel(r) { return r.monthCount < 12 ? r.year + "*" : String(r.year); }

  var tooltip = el("tooltip");
  function showTip(r, segs, withFare, x, y) {
    tooltip.innerHTML = "";
    var s = document.createElement("strong");
    s.textContent = r.year + (r.monthCount < 12 ? " (first " + r.monthCount + " months)" : "");
    tooltip.appendChild(s);
    segs.slice().reverse().forEach(function (g) {
      var line = document.createElement("div");
      var sw = document.createElement("span"); sw.className = "swatch " + g.cls; sw.setAttribute("aria-hidden", "true");
      line.appendChild(sw);
      line.appendChild(document.createTextNode(g.label + ": " + fmtInt(r[g.key])));
      tooltip.appendChild(line);
    });
    var t = document.createElement("div");
    t.textContent = "Total: " + fmtInt(total(r, withFare)) + " arrests";
    tooltip.appendChild(t);
    if (r.suppressed) {
      var n = document.createElement("div"); n.className = "tip-note";
      n.textContent = r.suppressed + " small " + (r.suppressed === 1 ? "count" : "counts") + " withheld";
      tooltip.appendChild(n);
    }
    tooltip.hidden = false;
    var w = tooltip.offsetWidth, h = tooltip.offsetHeight;
    tooltip.style.left = Math.min(Math.max(8, x + 12), window.innerWidth - w - 8) + "px";
    tooltip.style.top = (y - h - 12 < 8 ? y + 16 : y - h - 12) + "px";
  }
  function hideTip() { tooltip.hidden = true; }

  function draw(data, withFare) {
    var rows = data.years;
    var segs = SEGMENTS.filter(function (g) { return withFare || g.key !== "fare"; });
    var host = el("arrests-plot");
    var width = Math.max(280, host.clientWidth);
    var narrow = width < 520;
    var height = narrow ? 240 : 290;
    var m = { top: 22, right: 8, bottom: 28, left: 48 };

    d3.select(host).selectAll("*").remove();
    var svg = d3.select(host).append("svg")
      .attr("viewBox", [0, 0, width, height]).attr("width", width).attr("height", height)
      .attr("role", "img").attr("aria-labelledby", "arrests-caption");

    var x = d3.scaleBand().domain(rows.map(function (r) { return r.year; }))
      .range([m.left, width - m.right]).paddingInner(narrow ? 0.25 : 0.35).paddingOuter(0.1);
    var y = d3.scaleLinear().domain([0, d3.max(rows, function (r) { return total(r, withFare); }) || 1]).nice()
      .range([height - m.bottom, m.top]);

    svg.append("g").attr("class", "grid").attr("transform", "translate(" + m.left + ",0)")
      .call(d3.axisLeft(y).ticks(4).tickSize(-(width - m.left - m.right)).tickFormat(""))
      .call(function (g) { g.select(".domain").remove(); });
    svg.append("g").attr("class", "axis").attr("transform", "translate(" + m.left + ",0)")
      .call(d3.axisLeft(y).ticks(4).tickFormat(d3.format("~s")).tickSize(0).tickPadding(6))
      .call(function (g) { g.select(".domain").remove(); });
    var every = narrow && rows.length > 6 ? 2 : 1;
    svg.append("g").attr("class", "axis").attr("transform", "translate(0," + (height - m.bottom) + ")")
      .call(d3.axisBottom(x).tickSize(0).tickPadding(8).tickFormat(function (yr, i) {
        var r = rows[i];
        return (rows.length - 1 - i) % every === 0 ? yearLabel(r) : "";
      }))
      .call(function (g) { g.select(".domain").remove(); });

    var bars = svg.append("g").selectAll("g").data(rows).join("g")
      .attr("class", "year-bar").attr("transform", function (r) { return "translate(" + x(r.year) + ",0)"; });
    bars.each(function (r) {
      var g = d3.select(this), base = 0, bw = x.bandwidth();
      segs.forEach(function (s, i) {
        var v = r[s.key];
        if (!v) return;
        var y0 = y(base), y1 = y(base + v);
        var gap = i > 0 ? 2 : 0; // 2px surface gap between stacked segments
        var h = Math.max(0, y0 - y1 - gap);
        g.append("rect").attr("class", "seg " + s.cls)
          .attr("x", 0).attr("width", bw).attr("y", y1).attr("height", h);
        base += v;
      });
      if (r.monthCount < 12) g.selectAll("rect").classed("partial", true);
    });
    svg.append("line").attr("class", "zero")
      .attr("x1", m.left).attr("x2", width - m.right).attr("y1", y(0)).attr("y2", y(0));

    // Direct label on the latest bar only.
    var lastRow = rows[rows.length - 1];
    svg.append("text").attr("class", "end-label").attr("text-anchor", "middle")
      .attr("x", x(lastRow.year) + x.bandwidth() / 2).attr("y", y(total(lastRow, withFare)) - 6)
      .text(fmtInt(total(lastRow, withFare)));

    var focus = svg.append("rect").attr("class", "bar-focus").style("display", "none");
    var active = rows.length - 1;
    function show(i, cx, cy) {
      active = i;
      var r = rows[i], top = y(total(r, withFare));
      focus.style("display", null).attr("x", x(r.year) - 3).attr("width", x.bandwidth() + 6)
        .attr("y", top - 3).attr("height", y(0) - top + 3);
      if (cx == null) {
        var box = host.getBoundingClientRect();
        cx = box.left + x(r.year) + x.bandwidth() / 2; cy = box.top + top;
      }
      showTip(r, segs, withFare, cx, cy);
    }
    function hide() { focus.style("display", "none"); hideTip(); }
    // Hit targets span the full band height, wider than the bar.
    svg.append("g").selectAll("rect").data(rows).join("rect").attr("class", "hit")
      .attr("x", function (r) { return x(r.year) - x.step() * x.paddingInner() / 2; })
      .attr("width", x.step()).attr("y", m.top).attr("height", height - m.top - m.bottom)
      .attr("fill", "transparent")
      .on("pointermove pointerdown", function (event, r) { show(rows.indexOf(r), event.clientX, event.clientY); })
      .on("pointerleave", hide);
    host.onkeydown = function (e) {
      var i = { ArrowLeft: active - 1, ArrowRight: active + 1, Home: 0, End: rows.length - 1 }[e.key];
      if (e.key === "Escape") { hide(); return; }
      if (i == null) return;
      e.preventDefault(); show(Math.max(0, Math.min(rows.length - 1, i)));
    };
    host.onfocus = function () { show(active); };
    host.onblur = hide;
  }

  function renderLegend(withFare) {
    var legend = d3.select("#arrests-legend");
    legend.selectAll("*").remove();
    SEGMENTS.forEach(function (s) {
      if (!withFare && s.key === "fare") return;
      var li = legend.append("li");
      li.append("span").attr("class", "swatch " + s.cls).attr("aria-hidden", "true");
      li.append("span").text(s.label);
    });
  }

  function renderTable(data) {
    var tbody = d3.select("#arrests-table tbody");
    tbody.selectAll("tr").remove();
    var tr = tbody.selectAll("tr").data(data.years.slice().reverse()).join("tr");
    tr.append("th").attr("scope", "row").text(function (r) {
      return r.year + (r.monthCount < 12 ? " (" + r.monthCount + " months)" : "");
    });
    ["felony", "lesser", "fare"].forEach(function (k) {
      tr.append("td").attr("class", "num").text(function (r) { return fmtInt(r[k]); });
    });
    tr.append("td").attr("class", "num").text(function (r) { return r.suppressed ? r.suppressed : ""; });
  }

  function caption(data, withFare) {
    var rows = data.years, last = rows[rows.length - 1];
    var full = rows.filter(function (r) { return r.monthCount === 12; });
    var parts = [];
    if (full.length) {
      var f = full[full.length - 1];
      var share = f.fare / (total(f, true) || 1);
      parts.push("In " + f.year + ", NYPD Transit Police made " + fmtInt(total(f, true)) + " arrests, " +
        fmtInt(f.felony) + " of them for felonies. Theft of services, which is mostly fare evasion, accounted for " + d3.format(".0%")(share) + " of all arrests" +
        (withFare ? "." : " and is left out of the bars unless you include it."));
    }
    if (last.monthCount < 12) {
      parts.push("* " + last.year + " covers " + last.monthCount + " months, through " + fmtMonth(data.last) +
        ", so it is not comparable with full years.");
    }
    var supp = d3.sum(rows, function (r) { return r.suppressed; });
    if (supp) parts.push(supp + " monthly counts under 5 are withheld and left out of the totals.");
    return parts.join(" ");
  }

  function render(data) {
    var box = el("arrests-fare");
    function paint() {
      var withFare = box.checked;
      renderLegend(withFare);
      hideTip();
      draw(data, withFare);
      el("arrests-caption").textContent = caption(data, withFare);
    }
    renderTable(data);
    el("arrests-status").hidden = true;
    el("arrests-figure").hidden = false;
    box.onchange = paint;
    paint();
    var pending;
    window.addEventListener("resize", function () {
      cancelAnimationFrame(pending);
      pending = requestAnimationFrame(paint);
    });
  }

  function failed() {
    var s = el("arrests-status");
    s.hidden = false;
    s.textContent = "Arrest figures aren't available right now. The complaint figures above are unaffected.";
    el("arrests-figure").hidden = true;
  }

  window.__parseArrests = parse; // test hook
  d3.csv("transit_arrests_monthly.csv").then(parse).then(render).catch(function (err) {
    // Until the data file is published, hide the whole section rather than show an error.
    if (/^404\b/.test(err && err.message)) { el("arrests-h").closest("section").hidden = true; return; }
    console.error(err); failed();
  });
})();
