// Used by check_structure.py, which passes what each rule needs. Run from the repository root.

/** Report the strings, numbers and patterns it is given, wherever code writes them out. */
const literals = {
  meta: { type: 'problem', schema: [{ type: 'object' }] },
  create(context) {
    const [{ strings, numbers, pattern }] = context.options;
    const report = (node, value) => context.report({ node, message: String(value) });
    const product = node => (node.type === 'Literal' && typeof node.value === 'number' ? node.value
      : node.type === 'BinaryExpression' && node.operator === '*' ? product(node.left) * product(node.right) : NaN);
    const text = (node, value) => {
      if (strings.includes(value)) report(node, value);
      else if (new RegExp(pattern).test(value)) report(node, new RegExp(pattern).exec(value)[0]);
    };
    const number = node => { if (numbers.includes(product(node))) report(node, product(node)); };
    return {
      Literal(node) {
        if (node.regex) text(node, node.regex.pattern);
        else if (typeof node.value === 'string') text(node, node.value);
        else number(node);
      },
      TemplateElement(node) { text(node, node.value.cooked ?? node.value.raw); },
      BinaryExpression: number,
    };
  },
};

export default [
  { ignores: ['**/tests/**', '**/dist/**', '**/vendor/**', '**/web/loader.js', '**/web/spec.mjs'] },
  { files: ['**/*.js', '**/*.mjs', '**/*.cjs'], linterOptions: { reportUnusedDisableDirectives: 'off' }, plugins: { t256: { rules: { literals } } } },
];
