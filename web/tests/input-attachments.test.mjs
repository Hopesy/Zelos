import test from 'node:test';
import assert from 'node:assert/strict';
import { inputAttachments } from '../src/lib/input-attachments.ts';

test('attachments belong to their accepted message across edits, withdrawal and reload', () => {
  const files = [{ id: 'file', name: 'design.png', size: 512 }];
  const events = [
    { type: 'message_attachments', data: { messageId: 'first', files: [] } },
    { type: 'agent_input', data: { messageId: 'queued', files } },
    { type: 'input_updated', data: { messageId: 'queued', prompt: 'edited', files } },
    { type: 'input_cancelled', data: { messageId: 'queued' } },
    { type: 'message_attachments', data: { messageId: 'later', files: [{ id: 'other', name: 'later.txt', size: 2 }] } },
  ];
  const result = inputAttachments(JSON.parse(JSON.stringify(events)));
  assert.deepEqual(result.get('queued'), files);
  assert.deepEqual(result.get('first'), []);
  assert.equal(result.get('later')[0].id, 'other');
});
