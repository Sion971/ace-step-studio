// @vitest-environment node
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { displayedStrings, sourceFiles, APP_DIR } from './displayedStrings.testutil';

// Fails when a component shows French text that does not go through t() or tf(). Such text is displayed as it is in EVERY language:
// "Rien à envoyer au moteur…", "Séparation en cours…", "Service prêt" were seen by English speakers.
//
// It reads the code the way the compiler does (syntax tree), in the places where text reaches the screen: text between JSX tags, the
// title / placeholder / alt / aria-label / label attributes, the value of an expression shown in JSX ({a ? 'x' : 'y'}, {a || 'x'}),
// messages handed to a notification or an error setter (showToast, setError, set…Status…), thrown error messages, and the label /
// description / title / message properties of configuration objects. A comparison (mode === 'ready') shows nothing and is ignored.
// The places are listed in displayedStrings.testutil.ts, shared with hardcodedText.test.ts (any language, not only French).
//
// Blind spots, by construction: a text kept in a variable or returned by a function and displayed further away; and French words
// without an accent that the word list below does not know. The accent test and the word list are a heuristic, not a dictionary.
//
// Not covered here: the fallback of a missing key, t('key') || 'texte'. usedKeys.test.ts (KNOWN_GAP) and fallbackKeys.test.ts own that.

const ACCENT = /[àâäçéèêëîïôöûùüÿœ]/i;
const STRONG = /\b(ajouter|supprimer|fermer|ouvrir|annuler|valider|enregistrer|sauvegarder|chargement|charger|erreur|echec|fichier|chanson|morceau|paroles|creer|generer|telecharger|rechercher|bientot|choisir|selectionner|modifier|aucun|aucune|normaliser|separation|pistes|dossier|vitesse|prolonger|rogner|inverser|demarrage|arret|reseau)\b/i;
const FUNC = /\b(le|la|les|des|du|un|une|pour|avec|sans|dans|sur|est|sont|pas|vous|votre|ton|tes|ou|et|au|aux|ces|cette)\b/gi;

export function looksFrench(text: string): boolean {
  const s = text.replace(/\$\{[^}]*\}|\{\{[^}]*\}\}/g, ' ');
  return ACCENT.test(s) || STRONG.test(s) || (s.match(FUNC) ?? []).length >= 2;
}

// A text that is French on purpose (a language's own name, for instance). Empty today.
const ALLOWED: readonly string[] = [];

describe('French text written directly in the interface', () => {
  describe('the detector itself (so that it cannot go quiet by mistake)', () => {
    const french = (code: string) => displayedStrings(code).filter((f) => looksFrench(f.text)).map((f) => f.text);

    it('sees text between tags, in attributes, in expressions, in errors and in configuration objects', () => {
      expect(french('const A = () => <p>Fermer la fenêtre</p>;')).toEqual(['Fermer la fenêtre']);
      expect(french('const A = () => <button title="Télécharger">x</button>;')).toEqual(['Télécharger']);
      expect(french("const A = () => <p>{open ? 'Fermer' : 'Ouvrir'}</p>;")).toEqual(['Fermer', 'Ouvrir']);
      expect(french("const f = () => setError('Erreur réseau.');")).toEqual(['Erreur réseau.']);
      expect(french("const f = () => { throw new Error('Échec de la séparation.'); };")).toEqual(['Échec de la séparation.']);
      expect(french("const MODES = [{ label: 'Prolonger', desc: 'Prolonge le morceau' }];")).toEqual(['Prolonger', 'Prolonge le morceau']);
    });

    it('sees an unaccented French sentence', () => {
      expect(french('const A = () => <p>Separation en cours</p>;')).toEqual(['Separation en cours']);
      expect(french('const A = () => <p>Dossier de sortie</p>;')).toEqual(['Dossier de sortie']);
    });

    it('does not flag English text, a comparison, or a translated text', () => {
      expect(french('const A = () => <p>Close the window</p>;')).toEqual([]);
      expect(french("const A = () => <p>{mode === 'ready' && 'prêt'}</p>;").includes('prêt')).toBe(true); // shown when true: a real display
      expect(french("const A = () => mode === 'prêt' ? 1 : 2;")).toEqual([]); // a comparison shows nothing
      expect(french("const A = () => <p>{t('close')}</p>;")).toEqual([]);
    });

    it('leaves the fallback of a missing key to the other tests', () => {
      expect(french("const A = () => <p>{t('close') || 'Fermer'}</p>;")).toEqual([]);
      expect(french("const A = () => <p>{tf('close', 'Fermer')}</p>;")).toEqual([]);
    });

    it('reports where it found it', () => {
      expect(displayedStrings('const A = () => (\n  <div>\n    <p>Fermer</p>\n  </div>\n);')).toEqual([{ line: 3, text: 'Fermer' }]);
    });
  });

  describe('the interface', () => {
    it('scans the components it is meant to scan', () => {
      expect(sourceFiles().length).toBeGreaterThan(60); // guards the scan itself against silently reading nothing
    });

    it('has no French text outside the translation functions', () => {
      const offenders: string[] = [];
      for (const file of sourceFiles()) {
        for (const { line, text } of displayedStrings(fs.readFileSync(file, 'utf-8'), file)) {
          if (looksFrench(text) && !ALLOWED.includes(text)) offenders.push(`${path.relative(APP_DIR, file)}:${line}  « ${text.slice(0, 80)} »`);
        }
      }
      expect(offenders, 'French text shown as it is in every language: give it a key in the six language files and use t()').toEqual([]);
    });
  });
});
