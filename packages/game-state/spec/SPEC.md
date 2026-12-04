# TPG Game-State Standard

**Version:** `0.2.0` · **Format:** YAML or JSON · **Schema:** `schema/tpg.schema.json`

A TPG (Travel Picture Game) document describes the **state of one game**: its
rounds, the targets to aim for, who is playing, and the photos they submitted.

## Design principles

1. **Structure, not semantics.** The standard models *what happened* — targets,
   participants, submissions. It deliberately says **nothing** about how scoring,
   ranking, or elimination work. Those are implementation concerns.
2. **Opaque values stay opaque.** `mode` is just a label; `score` is just a
   number the implementation owns. A validator never interprets them.
3. **One escape hatch: `ext`.** Anything the standard doesn't model goes in an
   `ext` object, allowed on any object. Validators ignore its contents, so you
   can extend without forking the standard.
4. **Strict by default.** Outside of `ext`, unknown keys are an error. This is
   what catches typos like `lng` or `loction`.

## Conventions

| Topic | Rule |
|---|---|
| Key casing | `camelCase`. Maps 1:1 to JSON, no quoting. |
| Timestamps | ISO-8601, **always UTC** (`Z` suffix). Use `null` for "hasn't happened yet". |
| Coordinates | WGS84. `lat` in [-90, 90], `lon` in [-180, 180]. Object form `{ lat, lon }`. |
| Ids | Stable, unique strings. Referenced elsewhere (e.g. `submission.by`). |
| Versioning | `tpgVersion` is semver. Bump the minor for additive changes, major for breaking ones. |

## Document shape

```
Game
├─ tpgVersion, id, title, mode, season?, subSeason?
├─ createdAt, startsAt?, endsAt?
├─ participants[]        # people and/or teams
├─ rounds[]
│  └─ Round
│     ├─ id, title, startsAt?, endsAt?
│     ├─ targets[]       # point | line | area
│     └─ submissions[]
│        └─ Submission
│           ├─ by                 # -> participant id
│           ├─ aggregate?, score?
│           └─ photos[]           # { url, at, by? }
└─ ext?                  # free-form, at any level
```

## Field reference

### Game (root)

| Field | Type | Req | Description |
|---|---|:--:|---|
| `tpgVersion` | string (semver) | ✓ | Standard version this document targets. |
| `id` | string | ✓ | Globally unique, stable game id. |
| `title` | string | ✓ | Human-readable title. |
| `mode` | string | ✓ | Mode label (e.g. `standard`, `gauntlet`). Opaque. |
| `season` | integer | | Season number. |
| `subSeason` | string | | Sub-season label (e.g. `A`). |
| `createdAt` | date-time | ✓ | When the document was created (UTC). |
| `startsAt` | date-time \| null | | When the game starts. |
| `endsAt` | date-time \| null | | When the game ends; `null` while in progress. |
| `participants` | Participant[] | ✓ | At least one. |
| `rounds` | Round[] | ✓ | In order. |
| `ext` | object | | Free-form extensions. |

### Participant

A participant is **whoever submits** — a person or a team. There is no `type`
discriminator: a participant **with** `members` is a team, one **without** is a
solo player.

| Field | Type | Req | Description |
|---|---|:--:|---|
| `id` | string | ✓ | Stable id, referenced by `submission.by`. |
| `name` | string | ✓ | Display name. |
| `members` | string[] | | The people on a team. Omit for solo players. |
| `ext` | object | | Free-form extensions. |

### Round

| Field | Type | Req | Description |
|---|---|:--:|---|
| `id` | string | ✓ | Stable round id. |
| `title` | string | ✓ | Human-readable title. |
| `startsAt` | date-time \| null | | When the round opened. |
| `endsAt` | date-time \| null | | When the round closed. |
| `targets` | Target[] | ✓ | One or more (see below). |
| `submissions` | Submission[] | ✓ | May be empty until played. |
| `ext` | object | | Free-form extensions. |

### Target

A target is a geometry. The `type` field selects the shape **and** which
coordinate key is used. Exactly one shape per target.

| `type` | Key | Value | Notes |
|---|---|---|---|
| `point` | `at` | `{ lat, lon }` | A single location. |
| `line` | `path` | `[{ lat, lon }, …]` | ≥ 2 ordered vertices. |
| `area` | `area` | `[{ lat, lon }, …]` | ≥ 3 vertices; ring is implicitly closed (don't repeat the first point). |

```yaml
targets:
  - type: point
    at: { lat: 12.0, lon: 13.0 }
  - type: line
    path:
      - { lat: 12.0, lon: 13.0 }
      - { lat: 12.5, lon: 13.4 }
  - type: area
    area:
      - { lat: 15.0, lon: 16.0 }
      - { lat: 15.0, lon: 16.5 }
      - { lat: 15.5, lon: 16.5 }
```

### Submission

| Field | Type | Req | Description |
|---|---|:--:|---|
| `by` | string | ✓ | Owning participant's `id`. |
| `photos` | Photo[] | ✓ | At least one. |
| `aggregate` | string | | **Render hint** for collapsing multiple photos into one marker (e.g. `midpoint`). Presentation only — *not* a scoring rule. |
| `score` | number | | Opaque score; the implementation computes and interprets it. |
| `ext` | object | | Free-form extensions. |

### Photo

| Field | Type | Req | Description |
|---|---|:--:|---|
| `url` | string | ✓ | Where the photo can be retrieved. |
| `at` | `{ lat, lon }` | ✓ | Where the photo was taken. |
| `by` | string | | Optional: which team member took it (a member id). |
| `ext` | object | | Free-form extensions. |

## A note on `aggregate`

When a team submits several photos but should appear as a **single** marker
(e.g. the midpoint of two players), set `aggregate` on the submission:

```yaml
- by: "red"
  aggregate: midpoint     # render hint: draw one marker, not two pins
  photos:
    - { url: "…", at: { lat: 12.4, lon: 13.1 }, by: "player-a" }
    - { url: "…", at: { lat: 12.0, lon: 12.9 }, by: "player-b" }
```

This tells a renderer *how to display* the submission. It says nothing about how
that point is scored — keeping scoring outside the standard. Omit it and each
photo renders as its own pin.

## Validation

- **Source of truth:** `schema/tpg.schema.json`
  (JSON Schema draft 2020-12). Wire it into any AJV-compatible pipeline.
- **Interactive:** open `tool/index.html` in a browser to
  validate and format documents live, browse the schema reference, and load the
  example files. (The tool embeds a copy of the schema; the JSON file above is
  canonical.)

The schema enforces structure, types, required fields, coordinate ranges, and
rejects unknown keys outside `ext`. Two referential rules are **not** expressible
in JSON Schema and are checked by the tool (and recommended in your pipeline):

- `submission.by` must reference an existing participant `id`.
- `photo.by`, if present, should reference one of the submitting team's `members`.

## Examples

See [`files/`](files/):

| File | Mode | Targets | Participants |
|---|---|---|---|
| `standard-tpg.yml` | standard | 1 point | solo players |
| `gauntlet-tpg.yml` | gauntlet | 1 point / round | solo players |
| `team-tpg.yml` | standard | 1 point | teams of 2, `aggregate: midpoint` |
| `decreasing-lines-gauntlet-tpg.yml` | gauntlet | 3→2→1 lines | solo players |
| `random-group-tpg.yml` | standard | point / line / area by round | teams of 4 |
