import {useEffect, useState} from "react";
import {documentId, onSnapshot, query, where} from "firebase/firestore";
import type {CourseEvent} from "@/common/events";
import type {SemesterInfo} from "../../context/SemesterContext";

export type Section = {id: string; events: CourseEvent[]};
type Sections = Section[] | null | undefined;

export function sectionQuery(semester: SemesterInfo, course: string) {
    return query(semester.eventsCollection,
        where(documentId(), ">=", course + "-"), where(documentId(), "<", course + "."));
}

export function useSectionHistories(course: string, semester: SemesterInfo, waitForServer = false): Sections {
    const [sections, setSections] = useState<Sections>();
    useEffect(() => {
        return onSnapshot(sectionQuery(semester, course), {includeMetadataChanges: waitForServer}, snapshot => {
            if (waitForServer && snapshot.metadata.fromCache) return;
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
    }, [course, semester, waitForServer]);
    return sections;
}
