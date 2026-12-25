import axios from "axios";
import type {CheerioAPI} from "cheerio";
const {load} = require("cheerio/slim") as Pick<typeof import("cheerio"), "load">;

import type {CourseDataCourses, SectionMeeting} from "../common/events";
import type {FSCourseDataDocument} from "../common/firestore";
import {measure} from "../telemetry";
import {setTimeout as sleep} from "node:timers/promises";
import * as http from "http";
import * as https from "https";

const COURSE_LIST_URL = (semester: string, prefix: string) => `https://app.testudo.umd.edu/soc/${semester}/${prefix}`;
const SECTIONS_URL = (semester: string, prefix: string, courseList: string) => `https://app.testudo.umd.edu/soc/${semester}/sections?courseIds=${courseList}`;

const httpAgent = new http.Agent({keepAlive: true});
const httpsAgent = new https.Agent({keepAlive: true});

const axiosInstance = axios.create({
    httpAgent,
    httpsAgent,
    timeout: 30000,
});

const getCourseList = async (semester: string, prefix: string) => {
    const data = (await measure("testudo.fetch_courses", () => axiosInstance.get(COURSE_LIST_URL(semester, prefix)))).data;

    return measure("testudo.parse_courses", () => {
        const $ = load(data);
        return Object.fromEntries($(".course").toArray().map((element, i) => {
            const course = $(element);
            let courseTitle = course.find(".course-title").first();
            if (!courseTitle.length) {
                courseTitle = course.parent().find(".course-title").eq(i);
            }
            const description = course.find(".approved-course-texts-container").first();
            const individualInstruction = course.find(".individual-instruction-message").first();
            return [course.attr("id")!, {
                name: courseTitle.text() || "<unknown>",
                description: description.length
                    ? description.text().trim().replace(/\t/g, "").replace(/\n\s*\n/g, '\n')
                    : "<none>",
                ...(individualInstruction.length ? {individualInstructionMessage: individualInstruction.text()} : {})
            }];
        }));
    });
}

const parseNumber = (val: string) => {
    val = val.trim();

    const isNumber = /^\d+$/.test(val);

    if (!isNumber) {
        throw `'${val}' is not a valid number!`;
    }

    return Number(val);
}

const getMeetingTimes = (section: ReturnType<CheerioAPI>, $: CheerioAPI): SectionMeeting[] => {
    return section.find(".class-days-container > .row").toArray().map(element => {
        const meeting = $(element);
        const optionalText = (selector: string, key: string) => {
            const field = meeting.find(selector).first();
            return field.length ? {[key]: field.text()} : {};
        };
        return {
            ...optionalText(".section-days", "days"),
            ...optionalText(".class-start-time", "start"),
            ...optionalText(".class-end-time", "end"),
            location: {
                ...optionalText(".building-code", "buildingCode"),
                ...optionalText(".class-room", "classRoom"),
                ...optionalText(".section-text", "sectionText"),
                ...optionalText(".elms-class-message", "elmsClassMessage"),
            },
            ...optionalText(".class-type", "type")
        };
    });
}

const LISTING_TTL_MS = 60 * 60 * 1000;

export const scrapeDepartment = async (
    semester: string, prefix: string, previous?: Pick<FSCourseDataDocument, "latest" | "listingFetchedAt">
): Promise<{data: CourseDataCourses; listingFetchedAt: number | null}> => {
    const fetchedAt = previous?.listingFetchedAt;
    const now = Date.now();
    const cached = previous && typeof fetchedAt === "number" &&
        fetchedAt <= now && now - fetchedAt < LISTING_TTL_MS &&
        Object.keys(previous.latest).length > 0 &&
        Object.values(previous.latest).every(c => typeof c.name === "string" && typeof c.description === "string");
    const courseData = cached ? previous.latest : await getCourseList(semester, prefix);
    if (!Object.keys(courseData).length) return {data: {}, listingFetchedAt: null};

    const data = await fetchSections(semester, prefix, courseData);
    const complete = Object.keys(courseData).every(id => Object.prototype.hasOwnProperty.call(data, id));
    return {data, listingFetchedAt: complete ? (cached ? fetchedAt : now) : null};
};

async function fetchSections(semester: string, prefix: string,
                             courseData: Record<string, {name: string; description?: string; individualInstructionMessage?: string}>): Promise<CourseDataCourses> {
    const courseList = Object.keys(courseData).join(",");
    const data = (await measure("testudo.fetch_sections", () => axiosInstance.get(SECTIONS_URL(semester, prefix, courseList)))).data;

    return measure("testudo.parse_sections", () => {
        const $ = load(data);
        const courseSectionElements = $(".course-sections").toArray();
        const requestedCourseSectionElements = courseSectionElements.filter(element => {
            const courseId = $(element).attr("id");
            return courseId !== undefined && courseData[courseId] !== undefined;
        });
        if (requestedCourseSectionElements.length !== courseSectionElements.length) {
            console.warn("Ignoring unexpected course sections from Testudo", {
                requestedPrefix: prefix,
                expectedCourses: Object.keys(courseData).length,
                receivedCourses: courseSectionElements.length,
                ignoredCourses: courseSectionElements.length - requestedCourseSectionElements.length,
            });
        }
        if (Object.values(courseData).some(course => course.individualInstructionMessage === undefined) &&
            !requestedCourseSectionElements.some(element =>
                courseData[$(element).attr("id")!].individualInstructionMessage === undefined)) {
            return {};
        }
        const courses: CourseDataCourses = Object.fromEntries(Object.entries(courseData)
            .filter(([, course]) => course.individualInstructionMessage !== undefined)
            .map(([id, course]) => [id, {
                course: id,
                name: course.name,
                description: course.description ?? "<none>",
                individualInstructionMessage: course.individualInstructionMessage,
                sections: {}
            }]));
        for (const element of requestedCourseSectionElements) {
            const course = $(element);
            const courseId = course.attr("id")!;
            courses[courseId] = {
                course: courseId,
                name: courseData[courseId]?.name ?? "<unknown>",
                description: courseData[courseId]?.description ?? "<none>",
                ...(courseData[courseId]?.individualInstructionMessage !== undefined
                    ? {individualInstructionMessage: courseData[courseId].individualInstructionMessage} : {}),
                sections: Object.fromEntries(course.find(".section").toArray().map(element => {
                    const section = $(element);
                    // Testudo uses the same class for both counts and can omit either one.
                    let waitlist = 0;
                    let holdfile = 0;
                    section.find(".waitlist-count").each((index, element) => {
                        const count = $(element);
                        const label = count.prev(".seats-info-label").text().trim();
                        if (/^hold\s*file\b/i.test(label) || (!label && index === 1)) {
                            holdfile = parseNumber(count.text());
                        } else {
                            waitlist = parseNumber(count.text());
                        }
                    });
                    const sectionName = section.find(".section-id").first().text().trim();
                    return [sectionName, {
                        section: sectionName,
                        meetings: getMeetingTimes(section, $),
                        openSeats: parseNumber(section.find(".open-seats-count").first().text()),
                        totalSeats: parseNumber(section.find(".total-seats-count").first().text()),
                        instructor: section.find(".section-instructor").toArray().map(e => $(e).text()).sort().join(', '),
                        waitlist,
                        holdfile
                    }];
                }))
            };
        }
        return courses;
    });
}

export function staggerStarts<T>(tasks: (() => Promise<T>)[]) {
    let delay = 0;
    return Promise.allSettled(tasks.map(async (task, index) => {
        if (index > 0) {
            delay += 250 + Math.floor(Math.random() * 251);
            await sleep(delay);
        }
        return task();
    }));
}
