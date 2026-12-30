// Imported first by index.ts: a restore asked from the Settings is made here, before anything opens the database.
import { applyRestore } from './library-restore.js';
import { libraryPaths } from './library-paths.js';

try {
  applyRestore(libraryPaths());
} catch (error) {
  // Neither forward nor back: started now, the Studio would make an empty library in the place of the one set aside.
  console.error('[Restore] a file of the library could not be moved:', error instanceof Error ? error.message : error);
  console.error('[Restore] Nothing is lost. Close the windows and programs that use the Studio folder, then start the Studio again: it goes on from there.');
  process.exit(1);
}
