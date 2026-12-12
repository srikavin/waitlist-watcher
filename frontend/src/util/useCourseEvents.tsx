import {useEffect, useState} from "react";
import {doc, onSnapshot} from "firebase/firestore";
import type {CourseEvent} from "@/common/events";
import {useSemesterContext} from "@/frontend/src/context/SemesterContext";

export function useCourseEvents(name: string) {
    const {semester} = useSemesterContext();

    const [result, setResult] = useState<{key: string; events: CourseEvent[]}>({key: "", events: []});
    const key = `${semester.id}:${name}`;

    useEffect(() => {
        return onSnapshot(doc(semester.eventsCollection, name), (doc) => {
            const eventMap = doc.data()?.events ?? {};
            const events = Object.values(eventMap).sort((a, b) =>
                Date.parse(b.timestamp) - Date.parse(a.timestamp) || a.type.localeCompare(b.type));
            setResult({key, events});
        }, error => {
            console.error("Course events listener failed", error);
            setResult({key, events: []});
        });
    }, [name, semester, key]);

    return {events: result.key === key ? result.events : [], loading: result.key !== key};
}
