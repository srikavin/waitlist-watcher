provider "google" {
  project = var.project
  region  = var.region
}

provider "google-beta" {
  project = var.project
  region  = var.region
}

resource "google_project_service" "enabled_apis" {
  for_each = toset([
    "appengine.googleapis.com",
    "bigquery.googleapis.com",
    "bigquerydatatransfer.googleapis.com",
    "firestore.googleapis.com",
    "firebase.googleapis.com",
    "firebasedatabase.googleapis.com",
    "pubsub.googleapis.com",
    "storage.googleapis.com",
    "cloudscheduler.googleapis.com",
    "cloudtasks.googleapis.com",
    "run.googleapis.com",
    "cloudtrace.googleapis.com",
    "telemetry.googleapis.com",
  ])

  project = var.project
  service = each.key

  disable_on_destroy = false
}

resource "google_app_engine_application" "app" {
  project       = var.project
  location_id   = var.region
  database_type = "CLOUD_FIRESTORE"

  depends_on = [google_project_service.enabled_apis]
}

resource "google_service_account" "scraper_scheduler" {
  account_id   = "scraper-scheduler"
  display_name = "Scraper Scheduler"
}

data "google_project" "current" {
  project_id = var.project
}

locals {
  scraper_http_host          = "scraperhttp-${data.google_project.current.number}.us-east1.run.app"
  scraper_http_uri           = "https://${local.scraper_http_host}"
  seasonal_scraper_http_host = "scraperseasonal-${data.google_project.current.number}.us-east1.run.app"
  seasonal_scraper_http_uri  = "https://${local.seasonal_scraper_http_host}"
}

resource "google_pubsub_topic" "prefix-update-topic" {
  name = "prefix-update"
}

moved {
  from = google_cloud_scheduler_job.job
  to   = google_cloud_scheduler_job.job["job"]
}

resource "google_cloud_scheduler_job" "job" {
  for_each = {
    job     = "*/2 7-10,17-22 * * 1-5"
    peak    = "* 11-16 * * 1-5"
    weekend = "*/5 7-22 * * 0,6"
    late    = "*/5 0,23 * * *"
    morning = "35,40,45,50,55 6 * * *"
  }

  name     = "scraper-launcher-${each.key}"
  schedule = each.value

  attempt_deadline = "320s"
  time_zone        = "America/New_York"

  retry_config {
    retry_count        = 0
    max_retry_duration = "0s"
  }

  http_target {
    uri         = local.scraper_http_uri
    http_method = "POST"

    oidc_token {
      service_account_email = google_service_account.scraper_scheduler.email
      audience              = local.scraper_http_uri
    }
  }
}

resource "google_cloud_scheduler_job" "seasonal_scraper" {
  name     = "scraper-launcher-seasonal"
  schedule = "0 * * * *"

  attempt_deadline = "320s"
  time_zone        = "Etc/UTC"

  retry_config {
    retry_count        = 0
    max_retry_duration = "0s"
  }

  http_target {
    uri         = local.seasonal_scraper_http_uri
    http_method = "POST"

    oidc_token {
      service_account_email = google_service_account.scraper_scheduler.email
      audience              = local.seasonal_scraper_http_uri
    }
  }
}

resource "google_cloud_tasks_queue" "advanced_configuration" {
  count = 10

  name     = "discord-webhook-queue-shard-${count.index}"
  location = var.region

  rate_limits {
    max_concurrent_dispatches = 1
    max_dispatches_per_second = 0.2
  }

  retry_config {
    max_attempts       = 3
    max_retry_duration = "1000s"
    max_backoff        = "3600s"
    min_backoff        = "15s"
    max_doublings      = 16
  }

  stackdriver_logging_config {
    sampling_ratio = 0.1
  }
}

resource "google_cloud_tasks_queue" "webhook-queue" {
  count = 5

  name     = "webhook-queue-shard-${count.index}"
  location = var.region

  rate_limits {
    max_concurrent_dispatches = 2
    max_dispatches_per_second = 0.5
  }

  retry_config {
    max_attempts       = 2
    max_retry_duration = "1000s"
    max_backoff        = "3600s"
    min_backoff        = "30s"
    max_doublings      = 16
  }

  stackdriver_logging_config {
    sampling_ratio = 0.1
  }
}

resource "google_project_iam_member" "scraper_trace_writer" {
  project = var.project
  role    = "roles/telemetry.tracesWriter"
  member  = "serviceAccount:${data.google_project.current.number}-compute@developer.gserviceaccount.com"
}
