// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { fr } from './fr';

// The French interface speaks to the user with "vous". About fifty texts said "tu" instead (« Choisis un morceau »,
// « Vérifie ta clé », « Connecte-toi »), most of them added later, next to texts that said « Choisissez », « Vérifiez votre
// connexion ». The register changed from one window to the next.
//
// A guard, not a grammar check: the pronouns and possessives of "tu", and the "tu" imperatives the interface used. The one
// text kept with "tu" is the e-mail a user sends a friend to share a song (emailBody), where "tu" is the natural register.
const TU_WORDS = /(?<![\p{L}'’-])(tu|ton|ta|tes|toi|te|t['’])(?![\p{L}])|-toi\b/iu;
const TU_IMPERATIVES = /(?<![\p{L}])(?<!je )(choisis|clique|ajoute d'abord|sélectionne|installe-(?:en|le)|fais glisser|relance|vérifie|réessaie|glisse|active OpenRouter|charge le LM|remplis|dépose|vide le champ|mets|décris|connecte|passe en|enregistre directement|reste sous|ajoute à la fin)(?![\p{L}])/iu;
const KEPT_WITH_TU = new Set(['emailBody']);

describe('the French interface says "vous"', () => {
  const texts = Object.entries(fr).filter(([key, value]) => typeof value === 'string' && !KEPT_WITH_TU.has(key)) as Array<[string, string]>;

  it('has no "tu", "ton", "ta", "tes", "toi"', () => {
    const offenders = texts.filter(([, value]) => TU_WORDS.test(value)).map(([key, value]) => `${key}: ${value.slice(0, 90)}`);
    expect(offenders).toEqual([]);
  });

  it('has none of the "tu" imperatives it used', () => {
    const offenders = texts.filter(([, value]) => TU_IMPERATIVES.test(value)).map(([key, value]) => `${key}: ${value.slice(0, 90)}`);
    expect(offenders).toEqual([]);
  });

  it('keeps the friendly "tu" of the e-mail shared with a friend', () => {
    expect(fr.emailBody).toContain('te plairait');
  });
});
