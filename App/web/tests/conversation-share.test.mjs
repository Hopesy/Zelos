import test from 'node:test';
import assert from 'node:assert/strict';
import {conversationShareHtml} from '../src/lib/conversation-share.ts';
test('downloaded conversation snapshot escapes model/user HTML and cannot load remote content',()=>{
  const html=conversationShareHtml({title:'<img src=x onerror=alert(1)>',messages:[{role:'user',content:'<script>alert(1)</script>'},{role:'assistant',content:'Answer & <iframe src="https://example.com">'}]});
  assert.match(html,/&lt;script&gt;/);assert.doesNotMatch(html,/<script>|<iframe|<img/);assert.match(html,/Content-Security-Policy/);assert.match(html,/default-src 'none'/);
});
