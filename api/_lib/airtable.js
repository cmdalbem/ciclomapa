const AIRTABLE_API_BASE = 'https://api.airtable.com/v0';
const TABLE_CACHE_TTL_MS = 60 * 60 * 1000;
const tableCache = new Map();

function tableCacheKey(tableName, { view, filterByFormula, fields, pageSize } = {}) {
  return JSON.stringify({
    tableName,
    view: view || null,
    filterByFormula: filterByFormula || null,
    fields: fields || null,
    pageSize: pageSize || 100,
  });
}

function clearAirtableTableCache(tableName) {
  if (!tableName) {
    tableCache.clear();
    return;
  }
  for (const key of [...tableCache.keys()]) {
    if (JSON.parse(key).tableName === tableName) tableCache.delete(key);
  }
}

function getAirtableConfig() {
  const apiKey = process.env.AIRTABLE_API_KEY;
  const baseId = process.env.AIRTABLE_BASE_ID;
  if (!apiKey || !baseId) {
    const err = new Error('Airtable is not configured');
    err.statusCode = 500;
    throw err;
  }
  return { apiKey, baseId };
}

function airtableError(message, statusCode) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

async function readAirtableJson(response) {
  if (!response.ok) {
    throw airtableError('Airtable request failed', 502);
  }
  try {
    return await response.json();
  } catch {
    throw airtableError('Airtable request failed', 502);
  }
}

async function fetchAirtableTableUncached(
  tableName,
  { view, filterByFormula, fields, pageSize = 100 } = {}
) {
  const { apiKey, baseId } = getAirtableConfig();
  const records = [];
  let offset;

  do {
    const url = new URL(
      `${AIRTABLE_API_BASE}/${encodeURIComponent(baseId)}/${encodeURIComponent(tableName)}`
    );
    if (view) url.searchParams.set('view', view);
    if (filterByFormula) url.searchParams.set('filterByFormula', filterByFormula);
    if (pageSize) url.searchParams.set('pageSize', String(pageSize));
    if (Array.isArray(fields)) {
      fields.forEach((field) => {
        url.searchParams.append('fields[]', field);
      });
    }
    if (offset) url.searchParams.set('offset', offset);

    const response = await fetch(url, {
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
    });
    const data = await readAirtableJson(response);
    if (Array.isArray(data.records)) {
      records.push(...data.records);
    }
    offset = data.offset;
  } while (offset);

  return records;
}

async function fetchAirtableTable(tableName, options = {}) {
  const { bypassCache = false, cacheTtlMs = TABLE_CACHE_TTL_MS, ...query } = options;
  if (bypassCache || cacheTtlMs <= 0) {
    return fetchAirtableTableUncached(tableName, query);
  }

  const key = tableCacheKey(tableName, query);
  const now = Date.now();
  const hit = tableCache.get(key);
  if (hit) {
    if (hit.records && hit.expiresAt > now) return hit.records;
    if (hit.inflight) return hit.inflight;
  }

  const inflight = fetchAirtableTableUncached(tableName, query)
    .then((records) => {
      const current = tableCache.get(key);
      if (current && current.inflight === inflight) {
        tableCache.set(key, { records, expiresAt: Date.now() + cacheTtlMs });
      }
      return records;
    })
    .catch((err) => {
      const current = tableCache.get(key);
      if (current && current.inflight === inflight) tableCache.delete(key);
      throw err;
    });
  tableCache.set(key, { inflight, expiresAt: 0 });
  return inflight;
}

async function createAirtableRecord(tableName, fields) {
  const { apiKey, baseId } = getAirtableConfig();
  const url = `${AIRTABLE_API_BASE}/${encodeURIComponent(baseId)}/${encodeURIComponent(tableName)}`;
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ records: [{ fields }] }),
  });
  const data = await readAirtableJson(response);
  clearAirtableTableCache(tableName);
  return data;
}

function sendJson(res, status, body, headers = {}) {
  Object.entries(headers).forEach(([key, value]) => {
    res.setHeader(key, value);
  });
  res.status(status).json(body);
}

function publicErrorMessage(err, status) {
  if (status === 400) return err.message || 'Invalid request';
  if (status === 405) return 'Method not allowed';
  if (status === 500 && err.message === 'Airtable is not configured') {
    return 'Airtable is not configured';
  }
  return 'Airtable request failed';
}

function sendError(res, err) {
  const status = Number.isInteger(err.statusCode) ? err.statusCode : 500;
  sendJson(
    res,
    status,
    { error: publicErrorMessage(err, status) },
    { 'Cache-Control': 'no-store' }
  );
}

function methodNotAllowed(res, allow) {
  res.setHeader('Allow', allow);
  sendJson(res, 405, { error: 'Method not allowed' }, { 'Cache-Control': 'no-store' });
}

module.exports = {
  fetchAirtableTable,
  createAirtableRecord,
  clearAirtableTableCache,
  sendJson,
  sendError,
  methodNotAllowed,
};
