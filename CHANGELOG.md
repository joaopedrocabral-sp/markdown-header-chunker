# Changelog

All notable changes to this project are documented in this file.
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.1] - 2026-12-11

### Changed
- Releases are published from GitHub Actions through npm trusted publishing (OIDC), without a long-lived token, so they carry provenance.

### Fixed
- The test script now works on Node 20 (the glob is expanded by the shell).

## [0.1.0] - 2026-12-10

### Added
- `splitMarkdown(text, options)`: splits Markdown by heading and returns chunks `{ content, text, headers, tokenCount }`, where `content` is the heading path plus the body, ready to embed.
- ATX headings (with up to 3 spaces of indentation and closing `#`s) and setext headings; headings inside fenced code (``` and ~~~) and YAML front matter are ignored; an unclosed fence is treated as plain text.
- `maxTokens`: large sections are split on block boundaries, repeating the heading path in every part; code blocks keep their fences and tables repeat their header row (`splitCodeBlocks` / `splitTables` to keep them whole).
- `overlapTokens`: repeats the end of the previous part inside the same section, respecting block and line boundaries.
- `lengthFunction` and `tokenizer` (`{ encode, decode }`) for custom token counting; tiktoken `cl100k_base` is the default.
- `includeEmptySections` to emit heading-only sections (skipped by default).
- Linear-time splitting, including single lines far larger than `maxTokens`.
- Reproducible benchmark (`pnpm bench`).
