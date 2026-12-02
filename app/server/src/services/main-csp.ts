// services/main-csp.ts
//
// Content-Security-Policy of the Studio page (helmet directives, see index.ts).

export const MAIN_PAGE_CSP = {
  defaultSrc: ["'self'"],
  baseUri: ["'self'"],
  fontSrc: ["'self'", 'https:', 'data:'],
  formAction: ["'self'"],
  frameAncestors: ["'self'"],
  // `blob:` is required for the cover-regen modal preview — generated
  // (or uploaded) images are held as a Blob and rendered via
  // `<img src={URL.createObjectURL(blob)}>`. Without `blob:` here
  // the preview shows as a broken image even though the bytes are fine
  // (Save still works, but the user can't see what they're saving).
  imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
  // `blob:` — MP4 importé localement dans Video Studio, via
  // URL.createObjectURL(file). Sans cette directive, le navigateur
  // retombe sur `defaultSrc: 'self'` et bloque la vidéo : fond noir
  // en prévisualisation comme au rendu, sans autre signal qu'une
  // ligne de CSP dans la console.
  mediaSrc: ["'self'", 'data:', 'blob:', 'https:', 'http://localhost:*'],
  objectSrc: ["'none'"],
  // Only the Studio's own script files. The built page has no inline script and nothing in it needs eval (the one
  // Function('') probe, in zod, is caught and falls back); checked in headless Chrome with this policy (2026-12-01).
  // The audio editor (/editor) and Demucs (/demucs-web) pages set their own, looser policy.
  scriptSrc: ["'self'"],
  scriptSrcAttr: ["'none'"],
  // `blob:` — Tone.js (lecture MIDI du piano roll, voir
  // MidiPianoRoll.tsx) demarre en interne un worker via une URL
  // blob:, pour le traitement audio. Sans cette directive, le
  // navigateur bloque silencieusement sa creation (worker-src
  // retombe sinon sur script-src, qui n'autorise pas blob:) — le
  // piano roll s'affiche normalement, mais aucun son n'est produit,
  // sans la moindre erreur visible hors de la console elle-meme.
  workerSrc: ["'self'", 'blob:'],
  styleSrc: ["'self'", 'https:', "'unsafe-inline'"],
  connectSrc: ["'self'", 'https://openrouter.ai', 'http://localhost:*', 'ws://localhost:*'],
  // Not upgraded to https: the Studio is plain http (localhost, or an address of the network in LAN mode), and a browser on
  // another device would otherwise turn the page's scripts and forms into https requests that nothing answers.
  upgradeInsecureRequests: null,
};
