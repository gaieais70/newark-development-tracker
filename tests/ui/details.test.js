import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { showDetails } from '../../src/shared/ui/details.js';

test('housing site details show safe labels, Site ID fallback, and unknown source caveats', () => {
  const dom = new JSDOM('<section id="details"></section>');
  const container = dom.window.document.getElementById('details');
  showDetails(container, {
    id: 'housing-site:17', kind: 'housing_site', title: 'Site #17', coordinates: [-74.17, 40.73],
    sourceObjectId: '17', projectId: null, parcelId: null, address: null, ward: null, sourceUrl: 'javascript:alert(1)',
    raw: { OBJECTID: 17, MUN: '0714', ADDRESS: null, WARD: null, PROJ_ID: null, PZProjName: null, PAMS_PIN: null, OWNER: 'hidden owner', UNITS: 99, STATUS: 'active' },
  });
  assert.equal(container.querySelector('h2')?.textContent, 'Site #17');
  assert.match(container.textContent, /City-linked housing tracker site/);
  assert.match(container.textContent, /Source point ID:\s*17/);
  assert.match(container.textContent, /Project reference:\s*unknown/);
  assert.match(container.textContent, /Name:\s*unknown/);
  assert.match(container.textContent, /Address:\s*unknown/);
  assert.match(container.textContent, /Ward:\s*unknown/);
  assert.match(container.textContent, /Parcel reference:\s*unknown/);
  assert.match(container.textContent, /Source link:\s*unknown/);
  assert.ok(container.textContent.includes('point record; project status and source record date unverified.'));
  assert.equal(container.querySelector('a'), null);
  assert.doesNotMatch(container.textContent, /hidden owner|99|active/);
  dom.window.close();
});

test('housing site name and address markup remain literal and an HTTPS source is linked', () => {
  const dom = new JSDOM('<section id="details"></section>');
  const container = dom.window.document.getElementById('details');
  const name = '<img src=x onerror=alert(1)>';
  const address = '<script>alert(2)</script>';
  showDetails(container, {
    id: 'housing-site:18', kind: 'housing_site', title: name, coordinates: [-74.18, 40.74],
    sourceObjectId: '18', projectId: 'REF-1', parcelId: 'PIN-18', address, ward: '1',
    sourceUrl: 'https://example.org/source',
    raw: { OBJECTID: 18, MUN: '0714', ADDRESS: address, WARD: '1', PROJ_ID: 'REF-1', PZProjName: name, PAMS_PIN: 'PIN-18', EXTRA: '<b>hidden</b>' },
  });
  assert.equal(container.querySelector('img,script,b'), null);
  assert.equal(container.querySelector('h2')?.textContent, 'Site #18');
  assert.ok(container.textContent.includes(name));
  assert.ok(container.textContent.includes(address));
  assert.equal(container.querySelector('a')?.href, 'https://example.org/source');
  assert.equal((container.textContent.match(/<img src=x onerror=alert\(1\)>/g) ?? []).length, 1);
  assert.equal((container.textContent.match(/<script>alert\(2\)<\/script>/g) ?? []).length, 1);
  assert.doesNotMatch(container.textContent, /hidden/);
  dom.window.close();
});
