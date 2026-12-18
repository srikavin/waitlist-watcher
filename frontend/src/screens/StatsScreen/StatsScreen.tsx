import {Alert, Spinner} from "evergreen-ui";
import {Replay} from "./Replay";
import {useSemesterContext} from "@/frontend/src/context/SemesterContext";
import {TimePeriod, useBucketStats} from "@/frontend/src/util/useBucketStats";
import {useTitle} from "@/frontend/src/util/useTitle";
import {useMostWatchedCourses} from "@/frontend/src/util/useMostWatchedCourses";
import {NavLink} from "react-router-dom";
import {useEffect, useMemo, useState} from "react";
import {doc, getDoc} from "firebase/firestore";
import {CourseDataSection} from "@/common/events";

function formatInt(value: number): string {
    return new Intl.NumberFormat().format(value);
}

function formatMinutesHuman(value: number): string {
    const minutes = Math.max(0, Math.floor(value));
    if (minutes < 60) return `${minutes}m`;
    const days = Math.floor(minutes / (60 * 24));
    const hours = Math.floor((minutes % (60 * 24)) / 60);
    const remMinutes = minutes % 60;
    if (days > 0) return `${days}d ${hours}h`;
    if (hours > 0) return remMinutes > 0 ? `${hours}h ${remMinutes}m` : `${hours}h`;
    return `${minutes}m`;
}

function parseNumber(value: number | string | undefined): number {
    if (typeof value === "number") return value;
    if (typeof value === "string") {
        const parsed = Number(value);
        return Number.isFinite(parsed) ? parsed : 0;
    }
    return 0;
}

function formatGeneratedAt(value: string): string {
    const normalized = value.replace(" UTC", "Z").replace(" ", "T");
    const parsed = new Date(normalized);
    if (!Number.isFinite(parsed.getTime())) {
        return value;
    }
    return parsed.toLocaleString();
}

function sectionCode(department: string, course: string, section: string): string {
    const normalizedDepartment = department.trim().toUpperCase();
    const normalizedCourse = course.trim().toUpperCase();
    const courseWithDepartment = normalizedCourse.startsWith(normalizedDepartment)
        ? normalizedCourse
        : `${normalizedDepartment}${normalizedCourse}`;
    return `${courseWithDepartment}-${section.trim()}`;
}

function courseCode(department: string, course: string): string {
    const normalizedDepartment = department.trim().toUpperCase();
    const normalizedCourse = course.trim().toUpperCase();
    return normalizedCourse.startsWith(normalizedDepartment)
        ? normalizedCourse
        : `${normalizedDepartment}${normalizedCourse}`;
}

function periodMetric(period: TimePeriod, values: { h24?: number; d7?: number; semester?: number }): number | undefined {
    if (period === "24h") return values.h24;
    if (period === "7d") return values.d7;
    return values.semester;
}

export function StatsScreen() {
    const {semester, semesters} = useSemesterContext();
    const {loading, error, overview, topCourses, mostWaitlistedCourses, mostWaitlistedSections, fastestFillingSections, quickestFilledSections} = useBucketStats(semester.id);
    const {courses: mostWatchedCourses, loading: mostWatchedCoursesLoading} = useMostWatchedCourses(semester.id);
    const [watchedDetails, setWatchedDetails] = useState<Record<string, CourseDataSection>>({});
    useEffect(() => {
        let cancelled = false;
        setWatchedDetails({});
        const prefixes = Array.from(new Set(mostWatchedCourses.slice(0, 15).map(row => row.course.match(/^[A-Za-z]+/)?.[0]?.toUpperCase()).filter((prefix): prefix is string => !!prefix)));
        void Promise.all(prefixes.map(async prefix => {
            try {
                return (await getDoc(doc(semester.courseDataCollection, prefix))).data()?.latest ?? {};
            } catch (error) {
                console.error("Failed to load watched section details", prefix, error);
                return {};
            }
        })).then(departments => {
            if (cancelled) return;
            const details: Record<string, CourseDataSection> = {};
            for (const department of departments) {
                for (const [course, value] of Object.entries(department)) {
                    for (const [section, data] of Object.entries(value.sections ?? {})) details[`${course}-${section}`.toUpperCase()] = data;
                }
            }
            setWatchedDetails(details);
        });
        return () => { cancelled = true; };
    }, [semester.courseDataCollection, mostWatchedCourses]);
    const latestSemesterId = useMemo(
        () => Object.keys(semesters).sort((a, b) => Number(a) - Number(b)).at(-1) ?? semester.id,
        [semesters, semester.id],
    );
    const isPastSemester = Number(semester.id) < Number(latestSemesterId);
    const [period, setPeriod] = useState<TimePeriod>(isPastSemester ? "semester" : "24h");
    const [treemapHighlightMode, setTreemapHighlightMode] = useState<"pressure" | "filled">("filled");

    useTitle("Stats");

    useEffect(() => {
        setPeriod(isPastSemester ? "semester" : "24h");
        setTreemapHighlightMode("filled");
    }, [semester.id, isPastSemester]);

    if (loading) {
        return (
            <div className="w-full flex justify-center py-12">
                <Spinner/>
            </div>
        );
    }

    if (error) {
        return <Alert intent="danger" title="Failed to load stats" marginTop={12}>{error}</Alert>;
    }

    const inSelectedPeriod = (rowPeriod: TimePeriod | undefined) => !!rowPeriod && rowPeriod === period;
    const topActiveCourses = topCourses.filter((row) => inSelectedPeriod(row.period)).slice(0, 15);
    const fastestFillingSectionsInPeriod = [...fastestFillingSections]
        .filter((row) => inSelectedPeriod(row.period))
        .filter((row) => parseNumber(row.seats_filled) > 0)
        .sort((a, b) => parseNumber(b.seats_filled) - parseNumber(a.seats_filled))
        .slice(0, 15);
    const quickestFilledSectionsAll = [...quickestFilledSections]
        .filter((row) => parseNumber(row.quickest_minutes) >= 0)
        .sort((a, b) => parseNumber(a.quickest_minutes) - parseNumber(b.quickest_minutes))
        .slice(0, 15);
    const topWaitlisted = mostWaitlistedCourses.slice(0, 15);
    const topWaitlistedSections = mostWaitlistedSections.slice(0, 15);
    const sectionStats = new Map(mostWaitlistedSections.map(row => [sectionCode(row.department, row.course, row.section).toUpperCase(), row]));
    const eventsByPeriod = periodMetric(period, {
        h24: overview?.events24h,
        d7: overview?.events7d,
        semester: overview?.eventsSemester,
    });
    const openSeatAlertsByPeriod = periodMetric(period, {
        h24: overview?.openSeatAlerts24h,
        d7: overview?.openSeatAlerts7d,
        semester: overview?.openSeatAlertsSemester,
    });
    const activeSectionsByPeriod = periodMetric(period, {
        h24: overview?.activeSections24h,
        d7: overview?.activeSections7d,
        semester: overview?.activeSectionsSemester,
    });
    const activeDepartmentsByPeriod = periodMetric(period, {
        h24: overview?.activeDepartments24h,
        d7: overview?.activeDepartments7d,
        semester: overview?.activeDepartmentsSemester,
    });

    return (
        <main className="max-w-6xl mx-auto px-4 sm:px-6 py-5 sm:py-10 space-y-5 sm:space-y-8">
            <div className="flex items-end justify-between gap-4 flex-wrap">
                <div>
                    <h1 className="h2 text-slate-900">Stats</h1>
                    <p className="text-slate-600">{semester.name}</p>
                </div>
                {overview?.generatedAt ? (
                    <p className="text-sm text-slate-500">Generated {formatGeneratedAt(overview.generatedAt)}</p>
                ) : null}
            </div>

            <section className="space-y-4">
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    <div className="rounded-xl border border-slate-200 bg-white p-3 sm:p-4 lg:col-span-2">
                        <div className="mb-3 flex items-center justify-between gap-2 flex-wrap">
                            <h2 className="text-lg font-semibold text-slate-900">Registration replay</h2>
                            <div className="flex items-center gap-2">
                                <span className="hidden sm:inline text-xs uppercase tracking-wide text-slate-500">Highlight</span>
                                {([
                                    {id: "filled", label: "Filled seats"},
                                    {id: "pressure", label: "Waitlist pressure"},
                                ] as const).map((option) => (
                                    <button
                                        key={option.id}
                                        aria-pressed={treemapHighlightMode === option.id}
                                        type="button"
                                        onClick={() => setTreemapHighlightMode(option.id)}
                                        className={`px-3 py-2 sm:py-1.5 rounded-full text-xs border ${treemapHighlightMode === option.id ? "bg-blue-600 text-white border-blue-600" : "bg-white text-slate-700 border-slate-300"}`}
                                    >
                                        {option.label}
                                    </button>
                                ))}
                            </div>
                        </div>
                        <Replay key={semester.id} semester={semester.id} mode={treemapHighlightMode}/>
                    </div>
                    <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-3 sm:p-4">
                    <h2 className="text-lg font-semibold text-slate-900 mb-3">Most Waitlisted Courses</h2>
                    <div className="overflow-auto rounded-lg border border-slate-100">
                        <table className="w-full text-sm">
                            <thead>
                            <tr className="text-left text-[11px] uppercase tracking-wide text-slate-500 border-b border-slate-100 bg-slate-50">
                                <th className="px-3 py-2 pr-2">Course</th>
                                <th className="px-3 py-2 pr-2 text-right">Total Waitlist</th>
                                <th className="px-3 py-2 text-right">Sections</th>
                            </tr>
                            </thead>
                            <tbody>
                            {topWaitlisted.map((row) => (
                                <tr key={`${row.semester}-${row.department}-${row.course}`} className="border-b border-slate-50 odd:bg-white even:bg-slate-50/50 hover:bg-blue-50/40 transition-colors">
                                    <td className="px-3 py-2.5 pr-2 text-slate-700">
                                        <NavLink className="text-slate-800 hover:text-blue-700 no-underline hover:underline decoration-slate-300" to={`/history/${encodeURIComponent(courseCode(row.department, row.course))}`}>
                                            {courseCode(row.department, row.course)}
                                        </NavLink>
                                    </td>
                                    <td className="px-3 py-2.5 pr-2 text-slate-600 text-right tabular-nums">{formatInt(Number(row.total_waitlist ?? 0))}</td>
                                    <td className="px-3 py-2.5 text-slate-600 text-right tabular-nums">{formatInt(Number(row.sections ?? 0))}</td>
                                </tr>
                            ))}
                            </tbody>
                        </table>
                    </div>
                </div>
                    <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-3 sm:p-4">
                    <h2 className="text-lg font-semibold text-slate-900 mb-3">Most Waitlisted Sections</h2>
                    <div className="overflow-auto rounded-lg border border-slate-100">
                        <table className="w-full text-sm">
                            <thead>
                            <tr className="text-left text-[11px] uppercase tracking-wide text-slate-500 border-b border-slate-100 bg-slate-50">
                                <th className="px-3 py-2 pr-2">Section</th>
                                <th className="px-3 py-2 pr-2 text-right">Waitlist</th>
                                <th className="px-3 py-2 text-right">Seats</th>
                            </tr>
                            </thead>
                            <tbody>
                            {topWaitlistedSections.map((row) => (
                                <tr key={`${row.semester}-${row.department}-${row.course}-${row.section}`} className="border-b border-slate-50 odd:bg-white even:bg-slate-50/50 hover:bg-blue-50/40 transition-colors">
                                    <td className="px-3 py-2.5 pr-2 text-slate-700">
                                        <NavLink className="text-slate-800 hover:text-blue-700 no-underline hover:underline decoration-slate-300" to={`/history/${encodeURIComponent(sectionCode(row.department, row.course, row.section))}`}>
                                            {sectionCode(row.department, row.course, row.section)}
                                        </NavLink>
                                    </td>
                                    <td className="px-3 py-2.5 pr-2 text-slate-600 text-right tabular-nums">{formatInt(Number(row.waitlist ?? 0))}</td>
                                    <td className="px-3 py-2.5 text-slate-600 text-right tabular-nums">{formatInt(Number(row.open_seats ?? 0))}/{formatInt(Number(row.total_seats ?? 0))}</td>
                                </tr>
                            ))}
                            </tbody>
                        </table>
                    </div>
                </div>
                </div>
            </section>

            <section className="min-w-0 rounded-xl border border-slate-200 bg-white p-3 sm:p-4">
                <h2 className="text-lg font-semibold text-slate-900 mb-3">Most Watched Sections</h2>
                <div className="overflow-auto rounded-lg border border-slate-100">
                    <table className="w-full text-sm">
                        <thead><tr className="text-left text-[11px] uppercase tracking-wide text-slate-500 border-b border-slate-100 bg-slate-50">
                            <th className="px-3 py-2">Section</th><th className="px-3 py-2">Instructor</th><th className="px-3 py-2 text-right">Watchers</th><th className="px-3 py-2 text-right">Seats (open/total)</th><th className="px-3 py-2 text-right">Waitlist</th><th className="px-3 py-2 text-right">Holdfile</th>
                        </tr></thead>
                        <tbody>
                        {!mostWatchedCoursesLoading && mostWatchedCourses.slice(0, 15).map(row => {
                            const detail = watchedDetails[row.course.toUpperCase()];
                            const stats = sectionStats.get(row.course.toUpperCase());
                            const waitlist = detail?.waitlist ?? stats?.waitlist;
                            const holdfile = detail?.holdfile ?? stats?.holdfile;
                            const openSeats = detail?.openSeats ?? stats?.open_seats;
                            const totalSeats = detail?.totalSeats ?? stats?.total_seats;
                            return <tr key={row.course} className="border-b border-slate-50 even:bg-slate-50/50 hover:bg-blue-50/40">
                                <td className="px-3 py-2.5"><NavLink className="text-slate-800 hover:text-blue-700 no-underline hover:underline" to={`/history/${encodeURIComponent(row.course)}?semester=${encodeURIComponent(semester.id)}`}>{row.course}</NavLink></td>
                                <td className="px-3 py-2.5 text-slate-600">{detail?.instructor || "—"}</td>
                                <td className="px-3 py-2.5 text-right tabular-nums text-slate-600">{formatInt(row.watchers)}</td>
                                <td className="px-3 py-2.5 text-right tabular-nums text-slate-600">{openSeats == null || totalSeats == null ? "—" : `${formatInt(parseNumber(openSeats))}/${formatInt(parseNumber(totalSeats))}`}</td>
                                <td className="px-3 py-2.5 text-right tabular-nums text-slate-600">{waitlist == null ? "—" : formatInt(parseNumber(waitlist))}</td>
                                <td className="px-3 py-2.5 text-right tabular-nums text-slate-600">{holdfile == null ? "—" : formatInt(parseNumber(holdfile))}</td>
                            </tr>;
                        })}
                        {mostWatchedCoursesLoading ? <tr><td colSpan={6} className="px-3 py-3 text-slate-500">Loading watches…</td></tr> : mostWatchedCourses.length === 0 ? <tr><td colSpan={6} className="px-3 py-3 text-slate-500">No watches yet.</td></tr> : null}
                        </tbody>
                    </table>
                </div>
            </section>

            <section className="space-y-4">
                <h2 className="text-lg font-semibold text-slate-900">Activity Over Time</h2>
                <div className="flex items-center gap-3 flex-wrap">
                    {(["24h", "7d", "semester"] as TimePeriod[]).map((option) => (
                        <button
                            key={option}
                            type="button"
                            onClick={() => setPeriod(option)}
                            className={`px-4 py-2 rounded-full text-sm border ${period === option ? "bg-blue-600 text-white border-blue-600" : "bg-white text-slate-700 border-slate-300"}`}
                        >
                            {option}
                        </button>
                    ))}
                </div>
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                    <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-3 sm:p-4">
                        <p className="text-xs uppercase tracking-wide text-slate-500">{`Events (${period})`}</p>
                        <p className="text-2xl font-semibold text-slate-900">
                            {eventsByPeriod === undefined ? "—" : formatInt(eventsByPeriod)}
                        </p>
                    </div>
                    <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-3 sm:p-4">
                        <p className="text-xs uppercase tracking-wide text-slate-500">{`Open Seat Alerts (${period})`}</p>
                        <p className="text-2xl font-semibold text-slate-900">
                            {openSeatAlertsByPeriod === undefined ? "—" : formatInt(openSeatAlertsByPeriod)}
                        </p>
                    </div>
                    <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-3 sm:p-4">
                        <p className="text-xs uppercase tracking-wide text-slate-500">{`Active Sections (${period})`}</p>
                        <p className="text-2xl font-semibold text-slate-900">
                            {activeSectionsByPeriod === undefined ? "—" : formatInt(activeSectionsByPeriod)}
                        </p>
                    </div>
                    <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-3 sm:p-4">
                        <p className="text-xs uppercase tracking-wide text-slate-500">{`Active Departments (${period})`}</p>
                        <p className="text-2xl font-semibold text-slate-900">
                            {activeDepartmentsByPeriod === undefined ? "—" : formatInt(activeDepartmentsByPeriod)}
                        </p>
                    </div>
                </div>
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                    <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-3 sm:p-4">
                        <h2 className="text-lg font-semibold text-slate-900 mb-3">Most Active Courses ({period})</h2>
                        <div className="overflow-auto rounded-lg border border-slate-100">
                            <table className="w-full text-sm">
                                <thead>
                                <tr className="text-left text-[11px] uppercase tracking-wide text-slate-500 border-b border-slate-100 bg-slate-50">
                                    <th className="px-3 py-2 pr-2">Course</th>
                                    <th className="px-3 py-2 pr-2 text-right">Events</th>
                                    <th className="px-3 py-2 text-right">Seat Churn</th>
                                </tr>
                                </thead>
                                <tbody>
                                {topActiveCourses.map((row) => (
                                    <tr key={`${row.semester}-${row.period}-${row.department}-${row.course}`} className="border-b border-slate-50 odd:bg-white even:bg-slate-50/50 hover:bg-blue-50/40 transition-colors">
                                        <td className="px-3 py-2.5 pr-2 text-slate-700">
                                            <NavLink className="text-slate-800 hover:text-blue-700 no-underline hover:underline decoration-slate-300" to={`/history/${encodeURIComponent(courseCode(row.department, row.course))}`}>
                                                {courseCode(row.department, row.course)}
                                            </NavLink>
                                        </td>
                                        <td className="px-3 py-2.5 pr-2 text-slate-600 text-right tabular-nums">{formatInt(Number(row.events ?? 0))}</td>
                                        <td className="px-3 py-2.5 text-slate-600 text-right tabular-nums">{formatInt(Number(row.seat_churn ?? 0))}</td>
                                    </tr>
                                ))}
                                </tbody>
                            </table>
                        </div>
                    </div>
                    <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-3 sm:p-4">
                        <h2 className="text-lg font-semibold text-slate-900 mb-3">Fastest Filling Sections ({period})</h2>
                        <div className="overflow-auto rounded-lg border border-slate-100">
                            <table className="w-full text-sm">
                                <thead>
                                <tr className="text-left text-[11px] uppercase tracking-wide text-slate-500 border-b border-slate-100 bg-slate-50">
                                    <th className="px-3 py-2 pr-2">Section</th>
                                    <th className="px-3 py-2 pr-2 text-right">Seats Filled</th>
                                </tr>
                                </thead>
                                <tbody>
                                {fastestFillingSectionsInPeriod.map((row) => (
                                    <tr key={`fillsec-${row.semester}-${row.period}-${row.department}-${row.course}-${row.section}`} className="border-b border-slate-50 odd:bg-white even:bg-slate-50/50 hover:bg-blue-50/40 transition-colors">
                                        <td className="px-3 py-2.5 pr-2 text-slate-700">
                                            <NavLink className="text-slate-800 hover:text-blue-700 no-underline hover:underline decoration-slate-300" to={`/history/${encodeURIComponent(sectionCode(row.department, row.course, row.section))}`}>
                                                {sectionCode(row.department, row.course, row.section)}
                                            </NavLink>
                                        </td>
                                        <td className="px-3 py-2.5 pr-2 text-slate-600 text-right tabular-nums">{formatInt(parseNumber(row.seats_filled))}</td>
                                    </tr>
                                ))}
                                </tbody>
                            </table>
                        </div>
                    </div>
                    <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-3 sm:p-4">
                    <h2 className="text-lg font-semibold text-slate-900 mb-3">Quickest Filled Sections</h2>
                    <div className="overflow-auto rounded-lg border border-slate-100">
                        <table className="w-full text-sm">
                            <thead>
                            <tr className="text-left text-[11px] uppercase tracking-wide text-slate-500 border-b border-slate-100 bg-slate-50">
                                <th className="px-3 py-2 pr-2">Section</th>
                                <th className="px-3 py-2 pr-2 text-right">Time to 0 Seats</th>
                            </tr>
                            </thead>
                            <tbody>
                            {quickestFilledSectionsAll.map((row) => (
                                <tr key={`quicksec-${row.semester}-${row.department}-${row.course}-${row.section}`} className="border-b border-slate-50 odd:bg-white even:bg-slate-50/50 hover:bg-blue-50/40 transition-colors">
                                    <td className="px-3 py-2.5 pr-2 text-slate-700">
                                        <NavLink className="text-slate-800 hover:text-blue-700 no-underline hover:underline decoration-slate-300" to={`/history/${encodeURIComponent(sectionCode(row.department, row.course, row.section))}`}>
                                            {sectionCode(row.department, row.course, row.section)}
                                        </NavLink>
                                    </td>
                                    <td className="px-3 py-2.5 pr-2 text-slate-600 text-right tabular-nums">{formatMinutesHuman(parseNumber(row.quickest_minutes))}</td>
                                </tr>
                            ))}
                            </tbody>
                        </table>
                    </div>
                </div>
                </div>
            </section>
        </main>
    );
}
