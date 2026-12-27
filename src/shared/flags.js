// Feature flags. Everything here is off by default.
// build.sh --test turns TRANSLATE_FLAG on in dist-test/ only; keep the line below exactly as it is.
const TRANSLATE_FLAG = false;

// Local tests can switch it on with ?fakedb&translate (the fake relay never ships, so this does nothing live).
const q = new URLSearchParams(location.search);
export const TRANSLATE = TRANSLATE_FLAG || (q.has('fakedb') && q.has('translate'));
