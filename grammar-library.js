(function (root, factory) {
  const api = factory();
  if (typeof self !== 'undefined') self.GrammarLibrary = api;
  if (typeof window !== 'undefined') window.GrammarLibrary = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(this, function () {
  'use strict';
  const grammars = {
    arithmetic: {
      name: 'Arithmetic (LL1)',
      description: 'Classic expression grammar, LL(1) compliant, no left recursion',
      text: `E → T E'\nE' → + T E' | ε\nT → F T'\nT' → * F T' | ε\nF → ( E ) | id | num`
    },
    balanced: {
      name: 'Balanced Parentheses',
      description: 'S → ( S ) S | ε — not regular, needs stack',
      text: `S → ( S ) S | ε`
    },
    anbn: {
      name: 'aⁿbⁿ',
      description: 'S → a S b | ε — context-free, not regular',
      text: `S → a S b | ε`
    },
    ifelse: {
      name: 'If-Else (dangling else)',
      description: 'Demonstrates shift/reduce conflict classic',
      text: `S → if ( E ) S else S | if ( E ) S | a\nE → b`
    },
    cCompiler: {
      name: 'Mini C (statements)',
      description: 'S → S ; S | id = E | if ( E ) S else S | while ( E ) S | { S } | ε\nE → E + T | T\nT → T * F | F\nF → ( E ) | id | num',
      text: `S → S ; S | id = E | if ( E ) S else S | while ( E ) S | { S } | ε\nE → E + T | T\nT → T * F | F\nF → ( E ) | id | num`
    },
    lr0_simple: {
      name: 'LR(0) Simple (S → CC)',
      description: 'S → C C, C → c C | d — used for LR(0) item demo',
      text: `S → C C\nC → c C | d`
    },
    slr_example: {
      name: 'SLR Example',
      description: 'S → a A d | b B d | a B e | b A e, A → c, B → c — distinguishes SLR vs LALR',
      text: `S → a A d | b B d | a B e | b A e\nA → c\nB → c`
    },
    clr_example: {
      name: 'CLR Example (most powerful)',
      description: 'S → a A a | b A b | a B b | b B a, A → c, B → c — needs CLR(1)',
      text: `S → a A a | b A b | a B b | b B a\nA → c\nB → c`
    },
    lalr_classic: {
      name: 'LALR Classic (Yacc)',
      description: 'S → L = R | R, L → * R | id, R → L — used by Yacc/Bison',
      text: `S → L = R | R\nL → * R | id\nR → L`
    },
    op_expr: {
      name: 'Operator Precedence',
      description: 'E → E + E | E * E | ( E ) | id | num — ambiguous, resolved by precedence',
      text: `E → E + E | E * E | ( E ) | id | num`
    }
  };

  function get(name) { return grammars[name] || null; }
  function list() { return Object.keys(grammars).map(k => ({ id: k, ...grammars[k] })); }
  function injectExample(id) {
    const g = grammars[id];
    return g ? g.text : null;
  }

  return { grammars, get, list, injectExample };
});
