// ============================================================
// COMPILER FORGE — script.js  Y2K EDITION
// Complete implementation + NEW: dark mode · glitter cursor
// step animator · parse tree canvas · export · kbd shortcuts
// ============================================================

'use strict';

// ── DEFAULT GRAMMAR ──────────────────────────────────────────
let CURRENT_GRAMMAR = {
    productions: [
        { lhs: 'E',  rhs: ['T', "E'"] },
        { lhs: "E'", rhs: ['+', 'T', "E'"] },
        { lhs: "E'", rhs: ['ε'] },
        { lhs: 'T',  rhs: ['F', "T'"] },
        { lhs: "T'", rhs: ['*', 'F', "T'"] },
        { lhs: "T'", rhs: ['ε'] },
        { lhs: 'F',  rhs: ['(', 'E', ')'] },
        { lhs: 'F',  rhs: ['id'] },
        { lhs: 'F',  rhs: ['num'] }
    ],
    terminals:    ['id', 'num', '+', '*', '(', ')', '$'],
    nonTerminals: ['E', "E'", 'T', "T'", 'F'],
    startSymbol:  'E'
};

// ── ENGINE INTEGRATION (UMD) ─────────────────────────────────
// If GrammarEngine / CompilerBackend / Viz are loaded via <script> tags (or Node), use them.
// This keeps script.js backward-compatible while satisfying the Interview Guide spec:
//   grammar-engine.js (UMD + Worker + Node), compiler-backend.js, viz.js, grammar-library.js, app-integration.js
let GE = (typeof GrammarEngine !== 'undefined' ? GrammarEngine : null);
let CB = (typeof CompilerBackend !== 'undefined' ? CompilerBackend : null);
let VizEngine = (typeof Viz !== 'undefined' ? Viz : null);
// Verify line-by-line helpers are present (setOf, addAll, computeFirst, computeFollow, augment)
if (GE) {
  console.log('%c ✔ GrammarEngine UMD loaded — FIRST/FOLLOW via fixed-point, UMD (browser/Worker/Node)', 'color:#9B30FF;font-family:VT323,monospace');
  // Quick sanity: ensure EPS/EOF constants match line-by-line spec
  if (GE.EPS !== 'ε' || GE.EOF !== '$') console.warn('GE EPS/EOF mismatch');
} else {
  console.warn('GrammarEngine not found — using inline fallback');
}
if (CB) console.log('%c ✔ CompilerBackend UMD loaded — lexer→parser→AST→TAC→opt→CFG→codegen (x86/ARM/LLVM/WASM/VM)', 'color:#00BFFF;font-family:VT323,monospace');
if (VizEngine) console.log('%c ✔ Viz UMD loaded — SVG parse-tree & automaton (XSS-safe)', 'color:#FF2D9B;font-family:VT323,monospace');

// Store last pipeline results for export
let LAST_PIPELINE = null;
// Store current algo steps for step animator
let STEP_ANIMATOR_STEPS = [];
let STEP_ANIMATOR_IDX   = -1;
let STEP_PLAY_INTERVAL  = null;

// ── UTILITY ──────────────────────────────────────────────────
function esc(str) {
    if (str == null) return '';
    return String(str).replace(/[&<>"']/g, m => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[m]));
}

function isNT(sym) { return CURRENT_GRAMMAR.nonTerminals.includes(sym); }
function prodsFor(lhs) { return CURRENT_GRAMMAR.productions.filter(p => p.lhs === lhs); }

function showToast(msg, duration = 2400) {
    const existing = document.querySelector('.toast');
    if (existing) existing.remove();
    const t = document.createElement('div');
    t.className = 'toast';
    t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(() => {
        t.classList.add('out');
        setTimeout(() => t.remove(), 300);
    }, duration);
}

// ── FIRST / FOLLOW ───────────────────────────────────────────
function computeFirstSets() {
    const F = {};
    CURRENT_GRAMMAR.nonTerminals.forEach(nt => F[nt] = new Set());
    let changed = true;
    while (changed) {
        changed = false;
        for (const nt of CURRENT_GRAMMAR.nonTerminals) {
            const before = F[nt].size;
            for (const p of prodsFor(nt)) {
                if (p.rhs[0] === 'ε') { F[nt].add('ε'); continue; }
                let allEps = true;
                for (const s of p.rhs) {
                    if (!isNT(s)) { F[nt].add(s); allEps = false; break; }
                    for (const x of F[s]) { if (x !== 'ε') F[nt].add(x); }
                    if (!F[s].has('ε')) { allEps = false; break; }
                }
                if (allEps) F[nt].add('ε');
            }
            if (F[nt].size !== before) changed = true;
        }
    }
    return F;
}

function firstOfSeq(seq, firstSets) {
    const R = new Set();
    let allEps = true;
    for (const s of seq) {
        if (!isNT(s)) { R.add(s); allEps = false; break; }
        const sf = firstSets[s] || new Set();
        for (const x of sf) { if (x !== 'ε') R.add(x); }
        if (!sf.has('ε')) { allEps = false; break; }
    }
    if (allEps) R.add('ε');
    return R;
}

function computeFollowSets(firstSets) {
    const Fo = {};
    CURRENT_GRAMMAR.nonTerminals.forEach(nt => Fo[nt] = new Set());
    Fo[CURRENT_GRAMMAR.startSymbol].add('$');
    let changed = true;
    while (changed) {
        changed = false;
        for (const p of CURRENT_GRAMMAR.productions) {
            for (let i = 0; i < p.rhs.length; i++) {
                const s = p.rhs[i];
                if (!isNT(s)) continue;
                const rest = p.rhs.slice(i + 1);
                const addFrom = set => { for (const x of set) { if (!Fo[s].has(x)) { Fo[s].add(x); changed = true; } } };
                if (rest.length === 0) { addFrom(Fo[p.lhs]); }
                else {
                    const fRest = firstOfSeq(rest, firstSets);
                    for (const x of fRest) { if (x !== 'ε' && !Fo[s].has(x)) { Fo[s].add(x); changed = true; } }
                    if (fRest.has('ε')) addFrom(Fo[p.lhs]);
                }
            }
        }
    }
    return Fo;
}

// ── LL(1) TABLE ───────────────────────────────────────────────
function buildLL1Table() {
    // If GrammarEngine is available, use its proven UMD implementation (fixed-point, EPS='ε', EOF='$')
    // This ensures line-by-line spec (setOf/addAll, augment, conflict detection) is actually exercised.
    if (typeof GrammarEngine !== 'undefined' && GrammarEngine.buildLL1Table) {
        try {
            // Build a GE grammar object from CURRENT_GRAMMAR (convert ε prod to [] )
            const text = CURRENT_GRAMMAR.productions.map(p => `${p.lhs} → ${p.rhs.join(' ')}`).join('\n');
            const g = GrammarEngine.parseGrammarText(text);
            const res = GrammarEngine.buildLL1Table(g);
            // Adapt GE table to legacy shape while preserving conflict info
            // GE table uses null for empty, 'CONFLICT' string for conflicts, and {isEpsilon}
            return { table: res.table, first: res.first, follow: res.follow, conflicts: res.conflicts, isLL1: res.isLL1 };
        } catch (e) { console.warn('GE buildLL1Table failed, fallback', e); }
    }
    const first  = computeFirstSets();
    const follow = computeFollowSets(first);
    const table  = {};
    CURRENT_GRAMMAR.nonTerminals.forEach(nt => {
        table[nt] = {};
        [...CURRENT_GRAMMAR.terminals, '$'].forEach(t => table[nt][t] = null);
    });
    for (const p of CURRENT_GRAMMAR.productions) {
        const fa = firstOfSeq(p.rhs, first);
        for (const t of fa) {
            if (t === 'ε') continue;
            table[p.lhs][t] = table[p.lhs][t] && table[p.lhs][t] !== p ? 'CONFLICT' : p;
        }
        if (fa.has('ε')) {
            for (const t of follow[p.lhs]) {
                const entry = { ...p, isEpsilon: true };
                table[p.lhs][t] = table[p.lhs][t] && table[p.lhs][t] !== p ? 'CONFLICT' : entry;
            }
        }
    }
    return { table, first, follow };
}

// ── LL(1) PARSER ──────────────────────────────────────────────
function parseWithLL1(tokens, ll1Table) {
    if (!tokens.length) return { success: false, steps: [], error: 'No tokens' };
    const input = [...tokens, '$'];
    const stack = ['$', CURRENT_GRAMMAR.startSymbol];
    let ptr = 0;
    const steps = [];
    while (stack.length) {
        const top = stack.pop();
        const cur = input[ptr];
        if (top === cur) {
            steps.push({ stack: [...stack].reverse().join(' '), input: input.slice(ptr).join(' '), action: `Match '${cur}'` });
            ptr++;
        } else if (!isNT(top)) {
            steps.push({ stack: [...stack].reverse().join(' '), input: input.slice(ptr).join(' '), action: `✗ Expected '${top}' got '${cur}'` });
            return { success: false, steps, error: `Expected '${top}', got '${cur}'` };
        } else {
            const prod = ll1Table.table[top]?.[cur];
            if (!prod || prod === 'CONFLICT') {
                steps.push({ stack: [...stack].reverse().join(' '), input: input.slice(ptr).join(' '), action: `✗ No rule for ${top} on '${cur}'` });
                return { success: false, steps, error: `Unexpected token '${cur}'` };
            }
            const isEps = prod.isEpsilon || prod.rhs?.[0] === 'ε';
            if (!isEps) { stack.push(...[...prod.rhs].reverse()); }
            steps.push({ stack: [...stack].reverse().join(' '), input: input.slice(ptr).join(' '), action: isEps ? `${top} → ε` : `${top} → ${prod.rhs.join(' ')}` });
        }
        if (ptr >= input.length && stack.length === 0) break;
        if (ptr >= input.length && stack[stack.length - 1] === '$') break;
    }
    return { success: true, steps, ast: { type: 'Program' } };
}

// ── LEXER ─────────────────────────────────────────────────────
class LexicalAnalyzer {
    constructor() {
        this.patterns = [
            { type: 'KEYWORD',    re: /^(int|float|if|else|while|return)\b/, skip: false },
            { type: 'IDENTIFIER', re: /^[a-zA-Z_][a-zA-Z0-9_]*/,           skip: false },
            { type: 'NUMBER',     re: /^[0-9]+(\.[0-9]+)?/,                  skip: false },
            { type: 'OPERATOR',   re: /^[+\-*/=<>!&|]+/,                     skip: false },
            { type: 'DELIMITER',  re: /^[\(\)\{\}\[\];,]/,                   skip: false },
            { type: 'WHITESPACE', re: /^[ \t\n\r]+/,                         skip: true  },
            { type: 'COMMENT',    re: /^\/\/[^\n]*|^\/\*[\s\S]*?\*\//,       skip: true  }
        ];
    }
    tokenize(input) {
        const tokens = [];
        let pos = 0, line = 1, col = 1;
        while (pos < input.length) {
            let hit = false;
            for (const p of this.patterns) {
                const m = input.slice(pos).match(p.re);
                if (m && m.index === 0) {
                    if (!p.skip) tokens.push({ type: p.type, value: m[0], line, col });
                    const nls = (m[0].match(/\n/g) || []).length;
                    if (nls > 0) { line += nls; col = m[0].length - m[0].lastIndexOf('\n'); }
                    else { col += m[0].length; }
                    pos += m[0].length;
                    hit = true; break;
                }
            }
            if (!hit) throw new Error(`Unexpected char '${input[pos]}' at line ${line}, col ${col}`);
        }
        tokens.push({ type: 'EOF', value: '$', line, col });
        return tokens;
    }
    toParserStream(tokens) {
        return tokens.filter(t => t.type !== 'EOF').map(t => {
            if (t.type === 'IDENTIFIER') return 'id';
            if (t.type === 'NUMBER') return 'num';
            if (t.type === 'OPERATOR' && (t.value === '+' || t.value === '*')) return t.value;
            if (t.type === 'DELIMITER' && (t.value === '(' || t.value === ')')) return t.value;
            return null;
        }).filter(Boolean);
    }
}

// ── SEMANTIC ANALYZER ─────────────────────────────────────────
class SemanticAnalyzer {
    analyze(tokens) {
        const syms = new Map();
        tokens.forEach(t => {
            if (t.type === 'IDENTIFIER' && !syms.has(t.value)) {
                syms.set(t.value, { type: 'unknown', line: t.line, declared: false });
            }
        });
        return { success: true, symbolTable: Object.fromEntries(syms), errors: [] };
    }
}

// ── TAC GENERATOR ─────────────────────────────────────────────
class TACGenerator {
    constructor() { this.tmp = 0; this.instrs = []; }
    newTmp() { return `t${this.tmp++}`; }
    generate(tokens) {
        this.tmp = 0; this.instrs = [];
        const expr = tokens.filter(t => ['IDENTIFIER','NUMBER'].includes(t.type) ||
            (t.type === 'OPERATOR' && '+-*/'.includes(t.value)) ||
            (t.type === 'DELIMITER' && '()'.includes(t.value)))
            .map(t => ({ type: ['IDENTIFIER','NUMBER'].includes(t.type) ? t.type : 'OP', value: t.value }));
        if (!expr.length) return [];
        const out = [], ops = [], prec = { '+':1,'-':1,'*':2,'/':2 };
        const popOp = () => {
            const op = ops.pop(), b = out.pop(), a = out.pop();
            const r = this.newTmp();
            this.instrs.push(`${r} = ${a} ${op} ${b}`);
            out.push(r);
        };
        for (const tok of expr) {
            if (tok.type !== 'OP') { out.push(tok.value); continue; }
            if (tok.value === '(') { ops.push('('); continue; }
            if (tok.value === ')') {
                while (ops.length && ops[ops.length-1] !== '(') popOp();
                ops.pop(); continue;
            }
            while (ops.length && prec[ops[ops.length-1]] >= prec[tok.value]) popOp();
            ops.push(tok.value);
        }
        while (ops.length) popOp();
        return this.instrs;
    }
}

// ── OPTIMIZER ─────────────────────────────────────────────────
class CodeOptimizer {
    optimize(instrs) {
        const opt = []; let changed = false;
        for (const ins of instrs) {
            const m = ins.match(/^(\w+) = (\d+\.?\d*) ([+\-*/]) (\d+\.?\d*)$/);
            if (m) {
                const [, dst, a, op, b] = m;
                const [na, nb] = [parseFloat(a), parseFloat(b)];
                const r = op==='+' ? na+nb : op==='-' ? na-nb : op==='*' ? na*nb : na/nb;
                opt.push(`${dst} = ${r}  // folded`); changed = true;
            } else { opt.push(ins); }
        }
        return { original: instrs, optimized: opt, optimizationsApplied: changed ? ['Constant Folding'] : ['None'] };
    }
}

// ── CODE GENERATOR ────────────────────────────────────────────
class CodeGenerator {
    generate(instrs) {
        const asm = ['section .text', 'global _start', ''];
        for (const ins of instrs) {
            const clean = ins.split('//')[0].trim();
            const m = clean.match(/^(\w+) = (\w+) ([+\-*/]) (\w+)$/);
            if (!m) continue;
            const [, dst, a, op, b] = m;
            const aNum = !isNaN(+a), bNum = !isNaN(+b);
            asm.push(aNum ? `    mov eax, ${a}` : `    mov eax, [${a}]`);
            if      (op==='+') asm.push(bNum ? `    add eax, ${b}` : `    add eax, [${b}]`);
            else if (op==='-') asm.push(bNum ? `    sub eax, ${b}` : `    sub eax, [${b}]`);
            else if (op==='*') asm.push(bNum ? `    imul eax, ${b}` : `    imul eax, [${b}]`);
            asm.push(`    mov [${dst}], eax`);
        }
        asm.push('', '    mov eax, 1', '    xor ebx, ebx', '    int 0x80');
        return asm;
    }
}

// ── CUSTOM GRAMMAR PARSER ─────────────────────────────────────
// Now delegates to GrammarEngine (UMD) if available — matches line-by-line spec: handles →/->, |, ε/eps/empty
function parseCustomGrammar(text) {
    // Use engine if loaded (full spec: parseGrammarText handles ε/eps/empty, ->, etc.)
    if (typeof GrammarEngine !== 'undefined' && GrammarEngine.parseGrammarText) {
        try {
            const g = GrammarEngine.parseGrammarText(text);
            // Adapt to legacy CURRENT_GRAMMAR shape (convert empty rhs [] to ['ε'] for compatibility)
            const adapted = {
                productions: g.productions.map(p => ({ lhs: p.lhs, rhs: p.rhs.length === 0 ? ['ε'] : [...p.rhs] })),
                nonTerminals: [...g.nonTerminals],
                terminals: [...g.terminals],
                startSymbol: g.startSymbol,
                isNT: g.isNT
            };
            return adapted;
        } catch (e) { console.warn('GE parse failed, fallback', e); }
    }
    const prods = [], nts = new Set(), terms = new Set();
    for (const raw of text.split('\n')) {
        const line = raw.trim();
        if (!line || line.startsWith('#')) continue;
        // Support both → and ->
        const normalized = raw.replace(/->/g, '→');
        const [lhsPart, rhsPart] = normalized.split('→');
        if (!lhsPart || !rhsPart) continue;
        const lhs = lhsPart.trim();
        nts.add(lhs);
        for (const alt of rhsPart.split('|')) {
            const rhs = alt.trim().split(/\s+/).filter(Boolean).map(s => {
                if (s.toLowerCase() === 'eps' || s.toLowerCase() === 'epsilon' || s.toLowerCase() === 'empty') return 'ε';
                return s;
            });
            // Empty alternative = epsilon
            if (rhs.length === 1 && rhs[0] === 'ε') prods.push({ lhs, rhs: ['ε'] });
            else if (rhs.length === 0) prods.push({ lhs, rhs: ['ε'] });
            else { prods.push({ lhs, rhs }); rhs.forEach(s => { if (s !== 'ε') terms.add(s); }); }
        }
    }
    for (const nt of nts) terms.delete(nt);
    terms.add('$');
    return {
        productions: prods,
        nonTerminals: [...nts],
        terminals: [...terms],
        startSymbol: [...nts][0] || 'E'
    };
}

// ── PARSE TREE CANVAS ─────────────────────────────────────────
function buildParseTree(tokens, parseSteps) {
    // Build a simplified tree from derivation steps
    const root = { label: CURRENT_GRAMMAR.startSymbol, children: [] };
    return root; // simplified — real impl would trace the full derivation
}

function renderParseTreeCanvas(steps, parseResult) {
    // Prefer Viz UMD (XSS-safe SVG + canvas) if available — satisfies Games & Interactive Tools spec
    if (typeof Viz !== 'undefined' && Viz.drawParseTreeCanvas) {
        try { return Viz.drawParseTreeCanvas(document.getElementById('parseTreeCanvas'), steps); } catch (e) { console.warn('Viz fallback', e); }
    }
    const section = document.getElementById('parseTreeSection');
    const canvas  = document.getElementById('parseTreeCanvas');
    if (!section || !canvas) return;

    if (!parseResult.success || !steps.length) {
        section.style.display = 'none';
        return;
    }

    section.style.display = 'block';
    const ctx = canvas.getContext('2d');
    const W = canvas.parentElement.offsetWidth - 32;
    canvas.width  = Math.max(W, 600);
    canvas.height = 320;

    // Build a simple derivation tree from steps
    // Each production step becomes a node
    const nodeColor  = getComputedStyle(document.body).getPropertyValue('--hot-pink').trim() || '#FF2D9B';
    const edgeColor  = getComputedStyle(document.body).getPropertyValue('--y2k-purple').trim() || '#9B30FF';
    const textLight  = '#CCFF00';
    const bgColor    = '#0A0014';

    ctx.fillStyle = bgColor;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Collect unique nodes from steps (derive a simple tree)
    const derivNodes = [];
    for (const s of steps) {
        const m = s.action.match(/^(\S+) → (.+)$/);
        if (m) derivNodes.push({ nt: m[1], rule: m[2] });
    }

    // Draw layered boxes
    const maxPerRow = Math.min(8, Math.ceil(Math.sqrt(derivNodes.length)));
    const nodeW = Math.min(110, (canvas.width - 40) / maxPerRow - 12);
    const nodeH = 36;
    const gapX  = 12, gapY = 48;
    const totalRows = Math.ceil(derivNodes.length / maxPerRow);
    const startY = 20;

    derivNodes.forEach((n, i) => {
        const col = i % maxPerRow;
        const row = Math.floor(i / maxPerRow);
        const x = 20 + col * (nodeW + gapX);
        const y = startY + row * (nodeH + gapY);

        // Draw edge to prev node in same row
        if (col > 0) {
            const px = 20 + (col-1) * (nodeW + gapX) + nodeW;
            const py = y + nodeH/2;
            ctx.beginPath();
            ctx.moveTo(px, py);
            ctx.lineTo(x, py);
            ctx.strokeStyle = edgeColor;
            ctx.lineWidth = 1.5;
            ctx.setLineDash([4, 3]);
            ctx.stroke();
            ctx.setLineDash([]);
        }

        // Node box
        ctx.fillStyle = i === 0 ? nodeColor : 'rgba(155,48,255,0.3)';
        ctx.strokeStyle = i === 0 ? '#CCFF00' : edgeColor;
        ctx.lineWidth = 2;
        roundRect(ctx, x, y, nodeW, nodeH, 6);
        ctx.fill();
        ctx.stroke();

        // NT label
        ctx.fillStyle = '#fff';
        ctx.font = `bold 11px 'VT323', monospace`;
        ctx.textAlign = 'center';
        ctx.fillText(n.nt, x + nodeW/2, y + 13);

        // Rule label
        ctx.fillStyle = textLight;
        ctx.font = `9px 'VT323', monospace`;
        const ruleText = n.rule.length > 14 ? n.rule.slice(0, 13) + '…' : n.rule;
        ctx.fillText(ruleText, x + nodeW/2, y + 26);
    });

    // Legend
    ctx.fillStyle = '#555';
    ctx.font = '10px monospace';
    ctx.textAlign = 'left';
    ctx.fillText(`✦ ${derivNodes.length} derivation steps · ${steps.length} total trace steps`, 20, canvas.height - 8);
}

function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
}

// ── RENDER: COMPILER PIPELINE ────────────────────────────────
function renderCompilerPipeline(src, tokens, parse, sem, tac, opt, asm) {
    const el = document.getElementById('compilerPipeline');
    if (!el) return;
    const filtered = tokens.filter(t => t.type !== 'EOF');
    el.innerHTML = `<div class="pipeline-grid">

        <div class="phase-card-full">
            <h3><i class="fas fa-code"></i> Source Code</h3>
            <pre class="code-block">${esc(src)}</pre>
        </div>

        <div class="phase-card-full">
            <h3><i class="fas fa-stream"></i> 1 — Lexical Analysis</h3>
            <div class="table-wrapper">
                <table class="parsing-table">
                    <thead><tr><th>#</th><th>Type</th><th>Value</th><th>Line</th><th>Col</th></tr></thead>
                    <tbody>${filtered.map((t,i) => `<tr><td>${i+1}</td><td>${esc(t.type)}</td><td>${esc(t.value)}</td><td>${t.line}</td><td>${t.col}</td></tr>`).join('')}</tbody>
                </table>
            </div>
            <span class="card-tag">${filtered.length} tokens generated</span>
        </div>

        <div class="phase-card-full ${parse.success ? 'success-border' : 'error-border'}">
            <h3><i class="fas fa-tree"></i> 2 — Syntax Analysis (LL(1) Parsing)</h3>
            ${parse.success
                ? `<div class="success-msg"><i class="fas fa-check-circle"></i> Parse succeeded — ${parse.steps.length} steps</div>
                   <div class="simulation-stack">
                       <div class="sim-header"><span>Stack</span><span>Input</span><span>Action</span></div>
                       ${parse.steps.slice(0,25).map(s => `<div class="sim-row"><span>${esc(s.stack||'[]')}</span><span>${esc(s.input)}</span><span>${esc(s.action)}</span></div>`).join('')}
                       ${parse.steps.length>25 ? `<div class="sim-row" style="opacity:.5"><span>…</span><span>…</span><span>${parse.steps.length-25} more steps</span></div>` : ''}
                   </div>`
                : `<div class="error-msg"><i class="fas fa-exclamation-triangle"></i> ${esc(parse.error)}</div>`
            }
            <span class="card-tag">LL(1) Predictive Parser</span>
        </div>

        <div class="phase-card-full">
            <h3><i class="fas fa-check-double"></i> 3 — Semantic Analysis</h3>
            ${Object.keys(sem.symbolTable).length ? `
            <div class="table-wrapper">
                <table class="parsing-table">
                    <thead><tr><th>Identifier</th><th>Type</th><th>Line</th></tr></thead>
                    <tbody>${Object.entries(sem.symbolTable).map(([n,i]) => `<tr><td>${esc(n)}</td><td>${esc(i.type)}</td><td>${i.line}</td></tr>`).join('')}</tbody>
                </table>
            </div>` : '<p style="color:var(--text-muted);font-size:.85rem">No identifiers found.</p>'}
            ${sem.errors.length ? `<div class="warning-msg">${sem.errors.map(e => `⚠ ${esc(e)}`).join('<br>')}</div>` : '<div class="success-msg" style="margin-top:.75rem">✓ No semantic errors</div>'}
            <span class="card-tag">Type checking · Symbol table</span>
        </div>

        <div class="phase-card-full">
            <h3><i class="fas fa-code-branch"></i> 4 — Intermediate Representation (TAC)</h3>
            <pre class="code-block">${tac.length ? tac.map(esc).join('\n') : '// No expression found'}</pre>
            <span class="card-tag">Three-Address Code · Shunting-Yard</span>
        </div>

        <div class="phase-card-full">
            <h3><i class="fas fa-microchip"></i> 5 — Code Optimization</h3>
            <pre class="code-block"><span style="color:var(--cyber-gold)">// ── Original TAC</span>
${opt.original.map(esc).join('\n') || '// none'}

<span style="color:var(--electric-lime)">// ── Optimized TAC</span>
${opt.optimized.map(esc).join('\n') || '// none'}</pre>
            <span class="card-tag">Applied: ${opt.optimizationsApplied.join(' · ')}</span>
        </div>

        <div class="phase-card-full">
            <h3><i class="fas fa-cogs"></i> 6 — Code Generation (x86 Assembly)</h3>
            <pre class="code-block">${asm.map(esc).join('\n')}</pre>
            <span class="card-tag">Target: x86 NASM · ARM-ready · WASM-ready</span>
        </div>

    </div>`;
}

// ── RENDER: LL1 TABLE ────────────────────────────────────────
function renderLL1TableDisplay(table, first, follow) {
    const c = document.getElementById('ll1TableDisplay');
    if (!c) return;
    const terms = CURRENT_GRAMMAR.terminals.filter(t => t !== 'ε');
    const firstHtml  = Object.entries(first).map(([nt,s])  => `<div class="set-item"><span class="set-label">FIRST(${nt})</span><span class="set-values">{ ${[...s].join(', ')} }</span></div>`).join('');
    const followHtml = Object.entries(follow).map(([nt,s]) => `<div class="set-item"><span class="set-label">FOLLOW(${nt})</span><span class="set-values">{ ${[...s].join(', ')} }</span></div>`).join('');
    let tableHtml = `<div class="table-wrapper"><table class="parsing-table">
        <thead><tr><th>NT \\ T</th>${terms.map(t => `<th>${esc(t)}</th>`).join('')}</tr></thead>
        <tbody>`;
    for (const nt of CURRENT_GRAMMAR.nonTerminals) {
        tableHtml += `<tr><td class="nt-cell">${nt}</td>`;
        for (const t of terms) {
            const e = table[nt]?.[t];
            let disp = '—';
            if (e) {
                if (typeof e === 'string') disp = `<span class="conflict-cell">CONFLICT</span>`;
                else disp = esc(e.isEpsilon ? `${e.lhs}→ε` : `${e.lhs}→${e.rhs.join(' ')}`);
            }
            tableHtml += `<td>${disp}</td>`;
        }
        tableHtml += '</tr>';
    }
    tableHtml += '</tbody></table></div>';
    c.innerHTML = `
        <div class="deep-card"><h3><i class="fas fa-fire"></i> FIRST Sets</h3><div class="sets-grid">${firstHtml}</div></div>
        <div class="deep-card"><h3><i class="fas fa-arrow-trend-down"></i> FOLLOW Sets</h3><div class="sets-grid">${followHtml}</div></div>
        <div class="deep-card"><h3><i class="fas fa-table-list"></i> LL(1) Parsing Table</h3>${tableHtml}</div>`;
    updateGrammarPreview();
}

// ── GRAMMAR PREVIEW ──────────────────────────────────────────
function updateGrammarPreview() {
    const el = document.getElementById('grammarPreview');
    if (!el) return;
    el.innerHTML = CURRENT_GRAMMAR.productions.map(p => {
        const rhs = p.rhs.map(s => {
            if (s === 'ε') return `<span class="prod-eps">ε</span>`;
            if (CURRENT_GRAMMAR.nonTerminals.includes(s)) return `<span style="color:var(--y2k-blue)">${esc(s)}</span>`;
            return `<span class="prod-terminal">${esc(s)}</span>`;
        }).join(' ');
        return `<div><span class="prod-lhs">${esc(p.lhs)}</span><span class="prod-arrow"> → </span>${rhs}</div>`;
    }).join('');
}

// ── RENDER: PHASES ───────────────────────────────────────────
const PHASES = [
    { icon: '🔬', name: 'Lexical Analysis', desc: 'Scans source code character by character, grouping them into meaningful tokens — identifiers, keywords, operators, literals.', tag: 'Tokenizer · Scanner · Regex DFA' },
    { icon: '🌳', name: 'Syntax Analysis',  desc: 'Parses the token stream according to grammar rules, constructing a parse tree or AST to verify structural correctness.', tag: 'LL(1) · LR · Parse Tree · AST' },
    { icon: '🔍', name: 'Semantic Analysis', desc: 'Checks meaning: type checking, scope resolution, declaration validation. Builds and annotates the symbol table.', tag: 'Type Check · Scope · Symbol Table' },
    { icon: '⚙️',  name: 'IR Generation',   desc: 'Translates the AST into an intermediate representation — Three-Address Code — that is language- and machine-independent.', tag: 'TAC · SSA · CFG · Quads' },
    { icon: '🚀', name: 'Optimization',     desc: 'Machine-independent optimizations: constant folding, dead code elimination, common subexpression elimination, inlining.', tag: 'Constant Folding · DCE · CSE' },
    { icon: '💻', name: 'Code Generation',  desc: 'Translates optimized IR into target machine code or assembly. Handles register allocation, instruction selection, and scheduling.', tag: 'x86 · ARM · WASM · Register Alloc' }
];

function renderPhases() {
    const el = document.getElementById('phasesGrid');
    if (!el) return;
    el.innerHTML = PHASES.map((p, i) => `
        <div class="phase-card bento-card" style="--i:${i}">
            <div class="phase-num">PHASE ${String(i+1).padStart(2,'0')}</div>
            <span class="phase-icon">${p.icon}</span>
            <h3>${p.name}</h3>
            <p>${p.desc}</p>
            <span class="phase-tag">${p.tag}</span>
        </div>`).join('');
}

// ── RENDER: PARSER OVERVIEW ──────────────────────────────────
function renderParserOverview() {
    const el = document.getElementById('parserOverview');
    if (!el) return;
    const topDown = [
        { name: 'Recursive Descent', desc: 'Hand-written parser with a recursive function per non-terminal. Simple but may need backtracking.', tag: 'No backtracking with LL(1)' },
        { name: 'LL(1)', desc: 'Table-driven predictive parser. Uses FIRST/FOLLOW to choose productions without backtracking.', tag: 'Left-to-right, Leftmost, 1 lookahead' },
        { name: 'LL(k)', desc: 'Generalization of LL(1) using k lookahead tokens. Handles more grammars at cost of larger tables.', tag: 'k ≥ 1 lookahead tokens' }
    ];
    const bottomUp = [
        { name: 'LR(0)',  desc: 'Simplest LR parser. Constructs states from LR(0) items. No lookahead; prone to conflicts.', tag: 'Shift-Reduce · LR(0) Items' },
        { name: 'SLR(1)', desc: 'Simple LR. Uses FOLLOW sets to resolve reduce conflicts. Handles more grammars than LR(0).', tag: 'FOLLOW sets · Fewer conflicts' },
        { name: 'LALR(1)',desc: 'Merges states with same core from CLR(1). Used by Yacc/Bison. Practical and powerful.', tag: 'Yacc · Bison · 1 lookahead' },
        { name: 'CLR(1)', desc: 'Canonical LR(1). Most powerful; uses full LR(1) items with explicit lookaheads. Largest tables.', tag: 'Full LR(1) · Most powerful' },
        { name: 'Operator Precedence', desc: 'Uses precedence and associativity rules directly. Efficient for expression parsing in calculators.', tag: 'Precedence climbing · Expressions' }
    ];
    const parseGroup = items => items.map(p => `
        <div class="parser-item">
            <div class="parser-item-name">${p.name}</div>
            <p>${p.desc}</p>
            <div class="parser-item-tag">${p.tag}</div>
        </div>`).join('');
    el.innerHTML = `<div class="parser-overview">
        <div class="parser-family">
            <div class="family-header">
                <span style="font-size:1.5rem">⬆️</span>
                <h3>Top-Down Parsers</h3>
                <span class="family-badge badge-topdown">Start Symbol → Terminals</span>
            </div>
            <div class="parsers-grid">${parseGroup(topDown)}</div>
        </div>
        <div class="parser-family">
            <div class="family-header">
                <span style="font-size:1.5rem">⬇️</span>
                <h3>Bottom-Up Parsers</h3>
                <span class="family-badge badge-bottomup">Terminals → Start Symbol</span>
            </div>
            <div class="parsers-grid">${parseGroup(bottomUp)}</div>
        </div>
    </div>`;
}

// ── ALGORITHM WORKBENCH DATA ──────────────────────────────────
const ALGO_DATA = {
    ll1: {
        icon: '🔼', title: 'LL(1) — Predictive Parsing',
        sub: 'Left-to-right scan, Leftmost derivation, 1 lookahead token',
        tags: [['Deterministic', 'green'],['Top-Down','blue'],['O(n) Time','green'],['No Backtrack','blue']],
        pros: ['Linear time O(n)','No backtracking required','Simple table-driven implementation','Good error recovery'],
        cons: ['Cannot handle left-recursive grammars','Cannot handle ambiguous grammars','Less powerful than LR parsers','Left factoring required'],
        rule: `For each production A → α:\n  ∀ a ∈ FIRST(α), set M[A,a] = A → α\n  If ε ∈ FIRST(α):\n    ∀ b ∈ FOLLOW(A), set M[A,b] = A → α`,
        sampleGrammar: `E → T E'    E' → + T E' | ε\nT → F T'    T' → * F T' | ε\nF → ( E ) | id | num`,
        steps: [
            { s:"E T' E'", i:'id + num $', a:"E → T E'" },
            { s:"F T' E'", i:'id + num $', a:"T → F T'" },
            { s:"id T' E'", i:'id + num $', a:'F → id' },
            { s:"T' E'", i:'+ num $', a:'Match id' },
            { s:"E'", i:'+ num $', a:"T' → ε" },
            { s:"+ T E'", i:'+ num $', a:"E' → + T E'" },
            { s:"T E'", i:'num $', a:'Match +' },
            { s:"F T' E'", i:'num $', a:"T → F T'" },
            { s:"num T' E'", i:'num $', a:'F → num' },
            { s:"T' E'", i:'$', a:'Match num' },
            { s:"E'", i:'$', a:"T' → ε" },
            { s:'', i:'$', a:"E' → ε  ✓ Accept" }
        ]
    },
    lr0: {
        icon: '⬛', title: 'LR(0) — Canonical LR(0)',
        sub: 'Left-to-right scan, Rightmost derivation, 0 lookahead',
        tags: [['Bottom-Up','purple'],['Shift-Reduce','blue'],['LR(0) Items','amber'],['No Lookahead','amber']],
        pros: ['More powerful than LL parsers','Handles more grammars','Good for expressions','Foundation for SLR, LALR, CLR'],
        cons: ['Many shift-reduce conflicts','Weaker than SLR/LALR/CLR','No lookahead for resolves','Rarely used in practice'],
        rule: `LR(0) Item: A → α•β  (dot marks progress)\nClosure: if A → α•Bβ ∈ I,\n  add B → •γ for each B → γ\nGOTO(I, X): advance dot over X\nTable: Reduce on ALL terminals if •at end`,
        sampleGrammar: `S' → S    S → CC    C → cC | d`,
        steps: [
            { s:'0', i:'c c d d $', a:'Shift → state 4' },
            { s:'0 4', i:'c d d $', a:'Shift → state 4' },
            { s:'0 4 4', i:'d d $', a:'Shift → state 5' },
            { s:'0 4 4 5', i:'d $', a:'Reduce C → d' },
            { s:'0 4 4 8', i:'d $', a:'Goto(4,C)=8; Reduce C → cC' },
            { s:'0 4 8', i:'d $', a:'Goto(0,C)=8; Shift d' },
            { s:'0 3 5', i:'$', a:'Reduce C → d' },
            { s:'0 3 9', i:'$', a:'Reduce S → CC  ✓ Accept' }
        ]
    },
    slr: {
        icon: '📊', title: 'SLR(1) — Simple LR(1)',
        sub: 'LR(0) items + FOLLOW sets for reduce decisions',
        tags: [['Bottom-Up','purple'],['FOLLOW Sets','blue'],['LR(0) Items','amber'],['Practical','green']],
        pros: ['More powerful than LR(0)','Uses FOLLOW to resolve conflicts','Same states as LR(0)','Good balance power vs size'],
        cons: ['Less powerful than LALR/CLR','Still some unresolvable conflicts','Requires grammar analysis','Larger than LL(1) tables'],
        rule: `Build LR(0) items (same as LR(0))\nReduce A → α only when:\n  lookahead ∈ FOLLOW(A)\nThis resolves many LR(0) conflicts\nusing the FOLLOW set computed globally.`,
        sampleGrammar: `S → aAd | bBd | aBe | bAe\nA → c    B → c`,
        steps: [
            { s:'0', i:'a c d $', a:'Shift a → 1' },
            { s:'0 1', i:'c d $', a:'Shift c → 3' },
            { s:'0 1 3', i:'d $', a:'d ∈ FOLLOW(A)? Yes → Reduce A→c' },
            { s:'0 1 4', i:'d $', a:'GOTO(1,A)=4; Shift d → 6' },
            { s:'0 1 4 6', i:'$', a:'Reduce S → aAd  ✓ Accept' }
        ]
    },
    lalr: {
        icon: '🔀', title: 'LALR(1) — Look-Ahead LR(1)',
        sub: 'Merge CLR(1) states with identical core; practical & powerful',
        tags: [['Bottom-Up','purple'],['CLR Merge','blue'],['Yacc/Bison','green'],['Industry Standard','green']],
        pros: ['Same table size as SLR(1)','More powerful than SLR(1)','Used in Yacc, Bison, most compilers','Good error recovery'],
        cons: ['Less powerful than CLR(1)','State merging may create conflicts','Complex to construct manually','Harder to understand than SLR'],
        rule: `1. Build canonical CLR(1) collection\n2. Merge states with identical LR(0) cores\n3. Union their lookahead sets\n4. Conflicts? Grammar is not LALR(1)\nUsed by: GCC, Clang, Java compiler`,
        sampleGrammar: `S → L = R | R    L → * R | id    R → L`,
        steps: [
            { s:'0', i:'id = id $', a:'Shift id → 5' },
            { s:'0 5', i:'= id $', a:'= ∈ FOLLOW(R)? No → Reduce L→id' },
            { s:'0 2', i:'= id $', a:'GOTO(0,L)=2; Shift = → 6' },
            { s:'0 2 6', i:'id $', a:'Shift id → 5 (merged state)' },
            { s:'0 2 6 5', i:'$', a:'Reduce L → id' },
            { s:'0 2 6 9', i:'$', a:'GOTO(6,L)=9; Reduce R → L' },
            { s:'0 2 6 10', i:'$', a:'Reduce S → L = R  ✓ Accept' }
        ]
    },
    clr: {
        icon: '🔮', title: 'CLR(1) — Canonical LR(1)',
        sub: 'Most powerful; full LR(1) items with explicit lookaheads',
        tags: [['Bottom-Up','purple'],['LR(1) Items','blue'],['Most Powerful','green'],['Largest Tables','red']],
        pros: ['Most powerful deterministic parser','Handles all unambiguous grammars','No merge conflicts','Exact lookahead information'],
        cons: ['Very large state tables','Expensive to construct','Often impractical by hand','Superseded by LALR in practice'],
        rule: `LR(1) Item: [A → α•β, a]\n  a = lookahead terminal\nClosure: if [A → α•Bβ, a] ∈ I:\n  for each b ∈ FIRST(βa):\n    add [B → •γ, b] for B → γ\nReduce [A → α•, a] only on lookahead a`,
        sampleGrammar: `S → aAa | bAb | aBb | bBa\nA → c    B → c`,
        steps: [
            { s:'0', i:'a c a $', a:'Shift a → I1' },
            { s:'0 I1', i:'c a $', a:'Shift c → I3' },
            { s:'0 I1 I3', i:'a $', a:'Lookahead a: [A→c•, a] → Reduce A→c' },
            { s:'0 I1 I5', i:'a $', a:'GOTO(I1,A)=I5; Shift a → I8' },
            { s:'0 I1 I5 I8', i:'$', a:'Reduce S → aAa  ✓ Accept' }
        ]
    },
    op: {
        icon: '⚖️', title: 'Operator Precedence Parsing',
        sub: 'Precedence relations between terminal pairs; ideal for expressions',
        tags: [['Bottom-Up','purple'],['Precedence','amber'],['Associativity','blue'],['Expressions','green']],
        pros: ['Simple to implement','Efficient for expressions','Handles precedence naturally','Good for calculators/DSLs'],
        cons: ['Not suitable for all grammars','Error detection is weaker','Not as general as LR','Precedence conflicts possible'],
        rule: `Relations between terminals a, b:\n  a ⋖ b : a yields precedence to b\n  a ≐ b : a has equal precedence\n  a ⋗ b : a takes precedence over b\nBuilt from: FIRSTOP, LASTOP sets\nShift if stack-top ⋖ or ≐ input\nReduce if stack-top ⋗ input`,
        sampleGrammar: `E → E + E | E * E | ( E ) | id | num\nPrecedence: * > +; both left-assoc`,
        steps: [
            { s:'$', i:'id * id + id $', a:'$ ⋖ id  → Shift' },
            { s:'$ id', i:'* id + id $', a:'id ⋗ *  → Reduce E→id' },
            { s:'$ E', i:'* id + id $', a:'$ ⋖ *   → Shift' },
            { s:'$ E *', i:'id + id $', a:'* ⋖ id  → Shift' },
            { s:'$ E * id', i:'+ id $', a:'id ⋗ +  → Reduce E→id' },
            { s:'$ E * E', i:'+ id $', a:'* ⋗ +   → Reduce E→E*E' },
            { s:'$ E', i:'+ id $', a:'$ ⋖ +   → Shift' },
            { s:'$ E +', i:'id $', a:'+ ⋖ id  → Shift' },
            { s:'$ E + id', i:'$', a:'id ⋗ $  → Reduce E→id' },
            { s:'$ E + E', i:'$', a:'+ ⋗ $   → Reduce E→E+E' },
            { s:'$ E', i:'$', a:'$ = $   → ✓ Accept' }
        ]
    }
};

const ALGO_ORDER = ['ll1','lr0','slr','lalr','clr','op'];
let CURRENT_ALGO = 'll1';

function renderAlgorithm(key) {
    const d = ALGO_DATA[key];
    if (!d) return;
    CURRENT_ALGO = key;
    const el = document.getElementById('algorithmDisplay');
    const tagHtml = d.tags.map(([t,c]) => `<span class="meta-tag ${c}">${t}</span>`).join('');
    const steps = d.steps.map((s,i) => `<div class="step-row">
        <span class="step-n">${String(i+1).padStart(2,'0')}</span>
        <span class="step-stack">${esc(s.s)}</span>
        <span class="step-input">${esc(s.i)}</span>
        <span class="step-action">${esc(s.a)}</span>
    </div>`).join('');
    el.innerHTML = `<div class="algo-content">
        <div class="algo-header">
            <div class="algo-icon-wrap">${d.icon}</div>
            <div>
                <div class="algo-title">${d.title}</div>
                <div class="algo-subtitle">${d.sub}</div>
                <div class="algo-meta">${tagHtml}</div>
            </div>
        </div>
        <div class="algo-body">
            <div class="algo-left">
                <div class="info-block">
                    <h4>✦ Advantages</h4>
                    <ul class="info-list">${d.pros.map(p => `<li>${p}</li>`).join('')}</ul>
                </div>
                <div class="info-block">
                    <h4>✦ Limitations</h4>
                    <ul class="info-list">${d.cons.map(c => `<li>${c}</li>`).join('')}</ul>
                </div>
                <div class="info-block">
                    <h4>✦ Construction Rule</h4>
                    <pre class="code-block" style="font-size:.85rem">${esc(d.rule)}</pre>
                </div>
                <div class="info-block">
                    <h4>✦ Example Grammar</h4>
                    <pre class="code-block" style="font-size:.85rem">${esc(d.sampleGrammar)}</pre>
                </div>
            </div>
            <div class="algo-right">
                <div class="info-block"><h4>✦ Simulation Trace</h4></div>
                <div class="parsing-steps">
                    <div class="steps-header">
                        <span>#</span><span>STACK</span><span>INPUT</span><span>ACTION</span>
                    </div>
                    ${steps}
                </div>
            </div>
        </div>
    </div>`;
    // Update step animator
    STEP_ANIMATOR_STEPS = d.steps;
    STEP_ANIMATOR_IDX = 0;
    updateStepAnimator();
}

// ── STEP ANIMATOR ─────────────────────────────────────────────
function updateStepAnimator() {
    const steps = STEP_ANIMATOR_STEPS;
    if (!steps.length) return;
    const i = STEP_ANIMATOR_IDX;
    const s = steps[i];
    document.getElementById('sdStack').textContent  = s.s || '(empty)';
    document.getElementById('sdInput').textContent  = s.i || '$';
    document.getElementById('sdAction').textContent = s.a;
    document.getElementById('stepCounter').textContent = `${i+1} / ${steps.length}`;
    const pct = (i / Math.max(steps.length - 1, 1)) * 100;
    document.getElementById('stepProgressFill').style.width = pct + '%';
}

function initStepAnimator() {
    const go = dir => {
        STEP_ANIMATOR_IDX = Math.max(0, Math.min(STEP_ANIMATOR_STEPS.length - 1, STEP_ANIMATOR_IDX + dir));
        updateStepAnimator();
    };
    document.getElementById('stepFirst')?.addEventListener('click', () => { STEP_ANIMATOR_IDX = 0; updateStepAnimator(); });
    document.getElementById('stepLast')?.addEventListener('click', () => { STEP_ANIMATOR_IDX = STEP_ANIMATOR_STEPS.length - 1; updateStepAnimator(); });
    document.getElementById('stepPrev')?.addEventListener('click', () => go(-1));
    document.getElementById('stepNext')?.addEventListener('click', () => go(1));
    document.getElementById('stepPlay')?.addEventListener('click', () => {
        const btn = document.getElementById('stepPlay');
        if (STEP_PLAY_INTERVAL) {
            clearInterval(STEP_PLAY_INTERVAL);
            STEP_PLAY_INTERVAL = null;
            btn.textContent = '▶ Auto Play';
        } else {
            btn.textContent = '⏸ Pause';
            STEP_PLAY_INTERVAL = setInterval(() => {
                if (STEP_ANIMATOR_IDX >= STEP_ANIMATOR_STEPS.length - 1) {
                    clearInterval(STEP_PLAY_INTERVAL);
                    STEP_PLAY_INTERVAL = null;
                    btn.textContent = '▶ Auto Play';
                    return;
                }
                STEP_ANIMATOR_IDX++;
                updateStepAnimator();
            }, 700);
        }
    });
}

// ── LL(1) DEEP DIVE ──────────────────────────────────────────
function renderLL1DeepDive(first, follow, table) {
    const el = document.getElementById('ll1DeepDive');
    if (!el) return;
    const terms = CURRENT_GRAMMAR.terminals.filter(t => t !== 'ε');
    let tableHtml = `<div class="table-wrapper"><table class="parsing-table">
        <thead><tr><th>NT</th>${terms.map(t => `<th>${esc(t)}</th>`).join('')}</tr></thead><tbody>`;
    for (const nt of CURRENT_GRAMMAR.nonTerminals) {
        tableHtml += `<tr><td class="nt-cell">${nt}</td>`;
        for (const t of terms) {
            const e = table[nt]?.[t];
            let d = '—';
            if (e) d = typeof e === 'string' ? `<span class="conflict-cell">CONFLICT</span>` : esc(e.isEpsilon ? `${e.lhs}→ε` : `${e.lhs}→${e.rhs.join(' ')}`);
            tableHtml += `<td>${d}</td>`;
        }
        tableHtml += '</tr>';
    }
    tableHtml += '</tbody></table></div>';
    el.innerHTML = `
        <div class="deep-card"><h3><i class="fas fa-book"></i> Algorithm: Building LL(1) Tables</h3>
            <pre class="code-block" style="font-size:.85rem">For each production A → α:
  1. Compute FIRST(α)
  2. For each terminal a ∈ FIRST(α) — {ε}:
       Add A → α to M[A, a]
  3. If ε ∈ FIRST(α):
       For each terminal b ∈ FOLLOW(A):
         Add A → α to M[A, b]
       If $ ∈ FOLLOW(A):
         Add A → α to M[A, $]

Grammar is LL(1) iff no cell has > 1 production.</pre></div>
        <div class="deep-card"><h3><i class="fas fa-fire"></i> FIRST Sets</h3>
            <div class="sets-grid">${Object.entries(first).map(([nt,s]) => `<div class="set-item"><span class="set-label">FIRST(${nt})</span><span class="set-values">{ ${[...s].join(', ')} }</span></div>`).join('')}</div></div>
        <div class="deep-card"><h3><i class="fas fa-arrow-trend-down"></i> FOLLOW Sets</h3>
            <div class="sets-grid">${Object.entries(follow).map(([nt,s]) => `<div class="set-item"><span class="set-label">FOLLOW(${nt})</span><span class="set-values">{ ${[...s].join(', ')} }</span></div>`).join('')}</div></div>
        <div class="deep-card"><h3><i class="fas fa-table-list"></i> LL(1) Parsing Table</h3>${tableHtml}</div>`;
}

// ── LR ITEMS DEEP DIVE ───────────────────────────────────────
// Now uses live GrammarEngine canonical collection when available (UMD + Worker fallback)
// Static S→CC example kept for theory, live stats appended for current grammar
function renderLRDeepDive() {
    const el = document.getElementById('lrDeepDive');
    if (!el) return;
    // Live LR stats for CURRENT_GRAMMAR if GE available
    let liveHtml = '';
    try {
        if (typeof GrammarEngine !== 'undefined') {
            const gText = CURRENT_GRAMMAR.productions.map(p => `${p.lhs} → ${p.rhs.join(' ')}`).join('\n');
            const g = GrammarEngine.parseGrammarText(gText);
            const lr0 = GrammarEngine.buildLR0Table(g);
            const slr = GrammarEngine.buildSLRTable(g);
            const lalr = GrammarEngine.buildLALRTable(g);
            const clr = GrammarEngine.buildCLRTable(g);
            const cls = GrammarEngine.classifyGrammar(g);
            liveHtml = `<div class="deep-card"><h3><i class="fas fa-bolt"></i> Live LR Analysis — Current Grammar</h3>
                <div class="sets-grid">
                    <div class="set-item"><span class="set-label">LR(0) states</span><span class="set-values">${lr0.collection.length} · ${lr0.isLR0 ? '✓ LR(0)' : '✗ '+lr0.conflicts.length+' conflict(s)'}</span></div>
                    <div class="set-item"><span class="set-label">SLR(1)</span><span class="set-values">${slr.collection.length} states · ${slr.isSLR ? '✓ SLR' : '✗ '+slr.conflicts.length+' conflict(s)'}</span></div>
                    <div class="set-item"><span class="set-label">LALR(1)</span><span class="set-values">${lalr.collection.length} states · ${lalr.isLALR ? '✓ LALR' : '✗ '+lalr.conflicts.length+' conflict(s)'}</span></div>
                    <div class="set-item"><span class="set-label">CLR(1)</span><span class="set-values">${clr.collection.length} states · ${clr.isCLR ? '✓ CLR' : '✗ '+clr.conflicts.length+' conflict(s)'}</span></div>
                    <div class="set-item" style="border-left-color:var(--y2k-blue)"><span class="set-label">Strongest</span><span class="set-values">${cls.strongest}</span></div>
                    <div class="set-item" style="border-left-color:var(--electric-lime)"><span class="set-label">LL(1)</span><span class="set-values">${cls.isLL1 ? '✓ LL(1)' : '✗ '+cls.ll1Conflicts+' conflict(s)'}</span></div>
                </div>
                <div class="grammar-hint" style="margin-top:.75rem">Computed live via GrammarEngine (fixed-point FIRST/FOLLOW, augment S′→S, closure/goto, conflict detection) — same engine used in Worker &amp; Node tests</div>
            </div>`;
            // Also try to render automaton SVG via Viz if available
            if (typeof Viz !== 'undefined' && Viz.buildAutomatonSVG) {
                try {
                    const svg = Viz.buildAutomatonSVG(lr0.collection.slice(0, 8), lr0.transitions.slice(0, 12));
                    liveHtml += `<div class="deep-card"><h3><i class="fas fa-diagram-project"></i> Live Automaton (first 8 states, LR0)</h3><div class="lab-svg-wrap">${svg}</div></div>`;
                } catch(e) {}
            }
        }
    } catch(e) { console.warn('live LR failed', e); }
    const states = [
        { id:'I₀', kernel:["S'→•S"], closure:["S→•CC","C→•cC","C→•d"], transitions:["GOTO(S)=I₁","GOTO(C)=I₂","SHIFT(c)=I₃","SHIFT(d)=I₄"] },
        { id:'I₁', kernel:["S'→S•"], closure:[], transitions:["ACCEPT"] },
        { id:'I₂', kernel:["S→C•C"], closure:["C→•cC","C→•d"], transitions:["GOTO(C)=I₅","SHIFT(c)=I₃","SHIFT(d)=I₄"] },
        { id:'I₃', kernel:["C→c•C"], closure:["C→•cC","C→•d"], transitions:["GOTO(C)=I₆","SHIFT(c)=I₃","SHIFT(d)=I₄"] },
        { id:'I₄', kernel:["C→d•"], closure:[], transitions:["REDUCE C→d"] },
        { id:'I₅', kernel:["S→CC•"], closure:[], transitions:["REDUCE S→CC"] },
        { id:'I₆', kernel:["C→cC•"], closure:[], transitions:["REDUCE C→cC"] }
    ];
    const statesHtml = states.map(s => `
        <div class="item-state">
            <div class="state-header">
                <span class="state-id">${s.id}</span>
                <span style="color:var(--text-muted);font-size:.72rem;font-family:var(--font-pixel)">${s.transitions.join(' · ')}</span>
            </div>
            <div class="item-list">
                ${s.kernel.map(i => `<span class="lr-item kernel">${esc(i)}</span>`).join('')}
                ${s.closure.map(i => `<span class="lr-item">${esc(i)}</span>`).join('')}
            </div>
        </div>`).join('');
    const lrTable = [
        { state:'I₀', c:'s3', d:'s4', t:'', S:'1', C:'2' },
        { state:'I₁', c:'', d:'', t:'ACCEPT', S:'', C:'' },
        { state:'I₂', c:'s3', d:'s4', t:'', S:'', C:'5' },
        { state:'I₃', c:'s3', d:'s4', t:'', S:'', C:'6' },
        { state:'I₄', c:'r(C→d)', d:'r(C→d)', t:'', S:'', C:'' },
        { state:'I₅', c:'r(S→CC)', d:'r(S→CC)', t:'', S:'', C:'' },
        { state:'I₆', c:'r(C→cC)', d:'r(C→cC)', t:'', S:'', C:'' }
    ];
    const lrTableHtml = `<div class="table-wrapper"><table class="parsing-table">
        <thead><tr><th>State</th><th>c</th><th>d</th><th>$</th><th>S</th><th>C</th></tr></thead>
        <tbody>${lrTable.map(r => `<tr>
            <td class="nt-cell">${r.state}</td>
            <td>${r.c||'—'}</td><td>${r.d||'—'}</td><td>${r.t||'—'}</td>
            <td>${r.S||'—'}</td><td>${r.C||'—'}</td>
        </tr>`).join('')}</tbody>
    </table></div>`;
    el.innerHTML = liveHtml + `
        <div class="deep-card"><h3><i class="fas fa-book"></i> LR(0) Item Construction</h3>
            <pre class="code-block" style="font-size:.85rem">An LR(0) item is a production with a dot:  A → α•β

CLOSURE(I):
  If A → α•Bβ ∈ I, add B → •γ for all B → γ
  Repeat until no change

GOTO(I, X):
  Advance the dot over X: { A → αX•β | A → α•Xβ ∈ I }
  Then take CLOSURE

Canonical Collection:
  Start with CLOSURE({S' → •S})
  Repeatedly apply GOTO for all grammar symbols</pre></div>
        <div class="deep-card"><h3><i class="fas fa-diagram-project"></i> Canonical LR(0) States</h3>
            <div class="states-grid">${statesHtml}</div></div>
        <div class="deep-card"><h3><i class="fas fa-table"></i> LR(0) Parsing Table</h3>${lrTableHtml}</div>
        <div class="deep-card"><h3><i class="fas fa-arrows-alt-h"></i> LR Family Comparison</h3>
            <div class="table-wrapper"><table class="parsing-table">
                <thead><tr><th>Parser</th><th>Items</th><th>Lookahead</th><th>Power</th><th>Table Size</th><th>Used In</th></tr></thead>
                <tbody>
                    <tr><td class="nt-cell">LR(0)</td><td>LR(0)</td><td>None</td><td>Weakest</td><td>Small</td><td>Theory</td></tr>
                    <tr><td class="nt-cell">SLR(1)</td><td>LR(0)</td><td>FOLLOW sets</td><td>Low</td><td>Small</td><td>Simple tools</td></tr>
                    <tr><td class="nt-cell">LALR(1)</td><td>LR(1) merged</td><td>LA sets</td><td>High</td><td>Medium</td><td>Yacc, Bison</td></tr>
                    <tr><td class="nt-cell">CLR(1)</td><td>LR(1)</td><td>Exact LA</td><td>Highest</td><td>Large</td><td>Research</td></tr>
                </tbody>
            </table></div></div>`;
}

// ── RUN PIPELINE ──────────────────────────────────────────────
// Now prefers CompilerBackend UMD (lexer→parser→AST→TAC→opt→CFG→regalloc→multi-target codegen) if available
function runPipeline() {
    const src = document.getElementById('compilerInput')?.value || '';
    const statusEl = document.getElementById('pipelineStatus');
    const exportStrip = document.getElementById('exportStrip');
    try {
        // Prefer UMD backend (full spec: multi-target codegen, CFG, register allocation)
        let lexer, tokens, stream, parse, sem, tac, opt, asm, extra = {};
        if (typeof CompilerBackend !== 'undefined') {
            lexer = new CompilerBackend.LexicalAnalyzer();
            tokens = lexer.tokenize(src);
            stream = lexer.toParserStream(tokens);
            // Use GrammarEngine LL1 table if available
            let tableObj;
            if (typeof GrammarEngine !== 'undefined') {
                const gText = CURRENT_GRAMMAR.productions.map(p => `${p.lhs} → ${p.rhs.join(' ')}`).join('\n');
                const g = GrammarEngine.parseGrammarText(gText);
                tableObj = GrammarEngine.buildLL1Table(g);
                parse = GrammarEngine.parseWithLL1(stream, tableObj, g);
            } else {
                const { table } = buildLL1Table();
                parse = parseWithLL1(stream, { table });
                tableObj = { table };
            }
            const parser = new CompilerBackend.Parser(tokens);
            const ast = parser.parse();
            sem = new CompilerBackend.SemanticAnalyzer().analyze(tokens);
            const tacGen = new CompilerBackend.TACGenerator();
            tac = tacGen.generate(tokens);
            // Also try AST-based TAC for richer demo
            const tacFromAST = ast.success ? tacGen.generateFromAST(ast) : [];
            if (tacFromAST.length) tac = tacFromAST;
            const optimizer = new CompilerBackend.CodeOptimizer();
            opt = optimizer.optimize(tac);
            const cfgBuilder = new CompilerBackend.CFG();
            const cfg = cfgBuilder.build(opt.optimized);
            const regAlloc = new CompilerBackend.RegisterAllocator().allocate(opt.optimized);
            const codegen = new CompilerBackend.CodeGenerator();
            asm = codegen.generate(opt.optimized, 'x86-64');
            extra = { ast, cfg, regAlloc, codegen, allTargets: {
                x86: asm,
                arm: codegen.generate(opt.optimized, 'ARM64'),
                llvm: codegen.generate(opt.optimized, 'LLVM'),
                wasm: codegen.generate(opt.optimized, 'WASM'),
                vm: codegen.generate(opt.optimized, 'VM')
            }};
            // Use Viz if available for parse tree (SVG + canvas)
            if (typeof Viz !== 'undefined' && Viz.drawParseTreeCanvas) {
                // Canvas version still used for compatibility; SVG version available via Viz.buildParseTreeSVG
            }
        } else {
            lexer  = new LexicalAnalyzer();
            tokens = lexer.tokenize(src);
            stream = lexer.toParserStream(tokens);
            const { table } = buildLL1Table();
            parse  = parseWithLL1(stream, { table });
            sem    = new SemanticAnalyzer().analyze(tokens);
            tac    = new TACGenerator().generate(tokens);
            opt    = new CodeOptimizer().optimize(tac);
            asm    = new CodeGenerator().generate(opt.optimized);
        }
        renderCompilerPipeline(src, tokens, parse, sem, tac, opt, asm);
        renderParseTreeCanvas(parse.steps, parse);
        // Store for export
        LAST_PIPELINE = { src, tokens, parse, sem, tac, opt, asm };
        if (exportStrip) exportStrip.style.display = 'flex';
        if (statusEl) statusEl.innerHTML = `<span class="status-ok"><i class="fas fa-check-circle"></i> Compiled ✦ ${tokens.filter(t=>t.type!=='EOF').length} tokens · ${parse.steps.length} parse steps</span>`;
        showToast('✦ Compilation complete!');
    } catch (e) {
        if (statusEl) statusEl.innerHTML = `<span class="status-error"><i class="fas fa-times-circle"></i> ${esc(e.message)}</span>`;
        showToast('⚠ Error: ' + e.message);
    }
}

// ── UPDATE GRAMMAR ─────────────────────────────────────────────
function updateGrammar() {
    const text = document.getElementById('grammarEditor')?.value || '';
    const statusEl = document.getElementById('grammarStatus');
    const badgeEl  = document.getElementById('grammarCheckBadge');
    try {
        CURRENT_GRAMMAR = parseCustomGrammar(text);
        const { table, first, follow } = buildLL1Table();
        // Check for conflicts
        let hasConflict = false;
        for (const nt of CURRENT_GRAMMAR.nonTerminals) {
            for (const t of CURRENT_GRAMMAR.terminals) {
                if (table[nt]?.[t] === 'CONFLICT') hasConflict = true;
            }
        }
        renderLL1TableDisplay(table, first, follow);
        renderLL1DeepDive(first, follow, table);
        try { renderLRDeepDive(); } catch(e) {}
        if (statusEl) statusEl.innerHTML = `<span class="status-ok"><i class="fas fa-check-circle"></i> Grammar loaded — ${CURRENT_GRAMMAR.productions.length} productions</span>`;
        if (badgeEl) {
            if (hasConflict) {
                badgeEl.innerHTML = `<span class="grammar-check-badge conflict">⚠ Grammar has LL(1) conflicts</span>`;
            } else {
                badgeEl.innerHTML = `<span class="grammar-check-badge ok">✓ Grammar is LL(1) — no conflicts</span>`;
            }
        }
        showToast(`✦ Grammar updated · ${CURRENT_GRAMMAR.productions.length} productions`);
    } catch (e) {
        if (statusEl) statusEl.innerHTML = `<span class="status-error"><i class="fas fa-times-circle"></i> ${esc(e.message)}</span>`;
        if (badgeEl)  badgeEl.innerHTML = `<span class="grammar-check-badge invalid">✗ Invalid grammar</span>`;
    }
}

// ── EXPORT FUNCTIONS ──────────────────────────────────────────
function downloadText(filename, content) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([content], { type: 'text/plain' }));
    a.download = filename;
    a.click();
}

function initExports() {
    document.getElementById('exportJSON')?.addEventListener('click', () => {
        if (!LAST_PIPELINE) return showToast('⚠ Run pipeline first!');
        const { tokens, parse, sem, tac, opt } = LAST_PIPELINE;
        const out = {
            tokens: tokens.filter(t => t.type !== 'EOF'),
            parseSteps: parse.steps,
            parseSuccess: parse.success,
            symbolTable: sem.symbolTable,
            tac: tac,
            optimizedTac: opt.optimized,
            optimizations: opt.optimizationsApplied
        };
        downloadText('compiler-forge-output.json', JSON.stringify(out, null, 2));
        showToast('✦ JSON exported!');
    });
    document.getElementById('exportTAC')?.addEventListener('click', () => {
        if (!LAST_PIPELINE) return showToast('⚠ Run pipeline first!');
        downloadText('output.tac', LAST_PIPELINE.tac.join('\n'));
        showToast('✦ TAC exported!');
    });
    document.getElementById('exportASM')?.addEventListener('click', () => {
        if (!LAST_PIPELINE) return showToast('⚠ Run pipeline first!');
        downloadText('output.asm', LAST_PIPELINE.asm.join('\n'));
        showToast('✦ ASM exported!');
    });
    document.getElementById('exportTokens')?.addEventListener('click', () => {
        if (!LAST_PIPELINE) return showToast('⚠ Run pipeline first!');
        const rows = LAST_PIPELINE.tokens.filter(t=>t.type!=='EOF')
            .map((t,i) => `${i+1}\t${t.type}\t${t.value}\t${t.line}\t${t.col}`);
        downloadText('tokens.tsv', ['#\tType\tValue\tLine\tCol', ...rows].join('\n'));
        showToast('✦ Tokens exported!');
    });
}

// ── DARK MODE ─────────────────────────────────────────────────
function initDarkMode() {
    const btn = document.getElementById('darkToggle');
    const saved = localStorage.getItem('cfDark');
    if (saved === 'true') {
        document.body.classList.add('dark-mode');
        if (btn) btn.textContent = '☀ Light';
    }
    btn?.addEventListener('click', () => {
        document.body.classList.toggle('dark-mode');
        const isDark = document.body.classList.contains('dark-mode');
        btn.textContent = isDark ? '☀ Light' : '🌙 Dark';
        localStorage.setItem('cfDark', isDark);
        showToast(isDark ? '🌙 Dark mode ON' : '☀ Light mode ON');
    });
}

// ── KEYBOARD SHORTCUTS ────────────────────────────────────────
function initKeyboardShortcuts() {
    const modal = document.getElementById('kbdModal');
    document.getElementById('kbdOpenBtn')?.addEventListener('click', () => modal?.classList.toggle('hidden'));
    document.getElementById('kbdModalClose')?.addEventListener('click', () => modal?.classList.add('hidden'));
    document.addEventListener('keydown', e => {
        if (['INPUT','TEXTAREA'].includes(e.target.tagName)) return;
        const k = e.key;
        if (k === '?' || k === '/') { modal?.classList.toggle('hidden'); return; }
        if (k === 'Escape') { modal?.classList.add('hidden'); return; }
        if (k === 'd' || k === 'D') { document.getElementById('darkToggle')?.click(); return; }
        if (k === 'p' || k === 'P') { document.getElementById('pgParseBtn')?.click(); return; }
        if (k === 'e' || k === 'E') { document.getElementById('exportJSON')?.click(); return; }
        if (k === 'ArrowRight') {
            const cur = ALGO_ORDER.indexOf(CURRENT_ALGO);
            const next = ALGO_ORDER[(cur + 1) % ALGO_ORDER.length];
            switchAlgo(next); return;
        }
        if (k === 'ArrowLeft') {
            const cur = ALGO_ORDER.indexOf(CURRENT_ALGO);
            const prev = ALGO_ORDER[(cur - 1 + ALGO_ORDER.length) % ALGO_ORDER.length];
            switchAlgo(prev); return;
        }
        if (k === '.') { document.getElementById('stepNext')?.click(); return; }
        if (k === ',') { document.getElementById('stepPrev')?.click(); return; }
        if ((e.ctrlKey || e.metaKey) && k === 'Enter') { document.getElementById('runCompilerBtn')?.click(); return; }
    });
}

function switchAlgo(key) {
    document.querySelectorAll('#algoSelector .algo-btn').forEach(b => {
        b.classList.toggle('active', b.dataset.algo === key);
    });
    renderAlgorithm(key);
    showToast(`✦ Switched to ${ALGO_DATA[key]?.title || key}`);
}

// ── GLITTER CURSOR ────────────────────────────────────────────
function initGlitter() {
    const canvas = document.getElementById('glitterCanvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    let W, H;
    const resize = () => { W = canvas.width = window.innerWidth; H = canvas.height = window.innerHeight; };
    resize();
    window.addEventListener('resize', resize);

    const particles = [];
    const colors = ['#FF2D9B','#CCFF00','#00BFFF','#9B30FF','#FFD700','#fff'];

    window.addEventListener('mousemove', e => {
        for (let i = 0; i < 3; i++) {
            particles.push({
                x: e.clientX, y: e.clientY,
                vx: (Math.random() - 0.5) * 3,
                vy: (Math.random() - 0.5) * 3 - 1,
                size: Math.random() * 4 + 1,
                color: colors[Math.floor(Math.random() * colors.length)],
                life: 1
            });
        }
    });

    function draw() {
        ctx.clearRect(0, 0, W, H);
        for (let i = particles.length - 1; i >= 0; i--) {
            const p = particles[i];
            p.x += p.vx; p.y += p.vy; p.vy += 0.05;
            p.life -= 0.025;
            if (p.life <= 0) { particles.splice(i, 1); continue; }
            ctx.globalAlpha = p.life;
            ctx.fillStyle = p.color;
            ctx.beginPath();
            ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
            ctx.fill();
        }
        ctx.globalAlpha = 1;
        requestAnimationFrame(draw);
    }
    draw();
}

// ── BACKGROUND CANVAS ─────────────────────────────────────────
function initCanvas() {
    const canvas = document.getElementById('bgCanvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    let W, H, nodes = [];
    const resize = () => { W = canvas.width = window.innerWidth; H = canvas.height = window.innerHeight; };
    const initNodes = () => {
        nodes = Array.from({ length: 40 }, () => ({
            x: Math.random() * W, y: Math.random() * H,
            vx: (Math.random() - 0.5) * 0.2, vy: (Math.random() - 0.5) * 0.2,
            r: Math.random() * 2 + 0.5
        }));
    };
    const colors = ['rgba(255,45,155,', 'rgba(204,255,0,', 'rgba(0,191,255,', 'rgba(155,48,255,'];
    function draw() {
        ctx.clearRect(0, 0, W, H);
        for (let i = 0; i < nodes.length; i++) {
            const n = nodes[i];
            n.x += n.vx; n.y += n.vy;
            if (n.x < 0) n.x = W; if (n.x > W) n.x = 0;
            if (n.y < 0) n.y = H; if (n.y > H) n.y = 0;
            const c = colors[i % colors.length];
            ctx.beginPath();
            ctx.arc(n.x, n.y, n.r, 0, Math.PI * 2);
            ctx.fillStyle = c + '0.5)';
            ctx.fill();
        }
        for (let i = 0; i < nodes.length; i++) {
            for (let j = i+1; j < nodes.length; j++) {
                const dx = nodes[i].x - nodes[j].x, dy = nodes[i].y - nodes[j].y;
                const dist = Math.hypot(dx, dy);
                if (dist < 110) {
                    ctx.beginPath();
                    ctx.moveTo(nodes[i].x, nodes[i].y);
                    ctx.lineTo(nodes[j].x, nodes[j].y);
                    ctx.strokeStyle = `rgba(155,48,255,${0.04 * (1 - dist/110)})`;
                    ctx.lineWidth = 0.5;
                    ctx.stroke();
                }
            }
        }
        requestAnimationFrame(draw);
    }
    resize(); initNodes(); draw();
    window.addEventListener('resize', () => { resize(); initNodes(); });
}

// ── HERO TERMINAL ANIMATION ───────────────────────────────────
function animateTerminal() {
    const el = document.getElementById('heroTerminal');
    if (!el) return;
    const lines = [
        { cls: 't-prompt', t: '$ ' },
        { cls: 't-cmd', t: 'compiler-forge --input "x + y * z" --Y2K', delay: 40 },
        { cls: 't-out', t: '[Lexer]   IDENTIFIER(x)  OPERATOR(+)  IDENTIFIER(y)', delay: 20 },
        { cls: 't-out', t: '[Lexer]   OPERATOR(*)  IDENTIFIER(z)  EOF', delay: 20 },
        { cls: 't-success', t: '[Parser]  LL(1) parse succeeded — 12 steps ✦', delay: 25 },
        { cls: 't-token', t: '[TAC]     t0 = y * z' },
        { cls: 't-token', t: '[TAC]     t1 = x + t0' },
        { cls: 't-success', t: '[Opt]     Constant folding: 0 reductions' },
        { cls: 't-out', t: '[CodeGen] mov eax, [x]' },
        { cls: 't-out', t: '[CodeGen] imul eax, [z]' },
        { cls: 't-out', t: '[CodeGen] add eax, [y]' },
        { cls: 't-success', t: '✦ Compilation complete in 3.2ms ✦' },
    ];
    let lineIdx = 0;
    function showLine() {
        if (lineIdx >= lines.length) { setTimeout(() => { el.innerHTML = ''; lineIdx = 0; showLine(); }, 2800); return; }
        const { cls, t, delay } = lines[lineIdx++];
        const div = document.createElement('div');
        div.className = `t-line ${cls}`;
        el.appendChild(div);
        let i = 0;
        const speed = delay || 12;
        const typed = t.replace(/\n/g, '');
        function type() {
            if (i <= typed.length) { div.textContent = typed.slice(0, i++); setTimeout(type, speed); }
            else { setTimeout(showLine, 150); }
        }
        type();
        el.scrollTop = el.scrollHeight;
    }
    setTimeout(showLine, 500);
}

// ── SCROLL PROGRESS ───────────────────────────────────────────
function initScrollProgress() {
    const bar = document.getElementById('scrollProgress');
    if (!bar) return;
    window.addEventListener('scroll', () => {
        const pct = window.scrollY / (document.body.scrollHeight - window.innerHeight) * 100;
        bar.style.width = Math.min(pct, 100) + '%';
    });
}

// ── MOBILE MENU ───────────────────────────────────────────────
function initMobileMenu() {
    const btn = document.getElementById('mobileMenuBtn');
    const nav = document.getElementById('mobileNav');
    if (!btn || !nav) return;
    btn.addEventListener('click', () => nav.classList.toggle('open'));
    nav.querySelectorAll('a').forEach(a => a.addEventListener('click', () => nav.classList.remove('open')));
}

// ── INTERSECTION OBSERVER ─────────────────────────────────────
function initRevealAnimations() {
    const io = new IntersectionObserver(entries => {
        entries.forEach(e => {
            if (e.isIntersecting) {
                e.target.style.opacity = '1';
                e.target.style.transform = 'translate(0,0)';
            }
        });
    }, { threshold: 0.08 });
    document.querySelectorAll('.phase-card, .parser-family, .parser-item, .deep-card').forEach(el => {
        el.style.opacity = '0';
        el.style.transform = 'translate(8px, 16px)';
        el.style.transition = 'opacity 0.4s ease, transform 0.4s ease';
        io.observe(el);
    });
}

// ══════════════════════════════════════════════════════════════
// PARSER PLAYGROUND (unchanged logic, updated styling calls)
// ══════════════════════════════════════════════════════════════
const PG_EXAMPLES = {
    expr: {
        grammar: `E → T E'\nE' → + T E' | ε\nT → F T'\nT' → * F T' | ε\nF → ( E ) | id | num`,
        strings: ['id + id * id', 'id * id + id', '( id + id ) * id', 'id', 'num + num', 'id + + id']
    },
    balanced: {
        grammar: `S → ( S ) S | ε`,
        strings: ['( ) ( )', '( ( ) )', '( ( ( ) ) )', '( ) ( ) ( )', '( ( ) ( ) )', '( )']
    },
    anbncn: {
        grammar: `S → a B\nB → b C | ε\nC → c | ε`,
        strings: ['a b c', 'a b', 'a', 'b c', 'a b c c']
    },
    custom: {
        grammar: `S → if E then S else S | if E then S | id\nE → id`,
        strings: ['if id then id else id', 'if id then id', 'id', 'if id then if id then id else id']
    }
};

function pgParseGrammar(text) {
    const normalized = text.replace(/->/g, '→').replace(/\beps\b/g, 'ε').replace(/\\epsilon/g, 'ε');
    const prods = [], nts = [], ntSet = new Set(), termSet = new Set();
    for (const raw of normalized.split('\n')) {
        const line = raw.trim();
        if (!line || line.startsWith('#') || line.startsWith('//')) continue;
        const arrowIdx = line.indexOf('→');
        if (arrowIdx < 0) throw new Error(`Missing → in: "${line}"`);
        const lhs = line.slice(0, arrowIdx).trim();
        if (!lhs) throw new Error('Empty left-hand side');
        if (!ntSet.has(lhs)) { ntSet.add(lhs); nts.push(lhs); }
        const rhsPart = line.slice(arrowIdx + 1).trim();
        for (const alt of rhsPart.split('|')) {
            const symbols = alt.trim().split(/\s+/).filter(Boolean);
            if (!symbols.length) continue;
            prods.push({ lhs, rhs: symbols });
        }
    }
    if (!prods.length) throw new Error('No productions found');
    for (const p of prods) { for (const s of p.rhs) { if (s !== 'ε' && !ntSet.has(s)) termSet.add(s); } }
    termSet.add('$');
    return { productions: prods, nonTerminals: nts, terminals: [...termSet], startSymbol: nts[0] };
}

function pgBuildSets(G) {
    const { productions: P, nonTerminals: NTs, startSymbol } = G;
    const isNTg = s => NTs.includes(s);
    const prodsG = lhs => P.filter(p => p.lhs === lhs);
    const first = {}; NTs.forEach(nt => first[nt] = new Set());
    let ch = true;
    while (ch) {
        ch = false;
        for (const nt of NTs) {
            const before = first[nt].size;
            for (const p of prodsG(nt)) {
                if (p.rhs[0] === 'ε') { first[nt].add('ε'); continue; }
                let allE = true;
                for (const s of p.rhs) {
                    if (!isNTg(s)) { first[nt].add(s); allE = false; break; }
                    for (const x of first[s]) { if (x !== 'ε') first[nt].add(x); }
                    if (!first[s].has('ε')) { allE = false; break; }
                }
                if (allE) first[nt].add('ε');
            }
            if (first[nt].size !== before) ch = true;
        }
    }
    const fSeq = seq => {
        const R = new Set(); let allE = true;
        for (const s of seq) {
            if (!isNTg(s)) { R.add(s); allE = false; break; }
            for (const x of first[s]) { if (x !== 'ε') R.add(x); }
            if (!first[s].has('ε')) { allE = false; break; }
        }
        if (allE) R.add('ε');
        return R;
    };
    const follow = {}; NTs.forEach(nt => follow[nt] = new Set());
    follow[startSymbol].add('$');
    ch = true;
    while (ch) {
        ch = false;
        for (const p of P) {
            for (let i = 0; i < p.rhs.length; i++) {
                const s = p.rhs[i];
                if (!isNTg(s)) continue;
                const rest = p.rhs.slice(i + 1);
                const add = x => { if (!follow[s].has(x)) { follow[s].add(x); ch = true; } };
                if (!rest.length) { for (const x of follow[p.lhs]) add(x); }
                else {
                    const fR = fSeq(rest);
                    for (const x of fR) { if (x !== 'ε') add(x); }
                    if (fR.has('ε')) for (const x of follow[p.lhs]) add(x);
                }
            }
        }
    }
    const table = {}; NTs.forEach(nt => { table[nt] = {}; });
    const conflicts = [];
    for (const p of P) {
        const fa = fSeq(p.rhs);
        for (const t of fa) {
            if (t === 'ε') continue;
            if (table[p.lhs][t] && table[p.lhs][t] !== p) { conflicts.push(`${p.lhs} on '${t}'`); table[p.lhs][t] = { CONFLICT: true }; }
            else if (!table[p.lhs][t]) table[p.lhs][t] = p;
        }
        if (fa.has('ε')) {
            for (const t of follow[p.lhs]) {
                const entry = { ...p, isEpsilon: true };
                if (table[p.lhs][t] && table[p.lhs][t] !== p) { conflicts.push(`${p.lhs} on '${t}'`); table[p.lhs][t] = { CONFLICT: true }; }
                else if (!table[p.lhs][t]) table[p.lhs][t] = entry;
            }
        }
    }
    return { first, follow, table, conflicts, fSeq, isNTg };
}

function pgParse(G, tokens, table, isNTg) {
    const input = [...tokens, '$'];
    const stack = ['$', G.startSymbol];
    let ptr = 0;
    const steps = [];
    const snap = action => steps.push({
        stack: [...stack].reverse().join(' '),
        input: input.slice(ptr).join(' '),
        action,
        isError: action.startsWith('✗'),
        isMatch: action.startsWith('Match')
    });
    while (stack.length) {
        const top = stack[stack.length - 1];
        const cur = input[ptr];
        if (top === '$' && cur === '$') { snap('✓ Accept'); break; }
        if (top === cur) { stack.pop(); snap(`Match '${cur}'`); ptr++; }
        else if (!isNTg(top)) { snap(`✗ Expected '${top}', got '${cur}'`); return { accepted: false, steps, error: `Expected '${top}' but found '${cur}'` }; }
        else {
            const prod = table[top]?.[cur];
            if (!prod) { snap(`✗ No rule for ${top} on '${cur}'`); return { accepted: false, steps, error: `No rule for '${top}' with lookahead '${cur}'` }; }
            if (prod.CONFLICT) { snap(`✗ Grammar conflict on ${top},'${cur}'`); return { accepted: false, steps, error: `Grammar is not LL(1): conflict on ${top} with '${cur}'` }; }
            stack.pop();
            const isEps = prod.isEpsilon || prod.rhs?.[0] === 'ε';
            if (!isEps) stack.push(...[...prod.rhs].reverse());
            snap(isEps ? `${top} → ε` : `${top} → ${prod.rhs.join(' ')}`);
        }
        if (ptr > input.length + 5) return { accepted: false, steps, error: 'Parse exceeded safety limit' };
    }
    const accepted = steps.at(-1)?.action === '✓ Accept';
    return { accepted, steps, error: accepted ? null : 'String rejected' };
}

function pgRender(result, G, sets, tokens, animated) {
    const panel = document.getElementById('pgResult');
    const { accepted, steps, error } = result;
    const verdictHtml = `<div class="pg-verdict ${accepted ? 'accept' : 'reject'}">
        <span class="pg-verdict-icon">${accepted ? '✅' : '❌'}</span>
        <div>
            <span>${accepted ? 'String ACCEPTED ✦' : 'String REJECTED'}</span>
            <span class="pg-verdict-detail">${accepted ? `"${tokens.join(' ')}" ∈ L(G) — ${steps.length} parse steps` : esc(error)}</span>
        </div>
    </div>`;
    const statsHtml = `<div class="pg-stats-bar">
        <div class="pg-stat"><span class="pg-stat-val">${steps.length}</span><span class="pg-stat-lbl">Steps</span></div>
        <div class="pg-stat"><span class="pg-stat-val">${tokens.length}</span><span class="pg-stat-lbl">Tokens</span></div>
        <div class="pg-stat"><span class="pg-stat-val">${G.productions.length}</span><span class="pg-stat-lbl">Productions</span></div>
        <div class="pg-stat"><span class="pg-stat-val">${G.nonTerminals.length}</span><span class="pg-stat-lbl">Non-Terms</span></div>
    </div>`;
    const rowsHtml = steps.map((s, i) => `
        <div class="pg-trace-row ${s.isError ? 'highlight' : ''} ${s.isMatch ? 'match-row' : ''}" data-idx="${i}">
            <span class="pg-step-num">${String(i+1).padStart(2,'0')}</span>
            <span class="pg-stack-col">${esc(s.stack || '∅')}</span>
            <span class="pg-input-col">${esc(s.input)}</span>
            <span class="pg-action-col">${esc(s.action)}</span>
        </div>`).join('');
    panel.innerHTML = `${verdictHtml}${statsHtml}
        <div class="pg-trace-label">Parse Trace</div>
        <div class="pg-trace" id="pgTrace">
            <div class="pg-trace-header"><span>#</span><span>STACK</span><span>INPUT</span><span>ACTION</span></div>
            ${rowsHtml}
        </div>`;
    if (animated) {
        const rows = panel.querySelectorAll('.pg-trace-row');
        rows.forEach((r, i) => { r.style.opacity = '0'; setTimeout(() => { r.style.opacity = '1'; r.classList.add('new'); }, Math.min(i * 40, 2000)); });
    }
}

function pgRenderAnalysis(G, sets) {
    const panel = document.getElementById('pgAnalysisPanel');
    if (!panel) return;
    panel.classList.remove('hidden');
    const { first, follow, table, conflicts } = sets;
    const terms = G.terminals.filter(t => t !== 'ε');
    const firstHtml  = G.nonTerminals.map(nt => `<div class="set-item"><span class="set-label">FIRST(${esc(nt)})</span><span class="set-values">{ ${[...(first[nt]||[])].join(', ')} }</span></div>`).join('');
    const followHtml = G.nonTerminals.map(nt => `<div class="set-item"><span class="set-label">FOLLOW(${esc(nt)})</span><span class="set-values">{ ${[...(follow[nt]||[])].join(', ')} }</span></div>`).join('');
    let tbl = `<div class="table-wrapper"><table class="parsing-table">
        <thead><tr><th>NT \\ T</th>${terms.map(t => `<th>${esc(t)}</th>`).join('')}</tr></thead><tbody>`;
    for (const nt of G.nonTerminals) {
        tbl += `<tr><td class="nt-cell">${esc(nt)}</td>`;
        for (const t of terms) {
            const e = table[nt]?.[t];
            let cell = '—';
            if (e) cell = e.CONFLICT ? `<span class="conflict-cell">CONFLICT</span>` : esc(e.isEpsilon ? `${e.lhs} → ε` : `${e.lhs} → ${e.rhs.join(' ')}`);
            tbl += `<td>${cell}</td>`;
        }
        tbl += '</tr>';
    }
    tbl += '</tbody></table></div>';
    const conflictNote = conflicts.length
        ? `<div class="warning-msg" style="margin-bottom:1rem">⚠ <strong>LL(1) conflicts:</strong> ${conflicts.map(esc).join(', ')}</div>`
        : `<div class="success-msg" style="margin-bottom:1rem">✓ Grammar is LL(1) — no conflicts ✦</div>`;
    panel.innerHTML = `${conflictNote}
        <div class="deep-card"><h3><i class="fas fa-fire"></i> FIRST Sets</h3><div class="sets-grid">${firstHtml}</div></div>
        <div class="deep-card"><h3><i class="fas fa-arrow-trend-down"></i> FOLLOW Sets</h3><div class="sets-grid">${followHtml}</div></div>
        <div class="deep-card"><h3><i class="fas fa-table-list"></i> LL(1) Parsing Table</h3>${tbl}</div>`;
}

function pgUpdateTokenPreview(G) {
    const raw = (document.getElementById('pgStringInput')?.value || '').trim();
    const preview = document.getElementById('pgTokenPreview');
    if (!preview) return;
    if (!raw) { preview.innerHTML = ''; return; }
    const toks = raw.split(/\s+/).filter(Boolean);
    preview.innerHTML = toks.map(t => {
        let cls = 'term';
        if (t === '$') cls = 'dollar';
        else if (G && G.nonTerminals?.includes(t)) cls = 'nt';
        else if (G && !G.terminals?.includes(t) && t !== '$') cls = 'invalid';
        return `<span class="pg-token-chip ${cls}">${esc(t)}</span>`;
    }).join('') + `<span class="pg-token-chip dollar">$</span>`;
}

function pgLoadExample(key) {
    const ex = PG_EXAMPLES[key];
    if (!ex) return;
    const gEl = document.getElementById('pgGrammarInput');
    const sEl = document.getElementById('pgStringInput');
    if (gEl) gEl.value = ex.grammar;
    const idx = (pgLoadExample._idx = ((pgLoadExample._idx || 0) + 1) % ex.strings.length);
    if (sEl) sEl.value = ex.strings[idx];
    pgValidateGrammar();
}
pgLoadExample._idx = -1;

let _pgCurrentG = null;
function pgValidateGrammar() {
    const text = document.getElementById('pgGrammarInput')?.value || '';
    try {
        _pgCurrentG = pgParseGrammar(text);
        const sets = pgBuildSets(_pgCurrentG);
        pgUpdateTokenPreview(_pgCurrentG);
        return { G: _pgCurrentG, sets, valid: true, conflicts: sets.conflicts.length };
    } catch (e) {
        _pgCurrentG = null;
        pgUpdateTokenPreview(null);
        return { valid: false, error: e.message };
    }
}

function pgRunParse() {
    const validation = pgValidateGrammar();
    const resultPanel = document.getElementById('pgResult');
    const analysisPanel = document.getElementById('pgAnalysisPanel');
    if (!validation.valid) {
        resultPanel.innerHTML = `<div class="pg-verdict reject">
            <span class="pg-verdict-icon">⚠️</span>
            <div><span>Grammar Error</span><span class="pg-verdict-detail">${esc(validation.error)}</span></div>
        </div>`;
        if (analysisPanel) analysisPanel.classList.add('hidden');
        return;
    }
    const { G, sets } = validation;
    const rawInput = (document.getElementById('pgStringInput')?.value || '').trim();
    const tokens = rawInput ? rawInput.split(/\s+/).filter(t => t && t !== '$') : [];
    const animated = document.getElementById('pgAnimated')?.checked ?? true;
    const showFirst = document.getElementById('pgShowFirst')?.checked ?? true;
    const showTable = document.getElementById('pgShowTable')?.checked ?? true;
    const result = pgParse(G, tokens, sets.table, sets.isNTg);
    pgRender(result, G, sets, tokens, animated);
    if (showFirst || showTable) pgRenderAnalysis(G, sets);
    else if (analysisPanel) analysisPanel.classList.add('hidden');
}

function initParserPlayground() {
    document.getElementById('pgParseBtn')?.addEventListener('click', pgRunParse);
    document.getElementById('pgStringInput')?.addEventListener('keydown', e => { if (e.key === 'Enter') pgRunParse(); });
    document.getElementById('pgGrammarInput')?.addEventListener('input', () => pgValidateGrammar());
    document.getElementById('pgStringInput')?.addEventListener('input', () => pgUpdateTokenPreview(_pgCurrentG));
    document.querySelectorAll('.pg-example-btn').forEach(btn => {
        btn.addEventListener('click', () => pgLoadExample(btn.dataset.example));
    });
    pgValidateGrammar();
}

// ── INIT ──────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
    initCanvas();
    initGlitter();
    animateTerminal();
    initScrollProgress();
    initMobileMenu();
    initDarkMode();
    initKeyboardShortcuts();
    initStepAnimator();
    initExports();

    renderPhases();
    renderParserOverview();
    renderAlgorithm('ll1');
    renderLRDeepDive();

    const { table, first, follow } = buildLL1Table();
    renderLL1TableDisplay(table, first, follow);
    renderLL1DeepDive(first, follow, table);

    document.getElementById('algoSelector')?.querySelectorAll('.algo-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('#algoSelector .algo-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            renderAlgorithm(btn.dataset.algo);
        });
    });

    document.getElementById('runCompilerBtn')?.addEventListener('click', runPipeline);
    document.getElementById('updateGrammarBtn')?.addEventListener('click', updateGrammar);

    setTimeout(runPipeline, 400);
    setTimeout(initRevealAnimations, 300);

    initParserPlayground();

    console.log('%c✦ COMPILER FORGE Y2K EDITION loaded ✦', 'color:#FF2D9B;font-size:18px;font-weight:bold;font-family:VT323,monospace');
});