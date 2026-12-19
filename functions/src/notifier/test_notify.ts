import {randomUUID} from "node:crypto";
import {publishForUser} from "./publish";
import {CURRENT_SEMESTER_ID} from "../common/config";
import {CallableContext} from "firebase-functions/v1/https";

export async function testNotify(data: any, context: CallableContext) {
    const uid = context.auth?.uid;

    if (!uid) {
        return {success: false, error: "invalid userid"};
    }

    await publishForUser(uid, [{
        type: "test_notification",
        id: randomUUID(),
        timestamp: new Date().toISOString(),
        title: "This is what an event looks like",
        semester: CURRENT_SEMESTER_ID,
        course: "TEST",
        section: "101",
        new: "New Value",
        old: "Old Value",
    }]);

    return {success: true};
}
