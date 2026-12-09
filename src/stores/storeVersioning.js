/**
 * Store Versioning Utility
 * 
 * This module handles clearing persistent stores when they are older than a specified date.
 * When the store schema changes (field names, structure, etc.), update the STORE_VERSION_DATE
 * to a current date to force all users to have their stores cleared on next load.
 */

// ============================================================================
// CONFIGURATION: Update this date when store schema changes
// ============================================================================
// Format: 'YYYY-MM-DD'
// When you make breaking changes to store fields, update this date to today's date.
// All stores saved before this date will be automatically cleared: every user loses the design and wizard
// inputs they had. Do NOT bump it for an engine deploy; that is ENGINE_CACHE_VERSION below.
export const STORE_VERSION_DATE = '2026-12-03-mkf-3e92addb-wlm-7e51594-mas-1a44c29-mvbpp-9f21465-kh-8eb4f22';

// ============================================================================
// ENGINE CACHE VERSION: bump this (not STORE_VERSION_DATE) on every deploy that ships new engines
// ============================================================================
// The browser caches the WASM engines; this token, appended to their URLs, makes it fetch the new ones.
// It used to be STORE_VERSION_DATE itself, so every engine deploy also wiped every user's saved design and
// wizard inputs on their next reload (three deploys on 2026-12-01..03 did that). STORE_VERSION_DATE now changes
// only when a persisted store's shape changes.
export const ENGINE_CACHE_VERSION = '2026-12-09b-mkf-13748118-wlm-2e860e1-mas-d181e50-mvbpp-9f21465-kh-e55a980';

// Key used in localStorage to track when stores were last saved
const STORE_VERSION_KEY = 'openMagnetics_storeVersionDate';

// List of all persistent store keys used by Pinia
// These correspond to the store names in defineStore("name", ...)
const PERSISTENT_STORE_KEYS = [
    'adviseCache',
    'catalog',
    'crossReferencer',
    'mas',
    'settings',
    'state',
    'storedCoilLayout',
    'user',
    'wizardInputs',
];

/**
 * Clears all persistent stores from localStorage
 */
function clearAllPersistentStores() {
    console.log('[StoreVersioning] Clearing all persistent stores due to version update...');
    
    PERSISTENT_STORE_KEYS.forEach(key => {
        if (localStorage.getItem(key) !== null) {
            localStorage.removeItem(key);
            console.log(`[StoreVersioning] Cleared store: ${key}`);
        }
    });
    
    console.log('[StoreVersioning] All persistent stores cleared.');
}

/**
 * Updates the stored version date to the current version
 */
function updateStoredVersionDate() {
    localStorage.setItem(STORE_VERSION_KEY, STORE_VERSION_DATE);
    console.log(`[StoreVersioning] Updated store version date to: ${STORE_VERSION_DATE}`);
}

/**
 * Checks if the stored version is older than the required version date.
 * If so, clears all persistent stores and updates the version date.
 * 
 * Call this function BEFORE creating the Pinia instance and stores.
 * 
 * @returns {boolean} True if stores were cleared, false otherwise
 */
export function checkAndClearOutdatedStores() {
    const storedVersionDate = localStorage.getItem(STORE_VERSION_KEY);
    
    console.log(`[StoreVersioning] Current version date: ${STORE_VERSION_DATE}`);
    console.log(`[StoreVersioning] Stored version date: ${storedVersionDate || 'not set'}`);
    
    // If no version date is stored, this is either a fresh install or pre-versioning
    // In either case, clear stores to be safe and set the version
    if (!storedVersionDate) {
        console.log('[StoreVersioning] No version date found, clearing stores for safety...');
        clearAllPersistentStores();
        updateStoredVersionDate();
        return true;
    }
    
    // Version strings may carry a descriptive suffix (e.g. '2026-06-12-remove-user-account'),
    // which Date() cannot parse, so compare for strict mismatch instead of date ordering.
    if (storedVersionDate !== STORE_VERSION_DATE) {
        console.log(`[StoreVersioning] Stored version (${storedVersionDate}) does not match required (${STORE_VERSION_DATE})`);
        clearAllPersistentStores();
        updateStoredVersionDate();
        return true;
    }
    
    console.log('[StoreVersioning] Stores are up to date, no clearing needed.');
    return false;
}

/**
 * Forces clearing of all persistent stores regardless of version.
 * Useful for debugging or manual reset functionality.
 */
export function forceResetAllStores() {
    clearAllPersistentStores();
    updateStoredVersionDate();
    console.log('[StoreVersioning] Forced reset complete. Please refresh the page.');
}

/**
 * Gets the current stored version date
 * @returns {string|null} The stored version date or null if not set
 */
export function getStoredVersionDate() {
    return localStorage.getItem(STORE_VERSION_KEY);
}

/**
 * Gets the cache-busting query parameter for WASM files.
 * This should be appended to WASM URLs to force cache refresh when the version changes.
 * @returns {string} The query parameter string (e.g., "?v=2026-01-28")
 */
export function getWasmCacheBuster() {
    return `?v=${ENGINE_CACHE_VERSION}`;
}

/**
 * Appends cache-busting query parameter to a WASM file URL
 * @param {string} url - The base URL to the WASM file
 * @returns {string} The URL with cache-busting parameter appended
 */
export function getVersionedWasmUrl(url) {
    // Don't add version if URL already has query params
    if (url.includes('?')) {
        return url;
    }
    return `${url}${getWasmCacheBuster()}`;
}
