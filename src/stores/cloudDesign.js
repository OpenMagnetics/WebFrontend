import { defineStore } from 'pinia'
import api from '../services/accountApi'
import { masForSaving } from '../services/masNulls'

// Link between the local working design (mas store) and its server-side
// "My Designs" entry, so repeated saves update the same design (optimistic
// concurrency via If-Match) instead of piling up duplicates. Persisted under
// its own key — deliberately NOT in storeVersioning's wipe list, like
// customParts, so the link survives version-bump wipes.
/**
 * Pinia plugin: a design that replaces the open one is not the linked account design, so the link ends when the
 * mas store is reset. Every new design (New, the wizards' hand-off, a loaded file, a shared design) starts with
 * resetMas; without this, Save wrote the new design over the account design opened before it (ABT #3857).
 * My Designs links the design it opens after the load.
 */
export function unlinkCloudDesignWhenReplaced({ store, pinia }) {
    if (store.$id !== 'mas') return;
    store.$onAction(({ name, after }) => {
        if (name === 'resetMas') after(() => useCloudDesignStore(pinia).unlink());
    });
}

export const useCloudDesignStore = defineStore("cloudDesign", {
    state: () => {
        return {
            designId: null,
            version: null,
            name: null,
        };
    },
    getters: {
        isLinked: (state) => state.designId != null,
    },
    actions: {
        link(design) {
            this.designId = design.id;
            this.version = design.version;
            this.name = design.name;
        },
        unlink() {
            this.designId = null;
            this.version = null;
            this.name = null;
        },
        // Every save sends masForSaving(mas): the document without the explicit nulls the
        // engine leaves for unset optionals, which the MAS schema rejects (ABT #2222).
        // Save the document. Creates a new design when unlinked, otherwise
        // updates the linked one. A 409 (modified elsewhere) is thrown to the
        // caller, which decides between reload and overwrite.
        async save(mas, name) {
            if (this.designId == null) {
                if (name == null || name === "") {
                    throw new Error("cloudDesign.save: a name is required to create a design");
                }
                const { data } = await api.post('/designs', { name, mas: masForSaving(mas) });
                this.link(data);
                return data;
            }
            const { data } = await api.put(`/designs/${this.designId}`, { mas: masForSaving(mas) },
                { headers: { 'If-Match': String(this.version) } });
            this.version = data.version;
            return data;
        },
        // "Save as…": create a NEW server design from the current document and
        // relink the working design to it, so later saves update the copy.
        // The previously linked design is left untouched.
        async saveAs(mas, name) {
            if (mas == null) {
                throw new Error("cloudDesign.saveAs: there is no design to save");
            }
            if (name == null || String(name).trim() === "") {
                throw new Error("cloudDesign.saveAs: a name is required");
            }
            const { data } = await api.post('/designs', { name: String(name).trim(), mas: masForSaving(mas) });
            this.link(data);
            return data;
        },
        // After a 409: take the server's current version and save on top of it.
        async overwrite(mas) {
            if (this.designId == null) {
                throw new Error("cloudDesign.overwrite: no linked design");
            }
            const { data: current } = await api.get(`/designs/${this.designId}`);
            const { data } = await api.put(`/designs/${this.designId}`, { mas: masForSaving(mas) },
                { headers: { 'If-Match': String(current.version) } });
            this.version = data.version;
            return data;
        },
    },
    persist: true,
})
