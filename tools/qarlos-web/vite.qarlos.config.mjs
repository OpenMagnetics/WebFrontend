// Qarlos Web's view of WebFrontend's own vite.config.js, minus the MAS regen/drift plugin.
//
// Used ONLY when `qarlos_web.py --no-mas-check` is passed, after a plain `vite` start has
// failed. Why it exists: WebFrontend's dev server refuses to start while the generated MAS.ts /
// masSchemas.json do not match engineManifest.json. In this SHARED checkout that is the normal
// state while another session is mid-way through an engine swap (first seen 2026-12-08: the
// staged manifest named MAS 658355e0 and the generated files were from MAS 85130cf9). The only
// ways to make plain `vite` start would be to regenerate those files, i.e. edit another
// session's work, which Qarlos Web must never do.
//
// Runs found with this config carry that caveat in their report: the TypeScript MAS types may
// be one MAS commit behind the engine, so a finding that smells like schema drift (a field the
// engine writes that the page ignores) is suspect until reproduced on a tree that starts clean.
import base from '../../vite.config.js';

export default {
    ...base,
    // Own dependency cache: a different plugin list makes vite re-optimise, and it must not
    // invalidate the cache of a dev server another session runs from this checkout.
    cacheDir: 'node_modules/.vite-qarlos-web',
    plugins: (base.plugins || []).flat().filter((p) => !(p && p.name === 'mas-regen')),
};
