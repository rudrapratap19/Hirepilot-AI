# Personal Mobile Pilot Log

Use this log to track the two-week **Mobile** campaign pilot on your personal database (`data/personal/`). Keep demo and automated test fixtures completely separate.

## Kickoff Checklist

- [ ] Confirm `data/personal/` is separate from `data/demo/` and automated tests
- [ ] Add only verified real candidate facts (leave uncertain items unverified)
- [ ] Save the **Mobile** campaign preset and review weights
- [ ] Collect up to **10** verified open Mobile roles from permitted sources
- [ ] Add up to **10** relevant professional contacts from permitted sources
- [ ] Record baseline counts below before generating drafts

## Baseline

| Field | Value |
|---|---|
| Pilot start date | _YYYY-MM-DD_ |
| Day 7 review date | _YYYY-MM-DD_ |
| Day 14 review date | _YYYY-MM-DD_ |
| Campaign ID | _UUID_ |
| Verified open jobs | _0 / 10_ |
| Verified contacts | _0 / 10_ |
| Baseline drafts | _0_ |
| Time to first useful draft | _minutes_ |
| False-positive matches observed | _notes_ |

## Daily Tracking Rules

- Track verified openings, shortlist changes, replies, overdue reminders, and sync failures.
- **Copying a draft or creating a Gmail draft never counts as a send.** Only record a send after personally observing it.
- Keep application stages independent from outreach thread status.

## Day 7 & Day 14 Evaluation Metrics

| Metric | Definition | Day 7 | Day 14 |
|---|---|---|---|
| Acceptance rate | Confirmed accepted invitations ÷ confirmed invitations sent (exclude pre-existing connections; `unavailable` if denominator is 0) | _pending_ | _pending_ |
| Reply rate | Distinct replied threads ÷ distinct initially messaged threads (follow-ups never inflate denominator; `unavailable` if 0) | _pending_ | _pending_ |
| Median drafting time | Median minutes from thread open to approved revision | _pending_ | _pending_ |
| Prevented duplicates | Duplicate sends/creations blocked by idempotency or queue checks | _pending_ | _pending_ |
| Ranking mistakes | Shortlisted or top-5 roles judged irrelevant/ineligible on review | _pending_ | _pending_ |
| Interviews / Offers / Negative replies | Confirmed counts from the same cohort | _pending_ | _pending_ |
| Unresolved technical issues | Repro steps, impact, and workaround | _pending_ | _pending_ |

## Post-Pilot Prioritization

After Day 14, prioritize the next features based on recorded friction—such as permitted career feeds, reviewed résumé variants, or optional reply reconciliation. Keep broad inbox read permissions outside P0.
