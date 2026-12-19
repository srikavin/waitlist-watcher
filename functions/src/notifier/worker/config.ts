import {region, serviceAccount, queues} from "../../common/delivery.json";

export {region, queues};
export const project = "waitlist-watcher";
export const serviceAccountEmail = `${serviceAccount}@${project}.iam.gserviceaccount.com`;
export const workerUrl = `https://${region}-${project}.cloudfunctions.net/deliveralert`;
