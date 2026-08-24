(function (root, factory) {
  const api = factory();
  if (typeof self !== 'undefined') self.Viz = api;
  if (typeof window !== 'undefined') window.Viz = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(this, function () {
  'use strict';

  function esc(str) {
    if (str == null) return '';
    return String(str).replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  }

  // SVG parse tree builder (XSS-safe)
  function buildParseTreeSVG(steps) {
    // Steps: [{action: "E → T E'", ...}, ...] — Derive parent/children
    const nodes = [];
    const deriv = steps.filter(s => /→/.test(s.action) && !/Match/.test(s.action) && !/✗/.test(s.action));
    // SVG dimensions
    const width = Math.max(600, Math.min(1200, deriv.length * 140));
    const height = 320;
    const nodeW = 110, nodeH = 36, gapX = 18, gapY = 52;

    let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" style="background:#0A0014;border-radius:12px;">`;
    svg += `<style>.nlabel{font:700 11px VT323,monospace;fill:#fff;text-anchor:middle}.rlabel{font:9px VT323,monospace;fill:#CCFF00;text-anchor:middle}.edge{stroke:#9B30FF;stroke-width:1.5;stroke-dasharray:4 3;fill:none}</style>`;

    const maxPerRow = Math.max(1, Math.floor((width - 40) / (nodeW + gapX)));
    deriv.forEach((d, i) => {
      const m = d.action.match(/^(\S+)\s*→\s*(.+)$/);
      const nt = m ? m[1] : 'S';
      const rule = m ? m[2] : d.action;
      const col = i % maxPerRow;
      const row = Math.floor(i / maxPerRow);
      const x = 20 + col * (nodeW + gapX);
      const y = 20 + row * (nodeH + gapY);
      // Edge from previous in row
      if (col > 0) {
        const px = 20 + (col - 1) * (nodeW + gapX) + nodeW;
        const py = y + nodeH / 2;
        svg += `<path class="edge" d="M ${px} ${py} H ${x}"/>`;
      }
      const isRoot = i === 0;
      const fill = isRoot ? '#FF2D9B' : 'rgba(155,48,255,0.28)';
      const stroke = isRoot ? '#CCFF00' : '#9B30FF';
      svg += `<rect x="${x}" y="${y}" width="${nodeW}" height="${nodeH}" rx="6" ry="6" fill="${fill}" stroke="${stroke}" stroke-width="2"/>`;
      svg += `<text x="${x + nodeW / 2}" y="${y + 13}" class="nlabel">${esc(nt)}</text>`;
      const shortRule = rule.length > 14 ? rule.slice(0, 13) + '…' : rule;
      svg += `<text x="${x + nodeW / 2}" y="${y + 26}" class="rlabel">${esc(shortRule)}</text>`;
    });

    svg += `<text x="20" y="${height - 8}" fill="#555" font-family="monospace" font-size="10">✦ ${deriv.length} derivation steps · ${steps.length} total trace</text>`;
    svg += `</svg>`;
    return svg;
  }

  // DFA/automaton SVG for LR states
  function buildAutomatonSVG(collection, transitions) {
    // Simple circular layout for states
    const n = collection.length;
    if (n === 0) return '<svg></svg>';
    const width = Math.max(600, n * 90);
    const height = 360;
    const cx = width / 2, cy = height / 2;
    const radius = Math.min(cx - 80, cy - 80, n > 8 ? 140 : 110);
    const statePos = collection.map((_, i) => {
      const angle = (i / n) * 2 * Math.PI - Math.PI / 2;
      return { x: cx + radius * Math.cos(angle), y: cy + radius * Math.sin(angle) };
    });

    let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" style="background:#0A0014;border-radius:12px;">`;
    svg += `<style>.st{fill:#12001E;stroke:#9B30FF;stroke-width:2.5}.st0{fill:#FF2D9B;stroke:#CCFF00;stroke-width:2.5}.lab{font:700 10px VT323,monospace;fill:#fff;text-anchor:middle}.edge{stroke:#00BFFF;stroke-width:1.4;fill:none;marker-end:url(#arr)}.elab{font:8px VT323,monospace;fill:#CCFF00;text-anchor:middle}</style>`;
    svg += `<defs><marker id="arr" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="#00BFFF"/></marker></defs>`;

    // Edges (transitions)
    for (const tr of transitions) {
      const from = statePos[tr.from], to = statePos[tr.to];
      if (!from || !to) continue;
      // Curved path
      const dx = to.x - from.x, dy = to.y - from.y;
      const dist = Math.sqrt(dx * dx + dy * dy) || 1;
      const nx = dx / dist, ny = dy / dist;
      const sx = from.x + nx * 34, sy = from.y + ny * 34;
      const tx = to.x - nx * 34, ty = to.y - ny * 34;
      // Slight curve for bidirectional
      const midx = (sx + tx) / 2, midy = (sy + ty) / 2;
      const offset = 14;
      const cx1 = midx - ny * offset, cy1 = midy + nx * offset;
      svg += `<path class="edge" d="M ${sx} ${sy} Q ${cx1} ${cy1} ${tx} ${ty}"/>`;
      // Label at curve midpoint
      svg += `<rect x="${cx1 - 14}" y="${cy1 - 9}" width="28" height="14" rx="7" fill="#0A0014" stroke="#00BFFF" stroke-width="1"/><text x="${cx1}" y="${cy1 + 3}" class="elab">${esc(tr.symbol)}</text>`;
    }

    // States
    collection.forEach((state, i) => {
      const p = statePos[i];
      const isStart = i === 0;
      const cls = isStart ? 'st0' : 'st';
      svg += `<circle cx="${p.x}" cy="${p.y}" r="34" class="${cls}"/>`;
      // Inner items count
      const kernelCount = state.filter(it => it.lhs).length; // all for demo
      svg += `<text x="${p.x}" y="${p.y - 6}" class="lab">I${i}</text>`;
      svg += `<text x="${p.x}" y="${p.y + 10}" font-family="VT323,monospace" font-size="8" fill="#888" text-anchor="middle">${state.length} items</text>`;
      if (isStart) svg += `<text x="${p.x}" y="${p.y - 42}" font-family="VT323,monospace" font-size="8" fill="#CCFF00" text-anchor="middle">START</text>`;
    });

    // Legend
    svg += `<text x="20" y="${height - 12}" font-family="monospace" font-size="10" fill="#555">✦ ${n} states · ${transitions.length} transitions · LR(0) canonical collection</text>`;
    svg += `</svg>`;
    return svg;
  }

  // Render parse tree onto a container (div) - XSS safe via innerHTML of generated SVG (escaped)
  function renderParseTree(container, steps) {
    if (!container) return;
    if (!steps || steps.length === 0) { container.innerHTML = '<p style="color:#888;font-family:VT323,monospace">No parse steps</p>'; return; }
    container.innerHTML = buildParseTreeSVG(steps);
  }

  function renderAutomaton(container, collection, transitions) {
    if (!container) return;
    if (!collection || collection.length === 0) { container.innerHTML = '<p style="color:#888">No automaton</p>'; return; }
    container.innerHTML = buildAutomatonSVG(collection, transitions);
  }

  // Canvas version (for legacy script.js compatibility) - draws node boxes
  function drawParseTreeCanvas(canvas, steps) {
    if (!canvas || !steps) return;
    const ctx = canvas.getContext('2d');
    const section = document.getElementById('parseTreeSection');
    if (section && steps.filter(s => /→/.test(s.action)).length === 0) { section.style.display = 'none'; return; }
    if (section) section.style.display = 'block';
    const W = canvas.parentElement ? canvas.parentElement.offsetWidth - 32 : 600;
    canvas.width = Math.max(W, 600);
    canvas.height = 320;
    const bg = '#0A0014';
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const deriv = steps.filter(s => /→/.test(s.action) && !/Match/.test(s.action) && !/✗/.test(s.action));
    const nodeColor = '#FF2D9B', edgeColor = '#9B30FF', textLight = '#CCFF00';
    const maxPerRow = Math.min(8, Math.ceil(Math.sqrt(deriv.length || 1)));
    const nodeW = Math.min(110, (canvas.width - 40) / maxPerRow - 12);
    const nodeH = 36, gapX = 12, gapY = 48, startY = 20;
    function roundRect(ctx, x, y, w, h, r) {
      ctx.beginPath(); ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r);
      ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
      ctx.lineTo(x + r, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - r); ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y); ctx.closePath();
    }
    deriv.forEach((d, i) => {
      const m = d.action.match(/^(\S+)\s*→\s*(.+)$/);
      const nt = m ? m[1] : 'S', rule = m ? m[2] : d.action;
      const col = i % maxPerRow, row = Math.floor(i / maxPerRow);
      const x = 20 + col * (nodeW + gapX), y = startY + row * (nodeH + gapY);
      if (col > 0) {
        const px = 20 + (col - 1) * (nodeW + gapX) + nodeW, py = y + nodeH / 2;
        ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(x, py);
        ctx.strokeStyle = edgeColor; ctx.lineWidth = 1.5; ctx.setLineDash([4, 3]); ctx.stroke(); ctx.setLineDash([]);
      }
      ctx.fillStyle = i === 0 ? nodeColor : 'rgba(155,48,255,0.3)';
      ctx.strokeStyle = i === 0 ? '#CCFF00' : edgeColor; ctx.lineWidth = 2;
      roundRect(ctx, x, y, nodeW, nodeH, 6); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#fff'; ctx.font = `bold 11px 'VT323', monospace`; ctx.textAlign = 'center';
      ctx.fillText(nt, x + nodeW / 2, y + 13);
      ctx.fillStyle = textLight; ctx.font = `9px 'VT323', monospace`;
      const rt = rule.length > 14 ? rule.slice(0, 13) + '…' : rule;
      ctx.fillText(rt, x + nodeW / 2, y + 26);
    });
    ctx.fillStyle = '#555'; ctx.font = '10px monospace'; ctx.textAlign = 'left';
    ctx.fillText(`✦ ${deriv.length} derivation steps · ${steps.length} total`, 20, canvas.height - 8);
  }

  return { buildParseTreeSVG, buildAutomatonSVG, renderParseTree, renderAutomaton, drawParseTreeCanvas, esc };
});
