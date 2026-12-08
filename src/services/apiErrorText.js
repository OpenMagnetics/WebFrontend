// The text a person sees for a failed account-API call. The backend answers most
// refusals with a text `detail`, and coded ones with an object
// `{code, message, ...}`; the coded ones are decided on `code`, never on the
// message text.
const CODED_DETAIL_TEXT = {
    design_name_too_long: (detail) => `The design name is longer than ${detail.max_length} characters. Shorten it and try again.`,
};

export function apiErrorText(error) {
    const detail = error?.response?.data?.detail;
    if (detail == null) {
        return error.message;
    }
    if (typeof detail === 'string') {
        return detail;
    }
    if (detail.code != null && CODED_DETAIL_TEXT[detail.code] != null) {
        return CODED_DETAIL_TEXT[detail.code](detail);
    }
    if (typeof detail.message === 'string') {
        return detail.message;
    }
    return JSON.stringify(detail);
}
