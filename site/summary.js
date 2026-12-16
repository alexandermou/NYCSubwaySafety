/* NYC Subway Safety: one-image summary of the latest 12 months (issue #10 data, #12 arrests).
   Reads stations.csv, station_complaints.csv, station_coverage.csv and transit_arrests_monthly.csv.
   Draws one self-contained SVG card (fixed colors, so it can be saved as a PNG) plus tables. Aggregate counts only. */
(function () {
  "use strict";

  var W = 1080, PAD = 56, FONT = "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
  var C = { bg: "#fafaf6", panel: "#ffffff", text: "#162a38", sub: "#55636d", rule: "#d9e0e3", grid: "#e8ecee",
            s1: "#257de0", s2: "#f47230", muted: "#b9c3c9" };
  // Murder and rape complaints carry no station in the public data, so station-based charts leave them out.
  var OFFENSES = { robbery: "Robbery", felony_assault: "Felony assault", grand_larceny: "Grand larceny",
    burglary: "Burglary", grand_larceny_auto: "Vehicle theft" };
  var TOP = 10, BUSIEST = 0.75, TIER_MIN = 20;
  var TIER_LABELS = [["Quietest", "fifth"], ["Second", ""], ["Middle", ""], ["Fourth", ""], ["Busiest", "fifth"]];
  var fmtRate = d3.format(",.2f");
  var fmtInt = d3.format(","), fmtPct = d3.format(".0%");
  var mLong = d3.utcFormat("%B %Y"), mShort = d3.utcFormat("%b"), mYear = d3.utcFormat("%b %Y"), parseM = d3.utcParse("%Y-%m");
  function el(id) { return document.getElementById(id); }
  function shift(m, k) { var d = parseM(m); d.setUTCMonth(d.getUTCMonth() + k); return d3.utcFormat("%Y-%m")(d); }
  function last12(end) { return d3.range(11, -1, -1).map(function (k) { return shift(end, -k); }); }
  function num(v) { return v === "" || v == null ? null : +v; }

  // ---------- Data ----------
  function prepare(st, cp, cv, ar, en) {
    var stations = new Map();
    st.forEach(function (r) {
      stations.set(String(r.complex_id), { id: String(r.complex_id), name: r.name, lat: num(r.lat), lon: num(r.lon), routes: String(r.routes || "").split(/\s+/).filter(Boolean) });
    });
    var byStation = new Map(), byOffMonth = new Map(), months = new Set();
    cp.forEach(function (r) {
      var n = num(r.complaints); if (n == null) return;
      months.add(r.month);
      if (r.offense === "all_major") {
        var k = r.complex_id + "|" + r.month; byStation.set(k, (byStation.get(k) || 0) + n);
      } else {
        var o = r.offense + "|" + r.month; byOffMonth.set(o, (byOffMonth.get(o) || 0) + n);
      }
    });
    var end = Array.from(months).sort().pop();
    if (!end) throw new Error("No complaint months");
    var cur = last12(end), prev = last12(shift(end, -12));
    var cov = new Map(); cv.forEach(function (r) { cov.set(r.month, { matched: +r.matched, total: +r.system_total }); });
    function stationSum(id, ms) { return d3.sum(ms, function (m) { return byStation.get(id + "|" + m) || 0; }); }
    function monthTotal(m) {
      if (cov.has(m)) return cov.get(m).total;
      var t = 0, any = false;
      stations.forEach(function (s) { var v = byStation.get(s.id + "|" + m); if (v != null) { any = true; t += v; } });
      return any ? t : null;
    }
    var monthly = prev.concat(cur).map(function (m, i) { return { m: m, n: monthTotal(m), current: i >= 12 }; });
    var total = d3.sum(cur, monthTotal), prevTotal = prev.every(function (m) { return monthTotal(m) != null; }) ? d3.sum(prev, monthTotal) : null;
    var ent = new Map();
    (en || []).forEach(function (r) { var v = num(r.entries); if (v != null) ent.set(r.complex_id + "|" + r.month, v); });
    function entries12(id) {   // entries for every month of the period, or unknown
      var t = 0;
      for (var i = 0; i < cur.length; i++) { var v = ent.get(id + "|" + cur[i]); if (v == null) return null; t += v; }
      return t;
    }
    var st12 = Array.from(stations.values()).map(function (s) {
      var n = stationSum(s.id, cur), e = entries12(s.id);
      return { s: s, n: n, e: e, rate: e ? n * 1e6 / e : null };
    });
    var top = st12.slice().sort(function (a, b) { return b.n - a.n || d3.ascending(a.s.name, b.s.name); }).slice(0, TOP);
    // Same rule as the explorer default (#43): busiest ceil(75%) of complexes with full ridership, ties kept.
    var known = st12.filter(function (x) { return x.e; }).sort(function (a, b) { return b.e - a.e; });
    var cutoff = known.length ? known[Math.ceil(BUSIEST * known.length) - 1].e : null;
    var busy = known.filter(function (x) { return x.e >= cutoff; });
    var topRate = busy.slice().sort(function (a, b) { return b.rate - a.rate || d3.ascending(a.s.name, b.s.name); }).slice(0, TOP);
    var offenses = Object.keys(OFFENSES).map(function (o) {
      return { key: o, label: OFFENSES[o], n: d3.sum(cur, function (m) { return byOffMonth.get(o + "|" + m) || 0; }) };
    }).sort(function (a, b) { return b.n - a.n; });
    var lines = new Map();
    st12.forEach(function (x) {
      x.s.routes.forEach(function (r) {
        var l = lines.get(r) || { line: r, n: 0, members: 0, rn: 0, re: 0, withE: 0 };
        l.n += x.n; l.members += 1;
        if (x.e) { l.rn += x.n; l.re += x.e; l.withE += 1; }
        lines.set(r, l);
      });
    });
    var lineRows = Array.from(lines.values());
    lineRows.forEach(function (l) { l.rate = l.re ? l.rn * 1e6 / l.re : null; });
    lineRows.sort(function (a, b) { return b.n - a.n || d3.ascending(a.line, b.line); }); // highest first
    var lineRate = lineRows.filter(function (l) { return l.rate != null; })
      .sort(function (a, b) { return b.rate - a.rate || d3.ascending(a.line, b.line); });
    // Quiet vs busy: stations with full ridership, split into five equal groups by entries (quietest first).
    var asc = known.slice().reverse(), tiers = asc.length >= 25 ? d3.range(5).map(function (i) {
      var g = asc.slice(Math.floor(i * asc.length / 5), Math.floor((i + 1) * asc.length / 5));
      var n = d3.sum(g, function (x) { return x.n; }), e = d3.sum(g, function (x) { return x.e; });
      return { i: i, stations: g.length, n: n, e: e, rate: n >= TIER_MIN ? n * 1e6 / e : null };
    }) : [];
    var matched = d3.sum(cur, function (m) { return cov.has(m) ? cov.get(m).matched : 0; });
    var covTotal = d3.sum(cur, function (m) { return cov.has(m) ? cov.get(m).total : 0; });
    return { end: end, cur: cur, monthly: monthly, total: total, prevTotal: prevTotal, top: top, offenses: offenses,
             topRate: topRate, busy: { n: busy.length, of: known.length, cutoff: cutoff }, lines: lineRows, lineRate: lineRate, st12: st12, tiers: tiers, matchedShare: covTotal ? matched / covTotal : null, arrests: arrests(ar, end) };
  }

  function arrests(rows, end) {
    if (!rows) return null;
    var by = new Map(), months = new Set();
    rows.forEach(function (r) {
      months.add(r.month);
      var seg = r.group === "fare_evasion" ? "fare" : r.level === "F" ? "felony" : "lesser";
      var x = by.get(r.month) || { felony: 0, lesser: 0, fare: 0, withheld: 0 };
      var n = num(r.arrests); if (n == null) x.withheld += 1; else x[seg] += n;
      by.set(r.month, x);
    });
    var aEnd = Array.from(months).sort().pop();
    if (!aEnd) return null;
    var stop = aEnd < end ? aEnd : end;       // same 12 months as complaints when the arrest feed allows
    function rowsFor(ms) { return ms.map(function (m) { return Object.assign({ m: m }, by.get(m) || { felony: 0, lesser: 0, fare: 0, withheld: 0 }); }); }
    var cur = rowsFor(last12(stop)), prev = rowsFor(last12(shift(stop, -12)));
    function tot(rs, k) { return d3.sum(rs, function (r) { return r[k]; }); }
    return { end: stop, rows: cur, felony: tot(cur, "felony"), lesser: tot(cur, "lesser"), fare: tot(cur, "fare"),
             prevMain: prev.every(function (r) { return by.has(r.m); }) ? tot(prev, "felony") + tot(prev, "lesser") : null,
             withheld: tot(cur, "withheld") };
  }

  // ---------- Card ----------
  // Compares the 12 months ending `end` with the 12 months just before them, and names that earlier window.
  function priorLabel(end) { return mYear(parseM(shift(end, -23))) + " to " + mYear(parseM(shift(end, -12))); }
  function change(now, before, end) {
    if (before == null || !before) return "";
    var c = now / before - 1;
    if (Math.abs(c) < 0.005) return "same as " + priorLabel(end);
    return (c > 0 ? "up " : "down ") + fmtPct(Math.abs(c)) + " vs " + priorLabel(end);
  }
  function trunc(s, n) { return s.length > n ? s.slice(0, n - 1) + "…" : s; }
  function roundTop(x, y, w, h) {
    if (h <= 0) return null; var r = Math.min(4, w / 2, h);
    return "M" + x + "," + (y + h) + "V" + (y + r) + "Q" + x + "," + y + " " + (x + r) + "," + y + "H" + (x + w - r) +
      "Q" + (x + w) + "," + y + " " + (x + w) + "," + (y + r) + "V" + (y + h) + "Z";
  }
  function roundRight(x, y, w, h) {
    if (w <= 0) return null; var r = Math.min(4, h / 2, w);
    return "M" + x + "," + y + "H" + (x + w - r) + "Q" + (x + w) + "," + y + " " + (x + w) + "," + (y + r) + "V" + (y + h - r) +
      "Q" + (x + w) + "," + (y + h) + " " + (x + w - r) + "," + (y + h) + "H" + x + "Z";
  }
  function text(g, x, y, s, o) {
    o = o || {};
    return g.append("text").attr("x", x).attr("y", y).text(s).attr("fill", o.fill || C.text).attr("font-size", o.size || 22)
      .attr("font-weight", o.weight || 400).attr("text-anchor", o.anchor || "start");
  }
  function panel(svg, x, y, w, h, title, sub) {
    var g = svg.append("g").attr("transform", "translate(" + x + "," + y + ")");
    g.append("rect").attr("width", w).attr("height", h).attr("rx", 14).attr("fill", C.panel).attr("stroke", C.rule);
    text(g, 24, 40, title, { size: 25, weight: 650 });
    if (sub) text(g, 24, 68, sub, { size: 17, fill: C.sub });
    return g;
  }

  // Heat map of complaint counts by station, clipped to land, with borough borders when they load.
  function heatPanel(svg, x, y, w, h, D, boroughs) {
    var g = panel(svg, x, y, w, h, "Where complaints cluster", "Stronger orange = more complaints nearby");
    var pts = D.st12.filter(function (d) { return d.s.lat != null && d.s.lon != null; });
    var box = [[18, 88], [w - 18, h - 18]];
    var proj = d3.geoMercator();
    if (boroughs) proj.fitExtent(box, boroughs);
    else proj.fitExtent(box, { type: "MultiPoint", coordinates: pts.map(function (d) { return [d.s.lon, d.s.lat]; }) });
    var path = d3.geoPath(proj), id = "land-clip";
    if (boroughs) {
      g.append("clipPath").attr("id", id).selectAll("path").data(boroughs.features).join("path").attr("d", path);
      g.append("g").selectAll("path").data(boroughs.features).join("path").attr("d", path).attr("fill", "#eef0ec");
    }
    var heat = pts.filter(function (d) { return d.n > 0; });
    var dens = d3.contourDensity().x(function (d) { return proj([d.s.lon, d.s.lat])[0]; }).y(function (d) { return proj([d.s.lon, d.s.lat])[1]; })
      .weight(function (d) { return d.n; }).size([w, h]).cellSize(2).bandwidth(w / 30).thresholds(10)(heat);
    var op = d3.scaleLinear().domain([0, Math.max(1, dens.length - 1)]).range([0.12, 0.9]);
    var hg = g.append("g"); if (boroughs) hg.attr("clip-path", "url(#" + id + ")");
    hg.selectAll("path").data(dens).join("path").attr("d", d3.geoPath()).attr("fill", C.s2).attr("fill-opacity", function (d, i) { return op(i); });
    if (boroughs) {
      g.append("g").selectAll("path").data(boroughs.features).join("path").attr("d", path).attr("fill", "none").attr("stroke", "#9aa6ad").attr("stroke-width", 1.2);
      var at = { Manhattan: [-74.06, 40.79], Bronx: [-73.86, 40.885], Brooklyn: [-73.96, 40.635], Queens: [-73.79, 40.715], "Staten Island": [-74.15, 40.585] };
      boroughs.features.forEach(function (f) {
        var c = at[f.properties.name]; if (!c) return; var p = proj(c);
        text(g, p[0], p[1], f.properties.name, { size: 15, weight: 600, fill: C.sub, anchor: "middle" });
      });
    }
  }
  // Complaints per million entries for five equal groups of stations, quietest to busiest.
  function tierPanel(svg, x, y, w, h, D) {
    var T = D.tiers, first = T[0], last = T[T.length - 1];
    var g = panel(svg, x, y, w, h, "Quiet stations vs busy stations", "Complaints per million entries");
    var shown = T.filter(function (t) { return t.rate != null; });
    var bx = d3.scaleBand().domain(d3.range(5)).range([24, w - 24]).paddingInner(0.25);
    var by = d3.scaleLinear().domain([0, d3.max(shown, function (t) { return t.rate; }) || 1]).range([h - 120, 124]);
    T.forEach(function (t) {
      var x0 = bx(t.i), bw = bx.bandwidth(), cx = x0 + bw / 2;
      if (t.rate != null) g.append("path").attr("d", roundTop(x0, by(t.rate), bw, by(0) - by(t.rate))).attr("fill", C.s1)
        .append("title").text(TIER_LABELS[t.i].join(" ") + ": " + fmtRate(t.rate) + " per million entries (" + t.stations + " stations)");
      text(g, cx, (t.rate == null ? by(0) : by(t.rate)) - 10, t.rate == null ? "–" : fmtRate(t.rate), { size: 20, weight: 700, anchor: "middle" });
      text(g, cx, by(0) + 26, TIER_LABELS[t.i][0], { size: 15, fill: C.sub, anchor: "middle" });
      if (TIER_LABELS[t.i][1]) text(g, cx, by(0) + 46, TIER_LABELS[t.i][1], { size: 15, fill: C.sub, anchor: "middle" });
    });
    g.append("line").attr("x1", 24).attr("x2", w - 24).attr("y1", by(0)).attr("y2", by(0)).attr("stroke", C.sub);
    text(g, 24, h - 22, "5 equal groups of " + (first ? first.stations : 0) + " stations, by entries", { size: 15, fill: C.sub });
  }

  function draw(D, boroughs) {
    var period = mYear(parseM(D.cur[0])) + " to " + mYear(parseM(D.end));
    var host = el("card"); host.innerHTML = "";
    var svg = d3.select(host).append("svg").attr("xmlns", "http://www.w3.org/2000/svg").attr("viewBox", "0 0 " + W + " 100")
      .attr("font-family", FONT).attr("role", "img");
    var bg = svg.append("rect").attr("width", W).attr("fill", C.bg);
    var y = PAD + 8, inner = W - 2 * PAD;

    text(svg, PAD, y, "NYC SUBWAY SAFETY", { size: 17, weight: 650, fill: C.sub });
    text(svg, PAD, y + 54, "NYC subway crime: the last 12 months", { size: 44, weight: 750 });
    text(svg, PAD, y + 92, period + " · NYPD Transit Police data", { size: 21, fill: C.sub });
    y += 128;

    // Headline numbers
    var A = D.arrests, tiles = [
      { label: "Major felony complaints", value: fmtInt(D.total), note: change(D.total, D.prevTotal, D.end) }
    ];
    if (A) {
      tiles.push({ label: "Arrests by Transit Police", value: fmtInt(A.felony + A.lesser), note: (A.end === D.end ? "" : "to " + mYear(parseM(A.end)) + ", ") + change(A.felony + A.lesser, A.prevMain, A.end) });
      tiles.push({ label: "Theft-of-services arrests", value: fmtInt(A.fare), note: "mostly fare evasion, counted apart" });
    }
    var tw = (inner - 16 * (tiles.length - 1)) / tiles.length;
    tiles.forEach(function (t, i) {
      var g = svg.append("g").attr("transform", "translate(" + (PAD + i * (tw + 16)) + "," + y + ")");
      g.append("rect").attr("width", tw).attr("height", 150).attr("rx", 14).attr("fill", i === 0 ? "#eef5fd" : C.panel).attr("stroke", C.rule);
      text(g, 22, 38, t.label, { size: 18, weight: 600, fill: C.sub });
      text(g, 22, 96, t.value, { size: 50, weight: 700 });
      text(g, 22, 130, t.note, { size: 16, fill: C.sub });
    });
    y += 150 + 24;

    // Monthly trend
    var ph = 330, g = panel(svg, PAD, y, inner, ph, "Major felony complaints by month", "Last 12 months in blue, the 12 months before in gray");
    var mx = d3.scaleBand().domain(D.monthly.map(function (d) { return d.m; })).range([70, inner - 24]).padding(0.22);
    var my = d3.scaleLinear().domain([0, d3.max(D.monthly, function (d) { return d.n || 0; }) || 1]).nice().range([ph - 50, 96]);
    my.ticks(4).forEach(function (t) {
      g.append("line").attr("x1", 70).attr("x2", inner - 24).attr("y1", my(t)).attr("y2", my(t)).attr("stroke", C.grid);
      text(g, 60, my(t) + 6, d3.format("~s")(t), { size: 16, fill: C.sub, anchor: "end" });
    });
    D.monthly.forEach(function (d, i) {
      if (d.n == null) return;
      g.append("path").attr("d", roundTop(mx(d.m), my(d.n), mx.bandwidth(), my(0) - my(d.n))).attr("fill", d.current ? C.s1 : C.muted)
        .append("title").text(mLong(parseM(d.m)) + ": " + fmtInt(d.n) + " complaints");
      if (i % 3 === 0 || i === D.monthly.length - 1) text(g, mx(d.m) + mx.bandwidth() / 2, ph - 22, mShort(parseM(d.m)) + (parseM(d.m).getUTCMonth() === 0 || i === 0 ? " " + d.m.slice(2, 4) : ""), { size: 15, fill: C.sub, anchor: "middle" });
    });
    g.append("line").attr("x1", 70).attr("x2", inner - 24).attr("y1", my(0)).attr("y2", my(0)).attr("stroke", C.sub);
    y += ph + 24;

    // Where and quiet vs busy, side by side
    var half0 = (inner - 24) / 2, mh = 560;
    heatPanel(svg, PAD, y, half0, mh, D, boroughs);
    if (D.tiers.length) tierPanel(svg, PAD + half0 + 24, y, half0, mh, D);
    y += mh + 24;

    // Rankings: two measures side by side, stations then lines
    var half = (inner - 24) / 2;
    function hbars(x0, y0, title, subt, rows, rowH, labelW, note) {
      var h = 92 + rows.length * rowH + (note ? 44 : 16);
      var gg = panel(svg, x0, y0, half, h, title, subt);
      var bx = 24 + labelW, sx = d3.scaleLinear().domain([0, d3.max(rows, function (d) { return d.v; }) || 1]).range([0, half - bx - 80]);
      rows.forEach(function (d, i) {
        var ry = 88 + i * rowH;
        text(gg, 24, ry + rowH / 2 + 6, d.label, { size: 17, weight: d.bold ? 650 : 400 });
        gg.append("path").attr("d", roundRight(bx, ry + 5, sx(d.v), rowH - 10)).attr("fill", C.s1).append("title").text(d.tip);
        text(gg, bx + sx(d.v) + 8, ry + rowH / 2 + 6, d.txt, { size: 16, weight: 600 });
      });
      if (note) text(gg, 24, h - 22, note, { size: 15, fill: C.sub });
      return h;
    }
    var stCount = D.top.map(function (d) {
      return { label: trunc(d.s.name, 22), v: d.n, txt: fmtInt(d.n), tip: d.s.name + " (" + d.s.routes.join(" ") + "): " + fmtInt(d.n) + " complaints" };
    });
    var stRate = D.topRate.map(function (d) {
      return { label: trunc(d.s.name, 22), v: d.rate, txt: fmtRate(d.rate),
               tip: d.s.name + " (" + d.s.routes.join(" ") + "): " + fmtRate(d.rate) + " per million entries (" + fmtInt(d.n) + " complaints, " + fmtInt(d.e) + " entries)" };
    });
    var rowH = 34;
    var h1 = hbars(PAD, y, "Stations: complaints", "Major felony complaints, top " + TOP, stCount, rowH, 236, "All matched stations");
    var h2 = D.topRate.length ? hbars(PAD + half + 24, y, "Stations: per million entries", "Complaints per million entries, top " + TOP, stRate, rowH, 236,
      "Busiest 75%: " + D.busy.n + " stations, each with " + fmtInt(D.busy.cutoff) + "+ entries") : 0;
    y += Math.max(h1, h2) + 24;

    var lnCount = D.lines.map(function (l) {
      return { label: l.line, bold: true, v: l.n, txt: fmtInt(l.n), tip: l.line + " line: " + fmtInt(l.n) + " complaints at " + l.members + " stations" };
    });
    var lnRate = D.lineRate.map(function (l) {
      return { label: l.line, bold: true, v: l.rate, txt: fmtRate(l.rate),
               tip: l.line + " line: " + fmtRate(l.rate) + " per million entries" + (l.withE < l.members ? " (" + l.withE + " of " + l.members + " stations have ridership)" : "") };
    });
    var lrow = 27;
    var h3 = hbars(PAD, y, "Lines: complaints", "At the stations each line serves", lnCount, lrow, 60, "A station on several lines counts for each");
    var h4 = hbars(PAD + half + 24, y, "Lines: per million entries", "Complaints per million entries at its stations", lnRate, lrow, 60, "Stations without ridership are left out");
    y += Math.max(h3, h4) + 24;

    // Offenses
    var oh = 92 + D.offenses.length * 34 + 44;
    g = panel(svg, PAD, y, inner, oh, "By offense", "Major felony complaints at matched stations");
    var ox = d3.scaleLinear().domain([0, d3.max(D.offenses, function (d) { return d.n; }) || 1]).range([0, inner - 360]);
    D.offenses.forEach(function (d, i) {
      var ry = 88 + i * 34;
      text(g, 24, ry + 23, d.label, { size: 17 });
      g.append("path").attr("d", roundRight(260, ry + 6, ox(d.n), 22)).attr("fill", C.s1).append("title").text(d.label + ": " + fmtInt(d.n) + " complaints");
      text(g, 260 + ox(d.n) + 8, ry + 23, fmtInt(d.n), { size: 16, weight: 600 });
    });
    text(g, 24, oh - 22, "Murder and rape have no station in the public data, so they are not in the station, line or offense charts.", { size: 15, fill: C.sub });
    y += oh + 24;

    // Arrests
    if (A) {
      var ah = 330;
      g = panel(svg, PAD, y, inner, ah, "Arrests by Transit Police, by month", "Theft of services not included");
      var keys = [{ k: "felony", label: "Felony", c: C.s1 }, { k: "lesser", label: "Misdemeanor, violation or other", c: C.s2 }];
      var lgx = inner - 24;
      keys.slice().reverse().forEach(function (k) {
        var t = text(g, lgx, 40, k.label, { size: 16, fill: C.sub, anchor: "end" });
        lgx -= t.node().getComputedTextLength() + 8;
        g.append("rect").attr("x", lgx - 14).attr("y", 27).attr("width", 14).attr("height", 14).attr("rx", 3).attr("fill", k.c);
        lgx -= 34;
      });
      var ax = d3.scaleBand().domain(A.rows.map(function (d) { return d.m; })).range([70, inner - 24]).padding(0.25);
      var ay = d3.scaleLinear().domain([0, d3.max(A.rows, function (d) { return d.felony + d.lesser; }) || 1]).nice().range([ah - 50, 96]);
      ay.ticks(4).forEach(function (t) {
        g.append("line").attr("x1", 70).attr("x2", inner - 24).attr("y1", ay(t)).attr("y2", ay(t)).attr("stroke", C.grid);
        text(g, 60, ay(t) + 6, d3.format("~s")(t), { size: 16, fill: C.sub, anchor: "end" });
      });
      A.rows.forEach(function (d) {
        var x0 = ax(d.m), w = ax.bandwidth(), yF = ay(d.felony), yT = ay(d.felony + d.lesser);
        var tip = mLong(parseM(d.m)) + ": " + fmtInt(d.felony) + " felony, " + fmtInt(d.lesser) + " misdemeanor, violation or other";
        g.append("rect").attr("x", x0).attr("y", yF).attr("width", w).attr("height", ay(0) - yF).attr("fill", C.s1).append("title").text(tip);
        g.append("path").attr("d", roundTop(x0, yT, w, Math.max(0, yF - yT - 2))).attr("fill", C.s2).append("title").text(tip);
        text(g, x0 + w / 2, ah - 22, mShort(parseM(d.m)), { size: 15, fill: C.sub, anchor: "middle" });
      });
      g.append("line").attr("x1", 70).attr("x2", inner - 24).attr("y1", ay(0)).attr("y2", ay(0)).attr("stroke", C.sub);
      y += ah + 24;
    }

    // Footer
    var share = D.matchedShare == null ? "" : fmtPct(D.matchedShare) + " of complaints were matched to a station. ";
    text(svg, PAD, y + 14, "Complaints are reports to police, not convictions. Arrests are not convictions.", { size: 17, fill: C.sub });
    text(svg, PAD, y + 40, share + "Busy hubs have more riders, so more complaints.", { size: 17, fill: C.sub });
    text(svg, PAD, y + 66, "Sources: NYPD complaint and arrest data, MTA ridership, NYC and NY State Open Data.", { size: 17, fill: C.sub });
    text(svg, PAD, y + 102, "alexandermou.github.io/NYCSubwaySafety", { size: 19, weight: 650, fill: "#005d72" });
    var H = y + 102 + PAD - 8;
    bg.attr("height", H);
    svg.attr("viewBox", "0 0 " + W + " " + H);
    svg.attr("aria-label", "Summary for " + period + ": " + fmtInt(D.total) + " major felony complaints" +
      (A ? ", " + fmtInt(A.felony + A.lesser) + " arrests by Transit Police not counting theft of services, and " + fmtInt(A.fare) + " theft-of-services arrests" : "") +
      ". Charts by month, a heat map, quiet vs busy stations, station, offense, line and arrests follow; the tables below have every value.");
    return { period: period, H: H };
  }

  // ---------- Tables ----------
  function fill(id, rows) {
    var tb = d3.select("#" + id + " tbody"); tb.selectAll("tr").remove();
    var tr = tb.selectAll("tr").data(rows).join("tr");
    tr.each(function (r) {
      var row = d3.select(this);
      r.forEach(function (c, i) { row.append(i === 0 ? "th" : "td").attr("scope", i === 0 ? "row" : null).attr("class", typeof c === "number" ? "num" : null).text(typeof c === "number" ? fmtInt(c) : c); });
    });
  }
  function tables(D) {
    fill("t-month", D.monthly.filter(function (d) { return d.current; }).map(function (d) { return [mLong(parseM(d.m)), d.n == null ? "Unknown" : d.n]; }));
    fill("t-station", D.top.map(function (d) { return [d.s.name, d.s.routes.join(" "), d.n]; }));
    fill("t-offense", D.offenses.map(function (d) { return [d.label, d.n]; }));
    fill("t-line", D.lines.map(function (d) { return [d.line, d.n, d.rate == null ? "Not available" : fmtRate(d.rate)]; }));
    fill("t-station-rate", D.topRate.map(function (d) { return [d.s.name, d.s.routes.join(" "), fmtRate(d.rate), d.n, d.e]; }));
    fill("t-tier", D.tiers.map(function (t) { return [TIER_LABELS[t.i].join(" ").trim(), t.stations, t.n, t.e, t.rate == null ? "Not shown" : fmtRate(t.rate)]; }));
    if (D.arrests) fill("t-arrest", D.arrests.rows.map(function (d) { return [mLong(parseM(d.m)), d.felony, d.lesser, d.fare]; }));
  }

  // ---------- Download and share ----------
  function download(name, title) {
    var svg = el("card").querySelector("svg");
    var vb = svg.viewBox.baseVal;
    ShareCard.show(svg, vb.width, vb.height, name, title, el("share-status"));
  }
  function shareLink(title) {
    var url = location.href.split("#")[0];
    if (navigator.share) { navigator.share({ title: title, url: url }).catch(function () {}); return; }
    if (navigator.clipboard) navigator.clipboard.writeText(url).then(function () { el("share-status").textContent = "Link copied."; },
      function () { el("share-status").textContent = url; });
    else el("share-status").textContent = url;
  }

  function lead(D) {
    var A = D.arrests;
    var s = "From " + mLong(parseM(D.cur[0])) + " to " + mLong(parseM(D.end)) + ", NYPD Transit Police recorded " + fmtInt(D.total) +
      " major felony complaints in the subway" + (D.prevTotal ? ", " + change(D.total, D.prevTotal, D.end).replace(" vs ", " compared with ") : "") + ".";
    if (A) s += " Transit Police made " + fmtInt(A.felony + A.lesser) + " arrests" + (A.prevMain ? ", " + change(A.felony + A.lesser, A.prevMain, A.end).replace(" vs ", " compared with ") : "") +
      ", not counting " + fmtInt(A.fare) + " for theft of services" + (A.end === D.end ? "" : " (arrest data runs to " + mLong(parseM(A.end)) + ")") + ".";
    return s;
  }

  Promise.all([d3.csv("stations.csv"), d3.csv("station_complaints.csv"), d3.csv("station_coverage.csv").catch(function () { return []; }),
    d3.csv("transit_arrests_monthly.csv").catch(function () { return null; }), d3.csv("station_entries.csv").catch(function () { return []; }),
    d3.json("boroughs.json").catch(function () { return null; })])
    .then(function (r) {
      var D = prepare(r[0], r[1], r[2], r[3], r[4]);
      el("app").hidden = false;
      var info = draw(D, r[5]);
      tables(D);
      el("lead").textContent = lead(D);
      if (D.matchedShare != null) el("coverage-text").textContent = fmtPct(D.matchedShare) + " of complaints in this period were matched to a station complex. The rest could not be matched and are counted only in the monthly total. A line's figure is the complaints at stations it serves, so a station on several lines counts under each. Murder and rape complaints have no station in the public data, so they are in the monthly total but not in the station, offense or line charts.";
      el("download").onclick = function () { download("nyc-subway-safety-" + D.end + ".png", "NYC subway safety: " + info.period); };
      el("share").onclick = function () { shareLink("NYC subway safety: " + info.period); };
    })
    .catch(function (err) {
      console.error(err);
      el("unavailable").hidden = false;
      el("unavailable").textContent = "The summary isn't available right now. The system-wide figures on the home page are not affected.";
      el("lead").textContent = "Summary data isn't available yet.";
    });
})();
