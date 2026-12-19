import type {CloudEvent} from "firebase-functions/v2";
import type {MessagePublishedData} from "firebase-functions/v2/pubsub";
import type {CourseEvent} from "../common/events";
import {rtdb} from "../common";
import {inBatches, publish, publishForUser} from "./publish";

type Subscribers = Record<string, Partial<Record<CourseEvent["type"], boolean>>>;
const defaults = {
    course_removed: true, course_added: true, course_name_changed: true, course_description_changed: true,
    meeting_times_changed: true, section_removed: true, section_added: true, instructor_changed: true
};

export async function sendNotifications(message: CloudEvent<MessagePublishedData>) {
    const {prefix, events, semester: batchSemester} = message.data.message.json.data as {
        prefix: string; events?: CourseEvent[]; semester?: string;
    };
    if (!events?.length) return;
    const semester = batchSemester ?? events[0].semester;
    if (!semester || !prefix) return;

    const cache = new Map<string, Promise<Subscribers>>();
    function subscribers(path: string) {
        if (!cache.has(path)) cache.set(path, rtdb.ref(path).get().then(snapshot => snapshot.val() ?? {}));
        return cache.get(path)!;
    }

    const recipients = new Map<string, CourseEvent[]>();
    await inBatches(events, async event => {
        const scopes = await Promise.all([
            subscribers(`everything_subscriptions/${semester}`),
            subscribers(`department_subscriptions/${semester}/${prefix}`),
            subscribers(`course_subscriptions/${semester}/${event.course}`),
            ...(event.section ? [subscribers(`section_subscriptions/${semester}/${event.course}/${event.section}`)] : [])
        ]);
        for (const uid of new Set(scopes.flatMap(scope => Object.keys(scope)))) {
            const preferences = Object.assign({}, defaults, ...scopes.map(scope => scope[uid]));
            if (preferences[event.type] !== true) continue;
            if (!recipients.has(uid)) recipients.set(uid, []);
            recipients.get(uid)!.push(event);
        }
    }, 50);

    const channels = (await rtdb.ref("discord_server_channels/" + prefix).get()).val() ?? {};
    const work: (() => Promise<void>)[] = [];
    for (const [uid, matches] of recipients) {
        matches.sort((a, b) => a.id.localeCompare(b.id));
        work.push(() => publishForUser(uid, matches));
    }
    for (const discord of Object.values<string>(channels)) work.push(() => publish(events, {discord}, {prefix}));
    await inBatches(work, start => start(), 6);
}
