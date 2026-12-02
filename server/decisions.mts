import { loadEnv, type Connect, type Plugin, type ResolvedConfig } from "vite";
import { AIMode,DecisionModel } from "../src/ai/decisionModel.mjs";
import { responsesAnswer,responsesBody,responsesJSON } from "./responses.mjs";
import { tableChatAnswer,tableChatBody } from "./tableChat.mjs";
import { draftBody } from "./draft.mjs";
import { latestGameWriter } from "./latestGame.mjs";

// The playtest server owns the credential. Only a local browser can use this relay.
export function decisionsMiddleware(getKey: () => string, send: typeof fetch = fetch, writeLog?: ReturnType<typeof latestGameWriter>): Connect.NextHandleFunction {
    return async (req, res, next) => {
        const route = req.url?.split("?")[0];
        const tableChat = route === "/api/table-chat";
        const draft = route === "/api/draft";
        if (!draft && !tableChat && route !== "/api/decisions" && !(route === "/api/game-log" && writeLog)) return next();
        const reply = (status: number, data: unknown) => {
            res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
            res.end(JSON.stringify(data));
        };
        const address = req.socket.remoteAddress;
        const localHost = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(req.headers.host ?? "");
        if (!localHost || (address !== "127.0.0.1" && address !== "::1" && address !== "::ffff:127.0.0.1"))
            return reply(403, { error: "Open the playtest on localhost to use the AI opponent." });
        const origin = req.headers.origin;
        if (origin && origin !== `http://${req.headers.host}` && origin !== `https://${req.headers.host}`)
            return reply(403, { error: "Invalid request origin." });
        if (req.method !== "POST") return reply(405, { error: "Use POST." });
        if (req.headers["content-type"]?.split(";")[0] !== "application/json")
            return reply(415, { error: "Expected a JSON decision request." });

        let request;
        try {
            const chunks: Buffer[] = [];
            let length = 0;
            for await (const chunk of req) {
                length += chunk.length;
                if (length > (route === "/api/game-log" ? 4_000_000 : 2_000_000)) return reply(413, { error: "Payload is too large." });
                chunks.push(chunk);
            }
            request = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        } catch {
            return reply(400, { error: "Invalid decision payload." });
        }
        if (route === "/api/game-log") {
            try {
                const status = writeLog(request);
                return reply(status, { saved: status === 200 });
            } catch { return reply(500, { error: "Could not write the latest game log." }); }
        }
        const key = getKey();
        if (!key) return reply(503, { error: "Set OPENAI_API_KEY in the project's .env.local, then retry." });
        const decisions = !draft && !tableChat && request?.api === AIMode.Decisions;
        let planning = false;
        let body;
        if (draft) {
            body = draftBody(request);
            if (!body) return reply(400, { error: "Expected a draft pick or deck-building request." });
        } else if (tableChat) {
            body = tableChatBody(request);
            if (!body) return reply(400, { error: "Expected a table chat request." });
        } else {
            const validModel = decisions ? request.model === DecisionModel.Luna
                : request?.api === AIMode.Responses && Object.values(DecisionModel).includes(request.model);
            if (!validModel || !Array.isArray(request.input) || request.questions?.length !== 1 || request.questions[0]?.type !== "choice")
                return reply(400, { error: "Expected one fixed-choice game decision." });
            if (decisions) {
                body = { model: request.model, input: request.input, questions: request.questions, prompt_cache_options: request.prompt_cache_options };
            } else {
                if (!Array.isArray(request.questions[0].choices) || !request.questions[0].choices.length)
                    return reply(400, { error: "Expected numbered game choices." });
                planning = typeof request.input[1]?.content?.[1]?.data?.scratchpad === "string";
                try { body = responsesBody(request, planning); }
                catch { return reply(400, { error: "Invalid game input for the Responses API." }); }
            }
        }
        try {
            const response = await send(`https://api.openai.com/v1/${decisions ? "decisions" : "responses"}`, {
                method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
                body: JSON.stringify(body),
                signal: AbortSignal.timeout(draft ? 30_000 : tableChat ? 25_000 : decisions ? 45_000 : 180_000),
            });
            if (!response.ok) {
                const reason = response.status === 401 || response.status === 403 ? "Check the API key and model access."
                    : response.status === 429 ? "Check your quota or retry in a moment." : "Retry the decision.";
                return reply(response.status, { error: `OpenAI returned HTTP ${response.status}. ${reason}` });
            }
            const result = await response.json();
            if (draft) return reply(200, { answer: responsesJSON(result), usage: result.usage });
            if (tableChat) {
                const answer = tableChatAnswer(result, request);
                return answer ? reply(200, { ...answer, usage: result.usage })
                    : reply(502, { error: "OpenAI returned an invalid table chat reply." });
            }
            if (decisions) return reply(200, { answers: result.answers, usage: result.usage });
            const answer = responsesAnswer(result, request.questions[0], planning);
            return reply(200, { answers: answer ? [answer] : [], usage: result.usage });
        } catch {
            return reply(502, { error: "The playtest server could not reach OpenAI. Retry the decision." });
        }
    };
}

export function decisionsPlugin(): Plugin {
    let config: ResolvedConfig;
    const middleware = () => decisionsMiddleware(() =>
        process.env.OPENAI_API_KEY || loadEnv(config.mode, config.envDir || config.root, "OPENAI_API_KEY").OPENAI_API_KEY,
        fetch, latestGameWriter(config.root));
    return {
        name: "mtg-decisions",
        config: () => ({ server: { watch: { ignored: ["**/logs/latest-game.jsonl*"] } } }),
        configResolved(resolved) {
            config = resolved;
            config.server.fs.deny.push("**/logs/latest-game.jsonl*");
        },
        configureServer(server) { server.middlewares.use(middleware()); },
        configurePreviewServer(server) { server.middlewares.use(middleware()); },
    };
}
