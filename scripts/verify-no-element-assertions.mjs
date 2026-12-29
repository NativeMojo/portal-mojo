// #7443: a failing assert.equal(element, …) makes Node print the element, which
// drags in the whole mounted page and can use up the computer's memory. Compare
// plain values instead: assert.equal(element === null, true, 'what was expected').
// Reading a plain value off an element (.textContent, .length) is fine, and so is
// assert(element): when that fails there is no element to print.
// Follows helpers and variables within one file, not across files.
import { globSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const COMPARE = /^(?:(?:not)?(?:Deep)?(?:Strict)?Equal|(?:partial)?deep(?:Strict)?Equal|equal|strictEqual|deepEqual)$/i;
const ELEMENT_CALLS = new Set(['querySelector', 'getElementById', 'closest']);
const ELEMENT_LISTS = new Set(['querySelectorAll', 'getElementsByClassName', 'getElementsByTagName']);
const ELEMENT_PROPS = new Set(['activeElement', 'parentElement', 'firstElementChild', 'lastElementChild', 'nextElementSibling', 'previousElementSibling']);
const LIST_TO_LIST = new Set(['filter', 'slice', 'reverse', 'toReversed']);
const LIST_TO_ELEMENT = new Set(['find', 'findLast', 'at', 'pop', 'shift']);
// Names that mean an element, unless the file defines the helper and it plainly returns something else.
const HELPERS = new Set(['button', 'tab', 'field', 'link', 'row', 'dialog', 'toggle', 'inTable']);
// Calls that answer with a plain value, whatever they are called on.
const PLAIN_CALLS = new Set(['getAttribute', 'hasAttribute', 'matches', 'contains', 'includes', 'startsWith', 'endsWith', 'trim', 'replace', 'toLowerCase', 'toUpperCase', 'join', 'some', 'every', 'String', 'Number', 'Boolean']);

/** Every assertion in `text` that compares an element: [{ line, code }]. */
export function elementAssertions(text, file = 'script.mjs') {
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
    const declared = new Map(); // name -> every initializer or function given to it
    const declare = (name, node) => { if (node) declared.set(name, [...(declared.get(name) ?? []), node]); };
    const isFn = (node) => ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isFunctionDeclaration(node);
    const assertions = [];
    (function collect(node) {
        if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) declare(node.name.text, node.initializer);
        else if (ts.isFunctionDeclaration(node) && node.name) declare(node.name.text, node);
        else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(node.left)) declare(node.left.text, node.right);
        if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
            && /^assert\b/.test(node.expression.expression.getText()) && COMPARE.test(node.expression.name.text)) assertions.push(node);
        ts.forEachChild(node, collect);
    })(source);

    const returned = (fn) => {
        if (!ts.isBlock(fn.body)) return [fn.body];
        const out = [];
        (function visit(node) {
            if (ts.isReturnStatement(node)) { if (node.expression) out.push(node.expression); }
            else if (!isFn(node)) ts.forEachChild(node, visit);
        })(fn.body);
        return out;
    };
    // The answer of a call this file cannot explain, such as an imported rows().find(…) or wait(…).
    const unknown = (node) => {
        if (ts.isParenthesizedExpression(node) || ts.isAwaitExpression(node)) return unknown(node.expression);
        if (ts.isConditionalExpression(node)) return unknown(node.whenTrue) || unknown(node.whenFalse);
        if (ts.isBinaryExpression(node)) {
            const op = node.operatorToken.kind;
            if (op === ts.SyntaxKind.AmpersandAmpersandToken) return unknown(node.right);
            return (op === ts.SyntaxKind.BarBarToken || op === ts.SyntaxKind.QuestionQuestionToken) && (unknown(node.left) || unknown(node.right));
        }
        if (!ts.isCallExpression(node)) return false;
        const callee = node.expression;
        return !PLAIN_CALLS.has(ts.isPropertyAccessExpression(callee) ? callee.name.text : callee.getText());
    };
    // kind: 'element' or 'list' (an array or NodeList of elements).
    const is = (kind, node, seen = new Set()) => {
        const again = (next) => is(kind, next, seen);
        if (ts.isParenthesizedExpression(node) || ts.isAwaitExpression(node)) return again(node.expression);
        if (ts.isConditionalExpression(node)) return again(node.whenTrue) || again(node.whenFalse);
        if (ts.isBinaryExpression(node)) {
            const op = node.operatorToken.kind;
            if (op === ts.SyntaxKind.AmpersandAmpersandToken) return again(node.right);
            return (op === ts.SyntaxKind.BarBarToken || op === ts.SyntaxKind.QuestionQuestionToken) && (again(node.left) || again(node.right));
        }
        if (ts.isIdentifier(node)) return named(kind, node.text, false, seen);
        if (ts.isPropertyAccessExpression(node)) return kind === 'element' && ELEMENT_PROPS.has(node.name.text);
        if (ts.isElementAccessExpression(node)) return kind === 'element' && is('list', node.expression, seen);
        if (ts.isArrayLiteralExpression(node)) return kind === 'list' && node.elements.some((item) => (ts.isSpreadElement(item) ? is('list', item.expression, seen) : is('element', item, seen)));
        if (!ts.isCallExpression(node)) return false;
        const callee = node.expression;
        if (ts.isIdentifier(callee)) {
            const { text } = callee;
            if (kind === 'element' && HELPERS.has(text) && (!declared.has(text) || declared.get(text).some((fn) => isFn(fn) && returned(fn).some(unknown)))) return true;
            return named(kind, text, true, seen);
        }
        if (!ts.isPropertyAccessExpression(callee)) return false;
        const method = callee.name.text;
        if (callee.expression.getText() === 'Array' && method === 'from') return kind === 'list' && node.arguments.length === 1 && is('list', node.arguments[0], seen);
        if (kind === 'list') return ELEMENT_LISTS.has(method) || (LIST_TO_LIST.has(method) && is('list', callee.expression, seen));
        return ELEMENT_CALLS.has(method) || (LIST_TO_ELEMENT.has(method) && is('list', callee.expression, seen));
    };
    const named = (kind, name, called, seen) => {
        const key = `${kind} ${name} ${called}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return (declared.get(name) ?? []).some((node) => (called ? isFn(node) && returned(node).some((value) => is(kind, value, seen)) : !isFn(node) && is(kind, node, seen)));
    };

    return assertions
        .filter((node) => node.arguments.slice(0, 2).some((value) => is('element', value) || is('list', value)))
        .map((node) => ({ line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1, code: node.getText().replace(/\s+/g, ' ').slice(0, 140) }));
}

// What the guard must catch and must allow, checked on every run. The two row helpers are
// the ones in admin-billing/plans.mjs and verify-billing-pages.mjs.
const PLANS_ROW = "import { rows } from './harness.mjs';\nconst row = (text) => rows().find((found) => found.textContent.includes(text));\n";
const PAGES_ROW = "import { main, wait } from './harness.mjs';\nconst row = (part) => wait(() => [...main().querySelectorAll('tbody tr')].find((found) => found.textContent.includes(part)), 'a row');\n";
const CASES = [
    [true, "assert.equal(document.querySelector('x'), null);"],
    [true, "import { dialog } from './harness.mjs';\nassert.equal(dialog(), null);"],
    [true, `${PLANS_ROW}assert.equal(row('Basic'), undefined);`],
    [true, `${PAGES_ROW}assert.equal(await row('Basic'), undefined);`],
    [false, `${PLANS_ROW}assert.equal(row('Basic').textContent, 'Basic');`],
    [false, `${PAGES_ROW}assert.equal((await row('Basic')).textContent, 'Basic');`],
    [false, `${PLANS_ROW}assert.equal(row('Basic') === undefined, true, 'no row');`],
    [false, "const row = (element) => [element.querySelector('b').textContent];\nassert.deepEqual(row(one), ['1']);"],
];

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const wrong = CASES.filter(([caught, text]) => (elementAssertions(text).length === 1) !== caught);
    if (wrong.length) {
        console.error(`The guard itself is wrong about ${wrong.length} case(s):\n${wrong.map(([caught, text]) => `${caught ? 'missed' : 'wrongly reported'}: ${text}`).join('\n')}`);
        process.exit(1);
    }
    const files = globSync('scripts/**/*.mjs', { cwd: ROOT }).sort();
    const found = files.flatMap((file) => elementAssertions(readFileSync(resolve(ROOT, file), 'utf8'), file).map((hit) => `${file}:${hit.line}: ${hit.code}`));
    if (found.length) {
        console.error(`${found.length} assertion(s) compare a page element. Compare a plain value instead, e.g. assert.equal(element === null, true, 'what was expected').\n${found.join('\n')}`);
        process.exit(1);
    }
    console.log(`No assertion compares a page element (${files.length} scripts)`);
}
