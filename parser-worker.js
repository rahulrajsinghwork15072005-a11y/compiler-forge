// parser-worker.js — Web Worker for heavy analysis (LR automata, tables)
// Environment-agnostic: imports grammar-engine.js via importScripts if available, with main-thread fallback.
'use strict';

// Try to load GrammarEngine in worker context
try {
  if (typeof importScripts === 'function') {
    // In Worker, relative to worker location
    importScripts('grammar-engine.js');
  }
} catch (e) {
  // Fallback: will be loaded via main thread injection
}

self.onmessage = function (e) {
  const { id, type, grammarText, tokens, parser } = e.data || {};
  try {
    if (!self.GrammarEngine) {
      self.postMessage({ id, error: 'GrammarEngine not loaded in worker' });
      return;
    }
    const GE = self.GrammarEngine;

    if (type === 'analyze') {
      const g = GE.parseGrammarText(grammarText);
      const first = GE.computeFirst(g);
      const follow = GE.computeFollow(g, first);
      const ll1 = GE.buildLL1Table(g);
      const lr0 = GE.buildLR0Table(g);
      const slr = GE.buildSLRTable(g);
      const lalr = GE.buildLALRTable(g);
      const clr = GE.buildCLRTable(g);
      const op = GE.buildOperatorPrecedenceTable(g);
      const classification = GE.classifyGrammar(g);
      // Serialize sets for transfer (convert Sets to arrays)
      function serSets(map) {
        const o = {};
        for (const k in map) o[k] = [...map[k]];
        return o;
      }
      self.postMessage({
        id,
        result: {
          first: serSets(first),
          follow: serSets(follow),
          ll1: { conflicts: ll1.conflicts, isLL1: ll1.isLL1, type: ll1.type },
          lr0: { conflicts: lr0.conflicts.length, isLR0: lr0.isLR0, states: lr0.states },
          slr: { conflicts: slr.conflicts.length, isSLR: slr.isSLR },
          lalr: { conflicts: lalr.conflicts.length, isLALR: lalr.isLALR },
          clr: { conflicts: clr.conflicts.length, isCLR: clr.isCLR },
          op: { terminals: op.terminals },
          classification,
          collectionSizes: {
            lr0: lr0.collection.length,
            slr: slr.collection.length,
            clr: clr.collection.length,
            lalr: lalr.collection.length
          }
        }
      });
    } else if (type === 'parse') {
      const g = GE.parseGrammarText(grammarText);
      const tableObj = GE.buildLL1Table(g);
      const result = GE.parseWithLL1(tokens, tableObj, g);
      self.postMessage({ id, result });
    } else if (type === 'parseLR') {
      const g = GE.parseGrammarText(grammarText);
      let table;
      if (parser === 'lr0') table = GE.buildLR0Table(g);
      else if (parser === 'slr') table = GE.buildSLRTable(g);
      else if (parser === 'lalr') table = GE.buildLALRTable(g);
      else if (parser === 'clr') table = GE.buildCLRTable(g);
      else table = GE.buildLL1Table(g);
      const result = parser === 'll1' || !table.action ? GE.parseWithLL1(tokens, table, g) : GE.parseWithLR(tokens, table, g);
      self.postMessage({ id, result });
    } else {
      self.postMessage({ id, error: 'Unknown type ' + type });
    }
  } catch (err) {
    self.postMessage({ id, error: err.message, stack: err.stack });
  }
};

// Also support direct isWorker check
self.GrammarWorker = true;
