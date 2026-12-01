import gameEventManager,{ GameEventType } from "@engine/events/GameEventManager";
import type Player from "@engine/Player";

export function playerStatusText(player: Player) {
    const counts = Array.from(player.counters, ([kind, count]) => `${count} × ${kind}`);
    const name = player.id === 0 ? "You" : "OpenAI";
    return [`${name} · ${player.life} life`, ...counts].join(" · ");
}

export function createPlayerStatusLabel(player: Player, schedule = (apply: () => void) => apply()) {
    const label = document.createElement("span");
    label.setAttribute("aria-live", "polite");
    let lastLife: number;
    let lastCounters: Player["counters"];

    const refresh = () => {
        const { life, counters } = player;
        if (life === lastLife && counters === lastCounters) return;
        lastLife = life;
        lastCounters = counters;
        const text = playerStatusText(player);
        schedule(() => { label.textContent = text; });
    };

    refresh();
    gameEventManager.onGamePerformed(GameEventType.All, refresh);
    return label;
}
