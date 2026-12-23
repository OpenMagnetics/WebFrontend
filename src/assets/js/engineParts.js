import { useCustomPartsStore } from '/src/stores/customParts'
import { useInventoryStore } from '/src/stores/inventory'

/** Everything the app loads into a fresh engine: the catalogues, the user's Core Studio parts on top of them (custom
 * shapes and materials, so they show up in every selector), and the account inventory scope. */
export async function loadPartsIntoEngine(mkf) {
    await Promise.all([mkf.load_core_materials(''), mkf.load_core_shapes(''), mkf.load_wires('')]);
    await useCustomPartsStore().reinject(mkf);
    // Merge-inject / LibraryContext. No-op for scope 'public' or when signed out; failures are loud but must not
    // block the engine boot for anonymous use.
    try {
        await useInventoryStore().applyScope(mkf);
    } catch (error) {
        console.error('Inventory scope could not be applied:', error);
    }
}
