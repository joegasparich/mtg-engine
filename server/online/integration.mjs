import assert from "node:assert/strict";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createOnlineListeners,GameDriver,modelBroker } from "../../dist/server/online.mjs";

const worker = new URL("../../dist/server/online.mjs", import.meta.url);

async function runningTable(t, model = async (route, body) => mockModel(route, body), withLocal = false) {
    let now = 100;
    const origin = new URL("http://127.0.0.1");
    const assets = fileURLToPath(new URL("../../dist/", import.meta.url));
    const localOrigin = withLocal ? new URL("http://localhost") : undefined;
    const { primary, local } = createOnlineListeners({ origin, localOrigin, assets, worker, model, now: () => now });
    const listeners = [[primary, origin], ...local ? [[local, localOrigin]] : []];
    await Promise.all(listeners.map(async ([server, address]) => {
        server.listen(0, "127.0.0.1");
        await once(server, "listening");
        address.port = server.address().port;
    }));
    const abort = new AbortController();
    t.after(async () => {
        abort.abort();
        await Promise.all(listeners.map(([server]) => {
            server.closeAllConnections();
            return new Promise(resolve => server.close(resolve));
        }));
    });
    return { ...tableClients(origin, abort), localOrigin, advance: ms => { now += ms; } };
}

function tableClients(origin, abort) {
    async function request(path, { cookie, body, headers, signal = abort.signal, originURL = origin } = {}) {
        return fetch(originURL.origin + path, {
            method: body === undefined ? "GET" : "POST", body: body === undefined ? undefined : JSON.stringify(body), signal,
            headers: { ...body === undefined ? {} : { origin: originURL.origin, "content-type": "application/json" },
                ...cookie ? { cookie } : {}, ...headers },
        });
    }

    async function client(previousCookie, originURL = origin) {
        const join = await request("/api/online/join", { body: {}, cookie: previousCookie, originURL });
        assert.equal(join.status, 200);
        const cookie = join.headers.get("set-cookie").split(";")[0];
        const stream = new AbortController();
        const response = await request("/api/online/events", { cookie, originURL, signal: AbortSignal.any([abort.signal, stream.signal]) });
        assert.equal(response.status, 200);
        let frame;
        let buffered = "";
        const updates = new Set();
        const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
        void (async () => {
            try {
                for (;;) {
                    const { value, done } = await reader.read();
                    if (done) return;
                    buffered += value;
                    const events = buffered.split("\n\n");
                    buffered = events.pop();
                    for (const event of events) {
                        if (!event.startsWith("data: ")) continue;
                        frame = JSON.parse(event.slice(6));
                        for (const update of updates) update(frame);
                    }
                }
            } catch (error) {
                if (!stream.signal.aborted && !abort.signal.aborted) throw error;
            }
        })();

        function wait(predicate) {
            if (frame && predicate(frame)) return Promise.resolve(frame);
            return new Promise((resolve, reject) => {
                const update = snapshot => {
                    if (!predicate(snapshot)) return;
                    clearTimeout(timeout);
                    updates.delete(update);
                    resolve(snapshot);
                };
                const timeout = setTimeout(() => {
                    updates.delete(update);
                    reject(new Error("Timed out waiting for table update at " + frame?.stage
                        + " (viewer " + frame?.seat + ", draft " + frame?.draft?.window + ", decision " + frame?.game?.decision?.kind + ")"));
                }, 7000);
                updates.add(update);
            });
        }

        async function send(kind, content = {}, expected = 200) {
            const result = await request("/api/online/command", { cookie, originURL, body: { match: frame.match, kind, ...content } });
            assert.equal(result.status, expected, JSON.stringify(await result.json()));
        }

        await wait(() => true);
        return { get frame() { return frame; }, cookie, wait, send, close: () => stream.abort() };
    }

    return { client, request };
}

function mockModel(route, body) {
    if (route === "/api/draft") {
        return body.kind === "pick"
            ? { answer: { id: body.pack[0].id, archetype: "Control", colours: ["B"], strategy: "Play early creatures." } }
            : { answer: { cards: body.pool.map(card => card.id), basicLands: [0, 0, Math.max(0, 40 - body.pool.length), 0, 0],
                guidance: "Use mana to play creatures." } };
    }
    const question = body.questions[0];
    if (question.type === "score") return {
        answers: body.questions.map(({ name }) => ({ type: "score", name, score: 1.5 })),
    };
    const choice = question.choices.find(value => /Keep 7|Pass priority|Next step/.test(value.value)) ?? question.choices[0];
    return { answers: [{ type: "choice", name: question.name, choice: choice.value, reason: "Test decision." }] };
}

function answer(client, frame, value = 0, expected = 200) {
    return client.send("decide", { context: frame.game.context, id: frame.game.decision.id, answer: value }, expected);
}

test("the Vite homepage opens single player and a working online table on the same port", async t => {
    const { createServer } = await import("vite");
    const server = await createServer({ server: { host: "127.0.0.1", port: 0 } });
    const abort = new AbortController();
    t.after(async () => { abort.abort(); await server.close(); });
    await server.listen();
    const { client, request } = tableClients(new URL(server.resolvedUrls.local[0]), abort);
    const menu = await request("/");
    assert.equal(menu.status, 200);
    const html = await menu.text();
    assert.match(html, /href="\.\/single-player\.html">Single player</);
    assert.match(html, /href="\.\/online\.html\?menu">Online</);
    assert.match(await (await request("/single-player.html")).text(), /id="match-setup"/);
    assert.match(await (await request("/online.html?menu")).text(), /id="online-table"/);
    assert.equal((await request("/api/decisions")).status, 405);

    const host = await client();
    await host.send("configure", { setup: { ...host.frame.setup, format: "quick-test" } });
    await host.wait(frame => frame.seats.length === 2);
    const guest = await client();
    await host.send("start");
    const opening = await guest.wait(frame => frame.game?.decision?.sourceName === "Opening hand");
    assert.equal(opening.seat, 1);
    assert.equal(opening.game.view.players[1].hand.length, 7);
});

test("localhost and the network address give players distinct seats at the same table", async t => {
    const table = await runningTable(t, undefined, true);
    const host = await table.client(undefined, table.localOrigin);
    const guest = await table.client();
    assert.equal(host.frame.match, guest.frame.match);
    assert.equal(host.frame.seat, 0);
    assert.equal(guest.frame.seat, 1);
    await host.wait(frame => frame.seats[1].connected);
    await guest.send("start", {}, 409);
    await host.send("start");
    const opening = await guest.wait(frame => frame.game?.decision?.sourceName === "Opening hand");
    assert.equal(opening.game.view.players[1].hand.length, 7);
    assert.equal(opening.game.view.players[0].hand, undefined);
    await guest.send("priority", { context: opening.game.context, mode: "Smart" });
    await guest.send("priority", { context: opening.game.context, mode: "Unknown" }, 409);
    const board = await table.request("/online-board.html");
    assert.equal(board.status, 200);
    assert.equal(board.headers.get("x-frame-options"), "SAMEORIGIN");
    assert.match(await board.text(), /<title>Game board<\/title>/);
});

test("menu seats open immediately when the last connection closes", async t => {
    const table = await runningTable(t);
    // A join request alone does not claim a seat or host privileges.
    const pending = await table.request("/api/online/join", { body: {} });
    assert.equal(pending.status, 200);
    const host = await table.client();
    assert.equal(host.frame.host, true);
    assert.equal(host.frame.seat, 0);
    await host.send("configure", { setup: { ...host.frame.setup, format: "quick-test" } });
    await host.wait(frame => frame.seats.length === 2);
    const guest = await table.client();
    const waiting = await table.client();
    assert.equal(waiting.frame.seat, null);
    guest.close();
    await waiting.wait(frame => frame.seat === 1);

    const hostTab = await table.client(host.cookie);
    const version = hostTab.frame.version;
    host.close();
    const stillHosted = await hostTab.wait(frame => frame.version > version);
    assert.equal(stillHosted.host, true);
    assert.equal(stillHosted.seats[0].connected, true);
    hostTab.close();
    const menu = await waiting.wait(frame => frame.host);
    assert.equal(menu.seats[0].name, "Open seat");

    const replacement = await table.client();
    assert.equal(replacement.frame.seat, 0);
    const returned = await table.client(host.cookie);
    assert.equal(returned.frame.seat, null);
    assert.equal(returned.frame.host, false);
});

test("a public table deals three private hands, fills one seat, and lets late visitors spectate", async t => {
    const table = await runningTable(t);
    const players = [await table.client(), await table.client(), await table.client()];
    const [host] = players;
    assert.deepEqual(players.map(player => player.frame.seat), [0, 1, 2]);
    assert.equal(host.frame.host, true);
    await players[1].send("start", {}, 409);
    await host.send("start");
    const opening = await Promise.all(players.map(player => player.wait(frame => frame.game?.decision?.sourceName === "Opening hand")));
    const publicClient = await table.client();
    assert.equal(publicClient.frame.seat, null);
    assert.equal(publicClient.frame.game.decision, undefined);
    assert.equal(publicClient.frame.game.view.players.every(player => player.hand === undefined), true);
    for (const [seat, frame] of opening.entries()) {
        assert.equal(frame.game.view.players[seat].hand.length, 7);
        assert.equal(frame.game.view.players.filter(player => player.hand).length, 1);
        assert.equal(frame.seats[3].bot, true);
    }
    await answer(publicClient, opening[0], 0, 409);
    await players[1].send("decide", { context: opening[0].game.context, id: opening[0].game.decision.id, answer: 0 }, 409);
    await Promise.all(players.map((player, i) => answer(player, opening[i])));
    await answer(host, opening[0], 0, 409);
    await publicClient.wait(frame => frame.game?.view.stepName !== opening[0].game.view.stepName);
    assert.equal((await table.request("/api/decisions", { body: {} })).status, 404);
    assert.equal((await table.request("/server/online.mjs")).status, 404);
    const home = await table.request("/");
    assert.equal(home.status, 200);
    assert.match(await home.text(), /Shared table/);
});

test("two seats can play Quick Test, recover a disconnected session, and hand it to a bot after a minute", async t => {
    const table = await runningTable(t);
    const host = await table.client();
    await host.send("configure", { setup: { ...host.frame.setup, format: "quick-test" } });
    await host.wait(frame => frame.seats.length === 2);
    const second = await table.client();
    await host.send("start");
    const opening = await host.wait(frame => frame.game?.decision?.sourceName === "Opening hand");
    host.close();
    await second.wait(frame => !frame.seats[0].connected);
    table.advance(59_999);
    const rejoined = await table.client(host.cookie);
    assert.equal(rejoined.frame.seat, 0);
    assert.equal(rejoined.frame.game.decision.id, opening.game.decision.id);
    assert.equal(rejoined.frame.host, true);
    await second.wait(frame => frame.seats[0].connected);
    rejoined.close();
    await second.wait(frame => !frame.seats[0].connected);
    table.advance(60_000);
    const older = await table.client(host.cookie);
    assert.equal(older.frame.seat, null);
    assert.equal(older.frame.seats[0].bot, true);
    assert.equal(older.frame.game.decision, undefined);
    await second.wait(frame => frame.host && frame.seats[0].bot);
});

test("the host can end an active game and return all clients to the menu", async t => {
    const table = await runningTable(t);
    const host = await table.client();
    const guest = await table.client();
    await host.send("end", {}, 409);
    await host.send("configure", { setup: { ...host.frame.setup, format: "quick-test" } });
    await host.send("start");
    const playing = await host.wait(frame => frame.game?.decision?.sourceName === "Opening hand");
    const spectator = await table.client();
    assert.equal(spectator.frame.seat, null);
    await guest.send("end", {}, 409);
    await spectator.send("end", {}, 409);
    await host.send("end");

    const clients = [host, guest, spectator];
    const menu = await Promise.all(clients.map(player => player.wait(frame => frame.stage === "seating" && frame.match !== playing.match)));
    assert.equal(menu[0].host, true);
    assert.deepEqual(menu.map(frame => frame.seat), [0, 1, 2]);
    assert.equal(menu.every(frame => frame.match === menu[0].match && !frame.game), true);
    await host.send("end", { match: playing.match }, 409);
    await host.send("start");
    const next = await host.wait(frame => frame.game?.decision?.sourceName === "Opening hand");
    assert.notEqual(next.game.context, playing.game.context);
});

test("Commander seats choose unique commanders and keep command-zone state public", async t => {
    const table = await runningTable(t);
    const host = await table.client();
    const second = await table.client();
    await host.send("configure", { setup: { ...host.frame.setup, format: "commander" } });
    await second.wait(frame => frame.setup.format === "commander");
    await host.send("commander", { commander: "Nicol Bolas" });
    await second.wait(frame => frame.seats[0].commander === "Nicol Bolas");
    await second.send("commander", { commander: "Nicol Bolas" }, 409);
    await host.send("start");
    const frame = await host.wait(frame => frame.game?.decision?.sourceName === "Opening hand");
    assert.equal(frame.game.view.players[0].life, 40);
    assert.equal(frame.game.view.players[0].commander.name, "Nicol Bolas");
    assert.equal(frame.game.view.commandZone.length, 4);
    assert.equal(frame.seats.filter(seat => seat.bot).length, 2);
});

test("four human drafters have private packs, review together, and carry their decks into the match", async t => {
    const table = await runningTable(t);
    const players = [await table.client(), await table.client(), await table.client(), await table.client()];
    const [host] = players;
    await host.send("configure", { setup: { ...host.frame.setup, format: "draft", rounds: ["arn", "arn"] } });
    await host.send("start");
    const start = await Promise.all(players.map(player => player.wait(frame => frame.draft?.privateView?.pack.length)));
    const observer = await table.client();
    assert.equal(observer.frame.draft.privateView, undefined);
    await host.send("pick", { window: start[0].draft.window, id: start[1].draft.privateView.pack[0].id }, 409);
    for (let round = 1; round <= 2; round++) {
        for (let pick = 1; pick <= 8; pick++) {
            const frames = await Promise.all(players.map(player => player.wait(frame =>
                frame.draft?.round === round && frame.draft.pick === pick && frame.draft.privateView.pack.length)));
            await Promise.all(players.map((player, seat) => player.send("pick", {
                window: frames[seat].draft.window, id: frames[seat].draft.privateView.pack[0].id,
            })));
        }
        if (round === 1) {
            const review = await Promise.all(players.map(player => player.wait(frame => frame.draft?.phase === 1)));
            await Promise.all(players.map((player, seat) => player.send("review", { window: review[seat].draft.window })));
        }
    }
    const build = await Promise.all(players.map(player => player.wait(frame => frame.draft?.phase === 2)));
    await host.send("deck", { window: build[0].draft.window, deck: { cards: [999], lands: { Swamp: 39 } } }, 409);
    await Promise.all(players.map((player, seat) => {
        const draft = build[seat].draft;
        assert.equal(draft.privateView.pool.length, 16);
        return player.send("deck", { window: draft.window, deck: { cards: draft.privateView.pool.map(card => card.id), lands: { Swamp: 24 } } });
    }));
    const match = await Promise.all(players.map(player => player.wait(frame => frame.game?.decision?.sourceName === "Opening hand")));
    const publicMatch = await observer.wait(frame => frame.game !== undefined);
    assert.deepEqual(match.map(frame => frame.seat), [0, 1, 2, 3]);
    assert.equal(publicMatch.seat, null);
    assert.equal(publicMatch.game.view.players.every(player => player.librarySize === 33), true);
});

test("an exhausted bot request budget pauses the action and only the host can retry it", async t => {
    let available = false;
    const table = await runningTable(t, async (route, body) => {
        if (!available) throw new Error("Bot request budget exhausted");
        return mockModel(route, body);
    });
    const host = await table.client();
    await host.send("configure", { setup: { ...host.frame.setup, botsOnly: true, botChat: false } });
    await host.send("start");
    const frame = await host.wait(frame => frame.botError === "Bot request budget exhausted");
    assert.equal(frame.seat, null);
    const observer = await table.client();
    await observer.send("retry", {}, 409);
    await host.send("pause", { paused: true });
    await host.wait(frame => frame.paused);
    available = true;
    await host.send("retry");
    await host.send("pause", { paused: false });
    await host.wait(snapshot => !snapshot.botError && snapshot.game?.view.stepName !== frame.game?.view.stepName);
});

test("invalid origins and oversized requests do not affect the table", async t => {
    const table = await runningTable(t);
    const visitor = await table.client();
    assert.equal((await table.request("/api/online/command", { cookie: visitor.cookie, body: {},
        headers: { origin: "https://foreign.example" } })).status, 403);
    assert.equal((await table.request("/api/online/join", { body: { excessive: "x".repeat(40_000) } })).status, 400);
    assert.equal(visitor.frame.stage, "seating");
});

test("online model requests are unlimited when the hourly cap is unset", async () => {
    let calls = 0;
    const model = modelBroker(() => "test-key", undefined, async () => {
        calls++;
        return Response.json({ answers: [] });
    });
    const input = { api: "Decisions", model: "gpt-6-luna", input: [], questions: [{ type: "choice" }] };
    await Promise.all(Array.from({ length: 5 }, () => model("/api/decisions", input)));
    assert.equal(calls, 5);
});

test("an explicit zero budget disables online model requests", async () => {
    const model = modelBroker(() => "test-key", 0, async () => assert.fail("No requests should be sent"));
    await assert.rejects(() => model("/api/decisions", {}), /hourly bot request budget/);
});

test("the model budget is shared between requests and rolls over", async () => {
    let now = 0;
    const model = modelBroker(() => "test-key", 1, async () => new Response(JSON.stringify({ answers: [] })), () => now);
    const input = { api: "Decisions", model: "gpt-6-luna", input: [], questions: [{ type: "choice" }] };
    await model("/api/decisions", input);
    await assert.rejects(() => model("/api/decisions", input), /hourly bot request budget/);
    now += 60 * 60_000;
    await model("/api/decisions", input);
});

test("Shahrazad starts an isolated game and resumes the parent with the original seat identities", async t => {
    const plains = JSON.parse(readFileSync(new URL("../../cards.json", import.meta.url), "utf8"))
        .find(card => card.name === "Plains");
    const shahrazad = JSON.parse(readFileSync(new URL("../../cards_arn.json", import.meta.url), "utf8"))
        .find(card => card.name === "Shahrazad");
    const seats = [
        { name: "Alice", deck: [...Array(6).fill(plains), ...Array(4).fill(shahrazad)], bot: false },
        { name: "Bob", deck: Array(10).fill(plains), bot: false },
    ];
    let failure = false;
    let change = 0;
    const driver = new GameDriver(worker, { variant: 0, seats, paused: false,
        settings: { botsOnly: false, aiMode: "Decisions" } }, async () => {
        assert.fail("A human-only match should never call a model");
    }, () => change++, () => { failure = true; });
    t.after(() => driver.close());

    async function waitUntil(predicate) {
        for (let attempts = 0; attempts < 350; attempts++) {
            assert.equal(failure, false);
            if (predicate()) return;
            await new Promise(resolve => setTimeout(resolve, 10));
        }
        assert.fail("The engine did not publish the next game state");
    }

    await waitUntil(() => driver.view(null)?.view.stepName === "Opening hand");
    const original = driver.view(null).context;
    let child;
    for (let action = 0; action < 65 && !child; action++) {
        await waitUntil(() => !!driver.view(0)?.decision || !!driver.view(1)?.decision);
        for (const seat of [0, 1]) {
            const frame = driver.view(seat);
            const decision = frame?.decision;
            if (!decision) continue;
            if (frame.depth === 1) {
                child = frame;
                assert.equal(driver.view(null).decision, undefined);
                assert.equal(driver.view(null).view.players.every(player => !player.hand), true);
                assert.equal(decision.sourceName, "Subgame");
                const before = change;
                assert.equal(await driver.answer(seat, { kind: "decide", id: decision.id, context: original, answer: 0 }), false);
                assert.equal(await driver.answer(seat, { kind: "decide", id: decision.id, context: frame.context, answer: 0 }), true);
                await waitUntil(() => change > before);
                break;
            }
            const plays = decision.kind === "actions" ? decision.options : [];
            const cast = plays.findIndex(option => option.kind === "play" && /Shahrazad/.test(option.label));
            const land = plays.findIndex(option => option.kind === "play" && /Plains/.test(option.label));
            const before = change;
            const index = decision.kind === "actions" ? cast >= 0 ? cast : land >= 0 ? land
                : plays.findIndex(option => ["pass", "advance", "confirm"].includes(option.kind)) : 0;
            assert.ok(index >= 0, "Expected a legal main-game action");
            assert.equal(await driver.answer(seat, { context: frame.context, kind: "decide", id: decision.id, answer: index }), true);
            await waitUntil(() => change > before);
            break;
        }
    }
    assert.ok(child, "Expected Shahrazad to resolve and request input in a subgame");
    assert.notEqual(child.context, original);
    for (let choice = 0; choice < 8; choice++) {
        await waitUntil(() => driver.view(null)?.context === original || !!driver.view(0)?.decision || !!driver.view(1)?.decision);
        if (driver.view(null)?.context === original) break;
        const seat = driver.view(0)?.decision ? 0 : 1;
        const frame = driver.view(seat);
        const before = change;
        assert.equal(frame.context, child.context);
        assert.equal(frame.decision.sourceName, "Opening hand");
        assert.equal(await driver.answer(seat, { kind: "decide", id: frame.decision.id, context: frame.context, answer: 0 }), true);
        await waitUntil(() => change > before);
    }
    await waitUntil(() => driver.view(null)?.context === original);
    const resumed = driver.view(null).view;
    assert.deepEqual(resumed.players.map(player => player.name), ["Alice", "Bob"]);
    assert.ok(resumed.players.some(player => player.life === 10));
});

test("draft bots fill open seats and play through to the drafted game", async t => {
    const table = await runningTable(t);
    const host = await table.client();
    await host.send("configure", { setup: { ...host.frame.setup, format: "draft", rounds: ["arn"] } });
    await host.send("start");
    for (let pick = 1; pick <= 8; pick++) {
        const frame = await host.wait(frame => frame.draft?.pick === pick && frame.draft.privateView.pack.length);
        await host.send("pick", { window: frame.draft.window, id: frame.draft.privateView.pack[0].id });
    }
    const build = await host.wait(frame => frame.draft?.phase === 2);
    const ids = build.draft.privateView.pool.map(card => card.id);
    await host.send("deck", { window: build.draft.window, deck: { cards: ids, lands: { Swamp: 40 - ids.length } } });
    const match = await host.wait(frame => frame.game?.decision?.sourceName === "Opening hand");
    assert.equal(match.seats.filter(seat => seat.bot).length, 3);
    assert.equal(match.game.view.players[0].hand.length, 7);
    assert.equal(match.game.view.players.filter(player => player.hand).length, 1);
});

test("Dynamic online bots plan their turns through the shared model service", async t => {
    let turnPlans = 0;
    let assessments = 0;
    const broker = modelBroker(() => "test-key", 80, async (url, options) => {
        const request = JSON.parse(options.body);
        if (url.endsWith("/responses")) {
            assert.equal(request.model, "gpt-6-luna");
            assert.equal(request.text.format.name, "turn_plan");
            const data = JSON.parse(request.input[1].content[0].text);
            assert.ok(Number.isInteger(data.observation.turn));
            assert.equal(data.observation.you.id, data.observation.turnPlayer);
            assert.equal(data.observation.you.threatScore, 38);
            assert.deepEqual(data.observation.opponents.map(player => player.threatScore), [38]);
            assert.equal("threatAssessment" in data, false);
            assert.ok(!request.input[1].content[0].text.includes("saltScore"));
            turnPlans++;
            return Response.json({ status: "completed", output: [{
                type: "message", role: "assistant", content: [{
                    type: "output_text", text: JSON.stringify({ scratchpad: "Hold priority for a useful play." }),
                }],
            }] });
        }
        if (request.questions[0].type === "score") {
            assessments++;
            assert.equal(JSON.parse(request.input).viewer, null);
        }
        return Response.json(mockModel("/api/decisions", request));
    });
    const table = await runningTable(t, broker);
    const host = await table.client();
    await host.send("configure", { setup: {
        ...host.frame.setup, playerCount: 2, aiMode: "Dynamic", botsOnly: true, botChat: false,
    } });
    await host.send("start");
    const frame = await host.wait(snapshot => turnPlans > 0 && snapshot.game?.threatAssessment && !snapshot.botError);
    assert.equal(frame.seats.filter(seat => seat.bot).length, 2);
    assert.equal(frame.game.threatAssessment.turn, frame.game.view.turn);
    assert.deepEqual(Object.values(frame.game.threatAssessment.players), [38, 38]);
    assert.ok(assessments > 0);
});
