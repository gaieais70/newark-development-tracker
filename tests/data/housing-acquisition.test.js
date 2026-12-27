import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fetchHousingSnapshot } from '../../scripts/fetch-housing-sites.mjs';

const layerUrl = 'https://services1.arcgis.com/WAUuvHqqP3le2PMh/arcgis/rest/services/GOAL_2_POINTS/FeatureServer/0';
const itemId = 'd1438b68d63f43528f4fb35f2e20c533';
const profileIds = Array.from({ length: 1223 }, (_, index) => index + 1).filter((id) => ![149, 150, 221, 301, 336, 626, 627].includes(id));
const profileIdDigest = 'ace2698dfa1be3a20f4c8288725bcc8bfb15d4a2a28ef806e2907e5dce9adc5e';
const edit = 1772790283047;
function geojson(ids = profileIds, { extraProperty = false, transfer = false, nestedTransfer = false, error = false } = {}) {
  if (error) return { error: { code: 500, message: 'service error' } };
  return {
    type: 'FeatureCollection',
    ...(transfer ? { exceededTransferLimit: true } : {}),
    ...(nestedTransfer ? { properties: { exceededTransferLimit: true } } : {}),
    features: ids.map((id) => ({
      type: 'Feature', geometry: { type: 'Point', coordinates: [-74.17, 40.74] },
      properties: {
        OBJECTID: id, MUN: '0714', ADDRESS: null, WARD: '3', PROJ_ID: 'P-1',
        PZProjName: 'Test site', PAMS_PIN: null,
        ...(extraProperty ? { OWNER_NAME: 'not allowed' } : {}),
      },
    })),
  };
}
function fakeArcgis(options = {}) {
  let afterFetch = false;
  const requests = [];
  const idsBefore = options.preIdsChanged ? [...profileIds.slice(1), 1224] : profileIds.slice(0, options.recordCount ?? 1216);
  const idsAfter = options.idsChanged ? [...idsBefore.slice(1), 1217] : idsBefore;
  const respond = (body) => ({ ok: true, status: 200, json: async () => body, arrayBuffer: async () => Buffer.from(JSON.stringify(body)) });
  const profileResponse = (kind, body) => {
    const flag = options.profileTransferFlag;
    if (!flag || flag.kind !== kind || flag.stage !== (afterFetch ? 'after' : 'before')) return respond(body);
    return respond(flag.location === 'nested'
      ? { ...body, properties: { ...(body.properties ?? {}), exceededTransferLimit: true } }
      : { ...body, exceededTransferLimit: true });
  };
  const fetchImpl = async (input) => {
    const url = new URL(input);
    requests.push(url.toString());
    if (url.pathname.endsWith('/FeatureServer/0')) {
      return respond({ name: 'ProjectPts_20240419', serviceItemId: itemId, editingInfo: { lastEditDate: options.editChanged && afterFetch ? edit + 1 : edit } });
    }
    if (url.pathname.endsWith('/query')) {
      if (url.searchParams.get('f') === 'geojson') {
        afterFetch = true;
        return respond(geojson(idsBefore, options));
      }
      if (url.searchParams.get('returnCountOnly') === 'true') return profileResponse('count', { count: options.countChanged && afterFetch ? idsBefore.length + 1 : idsBefore.length });
      if (url.searchParams.get('returnIdsOnly') === 'true') return profileResponse('ids', { objectIdFieldName: 'OBJECTID', objectIds: options.idsChanged && afterFetch ? idsAfter : idsBefore });
    }
    throw new Error(`Unexpected ArcGIS URL: ${url}`);
  };
  return { fetchImpl, requests };
}

test('stable acquisition captures exactly 1,216 allowlisted features and byte metadata', async () => {
  const fake = fakeArcgis();
  const acquired = await fetchHousingSnapshot({ fetchImpl: fake.fetchImpl, now: () => new Date('2026-10-04T23:15:00.000Z') });
  const digest = createHash('sha256').update(acquired.bytes).digest('hex');
  assert.equal(acquired.manifest.record_count, 1216);
  assert.equal(acquired.manifest.bytes, acquired.bytes.length);
  assert.equal(acquired.manifest.sha256, digest);
  assert.equal(acquired.manifest.retrieved_at, '2026-10-04T23:15:00.000Z');
  assert.equal(acquired.manifest.last_edit_date, edit);
  assert.equal(acquired.manifest.objectid_count, 1216);
  assert.equal(acquired.manifest.objectid_sha256, profileIdDigest);
  assert.equal(acquired.manifest.layer_url, `${layerUrl}?f=json`);
  const query = new URL(acquired.manifest.query_url);
  assert.equal(query.origin + query.pathname, `${layerUrl}/query`);
  assert.equal(query.searchParams.get('f'), 'geojson');
  assert.equal(query.searchParams.get('where'), '1=1');
  assert.equal(query.searchParams.get('outFields'), 'OBJECTID,MUN,ADDRESS,WARD,PROJ_ID,PZProjName,PAMS_PIN');
  assert.equal(query.searchParams.get('outSR'), '4326');
  assert.equal(query.searchParams.get('orderByFields'), 'OBJECTID');
  assert.equal(query.searchParams.get('resultRecordCount'), '2000');
  assert.equal(fake.requests.length, 7, 'metadata/count/IDs before and after plus data request');
});

test('acquisition rejects before/after count, OBJECTID, and edit drift', async () => {
  for (const [options, pattern] of [
    [{ countChanged: true }, /count|changed/i],
    [{ idsChanged: true }, /ID|OBJECTID|changed/i],
    [{ preIdsChanged: true }, /identity|OBJECTID|profile/i],
    [{ editChanged: true }, /edit|changed/i],
  ]) {
    const fake = fakeArcgis(options);
    await assert.rejects(fetchHousingSnapshot({ fetchImpl: fake.fetchImpl }), pattern);
  }
});

test('acquisition rejects wrong count, extra fields, incomplete/limited data, and ArcGIS errors', async () => {
  for (const [options, pattern] of [
    [{ recordCount: 1215 }, /1216|count/i],
    [{ extraProperty: true }, /property|field|allowlist/i],
    [{ transfer: true }, /transfer/i],
    [{ nestedTransfer: true }, /transfer/i],
    [{ error: true }, /ArcGIS|error/i],
  ]) {
    await assert.rejects(fetchHousingSnapshot({ fetchImpl: fakeArcgis(options).fetchImpl }), pattern);
  }
});

test('acquisition rejects top-level and nested transfer-limit flags on before/after count and ID profiles', async () => {
  for (const stage of ['before', 'after']) {
    for (const kind of ['count', 'ids']) {
      for (const location of ['top', 'nested']) {
        const options = { profileTransferFlag: { stage, kind, location } };
        await assert.rejects(fetchHousingSnapshot({ fetchImpl: fakeArcgis(options).fetchImpl }), /transfer/i, `${stage} ${kind} ${location}`);
      }
    }
  }
});

test('importing the acquisition module does not execute its CLI', async () => {
  const module = await import(`../../scripts/fetch-housing-sites.mjs?guard=${Date.now()}`);
  assert.equal(typeof module.fetchHousingSnapshot, 'function');
});
