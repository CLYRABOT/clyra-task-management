//! Cycles (`cycle.ts` in `packages/domain`): the dates a team's schedule is worked out in.

use jiff::Timestamp;

use crate::onboarding::time_zone_of;

/// The calendar day it is at `now` in `time_zone` (`YYYY-MM-DD`). An unknown zone counts as UTC.
pub fn today_in(time_zone: &str, now: Timestamp) -> String {
    let zone = time_zone_of(time_zone).unwrap_or(jiff::tz::TimeZone::UTC);
    zone.to_datetime(now).date().to_string()
}
