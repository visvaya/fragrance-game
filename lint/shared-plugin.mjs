/**
 * Shared oxlint JS plugin: rules oxlint has no built-in equivalent for, found in more than one project.
 * Projects copy this file verbatim (project-baseline) and load it through `jsPlugins` in `.oxlintrc.json`;
 * the repository rules audit compares the copy with this source. No imports, so the copy needs no package.
 *
 * - `shared/no-object-url-in-render`: `URL.createObjectURL` in a component or custom hook body, a `useMemo`
 *   callback, or a `useState` or `useReducer` initialiser. Each render or recompute creates a blob URL that
 *   nothing revokes (Strict Mode calls these twice); `react/purity` does not list it (oxlint 1.95, checked
 *   2026-12-06). Components and hooks are found by name (`Name`, `useName`), also inside `memo`/`forwardRef`.
 * - `shared/intl-at-module-scope`: `Intl.*(...)` (with or without `new`) or `toLocale*String` with options
 *   inside a function, when every argument is a constant: literals and module-level `const` or imported names,
 *   no property reads or calls. Building a formatter is costly and the result is the same on every call, so it
 *   belongs at module scope. Formatters inside a `useMemo` callback, and formatters whose arguments may change
 *   (a parameter, a `let`, `i18n.language`), are not reported.
 */

/** @typedef {any} AstNode */
/** @typedef {any} RuleContext */

const FUNCTION_TYPES = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'])
// Hook callbacks that run during render, with the argument position of the callback.
const RENDER_CALLBACKS = new Map([
  ['useMemo', 0],
  ['useState', 0],
  ['useReducer', 2],
])
const LOCALE_METHODS = new Set(['toLocaleString', 'toLocaleDateString', 'toLocaleTimeString'])
const GLOBAL_OBJECTS = new Set(['window', 'globalThis', 'self'])
const SYNC_ARRAY_METHODS = new Set(['map', 'flatMap', 'filter', 'reduce', 'forEach', 'find', 'some', 'every'])
const COMPONENT_OR_HOOK_NAME = /^([A-Z]|use[A-Z])/
// Argument nodes whose value may differ between calls even when every name in them is constant.
const VARYING_TYPES = new Set([
  'MemberExpression',
  'CallExpression',
  'NewExpression',
  'TaggedTemplateExpression',
  'ThisExpression',
  'AwaitExpression',
  'YieldExpression',
  ...FUNCTION_TYPES,
])

/** @param {AstNode} node */
const nearestFunction = (node) => {
  let current = node.parent
  while (current && !FUNCTION_TYPES.has(current.type)) current = current.parent
  return current ?? null
}

/** Name of a hook call such as `useMemo(...)` or `React.useMemo(...)`, or null. @param {AstNode} call */
const hookName = (call) => {
  if (call?.type !== 'CallExpression') return null
  const { callee } = call
  if (callee.type === 'Identifier') return callee.name
  if (callee.type === 'MemberExpression' && callee.property.type === 'Identifier') return callee.property.name
  return null
}

/** True when the function is the callback a render hook runs (`useMemo` first argument, `useReducer` third). */
const isRenderCallback = (fn) => {
  const index = RENDER_CALLBACKS.get(hookName(fn.parent))
  return index !== undefined && fn.parent.arguments[index] === fn
}

/** @param {AstNode} fn */
const isMemoCallback = (fn) => hookName(fn.parent) === 'useMemo' && fn.parent.arguments[0] === fn

/** Name a function is declared or assigned under, through wrappers such as `memo(forwardRef(...))`. */
const functionName = (fn) => {
  if (fn.id?.name) return fn.id.name
  let holder = fn.parent
  while (holder?.type === 'CallExpression') holder = holder.parent
  return holder?.type === 'VariableDeclarator' && holder.id.type === 'Identifier' ? holder.id.name : null
}

/** @param {AstNode} fn */
const isComponentOrHookBody = (fn) => COMPONENT_OR_HOOK_NAME.test(functionName(fn) ?? '')

/** True for a callback that an array method runs at once, such as `files.map((file) => ...)`. */
const isSyncArrayCallback = (fn) =>
  fn.parent?.type === 'CallExpression' &&
  fn.parent.arguments.includes(fn) &&
  fn.parent.callee.type === 'MemberExpression' &&
  !fn.parent.callee.computed &&
  SYNC_ARRAY_METHODS.has(fn.parent.callee.property.name)

/** The function whose call runs this node: the nearest one, skipping callbacks that array methods run at once. */
const renderingFunction = (node) => {
  let fn = nearestFunction(node)
  while (fn && isSyncArrayCallback(fn)) fn = nearestFunction(fn)
  return fn
}

/** True for `URL`, `window.URL`, `globalThis.URL` and `self.URL`. @param {AstNode} node */
const isUrlObject = (node) =>
  (node.type === 'Identifier' && node.name === 'URL') ||
  (node.type === 'MemberExpression' &&
    !node.computed &&
    node.property.name === 'URL' &&
    node.object.type === 'Identifier' &&
    GLOBAL_OBJECTS.has(node.object.name))

/** @param {AstNode} node */
const isCreateObjectUrl = (node) =>
  node.callee.type === 'MemberExpression' &&
  !node.callee.computed &&
  node.callee.property.name === 'createObjectURL' &&
  isUrlObject(node.callee.object)

const noObjectUrlInRender = {
  meta: {
    type: 'problem',
    docs: { description: 'Disallow URL.createObjectURL during render, in useMemo or in a hook initialiser.' },
    messages: {
      render:
        'URL.createObjectURL during render leaks a blob URL per call. Create it in an effect (or event handler), keep it in state and revoke it in the cleanup.',
    },
    schema: [],
  },
  /** @param {RuleContext} context */
  create(context) {
    return {
      /** @param {AstNode} node */
      CallExpression(node) {
        if (!isCreateObjectUrl(node)) return
        const fn = renderingFunction(node)
        if (fn && (isRenderCallback(fn) || isComponentOrHookBody(fn))) context.report({ node, messageId: 'render' })
      },
    }
  },
}

/** @param {AstNode} node */
const isPropertyKey = (node) => node.parent?.type === 'Property' && node.parent.key === node && !node.parent.computed

/** True when the name is a module-level `const` or an import; `undefined` is the only constant global. */
const isConstantName = (context, identifier) => {
  let scope = context.sourceCode.getScope(identifier)
  while (scope) {
    const variable = scope.set.get(identifier.name)
    if (variable) {
      const definition = variable.defs[0]
      const level = scope.variableScope.type
      if (level !== 'module' && level !== 'global') return false
      return (
        definition?.type === 'ImportBinding' ||
        (definition?.type === 'Variable' && definition.parent?.kind === 'const')
      )
    }
    scope = scope.upper
  }
  return identifier.name === 'undefined'
}

/** True when every argument is built from literals and constant names only. */
const argumentsAreConstant = (context, args) => {
  const stack = [...args]
  while (stack.length > 0) {
    const node = stack.pop()
    if (VARYING_TYPES.has(node.type)) return false
    if (node.type === 'Identifier') {
      if (!isPropertyKey(node) && !isConstantName(context, node)) return false
      continue
    }
    for (const [key, value] of Object.entries(node)) {
      if (key === 'parent') continue
      if (Array.isArray(value)) stack.push(...value.filter(Boolean))
      else if (value && typeof value === 'object' && typeof value.type === 'string') stack.push(value)
    }
  }
  return true
}

/** True when the node sits inside a useMemo callback anywhere up the function chain. */
const insideMemo = (node) => {
  let fn = nearestFunction(node)
  while (fn) {
    if (isMemoCallback(fn)) return true
    fn = nearestFunction(fn)
  }
  return false
}

/** `new Intl.X(...)` or `Intl.X(...)`. @param {AstNode} node */
const isIntlFormatter = (node) =>
  node.callee.type === 'MemberExpression' &&
  !node.callee.computed &&
  node.callee.object.type === 'Identifier' &&
  node.callee.object.name === 'Intl'

/** @param {AstNode} node */
const isLocaleCallWithOptions = (node) =>
  node.callee.type === 'MemberExpression' &&
  !node.callee.computed &&
  LOCALE_METHODS.has(node.callee.property.name) &&
  node.arguments.length >= 2

const intlAtModuleScope = {
  meta: {
    type: 'suggestion',
    docs: { description: 'Build constant Intl formatters once at module scope, not on every call.' },
    messages: {
      construct:
        'This Intl formatter has constant arguments but is built on every call. Move it to module scope (const formatter = new Intl.X(...)) and call formatter.format().',
      localeCall:
        'toLocale*String with options builds an Intl formatter on every call. Create the Intl formatter once at module scope and call its format().',
    },
    schema: [],
  },
  /** @param {RuleContext} context */
  create(context) {
    /** @param {AstNode} node @param {string} messageId */
    const check = (node, messageId) => {
      if (!nearestFunction(node) || insideMemo(node)) return
      if (argumentsAreConstant(context, node.arguments)) context.report({ node, messageId })
    }
    return {
      /** @param {AstNode} node */
      NewExpression(node) {
        if (isIntlFormatter(node)) check(node, 'construct')
      },
      /** @param {AstNode} node */
      CallExpression(node) {
        if (isIntlFormatter(node)) check(node, 'construct')
        else if (isLocaleCallWithOptions(node)) check(node, 'localeCall')
      },
    }
  },
}

export default {
  meta: { name: 'shared' },
  rules: {
    'no-object-url-in-render': noObjectUrlInRender,
    'intl-at-module-scope': intlAtModuleScope,
  },
}
