// app-integration.js — glue that connects UI (script.js) to GrammarEngine, CompilerBackend, Viz, and Web Worker
// Provides environment-agnostic loading and fallback for file:// etc.
'use strict';

(function () {
  const GE = (typeof GrammarEngine !== 'undefined' ? GrammarEngine : (typeof require !== 'undefined' ? (() => { try { return require('./grammar-engine.js'); } catch(e){return null;} })() : null));
  const CB = (typeof CompilerBackend !== 'undefined' ? CompilerBackend : (typeof require !== 'undefined' ? (() => { try { return require('./compiler-backend.js'); } catch(e){return null;} })() : null));
  const VizMod = (typeof Viz !== 'undefined' ? Viz : null);
  const Lib = (typeof GrammarLibrary !== 'undefined' ? GrammarLibrary : null);

  // ── Worker management ───────────────────────────────────────
  let worker = null;
  let workerId = 0;
  const pending = new Map();

  function initWorker() {
    if (worker) return worker;
    try {
      // Only attempt if not file:// and Worker is supported
      if (typeof Worker !== 'undefined' && window.location.protocol !== 'file:') {
        worker = new Worker('parser-worker.js');
        worker.onmessage = (e) => {
          const { id, result, error } = e.data || {};
          const entry = pending.get(id);
          if (entry) {
            pending.delete(id);
            if (error) entry.reject(new Error(error));
            else entry.resolve(result);
          }
        };
        worker.onerror = (e) => {
          console.warn('Worker error, falling back to main thread', e);
          worker = null;
        };
      }
    } catch (e) {
      console.warn('Worker init failed, using main-thread fallback', e);
      worker = null;
    }
    return worker;
  }

  function analyzeInWorker(grammarText) {
    const w = initWorker();
    if (!w || !GE) {
      // Fallback: main thread
      return Promise.resolve(analyzeMainThread(grammarText));
    }
    return new Promise((resolve, reject) => {
      const id = ++workerId;
      pending.set(id, { resolve, reject });
      w.postMessage({ id, type: 'analyze', grammarText });
      // Timeout fallback after 3s
      setTimeout(() => {
        if (pending.has(id)) {
          pending.delete(id);
          console.warn('Worker timeout, fallback');
          resolve(analyzeMainThread(grammarText));
        }
      }, 3000);
    });
  }

  function analyzeMainThread(grammarText) {
    if (!GE) throw new Error('GrammarEngine not loaded');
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
    function ser(map) { const o={}; for(const k in map) o[k]=[...map[k]]; return o; }
    return {
      first: ser(first), follow: ser(follow),
      ll1: { conflicts: ll1.conflicts, isLL1: ll1.isLL1 },
      lr0: { conflicts: lr0.conflicts.length, isLR0: lr0.isLR0, states: lr0.states },
      slr: { conflicts: slr.conflicts.length, isSLR: slr.isSLR },
      lalr: { conflicts: lalr.conflicts.length, isLALR: lalr.isLALR },
      clr: { conflicts: clr.conflicts.length, isCLR: clr.isCLR },
      op: { terminals: op.terminals },
      classification,
      collectionSizes: { lr0: lr0.collection.length, slr: slr.collection.length, clr: clr.collection.length, lalr: lalr.collection.length }
    };
  }

  // ── Patch script.js globals if GE is present ─────────────────
  // Override computeFirstSets / computeFollowSets to delegate to GE for correctness verification
  function patchGlobals() {
    if (!GE) return;
    // Expose GE helpers globally for script.js to optionally use
    window.GE = GE;
    window.CB = CB;
    window.VizMod = VizMod;
    window.GrammarLib = Lib;
    window.analyzeInWorker = analyzeInWorker;
    window.analyzeMainThread = analyzeMainThread;
    // Provide adapter: buildLL1TableFromText
    window.buildLL1TableFromText = function(text) {
      const g = GE.parseGrammarText(text);
      return GE.buildLL1Table(g);
    };
    // Provide LR builders from text
    window.buildLR0FromText = function(text) {
      const g = GE.parseGrammarText(text);
      return GE.buildLR0Table(g);
    };
  }

  // Also provide compiler pipeline wrapper using CB
  function runCompilerPipeline(src) {
    if (!CB) throw new Error('CompilerBackend not loaded');
    const lexer = new CB.LexicalAnalyzer();
    const tokens = lexer.tokenize(src);
    const parser = new CB.Parser(tokens);
    const ast = parser.parse();
    const sem = new CB.SemanticAnalyzer().analyze(tokens);
    const tacGen = new CB.TACGenerator();
    const tac = tacGen.generate(tokens);
    const opt = new CB.CodeOptimizer().optimize(tac);
    const cfgBuilder = new CB.CFG();
    const cfg = cfgBuilder.build(opt.optimized);
    const regAlloc = new CB.RegisterAllocator().allocate(opt.optimized);
    const codegen = new CB.CodeGenerator();
    const asmX86 = codegen.generate(opt.optimized, 'x86-64');
    const asmARM = codegen.generate(opt.optimized, 'ARM64');
    const llvm = codegen.generate(opt.optimized, 'LLVM');
    const wasm = codegen.generate(opt.optimized, 'WASM');
    const vm = codegen.generate(opt.optimized, 'VM');
    return { tokens, ast, sem, tac, opt, cfg, regAlloc, asm: { x86: asmX86, arm: asmARM, llvm, wasm, vm } };
  }

  window.AppIntegration = {
    initWorker, analyzeInWorker, analyzeMainThread, runCompilerPipeline, patchGlobals,
    get GE() { return GE; }, get CB() { return CB; }, get Viz() { return VizMod; }
  };

  // Auto-patch on load
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', patchGlobals);
  } else {
    patchGlobals();
  }

  console.log('%c AppIntegration loaded — GE:' + !!GE + ' CB:' + !!CB + ' Viz:' + !!VizMod, 'color:#9B30FF;font-family:VT323,monospace');
})();
