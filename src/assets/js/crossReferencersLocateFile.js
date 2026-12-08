import { getVersionedWasmUrl } from '/src/stores/storeVersioning'
import crossReferencersWasmUrl from './libCrossReferencers.wasm.wasm?url'

// locateFile for libCrossReferencers: its .wasm is wherever the build put it (assets/wasm/ in production, next to
// the script in dev), not next to the JS chunk that imports the module, which is where Emscripten's prefix points
// (a production build served /assets/js/libCrossReferencers.wasm.wasm -> 404). Always with the engine cache token.
export function locateCrossReferencersFile(filename, prefix) {
    if (filename === 'libCrossReferencers.wasm.wasm') {
        return getVersionedWasmUrl(crossReferencersWasmUrl);
    }
    return getVersionedWasmUrl(prefix + filename);
}
