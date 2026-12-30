import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { authMiddleware } from '../middleware/auth.js';
import { loraHub } from '../services/lora-hub-studio.js';
import { loadCatalogFile } from '../services/lora-catalog.js';
import { createLoraHubRouter } from './lora-hub-router.js';

const here = path.dirname(fileURLToPath(import.meta.url));

// app/server/src/routes/lora-hub.ts -> app/server/catalog/lora-catalog.json. Read at each request: editing the file needs no restart.
const CATALOG_FILE = path.join(here, '../../catalog/lora-catalog.json');

export default createLoraHubRouter({
  auth: authMiddleware,
  hub: loraHub,
  catalog: () => loadCatalogFile(CATALOG_FILE),
});
