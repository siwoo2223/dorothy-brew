// Preloaded by `npm test` (node --import): fixes the time zone to Manila (where the phone is) so date
// math is the same on every machine, and installs the stub factory and module hook (tests/hooks.mjs)
// that let the app's TypeScript modules load in plain node. Tests never touch the network.
import { register } from 'node:module';

process.env.TZ = 'Asia/Manila';
globalThis.__DEV__ = false;

/** An inert stand-in for anything from a native package: every property, call or `new` gives another one. */
function stub(path) {
  const target = function () {};
  return new Proxy(target, {
    get(_t, key) {
      if (key === 'then') return undefined; // not a promise
      if (key === Symbol.toPrimitive) return () => '';
      if (typeof key === 'symbol') return undefined;
      if (key === '__esModule') return true;
      return stub(`${path}.${key}`);
    },
    apply: () => stub(`${path}()`),
    construct: () => stub(`new ${path}`),
  });
}
globalThis.__dorothyStub = stub;

register('./hooks.mjs', import.meta.url);
