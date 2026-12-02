// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { MAIN_PAGE_CSP } from './main-csp.js';

describe('the security policy of the Studio page', () => {
  it('runs only the Studio\'s own script files: no inline script, no eval, no outside host', () => {
    expect(MAIN_PAGE_CSP.scriptSrc).toEqual(["'self'"]);
    expect(MAIN_PAGE_CSP.scriptSrcAttr).toEqual(["'none'"]);
  });
  it('keeps what the page needs: blob: workers (Tone.js), blob: images and media', () => {
    expect(MAIN_PAGE_CSP.workerSrc).toContain('blob:');
    expect(MAIN_PAGE_CSP.imgSrc).toContain('blob:');
    expect(MAIN_PAGE_CSP.mediaSrc).toContain('blob:');
  });
  it('does not upgrade requests to https: the Studio is served over plain http, on localhost and in LAN mode', () => {
    // helmet's default would make a browser on another device turn every request of the page (scripts, form) into https.
    expect(MAIN_PAGE_CSP.upgradeInsecureRequests).toBeNull();
  });
});
