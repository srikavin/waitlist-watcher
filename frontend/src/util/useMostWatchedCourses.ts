import {useEffect, useState} from "react";
import {mostWatchedCoursesFunction} from "@/frontend/src/firebase";

export type MostWatchedCourse = {
    course: string;
    watchers: number;
};

type MostWatchedCoursesResponse = {
    success: boolean;
    courses?: MostWatchedCourse[];
};

export function useMostWatchedCourses(semester: string, groupBy: "course" | "section" = "section") {
    const [result, setResult] = useState<{key: string; courses: MostWatchedCourse[]}>();
    const key = `${semester}:${groupBy}`;

    useEffect(() => {
        let cancelled = false;
        void mostWatchedCoursesFunction({semester, groupBy})
            .then((result) => {
                const data = result.data as MostWatchedCoursesResponse;
                if (!cancelled) {
                    setResult({key, courses: data.success ? data.courses ?? [] : []});
                }
            })
            .catch(() => {
                if (!cancelled) setResult({key, courses: []});
            });

        return () => {
            cancelled = true;
        };
    }, [semester, groupBy, key]);

    return {courses: result?.key === key ? result.courses : EMPTY_COURSES, loading: result?.key !== key};
}

const EMPTY_COURSES: MostWatchedCourse[] = [];
