import dayjs from "dayjs";
import utc from "dayjs/plugin/utc";
import timezone from "dayjs/plugin/timezone";
import {CURRENT_SEMESTER_ID, SEMESTER_DATES_BY_ID} from "@/common/config";
import type {CourseEvent} from "@/common/events";
import {transformEventsToChart} from "./seatHistory";
import type {Section} from "./useSectionHistories";

dayjs.extend(utc);
dayjs.extend(timezone);
const day = 86400000;
const midnight = (date: string) => dayjs.tz(date, "America/New_York");

function registration(id: string) {
    const dates = SEMESTER_DATES_BY_ID[id];
    return {
        start: dates.priority_registration ? midnight(dates.priority_registration).valueOf() : undefined,
        end: dates.add_drop_deadline ? midnight(dates.add_drop_deadline).endOf("day").valueOf() : undefined,
    };
}

type Period = {start?: number; end: number};

export function metrics(events: CourseEvent[], period: Period) {
    const points = transformEventsToChart(events);
    if (!points.length || events.some(e => e.type === "section_removed" && Date.parse(e.timestamp) <= period.end)) return;
    let observed = 0, full = 0, peak = 0, reopenings = 0;
    let firstFull: number | null = null;
    let wasFull = false;
    for (const [i, point] of points.entries()) {
        const start = Math.max(point.time, period.start ?? point.time);
        const end = Math.min(points[i + 1]?.time ?? period.end, period.end);
        if (end <= start) continue;
        if (!point.total) {
            wasFull = false;
            continue;
        }
        if (!point.open) {
            firstFull ??= Math.round(observed / day);
            full += end - start;
        } else if (wasFull) reopenings++;
        wasFull = !point.open;
        peak = Math.max(peak, point.waitlist);
        observed += end - start;
    }
    if (observed) return {firstFull, peak, full: Math.round(100 * full / observed), reopenings};
}

export function compare(events: CourseEvent[], id: string, sections: Section[], against: string) {
    const current = registration(id);
    const other = registration(against);
    const now = Date.now();
    const lastEvent = Math.max(...sections.map(s => Date.parse(s.events[0]?.timestamp)).filter(Number.isFinite));
    const lastSelected = Date.parse(events[0]?.timestamp);
    const observedEnd = id === against ? lastEvent : lastSelected;
    let end = Math.min(now, current.end ?? (id === CURRENT_SEMESTER_ID ? now : observedEnd));
    let otherEnd = Math.min(now, other.end ?? (against === CURRENT_SEMESTER_ID ? now : lastEvent));
    let matchedDays: number | undefined;
    if (id !== against && current.start && other.start && (end === now || otherEnd === now)) {
        const elapsed = Math.min(end - current.start, otherEnd - other.start);
        end = current.start + elapsed;
        otherEnd = other.start + elapsed;
        matchedDays = Math.ceil(elapsed / day);
    }
    const selected = metrics(events, {start: current.start, end});
    const peers = sections.flatMap(section => {
        const values = metrics(section.events, {start: other.start, end: otherEnd});
        return values ? [{id: section.id, ...values}] : [];
    });
    return {selected, peers, matchedDays};
}
