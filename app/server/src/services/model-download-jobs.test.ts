import { describe, expect, it } from 'vitest';
import { createDownloadJobs, type DownloadEvent } from './model-download-jobs.js';

/** A download started by the jobs: the test drives it through `emit`. */
function fakeStarter() {
  const started: Array<(event: DownloadEvent) => void> = [];
  return { started, start: (_model: string, emit: (event: DownloadEvent) => void) => { started.push(emit); } };
}

describe('model download jobs', () => {
  it('a second request for a model being downloaded follows that download instead of starting another', () => {
    const jobs = createDownloadJobs();
    const dl = fakeStarter();
    const a: DownloadEvent[] = [];
    const b: DownloadEvent[] = [];
    jobs.follow('xl-sft', dl.start, (e) => a.push(e));
    jobs.follow('xl-sft', dl.start, (e) => b.push(e));
    expect(dl.started).toHaveLength(1);
    dl.started[0]({ status: 'progress', model: 'xl-sft', message: 'Fetching 4 files:  50%' });
    dl.started[0]({ status: 'done', model: 'xl-sft', message: 'Download complete' });
    expect(a.map((e) => e.status)).toEqual(['downloading', 'progress', 'done']);
    expect(b.map((e) => e.status)).toEqual(['downloading', 'progress', 'done']);
  });

  it('a page that stops following (tab change, reload, closed page) does not stop the download', () => {
    const jobs = createDownloadJobs();
    const dl = fakeStarter();
    const stop = jobs.follow('xl-sft', dl.start, () => {});
    stop();
    expect(jobs.running()).toEqual([{ model: 'xl-sft', percent: null }]);
    const later: DownloadEvent[] = [];
    jobs.follow('xl-sft', dl.start, (e) => later.push(e));
    dl.started[0]({ status: 'done', model: 'xl-sft', message: 'Download complete' });
    expect(dl.started).toHaveLength(1);
    expect(later.at(-1)!.status).toBe('done');
  });

  it('says what runs and how far, and a page that comes back hears it at once', () => {
    const jobs = createDownloadJobs();
    const dl = fakeStarter();
    jobs.follow('xl-sft', dl.start, () => {});
    dl.started[0]({ status: 'progress', model: 'xl-sft', message: 'model-00002-of-00004.safetensors:  45%|####' });
    dl.started[0]({ status: 'progress', model: 'xl-sft', message: 'Moved to checkpoints/xl-sft' }); // no percentage: the last one stays
    expect(jobs.running()).toEqual([{ model: 'xl-sft', percent: 45 }]);
    const back: DownloadEvent[] = [];
    jobs.follow('xl-sft', dl.start, (e) => back.push(e));
    expect(back).toEqual([{ status: 'downloading', model: 'xl-sft', message: 'Downloading xl-sft...', percent: 45 }]);
  });

  it('a finished download is no longer listed, and a new request downloads again', () => {
    const jobs = createDownloadJobs();
    const dl = fakeStarter();
    jobs.follow('xl-sft', dl.start, () => {});
    dl.started[0]({ status: 'error', model: 'xl-sft', message: 'Download failed (exit 1)' });
    expect(jobs.running()).toEqual([]);
    jobs.follow('xl-sft', dl.start, () => {});
    expect(dl.started).toHaveLength(2);
  });

  it('downloads of two different models run side by side', () => {
    const jobs = createDownloadJobs();
    const dl = fakeStarter();
    jobs.follow('xl-sft', dl.start, () => {});
    jobs.follow('xl-turbo', dl.start, () => {});
    expect(dl.started).toHaveLength(2);
    expect(jobs.running().map((j) => j.model)).toEqual(['xl-sft', 'xl-turbo']);
  });

  it('a listener that throws (a closed response) does not stop the others from hearing the end', () => {
    const jobs = createDownloadJobs();
    const dl = fakeStarter();
    const heard: string[] = [];
    jobs.follow('xl-sft', dl.start, (e) => { if (e.status !== 'downloading') throw new Error('write after end'); });
    jobs.follow('xl-sft', dl.start, (e) => heard.push(e.status));
    dl.started[0]({ status: 'done', model: 'xl-sft', message: 'Download complete' });
    expect(heard.at(-1)).toBe('done');
    expect(jobs.running()).toEqual([]);
  });
});
