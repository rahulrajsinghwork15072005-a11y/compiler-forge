(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof self !== 'undefined') self.GrammarEngine = api;
  if (typeof window !== 'undefined') window.GrammarEngine = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(this, function () {
  'use strict';
  const EPS = 'ε';
  const EOF = '$';

  // ── Small set helpers ──────────────────────────────────────
  const setOf = (arr) => new Set(arr || []);
  const addAll = (target, src) => {
    let changed = false;
    for (const x of src) if (!target.has(x)) { target.add(x); changed = true; }
    return changed;
  };

  // ── Grammar parsing ────────────────────────────────────────
  // Turns grammar text like "A -> a B | c" into structured grammar.
  // Treats "ε", "eps", "epsilon", "empty" and blank RHS as epsilon. Supports "→" or "->".
  function parseGrammarText(text) {
    const productions = [];
    const lhsSet = new Set();
    const allSymbols = new Set();

    const lines = text.split('\n');
    for (let raw of lines) {
      raw = raw.trim();
      if (!raw || raw.startsWith('#') || raw.startsWith('//')) continue;
      // Normalize arrow: allow -> and →
      raw = raw.replace(/->/g, '→');
      const arrowIdx = raw.indexOf('→');
      if (arrowIdx === -1) continue;
      const lhs = raw.slice(0, arrowIdx).trim();
      const rhsPart = raw.slice(arrowIdx + 1).trim();
      if (!lhs) continue;
      lhsSet.add(lhs);
      // Split alternatives by |
      const alts = rhsPart.split('|');
      for (let alt of alts) {
        alt = alt.trim();
        if (alt === '' || alt === EPS || alt.toLowerCase() === 'eps' || alt.toLowerCase() === 'epsilon' || alt.toLowerCase() === 'empty') {
          productions.push({ lhs, rhs: [] }); // empty = epsilon
          continue;
        }
        // Tokens are split by whitespace. Keep "id", "num", etc. as single token.
        // Also handle quoted tokens? Simple split.
        const rhs = alt.split(/\s+/).filter(Boolean).map(s => {
          if (s === EPS || s.toLowerCase() === 'eps' || s.toLowerCase() === 'epsilon') return EPS;
          return s;
        });
        // If single epsilon symbol
        if (rhs.length === 1 && rhs[0] === EPS) {
          productions.push({ lhs, rhs: [] });
        } else {
          productions.push({ lhs, rhs });
          rhs.forEach(s => { if (s !== EPS) allSymbols.add(s); });
        }
        // Also keep lhs in allSymbols for later classification? But we separate.
      }
      allSymbols.add(lhs);
    }

    // Classify terminals vs non-terminals
    const nonTerminals = [...lhsSet];
    const terminalSet = new Set();
    for (const p of productions) {
      for (const s of p.rhs) {
        if (!lhsSet.has(s) && s !== EPS) terminalSet.add(s);
      }
    }
    // Also consider symbols that appear only as tokens like '+', '*', '(', ')', 'id', 'num'
    // Already covered.

    // Attach helpers to grammar object
    const g = {
      productions,
      terminals: [...terminalSet],
      nonTerminals,
      startSymbol: nonTerminals[0] || 'S',
      isNT: (sym) => lhsSet.has(sym),
      EPS,
      EOF
    };
    // Deduplicate terminals includes EOF for table building
    if (!g.terminals.includes(EOF)) g.terminals.push(EOF);
    return g;
  }

  // ── computeFirst() — which symbols can START each rule ─────
  // Fixed-point iteration: keep scanning productions until no set grows.
  function computeFirst(g) {
    const first = {};
    for (const t of g.terminals) first[t] = setOf([t]);
    for (const nt of g.nonTerminals) first[nt] = new Set();
    first[EOF] = setOf([EOF]);

    let changed = true;
    while (changed) {
      changed = false;
      for (const p of g.productions) {
        const F = first[p.lhs];
        const before = F.size;
        if (p.rhs.length === 0) { F.add(EPS); }
        else {
          let allEps = true;
          for (const s of p.rhs) {
            const fs = first[s] || setOf([s]);
            for (const x of fs) if (x !== EPS) F.add(x);
            if (!fs.has(EPS)) { allEps = false; break; }
          }
          if (allEps) F.add(EPS);
        }
        if (F.size !== before) changed = true;
      }
    }
    return first;
  }

  // Helper: FIRST of a sequence (beta)
  function firstOfSeq(beta, first) {
    const R = new Set();
    if (!beta || beta.length === 0) { R.add(EPS); return R; }
    let allEps = true;
    for (const s of beta) {
      const fs = first[s] || setOf([s]);
      for (const x of fs) if (x !== EPS) R.add(x);
      if (!fs.has(EPS)) { allEps = false; break; }
    }
    if (allEps) R.add(EPS);
    return R;
  }

  // ── computeFollow() — what can come RIGHT AFTER a non-terminal ─
  function computeFollow(g, first) {
    const follow = {};
    for (const nt of g.nonTerminals) follow[nt] = new Set();
    follow[g.startSymbol].add(EOF);

    let changed = true;
    while (changed) {
      changed = false;
      for (const p of g.productions) {
        for (let i = 0; i < p.rhs.length; i++) {
          const B = p.rhs[i];
          if (!g.isNT(B)) continue;
          const beta = p.rhs.slice(i + 1);
          const fb = firstOfSeq(beta, first);
          for (const x of fb) if (x !== EPS) { if (!follow[B].has(x)) { follow[B].add(x); changed = true; } }
          if (beta.length === 0 || fb.has(EPS)) {
            if (addAll(follow[B], follow[p.lhs])) changed = true;
          }
        }
      }
    }
    return follow;
  }

  // ── augment() — add S' → S ─────────────────────────────────
  function augment(g) {
    const augSym = g.startSymbol + "'";
    // Ensure unique
    let newStart = augSym;
    let counter = 1;
    while (g.nonTerminals.includes(newStart) || g.terminals.includes(newStart)) {
      newStart = augSym + counter++;
    }
    const newProductions = [{ lhs: newStart, rhs: [g.startSymbol] }, ...g.productions];
    const newNonTerms = [newStart, ...g.nonTerminals];
    return {
      productions: newProductions,
      terminals: [...g.terminals],
      nonTerminals: newNonTerms,
      startSymbol: newStart,
      originalStart: g.startSymbol,
      isNT: (sym) => newNonTerms.includes(sym),
      EPS,
      EOF
    };
  }

  // ── LL(1) Table with conflict detection ─────────────────────
  function buildLL1Table(g) {
    const first = computeFirst(g);
    const follow = computeFollow(g, first);
    const table = {};
    const conflicts = [];
    for (const nt of g.nonTerminals) {
      table[nt] = {};
      for (const t of g.terminals) table[nt][t] = null;
    }
    for (const p of g.productions) {
      const fa = firstOfSeq(p.rhs, first);
      for (const t of fa) {
        if (t === EPS) continue;
        const existing = table[p.lhs][t];
        if (existing && existing !== 'CONFLICT') {
          const same = existing.rhs.join(' ') === p.rhs.join(' ');
          if (!same) {
            conflicts.push({ type: 'LL1 conflict', nonTerm: p.lhs, terminal: t, existing, incoming: p });
            table[p.lhs][t] = 'CONFLICT';
          }
        } else if (!existing) {
          table[p.lhs][t] = p;
        }
        // if already CONFLICT, keep it
      }
      if (fa.has(EPS)) {
        for (const t of follow[p.lhs]) {
          const entry = { ...p, isEpsilon: true };
          const existing = table[p.lhs][t];
          if (existing && existing !== 'CONFLICT') {
            const same = existing.rhs.join(' ') === entry.rhs.join(' ') && !!existing.isEpsilon === !!entry.isEpsilon;
            if (!same) {
              conflicts.push({ type: 'LL1 FOLLOW conflict', nonTerm: p.lhs, terminal: t, existing, incoming: entry });
              table[p.lhs][t] = 'CONFLICT';
            }
          } else if (!existing) {
            table[p.lhs][t] = entry;
          }
        }
      }
    }
    const isLL1 = conflicts.length === 0;
    return { table, first, follow, conflicts, isLL1, type: isLL1 ? 'LL(1)' : 'not LL(1)' };
  }

  // ── LR Machinery ────────────────────────────────────────────
  // Item: { lhs, rhs, dot, lookahead?: Set|string }  dot = position of •
  function itemToString(it) {
    const before = it.rhs.slice(0, it.dot).join(' ');
    const after = it.rhs.slice(it.dot).join(' ');
    const dotStr = before ? before + ' • ' + after : '• ' + after;
    const rhsStr = it.rhs.length === 0 ? '• ' + EPS : dotStr.trim();
    const la = it.lookahead ? `, ${[...(it.lookahead instanceof Set ? it.lookahead : [it.lookahead])].join('/')}` : '';
    return `${it.lhs} → ${rhsStr}${la}`;
  }

  function itemsEqual(a, b) {
    return a.lhs === b.lhs && a.dot === b.dot && a.rhs.join('\u0001') === b.rhs.join('\u0001') &&
      ((a.lookahead instanceof Set && b.lookahead instanceof Set && a.lookahead.size === b.lookahead.size && [...a.lookahead].every(x => b.lookahead.has(x))) ||
       a.lookahead === b.lookahead || (!a.lookahead && !b.lookahead));
  }

  function closure(items, g, first) {
    // LR(0) or LR(1) closure depending on whether items have lookahead
    const isLR1 = items.some(it => it.lookahead !== undefined);
    const closureSet = [...items];
    const seen = new Set(closureSet.map(itemToString));
    let added = true;
    while (added) {
      added = false;
      const snapshot = [...closureSet];
      for (const it of snapshot) {
        if (it.dot >= it.rhs.length) continue;
        const B = it.rhs[it.dot];
        if (!g.isNT(B)) continue;
        const beta = it.rhs.slice(it.dot + 1);
        // For LR(0): just add B -> •γ
        // For LR(1): lookahead = FIRST(beta + lookahead)
        let lookaheads = [EPS]; // dummy for LR0
        if (isLR1) {
          const laSet = it.lookahead instanceof Set ? it.lookahead : setOf([it.lookahead || EOF]);
          const newLAs = new Set();
          for (const la of laSet) {
            const seq = [...beta, la];
            const fb = firstOfSeq(seq, first);
            for (const x of fb) if (x !== EPS) newLAs.add(x);
            // If beta can derive eps and la is eps, handle? Already included via firstOfSeq with la terminal
          }
          lookaheads = [...newLAs];
        }
        for (const prod of g.productions.filter(p => p.lhs === B)) {
          if (isLR1) {
            for (const la of lookaheads) {
              const newItem = { lhs: prod.lhs, rhs: [...prod.rhs], dot: 0, lookahead: setOf([la]) };
              // Need to merge lookaheads if same core exists
              const existingIdx = closureSet.findIndex(e => e.lhs === newItem.lhs && e.rhs.join('\u0001') === newItem.rhs.join('\u0001') && e.dot === 0);
              if (existingIdx >= 0) {
                const existing = closureSet[existingIdx];
                const beforeSize = existing.lookahead.size;
                for (const x of newItem.lookahead) existing.lookahead.add(x);
                if (existing.lookahead.size !== beforeSize) {
                  // Need to reprocess because lookahead expanded
                  added = true;
                }
              } else {
                const key = itemToString(newItem);
                if (!seen.has(key)) {
                  seen.add(key);
                  closureSet.push(newItem);
                  added = true;
                }
              }
            }
          } else {
            const newItem = { lhs: prod.lhs, rhs: [...prod.rhs], dot: 0 };
            const key = itemToString(newItem);
            if (!seen.has(key)) {
              seen.add(key);
              closureSet.push(newItem);
              added = true;
            }
          }
        }
      }
    }
    return closureSet;
  }

  function gotoState(items, symbol, g, first) {
    const moved = [];
    for (const it of items) {
      if (it.dot < it.rhs.length && it.rhs[it.dot] === symbol) {
        moved.push({ lhs: it.lhs, rhs: [...it.rhs], dot: it.dot + 1, lookahead: it.lookahead ? new Set(it.lookahead) : undefined });
      }
    }
    if (moved.length === 0) return null;
    return closure(moved, g, first);
  }

  function canonicalCollection(g, useLookahead = false) {
    const ag = augment(g);
    const first = computeFirst(ag);
    const startItem = useLookahead
      ? [{ lhs: ag.startSymbol, rhs: [ag.originalStart], dot: 0, lookahead: setOf([EOF]) }]
      : [{ lhs: ag.startSymbol, rhs: [ag.originalStart], dot: 0 }];
    const startClosure = closure(startItem, ag, first);
    const collection = [startClosure];
    const transitions = []; // { from, symbol, to }
    const seenStrings = new Set([collectionToString(startClosure)]);

    let idx = 0;
    while (idx < collection.length) {
      const state = collection[idx];
      const symbols = new Set();
      for (const it of state) {
        if (it.dot < it.rhs.length) symbols.add(it.rhs[it.dot]);
      }
      for (const sym of symbols) {
        const next = gotoState(state, sym, ag, first);
        if (!next) continue;
        const key = collectionToString(next);
        let toIdx = collection.findIndex(c => collectionToString(c) === key);
        if (toIdx === -1) {
          toIdx = collection.length;
          collection.push(next);
          seenStrings.add(key);
        }
        transitions.push({ from: idx, symbol: sym, to: toIdx });
      }
      idx++;
    }
    return { collection, transitions, augmented: ag, first };
  }

  function collectionToString(collection) {
    // Sorted item strings for canonical comparison
    return [...collection].map(itemToString).sort().join(' | ');
  }

  // Build LR(0) automaton + table with conflict detection
  function buildLR0Table(g) {
    const { collection, transitions, augmented } = canonicalCollection(g, false);
    const terminals = g.terminals;
    const nonTerms = g.nonTerminals;
    const allSymbols = [...terminals.filter(t => t !== EPS), ...nonTerms];
    // Table: state -> { action: { terminal: {type, ...} }, goto: { nonTerm: state } }
    const action = collection.map(() => ({}));
    const gotoT = collection.map(() => ({}));
    const conflicts = [];

    // Fill shift/goto from transitions
    for (const tr of transitions) {
      if (augmented.isNT(tr.symbol)) {
        if (gotoT[tr.from][tr.symbol] !== undefined && gotoT[tr.from][tr.symbol] !== tr.to) {
          conflicts.push({ type: 'goto conflict', state: tr.from, symbol: tr.symbol });
        }
        gotoT[tr.from][tr.symbol] = tr.to;
      } else {
        if (action[tr.from][tr.symbol] && action[tr.from][tr.symbol].type !== 'shift') {
          conflicts.push({ type: 'shift conflict', state: tr.from, symbol: tr.symbol, existing: action[tr.from][tr.symbol] });
        }
        action[tr.from][tr.symbol] = { type: 'shift', to: tr.to };
      }
    }

    // Fill reduce/accept
    collection.forEach((state, i) => {
      for (const it of state) {
        if (it.dot === it.rhs.length) {
          // Completed item
          if (it.lhs === augmented.startSymbol) {
            // Accept on EOF
            if (action[i][EOF] && action[i][EOF].type !== 'accept') {
              conflicts.push({ type: 'accept conflict', state: i });
            }
            action[i][EOF] = { type: 'accept' };
          } else {
            // LR(0) reduces on ALL terminals (does not use FOLLOW - that's SLR)
            const prodIdx = g.productions.findIndex(p => p.lhs === it.lhs && p.rhs.join('\u0001') === it.rhs.join('\u0001'));
            const prod = g.productions[prodIdx] || { lhs: it.lhs, rhs: [...it.rhs] };
            for (const t of terminals) {
              if (t === EPS) continue;
              const existing = action[i][t];
              if (existing) {
                if (existing.type === 'shift') {
                  conflicts.push({ type: 'shift/reduce', state: i, terminal: t, shiftTo: existing.to, reduce: prod });
                  action[i][t] = { type: 'conflict', shiftTo: existing.to, reduce: prod, conflict: 'shift/reduce' };
                } else if (existing.type === 'reduce' && existing.prod.lhs !== prod.lhs) {
                  conflicts.push({ type: 'reduce/reduce', state: i, terminal: t, reduce1: existing.prod, reduce2: prod });
                  action[i][t] = { type: 'conflict', reduce1: existing.prod, reduce2: prod, conflict: 'reduce/reduce' };
                }
              } else {
                action[i][t] = { type: 'reduce', prod };
              }
            }
          }
        }
      }
    });

    const isLR0 = conflicts.length === 0;
    return { collection, transitions, action, goto: gotoT, conflicts, isLR0, augmented, states: collection.length };
  }

  function buildSLRTable(g) {
    const first = computeFirst(g);
    const follow = computeFollow(g, first);
    const { collection, transitions, augmented } = canonicalCollection(g, false);
    const action = collection.map(() => ({}));
    const gotoT = collection.map(() => ({}));
    const conflicts = [];

    for (const tr of transitions) {
      if (augmented.isNT(tr.symbol)) {
        gotoT[tr.from][tr.symbol] = tr.to;
      } else {
        action[tr.from][tr.symbol] = { type: 'shift', to: tr.to };
      }
    }

    collection.forEach((state, i) => {
      for (const it of state) {
        if (it.dot === it.rhs.length) {
          if (it.lhs === augmented.startSymbol) {
            action[i][EOF] = { type: 'accept' };
          } else {
            const prod = g.productions.find(p => p.lhs === it.lhs && p.rhs.join('\u0001') === it.rhs.join('\u0001')) || { lhs: it.lhs, rhs: [...it.rhs] };
            for (const t of follow[it.lhs]) {
              const existing = action[i][t];
              if (existing) {
                if (existing.type === 'shift') {
                  conflicts.push({ type: 'shift/reduce', state: i, terminal: t });
                  action[i][t] = { type: 'conflict', conflict: 'shift/reduce', shiftTo: existing.to, reduce: prod };
                } else if (existing.type === 'reduce') {
                  conflicts.push({ type: 'reduce/reduce', state: i, terminal: t });
                  action[i][t] = { type: 'conflict', conflict: 'reduce/reduce', reduce1: existing.prod, reduce2: prod };
                }
              } else {
                action[i][t] = { type: 'reduce', prod };
              }
            }
          }
        }
      }
    });

    return { collection, transitions, action, goto: gotoT, conflicts, isSLR: conflicts.length === 0, first, follow, augmented };
  }

  function buildCLRTable(g) {
    const { collection, transitions, augmented, first } = canonicalCollection(g, true);
    const action = collection.map(() => ({}));
    const gotoT = collection.map(() => ({}));
    const conflicts = [];

    for (const tr of transitions) {
      if (augmented.isNT(tr.symbol)) gotoT[tr.from][tr.symbol] = tr.to;
      else action[tr.from][tr.symbol] = { type: 'shift', to: tr.to };
    }

    collection.forEach((state, i) => {
      for (const it of state) {
        if (it.dot === it.rhs.length) {
          if (it.lhs === augmented.startSymbol) {
            for (const la of it.lookahead || [EOF]) {
              if (action[i][la] && action[i][la].type !== 'accept') conflicts.push({ type: 'accept conflict', state: i, la });
              action[i][la] = { type: 'accept' };
            }
          } else {
            const prod = g.productions.find(p => p.lhs === it.lhs && p.rhs.join('\u0001') === it.rhs.join('\u0001')) || { lhs: it.lhs, rhs: [...it.rhs] };
            for (const la of it.lookahead || []) {
              const existing = action[i][la];
              if (existing) {
                if (existing.type === 'shift') {
                  conflicts.push({ type: 'shift/reduce', state: i, terminal: la });
                  action[i][la] = { type: 'conflict', conflict: 'shift/reduce', shiftTo: existing.to, reduce: prod };
                } else if (existing.type === 'reduce') {
                  conflicts.push({ type: 'reduce/reduce', state: i, terminal: la });
                  action[i][la] = { type: 'conflict', conflict: 'reduce/reduce', reduce1: existing.prod, reduce2: prod };
                }
              } else {
                action[i][la] = { type: 'reduce', prod };
              }
            }
          }
        }
      }
    });

    return { collection, transitions, action, goto: gotoT, conflicts, isCLR: conflicts.length === 0, augmented, first };
  }

  function buildLALRTable(g) {
    // Build CLR then merge states with same core (LR0 items ignoring lookahead)
    const clr = buildCLRTable(g);
    // Group by core
    const coreMap = new Map(); // coreString -> { indices:[], mergedLookaheads }
    clr.collection.forEach((state, idx) => {
      const coreKey = state.map(it => `${it.lhs}→${it.rhs.join(' ')},${it.dot}`).sort().join('|');
      if (!coreMap.has(coreKey)) coreMap.set(coreKey, []);
      coreMap.get(coreKey).push(idx);
    });

    // Build merged collection
    const mergedCollection = [];
    const indexMap = new Map(); // old idx -> new idx
    let newId = 0;
    for (const [coreKey, indices] of coreMap.entries()) {
      // Merge lookaheads for same core items
      const mergedStateMap = new Map(); // itemKey -> item with union lookahead
      for (const idx of indices) {
        for (const it of clr.collection[idx]) {
          const key = `${it.lhs}→${it.rhs.join(' ')},${it.dot}`;
          if (!mergedStateMap.has(key)) {
            mergedStateMap.set(key, { lhs: it.lhs, rhs: [...it.rhs], dot: it.dot, lookahead: new Set(it.lookahead || []) });
          } else {
            for (const la of it.lookahead || []) mergedStateMap.get(key).lookahead.add(la);
          }
        }
        indexMap.set(idx, newId);
      }
      mergedCollection.push([...mergedStateMap.values()]);
      newId++;
    }

    // Build transitions for merged
    const mergedTransitions = [];
    const mergedAction = mergedCollection.map(() => ({}));
    const mergedGoto = mergedCollection.map(() => ({}));
    const conflicts = [];

    // Map old transitions to new
    for (const tr of clr.transitions) {
      const from = indexMap.get(tr.from);
      const to = indexMap.get(tr.to);
      if (clr.augmented.isNT(tr.symbol)) {
        mergedGoto[from][tr.symbol] = to;
      } else {
        // Shift - if conflict, keep first
        if (!mergedAction[from][tr.symbol]) mergedAction[from][tr.symbol] = { type: 'shift', to };
      }
      // Record transition if not duplicate
      if (!mergedTransitions.some(t => t.from === from && t.symbol === tr.symbol && t.to === to)) {
        mergedTransitions.push({ from, symbol: tr.symbol, to });
      }
    }

    // Add reduce/accept from merged items
    mergedCollection.forEach((state, i) => {
      for (const it of state) {
        if (it.dot === it.rhs.length) {
          if (it.lhs === clr.augmented.startSymbol) {
            for (const la of it.lookahead || []) {
              if (mergedAction[i][la] && mergedAction[i][la].type !== 'accept') conflicts.push({ type: 'accept conflict', state: i });
              mergedAction[i][la] = { type: 'accept' };
            }
          } else {
            const prod = g.productions.find(p => p.lhs === it.lhs && p.rhs.join('\u0001') === it.rhs.join('\u0001')) || { lhs: it.lhs, rhs: [...it.rhs] };
            for (const la of it.lookahead || []) {
              const existing = mergedAction[i][la];
              if (existing) {
                if (existing.type === 'shift') {
                  conflicts.push({ type: 'shift/reduce', state: i, terminal: la });
                  mergedAction[i][la] = { type: 'conflict', conflict: 'shift/reduce', shiftTo: existing.to, reduce: prod };
                } else if (existing.type === 'reduce') {
                  conflicts.push({ type: 'reduce/reduce', state: i, terminal: la });
                  mergedAction[i][la] = { type: 'conflict', conflict: 'reduce/reduce', reduce1: existing.prod, reduce2: prod };
                }
              } else {
                mergedAction[i][la] = { type: 'reduce', prod };
              }
            }
          }
        }
      }
    });

    return {
      collection: mergedCollection,
      transitions: mergedTransitions,
      action: mergedAction,
      goto: mergedGoto,
      conflicts,
      isLALR: conflicts.length === 0,
      clrCollection: clr.collection,
      augmented: clr.augmented,
      first: clr.first
    };
  }

  function buildOperatorPrecedenceTable(g) {
    // Simplified: extract operator precedence from grammar assumptions
    // Uses FIRSTOP and LASTOP-like technique for expression grammars
    const first = computeFirst(g);
    const follow = computeFollow(g, first);
    const terminals = g.terminals.filter(t => t !== EPS && t !== EOF);
    const table = {};
    for (const a of terminals) {
      table[a] = {};
      for (const b of terminals) table[a][b] = null;
    }
    // For demo: infer from productions containing operators
    // If grammar has E -> E + T | E * T style, assign * > +
    const prec = {};
    // Naive precedence assignment based on order of appearance of operators in productions
    const ops = terminals.filter(t => '+-*/^'.includes(t));
    // Assign increasing precedence based on typical math ( *,/ higher than +,- ; ^ highest)
    const precMap = { '+': 1, '-': 1, '*': 2, '/': 2, '^': 3 };
    for (const op of ops) prec[op] = precMap[op] || 1;

    for (const a of terminals) {
      for (const b of terminals) {
        if (prec[a] && prec[b]) {
          if (prec[a] < prec[b]) table[a][b] = '⋖';
          else if (prec[a] > prec[b]) table[a][b] = '⋗';
          else {
            // Same precedence: left-assoc => ⋗, right-assoc (^ => ⋖)
            table[a][b] = (a === '^') ? '⋖' : '⋗';
          }
        } else if (a === '(' && b === ')') table[a][b] = '≐';
        else if (a === '(' || b === '(') table[a][b] = '⋖';
        else if (b === ')' || a === ')') table[a][b] = '⋗';
        else table[a][b] = '⋗'; // default
      }
      table[a][EOF] = '⋗';
      table[EOF] = table[EOF] || {};
      table[EOF][a] = '⋖';
    }
    table[EOF][EOF] = '≐';

    // Add sentinel
    return { table, terminals: [...terminals, EOF], prec, first, follow };
  }

  function classifyGrammar(g) {
    const ll1 = buildLL1Table(g);
    const lr0 = buildLR0Table(g);
    const slr = buildSLRTable(g);
    const lalr = buildLALRTable(g);
    const clr = buildCLRTable(g);
    const op = buildOperatorPrecedenceTable(g);
    return {
      isLL1: ll1.isLL1,
      isLR0: lr0.isLR0,
      isSLR: slr.isSLR,
      isLALR: lalr.isLALR,
      isCLR: clr.isCLR,
      ll1Conflicts: ll1.conflicts.length,
      lr0Conflicts: lr0.conflicts.length,
      slrConflicts: slr.conflicts.length,
      lalrConflicts: lalr.conflicts.length,
      clrConflicts: clr.conflicts.length,
      strongest: clr.isCLR ? 'CLR(1)' : lalr.isLALR ? 'LALR(1)' : slr.isSLR ? 'SLR(1)' : lr0.isLR0 ? 'LR(0)' : ll1.isLL1 ? 'LL(1)' : 'not LR',
      details: { ll1, lr0, slr, lalr, clr, op }
    };
  }

  // ── Parse drivers (LL1) ─────────────────────────────────────
  function parseWithLL1(tokens, tableObj, grammar) {
    const g = grammar;
    const table = tableObj.table || tableObj;
    const input = [...tokens, EOF];
    const stack = [EOF, g.startSymbol];
    let ptr = 0;
    const steps = [];
    while (stack.length) {
      const top = stack.pop();
      const cur = input[ptr];
      if (top === cur) {
        steps.push({ stack: [...stack].reverse().join(' '), input: input.slice(ptr).join(' '), action: `Match '${cur}'` });
        ptr++;
      } else if (!g.isNT(top)) {
        steps.push({ stack: [...stack].reverse().join(' '), input: input.slice(ptr).join(' '), action: `✗ Expected '${top}' got '${cur}'` });
        return { success: false, steps, error: `Expected '${top}', got '${cur}'` };
      } else {
        const prod = table[top]?.[cur];
        if (!prod || prod === 'CONFLICT') {
          steps.push({ stack: [...stack].reverse().join(' '), input: input.slice(ptr).join(' '), action: `✗ No rule for ${top} on '${cur}'` });
          return { success: false, steps, error: `Unexpected token '${cur}' for ${top}` };
        }
        const isEps = prod.isEpsilon || prod.rhs.length === 0;
        if (!isEps) stack.push(...[...prod.rhs].reverse());
        steps.push({ stack: [...stack].reverse().join(' '), input: input.slice(ptr).join(' '), action: isEps ? `${top} → ε` : `${top} → ${prod.rhs.join(' ')}` });
      }
      if (ptr >= input.length && stack.length === 0) break;
    }
    // Build simple parse tree (list of steps)
    return { success: true, steps, tree: steps.map(s => s.action) };
  }

  // Generic LR parse driver
  function parseWithLR(tokens, lrTable, grammar) {
    const input = [...tokens, EOF];
    const stack = [0]; // state stack
    const symStack = []; // symbol stack
    let ptr = 0;
    const steps = [];
    const g = lrTable.augmented || grammar;
    while (true) {
      const state = stack[stack.length - 1];
      const cur = input[ptr];
      const act = lrTable.action[state]?.[cur];
      if (!act) {
        steps.push({ stack: stack.join(' '), input: input.slice(ptr).join(' '), action: `✗ Error: no action for state ${state} on '${cur}'` });
        return { success: false, steps, error: `No action for state ${state} on '${cur}'` };
      }
      if (act.type === 'shift') {
        steps.push({ stack: stack.join(' '), input: input.slice(ptr).join(' '), action: `Shift '${cur}' → state ${act.to}` });
        symStack.push(cur);
        stack.push(act.to);
        ptr++;
      } else if (act.type === 'reduce') {
        const prod = act.prod;
        const popLen = prod.rhs.length;
        for (let i = 0; i < popLen; i++) { stack.pop(); symStack.pop(); }
        const topState = stack[stack.length - 1];
        const gotoState = lrTable.goto[topState]?.[prod.lhs];
        steps.push({ stack: stack.join(' '), input: input.slice(ptr).join(' '), action: `Reduce ${prod.lhs} → ${prod.rhs.join(' ') || 'ε'} (goto ${gotoState})` });
        symStack.push(prod.lhs);
        if (gotoState === undefined) {
          steps.push({ stack: stack.join(' '), input: input.slice(ptr).join(' '), action: `✗ No GOTO for ${prod.lhs} from ${topState}` });
          return { success: false, steps, error: 'Goto missing' };
        }
        stack.push(gotoState);
      } else if (act.type === 'accept') {
        steps.push({ stack: stack.join(' '), input: input.slice(ptr).join(' '), action: 'Accept ✓' });
        return { success: true, steps, tree: steps.map(s => s.action) };
      } else if (act.type === 'conflict') {
        steps.push({ stack: stack.join(' '), input: input.slice(ptr).join(' '), action: `✗ Conflict ${act.conflict} at state ${state} on '${cur}'` });
        return { success: false, steps, error: `Conflict ${act.conflict}` };
      } else {
        steps.push({ stack: stack.join(' '), input: input.slice(ptr).join(' '), action: `✗ Unknown action` });
        return { success: false, steps, error: 'Unknown' };
      }
      if (steps.length > 500) {
        steps.push({ stack: '...', input: '...', action: '✗ Too many steps (possible loop)' });
        return { success: false, steps, error: 'Loop' };
      }
    }
  }

  // ── Export ──────────────────────────────────────────────────
  return {
    EPS, EOF,
    setOf, addAll,
    parseGrammarText,
    computeFirst, firstOfSeq, computeFollow,
    augment,
    buildLL1Table,
    // LR
    closure, gotoState, canonicalCollection, collectionToString, itemToString,
    buildLR0Table, buildSLRTable, buildCLRTable, buildLALRTable, buildOperatorPrecedenceTable,
    classifyGrammar,
    parseWithLL1, parseWithLR
  };
});
