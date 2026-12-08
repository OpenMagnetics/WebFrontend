import { getVersionedWasmUrl } from '/src/stores/storeVersioning'
// Vite resolves this to the emitted asset in a build (assets/wasm/) and to the file itself in dev, with no extra
// module request (a ?url import costs one in dev, fetched without the cache token).
const crossReferencersWasmUrl = new URL('./libCrossReferencers.wasm.wasm', import.meta.url).href;

// locateFile for libCrossReferencers: its .wasm is wherever the build put it (assets/wasm/ in production, next to
// the script in dev), not next to the JS chunk that imports the module, which is where Emscripten's prefix points
// (a production build served /assets/js/libCrossReferencers.wasm.wasm -> 404). Always with the engine cache token.
export function locateCrossReferencersFile(filename, prefix) {
    if (filename === 'libCrossReferencers.wasm.wasm') {
        return getVersionedWasmUrl(crossReferencersWasmUrl);
    }
    return getVersionedWasmUrl(prefix + filename);
}
