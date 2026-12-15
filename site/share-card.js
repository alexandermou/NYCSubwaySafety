/* NYC Subway Safety: turn charts already drawn on a page into one shareable image.
   ShareCard.download(spec, filename) composes a single SVG from copies of the page's chart SVGs
   (with their computed styles written inline, so the image looks like the page), makes a PNG and
   shows it in a pop-up whose top-right button shares the image (phones) or downloads it.
   ShareCard.show(svg, w, h, filename, title) does the same for an SVG the page already drew.
   ShareCard.share(title) opens the phone share sheet or copies the page link. No data leaves the browser. */
(function () {
  "use strict";
  var NS = "http://www.w3.org/2000/svg";
  var W = 1080, PAD = 56, GAP = 24;
  var PROPS = ["fill", "fill-opacity", "stroke", "stroke-width", "stroke-opacity", "opacity", "font-size", "font-weight", "font-family", "text-anchor", "dominant-baseline", "display", "visibility"];

  function node(tag, attrs, parent) {
    var n = document.createElementNS(NS, tag);
    Object.keys(attrs || {}).forEach(function (k) { n.setAttribute(k, attrs[k]); });
    if (parent) parent.appendChild(n);
    return n;
  }
  function text(parent, x, y, s, o) {
    o = o || {};
    var t = node("text", { x: x, y: y, fill: o.fill, "font-size": o.size || 20, "font-weight": o.weight || 400, "text-anchor": o.anchor || "start" }, parent);
    t.textContent = s; return t;
  }
  function wrap(s, max) {
    var out = [], line = "";
    String(s || "").split(/\s+/).forEach(function (w) {
      if ((line + " " + w).trim().length > max) { if (line) out.push(line); line = w; } else line = (line + " " + w).trim();
    });
    if (line) out.push(line);
    return out;
  }
  // Copy a chart SVG with its computed styles inlined, so it renders the same outside the page.
  function inline(svg) {
    var copy = svg.cloneNode(true);
    var src = svg.querySelectorAll("*"), dst = copy.querySelectorAll("*");
    var drop = [];
    for (var i = 0; i < src.length; i++) {
      var cs = getComputedStyle(src[i]);
      if (cs.display === "none" || src[i].classList.contains("bar-focus")) { drop.push(dst[i]); continue; }
      PROPS.forEach(function (p) { var v = cs.getPropertyValue(p); if (v) dst[i].setAttribute(p, v); });
      dst[i].removeAttribute("class"); dst[i].removeAttribute("tabindex");
    }
    drop.forEach(function (n) { if (n.parentNode) n.parentNode.removeChild(n); });
    copy.removeAttribute("class"); copy.removeAttribute("style");
    return copy;
  }
  function size(svg) {
    var vb = svg.viewBox && svg.viewBox.baseVal;
    if (vb && vb.width) return { w: vb.width, h: vb.height };
    var b = svg.getBoundingClientRect(); return { w: b.width, h: b.height };
  }

  // spec: { title, subtitle, sections: [{ title, sub, svg, half, note }], footer: [lines], url }
  function compose(spec) {
    var body = getComputedStyle(document.body);
    var C = { bg: body.backgroundColor, text: body.color, sub: getComputedStyle(document.querySelector(".lead") || document.body).color };
    var muted = getComputedStyle(document.documentElement).getPropertyValue("--text-secondary").trim() || C.text;
    var panelBg = getComputedStyle(document.documentElement).getPropertyValue("--surface-1").trim() || C.bg;
    var rule = getComputedStyle(document.documentElement).getPropertyValue("--rule").trim() || muted;
    var link = getComputedStyle(document.documentElement).getPropertyValue("--link").trim() || C.text;
    var root = node("svg", { xmlns: NS, "font-family": body.fontFamily });
    var bg = node("rect", { width: W, fill: C.bg }, root);
    var y = PAD + 8, inner = W - 2 * PAD;
    text(root, PAD, y, "NYC SUBWAY SAFETY", { size: 17, weight: 650, fill: muted });
    text(root, PAD, y + 52, spec.title, { size: 42, weight: 750, fill: C.text });
    wrap(spec.subtitle, 80).forEach(function (l, i) { text(root, PAD, y + 90 + i * 28, l, { size: 21, fill: muted }); });
    y += 90 + wrap(spec.subtitle, 80).length * 28 + 12;

    var i = 0;
    while (i < spec.sections.length) {
      var row = spec.sections[i].half && spec.sections[i + 1] && spec.sections[i + 1].half ? [spec.sections[i], spec.sections[i + 1]] : [spec.sections[i]];
      var pw = row.length === 2 ? (inner - GAP) / 2 : inner, rowH = 0;
      var built = row.map(function (s, k) {
        var sz = size(s.svg), cw = pw - 32, ch = sz.h * cw / sz.w;
        var subLines = wrap(s.sub, row.length === 2 ? 44 : 92), noteLines = wrap(s.note, row.length === 2 ? 50 : 100);
        var h = 56 + subLines.length * 24 + 12 + ch + (noteLines.length ? 12 + noteLines.length * 22 : 0) + 20;
        rowH = Math.max(rowH, h);
        return { s: s, k: k, cw: cw, ch: ch, sz: sz, subLines: subLines, noteLines: noteLines };
      });
      built.forEach(function (b) {
        var g = node("g", { transform: "translate(" + (PAD + b.k * (pw + GAP)) + "," + y + ")" }, root);
        node("rect", { width: pw, height: rowH, rx: 14, fill: panelBg, stroke: rule }, g);
        text(g, 16, 40, b.s.title, { size: 25, weight: 650, fill: C.text });
        b.subLines.forEach(function (l, j) { text(g, 16, 68 + j * 24, l, { size: 17, fill: muted }); });
        var top = 56 + b.subLines.length * 24 + 12;
        var chart = inline(b.s.svg);
        chart.setAttribute("x", 16); chart.setAttribute("y", top);
        chart.setAttribute("width", b.cw); chart.setAttribute("height", b.ch);
        chart.setAttribute("viewBox", "0 0 " + b.sz.w + " " + b.sz.h);
        g.appendChild(chart);
        b.noteLines.forEach(function (l, j) { text(g, 16, top + b.ch + 26 + j * 22, l, { size: 16, fill: muted }); });
      });
      y += rowH + GAP;
      i += row.length;
    }
    (spec.footer || []).forEach(function (l, j) { text(root, PAD, y + 14 + j * 26, l, { size: 17, fill: muted }); });
    y += 14 + (spec.footer || []).length * 26 + 16;
    text(root, PAD, y + 8, spec.url || "alexandermou.github.io/NYCSubwaySafety", { size: 19, weight: 650, fill: link });
    var H = y + 8 + PAD - 8;
    bg.setAttribute("height", H);
    root.setAttribute("viewBox", "0 0 " + W + " " + H);
    root.setAttribute("width", W); root.setAttribute("height", H);
    return { svg: root, w: W, h: H };
  }

  // Render an SVG to a PNG blob at 2x.
  function toPng(svg, w, h, done, fail) {
    var scale = 2, img = new Image();
    var xml = new XMLSerializer().serializeToString(svg);
    img.onload = function () {
      var c = document.createElement("canvas"); c.width = w * scale; c.height = h * scale;
      var ctx = c.getContext("2d"); ctx.scale(scale, scale); ctx.drawImage(img, 0, 0, w, h);
      c.toBlob(function (blob) { if (blob) done(blob); else fail(); }, "image/png");
    };
    img.onerror = fail;
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(xml);
  }
  function save(blob, filename) {
    var a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
  }
  function canShareFile(file) {
    try { return !!(navigator.canShare && navigator.share && navigator.canShare({ files: [file] })); } catch (e) { return false; }
  }

  // Show the finished image in a pop-up. The button at the top right shares the image file where
  // the browser can (phones), and otherwise downloads it.
  function popup(blob, filename, title, status) {
    var file = new File([blob], filename, { type: "image/png" });
    var url = URL.createObjectURL(blob);
    var dlg = document.createElement("dialog");
    dlg.className = "image-popup";
    dlg.setAttribute("aria-label", title || "Image");
    var bar = document.createElement("div"); bar.className = "image-popup-bar";
    var close = document.createElement("button"); close.type = "button"; close.className = "image-popup-close";
    close.setAttribute("aria-label", "Close"); close.textContent = "\u2715";
    var act = document.createElement("button"); act.type = "button"; act.className = "image-popup-share";
    var sharing = canShareFile(file);
    act.textContent = sharing ? "Share" : "Download";
    var msg = document.createElement("span"); msg.className = "image-popup-msg"; msg.setAttribute("role", "status");
    bar.appendChild(close); bar.appendChild(msg); bar.appendChild(act);
    var body = document.createElement("div"); body.className = "image-popup-body";
    var img = document.createElement("img"); img.src = url; img.alt = title || "Shareable image";
    body.appendChild(img);
    dlg.appendChild(bar); dlg.appendChild(body);
    document.body.appendChild(dlg);
    function shut() { if (dlg.open) dlg.close(); }
    dlg.addEventListener("close", function () { dlg.remove(); URL.revokeObjectURL(url); });
    dlg.addEventListener("click", function (ev) { if (ev.target === dlg) shut(); });
    close.onclick = shut;
    act.onclick = function () {
      if (sharing) {
        navigator.share({ files: [file], title: title }).catch(function (e) {
          if (e && e.name !== "AbortError") { save(blob, filename); msg.textContent = "Image saved."; }
        });
      } else { save(blob, filename); msg.textContent = "Image saved."; }
    };
    if (dlg.showModal) dlg.showModal(); else dlg.setAttribute("open", "");
    act.focus();
    if (status) status.textContent = "";
  }

  // Turn an SVG into a PNG and show it in the pop-up.
  function show(svg, w, h, filename, title, status) {
    if (status) status.textContent = "Making the image…";
    toPng(svg, w, h, function (blob) { popup(blob, filename, title, status); },
      function () { if (status) status.textContent = "The image couldn't be made in this browser."; });
  }

  function download(spec, filename, status) {
    var card = compose(spec);
    show(card.svg, card.w, card.h, filename, spec.title, status);
  }

  function share(title, status) {
    var url = location.href;
    if (navigator.share) { navigator.share({ title: title, url: url }).catch(function () {}); return; }
    if (navigator.clipboard) navigator.clipboard.writeText(url).then(function () { if (status) status.textContent = "Link copied."; },
      function () { if (status) status.textContent = url; });
    else if (status) status.textContent = url;
  }

  window.ShareCard = { compose: compose, download: download, show: show, share: share };
})();
