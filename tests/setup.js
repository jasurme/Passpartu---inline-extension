// jsdom doesn't ship a working Selection.toString for many cases, but the editor
// code uses Range.toString and selection APIs in narrow ways. Tests work around
// the limits by using the public editor API rather than poking selection
// internals directly. This file is a placeholder for any future polyfills we
// need; for now it intentionally does nothing.
