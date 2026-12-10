// Model downloads started from the model menu, kept by the server rather than by the page that asked.
//
// A download used to live as long as the HTTP request that started it: the request's end killed it, and nothing stopped
// a second request for the same model from starting a second huggingface-cli into the same folder. Here one download runs
// per model; a request follows it (the first one starts it), and stopping to follow (tab change, reload, closed page)
// leaves it running. `running()` says what runs and how far, for a page that comes back.

export interface DownloadEvent {
  status: 'downloading' | 'progress' | 'done' | 'error';
  model: string;
  message: string;
  /** Last percentage read from the downloader's output, on the event a returning page hears first. */
  percent?: number;
}

type Listener = (event: DownloadEvent) => void;
/** Starts the download of a model; it reports through `emit`, and ends with one 'done' or 'error' event. */
export type StartDownload = (model: string, emit: (event: DownloadEvent) => void) => void;

interface Job {
  percent: number | null;
  listeners: Set<Listener>;
}

export function createDownloadJobs() {
  const jobs = new Map<string, Job>();

  const tell = (job: Job, event: DownloadEvent) => {
    for (const listener of [...job.listeners]) {
      try {
        listener(event);
      } catch {
        // A response already closed: the others must still hear the event
      }
    }
  };

  return {
    /** Follows the download of `model`, starting it unless one runs. Returns what stops following (never the download). */
    follow(model: string, start: StartDownload, listener: Listener): () => void {
      let job = jobs.get(model);
      const isNew = !job;
      if (!job) {
        job = { percent: null, listeners: new Set() };
        jobs.set(model, job);
      }
      job.listeners.add(listener);
      const first: DownloadEvent = { status: 'downloading', model, message: `Downloading ${model}...` };
      if (job.percent !== null) first.percent = job.percent;
      listener(first);
      if (isNew) {
        const current = job;
        start(model, (event) => {
          if (jobs.get(model) !== current) return; // after its end
          const pct = event.message.match(/(\d+)%/);
          if (pct) current.percent = Number(pct[1]);
          if (event.status === 'done' || event.status === 'error') jobs.delete(model);
          tell(current, event);
        });
      }
      const followed = job;
      return () => { followed.listeners.delete(listener); };
    },

    /** The downloads under way, in the order they started, with the last percentage seen (null before the first). */
    running(): Array<{ model: string; percent: number | null }> {
      return [...jobs].map(([model, job]) => ({ model, percent: job.percent }));
    },
  };
}

/** The server's downloads (one process, one list). */
export const modelDownloads = createDownloadJobs();
