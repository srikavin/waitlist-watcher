const {test} = require("node:test");
const assert = require("node:assert/strict");
const {advanceHealth, deliveryState, groupEvents} = require("../lib/notifier/worker/policy");
const transport = require("../lib/notifier/worker/send");

const {getDiscordContent} = require("../lib/notifier/worker/discord");

const addition = i => ({
    id: String(i), type: "section_added", course: "CMSC351", section: String(1000 + i),
    title: "Algorithms", semester: "202701", timestamp: "2026-11-01T00:00:00Z"
});

test("only Discord additions are batched", () => {
    const events = Array.from({length: 21}, (_, i) => addition(i));
    events.push({type: "open_seat_available"});
    assert.deepEqual(groupEvents("discord", events).map(group => group.length), [1, 10, 10, 1]);
    assert.equal(groupEvents("web_hook", events).length, 22);
});

test("Discord retains original embeds and splits duplicate history URLs", () => {
    const events = [{...addition(0), type: "course_added", section: undefined}, addition(1), addition(2),
        {...addition(1), id: "again"}];
    const groups = groupEvents("discord", events);
    assert.deepEqual(groups.map(group => group.length), [3, 1]);
    const messages = groups.map(getDiscordContent);
    assert.deepEqual(messages.flatMap(message => message.embeds),
        events.map(event => getDiscordContent([event]).embeds[0]));
    assert.equal(messages[0].embeds[0].title, "Course CMSC351 Added");
    assert.equal(messages[0].embeds[1].title, "Section CMSC351-1001 Added");
    assert.equal(messages[0].embeds[1].fields[0].value, "Algorithms");
});

test("long Discord additions split before the combined text limit", () => {
    const events = Array.from({length: 10}, (_, i) => ({...addition(i), title: "A".repeat(1000)}));
    const groups = groupEvents("discord", events);
    assert.ok(groups.length > 1);
    assert.deepEqual(groups.flat(), events);
    for (const group of groups) {
        const text = getDiscordContent(group).embeds.map(embed =>
            embed.title + embed.footer.text + embed.fields.map(f => f.name + f.value).join("")).join("");
        assert.ok(text.length <= 6000);
    }
});

test("Discord authenticates both destination types only after validation", async t => {
    const original = process.env.DISCORD_CLIENT_SECRET;
    t.after(() => {
        if (original === undefined) delete process.env.DISCORD_CLIENT_SECRET;
        else process.env.DISCORD_CLIENT_SECRET = original;
    });
    process.env.DISCORD_CLIENT_SECRET = "test-token";
    const posts = [];
    t.mock.method(require("node:dns/promises"), "lookup", async () => ({address: "1.1.1.1"}));
    t.mock.method(require("node:https"), "request", (url, {headers}, receive) => ({
        on() {},
        end(body) {
            posts.push([url.href, headers.Authorization, JSON.parse(body).embeds.length]);
            receive({statusCode: 200, destroy() {}});
        }
    }));
    const shared = {method: "discord", prefix: "CMSC", events: [addition(1), addition(2)]};
    const personal = {method: "discord", uid: "user", events: [addition(1)]};
    const channel = "https://discord.com/api/v10/channels/123/messages";
    const webhook = "https://discord.com/api/webhooks/123/example";
    await transport.send(shared, channel);
    await transport.send(personal, webhook);
    for (const [job, url] of [
        [personal, channel], [shared, webhook], [personal, webhook + "/../other"],
        [shared, channel.replace("discord.com", "discord.com.example.invalid")]
    ]) {
        assert.deepEqual(await transport.send(job, url), {error: "blocked"});
    }
    delete process.env.DISCORD_CLIENT_SECRET;
    assert.deepEqual(await transport.send(personal, webhook), {error: "internal"});
    assert.deepEqual(posts, [[channel, "Bot test-token", 2], [webhook, "Bot test-token", 1]]);
});

test("webhook responses return only the HTTP code", async t => {
    t.mock.method(require("node:dns/promises"), "lookup", async () => ({address: "1.1.1.1"}));
    t.mock.method(require("node:https"), "request", (_url, _options, receive) => ({
        on() {},
        end() {
            receive({statusCode: 503, statusMessage: "private", headers: {"x-private": "secret"}, destroy() {}});
        }
    }));
    const result = await transport.send({method: "web_hook", events: [addition(1)]}, "https://example.invalid");
    assert.deepEqual(result, {status: 503});
});

test("temporary failures retry within the method limit", () => {
    assert.equal(deliveryState("web_push", {status: 410}, 1), "failed");
    assert.equal(deliveryState("web_push", {status: 403}, 1), "internal");
    assert.equal(deliveryState("discord", {status: 429}, 2), "retry");
    assert.equal(deliveryState("discord", {status: 429}, 3), "failed");
    assert.equal(deliveryState("web_hook", {status: 503}, 1), "retry");
    assert.equal(deliveryState("web_hook", {error: "timeout"}, 2), "failed");
    assert.equal(deliveryState("web_hook", {status: 204}, 2), "accepted");
});

test("five consecutive failures disable only the affected destination until a successful test", () => {
    const job = {fingerprint: "a", events: [addition(1)]};
    let state = advanceHealth(undefined, job, false);
    state = advanceHealth(state, job, true);
    assert.equal(state.failures, 0);
    for (let i = 1; i <= 5; i++) {
        state = advanceHealth(state, job, false);
        assert.equal(state.disabled, i === 5);
    }
    assert.equal(advanceHealth(state, job, true).disabled, true);
    assert.equal(advanceHealth(state, {...job, fingerprint: "b"}, false).failures, 1);
    const probe = {...job, events: [{type: "test_notification"}]};
    assert.equal(advanceHealth(state, probe, false).disabled, true);
    assert.equal(advanceHealth(state, probe, true).disabled, false);
});

test("restrict destinations to public IPv4 addresses", () => {
    for (const ip of ["127.0.0.1", "10.0.0.1", "169.254.169.254", "::1", "192.168.1.1"]) {
        assert.equal(transport.publicAddress(ip), false);
    }
    assert.equal(transport.publicAddress("1.1.1.1"), true);
});
