import { defineStore } from 'pinia'
import { ref, watch, computed  } from 'vue'
import * as MAS from 'WebSharedComponents/assets/ts/MAS.ts'
import * as Defaults from 'WebSharedComponents/assets/js/defaults.js'

export const useAdviseCacheStore = defineStore("adviseCache", () => {

    const currentMasAdvises = ref(null);
    const currentCoreAdvises = ref(null);
    // The questions (services/adviseKey.js) each list answers: the one it was found for, and the design as it was after
    // choosing a result of it. A list with no question (stored before these were) is not current (ABT #3860).
    const masAdvisesKeys = ref([]);
    const coreAdvisesKeys = ref([]);

    function masAdvisesAnswer(key) {
        return this.masAdvisesKeys.includes(key);
    }
    function coreAdvisesAnswer(key) {
        return this.coreAdvisesKeys.includes(key);
    }
    function cleanMasAdvises() {
        this.currentMasAdvises = null;
        this.masAdvisesKeys = [];
    }
    function noMasAdvises() {
        return this.currentMasAdvises == null;
    }
    function cleanCoreAdvises() {
        this.currentCoreAdvises = null;
        this.coreAdvisesKeys = [];
    }
    function noCoreAdvises() {
        return this.currentCoreAdvises == null;
    }

    return {
        cleanMasAdvises,
        currentMasAdvises,
        noMasAdvises,
        cleanCoreAdvises,
        currentCoreAdvises,
        noCoreAdvises,
        masAdvisesKeys,
        masAdvisesAnswer,
        coreAdvisesKeys,
        coreAdvisesAnswer,
    }
},
{
    persist: true,
}
)
