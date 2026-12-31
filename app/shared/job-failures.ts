/** Why a song was not made, as the server writes it in the job: the page says these in its own language. */
export const JOB_FAILURE = {
  studioStopped: 'The Studio was stopped before this song was finished.',
  cancelled: 'Cancelled by user',
} as const;

/** The message of a generation that took too long (server/src/services/generation-errors.ts); the seconds are captured. */
export const TIMED_OUT = /timed out after (\d+) seconds/i;
