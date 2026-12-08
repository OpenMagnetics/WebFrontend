import api, { describeAccountError } from './accountApi'
import { useAuthStore } from '../stores/auth'

// The common-mode choke catalogue is private: it is not part of the static
// site, and the backend streams it (NDJSON, one magnetic per line) to signed-in
// users only. The decision "signed out" is taken on the HTTP status (401),
// never on message text.
export const CMC_CATALOG_ROUTE = '/catalog/cmcs';

// Thrown when the backend answers 401: the visitor must sign in to see the
// catalogue. Callers show the sign-in state for it, and the error for anything
// else.
export class CatalogSignInRequired extends Error {
    constructor() {
        super('Sign in to see the common-mode choke catalogue.');
        this.name = 'CatalogSignInRequired';
    }
}

// Fetches the catalogue and returns its NDJSON lines (non-empty, unparsed).
// Throws CatalogSignInRequired on 401 and a descriptive Error on any other
// failure, including an empty or non-NDJSON answer.
export async function fetchCmcCatalogLines() {
    let text;
    try {
        const { data } = await api.get(CMC_CATALOG_ROUTE, { responseType: 'text' });
        text = data;
    } catch (error) {
        if (error?.response?.status === 401) {
            // The browser's session is gone (expired or signed out elsewhere):
            // make the rest of the app agree, as fetchMe() does on 401.
            useAuthStore().clearSession();
            throw new CatalogSignInRequired();
        }
        // responseType 'text' leaves an error body unparsed; the backend's
        // errors are JSON ({detail}), so parse it to show the server's reason.
        const body = error?.response?.data;
        if (typeof body === 'string' && body.trimStart().startsWith('{')) {
            let parsed = null;
            try {
                parsed = JSON.parse(body);
            } catch (parseError) {
                throw new Error(`Loading the common-mode choke catalogue failed: HTTP ${error.response.status}, unreadable error body: ${parseError.message}`);
            }
            error.response.data = parsed;
        }
        throw new Error(describeAccountError(error, 'Loading the common-mode choke catalogue failed'));
    }
    if (typeof text !== 'string' || text.trimStart().startsWith('<')) {
        throw new Error(`The common-mode choke catalogue (${CMC_CATALOG_ROUTE}) did not come back as NDJSON.`);
    }
    const lines = text.split('\n').filter((line) => line.trim());
    if (lines.length === 0) {
        throw new Error(`The common-mode choke catalogue (${CMC_CATALOG_ROUTE}) contains no entries.`);
    }
    return lines;
}
