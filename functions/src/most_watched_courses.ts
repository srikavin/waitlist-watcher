import {app} from "./common/app";
import {getDatabase} from "firebase-admin/database";
import {courseWatchers, isKnownSemester} from "./count_watchers";

const rtdb = getDatabase(app);

type MostWatchedCourse = {
    course: string;
    watchers: number;
};

type CachedResult = {
    expiresAt: number;
    courses: MostWatchedCourse[];
};

const cache = new Map<string, CachedResult>();
const CACHE_DURATION_MS = 60_000;
const MAX_RESULTS = 25;

export async function mostWatchedCourses(data: {semester?: unknown; groupBy?: unknown} | null) {
    const semester = data?.semester;
    if (!isKnownSemester(semester)) {
        return {success: false, error: "Invalid semester"};
    }

    const byCourse = data?.groupBy === "course";
    const cacheKey = `${semester}:${byCourse ? "course" : "section"}`;
    const cached = cache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
        return {success: true, courses: cached.courses};
    }

    const [sectionSnapshot, courseSnapshot] = await Promise.all([
        rtdb.ref(`section_subscriptions/${semester}`).get(),
        byCourse ? rtdb.ref(`course_subscriptions/${semester}`).get() : Promise.resolve(null),
    ]);
    const rows: MostWatchedCourse[] = [];
    if (courseSnapshot) {
        const codes = new Set<string>();
        const collect = (snapshot: typeof courseSnapshot) => { codes.add(snapshot.key!); };
        courseSnapshot.forEach(collect);
        sectionSnapshot.forEach(collect);
        for (const course of codes) {
            const users = courseWatchers(courseSnapshot.child(course), sectionSnapshot.child(course));
            rows.push({course, watchers: users.size});
        }
    } else {
        sectionSnapshot.forEach(course => {
            course.forEach(section => {
                rows.push({course: `${course.key}-${section.key}`, watchers: section.numChildren()});
            });
        });
    }

    const courses = rows
        .filter(({watchers}) => watchers > 0)
        .sort((a, b) => b.watchers - a.watchers || a.course.localeCompare(b.course))
        .slice(0, MAX_RESULTS);
    cache.set(cacheKey, {expiresAt: Date.now() + CACHE_DURATION_MS, courses});

    return {success: true, courses};
}
