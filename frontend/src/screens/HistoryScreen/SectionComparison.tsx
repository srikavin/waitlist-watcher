import {useEffect, useMemo, useRef, useState} from "react";
import {getDocs, limit, query} from "firebase/firestore";
import type {CourseEvent} from "@/common/events";
import {SemesterInfo, useSemesterContext} from "../../context/SemesterContext";
import {sectionQuery, useSectionHistories} from "./useSectionHistories";
import {compare} from "./comparison";
import styles from "./SectionComparison.module.css";

type Props = {course: string; section: string; events: CourseEvent[]};

export function SectionComparison(props: Props) {
    const container = useRef<HTMLElement>(null);
    const [visible, setVisible] = useState(false);
    useEffect(() => {
        const observer = new IntersectionObserver(([entry]) => {
            if (entry.isIntersecting) {
                setVisible(true);
                observer.disconnect();
            }
        }, {rootMargin: "400px"});
        observer.observe(container.current!);
        return () => observer.disconnect();
    }, []);
    return <section ref={container} aria-label="Section Comparison"
                    className="rounded-xl border border-slate-200 bg-white p-3 sm:p-5 shadow-sm">
        {visible ? <ComparisonCard {...props}/> : <Placeholder/>}
    </section>;
}

function Placeholder() {
    return <div className="h-80 animate-pulse rounded-lg bg-slate-100" role="status" aria-label="Loading comparison"/>;
}

function ComparisonCard({course, section, events}: Props) {
    const {semester, semesters} = useSemesterContext();
    const [against, setAgainst] = useState(semester);
    const [otherOfferings, setOtherOfferings] = useState<SemesterInfo[]>([]);
    useEffect(() => {
        let cancelled = false;
        const candidates = Object.values(semesters).filter(s => s.id !== semester.id).sort((a, b) => b.id.localeCompare(a.id));
        Promise.all(candidates.map(async s => {
            try {
                const snapshot = await getDocs(query(sectionQuery(s, course), limit(1)));
                return !snapshot.empty;
            } catch (error) {
                console.error("Course offering lookup failed", s.id, error);
                return false;
            }
        })).then(found => {
            if (!cancelled) setOtherOfferings(candidates.filter((_, i) => found[i]));
        });
        return () => { cancelled = true; };
    }, [course, semester, semesters]);

    return <>
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <h2 className="text-xl font-semibold tracking-tight">Section Comparison</h2>
            {otherOfferings.length > 0 && <label className="flex items-center gap-2 text-sm text-slate-600">
                Compare with
                <select className="rounded-md border border-slate-300 bg-white px-2 py-1.5 text-slate-900"
                        value={against.id} onChange={e => setAgainst(semesters[e.target.value])}>
                    {[semester, ...otherOfferings].map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
            </label>}
        </div>
        <Distributions key={against.id} section={section} course={course} events={events} against={against}/>
    </>;
}

const measures = [
    ["firstFull", "Time to fill", " days"],
    ["peak", "Peak waitlist", ""],
    ["full", "Time full", "%"],
    ["reopenings", "Reopenings", ""],
] as const;

function Distributions({course, section, events, against}: Props & {against: SemesterInfo}) {
    const {semester} = useSemesterContext();
    const sections = useSectionHistories(course, against, true);
    const data = useMemo(() => sections && compare(events, semester.id, sections, against.id),
        [events, semester, sections, against]);
    if (data === undefined) return <Placeholder/>;
    if (!data?.selected || !data.peers.length) return <p className="text-sm text-slate-500">
        {data === null ? "Comparison unavailable." : "No comparable seat history for this period."}
    </p>;
    const {selected, peers, matchedDays} = data;
    const crossSemester = semester.id !== against.id;
    const period = crossSemester && matchedDays !== undefined && <span className="sm:ml-auto">
        First {matchedDays} days of registration
    </span>;
    if (peers.length <= 10) {
        const rows = crossSemester ? [{id: section, ...selected}, ...peers] : peers;
        const columns = measures.map(([key, label, unit]) => ({
            key, label, unit,
            median: medianOf(peers.flatMap(p => p[key] ?? [])),
            max: key === "full" ? 100 : Math.max(...rows.map(r => r[key] ?? 0)),
        }));
        return <>
            {crossSemester && <div className="flex flex-wrap gap-x-4 text-xs text-slate-600 mb-2">
                <span>{course} · {against.name}</span>{period}
            </div>}
            <table className={styles.table}>
                <thead><tr><th scope="col">Section</th>
                    {columns.map(({key, label}) => <th key={key} scope="col">{label}</th>)}
                </tr></thead>
                <tbody>{rows.map((row, i) => {
                    const current = crossSemester ? i === 0 : row.id === section;
                    return <tr key={current ? "current" : row.id} aria-current={current || undefined}>
                        <th scope="row">{row.id}{current && <small>{crossSemester ? semester.name : "This section"}</small>}</th>
                        {columns.map(({key, unit, max}) => {
                            const value = row[key];
                            return <td key={key}>
                                {value === null ? "Not filled" : formatValue(value, unit)}
                                <div className={styles.track}>{value !== null && max > 0 &&
                                    <div style={{width: 100 * value / max + "%"}}/>}</div>
                            </td>;
                        })}
                    </tr>;
                })}</tbody>
                <tfoot><tr><th scope="row">Median</th>
                    {columns.map(({key, median, unit}) => <td key={key}>
                        {median === null ? "—" : formatValue(median, unit)}
                    </td>)}
                </tr></tfoot>
            </table>
        </>;
    }
    return <div className="text-sm text-slate-600 tabular-nums">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs mb-2">
            <span><i className={styles.dot}/> This section</span>
            <span><i className={styles.square}/> {course} · {against.name}</span>
            <span><i className={styles.dash}/> Median</span>
            {period}
        </div>
        <div className={styles.labels}><span>This section</span><span>Median</span></div>
        {measures.map(([key, label, unit]) => <Distribution key={key} label={label} unit={unit}
            value={selected[key]} values={peers.flatMap(p => p[key] ?? [])}/>)}
    </div>;
}

function formatValue(value: number, unit: string) {
    return value + (unit === " days" && value === 1 ? " day" : unit);
}

function medianOf(values: number[]) {
    values.sort((a, b) => a - b);
    const n = values.length;
    return n ? (values[Math.floor(n / 2)] + values[Math.floor((n - 1) / 2)]) / 2 : null;
}

function Distribution({label, unit, value, values}: {
    label: string; unit: string; value: number | null; values: number[];
}) {
    const n = values.length;
    const median = medianOf(values);
    const max = Math.max(value ?? 0, ...values);
    const percent = unit === "%";
    const step = percent ? 5 : Math.ceil((max + 1) / 32);
    const bins = Array<number>(percent ? 20 : Math.floor(max / step) + 1).fill(0);
    const bin = (x: number) => Math.min(bins.length - 1, Math.floor(x / step));
    const position = (x: number) => percent ? x + "%" : 100 * (x + .5) / (bins.length * step) + "%";
    const upper = (i: number) => percent && i === bins.length - 1 ? 100 : (i + 1) * step - 1;
    const format = (x: number) => formatValue(x, unit);
    for (const x of values) bins[bin(x)]++;
    const height = Math.max(...bins);
    return <div className={styles.row}>
        <div><strong className="font-semibold text-slate-900">{label}</strong>
            <small className="block text-xs text-slate-500">{n} {n === 1 ? "section" : "sections"}</small>
        </div>
        <div className={styles.distribution}>
            {!n ? <span className="text-xs">No sections filled</span> : <>
                <div className={styles.plot}>
                    {bins.map((count, i) => {
                        const range = (step > 1 ? i * step + "–" : "") + format(upper(i));
                        return <button type="button" key={i} className={styles.bin}
                            aria-label={`${range} · ${count} ${count === 1 ? "section" : "sections"}`}
                            style={{justifyContent: i < bins.length / 4 ? "flex-start" : i >= bins.length * .75 ? "flex-end" : "center"}}>
                            <span className={value !== null && bin(value) === i ? styles.active : undefined}
                                  style={{height: count / height * 100 + "%"}}/>
                        </button>;
                    })}
                    {median !== null && <i className={styles.marker} style={{left: position(median)}}/>}
                    {value !== null && <i className={styles.selected} style={{left: position(value)}}/>}
                </div>
                <div className="flex justify-between text-[11px] mt-1">
                    {bins.length === 1 ? <span className="mx-auto">0</span> : <><span>{format(0)}</span><span>{format(upper(bins.length - 1))}</span></>}
                </div>
            </>}
        </div>
        <span className="text-right text-base font-semibold text-blue-600">{value === null ? "Not filled" : format(value)}</span>
        <span className={styles.median}>{median === null ? "—" : format(median)}</span>
    </div>;
}
