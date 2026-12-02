import type { IncomingMessage, ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { decisionsMiddleware } from "../../server/decisions.mjs";
import { AIMode, DecisionModel } from "./decisionModel.mjs";

const lanHost = "192.168.1.10:5173";
const lanClient = "192.168.1.20";
const request = {
    api: AIMode.Decisions, model: DecisionModel.Luna,
    input: ["Game board"], questions: [{ type: "choice" }],
};

async function callRelay({
    allowedClientIP, remoteAddress = lanClient, localAddress = "192.168.1.10", host = lanHost,
    origin = `http://${host}`, route = "/api/decisions", key = "test-key",
}: {
    allowedClientIP?: string; remoteAddress?: string; localAddress?: string; host?: string;
    origin?: string; route?: string; key?: string;
} = {}) {
    const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(request))]), {
        method: "POST", url: route, headers: { host, origin, "content-type": "application/json" },
        socket: { remoteAddress, localAddress, localPort: 5173 },
    });
    const res = { writeHead: vi.fn(), end: vi.fn() };
    const send = vi.fn<typeof fetch>(async () => Response.json({ answers: [] }));
    const writeLog = vi.fn(() => 200 as const);
    await decisionsMiddleware(() => key, send, writeLog, allowedClientIP)(
        req as unknown as IncomingMessage, res as unknown as ServerResponse, vi.fn(),
    );
    return { res, send, writeLog };
}

test.each([
    { remoteAddress: lanClient, localAddress: "192.168.1.10" },
    { remoteAddress: `::ffff:${lanClient}`, localAddress: "::ffff:192.168.1.10" },
])("the configured client reaches OpenAI through the LAN relay from $remoteAddress", async addresses => {
    const { res, send } = await callRelay({ allowedClientIP: lanClient, ...addresses });
    expect(res.writeHead).toHaveBeenCalledWith(200, expect.anything());
    expect(res.end).toHaveBeenCalledWith(JSON.stringify({ answers: [] }));
    expect(send).toHaveBeenCalledExactlyOnceWith("https://api.openai.com/v1/decisions", expect.objectContaining({
        headers: { Authorization: "Bearer test-key", "Content-Type": "application/json" },
    }));
});

test("the LAN relay accepts a configured IPv6 client at the server's IPv6 address", async () => {
    const { res } = await callRelay({
        allowedClientIP: "fd00:0:0:0:0:0:0:20", remoteAddress: "fd00::20",
        localAddress: "fd00::10", host: "[fd00::10]:5173",
    });
    expect(res.writeHead).toHaveBeenCalledWith(200, expect.anything());
});

test.each([
    {},
    { allowedClientIP: "192.168.1.21" },
    { allowedClientIP: lanClient, host: "playtest.example:5173" },
    { allowedClientIP: lanClient, origin: "http://playtest.example:5173" },
    { allowedClientIP: lanClient, host: "localhost:5173" },
])("the LAN relay blocks unauthorized requests (%j)", async options => {
    const { res, send } = await callRelay(options);
    expect(res.writeHead).toHaveBeenCalledWith(403, expect.anything());
    expect(send).not.toHaveBeenCalled();
});

test.each(["/api/draft", "/api/table-chat"])("the network opt-in also covers %s", async route => {
    const { res } = await callRelay({ allowedClientIP: lanClient, route, key: "" });
    expect(res.writeHead).toHaveBeenCalledWith(503, expect.anything());
});

test("the game log remains restricted to loopback", async () => {
    const { res, writeLog } = await callRelay({ allowedClientIP: lanClient, route: "/api/game-log" });
    expect(res.writeHead).toHaveBeenCalledWith(403, expect.anything());
    expect(writeLog).not.toHaveBeenCalled();
});
