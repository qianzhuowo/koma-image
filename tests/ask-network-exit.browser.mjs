import test from 'node:test';
import assert from 'node:assert/strict';
import { useAskFixture, open, bind, askSettings, textReply, submitAsk } from './helpers/ask-fixture.mjs';

// ASK has no network exit of its own: sending, naming and one-off text tasks all go through services.fetch,
// which the desktop shell replaces with its Rust exit.
useAskFixture();

test('ASK send, naming and one-off text tasks all go through services.fetch', async () => {
  const f = await open('/#/image', { ready: '#prompt', ask: askSettings({ autoNaming: true, naming: { connectionId: 'chat', model: 'title-model' } }) });
  const { page, llm, calls } = f;
  try {
    await bind(page);
    await page.evaluate(() => {
      const p = document.body.__vue_app__._context.provides;
      const services = p[Object.getOwnPropertySymbols(p).find(k => k.description === 'application-services')];
      const exit = services.fetch;
      window.exitCalls = [];
      services.fetch = (url, init) => { exitCalls.push(JSON.parse(init.body).model); return exit(url, init); };
    });
    llm.push(textReply('第一段回答'), textReply('雨夜车站'));
    await page.evaluate(() => ask.show());
    await page.locator('#askPrompt').fill('画一张雨夜车站');
    await submitAsk(page);
    await page.waitForFunction(() => !ask.running.value && !ask.naming.value && ask.heading.value.title === '雨夜车站');
    llm.push(textReply('单次结果'));
    const once = await page.evaluate(() => ask.textOnce({ label: '测试', conversation: 'exit-test', promptVersion: 'exit-1', system: '只回复结果', text: '你好', maxTokens: 64 }, new AbortController().signal));
    assert.match(JSON.stringify(once), /单次结果/);
    const models = await page.evaluate(() => exitCalls);
    assert.deepEqual(models, ['reasoning-a', 'title-model', 'reasoning-a'], 'send, naming and the one-off task each used the shared exit');
    assert.equal(calls.length, models.length, 'no request bypassed it');
    assert.deepEqual(f.errors, []);
  } finally { await f.context.close(); }
});
