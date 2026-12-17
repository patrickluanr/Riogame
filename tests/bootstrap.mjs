// Shared test bootstrap: src modules import each other extensionlessly
// ('./data'), which Node cannot resolve for .ts files without this hook.
// Import this module before dynamically importing any src module that has
// extensionless relative imports. Existing suites keep their inline copy;
// new suites should import this instead of duplicating the hook.
import { registerHooks } from 'node:module'

registerHooks({
  resolve(id, context, next) {
    if (id.startsWith('.') && context.parentURL?.includes('/src/') && !id.endsWith('.ts'))
      return next(id + '.ts', context)
    return next(id, context)
  },
})
