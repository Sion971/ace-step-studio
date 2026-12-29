// @vitest-environment node
import { afterAll, beforeAll, expect, it } from 'vitest';
import express from 'express';
import multer from 'multer';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { receiveUpload } from './receive-upload.js';

let server: Server;
let base = '';
beforeAll(async () => {
  const app = express();
  app.post('/', receiveUpload((limits) => multer({
    storage: multer.memoryStorage(), limits,
    fileFilter: (_req, file, cb) => (file.originalname.endsWith('.txt') ? cb(new Error('Only audio')) : cb(null, true)),
  }).single('audio'), 1), (req, res) => { res.json({ size: req.file?.size }); });
  await new Promise<void>((r) => { server = app.listen(0, '127.0.0.1', () => r()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});
afterAll(() => { server.close(); });

const send = async (name: string, bytes: number) => {
  const form = new FormData();
  form.append('audio', new Blob([new Uint8Array(bytes)]), name);
  const r = await fetch(base, { method: 'POST', body: form });
  return { status: r.status, body: await r.json() };
};

it('takes a file up to the limit', async () => {
  expect(await send('a.wav', 1024 * 1024 - 1)).toEqual({ status: 200, body: { size: 1024 * 1024 - 1 } });
});
it('says that a file is too big, and the limit', async () => {
  expect(await send('a.wav', 2 * 1024 * 1024)).toEqual({ status: 413, body: { error: 'This file is too big: 1 MB at most', code: 'file_too_big' } });
});
it('says why another file is refused', async () => {
  expect(await send('a.txt', 10)).toEqual({ status: 400, body: { error: 'Only audio' } });
});
