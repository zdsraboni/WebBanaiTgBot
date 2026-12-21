const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync(require.resolve('../src/services/poller'), 'utf8');

async function poll(status, code, mode = 'api') {
    let tick;
    const calls = { requests: 0, writes: 0, messages: 0 };
    const mocks = {
        axios: {
            async get(url) {
                calls.requests++;
                throw Object.assign(new Error('HTTP failure'), {
                    config: { url }, response: { status, data: { code } }
                });
            }
        },
        '../config/settings': { ADMIN_ID: 1 },
        '../utils/db': {
            getAdminConfig: async () => ({
                twitterConfig: { mode, apiKey: 'fake', targetHandle: 'test' }
            }),
            updateLastId: async () => { calls.writes++; }
        },
        '../utils/handlers': {}
    };
    const mod = { exports: {} };
    vm.runInNewContext(source, {
        module: mod, require: name => mocks[name],
        setInterval(fn, ms) { assert.equal(ms, 60000); tick = fn; return 1; },
        clearInterval(id) { assert.equal(id, 1); tick = null; }
    });
    mod.exports.init({ telegram: { sendMessage: async () => { calls.messages++; } } });
    await new Promise(resolve => setImmediate(resolve));
    if (tick) await tick();
    return calls;
}

test('shutdown stops the one-minute loop and leaves the last like untouched', async () => {
    assert.deepEqual(await poll(410, 'service_discontinued'), { requests: 1, writes: 0, messages: 0 });
});

test('other HTTP errors keep polling and 401 still warns the admin', async () => {
    assert.equal((await poll(410, 'other')).requests, 2);
    assert.equal((await poll(503, 'service_discontinued')).requests, 2);
    assert.equal((await poll(401)).messages, 2);
});

test('webhook mode makes no API requests', async () => {
    assert.equal((await poll(410, 'service_discontinued', 'webhook')).requests, 0);
});
