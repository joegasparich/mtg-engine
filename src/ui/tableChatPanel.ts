import type { BotPersonality } from "~/ai/botPersonalities";
import type { TableChatMessage } from "~/ai/tableChatProtocol.mjs";

function playerName(seat: number, name: string) {
    const label = document.createElement("span");
    label.className = "table-chat-name";
    label.dataset.seat = String(seat);
    label.textContent = name;
    return label;
}

export function createTableChatPanel(personalities: ReadonlyMap<number, BotPersonality>) {
    const panel = document.createElement("details");
    panel.className = "table-chat";
    panel.open = true;
    const summary = document.createElement("summary");
    summary.textContent = "Table chat";
    const feed = document.createElement("div");
    feed.className = "table-chat-feed";
    feed.tabIndex = 0;
    feed.setAttribute("role", "log");
    feed.setAttribute("aria-label", "Table messages");
    const empty = document.createElement("p");
    empty.className = "table-chat-empty";
    empty.textContent = "No messages yet.";
    feed.append(empty);
    panel.append(summary, feed);
    panel.addEventListener("keyup", event => event.stopPropagation());
    const messages = new Map<number, TableChatMessage>();
    let unread = 0;
    panel.addEventListener("toggle", () => {
        if (panel.open) {
            unread = 0;
            summary.textContent = "Table chat";
            feed.scrollTop = feed.scrollHeight;
        }
    });
    return {
        panel,
        onMessage(message: TableChatMessage) {
            const follow = feed.scrollHeight - feed.clientHeight - feed.scrollTop < 4;
            empty.remove();
            const entry = document.createElement("div");
            entry.className = "table-chat-message";
            const speaker = document.createElement("strong");
            const personality = personalities.get(message.seat);
            const recipient = personalities.get(message.recipient);
            speaker.append(playerName(message.seat, message.name));
            if (personality?.role) speaker.append(` (${personality.role})`);
            if (recipient) speaker.append(" → ", playerName(message.recipient, recipient.name));
            if (personality?.guidance) speaker.title = personality.guidance;
            entry.append(speaker);
            const parent = messages.get(message.replyTo);
            if (parent) {
                const reply = document.createElement("small");
                reply.className = "table-chat-reply";
                reply.append("↳ ", playerName(parent.seat, parent.name), `: ${parent.text}`);
                reply.title = parent.text;
                entry.append(reply);
            }
            const text = document.createElement("p");
            text.textContent = message.text;
            entry.append(text);
            messages.set(message.id, message);
            feed.append(entry);
            if (!panel.open) summary.textContent = `Table chat (${++unread} new)`;
            else if (follow) feed.scrollTop = feed.scrollHeight;
        },
    };
}
