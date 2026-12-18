DECLARE target_semester STRING DEFAULT '${semester}';

CREATE TEMP TABLE hourly_sections AS
SELECT
  department, course, section,
  DIV(UNIX_SECONDS(timestamp), 3600) AS snapshot_hour,
  open_seats, total_seats, waitlist, holdfile
FROM `${project}.${dataset}.${snapshots_table}`
WHERE semester = CAST(target_semester AS INT64)
  AND department IS NOT NULL AND course IS NOT NULL AND section IS NOT NULL
QUALIFY ROW_NUMBER() OVER (
  PARTITION BY department, course, section, DIV(UNIX_SECONDS(timestamp), 3600)
  ORDER BY timestamp DESC, scrape_published_at DESC
) = 1;

CREATE TEMP TABLE latest_sections AS
SELECT * FROM hourly_sections
QUALIFY ROW_NUMBER() OVER (
  PARTITION BY department, course, section ORDER BY snapshot_hour DESC
) = 1;

CREATE TEMP TABLE stats_most_waitlisted_courses AS
SELECT
  target_semester AS semester,
  department,
  course,
  SUM(IFNULL(waitlist, 0)) AS total_waitlist,
  COUNT(*) AS sections,
  MAX(IFNULL(waitlist, 0)) AS max_section_waitlist
FROM latest_sections
GROUP BY department, course
ORDER BY total_waitlist DESC, max_section_waitlist DESC, department, course
LIMIT 120;

CREATE TEMP TABLE stats_most_waitlisted_sections AS
SELECT
  target_semester AS semester,
  department,
  course,
  section,
  IFNULL(waitlist, 0) AS waitlist,
  IFNULL(open_seats, 0) AS open_seats,
  IFNULL(total_seats, 0) AS total_seats,
  IFNULL(holdfile, 0) AS holdfile,
  SAFE_DIVIDE(IFNULL(waitlist, 0), NULLIF(IFNULL(total_seats, 0), 0)) AS waitlist_ratio
FROM latest_sections
ORDER BY IFNULL(waitlist, 0) DESC, IFNULL(total_seats, 0) DESC, department, course, section
LIMIT 20000;

EXPORT DATA OPTIONS (
  uri = 'gs://${output_bucket}/stats/most_waitlisted_courses/${semester}/most-waitlisted-courses-*.json',
  format = 'JSON',
  overwrite = true
) AS
SELECT * FROM stats_most_waitlisted_courses;

EXPORT DATA OPTIONS (
  uri = 'gs://${output_bucket}/stats/most_waitlisted_sections/${semester}/most-waitlisted-sections-*.json',
  format = 'JSON',
  overwrite = true
) AS
SELECT * FROM stats_most_waitlisted_sections;

-- One row keeps each semester in one object. Only emit the first state and changes.
EXPORT DATA OPTIONS (
  uri = 'gs://${output_bucket}/stats/replay/${semester}/replay-*.json.gz',
  format = 'JSON',
  compression = 'GZIP',
  overwrite = true
) AS
WITH states AS (
  SELECT department, course, section, snapshot_hour,
    FORMAT('%d,%d,%d,%d', IFNULL(open_seats, 0), IFNULL(total_seats, 0),
           IFNULL(waitlist, 0), IFNULL(holdfile, 0)) AS counts
  FROM hourly_sections
  WHERE snapshot_hour IS NOT NULL
), changes AS (
  SELECT * FROM states
  QUALIFY counts IS DISTINCT FROM LAG(counts) OVER (
    PARTITION BY department, course, section ORDER BY snapshot_hour
  )
), sections AS (
  SELECT department, course, section,
    STRING_AGG(FORMAT('%d,%s', snapshot_hour, counts), ';' ORDER BY snapshot_hour) AS updates
  FROM changes
  GROUP BY department, course, section
)
SELECT ARRAY_AGG(sections ORDER BY department, course, section) AS replay
FROM sections;
