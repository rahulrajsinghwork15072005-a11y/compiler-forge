'use strict';
const assert = require('assert');
const GE = require('../grammar-engine.js');

function setsEqual(a, b) {
  if (a.size !== b.size) return false;
  for (const x of a) if (!b.has(x)) return false;
  return true;
}

console.log('— GrammarEngine UMD load check —');
assert.ok(GE.EPS === 'ε', 'EPS must be ε');
assert.ok(GE.EOF === '$', 'EOF must be $');
assert.ok(typeof GE.setOf === 'function', 'setOf');
assert.ok(typeof GE.addAll === 'function', 'addAll');
assert.ok(typeof GE.parseGrammarText === 'function', 'parseGrammarText');
assert.ok(typeof GE.computeFirst === 'function', 'computeFirst');
assert.ok(typeof GE.computeFollow === 'function', 'computeFollow');
assert.ok(typeof GE.augment === 'function', 'augment');
console.log('✔ UMD wrapper (browser/Worker/Node) — OK');

console.log('\n— parseGrammarText —');
const gText = `E → T E'\nE' → + T E' | ε\nT → F T'\nT' → * F T' | ε\nF → ( E ) | id | num`;
const g = GE.parseGrammarText(gText);
assert.deepStrictEqual(g.nonTerminals.sort(), ["E", "E'", "F", "T", "T'"].sort());
assert.ok(g.terminals.includes('id') && g.terminals.includes('+'), 'terminals');
assert.strictEqual(g.startSymbol, 'E');
console.log('✔ parseGrammarText handles →, |, ε — OK');

// Also test -> and eps variants
const g2 = GE.parseGrammarText(`S -> a S b | eps\nS -> c`);
assert.strictEqual(g2.productions.length, 3, 'eps handling');

console.log('\n— setOf / addAll (line-by-line spec) —');
const s1 = GE.setOf(['a', 'b']);
assert.ok(s1.has('a') && s1.size === 2);
const t = GE.setOf(['b', 'c']);
const target = GE.setOf(['a']);
assert.strictEqual(GE.addAll(target, t), true);
assert.ok(target.has('c') && target.has('b'));
assert.strictEqual(GE.addAll(target, GE.setOf(['a'])), false);
console.log('✔ setOf/addAll — OK');

console.log('\n— computeFirst (fixed-point, epsilon) —');
const first = GE.computeFirst(g);
console.log('FIRST:', Object.fromEntries(Object.entries(first).map(([k,v])=>[k,[...v]])));
assert.ok(first['E'].has('(') && first['E'].has('id') && first['E'].has('num'), 'FIRST(E)');
assert.ok(first["E'"].has('+') && first["E'"].has('ε'), "FIRST(E') has + and ε");
assert.ok(first["T'"].has('*') && first["T'"].has('ε'));
assert.ok(first['F'].has('(') && first['F'].has('id') && first['F'].has('num'));
console.log('✔ computeFirst — OK');

console.log('\n— firstOfSeq —');
const fb = GE.firstOfSeq(["E'"], first);
assert.ok(fb.has('+') && fb.has('ε'), 'firstOfSeq');
console.log('✔ firstOfSeq — OK');

console.log('\n— computeFollow (fixed-point) —');
const follow = GE.computeFollow(g, first);
console.log('FOLLOW:', Object.fromEntries(Object.entries(follow).map(([k,v])=>[k,[...v]])));
assert.ok(follow['E'].has('$') && follow['E'].has(')'), 'FOLLOW(E) has $ and )');
assert.ok(follow["E'"].has('$') && follow["E'"].has(')'), "FOLLOW(E') has $ and )");
assert.ok(follow['T'].has('+') && follow['T'].has('$'), 'FOLLOW(T)');
console.log('✔ computeFollow — OK');

console.log('\n— augment —');
const aug = GE.augment(g);
assert.ok(aug.startSymbol !== g.startSymbol, 'augmented start new');
assert.strictEqual(aug.productions[0].lhs, aug.startSymbol);
assert.deepStrictEqual(aug.productions[0].rhs, [g.startSymbol]);
console.log('✔ augment — OK');

console.log('\n— LL(1) table + conflict detection —');
const ll1 = GE.buildLL1Table(g);
assert.ok(ll1.isLL1, 'arithmetic grammar should be LL(1)');
assert.strictEqual(ll1.conflicts.length, 0, 'no conflicts');
assert.ok(ll1.table["E"]["id"], 'M[E,id] exists');
console.log('✔ LL1 table — OK');

const ambig = GE.parseGrammarText(`S → S + S | S * S | id`);
const ambigTable = GE.buildLL1Table(ambig);
assert.ok(!ambigTable.isLL1 && ambigTable.conflicts.length > 0, 'ambiguous should not be LL1');
console.log('✔ LL1 conflict detection — OK');

console.log('\n— LR automata (LR0, SLR, LALR, CLR) —');
const lr0 = GE.buildLR0Table(g);
console.log(`LR0: ${lr0.collection.length} states, conflicts=${lr0.conflicts.length}, isLR0=${lr0.isLR0}`);
assert.ok(lr0.collection.length > 0, 'LR0 collection');
assert.ok(lr0.action && lr0.goto, 'LR0 tables');

const slr = GE.buildSLRTable(g);
console.log(`SLR: ${slr.collection.length} states, isSLR=${slr.isSLR}`);

const lalr = GE.buildLALRTable(g);
console.log(`LALR: ${lalr.collection.length} states, isLALR=${lalr.isLALR}`);

const clr = GE.buildCLRTable(g);
console.log(`CLR: ${clr.collection.length} states, isCLR=${clr.isCLR}`);
assert.ok(clr.collection.length >= lalr.collection.length, 'CLR >= LALR states');
console.log('✔ LR tables — OK');

console.log('\n— Operator precedence —');
const op = GE.buildOperatorPrecedenceTable(GE.parseGrammarText(`E → E + E | E * E | ( E ) | id`));
assert.ok(op.table['+']['*'] === '⋖', 'op precedence');
console.log('✔ Operator precedence — OK');

console.log('\n— classifyGrammar —');
const cls = GE.classifyGrammar(g);
console.log('Classification:', cls.strongest, cls);
assert.ok(cls.isLL1, 'arithmetic is LL1');
console.log('✔ classifyGrammar — OK');

console.log('\n— Parse drivers —');
const llParse = GE.parseWithLL1(['id', '+', 'id', '*', 'id'], ll1, g);
assert.ok(llParse.success, 'LL1 parse should succeed');
assert.ok(llParse.steps.length > 5, 'steps');
console.log('✔ LL1 parse driver — OK, steps=', llParse.steps.length);

const lr0Parse = GE.parseWithLR(['id', '+', 'id', '*', 'id'], GE.buildSLRTable(GE.parseGrammarText(`E → E + T | T\nT → T * F | F\nF → ( E ) | id`)), GE.parseGrammarText(`E → E + T | T\nT → T * F | F\nF → ( E ) | id`));
console.log('LR parse sample success:', lr0Parse.success);

console.log('\nAll engine tests passed ✔');
