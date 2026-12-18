import type {CourseEvent} from "@/common/events";

export type SeatPoint = {
    time: number;
    open: number;
    total: number;
    filled: number;
    waitlist: number;
    holdfile: number;
};

const numericalChangeEventTypes = [
    'total_seats_changed',
    'open_seats_changed',
    'waitlist_changed',
    'holdfile_changed'
]

export function transformEventsToChart(events: CourseEvent[]) {
    const changes = events
        .filter((event): event is Extract<CourseEvent, {new: number}> => numericalChangeEventTypes.includes(event.type))
        .filter(event => Number.isFinite(new Date(event.timestamp).getTime()))
        .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
    const state: Record<string, number> = {};
    const points = new Map<number, SeatPoint>();

    for (const type of numericalChangeEventTypes) {
        const first = changes.find(event => event.type === type);
        if (first?.old !== undefined && Number.isFinite(Number(first.old))) {
            state[type] = Math.max(0, Number(first.old));
        }
    }

    for (const event of changes) {
        if (event.new === undefined || !Number.isFinite(Number(event.new))) continue;
        state[event.type] = Math.max(0, Number(event.new));
        const open = state.open_seats_changed ?? 0;
        const total = state.total_seats_changed ?? 0;
        const time = new Date(event.timestamp).getTime();
        points.set(time, {
            time,
            total,
            filled: Math.max(0, total - open),
            open,
            waitlist: state.waitlist_changed ?? 0,
            holdfile: state.holdfile_changed ?? 0,
        });
    }

    return Array.from(points.values());
}
