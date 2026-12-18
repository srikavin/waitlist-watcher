import {PointerEvent, useEffect, useMemo, useRef, useState} from "react";
import {documentId, onSnapshot, query, where} from "firebase/firestore";
import {Link} from "react-router-dom";
import {countWatchersFunction} from "../../firebase";
import dayjs from "dayjs";
import utc from "dayjs/plugin/utc";
import timezone from "dayjs/plugin/timezone";
import {CURRENT_SEMESTER_ID, SEMESTER_DATES_BY_ID} from "@/common/config";
import type {CourseEvent} from "@/common/events";
import {useSemesterContext} from "../../context/SemesterContext";
import {deriveRecordedState} from "./LastRecordedState";
import {SeatPoint, transformEventsToChart} from "./seatHistory";
import styles from "./HistoryScreen.module.css";

dayjs.extend(utc);
dayjs.extend(timezone);
const eastern = "America/New_York";
const format = (time: number, pattern = "MMM D") => dayjs(time).tz(eastern).format(pattern);

type Section = {id: string; events: CourseEvent[]};
type Sections = Section[] | null | undefined;

function useSectionHistories(course: string): Sections {
    const {semester} = useSemesterContext();
    const [sections, setSections] = useState<Sections>();
    useEffect(() => {
        const histories = query(semester.eventsCollection,
            where(documentId(), ">=", course + "-"), where(documentId(), "<", course + "."));
        return onSnapshot(histories, snapshot => {
            const sections = snapshot.docs.map(doc => ({
                id: doc.id.slice(course.length + 1),
                events: Object.values(doc.data().events ?? {}).sort((a, b) =>
                    Date.parse(b.timestamp) - Date.parse(a.timestamp) || a.type.localeCompare(b.type))
            }));
            setSections(sections);
        }, error => {
            console.error("Section histories failed", error);
            setSections(null);
        });
    }, [course, semester]);
    return sections;
}

const scales = {
    Availability: {
        colors: ["#29b69b", "#f07175", "#8056c8"],
        labels: ["Open", "Full", "Full with waitlist"],
        index: (p: SeatPoint) => p.open > 0 ? 0 : p.waitlist > 0 ? 2 : 1,
    },
    Waitlist: {
        colors: ["#e6edf6", "#9ac4fd", "#4789ed", "#2448a5"],
        labels: ["None", "1–5", "6–15", "16+"],
        index: (p: SeatPoint) => p.waitlist > 15 ? 3 : p.waitlist > 5 ? 2 : p.waitlist > 0 ? 1 : 0,
    },
    Enrollment: {
        colors: ["#e0f2fe", "#7dd3fc", "#2c9ed7", "#12528a"],
        labels: ["Under 50%", "50–89%", "90–99%", "100%"],
        index: (p: SeatPoint) => p.open <= 0 ? 3 : p.filled >= .9*p.total ? 2 : p.filled >= .5*p.total ? 1 : 0,
    },
};
type Mode = keyof typeof scales;

function history(section: Section, removals: number[]) {
    const {instructor, meetings} = deriveRecordedState(section.events);
    const meeting = meetings?.[0];
    const stops = removals.concat(section.events.filter(e => e.type === "section_removed")
        .map(e => Date.parse(e.timestamp))).sort((a, b) => a - b);
    const points = transformEventsToChart(section.events);
    const intervals = points.map((point, i) => ({
        ...point,
        end: Math.min(points[i + 1]?.time ?? Infinity, stops.find(t => t > point.time) ?? Infinity)
    }));
    return {id: section.id, instructor, meeting, intervals};
}

type Row = ReturnType<typeof history>;
type Range = [number, number];

function summarize(row: Row, [start, end]: Range, mode: Mode) {
    const scale = scales[mode];
    const spans: {left: number; right: number; color: string}[] = [];
    for (const p of row.intervals) {
        const left = Math.max(start, p.time), right = Math.min(end, p.end);
        if (right <= left) continue;
        const color = scale.colors[scale.index(p)];
        const last = spans.at(-1);
        if (last?.color === color && last.right === left) last.right = right;
        else spans.push({left, right, color});
    }
    return {row, spans};
}

function timeline(sections: Section[], events: CourseEvent[], semester: string) {
    const removals = events.filter(e => e.type === "course_removed").map(e => Date.parse(e.timestamp));
    const rows = sections.map(section => history(section, removals)).filter(r => r.intervals.length);
    if (!rows.length) return;
    const dates = SEMESTER_DATES_BY_ID[semester];
    const first = Math.min(...rows.map(r => r.intervals[0].time));
    const latest = Math.max(...sections.map(s => Date.parse(s.events[0]?.timestamp)).filter(Number.isFinite), ...removals);
    const end = semester === CURRENT_SEMESTER_ID ? Math.max(latest, Date.now()) : latest;
    const milestones: {time: number; label: string}[] = ([
        [dates?.priority_registration, "Registration opens"],
        [dates?.first_day_of_classes, "Classes start"],
        [dates?.add_drop_deadline, "Add/drop deadline"],
    ] as const).flatMap(([date, label]) => date ? [{time: dayjs.tz(date, eastern).valueOf(), label}] : []);
    const registration = dates?.priority_registration ? milestones[0]?.time : undefined;
    const start = registration && registration < end ? Math.max(first, registration) : first;
    const additions = rows.filter(row => row.intervals[0].time > start + 86400000);
    if (additions.length === 1) {
        const [added] = additions;
        milestones.push({time: added.intervals[0].time, label: added.id + " added"});
    }
    return {rows, milestones, range: [start, end] as Range};
}

type Watchers = {counts?: Record<string, number>; total?: number | null};

function SectionWatchers({course, semester, section, counts, total}: Watchers & {
    course: string; semester: string; section: string;
}) {
    const [fallback, setFallback] = useState<number | null>();
    useEffect(() => {
        if (counts || !total) return;
        let cancelled = false;
        countWatchersFunction({course, semester, section}).then(({data}) => {
            if (!cancelled) setFallback(data.success ? data.count : null);
        }).catch(() => {
            if (!cancelled) setFallback(null);
        });
        return () => { cancelled = true; };
    }, [counts, total, course, semester, section]);
    const count = counts ? counts[section] ?? 0 : total ? fallback : total;
    return <span className="block h-4 text-[10px] sm:text-xs text-slate-500 tabular-nums">
        {count === undefined ? <span className="inline-block h-2.5 w-12 rounded bg-slate-200 animate-pulse" aria-label="Loading watchers"/>
            : count === null ? "—" : `${count} ${count === 1 ? "watcher" : "watchers"}`}
    </span>;
}

export function SectionAvailability({course, events, counts, total}: Watchers & {course: string; events: CourseEvent[]}) {
    const sections = useSectionHistories(course);
    const {semester} = useSemesterContext();
    const data = useMemo(() => sections && timeline(sections, events, semester.id), [sections, events, semester.id]);
    if (!data || data.range[0] >= data.range[1]) {
        return <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="mb-3 text-xl font-semibold tracking-tight">Sections</h2>
            {sections === undefined ? <div role="status" aria-label="Loading section availability"
                className="h-48 animate-pulse rounded-xl bg-slate-100"/> :
                <p className="text-sm text-slate-500">{sections === null ? "Sections unavailable." : "No section availability history yet."}</p>}
        </section>;
    }
    return <AvailabilityChart {...data} course={course} semester={semester.id} counts={counts} total={total}/>;
}

function AvailabilityChart({rows, range, milestones, course, semester, counts, total}: NonNullable<ReturnType<typeof timeline>> & Watchers & {
    course: string; semester: string;
}) {
    const [mode, setMode] = useState<Mode>("Availability");
    const [zoom, setZoom] = useState<Range>();
    const [start, end] = zoom ?? range;
    const [hover, setHover] = useState<{row: Row; time: number}>();
    const drag = useRef<number>();
    useEffect(() => {
        const dismiss = () => setHover(undefined);
        document.addEventListener("pointerdown", dismiss, true);
        window.addEventListener("scroll", dismiss);
        return () => {
            document.removeEventListener("pointerdown", dismiss, true);
            window.removeEventListener("scroll", dismiss);
        };
    }, []);
    const chart = useMemo(() => rows.map(row => summarize(row, [start, end], mode)), [rows, start, end, mode]);
    const position = (time: number) => 100 * (time - start) / (end - start);
    const timeAt = (event: PointerEvent<SVGSVGElement>) => {
        const {left, width} = event.currentTarget.getBoundingClientRect();
        return start + Math.min(1, Math.max(0, (event.clientX - left) / width)) * (end - start);
    };
    const selected = hover?.row.intervals.find(p => p.time <= hover.time && p.end > hover.time);
    const short = end - start < 2 * 86400000;
    const axis = useRef<HTMLDivElement>(null);
    const [width, setWidth] = useState(0);
    useEffect(() => {
        const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
        observer.observe(axis.current!);
        return () => observer.disconnect();
    }, []);
    const tickCount = Math.max(1, Math.min(6, Math.floor(width / (short ? 108 : 68))));
    const ticks = Array.from({length: tickCount + 1}, (_, i) => start + (end - start) * i / tickCount);
    const selection = drag.current !== undefined && hover ? [position(drag.current), position(hover.time)] : undefined;
    const markers = milestones.filter(m => m.time >= start && m.time <= end)
        .sort((a, b) => a.time - b.time);
    const lanes: number[] = [];
    const labels = markers.map(({time, label}) => {
        const text = width < 360 ? label : label + " · " + format(time);
        const size = Math.min(width, text.length * 6.3 + 12);
        const left = Math.min(position(time) * width / 100, width - size);
        const lane = lanes.findIndex(right => right < left);
        const line = lane < 0 ? lanes.length : lane;
        lanes[line] = left + size;
        return <span key={label} className={styles.marker} style={{left, top: line * 16}}>{text}</span>;
    });
    const guideTop = lanes.length * 16 + 22;
    return <section aria-label="Sections" className="rounded-xl border border-slate-200 bg-white p-3 sm:p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xl font-semibold tracking-tight">Sections</h2>
            {zoom && <button className="text-sm text-blue-600" onClick={() => setZoom(undefined)}>Reset zoom</button>}
            <div className="flex rounded-lg bg-slate-100 p-1 w-full sm:w-auto">
                {(Object.keys(scales) as Mode[]).map(m => <button key={m} aria-pressed={mode === m}
                    className="flex-1 rounded-md px-1 sm:px-4 py-1.5 text-xs sm:text-sm text-slate-600 aria-pressed:bg-white aria-pressed:text-blue-700 aria-pressed:shadow-sm"
                    onClick={() => setMode(m)}>{m}</button>)}
            </div>
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1 my-4 text-xs text-slate-600">
            {scales[mode].labels.map((label, i) => <span key={label} className="flex items-center gap-1.5">
                <span className="w-3 h-3 rounded-sm" style={{background: scales[mode].colors[i]}}/>{label}
            </span>)}
        </div>
        <div className={styles.plot}>
            <div ref={axis} className={styles.axis}>
                <div className="flex justify-between text-[10px] sm:text-xs" style={{paddingTop: lanes.length * 16 + 6}}>
                    {ticks.map(t => <span key={t}>{format(t, short ? "MMM D h:mm A" : "MMM D")}</span>)}
                </div>
            </div>
            <div className={styles.overlay}>
                {labels}
                {markers.map(m => <span key={m.label} className={styles.guide} style={{left: position(m.time)+'%', top: guideTop}}/>)}
                {hover && <span className={styles.cursor} style={{left: position(hover.time)+'%', top: guideTop}}/>}
                {selection && Math.abs(selection[0] - selection[1]) > 2 && <span className="absolute bottom-0 bg-white/50 border-x border-slate-700"
                    style={{top: guideTop, left: Math.min(...selection)+'%', width: Math.abs(selection[0]-selection[1])+'%'}}/>}
            </div>
            <div className={styles.head}>Section</div>
            {chart.map(({row, spans}) => {
                const url = `/history/${course}-${row.id}?semester=${semester}`;
                return <div key={row.id} className={styles.row}>
                    <div className="min-w-0 pr-2 py-1.5">
                        <div className="sm:flex sm:items-baseline sm:gap-2">
                            <Link to={url} className="block text-blue-600 hover:text-blue-800 hover:no-underline font-semibold text-xs sm:text-sm">{row.id}</Link>
                            <span className="block truncate text-[10px] sm:text-sm text-slate-700" title={row.instructor}>{row.instructor}</span>
                        </div>
                        <div className="flex items-center gap-2">
                            <SectionWatchers course={course} semester={semester} section={row.id} counts={counts} total={total}/>
                            <span className="hidden sm:block truncate text-xs text-slate-500">{[row.meeting?.days, row.meeting?.start].filter(Boolean).join(' · ')}</span>
                        </div>
                    </div>
                    <div className="relative">
                        <svg className={styles.bar} role="img" aria-label={`${row.id} · ${mode}`}
                            onPointerDown={e => {
                                e.currentTarget.setPointerCapture(e.pointerId);
                                drag.current = timeAt(e);
                                setHover({row, time: drag.current});
                            }}
                            onPointerMove={e => setHover({row, time: timeAt(e)})}
                            onPointerLeave={e => {if (e.pointerType === "mouse") setHover(undefined)}}
                            onPointerCancel={() => {drag.current = undefined; setHover(undefined)}}
                            onPointerUp={e => {
                                const from = drag.current, to = timeAt(e);
                                drag.current = undefined;
                                if (from === undefined) return;
                                if (Math.abs(position(from) - position(to)) > 2) {
                                    if (Math.abs(to - from) >= 60000) setZoom([Math.min(from, to), Math.max(from, to)]);
                                    setHover(undefined);
                                }
                            }}>
                            {spans.map(s => <rect key={s.left} x={position(s.left)+'%'} width={position(s.right)-position(s.left)+'%'}
                                height="100%" fill={s.color}/>)}
                        </svg>
                        {hover?.row === row && <div role="tooltip" className={styles.tip}
                            style={{left: `clamp(36px, ${position(hover.time)}%, 100% - 84px)`}}>
                            {format(hover.time, "MMM D, h:mm A")} ET
                            <strong className="block my-1">{row.id} · {row.instructor}</strong>
                            {selected ? <>
                                <div>Open seats <b>{selected.open} / {selected.total}</b></div>
                                <div>Waitlist <b>{selected.waitlist}</b></div>
                                <div>Holdfile <b>{selected.holdfile}</b></div>
                            </> : "No recorded data"}
                        </div>}
                    </div>
                </div>
            })}
        </div>
    </section>;
}
