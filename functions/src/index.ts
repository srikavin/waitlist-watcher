import * as functions from "firebase-functions/v1";
import {onMessagePublished} from "firebase-functions/v2/pubsub";
import {onRequest} from "firebase-functions/v2/https";
import * as delivery from "./notifier/worker/config";
import {SEMESTER_DEFINITIONS} from "./common/config";

const dynamicExports = exports as Record<string, unknown>;

for (const semester of SEMESTER_DEFINITIONS) {
    const eventsCollection = `events${semester.suffix}/{course_name}`;

    dynamicExports[`onCourseAddition_${semester.id}`] =
        functions
            .region('us-east4')
            .runWith({memory: "256MB"})
            .firestore.document(eventsCollection).onCreate(async (snapshot, context) => {
                const {onNewCourse} = await import("./course_listing");
                return onNewCourse(semester.id)(snapshot, context);
            });

    dynamicExports[`onCourseRemove_${semester.id}`] =
        functions
            .region('us-east4')
            .runWith({memory: "256MB"})
            .firestore.document(eventsCollection).onDelete(async (snapshot, context) => {
                const {onRemoveCourse} = await import("./course_listing");
                return onRemoveCourse(semester.id)(snapshot, context);
            });
}

export const notifierfunction = onMessagePublished({
    topic: "prefix-update",
    memory: "256MiB",
    cpu: 'gcf_gen1',
    retry: true,
    timeoutSeconds: 300,
    region: "us-east1"
}, async event => {
    const {sendNotifications} = await import("./notifier/notifier");
    return sendNotifications(event);
});

export const scraperhttp = onRequest({
    invoker: "scraper-scheduler@waitlist-watcher.iam.gserviceaccount.com",
    memory: "512MiB",
    cpu: 'gcf_gen1',
    secrets: ["DISCORD_CLIENT_SECRET", "VAPID_PRIV_KEY"],
    region: "us-east1",
    maxInstances: 1,
    concurrency: 1,
    timeoutSeconds: 5 * 60
}, async (request, response) => {
    try {
        const {withScraperTelemetry} = await import("./telemetry");
        const result = await withScraperTelemetry(request, async () => {
            const {scraperLauncher} = await import("./scraper");
            return scraperLauncher(request, "primary");
        });
        if (result.status === 405) response.set("Allow", "POST");
        response.status(result.status).send(result.body);
    } catch (error) {
        console.error("Scraper batch failed", error);
        response.status(500).send("Scraper batch failed");
    }
});

export const scraperseasonal = onRequest({
    invoker: "scraper-scheduler@waitlist-watcher.iam.gserviceaccount.com",
    memory: "512MiB",
    cpu: 'gcf_gen1',
    secrets: ["DISCORD_CLIENT_SECRET", "VAPID_PRIV_KEY"],
    region: "us-east1",
    maxInstances: 1,
    concurrency: 1,
    timeoutSeconds: 5 * 60
}, async (request, response) => {
    try {
        const {withScraperTelemetry} = await import("./telemetry");
        const result = await withScraperTelemetry(request, async () => {
            const {scraperLauncher} = await import("./scraper");
            return scraperLauncher(request, "seasonal");
        });
        if (result.status === 405) response.set("Allow", "POST");
        response.status(result.status).send(result.body);
    } catch (error) {
        console.error("Scraper batch failed", error);
        response.status(500).send("Scraper batch failed");
    }
});

export const live_event_stream = onMessagePublished({
    topic: "events-ingest",
    memory: "256MiB",
    cpu: "gcf_gen1",
    region: "us-east1",
    maxInstances: 1,
}, async event => {
    const {streamEventsToLiveRtdb} = await import("./live_event_stream");
    return streamEventsToLiveRtdb(event);
});

export const test_notification =
    functions
        .region('us-east4')
        .runWith({
            invoker: "public",
            memory: "256MB",
            timeoutSeconds: 30,
        })
        .https.onCall(async (data, context) => {
            const {testNotify} = await import("./notifier/test_notify");
            return testNotify(data, context);
        });


export const email_unsubscribe =
    functions
        .region('us-east4')
        .runWith({
            invoker: "public",
            memory: "128MB",
            timeoutSeconds: 30,
            maxInstances: 2
        })
        .https.onRequest(async (request, response) => {
            const {emailUnsubscribe} = await import("./email_unsubscribe");
            return emailUnsubscribe(request, response);
        });

export const count_watchers =
    functions
        .region('us-east4')
        .runWith({
            invoker: "public",
            memory: "128MB",
            timeoutSeconds: 30,
            maxInstances: 2
        })
        .https.onCall(async data => {
            const {countWatchers} = await import("./count_watchers");
            return countWatchers(data);
        });

export const most_watched_courses =
    functions
        .region('us-east4')
        .runWith({
            invoker: "public",
            memory: "256MB",
            timeoutSeconds: 30,
            maxInstances: 2,
        })
        .https.onCall(async data => {
            const {mostWatchedCourses} = await import("./most_watched_courses");
            return mostWatchedCourses(data);
        });

export const deliveralert = onRequest({
    invoker: delivery.serviceAccountEmail,
    region: delivery.region,
    cpu: "gcf_gen1",
    memory: "256MiB",
    timeoutSeconds: 45,
    secrets: ["VAPID_PRIV_KEY", "EMAIL_SECRET", "DISCORD_CLIENT_SECRET"]
}, async (req, res) => {
    const {deliver} = await import("./notifier/worker/deliver");
    res.sendStatus(await deliver(req.body) ? 204 : 500);
});

export const expireNotifications = functions.region("us-central1").pubsub.schedule("every 24 hours").onRun(async () => {
    const {cleanup} = await import("./notifier/inbox");
    await cleanup();
});

export const deleteNotifications = functions.region("us-central1").auth.user().onDelete(async user => {
    const {notifications} = await import("./notifier/inbox");
    await notifications.ref().update(Object.fromEntries(
        ["inbox", "cleared", "attempts", "health"].map(root => [root + "/" + user.uid, null])
    ));
});
