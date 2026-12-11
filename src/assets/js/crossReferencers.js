import Module from './libCrossReferencers.wasm.js'
import { locateCrossReferencersFile } from './crossReferencersLocateFile'

// The ONE libCrossReferencers instance of the page (ABT #3478). Every cross-referencer component used to build its
// own at import time: opening Explore with no design downloaded and compiled the 33 MB module three times, and
// /core_cross_referencer six times, before anything was asked of it. Now the module is created on the first call,
// and every caller shares it.
let instance = null;

export function getCrossReferencers() {
    if (instance === null) {
        instance = new Promise((resolve, reject) => {
            Module({
                // Same place Emscripten would look (next to the script), with the engine cache token.
                locateFile: locateCrossReferencersFile,
                onRuntimeInitialized() { resolve(this); },
                onAbort(what) { reject(new Error(`libCrossReferencers failed to load: ${what}`)); },
            });
        });
        // A load that failed is not cached: the next caller tries again (and reports its own error).
        instance.catch(() => { instance = null; });
    }
    return instance;
}
