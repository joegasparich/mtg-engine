import { OnlineBoardFrame } from "./boardFrame";
import { OnlineDraftView } from "./draftView";
import { setupView,type SendCommand } from "./setupView";
import { button,element } from "./dom";
import { CommandKind,TableStage,type TableSnapshot } from "./protocol";

const content = document.querySelector<HTMLElement>("#online-content");
const status = document.querySelector<HTMLElement>("#online-status");
const connection = document.querySelector<HTMLElement>("#online-connection");
const notice = document.querySelector<HTMLElement>("#online-notice");
document.querySelector<HTMLElement>("#online-main-menu").hidden = !new URLSearchParams(location.search).has("menu");
let current: TableSnapshot | undefined;
let board: OnlineBoardFrame | undefined;
let draft: OnlineDraftView | undefined;
let contentKey: string | undefined;
let statusKey: string | undefined;
let updateSetup: ReturnType<typeof setupView> | undefined;
let online = false;
let submitting = false;
let events: EventSource | undefined;
let retry: number | undefined;

function message(text = "") {
    notice.textContent = text;
    notice.hidden = !text;
    board?.connection(online, text);
}

function connected(value: boolean) {
    online = value;
    connection.textContent = value ? "Connected" : "Connecting…";
    content.inert = status.inert = !value || submitting;
    board?.connection(value, notice.textContent);
}

async function post(path: string, body: unknown) {
    const response = await fetch("/api/online/" + path, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
        signal: AbortSignal.timeout(12_000),
    });
    if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        throw new Error(result.error ?? "The table could not complete that request.");
    }
}

const send: SendCommand = async command => {
    if (!online || submitting || !current) return false;
    submitting = true;
    connected(online);
    message();
    try {
        await post("command", { ...command, match: current.match });
        return true;
    } catch (error) {
        message(error instanceof Error ? error.message : "The server could not complete the request.");
        return false;
    } finally {
        submitting = false;
        connected(online);
    }
};

function renderStatus(frame: TableSnapshot) {
    const key = JSON.stringify([frame.stage, frame.seat, frame.host, frame.seats, frame.botError,
        frame.error, frame.paused, frame.setup.botsOnly, frame.setup.format]);
    if (key === statusKey) return;
    statusKey = key;
    const fragment = document.createDocumentFragment();
    const roster = element("ul", undefined, "online-seats");
    frame.seats.forEach((seat, i) => {
        const note = seat.bot ? "Bot" : seat.name === "Open seat" ? "Bot will fill on start" : seat.connected ? "" : "Reconnecting";
        const item = element("li", [seat.name, frame.seat === i ? "You" : "", note].filter(Boolean).join(" · "));
        if (frame.seat === i) item.classList.add("online-own-roster");
        roster.append(item);
    });
    if (frame.stage === TableStage.Seating || frame.seat === null || frame.seats.some(seat => !seat.bot && !seat.connected))
        fragment.append(roster);
    const controls = element("div", undefined, "online-controls");
    if (frame.error) controls.append(element("p", frame.error));
    if (frame.botError) {
        controls.append(element("p", frame.botError));
        if (frame.host) controls.append(button("Retry bot", () => { void send({ kind: CommandKind.Retry }); }));
    }
    const active = frame.stage === TableStage.Draft || frame.stage === TableStage.Playing;
    if (active && frame.seat === null)
        controls.append(element("span", frame.paused ? "Spectating · Paused" : "Spectating"));
    if (frame.host && active && frame.setup.botsOnly)
        controls.append(button(frame.paused ? "Resume bots" : "Pause bots", () => {
            void send({ kind: CommandKind.Pause, paused: !frame.paused });
        }));
    if (frame.host && (frame.stage === TableStage.Finished || frame.stage === TableStage.Failed))
        controls.append(button("Set up next match", () => { void send({ kind: CommandKind.Next }); }, "online-primary"));
    if (controls.childElementCount) fragment.append(controls);
    status.replaceChildren(fragment);
}

function render(frame: TableSnapshot) {
    if (current?.match === frame.match && current.version >= frame.version) return;
    if (current?.match !== frame.match || current?.stage !== frame.stage) message();
    current = frame;
    renderStatus(frame);

    if (frame.stage === TableStage.Seating) {
        const key = JSON.stringify([frame.match, frame.host, frame.seat, frame.setup]);
        if (contentKey !== key) updateSetup = setupView(content, frame, send);
        updateSetup?.(frame);
        contentKey = key;
    } else if (frame.draft) {
        if (!draft) draft = new OnlineDraftView(content);
        draft.update(frame, send);
        contentKey = undefined;
    } else {
        draft?.close();
        draft = undefined;
        if (frame.game) {
            board ??= new OnlineBoardFrame(content, send);
            board.update(frame);
            contentKey = undefined;
        } else {
            if (board && frame.stage === TableStage.Playing) return;
            board?.close();
            board = undefined;
            const key = frame.match + "/" + frame.stage;
            if (contentKey !== key)
                content.replaceChildren(element("p", frame.stage === TableStage.Failed ? "Match ended." : "Loading the game…"));
            contentKey = key;
        }
    }
    if (!frame.game && frame.stage !== TableStage.Playing && board) {
        board.close();
        board = undefined;
    }
    if (frame.stage !== TableStage.Seating) updateSetup = undefined;
}

function reconnect() {
    if (retry !== undefined) return;
    connected(false);
    retry = window.setTimeout(() => {
        retry = undefined;
        void join();
    }, 2000);
}

async function join() {
    events?.close();
    connected(false);
    try {
        await post("join", {});
        const stream = events = new EventSource("/api/online/events");
        stream.onmessage = event => {
            if (stream !== events) return;
            connected(true);
            render(JSON.parse(event.data) as TableSnapshot);
        };
        stream.onerror = () => {
            if (stream !== events) return;
            stream.close();
            reconnect();
        };
    } catch {
        reconnect();
    }
}

void join();
