import gameEventManager,{ GameEventType } from "@engine/events/GameEventManager";
import type Player from "@engine/Player";

export function createPlayerStatusLabel(player: Player) {
    const label = document.createElement("span");
    label.setAttribute("aria-live", "polite");
    let lastLife: number;
    let lastCounters: Player["counters"];

    const refresh = () => {
        const { life, counters } = player;
        if (life === lastLife && counters === lastCounters) return;
        lastLife = life;
        lastCounters = counters;
        const counts = Array.from(counters, ([kind, count]) => `${count} × ${kind}`);
        label.textContent = [`Player ${player.id} · ${life} life`, ...counts].join(" · ");
    };

    refresh();
    gameEventManager.onGamePerformed(GameEventType.All, refresh);
    return label;
}
