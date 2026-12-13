/**
 * tests/utils/engineStub.js
 *
 * Answers chosen MKF calls in the page instead of the engine worker. The runtime sends every MKF
 * method through Comlink as `callMethod(<method>, ...args)` (WebSharedComponents
 * assets/js/mkfRuntime.js createMkfProxy); a post for one of the stubbed methods is not sent to the
 * worker, and its reply is handed to Comlink as the worker's own reply would be. Everything the
 * app does with the reply (the task queue's "Exception" handling, the Engine log) runs for real.
 *
 * Install before the page loads. `replies`: { <method>: <reply> }. A reply is the engine's string, e.g.
 * { get_insulation_section_thickness: '2.5e-05' } or { ...: 'Exception: <why>' }, or a function that is
 * handed the call's arguments in the page and returns that string, or null to let the real engine answer
 * the call. It runs in the page: it can use nothing from the spec file around it.
 */
export async function stubEngineCalls(page, replies) {
  if (replies == null || typeof replies !== 'object' || Object.keys(replies).length === 0) {
    throw new Error('stubEngineCalls needs { method: reply } for at least one MKF method');
  }
  const stubs = Object.fromEntries(Object.entries(replies).map(([method, reply]) =>
    [method, typeof reply === 'function' ? { source: reply.toString() } : { reply }]));
  await page.addInitScript((stubbed) => {
    window.__stubbedEngineCalls = [];
    for (const stub of Object.values(stubbed)) {
      if (stub.source != null) stub.answer = (0, eval)(`(${stub.source})`);
    }
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message, ...rest) {
      const method = message?.type === 'APPLY' && message.path?.[0] === 'callMethod'
        ? message.argumentList?.[0]?.value : null;
      if (method != null && Object.prototype.hasOwnProperty.call(stubbed, method)) {
        const args = message.argumentList.slice(1).map((arg) => arg.value);
        const reply = stubbed[method].answer ? stubbed[method].answer(...args) : stubbed[method].reply;
        if (reply == null) return post.call(this, message, ...rest);
        window.__stubbedEngineCalls.push({ method, args });
        const worker = this;
        const answer = () => setTimeout(() => worker.dispatchEvent(new MessageEvent('message', {
          data: { id: message.id, type: 'RAW', value: reply },
        })), 0);
        const held = window.__heldEngineReplies?.[method];
        if (held) held.push(answer);
        else answer();
        return undefined;
      }
      return post.call(this, message, ...rest);
    };
  }, stubs);
}

// The stubbed calls the page made, in order: [{ method, args }].
export async function stubbedEngineCalls(page) {
  return page.evaluate(() => {
    if (!Array.isArray(window.__stubbedEngineCalls)) throw new Error('stubEngineCalls was not installed');
    return window.__stubbedEngineCalls;
  });
}

// Keeps back the replies to the stubbed calls of `method` made from now on, until releaseEngineReplies: the engine takes
// its time, a stub does not, and what the app does in between is then not tested.
export async function holdEngineReplies(page, method) {
  await page.evaluate((name) => {
    window.__heldEngineReplies = { ...window.__heldEngineReplies, [name]: [] };
  }, method);
}

// Sends the replies kept back, in the order of their calls, and returns how many there were.
export async function releaseEngineReplies(page, method) {
  return page.evaluate((name) => {
    const held = window.__heldEngineReplies?.[name];
    if (!held) throw new Error(`The replies to '${name}' are not held`);
    delete window.__heldEngineReplies[name];
    held.forEach((answer) => answer());
    return held.length;
  }, method);
}
