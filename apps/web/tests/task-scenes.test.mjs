import test from 'node:test';
import assert from 'node:assert/strict';
import { browseTaskScenes } from '../src/lib/task-scenes.ts';
import { taskScenes } from '../../server/src/task-scenes.ts';

const featured = ['drawings','digitize-drawings','documents','finance','data','slides','research','development','web-development','web-design','branding'];
const ids = scenes => scenes.map(scene => scene.id);

test('new-message categories and extension center expose the same default catalog', () => {
  const before = ids(taskScenes);
  const center = browseTaskScenes(taskScenes, []);
  const shortcuts = ['office','code','design'].flatMap(mode => browseTaskScenes(taskScenes.filter(scene => scene.mode === mode), []));
  assert.deepEqual(ids(center), featured);
  assert.deepEqual(ids(shortcuts), ids(center));
  assert.deepEqual(ids(taskScenes), before, 'Browsing must not reorder the source catalog');
  assert.equal(center[0], taskScenes[0], 'Scene templates and execution resources remain intact');
});

test('favoriting a searchable scene adds it to both entry points and unfavoriting removes it', () => {
  const other = taskScenes.find(scene => !featured.includes(scene.id));
  const favorites = [other.id, 'drawings', 'stale-scene'];
  assert.equal(browseTaskScenes(taskScenes, favorites)[0].id, 'drawings');
  assert.ok(browseTaskScenes(taskScenes, favorites).includes(other));
  assert.deepEqual(ids(browseTaskScenes(taskScenes, favorites, { onlyFavorites: true })), ['drawings', other.id]);
  assert.ok(browseTaskScenes(taskScenes.filter(scene => scene.mode === other.mode), favorites).includes(other));
  assert.ok(!browseTaskScenes(taskScenes, []).includes(other));
  assert.deepEqual(browseTaskScenes(taskScenes, [], { onlyFavorites: true }), []);
});

test('search still reaches scenes outside the default selection, including every template title', () => {
  const other = taskScenes.find(scene => !featured.includes(scene.id));
  assert.ok(browseTaskScenes(taskScenes, [], { query: `  ${other.name}  ` }).includes(other));
  const documents = taskScenes.find(scene => scene.id === 'documents');
  assert.ok(browseTaskScenes(taskScenes, [], { query: documents.templates.at(-1).title }).includes(documents));
  assert.deepEqual(browseTaskScenes(taskScenes, ['drawings'], { query: other.name, onlyFavorites: true }), []);
});
