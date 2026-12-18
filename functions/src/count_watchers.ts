import {DataSnapshot, getDatabase} from "firebase-admin/database";
import {app} from "./common/app";
import {SEMESTER_DEFINITIONS} from "./common/config";

const rtdb = getDatabase(app);

export function isKnownSemester(value: unknown): value is string {
    return SEMESTER_DEFINITIONS.some(({id}) => id === value);
}

export function courseWatchers(direct: DataSnapshot, sections: DataSnapshot): Set<string> {
    const users = new Set<string>();
    const collect = (user: DataSnapshot) => { users.add(user.key!); };
    direct.forEach(collect);
    sections.forEach(section => { section.forEach(collect); });
    return users;
}

function isCode(value: unknown): value is string {
    return typeof value === "string" && /^[a-z0-9]+$/i.test(value);
}

export async function countWatchers(data: {semester?: unknown; course?: unknown; section?: unknown} | null) {
    const {semester, course, section} = data ?? {};
    if (!isKnownSemester(semester) || !isCode(course) || (section != null && section !== "" && !isCode(section))) {
        return {success: false, error: "Invalid semester, course or section"};
    }

    const sections = rtdb.ref(`section_subscriptions/${semester}/${course}`);
    if (section) {
        return {success: true, count: (await sections.child(section).get()).numChildren()};
    }

    const [direct, bySection] = await Promise.all([
        rtdb.ref(`course_subscriptions/${semester}/${course}`).get(),
        sections.get(),
    ]);
    const sectionCounts: Record<string, number> = {};
    bySection.forEach(snapshot => {
        sectionCounts[snapshot.key!] = snapshot.numChildren();
    });
    return {success: true, count: courseWatchers(direct, bySection).size, sectionCounts};
}
