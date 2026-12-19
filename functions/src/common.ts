import {app} from "./common/app";
import {getDatabase} from "firebase-admin/database";
import {getFirestore} from "firebase-admin/firestore";
import {CloudTasksClient} from "@google-cloud/tasks";
import {Storage} from "@google-cloud/storage";
import {PubSub} from "@google-cloud/pubsub";

export const rtdb = getDatabase(app);
export const fsdb = getFirestore(app);
fsdb.settings({ignoreUndefinedProperties: true});
export const tasksClient = new CloudTasksClient();
export const pubsub = new PubSub({projectId: "waitlist-watcher"});
export const storage = new Storage({retryOptions: {autoRetry: true}});

export const updateTopic = pubsub.topic("prefix-update");
export const eventsIngestTopic = pubsub.topic("events-ingest");
export const snapshotsIngestTopic = pubsub.topic("snapshots-ingest");
export const historical_bucket = storage.bucket('waitlist-watcher-historical-data')
