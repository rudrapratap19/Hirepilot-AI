# How the local score works

A match compares the saved job with one active campaign and the current profile. Eligibility is evaluated separately. **Match** runs the rules on demand. It never contacts an employer or changes an application.

## What to review

- In Matching requirements, separate mandatory and preferred skills. Enter domain tags that can be supported by project or employment claims. Suggested keywords are hints from the saved title and summary.
- Check graduation years and minimum professional months. Enter the corresponding evidence reference in Profile before relying on either value. Evidence references are supplied by you and never fetched. An empty reference leaves the corresponding check uncertain. Blank years and months mean unrestricted once you confirm review.
- Mark seniority and authorization as met, excluded, unrestricted or unknown. Remote jobs also require an India check. Explicit exclusion takes priority over uncertainty. Without a requirements review the result stays uncertain.
- Location represents a preference unless the listing explicitly excludes India for remote work. A compensation miss only affects pay points. A different employment type raises a preference warning.

## Default weights

| Component | Points | Evidence |
|---|---:|---|
| Skills | 35 | Verified tags, required twice preferred. Aliases count once |
| Fit | 20 | Average reviewed seniority, authorization and applicable year and experience checks |
| Domain | 15 | Verified project or employment tags |
| Location | 10 | Manually reviewed location and work mode |
| Pay | 10 | INR per month for internship, per year for full-time. Single minimum entry treated as stated pay. A range crossing the floor is uncertain |
| Freshness | 10 | Open and verified within 14 calendar days, including verification day, in Asia/Kolkata |

Weights must total 100. Campaign-specific pay overrides take priority over profile defaults. A missing component receives half credit. Listed tags without verified support receive no coverage credit. Confidence is the weighted share of supported inputs. Both the score and confidence round once at the end.

Eligible results are Strong at 80+, Investigate at 65–79 and Defer below 65. A score prioritizes review. It cannot predict a hiring outcome. Today excludes closed, expired, unverified, stale, uncertain and ineligible results from top picks. The review queue shows up to ten open or unverified jobs needing attention. Use the Jobs filters for the remaining records.

Profile and claim edits invalidate all campaigns. A campaign edit invalidates that campaign only. Job edits invalidate results for that job. Recheck opening freshness before recalculating. Previous results stay in local SQLite history.
