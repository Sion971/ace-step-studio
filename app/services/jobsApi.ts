// services/jobsApi.ts: stopping the songs being made (routes/generate.ts). Both throw when the server did not hear.
import { request, RequestError } from './request';

export const jobsApi = {
  /** Stops one song, waiting or on the card. One the server does not know any more is stopped. */
  cancel: async (jobId: string, token: string): Promise<void> => {
    try {
      await request(`/api/generate/cancel/${jobId}`, { method: 'POST', token });
    } catch (error) {
      if (!(error instanceof RequestError && error.status === 404)) throw error;
    }
  },
  /** Stops them all. */
  cancelAll: async (token: string): Promise<void> => { await request('/api/generate/reset', { method: 'POST', token }); },
};
