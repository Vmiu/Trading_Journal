# Issue tracker

Store issues and specs as local Markdown under `.scratch/`.

- Use one directory per feature at `.scratch/<feature-slug>/`.
- Write the feature spec to `.scratch/<feature-slug>/spec.md`.
- Write each implementation issue to its own file at `.scratch/<feature-slug>/issues/<NN>-<slug>.md`. Number issues starting at `01`.
- Record triage on a `Status:` line near the top of each issue using the values in `triage-labels.md`.
- Append discussion under `## Comments` at the bottom of the issue.

To publish a spec or issue, create its file in the feature directory. Create the directory if needed. To fetch a ticket, read the supplied path or find the issue number in the relevant feature directory.

## Wayfinding

- Write the map to `.scratch/<effort>/map.md` with Notes, Decisions so far, and Fog sections.
- Store each child ticket at `.scratch/<effort>/issues/<NN>-<slug>.md`, numbered from `01`. Put the question in the body and record `Type:` as `research`, `prototype`, `grilling`, or `task`.
- Record dependencies on a `Blocked by: NN, NN` line. A ticket is unblocked once every listed dependency is resolved.
- Select the lowest-numbered open, unblocked, unclaimed ticket. Set `Status: claimed` and save before working on it.
- Append the result under `## Answer`, set `Status: resolved`, and add a summary and link under Decisions so far in the map.
