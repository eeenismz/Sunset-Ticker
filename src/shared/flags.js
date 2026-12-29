// Feature flags. Everything here is off by default.
// build.sh --test turns both on in dist-test/ only; keep the two lines below exactly as they are.
const TRANSLATE_FLAG = false;
const SPEED_TEST_FLAG = false; // the Normal / Faster choice on the translator's phone, only for comparing

// Local tests can switch it on with ?fakedb&translate (the fake relay never ships, so this does nothing live).
const q = new URLSearchParams(location.search);
export const TRANSLATE = TRANSLATE_FLAG || (q.has('fakedb') && q.has('translate'));
export const SPEED_TEST = SPEED_TEST_FLAG || (q.has('fakedb') && q.has('speedtest'));
