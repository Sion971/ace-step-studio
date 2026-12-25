// i18n/displayedStrings.testutil.ts
//
// The texts a source file shows, read the way the compiler does (syntax tree). Used by the tests that look for text written in the
// code instead of the language files: hardcodedFrench.test.ts and hardcodedText.test.ts.

import fs from 'node:fs';
import path from 'node:path';
import * as ts from 'typescript';

export interface DisplayedString { line: number; text: string; /** The message of a thrown error: shown only if something prints it. */ thrown?: true }

export const APP_DIR = path.resolve(__dirname, '..');
const SKIPPED_DIRS = new Set(['node_modules', 'dist', 'i18n', 'server', 'docs', 'audiomass-editor', 'data']);
/** The interface's own files, without the tests. */
export const sourceFiles = (dir: string = APP_DIR): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return SKIPPED_DIRS.has(entry.name) ? [] : sourceFiles(full);
    return /\.(ts|tsx)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) && !/\.d\.ts$/.test(entry.name) ? [full] : [];
  });

const ATTRS = new Set(['confirmLabel', 'cancelLabel', 'title', 'placeholder', 'alt', 'aria-label', 'label', 'tooltip', 'description', 'text', 'subtitle', 'helperText']);
const PROP_KEYS = new Set(['label', 'short', 'desc', 'description', 'title', 'placeholder', 'message', 'text', 'tooltip', 'hint', 'subtitle', 'heading', 'caption']);
/** A variable, property or attribute whose name says that it holds a text: progressText, confirmLabel, emptyMessage. */
const TEXT_NAMES = /[a-z](Text|Label|Title|Message|Hint|Tooltip|Caption|Description|Placeholder)$/;
const NOTIFY_CALLEES = /^(showToast|toast|alert|confirm|prompt|notify)$/;
const NOTIFY_SETTERS = /^set\w*(Error|Message|Status|Toast|Notice|Warning|Info)$/;

const calleeName = (e: ts.Expression): string => (ts.isIdentifier(e) ? e.text : ts.isPropertyAccessExpression(e) ? e.name.text : '');
const isTranslationCall = (e: ts.Expression): boolean => ts.isCallExpression(e) && ['t', 'tf'].includes(calleeName(e.expression));

/** The strings an expression can show, without going through a call (so never into t(...)). */
function strings(node: ts.Node | undefined): string[] {
  if (!node) return [];
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return [node.text];
  if (ts.isTemplateExpression(node)) return [node.head.text + node.templateSpans.map((s) => '${…}' + s.literal.text).join('')];
  if (ts.isConditionalExpression(node)) return [...strings(node.whenTrue), ...strings(node.whenFalse)];
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node)) return strings(node.expression);
  if (ts.isBinaryExpression(node)) {
    const op = node.operatorToken.kind;
    if (op === ts.SyntaxKind.BarBarToken || op === ts.SyntaxKind.QuestionQuestionToken) {
      return isTranslationCall(node.left) ? [] : [...strings(node.left), ...strings(node.right)]; // t('key') || 'texte' is another test's job
    }
    if (op === ts.SyntaxKind.AmpersandAmpersandToken) return strings(node.right);
    if (op === ts.SyntaxKind.PlusToken) return [...strings(node.left), ...strings(node.right)];
  }
  return [];
}

export function displayedStrings(source: string, fileName = 'fixture.tsx'): DisplayedString[] {
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, fileName.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found: DisplayedString[] = [];
  const push = (node: ts.Node, text: string, thrown = false) => {
    const t = text.replace(/\s+/g, ' ').trim();
    if (t) found.push({ line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1, text: t, ...(thrown ? { thrown } : {}) });
  };
  const visit = (node: ts.Node): void => {
    if (ts.isJsxText(node)) {
      const t = node.getText(sf).replace(/\s+/g, ' ').trim();
      if (/\p{L}/u.test(t)) push(node, t);
    } else if (ts.isJsxAttribute(node)) {
      if ((ATTRS.has(node.name.getText(sf)) || TEXT_NAMES.test(node.name.getText(sf))) && node.initializer) {
        if (ts.isStringLiteral(node.initializer)) push(node, node.initializer.text);
        else if (ts.isJsxExpression(node.initializer)) strings(node.initializer.expression).forEach((s) => push(node, s));
      }
    } else if (ts.isJsxExpression(node) && (ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent))) {
      strings(node.expression).forEach((s) => push(node, s));
    } else if (ts.isCallExpression(node)) {
      const name = calleeName(node.expression);
      if ((NOTIFY_CALLEES.test(name) || NOTIFY_SETTERS.test(name)) && node.arguments.length) strings(node.arguments[0]).forEach((s) => push(node, s));
    } else if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && /Error$/.test(node.expression.text) && node.arguments?.length) {
      strings(node.arguments[0]).forEach((s) => push(node, s, true));
    } else if (ts.isPropertyAssignment(node)) {
      const key = ts.isIdentifier(node.name) || ts.isStringLiteral(node.name) ? node.name.text : '';
      if (PROP_KEYS.has(key) || TEXT_NAMES.test(key)) strings(node.initializer).forEach((s) => push(node, s));
    } else if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && /LABELS$/.test(node.name.text) && node.initializer) {
      const table = ts.isAsExpression(node.initializer) ? node.initializer.expression : node.initializer;
      if (ts.isObjectLiteralExpression(table)) table.properties.forEach((p) => { if (ts.isPropertyAssignment(p)) strings(p.initializer).forEach((s) => push(p, s)); });
    } else if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && TEXT_NAMES.test(node.name.text)) {
      strings(node.initializer).forEach((s) => push(node, s));
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}
