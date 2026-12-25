import {measure} from "../telemetry";
import {eventsIngestTopic, fsdb, historical_bucket, snapshotsIngestTopic, updateTopic} from "../common";
import {CURRENT_SEMESTER_ID, SCRAPER_CONFIG, SEMESTER_DEFINITIONS} from "../common/config";

import type {Request} from "firebase-functions/v2/https";
import type {CourseEvent} from "../common/events";
import type {BulkWriter, CollectionReference} from "firebase-admin/firestore";
import {compare} from "fast-json-patch";
import {generateEvents} from "./generate_events";
import {scrapeDepartment, staggerStarts} from "./scraper";
import {FSCourseDataDocument, FSEventsDocument} from "../common/firestore";
import {getDatabase} from "firebase-admin/database";
import {app} from "../common/app";

const BUCKET_SNAPSHOT_PREFIX = (semester: string, department: string) => `${semester}/snapshots/${department}/`
const BUCKET_EVENTS_PREFIX = (semester: string, department: string) => `${semester}/events/${department}/`
const PREFIX_WEIGHTS: Record<string, number> = SCRAPER_CONFIG.prefix_weights ?? {};

const getPrefixWeight = (prefix: string): number => {
    const rawWeight = Number(PREFIX_WEIGHTS[prefix] ?? 1);
    return Math.max(1, Math.floor(Number.isFinite(rawWeight) ? rawWeight : 1));
};

const buildWeightedPrefixSchedule = (prefixes: string[], boosts: Record<string, number> = {}): string[] => {
    if (prefixes.length === 0) {
        return [];
    }

    const items = prefixes.map((prefix, index) => ({
        prefix,
        weight: getPrefixWeight(prefix) + (boosts[prefix] ?? 0),
        current: 0,
        index,
    }));

    const totalWeight = items.reduce((sum, item) => sum + item.weight, 0);
    const schedule: string[] = [];

    for (let i = 0; i < totalWeight; i++) {
        for (const item of items) {
            item.current += item.weight;
        }

        let best = items[0];
        for (const item of items) {
            if (item.current > best.current) {
                best = item;
                continue;
            }
            if (item.current === best.current && item.index < best.index) {
                best = item;
            }
        }

        schedule.push(best.prefix);
        best.current -= totalWeight;
    }

    return schedule;
};

const SEASONAL_TERM_CODES = ["05", "12"] as const;
export type ScrapeTier = "primary" | "seasonal";

const weightedPrefixesForSemester = (semester: string, boosts: Record<string, number> = {}): string[] => {
    const configuredPrefixes = SEMESTER_DEFINITIONS.find(({id}) => id === semester)?.prefixes;
    return buildWeightedPrefixSchedule(configuredPrefixes?.length ? configuredPrefixes : SCRAPER_CONFIG.prefixes, boosts);
};

async function watcherBoosts(semester: string): Promise<Record<string, number>> {
    const db = getDatabase(app);
    const [courses, sections, departments] = await Promise.all([
        db.ref(`course_subscriptions/${semester}`).get(),
        db.ref(`section_subscriptions/${semester}`).get(),
        db.ref(`department_subscriptions/${semester}`).get(),
    ]);
    const watchers = new Map<string, Set<string>>();
    const add = (department: string, subscribers: unknown) => {
        if (!department || !subscribers || typeof subscribers !== "object") return;
        const users = watchers.get(department) ?? new Set<string>();
        Object.keys(subscribers).forEach(user => users.add(user));
        watchers.set(department, users);
    };
    const prefix = (course: string) => course.toUpperCase().match(/^[A-Z]+/)?.[0] ?? "";
    for (const [course, subscribers] of Object.entries(courses.val() ?? {})) add(prefix(course), subscribers);
    for (const [course, courseSections] of Object.entries(sections.val() ?? {})) {
        if (!courseSections || typeof courseSections !== "object") continue;
        for (const subscribers of Object.values(courseSections)) add(prefix(course), subscribers);
    }
    for (const [department, subscribers] of Object.entries(departments.val() ?? {})) add(department.toUpperCase(), subscribers);
    const ranked = Array.from(watchers.entries()).filter(([, users]) => users.size > 0)
        .sort((a, b) => b[1].size - a[1].size || a[0].localeCompare(b[0]));
    return Object.fromEntries(ranked.map(([department], index) => [department, index < 6 ? 3 : index < 11 ? 2 : index < 25 ? 1 : 0]));
}

type Schedule = {semester: string; prefixes: string[]};

async function loadSchedule(semester: string): Promise<Schedule> {
    const boosts = await watcherBoosts(semester).catch(error => {
        console.error("Could not load watcher weights; using activity weights", semester, error);
        return {};
    });
    return {semester, prefixes: weightedPrefixesForSemester(semester, boosts)};
}

function usableSchedules(schedules: Schedule[] | undefined, semesters: string[]): schedules is Schedule[] {
    return Array.isArray(schedules) && schedules.length === semesters.length &&
        schedules.every(({semester, prefixes}, i) =>
            semester === semesters[i] && Array.isArray(prefixes) && prefixes.length > 0);
}

const latestSemesterForTermCode = (termCode: string): string | undefined => {
    const semesters = SEMESTER_DEFINITIONS
        .filter(({id}) => id.endsWith(termCode))
        .map(({id}) => id)
        .sort();
    return semesters[semesters.length - 1];
};

const getScrapeSemesters = (tier: ScrapeTier): string[] => {
    if (tier === "primary") {
        return [CURRENT_SEMESTER_ID];
    }

    return SEASONAL_TERM_CODES
        .map(latestSemesterForTermCode)
        .filter((semester): semester is string => semester !== undefined);
};

const stringifyEventValue = (event: any, key: "old" | "new") => {
    if (!(key in event)) {
        return null;
    }
    const value = event[key];
    if (value === undefined || value === null) {
        return null;
    }
    return String(value);
}

const runScraper = async (semester: string, prefix: string, publishedAt: string, eventId: string, writer: BulkWriter) => {
    const semester_code = semester === "202208" ? "" : semester;

    const events_collection = fsdb.collection("events" + semester_code) as CollectionReference<FSEventsDocument>;
    const docRef = (fsdb.collection("course_data" + semester_code) as CollectionReference<FSCourseDataDocument>).doc(prefix)
    const currentDoc = await measure("firestore.read_course_state", () => docRef.get());

    const previous = currentDoc.data();
    const latest = previous?.latest ?? {};

    if (previous?.lastRun === publishedAt) {
        console.log("Skipping ", semester, prefix, " since lastRun is same as trigger timestamp: ", publishedAt);
        return;
    }

    const {data, listingFetchedAt} = await scrapeDepartment(semester, prefix, previous);
    const timestamp = new Date().toISOString();

    if (Object.entries(data).length === 0) {
        console.warn("Scraping", semester, prefix, "had 0 courses. Ignoring results.");
        if (previous?.listingFetchedAt != null) {
            await docRef.update({listingFetchedAt: null});
        }
        return;
    }

    const diff = await measure("scraper.diff", () => compare(latest, data, true));

    console.log("Scraped ", semester, prefix, " and found ", Object.entries(data).length, " courses with ", diff.length, " changes");

    if (diff.length === 0) {
        if (currentDoc.exists) {
            await measure("firestore.mark_checked", () => docRef.update({
                lastRun: publishedAt,
                listingFetchedAt
            }));
        }
        return;
    }

    const events = await measure("scraper.generate_events", () => generateEvents(latest, data, timestamp, semester));

    await measure("gcs.save_snapshot", () => historical_bucket.file(BUCKET_SNAPSHOT_PREFIX(semester, prefix) + timestamp + '.json').save(JSON.stringify(data), {
        contentType: "application/json",
        resumable: false,
        gzip: true
    }));
    await measure("gcs.save_events", () => historical_bucket.file(BUCKET_EVENTS_PREFIX(semester, prefix) + timestamp + '.json').save(JSON.stringify(events), {
        contentType: "application/json",
        resumable: false,
        gzip: true
    }));

    const updates = new Map<string, FSEventsDocument["events"]>();
    const addEvent = (document: string, event: CourseEvent) => {
        let grouped = updates.get(document);
        if (!grouped) {
            grouped = {};
            updates.set(document, grouped);
        }
        grouped[event.id] = event;
    };

    for (const event of events) {
        if (!event.course) {
            console.log("Skipped over event", event);
            continue;
        }
        if (event.type === "section_added" || event.type === "section_removed") {
            addEvent(event.course, event);
        }
        addEvent(event.course + (event.section ? "-" + event.section : ""), event);
    }

    await measure("firestore.write_events", async () => {
        const results = Promise.allSettled([...updates].map(([document, grouped]) =>
            writer.set(events_collection.doc(document), {events: grouped}, {merge: true})));
        void writer.flush();
        for (const result of await results) {
            if (result.status === "rejected") throw result.reason;
        }
    }, {count: updates.size, events: events.length});

    await measure("firestore.write_course_state", () => docRef.set({
        latest: data,
        listingFetchedAt,
        timestamp: timestamp,
        lastRun: publishedAt,
        updateCount: (previous?.updateCount ?? 0) + 1,
        version: 2
    }));

    const snapshotPublishes: (() => Promise<string>)[] = [];
    for (const courseCode of Object.keys(data)) {
        const course = data[courseCode];
        if (!course || !course.sections) {
            continue;
        }

        for (const sectionCode of Object.keys(course.sections)) {
            const section = course.sections[sectionCode];
            if (!section) {
                continue;
            }

            snapshotPublishes.push(() => snapshotsIngestTopic.publishMessage({
                data: Buffer.from(JSON.stringify({
                    snapshot_id: `${semester}:${prefix}:${timestamp}:${courseCode}:${sectionCode}`,
                    timestamp: timestamp,
                    semester: Number(semester),
                    department: prefix,
                    course: courseCode,
                    course_name: course.name || null,
                    course_description: course.description || null,
                    section: sectionCode,
                    instructor: section.instructor || null,
                    open_seats: section.openSeats ?? null,
                    total_seats: section.totalSeats ?? null,
                    waitlist: section.waitlist ?? null,
                    holdfile: section.holdfile ?? null,
                    meetings_json: JSON.stringify(section.meetings || []),
                    scrape_event_id: eventId,
                    scrape_published_at: publishedAt,
                }))
            }));
        }
    }
    if (snapshotPublishes.length > 0) {
        try {
            await measure("pubsub.publish_snapshots", () => Promise.all(snapshotPublishes.map(publish => publish())), {count: snapshotPublishes.length});
        } catch (e) {
            console.error("Failed publishing snapshot ingest for", prefix, e);
        }
    }

    const ingestPublishes: (() => Promise<string>)[] = [];
    for (const event of events) {
        if (!event.id || !event.type || !event.course) {
            continue;
        }

        ingestPublishes.push(() => eventsIngestTopic.publishMessage({
            data: Buffer.from(JSON.stringify({
                event_id: event.id,
                timestamp: event.timestamp,
                type: event.type,
                course: event.course,
                department: prefix,
                title: event.title,
                section: event.section || null,
                semester: Number(event.semester),
                old_value: stringifyEventValue(event, "old"),
                new_value: stringifyEventValue(event, "new"),
                scrape_event_id: eventId,
                scrape_published_at: publishedAt
            }))
        }));
    }
    if (ingestPublishes.length > 0) {
        try {
            await measure("pubsub.publish_events", () => Promise.all(ingestPublishes.map(publish => publish())), {count: ingestPublishes.length});
        } catch (e) {
            console.error("Failed publishing ingest events for", prefix, e);
        }
    }

    console.log("Published notification topic after scraping ", prefix)

    const messageBuffer = Buffer.from(JSON.stringify({
        data: {
            prefix: prefix,
            events: events,
            semester: semester,
            timestamp: timestamp,
            id: eventId
        }
    }), 'utf8');
    await measure("pubsub.publish_notifications", () => updateTopic.publishMessage({data: messageBuffer}));
}


export const scraperLauncher = async (request: Request, forcedTier?: ScrapeTier) => {
    if (request.method !== "POST") {
        return {status: 405, body: "Use POST"};
    }
    const scheduledAt = request.get("X-CloudScheduler-ScheduleTime");
    const jobName = request.get("X-CloudScheduler-JobName");
    if (!scheduledAt || !Number.isFinite(Date.parse(scheduledAt)) || !jobName) {
        return {status: 400, body: "Missing or invalid Scheduler headers"};
    }
    const publishedAt = new Date(Date.parse(scheduledAt)).toISOString();
    const eventId = `${jobName}:${publishedAt}`;
    const requestedTier = forcedTier ?? request.get("X-Waitlist-Scrape-Tier") ?? "primary";
    if (requestedTier !== "primary" && requestedTier !== "seasonal") {
        return {status: 400, body: "Invalid scrape tier"};
    }
    const tier: ScrapeTier = requestedTier;
    const scrapeSemesters = getScrapeSemesters(tier);
    console.log("Scraper triggered", {eventId, scheduledAt: publishedAt, tier, scrapeSemesters});
    if (scrapeSemesters.length === 0) {
        return {status: 200, body: {skipped: "No semesters available for scrape tier"}};
    }
    const triggerStateId = tier === "primary" ? "state" : "seasonal-state";
    const triggerDataRef = fsdb.collection("trigger_data").doc(triggerStateId);
    const claimBatch = (fresh?: Schedule[]) => fsdb.runTransaction(async transaction => {
        const snapshot = await transaction.get(triggerDataRef);
        const state = snapshot.exists ? snapshot.data()! : {};
        if (Date.parse(state.lastScheduledTime) >= Date.parse(publishedAt)) {
            return null;
        }
        const resume = state.prefixIndex > 0 && usableSchedules(state.schedules, scrapeSemesters);
        const schedules: Schedule[] | undefined = resume ? state.schedules : fresh;
        if (!schedules) return "refresh" as const;

        const length = Math.max(...schedules.map(({prefixes}) => prefixes.length));
        const index = resume ? Number(state.prefixIndex) % length : 0;
        const count = Math.min(SCRAPER_CONFIG.batch_size, length - index);
        transaction.set(triggerDataRef, {
            ...state,
            prefixIndex: (index + count) % length,
            schedules,
            lastScheduledTime: publishedAt,
        });
        return {index, schedules, count};
    });

    let claim = await measure("firestore.claim_batch", () => claimBatch());
    while (claim === "refresh") {
        const schedules = await Promise.all(scrapeSemesters.map(loadSchedule));
        if (!usableSchedules(schedules, scrapeSemesters)) {
            return {status: 503, body: "No prefixes configured"};
        }
        claim = await claimBatch(schedules);
    }
    if (claim === null) {
        return {status: 200, body: {skipped: "Already claimed scheduled run"}};
    }
    console.log("Scraping batch of size", claim.count, "at index", claim.index);

    const batch: {semester: string; prefix: string}[] = [];
    for (const {semester, prefixes} of claim.schedules) {
        for (let i = 0; i < claim.count; ++i) {
            const prefix = prefixes[(claim.index + i) % prefixes.length];
            batch.push({semester, prefix});
        }
    }

    console.log("Waiting for scraper completion");
    const writer = fsdb.bulkWriter({throttling: {initialOpsPerSecond: 100, maxOpsPerSecond: 100}});
    let results: PromiseSettledResult<void>[];
    try {
        const tasks = batch.map(({semester, prefix}) => () => {
            console.log("Started scraper for ", prefix);
            return measure("scraper.department", () => runScraper(semester, prefix, publishedAt, eventId, writer), {semester, department: prefix});
        });
        results = await staggerStarts(tasks);
    } finally {
        await writer.close();
    }
    let failed = 0;
    results.forEach((result, index) => {
        if (result.status === "rejected") {
            failed++;
            const {semester, prefix} = batch[index];
            console.error("Scraper failed for", semester, prefix, result.reason);
        }
    });
    const summary = {succeeded: results.length - failed, failed};
    console.log("Scrapers finished", summary);
    return {status: failed > 0 ? 500 : 200, body: summary};
}
