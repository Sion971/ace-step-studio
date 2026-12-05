// @vitest-environment node
//
// An engine left running (the server killed with kill -9, or by the system short of memory) keeps the engine's port: the
// next launch used to fail with only "Port 8001 already in use" from the engine. The server now sees the port taken
// before starting the engine and says which process holds it and how to stop it.
import { describe, it, expect, afterEach } from 'vitest';
import net from 'net';
import { portInUse, pidFromSs, pidFromNetstat, orphanEngineMessage } from './engine-port.js';

let held: net.Server | null = null;
afterEach(async () => { if (held) await new Promise(r => held!.close(r)); held = null; });

describe('portInUse', () => {
  it('says a port is taken while something listens on it, and free once it stops', async () => {
    held = net.createServer();
    await new Promise<void>(r => held!.listen(0, '127.0.0.1', () => r()));
    const port = (held.address() as net.AddressInfo).port;
    expect(await portInUse(port)).toBe(true);
    await new Promise(r => held!.close(r)); held = null;
    expect(await portInUse(port)).toBe(false);
  });
});

describe('finding the process that holds the port', () => {
  it('reads the pid from `ss -ltnp` (Linux)', () => {
    const out = 'LISTEN 0 2048 127.0.0.1:8001 0.0.0.0:* users:(("python",pid=48213,fd=17))\n';
    expect(pidFromSs(out)).toBe(48213);
    expect(pidFromSs('')).toBeNull();
  });

  it('reads the pid from `netstat -ano` (Windows), for that port only, listening', () => {
    const out = [
      '  TCP    0.0.0.0:3001           0.0.0.0:0              LISTENING       900',
      '  TCP    127.0.0.1:8001         0.0.0.0:0              LISTENING       5120',
      '  TCP    127.0.0.1:8001         127.0.0.1:51000        ESTABLISHED     5120',
      '  TCP    127.0.0.1:18001        0.0.0.0:0              LISTENING       77',
    ].join('\r\n');
    expect(pidFromNetstat(out, 8001)).toBe(5120);
    expect(pidFromNetstat(out, 9999)).toBeNull();
  });
});

describe('netstat in another language', () => {
  it('finds the pid whatever the word for "listening" (here French Windows)', () => {
    const out = [
      '  TCP    127.0.0.1:8001         0.0.0.0:0              ÉCOUTE          5120',
      '  TCP    127.0.0.1:8001         127.0.0.1:51000        ESTABLISHED     5120',
      '  TCP    [::1]:8002             [::]:0                 ABHÖREN         6000',
    ].join('\r\n');
    expect(pidFromNetstat(out, 8001)).toBe(5120);
    expect(pidFromNetstat(out, 8002)).toBe(6000);
  });
});

describe('orphanEngineMessage', () => {
  it('names the port and gives the command to stop the process, with its pid when known', () => {
    expect(orphanEngineMessage(8001, 48213, 'linux')).toMatch(/8001.*kill 48213/s);
    expect(orphanEngineMessage(8001, 5120, 'win32')).toMatch(/8001.*taskkill \/PID 5120 \/F/s);
  });

  it('without a pid, gives the command that finds it', () => {
    expect(orphanEngineMessage(8001, null, 'linux')).toContain('fuser -k 8001/tcp');
    expect(orphanEngineMessage(8001, null, 'win32')).toContain('netstat -ano | findstr :8001');
  });
});
