import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import worker from './worker.mjs';

const sealedDirectory = fileURLToPath(new URL('./sealed/', import.meta.url));
const localOrigin = 'http://localhost';
const answerLimit = 4096;
const port = Number(process.env.PORT || 10000);
const host = process.env.HOST || '0.0.0.0';

for (const name of ['QUIZ_ANSWER', 'QUIZ_ASSET_KEY', 'QUIZ_SESSION_KEY']) {
  if (!process.env[name]) throw new Error('Missing environment variable ' + name);
}
if (!/^[a-f0-9]{64}$/.test(process.env.QUIZ_ASSET_KEY)) {
  throw new Error('QUIZ_ASSET_KEY must be a 64-character hexadecimal key');
}

const environment = {
  QUIZ_ANSWER: process.env.QUIZ_ANSWER,
  QUIZ_ASSET_KEY: process.env.QUIZ_ASSET_KEY,
  QUIZ_SESSION_KEY: process.env.QUIZ_SESSION_KEY,
  ASSETS: {
    async fetch(request) {
      const pathname = new URL(request.url).pathname;
      const filename = resolve(sealedDirectory, pathname.slice('/sealed/'.length));
      if (!pathname.startsWith('/sealed/') || !filename.startsWith(resolve(sealedDirectory) + sep)) {
        return new Response(null, { status: 404 });
      }
      try {
        if (request.method === 'HEAD') {
          const asset = await stat(filename);
          return new Response(null, { status: asset.isFile() ? 200 : 404 });
        }
        return new Response(await readFile(filename), { status: 200 });
      } catch (error) {
        if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return new Response(null, { status: 404 });
        throw error;
      }
    },
  },
};

const server = createServer(async (incoming, outgoing) => {
  try {
    const url = new URL(incoming.url, localOrigin);
    if (url.origin !== localOrigin) {
      outgoing.writeHead(400).end();
      return;
    }
    const method = incoming.method;
    const isAnswerSubmission = method === 'POST' && url.pathname === '/enter';
    if (isAnswerSubmission && Number(incoming.headers['content-length']) > answerLimit) {
      outgoing.writeHead(413, { 'connection': 'close', 'cache-control': 'no-store' }).end();
      return;
    }
    let body;
    if (isAnswerSubmission) {
      const chunks = [];
      let length = 0;
      for await (const chunk of incoming.iterator({ destroyOnReturn: false })) {
        length += chunk.length;
        if (length > answerLimit) {
          outgoing.writeHead(413, { 'connection': 'close', 'cache-control': 'no-store' }).end();
          return;
        }
        chunks.push(chunk);
      }
      body = Buffer.concat(chunks, length);
    }

    const request = new Request(url, { method, headers: new Headers(incoming.headers), body });
    const result = await worker.fetch(request, environment);
    outgoing.writeHead(result.status, Object.fromEntries(result.headers));
    if (result.body && method !== 'HEAD') {
      await pipeline(Readable.fromWeb(result.body), outgoing);
    } else {
      outgoing.end();
    }
  } catch (error) {
    console.error('Request failed', error.name);
    if (outgoing.headersSent) outgoing.destroy();
    else outgoing.writeHead(500, { 'cache-control': 'no-store' }).end('Service unavailable');
  }
});

server.listen(port, host, () => console.log('Aurora site listening on port ' + server.address().port));
