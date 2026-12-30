// services/studioApi.ts: the Studio itself: how its start goes, and what changed in it.
import { request, send } from './request';
import type { PipelineStatusDto } from './setup-view';

export const studioApi = {
  pipelineStatus: () => request<PipelineStatusDto>('/api/pipeline/status'),
  changelog: async () => (await send('/api/changelog')).text(),
};
