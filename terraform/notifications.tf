resource "google_firebase_database_instance" "notifications" {
  provider    = google-beta
  project     = var.project
  region      = "us-central1"
  instance_id = "${var.project}-notifications"
  type        = "USER_DATABASE"

  depends_on = [google_project_service.enabled_apis]
}

resource "google_service_account" "notification_tasks" {
  account_id   = local.delivery.serviceAccount
  display_name = "Invoke notification delivery worker"
}

locals {
  notification_publishers = {
    notifier = "${data.google_project.current.number}-compute@developer.gserviceaccount.com"
    test     = "${var.project}@appspot.gserviceaccount.com"
  }

  delivery = jsondecode(file("${path.module}/../common/delivery.json"))
  delivery_queues = merge(flatten([
    for queue in local.delivery.queues : [
      for name in [queue.live, queue.bulk] : {
        for i in range(queue.shards) : "${name}-${i}" => queue.rate
      }
    ]
  ])...)
}

resource "google_service_account_iam_member" "notification_signer" {
  for_each           = local.notification_publishers
  service_account_id = google_service_account.notification_tasks.name
  role               = "roles/iam.serviceAccountUser"
  member             = "serviceAccount:${each.value}"
}

resource "google_cloud_tasks_queue" "delivery" {
  for_each = local.delivery_queues
  name     = each.key
  location = local.delivery.region

  rate_limits {
    max_concurrent_dispatches = 1
    max_dispatches_per_second = each.value
  }

  retry_config {
    max_attempts       = 10
    max_retry_duration = "0s"
    min_backoff        = "15s"
    max_backoff        = "300s"
    max_doublings      = 4
  }

  depends_on = [google_project_service.enabled_apis]
}

resource "google_cloud_tasks_queue_iam_member" "delivery_publisher" {
  for_each = {
    for pair in setproduct(keys(local.delivery_queues), keys(local.notification_publishers)) :
    join("-", pair) => pair
  }
  name     = google_cloud_tasks_queue.delivery[each.value[0]].name
  location = local.delivery.region
  role     = "roles/cloudtasks.enqueuer"
  member   = "serviceAccount:${local.notification_publishers[each.value[1]]}"
}
