'use strict';
const assert = require('assert');
const CB = require('../compiler-backend.js');

console.log('— CompilerBackend UMD load check —');
assert.ok(CB.LexicalAnalyzer, 'LexicalAnalyzer');
assert.ok(CB.Parser, 'Parser');
assert.ok(CB.TACGenerator, 'TACGenerator');
assert.ok(CB.CodeOptimizer, 'CodeOptimizer');
assert.ok(CB.CFG, 'CFG');
assert.ok(CB.RegisterAllocator, 'RegisterAllocator');
assert.ok(CB.CodeGenerator, 'CodeGenerator');
console.log('✔ UMD — OK');

console.log('\n— Lexer —');
const lex = new CB.LexicalAnalyzer();
const tokens = lex.tokenize('x + y * 42');
console.log(tokens.map(t=>`${t.type}:${t.value}`).join(' | '));
assert.ok(tokens.some(t=>t.type==='IDENTIFIER' && t.value==='x'));
assert.ok(tokens.some(t=>t.type==='NUMBER' && t.value==='42'));
assert.ok(tokens.some(t=>t.type==='EOF'));
console.log('✔ Lexer — OK');

console.log('\n— Parser (recursive-descent) → AST —');
const parser = new CB.Parser(tokens);
const ast = parser.parse();
console.log(CB.astToString(ast));
assert.ok(ast.success, 'parse should succeed');
assert.strictEqual(ast.body.type, 'BinaryExpression');
console.log('✔ Parser → AST — OK');

console.log('\n— Semantic Analyzer —');
const sem = new CB.SemanticAnalyzer().analyze(tokens);
console.log(sem.symbolTable);
assert.ok(sem.symbolTable['x'], 'symbol table has x');
console.log('✔ Semantic — OK');

console.log('\n— TAC (three-address code) —');
const tacGen = new CB.TACGenerator();
const tac = tacGen.generate(tokens);
console.log(tac);
assert.ok(tac.length > 0, 'TAC generated');
assert.ok(tac[0].includes('='), 'TAC format');
const tacFromAST = tacGen.generateFromAST(ast);
console.log('TAC from AST:', tacFromAST);
console.log('✔ TAC — OK');

console.log('\n— Optimizer (constant folding, CSE) —');
const opt = new CB.CodeOptimizer().optimize(['t0 = 2 + 3', 't1 = t0 * x']);
console.log(opt);
assert.ok(opt.optimizationsApplied.includes('Constant Folding'), 'folding');
const opt2 = new CB.CodeOptimizer().optimize(tac);
console.log('Optimized:', opt2.optimized);
console.log('✔ Optimizer — OK');

console.log('\n— CFG —');
const cfg = new CB.CFG().build(tac);
console.log(cfg.blocks);
assert.ok(cfg.blocks.length === tac.length, 'CFG blocks');
console.log('✔ CFG — OK');

console.log('\n— Register allocation —');
const ra = new CB.RegisterAllocator().allocate(tac);
console.log(ra);
assert.ok(ra.allocation, 'allocation');
console.log('✔ RegisterAllocator — OK');

console.log('\n— Multi-target Code Generation —');
const cg = new CB.CodeGenerator();
const x86 = cg.generate(tac, 'x86-64');
console.log('x86:\n', x86.join('\n'));
assert.ok(x86.some(l=>l.includes('mov eax')), 'x86');

const arm = cg.generate(tac, 'ARM64');
console.log('\nARM64:\n', arm.join('\n'));
assert.ok(arm.some(l=>l.includes('ldr') || l.includes('mov')));

const llvm = cg.generate(tac, 'LLVM');
console.log('\nLLVM:\n', llvm.join('\n'));
assert.ok(llvm.some(l=>l.includes('define')));

const wasm = cg.generate(tac, 'WASM');
console.log('\nWASM:\n', wasm.join('\n'));
assert.ok(wasm.some(l=>l.includes('module')));

const vm = cg.generate(tac, 'VM');
console.log('\nVM:\n', vm.join('\n'));
assert.ok(vm.some(l=>l.includes('STORE')));

console.log('\n— Full pipeline —');
const src = 'a + b * (c + d)';
const toks2 = lex.tokenize(src);
const ast2 = new CB.Parser(toks2).parse();
const tac2 = new CB.TACGenerator().generate(toks2);
const opt3 = new CB.CodeOptimizer().optimize(tac2);
const all = {
  x86: new CB.CodeGenerator().generate(opt3.optimized, 'x86-64'),
  arm: new CB.CodeGenerator().generate(opt3.optimized, 'ARM64'),
  llvm: new CB.CodeGenerator().generate(opt3.optimized, 'LLVM'),
  wasm: new CB.CodeGenerator().generate(opt3.optimized, 'WASM'),
  vm: new CB.CodeGenerator().generate(opt3.optimized, 'VM')
};
console.log('Full pipeline TAC:', tac2, '→', opt3.optimized);
console.log('Targets OK:', Object.keys(all).join(', '));

console.log('\nAll backend tests passed ✔');
