// Wrangler bundles @hiero-ledger/sdk's browser build, which hashes transactions with window.crypto
// (lib/cryptography/sha384.browser.js). Workers have only globalThis.crypto. Only `crypto` is given, so code that
// checks for other browser features (window.postMessage) still finds none.
(globalThis as { window?: unknown }).window ??= { crypto };
