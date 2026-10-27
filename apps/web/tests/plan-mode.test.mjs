import test from 'node:test';
import assert from 'node:assert/strict';
import { effectScope, ref, nextTick } from 'vue';
import { usePlanMode } from '../src/components/composer/use-plan-mode.ts';
import { composerCommands } from '../src/lib/composer-commands.ts';

test('new conversations start full while saved default and plan permissions remain explicit', async()=>{
  const scope=effectScope(),initial=ref(undefined);
  try{const mode=scope.run(()=>usePlanMode(()=> 'new',()=>initial.value));
    assert.equal(mode.permission.value,'full');assert.equal(mode.explicit.value,false);mode.toggle();assert.equal(mode.explicit.value,true);assert.equal(mode.permission.value,'plan');mode.toggle();assert.equal(mode.permission.value,'full');
    initial.value='default';await nextTick();assert.equal(mode.permission.value,'default');
    initial.value='plan';await nextTick();assert.equal(mode.permission.value,'plan');
  }finally{scope.stop();}
});

test('plan mode preserves execution permission, scopes it to the conversation and survives reload', async () => {
  const data = new Map();
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: { getItem:key=>data.get(key)??null, setItem:(key,value)=>data.set(key,value) } });
  const scope = effectScope(), key = ref('owner:task-a'), initial = ref('full');
  try {
    const mode = scope.run(() => usePlanMode(() => key.value, () => initial.value));
    mode.toggle();
    assert.equal(mode.permission.value, 'plan');
    assert.equal(mode.executionPermission.value, 'full');
    initial.value = 'plan'; await nextTick();
    mode.toggle(); assert.equal(mode.permission.value, 'full');
    mode.toggle(); mode.executionPermission.value = 'default';
    assert.equal(mode.permission.value, 'plan');
    mode.toggle(); assert.equal(mode.permission.value, 'default');
    mode.executionPermission.value = 'full'; mode.toggle();
    mode.remember('owner:task-new'); key.value = 'owner:task-new'; await nextTick();
    assert.equal(mode.executionPermission.value, 'full');
    key.value = 'other:task-new'; await nextTick();
    assert.equal(mode.executionPermission.value, 'default');
    mode.toggle(); assert.equal(mode.permission.value, 'default');
    assert.equal(composerCommands.find(command=>command.name==='plan').idleOnly, true);
  } finally {
    scope.stop();
    if (descriptor) Object.defineProperty(globalThis, 'sessionStorage', descriptor); else delete globalThis.sessionStorage;
  }
});
