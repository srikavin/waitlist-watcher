# Scheduled Query Management

Scheduled queries are versioned in this folder as SQL files and deployed by Terraform.

- Edit SQL in this directory.
- `terraform/main.tf` auto-discovers all `*.sql` files in this folder.
- Apply Terraform to roll out query changes.
- Schedules are configured in Terraform per query key.

Current queries:
- `export_stats_events_bundle.sql`: single dedup scan of `events` that materializes + exports:
  - overview
  - top courses
  - fastest filling sections
  - quickest filled sections
- `export_stats_snapshots_bundle.sql`: one scan of the semester's snapshots, keeping the latest observation per section per UTC hour for:
  - most waitlisted courses
  - most waitlisted sections
  - registration replay at `stats/replay/<semester>/replay-000000000000.json.gz`

The replay is one gzip-compressed JSON row with a `replay` array. Each section's
`updates` string contains semicolon-separated records of
`unix_hour,open_seats,total_seats,waitlist,holdfile`. Only the initial state and
subsequent changes are included. Both rankings use the last observation per section.

Output caps:
- Overview: max 24 semesters.
- Fastest filling sections: top 200 sections per semester/period.
- Quickest filled sections: top 200 sections per semester.
- Top courses: top 120 courses per semester/period.
- Most waitlisted courses: top 120 courses per semester.
- Most waitlisted sections: top 20,000 sections per semester.

Schedules:
- Both bundles run every 30 minutes during the configured weekday window for the current semester.
- Other semesters refresh weekly on Sunday at 08:00 UTC.
