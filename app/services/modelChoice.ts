// The model the user picked last in this page, kept outside the Create panel: the panel is rebuilt when the user comes
// back to the Create tab, while a download it started goes on. At the end of that download, the model is loaded only if
// it is still the one picked (the user may have picked another meanwhile, in a panel opened again).
let chosen: string | null = null;

/** Records the user's pick (null forgets it: a test, or nothing picked yet). */
export function noteModelChoice(model: string | null): void {
  chosen = model;
}

/** Whether `model` is the user's last pick in this page. */
export function isStillChosen(model: string): boolean {
  return chosen === model;
}
