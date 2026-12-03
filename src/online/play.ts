import { useOnlineBoardSource } from "@ui/boardSource";
import UIRoot,{ initRenderer,uiRoot } from "@ui/UIRoot";
import { advanceGame } from "@ui/playerInput";
import { CommandKind,TableStage } from "./protocol";
import { RemoteBoardSource } from "./remoteBoardSource";
import type { BoardFrameState,MountedBoardFrame } from "./boardFrame";

const connection = (window.frameElement as MountedBoardFrame | null)?.boardConnection;
if (connection) {
    let current: BoardFrameState;
    let remote: RemoteBoardSource;
    let rendered: BoardFrameState["game"];
    const controls = document.createElement("span");
    const notice = document.createElement("span");
    notice.setAttribute("role", "status");
    let controlKey = "";
    let lastChat = 0;
    let chat: ReturnType<UIRoot["addTableChat"]>;

    function update() {
        if (!remote) return;
        remote.setConnected(current.connected);
        if (current.game !== rendered) {
            rendered = current.game;
            remote.update(rendered, uiRoot);
            uiRoot.setThreatAssessment(rendered.threatAssessment);
        }
        notice.textContent = current.notice || (!current.connected ? "Reconnecting to the table…"
            : current.table.botError ?? "");
        notice.hidden = !notice.textContent;
        if (rendered.chat.length) {
            const personalities = new Map(remote.players.map(player =>
                [player.id, { name: player.name, role: "", guidance: "" }] as const));
            chat ??= uiRoot.addTableChat(personalities);
            for (const line of rendered.chat) {
                if (line.id <= lastChat) continue;
                chat.onMessage(line);
                lastChat = line.id;
            }
        }
        const { table } = current;
        const key = [table.host, table.stage, !!table.botError, table.paused, current.connected].join("/");
        if (key === controlKey) return;
        controlKey = key;
        controls.replaceChildren();
        const playing = table.stage === TableStage.Playing;
        uiRoot.setMenuAction(table.host && (playing || table.stage === TableStage.Finished) ? {
            label: playing ? "End game" : "Back to menu", disabled: !current.connected,
            run: () => {
                if (playing && !window.confirm("End the game for everyone and return to the menu?")) return;
                void connection.send({ kind: playing ? CommandKind.End : CommandKind.Next });
            },
        } : undefined);
        if (!table.host) return;
        function button(label: string, action: () => void) {
            const node = document.createElement("button");
            node.type = "button";
            node.textContent = label;
            node.disabled = !current.connected;
            node.onclick = action;
            controls.append(node);
        }
        if (playing) {
            if (table.setup.botsOnly) button(table.paused ? "Resume game" : "Pause game", () => {
                void connection.send({ kind: CommandKind.Pause, paused: !current.table.paused });
            });
            if (table.botError) button("Retry bot", () => { void connection.send({ kind: CommandKind.Retry }); });
        }
    }

    const unsubscribe = connection.subscribe(state => {
        current = state;
        update();
    });
    window.addEventListener("pagehide", unsubscribe, { once: true });
    void initRenderer().then(() => {
        remote = new RemoteBoardSource(current.game, connection.send);
        useOnlineBoardSource(remote);
        UIRoot.init();
        remote.players.forEach(player => uiRoot.onPlayerAdded(player));
        uiRoot.addOnlineControls(controls, notice);
        window.addEventListener("keyup", event => {
            if (event.key === " " && !(event.target instanceof HTMLButtonElement
                || event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement))
                advanceGame();
        });
        update();
    });
}
