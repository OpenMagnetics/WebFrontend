import { defineStore } from 'pinia';

/**
 * Explore's search for candidates. It lives outside the page because it goes on while the user works on the bench,
 * and Explore shows it again on return. The fields are the ones MagneticAdviser.vue keeps for a run; `cancel` stops
 * the search that is running, `startedAt` and `lastSeconds` are for the wait shown on the page.
 */
export const useCandidateSearchStore = defineStore('candidateSearch', {
    state: () => ({
        loading: false,
        dataUptoDate: false,
        droppedInvalidAdvises: 0,
        adviserError: null,
        currentSignRefusal: null,
        startedAt: null,
        lastSeconds: null,
        cancel: null,
    }),
});
