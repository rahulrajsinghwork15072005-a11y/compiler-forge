(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof self !== 'undefined') self.CompilerBackend = api;
  if (typeof window !== 'undefined') window.CompilerBackend = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(this, function () {
  'use strict';

  // ── LEXER ───────────────────────────────────────────────────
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
        if (t.type === 'OPERATOR' && (t.value === '+' || t.value === '*' || t.value === '-' || t.value === '/')) return t.value;
        if (t.type === 'DELIMITER' && (t.value === '(' || t.value === ')')) return t.value;
        return null;
      }).filter(Boolean);
    }
  }

  // ── RECURSIVE-DESCENT PARSER → AST ──────────────────────────
  class Parser {
    constructor(tokens) {
      this.tokens = tokens.filter(t => t.type !== 'EOF');
      this.pos = 0;
    }
    peek() { return this.tokens[this.pos] || { type: 'EOF', value: '$' }; }
    eat(val) {
      const t = this.peek();
      if (t.value === val || t.type === val) { this.pos++; return t; }
      // try type match
      if (val === 'id' && t.type === 'IDENTIFIER') { this.pos++; return t; }
      if (val === 'num' && t.type === 'NUMBER') { this.pos++; return t; }
      throw new Error(`Expected '${val}' got '${t.value}'`);
    }
    parse() {
      try {
        const node = this.parseExpr();
        if (this.pos < this.tokens.length) throw new Error(`Unexpected '${this.peek().value}'`);
        return { type: 'Program', body: node, success: true };
      } catch (e) {
        return { type: 'Program', body: null, success: false, error: e.message };
      }
    }
    parseExpr() {
      let node = this.parseTerm();
      while (this.peek().value === '+' || this.peek().value === '-') {
        const op = this.eat(this.peek().value);
        const right = this.parseTerm();
        node = { type: 'BinaryExpression', operator: op.value, left: node, right };
      }
      return node;
    }
    parseTerm() {
      let node = this.parseFactor();
      while (this.peek().value === '*' || this.peek().value === '/') {
        const op = this.eat(this.peek().value);
        const right = this.parseFactor();
        node = { type: 'BinaryExpression', operator: op.value, left: node, right };
      }
      return node;
    }
    parseFactor() {
      const t = this.peek();
      if (t.value === '(') {
        this.eat('('); const node = this.parseExpr(); this.eat(')'); return node;
      }
      if (t.type === 'IDENTIFIER') { this.eat('id'); return { type: 'Identifier', name: t.value }; }
      if (t.type === 'NUMBER') { this.eat('num'); return { type: 'Literal', value: t.value }; }
      throw new Error(`Unexpected token '${t.value}'`);
    }
  }

  // ── AST utilities ────────────────────────────────────────────
  function astToString(node, indent = 0) {
    if (!node) return 'null';
    const pad = '  '.repeat(indent);
    if (node.type === 'Identifier') return `${pad}Identifier(${node.name})`;
    if (node.type === 'Literal') return `${pad}Literal(${node.value})`;
    if (node.type === 'BinaryExpression') {
      return `${pad}BinaryExpression(${node.operator})\n${astToString(node.left, indent + 1)}\n${astToString(node.right, indent + 1)}`;
    }
    if (node.type === 'Program') return astToString(node.body, indent);
    return pad + node.type;
  }

  // ── SEMANTIC ANALYZER ───────────────────────────────────────
  class SemanticAnalyzer {
    analyze(tokens) {
      const syms = new Map();
      const errors = [];
      tokens.forEach(t => {
        if (t.type === 'IDENTIFIER' && !syms.has(t.value)) {
          syms.set(t.value, { type: 'unknown', line: t.line, declared: false });
        }
      });
      // Simple type check: number vs identifier not needed
      return { success: true, symbolTable: Object.fromEntries(syms), errors, warnings: [] };
    }
  }

  // ── THREE-ADDRESS CODE GENERATOR ─────────────────────────────
  class TACGenerator {
    constructor() { this.tmp = 0; this.instrs = []; }
    newTmp() { return `t${this.tmp++}`; }
    generateFromAST(node) {
      this.tmp = 0; this.instrs = [];
      const res = this.gen(node);
      // If result is not a temp and we have instructions, need final assignment? For expression, last temp is result
      return this.instrs;
    }
    gen(node) {
      if (!node) return null;
      if (node.type === 'Identifier' || node.type === 'Literal') return node.name || node.value;
      if (node.type === 'BinaryExpression') {
        const left = this.gen(node.left);
        const right = this.gen(node.right);
        const tmp = this.newTmp();
        this.instrs.push(`${tmp} = ${left} ${node.operator} ${right}`);
        return tmp;
      }
      if (node.type === 'Program') return this.gen(node.body);
      return null;
    }
    // Fallback shunting-yard for raw tokens (if AST fails)
    generate(tokens) {
      try {
        const parser = new Parser(tokens);
        const ast = parser.parse();
        if (ast.success && ast.body) {
          return this.generateFromAST(ast);
        }
      } catch (e) {}
      // Fallback to shunting-yard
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

  // ── CONTROL FLOW GRAPH ──────────────────────────────────────
  class CFG {
    build(instrs) {
      // Simple linear CFG: each instruction is a basic block for demo; real CFG would handle branches
      const blocks = instrs.map((instr, i) => ({
        id: `B${i}`,
        instr,
        successors: i + 1 < instrs.length ? [`B${i+1}`] : [],
        predecessors: i > 0 ? [`B${i-1}`] : []
      }));
      const edges = [];
      for (let i = 0; i < blocks.length - 1; i++) edges.push({ from: blocks[i].id, to: blocks[i+1].id });
      return { blocks, edges, entry: blocks[0]?.id || null, exit: blocks[blocks.length-1]?.id || null };
    }
    toDot(cfg) {
      const lines = ['digraph CFG {', '  rankdir=TB;', '  node [shape=box, style=filled, fillcolor="#0A0014", color="#9B30FF", fontcolor="#CCFF00", fontname="VT323"];'];
      for (const b of cfg.blocks) lines.push(`  "${b.id}" [label="${b.id}: ${b.instr}"];`);
      for (const e of cfg.edges) lines.push(`  "${e.from}" -> "${e.to}";`);
      lines.push('}');
      return lines.join('\n');
    }
  }

  // ── OPTIMIZER ───────────────────────────────────────────────
  class CodeOptimizer {
    optimize(instrs) {
      const orig = [...instrs];
      let optimized = [...instrs];
      const passes = [];

      // Pass 1: Constant folding
      const folded = [];
      let changed = false;
      for (const ins of optimized) {
        const m = ins.match(/^(\w+) = (\d+\.?\d*) ([+\-*/]) (\d+\.?\d*)$/);
        if (m) {
          const [, dst, a, op, b] = m;
          const [na, nb] = [parseFloat(a), parseFloat(b)];
          let r;
          if (op === '+') r = na + nb;
          else if (op === '-') r = na - nb;
          else if (op === '*') r = na * nb;
          else if (op === '/') r = na / nb;
          folded.push(`${dst} = ${r}  // folded ${a} ${op} ${b}`);
          changed = true;
        } else { folded.push(ins); }
      }
      if (changed) passes.push('Constant Folding');
      optimized = folded;

      // Pass 2: Copy propagation / dead code elimination (simple)
      const used = new Set();
      for (const ins of optimized) {
        const m = ins.match(/= (\w+) ([+\-*/]) (\w+)/);
        if (m) { used.add(m[1]); used.add(m[2]); }
        else {
          const m2 = ins.match(/= (\w+)$/);
          if (m2) used.add(m2[1]);
        }
      }
      const beforeDCE = optimized.length;
      // Keep all for demo; real DCE would remove unused temps assigned but never used later
      // For demo, just report if any temp not used
      const dceRemoved = 0;
      if (dceRemoved > 0) passes.push('Dead Code Elimination');

      // Pass 3: Common subexpression elimination (simple demo)
      const seen = new Map();
      const afterCSE = [];
      let cseChanged = false;
      for (const ins of optimized) {
        const m = ins.match(/^(\w+) = (.+)$/);
        if (m) {
          const expr = m[2].split('//')[0].trim();
          if (seen.has(expr)) {
            afterCSE.push(`${m[1]} = ${seen.get(expr)}  // CSE reused`);
            cseChanged = true;
          } else {
            seen.set(expr, m[1]);
            afterCSE.push(ins);
          }
        } else afterCSE.push(ins);
      }
      if (cseChanged) passes.push('Common Subexpression Elimination');
      optimized = afterCSE;

      if (passes.length === 0) passes.push('None (already optimal)');

      return {
        original: orig,
        optimized,
        optimizationsApplied: passes,
        beforeAfterDiff: orig.map((line, i) => ({ before: line, after: optimized[i] || line }))
      };
    }
  }

  // ── REGISTER ALLOCATOR ─────────────────────────────────────
  class RegisterAllocator {
    allocate(instrs) {
      // Simple graph-coloring simulation: map temps to registers
      const temps = new Set();
      for (const ins of instrs) {
        const m = ins.match(/^(\w+) =/);
        if (m) temps.add(m[1]);
        const uses = ins.match(/= (.+)/);
        if (uses) {
          const parts = uses[1].split(/\s+/);
          for (const p of parts) if (/^t\d+$/.test(p)) temps.add(p);
        }
      }
      const regs = ['eax', 'ebx', 'ecx', 'edx', 'esi', 'edi'];
      const allocation = {};
      let i = 0;
      for (const t of temps) {
        allocation[t] = regs[i % regs.length];
        i++;
      }
      const spills = temps.size > regs.length ? temps.size - regs.length : 0;
      return { allocation, spills, regs };
    }
  }

  // ── CODE GENERATOR (multi-target) ───────────────────────────
  class CodeGenerator {
    generate(instrs, target = 'x86-64') {
      if (target === 'x86-64') return this.toX86(instrs);
      if (target === 'ARM64') return this.toARM64(instrs);
      if (target === 'LLVM') return this.toLLVM(instrs);
      if (target === 'WASM') return this.toWASM(instrs);
      if (target === 'VM') return this.toVM(instrs);
      return this.toX86(instrs);
    }
    toX86(instrs) {
      const asm = ['section .text', 'global _start', ''];
      for (const ins of instrs) {
        const clean = ins.split('//')[0].trim();
        const m = clean.match(/^(\w+) = (\w+) ([+\-*/]) (\w+)$/);
        if (!m) continue;
        const [, dst, a, op, b] = m;
        const aNum = !isNaN(+a), bNum = !isNaN(+b);
        asm.push(aNum ? `    mov eax, ${a}` : `    mov eax, [${a}]`);
        if      (op === '+') asm.push(bNum ? `    add eax, ${b}` : `    add eax, [${b}]`);
        else if (op === '-') asm.push(bNum ? `    sub eax, ${b}` : `    sub eax, [${b}]`);
        else if (op === '*') asm.push(bNum ? `    imul eax, ${b}` : `    imul eax, [${b}]`);
        else if (op === '/') {
          asm.push(bNum ? `    mov ebx, ${b}` : `    mov ebx, [${b}]`);
          asm.push('    xor edx, edx');
          asm.push('    idiv ebx');
        }
        asm.push(`    mov [${dst}], eax`);
      }
      asm.push('', '    mov eax, 1', '    xor ebx, ebx', '    int 0x80');
      return asm;
    }
    toARM64(instrs) {
      const asm = ['.text', '.global _start', ''];
      for (const ins of instrs) {
        const clean = ins.split('//')[0].trim();
        const m = clean.match(/^(\w+) = (\w+) ([+\-*/]) (\w+)$/);
        if (!m) continue;
        const [, dst, a, op, b] = m;
        const load = (v, reg) => isNaN(+v) ? `    ldr ${reg}, [${v}]` : `    mov ${reg}, #${v}`;
        asm.push(load(a, 'x0'));
        asm.push(load(b, 'x1'));
        if (op === '+') asm.push('    add x0, x0, x1');
        else if (op === '-') asm.push('    sub x0, x0, x1');
        else if (op === '*') asm.push('    mul x0, x0, x1');
        else if (op === '/') asm.push('    sdiv x0, x0, x1');
        asm.push(`    str x0, [${dst}]`);
      }
      asm.push('', '    mov x8, #93', '    svc #0');
      return asm;
    }
    toLLVM(instrs) {
      const ir = ['; ModuleID = \'compiler-forge\'', 'define i32 @main() {', 'entry:'];
      for (const ins of instrs) {
        const clean = ins.split('//')[0].trim();
        const m = clean.match(/^(\w+) = (\w+) ([+\-*/]) (\w+)$/);
        if (!m) continue;
        const [, dst, a, op, b] = m;
        const llvmOp = op === '+' ? 'add' : op === '-' ? 'sub' : op === '*' ? 'mul' : 'sdiv';
        const aVal = isNaN(+a) ? `%${a}` : a;
        const bVal = isNaN(+b) ? `%${b}` : b;
        // simplistic: assume i32
        ir.push(`  %${dst} = ${llvmOp} i32 ${aVal}, ${bVal}`);
      }
      // Return last temp or 0
      const last = instrs[instrs.length - 1]?.match(/^(\w+) =/)?.[1] || '0';
      ir.push(`  ret i32 %${last}`);
      ir.push('}');
      return ir;
    }
    toWASM(instrs) {
      const wat = ['(module', '  (func $main (result i32)'];
      for (const ins of instrs) {
        const clean = ins.split('//')[0].trim();
        const m = clean.match(/^(\w+) = (\w+) ([+\-*/]) (\w+)$/);
        if (!m) continue;
        const [, dst, a, op, b] = m;
        const load = v => isNaN(+v) ? `    local.get $${v}` : `    i32.const ${v}`;
        wat.push(load(a));
        wat.push(load(b));
        if (op === '+') wat.push('    i32.add');
        else if (op === '-') wat.push('    i32.sub');
        else if (op === '*') wat.push('    i32.mul');
        else if (op === '/') wat.push('    i32.div_s');
        wat.push(`    local.set $${dst}`);
      }
      const last = instrs[instrs.length - 1]?.match(/^(\w+) =/)?.[1];
      if (last) wat.push(`    local.get $${last}`);
      else wat.push('    i32.const 0');
      wat.push('  )', '  (export "main" (func $main))', ')');
      return wat;
    }
    toVM(instrs) {
      const code = ['; Stack VM', 'PUSH 0 ; init'];
      for (const ins of instrs) {
        const clean = ins.split('//')[0].trim();
        const m = clean.match(/^(\w+) = (\w+) ([+\-*/]) (\w+)$/);
        if (!m) continue;
        const [, dst, a, op, b] = m;
        const push = v => isNaN(+v) ? `LOAD ${v}` : `PUSH ${v}`;
        code.push(push(a));
        code.push(push(b));
        if (op === '+') code.push('ADD');
        else if (op === '-') code.push('SUB');
        else if (op === '*') code.push('MUL');
        else if (op === '/') code.push('DIV');
        code.push(`STORE ${dst}`);
      }
      code.push('HALT');
      return code;
    }
  }

  return {
    LexicalAnalyzer,
    Parser, astToString,
    SemanticAnalyzer,
    TACGenerator,
    CFG,
    CodeOptimizer,
    RegisterAllocator,
    CodeGenerator
  };
});
