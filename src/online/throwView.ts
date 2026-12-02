import { flightPose,meterPosition } from "@ui/chaosOrb/flight";
import { throwFlight,type ThrowBoard,type ThrowInput } from "./throw";
import { button,element } from "./dom";

enum Phase { Angle, Power, Flight }

export function showThrow(panel: HTMLElement, board: ThrowBoard, names: ReadonlyMap<number, { name: string }>,
    submit: (input: ThrowInput) => void) {
    const canvas = element("canvas", undefined, "online-throw");
    canvas.width = board.size.width;
    canvas.height = board.size.height;
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", "Throwing board with the positions of permanents");
    const ctx = canvas.getContext("2d");
    let phase = Phase.Angle;
    let started = performance.now();
    let animation: number;
    let angle = 0, power = 0;
    const status = element("p", "Lock the angle as the arrow sweeps.");
    const lock = button("Lock angle", () => {
        if (phase === Phase.Angle) {
            phase = Phase.Power;
            lock.textContent = "Lock power";
        } else if (phase === Phase.Power) {
            phase = Phase.Flight;
            lock.disabled = true;
        }
        started = performance.now();
    }, "online-primary");
    panel.append(element("h2", "Throw"), canvas, status, lock);

    function draw(time: number) {
        if (!panel.isConnected) return;
        const elapsed = time - started;
        if (phase === Phase.Angle) angle = meterPosition(elapsed, 2200) * 2 * Math.PI;
        if (phase === Phase.Power) power = meterPosition(elapsed, 950);
        const flight = throwFlight(board, { angle, power });
        const { width, height } = board.cardSize;
        ctx.fillStyle = "#0e292d";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        for (const card of [...board.cards].reverse()) {
            ctx.save();
            ctx.translate(card.center.x, card.center.y);
            ctx.rotate(card.rotation);
            ctx.fillStyle = "#5a7471";
            ctx.fillRect(-width / 2, -height / 2, width, height);
            ctx.strokeStyle = "#c1cfc5";
            ctx.strokeRect(-width / 2, -height / 2, width, height);
            ctx.restore();
            ctx.fillStyle = "#ffffff";
            ctx.textAlign = "center";
            ctx.font = "12px sans-serif";
            ctx.fillText(names.get(card.id)?.name ?? "", card.center.x, card.center.y + 4, width + 12);
        }
        if (phase !== Phase.Flight) {
            const aim = phase === Phase.Angle ? { x: board.origin.x + 64 * Math.cos(angle), y: board.origin.y + 64 * Math.sin(angle) }
                : flight.landing;
            ctx.beginPath();
            ctx.moveTo(board.origin.x, board.origin.y);
            ctx.lineTo(aim.x, aim.y);
            ctx.lineWidth = 3;
            ctx.strokeStyle = "#fae1a6";
            ctx.stroke();
            status.textContent = phase === Phase.Angle ? "Angle " + Math.round(180 * angle / Math.PI) + "°"
                : "Power " + Math.floor(power * 100) + "%";
        } else {
            const pose = flightPose(flight, Math.min(1, elapsed / 850));
            ctx.save();
            ctx.translate(pose.x, pose.y);
            ctx.rotate(board.rotation + pose.rotation);
            ctx.scale(1, Math.max(.02, Math.abs(pose.flip)));
            ctx.fillStyle = "#d6a863";
            ctx.fillRect(-width / 2, -height / 2, width, height);
            ctx.restore();
            status.textContent = "In flight";
            if (elapsed > 1000) { submit({ angle, power }); return; }
        }
        animation = requestAnimationFrame(draw);
    }
    animation = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(animation);
}
