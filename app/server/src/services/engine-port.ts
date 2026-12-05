// The engine's port, checked before the engine is started. An engine left running (the server killed with kill -9, or by
// the system short of memory: outside Windows the engine leads its own process group and outlives the server) keeps the
// port, and a new engine could only fail on it. The server says so instead, with the process to stop.
import net from 'net';
import { execFile } from 'child_process';

/** True while something listens on the port (on this machine). */
export function portInUse(port: number, host = '127.0.0.1'): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.once('error', (err: NodeJS.ErrnoException) => resolve(err.code === 'EADDRINUSE' || err.code === 'EACCES'));
    probe.once('listening', () => probe.close(() => resolve(false)));
    probe.listen(port, host);
  });
}

/** The pid in a line of `ss -ltnp` ("users:(("python",pid=48213,fd=17))"), or null. */
export function pidFromSs(output: string): number | null {
  const m = output.match(/pid=(\d+)/);
  return m ? Number(m[1]) : null;
}

/**
 * The pid listening on the port in the output of `netstat -ano` (Windows), or null. The state column is translated with
 * Windows' language (LISTENING, ÉCOUTE, ABHÖREN…), so a listening line is told by its remote address, which is only a
 * wildcard with port 0 (0.0.0.0:0, [::]:0) while listening.
 */
export function pidFromNetstat(output: string, port: number): number | null {
  for (const line of output.split(/\r?\n/)) {
    const cols = line.trim().split(/\s+/);
    if (cols.length < 5 || cols[0] !== 'TCP') continue;
    if (cols[1].endsWith(`:${port}`) && cols[2].endsWith(':0')) return Number(cols[cols.length - 1]) || null;
  }
  return null;
}

const run = (file: string, args: string[]) => new Promise<string>((resolve) => {
  execFile(file, args, { timeout: 3000, windowsHide: true }, (err, stdout) => resolve(err ? '' : String(stdout)));
});

/** The process that listens on the port, when the system can tell (ss on Linux, netstat on Windows); null otherwise. */
export async function portHolderPid(port: number, platform: NodeJS.Platform = process.platform): Promise<number | null> {
  if (platform === 'win32') return pidFromNetstat(await run('netstat', ['-ano', '-p', 'TCP']), port);
  if (platform === 'linux') return pidFromSs(await run('ss', ['-ltnpH', `sport = :${port}`]));
  return null;
}

/** What the server says when the engine's port is taken before the engine starts. */
export function orphanEngineMessage(port: number, pid: number | null, platform: NodeJS.Platform = process.platform): string {
  const head = `Port ${port} is already taken, most likely by an engine left running after the Studio was stopped abruptly.`;
  if (platform === 'win32') {
    return pid
      ? `${head} Stop it with: taskkill /PID ${pid} /F — then start the Studio again.`
      : `${head} Find it with: netstat -ano | findstr :${port} — then: taskkill /PID <the number at the end> /F, and start the Studio again.`;
  }
  return pid
    ? `${head} Stop it with: kill ${pid} — then start the Studio again.`
    : `${head} Stop it with: fuser -k ${port}/tcp — then start the Studio again.`;
}
