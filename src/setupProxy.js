/**
 * Local `/api/airtable/*` for `yarn start` (webpack-dev-server).
 * Default: disk cache under `.airtable-cache/` so refreshes don't burn quota.
 * First miss calls the same handlers as Vercel. `AIRTABLE_LIVE=1` skips the files.
 * `yarn dev:vercel` serves the real functions instead; this file never sees `/api`.
 */
const fs = require('fs');
const path = require('path');

const commentsHandler = require('../api/airtable/comments');
const metadataHandler = require('../api/airtable/metadata');

const CACHE_DIR = path.join(__dirname, '..', '.airtable-cache');

function isLive() {
  const v = String(process.env.AIRTABLE_LIVE || '').toLowerCase();
  return v === '1' || v === 'true';
}

function cachePath(name) {
  return path.join(CACHE_DIR, `${name}.json`);
}

function readCache(name) {
  try {
    return JSON.parse(fs.readFileSync(cachePath(name), 'utf8'));
  } catch {
    return null;
  }
}

function writeCache(name, body) {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  fs.writeFileSync(cachePath(name), `${JSON.stringify(body, null, 2)}\n`);
}

function commentsCacheName(req) {
  const url = new URL(req.originalUrl || req.url || '/', 'http://localhost');
  return url.searchParams.get('all') === '1' ? 'comments-all' : 'comments';
}

function sendCached(res, body, cacheName) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Airtable-Dev-Cache', cacheName);
  res.status(200).json(body);
}

function wrapHandler(handler, { cacheName } = {}) {
  return async (req, res) => {
    req.url = req.originalUrl || req.url;

    if (!isLive() && cacheName) {
      const cached = readCache(cacheName);
      if (cached) {
        sendCached(res, cached, `${cacheName}-hit`);
        return;
      }
    }

    const origJson = res.json.bind(res);
    const origStatus = res.status.bind(res);
    let statusCode = res.statusCode || 200;
    res.status = (code) => {
      statusCode = code;
      return origStatus(code);
    };
    res.json = (body) => {
      if (!isLive() && cacheName && statusCode === 200) {
        writeCache(cacheName, body);
        console.info(`[airtable-dev] cached ${cacheName} from Airtable`);
      }
      return origJson(body);
    };

    if (!isLive() && cacheName) {
      console.info(`[airtable-dev] cache miss, fetching Airtable for ${cacheName}`);
    }
    // Disk hit never reaches here. Live mode and first miss must not reuse
    // the in-function 1h cache, or AIRTABLE_LIVE / deleting the files would lie.
    req.bypassAirtableCache = true;
    await handler(req, res);
  };
}

function parseJsonBody(req) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    return Promise.resolve(req.body);
  }
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function appendDevComment(cacheName, body) {
  const cached = readCache(cacheName);
  if (!cached || !Array.isArray(cached.comments)) return;
  cached.comments.push({
    id: `dev-${Date.now()}`,
    fields: {
      status: 'Aberta',
      latlong: body.latlong,
      location: body.location,
      text: body.text,
      tags: body.tags,
      createdAt: new Date().toISOString(),
    },
  });
  writeCache(cacheName, cached);
}

async function handleDevPost(req, res) {
  if (isLive()) {
    req.url = req.originalUrl || req.url;
    if (req.body == null) {
      try {
        req.body = await parseJsonBody(req);
      } catch {
        res.status(400).json({ error: 'Invalid request' });
        return;
      }
    }
    await commentsHandler(req, res);
    return;
  }

  let body;
  try {
    body = await parseJsonBody(req);
  } catch {
    res.status(400).json({ error: 'Invalid request' });
    return;
  }
  req.body = body;
  appendDevComment('comments', body);
  appendDevComment('comments-all', body);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Airtable-Dev-Cache', 'fake-post');
  res.status(201).json({ ok: true });
}

module.exports = function airtableDevProxy(app) {
  app.get('/api/airtable/metadata', wrapHandler(metadataHandler, { cacheName: 'metadata' }));
  app.get('/api/airtable/comments', (req, res) =>
    wrapHandler(commentsHandler, { cacheName: commentsCacheName(req) })(req, res)
  );
  app.post('/api/airtable/comments', handleDevPost);
};
