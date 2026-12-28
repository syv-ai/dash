import { parentPort, workerData } from 'worker_threads';
import { tallyTranscripts } from './transcriptTally';

/** What `transcriptTally` counts, off main's thread: a busy week's transcripts are gigabytes. */
export interface TallyJob {
  projectsDir: string;
  since: number;
}

const { projectsDir, since } = workerData as TallyJob;
void tallyTranscripts(projectsDir, since).then((tallies) => parentPort?.postMessage(tallies));
