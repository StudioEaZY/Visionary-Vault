# AFWE Ubiquitous Language Dictionary

> **Canonical Domain Glossary & Semantic Model for AFWE-Core & AFWE-Client**
>
> In Domain-Driven Design (DDD), the **Ubiquitous Language** provides an unambiguous, shared vocabulary between software architects, human developers, agent harnesses, tools, and code. All agents MUST consult and preserve this language across plans, intents, code generation, and pull requests.

## Domain Model & Architectural Lifecycle

```mermaid
flowchart TD
    subgraph Client["Harness & Agent Interaction"]
        P["Verbatim Prompt"] --> T0["Phase 0: turn begin\n(Briefing, Pins, File Claims)"]
        T0 --> Plan["Agent Plan & Reasoning"]
        Plan --> T1["Phase 1: turn assume\n(Declare Intents & AST Claims)"]
        T1 --> Code["Active Code Generation\n(Micro-Context, verify)"]
        Code --> T2["Phase 2: turn commit\n(CAS Plumbing Trees, Gate Checks)"]
    end

    subgraph Gate["AFWE Deterministic Commit Gate"]
        T2 --> R1{"Capability Ratchet"}
        R1 -- "Export dropped\nw/o intent" --> Err1["DROPPED_CAPABILITY (Block)"]
        R1 -- "Caller severed" --> Err2["SEVERED_CAPABILITY (Block)"]
        R1 -- "Uncalled export" --> Err3["DEAD_ON_ARRIVAL (Block)"]
        R1 -- "Pass" --> V1["Active Checks & Pins"]
        V1 --> Receipt["Turn Receipt tNNNN.yaml\n(Git Commit w/ AFWE-Turn:)"]
    end

    subgraph Persistent[".afwe/ The Folder is the Product"]
        Receipt --> BP["Blueprint Graph"]
        Receipt --> Int["Living Intents"]
        Receipt --> Mem["Memory & Terminology"]
    end
```

## Quick Reference Table

| Term | Category | Meaning Summary | Not To Be Confused With |
| :--- | :--- | :--- | :--- |

## Detailed Vocabulary by Category

## Mandatory Agent Protocol & Synchronization Directives

All LLM coding agents interacting with this repository MUST comply with the following invariants:

1. **Pre-Planning Reading Mandate**: Always read `docs/UBIQUITOUS_LANGUAGE.md` (or `.afwe/docs/UBIQUITOUS_LANGUAGE.md`) during Phase 0 to ensure plans, terminology, and intent statements use canonical domain terms rather than generic software development clichés.
2. **Explicit Declaration for Removals**: AFWE adheres strictly to the **Rust for Project Intent** philosophy. If a capability, export, or component is deprecated or removed, it MUST be declared in `turn assume` under `removes: [...]` or with `action: remove / replace`. Regressions fail the gate unconditionally.
3. **Post-Turn Synchronization**: Whenever code changes introduce a new architectural concept, rename a domain primitive, or modify domain boundaries:
   - Create or update the corresponding term in `.afwe/memory/terminology/term-<name>.md`.
   - Update `docs/UBIQUITOUS_LANGUAGE.md` and `.afwe/docs/UBIQUITOUS_LANGUAGE.md`.
   - Re-generate the interactive HTML and documentation files by running `afwe memory sync-terms` (or `node scripts/sync-ubiquitous-language.js`).
   - Ensure `AGENTS.md` and `.afwe/skills/afwe/SKILL.md` remain synchronized.
